import { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowRight,
  ArrowUp,
  BookOpen,
  FileText,
  Flame,
  Loader2,
  MessageSquare,
  Mic,
  PanelLeft,
  Play,
  Plus,
  Search,
  Settings2,
  Square,
  SquarePen,
  Trash2,
  Volume2,
  X,
} from 'lucide-react';
import { Mascot } from './Mascot';
import { useToast } from './ToastProvider';
import type { AssistantMessage } from './OdeeCompanionPane';
import { audioController } from '../core/audioController';
import {
  extractCourseUrlWithServer,
  fetchServerHealth,
  isAuthError,
  requestQuestionAnswer,
} from '../core/apiClient';
import {
  buildPastedTextSource,
  DEFAULT_WELCOME_SOURCE,
  parseUploadedDocument,
} from '../core/readingSources';
import {
  DEFAULT_SETTINGS,
  getTodayDateKey,
  loadSettings,
  loadSourceContent,
  loadStudyLog,
  loadUnfinishedCourses,
  saveSourceContent,
  upsertLibraryItem,
  upsertUnfinishedCourse,
} from '../core/storage';
import {
  hasSpeechRecognitionSupport,
  VoiceCommandController,
  type VoiceCommand,
} from '../core/voiceCommands';
import type {
  CourseSource,
  LipSyncFrame,
  ReaderSettings,
  ServerHealth,
  StudyLog,
  UnfinishedCourseEntry,
} from '../core/types';
import type { User } from '../core/firebase';

const ONBOARDING_DISMISSED_KEY = 'odee_onboarding_dismissed_v1';
const DAILY_GOAL_KEY = 'odee_daily_goal_min_v1';
const GOAL_OPTIONS = [10, 20, 30] as const;

export type { AssistantMessage };

export interface RecentChatSummary {
  id: string;
  title: string;
  updatedAt: number;
  sourceId?: string;
}

export interface HomeScreenProps {
  authUser: User | null;
  messages: AssistantMessage[];
  onAddMessage: (msg: AssistantMessage) => void;
  onClearChat: () => void;
  recentChats?: RecentChatSummary[];
  activeChatId?: string;
  onSelectChat?: (chatId: string) => void;
  onDeleteChat?: (chatId: string) => void;
  activeSource: CourseSource | null;
  onSelectSource: (source: CourseSource | null) => void;
  onOpenReader: (source: CourseSource, startParagraphIndex?: number, autoPlay?: boolean) => void;
  onSelectTab: (tab: 'home' | 'library' | 'history' | 'profile') => void;
  onOpenSearch?: () => void;
  onSignInRequest: () => void;
}

