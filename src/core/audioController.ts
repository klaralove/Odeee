import { fetchTtsAudioBlob, type RateLimitCallback } from './apiClient';
import { addDebugEntry } from './debugLog';
import { cleanTextDeterministic, splitIntoSentences } from './textCleaner';
import type { CourseParagraph, LipSyncFrame, TtsProviderPreference } from './types';

const MIN_SPEED = 0.75;
const MAX_SPEED = 2.0;

export function clampTtsSpeed(speed: number): number {
  if (!Number.isFinite(speed)) return 1.0;
  return Math.min(MAX_SPEED, Math.max(MIN_SPEED, speed));
}

export function clampTtsVolume(volume: number): number {
  if (!Number.isFinite(volume)) return 1.0;
  return Math.min(1, Math.max(0, volume));
}

export function getBrowserVoices(): SpeechSynthesisVoice[] {
  if (typeof window === 'undefined' || !('speechSynthesis' in window)) return [];
  return window.speechSynthesis.getVoices();
}

export interface RankedBrowserVoice {
  voice: SpeechSynthesisVoice;
  score: number;
  tierLabel: 'Recommended' | 'Clear' | 'Standard' | 'Basic';
}

const ROBOTIC_VOICE_RE =
  /espeak|festival|mbrola|speechd|trinoids|zarvox|whisper|cellos|boing|bubbles|bad news|good news|hysterical|bells|albert|fred|bahh|deranged|pipe organ|junior|kathy|princess|ralph|microsoft david|microsoft zira|microsoft mark/i;

const NATURAL_VOICE_RE =
  /natural|neural|online|wavenet|studio|enhanced|premium/i;

const GOOGLE_VOICE_RE = /^google\s+(?:us|uk|australian|indian)?\s*english/i;
const GOOD_OS_VOICE_RE =
  /^(?:samantha|ava|allison|alex|daniel|karen|serena|moira|tessa|kate|oliver|victoria|nicky|aaron)\b/i;

export function scoreBrowserVoice(v: SpeechSynthesisVoice): number {
  const name = v.name || '';
  const lang = (v.lang || '').toLowerCase();
  let score = 0;

  if (lang.startsWith('en-us') || lang.startsWith('en-gb') || lang.startsWith('en_')) {
    score += 100;
  } else if (lang.startsWith('en')) {
    score += 80;
  } else {
    score -= 100;
  }

  if (ROBOTIC_VOICE_RE.test(name)) {
    score -= 120;
  }
  if (NATURAL_VOICE_RE.test(name)) {
    score += 220;
  }
  if (GOOGLE_VOICE_RE.test(name)) {
    score += 180;
  } else if (/^google\b/i.test(name)) {
    score += 120;
  }
  if (GOOD_OS_VOICE_RE.test(name)) {
    score += 110;
  }
  if (!v.localService) {
    score += 40;
  }
  if (v.default && !ROBOTIC_VOICE_RE.test(name)) {
    score += 15;
  }
  return score;
}

export function getRankedBrowserVoices(): RankedBrowserVoice[] {
  const voices = getBrowserVoices();
  return voices
    .map((voice) => {
      const score = scoreBrowserVoice(voice);
      let tierLabel: RankedBrowserVoice['tierLabel'] = 'Standard';
      if (NATURAL_VOICE_RE.test(voice.name) || GOOGLE_VOICE_RE.test(voice.name)) {
        tierLabel = 'Recommended';
      } else if (ROBOTIC_VOICE_RE.test(voice.name)) {
        tierLabel = 'Basic';
      } else if (GOOD_OS_VOICE_RE.test(voice.name)) {
        tierLabel = 'Clear';
      }
      return { voice, score, tierLabel };
    })
    .sort((a, b) => b.score - a.score || a.voice.name.localeCompare(b.voice.name));
}

export function isLowQualityVoiceName(name: string): boolean {
  return ROBOTIC_VOICE_RE.test(name) || /system default/i.test(name);
}

export function resolveBrowserVoice(preferredVoice?: string): {
  voiceObj: SpeechSynthesisVoice | null;
  voiceName: string;
} {
  const voices = getBrowserVoices();
  if (voices.length === 0) {
    return { voiceObj: null, voiceName: 'System default' };
  }
  const match =
    preferredVoice && preferredVoice !== 'default' && preferredVoice !== 'auto'
      ? voices.find((v) => v.name === preferredVoice || v.voiceURI === preferredVoice)
      : undefined;
  const bestRanked = getRankedBrowserVoices()[0]?.voice;
  const chosen = match || bestRanked || voices.find((v) => v.default) || voices[0] || null;
  return {
    voiceObj: chosen,
    voiceName: chosen?.name || 'System default',
  };
}

export interface SpeakOneShotResult {
  completed: boolean;
  source: 'fish' | 'gemini' | 'device';
  voiceName: string;
  error?: string;
}

export interface AudioSpeakOptions {
  baseUrl: string;
  getVoice: () => string;
  getFishVoiceId?: () => string;
  getDeviceVoice?: () => string;
  getStyle: () => string;
  getSpeed: () => number;
  getVolume?: () => number;
  provider: TtsProviderPreference;
  geminiAvailable: boolean;
  fishAvailable?: boolean;
  onLipSync?: (frame: LipSyncFrame) => void;
  onUsingDeviceVoice?: (
    usingDevice: boolean,
    error?: string,
    deviceVoiceName?: string,
    cloudSource?: 'fish' | 'gemini'
  ) => void;
  onRateLimit?: RateLimitCallback;
  onSentenceStart?: (sentenceText: string) => void;
  onWordProgress?: (info: { spokenText: string; charIndex: number; charLength: number }) => void;
  onVoiceUsed?: (voiceName: string) => void;
}

export interface ParagraphPlaybackParams extends AudioSpeakOptions {
  paragraphs: CourseParagraph[];
  startParagraphIndex: number; // 1-based
  startSentenceIndex?: number; // 0-based
  cleanParagraph: (para: CourseParagraph, signal: AbortSignal) => Promise<string>;
  getCachedClean: (para: CourseParagraph) => Promise<string | null>;
  onParagraphStart: (paragraphIndex: number) => void;
  shouldPauseAfterParagraph?: (paragraphIndex: number) => boolean;
}

interface ScheduledPlayback {
  source: AudioBufferSourceNode;
  startTime: number;
  endTime: number;
  done: Promise<boolean>;
}

/**
 * Group sentences into chunks of 2 to 3 sentences.
 */
export function chunkSentences(sentences: string[]): string[] {
  const clean = sentences.map((s) => s.trim()).filter(Boolean);
  if (clean.length === 0) return [];

  const chunks: string[] = [];
  let cursor = 0;
  while (cursor < clean.length) {
    const remaining = clean.length - cursor;
    let count = remaining === 4 ? 2 : Math.min(3, remaining);
    if (count === 3) {
      const len3 =
        clean[cursor].length + clean[cursor + 1].length + clean[cursor + 2].length;
      if (len3 > 1400) count = 2;
    }
    chunks.push(clean.slice(cursor, cursor + count).join(' '));
    cursor += count;
  }
  return chunks;
}

