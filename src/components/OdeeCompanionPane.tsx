import { useEffect, useRef, useState } from 'react';
import {
  ArrowUp,
  ExternalLink,
  Loader2,
  Mic,
  Sparkles,
  Square,
  Volume2,
  X,
} from 'lucide-react';
import { Mascot } from './Mascot';
import { audioController } from '../core/audioController';
import {
  fetchServerHealth,
  isAuthError,
  requestQuestionAnswer,
  sanitizeExternalUrl,
} from '../core/apiClient';
import { auth } from '../core/firebase';
import { DEFAULT_SETTINGS, loadSettings } from '../core/storage';
import {
  hasSpeechRecognitionSupport,
  VoiceCommandController,
  type VoiceCommand,
} from '../core/voiceCommands';
import type {
  AssistantMessage,
  CourseSource,
  LipSyncFrame,
  ReaderSettings,
  ServerHealth,
} from '../core/types';

export type { AssistantMessage };

interface OdeeCompanionPaneProps {
  messages: AssistantMessage[];
  onAddMessage: (msg: AssistantMessage) => void;
  onClearChat: () => void;
  activeSource: CourseSource | null;
  currentParagraphIndex: number;
  onJumpToParagraph?: (index: number) => void;
  onClose?: () => void;
  onSignInRequest?: () => void;
}

