import { addDebugEntry } from './debugLog';
import { getFreshIdToken } from './firebase';
import type {
  CourseParagraph,
  CourseSource,
  ExploreItem,
  ExploreResponse,
  ExpoundResult,
  QuizQuestion,
  RelatedArticle,
  ServerHealth,
} from './types';

function apiUrl(baseUrl: string, path: string): string {
  const cleanBase = baseUrl.replace(/\/+$/, '');
  return `${cleanBase}${path}`;
}

export type RateLimitCallback = (notice: string | null) => void;

export class ApiRequestError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(`HTTP ${status}: ${message}`);
    this.name = 'ApiRequestError';
    this.status = status;
  }
}

export function isAuthError(err: unknown): boolean {
  if (err instanceof ApiRequestError) {
    return err.status === 401 || err.status === 403;
  }
  if (err instanceof Error) {
    return /^HTTP (401|403)\b/i.test(err.message);
  }
  return false;
}

const knownModels = {
  cleanup: 'gemini-3.1-flash-lite',
  expound: 'gemini-4-hydrogen',
  tts: 'gemini-3.8-flash-lite-tts',
};

function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(new DOMException('Aborted', 'AbortError'));
      return;
    }
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      reject(new DOMException('Aborted', 'AbortError'));
    };
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

async function withAuthHeaders(
  headers?: HeadersInit,
  forceRefresh = false
): Promise<Headers> {
  const merged = new Headers(headers);
  const token = await getFreshIdToken(forceRefresh);
  if (token) {
    merged.set('Authorization', `Bearer ${token}`);
  }
  return merged;
}

async function fetchWithRateLimitRetry(
  url: string,
  init: RequestInit,
  onRateLimit?: RateLimitCallback,
  debugLabel?: string
): Promise<Response> {
  const maxRetries = 2;
  let refreshedAuth = false;

  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    const authHeaders = await withAuthHeaders(init.headers, refreshedAuth);
    const res = await fetch(url, { ...init, headers: authHeaders });

    if (res.status === 401 && !refreshedAuth) {
      refreshedAuth = true;
      const freshToken = await getFreshIdToken(true);
      if (freshToken) {
        const retryHeaders = new Headers(init.headers);
        retryHeaders.set('Authorization', `Bearer ${freshToken}`);
        return await fetch(url, { ...init, headers: retryHeaders });
      }
      return res;
    }

    if (res.status !== 429 || attempt === maxRetries) {
      if (res.status !== 429) {
        onRateLimit?.(null);
      }
      return res;
    }

    let retryModel = '';
    let delayMs = 1500 * (attempt + 1);
    let quotaExceeded = false;
    try {
      const body = (await res.clone().json()) as {
        retryAfterMs?: number;
        quotaExceeded?: boolean;
        model?: string;
        error?: string;
      };
      if (body.quotaExceeded || body.retryAfterMs === 0) {
        quotaExceeded = true;
      } else if (typeof body.retryAfterMs === 'number' && body.retryAfterMs > 0) {
        delayMs = Math.min(3000, body.retryAfterMs);
      }
      if (body.model) retryModel = body.model;
    } catch {
      // use default delay
    }

    if (quotaExceeded) {
      onRateLimit?.(null);
      return res;
    }

    onRateLimit?.('Rate limit reached, retrying');
    addDebugEntry(
      'gemini',
      `${retryModel || 'gemini'}${debugLabel ? ` (${debugLabel})` : ''} · failure (HTTP 429): Rate limit reached, retrying`,
      false
    );
    await sleep(delayMs, init.signal ?? undefined);
  }
  throw new Error('Rate limit reached');
}

async function parseErrorResponse(
  res: Response,
  defaultModel: string,
  fallbackMsg: string
): Promise<{ status: number; model: string; voice?: string; message: string }> {
  let message = `${fallbackMsg} (HTTP ${res.status})`;
  let model = defaultModel;
  let voice: string | undefined;
  try {
    const rawText = await res.text();
    if (rawText) {
      try {
        const body = JSON.parse(rawText) as {
          error?: string;
          details?: string;
          message?: string;
          model?: string;
          voice?: string;
        };
        if (body.model) model = body.model;
        if (body.voice) voice = body.voice;
        const primary = body.error || body.message || rawText;
        message = body.details && !primary.includes(body.details)
          ? `${primary} (${body.details})`
          : primary;
      } catch {
        message = rawText;
      }
    }
  } catch {
    // keep default
  }
  return { status: res.status, model, voice, message };
}

