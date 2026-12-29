import express, { type Request, type Response, type NextFunction } from 'express';
import { GoogleGenAI, Type } from '@google/genai';
import path from 'path';
import fs from 'fs';
import crypto from 'crypto';
import { cleanTextDeterministic, describeVisualBlockFallback } from '../core/textCleaner';
import { fetchAndExtractCourseUrl } from '../core/serverUrlExtractor';
import { getExploreFeed, openExploreItemAsCourseSource } from './exploreService';
import {
  consumeDailyTtsQuota,
  enforceDailyAiQuota,
  enforceIpRateLimit,
  enforceUserRateLimit,
  getPublicFirebaseProjectId,
  getUserUsageSnapshot,
  requireFirebaseAuth,
  type AuthenticatedUser,
} from './authAndLimits';

const MODELS_CONFIG_PATH = path.resolve(process.cwd(), 'models.config.json');
const TTS_MODEL = 'gemini-3.8-flash-lite-tts';
const DEFAULT_FISH_MODEL = 's2.1-pro';
const GEMINI_VOICES = new Set(['Kore', 'Puck', 'Charon', 'Fenrir', 'Zephyr']);

const DEFAULT_VOICE_STYLE =
  'Read the following like a calm, warm podcast host explaining a course to a friend. Natural pace. Slight pauses at commas and full stops. Do not sound like a news announcer.';

interface ModelsConfig {
  CLEANUP_MODEL: string;
  EXPOUND_MODEL: string;
  VOICE_STYLE: string;
}

function loadModelsConfig(): ModelsConfig {
  try {
    if (fs.existsSync(MODELS_CONFIG_PATH)) {
      const raw = JSON.parse(fs.readFileSync(MODELS_CONFIG_PATH, 'utf8'));
      return {
        CLEANUP_MODEL:
          typeof raw.CLEANUP_MODEL === 'string' && raw.CLEANUP_MODEL.trim()
            ? raw.CLEANUP_MODEL.trim()
            : 'gemini-3.1-flash-lite',
        EXPOUND_MODEL:
          typeof raw.EXPOUND_MODEL === 'string' && raw.EXPOUND_MODEL.trim()
            ? raw.EXPOUND_MODEL.trim()
            : 'gemini-4-hydrogen',
        VOICE_STYLE:
          typeof raw.VOICE_STYLE === 'string' && raw.VOICE_STYLE.trim()
            ? raw.VOICE_STYLE.trim()
            : DEFAULT_VOICE_STYLE,
      };
    }
  } catch (err) {
    console.warn('Unable to read models.config.json, using defaults:', err);
  }
  return {
    CLEANUP_MODEL: 'gemini-3.1-flash-lite',
    EXPOUND_MODEL: 'gemini-4-hydrogen',
    VOICE_STYLE: DEFAULT_VOICE_STYLE,
  };
}

function getGeminiClient(): GoogleGenAI | null {
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey) return null;
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