function makeAudioKey(text: string, voice: string, style: string): string {
  return `${voice}::${style}::${text}`;
}

function makeParaKey(rawText: string, voice: string, style: string): string {
  return `${voice}::${style}::PARA::${rawText}`;
}

function resolveCacheVoiceKey(options: AudioSpeakOptions): string {
  const pref = options.provider;
  if (pref === 'fish' || (pref === 'auto' && options.fishAvailable)) {
    const fid = options.getFishVoiceId?.().trim() || 'default';
    return `fish:${fid}`;
  }
  if (pref === 'browser') {
    return `browser:${options.getDeviceVoice?.() || 'auto'}`;
  }
  return `gemini:${options.getVoice()}`;
}

interface WordSlot {
  startRatio: number;
  endRatio: number;
  charIndex: number;
  charLength: number;
}

function computeWordSchedule(text: string): WordSlot[] {
  const slots: Array<{ weight: number; charIndex: number; charLength: number }> = [];
  const re = /\S+/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(text)) !== null) {
    const token = m[0];
    let weight = Math.max(2, token.replace(/[^a-zA-Z0-9]/g, '').length || token.length);
    if (/[,;:]$/.test(token)) weight += 3;
    else if (/[.?!]$/.test(token)) weight += 6;
    slots.push({ weight, charIndex: m.index, charLength: token.length });
  }
  if (slots.length === 0) return [];
  const totalWeight = slots.reduce((sum, s) => sum + s.weight, 0) || 1;
  let acc = 0;
  return slots.map((s) => {
    const startRatio = acc / totalWeight;
    acc += s.weight;
    const endRatio = acc / totalWeight;
    return {
      startRatio,
      endRatio,
      charIndex: s.charIndex,
      charLength: s.charLength,
    };
  });
}

export class AudioController {
  private requestId = 0;
  private audioCtx: AudioContext | null = null;
  private analyser: AnalyserNode | null = null;
  private gainNode: GainNode | null = null;
  private currentVolume = 1.0;
  private activeSources = new Set<AudioBufferSourceNode>();
  private activeAudioElement: HTMLAudioElement | null = null;
  private activeTimers = new Set<ReturnType<typeof setTimeout>>();
  private activeAbort: AbortController | null = null;
  private resolveWaiters = new Set<() => void>();
  private rafId: number | null = null;
  private activePlaying = false;

  // Persistent audio cache by text + voice + style (never plays across voices)
  private ttsAudioCache = new Map<string, ArrayBuffer>();
  private ttsProviderCache = new Map<string, 'fish' | 'gemini'>();
  private paragraphChunksCache = new Map<string, string[]>();
  private pendingTtsRequests = new Map<
    string,
    Promise<{
      bytes: ArrayBuffer | null;
      error?: string;
      voice?: string;
      provider?: 'fish' | 'gemini';
    }>
  >();
  private preloadedAudioKeys = new Set<string>();
  private preloadedParaKeys = new Set<string>();

  // Exponential smoothing & silence tracking state
  private smoothedOpenness = 0;
  private smoothedSpread = 0;
  private lastAboveThresholdAt = 0;

  // speechSynthesis onboundary state
  private synthWordPeak = 0;
  private synthWordAt = 0;

  public getCurrentRequestId(): number {
    return this.requestId;
  }

  public isPlaying(): boolean {
    return this.activePlaying;
  }

  public setVolume(volume: number): void {
    const clamped = clampTtsVolume(volume);
    this.currentVolume = clamped;
    if (this.gainNode && this.audioCtx) {
      this.gainNode.gain.setTargetAtTime(clamped, this.audioCtx.currentTime, 0.015);
    }
    if (this.activeAudioElement) {
      this.activeAudioElement.volume = clamped;
    }
  }

  /**
   * Clear any preloaded next-chunk audio and pending TTS fetch deduplication entries.
   * Existing played entries remain safely keyed by voice + style.
   */
  public clearPreloaded(): void {
    this.pendingTtsRequests.clear();
    for (const audioKey of this.preloadedAudioKeys) {
      this.ttsAudioCache.delete(audioKey);
    }
    this.preloadedAudioKeys.clear();
    for (const paraKey of this.preloadedParaKeys) {
      this.paragraphChunksCache.delete(paraKey);
    }
    this.preloadedParaKeys.clear();
  }

  private ensureAudioGraph(): { ctx: AudioContext; analyser: AnalyserNode } | null {
    if (typeof window === 'undefined') return null;
    const AudioCtx = window.AudioContext || (window as any).webkitAudioContext;
    if (!AudioCtx) return null;

    if (!this.audioCtx) {
      this.audioCtx = new AudioCtx();
    }
    if (this.audioCtx.state === 'suspended') {
      void this.audioCtx.resume().catch(() => undefined);
    }
    if (!this.gainNode) {
      this.gainNode = this.audioCtx.createGain();
      this.gainNode.gain.value = this.currentVolume;
      this.gainNode.connect(this.audioCtx.destination);
    }
    if (!this.analyser) {
      this.analyser = this.audioCtx.createAnalyser();
      this.analyser.fftSize = 512;
      this.analyser.smoothingTimeConstant = 0;
      this.analyser.connect(this.gainNode);
    }
    return { ctx: this.audioCtx, analyser: this.analyser };
  }

  private clearAllTimers(): void {
    for (const t of this.activeTimers) {
      clearTimeout(t);
    }
    this.activeTimers.clear();
  }

  private scheduleTimer(fn: () => void, delayMs: number, myReqId: number): void {
    const timer = setTimeout(() => {
      this.activeTimers.delete(timer);
      if (this.requestId === myReqId) {
        fn();
      }
    }, Math.max(0, delayMs));
    this.activeTimers.add(timer);
  }

  private stopLipSyncLoop(onLipSync?: (frame: LipSyncFrame) => void): void {
    if (this.rafId !== null) {
      cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
    this.smoothedOpenness = 0;
    this.smoothedSpread = 0;
    this.synthWordPeak = 0;
    onLipSync?.({ openness: 0, spread: 0 });
  }

  /**
   * Stops ALL current audio (Web Audio sources, any HTMLAudioElement, speechSynthesis),
   * aborts pending requests, and invalidates in-flight request IDs.
   */
  public stop(onLipSync?: (frame: LipSyncFrame) => void): void {
    this.requestId++;
    this.activePlaying = false;
    this.clearAllTimers();
    this.pendingTtsRequests.clear();

    if (this.activeAbort) {
      this.activeAbort.abort();
      this.activeAbort = null;
    }

    if (this.activeAudioElement) {
      try {
        this.activeAudioElement.pause();
        this.activeAudioElement.src = '';
      } catch {
        // ignore
      }
      this.activeAudioElement = null;
    }

    for (const source of this.activeSources) {
      try {
        source.onended = null;
        source.stop();
        source.disconnect();
      } catch {
        // ignore
      }
    }
    this.activeSources.clear();

    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      try {
        window.speechSynthesis.cancel();
      } catch {
        // ignore
      }
    }

    this.stopLipSyncLoop(onLipSync);

    const waiters = Array.from(this.resolveWaiters);
    this.resolveWaiters.clear();
    for (const resolve of waiters) {
      resolve();
    }
  }