export async function fetchServerHealth(baseUrl: string): Promise<ServerHealth> {
  const res = await fetch(apiUrl(baseUrl, '/api/health'));
  if (!res.ok) {
    throw new Error(`Server unavailable (${res.status})`);
  }
  const health = (await res.json()) as ServerHealth;
  if (health.cleanupModel) knownModels.cleanup = health.cleanupModel;
  if (health.expoundModel) knownModels.expound = health.expoundModel;
  if (health.ttsModel) knownModels.tts = health.ttsModel;
  return health;
}

export async function cleanParagraphWithServer(
  baseUrl: string,
  paragraph: CourseParagraph,
  title: string,
  onRateLimit?: RateLimitCallback,
  signal?: AbortSignal
): Promise<string> {
  try {
    const res = await fetchWithRateLimitRetry(
      apiUrl(baseUrl, '/api/clean'),
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          text: paragraph.rawText,
          kind: paragraph.kind,
          title,
          headingContext: paragraph.headingContext,
          altOrCaption: paragraph.altOrCaption,
          codeLanguage: paragraph.codeLanguage,
          tableSummary: paragraph.tableSummary,
        }),
        signal,
      },
      onRateLimit
    );
    if (!res.ok) {
      const errInfo = await parseErrorResponse(res, knownModels.cleanup, 'Clean failed');
      addDebugEntry(
        'gemini',
        `${errInfo.model} (clean) · failure (HTTP ${errInfo.status}): ${errInfo.message}`,
        false
      );
      throw new Error(errInfo.message);
    }
    const data = (await res.json()) as {
      cleaned: string;
      cached?: boolean;
      fallback?: boolean;
      model?: string;
      geminiError?: string;
      geminiStatus?: number;
    };
    const model = data.model || knownModels.cleanup;
    if (data.fallback) {
      addDebugEntry(
        'gemini',
        `${model} (clean) · failure (HTTP ${data.geminiStatus || 502}): ${data.geminiError || 'Gemini fallback'}`,
        false
      );
    } else if (!data.cached) {
      addDebugEntry('gemini', `${model} (clean) · success`, true);
    }
    return data.cleaned;
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') {
      throw err;
    }
    if (err instanceof Error && !err.message.includes('Clean failed')) {
      addDebugEntry(
        'gemini',
        `${knownModels.cleanup} (clean) · failure (HTTP 0): ${err.message}`,
        false
      );
    }
    throw err;
  }
}

export async function matchStartWithServer(
  baseUrl: string,
  query: string,
  paragraphs: CourseParagraph[],
  onRateLimit?: RateLimitCallback
): Promise<number> {
  const items = paragraphs.slice(0, 120).map((p) => ({
    index: p.index,
    kind: p.kind,
    heading: p.headingContext || '',
    preview: p.rawText.slice(0, 180),
  }));

  const res = await fetchWithRateLimitRetry(
    apiUrl(baseUrl, '/api/match-start'),
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ query, items }),
    },
    onRateLimit
  );

  if (!res.ok) {
    const errInfo = await parseErrorResponse(res, knownModels.cleanup, 'Match failed');
    addDebugEntry(
      'gemini',
      `${errInfo.model} (match-start) · failure (HTTP ${errInfo.status}): ${errInfo.message}`,
      false
    );
    throw new Error(errInfo.message);
  }
  const data = (await res.json()) as {
    index: number;
    model?: string;
    geminiError?: string;
    geminiStatus?: number;
  };
  const model = data.model || knownModels.cleanup;
  if (data.geminiError) {
    addDebugEntry(
      'gemini',
      `${model} (match-start) · failure (HTTP ${data.geminiStatus || 502}): ${data.geminiError}`,
      false
    );
  } else {
    addDebugEntry('gemini', `${model} (match-start) · success`, true);
  }
  return data.index;
}

export interface ExpoundApiResponse {
  spokenAnswer: string;
  articles: RelatedArticle[];
  webSearchQueries: string[];
  grounded: boolean;
}