export function OdeeCompanionPane({
  messages,
  onAddMessage,
  onClearChat,
  activeSource,
  currentParagraphIndex,
  onJumpToParagraph,
  onClose,
  onSignInRequest,
}: OdeeCompanionPaneProps) {
  const [inputText, setInputText] = useState('');
  const [isSending, setIsSending] = useState(false);
  const [isListening, setIsListening] = useState(false);
  const [interimVoiceText, setInterimVoiceText] = useState('');
  const [speechError, setSpeechError] = useState<string | null>(null);
  const [currentlySpeakingId, setCurrentlySpeakingId] = useState<string | null>(null);
  const [settings, setSettings] = useState<ReaderSettings>(DEFAULT_SETTINGS);
  const [serverHealth, setServerHealth] = useState<ServerHealth | null>(null);

  const lipSyncRef = useRef<LipSyncFrame>({ openness: 0, spread: 0 });
  const chatBottomRef = useRef<HTMLDivElement | null>(null);
  const voiceControllerRef = useRef<VoiceCommandController | null>(null);

  useEffect(() => {
    void loadSettings().then(setSettings);
    return () => {
      voiceControllerRef.current?.stop();
    };
  }, []);

  useEffect(() => {
    let active = true;
    void fetchServerHealth(settings.serverBaseUrl)
      .then((h) => {
        if (active) setServerHealth(h);
      })
      .catch(() => {
        if (active) setServerHealth(null);
      });
    return () => {
      active = false;
    };
  }, [settings.serverBaseUrl]);

  useEffect(() => {
    chatBottomRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  }, [messages.length, activeSource?.id]);

  const handleToggleSpeak = (msgId: string, text: string) => {
    if (currentlySpeakingId === msgId) {
      audioController.stop((frame: LipSyncFrame) => {
        lipSyncRef.current = frame;
      });
      setCurrentlySpeakingId(null);
      return;
    }

    audioController.stop((frame: LipSyncFrame) => {
      lipSyncRef.current = frame;
    });
    setCurrentlySpeakingId(msgId);

    void audioController
      .speakOneShot(text, {
        baseUrl: settings.serverBaseUrl,
        getVoice: () => settings.voice,
        getFishVoiceId: () => settings.fishVoiceId,
        getDeviceVoice: () => settings.deviceVoice,
        getStyle: () => 'Read the following in a calm, warm, friendly conversational tone.',
        getSpeed: () => settings.speed,
        getVolume: () => settings.volume,
        provider: settings.ttsProvider,
        geminiAvailable: Boolean(serverHealth?.geminiConfigured),
        fishAvailable: Boolean(serverHealth?.fishAudioConfigured),
        onLipSync: (frame: LipSyncFrame) => {
          lipSyncRef.current = frame;
        },
      })
      .then(() => {
        setCurrentlySpeakingId((cur) => (cur === msgId ? null : cur));
      })
      .catch(() => {
        setCurrentlySpeakingId(null);
      });
  };

  const handleToggleMic = () => {
    if (isListening) {
      voiceControllerRef.current?.stop();
      setIsListening(false);
      setInterimVoiceText('');
      return;
    }

    if (!hasSpeechRecognitionSupport()) {
      setSpeechError('Voice input requires Chrome or Edge.');
      setTimeout(() => setSpeechError(null), 4000);
      return;
    }

    setSpeechError(null);
    const controller = new VoiceCommandController();
    voiceControllerRef.current = controller;

    void controller
      .start({
        onCommand: (cmd: VoiceCommand) => {
          if (cmd.type === 'speech_text' && cmd.text) {
            setInputText((prev) => (prev ? `${prev} ${cmd.text}` : cmd.text));
          }
        },
        onInterim: (text: string) => {
          setInterimVoiceText(text);
        },
        onError: (err: string) => {
          setSpeechError(err);
          setIsListening(false);
        },
        onStateChange: (listening: boolean) => {
          setIsListening(listening);
          if (!listening) setInterimVoiceText('');
        },
      })
      .then((started) => {
        setIsListening(started);
      });
  };

  const handleSend = async (customPrompt?: string) => {
    const raw = (customPrompt ?? inputText).trim();
    if (!raw || isSending) return;

    if (isListening) {
      voiceControllerRef.current?.stop();
      setIsListening(false);
    }

    onAddMessage({
      id: `usr-${Date.now()}`,
      sender: 'user',
      text: raw,
      timestamp: Date.now(),
      sourceId: activeSource?.id,
      paragraphIndex: activeSource ? currentParagraphIndex : undefined,
    });

    if (!customPrompt) {
      setInputText('');
    }
    setInterimVoiceText('');
    setIsSending(true);

    try {
      const paragraphs = activeSource?.paragraphs || [];
      const hasDoc = paragraphs.length > 0;
      const safeIndex = hasDoc
        ? Math.max(0, Math.min(paragraphs.length - 1, (currentParagraphIndex || 1) - 1))
        : 0;
      const targetPara = hasDoc ? paragraphs[safeIndex] : undefined;
      const prevParas = hasDoc ? paragraphs.slice(Math.max(0, safeIndex - 3), safeIndex) : [];

      const res = await requestQuestionAnswer(settings.serverBaseUrl, {
        question: raw,
        targetParagraph: targetPara,
        previousParagraphs: prevParas,
        title: hasDoc ? activeSource?.title : undefined,
        mode: hasDoc ? 'reading' : 'general',
      });

      onAddMessage({
        id: `ast-${Date.now()}`,
        sender: 'assistant',
        text:
          res.spokenAnswer ||
          'Let me break that down for you in simpler terms—ask about any part you want clarified.',
        timestamp: Date.now(),
        sourceId: activeSource?.id,
        paragraphIndex: hasDoc ? currentParagraphIndex : undefined,
        articles: res.articles,
        grounded: res.grounded,
      });
    } catch (err) {
      if (isAuthError(err) && !auth.currentUser) {
        onAddMessage({
          id: `ast-${Date.now()}`,
          sender: 'assistant',
          text: 'Sign in with Google to chat with Odee and get instant explanations. Reading your library and device voice still work without signing in.',
          timestamp: Date.now(),
          needsSignIn: true,
        });
      } else {
        const realMessage = err instanceof Error ? err.message.trim() : '';
        onAddMessage({
          id: `ast-${Date.now()}`,
          sender: 'assistant',
          text:
            realMessage ||
            "Odee couldn't connect right now. Check your internet and try again.",
          timestamp: Date.now(),
        });
      }
    } finally {
      setIsSending(false);
    }
  };

  const totalSections = activeSource?.paragraphs.length || 0;
  const activeParaText =
    activeSource && totalSections > 0
      ? activeSource.paragraphs[Math.min(totalSections - 1, Math.max(0, currentParagraphIndex - 1))]
          ?.rawText
      : null;

  return (
    <aside className="flex flex-col h-full bg-[var(--cr-surface)] text-[var(--cr-ink)]">
      {/* Scoped Thread Companion Header */}
      <div className="px-4 py-3 border-b border-[var(--cr-hairline)] flex items-center justify-between gap-2 shrink-0 bg-[var(--cr-surface)]">
        <div className="flex items-center gap-2.5 min-w-0">
          <div className="shrink-0 -my-2">
            <Mascot
              status={currentlySpeakingId ? 'reading' : isListening ? 'listening' : 'idle'}
              lipSyncRef={lipSyncRef}
              sentencePulse={0}
              width={48}
              isHappy={!isListening}
            />
          </div>
          <div className="min-w-0">
            <h2 className="font-heading text-sm font-semibold text-[var(--cr-ink)] leading-tight truncate">
              Ask Odee
            </h2>
            <p className="font-body text-xs text-[var(--cr-muted)] truncate">
              {activeSource ? activeSource.title : 'General chat'}
            </p>
          </div>
        </div>

        <div className="flex items-center gap-1 shrink-0">
          <button
            type="button"
            onClick={onClearChat}
            className="text-xs font-label px-2.5 py-1.5 rounded-full hover:bg-[var(--cr-wash)] cursor-pointer text-[var(--cr-muted)] hover:text-[var(--cr-ink)] transition-colors"
            title={activeSource ? 'Clear this book chat' : 'Clear chat'}
          >
            Clear
          </button>
          {onClose && (
            <button
              type="button"
              onClick={onClose}
              className="min-h-[34px] min-w-[34px] flex items-center justify-center rounded-full hover:bg-[var(--cr-wash)] text-[var(--cr-ink-secondary)] hover:text-[var(--cr-ink)] cursor-pointer transition-colors"
              aria-label="Close Ask Odee"
            >
              <X className="w-4 h-4" />
            </button>
          )}
        </div>
      </div>

      {/* Live Section Context Bar */}
      {activeSource && activeParaText && (
        <div className="px-4 py-2 border-b border-[var(--cr-hairline)] bg-[var(--cr-bg)] flex items-center justify-between gap-2 shrink-0">
          <p className="font-body text-xs text-[var(--cr-ink-secondary)] line-clamp-1 flex-1">
            Section {currentParagraphIndex}: &ldquo;{activeParaText}&rdquo;
          </p>
          {onJumpToParagraph && (
            <button
              type="button"
              onClick={() => onJumpToParagraph(currentParagraphIndex)}
              className="font-label text-[11px] text-[var(--cr-ink)] hover:underline shrink-0 cursor-pointer"
            >
              Jump
            </button>
          )}
        </div>
      )}

      {/* Messages Feed */}
      <div className="flex-1 overflow-y-auto px-4 py-4 space-y-4">
        {messages.map((msg) => {
          const isAst = msg.sender === 'assistant';
          const isSpeakingThis = currentlySpeakingId === msg.id;

          return (
            <div
              key={msg.id}
              className={`flex flex-col ${isAst ? 'items-start' : 'items-end'}`}
            >
              <div
                className={`max-w-[92%] text-sm font-body leading-relaxed ${
                  isAst
                    ? 'text-[var(--cr-ink)] px-1 py-0.5'
                    : 'bg-[var(--cr-wash)] text-[var(--cr-ink)] px-3.5 py-2.5 rounded-2xl'
                }`}
              >
                {msg.paragraphIndex && (
                  <button
                    type="button"
                    onClick={() => onJumpToParagraph?.(msg.paragraphIndex!)}
                    className="mb-1.5 inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-[var(--cr-wash)] border border-[var(--cr-hairline)] font-label text-[11px] text-[var(--cr-ink-secondary)] hover:text-[var(--cr-ink)] cursor-pointer transition-colors"
                  >
                    <span>Section {msg.paragraphIndex}</span>
                  </button>
                )}

                <p className="whitespace-pre-wrap">{msg.text}</p>

                {/* Unified Grounded Links from Explain / Web Search */}
                {isAst && msg.articles && msg.articles.length > 0 && (
                  <div className="mt-3 pt-2.5 border-t border-[var(--cr-hairline)] space-y-1">
                    <span className="font-label text-[11px] text-[var(--cr-muted)] block mb-1">
                      Sources
                    </span>
                    {msg.articles.slice(0, 3).map((art, i) => {
                      const safeUrl = sanitizeExternalUrl(art.url);
                      if (!safeUrl) return null;
                      return (
                        <a
                          key={`${safeUrl}-${i}`}
                          href={safeUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="flex items-center justify-between gap-2 px-3 py-2 rounded-xl bg-[var(--cr-bg)] border border-[var(--cr-hairline)] hover:border-[var(--cr-hairline-strong)] text-xs transition-colors"
                        >
                          <span className="truncate font-medium text-[var(--cr-ink)]">
                            {art.title}
                          </span>
                          <ExternalLink className="w-3 h-3 shrink-0 text-[var(--cr-muted)]" />
                        </a>
                      );
                    })}
                  </div>
                )}

                {isAst && msg.needsSignIn && !auth.currentUser && onSignInRequest && (
                  <button
                    type="button"
                    onClick={onSignInRequest}
                    className="mt-3 cr-btn-primary !min-h-[36px] !px-4 text-xs"
                  >
                    Sign in with Google
                  </button>
                )}

                {isAst && (
                  <div className="mt-2 flex items-center gap-3 text-xs">
                    <button
                      type="button"
                      onClick={() => handleToggleSpeak(msg.id, msg.text)}
                      className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-full cursor-pointer font-label text-[11px] transition-colors ${
                        isSpeakingThis
                          ? 'bg-[var(--cr-highlight-soft)] text-[var(--cr-ink)]'
                          : 'text-[var(--cr-muted)] hover:text-[var(--cr-ink)] hover:bg-[var(--cr-wash)]'
                      }`}
                    >
                      {isSpeakingThis ? (
                        <>
                          <Square className="w-2.5 h-2.5 fill-current" />
                          <span>Stop</span>
                        </>
                      ) : (
                        <>
                          <Volume2 className="w-3 h-3" />
                          <span>Listen</span>
                        </>
                      )}
                    </button>
                    <span className="text-[11px] text-[var(--cr-muted)] tabular-nums">
                      {new Date(msg.timestamp).toLocaleTimeString([], {
                        hour: '2-digit',
                        minute: '2-digit',
                      })}
                    </span>
                  </div>
                )}
              </div>
            </div>
          );
        })}
        <div ref={chatBottomRef} />
      </div>

      {/* Quick Mid-Read Starters */}
      {activeSource && (
        <div className="px-4 py-2 border-t border-[var(--cr-hairline)] flex items-center gap-1.5 overflow-x-auto shrink-0">
          <button
            type="button"
            disabled={isSending}
            onClick={() =>
              void handleSend(
                `Explain Section ${currentParagraphIndex} simply with an everyday analogy.`
              )
            }
            className="px-3 py-1.5 rounded-full border border-[var(--cr-hairline)] bg-[var(--cr-surface)] hover:bg-[var(--cr-wash)] font-label text-[11px] text-[var(--cr-ink-secondary)] hover:text-[var(--cr-ink)] whitespace-nowrap shrink-0 cursor-pointer inline-flex items-center gap-1 transition-colors disabled:opacity-50"
          >
            <Sparkles className="w-3 h-3" />
            <span>Explain section {currentParagraphIndex}</span>
          </button>
          <button
            type="button"
            disabled={isSending}
            onClick={() =>
              void handleSend(
                `What is the main takeaway from "${activeSource.title}" up to Section ${currentParagraphIndex}?`
              )
            }
            className="px-3 py-1.5 rounded-full border border-[var(--cr-hairline)] bg-[var(--cr-surface)] hover:bg-[var(--cr-wash)] font-label text-[11px] text-[var(--cr-ink-secondary)] hover:text-[var(--cr-ink)] whitespace-nowrap shrink-0 cursor-pointer transition-colors disabled:opacity-50"
          >
            <span>Key takeaway</span>
          </button>
        </div>
      )}

      {/* Embedded Companion Composer */}
      <div className="p-3 border-t border-[var(--cr-hairline)] bg-[var(--cr-surface)] shrink-0 space-y-2">
        {interimVoiceText && (
          <p className="text-xs text-[var(--cr-muted)] italic px-1">
            Hearing: &ldquo;{interimVoiceText}...&rdquo;
          </p>
        )}
        {speechError && (
          <p className="text-xs text-[var(--cr-ink)] bg-[var(--cr-highlight-soft)] px-2.5 py-1.5 rounded-xl border border-[var(--cr-hairline)]">
            {speechError}
          </p>
        )}

        <div className="flex items-end gap-2 bg-[var(--cr-bg)] border border-[var(--cr-hairline)] focus-within:border-[var(--cr-hairline-strong)] rounded-full pl-4 pr-1.5 py-1.5 transition-colors">
          <textarea
            rows={1}
            value={inputText}
            onChange={(e) => setInputText(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey) {
                e.preventDefault();
                void handleSend();
              }
            }}
            placeholder={`Ask about Section ${currentParagraphIndex}...`}
            className="cr-composer-input flex-1 bg-transparent border-0 resize-none font-body text-sm leading-5 text-[var(--cr-ink)] placeholder:text-[var(--cr-muted)] focus:outline-none focus-visible:outline-none py-2 max-h-24 overflow-hidden"
          />

          <div className="flex items-center gap-1 shrink-0">
            {(!inputText.trim() || isListening) && !isSending && (
              <button
                type="button"
                onClick={handleToggleMic}
                className={`min-h-[36px] rounded-full inline-flex items-center justify-center gap-1.5 cursor-pointer shrink-0 transition-colors ${
                  isListening
                    ? 'px-2.5 bg-[var(--cr-yellow)] text-[#111111]'
                    : 'w-9 text-[var(--cr-ink-secondary)] hover:text-[var(--cr-ink)] hover:bg-[var(--cr-wash)]'
                }`}
                aria-label={isListening ? 'Stop listening' : 'Speak to Odee'}
                title="Ask Odee by voice"
              >
                <Mic className="w-4 h-4 shrink-0" />
                {isListening && (
                  <span className="inline-flex items-center gap-0.5 h-3.5" aria-hidden="true">
                    <span className="w-0.5 h-full bg-[#111111] rounded-full cr-wave-bar" />
                    <span
                      className="w-0.5 h-full bg-[#111111] rounded-full cr-wave-bar"
                      style={{ animationDelay: '120ms' }}
                    />
                    <span
                      className="w-0.5 h-full bg-[#111111] rounded-full cr-wave-bar"
                      style={{ animationDelay: '240ms' }}
                    />
                  </span>
                )}
              </button>
            )}

            {(inputText.trim().length > 0 || isSending) && (
              <button
                type="button"
                onClick={() => void handleSend()}
                disabled={isSending || !inputText.trim()}
                className="min-h-[36px] min-w-[36px] rounded-full bg-[var(--cr-ink)] text-[var(--cr-surface)] hover:opacity-90 inline-flex items-center justify-center cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed shrink-0 transition-opacity"
                aria-label="Send message to Odee"
                title="Send"
              >
                {isSending ? (
                  <Loader2 className="w-4 h-4 animate-spin" />
                ) : (
                  <ArrowUp className="w-4 h-4" />
                )}
              </button>
            )}
          </div>
        </div>
      </div>
    </aside>
  );
}