  private beginRequest(): { reqId: number; signal: AbortSignal } {
    this.stop();
    const reqId = this.requestId;
    const controller = new AbortController();
    this.activeAbort = controller;
    this.activePlaying = true;
    return { reqId, signal: controller.signal };
  }

  private async fetchOrCachedTts(
    text: string,
    voice: string,
    style: string,
    options: AudioSpeakOptions,
    signal?: AbortSignal
  ): Promise<{
    bytes: ArrayBuffer | null;
    error?: string;
    voice?: string;
    provider?: 'fish' | 'gemini';
    fromCache?: boolean;
  }> {
    const cleanText = text.trim();
    if (!cleanText || signal?.aborted) return { bytes: null };

    const tryFish =
      options.provider === 'fish' ||
      (options.provider === 'auto' && Boolean(options.fishAvailable));
    const tryGemini =
      !tryFish &&
      (options.provider === 'gemini' ||
        (options.provider === 'auto' && options.geminiAvailable));

    if (!tryFish && !tryGemini) {
      return {
        bytes: null,
        error:
          options.provider === 'browser'
            ? undefined
            : 'No cloud voice key configured — using free device voice.',
      };
    }

    const cacheVoice = resolveCacheVoiceKey(options);
    const cacheKey = makeAudioKey(cleanText, cacheVoice, style);
    const expectedPrefix = `${cacheVoice}::${style}::`;
    if (cacheKey.startsWith(expectedPrefix)) {
      const cached = this.ttsAudioCache.get(cacheKey);
      if (cached) {
        return {
          bytes: cached,
          voice,
          provider: this.ttsProviderCache.get(cacheKey) || (tryFish ? 'fish' : 'gemini'),
          fromCache: true,
        };
      }
    }

    const inflight = this.pendingTtsRequests.get(cacheKey);
    if (inflight) {
      return inflight;
    }

    const reqPromise = fetchTtsAudioBlob(options.baseUrl, {
      text: cleanText,
      voice,
      provider: options.provider === 'browser' ? 'auto' : options.provider,
      fishVoiceId: options.getFishVoiceId?.(),
      signal,
      onRateLimit: options.onRateLimit,
    })
      .then(async (res) => {
        this.pendingTtsRequests.delete(cacheKey);
        if (signal?.aborted) {
          return { bytes: null };
        }
        if (!res.blob) {
          return {
            bytes: null,
            error: res.error,
            voice: res.voice || voice,
            provider: res.provider,
          };
        }
        const buf = await res.blob.arrayBuffer();
        if (signal?.aborted) {
          return { bytes: null };
        }
        const usedProvider = res.provider || (tryFish ? 'fish' : 'gemini');
        const effectiveVoice = res.voice || voice;
        this.ttsAudioCache.set(cacheKey, buf);
        this.ttsProviderCache.set(cacheKey, usedProvider);
        return { bytes: buf, voice: effectiveVoice, provider: usedProvider };
      })
      .catch((err) => {
        this.pendingTtsRequests.delete(cacheKey);
        if (err instanceof DOMException && err.name === 'AbortError') {
          return { bytes: null };
        }
        return {
          bytes: null,
          error: err instanceof Error ? `HTTP 0: ${err.message}` : String(err),
          voice,
          provider: (tryFish ? 'fish' : 'gemini') as 'fish' | 'gemini',
        };
      });

    this.pendingTtsRequests.set(cacheKey, reqPromise);
    return reqPromise;
  }

  private async decodeTtsAudio(
    bytes: ArrayBuffer | null,
    reqId: number
  ): Promise<{ buffer: AudioBuffer | null; decodeError?: string }> {
    if (!bytes || this.requestId !== reqId) return { buffer: null };
    const graph = this.ensureAudioGraph();
    if (!graph) {
      return { buffer: null, decodeError: 'Web Audio API is unavailable.' };
    }
    try {
      const buffer = await graph.ctx.decodeAudioData(bytes.slice(0));
      if (this.requestId !== reqId) return { buffer: null };
      return { buffer };
    } catch (err) {
      return {
        buffer: null,
        decodeError: `Failed to decode audio: ${err instanceof Error ? err.message : String(err)}`,
      };
    }
  }

  private scheduleBufferNode(
    graph: { ctx: AudioContext; analyser: AnalyserNode },
    audioBuffer: AudioBuffer,
    speed: number,
    desiredStartTime: number,
    myReqId: number,
    onLipSync?: (frame: LipSyncFrame) => void,
    spokenText?: string,
    onWordProgress?: AudioSpeakOptions['onWordProgress']
  ): ScheduledPlayback {
    const clampedSpeed = clampTtsSpeed(speed);
    const startTime = Math.max(graph.ctx.currentTime + 0.01, desiredStartTime);
    const duration = Math.max(0.05, audioBuffer.duration / clampedSpeed);
    const endTime = startTime + duration;

    const source = graph.ctx.createBufferSource();
    source.buffer = audioBuffer;
    source.playbackRate.value = clampedSpeed;
    source.connect(graph.analyser);
    this.activeSources.add(source);

    let settled = false;
    let wordRafId: number | null = null;
    let resolveDone!: (ok: boolean) => void;
    const done = new Promise<boolean>((resolve) => {
      resolveDone = resolve;
    });

    const finish = (ok: boolean) => {
      if (settled) return;
      settled = true;
      if (wordRafId !== null) {
        cancelAnimationFrame(wordRafId);
        wordRafId = null;
      }
      this.activeSources.delete(source);
      this.resolveWaiters.delete(waiter);
      if (this.activeSources.size === 0 || this.requestId !== myReqId) {
        this.stopLipSyncLoop(onLipSync);
      }
      resolveDone(ok && this.requestId === myReqId);
    };

    const waiter = () => finish(false);
    this.resolveWaiters.add(waiter);
    source.onended = () => finish(true);

    if (this.rafId === null) {
      this.startAnalyserLipSyncLoop(graph.ctx, graph.analyser, myReqId, onLipSync);
    }

    if (spokenText && onWordProgress) {
      const schedule = computeWordSchedule(spokenText);
      if (schedule.length > 0) {
        let lastWordIdx = -1;
        const trackWord = () => {
          if (settled || this.requestId !== myReqId) return;
          const now = graph.ctx.currentTime;
          if (now >= startTime && now <= endTime) {
            const ratio = Math.min(1, Math.max(0, (now - startTime) / duration));
            let foundIdx = schedule.length - 1;
            for (let k = 0; k < schedule.length; k++) {
              if (ratio <= schedule[k].endRatio) {
                foundIdx = k;
                break;
              }
            }
            if (foundIdx !== lastWordIdx) {
              lastWordIdx = foundIdx;
              const slot = schedule[foundIdx];
              onWordProgress({
                spokenText,
                charIndex: slot.charIndex,
                charLength: slot.charLength,
              });
            }
          }
          if (!settled && this.requestId === myReqId) {
            wordRafId = requestAnimationFrame(trackWord);
          }
        };
        wordRafId = requestAnimationFrame(trackWord);
      }
    }

    source.start(startTime);
    return { source, startTime, endTime, done };
  }