export function HomeScreen({
  authUser,
  messages,
  onAddMessage,
  onClearChat,
  recentChats = [],
  activeChatId,
  onSelectChat,
  onDeleteChat,
  activeSource,
  onSelectSource,
  onOpenReader,
  onSelectTab,
  onOpenSearch,
  onSignInRequest,
}: HomeScreenProps) {
  const { showToast } = useToast();
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [inputText, setInputText] = useState('');
  const [isSending, setIsSending] = useState(false);
  const [isDraggingFile, setIsDraggingFile] = useState(false);
  const [unfinishedSessions, setUnfinishedSessions] = useState<UnfinishedCourseEntry[]>([]);
  const [resumingId, setResumingId] = useState<string | null>(null);
  const [showUploadMenu, setShowUploadMenu] = useState(false);
  const [fileLoading, setFileLoading] = useState(false);
  const [fileError, setFileError] = useState<string | null>(null);
  const [studyLog, setStudyLog] = useState<StudyLog>({});
  const [dailyGoalMin, setDailyGoalMin] = useState<number>(() => {
    try {
      const raw = localStorage.getItem(DAILY_GOAL_KEY);
      const parsed = raw ? Number(raw) : 20;
      return GOAL_OPTIONS.includes(parsed as (typeof GOAL_OPTIONS)[number]) ? parsed : 20;
    } catch {
      return 20;
    }
  });
  const [onboardingDismissed, setOnboardingDismissed] = useState<boolean>(() => {
    try {
      return localStorage.getItem(ONBOARDING_DISMISSED_KEY) === '1';
    } catch {
      return false;
    }
  });

  const [isListening, setIsListening] = useState(false);
  const [interimVoiceText, setInterimVoiceText] = useState('');
  const [speechError, setSpeechError] = useState<string | null>(null);

  const [currentlySpeakingId, setCurrentlySpeakingId] = useState<string | null>(null);
  const lipSyncRef = useRef<LipSyncFrame>({ openness: 0, spread: 0 });
  const [settings, setSettings] = useState<ReaderSettings>(DEFAULT_SETTINGS);
  const [serverHealth, setServerHealth] = useState<ServerHealth | null>(null);

  const pdfInputRef = useRef<HTMLInputElement | null>(null);
  const epubInputRef = useRef<HTMLInputElement | null>(null);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const uploadMenuRef = useRef<HTMLDivElement | null>(null);
  const voiceControllerRef = useRef<VoiceCommandController | null>(null);

  useEffect(() => {
    void loadSettings().then(setSettings);
    void loadUnfinishedCourses().then(setUnfinishedSessions);
    void loadStudyLog().then(setStudyLog);
    return () => {
      voiceControllerRef.current?.stop();
    };
  }, []);

  useEffect(() => {
    if (!showUploadMenu && !sidebarOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setShowUploadMenu(false);
        setSidebarOpen(false);
      }
    };
    const onPointerDown = (e: MouseEvent) => {
      if (
        showUploadMenu &&
        uploadMenuRef.current &&
        !uploadMenuRef.current.contains(e.target as Node)
      ) {
        setShowUploadMenu(false);
      }
    };
    window.addEventListener('keydown', onKey);
    window.addEventListener('mousedown', onPointerDown);
    return () => {
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('mousedown', onPointerDown);
    };
  }, [showUploadMenu, sidebarOpen]);

  useEffect(() => {
    const el = textareaRef.current;
    if (!el) return;
    el.style.height = 'auto';
    const nextHeight = Math.min(el.scrollHeight, 160);
    el.style.height = `${nextHeight}px`;
    el.style.overflowY = el.scrollHeight > 160 ? 'auto' : 'hidden';
  }, [inputText]);

  const handleDismissOnboarding = () => {
    setOnboardingDismissed(true);
    try {
      localStorage.setItem(ONBOARDING_DISMISSED_KEY, '1');
    } catch {
      // ignore storage errors
    }
  };

  const handleSelectDailyGoal = (mins: number) => {
    setDailyGoalMin(mins);
    try {
      localStorage.setItem(DAILY_GOAL_KEY, String(mins));
    } catch {
      // ignore storage errors
    }
    showToast({ message: `Daily goal set to ${mins} min`, variant: 'info', durationMs: 2200 });
  };

  const { todayMinutes, streakDays, goalPercent } = useMemo(() => {
    const todayKey = getTodayDateKey();
    const minsToday = Math.round((studyLog[todayKey] || 0) * 10) / 10;
    const formatDateKey = (date: Date) =>
      `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;

    let streak = 0;
    const cursor = new Date();
    if ((studyLog[todayKey] || 0) <= 0) {
      cursor.setDate(cursor.getDate() - 1);
    }
    for (let i = 0; i < 365; i += 1) {
      const k = formatDateKey(cursor);
      if ((studyLog[k] || 0) > 0) {
        streak += 1;
        cursor.setDate(cursor.getDate() - 1);
      } else {
        break;
      }
    }

    const pct = dailyGoalMin > 0 ? Math.min(100, Math.round((minsToday / dailyGoalMin) * 100)) : 0;
    return { todayMinutes: minsToday, streakDays: streak, goalPercent: pct };
  }, [studyLog, dailyGoalMin]);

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


  const activeSessionProgress = useMemo(() => {
    if (!activeSource) return null;
    return unfinishedSessions.find((s) => s.id === activeSource.id) || null;
  }, [activeSource, unfinishedSessions]);

  const handleToggleSpeakMessage = (msgId: string, text: string) => {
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
      setSpeechError('Voice input requires Chrome or Edge browser.');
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

  const handleSendMessage = async (textToSend?: string) => {
    const raw = (textToSend ?? inputText).trim();
    if (!raw || isSending) return;

    if (isListening) {
      voiceControllerRef.current?.stop();
      setIsListening(false);
    }

    const userMsg: AssistantMessage = {
      id: `usr-${Date.now()}`,
      sender: 'user',
      text: raw,
      timestamp: Date.now(),
    };

    onAddMessage(userMsg);
    if (!textToSend) {
      setInputText('');
    }
    setInterimVoiceText('');
    setIsSending(true);

    const isDirectUrl =
      /^(?:https?:\/\/\S+|www\.\S+\.[a-z]{2,}(?:\/\S*)?)$/i.test(raw) &&
      !/\s/.test(raw);
    const hasMultipleParagraphs = raw.split(/\n\s*\n/).filter((p) => p.trim()).length >= 2;
    const isLongPastedText =
      !isDirectUrl &&
      !textToSend &&
      ((hasMultipleParagraphs && raw.length >= 280) ||
        (raw.length >= 600 && !raw.endsWith('?')));

    const lower = raw.toLowerCase();
    const isReadAloudRequest =
      /\b(?:read aloud|read to me|start reading|listen to this|speak this)\b/i.test(lower);

    try {
      // 1. Pasted webpage link directly in chat
      if (isDirectUrl) {
        const normalized = /^https?:\/\//i.test(raw) ? raw : `https://${raw}`;
        const parsed = await extractCourseUrlWithServer(settings.serverBaseUrl, normalized);
        await saveSourceContent(parsed);
        const entry: UnfinishedCourseEntry = {
          id: parsed.id,
          title: parsed.title,
          type: parsed.type,
          url: parsed.url || normalized,
          currentParagraph: 1,
          totalParagraphs: parsed.paragraphs.length,
          updatedAt: Date.now(),
          completed: false,
        };
        await upsertLibraryItem(entry);
        await upsertUnfinishedCourse(entry).then(setUnfinishedSessions);

        onSelectSource(parsed);
        onAddMessage({
          id: `ast-${Date.now()}`,
          sender: 'assistant',
          text: `Saved "${parsed.title}" (${parsed.paragraphs.length} sections). Tap Listen now to hear it, or ask me anything about it.`,
          timestamp: Date.now(),
          source: parsed,
        });
        return;
      }

      // 2. Long pasted passage directly in chat
      if (isLongPastedText) {
        const firstLine = raw.split('\n')[0].trim().slice(0, 56);
        const title = firstLine.length >= 6 ? firstLine : 'Pasted note';
        const newSource = buildPastedTextSource(title, raw);
        await saveSourceContent(newSource);
        const entry: UnfinishedCourseEntry = {
          id: newSource.id,
          title: newSource.title,
          type: 'website',
          currentParagraph: 1,
          totalParagraphs: newSource.paragraphs.length,
          updatedAt: Date.now(),
          completed: false,
        };
        await upsertLibraryItem(entry);
        await upsertUnfinishedCourse(entry).then(setUnfinishedSessions);

        onSelectSource(newSource);
        onAddMessage({
          id: `ast-${Date.now()}`,
          sender: 'assistant',
          text: `Saved your text as "${newSource.title}" (${newSource.paragraphs.length} sections). Tap Listen now to hear it aloud, or ask me to summarize it.`,
          timestamp: Date.now(),
          source: newSource,
        });
        return;
      }

      const docContext = activeSource;
      let replyText = '';
      let replySource: CourseSource | undefined = undefined;

      if (isReadAloudRequest && docContext) {
        const startAt = activeSessionProgress?.currentParagraph || 1;
        replyText = `I will read "${docContext.title}" aloud with you now, starting at Section ${startAt}.`;
        replySource = docContext;
        setTimeout(() => {
          onOpenReader(docContext, startAt);
        }, 900);
      } else if (docContext && docContext.paragraphs.length > 0) {
        const targetPara = docContext.paragraphs[0];
        const res = await requestQuestionAnswer(settings.serverBaseUrl, {
          question: raw,
          targetParagraph: targetPara,
          previousParagraphs: docContext.paragraphs.slice(1, 5),
          title: docContext.title,
          mode: 'reading',
        });
        replyText = res.spokenAnswer;
        replySource = docContext;
      } else {
        const res = await requestQuestionAnswer(settings.serverBaseUrl, {
          question: raw,
          mode: 'general',
        });
        replyText = res.spokenAnswer;
      }

      const assistantMsg: AssistantMessage = {
        id: `ast-${Date.now()}`,
        sender: 'assistant',
        text:
          replyText ||
          "I'm here to help you read and understand any topic. What should we explore next?",
        timestamp: Date.now(),
        source: replySource,
      };

      onAddMessage(assistantMsg);

      if (isReadAloudRequest) {
        handleToggleSpeakMessage(assistantMsg.id, assistantMsg.text);
      }
    } catch (err) {
      if (isAuthError(err) && !authUser) {
        onAddMessage({
          id: `ast-${Date.now()}`,
          sender: 'assistant',
          text: isDirectUrl
            ? 'Sign in with Google to fetch and read webpage links. You can still upload a PDF or EPUB, or paste text directly into the chat without signing in.'
            : 'Sign in with Google to chat with Odee and get instant explanations. You can still upload a PDF or EPUB and listen with device voice without signing in.',
          timestamp: Date.now(),
          needsSignIn: true,
        });
      } else {
        const realMessage = err instanceof Error ? err.message.trim() : '';
        onAddMessage({
          id: `ast-${Date.now()}`,
          sender: 'assistant',
          text: isDirectUrl
            ? realMessage ||
              'I could not extract text from that link. Try copying and pasting the text directly into the chat instead.'
            : realMessage ||
              'I could not reach Odee right now. Check your connection or try asking again in a moment.',
          timestamp: Date.now(),
        });
      }
    } finally {
      setIsSending(false);
    }
  };

  const handleFileUpload = async (file: File) => {
    setFileLoading(true);
    setFileError(null);
    try {
      const parsed = await parseUploadedDocument(file);

      await saveSourceContent(parsed);
      const entry: UnfinishedCourseEntry = {
        id: parsed.id,
        title: parsed.title,
        type: parsed.type,
        fileName: parsed.fileName,
        currentParagraph: 1,
        totalParagraphs: parsed.paragraphs.length,
        updatedAt: Date.now(),
        completed: false,
      };
      await upsertLibraryItem(entry);
      await upsertUnfinishedCourse(entry).then(setUnfinishedSessions);

      onSelectSource(parsed);
      showToast({ message: `Attached "${parsed.title}"`, variant: 'success' });

      onAddMessage({
        id: `ast-${Date.now()}`,
        sender: 'assistant',
        text: `I've attached "${parsed.title}" (${parsed.paragraphs.length} sections). Ask me for a quick summary, break down tricky terms, or open the reader to listen aloud.`,
        timestamp: Date.now(),
        source: parsed,
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Could not read document.';
      setFileError(msg);
      showToast({ message: msg, variant: 'error' });
    } finally {
      setFileLoading(false);
    }
  };

  const handleResumeSession = async (item: UnfinishedCourseEntry) => {
    setResumingId(item.id);
    try {
      if (activeSource && activeSource.id === item.id && activeSource.paragraphs.length > 0) {
        onOpenReader(activeSource, item.currentParagraph);
        return;
      }

      const cached = await loadSourceContent(item.id);
      if (cached && cached.paragraphs.length > 0) {
        onSelectSource(cached);
        onOpenReader(cached, item.currentParagraph);
        return;
      }

      if (item.url) {
        const extracted = await extractCourseUrlWithServer(settings.serverBaseUrl, item.url);
        await saveSourceContent(extracted);
        onSelectSource(extracted);
        onOpenReader(extracted, item.currentParagraph);
        return;
      }

      if (item.id === DEFAULT_WELCOME_SOURCE.id) {
        onSelectSource(DEFAULT_WELCOME_SOURCE);
        onOpenReader(DEFAULT_WELCOME_SOURCE, item.currentParagraph);
        return;
      }

      const fallbackSource: CourseSource = {
        id: item.id,
        title: item.title,
        type: item.type,
        url: item.url,
        fileName: item.fileName,
        paragraphs: [
          {
            index: item.currentParagraph,
            id: `p-${item.currentParagraph}`,
            kind: 'paragraph',
            rawText: `Re-add "${item.fileName || item.title}" from Library or Attach to keep listening.`,
          },
        ],
      };
      onSelectSource(fallbackSource);
      onOpenReader(fallbackSource, item.currentParagraph);
    } catch {
      showToast({
        message: 'Could not open that read right now. Try opening it from Library.',
        variant: 'error',
      });
    } finally {
      setResumingId(null);
    }
  };

  return (
    <div className="flex flex-col min-h-screen bg-[var(--cr-bg)] text-[var(--cr-ink)]">
      {/* Slide-Over Left Side Panel: Recent Chats */}
      {sidebarOpen && (
        <div
          className="fixed inset-0 z-50 bg-black/30 backdrop-blur-xs flex"
          onClick={() => setSidebarOpen(false)}
        >
          <aside
            aria-label="Recent chats"
            onClick={(e) => e.stopPropagation()}
            className="w-72 max-w-[82vw] h-full bg-[var(--cr-surface)] border-r border-[var(--cr-hairline)] flex flex-col shadow-xl"
          >
            <div className="h-14 px-4 flex items-center justify-between border-b border-[var(--cr-hairline)] shrink-0">
              <span className="font-heading text-base font-semibold tracking-tight text-[var(--cr-ink)]">
                Odee
              </span>
              <button
                type="button"
                onClick={() => setSidebarOpen(false)}
                aria-label="Close recent chats"
                className="w-8 h-8 rounded-full inline-flex items-center justify-center text-[var(--cr-ink-secondary)] hover:bg-[var(--cr-wash)] hover:text-[var(--cr-ink)] cursor-pointer transition-colors"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-3 shrink-0">
              <button
                type="button"
                onClick={() => {
                  onClearChat();
                  setSidebarOpen(false);
                }}
                className="w-full h-10 px-3 rounded-xl bg-[var(--cr-wash)] hover:bg-[var(--cr-highlight-soft)] text-[var(--cr-ink)] font-label text-xs inline-flex items-center gap-2 cursor-pointer transition-colors"
              >
                <SquarePen className="w-4 h-4 shrink-0" />
                <span>New chat</span>
              </button>
            </div>

            <div className="flex-1 overflow-y-auto px-3 pb-4 space-y-1">
              <p className="px-2 pb-1 text-[11px] font-label text-[var(--cr-muted)]">
                Recent chats
              </p>

              {recentChats.length > 0 ? (
                recentChats.map((chat) => {
                  const isActive = chat.id === activeChatId;
                  return (
                    <div
                      key={chat.id}
                      onClick={() => {
                        onSelectChat?.(chat.id);
                        setSidebarOpen(false);
                      }}
                      className={`group flex items-center gap-2 px-2.5 py-2 rounded-xl cursor-pointer transition-colors ${
                        isActive
                          ? 'bg-[var(--cr-wash)] text-[var(--cr-ink)]'
                          : 'text-[var(--cr-ink-secondary)] hover:bg-[var(--cr-wash)] hover:text-[var(--cr-ink)]'
                      }`}
                    >
                      <MessageSquare className="w-3.5 h-3.5 shrink-0 opacity-70" />
                      <span className="flex-1 min-w-0 truncate text-xs font-body">
                        {chat.title}
                      </span>
                      {onDeleteChat && (
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            onDeleteChat(chat.id);
                          }}
                          aria-label={`Delete chat ${chat.title}`}
                          title="Delete chat"
                          className="opacity-0 group-hover:opacity-100 focus:opacity-100 p-1 rounded-full hover:bg-[var(--cr-surface)] text-[var(--cr-muted)] hover:text-[var(--cr-ink)] cursor-pointer transition-opacity shrink-0"
                        >
                          <Trash2 className="w-3 h-3" />
                        </button>
                      )}
                    </div>
                  );
                })
              ) : (
                <p className="px-2 py-3 text-xs font-body text-[var(--cr-muted)]">
                  Your recent chats will appear here.
                </p>
              )}
            </div>
          </aside>
        </div>
      )}

      {/* Calm 1-row hairline header */}
      <header className="sticky top-0 z-40 bg-[var(--cr-bg)]/90 backdrop-blur-md border-b border-[var(--cr-hairline)] px-4 sm:px-6 h-14 flex items-center justify-between gap-4">
        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => setSidebarOpen(true)}
            className="w-9 h-9 inline-flex items-center justify-center rounded-full text-[var(--cr-ink-secondary)] hover:bg-[var(--cr-wash)] hover:text-[var(--cr-ink)] cursor-pointer transition-colors shrink-0"
            title="Recent chats"
            aria-label="Open recent chats"
          >
            <PanelLeft className="w-[18px] h-[18px]" />
          </button>
          <span className="font-heading text-lg font-semibold tracking-tight text-[var(--cr-ink)] whitespace-nowrap shrink-0 select-none">
            Odee
          </span>
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          {onOpenSearch && (
            <button
              type="button"
              onClick={onOpenSearch}
              className="w-9 h-9 inline-flex items-center justify-center rounded-full text-[var(--cr-ink-secondary)] hover:bg-[var(--cr-wash)] hover:text-[var(--cr-ink)] cursor-pointer transition-colors shrink-0"
              title="Search reads, notes, and chats (⌘K)"
              aria-label="Search Odee"
            >
              <Search className="w-[18px] h-[18px]" />
            </button>
          )}

          <button
            type="button"
            onClick={() => onSelectTab('profile')}
            className="w-9 h-9 inline-flex items-center justify-center rounded-full text-[var(--cr-ink-secondary)] hover:bg-[var(--cr-wash)] hover:text-[var(--cr-ink)] cursor-pointer transition-colors shrink-0"
            title="Settings"
            aria-label="Settings"
          >
            <Settings2 className="w-[18px] h-[18px]" />
          </button>

          {authUser ? (
            <button
              type="button"
              onClick={() => onSelectTab('profile')}
              className="ml-1 w-8 h-8 rounded-full bg-[var(--cr-ink)] text-[var(--cr-surface)] font-heading text-xs font-semibold inline-flex items-center justify-center cursor-pointer hover:opacity-85 transition-opacity shrink-0"
              title={authUser.displayName || authUser.email || 'Account'}
              aria-label="Account settings"
            >
              {(authUser.displayName?.[0] || authUser.email?.[0] || 'U').toUpperCase()}
            </button>
          ) : (
            <button
              type="button"
              onClick={onSignInRequest}
              className="ml-1 h-8 px-3.5 rounded-full bg-[var(--cr-ink)] text-[var(--cr-surface)] hover:opacity-90 font-label text-xs cursor-pointer transition-opacity whitespace-nowrap shrink-0"
            >
              Sign in
            </button>
          )}
        </div>
      </header>

      {/* Main Content Area */}
      {(() => {
        const hasActiveChat = messages.some(
          (m) => m.sender === 'user' || Boolean(m.source) || m.id !== 'msg-welcome'
        );

        const composerSection = (
          <section
            aria-label="Conversation composer"
            onDragOver={(e) => {
              e.preventDefault();
              setIsDraggingFile(true);
            }}
            onDragLeave={() => setIsDraggingFile(false)}
            onDrop={(e) => {
              e.preventDefault();
              setIsDraggingFile(false);
              const dropped = e.dataTransfer.files?.[0];
              if (dropped) void handleFileUpload(dropped);
            }}
            className={`rounded-[28px] border px-3 py-2.5 transition-colors space-y-2 relative ${
              isDraggingFile
                ? 'border-[var(--cr-ink)] bg-[var(--cr-highlight-soft)]'
                : 'border-[var(--cr-hairline-strong)] bg-[var(--cr-surface)] focus-within:border-[var(--cr-ink)]/40'
            }`}
            style={{ boxShadow: '0 8px 28px rgba(20, 20, 19, 0.05)' }}
          >
            {activeSource && (
              <div className="flex items-center justify-between gap-3 px-3 py-2 mx-0.5 rounded-2xl bg-[var(--cr-wash)]">
                <div className="flex items-center gap-2.5 min-w-0">
                  <FileText className="w-4 h-4 text-[var(--cr-ink-secondary)] shrink-0" />
                  <div className="min-w-0">
                    <span className="font-heading text-xs font-semibold text-[var(--cr-ink)] truncate block">
                      {activeSource.title}
                    </span>
                    <span className="font-body text-[11px] text-[var(--cr-muted)] block">
                      {activeSource.type.toUpperCase()} &middot; {activeSource.paragraphs.length} sections
                    </span>
                  </div>
                </div>

                <div className="flex items-center gap-1.5 shrink-0">
                  <button
                    type="button"
                    onClick={() =>
                      onOpenReader(activeSource, activeSessionProgress?.currentParagraph || 1)
                    }
                    className="h-8 px-3 rounded-full bg-[var(--cr-ink)] text-[var(--cr-surface)] hover:opacity-90 font-label text-[11px] cursor-pointer inline-flex items-center gap-1.5 whitespace-nowrap"
                  >
                    <Play className="w-3 h-3 fill-current" />
                    <span>Listen</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => onSelectSource(null)}
                    className="w-7 h-7 rounded-full hover:bg-[var(--cr-surface)] flex items-center justify-center cursor-pointer text-[var(--cr-muted)] hover:text-[var(--cr-ink)]"
                    aria-label="Detach document"
                    title="Detach document"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            )}

            {isDraggingFile && (
              <div className="py-1 text-center font-label text-xs text-[var(--cr-ink)]">
                Drop your PDF or EPUB to attach it
              </div>
            )}

            <div className="flex items-end gap-2">
              {/* Left: + opens compact upload menu (PDF / EPUB only) */}
              <div className="relative shrink-0" ref={uploadMenuRef}>
                <button
                  type="button"
                  onClick={() => setShowUploadMenu((v) => !v)}
                  disabled={fileLoading}
                  className={`w-10 h-10 rounded-full inline-flex items-center justify-center cursor-pointer transition-colors shrink-0 disabled:opacity-50 ${
                    showUploadMenu
                      ? 'bg-[var(--cr-wash)] text-[var(--cr-ink)]'
                      : 'text-[var(--cr-ink-secondary)] hover:bg-[var(--cr-wash)] hover:text-[var(--cr-ink)]'
                  }`}
                  aria-label="Upload file"
                  aria-expanded={showUploadMenu}
                  aria-haspopup="menu"
                  title="Upload PDF or EPUB"
                >
                  {fileLoading ? (
                    <Loader2 className="w-5 h-5 animate-spin" />
                  ) : (
                    <Plus
                      className={`w-5 h-5 transition-transform duration-150 ${
                        showUploadMenu ? 'rotate-45' : ''
                      }`}
                    />
                  )}
                </button>

                {showUploadMenu && (
                  <div
                    role="menu"
                    className={`absolute left-0 w-48 rounded-2xl border border-[var(--cr-hairline)] bg-[var(--cr-surface)] p-1.5 z-50 space-y-0.5 ${
                      hasActiveChat ? 'bottom-full mb-3' : 'top-full mt-3'
                    }`}
                    style={{ boxShadow: 'var(--cr-shadow-modal)' }}
                  >
                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => {
                        setShowUploadMenu(false);
                        pdfInputRef.current?.click();
                      }}
                      className="w-full h-10 flex items-center gap-2.5 px-3 rounded-xl hover:bg-[var(--cr-wash)] text-left font-body text-xs font-medium text-[var(--cr-ink)] cursor-pointer"
                    >
                      <FileText className="w-4 h-4 shrink-0 text-[var(--cr-ink-secondary)]" />
                      <span>Upload PDF</span>
                    </button>
                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => {
                        setShowUploadMenu(false);
                        epubInputRef.current?.click();
                      }}
                      className="w-full h-10 flex items-center gap-2.5 px-3 rounded-xl hover:bg-[var(--cr-wash)] text-left font-body text-xs font-medium text-[var(--cr-ink)] cursor-pointer"
                    >
                      <BookOpen className="w-4 h-4 shrink-0 text-[var(--cr-ink-secondary)]" />
                      <span>Upload EPUB</span>
                    </button>
                  </div>
                )}
              </div>

              {/* Center: Auto-growing input */}
              <textarea
                ref={textareaRef}
                rows={1}
                value={inputText}
                onChange={(e) => setInputText(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && !e.shiftKey) {
                    e.preventDefault();
                    void handleSendMessage();
                  }
                }}
                placeholder={
                  activeSource
                    ? `Ask about "${activeSource.title}"`
                    : 'Ask Odee anything'
                }
                className="cr-composer-input flex-1 min-w-0 bg-transparent border-0 resize-none font-body text-[15px] leading-6 text-[var(--cr-ink)] placeholder:text-[var(--cr-muted)] focus:outline-none focus-visible:outline-none py-2 max-h-40 overflow-hidden"
              />

              {/* Right edge: Mic when empty/listening, Send arrow once typing */}
              <div className="flex items-center gap-1.5 shrink-0">
                {(!inputText.trim() || isListening) && !isSending && (
                  <button
                    type="button"
                    onClick={handleToggleMic}
                    className={`h-10 rounded-full inline-flex items-center justify-center gap-1.5 cursor-pointer transition-colors shrink-0 ${
                      isListening
                        ? 'px-3 bg-[var(--cr-yellow)] text-[#141413]'
                        : 'w-10 text-[var(--cr-ink-secondary)] hover:bg-[var(--cr-wash)] hover:text-[var(--cr-ink)]'
                    }`}
                    aria-label={isListening ? 'Stop listening' : 'Start voice input'}
                    title={isListening ? 'Listening... tap to stop' : 'Talk to Odee'}
                  >
                    <Mic className="w-5 h-5 shrink-0" />
                    {isListening && (
                      <span className="inline-flex items-center gap-0.5 h-3.5" aria-hidden="true">
                        <span className="w-0.5 h-full bg-[#141413] rounded-full cr-wave-bar" />
                        <span
                          className="w-0.5 h-full bg-[#141413] rounded-full cr-wave-bar"
                          style={{ animationDelay: '110ms' }}
                        />
                        <span
                          className="w-0.5 h-full bg-[#141413] rounded-full cr-wave-bar"
                          style={{ animationDelay: '220ms' }}
                        />
                      </span>
                    )}
                  </button>
                )}

                {(inputText.trim().length > 0 || isSending) && (
                  <button
                    type="button"
                    onClick={() => void handleSendMessage()}
                    disabled={isSending || !inputText.trim()}
                    className="w-10 h-10 rounded-full bg-[var(--cr-ink)] text-[var(--cr-surface)] hover:opacity-90 inline-flex items-center justify-center cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed transition-opacity shrink-0"
                    aria-label="Send message to Odee"
                    title="Send"
                  >
                    {isSending ? (
                      <Loader2 className="w-4 h-4 animate-spin shrink-0" />
                    ) : (
                      <ArrowUp className="w-5 h-5 shrink-0" />
                    )}
                  </button>
                )}
              </div>
            </div>

            {interimVoiceText && (
              <div className="text-xs text-[var(--cr-muted)] italic px-3 pb-0.5">
                Hearing: &ldquo;{interimVoiceText}...&rdquo;
              </div>
            )}

            {(speechError || fileError) && (
              <div className="text-xs text-[var(--cr-ink)] bg-[var(--cr-highlight-soft)] px-3 py-2 mx-1 rounded-xl">
                {speechError || fileError}
              </div>
            )}
          </section>
        );

        return (
          <>
            <input
              ref={pdfInputRef}
              type="file"
              accept=".pdf,application/pdf"
              className="hidden"
              onChange={(e) => {
                const f = e.target.files?.[0];
                if (f) void handleFileUpload(f);
                e.target.value = '';
              }}
            />
            <input
              ref={epubInputRef}
              type="file"
              accept=".epub,application/epub+zip"
              className="hidden"
              onChange={(e) => {
                const f = e.target.files?.[0];
                if (f) void handleFileUpload(f);
                e.target.value = '';
              }}
            />

            {hasActiveChat ? (
              <>
                {/* Active Chat View: messages sit right at the top where your eyes are */}
                <main
                  id="main-content"
                  className="flex-1 w-full max-w-[680px] mx-auto px-5 sm:px-6 pt-5 pb-44 flex flex-col space-y-5"
                >
                  <section className="space-y-5" aria-label="Conversation with Odee">
                    {messages.map((msg) => {
                      const isAst = msg.sender === 'assistant';
                      const isSpeakingThis = currentlySpeakingId === msg.id;

                      return (
                        <div
                          key={msg.id}
                          className={`flex flex-col ${isAst ? 'items-start' : 'items-end'}`}
                        >
                          <div
                            className={`text-[15px] font-body leading-relaxed ${
                              isAst
                                ? 'w-full text-[var(--cr-ink)]'
                                : 'max-w-[85%] px-4 py-2.5 rounded-2xl bg-[var(--cr-wash)] text-[var(--cr-ink)]'
                            }`}
                          >
                            <p className="whitespace-pre-wrap">{msg.text}</p>

                            {isAst && msg.needsSignIn && !authUser && (
                              <button
                                type="button"
                                onClick={onSignInRequest}
                                className="mt-3 cr-btn-primary !min-h-[38px] !px-4 text-xs"
                              >
                                Sign in with Google
                              </button>
                            )}

                            {msg.source && (
                              <div className="mt-3 px-3.5 py-2.5 rounded-xl bg-[var(--cr-wash)] flex flex-wrap items-center justify-between gap-3">
                                <div className="min-w-0">
                                  <span className="font-heading text-xs font-semibold text-[var(--cr-ink)] truncate block">
                                    {msg.source.title}
                                  </span>
                                  <span className="font-body text-[11px] text-[var(--cr-muted)] block">
                                    {msg.source.type.toUpperCase()} &middot; {msg.source.paragraphs.length} sections
                                  </span>
                                </div>
                                <button
                                  type="button"
                                  onClick={() => {
                                    onSelectSource(msg.source!);
                                    onOpenReader(msg.source!, 1, false);
                                  }}
                                  className="h-8 px-3.5 rounded-full bg-[var(--cr-ink)] text-[var(--cr-surface)] hover:opacity-90 font-label text-[11px] inline-flex items-center gap-1.5 cursor-pointer shrink-0"
                                >
                                  <Play className="w-3 h-3 fill-current" />
                                  <span>Listen now</span>
                                </button>
                              </div>
                            )}

                            {isAst && (
                              <div className="mt-2 flex items-center gap-3 text-xs font-label text-[var(--cr-muted)]">
                                <button
                                  type="button"
                                  onClick={() => handleToggleSpeakMessage(msg.id, msg.text)}
                                  className={`inline-flex items-center gap-1 cursor-pointer transition-colors ${
                                    isSpeakingThis
                                      ? 'text-[var(--cr-ink)] font-semibold'
                                      : 'hover:text-[var(--cr-ink)]'
                                  }`}
                                  aria-label={isSpeakingThis ? 'Stop speaking' : 'Listen to Odee speak'}
                                >
                                  {isSpeakingThis ? (
                                    <>
                                      <Square className="w-3 h-3 fill-current" />
                                      <span>Stop</span>
                                    </>
                                  ) : (
                                    <>
                                      <Volume2 className="w-3.5 h-3.5" />
                                      <span>Listen</span>
                                    </>
                                  )}
                                </button>
                                <span aria-hidden="true">&middot;</span>
                                <span className="tabular-nums">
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

                    {isSending && (
                      <div
                        role="status"
                        aria-live="polite"
                        aria-label="Odee is answering"
                        className="w-full space-y-2.5 pt-1"
                      >
                        <div className="flex items-center gap-2">
                          <span
                            className="w-2.5 h-2.5 rounded-full bg-[var(--cr-yellow)] animate-pulse shrink-0"
                            aria-hidden="true"
                          />
                          <span className="text-xs font-label text-[var(--cr-muted)]">
                            Thinking
                          </span>
                        </div>
                        <div className="space-y-2 max-w-md" aria-hidden="true">
                          <div className="h-3 w-4/5 rounded-full bg-[var(--cr-wash)] animate-pulse" />
                          <div className="h-3 w-3/5 rounded-full bg-[var(--cr-wash)] animate-pulse" />
                        </div>
                      </div>
                    )}
                  </section>
                </main>

                {/* Docked Composer Bar above BottomNav */}
                <div className="fixed bottom-16 left-0 right-0 z-30 pointer-events-none bg-gradient-to-t from-[var(--cr-bg)] via-[var(--cr-bg)]/95 to-transparent pt-4 pb-3 px-4 sm:px-6">
                  <div className="max-w-[680px] mx-auto pointer-events-auto">
                    {composerSection}
                  </div>
                </div>
              </>
            ) : (
              /* Fresh Home View: calm centered greeting + composer */
              <main
                id="main-content"
                className="flex-1 w-full max-w-[680px] mx-auto px-5 sm:px-6 pt-10 sm:pt-14 pb-28 flex flex-col space-y-8"
              >
                {/* Calm Editorial Greeting */}
                <section className="flex flex-col items-center text-center space-y-3 select-none">
                  <div className="flex justify-center">
                    <Mascot
                      status={currentlySpeakingId ? 'reading' : isListening ? 'listening' : 'idle'}
                      lipSyncRef={lipSyncRef}
                      sentencePulse={0}
                      width={76}
                      isHappy={!isListening}
                    />
                  </div>

                  <h1
                    className="font-heading text-2xl sm:text-[32px] font-semibold tracking-tight text-[var(--cr-ink)] leading-[1.18] max-w-lg"
                    style={{ textWrap: 'balance' }}
                  >
                    Keep your mind sharp while you work.
                  </h1>
                </section>

                {composerSection}

                {/* Quiet Quick Prompts when a document is attached */}
                {activeSource && (
                  <div className="flex flex-wrap items-center justify-center gap-2 -mt-4">
                    <button
                      type="button"
                      disabled={isSending}
                      onClick={() =>
                        void handleSendMessage(
                          `Give me 3 clear key takeaways from "${activeSource.title}" in plain language.`
                        )
                      }
                      className="text-xs font-label text-[var(--cr-ink-secondary)] hover:text-[var(--cr-ink)] px-3 py-1.5 rounded-full bg-[var(--cr-wash)] hover:bg-[var(--cr-highlight-soft)] transition-colors cursor-pointer disabled:opacity-50"
                    >
                      Summarize key takeaways
                    </button>
                    <button
                      type="button"
                      disabled={isSending}
                      onClick={() =>
                        void handleSendMessage(
                          `Break down the toughest concepts or jargon in "${activeSource.title}" with simple analogies.`
                        )
                      }
                      className="text-xs font-label text-[var(--cr-ink-secondary)] hover:text-[var(--cr-ink)] px-3 py-1.5 rounded-full bg-[var(--cr-wash)] hover:bg-[var(--cr-highlight-soft)] transition-colors cursor-pointer disabled:opacity-50"
                    >
                      Break down tricky terms
                    </button>
                  </div>
                )}

                {/* Airy Dismissible Quick Start */}
                {!onboardingDismissed && (
                  <section
                    aria-label="Quick start"
                    className="rounded-2xl border border-[var(--cr-hairline)] bg-[var(--cr-surface)] p-5 space-y-4"
                  >
                    <div className="flex items-start justify-between gap-3">
                      <div>
                        <h2 className="font-heading text-sm font-semibold text-[var(--cr-ink)]">
                          Quick start
                        </h2>
                        <p className="font-body text-xs text-[var(--cr-muted)] mt-0.5">
                          Read deeper without pausing your workday.
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={handleDismissOnboarding}
                        aria-label="Dismiss quick start"
                        className="p-1 rounded-full text-[var(--cr-muted)] hover:bg-[var(--cr-wash)] hover:text-[var(--cr-ink)] cursor-pointer shrink-0"
                      >
                        <X className="w-4 h-4" />
                      </button>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 text-xs font-body leading-relaxed">
                      <div>
                        <strong className="font-heading font-semibold text-[var(--cr-ink)] block mb-0.5">
                          1. Drop a read
                        </strong>
                        <span className="text-[var(--cr-muted)]">
                          PDF, EPUB, notes, or any article link.
                        </span>
                      </div>
                      <div>
                        <strong className="font-heading font-semibold text-[var(--cr-ink)] block mb-0.5">
                          2. Interrupt by voice
                        </strong>
                        <span className="text-[var(--cr-muted)]">
                          Ask questions or tap Recap if you zone out.
                        </span>
                      </div>
                      <div>
                        <strong className="font-heading font-semibold text-[var(--cr-ink)] block mb-0.5">
                          3. Float anywhere
                        </strong>
                        <span className="text-[var(--cr-muted)]">
                          Press Alt+O to listen over any tab.
                        </span>
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-4 pt-1">
                      <button
                        type="button"
                        onClick={() => {
                          onSelectSource(DEFAULT_WELCOME_SOURCE);
                          onOpenReader(DEFAULT_WELCOME_SOURCE, 1, true);
                        }}
                        className="cr-btn-primary !min-h-[38px] !px-4 text-xs inline-flex items-center gap-1.5"
                      >
                        <Play className="w-3 h-3 fill-current" />
                        <span>Try 30-sec demo</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => onSelectTab('profile')}
                        className="font-label text-xs text-[var(--cr-muted)] hover:text-[var(--cr-ink)] cursor-pointer transition-colors"
                      >
                        Overlay setup
                      </button>
                    </div>
                  </section>
                )}

                {/* Quiet Daily Goal Line */}
                <section aria-label="Daily listening goal" className="space-y-2 pt-2">
                  <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                    <div className="flex items-center gap-2 text-[var(--cr-ink-secondary)] tabular-nums">
                      <span className="font-medium text-[var(--cr-ink)]">
                        {todayMinutes} / {dailyGoalMin} min today
                      </span>
                      {streakDays > 0 && (
                        <>
                          <span aria-hidden="true" className="text-[var(--cr-muted)]">&middot;</span>
                          <span className="inline-flex items-center gap-1 text-[var(--cr-muted)]">
                            <Flame className="w-3.5 h-3.5 text-[#D9A200]" aria-hidden="true" />
                            <span>{streakDays}-day streak</span>
                          </span>
                        </>
                      )}
                      {goalPercent >= 100 && (
                        <>
                          <span aria-hidden="true" className="text-[var(--cr-muted)]">&middot;</span>
                          <span className="text-[var(--cr-ink)] font-medium">Goal hit</span>
                        </>
                      )}
                    </div>

                    <div
                      className="inline-flex items-center p-0.5 rounded-full bg-[var(--cr-wash)]"
                      role="group"
                      aria-label="Daily listening goal"
                    >
                      {GOAL_OPTIONS.map((mins) => (
                        <button
                          key={mins}
                          type="button"
                          onClick={() => handleSelectDailyGoal(mins)}
                          className={`px-2.5 py-0.5 rounded-full font-label text-[11px] cursor-pointer transition-colors tabular-nums ${
                            dailyGoalMin === mins
                              ? 'bg-[var(--cr-surface)] text-[var(--cr-ink)] shadow-xs'
                              : 'text-[var(--cr-muted)] hover:text-[var(--cr-ink)]'
                          }`}
                        >
                          {mins}m
                        </button>
                      ))}
                    </div>
                  </div>

                  <div className="w-full h-[3px] rounded-full bg-[var(--cr-hairline)] overflow-hidden">
                    <div
                      className="h-full bg-[var(--cr-yellow)] rounded-full transition-all duration-300"
                      style={{ width: `${goalPercent}%` }}
                    />
                  </div>
                </section>

                {/* Continue Listening — Hairline List Rows */}
                <section className="space-y-2" aria-label="Continue listening">
                  <div className="flex items-center justify-between pb-1">
                    <h2 className="font-heading text-sm font-semibold text-[var(--cr-ink)]">
                      Pick up mid-thought
                    </h2>
                    {unfinishedSessions.length > 0 && (
                      <button
                        type="button"
                        onClick={() => onSelectTab('library')}
                        className="font-label text-xs text-[var(--cr-muted)] hover:text-[var(--cr-ink)] cursor-pointer transition-colors"
                      >
                        All in Library
                      </button>
                    )}
                  </div>

                  {unfinishedSessions.length > 0 ? (
                    <div className="divide-y divide-[var(--cr-hairline)] border-t border-b border-[var(--cr-hairline)]">
                      {unfinishedSessions.slice(0, 3).map((item) => {
                        const percent = Math.round((item.currentParagraph / item.totalParagraphs) * 100);
                        const formatLabel =
                          item.type === 'pdf' ? 'PDF' : item.type === 'epub' ? 'EPUB' : 'Article';
                        const isResuming = resumingId === item.id;

                        return (
                          <div
                            key={item.id}
                            onClick={() => void handleResumeSession(item)}
                            className="py-4 flex items-center justify-between gap-4 cursor-pointer group"
                          >
                            <div className="min-w-0 flex-1 space-y-1.5">
                              <h3 className="font-heading text-[15px] font-medium text-[var(--cr-ink)] truncate group-hover:opacity-75 transition-opacity">
                                {item.title}
                              </h3>
                              <div className="text-xs font-body text-[var(--cr-muted)] tabular-nums">
                                {formatLabel} &middot; Section {item.currentParagraph} of {item.totalParagraphs} &middot; {percent}%
                              </div>
                              <div className="w-40 max-w-full h-[2px] rounded-full bg-[var(--cr-hairline)] overflow-hidden">
                                <div
                                  className="h-full bg-[var(--cr-ink)] rounded-full transition-all duration-300"
                                  style={{ width: `${Math.max(4, percent)}%` }}
                                />
                              </div>
                            </div>

                            <button
                              type="button"
                              disabled={isResuming}
                              onClick={(e) => {
                                e.stopPropagation();
                                void handleResumeSession(item);
                              }}
                              className="h-8 px-3.5 rounded-full bg-[var(--cr-wash)] hover:bg-[var(--cr-ink)] hover:text-[var(--cr-surface)] text-[var(--cr-ink)] font-label text-xs inline-flex items-center gap-1.5 shrink-0 cursor-pointer transition-colors disabled:opacity-50"
                            >
                              {isResuming ? (
                                <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" />
                              ) : (
                                <>
                                  <span>Resume</span>
                                  <ArrowRight className="w-3 h-3 shrink-0" />
                                </>
                              )}
                            </button>
                          </div>
                        );
                      })}
                    </div>
                  ) : (
                    <div className="py-6 border-t border-b border-[var(--cr-hairline)] flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                      <p className="font-body text-sm text-[var(--cr-muted)]">
                        No reads yet. Start with a 1-minute sample essay to hear how Odee feels.
                      </p>
                      <button
                        type="button"
                        onClick={() => {
                          onSelectSource(DEFAULT_WELCOME_SOURCE);
                          onOpenReader(DEFAULT_WELCOME_SOURCE, 1, true);
                        }}
                        className="cr-btn-secondary !min-h-[36px] !px-4 text-xs shrink-0 self-start sm:self-center"
                      >
                        Play sample
                      </button>
                    </div>
                  )}
                </section>
              </main>
            )}
          </>
        );
      })()}
    </div>
  );
}