export async function requestExpoundAnswer(
  baseUrl: string,
  params: {
    targetParagraph: CourseParagraph;
    previousParagraphs: CourseParagraph[];
    title: string;
    question?: string;
    signal?: AbortSignal;
    onRateLimit?: RateLimitCallback;
  }
): Promise<ExpoundApiResponse> {
  try {
    const res = await fetchWithRateLimitRetry(
      apiUrl(baseUrl, '/api/expound'),
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          targetParagraph: params.targetParagraph.rawText,
          previousParagraphs: params.previousParagraphs.map((p) => p.rawText),
          title: params.title,
          question: params.question || '',
        }),
        signal: params.signal,
      },
      params.onRateLimit
    );

    if (!res.ok) {
      const errInfo = await parseErrorResponse(res, knownModels.expound, 'Failed to expound');
      addDebugEntry(
        'gemini',
        `${errInfo.model} (expound) · failure (HTTP ${errInfo.status}): ${errInfo.message}`,
        false
      );
      throw new Error(`HTTP ${errInfo.status}: ${errInfo.message}`);
    }
    const data = (await res.json()) as {
      spokenAnswer: string;
      articles?: RelatedArticle[];
      webSearchQueries?: string[];
      grounded?: boolean;
      model?: string;
    };
    addDebugEntry(
      'gemini',
      `${data.model || knownModels.expound} (expound${data.grounded ? ', grounded' : ''}) · success`,
      true
    );
    return {
      spokenAnswer: data.spokenAnswer,
      articles: Array.isArray(data.articles) ? data.articles : [],
      webSearchQueries: Array.isArray(data.webSearchQueries) ? data.webSearchQueries : [],
      grounded: Boolean(data.grounded),
    };
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') {
      throw err;
    }
    const msg = err instanceof Error ? err.message : String(err);
    if (!msg.startsWith('HTTP ')) {
      addDebugEntry(
        'gemini',
        `${knownModels.expound} (expound) · failure (HTTP 0): ${msg}`,
        false
      );
    }
    throw err;
  }
}

export async function requestQuestionAnswer(
  baseUrl: string,
  params: {
    question: string;
    targetParagraph?: CourseParagraph;
    previousParagraphs?: CourseParagraph[];
    title?: string;
    mode?: 'general' | 'reading';
    signal?: AbortSignal;
    onRateLimit?: RateLimitCallback;
  }
): Promise<ExpoundApiResponse> {
  try {
    const mode = params.mode ?? (params.targetParagraph ? 'reading' : 'general');
    const res = await fetchWithRateLimitRetry(
      apiUrl(baseUrl, '/api/answer-question'),
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          question: params.question,
          targetParagraph: params.targetParagraph?.rawText,
          previousParagraphs: (params.previousParagraphs ?? []).map((p) => p.rawText),
          title: params.title,
          mode,
        }),
        signal: params.signal,
      },
      params.onRateLimit
    );

    if (!res.ok) {
      const errInfo = await parseErrorResponse(
        res,
        knownModels.expound,
        'Failed to answer question'
      );
      addDebugEntry(
        'gemini',
        `${errInfo.model} (answer-question) · failure (HTTP ${errInfo.status}): ${errInfo.message}`,
        false
      );
      throw new ApiRequestError(errInfo.status, errInfo.message);
    }
    const data = (await res.json()) as {
      spokenAnswer: string;
      articles?: RelatedArticle[];
      webSearchQueries?: string[];
      grounded?: boolean;
      model?: string;
    };
    addDebugEntry(
      'gemini',
      `${data.model || knownModels.expound} (answer-question${data.grounded ? ', grounded' : ''}) · success`,
      true
    );
    return {
      spokenAnswer: data.spokenAnswer,
      articles: Array.isArray(data.articles) ? data.articles : [],
      webSearchQueries: Array.isArray(data.webSearchQueries) ? data.webSearchQueries : [],
      grounded: Boolean(data.grounded),
    };
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') {
      throw err;
    }
    const msg = err instanceof Error ? err.message : String(err);
    if (!msg.startsWith('HTTP ')) {
      addDebugEntry(
        'gemini',
        `${knownModels.expound} (answer-question) · failure (HTTP 0): ${msg}`,
        false
      );
    }
    throw err;
  }
}

export interface RelatedArticlesApiResponse {
  spokenIntro: string;
  articles: RelatedArticle[];
  webSearchQueries: string[];
  grounded: boolean;
}