  private async playChunkSequence(
    chunkTexts: string[],
    voice: string,
    style: string,
    options: AudioSpeakOptions,
    reqId: number,
    signal: AbortSignal,
    firstChunkPrestartedPromise?: Promise<{
      bytes: ArrayBuffer | null;
      error?: string;
      provider?: 'fish' | 'gemini';
      voice?: string;
    }>,
    onFirstChunkPlaying?: () => void
  ): Promise<{
    completed: boolean;
    allUsedCloud: boolean;
    usedSource: 'fish' | 'gemini' | 'device';
    usedVoiceName: string;
    lastError?: string;
  }> {
    const validChunks = chunkTexts.map((t) => t.trim()).filter(Boolean);
    if (validChunks.length === 0) {
      return {
        completed: true,
        allUsedCloud: true,
        usedSource: options.provider === 'fish' ? 'fish' : 'gemini',
        usedVoiceName: voice,
      };
    }

    const prepareSegment = async (
      idx: number
    ): Promise<{
      text: string;
      buffer: AudioBuffer | null;
      error?: string;
      provider?: 'fish' | 'gemini';
      voice?: string;
    }> => {
      const text = validChunks[idx];
      const fetched =
        idx === 0 && firstChunkPrestartedPromise
          ? await firstChunkPrestartedPromise
          : await this.fetchOrCachedTts(text, voice, style, options, signal);
      if (this.requestId !== reqId) return { text, buffer: null };
      if (!fetched.bytes) {
        return { text, buffer: null, error: fetched.error, provider: fetched.provider, voice: fetched.voice };
      }
      const { buffer, decodeError } = await this.decodeTtsAudio(fetched.bytes, reqId);
      return {
        text,
        buffer,
        error: decodeError,
        provider: fetched.provider,
        voice: fetched.voice,
      };
    };

    let currentPromise: Promise<{
      text: string;
      buffer: AudioBuffer | null;
      error?: string;
      provider?: 'fish' | 'gemini';
      voice?: string;
    }> | null = prepareSegment(0);
    let preScheduled: ScheduledPlayback | null = null;
    let loggedVoiceState: 'fish' | 'gemini' | 'device' | null = null;
    let allUsedCloud = true;
    let usedSource: 'fish' | 'gemini' | 'device' =
      options.provider === 'fish' || (options.provider === 'auto' && options.fishAvailable)
        ? 'fish'
        : 'gemini';
    let usedVoiceName = usedSource === 'fish' ? 'Fish Audio' : voice;
    let lastError: string | undefined;

    for (let i = 0; i < validChunks.length; i++) {
      if (this.requestId !== reqId) {
        return { completed: false, allUsedCloud: false, usedSource, usedVoiceName, lastError };
      }

      const seg = await currentPromise;
      if (this.requestId !== reqId) {
        return { completed: false, allUsedCloud: false, usedSource, usedVoiceName, lastError };
      }
      if (!seg) continue;

      const nextPromise = i + 1 < validChunks.length ? prepareSegment(i + 1) : null;

      if (seg.buffer) {
        const graph = this.ensureAudioGraph();
        if (!graph) {
          return { completed: false, allUsedCloud: false, usedSource, usedVoiceName, lastError };
        }

        const segProvider: 'fish' | 'gemini' = seg.provider === 'fish' ? 'fish' : 'gemini';
        usedSource = segProvider;
        usedVoiceName = seg.voice || (segProvider === 'fish' ? 'Fish Audio' : voice);
        options.onUsingDeviceVoice?.(false, undefined, usedVoiceName, segProvider);
        if (loggedVoiceState !== segProvider) {
          loggedVoiceState = segProvider;
          addDebugEntry(
            'voice',
            segProvider === 'fish' ? `Fish Audio: ${usedVoiceName}` : `Gemini voice: ${usedVoiceName}`,
            true
          );
        }

        const playback =
          preScheduled ||
          this.scheduleBufferNode(
            graph,
            seg.buffer,
            options.getSpeed(),
            graph.ctx.currentTime + 0.015,
            reqId,
            options.onLipSync,
            seg.text,
            options.onWordProgress
          );
        preScheduled = null;

        if (i === 0) {
          onFirstChunkPlaying?.();
        }
        options.onSentenceStart?.(seg.text);

        if (nextPromise) {
          void nextPromise.then((nextSeg) => {
            if (
              this.requestId !== reqId ||
              !nextSeg?.buffer ||
              !this.audioCtx ||
              !this.analyser
            ) {
              return;
            }
            preScheduled = this.scheduleBufferNode(
              { ctx: this.audioCtx, analyser: this.analyser },
              nextSeg.buffer,
              options.getSpeed(),
              playback.endTime,
              reqId,
              options.onLipSync,
              nextSeg.text,
              options.onWordProgress
            );
          });
        }

        const ok = await playback.done;
        if (!ok || this.requestId !== reqId) {
          return { completed: false, allUsedCloud: false, usedSource, usedVoiceName, lastError };
        }
      } else {
        preScheduled = null;
        allUsedCloud = false;
        usedSource = 'device';
        const errMsg =
          options.provider === 'browser'
            ? undefined
            : seg.error || 'Voice API unavailable';
        lastError = errMsg;
        const preferredDeviceVoice = options.getDeviceVoice?.() || voice;
        const { voiceName: deviceVoiceName } = resolveBrowserVoice(preferredDeviceVoice);
        usedVoiceName = deviceVoiceName;
        options.onUsingDeviceVoice?.(true, errMsg, deviceVoiceName);
        if (loggedVoiceState !== 'device') {
          loggedVoiceState = 'device';
          addDebugEntry(
            'voice',
            errMsg
              ? `Device voice: ${deviceVoiceName} (${errMsg})`
              : `Device voice: ${deviceVoiceName}`,
            true
          );
        }

        if (i === 0) {
          onFirstChunkPlaying?.();
        }
        options.onSentenceStart?.(seg.text);

        const ok = await this.playWithSpeechSynthesis(
          seg.text,
          preferredDeviceVoice,
          options,
          reqId
        );
        if (!ok || this.requestId !== reqId) {
          return { completed: false, allUsedCloud: false, usedSource, usedVoiceName, lastError };
        }
      }

      currentPromise = nextPromise;
    }

    return {
      completed: this.requestId === reqId,
      allUsedCloud,
      usedSource,
      usedVoiceName,
      lastError,
    };
  }

  /**
   * Speak one-off text (Expound explanation, "Shall I continue?", Quiz, Voice Preview).
   * Always stops existing audio first, gets a unique requestId, and uses the selected Gemini voice.
   */
  public async speakOneShot(
    text: string,
    options: AudioSpeakOptions
  ): Promise<SpeakOneShotResult> {
    const clean = text.trim();
    const voice = options.getVoice();
    if (!clean) {
      return { completed: true, source: 'gemini', voiceName: voice };
    }

    const { reqId, signal } = this.beginRequest();
    if (options.getVolume) {
      this.setVolume(options.getVolume());
    }
    const style = options.getStyle();
    options.onVoiceUsed?.(voice);

    const sentences = splitIntoSentences(clean);
    const first = sentences[0] || clean;
    const chunks = sentences.length > 1 ? [first, ...chunkSentences(sentences.slice(1))] : [first];

    try {
      const res = await this.playChunkSequence(
        chunks,
        voice,
        style,
        options,
        reqId,
        signal
      );
      return {
        completed: res.completed,
        source: res.usedSource,
        voiceName: res.usedVoiceName,
        error: res.lastError,
      };
    } finally {
      if (this.requestId === reqId) {
        this.activePlaying = false;
        this.stopLipSyncLoop(options.onLipSync);
      }
    }
  }

