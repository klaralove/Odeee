import { addDebugEntry } from './debugLog';

export type VoiceCommand =
  | { type: 'stop' }
  | { type: 'continue' }
  | { type: 'repeat' }
  | { type: 'next_paragraph' }
  | { type: 'previous_paragraph' }
  | { type: 'goto_paragraph'; paragraph: number }
  | { type: 'pause_at_paragraph'; paragraph: number }
  | { type: 'start_from'; query: string }
  | { type: 'find_articles'; query?: string }
  | { type: 'summarize_articles' }
  | { type: 'open_article'; index?: number }
  | { type: 'expound'; paragraph?: number; question?: string }
  | { type: 'recap_missed' }
  | { type: 'speak_faster' }
  | { type: 'speak_slower' }
  | { type: 'quiz_me' }
  | { type: 'note_this' }
  | { type: 'speech_text'; text: string };

const NUMBER_WORDS: Record<string, number> = {
  zero: 0,
  one: 1,
  two: 2,
  three: 3,
  four: 4,
  five: 5,
  six: 6,
  seven: 7,
  eight: 8,
  nine: 9,
  ten: 10,
  first: 1,
  second: 2,
  third: 3,
  fourth: 4,
  fifth: 5,
  eleven: 11,
  twelve: 12,
  thirteen: 13,
  fourteen: 14,
  fifteen: 15,
  sixteen: 16,
  seventeen: 17,
  eighteen: 18,
  nineteen: 19,
  twenty: 20,
  thirty: 30,
  forty: 40,
  fifty: 50,
  sixty: 60,
  seventy: 70,
  eighty: 80,
  ninety: 90,
};

function parseSpokenNumber(raw: string): number | null {
  const digitMatch = raw.match(/\b(\d+)(?:st|nd|rd|th)?\b/);
  if (digitMatch) {
    return Number(digitMatch[1]);
  }
  const words = raw.toLowerCase().replace(/-/g, ' ').split(/\s+/);
  let total = 0;
  let found = false;
  for (const w of words) {
    if (w in NUMBER_WORDS) {
      total += NUMBER_WORDS[w];
      found = true;
    }
  }
  return found && total > 0 ? total : null;
}

export function isRunningInIframe(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    return window.self !== window.top;
  } catch {
    return true;
  }
}

export function hasSpeechRecognitionSupport(): boolean {
  if (typeof window === 'undefined') return false;
  return Boolean((window as any).SpeechRecognition || (window as any).webkitSpeechRecognition);
}

/**
 * Normalize transcript by lowercasing and removing punctuation,
 * then match parameterized phrases and loose command keywords.
 */