export async function requestRelatedArticles(
  baseUrl: string,
  params: {
    targetParagraph: CourseParagraph;
    previousParagraphs: CourseParagraph[];
    title: string;
    query?: string;
    signal?: AbortSignal;
    onRateLimit?: RateLimitCallback;
  }
): Promise<RelatedArticlesApiResponse> {
  try {
    const res = await fetchWithRateLimitRetry(
      apiUrl(baseUrl, '/api/related-articles'),
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          targetParagraph: params.targetParagraph.rawText,
          previousParagraphs: params.previousParagraphs.map((p) => p.rawText),
          title: params.title,
          query: params.query || '',
        }),
        signal: params.signal,
      },
      params.onRateLimit,
      'related-articles'
    );

    if (!res.ok) {
      const errInfo = await parseErrorResponse(
        res,
        knownModels.expound,
        'Failed to find related articles'
      );
      addDebugEntry(
        'gemini',
        `${errInfo.model} (related-articles) · failure (HTTP ${errInfo.status}): ${errInfo.message}`,
        false
      );
      throw new Error(`HTTP ${errInfo.status}: ${errInfo.message}`);
    }

    const data = (await res.json()) as {
      spokenIntro?: string;
      articles?: RelatedArticle[];
      webSearchQueries?: string[];
      grounded?: boolean;
      model?: string;
    };

    addDebugEntry(
      'gemini',
      `${data.model || knownModels.expound} (related-articles${data.grounded ? ', grounded' : ''}) · success`,
      true
    );
    return {
      spokenIntro: typeof data.spokenIntro === 'string' ? data.spokenIntro : '',
      articles: Array.isArray(data.articles) ? data.articles : [],
      webSearchQueries: Array.isArray(data.webSearchQueries) ? data.webSearchQueries : [],
      grounded: Boolean(data.grounded),
    };
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') {
      throw err;
    }
    const msg = err instanceof Error ? err.message : String(err);
    if (!msg.startsWith('HTTP ')) {
      addDebugEntry(
        'gemini',
        `${knownModels.expound} (related-articles) · failure (HTTP 0): ${msg}`,
        false
      );
    }
    throw err;
  }
}

export async function requestArticlesSummary(
  baseUrl: string,
  params: {
    articles: RelatedArticle[];
    targetParagraph: CourseParagraph;
    title: string;
    signal?: AbortSignal;
    onRateLimit?: RateLimitCallback;
  }
): Promise<string> {
  try {
    const res = await fetchWithRateLimitRetry(
      apiUrl(baseUrl, '/api/summarize-articles'),
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          articles: params.articles,
          targetParagraph: params.targetParagraph.rawText,
          title: params.title,
        }),
        signal: params.signal,
      },
      params.onRateLimit,
      'summarize-articles'
    );

    if (!res.ok) {
      const errInfo = await parseErrorResponse(
        res,
        knownModels.expound,
        'Failed to summarize related articles'
      );
      addDebugEntry(
        'gemini',
        `${errInfo.model} (summarize-articles) · failure (HTTP ${errInfo.status}): ${errInfo.message}`,
        false
      );
      throw new Error(`HTTP ${errInfo.status}: ${errInfo.message}`);
    }

    const data = (await res.json()) as { summary?: string; model?: string };
    const summary = typeof data.summary === 'string' ? data.summary.trim() : '';
    if (!summary) {
      throw new Error('Could not generate a summary of these articles.');
    }
    addDebugEntry(
      'gemini',
      `${data.model || knownModels.expound} (summarize-articles) · success`,
      true
    );
    return summary;
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') {
      throw err;
    }
    const msg = err instanceof Error ? err.message : String(err);
    if (!msg.startsWith('HTTP ')) {
      addDebugEntry(
        'gemini',
        `${knownModels.expound} (summarize-articles) · failure (HTTP 0): ${msg}`,
        false
      );
    }
    throw err;
  }
}

export async function summarizeParagraphWithServer(
  baseUrl: string,
  params: {
    paragraph: CourseParagraph;
    title: string;
    signal?: AbortSignal;
    onRateLimit?: RateLimitCallback;
  }
): Promise<string> {
  try {
    const res = await fetchWithRateLimitRetry(
      apiUrl(baseUrl, '/api/summarize'),
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          text: params.paragraph.rawText,
          kind: params.paragraph.kind,
          headingContext: params.paragraph.headingContext || '',
          title: params.title,
        }),
        signal: params.signal,
      },
      params.onRateLimit,
      'summarize'
    );

    if (!res.ok) {
      const errInfo = await parseErrorResponse(res, knownModels.expound, 'Summarize failed');
      addDebugEntry(
        'gemini',
        `${errInfo.model} (summarize) · failure (HTTP ${errInfo.status}): ${errInfo.message}`,
        false
      );
      throw new Error(errInfo.message);
    }

    const data = (await res.json()) as { summary?: string; model?: string };
    const summary = typeof data.summary === 'string' ? data.summary.trim() : '';
    if (!summary) {
      throw new Error('Could not generate a summary for this paragraph.');
    }
    addDebugEntry('gemini', `${data.model || knownModels.expound} (summarize) · success`, true);
    return summary;
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') {
      throw err;
    }
    const msg = err instanceof Error ? err.message : String(err);
    if (!msg.includes('Summarize failed')) {
      addDebugEntry(
        'gemini',
        `${knownModels.expound} (summarize) · failure: ${msg}`,
        false
      );
    }
    throw err;
  }
}