  /**
   * Preload next paragraph's first sentence into the persistent cache while current paragraph plays.
   */
  private preloadNextParagraph(
    nextPara: CourseParagraph | undefined,
    cacheVoiceKey: string,
    voice: string,
    style: string,
    params: ParagraphPlaybackParams,
    signal: AbortSignal,
    reqId: number
  ): void {
    if (!nextPara || signal.aborted || this.requestId !== reqId) return;
    const paraKey = makeParaKey(nextPara.rawText, cacheVoiceKey, style);
    if (this.paragraphChunksCache.has(paraKey)) return;

    void (async () => {
      try {
        let cleaned = await params.getCachedClean(nextPara);
        if (!cleaned && !signal.aborted && this.requestId === reqId) {
          cleaned = await params.cleanParagraph(nextPara, signal);
        }
        if (!cleaned || signal.aborted || this.requestId !== reqId) return;
        const sentences = splitIntoSentences(cleaned);
        const s1 = sentences[0] || cleanTextDeterministic(nextPara.rawText);
        if (s1 && !signal.aborted && this.requestId === reqId) {
          const audioKey = makeAudioKey(s1, cacheVoiceKey, style);
          if (!this.ttsAudioCache.has(audioKey)) {
            this.preloadedAudioKeys.add(audioKey);
            await this.fetchOrCachedTts(s1, voice, style, params, signal);
          }
        }
      } catch {
        // ignore preload failures
      }
    })();
  }

