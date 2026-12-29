import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  Calendar,
  Check,
  ChevronDown,
  ExternalLink,
  FileText,
  Gauge,
  Globe,
  History,
  Link2,
  Loader2,
  MessageSquare,
  Mic,
  MicOff,
  Moon,
  MoreHorizontal,
  Pause,
  Play,
  Plus,
  RotateCcw,
  Search,
  Settings2,
  SkipBack,
  SkipForward,
  Sparkles,
  Square,
  Timer,
  Upload,
  Volume2,
  Wrench,
  X,
} from 'lucide-react';
import {
  auth,
  onAuthStateChanged,
  signInWithGoogle,
  signOutUser,
  syncUserProfileDoc,
  type User,
} from '../core/firebase';
import { useToast } from './ToastProvider';
import {
  checkQuizAnswerWithServer,
  cleanParagraphWithServer,
  extractCourseUrlWithServer,
  fetchServerHealth,
  matchStartWithServer,
  requestArticlesSummary,
  requestExpoundAnswer,
  requestQuestionAnswer,
  requestQuizQuestions,
  requestRelatedArticles,
  sanitizeExternalUrl,
} from '../core/apiClient';
import type { PageBridge } from '../core/bridge';
import { fuzzyMatchStartQuery } from '../core/domExtractor';
import {
  buildPastedTextSource,
  DEFAULT_WELCOME_SOURCE,
  parseUploadedDocument,
} from '../core/readingSources';
import {
  deleteNoteFromCloud,
  pushNoteToCloud,
  pushQuizAttemptToCloud,
  scheduleLibraryItemSync,
  scheduleSettingsSync,
  scheduleStudyDaySync,
  syncAllFromCloud,
} from '../core/cloudSync';
import {
  addStudyMinutes,
  clampSpeed,
  clampVolume,
  DEFAULT_SETTINGS,
  getCachedCleanText,
  getSavedProgress,
  getTodayDateKey,
  loadNotes,
  loadSettings,
  loadStudyLog,
  loadUnfinishedCourses,
  removeUnfinishedCourse,
  saveNotesList,
  saveProgress,
  saveQuizAttempt,
  saveSettings,
  saveSourceContent,
  setCachedCleanText,
  upsertLibraryItem,
  upsertUnfinishedCourse,
} from '../core/storage';
import {
  loadAppearancePrefs,
  loadNoteComments,
  saveAppearancePrefs,
  type NoteCommentsMap,
  type ReaderAppearancePrefs,
} from '../core/readerPrefs';
import {
  cleanTextDeterministic,
  describeVisualBlockFallback,
  hashParagraphKey,
  splitIntoSentences,
} from '../core/textCleaner';
import {
  audioController,
  getBrowserVoices,
  getRankedBrowserVoices,
  isLowQualityVoiceName,
  resolveBrowserVoice,
  type AudioSpeakOptions,
  type RankedBrowserVoice,
} from '../core/audioController';
import type {
  CourseParagraph,
  CourseSource,
  ExpoundResult,
  LipSyncFrame,
  QuizQuestion,
  ReaderSettings,
  ReaderStatus,
  RelatedArticle,
  SavedNote,
  ServerHealth,
  StudyLog,
  UnfinishedCourseEntry,
} from '../core/types';
import {
  addDebugEntry,
  clearDebugLog,
  subscribeDebugLog,
  type DebugEntry,
} from '../core/debugLog';
import {
  hasSpeechRecognitionSupport,
  isRunningInIframe,
  VoiceCommandController,
  type VoiceCommand,
} from '../core/voiceCommands';
import { BookReaderSurface, type ActiveWordPointer } from './BookReaderSurface';
import { ExpoundPanel } from './ExpoundPanel';
import { Mascot } from './Mascot';
import { NotesPanel } from './NotesPanel';
import {
  formatTimerSeconds,
  playPomodoroChime,
  PomodoroDrawer,
} from './PomodoroTimer';
import { QuizPanel } from './QuizPanel';
import { PasteTextModal, ReaderDiagnosticsDrawer } from './ReaderModals';
import { ReaderSettingsDrawer } from './ReaderSettingsDrawer';
import { StudyCalendar } from './StudyCalendar';

type PanelView = 'paragraphs' | 'expound' | 'quiz' | 'notes' | 'calendar';

interface SidePanelAppProps {
  bridge?: PageBridge;
  isExtension?: boolean;
  onActiveParagraphChange?: (index: number | null) => void;
  onNavigateExternal?: (url: string) => void;
  initialSource?: CourseSource | null;
  initialParagraphIndex?: number;
  autoPlayOnMount?: boolean;
  onBackToHome?: () => void;
  onOpenSettings?: () => void;
  onOpenSearch?: () => void;
  onOpenNotebook?: (tab?: 'notes' | 'chats' | 'activity') => void;
  onExplainIntoChat?: (payload: {
    sourceId: string;
    paragraphIndex: number;
    question?: string;
    answer: string;
    articles?: RelatedArticle[];
    grounded?: boolean;
  }) => void;
  onSourceLoaded?: (source: CourseSource) => void;
  assistantOpen?: boolean;
  onToggleAssistant?: () => void;
}

const GEMINI_VOICES = [
  { id: 'Kore', label: 'Kore' },
  { id: 'Puck', label: 'Puck' },
  { id: 'Charon', label: 'Charon' },
  { id: 'Fenrir', label: 'Fenrir' },
  { id: 'Zephyr', label: 'Zephyr' },
] as const;

const GEMINI_VOICE_IDS = new Set<string>(GEMINI_VOICES.map((v) => v.id));
const VOICE_PREVIEW_SENTENCE =
  'Welcome back, let us walk through this course together at a calm, natural pace.';
const DEFAULT_VOICE_STYLE =
  'Read the following like a calm, warm podcast host explaining a course to a friend. Natural pace. Slight pauses at commas and full stops. Do not sound like a news announcer.';