export async function requestQuizQuestions(
  baseUrl: string,
  paragraphs: CourseParagraph[],
  title: string,
  onRateLimit?: RateLimitCallback
): Promise<QuizQuestion[]> {
  try {
    const res = await fetchWithRateLimitRetry(
      apiUrl(baseUrl, '/api/quiz'),
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          paragraphs: paragraphs.map((p) => p.rawText),
          title,
        }),
      },
      onRateLimit
    );
    if (!res.ok) {
      const errInfo = await parseErrorResponse(res, knownModels.expound, 'Quiz failed');
      addDebugEntry(
        'gemini',
        `${errInfo.model} (quiz) · failure (HTTP ${errInfo.status}): ${errInfo.message}`,
        false
      );
      throw new Error(`HTTP ${errInfo.status}: ${errInfo.message}`);
    }
    const data = (await res.json()) as { questions: QuizQuestion[]; model?: string };
    addDebugEntry(
      'gemini',
      `${data.model || knownModels.expound} (quiz) · success`,
      true
    );
    return data.questions;
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    if (!msg.startsWith('HTTP ')) {
      addDebugEntry(
        'gemini',
        `${knownModels.expound} (quiz) · failure (HTTP 0): ${msg}`,
        false
      );
    }
    throw err;
  }
}

export async function checkQuizAnswerWithServer(
  baseUrl: string,
  params: {
    question: string;
    expectedAnswer: string;
    userAnswer: string;
    context: string;
    onRateLimit?: RateLimitCallback;
  }
): Promise<{ correct: boolean; feedback: string }> {
  try {
    const res = await fetchWithRateLimitRetry(
      apiUrl(baseUrl, '/api/quiz/check'),
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          question: params.question,
          expectedAnswer: params.expectedAnswer,
          userAnswer: params.userAnswer,
          context: params.context,
        }),
      },
      params.onRateLimit
    );
    if (!res.ok) {
      const errInfo = await parseErrorResponse(res, knownModels.expound, 'Quiz check failed');
      addDebugEntry(
        'gemini',
        `${errInfo.model} (quiz-check) · failure (HTTP ${errInfo.status}): ${errInfo.message}`,
        false
      );
      throw new Error(`HTTP ${errInfo.status}: ${errInfo.message}`);
    }
    const data = (await res.json()) as {
      correct: boolean;
      feedback: string;
      model?: string;
    };
    addDebugEntry(
      'gemini',
      `${data.model || knownModels.expound} (quiz-check) · success`,
      true
    );
    return { correct: data.correct, feedback: data.feedback };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    if (!msg.startsWith('HTTP ')) {
      addDebugEntry(
        'gemini',
        `${knownModels.expound} (quiz-check) · failure (HTTP 0): ${msg}`,
        false
      );
    }
    throw err;
  }
}

export interface TtsFetchResult {
  blob: Blob | null;
  error?: string;
  voice?: string;
  provider?: 'fish' | 'gemini';
}