  /**
   * Play paragraphs starting at startParagraphIndex.
   * For each paragraph:
   * - Replays from cache with 0 network requests if same paragraph text + voice + style.
   * - Otherwise starts cleanup + first sentence TTS concurrently; if cleanup > 1.5s, speaks uncleaned S1.
   * - Remaining sentences play in 2-3 sentence gapless chunks while preloading the next paragraph's S1.
   */
  public async playParagraphs(params: ParagraphPlaybackParams): Promise<boolean> {
    const { reqId, signal } = this.beginRequest();
    if (params.getVolume) {
      this.setVolume(params.getVolume());
    }
    const { paragraphs, startParagraphIndex, startSentenceIndex = 0 } = params;

    try {
      for (let idx = Math.max(1, startParagraphIndex); idx <= paragraphs.length; idx++) {
        if (this.requestId !== reqId) return false;
        const para = paragraphs[idx - 1];
        if (!para) continue;

        params.onParagraphStart(para.index);

        const activeVoice = params.getVoice();
        const cacheVoiceKey = resolveCacheVoiceKey(params);
        const style = params.getStyle();
        params.onVoiceUsed?.(activeVoice);

        const paraKey = makeParaKey(para.rawText, cacheVoiceKey, style);
        const isFirstResumedMidPara = idx === startParagraphIndex && startSentenceIndex > 0;

        // 1. Exact full-paragraph cache hit -> zero network requests
        const cachedChunks = !isFirstResumedMidPara
          ? this.paragraphChunksCache.get(paraKey)
          : undefined;
        const allCachedInBytes =
          cachedChunks &&
          cachedChunks.length > 0 &&
          cachedChunks.every((c) => {
            const key = makeAudioKey(c, cacheVoiceKey, style);
            return (
              key.startsWith(`${cacheVoiceKey}::${style}::`) && this.ttsAudioCache.has(key)
            );
          });

        if (cachedChunks && allCachedInBytes) {
          for (const c of cachedChunks) {
            this.preloadedAudioKeys.delete(makeAudioKey(c, cacheVoiceKey, style));
          }
          const { completed } = await this.playChunkSequence(
            cachedChunks,
            activeVoice,
            style,
            params,
            reqId,
            signal,
            undefined,
            () => {
              this.preloadNextParagraph(
                paragraphs[idx],
                cacheVoiceKey,
                activeVoice,
                style,
                params,
                signal,
                reqId
              );
            }
          );
          if (!completed || this.requestId !== reqId) return false;
          if (params.shouldPauseAfterParagraph?.(para.index)) return true;
          continue;
        }

        // 2. Check local cleaned cache first (instant)
        const storedClean = await params.getCachedClean(para);
        if (this.requestId !== reqId) return false;

        let s1Text: string;
        let firstTtsPromise: Promise<{
          bytes: ArrayBuffer | null;
          error?: string;
          provider?: 'fish' | 'gemini';
          voice?: string;
        }>;
        let cleanPromise: Promise<string>;
        let usedUncleanedS1 = false;

        const sliceFromSentence = (sents: string[]) => {
          if (!isFirstResumedMidPara || sents.length === 0) return sents;
          const safeIndex = Math.min(startSentenceIndex, sents.length - 1);
          return sents.slice(safeIndex);
        };

        if (storedClean) {
          cleanPromise = Promise.resolve(storedClean);
          const sents = splitIntoSentences(storedClean);
          const sliced = sliceFromSentence(sents);
          s1Text = sliced[0] || storedClean;
          firstTtsPromise = this.fetchOrCachedTts(s1Text, activeVoice, style, params, signal);
        } else {
          // Run text cleanup AND first TTS request concurrently; 1.5s timeout on cleanup
          const uncleanedSents = splitIntoSentences(para.rawText);
          const uncleanedSliced = sliceFromSentence(uncleanedSents);
          const uncleanedS1 = uncleanedSliced[0] || para.rawText;

          cleanPromise = params.cleanParagraph(para, signal).catch(() =>
            cleanTextDeterministic(para.rawText)
          );
          const speculativeTtsPromise = this.fetchOrCachedTts(
            uncleanedS1,
            activeVoice,
            style,
            params,
            signal
          );

          const raceOutcome = await Promise.race([
            cleanPromise.then((text) => ({ timedOut: false as const, text })),
            new Promise<{ timedOut: true; text: '' }>((resolve) =>
              setTimeout(() => resolve({ timedOut: true, text: '' }), 1500)
            ),
          ]);
          if (this.requestId !== reqId) return false;

          if (!raceOutcome.timedOut && raceOutcome.text) {
            const sents = splitIntoSentences(raceOutcome.text);
            const sliced = sliceFromSentence(sents);
            s1Text = sliced[0] || uncleanedS1;
            firstTtsPromise =
              s1Text === uncleanedS1
                ? speculativeTtsPromise
                : this.fetchOrCachedTts(s1Text, activeVoice, style, params, signal);
          } else {
            // Cleanup exceeded 1.5s: immediately speak the uncleaned first sentence
            usedUncleanedS1 = true;
            s1Text = uncleanedS1;
            firstTtsPromise = speculativeTtsPromise;
          }
        }

        // Play S1 right away while computing remaining 2-3 sentence chunks from cleaned text
        const {
          bytes: s1Bytes,
          error: s1Error,
          provider: s1Provider,
          voice: s1VoiceLabel,
        } = await firstTtsPromise;
        if (this.requestId !== reqId) return false;

        // Resolve remaining sentences once cleanup finishes (or fallback deterministically)
        const getRemainingChunks = async (): Promise<string[]> => {
          const finalClean = await Promise.race([
            cleanPromise,
            new Promise<string>((resolve) =>
              setTimeout(() => resolve(cleanTextDeterministic(para.rawText)), 2500)
            ),
          ]);
          const cleanSents = splitIntoSentences(finalClean);
          const slicedClean = sliceFromSentence(cleanSents);
          return chunkSentences(slicedClean.slice(1));
        };

        const remainingChunksPromise = getRemainingChunks();
        const { buffer: s1Buffer, decodeError: s1DecodeError } = await this.decodeTtsAudio(
          s1Bytes,
          reqId
        );
        if (this.requestId !== reqId) return false;

        let s1EndTime = 0;
        let usedCloudForPara = true;

        if (s1Buffer) {
          const graph = this.ensureAudioGraph();
          if (!graph) return false;
          this.preloadedAudioKeys.delete(makeAudioKey(s1Text, cacheVoiceKey, style));
          const cloudSource: 'fish' | 'gemini' = s1Provider === 'fish' ? 'fish' : 'gemini';
          const cloudVoiceLabel =
            s1VoiceLabel || (cloudSource === 'fish' ? 'Fish Audio' : activeVoice);
          params.onUsingDeviceVoice?.(false, undefined, cloudVoiceLabel, cloudSource);
          addDebugEntry(
            'voice',
            cloudSource === 'fish'
              ? `Fish Audio: ${cloudVoiceLabel}`
              : `Gemini voice: ${cloudVoiceLabel}`,
            true
          );

          const playback = this.scheduleBufferNode(
            graph,
            s1Buffer,
            params.getSpeed(),
            graph.ctx.currentTime + 0.015,
            reqId,
            params.onLipSync,
            s1Text,
            params.onWordProgress
          );
          s1EndTime = playback.endTime;
          params.onSentenceStart?.(s1Text);

          // Preload next paragraph's first sentence while current paragraph plays
          this.preloadNextParagraph(
            paragraphs[idx],
            cacheVoiceKey,
            activeVoice,
            style,
            params,
            signal,
            reqId
          );

          // While S1 plays, start generating Chunk 1 (and schedule gaplessly onto S1.endTime)
          const remainingChunks = await remainingChunksPromise;
          if (this.requestId !== reqId) return false;

          let preScheduledFirstRem: ScheduledPlayback | null = null;
          let firstRemPromise: Promise<{
            bytes: ArrayBuffer | null;
            error?: string;
            provider?: 'fish' | 'gemini';
            voice?: string;
          }> | null = null;
          if (remainingChunks.length > 0) {
            firstRemPromise = this.fetchOrCachedTts(
              remainingChunks[0],
              activeVoice,
              style,
              params,
              signal
            );
            void firstRemPromise.then(async (res) => {
              if (this.requestId !== reqId || !res.bytes) return;
              const { buffer } = await this.decodeTtsAudio(res.bytes, reqId);
              if (
                this.requestId !== reqId ||
                !buffer ||
                !this.audioCtx ||
                !this.analyser
              ) {
                return;
              }
              preScheduledFirstRem = this.scheduleBufferNode(
                { ctx: this.audioCtx, analyser: this.analyser },
                buffer,
                params.getSpeed(),
                s1EndTime,
                reqId,
                params.onLipSync,
                remainingChunks[0],
                params.onWordProgress
              );
            });
          }

          const s1Ok = await playback.done;
          if (!s1Ok || this.requestId !== reqId) return false;

          if (remainingChunks.length > 0) {
            const { completed: remDone, allUsedCloud: remUsedCloud } =
              await this.playRemainingWithPreScheduled(
                remainingChunks,
                activeVoice,
                style,
                params,
                reqId,
                signal,
                preScheduledFirstRem,
                firstRemPromise
              );
            if (!remDone || this.requestId !== reqId) return false;
            usedCloudForPara = usedCloudForPara && remUsedCloud;
          }

          if (!isFirstResumedMidPara && usedCloudForPara && !usedUncleanedS1) {
            this.paragraphChunksCache.set(paraKey, [s1Text, ...remainingChunks]);
          }
        } else {
          // Cloud TTS unavailable or key expired -> fall back to best available free device voice
          const errMsg = s1Error || s1DecodeError || 'Cloud voice unavailable';
          const preferredDeviceVoice = params.getDeviceVoice?.() || activeVoice;
          const { voiceName: deviceVoiceName } = resolveBrowserVoice(preferredDeviceVoice);
          params.onUsingDeviceVoice?.(true, errMsg, deviceVoiceName);
          addDebugEntry('voice', `Device voice: ${deviceVoiceName} (${errMsg})`, false);

          this.preloadNextParagraph(
            paragraphs[idx],
            cacheVoiceKey,
            activeVoice,
            style,
            params,
            signal,
            reqId
          );
          params.onSentenceStart?.(s1Text);
          const s1Ok = await this.playWithSpeechSynthesis(
            s1Text,
            preferredDeviceVoice,
            params,
            reqId
          );
          if (!s1Ok || this.requestId !== reqId) return false;

          const remainingChunks = await remainingChunksPromise;
          if (this.requestId !== reqId) return false;
          for (const rem of remainingChunks) {
            if (this.requestId !== reqId) return false;
            params.onSentenceStart?.(rem);
            const ok = await this.playWithSpeechSynthesis(
              rem,
              preferredDeviceVoice,
              params,
              reqId
            );
            if (!ok || this.requestId !== reqId) return false;
          }
        }

        if (params.shouldPauseAfterParagraph?.(para.index)) {
          return true;
        }
      }

      return this.requestId === reqId;
    } finally {
      if (this.requestId === reqId) {
        this.activePlaying = false;
        this.stopLipSyncLoop(params.onLipSync);
      }
    }
  }