export function SidePanelApp({
  bridge,
  isExtension = false,
  onActiveParagraphChange,
  onNavigateExternal,
  initialSource,
  initialParagraphIndex,
  autoPlayOnMount = false,
  onBackToHome,
  onOpenSettings,
  onOpenSearch,
  onOpenNotebook,
  onExplainIntoChat,
  onSourceLoaded,
  assistantOpen,
  onToggleAssistant,
}: SidePanelAppProps) {
  const { showToast } = useToast();
  const [authReady, setAuthReady] = useState(false);
  const [authUser, setAuthUser] = useState<User | null>(null);
  const [authBusy, setAuthBusy] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);
  const [source, setSource] = useState<CourseSource | null>(initialSource ?? null);
  const [activeView, setActiveView] = useState<PanelView>('paragraphs');
  const [status, setStatus] = useState<ReaderStatus>('idle');
  const [currentParaIndex, setCurrentParaIndex] = useState<number>(initialParagraphIndex ?? 1);
  const [currentSentenceText, setCurrentSentenceText] = useState<string>('');
  const [activeWord, setActiveWord] = useState<ActiveWordPointer | null>(null);
  const [pauseAtParagraph, setPauseAtParagraph] = useState<number | null>(null);
  const [savedResumePara, setSavedResumePara] = useState<number | null>(null);
  const [sentencePulse, setSentencePulse] = useState(0);

  const [settings, setSettings] = useState<ReaderSettings>(DEFAULT_SETTINGS);
  const [showSettings, setShowSettings] = useState(false);
  const [serverHealth, setServerHealth] = useState<ServerHealth | null>(null);
  const [browserVoices, setBrowserVoices] = useState<SpeechSynthesisVoice[]>([]);
  const [usingDeviceVoice, setUsingDeviceVoice] = useState(false);
  const [activeCloudSource, setActiveCloudSource] = useState<'fish' | 'gemini'>('gemini');
  const [activeCloudLabel, setActiveCloudLabel] = useState<string>('');
  const [deviceVoiceName, setDeviceVoiceName] = useState<string>('System default');
  const [geminiTtsError, setGeminiTtsError] = useState<string | null>(null);
  const [previewingVoice, setPreviewingVoice] = useState(false);
  const [previewSourceNotice, setPreviewSourceNotice] = useState<string | null>(null);
  const [switchingVoice, setSwitchingVoice] = useState(false);
  const [rateLimitNotice, setRateLimitNotice] = useState<string | null>(null);

  useEffect(() => {
    if (initialSource) {
      setSource(initialSource);
      const startAt =
        initialParagraphIndex && initialParagraphIndex > 0 ? initialParagraphIndex : 1;
      setCurrentParaIndex(startAt);
      currentParaRef.current = startAt;
      onSourceLoaded?.(initialSource);
    }
  }, [initialSource, initialParagraphIndex, onSourceLoaded]);

  const [micListening, setMicListening] = useState(false);
  const [interimTranscript, setInterimTranscript] = useState('');
  const [lastCommandLabel, setLastCommandLabel] = useState<string | null>(null);
  const [micError, setMicError] = useState<string | null>(null);
  const [micPermissionDenied, setMicPermissionDenied] = useState(false);
  const [requestingMicPermission, setRequestingMicPermission] = useState(false);

  const [showSourceMenu, setShowSourceMenu] = useState(false);
  const [showToolsMenu, setShowToolsMenu] = useState(false);
  const [showSpeedMenu, setShowSpeedMenu] = useState(false);
  const [showVoiceMenu, setShowVoiceMenu] = useState(false);
  const [showSleepMenu, setShowSleepMenu] = useState(false);
  const [showSectionSearch, setShowSectionSearch] = useState(false);
  const [showDiagnostics, setShowDiagnostics] = useState(false);

  // Reader appearance (Aa) prefs & personal note takeaways (local UI prefs)
  const [appearancePrefs, setAppearancePrefs] = useState<ReaderAppearancePrefs>(() =>
    loadAppearancePrefs()
  );
  const [noteComments, setNoteComments] = useState<NoteCommentsMap>(() => loadNoteComments());

  // Sleep timer state ('off' | 'end' | minutes)
  const [sleepMode, setSleepMode] = useState<'off' | 'end' | number>('off');
  const [sleepTargetAt, setSleepTargetAt] = useState<number | null>(null);
  const [sleepSecondsLeft, setSleepSecondsLeft] = useState<number>(0);
  const sleepEndSectionRef = useRef<number | null>(null);

  const [startQuery, setStartQuery] = useState('');
  const [courseUrlInput, setCourseUrlInput] = useState('');
  const [showUrlBar, setShowUrlBar] = useState(false);
  const [urlLoading, setUrlLoading] = useState(false);
  const [urlError, setUrlError] = useState<string | null>(null);
  const [fileLoading, setFileLoading] = useState(false);
  const [extractError, setExtractError] = useState<string | null>(null);
  const [showPasteTextModal, setShowPasteTextModal] = useState(false);
  const [pasteTextTitle, setPasteTextTitle] = useState('');
  const [pasteTextContent, setPasteTextContent] = useState('');

  // Expound & Q&A state
  const [expoundResult, setExpoundResult] = useState<ExpoundResult | null>(null);
  const [loadingExpoundAnswer, setLoadingExpoundAnswer] = useState(false);
  const [loadingArticles, setLoadingArticles] = useState(false);
  const [loadingArticlesSummary, setLoadingArticlesSummary] = useState(false);
  const [expoundError, setExpoundError] = useState<string | null>(null);
  const [awaitingContinue, setAwaitingContinue] = useState(false);

  // Quiz state
  const [quizQuestions, setQuizQuestions] = useState<QuizQuestion[]>([]);
  const [quizIndex, setQuizIndex] = useState(0);
  const [quizLoading, setQuizLoading] = useState(false);
  const [quizError, setQuizError] = useState<string | null>(null);
  const [quizCompleted, setQuizCompleted] = useState(false);

  // Notes, Unfinished Courses & Study Calendar state
  const [notes, setNotes] = useState<SavedNote[]>([]);
  const [unfinishedCourses, setUnfinishedCourses] = useState<UnfinishedCourseEntry[]>([]);
  const [studyLog, setStudyLog] = useState<StudyLog>({});
  const [debugEntries, setDebugEntries] = useState<DebugEntry[]>([]);

  // Pomodoro focus timer state
  const [showPomodoro, setShowPomodoro] = useState(false);
  const [pomodoroDurationMin, setPomodoroDurationMin] = useState(25);
  const [pomodoroSecondsLeft, setPomodoroSecondsLeft] = useState(25 * 60);
  const [pomodoroRunning, setPomodoroRunning] = useState(false);
  const [pomodoroCompleted, setPomodoroCompleted] = useState(false);
  const pomodoroTargetAtRef = useRef<number | null>(null);
  const pomodoroSecondsLeftRef = useRef(pomodoroSecondsLeft);
  pomodoroSecondsLeftRef.current = pomodoroSecondsLeft;

  // High-frequency lip-sync ref read by Mascot rAF loop
  const lipSyncRef = useRef<LipSyncFrame>({ openness: 0, spread: 0 });

  // Mutable refs for async playback & voice command loops
  const voiceRef = useRef(new VoiceCommandController());
  const cleanMemCacheRef = useRef(new Map<string, string>());
  const sourceRef = useRef<CourseSource | null>(null);
  const settingsRef = useRef<ReaderSettings>(settings);
  const healthRef = useRef<ServerHealth | null>(null);
  const isReadingRef = useRef(false);
  const readingSessionRef = useRef(0);
  const expoundSessionRef = useRef(0);
  const expoundAbortRef = useRef<AbortController | null>(null);
  const expoundResultRef = useRef<ExpoundResult | null>(null);
  const switchingToVoiceRef = useRef<string | null>(null);
  const keepCurrentPositionRef = useRef(false);
  const currentParaRef = useRef(1);
  const lastReadParaRef = useRef<number | null>(null);
  const savedResumeParaRef = useRef<number | null>(null);
  const unfinishedCoursesRef = useRef<UnfinishedCourseEntry[]>([]);
  const handleLoadCourseUrlRef = useRef<((rawInput: string, autoPlay?: boolean) => Promise<void>) | null>(null);
  const currentSentenceRef = useRef(0);
  const nextSentenceOffsetRef = useRef(0);
  const statusRef = useRef<ReaderStatus>(status);
  const previewingRef = useRef(previewingVoice);
  const pauseAtRef = useRef<number | null>(null);
  const awaitingContinueRef = useRef(false);
  const quizActiveRef = useRef(false);
  const quizQuestionsRef = useRef<QuizQuestion[]>([]);
  const quizIndexRef = useRef(0);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const lastExtractedUrlRef = useRef<string>('');
  const urlChangeTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  sourceRef.current = source;
  settingsRef.current = settings;
  healthRef.current = serverHealth;
  statusRef.current = status;
  previewingRef.current = previewingVoice;
  pauseAtRef.current = pauseAtParagraph;
  awaitingContinueRef.current = awaitingContinue;
  expoundResultRef.current = expoundResult;
  savedResumeParaRef.current = savedResumePara;
  unfinishedCoursesRef.current = unfinishedCourses;
  quizQuestionsRef.current = quizQuestions;
  quizIndexRef.current = quizIndex;

  // Close open dropdown menus on outside click or Escape
  useEffect(() => {
    if (
      !showSourceMenu &&
      !showToolsMenu &&
      !showSpeedMenu &&
      !showVoiceMenu &&
      !showSleepMenu
    ) {
      return;
    }
    const onPointerDown = (e: PointerEvent) => {
      const target = e.target as HTMLElement | null;
      if (target?.closest('[data-dropdown-root="true"]')) return;
      setShowSourceMenu(false);
      setShowToolsMenu(false);
      setShowSpeedMenu(false);
      setShowVoiceMenu(false);
      setShowSleepMenu(false);
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setShowSourceMenu(false);
        setShowToolsMenu(false);
        setShowSpeedMenu(false);
        setShowVoiceMenu(false);
        setShowSleepMenu(false);
      }
    };
    document.addEventListener('pointerdown', onPointerDown);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('pointerdown', onPointerDown);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [showSourceMenu, showSpeedMenu, showToolsMenu, showVoiceMenu, showSleepMenu]);

  // Observe Firebase Google authentication state
  useEffect(() => {
    const unsub = onAuthStateChanged(auth, (user) => {
      setAuthUser(user);
      setAuthReady(true);
      if (user) {
        setAuthError(null);
        void syncUserProfileDoc(user).catch(() => undefined);
        if (isExtension) {
          void syncAllFromCloud(user)
            .then(async () => {
              const [freshSettings, freshNotes, freshCourses, freshLog] = await Promise.all([
                loadSettings(),
                loadNotes(),
                loadUnfinishedCourses(),
                loadStudyLog(),
              ]);
              settingsRef.current = freshSettings;
              setSettings(freshSettings);
              setNotes(freshNotes);
              setUnfinishedCourses(freshCourses);
              setStudyLog(freshLog);
            })
            .catch(() => undefined);
        }
      }
    });
    return unsub;
  }, [isExtension]);

  // Check speech support / iframe environment, subscribe to live debug log, and track mic permission state
  useEffect(() => {
    const unsub = subscribeDebugLog(setDebugEntries);
    if (!hasSpeechRecognitionSupport()) {
      setMicError('Voice commands need Chrome or Edge.');
    }

    let permStatus: PermissionStatus | null = null;
    let cancelled = false;
    const handlePermChange = () => {
      if (!permStatus || cancelled) return;
      if (permStatus.state === 'denied') {
        setMicPermissionDenied(true);
        addDebugEntry(
          'mic',
          'NotAllowedError: microphone permission state changed to denied',
          false
        );
      } else if (permStatus.state === 'granted') {
        setMicPermissionDenied(false);
        addDebugEntry('mic', 'permission state changed to granted', true);
      }
    };

    if (typeof navigator !== 'undefined' && navigator.permissions?.query) {
      void navigator.permissions
        .query({ name: 'microphone' as PermissionName })
        .then((statusObj) => {
          if (cancelled) return;
          permStatus = statusObj;
          if (statusObj.state === 'denied') {
            addDebugEntry(
              'mic',
              'NotAllowedError: microphone permission state is denied',
              false
            );
          }
          statusObj.addEventListener?.('change', handlePermChange);
        })
        .catch(() => {
          // Permissions query for microphone may not be supported in all contexts
        });
    }

    return () => {
      cancelled = true;
      permStatus?.removeEventListener?.('change', handlePermChange);
      unsub();
    };
  }, []);

  // Sync active theme attribute for Paper / Sepia / Dark palette switching
  useEffect(() => {
    if (typeof document === 'undefined') return;
    if (settings.darkMode) {
      document.documentElement.dataset.theme = 'dark';
    } else if (appearancePrefs.theme === 'sepia') {
      document.documentElement.dataset.theme = 'sepia';
    } else {
      document.documentElement.removeAttribute('data-theme');
    }
  }, [settings.darkMode, appearancePrefs.theme]);

  // Keep screen awake while actively reading/listening (graceful no-op if unsupported)
  useEffect(() => {
    if (status !== 'reading' || typeof navigator === 'undefined') return;
    const wl = (navigator as Navigator & { wakeLock?: { request: (t: 'screen') => Promise<{ release: () => Promise<void> }> } }).wakeLock;
    if (!wl) return;
    let sentinel: { release: () => Promise<void> } | null = null;
    let cancelled = false;
    const acquire = async () => {
      try {
        const next = await wl.request('screen');
        if (cancelled) {
          void next.release().catch(() => undefined);
          return;
        }
        sentinel = next;
      } catch {
        // Ignore if browser blocks wake lock (low battery / background tab)
      }
    };
    void acquire();
    const onVisChange = () => {
      if (document.visibilityState === 'visible' && !cancelled) {
        void acquire();
      }
    };
    document.addEventListener('visibilitychange', onVisChange);
    return () => {
      cancelled = true;
      document.removeEventListener('visibilitychange', onVisChange);
      if (sentinel) {
        void sentinel.release().catch(() => undefined);
      }
    };
  }, [status]);

  // Sleep timer countdown handler
  useEffect(() => {
    if (typeof sleepMode !== 'number' || !sleepTargetAt) return;
    const tick = () => {
      const left = Math.max(0, Math.ceil((sleepTargetAt - Date.now()) / 1000));
      setSleepSecondsLeft(left);
      if (left === 0) {
        setSleepMode('off');
        setSleepTargetAt(null);
        sleepEndSectionRef.current = null;
        if (isReadingRef.current) {
          isReadingRef.current = false;
          audioController.stop((frame) => {
            lipSyncRef.current = frame;
          });
          setStatus('paused');
          setLastCommandLabel('Sleep timer paused playback');
        }
      }
    };
    tick();
    const timer = window.setInterval(tick, 1000);
    return () => window.clearInterval(timer);
  }, [sleepMode, sleepTargetAt]);

  // Load persisted settings, notes, study log, and server health on mount
  useEffect(() => {
    void (async () => {
      const [loadedSettings, loadedNotes, loadedStudy, loadedUnfinished] = await Promise.all([
        loadSettings(),
        loadNotes(),
        loadStudyLog(),
        loadUnfinishedCourses(),
      ]);
      // Normalize any legacy provider setting to Gemini/auto and clamp speed
      const normalizedProvider =
        (loadedSettings.ttsProvider as string) === 'cloud'
          ? 'gemini'
          : loadedSettings.ttsProvider;
      const cleanSettings = {
        ...loadedSettings,
        ttsProvider: normalizedProvider,
        speed: clampSpeed(loadedSettings.speed),
        volume: clampVolume(loadedSettings.volume),
        darkMode: Boolean(loadedSettings.darkMode),
      };
      if (typeof document !== 'undefined') {
        const savedPrefs = loadAppearancePrefs();
        if (cleanSettings.darkMode) {
          document.documentElement.dataset.theme = 'dark';
        } else if (savedPrefs.theme === 'sepia') {
          document.documentElement.dataset.theme = 'sepia';
        } else {
          document.documentElement.removeAttribute('data-theme');
        }
      }
      audioController.setVolume(cleanSettings.volume);
      setSettings(cleanSettings);
      setNotes(loadedNotes);
      setStudyLog(loadedStudy);
      setUnfinishedCourses(loadedUnfinished);

      if (cleanSettings.ttsProvider === 'browser') {
        setUsingDeviceVoice(true);
        setDeviceVoiceName(resolveBrowserVoice(cleanSettings.deviceVoice).voiceName);
        setGeminiTtsError(null);
      }

      try {
        const health = await fetchServerHealth(cleanSettings.serverBaseUrl);
        setServerHealth(health);
        const wantsFish =
          cleanSettings.ttsProvider === 'fish' ||
          (cleanSettings.ttsProvider === 'auto' && Boolean(health.fishAudioConfigured));
        const hasRequestedCloud =
          cleanSettings.ttsProvider === 'fish'
            ? Boolean(health.fishAudioConfigured)
            : cleanSettings.ttsProvider === 'gemini'
              ? health.geminiConfigured
              : Boolean(health.fishAudioConfigured || health.geminiConfigured);

        if (cleanSettings.ttsProvider !== 'browser' && !hasRequestedCloud) {
          setUsingDeviceVoice(true);
          setDeviceVoiceName(resolveBrowserVoice(cleanSettings.deviceVoice).voiceName);
          setGeminiTtsError(
            'Cloud voice is unavailable right now — using your device voice.'
          );
        } else if (cleanSettings.ttsProvider !== 'browser') {
          setUsingDeviceVoice(false);
          setActiveCloudSource(wantsFish ? 'fish' : 'gemini');
          setActiveCloudLabel(wantsFish ? 'Cloud voice' : cleanSettings.voice);
          setGeminiTtsError(null);
        }
      } catch {
        setServerHealth(null);
        if (cleanSettings.ttsProvider !== 'browser') {
          setUsingDeviceVoice(true);
          setDeviceVoiceName(resolveBrowserVoice(cleanSettings.deviceVoice).voiceName);
          setGeminiTtsError("Odee couldn't connect right now — using your device voice.");
        }
      }
    })();

    const refreshVoices = () => {
      setBrowserVoices(getBrowserVoices());
      setDeviceVoiceName(resolveBrowserVoice(settingsRef.current.deviceVoice).voiceName);
    };
    refreshVoices();
    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      window.speechSynthesis.addEventListener?.('voiceschanged', refreshVoices);
      return () => {
        window.speechSynthesis.removeEventListener?.('voiceschanged', refreshVoices);
      };
    }
  }, []);

  // Track study minutes while reading or answering
  useEffect(() => {
    if (status !== 'reading' && status !== 'answering') return;
    const interval = setInterval(() => {
      const s = sourceRef.current;
      void addStudyMinutes(
        0.25,
        s ? { sourceId: s.id, sourceTitle: s.title } : undefined
      ).then(setStudyLog);
    }, 15000);
    return () => clearInterval(interval);
  }, [status]);

  // Pomodoro countdown loop with audible chime notification on completion
  useEffect(() => {
    if (!pomodoroRunning) return;
    if (pomodoroTargetAtRef.current === null) {
      pomodoroTargetAtRef.current = Date.now() + pomodoroSecondsLeftRef.current * 1000;
    }

    const tick = () => {
      const targetAt = pomodoroTargetAtRef.current;
      if (targetAt === null) return;
      const remaining = Math.max(0, Math.ceil((targetAt - Date.now()) / 1000));
      setPomodoroSecondsLeft(remaining);
      if (remaining === 0) {
        pomodoroTargetAtRef.current = null;
        setPomodoroRunning(false);
        setPomodoroCompleted(true);
        setShowPomodoro(true);
        setLastCommandLabel('Focus timer complete!');
        playPomodoroChime(clampVolume(settingsRef.current.volume));
        addDebugEntry('voice', `Pomodoro focus timer finished (${pomodoroDurationMin}m)`, true);
        const s = sourceRef.current;
        void addStudyMinutes(
          pomodoroDurationMin,
          s ? { sourceId: s.id, sourceTitle: s.title } : undefined
        ).then(setStudyLog);
      }
    };

    tick();
    const interval = setInterval(tick, 250);
    return () => clearInterval(interval);
  }, [pomodoroDurationMin, pomodoroRunning]);

  const handlePomodoroSelectDuration = useCallback((mins: number) => {
    const safeMins = Math.max(1, Math.min(180, Math.floor(mins)));
    pomodoroTargetAtRef.current = null;
    setPomodoroRunning(false);
    setPomodoroCompleted(false);
    setPomodoroDurationMin(safeMins);
    setPomodoroSecondsLeft(safeMins * 60);
  }, []);

  const handlePomodoroToggle = useCallback(() => {
    if (pomodoroRunning) {
      pomodoroTargetAtRef.current = null;
      setPomodoroRunning(false);
      return;
    }
    const nextSeconds = pomodoroSecondsLeft > 0 ? pomodoroSecondsLeft : pomodoroDurationMin * 60;
    setPomodoroSecondsLeft(nextSeconds);
    setPomodoroCompleted(false);
    pomodoroTargetAtRef.current = Date.now() + nextSeconds * 1000;
    setPomodoroRunning(true);
  }, [pomodoroDurationMin, pomodoroRunning, pomodoroSecondsLeft]);

  const handlePomodoroReset = useCallback(() => {
    pomodoroTargetAtRef.current = null;
    setPomodoroRunning(false);
    setPomodoroCompleted(false);
    setPomodoroSecondsLeft(pomodoroDurationMin * 60);
  }, [pomodoroDurationMin]);

  const updateSettings = useCallback((patch: Partial<ReaderSettings>) => {
    if (patch.volume !== undefined) {
      audioController.setVolume(clampVolume(patch.volume));
    }
    const next: ReaderSettings = {
      ...settingsRef.current,
      ...patch,
      speed: clampSpeed(patch.speed ?? settingsRef.current.speed),
      volume: clampVolume(patch.volume ?? settingsRef.current.volume),
    };
    settingsRef.current = next;
    setSettings(next);
    void saveSettings(next);
    scheduleSettingsSync(next);
  }, []);

  const buildSpeakOptions = useCallback(
    (callbacks?: {
      provider?: ReaderSettings['ttsProvider'];
      onSentenceStart?: (text: string) => void;
      onWordProgress?: AudioSpeakOptions['onWordProgress'];
    }): AudioSpeakOptions => ({
      baseUrl: settingsRef.current.serverBaseUrl,
      getVoice: () => settingsRef.current.voice,
      getFishVoiceId: () => settingsRef.current.fishVoiceId,
      getDeviceVoice: () => settingsRef.current.deviceVoice,
      getStyle: () => healthRef.current?.voiceStyle || DEFAULT_VOICE_STYLE,
      getSpeed: () => clampSpeed(settingsRef.current.speed),
      getVolume: () => clampVolume(settingsRef.current.volume),
      provider: callbacks?.provider ?? settingsRef.current.ttsProvider,
      geminiAvailable: Boolean(healthRef.current?.geminiConfigured),
      fishAvailable: Boolean(healthRef.current?.fishAudioConfigured),
      onSentenceStart: (text: string) => {
        setSentencePulse((n) => n + 1);
        callbacks?.onSentenceStart?.(text);
      },
      onWordProgress: callbacks?.onWordProgress,
      onLipSync: (frame: LipSyncFrame) => {
        lipSyncRef.current = frame;
      },
      onUsingDeviceVoice: (
        isDevice: boolean,
        error?: string,
        resolvedVoiceName?: string,
        cloudSource?: 'fish' | 'gemini'
      ) => {
        setUsingDeviceVoice(isDevice);
        if (isDevice) {
          if (resolvedVoiceName) {
            setDeviceVoiceName(resolvedVoiceName);
          }
          setGeminiTtsError(error || null);
        } else {
          if (cloudSource) {
            setActiveCloudSource(cloudSource);
          }
          if (resolvedVoiceName) {
            setActiveCloudLabel(resolvedVoiceName);
          }
          setGeminiTtsError(null);
        }
      },
      onRateLimit: (notice: string | null) => {
        setRateLimitNotice(notice);
      },
      onVoiceUsed: (usedVoice: string) => {
        if (switchingToVoiceRef.current && usedVoice === switchingToVoiceRef.current) {
          switchingToVoiceRef.current = null;
          setSwitchingVoice(false);
        }
      },
    }),
    []
  );

  const getCachedCleanedParagraphText = useCallback(
    async (para: CourseParagraph): Promise<string | null> => {
      const cacheKey = hashParagraphKey(para.rawText, para.kind);
      const mem = cleanMemCacheRef.current.get(cacheKey);
      if (mem) return mem;

      const stored = await getCachedCleanText(cacheKey);
      if (stored) {
        cleanMemCacheRef.current.set(cacheKey, stored);
        return stored;
      }
      return null;
    },
    []
  );

  // Clean paragraph with caching and AbortSignal support
  const getCleanedParagraphText = useCallback(
    async (para: CourseParagraph, title: string, signal?: AbortSignal): Promise<string> => {
      const cacheKey = hashParagraphKey(para.rawText, para.kind);
      const existing = await getCachedCleanedParagraphText(para);
      if (existing) return existing;

      const fallback =
        para.kind === 'image' || para.kind === 'code' || para.kind === 'table'
          ? describeVisualBlockFallback(para)
          : cleanTextDeterministic(para.rawText);

      if (settingsRef.current.useAiCleaning && healthRef.current?.geminiConfigured) {
        try {
          const cleaned = await cleanParagraphWithServer(
            settingsRef.current.serverBaseUrl,
            para,
            title,
            (notice) => setRateLimitNotice(notice),
            signal
          );
          if (cleaned) {
            cleanMemCacheRef.current.set(cacheKey, cleaned);
            void setCachedCleanText(cacheKey, cleaned);
            return cleaned;
          }
        } catch (err) {
          if (err instanceof DOMException && err.name === 'AbortError') {
            throw err;
          }
        }
      }

      cleanMemCacheRef.current.set(cacheKey, fallback);
      return fallback;
    },
    [getCachedCleanedParagraphText]
  );

  const setAwaitingContinueSync = useCallback((value: boolean) => {
    awaitingContinueRef.current = value;
    setAwaitingContinue(value);
  }, []);

  const cancelPendingExpound = useCallback(() => {
    expoundSessionRef.current++;
    if (expoundAbortRef.current) {
      expoundAbortRef.current.abort();
      expoundAbortRef.current = null;
    }
    setLoadingExpoundAnswer(false);
    setLoadingArticles(false);
    setLoadingArticlesSummary(false);
  }, []);

  const stopReading = useCallback(() => {
    readingSessionRef.current++;
    isReadingRef.current = false;
    setActiveWord(null);
    audioController.stop((frame) => {
      lipSyncRef.current = frame;
    });
    setStatus((prev) => {
      if (prev === 'reading' || prev === 'searching' || prev === 'answering') {
        return 'paused';
      }
      return prev;
    });
  }, []);

  const handleHardStop = useCallback(() => {
    readingSessionRef.current++;
    isReadingRef.current = false;
    cancelPendingExpound();
    quizActiveRef.current = false;
    setPreviewingVoice(false);
    setAwaitingContinueSync(false);
    setCurrentSentenceText('');
    setActiveWord(null);
    keepCurrentPositionRef.current = true;
    audioController.stop((frame) => {
      lipSyncRef.current = frame;
    });
    setStatus(voiceRef.current.isActive() ? 'listening' : 'idle');
  }, [cancelPendingExpound, setAwaitingContinueSync]);

  const handleGoogleSignIn = useCallback(async () => {
    setAuthBusy(true);
    setAuthError(null);
    try {
      await signInWithGoogle();
    } catch (err) {
      setAuthError(err instanceof Error ? err.message : 'Unable to sign in with Google.');
    } finally {
      setAuthBusy(false);
    }
  }, []);

  const handleSignOut = useCallback(async () => {
    handleHardStop();
    voiceRef.current.stop();
    setMicListening(false);
    setShowSettings(false);
    await signOutUser();
  }, [handleHardStop]);

  const startReadingFrom = useCallback(
    async (startParaIdx: number, startSentenceIdx = 0) => {
      const activeSource = sourceRef.current;
      if (!activeSource || activeSource.paragraphs.length === 0) return;

      const total = activeSource.paragraphs.length;
      const clampedIdx = Math.max(1, Math.min(startParaIdx, total));

      cancelPendingExpound();
      readingSessionRef.current++;
      const sessionId = readingSessionRef.current;
      isReadingRef.current = true;
      keepCurrentPositionRef.current = true;
      setAwaitingContinueSync(false);
      setPreviewingVoice(false);
      quizActiveRef.current = false;
      setStatus('reading');

      // Resume hands-free listening automatically if the user has voice control enabled
      if (
        settingsRef.current.micEnabled &&
        !voiceRef.current.isActive() &&
        !micPermissionDenied &&
        hasSpeechRecognitionSupport()
      ) {
        void startVoiceRecognitionRef.current?.();
      }

      currentSentenceRef.current = startSentenceIdx;
      nextSentenceOffsetRef.current = startSentenceIdx;

      const completed = await audioController.playParagraphs({
        ...buildSpeakOptions({
          onSentenceStart: (sText) => {
            if (!isReadingRef.current || readingSessionRef.current !== sessionId) return;
            currentSentenceRef.current = nextSentenceOffsetRef.current;
            const sentCount = Math.max(1, splitIntoSentences(sText).length);
            nextSentenceOffsetRef.current += sentCount;
            setCurrentSentenceText(sText);
            setActiveWord({
              paragraphIndex: currentParaRef.current,
              spokenText: sText,
              charIndex: 0,
              charLength: 1,
            });
          },
          onWordProgress: (info) => {
            if (!isReadingRef.current || readingSessionRef.current !== sessionId) return;
            setActiveWord({
              paragraphIndex: currentParaRef.current,
              ...info,
            });
          },
        }),
        paragraphs: activeSource.paragraphs,
        startParagraphIndex: clampedIdx,
        startSentenceIndex: startSentenceIdx,
        getCachedClean: getCachedCleanedParagraphText,
        cleanParagraph: (para, signal) =>
          getCleanedParagraphText(para, activeSource.title, signal),
        onParagraphStart: (paraIdx) => {
          if (!isReadingRef.current || readingSessionRef.current !== sessionId) return;
          if (pauseAtRef.current !== null && paraIdx > pauseAtRef.current) {
            const pausedAfter = pauseAtRef.current;
            setPauseAtParagraph(null);
            stopReading();
            setLastCommandLabel(`Paused after paragraph ${pausedAfter}`);
            return;
          }
          currentParaRef.current = paraIdx;
          lastReadParaRef.current = paraIdx;
          const initialOffset = paraIdx === clampedIdx ? startSentenceIdx : 0;
          currentSentenceRef.current = initialOffset;
          nextSentenceOffsetRef.current = initialOffset;
          setCurrentParaIndex(paraIdx);
          onActiveParagraphChange?.(paraIdx);
          if (activeSource.type === 'website' && !activeSource.isRemoteExtract && bridge) {
            void bridge.highlightParagraph(paraIdx);
          }
          void saveProgress(activeSource.id, paraIdx);
          if (paraIdx < activeSource.paragraphs.length) {
            setSavedResumePara(paraIdx > 1 ? paraIdx : null);
            const libEntry = {
              id: activeSource.id,
              title: activeSource.title,
              type: activeSource.type,
              url: activeSource.url,
              fileName: activeSource.fileName,
              currentParagraph: paraIdx,
              totalParagraphs: activeSource.paragraphs.length,
              updatedAt: Date.now(),
            };
            void upsertLibraryItem(libEntry);
            scheduleLibraryItemSync(libEntry);
            void upsertUnfinishedCourse(libEntry).then(setUnfinishedCourses);
          }
        },
        shouldPauseAfterParagraph: (paraIdx) =>
          (pauseAtRef.current !== null && paraIdx >= pauseAtRef.current) ||
          (sleepEndSectionRef.current !== null && paraIdx >= sleepEndSectionRef.current),
      });

      if (!completed || !isReadingRef.current || readingSessionRef.current !== sessionId) {
        return;
      }

      if (sleepEndSectionRef.current !== null && currentParaRef.current >= sleepEndSectionRef.current) {
        sleepEndSectionRef.current = null;
        setSleepMode('off');
        setSleepTargetAt(null);
        setSleepSecondsLeft(0);
        isReadingRef.current = false;
        setStatus('paused');
        setLastCommandLabel('Sleep timer paused at end of section');
        return;
      }

      if (pauseAtRef.current !== null && currentParaRef.current >= pauseAtRef.current) {
        const pausedAfter = pauseAtRef.current;
        setPauseAtParagraph(null);
        isReadingRef.current = false;
        setStatus('paused');
        setLastCommandLabel(`Paused after section ${pausedAfter}`);
        return;
      }

      isReadingRef.current = false;
      lipSyncRef.current = { openness: 0, spread: 0 };
      setStatus('finished');
      setCurrentSentenceText('');
      setActiveWord(null);
      setSavedResumePara(null);
      const finishedEntry: UnfinishedCourseEntry = {
        id: activeSource.id,
        title: activeSource.title,
        type: activeSource.type,
        url: activeSource.url,
        fileName: activeSource.fileName,
        currentParagraph: activeSource.paragraphs.length,
        totalParagraphs: activeSource.paragraphs.length,
        updatedAt: Date.now(),
        completed: true,
        finishedAt: Date.now(),
      };
      void upsertLibraryItem(finishedEntry);
      scheduleLibraryItemSync(finishedEntry);
      void removeUnfinishedCourse(activeSource.id).then(setUnfinishedCourses);
      void addStudyMinutes(0.5, {
        sourceId: activeSource.id,
        sourceTitle: activeSource.title,
      }).then((nextLog) => {
        setStudyLog(nextLog);
        const today = getTodayDateKey();
        if (nextLog[today]) scheduleStudyDaySync(today, nextLog[today]);
      });
    },
    [
      bridge,
      buildSpeakOptions,
      cancelPendingExpound,
      getCachedCleanedParagraphText,
      getCleanedParagraphText,
      onActiveParagraphChange,
      setAwaitingContinueSync,
      stopReading,
    ]
  );

  const autoPlayedSourceIdRef = useRef<string | null>(null);
  useEffect(() => {
    if (!autoPlayOnMount || !source || source.paragraphs.length === 0) return;
    if (autoPlayedSourceIdRef.current === source.id) return;
    autoPlayedSourceIdRef.current = source.id;
    const startIdx = initialParagraphIndex && initialParagraphIndex > 0 ? initialParagraphIndex : 1;
    const timer = window.setTimeout(() => {
      void startReadingFrom(startIdx, 0);
    }, 180);
    return () => window.clearTimeout(timer);
  }, [autoPlayOnMount, source, initialParagraphIndex, startReadingFrom]);

  const handleVoiceChange = useCallback(
    (newVoice: string) => {
      const wasReading = isReadingRef.current || statusRef.current === 'reading';
      const activePara = currentParaRef.current || 1;

      // Stop all current audio, cancel pending requests, and clear preloaded next chunk
      readingSessionRef.current++;
      isReadingRef.current = false;
      cancelPendingExpound();
      setPreviewingVoice(false);
      setPreviewSourceNotice(null);
      currentSentenceRef.current = 0;
      setCurrentSentenceText('');
      audioController.stop((frame) => {
        lipSyncRef.current = frame;
      });
      audioController.clearPreloaded();

      const patch: Partial<ReaderSettings> = { voice: newVoice };
      if (GEMINI_VOICE_IDS.has(newVoice) && settingsRef.current.ttsProvider === 'browser') {
        patch.ttsProvider = 'auto';
        setUsingDeviceVoice(!healthRef.current?.geminiConfigured);
      }

      switchingToVoiceRef.current = newVoice;
      setSwitchingVoice(wasReading);
      updateSettings(patch);
      addDebugEntry('voice', `Selected voice: ${newVoice}`, true);

      if (wasReading && sourceRef.current && sourceRef.current.paragraphs.length > 0) {
        void startReadingFrom(activePara, 0);
      } else {
        setStatus(
          statusRef.current === 'paused'
            ? 'paused'
            : voiceRef.current.isActive()
              ? 'listening'
              : 'idle'
        );
      }
    },
    [cancelPendingExpound, startReadingFrom, updateSettings]
  );

  const handleDeviceVoiceChange = useCallback(
    (newDeviceVoice: string) => {
      const wasReading = isReadingRef.current || statusRef.current === 'reading';
      const activePara = currentParaRef.current || 1;

      readingSessionRef.current++;
      isReadingRef.current = false;
      cancelPendingExpound();
      setPreviewingVoice(false);
      setPreviewSourceNotice(null);
      currentSentenceRef.current = 0;
      setCurrentSentenceText('');
      audioController.stop((frame) => {
        lipSyncRef.current = frame;
      });
      audioController.clearPreloaded();

      const resolvedName = resolveBrowserVoice(newDeviceVoice).voiceName;
      setDeviceVoiceName(resolvedName);
      updateSettings({ deviceVoice: newDeviceVoice });
      addDebugEntry('voice', `Selected free device voice: ${resolvedName}`, true);

      if (wasReading && sourceRef.current && sourceRef.current.paragraphs.length > 0) {
        void startReadingFrom(activePara, 0);
      } else {
        setStatus(
          statusRef.current === 'paused'
            ? 'paused'
            : voiceRef.current.isActive()
              ? 'listening'
              : 'idle'
        );
      }
    },
    [cancelPendingExpound, startReadingFrom, updateSettings]
  );

  const handlePreviewVoice = useCallback(
    async (forceMode?: 'fish' | 'gemini' | 'device') => {
      readingSessionRef.current++;
      isReadingRef.current = false;
      cancelPendingExpound();
      setPreviewingVoice(true);
      setPreviewSourceNotice(null);

      const selectedVoice = GEMINI_VOICE_IDS.has(settingsRef.current.voice)
        ? settingsRef.current.voice
        : 'Kore';

      if (!GEMINI_VOICE_IDS.has(settingsRef.current.voice)) {
        updateSettings({ voice: selectedVoice });
      }

      const providerForPreview: ReaderSettings['ttsProvider'] =
        forceMode === 'device'
          ? 'browser'
          : forceMode === 'fish'
            ? 'fish'
            : forceMode === 'gemini'
              ? 'gemini'
              : settingsRef.current.ttsProvider;

      try {
        const res = await audioController.speakOneShot(VOICE_PREVIEW_SENTENCE, {
          ...buildSpeakOptions({
            provider: providerForPreview,
          }),
          getVoice: () => selectedVoice,
        });
        if (res.source === 'fish') {
          setPreviewSourceNotice(`Preview played via ${res.voiceName}`);
        } else if (res.source === 'gemini') {
          setPreviewSourceNotice(`Preview played via cloud voice: ${res.voiceName}`);
        } else {
          setDeviceVoiceName(res.voiceName);
          setPreviewSourceNotice(
            `Preview played via device voice: ${res.voiceName}${
              providerForPreview !== 'browser' && res.error ? ` (${res.error})` : ''
            }`
          );
        }
      } finally {
        setPreviewingVoice(false);
        if (!isReadingRef.current) {
          setStatus(voiceRef.current.isActive() ? 'listening' : 'idle');
        }
      }
    },
    [buildSpeakOptions, cancelPendingExpound, updateSettings]
  );

  // Extract active page and restore saved progress
  const extractCurrentPage = useCallback(
    async (autoContinue = false) => {
      if (!bridge) return;
      setExtractError(null);
      try {
        const extracted = await bridge.extractActivePage((clickedIdx) => {
          void startReadingFrom(clickedIdx, 0);
        });
        if (!extracted || extracted.paragraphs.length === 0) {
          setExtractError('No readable course paragraphs detected on this page.');
          return;
        }
        if (extracted.url) {
          lastExtractedUrlRef.current = extracted.url;
        }
        setSource(extracted);
        const saved = await getSavedProgress(extracted.id);
        const validSaved =
          saved && saved > 1 && saved <= extracted.paragraphs.length ? saved : null;
        setSavedResumePara(validSaved);
        if (validSaved) {
          lastReadParaRef.current = validSaved;
        }

        if (autoContinue) {
          void startReadingFrom(validSaved ?? 1, 0);
        } else if (validSaved) {
          keepCurrentPositionRef.current = true;
          setCurrentParaIndex(validSaved);
          currentParaRef.current = validSaved;
          currentSentenceRef.current = 0;
          if (validSaved < extracted.paragraphs.length) {
            void upsertUnfinishedCourse({
              id: extracted.id,
              title: extracted.title,
              type: extracted.type,
              url: extracted.url,
              fileName: extracted.fileName,
              currentParagraph: validSaved,
              totalParagraphs: extracted.paragraphs.length,
              updatedAt: Date.now(),
            }).then(setUnfinishedCourses);
          }
        } else {
          keepCurrentPositionRef.current = false;
          setCurrentParaIndex(1);
          currentParaRef.current = 1;
          currentSentenceRef.current = 0;
        }
      } catch (err) {
        setExtractError(err instanceof Error ? err.message : 'Unable to read active tab.');
      }
    },
    [bridge, startReadingFrom]
  );

  useEffect(() => {
    if (bridge) {
      const chromeStorageApi =
        isExtension && typeof chrome !== 'undefined'
          ? (chrome.storage as {
              local?: {
                get: (keys: string[]) => Promise<Record<string, unknown>>;
                remove: (key: string) => Promise<void>;
              };
              onChanged?: {
                addListener: (fn: (changes: Record<string, { newValue?: unknown }>, area: string) => void) => void;
                removeListener: (fn: (changes: Record<string, { newValue?: unknown }>, area: string) => void) => void;
              };
            })
          : null;

      if (chromeStorageApi?.local) {
        void chromeStorageApi.local
          .get(['odee_pending_extract_at'])
          .then((data) => {
            const ts = Number(data?.odee_pending_extract_at || 0);
            const shouldAutoPlay = ts > 0 && Date.now() - ts < 10_000;
            if (ts > 0) {
              void chromeStorageApi.local?.remove('odee_pending_extract_at').catch(() => undefined);
            }
            void extractCurrentPage(shouldAutoPlay);
          })
          .catch(() => {
            void extractCurrentPage(false);
          });
      } else {
        void extractCurrentPage(false);
      }

      const storageListener = (
        changes: Record<string, { newValue?: unknown }>,
        area: string
      ) => {
        if (area !== 'local' || !changes.odee_pending_extract_at?.newValue) return;
        void chromeStorageApi?.local?.remove('odee_pending_extract_at').catch(() => undefined);
        void extractCurrentPage(true);
      };
      if (chromeStorageApi?.onChanged) {
        chromeStorageApi.onChanged.addListener(storageListener);
      }

      const unsub = bridge.onUrlChanged((newUrl) => {
        // Never overwrite an uploaded PDF/EPUB or URL-loaded lesson on browser tab switches
        if (
          sourceRef.current &&
          (sourceRef.current.type !== 'website' ||
            (isExtension && sourceRef.current.isRemoteExtract))
        ) {
          return;
        }
        if (newUrl && newUrl === lastExtractedUrlRef.current) {
          return;
        }
        const wasReading = isReadingRef.current;
        stopReading();
        if (urlChangeTimerRef.current) {
          clearTimeout(urlChangeTimerRef.current);
        }
        urlChangeTimerRef.current = setTimeout(() => {
          urlChangeTimerRef.current = null;
          void extractCurrentPage(wasReading);
        }, 300);
      });
      return () => {
        if (urlChangeTimerRef.current) {
          clearTimeout(urlChangeTimerRef.current);
          urlChangeTimerRef.current = null;
        }
        if (chromeStorageApi?.onChanged) {
          chromeStorageApi.onChanged.removeListener(storageListener);
        }
        unsub();
      };
    } else {
      // Standalone web app mode: default to welcome guide if no source loaded yet
      setSource((prev) => prev ?? DEFAULT_WELCOME_SOURCE);
    }
  }, [bridge, extractCurrentPage, isExtension, stopReading]);

  // Priority start: (1) Selection -> (2) Query -> (3) Saved/Stopped position -> (4) Viewport
  const handleSmartPlay = useCallback(
    async (explicitQuery?: string) => {
      const activeSource = sourceRef.current;
      if (!activeSource || activeSource.paragraphs.length === 0) {
        if (bridge) {
          await extractCurrentPage(true);
        } else {
          setSource(DEFAULT_WELCOME_SOURCE);
          void startReadingFrom(1, 0);
        }
        return;
      }

      if (activeSource.type === 'website' && !activeSource.isRemoteExtract && bridge) {
        const selIdx = await bridge.getSelectionStart();
        if (selIdx !== null) {
          setLastCommandLabel(`Starting from selection (#${selIdx})`);
          void startReadingFrom(selIdx, 0);
          return;
        }
      }

      const queryToUse = (explicitQuery ?? startQuery).trim();
      if (queryToUse) {
        const localMatch = fuzzyMatchStartQuery(queryToUse, activeSource.paragraphs);
        let chosenIdx = localMatch.index;
        if (localMatch.confidence < 0.65 && healthRef.current?.geminiConfigured) {
          try {
            setStatus('searching');
            chosenIdx = await matchStartWithServer(
              settingsRef.current.serverBaseUrl,
              queryToUse,
              activeSource.paragraphs,
              (notice) => setRateLimitNotice(notice)
            );
          } catch {
            // keep local fuzzy match
          }
        }
        setLastCommandLabel(`Matched "${queryToUse}" → #${chosenIdx}`);
        void startReadingFrom(chosenIdx, 0);
        return;
      }

      if (
        statusRef.current === 'paused' ||
        keepCurrentPositionRef.current ||
        currentSentenceRef.current > 0
      ) {
        void startReadingFrom(currentParaRef.current, currentSentenceRef.current);
        return;
      }

      if (savedResumeParaRef.current && savedResumeParaRef.current > 1) {
        void startReadingFrom(savedResumeParaRef.current, 0);
        return;
      }

      if (activeSource.type === 'website' && !activeSource.isRemoteExtract && bridge) {
        const vpIdx = await bridge.getViewportStart();
        setLastCommandLabel(`Starting from viewport (#${vpIdx})`);
        void startReadingFrom(vpIdx, 0);
        return;
      }

      void startReadingFrom(currentParaRef.current, 0);
    },
    [bridge, extractCurrentPage, startQuery, startReadingFrom]
  );

  const handlePlayOrPause = useCallback(() => {
    if (statusRef.current === 'reading') {
      stopReading();
      return;
    }
    if (
      loadingExpoundAnswer ||
      loadingArticles ||
      loadingArticlesSummary ||
      statusRef.current === 'expounding' ||
      statusRef.current === 'answering' ||
      previewingRef.current
    ) {
      handleHardStop();
      void startReadingFrom(currentParaRef.current, 0);
      return;
    }
    void handleSmartPlay();
  }, [
    handleHardStop,
    handleSmartPlay,
    loadingArticles,
    loadingArticlesSummary,
    loadingExpoundAnswer,
    startReadingFrom,
    stopReading,
  ]);

  // Connect Bluetooth / wired headset media buttons via the Media Session API
  useEffect(() => {
    if (typeof navigator === 'undefined' || !('mediaSession' in navigator)) return;
    const ms = navigator.mediaSession;
    const total = source?.paragraphs.length || 0;

    if (typeof MediaMetadata !== 'undefined' && source) {
      try {
        ms.metadata = new MediaMetadata({
          title:
            total > 0
              ? `Paragraph ${currentParaIndex} of ${total}`
              : source.title || 'Odee',
          artist: source.title || 'Odee',
          album: 'Odee',
        });
      } catch {
        // ignore metadata errors in restricted environments
      }
    }

    ms.playbackState =
      status === 'reading' || status === 'answering'
        ? 'playing'
        : status === 'paused'
          ? 'paused'
          : 'none';

    const setHandler = (action: MediaSessionAction, fn: (() => void) | null) => {
      try {
        ms.setActionHandler(action, fn);
      } catch {
        // ignore unsupported action handlers
      }
    };

    setHandler('play', () => {
      if (statusRef.current !== 'reading') {
        handlePlayOrPause();
      }
    });
    setHandler('pause', () => {
      if (statusRef.current === 'reading') {
        stopReading();
      } else {
        handleHardStop();
      }
    });
    setHandler('stop', () => handleHardStop());
    setHandler('nexttrack', () => {
      const count = sourceRef.current?.paragraphs.length || 1;
      void startReadingFrom(Math.min(count, currentParaRef.current + 1), 0);
    });
    setHandler('previoustrack', () => {
      void startReadingFrom(Math.max(1, currentParaRef.current - 1), 0);
    });
    setHandler('seekbackward', () => {
      const targetPara = currentParaRef.current;
      if (currentSentenceRef.current > 0) {
        void startReadingFrom(targetPara, Math.max(0, currentSentenceRef.current - 1));
      } else {
        void startReadingFrom(Math.max(1, targetPara - 1), 0);
      }
    });
    setHandler('seekforward', () => {
      const count = sourceRef.current?.paragraphs.length || 1;
      void startReadingFrom(Math.min(count, currentParaRef.current + 1), 0);
    });

    return () => {
      setHandler('play', null);
      setHandler('pause', null);
      setHandler('stop', null);
      setHandler('nexttrack', null);
      setHandler('previoustrack', null);
      setHandler('seekbackward', null);
      setHandler('seekforward', null);
    };
  }, [
    currentParaIndex,
    handleHardStop,
    handlePlayOrPause,
    source,
    startReadingFrom,
    status,
    stopReading,
  ]);

  const handleRepeat = useCallback(() => {
    const targetPara = currentParaRef.current;
    const prevSentence = Math.max(0, currentSentenceRef.current - 1);
    void startReadingFrom(targetPara, prevSentence);
  }, [startReadingFrom]);

  const handleSaveNote = useCallback(async (targetParagraphIndex?: number) => {
    const activeSource = sourceRef.current;
    if (!activeSource) return;
    const targetIdx = targetParagraphIndex ?? currentParaRef.current;
    const para = activeSource.paragraphs[targetIdx - 1];
    if (!para) return;

    const note: SavedNote = {
      id: `note_${Date.now()}`,
      sourceId: activeSource.id,
      sourceTitle: activeSource.title,
      sourceUrl: activeSource.url,
      sourceType: activeSource.type,
      paragraphIndex: para.index,
      headingContext: para.headingContext,
      excerpt: para.rawText.slice(0, 260),
      createdAt: Date.now(),
    };

    setNotes((prev) => {
      const next = [note, ...prev];
      void saveNotesList(next);
      return next;
    });
    void pushNoteToCloud(note);
    setLastCommandLabel(`Saved note from section ${para.index}`);
    showToast({ message: `Saved note from section ${para.index}`, variant: 'success' });
  }, [showToast]);

  // Expound Mode: shared by both Expound button and voice command
  const triggerExpound = useCallback(
    async (targetIndex?: number, question?: string) => {
      const activeSource = sourceRef.current;
      if (!activeSource || activeSource.paragraphs.length === 0) return;

      let idx = targetIndex;
      const isActivelyReadingOrPaused =
        isReadingRef.current ||
        statusRef.current === 'reading' ||
        statusRef.current === 'paused';
      if (
        !idx &&
        !isActivelyReadingOrPaused &&
        activeSource.type === 'website' &&
        !activeSource.isRemoteExtract &&
        bridge
      ) {
        const selectedIdx = await bridge.getSelectionStart();
        if (selectedIdx !== null) {
          idx = selectedIdx;
        }
      }
      if (!idx) {
        idx = currentParaRef.current ?? lastReadParaRef.current ?? 1;
      }
      idx = Math.max(1, Math.min(idx, activeSource.paragraphs.length));

      const targetPara = activeSource.paragraphs[idx - 1];
      if (!targetPara) return;

      readingSessionRef.current++;
      isReadingRef.current = false;
      cancelPendingExpound();
      audioController.stop((frame) => {
        lipSyncRef.current = frame;
      });

      const expoundSessionId = expoundSessionRef.current;
      const controller = new AbortController();
      expoundAbortRef.current = controller;

      currentParaRef.current = idx;
      keepCurrentPositionRef.current = true;
      setCurrentParaIndex(idx);
      onActiveParagraphChange?.(idx);
      if (activeSource.type === 'website' && !activeSource.isRemoteExtract && bridge) {
        void bridge.highlightParagraph(idx);
      }

      if (!onExplainIntoChat) {
        setActiveView('expound');
      }
      setExpoundError(null);
      setLoadingExpoundAnswer(true);
      setAwaitingContinueSync(false);
      setStatus('expounding');

      const previousParagraphs = activeSource.paragraphs.slice(
        Math.max(0, idx - 6),
        idx - 1
      );

      setExpoundResult({
        paragraphIndex: idx,
        question,
        spokenAnswer: '',
        articles: [],
        spokenArticlesSummary: '',
      });

      try {
        const expoundData = await requestExpoundAnswer(settingsRef.current.serverBaseUrl, {
          targetParagraph: targetPara,
          previousParagraphs,
          title: activeSource.title,
          question,
          signal: controller.signal,
          onRateLimit: (notice) => setRateLimitNotice(notice),
        });

        if (expoundSessionRef.current !== expoundSessionId || controller.signal.aborted) {
          return;
        }

        setLoadingExpoundAnswer(false);
        setExpoundResult({
          paragraphIndex: idx,
          question,
          spokenAnswer: expoundData.spokenAnswer,
          articles: [],
          webSearchQueries: [],
          grounded: expoundData.grounded,
          spokenArticlesSummary: '',
        });

        onExplainIntoChat?.({
          sourceId: activeSource.id,
          paragraphIndex: idx,
          question,
          answer: expoundData.spokenAnswer,
          grounded: expoundData.grounded,
        });

        setStatus('answering');
        const spokeRes = await audioController.speakOneShot(
          `${expoundData.spokenAnswer} Shall I continue?`,
          buildSpeakOptions({
            provider: settingsRef.current.ttsProvider,
          })
        );
        if (expoundSessionRef.current === expoundSessionId && spokeRes.completed) {
          setAwaitingContinueSync(true);
          void addStudyMinutes(0.5, {
            sourceId: activeSource.id,
            sourceTitle: activeSource.title,
          }).then(setStudyLog);
        }
      } catch (err) {
        if (err instanceof DOMException && err.name === 'AbortError') {
          return;
        }
        if (expoundSessionRef.current === expoundSessionId) {
          setLoadingExpoundAnswer(false);
          setExpoundError(
            err instanceof Error ? err.message : 'Unable to generate explanation.'
          );
        }
      } finally {
        if (expoundAbortRef.current === controller) {
          expoundAbortRef.current = null;
        }
        if (expoundSessionRef.current === expoundSessionId && !isReadingRef.current) {
          setStatus(voiceRef.current.isActive() ? 'listening' : 'paused');
        }
      }
    },
    [bridge, buildSpeakOptions, cancelPendingExpound, onActiveParagraphChange, onExplainIntoChat]
  );

  // One-tap or voice "I zoned out — recap what I missed" for working professionals
  const triggerRecapMissed = useCallback(async () => {
    const activeSource = sourceRef.current;
    if (!activeSource || activeSource.paragraphs.length === 0) return;

    const idx = Math.max(
      1,
      Math.min(activeSource.paragraphs.length, currentParaRef.current || 1)
    );
    const startIdx = Math.max(0, idx - 5);
    const targetPara = activeSource.paragraphs[idx - 1];
    if (!targetPara) return;

    const question =
      'I just zoned out while working. Give me a crisp, calm 3-point recap of what I missed across these recent sections so I can jump straight back into listening.';

    setLastCommandLabel('Recap: catching you up');
    showToast({ message: 'Catching you up on recent sections...', variant: 'info', durationMs: 2400 });
    await triggerExpound(idx, question);
    if (startIdx >= 0 && !isReadingRef.current) {
      setStatus(voiceRef.current.isActive() ? 'listening' : 'paused');
    }
  }, [triggerExpound, showToast]);

  // Global keyboard shortcuts when inside the Reader (ignored while typing)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const tag = target?.tagName?.toLowerCase();
      const isEditable =
        tag === 'input' ||
        tag === 'textarea' ||
        tag === 'select' ||
        Boolean(target?.isContentEditable);
      if (isEditable || e.metaKey || e.ctrlKey || e.altKey) return;
      if (!sourceRef.current) return;

      if (e.code === 'Space') {
        e.preventDefault();
        handlePlayOrPause();
      } else if (e.key === '[') {
        e.preventDefault();
        handleRepeat();
      } else if (e.key === ']') {
        e.preventDefault();
        const count = sourceRef.current.paragraphs.length || 1;
        void startReadingFrom(Math.min(count, currentParaRef.current + 1), 0);
      } else if (e.key.toLowerCase() === 'r') {
        e.preventDefault();
        void triggerRecapMissed();
      } else if (e.key.toLowerCase() === 'n') {
        e.preventDefault();
        void handleSaveNote();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [handlePlayOrPause, handleRepeat, handleSaveNote, startReadingFrom, triggerRecapMissed]);

  // Spoken question while paused
  const handleSpokenQuestion = useCallback(
    async (question: string) => {
      const activeSource = sourceRef.current;
      if (!activeSource) return;

      const idx = currentParaRef.current;
      const targetPara = activeSource.paragraphs[idx - 1];
      if (!targetPara) return;

      readingSessionRef.current++;
      isReadingRef.current = false;
      cancelPendingExpound();
      audioController.stop((frame) => {
        lipSyncRef.current = frame;
      });

      const questionSessionId = expoundSessionRef.current;
      const controller = new AbortController();
      expoundAbortRef.current = controller;

      setActiveView('expound');
      setExpoundError(null);
      setLoadingExpoundAnswer(true);
      setAwaitingContinueSync(false);
      setStatus('expounding');
      setLastCommandLabel(`Answering: "${question}"`);
      const previousParagraphs = activeSource.paragraphs.slice(Math.max(0, idx - 6), idx - 1);

      try {
        const answerData = await requestQuestionAnswer(settingsRef.current.serverBaseUrl, {
          question,
          targetParagraph: targetPara,
          previousParagraphs,
          title: activeSource.title,
          signal: controller.signal,
          onRateLimit: (notice) => setRateLimitNotice(notice),
        });
        if (expoundSessionRef.current !== questionSessionId || controller.signal.aborted) {
          return;
        }
        setLoadingExpoundAnswer(false);
        setExpoundResult((prev) => ({
          paragraphIndex: idx,
          question,
          spokenAnswer: answerData.spokenAnswer,
          articles: prev?.paragraphIndex === idx ? prev.articles : [],
          webSearchQueries: prev?.paragraphIndex === idx ? prev.webSearchQueries : [],
          grounded:
            answerData.grounded ||
            (prev?.paragraphIndex === idx ? Boolean(prev.grounded) : false),
          spokenArticlesSummary: prev?.paragraphIndex === idx ? prev.spokenArticlesSummary : '',
        }));
        setStatus('answering');
        const spokeRes = await audioController.speakOneShot(
          `${answerData.spokenAnswer} Shall I continue?`,
          buildSpeakOptions({
            provider: settingsRef.current.ttsProvider,
          })
        );
        if (expoundSessionRef.current === questionSessionId && spokeRes.completed) {
          setAwaitingContinueSync(true);
        }
      } catch (err) {
        if (err instanceof DOMException && err.name === 'AbortError') {
          return;
        }
        if (expoundSessionRef.current === questionSessionId) {
          setLoadingExpoundAnswer(false);
          setExpoundError(err instanceof Error ? err.message : 'Could not answer question.');
        }
      } finally {
        if (expoundAbortRef.current === controller) {
          expoundAbortRef.current = null;
        }
        if (expoundSessionRef.current === questionSessionId && !isReadingRef.current) {
          setStatus(voiceRef.current.isActive() ? 'listening' : 'paused');
        }
      }
    },
    [buildSpeakOptions, cancelPendingExpound]
  );

  // Voice or button trigger to find/add related explanatory articles for the active paragraph
  const triggerFindArticles = useCallback(
    async (query?: string) => {
      const activeSource = sourceRef.current;
      if (!activeSource || activeSource.paragraphs.length === 0) return;

      const idx = Math.max(
        1,
        Math.min(
          currentParaRef.current ?? lastReadParaRef.current ?? 1,
          activeSource.paragraphs.length
        )
      );
      const targetPara = activeSource.paragraphs[idx - 1];
      if (!targetPara) return;

      readingSessionRef.current++;
      isReadingRef.current = false;
      cancelPendingExpound();
      audioController.stop((frame) => {
        lipSyncRef.current = frame;
      });

      const sessionId = expoundSessionRef.current;
      const controller = new AbortController();
      expoundAbortRef.current = controller;

      currentParaRef.current = idx;
      keepCurrentPositionRef.current = true;
      setCurrentParaIndex(idx);
      onActiveParagraphChange?.(idx);
      if (activeSource.type === 'website' && !activeSource.isRemoteExtract && bridge) {
        void bridge.highlightParagraph(idx);
      }

      setActiveView('expound');
      setExpoundError(null);
      setLoadingArticles(true);
      setAwaitingContinueSync(false);
      setStatus('searching');
      setLastCommandLabel('Finding related articles...');

      const previousParagraphs = activeSource.paragraphs.slice(
        Math.max(0, idx - 5),
        idx - 1
      );

      const existingSamePara =
        expoundResultRef.current?.paragraphIndex === idx ? expoundResultRef.current : null;
      if (!existingSamePara) {
        setExpoundResult({
          paragraphIndex: idx,
          spokenAnswer: '',
          articles: [],
          spokenArticlesSummary: '',
        });
      }

      try {
        const res = await requestRelatedArticles(settingsRef.current.serverBaseUrl, {
          targetParagraph: targetPara,
          previousParagraphs,
          title: activeSource.title,
          query,
          signal: controller.signal,
          onRateLimit: (notice) => setRateLimitNotice(notice),
        });

        if (expoundSessionRef.current !== sessionId || controller.signal.aborted) {
          return;
        }

        const prevArticles = existingSamePara?.articles || [];
        const seenUrls = new Set(prevArticles.map((a) => a.url));
        const mergedArticles = [
          ...prevArticles,
          ...res.articles.filter((a) => !seenUrls.has(a.url)),
        ].slice(0, 8);
        const mergedQueries = Array.from(
          new Set([...(existingSamePara?.webSearchQueries || []), ...res.webSearchQueries])
        ).slice(0, 6);

        setLoadingArticles(false);
        setExpoundResult({
          paragraphIndex: idx,
          question: existingSamePara?.question,
          spokenAnswer: existingSamePara?.spokenAnswer || res.spokenIntro,
          articles: mergedArticles,
          webSearchQueries: mergedQueries,
          grounded: Boolean(existingSamePara?.grounded || res.grounded),
          spokenArticlesSummary: '',
        });

        if (mergedArticles.length > 0 && activeSource) {
          onExplainIntoChat?.({
            sourceId: activeSource.id,
            paragraphIndex: idx,
            answer:
              res.spokenIntro ||
              `Here are ${mergedArticles.length} related sources for Section ${idx}.`,
            articles: mergedArticles,
            grounded: Boolean(existingSamePara?.grounded || res.grounded),
          });
        }

        const spokenIntro =
          res.spokenIntro ||
          (mergedArticles.length > 0
            ? `I added ${mergedArticles.length} related articles covering this topic.`
            : 'I could not find extra articles for this section.');
        const spokenTail =
          mergedArticles.length > 0
            ? " I have listed them without opening any. Say open first article to open one, or say summarize articles for a spoken summary. Shall I continue?"
            : ' Shall I continue?';

        setStatus('answering');
        const spokeRes = await audioController.speakOneShot(
          `${spokenIntro}${spokenTail}`,
          buildSpeakOptions({
            provider: settingsRef.current.ttsProvider,
          })
        );
        if (expoundSessionRef.current === sessionId && spokeRes.completed) {
          setAwaitingContinueSync(true);
          void addStudyMinutes(
            0.5,
            activeSource
              ? { sourceId: activeSource.id, sourceTitle: activeSource.title }
              : undefined
          ).then(setStudyLog);
        }
      } catch (err) {
        if (err instanceof DOMException && err.name === 'AbortError') {
          return;
        }
        if (expoundSessionRef.current === sessionId) {
          setLoadingArticles(false);
          setExpoundError(
            err instanceof Error ? err.message : 'Unable to find related articles.'
          );
        }
      } finally {
        if (expoundAbortRef.current === controller) {
          expoundAbortRef.current = null;
        }
        if (expoundSessionRef.current === sessionId && !isReadingRef.current) {
          setStatus(voiceRef.current.isActive() ? 'listening' : 'paused');
        }
      }
    },
    [
      bridge,
      buildSpeakOptions,
      cancelPendingExpound,
      onActiveParagraphChange,
      onExplainIntoChat,
      setAwaitingContinueSync,
    ]
  );

  // Voice or button trigger to generate & speak a summary of the fetched related articles
  const triggerSummarizeArticles = useCallback(async () => {
    const activeSource = sourceRef.current;
    if (!activeSource || activeSource.paragraphs.length === 0) return;

    const idx = Math.max(
      1,
      Math.min(
        currentParaRef.current ?? lastReadParaRef.current ?? 1,
        activeSource.paragraphs.length
      )
    );
    const targetPara = activeSource.paragraphs[idx - 1];
    if (!targetPara) return;

    readingSessionRef.current++;
    isReadingRef.current = false;
    cancelPendingExpound();
    audioController.stop((frame) => {
      lipSyncRef.current = frame;
    });

    const sessionId = expoundSessionRef.current;
    const controller = new AbortController();
    expoundAbortRef.current = controller;

    setActiveView('expound');
    setExpoundError(null);
    setLoadingArticlesSummary(true);
    setAwaitingContinueSync(false);
    setStatus('expounding');
    setLastCommandLabel('Summarizing related articles...');

    const previousParagraphs = activeSource.paragraphs.slice(Math.max(0, idx - 5), idx - 1);
    const existingSamePara =
      expoundResultRef.current?.paragraphIndex === idx ? expoundResultRef.current : null;

    let currentArticles = existingSamePara?.articles || [];
    let currentQueries = existingSamePara?.webSearchQueries || [];
    let currentGrounded = Boolean(existingSamePara?.grounded);
    let fallbackAnswer = existingSamePara?.spokenAnswer || '';

    try {
      if (currentArticles.length === 0) {
        const fetched = await requestRelatedArticles(settingsRef.current.serverBaseUrl, {
          targetParagraph: targetPara,
          previousParagraphs,
          title: activeSource.title,
          signal: controller.signal,
          onRateLimit: (notice) => setRateLimitNotice(notice),
        });
        if (expoundSessionRef.current !== sessionId || controller.signal.aborted) {
          return;
        }
        currentArticles = fetched.articles;
        currentQueries = fetched.webSearchQueries;
        currentGrounded = fetched.grounded;
        fallbackAnswer = fallbackAnswer || fetched.spokenIntro;
      }

      if (currentArticles.length === 0) {
        setLoadingArticlesSummary(false);
        setExpoundError('No related articles were found to summarize yet.');
        return;
      }

      setExpoundResult({
        paragraphIndex: idx,
        question: existingSamePara?.question,
        spokenAnswer: fallbackAnswer,
        articles: currentArticles,
        webSearchQueries: currentQueries,
        grounded: currentGrounded,
        spokenArticlesSummary: '',
      });

      const summary = await requestArticlesSummary(settingsRef.current.serverBaseUrl, {
        articles: currentArticles,
        targetParagraph: targetPara,
        title: activeSource.title,
        signal: controller.signal,
        onRateLimit: (notice) => setRateLimitNotice(notice),
      });

      if (expoundSessionRef.current !== sessionId || controller.signal.aborted) {
        return;
      }

      setLoadingArticlesSummary(false);
      setExpoundResult((prev) => ({
        paragraphIndex: idx,
        question: prev?.paragraphIndex === idx ? prev.question : existingSamePara?.question,
        spokenAnswer:
          prev?.paragraphIndex === idx && prev.spokenAnswer ? prev.spokenAnswer : fallbackAnswer,
        articles:
          prev?.paragraphIndex === idx && prev.articles.length > 0
            ? prev.articles
            : currentArticles,
        webSearchQueries:
          prev?.paragraphIndex === idx && prev.webSearchQueries?.length
            ? prev.webSearchQueries
            : currentQueries,
        grounded:
          prev?.paragraphIndex === idx ? Boolean(prev.grounded || currentGrounded) : currentGrounded,
        spokenArticlesSummary: summary,
      }));

      setStatus('answering');
      const spokeRes = await audioController.speakOneShot(
        `${summary} Shall I continue?`,
        buildSpeakOptions({
          provider: settingsRef.current.ttsProvider,
        })
      );
      if (expoundSessionRef.current === sessionId && spokeRes.completed) {
        setAwaitingContinueSync(true);
        const s = sourceRef.current;
        void addStudyMinutes(
          0.5,
          s ? { sourceId: s.id, sourceTitle: s.title } : undefined
        ).then(setStudyLog);
      }
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') {
        return;
      }
      if (expoundSessionRef.current === sessionId) {
        setLoadingArticlesSummary(false);
        setExpoundError(
          err instanceof Error ? err.message : 'Unable to summarize related articles.'
        );
      }
    } finally {
      if (expoundAbortRef.current === controller) {
        expoundAbortRef.current = null;
      }
      if (expoundSessionRef.current === sessionId && !isReadingRef.current) {
        setStatus(voiceRef.current.isActive() ? 'listening' : 'paused');
      }
    }
  }, [buildSpeakOptions, cancelPendingExpound, setAwaitingContinueSync]);

  // Quiz Me flow
  const startQuiz = useCallback(async () => {
    const activeSource = sourceRef.current;
    if (!activeSource) return;

    stopReading();
    cancelPendingExpound();
    setActiveView('quiz');
    setQuizLoading(true);
    setQuizError(null);
    setQuizCompleted(false);
    setQuizIndex(0);
    setStatus('searching');

    const sectionParas = activeSource.paragraphs.slice(
      Math.max(0, currentParaRef.current - 8),
      Math.max(3, currentParaRef.current)
    );

    try {
      const questions = await requestQuizQuestions(
        settingsRef.current.serverBaseUrl,
        sectionParas,
        activeSource.title,
        (notice) => setRateLimitNotice(notice)
      );
      setQuizQuestions(questions);
      quizQuestionsRef.current = questions;
      quizActiveRef.current = true;
      setQuizLoading(false);
      setStatus('answering');
      await audioController.speakOneShot(
        `Let us do a quick three-question check. Question one: ${questions[0].question}`,
        buildSpeakOptions({
          provider: settingsRef.current.ttsProvider,
        })
      );
      if (!isReadingRef.current) {
        setStatus(voiceRef.current.isActive() ? 'listening' : 'paused');
      }
    } catch (err) {
      setQuizLoading(false);
      setQuizError(err instanceof Error ? err.message : 'Unable to start quiz.');
      setStatus(voiceRef.current.isActive() ? 'listening' : 'idle');
    }
  }, [buildSpeakOptions, cancelPendingExpound, stopReading]);

  const submitQuizAnswer = useCallback(
    async (answerText: string) => {
      const questions = quizQuestionsRef.current;
      const idx = quizIndexRef.current;
      const currentQ = questions[idx];
      if (!currentQ) return;

      setStatus('answering');
      const activeSource = sourceRef.current;
      const context = activeSource
        ? activeSource.paragraphs
            .slice(Math.max(0, currentParaRef.current - 6), currentParaRef.current)
            .map((p) => p.rawText)
            .join(' ')
        : '';

      try {
        const result = await checkQuizAnswerWithServer(settingsRef.current.serverBaseUrl, {
          question: currentQ.question,
          expectedAnswer: currentQ.expectedAnswer,
          userAnswer: answerText,
          context,
          onRateLimit: (notice) => setRateLimitNotice(notice),
        });

        const updated = questions.map((q, i) =>
          i === idx
            ? { ...q, userAnswer: answerText, correct: result.correct, feedback: result.feedback }
            : q
        );
        setQuizQuestions(updated);
        quizQuestionsRef.current = updated;

        if (idx + 1 < updated.length) {
          const nextIdx = idx + 1;
          setQuizIndex(nextIdx);
          quizIndexRef.current = nextIdx;
          await audioController.speakOneShot(
            `${result.feedback} Question ${nextIdx + 1}: ${updated[nextIdx].question}`,
            buildSpeakOptions({
              provider: settingsRef.current.ttsProvider,
            })
          );
        } else {
          quizActiveRef.current = false;
          setQuizCompleted(true);
          const score = updated.filter((q) => q.correct).length;
          const quizRes = await audioController.speakOneShot(
            `${result.feedback} You got ${score} out of ${updated.length} right. Shall I continue?`,
            buildSpeakOptions({
              provider: settingsRef.current.ttsProvider,
            })
          );
          if (quizRes.completed) {
            setAwaitingContinueSync(true);
          }
          const s = sourceRef.current;
          if (s) {
            const attempt = {
              id: `quiz-${Date.now()}`,
              sourceId: s.id,
              sourceTitle: s.title,
              score,
              total: updated.length,
              completedAt: Date.now(),
            };
            void saveQuizAttempt(attempt);
            void pushQuizAttemptToCloud(attempt);
            showToast({
              message: `Quiz saved: ${score}/${updated.length}`,
              variant: 'success',
            });
          }
          void addStudyMinutes(
            0.5,
            s ? { sourceId: s.id, sourceTitle: s.title } : undefined
          ).then((nextLog) => {
            setStudyLog(nextLog);
            const today = getTodayDateKey();
            if (nextLog[today]) scheduleStudyDaySync(today, nextLog[today]);
          });
        }
      } catch (err) {
        setQuizError(err instanceof Error ? err.message : 'Could not check answer.');
      } finally {
        if (!isReadingRef.current) {
          setStatus(voiceRef.current.isActive() ? 'listening' : 'paused');
        }
      }
    },
    [buildSpeakOptions, setAwaitingContinueSync]
  );

  const handleAdjustSpeed = useCallback(
    async (delta: number) => {
      const wasReading = isReadingRef.current || statusRef.current === 'reading';
      const resumePara = currentParaRef.current;
      const resumeSentence = currentSentenceRef.current;

      const currentSpeed = clampSpeed(settingsRef.current.speed);
      const nextSpeed = clampSpeed(currentSpeed + delta);
      const atLimit = nextSpeed === currentSpeed;

      readingSessionRef.current++;
      const speedSessionId = readingSessionRef.current;
      const expoundSessionAtStart = expoundSessionRef.current;
      isReadingRef.current = false;
      keepCurrentPositionRef.current = true;

      audioController.stop((frame) => {
        lipSyncRef.current = frame;
      });

      if (!atLimit) {
        updateSettings({ speed: nextSpeed });
      }

      const formatted = nextSpeed === 1 ? '1.0' : String(nextSpeed);
      setLastCommandLabel(
        atLimit
          ? `Speed at ${delta > 0 ? 'max' : 'min'} (${nextSpeed.toFixed(2)}x)`
          : `Voice: Speed ${nextSpeed.toFixed(2)}x`
      );
      setStatus('answering');

      const spokenConfirmation = atLimit
        ? delta > 0
          ? `Already at fastest speed, ${formatted} times.`
          : `Already at slowest speed, ${formatted} times.`
        : `Speed set to ${formatted} times.`;

      const spoke = await audioController.speakOneShot(
        spokenConfirmation,
        buildSpeakOptions({
          provider: settingsRef.current.ttsProvider,
        })
      );

      if (
        readingSessionRef.current !== speedSessionId ||
        expoundSessionRef.current !== expoundSessionAtStart ||
        !spoke.completed
      ) {
        return;
      }

      if (wasReading && sourceRef.current) {
        void startReadingFrom(resumePara, resumeSentence);
      } else {
        setStatus(voiceRef.current.isActive() ? 'listening' : sourceRef.current ? 'paused' : 'idle');
      }
    },
    [buildSpeakOptions, startReadingFrom, updateSettings]
  );

  // Voice Command Dispatcher
  const handleVoiceCommand = useCallback(
    (cmd: VoiceCommand, rawTranscript: string) => {
      if (!rawTranscript) return;

      if ((audioController.isPlaying() || isReadingRef.current) && cmd.type === 'speech_text') {
        return;
      }

      // Ignore "continue" if already actively reading a course paragraph
      if (isReadingRef.current && cmd.type === 'continue') {
        return;
      }

      switch (cmd.type) {
        case 'stop':
          setLastCommandLabel('Voice: Stop');
          handleHardStop();
          break;
        case 'continue': {
          setLastCommandLabel('Voice: Continue');
          setAwaitingContinueSync(false);
          if (!sourceRef.current) {
            const firstUnfinishedUrl = unfinishedCoursesRef.current.find((c) => Boolean(c.url));
            if (firstUnfinishedUrl?.url && handleLoadCourseUrlRef.current) {
              setCourseUrlInput(firstUnfinishedUrl.url);
              void handleLoadCourseUrlRef.current(firstUnfinishedUrl.url, true);
              break;
            }
          }
          const resumePara =
            currentParaRef.current > 1 || currentSentenceRef.current > 0
              ? currentParaRef.current
              : (savedResumeParaRef.current ?? currentParaRef.current);
          const resumeSentence =
            resumePara === currentParaRef.current ? currentSentenceRef.current : 0;
          void startReadingFrom(resumePara, resumeSentence);
          break;
        }
        case 'repeat':
          setLastCommandLabel('Voice: Repeat');
          setAwaitingContinueSync(false);
          handleRepeat();
          break;
        case 'next_paragraph':
          setLastCommandLabel('Voice: Next');
          void startReadingFrom(currentParaRef.current + 1, 0);
          break;
        case 'previous_paragraph':
          setLastCommandLabel('Voice: Back');
          void startReadingFrom(Math.max(1, currentParaRef.current - 1), 0);
          break;
        case 'goto_paragraph':
          setLastCommandLabel(`Voice: Paragraph ${cmd.paragraph}`);
          void startReadingFrom(cmd.paragraph, 0);
          break;
        case 'pause_at_paragraph':
          setPauseAtParagraph(cmd.paragraph);
          setLastCommandLabel(`Pause after #${cmd.paragraph}`);
          break;
        case 'start_from':
          setStartQuery(cmd.query);
          void handleSmartPlay(cmd.query);
          break;
        case 'find_articles':
          setLastCommandLabel('Voice: Related articles');
          void triggerFindArticles(cmd.query);
          break;
        case 'summarize_articles':
          setLastCommandLabel('Voice: Summarize articles');
          void triggerSummarizeArticles();
          break;
        case 'open_article': {
          const articles = expoundResultRef.current?.articles || [];
          if (articles.length === 0) {
            setLastCommandLabel('No related articles loaded yet');
            void audioController.speakOneShot(
              'No related articles are loaded yet. Say go deeper or ask for related articles first.',
              buildSpeakOptions({ provider: settingsRef.current.ttsProvider })
            );
            break;
          }
          const chosen =
            typeof cmd.index === 'number' && cmd.index >= 1
              ? articles[Math.min(cmd.index - 1, articles.length - 1)]
              : articles.find((a) => a.isBestPick) || articles[0];
          const safeHref = chosen ? sanitizeExternalUrl(chosen.url) : null;
          if (!chosen || !safeHref) {
            setLastCommandLabel('Article link unavailable');
            break;
          }
          setLastCommandLabel(`Opened: ${chosen.title}`);
          if (onNavigateExternal) {
            onNavigateExternal(safeHref);
          } else if (bridge) {
            bridge.openExternalUrl(safeHref);
          } else {
            window.open(safeHref, '_blank', 'noopener,noreferrer');
          }
          break;
        }
        case 'expound':
          setLastCommandLabel(
            cmd.paragraph ? `Voice: Expound #${cmd.paragraph}` : 'Voice: Expound'
          );
          void triggerExpound(cmd.paragraph, cmd.question);
          break;
        case 'recap_missed':
          setLastCommandLabel('Voice: Recap what I missed');
          void triggerRecapMissed();
          break;
        case 'speak_faster':
          void handleAdjustSpeed(0.05);
          break;
        case 'speak_slower':
          void handleAdjustSpeed(-0.05);
          break;
        case 'quiz_me':
          setLastCommandLabel('Voice: Quiz me');
          void startQuiz();
          break;
        case 'note_this':
          setLastCommandLabel('Voice: Note this');
          void handleSaveNote();
          break;
        case 'speech_text':
          if (!audioController.isPlaying() && !isReadingRef.current) {
            if (quizActiveRef.current) {
              void submitQuizAnswer(cmd.text);
              break;
            }
            if (awaitingContinueRef.current) {
              const norm = cmd.text
                .toLowerCase()
                .replace(/[^\w\s]/g, ' ')
                .replace(/\s+/g, ' ')
                .trim();
              if (
                /^(?:yes|yeah|yep|yup|sure|okay|ok|alright|all right|please|please do|do it|go on|go ahead|yes please|yeah sure|sounds good|uh huh|mm hmm)$/.test(
                  norm
                )
              ) {
                setLastCommandLabel('Voice: Continue');
                setAwaitingContinueSync(false);
                void startReadingFrom(currentParaRef.current, currentSentenceRef.current);
                break;
              }
              if (/^(?:no|nope|no thanks|not yet|stay here|hold on|wait)$/.test(norm)) {
                setLastCommandLabel('Paused here');
                setAwaitingContinueSync(false);
                break;
              }
            }
            void handleSpokenQuestion(cmd.text);
          }
          break;
      }
    },
    [
      bridge,
      buildSpeakOptions,
      handleAdjustSpeed,
      handleHardStop,
      handleRepeat,
      handleSaveNote,
      handleSmartPlay,
      handleSpokenQuestion,
      onNavigateExternal,
      setAwaitingContinueSync,
      startQuiz,
      startReadingFrom,
      submitQuizAnswer,
      triggerExpound,
      triggerFindArticles,
      triggerRecapMissed,
      triggerSummarizeArticles,
    ]
  );

  const handleVoiceRef = useRef(handleVoiceCommand);
  handleVoiceRef.current = handleVoiceCommand;

  const startVoiceRecognition = useCallback(async () => {
    try {
      const ok = await voiceRef.current.start({
        onCommand: (cmd, raw) => handleVoiceRef.current(cmd, raw),
        onInterim: (text) => setInterimTranscript(text),
        onError: (msg, errorCode) => {
          const isNotAllowed =
            errorCode === 'NotAllowedError' ||
            /not-allowed|notallowederror|permission denied/i.test(msg);
          if (isNotAllowed) {
            setMicPermissionDenied(true);
            setMicListening(false);
            updateSettings({ micEnabled: false });
            addDebugEntry(
              'mic',
              `NotAllowedError: microphone permission denied (${msg})`,
              false
            );
            if (!isReadingRef.current) {
              setStatus((s) => (s === 'listening' ? 'idle' : s));
            }
          }
          setMicError(msg);
        },
        onStateChange: (listening) => {
          setMicListening(listening);
          if (listening) {
            setMicPermissionDenied(false);
            if (!isReadingRef.current) {
              setStatus('listening');
            }
          }
        },
        isAudioPlaying: () =>
          audioController.isPlaying() ||
          isReadingRef.current ||
          previewingRef.current ||
          statusRef.current === 'answering',
      });
      if (ok) {
        updateSettings({ micEnabled: true });
      }
    } catch (err) {
      if (
        err instanceof Error &&
        (err.name === 'NotAllowedError' || err.name === 'PermissionDeniedError')
      ) {
        setMicPermissionDenied(true);
        setMicListening(false);
        updateSettings({ micEnabled: false });
        addDebugEntry(
          'mic',
          `NotAllowedError: ${err.message || 'microphone permission denied'}`,
          false
        );
        setMicError(
          'Microphone permission denied. Allow microphone access in Chrome and try again.'
        );
      } else {
        setMicError(
          err instanceof Error ? err.message : 'Unable to start speech recognition.'
        );
      }
    }
  }, [updateSettings]);

  const startVoiceRecognitionRef = useRef<(() => Promise<void>) | null>(null);
  startVoiceRecognitionRef.current = startVoiceRecognition;

  const requestMicPermissionAndStart = useCallback(async () => {
    if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia) {
      setMicError('Microphone API is unavailable in this browser.');
      return;
    }

    setRequestingMicPermission(true);
    setMicError(null);
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      stream.getTracks().forEach((track) => track.stop());
      setMicPermissionDenied(false);
      addDebugEntry('mic', 'permission granted via getUserMedia', true);
      await startVoiceRecognition();
    } catch (err) {
      const errName =
        err instanceof Error ? err.name : 'NotAllowedError';
      if (errName === 'NotAllowedError' || errName === 'PermissionDeniedError') {
        setMicPermissionDenied(true);
        addDebugEntry('mic', 'permission denied (NotAllowedError)', false);
        setMicError(
          'Chrome still blocks the microphone (NotAllowedError). Click the site icon next to the URL bar, set Microphone to Allow, then try again.'
        );
      } else {
        addDebugEntry('mic', `error: ${errName}`, false);
        setMicError(
          err instanceof Error ? err.message : 'Unable to access microphone.'
        );
      }
    } finally {
      setRequestingMicPermission(false);
    }
  }, [startVoiceRecognition]);

  const toggleMic = useCallback(async () => {
    setMicError(null);
    if (micListening) {
      voiceRef.current.stop();
      setMicListening(false);
      updateSettings({ micEnabled: false });
      if (!isReadingRef.current) {
        setStatus((s) => (s === 'listening' ? 'idle' : s));
      }
      return;
    }

    await startVoiceRecognition();
  }, [micListening, startVoiceRecognition, updateSettings]);

  useEffect(() => {
    return () => {
      readingSessionRef.current++;
      isReadingRef.current = false;
      cancelPendingExpound();
      audioController.stop();
      voiceRef.current.stop();
      if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
        try {
          window.speechSynthesis.cancel();
        } catch {
          // ignore
        }
      }
    };
  }, [cancelPendingExpound]);

  // Paste Course URL (works directly on phones & web app without the extension)
  const handleLoadCourseUrl = useCallback(async (rawInput: string, autoPlay = false) => {
    const trimmed = rawInput.trim();
    if (!trimmed) {
      setUrlError('Paste a course webpage link first.');
      return;
    }

    const normalizedInput = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
    setUrlLoading(true);
    setUrlError(null);
    setExtractError(null);
    stopReading();
    cancelPendingExpound();

    try {
      const parsed = await extractCourseUrlWithServer(
        settingsRef.current.serverBaseUrl,
        normalizedInput
      );

      if (parsed.url) {
        lastExtractedUrlRef.current = parsed.url;
      }
      setSource(parsed);
      onSourceLoaded?.(parsed);
      void saveSourceContent(parsed);
      onActiveParagraphChange?.(null);
      const saved = await getSavedProgress(parsed.id);
      const startAt = saved && saved > 1 && saved <= parsed.paragraphs.length ? saved : 1;
      setSavedResumePara(saved && saved > 1 ? saved : null);
      if (saved && saved > 1) {
        lastReadParaRef.current = saved;
      }
      const urlEntry = {
        id: parsed.id,
        title: parsed.title,
        type: parsed.type,
        url: parsed.url || normalizedInput,
        currentParagraph: startAt,
        totalParagraphs: parsed.paragraphs.length,
        updatedAt: Date.now(),
      };
      void upsertLibraryItem(urlEntry);
      if (startAt < parsed.paragraphs.length) {
        void upsertUnfinishedCourse(urlEntry).then(setUnfinishedCourses);
      }
      setCurrentParaIndex(startAt);
      currentParaRef.current = startAt;
      currentSentenceRef.current = 0;
      nextSentenceOffsetRef.current = 0;
      keepCurrentPositionRef.current = startAt > 1;
      setActiveView('paragraphs');
      setShowUrlBar(false);
      setStatus(voiceRef.current.isActive() ? 'listening' : 'idle');
      setLastCommandLabel(`Loaded ${parsed.title}`);
      if (autoPlay) {
        void startReadingFrom(startAt, 0);
      }
    } catch (err) {
      setUrlError(
        err instanceof Error
          ? err.message
          : 'Could not load that course link. Save the page as a PDF and upload it instead.'
      );
    } finally {
      setUrlLoading(false);
    }
  }, [cancelPendingExpound, onActiveParagraphChange, startReadingFrom, stopReading]);

  handleLoadCourseUrlRef.current = handleLoadCourseUrl;

  // File Upload (PDF / EPUB)
  const handleFileUpload = async (file: File) => {
    setFileLoading(true);
    setExtractError(null);
    setUrlError(null);
    stopReading();
    cancelPendingExpound();
    try {
      const parsed = await parseUploadedDocument(file);

      setSource(parsed);
      onSourceLoaded?.(parsed);
      void saveSourceContent(parsed);
      onActiveParagraphChange?.(null);
      const saved = await getSavedProgress(parsed.id);
      const startAt = saved && saved > 1 && saved <= parsed.paragraphs.length ? saved : 1;
      setSavedResumePara(saved && saved > 1 ? saved : null);
      const fileEntry = {
        id: parsed.id,
        title: parsed.title,
        type: parsed.type,
        fileName: parsed.fileName,
        currentParagraph: startAt,
        totalParagraphs: parsed.paragraphs.length,
        updatedAt: Date.now(),
      };
      void upsertLibraryItem(fileEntry);
      if (startAt < parsed.paragraphs.length) {
        void upsertUnfinishedCourse(fileEntry).then(setUnfinishedCourses);
      }
      setCurrentParaIndex(startAt);
      currentParaRef.current = startAt;
      currentSentenceRef.current = 0;
      nextSentenceOffsetRef.current = 0;
      keepCurrentPositionRef.current = startAt > 1;
      setActiveView('paragraphs');
      setStatus(voiceRef.current.isActive() ? 'listening' : 'idle');
      setLastCommandLabel(`Loaded ${file.name}`);
    } catch (err) {
      setExtractError(err instanceof Error ? err.message : 'Failed to parse file.');
    } finally {
      setFileLoading(false);
    }
  };

  const handleLoadWelcomeSample = useCallback(
    (autoPlay = false) => {
      stopReading();
      cancelPendingExpound();
      setSource(DEFAULT_WELCOME_SOURCE);
      onSourceLoaded?.(DEFAULT_WELCOME_SOURCE);
      setCurrentParaIndex(1);
      currentParaRef.current = 1;
      currentSentenceRef.current = 0;
      nextSentenceOffsetRef.current = 0;
      keepCurrentPositionRef.current = false;
      setActiveView('paragraphs');
      setStatus(voiceRef.current.isActive() ? 'listening' : 'idle');
      setLastCommandLabel('Loaded Welcome to Odee');
      if (autoPlay) {
        void startReadingFrom(1, 0);
      }
    },
    [cancelPendingExpound, onSourceLoaded, startReadingFrom, stopReading]
  );

  const handleLoadRawText = useCallback(
    (title: string, rawContent: string, autoPlay = false) => {
      const trimmed = rawContent.trim();
      if (!trimmed) return;
      stopReading();
      cancelPendingExpound();
      const newSource = buildPastedTextSource(title, trimmed);
      setSource(newSource);
      onSourceLoaded?.(newSource);
      void saveSourceContent(newSource);
      const pasteEntry = {
        id: newSource.id,
        title: newSource.title,
        type: 'website' as const,
        currentParagraph: 1,
        totalParagraphs: newSource.paragraphs.length,
        updatedAt: Date.now(),
        completed: false,
      };
      void upsertLibraryItem(pasteEntry);
      void upsertUnfinishedCourse(pasteEntry).then(setUnfinishedCourses);
      setCurrentParaIndex(1);
      currentParaRef.current = 1;
      currentSentenceRef.current = 0;
      nextSentenceOffsetRef.current = 0;
      keepCurrentPositionRef.current = false;
      setActiveView('paragraphs');
      setShowPasteTextModal(false);
      setPasteTextTitle('');
      setPasteTextContent('');
      setStatus(voiceRef.current.isActive() ? 'listening' : 'idle');
      setLastCommandLabel(`Loaded "${newSource.title}"`);
      if (autoPlay) {
        void startReadingFrom(1, 0);
      }
    },
    [cancelPendingExpound, onSourceLoaded, startReadingFrom, stopReading]
  );

  const totalParagraphs = source?.paragraphs.length || 0;
  const currentParagraph =
    source && totalParagraphs > 0 ? source.paragraphs[currentParaIndex - 1] : null;
  const progressPercent = useMemo(() => {
    if (totalParagraphs === 0) return 0;
    return Math.round((currentParaIndex / totalParagraphs) * 100);
  }, [currentParaIndex, totalParagraphs]);

  const rankedBrowserVoices = useMemo<RankedBrowserVoice[]>(() => {
    void browserVoices;
    return getRankedBrowserVoices();
  }, [browserVoices]);

  const statusText = useMemo(() => {
    switch (status) {
      case 'reading':
        return 'Reading';
      case 'listening':
        return 'Listening';
      case 'searching':
        return 'Searching';
      case 'expounding':
        return 'Expounding...';
      case 'answering':
        return 'Answering';
      case 'paused':
        return 'Paused';
      case 'finished':
        return 'Section done!';
      default:
        return 'Idle';
    }
  }, [status]);

  if (isExtension && !authReady) {
    return (
      <div className="flex flex-col h-full w-full max-w-[400px] mx-auto bg-[var(--cr-bg)] text-[var(--cr-ink)] border-l border-[var(--cr-hairline)] overflow-y-auto">
        <div className="px-4 h-14 border-b border-[var(--cr-hairline)] flex items-center justify-between gap-2 shrink-0">
          <span className="font-heading text-base font-semibold truncate">Odee</span>
          <span className="font-label text-xs text-[var(--cr-muted)]">Loading</span>
        </div>
        <div className="flex-1 flex flex-col items-center justify-center px-5 py-8 gap-4">
          <Mascot status="idle" lipSyncRef={lipSyncRef} sentencePulse={0} width={110} />
          <p className="font-body text-sm text-[var(--cr-muted)]">Checking session...</p>
        </div>
      </div>
    );
  }

  if (isExtension && !authUser) {
    return (
      <div className="flex flex-col h-full w-full max-w-[400px] mx-auto bg-[var(--cr-bg)] text-[var(--cr-ink)] border-l border-[var(--cr-hairline)] overflow-y-auto">
        <div className="px-4 h-14 border-b border-[var(--cr-hairline)] flex items-center justify-between gap-2 shrink-0">
          <span className="font-heading text-base font-semibold truncate">Odee</span>
        </div>

        <div className="flex-1 flex flex-col items-center justify-center px-5 py-8 gap-5">
          <Mascot status="idle" lipSyncRef={lipSyncRef} sentencePulse={0} width={110} />
          <div className="cr-card w-full p-6 space-y-4">
            <div className="space-y-1.5">
              <h2 className="font-heading text-lg font-semibold text-[var(--cr-ink)]">
                Sign in with Google
              </h2>
              <p className="font-body text-sm text-[var(--cr-muted)] leading-relaxed">
                Unlock instant explanations, recaps, quizzes, article links, and cloud voices.
              </p>
            </div>

            {authError && (
              <p className="w-full font-body text-xs text-[var(--cr-ink)] bg-[var(--cr-highlight-soft)] px-3 py-2 rounded-xl border border-[var(--cr-hairline)]">
                {authError}
              </p>
            )}

            <button
              type="button"
              onClick={() => void handleGoogleSignIn()}
              disabled={authBusy}
              className="cr-btn-primary w-full justify-center disabled:opacity-60 disabled:cursor-not-allowed"
            >
              {authBusy ? 'Signing in...' : 'Continue with Google'}
            </button>
          </div>
        </div>
      </div>
    );
  }

  const selectedGeminiVoice = GEMINI_VOICE_IDS.has(settings.voice) ? settings.voice : 'Kore';
  const showFishBadge =
    !usingDeviceVoice &&
    (activeCloudSource === 'fish' ||
      settings.ttsProvider === 'fish' ||
      (settings.ttsProvider === 'auto' && Boolean(serverHealth?.fishAudioConfigured)));
  const voiceBadgeText = usingDeviceVoice
    ? `Device: ${deviceVoiceName}`
    : showFishBadge
      ? activeCloudLabel || 'Cloud voice'
      : selectedGeminiVoice;
  const shortVoiceLabel = usingDeviceVoice
    ? deviceVoiceName.split(' ')[0] || 'Device'
    : showFishBadge
      ? activeCloudLabel || 'Cloud'
      : selectedGeminiVoice;
  const hasNotices =
    (usingDeviceVoice && geminiTtsError && settings.ttsProvider !== 'browser') ||
    switchingVoice ||
    Boolean(rateLimitNotice) ||
    status === 'searching' ||
    status === 'expounding';

  const readerTabs: ReadonlyArray<{ id: PanelView; label: string }> = onExplainIntoChat
    ? [
        { id: 'paragraphs', label: 'Read' },
        { id: 'quiz', label: 'Quiz' },
        { id: 'notes', label: `Notes (${notes.length})` },
      ]
    : [
        { id: 'paragraphs', label: 'Read' },
        { id: 'expound', label: 'Explain' },
        { id: 'quiz', label: 'Quiz' },
        { id: 'notes', label: `Notes (${notes.length})` },
      ];

  return (
    <div
      className={`relative flex flex-col h-full w-full bg-[var(--cr-bg)] text-[var(--cr-ink)] ${
        isExtension ? 'max-w-[400px] mx-auto border-l border-[var(--cr-hairline)]' : ''
      }`}
    >
      <input
        ref={fileInputRef}
        type="file"
        accept=".pdf,.epub"
        className="hidden"
        onChange={(e) => {
          const file = e.target.files?.[0];
          if (file) void handleFileUpload(file);
          e.target.value = '';
        }}
      />

      {/* Single Minimal Sticky Top Bar */}
      <header className="sticky top-0 z-30 h-14 px-3 sm:px-6 bg-[var(--cr-bg)]/90 backdrop-blur-md border-b border-[var(--cr-hairline)] flex items-center justify-between gap-3 shrink-0">
        <div className="flex items-center gap-2 min-w-0 flex-1">
          {onBackToHome && (
            <button
              type="button"
              onClick={() => {
                handleHardStop();
                onBackToHome();
              }}
              className="w-9 h-9 inline-flex items-center justify-center rounded-full text-[var(--cr-ink-secondary)] hover:bg-[var(--cr-wash)] hover:text-[var(--cr-ink)] cursor-pointer transition-colors shrink-0"
              title="Stop and go back"
              aria-label="Go back"
            >
              <ArrowLeft className="w-[18px] h-[18px]" />
            </button>
          )}
          <div className="min-w-0 flex-1">
            <h1 className="font-heading text-sm sm:text-[15px] font-semibold text-[var(--cr-ink)] truncate leading-tight">
              {source ? source.title : isExtension ? 'Odee' : 'Odee Reader'}
            </h1>
            <div className="flex items-center gap-1.5 text-[11px] font-body text-[var(--cr-muted)] tabular-nums truncate">
              <span>
                {totalParagraphs > 0
                  ? `Section ${currentParaIndex} of ${totalParagraphs} · ${progressPercent}%`
                  : statusText}
              </span>
              {pauseAtParagraph && (
                <>
                  <span aria-hidden="true">&middot;</span>
                  <span className="text-[var(--cr-ink)] font-medium">
                    Pause #{pauseAtParagraph}
                  </span>
                </>
              )}
              {(status === 'searching' || status === 'expounding') && (
                <Loader2 className="w-3 h-3 animate-spin text-[var(--cr-ink)] shrink-0" aria-hidden="true" />
              )}
            </div>
          </div>
        </div>

        <div className="flex items-center gap-1 shrink-0">
          {status === 'reading' && (
            <button
              type="button"
              onClick={handleHardStop}
              title="Stop reading"
              aria-label="Stop reading"
              className="h-8 px-3 inline-flex items-center gap-1.5 rounded-full bg-[var(--cr-ink)] text-[var(--cr-surface)] hover:opacity-90 font-label text-xs cursor-pointer whitespace-nowrap shrink-0 transition-colors"
            >
              <Square className="w-3 h-3 fill-current shrink-0" />
              <span>Stop</span>
            </button>
          )}

          {savedResumePara && savedResumePara !== currentParaIndex && (
            <button
              type="button"
              onClick={() => void startReadingFrom(savedResumePara, 0)}
              className="hidden sm:inline-flex h-8 px-3 items-center rounded-full bg-[var(--cr-wash)] hover:bg-[var(--cr-ink)] hover:text-[var(--cr-surface)] text-[var(--cr-ink)] font-label text-xs cursor-pointer transition-colors shrink-0"
            >
              Resume #{savedResumePara}
            </button>
          )}

          {onOpenSearch && (
            <button
              type="button"
              onClick={onOpenSearch}
              title="Search reads, notes, and chats (⌘K)"
              aria-label="Search Odee"
              className="w-9 h-9 inline-flex items-center justify-center rounded-full text-[var(--cr-ink-secondary)] hover:bg-[var(--cr-wash)] hover:text-[var(--cr-ink)] cursor-pointer transition-colors shrink-0"
            >
              <Search className="w-[18px] h-[18px]" />
            </button>
          )}

          {onToggleAssistant && (
            <button
              type="button"
              onClick={onToggleAssistant}
              title={assistantOpen ? 'Hide Ask Odee' : 'Ask Odee'}
              aria-label={assistantOpen ? 'Hide Ask Odee' : 'Ask Odee'}
              aria-pressed={assistantOpen}
              className={`h-8 px-3 inline-flex items-center gap-1.5 rounded-full font-label text-xs cursor-pointer whitespace-nowrap shrink-0 transition-colors ${
                assistantOpen
                  ? 'bg-[var(--cr-ink)] text-[var(--cr-surface)]'
                  : 'bg-[var(--cr-wash)] text-[var(--cr-ink)] hover:bg-[var(--cr-highlight-soft)]'
              }`}
            >
              <MessageSquare className="w-3.5 h-3.5 shrink-0" />
              <span className={isExtension ? 'hidden' : 'inline'}>Ask Odee</span>
            </button>
          )}

          {/* Unified Overflow Menu (Add, Timer, Activity, Audio Check, Settings) */}
          <div className="relative" data-dropdown-root="true">
            <button
              type="button"
              onClick={() => {
                setShowToolsMenu((v) => !v);
                setShowSourceMenu(false);
                setShowSpeedMenu(false);
                setShowVoiceMenu(false);
              }}
              aria-haspopup="menu"
              aria-expanded={showToolsMenu}
              title="More options"
              aria-label="More options"
              className={`w-9 h-9 inline-flex items-center justify-center rounded-full cursor-pointer transition-colors shrink-0 ${
                pomodoroRunning || pomodoroCompleted || showToolsMenu
                  ? 'bg-[var(--cr-wash)] text-[var(--cr-ink)]'
                  : 'text-[var(--cr-ink-secondary)] hover:bg-[var(--cr-wash)] hover:text-[var(--cr-ink)]'
              }`}
            >
              {pomodoroRunning ? (
                <span className="font-label text-[11px] tabular-nums font-semibold">
                  {formatTimerSeconds(pomodoroSecondsLeft)}
                </span>
              ) : (
                <MoreHorizontal className="w-[18px] h-[18px]" />
              )}
            </button>

            {showToolsMenu && (
              <div
                role="menu"
                className="absolute right-0 mt-2 w-60 rounded-2xl border border-[var(--cr-hairline)] bg-[var(--cr-surface)] p-1.5 z-50 space-y-0.5"
                style={{ boxShadow: 'var(--cr-shadow-modal)' }}
              >
                <button
                  type="button"
                  role="menuitem"
                  disabled={fileLoading}
                  onClick={() => {
                    setShowToolsMenu(false);
                    fileInputRef.current?.click();
                  }}
                  className="w-full h-9 flex items-center gap-2.5 px-3 rounded-xl hover:bg-[var(--cr-wash)] text-left font-body text-xs font-medium text-[var(--cr-ink)] cursor-pointer disabled:opacity-60"
                >
                  <Upload className="w-4 h-4 shrink-0 text-[var(--cr-ink-secondary)]" />
                  <span>{fileLoading ? 'Reading file...' : 'Upload PDF / EPUB'}</span>
                </button>
                {bridge && (
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      setShowToolsMenu(false);
                      void extractCurrentPage(false);
                    }}
                    className="w-full h-9 flex items-center gap-2.5 px-3 rounded-xl hover:bg-[var(--cr-wash)] text-left font-body text-xs font-medium text-[var(--cr-ink)] cursor-pointer"
                  >
                    <Globe className="w-4 h-4 shrink-0 text-[var(--cr-ink-secondary)]" />
                    <span>Extract active page</span>
                  </button>
                )}
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    setShowToolsMenu(false);
                    setShowUrlBar((v) => !v);
                  }}
                  className="w-full h-9 flex items-center gap-2.5 px-3 rounded-xl hover:bg-[var(--cr-wash)] text-left font-body text-xs font-medium text-[var(--cr-ink)] cursor-pointer"
                >
                  <Link2 className="w-4 h-4 shrink-0 text-[var(--cr-ink-secondary)]" />
                  <span>Add article link</span>
                </button>
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    setShowToolsMenu(false);
                    setShowPasteTextModal(true);
                  }}
                  className="w-full h-9 flex items-center gap-2.5 px-3 rounded-xl hover:bg-[var(--cr-wash)] text-left font-body text-xs font-medium text-[var(--cr-ink)] cursor-pointer"
                >
                  <FileText className="w-4 h-4 shrink-0 text-[var(--cr-ink-secondary)]" />
                  <span>Paste text</span>
                </button>

                <div className="my-1 border-t border-[var(--cr-hairline)]" />

                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    setShowToolsMenu(false);
                    setShowPomodoro((v) => !v);
                  }}
                  className="w-full h-9 flex items-center justify-between gap-2 px-3 rounded-xl hover:bg-[var(--cr-wash)] text-left font-body text-xs font-medium text-[var(--cr-ink)] cursor-pointer"
                >
                  <span className="inline-flex items-center gap-2.5">
                    <Timer className="w-4 h-4 shrink-0 text-[var(--cr-ink-secondary)]" />
                    <span>Focus timer</span>
                  </span>
                  {(pomodoroRunning || pomodoroCompleted) && (
                    <span className="font-label text-[11px] tabular-nums text-[var(--cr-muted)]">
                      {pomodoroCompleted ? 'Done' : formatTimerSeconds(pomodoroSecondsLeft)}
                    </span>
                  )}
                </button>
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    setShowToolsMenu(false);
                    if (onOpenNotebook) {
                      onOpenNotebook('activity');
                    } else {
                      setActiveView(activeView === 'calendar' ? 'paragraphs' : 'calendar');
                    }
                  }}
                  className="w-full h-9 flex items-center justify-between gap-2 px-3 rounded-xl hover:bg-[var(--cr-wash)] text-left font-body text-xs font-medium text-[var(--cr-ink)] cursor-pointer"
                >
                  <span className="inline-flex items-center gap-2.5">
                    <Calendar className="w-4 h-4 shrink-0 text-[var(--cr-ink-secondary)]" />
                    <span>Activity &amp; calendar</span>
                  </span>
                  {!onOpenNotebook && activeView === 'calendar' && (
                    <Check className="w-3.5 h-3.5 shrink-0" />
                  )}
                </button>
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    setShowToolsMenu(false);
                    setShowDiagnostics((v) => !v);
                  }}
                  className="w-full h-9 flex items-center justify-between gap-2 px-3 rounded-xl hover:bg-[var(--cr-wash)] text-left font-body text-xs font-medium text-[var(--cr-ink)] cursor-pointer"
                >
                  <span className="inline-flex items-center gap-2.5">
                    <Volume2 className="w-4 h-4 shrink-0 text-[var(--cr-ink-secondary)]" />
                    <span>Audio check</span>
                  </span>
                  <span className="font-label text-[11px] tabular-nums text-[var(--cr-muted)]">
                    {debugEntries.length}
                  </span>
                </button>

                <div className="my-1 border-t border-[var(--cr-hairline)]" />

                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    setShowToolsMenu(false);
                    if (onOpenSettings) {
                      onOpenSettings();
                    } else {
                      setShowSettings((v) => !v);
                    }
                  }}
                  className="w-full h-9 flex items-center gap-2.5 px-3 rounded-xl hover:bg-[var(--cr-wash)] text-left font-body text-xs font-medium text-[var(--cr-ink)] cursor-pointer"
                >
                  <Settings2 className="w-4 h-4 shrink-0 text-[var(--cr-ink-secondary)]" />
                  <span>Voice &amp; settings</span>
                </button>
              </div>
            )}
          </div>
        </div>
      </header>

      {/* Scrollable Reading Canvas (owns ~85% of viewport!) */}
      <div className="flex-1 overflow-y-auto">
        <div
          className={`w-full mx-auto pt-4 sm:pt-6 pb-40 space-y-5 ${
            isExtension ? 'px-4' : 'max-w-[740px] px-5 sm:px-8'
          }`}
        >
          {/* Contextual Notices (only visible when active) */}
          {hasNotices && (
            <div className="space-y-2">
              {((usingDeviceVoice && geminiTtsError && settings.ttsProvider !== 'browser') ||
                switchingVoice ||
                rateLimitNotice) && (
                <div className="flex flex-wrap items-center gap-2">
                  {usingDeviceVoice && geminiTtsError && settings.ttsProvider !== 'browser' && (
                    <span className="font-body text-xs text-[var(--cr-ink-secondary)] px-3 py-1.5 rounded-xl bg-[var(--cr-wash)] break-words">
                      {geminiTtsError}
                    </span>
                  )}
                  {switchingVoice && (
                    <span className="font-label text-xs px-3 py-1 rounded-full bg-[var(--cr-wash)] text-[var(--cr-ink)]">
                      Switching voice...
                    </span>
                  )}
                  {rateLimitNotice && (
                    <span className="font-label text-xs px-3 py-1 rounded-full bg-[var(--cr-highlight-soft)] text-[var(--cr-ink)]">
                      {rateLimitNotice}
                    </span>
                  )}
                </div>
              )}

              {(status === 'searching' || status === 'expounding') && (
                <div
                  role="status"
                  aria-live="polite"
                  aria-busy="true"
                  className="px-3.5 py-2.5 rounded-xl bg-[var(--cr-wash)] space-y-1.5"
                >
                  <div className="flex items-center justify-between gap-2 text-xs text-[var(--cr-ink)]">
                    <span className="font-label inline-flex items-center gap-1.5">
                      <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" aria-hidden="true" />
                      {status === 'searching'
                        ? 'Searching sections...'
                        : 'Searching web & explaining...'}
                    </span>
                  </div>
                  <div
                    role="progressbar"
                    aria-label={
                      status === 'searching'
                        ? 'Searching sections'
                        : 'Generating explanation'
                    }
                    className="cr-progress-track"
                  >
                    <div className="cr-progress-indeterminate" />
                  </div>
                </div>
              )}
            </div>
          )}

          {/* Optional Inline Drawers triggered from ⋯ Menu */}
          {showPomodoro && (
            <PomodoroDrawer
              durationMinutes={pomodoroDurationMin}
              secondsLeft={pomodoroSecondsLeft}
              running={pomodoroRunning}
              completed={pomodoroCompleted}
              onSelectDuration={handlePomodoroSelectDuration}
              onToggleRun={handlePomodoroToggle}
              onReset={handlePomodoroReset}
              onTestChime={() => playPomodoroChime(clampVolume(settingsRef.current.volume))}
              onDismissComplete={() => setPomodoroCompleted(false)}
            />
          )}

          {showUrlBar && (
            <div className="cr-card p-4 space-y-2.5">
              <div className="flex items-center justify-between">
                <span className="font-label text-xs text-[var(--cr-ink-secondary)]">
                  Add article link
                </span>
                <button
                  type="button"
                  onClick={() => setShowUrlBar(false)}
                  className="p-1 rounded-full hover:bg-[var(--cr-wash)] text-[var(--cr-muted)] cursor-pointer"
                  aria-label="Close link bar"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  void handleLoadCourseUrl(courseUrlInput);
                }}
                className="flex items-center gap-2"
              >
                <input
                  type="text"
                  inputMode="url"
                  autoCapitalize="none"
                  autoCorrect="off"
                  aria-label="Article URL"
                  value={courseUrlInput}
                  onChange={(e) => setCourseUrlInput(e.target.value)}
                  placeholder="https://..."
                  className="cr-input flex-1 min-w-0 text-sm"
                />
                <button
                  type="submit"
                  disabled={urlLoading}
                  className="cr-btn-primary !min-h-[40px] !px-4 text-xs shrink-0 disabled:opacity-60"
                >
                  {urlLoading ? 'Loading...' : 'Open'}
                </button>
              </form>
              {urlError && (
                <p className="font-body text-xs text-[var(--cr-ink)] bg-[var(--cr-highlight-soft)] px-3 py-2 rounded-xl">
                  {urlError}
                </p>
              )}
            </div>
          )}

          {showSettings && (
            <ReaderSettingsDrawer
              settings={settings}
              voiceBadgeText={voiceBadgeText}
              selectedGeminiVoice={selectedGeminiVoice}
              geminiVoices={GEMINI_VOICES}
              previewingVoice={previewingVoice}
              previewSourceNotice={previewSourceNotice}
              serverHealth={serverHealth}
              rankedBrowserVoices={rankedBrowserVoices}
              isExtension={isExtension}
              authUser={authUser}
              authBusy={authBusy}
              updateSettings={updateSettings}
              onVoiceChange={handleVoiceChange}
              onDeviceVoiceChange={handleDeviceVoiceChange}
              onPreviewVoice={(kind) => void handlePreviewVoice(kind)}
              onClearPreviewNotice={() => setPreviewSourceNotice(null)}
              onProviderSideEffects={(val, health) => {
                if (val === 'browser') {
                  setUsingDeviceVoice(true);
                  setDeviceVoiceName(
                    resolveBrowserVoice(settingsRef.current.deviceVoice).voiceName
                  );
                  setGeminiTtsError(null);
                } else if (val === 'fish' && health && !health.fishAudioConfigured) {
                  setUsingDeviceVoice(true);
                  setDeviceVoiceName(
                    resolveBrowserVoice(settingsRef.current.deviceVoice).voiceName
                  );
                  setGeminiTtsError(
                    'Cloud voice is unavailable right now — using your device voice.'
                  );
                } else if (val === 'gemini' && health && !health.geminiConfigured) {
                  setUsingDeviceVoice(true);
                  setDeviceVoiceName(
                    resolveBrowserVoice(settingsRef.current.deviceVoice).voiceName
                  );
                  setGeminiTtsError(
                    'Cloud voice is unavailable right now — using your device voice.'
                  );
                } else if (health?.fishAudioConfigured || health?.geminiConfigured) {
                  const useFish =
                    val === 'fish' ||
                    (val === 'auto' && Boolean(health?.fishAudioConfigured));
                  setUsingDeviceVoice(false);
                  setActiveCloudSource(useFish ? 'fish' : 'gemini');
                  setActiveCloudLabel(useFish ? 'Cloud voice' : settingsRef.current.voice);
                  setGeminiTtsError(null);
                } else if (health) {
                  setUsingDeviceVoice(true);
                  setDeviceVoiceName(
                    resolveBrowserVoice(settingsRef.current.deviceVoice).voiceName
                  );
                  setGeminiTtsError(
                    'Cloud voice is unavailable right now — using your device voice.'
                  );
                }
              }}
              onServerHealthChange={(health) => setServerHealth(health)}
              onCheckServer={() => {
                void fetchServerHealth(settingsRef.current.serverBaseUrl)
                  .then((health) => {
                    setServerHealth(health);
                    setGeminiTtsError(null);
                  })
                  .catch(() => setServerHealth(null));
              }}
              onSignIn={() => void handleGoogleSignIn()}
              onSignOut={() => void handleSignOut()}
              getCurrentDeviceVoice={() => settingsRef.current.deviceVoice}
              getCurrentVoice={() => settingsRef.current.voice}
            />
          )}

          {/* Quiet Inline Mode Tabs (Read · Explain · Quiz · Notes) */}
          <nav
            className="flex items-center gap-5 border-b border-[var(--cr-hairline)] overflow-x-auto"
            aria-label="Reader views"
          >
            {readerTabs.map((tab) => {
              const isActive = activeView === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setActiveView(tab.id)}
                  className={`pb-2.5 text-xs sm:text-sm font-label whitespace-nowrap shrink-0 cursor-pointer border-b-2 transition-colors -mb-[1px] ${
                    isActive
                      ? 'border-[var(--cr-ink)] text-[var(--cr-ink)] font-semibold'
                      : 'border-transparent text-[var(--cr-muted)] hover:text-[var(--cr-ink)]'
                  }`}
                >
                  {tab.label}
                </button>
              );
            })}
          </nav>

          {/* Mic Permission / Error Alerts */}
          {micPermissionDenied && (
            <div
              role="alert"
              className="p-4 rounded-2xl border border-[var(--cr-hairline-strong)] bg-[var(--cr-highlight-soft)] space-y-2.5"
            >
              <div className="font-heading text-sm font-semibold text-[var(--cr-ink)]">
                Microphone permission needed
              </div>
              <p className="font-body text-xs text-[var(--cr-ink-secondary)] leading-relaxed">
                Allow microphone access to interrupt playback and ask questions by voice.
              </p>
              {micError && (
                <p className="font-body text-xs text-[var(--cr-ink)] pt-1 border-t border-[var(--cr-hairline)]">
                  {micError}
                </p>
              )}
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={() => void requestMicPermissionAndStart()}
                  disabled={requestingMicPermission}
                  className="cr-btn-primary !min-h-[38px] !px-4 text-xs disabled:opacity-60"
                >
                  <Mic className="w-3.5 h-3.5" />
                  <span>{requestingMicPermission ? 'Requesting access...' : 'Allow microphone'}</span>
                </button>
                {(isRunningInIframe() ||
                  (typeof window !== 'undefined' &&
                    window.location.protocol === 'chrome-extension:')) &&
                  typeof window !== 'undefined' && (
                    <a
                      href={window.location.href}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="cr-btn-secondary !min-h-[38px] !px-4 text-xs no-underline inline-flex items-center gap-1.5"
                    >
                      <ExternalLink className="w-3.5 h-3.5" />
                      <span>Open in new tab</span>
                    </a>
                  )}
              </div>
            </div>
          )}

          {!micPermissionDenied && micError && (
            <div className="p-3.5 rounded-2xl bg-[var(--cr-highlight-soft)] border border-[var(--cr-hairline)] flex flex-wrap items-center justify-between gap-2">
              <p className="font-body text-xs text-[var(--cr-ink)] leading-snug">{micError}</p>
              {(isRunningInIframe() || micError.toLowerCase().includes('tab')) &&
                typeof window !== 'undefined' && (
                  <a
                    href={window.location.href}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="cr-btn-primary !min-h-[34px] !px-3 text-xs no-underline inline-flex items-center gap-1"
                  >
                    <ExternalLink className="w-3.5 h-3.5" />
                    <span>Open in new tab</span>
                  </a>
                )}
            </div>
          )}

          {/* Active Reader View */}
          {activeView === 'expound' && (
            <ExpoundPanel
              result={expoundResult}
              loadingAnswer={loadingExpoundAnswer}
              loadingArticles={loadingArticles}
              loadingArticlesSummary={loadingArticlesSummary}
              error={expoundError}
              awaitingContinue={awaitingContinue}
              onContinueReading={() => {
                setAwaitingContinueSync(false);
                void startReadingFrom(currentParaRef.current, currentSentenceRef.current);
              }}
              onOpenUrl={(url) => {
                if (onNavigateExternal) {
                  onNavigateExternal(url);
                } else if (bridge) {
                  bridge.openExternalUrl(url);
                } else {
                  window.open(url, '_blank', 'noopener,noreferrer');
                }
              }}
              onExpoundCurrent={() => void triggerExpound()}
              onFindMoreArticles={() => void triggerFindArticles()}
              onSummarizeArticles={() => void triggerSummarizeArticles()}
            />
          )}

          {activeView === 'paragraphs' && (
            <div className="space-y-5">
              {!source || source.paragraphs.length === 0 ? (
                <div className="py-12 text-center space-y-5">
                  <Mascot status="idle" lipSyncRef={lipSyncRef} sentencePulse={0} width={84} />
                  <div className="space-y-1.5">
                    <h2 className="font-heading text-xl font-semibold text-[var(--cr-ink)]">
                      Nothing loaded yet
                    </h2>
                    <p className="font-body text-sm text-[var(--cr-muted)] max-w-md mx-auto">
                      Start listening with the Welcome Guide, or load a PDF, EPUB, link, or pasted text.
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center justify-center gap-2.5 pt-1">
                    <button
                      type="button"
                      onClick={() => handleLoadWelcomeSample(true)}
                      className="cr-btn-primary !min-h-[40px] !px-5 text-xs inline-flex items-center gap-1.5"
                    >
                      <Play className="w-3.5 h-3.5 fill-current" />
                      <span>Try Welcome Guide</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => fileInputRef.current?.click()}
                      className="cr-btn-secondary !min-h-[40px] !px-4 text-xs inline-flex items-center gap-1.5"
                    >
                      <Upload className="w-3.5 h-3.5" />
                      <span>Upload PDF / EPUB</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => setShowUrlBar(true)}
                      className="cr-btn-secondary !min-h-[40px] !px-4 text-xs inline-flex items-center gap-1.5"
                    >
                      <Link2 className="w-3.5 h-3.5" />
                      <span>Add link</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => setShowPasteTextModal(true)}
                      className="cr-btn-secondary !min-h-[40px] !px-4 text-xs inline-flex items-center gap-1.5"
                    >
                      <FileText className="w-3.5 h-3.5" />
                      <span>Paste text</span>
                    </button>
                  </div>
                </div>
              ) : (
                <BookReaderSurface
                  source={source}
                  currentParaIndex={currentParaIndex}
                  status={status}
                  activeWord={activeWord}
                  currentSentenceText={currentSentenceText}
                  onStartFromParagraph={(paraIdx, sentenceIdx = 0) => {
                    void startReadingFrom(paraIdx, sentenceIdx);
                  }}
                  onExplainParagraph={(paraIdx) => {
                    void triggerExpound(paraIdx);
                  }}
                  onSaveNoteForParagraph={(paraIdx) => {
                    void handleSaveNote(paraIdx);
                  }}
                  showSearchBar={showSectionSearch}
                  onToggleSearchBar={() => setShowSectionSearch((v) => !v)}
                  searchQuery={startQuery}
                  onSearchQueryChange={setStartQuery}
                  onSubmitSearch={(q) => void handleSmartPlay(q)}
                  savedParagraphIndices={notes
                    .filter((n) => n.sourceId === source.id)
                    .map((n) => n.paragraphIndex)}
                  playbackSpeed={settings.speed}
                  appearancePrefs={{
                    ...appearancePrefs,
                    theme: settings.darkMode ? 'dark' : appearancePrefs.theme === 'dark' ? 'paper' : appearancePrefs.theme,
                  }}
                  onUpdateAppearancePrefs={(patch) => {
                    setAppearancePrefs((prev) => {
                      const next = { ...prev, ...patch };
                      saveAppearancePrefs(next);
                      return next;
                    });
                    if (patch.theme === 'dark') {
                      updateSettings({ darkMode: true });
                    } else if (patch.theme === 'paper' || patch.theme === 'sepia') {
                      if (settings.darkMode) updateSettings({ darkMode: false });
                    }
                  }}
                  onQuickRecap={() => void triggerRecapMissed()}
                />
              )}

              {(!source || source.paragraphs.length === 0) && unfinishedCourses.length > 0 && (
                <div className="pt-4 border-t border-[var(--cr-hairline)] space-y-2">
                  <span className="font-label text-xs text-[var(--cr-muted)]">
                    Pick up where you left off
                  </span>
                  <ul className="divide-y divide-[var(--cr-hairline)]">
                    {unfinishedCourses.slice(0, 3).map((course) => {
                      const isCurrent = source?.id === course.id;
                      const canResumeDirect = isCurrent || Boolean(course.url);
                      return (
                        <li
                          key={course.id}
                          className="py-3 flex items-center justify-between gap-3"
                        >
                          <div className="min-w-0 flex-1">
                            <div className="font-heading text-sm font-medium text-[var(--cr-ink)] truncate">
                              {course.title}
                            </div>
                            <div className="font-body text-xs text-[var(--cr-muted)] tabular-nums">
                              Section {course.currentParagraph} of {course.totalParagraphs}
                            </div>
                          </div>
                          {canResumeDirect ? (
                            <button
                              type="button"
                              onClick={() => {
                                if (isCurrent) {
                                  void startReadingFrom(course.currentParagraph, 0);
                                } else if (course.url) {
                                  setCourseUrlInput(course.url);
                                  void handleLoadCourseUrl(course.url, true);
                                }
                              }}
                              className="h-8 px-3 rounded-full bg-[var(--cr-wash)] hover:bg-[var(--cr-ink)] hover:text-[var(--cr-surface)] text-[var(--cr-ink)] font-label text-xs cursor-pointer shrink-0 transition-colors"
                            >
                              Resume
                            </button>
                          ) : (
                            <button
                              type="button"
                              onClick={() => fileInputRef.current?.click()}
                              className="cr-btn-secondary !min-h-[34px] !px-3 text-xs shrink-0"
                            >
                              Re-add file
                            </button>
                          )}
                        </li>
                      );
                    })}
                  </ul>
                </div>
              )}
            </div>
          )}

          {activeView === 'quiz' && (
            <QuizPanel
              questions={quizQuestions}
              currentQuestionIndex={quizIndex}
              loading={quizLoading}
              error={quizError}
              completed={quizCompleted}
              onStartQuiz={() => void startQuiz()}
              onSubmitAnswer={(ans) => void submitQuizAnswer(ans)}
              onContinueReading={() => {
                setAwaitingContinueSync(false);
                void startReadingFrom(currentParaRef.current, currentSentenceRef.current);
              }}
            />
          )}

          {activeView === 'notes' && (
            <NotesPanel
              notes={notes}
              currentSourceId={source?.id}
              onJumpToParagraph={(note) => {
                if (note.sourceId === source?.id) {
                  setActiveView('paragraphs');
                  void startReadingFrom(note.paragraphIndex, 0);
                } else if (note.sourceUrl) {
                  if (bridge) {
                    bridge.openExternalUrl(note.sourceUrl);
                  } else {
                    window.open(note.sourceUrl, '_blank', 'noopener,noreferrer');
                  }
                }
              }}
              onDeleteNote={(id) => {
                setNotes((prev) => {
                  const next = prev.filter((n) => n.id !== id);
                  void saveNotesList(next);
                  return next;
                });
                void deleteNoteFromCloud(id);
              }}
              onSaveCurrentNote={() => void handleSaveNote()}
              noteComments={noteComments}
            />
          )}

          {activeView === 'calendar' && (
            <div className="space-y-3">
              <button
                type="button"
                onClick={() => setActiveView('paragraphs')}
                className="font-label text-xs inline-flex items-center gap-1.5 text-[var(--cr-muted)] hover:text-[var(--cr-ink)] cursor-pointer"
              >
                <ArrowLeft className="w-3.5 h-3.5" />
                <span>Back to reading</span>
              </button>
              <StudyCalendar studyLog={studyLog} />
            </div>
          )}

          {showDiagnostics && (
            <ReaderDiagnosticsDrawer
              debugEntries={debugEntries}
              onClear={clearDebugLog}
              onClose={() => setShowDiagnostics(false)}
            />
          )}
        </div>
      </div>

      {/* Floating Bottom Audio Dock (ElevenReader Signature!) */}
      <div className="sticky bottom-0 z-30 px-3 sm:px-6 pb-3 sm:pb-4 pt-2 pointer-events-none">
        <div
          className={`pointer-events-auto mx-auto cr-dock overflow-visible ${
            isExtension ? 'max-w-[384px]' : 'max-w-[660px]'
          }`}
        >
          {/* Thin Interactive Progress Scrubber */}
          <div className="px-4 pt-2.5">
            <button
              type="button"
              aria-label={`Reading progress: ${progressPercent}%`}
              disabled={!totalParagraphs}
              onClick={(e) => {
                if (!totalParagraphs) return;
                const rect = e.currentTarget.getBoundingClientRect();
                const ratio = Math.min(1, Math.max(0, (e.clientX - rect.left) / rect.width));
                const targetIdx = Math.max(1, Math.min(totalParagraphs, Math.ceil(ratio * totalParagraphs)));
                void startReadingFrom(targetIdx, 0);
              }}
              className="w-full h-3 flex items-center cursor-pointer disabled:cursor-default group"
            >
              <div className="w-full h-[3px] rounded-full bg-[var(--cr-hairline-strong)] overflow-hidden">
                <div
                  className="h-full bg-[var(--cr-ink)] group-hover:bg-[var(--cr-yellow)] rounded-full transition-all duration-150"
                  style={{ width: `${progressPercent}%` }}
                />
              </div>
            </button>
          </div>

          {/* Live Voice / Command Feedback Line (only when active) */}
          {(interimTranscript || lastCommandLabel) && (
            <div className="px-4 pb-0.5 text-[11px] font-body text-[var(--cr-muted)] truncate text-center">
              {interimTranscript ? `Hearing: "${interimTranscript}"` : lastCommandLabel}
            </div>
          )}

          {/* Main Compact Transport Row */}
          <div className="px-3 sm:px-4 pb-3 pt-1 flex items-center justify-between gap-2">
            {/* Left: Speed & Voice Popovers (open UPWARD) */}
            <div className="flex items-center gap-1 min-w-0">
              <div className="relative" data-dropdown-root="true">
                <button
                  type="button"
                  onClick={() => {
                    setShowSpeedMenu((v) => !v);
                    setShowVoiceMenu(false);
                    setShowSourceMenu(false);
                    setShowToolsMenu(false);
                  }}
                  aria-haspopup="menu"
                  aria-expanded={showSpeedMenu}
                  title="Reading speed"
                  className={`h-9 px-2.5 inline-flex items-center gap-1 rounded-full font-label text-xs tabular-nums cursor-pointer transition-colors ${
                    showSpeedMenu
                      ? 'bg-[var(--cr-wash)] text-[var(--cr-ink)]'
                      : 'text-[var(--cr-ink-secondary)] hover:bg-[var(--cr-wash)] hover:text-[var(--cr-ink)]'
                  }`}
                >
                  <span>{settings.speed.toFixed(2).replace(/\.00$/, '')}x</span>
                </button>

                {showSpeedMenu && (
                  <div
                    role="menu"
                    className="absolute left-0 bottom-full mb-2 w-40 rounded-2xl border border-[var(--cr-hairline)] bg-[var(--cr-surface)] p-1.5 z-50 space-y-0.5"
                    style={{ boxShadow: 'var(--cr-shadow-modal)' }}
                  >
                    {[0.75, 0.9, 1.0, 1.15, 1.25, 1.5, 1.75, 2.0].map((speedOption) => {
                      const isSelected = Math.abs(settings.speed - speedOption) < 0.01;
                      return (
                        <button
                          key={speedOption}
                          type="button"
                          role="menuitemradio"
                          aria-checked={isSelected}
                          onClick={() => {
                            setShowSpeedMenu(false);
                            updateSettings({ speed: speedOption });
                            setLastCommandLabel(`Speed: ${speedOption.toFixed(2).replace(/\.00$/, '')}x`);
                            if (isReadingRef.current && sourceRef.current) {
                              void startReadingFrom(
                                currentParaRef.current,
                                currentSentenceRef.current
                              );
                            }
                          }}
                          className={`w-full flex items-center justify-between px-3 py-1.5 rounded-xl text-xs font-body cursor-pointer transition-colors ${
                            isSelected
                              ? 'bg-[var(--cr-wash)] text-[var(--cr-ink)] font-semibold'
                              : 'hover:bg-[var(--cr-wash)]/60 text-[var(--cr-ink-secondary)]'
                          }`}
                        >
                          <span className="tabular-nums">
                            {speedOption.toFixed(2).replace(/\.00$/, '')}x{speedOption === 1 ? ' · Normal' : ''}
                          </span>
                          {isSelected && <Check className="w-3.5 h-3.5 shrink-0" />}
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>

              {!isExtension && (
                <div className="relative hidden sm:block min-w-0" data-dropdown-root="true">
                  <button
                    type="button"
                    onClick={() => {
                      setShowVoiceMenu((v) => !v);
                      setShowSpeedMenu(false);
                      setShowSourceMenu(false);
                      setShowToolsMenu(false);
                    }}
                    aria-haspopup="menu"
                    aria-expanded={showVoiceMenu}
                    title="Choose or preview voice"
                    className={`h-9 max-w-[130px] px-2.5 inline-flex items-center gap-1 rounded-full font-label text-xs cursor-pointer transition-colors ${
                      showVoiceMenu
                        ? 'bg-[var(--cr-wash)] text-[var(--cr-ink)]'
                        : 'text-[var(--cr-ink-secondary)] hover:bg-[var(--cr-wash)] hover:text-[var(--cr-ink)]'
                    }`}
                  >
                    <Volume2 className="w-3.5 h-3.5 shrink-0" />
                    <span className="truncate">{shortVoiceLabel}</span>
                  </button>

                  {showVoiceMenu && (
                    <div
                      role="menu"
                      className="absolute left-0 bottom-full mb-2 w-60 rounded-2xl border border-[var(--cr-hairline)] bg-[var(--cr-surface)] p-2.5 z-50 space-y-2"
                      style={{ boxShadow: 'var(--cr-shadow-modal)' }}
                    >
                      <span className="font-label text-[11px] block px-2 text-[var(--cr-muted)]">
                        Narrator voice
                      </span>
                      <div className="space-y-0.5">
                        {GEMINI_VOICES.map((v) => {
                          const isSelected = selectedGeminiVoice === v.id;
                          return (
                            <button
                              key={v.id}
                              type="button"
                              role="menuitemradio"
                              aria-checked={isSelected}
                              onClick={() => {
                                handleVoiceChange(v.id);
                                setShowVoiceMenu(false);
                              }}
                              className={`w-full flex items-center justify-between px-2.5 py-1.5 rounded-xl text-xs font-body cursor-pointer transition-colors ${
                                isSelected
                                  ? 'bg-[var(--cr-wash)] text-[var(--cr-ink)] font-semibold'
                                  : 'hover:bg-[var(--cr-wash)]/60 text-[var(--cr-ink-secondary)]'
                              }`}
                            >
                              <span>{v.label}</span>
                              {isSelected && <Check className="w-3.5 h-3.5 shrink-0" />}
                            </button>
                          );
                        })}
                      </div>

                      {(usingDeviceVoice || settings.ttsProvider === 'browser') &&
                        rankedBrowserVoices.length > 0 && (
                          <div className="pt-2 border-t border-[var(--cr-hairline)] space-y-1">
                            <span className="font-label text-[11px] block px-2 text-[var(--cr-muted)]">
                              Device voice
                            </span>
                            <select
                              aria-label="Select free device voice"
                              value={settings.deviceVoice || 'auto'}
                              onChange={(e) => handleDeviceVoiceChange(e.target.value)}
                              className="cr-input w-full text-xs !min-h-[34px] !py-1"
                            >
                              <option value="auto">
                                Auto ({rankedBrowserVoices[0]?.voice.name || 'Default'})
                              </option>
                              {rankedBrowserVoices.map((rv, idx) => (
                                <option
                                  key={`${rv.voice.voiceURI}::${rv.voice.name}::${rv.voice.lang}::${idx}`}
                                  value={rv.voice.name}
                                >
                                  {rv.voice.name} ({rv.tierLabel})
                                </option>
                              ))}
                            </select>
                          </div>
                        )}

                      <div className="pt-2 border-t border-[var(--cr-hairline)]">
                        <button
                          type="button"
                          onClick={() => void handlePreviewVoice()}
                          disabled={previewingVoice}
                          className="cr-btn-primary !min-h-[34px] !px-3 w-full text-xs disabled:opacity-60"
                        >
                          {previewingVoice ? 'Speaking...' : 'Preview voice'}
                        </button>
                      </div>

                      {previewSourceNotice && (
                        <p className="font-body text-[11px] text-[var(--cr-ink-secondary)] bg-[var(--cr-wash)] px-2.5 py-1.5 rounded-xl break-words">
                          {previewSourceNotice}
                        </p>
                      )}
                    </div>
                  )}
                </div>
              )}
            </div>

            {/* Center: Core Transport (Prev · Play/Pause · Stop · Next) */}
            <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
              <button
                type="button"
                onClick={() => {
                  const target = Math.max(1, currentParaIndex - 1);
                  if (status === 'reading') {
                    void startReadingFrom(target, 0);
                  } else {
                    currentParaRef.current = target;
                    setCurrentParaIndex(target);
                    onActiveParagraphChange?.(target);
                  }
                }}
                title="Previous section"
                aria-label="Previous section"
                className="w-9 h-9 inline-flex items-center justify-center rounded-full text-[var(--cr-ink-secondary)] hover:bg-[var(--cr-wash)] hover:text-[var(--cr-ink)] cursor-pointer transition-colors"
              >
                <SkipBack className="w-[18px] h-[18px]" />
              </button>

              <button
                type="button"
                onClick={handlePlayOrPause}
                aria-label={status === 'reading' ? 'Pause reading' : 'Start reading'}
                className="w-11 h-11 inline-flex items-center justify-center rounded-full bg-[var(--cr-ink)] text-[var(--cr-surface)] hover:opacity-90 active:scale-95 cursor-pointer transition-all shrink-0"
              >
                {status === 'reading' ? (
                  <Pause className="w-5 h-5 fill-current" />
                ) : (
                  <Play className="w-5 h-5 fill-current ml-0.5" />
                )}
              </button>

              {(status === 'reading' || status === 'paused') && (
                <button
                  type="button"
                  onClick={handleHardStop}
                  title="Stop reading"
                  aria-label="Stop reading"
                  className="w-9 h-9 inline-flex items-center justify-center rounded-full bg-[var(--cr-wash)] text-[var(--cr-ink)] hover:bg-[var(--cr-ink)] hover:text-[var(--cr-surface)] cursor-pointer transition-colors shrink-0"
                >
                  <Square className="w-3.5 h-3.5 fill-current" />
                </button>
              )}

              <button
                type="button"
                onClick={() => {
                  const target = Math.min(totalParagraphs || 1, currentParaIndex + 1);
                  if (status === 'reading') {
                    void startReadingFrom(target, 0);
                  } else {
                    currentParaRef.current = target;
                    setCurrentParaIndex(target);
                    onActiveParagraphChange?.(target);
                  }
                }}
                title="Next section"
                aria-label="Next section"
                className="w-9 h-9 inline-flex items-center justify-center rounded-full text-[var(--cr-ink-secondary)] hover:bg-[var(--cr-wash)] hover:text-[var(--cr-ink)] cursor-pointer transition-colors"
              >
                <SkipForward className="w-[18px] h-[18px]" />
              </button>
            </div>

            {/* Right: Recap + Voice Mic */}
            <div className="flex items-center gap-1 shrink-0">
              <button
                type="button"
                onClick={() => void triggerRecapMissed()}
                disabled={loadingExpoundAnswer}
                title="Recap missed section (R)"
                aria-label="Recap missed section"
                className="h-9 px-2.5 inline-flex items-center gap-1 rounded-full text-[var(--cr-ink-secondary)] hover:bg-[var(--cr-wash)] hover:text-[var(--cr-ink)] font-label text-xs cursor-pointer disabled:opacity-50 transition-colors"
              >
                <History className="w-4 h-4 shrink-0" />
                <span className="hidden sm:inline">Recap</span>
              </button>

              <button
                type="button"
                onClick={() => void toggleMic()}
                title={
                  micListening
                    ? 'Hands-free voice is on — say "Stop" or "What does this mean?"'
                    : 'Turn on hands-free voice ("Stop", "What does this mean?")'
                }
                aria-label={micListening ? 'Stop voice listening' : 'Turn on hands-free voice'}
                aria-pressed={micListening}
                className={`h-9 px-2.5 inline-flex items-center gap-1.5 rounded-full font-label text-xs cursor-pointer transition-colors whitespace-nowrap ${
                  micListening
                    ? 'bg-[var(--cr-yellow)] text-[#141413]'
                    : 'text-[var(--cr-ink-secondary)] hover:bg-[var(--cr-wash)] hover:text-[var(--cr-ink)]'
                }`}
              >
                {micListening ? (
                  <Mic className="w-4 h-4 shrink-0" />
                ) : (
                  <MicOff className="w-4 h-4 shrink-0" />
                )}
                <span className="text-[11px] font-medium">
                  {micListening ? 'Listening' : 'Voice'}
                </span>
              </button>

              {/* Sleep Timer Popover */}
              <div className="relative" data-dropdown-root="true">
                <button
                  type="button"
                  onClick={() => {
                    setShowSleepMenu((v) => !v);
                    setShowSpeedMenu(false);
                    setShowVoiceMenu(false);
                    setShowToolsMenu(false);
                  }}
                  aria-haspopup="menu"
                  aria-expanded={showSleepMenu}
                  title="Sleep timer"
                  aria-label="Sleep timer"
                  className={`h-9 px-2 inline-flex items-center gap-1 rounded-full font-label text-xs tabular-nums cursor-pointer transition-colors ${
                    sleepMode !== 'off' || showSleepMenu
                      ? 'bg-[var(--cr-wash)] text-[var(--cr-ink)]'
                      : 'text-[var(--cr-ink-secondary)] hover:bg-[var(--cr-wash)] hover:text-[var(--cr-ink)]'
                  }`}
                >
                  <Moon className="w-3.5 h-3.5 shrink-0" />
                  {sleepMode !== 'off' && (
                    <span className="text-[11px] font-medium">
                      {sleepMode === 'end'
                        ? 'End'
                        : `${Math.max(1, Math.ceil(sleepSecondsLeft / 60))}m`}
                    </span>
                  )}
                </button>

                {showSleepMenu && (
                  <div
                    role="menu"
                    className="absolute right-0 bottom-full mb-2 w-44 rounded-2xl border border-[var(--cr-hairline)] bg-[var(--cr-surface)] p-1.5 z-50 space-y-0.5"
                    style={{ boxShadow: 'var(--cr-shadow-modal)' }}
                  >
                    <span className="font-label text-[11px] block px-3 py-1 text-[var(--cr-muted)]">
                      Sleep timer
                    </span>
                    {(
                      [
                        { id: 'off', label: 'Off' },
                        { id: 15, label: '15 minutes' },
                        { id: 30, label: '30 minutes' },
                        { id: 45, label: '45 minutes' },
                        { id: 'end', label: 'End of section' },
                      ] as Array<{ id: 'off' | 'end' | number; label: string }>
                    ).map((opt) => {
                      const isSelected = sleepMode === opt.id;
                      return (
                        <button
                          key={String(opt.id)}
                          type="button"
                          role="menuitemradio"
                          aria-checked={isSelected}
                          onClick={() => {
                            setShowSleepMenu(false);
                            setSleepMode(opt.id);
                            if (opt.id === 'off') {
                              setSleepTargetAt(null);
                              setSleepSecondsLeft(0);
                              sleepEndSectionRef.current = null;
                              setLastCommandLabel('Sleep timer off');
                            } else if (opt.id === 'end') {
                              setSleepTargetAt(null);
                              setSleepSecondsLeft(0);
                              sleepEndSectionRef.current = currentParaRef.current || 1;
                              setLastCommandLabel('Stopping after this section');
                            } else {
                              sleepEndSectionRef.current = null;
                              setSleepTargetAt(Date.now() + opt.id * 60_000);
                              setSleepSecondsLeft(opt.id * 60);
                              setLastCommandLabel(`Sleep timer: ${opt.id} min`);
                            }
                          }}
                          className={`w-full flex items-center justify-between px-3 py-1.5 rounded-xl text-xs font-body cursor-pointer transition-colors ${
                            isSelected
                              ? 'bg-[var(--cr-wash)] text-[var(--cr-ink)] font-semibold'
                              : 'hover:bg-[var(--cr-wash)]/60 text-[var(--cr-ink-secondary)]'
                          }`}
                        >
                          <span>{opt.label}</span>
                          {isSelected && <Check className="w-3.5 h-3.5 shrink-0" />}
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>

              {!isExtension && (
                <button
                  type="button"
                  onClick={handleRepeat}
                  title="Repeat sentence"
                  aria-label="Repeat sentence"
                  className="hidden sm:inline-flex w-9 h-9 items-center justify-center rounded-full text-[var(--cr-ink-secondary)] hover:bg-[var(--cr-wash)] hover:text-[var(--cr-ink)] cursor-pointer transition-colors"
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                </button>
              )}
            </div>
          </div>
        </div>
      </div>

      {showPasteTextModal && (
        <PasteTextModal
          title={pasteTextTitle}
          content={pasteTextContent}
          onTitleChange={setPasteTextTitle}
          onContentChange={setPasteTextContent}
          onClose={() => setShowPasteTextModal(false)}
          onSubmit={() => handleLoadRawText(pasteTextTitle, pasteTextContent, true)}
        />
      )}
    </div>
  );
}