function getGeminiTtsClient(): GoogleGenAI | null {
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey) return null;
  return new GoogleGenAI({
    apiKey,
    apiVersion: 'v1beta',
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

function redactSensitiveText(input: string): string {
  let out = input
    .replace(/Bearer\s+[A-Za-z0-9._~+/=-]+/gi, 'Bearer [REDACTED]')
    .replace(/AIza[0-9A-Za-z_-]{20,}/g, '[REDACTED_KEY]');
  for (const secret of [process.env.GEMINI_API_KEY?.trim(), process.env.FISH_AUDIO_API_KEY?.trim()]) {
    if (secret && secret.length >= 6) {
      out = out.split(secret).join('[REDACTED_KEY]');
    }
  }
  return out;
}

function extractGeminiError(err: unknown): { status: number; message: string } {
  if (!err || typeof err !== 'object') {
    return { status: 500, message: redactSensitiveText(String(err) || 'Unknown Gemini error') };
  }
  const anyErr = err as { status?: number; code?: number; message?: string };
  const rawStatus = Number(anyErr.status || anyErr.code);
  const status = rawStatus >= 400 && rawStatus <= 599 ? rawStatus : 502;
  const rawMessage = anyErr.message ? String(anyErr.message) : String(err);
  return { status, message: redactSensitiveText(rawMessage) };
}

function isRateLimitError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const anyErr = err as { status?: number; code?: number; message?: string };
  if (anyErr.status === 429 || anyErr.code === 429) return true;
  const msg = String(anyErr.message || '');
  return msg.includes('429') || msg.includes('RESOURCE_EXHAUSTED');
}

function sanitizeFishVoiceId(raw: unknown): string {
  if (typeof raw !== 'string') return '';
  const trimmed = raw.trim();
  if (!trimmed) return '';
  return /^[a-zA-Z0-9_-]{4,80}$/.test(trimmed) ? trimmed : '';
}

interface GroundedArticle {
  title: string;
  siteName: string;
  url: string;
  summary: string;
  isBestPick: boolean;
  bestPickReason?: string;
}

interface GroundingExtraction {
  articles: GroundedArticle[];
  webSearchQueries: string[];
  grounded: boolean;
}

function extractSearchGrounding(response: unknown): GroundingExtraction {
  const candidate = (
    response as {
      candidates?: Array<{
        groundingMetadata?: {
          webSearchQueries?: unknown;
          groundingChunks?: Array<{
            web?: { uri?: unknown; title?: unknown; domain?: unknown };
          }>;
          groundingSupports?: Array<{
            segment?: { text?: unknown };
            groundingChunkIndices?: unknown;
          }>;
        };
      }>;
    }
  )?.candidates?.[0];

  const meta = candidate?.groundingMetadata;
  if (!meta) {
    return { articles: [], webSearchQueries: [], grounded: false };
  }

  const rawQueries = Array.isArray(meta.webSearchQueries) ? meta.webSearchQueries : [];
  const webSearchQueries: string[] = [];
  const seenQueries = new Set<string>();
  for (const q of rawQueries) {
    if (typeof q !== 'string') continue;
    const trimmed = q.trim();
    if (!trimmed) continue;
    const key = trimmed.toLowerCase();
    if (seenQueries.has(key)) continue;
    seenQueries.add(key);
    webSearchQueries.push(trimmed.slice(0, 120));
    if (webSearchQueries.length >= 4) break;
  }

  const supports = Array.isArray(meta.groundingSupports) ? meta.groundingSupports : [];
  const snippetByChunkIdx = new Map<number, string>();
  for (const sup of supports) {
    const rawSeg = typeof sup?.segment?.text === 'string' ? sup.segment.text : '';
    const cleanedSeg = cleanTextDeterministic(rawSeg).replace(/\s+/g, ' ').trim();
    if (!cleanedSeg) continue;
    const indices = Array.isArray(sup?.groundingChunkIndices) ? sup.groundingChunkIndices : [];
    for (const idx of indices) {
      if (typeof idx === 'number' && !snippetByChunkIdx.has(idx)) {
        snippetByChunkIdx.set(
          idx,
          cleanedSeg.length > 150 ? `${cleanedSeg.slice(0, 147).trimEnd()}...` : cleanedSeg
        );
      }
    }
  }

  const rawChunks = Array.isArray(meta.groundingChunks) ? meta.groundingChunks : [];
  const articles: GroundedArticle[] = [];
  const seenUrls = new Set<string>();

  for (let i = 0; i < rawChunks.length; i++) {
    const web = rawChunks[i]?.web;
    if (!web || typeof web.uri !== 'string') continue;
    let parsedUrl: URL;
    try {
      parsedUrl = new URL(web.uri.trim());
    } catch {
      continue;
    }
    if (parsedUrl.protocol !== 'http:' && parsedUrl.protocol !== 'https:') continue;
    const normalizedUrl = parsedUrl.toString();
    if (seenUrls.has(normalizedUrl)) continue;
    seenUrls.add(normalizedUrl);

    const rawTitle = typeof web.title === 'string' ? web.title.trim() : '';
    const rawDomain = typeof web.domain === 'string' ? web.domain.trim().replace(/^www\./i, '') : '';
    const hostname = parsedUrl.hostname.replace(/^www\./i, '');
    let siteName = rawDomain;
    if (!siteName) {
      if (hostname && !hostname.endsWith('vertexaisearch.cloud.google.com')) {
        siteName = hostname;
      } else if (/^[a-z0-9.-]+\.[a-z]{2,}$/i.test(rawTitle)) {
        siteName = rawTitle.replace(/^www\./i, '');
      } else {
        const splitMatch = rawTitle.match(/(?:\s[-|]\s)([^-|]{2,40})$/);
        siteName = splitMatch ? splitMatch[1].trim() : 'Google Search';
      }
    }

    const title = rawTitle || siteName;
    const summary =
      snippetByChunkIdx.get(i) || 'Live web source retrieved to verify and expound this concept.';

    articles.push({
      title: title.slice(0, 140),
      siteName: siteName.slice(0, 50),
      url: normalizedUrl,
      summary,
      isBestPick: articles.length === 0,
      bestPickReason: articles.length === 0 ? 'Top grounded source' : undefined,
    });

    if (articles.length >= 5) break;
  }

  return {
    articles,
    webSearchQueries,
    grounded: articles.length > 0 || webSearchQueries.length > 0,
  };
}

async function synthesizeWithFishAudio(params: {
  text: string;
  apiKey: string;
  model: string;
  referenceId?: string;
}): Promise<
  | { ok: true; audioBuffer: Buffer; contentType: string; voiceLabel: string }
  | { ok: false; status: number; error: string; expired?: boolean }
> {
  const payload: Record<string, unknown> = {
    text: params.text,
    format: 'mp3',
  };
  if (params.referenceId) {
    payload.reference_id = params.referenceId;
  }

  let res: globalThis.Response;
  try {
    res = await fetch('https://api.fish.audio/v1/tts', {
      method: 'POST',
      signal: AbortSignal.timeout(20000),
      headers: {
        Authorization: `Bearer ${params.apiKey}`,
        'Content-Type': 'application/json',
        model: params.model,
      },
      body: JSON.stringify(payload),
    });
  } catch (err) {
    return {
      ok: false,
      status: 502,
      error:
        err instanceof Error
          ? `Fish Audio unreachable (${err.message}). Using free voice fallback.`
          : 'Fish Audio unreachable. Using free voice fallback.',
    };
  }

  if (!res.ok) {
    let errDetail = '';
    try {
      const txt = await res.text();
      if (txt) {
        try {
          const parsed = JSON.parse(txt) as { message?: string; error?: string; detail?: string };
          errDetail = parsed.message || parsed.error || parsed.detail || txt;
        } catch {
          errDetail = txt;
        }
      }
    } catch {
      // ignore body read failures
    }

    if (res.status === 401 || res.status === 403) {
      return {
        ok: false,
        status: res.status,
        expired: true,
        error: 'Fish Audio API key expired or unauthorized — using free voice fallback.',
      };
    }
    if (res.status === 402) {
      return {
        ok: false,
        status: 402,
        error: 'Fish Audio credits exhausted — using free voice fallback.',
      };
    }
    if (res.status === 429) {
      return {
        ok: false,
        status: 429,
        error: 'Fish Audio rate limit reached, retrying',
      };
    }

    return {
      ok: false,
      status: res.status >= 400 && res.status <= 599 ? res.status : 502,
      error: errDetail
        ? `Fish Audio error (HTTP ${res.status}): ${redactSensitiveText(errDetail).slice(0, 180)}`
        : `Fish Audio failed (HTTP ${res.status}).`,
    };
  }

  const arrayBuf = await res.arrayBuffer();
  const audioBuffer = Buffer.from(arrayBuf);
  if (audioBuffer.length === 0) {
    return {
      ok: false,
      status: 502,
      error: 'Fish Audio returned an empty audio stream.',
    };
  }

  const contentType = res.headers.get('content-type') || 'audio/mpeg';
  return {
    ok: true,
    audioBuffer,
    contentType,
    voiceLabel: params.referenceId ? `Fish Audio (${params.referenceId.slice(0, 8)})` : 'Fish Audio',
  };
}

export function createApiApp(port = Number(process.env.PORT) || 3000) {
  const app = express();
  app.use(express.json({ limit: '2mb' }));

  // Strict CORS allowing local origin, Vercel/APP_URL, and Chrome/Edge Extension origins
  app.use((req: Request, res: Response, next: NextFunction) => {
    const origin = req.headers.origin;
    if (origin) {
      const allowedExact = new Set<string>([
        'http://localhost:3000',
        'http://127.0.0.1:3000',
        `http://localhost:${port}`,
        `http://127.0.0.1:${port}`,
      ]);
      for (const envHost of [
        process.env.APP_URL,
        process.env.VERCEL_URL ? `https://${process.env.VERCEL_URL}` : undefined,
        process.env.VERCEL_BRANCH_URL ? `https://${process.env.VERCEL_BRANCH_URL}` : undefined,
        process.env.VERCEL_PROJECT_PRODUCTION_URL
          ? `https://${process.env.VERCEL_PROJECT_PRODUCTION_URL}`
          : undefined,
      ]) {
        if (!envHost) continue;
        try {
          allowedExact.add(new URL(envHost).origin);
        } catch {
          // ignore invalid URL
        }
      }
      const isExtensionOrigin = /^chrome-extension:\/\/[a-p]{32}$/i.test(origin);
      const hostHeader = req.headers['x-forwarded-host'] || req.headers.host;
      let matchesCurrentHost = false;
      if (typeof hostHeader === 'string' && hostHeader) {
        try {
          matchesCurrentHost = new URL(origin).host === hostHeader.split(',')[0].trim();
        } catch {
          matchesCurrentHost = false;
        }
      }

      if (allowedExact.has(origin) || isExtensionOrigin || matchesCurrentHost) {
        res.setHeader('Access-Control-Allow-Origin', origin);
        res.setHeader('Vary', 'Origin');
        res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
        res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');
        res.setHeader(
          'Access-Control-Expose-Headers',
          'X-Gemini-Model, X-Gemini-Voice, X-Voice-Provider'
        );
      }
    }
    if (req.method === 'OPTIONS') {
      res.status(204).end();
      return;
    }
    next();
  });

  app.use('/api', enforceIpRateLimit);

  // Server-side in-memory cache for cleaned paragraphs
  const cleanCache = new Map<string, string>();

  app.get('/api/health', (_req: Request, res: Response) => {
    const models = loadModelsConfig();
    const fishKey = process.env.FISH_AUDIO_API_KEY?.trim();
    const fishModel = process.env.FISH_AUDIO_MODEL?.trim() || DEFAULT_FISH_MODEL;
    const defaultFishVoice = sanitizeFishVoiceId(process.env.FISH_AUDIO_VOICE_ID);
    res.json({
      ok: true,
      authRequired: true,
      firebaseConfigured: Boolean(getPublicFirebaseProjectId()),
      geminiConfigured: Boolean(process.env.GEMINI_API_KEY?.trim()),
      fishAudioConfigured: Boolean(fishKey),
      fishAudioModel: fishModel,
      hasDefaultFishVoice: Boolean(defaultFishVoice),
      cleanupModel: models.CLEANUP_MODEL,
      expoundModel: models.EXPOUND_MODEL,
      ttsModel: TTS_MODEL,
      voiceStyle: models.VOICE_STYLE,
    });
  });

  app.get('/api/usage', requireFirebaseAuth, (_req: Request, res: Response) => {
    const user = res.locals.authUser as AuthenticatedUser;
    res.json(getUserUsageSnapshot(user.uid));
  });

  app.post(
    '/api/extract-url',
    requireFirebaseAuth,
    enforceUserRateLimit('ai'),
    async (req: Request, res: Response) => {
      const { url } = req.body ?? {};
      if (typeof url !== 'string' || !url.trim()) {
        res.status(400).json({ error: 'Please enter a course URL.' });
        return;
      }

      try {
        const source = await fetchAndExtractCourseUrl(url);
        res.json({ source });
      } catch (err) {
        const message = err instanceof Error ? err.message : 'Unable to load that course URL.';
        res.status(422).json({ error: message });
      }
    }
  );

  app.post(
    '/api/clean',
    requireFirebaseAuth,
    enforceUserRateLimit('ai'),
    async (req: Request, res: Response) => {
      const { text, kind, title, headingContext, altOrCaption, codeLanguage, tableSummary } =
        req.body ?? {};

      if (typeof text !== 'string' || !text.trim()) {
        res.status(400).json({ error: 'text is required' });
        return;
      }

      const boundedText = text.slice(0, 4000);
      const { CLEANUP_MODEL } = loadModelsConfig();
      const safeKind = typeof kind === 'string' ? kind : 'paragraph';
      const safeTitle = typeof title === 'string' ? title.slice(0, 200) : 'Course Material';
      const cacheKey = crypto
        .createHash('sha256')
        .update(`v2:${CLEANUP_MODEL}:${safeKind}:${boundedText}`)
        .digest('hex');

    const cached = cleanCache.get(cacheKey);
    if (cached) {
      res.json({ cleaned: cached, cached: true });
      return;
    }

      const deterministic =
        safeKind === 'image' || safeKind === 'code' || safeKind === 'table'
          ? describeVisualBlockFallback({
              index: 1,
              id: 'tmp',
              kind: safeKind as any,
              rawText: boundedText,
              altOrCaption: typeof altOrCaption === 'string' ? altOrCaption : undefined,
              codeLanguage: typeof codeLanguage === 'string' ? codeLanguage : undefined,
              tableSummary: typeof tableSummary === 'string' ? tableSummary : undefined,
            })
          : cleanTextDeterministic(boundedText);

      const ai = getGeminiClient();
      if (!ai) {
        res.json({ cleaned: deterministic, cached: false, fallback: true });
        return;
      }

      let quotaBlocked = false;
      enforceDailyAiQuota(req, res, () => {
        quotaBlocked = false;
      });
      if (res.headersSent) {
        quotaBlocked = true;
      }
      if (quotaBlocked) return;

    try {
      let userPrompt = '';
      if (safeKind === 'table' || safeKind === 'code' || safeKind === 'image') {
        userPrompt = [
          `Course/Page: ${safeTitle}`,
          headingContext ? `Section: ${headingContext}` : '',
          `Element type: ${safeKind}`,
          `Content/Metadata: ${text.slice(0, 1500)}`,
          altOrCaption ? `Caption/Alt: ${altOrCaption.slice(0, 500)}` : '',
          tableSummary ? `Table summary: ${tableSummary.slice(0, 500)}` : '',
          '',
          'Write exactly ONE clear, natural spoken sentence describing what this visual element shows or does. Do not read raw code, table cells, markdown, or punctuation symbols.',
        ]
          .filter(Boolean)
          .join('\n');
      } else {
        userPrompt = [
          'Only remove symbols, URLs, footnote numbers and markdown, and spell out abbreviations. Do not rephrase, shorten or reorder any sentence. Keep the original wording.',
          'Output ONLY the cleaned paragraph with no preamble or quotes.',
          '',
          `Paragraph: ${deterministic}`,
        ]
          .filter(Boolean)
          .join('\n');
      }

      const response = await ai.models.generateContent({
        model: CLEANUP_MODEL,
        contents: userPrompt,
      });

      const rewritten = cleanTextDeterministic(response.text || '') || deterministic;
      cleanCache.set(cacheKey, rewritten);
      res.json({ cleaned: rewritten, cached: false, model: CLEANUP_MODEL });
    } catch (err) {
      if (isRateLimitError(err)) {
        res.status(429).json({
          error: 'Rate limit reached, retrying',
          retryAfterMs: 1500,
          model: CLEANUP_MODEL,
        });
        return;
      }
      const info = extractGeminiError(err);
      console.error('Gemini /api/clean error:', err);
      res.json({
        cleaned: deterministic,
        cached: false,
        fallback: true,
        model: CLEANUP_MODEL,
        geminiError: info.message,
        geminiStatus: info.status,
      });
    }
  });

  app.post(
    '/api/match-start',
    requireFirebaseAuth,
    enforceUserRateLimit('ai'),
    enforceDailyAiQuota,
    async (req: Request, res: Response) => {
    const { query, items } = req.body ?? {};
    if (typeof query !== 'string' || !Array.isArray(items) || items.length === 0) {
      res.status(400).json({ error: 'query and items are required' });
      return;
    }

    const ai = getGeminiClient();
    if (!ai) {
      res.json({ index: Number(items[0]?.index) || 1 });
      return;
    }

    const { CLEANUP_MODEL } = loadModelsConfig();

    try {
      const listing = items
        .slice(0, 100)
        .map(
          (item: any) =>
            `#${Number(item.index)} [${String(item.kind || 'paragraph')}] ${item.heading ? `(${String(item.heading)}) ` : ''}${String(item.preview || '').slice(0, 140)}`
        )
        .join('\n');

      const response = await ai.models.generateContent({
        model: CLEANUP_MODEL,
        contents: `A student wants to start reading from: "${query.slice(0, 200)}".\nPick the single best matching paragraph number from this list.\n\n${listing}`,
        config: {
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              index: {
                type: Type.INTEGER,
                description: 'The 1-based paragraph number that best matches the query.',
              },
            },
            required: ['index'],
          },
        },
      });

      const parsed = JSON.parse((response.text ?? '{}').trim()) as { index?: number };
      const validIndex =
        typeof parsed.index === 'number' && parsed.index >= 1
          ? parsed.index
          : Number(items[0]?.index) || 1;
      res.json({ index: validIndex, model: CLEANUP_MODEL });
    } catch (err) {
      if (isRateLimitError(err)) {
        res.status(429).json({
          error: 'Rate limit reached, retrying',
          retryAfterMs: 1500,
          model: CLEANUP_MODEL,
        });
        return;
      }
      const info = extractGeminiError(err);
      console.error('Gemini /api/match-start error:', err);
      res.json({
        index: Number(items[0]?.index) || 1,
        model: CLEANUP_MODEL,
        geminiError: info.message,
        geminiStatus: info.status,
      });
    }
  });

  const modelCooldowns = new Map<string, number>();

  function isUnavailableOrNotFound(err: unknown): boolean {
    if (!err || typeof err !== 'object') return false;
    const anyErr = err as { status?: number; code?: number; message?: string };
    const status = Number(anyErr.status || anyErr.code);
    const msg = String(anyErr.message || '');
    return (
      status === 503 ||
      status === 500 ||
      status === 404 ||
      /UNAVAILABLE|high demand|overloaded|NOT_FOUND/i.test(msg)
    );
  }

  async function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      return await Promise.race([
        promise,
        new Promise<T>((_, reject) => {
          timer = setTimeout(() => {
            reject(new Error(`Model request timed out after ${ms}ms`));
          }, ms);
        }),
      ]);
    } finally {
      if (timer) clearTimeout(timer);
    }
  }

  async function generateTextWithFallback(
    ai: GoogleGenAI,
    params: {
      primaryModel: string;
      fallbackModels: string[];
      prompt: string;
      systemInstruction: string;
    }
  ): Promise<{ response: { text?: string }; modelUsed: string }> {
    const now = Date.now();
    const fastSteps: Array<{
      key: string;
      model: string;
      run: () => Promise<{ text?: string }>;
    }> = [
      {
        key: 'models:gemini-3.5-flash-lite',
        model: 'gemini-3.5-flash-lite',
        run: async () => {
          const response = await withTimeout(
            ai.models.generateContent({
              model: 'gemini-3.5-flash-lite',
              contents: params.prompt,
              config: {
                systemInstruction: params.systemInstruction,
              },
            }),
            15000
          );
          return { text: response.text };
        },
      },
      {
        key: 'models:gemini-3.1-flash-lite',
        model: 'gemini-3.1-flash-lite',
        run: async () => {
          const response = await withTimeout(
            ai.models.generateContent({
              model: 'gemini-3.1-flash-lite',
              contents: params.prompt,
              config: {
                systemInstruction: params.systemInstruction,
              },
            }),
            15000
          );
          return { text: response.text };
        },
      },
      {
        key: 'interactions:gemini-3.5-flash-lite',
        model: 'gemini-3.5-flash-lite',
        run: async () => {
          const interaction = await withTimeout(
            ai.interactions.create({
              model: 'gemini-3.5-flash-lite',
              input: params.prompt,
              system_instruction: params.systemInstruction,
              store: false,
            }),
            15000
          );
          return { text: interaction.output_text };
        },
      },
    ];

    const active = fastSteps.filter((s) => (modelCooldowns.get(s.key) || 0) <= now);
    const ordered = active.length > 0 ? active : fastSteps;

    let lastErr: unknown;
    for (const step of ordered) {
      try {
        const res = await step.run();
        if (res.text && res.text.trim()) {
          return { response: res, modelUsed: step.model };
        }
      } catch (err) {
        lastErr = err;
        const msg = err instanceof Error ? err.message : String(err);
        if (
          isRateLimitError(err) ||
          isUnavailableOrNotFound(err) ||
          /timed out/i.test(msg)
        ) {
          modelCooldowns.set(step.key, Date.now() + 30 * 1000);
          continue;
        }
        throw err;
      }
    }

    throw lastErr || new Error('Odee took too long to respond. Please try again.');
  }

  app.post(
    '/api/expound',
    requireFirebaseAuth,
    enforceUserRateLimit('ai'),
    enforceDailyAiQuota,
    async (req: Request, res: Response) => {
    const { targetParagraph, previousParagraphs, title, question } = req.body ?? {};
    if (typeof targetParagraph !== 'string' || !targetParagraph.trim()) {
      res.status(400).json({ error: 'targetParagraph is required' });
      return;
    }

    const ai = getGeminiClient();
    const { EXPOUND_MODEL, CLEANUP_MODEL } = loadModelsConfig();
    if (!ai) {
      res.status(503).json({
        error: 'GEMINI_API_KEY is not configured in environment variables on the server.',
        model: EXPOUND_MODEL,
      });
      return;
    }

    const prevList = Array.isArray(previousParagraphs)
      ? previousParagraphs.slice(-5).map((p) => String(p).slice(0, 1200))
      : [];

    try {
      const prompt = [
        `Course/Page Title: ${typeof title === 'string' ? title.slice(0, 200) : 'Course'}`,
        prevList.length > 0 ? `Preceding context:\n${prevList.join('\n\n')}` : '',
        `Target paragraph:\n${targetParagraph.slice(0, 2000)}`,
        typeof question === 'string' && question.trim()
          ? `Student's specific question: ${question.slice(0, 400)}`
          : '',
      ]
        .filter(Boolean)
        .join('\n\n');

      const { response, modelUsed } = await generateTextWithFallback(ai, {
        primaryModel: CLEANUP_MODEL,
        fallbackModels: ['gemini-helium', EXPOUND_MODEL],
        prompt,
        systemInstruction:
          'You are a smart, friendly reading assistant speaking directly to a learner on headphones. Explain and fact-check the concept in the target paragraph in warm, conversational spoken language (for example, starting naturally like "Okay, this means..." when helpful). Keep the explanation under 120 words total. Use short, clear sentences and include one concrete everyday example. Do NOT use bullet lists, numbered lists, headings, URLs, bracketed citations, or markdown formatting. Write continuous spoken prose ready for text-to-speech.',
      });

      const spokenAnswer = cleanTextDeterministic(response.text || '');
      const grounding = extractSearchGrounding(response);
      res.json({
        spokenAnswer,
        articles: grounding.articles,
        webSearchQueries: grounding.webSearchQueries,
        grounded: grounding.grounded,
        model: modelUsed,
      });
    } catch (err) {
      if (isRateLimitError(err)) {
        res.status(429).json({
          error: 'Rate limit reached, retrying',
          retryAfterMs: 1500,
          model: EXPOUND_MODEL,
        });
        return;
      }
      const info = extractGeminiError(err);
      console.error('Gemini /api/expound error:', err);
      res.status(info.status).json({ error: info.message, model: EXPOUND_MODEL });
    }
  });

  app.post(
    '/api/answer-question',
    requireFirebaseAuth,
    enforceUserRateLimit('ai'),
    enforceDailyAiQuota,
    async (req: Request, res: Response) => {
    const { question, targetParagraph, previousParagraphs, title, mode } = req.body ?? {};
    if (typeof question !== 'string' || !question.trim()) {
      res.status(400).json({ error: 'question is required' });
      return;
    }

    const ai = getGeminiClient();
    const { EXPOUND_MODEL, CLEANUP_MODEL } = loadModelsConfig();
    if (!ai) {
      res.status(503).json({
        error: 'GEMINI_API_KEY is not configured in environment variables on the server.',
        model: EXPOUND_MODEL,
      });
      return;
    }

    const hasTargetParagraph =
      typeof targetParagraph === 'string' && targetParagraph.trim().length > 0;
    const isGeneralMode = mode === 'general' || !hasTargetParagraph;

    const prevList = Array.isArray(previousParagraphs)
      ? previousParagraphs.slice(-5).map((p) => String(p).slice(0, 900))
      : [];

    try {
      const prompt = isGeneralMode
        ? `User question: ${question.slice(0, 800)}`
        : [
            `Reading material: ${typeof title === 'string' ? title.slice(0, 200) : 'Reading'}`,
            prevList.length > 0 ? `Previous paragraphs:\n${prevList.join('\n')}` : '',
            `Current paragraph:\n${String(targetParagraph).slice(0, 1500)}`,
            `Reader question: ${question.slice(0, 500)}`,
          ]
            .filter(Boolean)
            .join('\n\n');

      const systemInstruction = isGeneralMode
        ? 'You are Odee, a warm, clear reading and learning companion. Answer the user directly in plain spoken language in 2 to 4 short sentences. Do not pretend a document is open when none was provided. No markdown, no lists, no URLs, no bracketed citations.'
        : 'You are Odee, a warm, clear reading and learning companion. Answer and fact-check the reader question directly in plain spoken language in 2 to 4 short sentences. No markdown, no lists, no URLs, no bracketed citations.';

      const { response, modelUsed } = await generateTextWithFallback(ai, {
        primaryModel: CLEANUP_MODEL,
        fallbackModels: ['gemini-helium', EXPOUND_MODEL],
        prompt,
        systemInstruction,
      });

      const spokenAnswer = cleanTextDeterministic(response.text || '');
      const grounding = extractSearchGrounding(response);
      res.json({
        spokenAnswer,
        articles: grounding.articles,
        webSearchQueries: grounding.webSearchQueries,
        grounded: grounding.grounded,
        model: modelUsed,
      });
    } catch (err) {
      if (isRateLimitError(err)) {
        res.status(429).json({
          error: 'Rate limit reached, retrying',
          retryAfterMs: 1500,
          model: EXPOUND_MODEL,
        });
        return;
      }
      const info = extractGeminiError(err);
      console.error('Gemini /api/answer-question error:', err);
      res.status(info.status).json({ error: info.message, model: EXPOUND_MODEL });
    }
  });

  app.post(
    '/api/related-articles',
    requireFirebaseAuth,
    enforceUserRateLimit('ai'),
    enforceDailyAiQuota,
    async (req: Request, res: Response) => {
      const { targetParagraph, previousParagraphs, title, query } = req.body ?? {};
      if (typeof targetParagraph !== 'string' || !targetParagraph.trim()) {
        res.status(400).json({ error: 'targetParagraph is required' });
        return;
      }

      const ai = getGeminiClient();
      const { EXPOUND_MODEL } = loadModelsConfig();
      if (!ai) {
        res.status(503).json({
          error: 'GEMINI_API_KEY is not configured in environment variables on the server.',
          model: EXPOUND_MODEL,
        });
        return;
      }

      const prevList = Array.isArray(previousParagraphs)
        ? previousParagraphs.slice(-4).map((p) => String(p).slice(0, 900))
        : [];

      try {
        const prompt = [
          `Course/Page Title: ${typeof title === 'string' ? title.slice(0, 200) : 'Course'}`,
          prevList.length > 0 ? `Preceding context:\n${prevList.join('\n\n')}` : '',
          `Target paragraph:\n${targetParagraph.slice(0, 2000)}`,
          typeof query === 'string' && query.trim()
            ? `Learner request: ${query.slice(0, 300)}`
            : 'Learner request: Find other clear articles and guides that explain this concept.',
        ]
          .filter(Boolean)
          .join('\n\n');

        const response = await ai.models.generateContent({
          model: EXPOUND_MODEL,
          contents: prompt,
          config: {
            systemInstruction:
              'Search the web for 3 to 5 clear, trustworthy articles, tutorials, or guides that explain the core concept in the target paragraph in an accessible way. Respond in 2 short conversational spoken sentences naming the best sources or angles you found so a student listening on headphones knows what was added. Do NOT include URLs, bullet lists, numbered lists, bracketed citations, or markdown formatting.',
            tools: [{ googleSearch: {} }],
          },
        });

        const spokenIntro = cleanTextDeterministic(response.text || '');
        const grounding = extractSearchGrounding(response);
        res.json({
          spokenIntro:
            spokenIntro ||
            (grounding.articles.length > 0
              ? `I found ${grounding.articles.length} related articles covering this topic.`
              : 'I searched for related articles on this topic.'),
          articles: grounding.articles,
          webSearchQueries: grounding.webSearchQueries,
          grounded: grounding.grounded,
          model: EXPOUND_MODEL,
        });
      } catch (err) {
        if (isRateLimitError(err)) {
          res.status(429).json({
            error: 'Rate limit reached, retrying',
            retryAfterMs: 1500,
            model: EXPOUND_MODEL,
          });
          return;
        }
        const info = extractGeminiError(err);
        console.error('Gemini /api/related-articles error:', err);
        res.status(info.status).json({ error: info.message, model: EXPOUND_MODEL });
      }
    }
  );

  app.post(
    '/api/summarize-articles',
    requireFirebaseAuth,
    enforceUserRateLimit('ai'),
    enforceDailyAiQuota,
    async (req: Request, res: Response) => {
      const { articles, targetParagraph, title } = req.body ?? {};
      if (!Array.isArray(articles) || articles.length === 0) {
        res.status(400).json({ error: 'articles array is required' });
        return;
      }

      const safeArticles = articles
        .slice(0, 6)
        .map((item: unknown) => {
          const obj = (item && typeof item === 'object' ? item : {}) as Record<string, unknown>;
          const artTitle = typeof obj.title === 'string' ? obj.title.trim().slice(0, 140) : '';
          const siteName = typeof obj.siteName === 'string' ? obj.siteName.trim().slice(0, 60) : '';
          const summary = typeof obj.summary === 'string' ? obj.summary.trim().slice(0, 350) : '';
          let safeUrl = '';
          if (typeof obj.url === 'string') {
            try {
              const parsed = new URL(obj.url.trim());
              if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
                safeUrl = parsed.toString().slice(0, 400);
              }
            } catch {
              safeUrl = '';
            }
          }
          return { title: artTitle, siteName, summary, url: safeUrl };
        })
        .filter((a) => a.title || a.summary);

      if (safeArticles.length === 0) {
        res.status(400).json({ error: 'At least one valid article is required' });
        return;
      }

      const ai = getGeminiClient();
      const { EXPOUND_MODEL } = loadModelsConfig();
      if (!ai) {
        res.status(503).json({
          error: 'GEMINI_API_KEY is not configured in environment variables on the server.',
          model: EXPOUND_MODEL,
        });
        return;
      }

      try {
        const listing = safeArticles
          .map(
            (a, idx) =>
              `Article ${idx + 1}: ${a.title || 'Source'} (${a.siteName || 'Web'})\nSnippet: ${a.summary || 'Related explanatory source.'}`
          )
          .join('\n\n');

        const prompt = [
          `Course/Page: ${typeof title === 'string' && title.trim() ? title.slice(0, 200) : 'Course'}`,
          typeof targetParagraph === 'string' && targetParagraph.trim()
            ? `Concept from paragraph:\n${targetParagraph.slice(0, 1500)}`
            : '',
          `Related articles:\n${listing}`,
        ]
          .filter(Boolean)
          .join('\n\n');

        const response = await ai.models.generateContent({
          model: EXPOUND_MODEL,
          contents: prompt,
          config: {
            systemInstruction:
              'Synthesize the main explanations across these related articles in warm, conversational spoken language for a learner listening on headphones. Write 3 to 5 clear sentences under 115 words total. Mention 1 or 2 of the sources naturally so they know what each adds. Do NOT use bullet points, numbered lists, URLs, bracketed citations, or markdown formatting.',
            tools: [{ googleSearch: {} }],
          },
        });

        const summary = cleanTextDeterministic(response.text || '').replace(/\s+/g, ' ').trim();
        if (!summary) {
          res.status(502).json({
            error: 'Empty article summary returned by Gemini.',
            model: EXPOUND_MODEL,
          });
          return;
        }
        res.json({ summary, model: EXPOUND_MODEL });
      } catch (err) {
        if (isRateLimitError(err)) {
          res.status(429).json({
            error: 'Rate limit reached, retrying',
            retryAfterMs: 1500,
            model: EXPOUND_MODEL,
          });
          return;
        }
        const info = extractGeminiError(err);
        console.error('Gemini /api/summarize-articles error:', err);
        res.status(info.status).json({ error: info.message, model: EXPOUND_MODEL });
      }
    }
  );

  app.post(
    '/api/summarize',
    requireFirebaseAuth,
    enforceUserRateLimit('ai'),
    enforceDailyAiQuota,
    async (req: Request, res: Response) => {
    const { text, title, headingContext, kind } = req.body ?? {};
    if (typeof text !== 'string' || !text.trim()) {
      res.status(400).json({ error: 'text is required' });
      return;
    }

    const ai = getGeminiClient();
    const { EXPOUND_MODEL } = loadModelsConfig();
    if (!ai) {
      res.status(503).json({
        error: 'GEMINI_API_KEY is not configured in environment variables on the server.',
        model: EXPOUND_MODEL,
      });
      return;
    }

    try {
      const prompt = [
        typeof title === 'string' && title.trim() ? `Course: ${title.slice(0, 200)}` : '',
        typeof headingContext === 'string' && headingContext.trim()
          ? `Section: ${headingContext.slice(0, 200)}`
          : '',
        typeof kind === 'string' && kind.trim() ? `Block type: ${kind.slice(0, 40)}` : '',
        `Paragraph:\n${text.slice(0, 2500)}`,
      ]
        .filter(Boolean)
        .join('\n\n');

      const response = await ai.models.generateContent({
        model: EXPOUND_MODEL,
        contents: prompt,
        config: {
          systemInstruction:
            'Summarize the key takeaway of this paragraph in exactly one clear, plain-text sentence (under 28 words). Do NOT use markdown, bullet points, quotation marks, or extra sentences.',
        },
      });

      const summary = cleanTextDeterministic(response.text || '').replace(/\s+/g, ' ').trim();
      if (!summary) {
        res.status(502).json({ error: 'Empty summary returned by Gemini.', model: EXPOUND_MODEL });
        return;
      }
      res.json({ summary, model: EXPOUND_MODEL });
    } catch (err) {
      if (isRateLimitError(err)) {
        res.status(429).json({
          error: 'Rate limit reached, retrying',
          retryAfterMs: 1500,
          model: EXPOUND_MODEL,
        });
        return;
      }
      const info = extractGeminiError(err);
      console.error('Gemini /api/summarize error:', err);
      res.status(info.status).json({ error: info.message, model: EXPOUND_MODEL });
    }
  });

  app.post(
    '/api/quiz',
    requireFirebaseAuth,
    enforceUserRateLimit('ai'),
    enforceDailyAiQuota,
    async (req: Request, res: Response) => {
    const { paragraphs, title } = req.body ?? {};
    if (!Array.isArray(paragraphs) || paragraphs.length === 0) {
      res.status(400).json({ error: 'paragraphs array is required' });
      return;
    }

    const ai = getGeminiClient();
    if (!ai) {
      res.status(503).json({
        error: 'GEMINI_API_KEY is not configured in environment variables on the server.',
      });
      return;
    }

    const { EXPOUND_MODEL } = loadModelsConfig();
    const excerpt = paragraphs
      .slice(-8)
      .map((p) => String(p).slice(0, 800))
      .join('\n\n');

    try {
      const response = await ai.models.generateContent({
        model: EXPOUND_MODEL,
        contents: `Create exactly 3 short spoken comprehension questions based on this section of "${typeof title === 'string' ? title.slice(0, 200) : 'the course'}". Questions must be conversational and easy to answer aloud in 1 to 2 sentences, with no markdown.\n\nMaterial:\n${excerpt}`,
        config: {
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              questions: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    index: { type: Type.INTEGER },
                    question: { type: Type.STRING },
                    expectedAnswer: { type: Type.STRING },
                  },
                  required: ['index', 'question', 'expectedAnswer'],
                },
              },
            },
            required: ['questions'],
          },
        },
      });

      const parsed = JSON.parse((response.text ?? '{}').trim()) as {
        questions?: Array<{ index?: number; question?: string; expectedAnswer?: string }>;
      };
      const questions = (parsed.questions || []).slice(0, 3).map((q, idx) => ({
        index: idx + 1,
        question: cleanTextDeterministic(String(q.question || '')),
        expectedAnswer: String(q.expectedAnswer || ''),
      }));

      if (questions.length === 0) {
        res.status(500).json({ error: 'Could not generate quiz questions.', model: EXPOUND_MODEL });
        return;
      }

      res.json({ questions, model: EXPOUND_MODEL });
    } catch (err) {
      if (isRateLimitError(err)) {
        res.status(429).json({
          error: 'Rate limit reached, retrying',
          retryAfterMs: 1500,
          model: EXPOUND_MODEL,
        });
        return;
      }
      const info = extractGeminiError(err);
      console.error('Gemini /api/quiz error:', err);
      res.status(info.status).json({ error: info.message, model: EXPOUND_MODEL });
    }
  });

  app.post(
    '/api/quiz/check',
    requireFirebaseAuth,
    enforceUserRateLimit('ai'),
    enforceDailyAiQuota,
    async (req: Request, res: Response) => {
    const { question, expectedAnswer, userAnswer, context } = req.body ?? {};
    if (typeof question !== 'string' || typeof userAnswer !== 'string') {
      res.status(400).json({ error: 'question and userAnswer are required' });
      return;
    }

    const ai = getGeminiClient();
    if (!ai) {
      res.status(503).json({ error: 'GEMINI_API_KEY is not configured.' });
      return;
    }

    const { EXPOUND_MODEL } = loadModelsConfig();

    try {
      const response = await ai.models.generateContent({
        model: EXPOUND_MODEL,
        contents: `Question: ${question.slice(0, 400)}\nExpected key idea: ${String(expectedAnswer || '').slice(0, 500)}\nContext: ${String(context || '').slice(0, 800)}\nStudent spoken answer: ${userAnswer.slice(0, 600)}\n\nEvaluate if the student captured the core idea. Give 1 to 2 short spoken sentences of friendly feedback with no markdown.`,
        config: {
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              correct: { type: Type.BOOLEAN },
              feedback: { type: Type.STRING },
            },
            required: ['correct', 'feedback'],
          },
        },
      });

      const parsed = JSON.parse((response.text ?? '{}').trim()) as {
        correct?: boolean;
        feedback?: string;
      };
      res.json({
        correct: Boolean(parsed.correct),
        feedback: cleanTextDeterministic(
          String(parsed.feedback || 'Good effort. Let us move to the next question.')
        ),
        model: EXPOUND_MODEL,
      });
    } catch (err) {
      if (isRateLimitError(err)) {
        res.status(429).json({
          error: 'Rate limit reached, retrying',
          retryAfterMs: 1500,
          model: EXPOUND_MODEL,
        });
        return;
      }
      const info = extractGeminiError(err);
      console.error('Gemini /api/quiz/check error:', err);
      res.status(info.status).json({ error: info.message, model: EXPOUND_MODEL });
    }
  });

  app.post(
    '/api/tts',
    requireFirebaseAuth,
    enforceUserRateLimit('tts'),
    async (req: Request, res: Response) => {
      const { text, voice, provider, fishVoiceId } = req.body ?? {};
      if (typeof text !== 'string' || !text.trim()) {
        res.status(400).json({ error: 'text is required' });
        return;
      }

      const authUser = res.locals.authUser as AuthenticatedUser;
      const safeText = text.trim().slice(0, 2500);
      const requestedProvider =
        provider === 'fish' || provider === 'gemini' || provider === 'auto' ? provider : 'auto';
      const fishKey = process.env.FISH_AUDIO_API_KEY?.trim();
      const fishModel = process.env.FISH_AUDIO_MODEL?.trim() || DEFAULT_FISH_MODEL;
      const resolvedFishVoiceId =
        sanitizeFishVoiceId(fishVoiceId) || sanitizeFishVoiceId(process.env.FISH_AUDIO_VOICE_ID);

      const shouldUseFish =
        requestedProvider === 'fish' || (requestedProvider === 'auto' && Boolean(fishKey));

      if (shouldUseFish) {
        if (!fishKey) {
          res.status(501).json({
            fallback: 'browser',
            provider: 'fish',
            error: 'FISH_AUDIO_API_KEY is not configured on the server — using free voice fallback.',
            model: fishModel,
          });
          return;
        }

        const quota = consumeDailyTtsQuota(authUser.uid, safeText.length);
        if (!quota.allowed) {
          res.status(429).json({
            fallback: 'browser',
            provider: 'fish',
            quotaExceeded: true,
            retryAfterMs: 0,
            error: quota.error,
            model: fishModel,
          });
          return;
        }

      const fishResult = await synthesizeWithFishAudio({
        text: safeText,
        apiKey: fishKey,
        model: fishModel,
        referenceId: resolvedFishVoiceId || undefined,
      });

      if (fishResult.ok) {
        res.setHeader('X-Voice-Provider', 'fish');
        res.setHeader('X-Gemini-Model', fishModel);
        res.setHeader('X-Gemini-Voice', fishResult.voiceLabel);
        res.setHeader('Content-Type', fishResult.contentType);
        res.send(fishResult.audioBuffer);
        return;
      }

      if (fishResult.status === 429) {
        res.status(429).json({
          fallback: 'browser',
          provider: 'fish',
          error: fishResult.error,
          retryAfterMs: 1500,
          model: fishModel,
        });
        return;
      }

      res.status(fishResult.status).json({
        fallback: 'browser',
        provider: 'fish',
        expired: Boolean(fishResult.expired),
        error: fishResult.error,
        model: fishModel,
      });
      return;
    }

    const ai = getGeminiTtsClient();
    if (!ai) {
      res.status(501).json({
        fallback: 'browser',
        provider: 'gemini',
        error: 'GEMINI_API_KEY is not configured on the server.',
        model: TTS_MODEL,
      });
      return;
    }

    const { VOICE_STYLE } = loadModelsConfig();
    const voiceName =
      typeof voice === 'string' && GEMINI_VOICES.has(voice) ? voice : 'Kore';

    const quota = consumeDailyTtsQuota(authUser.uid, safeText.length);
    if (!quota.allowed) {
      res.status(429).json({
        fallback: 'browser',
        provider: 'gemini',
        quotaExceeded: true,
        retryAfterMs: 0,
        error: quota.error,
        model: TTS_MODEL,
        voice: voiceName,
      });
      return;
    }

    res.setHeader('X-Voice-Provider', 'gemini');
    res.setHeader('X-Gemini-Model', TTS_MODEL);
    res.setHeader('X-Gemini-Voice', voiceName);

    try {
      const response = await ai.models.generateContent({
        model: TTS_MODEL,
        contents: [
          {
            role: 'user',
            parts: [
              {
                text: safeText,
                speechMetadata: {
                  style: VOICE_STYLE,
                },
              },
            ],
          },
        ],
        config: {
          responseModalities: ['AUDIO'],
          speechConfig: {
            voiceConfig: {
              prebuiltVoiceConfig: { voiceName },
            },
          },
        },
      });

      const part = response.candidates?.[0]?.content?.parts?.[0];
      const base64Audio = part?.inlineData?.data;
      const mimeType = String(part?.inlineData?.mimeType || '');
      if (!base64Audio) {
        res.status(502).json({
          fallback: 'browser',
          provider: 'gemini',
          error: 'Gemini TTS returned no audio data in response.',
          model: TTS_MODEL,
          voice: voiceName,
        });
        return;
      }

      const rawBuffer = Buffer.from(base64Audio, 'base64');
      const hasRiffHeader =
        rawBuffer.length >= 12 &&
        rawBuffer.toString('ascii', 0, 4) === 'RIFF' &&
        rawBuffer.toString('ascii', 8, 12) === 'WAVE';

      let outputBuffer = rawBuffer;
      if (
        !hasRiffHeader &&
        (mimeType.includes('pcm') || mimeType.includes('L16') || !mimeType.includes('wav'))
      ) {
        const rateMatch = mimeType.match(/rate=(\d+)/i);
        const sampleRate = rateMatch ? Number(rateMatch[1]) : 24000;
        const numChannels = 1;
        const bitsPerSample = 16;
        const byteRate = sampleRate * numChannels * (bitsPerSample / 8);
        const blockAlign = numChannels * (bitsPerSample / 8);
        const wavHeader = Buffer.alloc(44);
        wavHeader.write('RIFF', 0);
        wavHeader.writeUInt32LE(36 + rawBuffer.length, 4);
        wavHeader.write('WAVE', 8);
        wavHeader.write('fmt ', 12);
        wavHeader.writeUInt32LE(16, 16);
        wavHeader.writeUInt16LE(1, 20);
        wavHeader.writeUInt16LE(numChannels, 22);
        wavHeader.writeUInt32LE(sampleRate, 24);
        wavHeader.writeUInt32LE(byteRate, 28);
        wavHeader.writeUInt16LE(blockAlign, 32);
        wavHeader.writeUInt16LE(bitsPerSample, 34);
        wavHeader.write('data', 36);
        wavHeader.writeUInt32LE(rawBuffer.length, 40);
        outputBuffer = Buffer.concat([wavHeader, rawBuffer]);
      }

      res.setHeader('Content-Type', 'audio/wav');
      res.send(outputBuffer);
    } catch (err) {
      const info = extractGeminiError(err);
      if (isRateLimitError(err)) {
        res.status(429).json({
          fallback: 'browser',
          provider: 'gemini',
          error: 'Rate limit reached, retrying',
          details: info.message,
          retryAfterMs: 1500,
          model: TTS_MODEL,
          voice: voiceName,
        });
        return;
      }
      console.error('Gemini /api/tts error:', err);
      res.status(info.status).json({
        fallback: 'browser',
        provider: 'gemini',
        error: info.message || 'Gemini TTS failed with an unknown error.',
        model: TTS_MODEL,
        voice: voiceName,
      });
    }
  });

  app.post(
    '/api/explore',
    enforceIpRateLimit,
    async (req: Request, res: Response) => {
      try {
        const body = req.body && typeof req.body === 'object' ? req.body : {};
        const query = typeof body.query === 'string' ? body.query : undefined;
        const topic = typeof body.topic === 'string' ? body.topic : undefined;
        const signals = Array.isArray(body.signals) ? body.signals : undefined;
        const refresh = body.refresh === true;
        const feed = await getExploreFeed({ query, topic, signals, refresh });
        res.json(feed);
      } catch (err) {
        const message =
          err instanceof Error ? err.message : 'Could not load Explore picks right now.';
        console.error('Explore /api/explore error:', err);
        res.status(502).json({ error: redactSensitiveText(message) });
      }
    }
  );

  app.post(
    '/api/explore/open',
    enforceIpRateLimit,
    async (req: Request, res: Response) => {
      try {
        const item = req.body?.item;
        const source = await openExploreItemAsCourseSource(item);
        res.json({ source });
      } catch (err) {
        const message =
          err instanceof Error ? err.message : 'Could not prepare this item for listening.';
        console.error('Explore /api/explore/open error:', err);
        res.status(400).json({ error: redactSensitiveText(message) });
      }
    }
  );

  return app;
}