  private async playRemainingWithPreScheduled(
    chunks: string[],
    voice: string,
    style: string,
    options: AudioSpeakOptions,
    reqId: number,
    signal: AbortSignal,
    initialPreScheduled: ScheduledPlayback | null,
    initialPromise: Promise<{
      bytes: ArrayBuffer | null;
      error?: string;
      provider?: 'fish' | 'gemini';
      voice?: string;
    }> | null
  ): Promise<{ completed: boolean; allUsedCloud: boolean }> {
    const prepareSegment = async (
      idx: number
    ): Promise<{
      text: string;
      buffer: AudioBuffer | null;
      error?: string;
      provider?: 'fish' | 'gemini';
      voice?: string;
    }> => {
      const text = chunks[idx];
      const fetched =
        idx === 0 && initialPromise
          ? await initialPromise
          : await this.fetchOrCachedTts(text, voice, style, options, signal);
      if (this.requestId !== reqId) return { text, buffer: null };
      if (!fetched.bytes) {
        return { text, buffer: null, error: fetched.error, provider: fetched.provider, voice: fetched.voice };
      }
      const { buffer, decodeError } = await this.decodeTtsAudio(fetched.bytes, reqId);
      return {
        text,
        buffer,
        error: decodeError,
        provider: fetched.provider,
        voice: fetched.voice,
      };
    };

    let preScheduled = initialPreScheduled;
    let currentPromise: Promise<{
      text: string;
      buffer: AudioBuffer | null;
      error?: string;
      provider?: 'fish' | 'gemini';
      voice?: string;
    }> | null = preScheduled ? null : prepareSegment(0);
    let allUsedCloud = true;

    for (let i = 0; i < chunks.length; i++) {
      if (this.requestId !== reqId) return { completed: false, allUsedCloud: false };

      let playback: ScheduledPlayback | null = null;
      let segText = chunks[i];
      let segError: string | undefined;
      let segProvider: 'fish' | 'gemini' | undefined;
      let segVoiceLabel: string | undefined;

      if (i === 0 && preScheduled) {
        playback = preScheduled;
        preScheduled = null;
        if (initialPromise) {
          const resolvedInit = await initialPromise;
          segProvider = resolvedInit.provider;
          segVoiceLabel = resolvedInit.voice;
        }
      } else {
        const seg = await (currentPromise || prepareSegment(i));
        if (this.requestId !== reqId) return { completed: false, allUsedCloud: false };
        segText = seg.text;
        segError = seg.error;
        segProvider = seg.provider;
        segVoiceLabel = seg.voice;
        if (seg.buffer) {
          const graph = this.ensureAudioGraph();
          if (!graph) return { completed: false, allUsedCloud: false };
          playback =
            preScheduled ||
            this.scheduleBufferNode(
              graph,
              seg.buffer,
              options.getSpeed(),
              graph.ctx.currentTime + 0.015,
              reqId,
              options.onLipSync,
              segText,
              options.onWordProgress
            );
          preScheduled = null;
        }
      }

      const nextPromise = i + 1 < chunks.length ? prepareSegment(i + 1) : null;

      if (playback) {
        const usedCloud: 'fish' | 'gemini' = segProvider === 'fish' ? 'fish' : 'gemini';
        const usedLabel = segVoiceLabel || (usedCloud === 'fish' ? 'Fish Audio' : voice);
        options.onUsingDeviceVoice?.(false, undefined, usedLabel, usedCloud);
        options.onSentenceStart?.(segText);

        if (nextPromise) {
          const endTime = playback.endTime;
          void nextPromise.then((nextSeg) => {
            if (
              this.requestId !== reqId ||
              !nextSeg?.buffer ||
              !this.audioCtx ||
              !this.analyser
            ) {
              return;
            }
            preScheduled = this.scheduleBufferNode(
              { ctx: this.audioCtx, analyser: this.analyser },
              nextSeg.buffer,
              options.getSpeed(),
              endTime,
              reqId,
              options.onLipSync,
              nextSeg.text,
              options.onWordProgress
            );
          });
        }

        const ok = await playback.done;
        if (!ok || this.requestId !== reqId) return { completed: false, allUsedCloud: false };
      } else {
        preScheduled = null;
        allUsedCloud = false;
        const errMsg =
          options.provider === 'browser'
            ? undefined
            : segError || 'Voice API unavailable';
        const preferredDeviceVoice = options.getDeviceVoice?.() || voice;
        const { voiceName: deviceVoiceName } = resolveBrowserVoice(preferredDeviceVoice);
        options.onUsingDeviceVoice?.(true, errMsg, deviceVoiceName);
        addDebugEntry(
          'voice',
          errMsg
            ? `Device voice: ${deviceVoiceName} (${errMsg})`
            : `Device voice: ${deviceVoiceName}`,
          !errMsg
        );
        options.onSentenceStart?.(segText);
        const ok = await this.playWithSpeechSynthesis(
          segText,
          preferredDeviceVoice,
          options,
          reqId
        );
        if (!ok || this.requestId !== reqId) return { completed: false, allUsedCloud: false };
      }

      currentPromise = nextPromise;
    }

    return { completed: this.requestId === reqId, allUsedCloud };
  }

  private startAnalyserLipSyncLoop(
    ctx: AudioContext,
    analyser: AnalyserNode,
    myReqId: number,
    onLipSync?: (frame: LipSyncFrame) => void
  ): void {
    const timeData = new Uint8Array(analyser.fftSize);
    const freqData = new Uint8Array(analyser.frequencyBinCount);
    const binHz = ctx.sampleRate / analyser.fftSize;
    const lowStart = Math.max(0, Math.floor(80 / binHz));
    const lowEnd = Math.min(freqData.length - 1, Math.ceil(500 / binHz));
    const highStart = Math.max(0, Math.floor(2000 / binHz));
    const highEnd = Math.min(freqData.length - 1, Math.ceil(6000 / binHz));

    const SILENCE_THRESHOLD = 0.018;
    this.lastAboveThresholdAt = performance.now();

    const tick = () => {
      if (this.requestId !== myReqId || this.activeSources.size === 0) {
        this.stopLipSyncLoop(onLipSync);
        return;
      }

      analyser.getByteTimeDomainData(timeData);
      let sumSquares = 0;
      for (let i = 0; i < timeData.length; i++) {
        const norm = (timeData[i] - 128) / 128;
        sumSquares += norm * norm;
      }
      const rms = Math.sqrt(sumSquares / timeData.length);
      const now = performance.now();

      if (rms >= SILENCE_THRESHOLD) {
        this.lastAboveThresholdAt = now;
      }

      const isSilentFor150Ms = now - this.lastAboveThresholdAt >= 150;
      const targetOpenness = isSilentFor150Ms
        ? 0
        : Math.min(1, Math.max(0, (rms - SILENCE_THRESHOLD) * 4.8));

      const alpha = targetOpenness > this.smoothedOpenness ? 0.6 : 0.2;
      this.smoothedOpenness += alpha * (targetOpenness - this.smoothedOpenness);
      if (isSilentFor150Ms && this.smoothedOpenness < 0.03) {
        this.smoothedOpenness = 0;
      }

      analyser.getByteFrequencyData(freqData);
      let lowSum = 0;
      let lowCount = 0;
      for (let b = lowStart; b <= lowEnd; b++) {
        lowSum += freqData[b];
        lowCount++;
      }
      let highSum = 0;
      let highCount = 0;
      for (let b = highStart; b <= highEnd; b++) {
        highSum += freqData[b];
        highCount++;
      }
      const lowAvg = lowCount > 0 ? lowSum / lowCount : 0;
      const highAvg = highCount > 0 ? highSum / highCount : 0;
      const denom = lowAvg + highAvg + 1;
      const targetSpread = Math.max(-1, Math.min(1, ((highAvg - lowAvg) / denom) * 2.2));
      this.smoothedSpread += 0.35 * (targetSpread - this.smoothedSpread);

      onLipSync?.({
        openness: this.smoothedOpenness,
        spread: this.smoothedSpread,
      });

      this.rafId = requestAnimationFrame(tick);
    };

    if (this.rafId !== null) cancelAnimationFrame(this.rafId);
    this.rafId = requestAnimationFrame(tick);
  }