export async function fetchTtsAudioBlob(
  baseUrl: string,
  params: {
    text: string;
    voice: string;
    provider?: 'auto' | 'fish' | 'gemini';
    fishVoiceId?: string;
    signal?: AbortSignal;
    onRateLimit?: RateLimitCallback;
  }
): Promise<TtsFetchResult> {
  const requestedProvider = params.provider || 'auto';
  try {
    const res = await fetchWithRateLimitRetry(
      apiUrl(baseUrl, '/api/tts'),
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          text: params.text,
          voice: params.voice,
          provider: requestedProvider,
          fishVoiceId: params.fishVoiceId || '',
        }),
        signal: params.signal,
      },
      params.onRateLimit,
      `tts (${requestedProvider})`
    );

    const headerProvider = res.headers.get('X-Voice-Provider');
    const resolvedProvider: 'fish' | 'gemini' =
      headerProvider === 'fish' || requestedProvider === 'fish' ? 'fish' : 'gemini';

    if (!res.ok) {
      const defaultModel = resolvedProvider === 'fish' ? 'fish-audio' : knownModels.tts;
      const errInfo = await parseErrorResponse(res, defaultModel, 'Voice API failed');
      const usedVoice =
        errInfo.voice ||
        res.headers.get('X-Gemini-Voice') ||
        (resolvedProvider === 'fish' ? 'Fish Audio' : params.voice);
      const fullError = `HTTP ${errInfo.status}: ${errInfo.message}`;
      addDebugEntry(
        'gemini',
        `${errInfo.model} (tts, ${usedVoice}) · failure (${fullError})`,
        false
      );
      return { blob: null, error: fullError, voice: usedVoice, provider: resolvedProvider };
    }

    const blob = await res.blob();
    const headerModel =
      res.headers.get('X-Gemini-Model') ||
      (resolvedProvider === 'fish' ? 's2.1-pro' : knownModels.tts);
    const headerVoice =
      res.headers.get('X-Gemini-Voice') ||
      (resolvedProvider === 'fish' ? 'Fish Audio' : params.voice);
    if (!blob || blob.size === 0) {
      const fullError = `HTTP ${res.status}: Voice API returned an empty audio stream.`;
      addDebugEntry(
        'gemini',
        `${headerModel} (tts, ${headerVoice}) · failure (${fullError})`,
        false
      );
      return { blob: null, error: fullError, voice: headerVoice, provider: resolvedProvider };
    }
    addDebugEntry('gemini', `${headerModel} (tts, ${headerVoice}) · success`, true);
    return { blob, voice: headerVoice, provider: resolvedProvider };
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') {
      throw err;
    }
    const msg = err instanceof Error ? err.message : String(err);
    const fullError = `HTTP 0: ${msg}`;
    addDebugEntry(
      'gemini',
      `${requestedProvider === 'fish' ? 'fish-audio' : knownModels.tts} (tts) · failure (${fullError})`,
      false
    );
    return {
      blob: null,
      error: fullError,
      voice: requestedProvider === 'fish' ? 'Fish Audio' : params.voice,
      provider: requestedProvider === 'fish' ? 'fish' : 'gemini',
    };
  }
}

export async function extractCourseUrlWithServer(
  baseUrl: string,
  rawUrl: string,
  signal?: AbortSignal
): Promise<CourseSource> {
  const res = await fetchWithRateLimitRetry(
    apiUrl(baseUrl, '/api/extract-url'),
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ url: rawUrl }),
      signal,
    },
    undefined,
    'extract-url'
  );

  if (!res.ok) {
    const errInfo = await parseErrorResponse(res, 'url-extractor', 'Could not load course URL');
    throw new Error(errInfo.message);
  }

  const data = (await res.json()) as { source?: CourseSource; error?: string };
  if (!data.source || !Array.isArray(data.source.paragraphs)) {
    throw new Error(data.error || 'No readable lesson content returned from that URL.');
  }
  return data.source;
}

export function sanitizeExternalUrl(url: string): string | null {
  try {
    const parsed = new URL(url);
    if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
      return parsed.toString();
    }
    return null;
  } catch {
    return null;
  }
}

export async function fetchExploreFeed(
  baseUrl: string,
  params: {
    query?: string;
    topic?: string;
    signals?: string[];
    refresh?: boolean;
    signal?: AbortSignal;
  }
): Promise<ExploreResponse> {
  const res = await fetch(apiUrl(baseUrl, '/api/explore'), {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      query: params.query || '',
      topic: params.topic || '',
      signals: (params.signals || []).slice(0, 10),
      refresh: Boolean(params.refresh),
    }),
    signal: params.signal,
  });

  if (!res.ok) {
    const errInfo = await parseErrorResponse(res, 'explore', 'Could not load Explore');
    throw new ApiRequestError(errInfo.status, errInfo.message);
  }
  return (await res.json()) as ExploreResponse;
}

export async function openExploreItemWithServer(
  baseUrl: string,
  item: ExploreItem,
  signal?: AbortSignal
): Promise<CourseSource> {
  const res = await fetch(apiUrl(baseUrl, '/api/explore/open'), {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ item }),
    signal,
  });

  if (!res.ok) {
    const errInfo = await parseErrorResponse(res, 'explore', 'Could not open item');
    throw new ApiRequestError(errInfo.status, errInfo.message);
  }
  const data = (await res.json()) as { source?: CourseSource; error?: string };
  if (!data.source || !Array.isArray(data.source.paragraphs)) {
    throw new Error(data.error || 'No readable content available for this item.');
  }
  return data.source;
}

export type { ExpoundResult };