export function parseVoiceCommand(rawTranscript: string): VoiceCommand {
  const text = rawTranscript.trim();
  const normalized = text
    .toLowerCase()
    .replace(/[^\w\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  if (!normalized) return { type: 'speech_text', text: '' };

  // Ignore Odee's own "Shall I continue?" prompt if speakers bleed into the mic
  if (/\bshall\s+i\s+continue\b/.test(normalized)) {
    return { type: 'speech_text', text: '' };
  }

  const pauseAtMatch = normalized.match(/\bpause\s+(?:at|after)\s+paragraph\s+(.+)$/);
  if (pauseAtMatch) {
    const num = parseSpokenNumber(pauseAtMatch[1]);
    if (num !== null) return { type: 'pause_at_paragraph', paragraph: num };
  }

  const gotoMatch = normalized.match(/\b(?:go\s+to|jump\s+to|read)\s+paragraph\s+(.+)$/);
  if (gotoMatch) {
    const num = parseSpokenNumber(gotoMatch[1]);
    if (num !== null) return { type: 'goto_paragraph', paragraph: num };
  }

  const expoundParaMatch = normalized.match(/\b(?:expound|explain)(?:\s+on)?\s+paragraph\s+(.+)$/);
  if (expoundParaMatch) {
    const num = parseSpokenNumber(expoundParaMatch[1]);
    if (num !== null) return { type: 'expound', paragraph: num };
  }

  const startFromMatch = normalized.match(
    /\b(?:start\s+from|jump\s+to|begin\s+at)\s+(?:the\s+)?(?:section\s+about|part\s+about|paragraph\s+about)?\s*(.+)$/
  );
  if (startFromMatch && startFromMatch[1]) {
    return { type: 'start_from', query: startFromMatch[1].trim() };
  }

  // Match explicit instruction to open a retrieved article (only open when instructed)
  if (
    /\b(?:open|view|visit|launch)\s+(?:the\s+)?(?:(?:first|second|third|fourth|fifth|best|top|last|\d+(?:st|nd|rd|th)?|one|two|three|four|five)\s+)?(?:article|source|link)\b/.test(
      normalized
    ) ||
    /\b(?:open|view|visit|launch)\s+(?:article|source|link)\s+(?:number\s+)?(?:\d+|one|two|three|four|five|first|second|third|fourth|fifth)\b/.test(
      normalized
    ) ||
    /^(?:please\s+|ok\s+|okay\s+)?(?:open|visit)\s+(?:it|that|that one|the first one|the second one|the third one)$/.test(
      normalized
    )
  ) {
    const num = parseSpokenNumber(normalized);
    return { type: 'open_article', index: num ?? undefined };
  }

  // Match article-summary commands before find_articles and expound
  if (
    /\b(?:summarize|summary)\s+(?:of\s+)?(?:them|those|these|the\s+articles?|those\s+articles?|these\s+articles?|articles?|sources?)\b/.test(
      normalized
    ) ||
    /\bgive\s+(?:me\s+)?(?:a\s+)?summary\s+(?:of\s+)?(?:them|those|these|the\s+articles?|articles?|sources?)\b/.test(
      normalized
    ) ||
    /\b(?:read|tell\s+me|what\s+do)\s+(?:the\s+)?(?:articles?|sources?)\s+(?:summary|say)\b/.test(
      normalized
    ) ||
    /\bsummarize\s+(?:them|those|these)\b/.test(normalized)
  ) {
    return { type: 'summarize_articles' };
  }

  // Match "go deeper" or explicit related-articles requests BEFORE plain expound
  if (
    /\b(?:go\s+deeper|dig\s+deeper|dive\s+deeper|deeper\s+explanation|more\s+in\s+depth|even\s+deeper)\b/.test(
      normalized
    ) ||
    /\b(?:other|more|related|similar|extra|additional|further)\s+articles?\b/.test(normalized) ||
    /\b(?:add|find|get|fetch|show|give\s+me|search\s+for|look\s+up|recommend|suggest|what\s+are)\b.*\barticles?\b/.test(
      normalized
    ) ||
    /\barticles?\s+(?:that|which|to|about|on|for)\b/.test(normalized)
  ) {
    return { type: 'find_articles', query: text };
  }

  // Match "I zoned out / recap what I missed" BEFORE generic expound
  if (
    /\b(?:recap|catch\s+me\s+up|zoned?\s+out|spaced?\s+out|lost\s+track|what\s+did\s+i\s+miss|missed\s+that|missed\s+the\s+last|missed\s+it|tldr|tl\s+dr|summary\s+so\s+far|bring\s+me\s+up\s+to\s+speed)\b/.test(
      normalized
    )
  ) {
    return { type: 'recap_missed' };
  }

  // Match simple expound/explain phrases ("expound", "stop, can you expound", "can you explain what this is?")
  if (
    /\bexpound\b/.test(normalized) ||
    /\b(?:elaborate|clarify)\b/.test(normalized) ||
    /\b(?:stop|pause|wait|hold on)\b.*\b(?:expound|explain)\b/.test(normalized) ||
    /\b(?:can you|could you|please)?\s*explain\b/.test(normalized) ||
    /\b(?:tell me what|can you tell me what|what is (?:this|that)|what s (?:this|that)|help me understand|tell me more|more detail|more details|more context|break that down|break this down|break it down|what does that mean|what does this mean|what do you mean|don t understand|dont understand|don t get it|dont get it|not sure i understand)\b/.test(
      normalized
    )
  ) {
    const specificExplain = normalized.match(
      /\b(?:explain|expound(?:\s+on)?)\s+(?:why|how|what|when|where|who|which|about)\b(.+)$/
    );
    if (specificExplain) {
      return { type: 'expound', question: text };
    }
    return { type: 'expound' };
  }

  // Reading speed adjustment commands ("speak faster" / "speak slower")
  if (
    /\b(?:speak|read|talk|go)\s+(?:a\s+(?:little|bit|tad)\s+)?faster\b/.test(normalized) ||
    /\b(?:speed\s+up|faster\s+please|increase\s+(?:the\s+)?(?:reading\s+)?speed|turn\s+up\s+(?:the\s+)?speed)\b/.test(
      normalized
    ) ||
    /^(?:hey |ok |okay |please |can you |could you )*(?:a\s+(?:little|bit)\s+)?faster(?:\s+please)?$/.test(
      normalized
    )
  ) {
    return { type: 'speak_faster' };
  }

  if (
    /\b(?:speak|read|talk|go)\s+(?:a\s+(?:little|bit|tad)\s+)?slower\b/.test(normalized) ||
    /\b(?:slow\s+down|slower\s+please|decrease\s+(?:the\s+)?(?:reading\s+)?speed|reduce\s+(?:the\s+)?(?:reading\s+)?speed|turn\s+down\s+(?:the\s+)?speed)\b/.test(
      normalized
    ) ||
    /^(?:hey |ok |okay |please |can you |could you )*(?:a\s+(?:little|bit)\s+)?slower(?:\s+please)?$/.test(
      normalized
    )
  ) {
    return { type: 'speak_slower' };
  }

  // Playback & navigation command phrases (anchored/bounded so full-sentence questions still go to Q&A)
  if (
    /^(?:hey |ok |okay |please |can you |could you )*(?:(?:stop|pause)(?:\s+(?:stop|pause))*)(?:\s+(?:reading|talking|speaking|now|please|that|it))*$/.test(
      normalized
    ) ||
    /^(?:hold on|wait)(?:\s+(?:hold on|wait))*(?:\s+(?:reading|a second|a sec|please))?$/.test(
      normalized
    )
  ) {
    return { type: 'stop' };
  }

  if (
    /^(?:hey |ok |okay |please |yes |yeah |you can )*(?:continue|resume|keep going|carry on|go ahead|play)(?:\s+(?:reading|my\s+course|the\s+course|unfinished\s+course|course|now|please))*$/.test(
      normalized
    ) ||
    /\bpick\s+up\s+where\s+i\s+left\s+off\b/.test(normalized)
  ) {
    return { type: 'continue' };
  }

  if (
    /^(?:hey |ok |okay |please |go )*(?:back|previous paragraph|last paragraph|previous)(?:\s+(?:paragraph|one|please))?$/.test(
      normalized
    )
  ) {
    return { type: 'previous_paragraph' };
  }

  if (
    /^(?:hey |ok |okay |please |can you |could you )*(?:repeat|say that again|read that again|read it again)(?:\s+(?:that|paragraph|please))?$/.test(
      normalized
    )
  ) {
    return { type: 'repeat' };
  }

  if (
    /^(?:hey |ok |okay |please |go to )*(?:next paragraph|skip paragraph|skip|next|move on)(?:\s+(?:paragraph|one|please))?$/.test(
      normalized
    )
  ) {
    return { type: 'next_paragraph' };
  }

  if (/\b(?:quiz me|test me|start quiz|give me a quiz)\b/.test(normalized)) {
    return { type: 'quiz_me' };
  }

  if (/\b(?:note this|save note|bookmark this|take a note|save this paragraph)\b/.test(normalized)) {
    return { type: 'note_this' };
  }

  return { type: 'speech_text', text };
}

export function formatCommandLabel(cmd: VoiceCommand): string {
  switch (cmd.type) {
    case 'stop':
      return 'stop';
    case 'continue':
      return 'continue';
    case 'repeat':
      return 'repeat';
    case 'next_paragraph':
      return 'next paragraph';
    case 'previous_paragraph':
      return 'back';
    case 'goto_paragraph':
      return `go to paragraph ${cmd.paragraph}`;
    case 'pause_at_paragraph':
      return `pause at paragraph ${cmd.paragraph}`;
    case 'start_from':
      return `start from "${cmd.query}"`;
    case 'find_articles':
      return 'find related articles';
    case 'summarize_articles':
      return 'summarize articles';
    case 'open_article':
      return cmd.index ? `open article ${cmd.index}` : 'open article';
    case 'expound':
      return cmd.paragraph ? `expound paragraph ${cmd.paragraph}` : 'expound';
    case 'recap_missed':
      return 'recap what I missed';
    case 'speak_faster':
      return 'speak faster';
    case 'speak_slower':
      return 'speak slower';
    case 'quiz_me':
      return 'quiz me';
    case 'note_this':
      return 'note this';
    case 'speech_text':
      return 'no match';
  }
}

interface SpeechRecognitionInstance {
  continuous: boolean;
  interimResults: boolean;
  lang: string;
  onresult: ((ev: any) => void) | null;
  onerror: ((ev: any) => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
}

export class VoiceCommandController {
  private recognition: SpeechRecognitionInstance | null = null;
  private active = false;
  private restartTimer: ReturnType<typeof setTimeout> | null = null;
  private lastInterimStopAt = 0;
  private consecutiveNetworkErrors = 0;

  public isSupported(): boolean {
    return hasSpeechRecognitionSupport();
  }

  public isActive(): boolean {
    return this.active;
  }

  public async start(handlers: {
    onCommand: (cmd: VoiceCommand, rawTranscript: string) => void;
    onInterim?: (transcript: string) => void;
    onError?: (message: string, errorCode?: string) => void;
    onStateChange?: (listening: boolean) => void;
    isAudioPlaying?: () => boolean;
  }): Promise<boolean> {
    if (!this.isSupported()) {
      const msg = 'Voice commands need Chrome or Edge.';
      addDebugEntry('mic', 'error: speech-recognition-unsupported', false);
      handlers.onError?.(msg);
      return false;
    }

    if (this.active) return true;

    const SpeechRec =
      (window as any).SpeechRecognition || (window as any).webkitSpeechRecognition;

    this.consecutiveNetworkErrors = 0;

    const createRecognition = (): SpeechRecognitionInstance => {
      const rec: SpeechRecognitionInstance = new SpeechRec();
      rec.continuous = true;
      rec.interimResults = true;
      rec.lang = 'en-US';

      rec.onresult = (event: any) => {
        this.consecutiveNetworkErrors = 0;
        let interim = '';
        for (let i = event.resultIndex; i < event.results.length; i++) {
          const result = event.results[i];
          const transcript = String(result[0]?.transcript || '');
          if (result.isFinal) {
            const cleanHeard = transcript.trim();
            handlers.onInterim?.('');
            if (!cleanHeard) continue;

            const cmd = parseVoiceCommand(cleanHeard);
            // Skip duplicate stop if just triggered from interim milliseconds ago
            if (cmd.type === 'stop' && Date.now() - this.lastInterimStopAt < 1200) {
              continue;
            }

            addDebugEntry('heard', `"${cleanHeard}"`);
            const label = formatCommandLabel(cmd);
            addDebugEntry(
              'command',
              label === 'no match' ? 'no match' : `matched: ${label}`,
              label !== 'no match'
            );
            handlers.onCommand(cmd, cleanHeard);
          } else {
            interim += transcript;
          }
        }

        const cleanInterim = interim.trim();
        if (cleanInterim) {
          handlers.onInterim?.(cleanInterim);

          // While audio is playing, detect "stop" / "pause" (or compound "stop, can you expound") immediately on interim speech
          if (handlers.isAudioPlaying?.()) {
            const interimCmd = parseVoiceCommand(cleanInterim);
            const cleanInterimNorm = cleanInterim
              .toLowerCase()
              .replace(/[^\w\s]/g, ' ')
              .replace(/\s+/g, ' ')
              .trim();
            const startsWithInterrupt =
              /^(?:hey |ok |okay |please )*(?:stop|pause|hold on|wait)\b/.test(cleanInterimNorm) ||
              /\b(?:stop stop|pause pause|wait wait)\b/.test(cleanInterimNorm);

            if (
              (interimCmd.type === 'stop' || startsWithInterrupt) &&
              Date.now() - this.lastInterimStopAt > 900
            ) {
              this.lastInterimStopAt = Date.now();
              addDebugEntry('heard', `"${cleanInterim}" (interim)`);
              addDebugEntry('command', 'matched: stop', true);
              handlers.onInterim?.('');
              handlers.onCommand({ type: 'stop' }, cleanInterim);
            }
          }
        }
      };

      rec.onerror = (event: any) => {
        const code = String(event?.error || 'unknown');
        if (code === 'not-allowed' || code === 'service-not-allowed') {
          this.active = false;
          if (this.restartTimer) {
            clearTimeout(this.restartTimer);
            this.restartTimer = null;
          }
          addDebugEntry('mic', 'permission denied', false);
          addDebugEntry('mic', `error: ${code}`, false);
          handlers.onStateChange?.(false);
          const isExt =
            typeof window !== 'undefined' &&
            window.location.protocol === 'chrome-extension:';
          handlers.onError?.(
            isExt
              ? 'Microphone permission denied in side panel. Open in a full tab once to allow mic access.'
              : 'Microphone permission denied. Allow mic access in the browser address bar and try again.',
            'NotAllowedError'
          );
          return;
        }

        if (code === 'audio-capture') {
          this.active = false;
          if (this.restartTimer) {
            clearTimeout(this.restartTimer);
            this.restartTimer = null;
          }
          addDebugEntry('mic', `error: ${code}`, false);
          handlers.onStateChange?.(false);
          handlers.onError?.(
            'No working microphone found or it is busy in another app.',
            'audio-capture'
          );
          return;
        }

        if (code === 'network') {
          this.consecutiveNetworkErrors++;
          addDebugEntry('mic', `error: ${code}`, false);
          if (this.consecutiveNetworkErrors >= 3) {
            this.active = false;
            if (this.restartTimer) {
              clearTimeout(this.restartTimer);
              this.restartTimer = null;
            }
            handlers.onStateChange?.(false);
            handlers.onError?.(
              'Speech recognition network service is unavailable in this browser.',
              'network'
            );
          }
          return;
        }

        addDebugEntry('mic', `error: ${code}`, false);
      };

      rec.onend = () => {
        if (this.active) {
          if (this.restartTimer) clearTimeout(this.restartTimer);
          this.restartTimer = setTimeout(() => {
            this.restartTimer = null;
            if (!this.active) return;
            try {
              rec.start();
            } catch {
              try {
                const fresh = createRecognition();
                this.recognition = fresh;
                fresh.start();
              } catch (err) {
                this.active = false;
                const msg = err instanceof Error ? err.message : 'restart-failed';
                addDebugEntry('mic', `error: ${msg}`, false);
                handlers.onStateChange?.(false);
              }
            }
          }, 300);
        } else {
          handlers.onStateChange?.(false);
        }
      };

      return rec;
    };

    const rec = createRecognition();
    this.recognition = rec;
    this.active = true;

    try {
      // Call start() synchronously within the user's button click gesture without holding a competing getUserMedia stream
      rec.start();
      addDebugEntry('mic', 'listening', true);
      handlers.onStateChange?.(true);
      return true;
    } catch (err) {
      this.active = false;
      this.recognition = null;
      const errName =
        err && typeof err === 'object' && 'name' in err ? String((err as any).name) : '';
      const isDenied =
        errName === 'NotAllowedError' || errName === 'PermissionDeniedError';
      const msg = err instanceof Error ? err.message : 'start-failed';
      addDebugEntry('mic', isDenied ? 'permission denied' : `error: ${msg}`, false);
      handlers.onError?.(
        err instanceof Error ? err.message : 'Unable to start speech recognition.',
        isDenied ? 'NotAllowedError' : errName || undefined
      );
      handlers.onStateChange?.(false);
      return false;
    }
  }

  public stop(): void {
    const wasActive = this.active;
    this.active = false;
    if (this.restartTimer) {
      clearTimeout(this.restartTimer);
      this.restartTimer = null;
    }
    if (this.recognition) {
      try {
        this.recognition.stop();
      } catch {
        // ignore
      }
      this.recognition = null;
    }
    if (wasActive) {
      addDebugEntry('mic', 'stopped');
    }
  }
}