  private startSynthBoundaryLoop(
    myReqId: number,
    onLipSync?: (frame: LipSyncFrame) => void
  ): void {
    const tick = () => {
      if (this.requestId !== myReqId) {
        this.stopLipSyncLoop(onLipSync);
        return;
      }

      const elapsed = performance.now() - this.synthWordAt;
      let openness = 0;
      if (this.synthWordPeak > 0) {
        if (elapsed <= 120) {
          const t = elapsed / 120;
          openness = this.synthWordPeak + (0.1 - this.synthWordPeak) * t;
        } else if (elapsed < 150) {
          openness = 0.1;
        } else {
          openness = 0;
        }
      }

      onLipSync?.({
        openness,
        spread: this.smoothedSpread,
      });

      this.rafId = requestAnimationFrame(tick);
    };

    if (this.rafId !== null) cancelAnimationFrame(this.rafId);
    this.rafId = requestAnimationFrame(tick);
  }

  private async playWithSpeechSynthesis(
    text: string,
    voice: string,
    options: AudioSpeakOptions,
    myReqId: number
  ): Promise<boolean> {
    if (
      this.requestId !== myReqId ||
      typeof window === 'undefined' ||
      !('speechSynthesis' in window)
    ) {
      return false;
    }

    // Speak sentence-by-sentence so Chrome Google/Edge Natural voices never hit the 15s cutoff bug
    const parts = splitIntoSentences(text);
    const sentences = parts.length > 0 ? parts : [text];

    let searchCursor = 0;
    for (const sentence of sentences) {
      if (this.requestId !== myReqId) return false;
      const foundOffset = text.indexOf(sentence, searchCursor);
      const baseOffset = foundOffset >= 0 ? foundOffset : searchCursor;
      searchCursor = baseOffset + sentence.length;
      const ok = await this.speakSingleUtterance(
        sentence,
        voice,
        options,
        myReqId,
        text,
        baseOffset
      );
      if (!ok || this.requestId !== myReqId) return false;
    }
    return this.requestId === myReqId;
  }

  private speakSingleUtterance(
    text: string,
    voice: string,
    options: AudioSpeakOptions,
    myReqId: number,
    fullChunkText?: string,
    chunkOffset = 0
  ): Promise<boolean> {
    return new Promise((resolve) => {
      if (
        this.requestId !== myReqId ||
        typeof window === 'undefined' ||
        !('speechSynthesis' in window)
      ) {
        resolve(false);
        return;
      }

      if (window.speechSynthesis.speaking || window.speechSynthesis.pending) {
        try {
          window.speechSynthesis.cancel();
        } catch {
          // ignore
        }
      }

      const speed = clampTtsSpeed(options.getSpeed());
      const utterance = new SpeechSynthesisUtterance(text);
      utterance.rate = speed;
      utterance.volume = clampTtsVolume(options.getVolume ? options.getVolume() : this.currentVolume);

      const { voiceObj } = resolveBrowserVoice(voice);
      if (voiceObj) {
        utterance.voice = voiceObj;
        utterance.lang = voiceObj.lang;
      }

      this.synthWordPeak = 0.65;
      this.synthWordAt = performance.now();
      this.smoothedSpread = 0;

      const spokenReference = fullChunkText || text;
      const schedule = options.onWordProgress ? computeWordSchedule(text) : [];
      let receivedRealBoundary = false;
      let fallbackTimer: ReturnType<typeof setInterval> | null = null;
      let fallbackStartedAt = performance.now();

      // Emit first word immediately on start
      if (options.onWordProgress && schedule.length > 0) {
        options.onWordProgress({
          spokenText: spokenReference,
          charIndex: chunkOffset + schedule[0].charIndex,
          charLength: schedule[0].charLength,
        });
      }

      utterance.onstart = () => {
        fallbackStartedAt = performance.now();
      };

      utterance.onboundary = (event) => {
        this.synthWordPeak = 0.4 + Math.random() * 0.5;
        this.synthWordAt = performance.now();
        this.smoothedSpread = (Math.random() - 0.5) * 0.8;

        if (options.onWordProgress && (event.name === 'word' || typeof event.charIndex === 'number')) {
          receivedRealBoundary = true;
          if (fallbackTimer !== null) {
            clearInterval(fallbackTimer);
            fallbackTimer = null;
          }
          const idx = Math.max(0, event.charIndex || 0);
          const rest = text.slice(idx);
          const wordMatch = rest.match(/^\S+/);
          const len = event.charLength && event.charLength > 0 ? event.charLength : wordMatch?.[0].length || 1;
          options.onWordProgress({
            spokenText: spokenReference,
            charIndex: chunkOffset + idx,
            charLength: len,
          });
        }
      };

      // Smooth fallback estimator for OS voices that do not emit onboundary events
      if (options.onWordProgress && schedule.length > 1) {
        const estimatedTotalMs = Math.max(600, (text.length * 60) / speed);
        let lastFallbackIdx = 0;
        fallbackTimer = setInterval(() => {
          if (settled || receivedRealBoundary || this.requestId !== myReqId) {
            if (fallbackTimer !== null) {
              clearInterval(fallbackTimer);
              fallbackTimer = null;
            }
            return;
          }
          const elapsed = performance.now() - fallbackStartedAt;
          if (elapsed < 320) return;
          const ratio = Math.min(1, elapsed / estimatedTotalMs);
          let nextIdx = schedule.length - 1;
          for (let k = 0; k < schedule.length; k++) {
            if (ratio <= schedule[k].endRatio) {
              nextIdx = k;
              break;
            }
          }
          if (nextIdx !== lastFallbackIdx) {
            lastFallbackIdx = nextIdx;
            const slot = schedule[nextIdx];
            options.onWordProgress?.({
              spokenText: spokenReference,
              charIndex: chunkOffset + slot.charIndex,
              charLength: slot.charLength,
            });
          }
        }, 70);
      }

      let settled = false;
      let watchdogTimer: ReturnType<typeof setTimeout> | null = null;
      const finish = (ok: boolean) => {
        if (settled) return;
        settled = true;
        if (fallbackTimer !== null) {
          clearInterval(fallbackTimer);
          fallbackTimer = null;
        }
        if (watchdogTimer !== null) {
          clearTimeout(watchdogTimer);
          watchdogTimer = null;
        }
        this.resolveWaiters.delete(waiter);
        this.stopLipSyncLoop(options.onLipSync);
        resolve(ok && this.requestId === myReqId);
      };

      const maxWaitMs = Math.max(15000, Math.round((text.length * 160 + 6000) / speed));
      watchdogTimer = setTimeout(() => {
        watchdogTimer = null;
        finish(true);
      }, maxWaitMs);

      const waiter = () => finish(false);
      this.resolveWaiters.add(waiter);
      utterance.onend = () => finish(true);
      utterance.onerror = () => finish(false);

      this.startSynthBoundaryLoop(myReqId, options.onLipSync);
      window.speechSynthesis.speak(utterance);
    });
  }
}

/**
 * Single application-wide audio controller instance.
 * All speech (reading, expound explanations, prompts, quizzes, voice preview) goes through this instance.
 */
export const audioController = new AudioController();
