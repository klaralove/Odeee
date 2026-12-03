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
  Headphones,
  Link2,
  Loader2,
  LogOut,
  Mic,
  MicOff,
  Moon,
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
  Sun,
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
  summarizeParagraphWithServer,
} from '../core/apiClient';
import type { PageBridge } from '../core/bridge';
import { fuzzyMatchStartQuery } from '../core/domExtractor';
import { parseEpubFile, parsePdfFile } from '../core/fileParser';
import {
  addStudyMinutes,
  clampSpeed,
  clampVolume,
  DEFAULT_SETTINGS,
  getCachedCleanText,
  getSavedProgress,
  loadNotes,
  loadSettings,
  loadStudyLog,
  loadUnfinishedCourses,
  removeUnfinishedCourse,
  saveNotesList,
  saveProgress,
  saveSettings,
  setCachedCleanText,
  upsertUnfinishedCourse,
} from '../core/storage';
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
import { ExpoundPanel } from './ExpoundPanel';
import { Mascot } from './Mascot';
import { NotesPanel } from './NotesPanel';
import {
  formatTimerSeconds,
  playPomodoroChime,
  PomodoroDrawer,
} from './PomodoroTimer';
import { QuizPanel } from './QuizPanel';
import { StudyCalendar } from './StudyCalendar';

type PanelView = 'paragraphs' | 'expound' | 'quiz' | 'notes' | 'calendar';

interface SidePanelAppProps {
  bridge: PageBridge;
  isExtension?: boolean;
  onActiveParagraphChange?: (index: number | null) => void;
  onNavigateExternal?: (url: string) => void;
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
}: SidePanelAppProps) {
  const [authReady, setAuthReady] = useState(false);
  const [authUser, setAuthUser] = useState<User | null>(null);
  const [authBusy, setAuthBusy] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);
  const [source, setSource] = useState<CourseSource | null>(null);
  const [activeView, setActiveView] = useState<PanelView>('paragraphs');
  const [status, setStatus] = useState<ReaderStatus>('idle');
  const [currentParaIndex, setCurrentParaIndex] = useState<number>(1);
  const [currentSentenceText, setCurrentSentenceText] = useState<string>('');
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
  const [showSectionSearch, setShowSectionSearch] = useState(false);
  const [showDiagnostics, setShowDiagnostics] = useState(false);

  const [startQuery, setStartQuery] = useState('');
  const [courseUrlInput, setCourseUrlInput] = useState('');
  const [showUrlBar, setShowUrlBar] = useState(false);
  const [urlLoading, setUrlLoading] = useState(false);
  const [urlError, setUrlError] = useState<string | null>(null);
  const [fileLoading, setFileLoading] = useState(false);
  const [extractError, setExtractError] = useState<string | null>(null);

  // Expound & Q&A state
  const [expoundResult, setExpoundResult] = useState<ExpoundResult | null>(null);
  const [loadingExpoundAnswer, setLoadingExpoundAnswer] = useState(false);
  const [loadingArticles, setLoadingArticles] = useState(false);
  const [loadingArticlesSummary, setLoadingArticlesSummary] = useState(false);
  const [expoundError, setExpoundError] = useState<string | null>(null);
  const [awaitingContinue, setAwaitingContinue] = useState(false);

  // Per-paragraph one-sentence Gemini summary state
  const [paragraphSummaries, setParagraphSummaries] = useState<Record<string, string>>({});
  const [expandedSummaries, setExpandedSummaries] = useState<Record<string, boolean>>({});
  const [summarizingParagraphs, setSummarizingParagraphs] = useState<Record<string, boolean>>({});
  const [summaryErrors, setSummaryErrors] = useState<Record<string, string>>({});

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
  const paragraphItemRefs = useRef<Record<number, HTMLLIElement | null>>({});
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
    if (!showSourceMenu && !showToolsMenu && !showSpeedMenu && !showVoiceMenu) return;
    const onPointerDown = (e: PointerEvent) => {
      const target = e.target as HTMLElement | null;
      if (target?.closest('[data-dropdown-root="true"]')) return;
      setShowSourceMenu(false);
      setShowToolsMenu(false);
      setShowSpeedMenu(false);
      setShowVoiceMenu(false);
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setShowSourceMenu(false);
        setShowToolsMenu(false);
        setShowSpeedMenu(false);
        setShowVoiceMenu(false);
      }
    };
    document.addEventListener('pointerdown', onPointerDown);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('pointerdown', onPointerDown);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [showSourceMenu, showSpeedMenu, showToolsMenu, showVoiceMenu]);

  // Observe Firebase Google authentication state
  useEffect(() => {
    const unsub = onAuthStateChanged(auth, (user) => {
      setAuthUser(user);
      setAuthReady(true);
      if (user) {
        setAuthError(null);
        void syncUserProfileDoc(user).catch(() => undefined);
      }
    });
    return unsub;
  }, []);

  // Check speech support / iframe environment, subscribe to live debug log, and track mic permission state
  useEffect(() => {
    const unsub = subscribeDebugLog(setDebugEntries);
    if (!hasSpeechRecognitionSupport()) {
      setMicError('Voice commands need Chrome or Edge.');
    } else if (isRunningInIframe()) {
      setMicError('Open the app in its own tab to use the mic.');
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

  // Automatically scroll the active paragraph item into view while reading
  useEffect(() => {
    if (status !== 'reading' || activeView !== 'paragraphs') return;
    const activeEl = paragraphItemRefs.current[currentParaIndex];
    if (activeEl) {
      activeEl.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    }
  }, [activeView, currentParaIndex, status]);

  // Sync active theme attribute for CSS variable palette switching
  useEffect(() => {
    if (typeof document === 'undefined') return;
    document.documentElement.dataset.theme = settings.darkMode ? 'dark' : 'light';
  }, [settings.darkMode]);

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
        document.documentElement.dataset.theme = cleanSettings.darkMode ? 'dark' : 'light';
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
            cleanSettings.ttsProvider === 'fish'
              ? 'FISH_AUDIO_API_KEY is not configured — using free device voice.'
              : 'Voice API key is not configured — using free device voice.'
          );
        } else if (cleanSettings.ttsProvider !== 'browser') {
          setUsingDeviceVoice(false);
          setActiveCloudSource(wantsFish ? 'fish' : 'gemini');
          setActiveCloudLabel(wantsFish ? 'Fish Audio' : cleanSettings.voice);
          setGeminiTtsError(null);
        }
      } catch (err) {
        setServerHealth(null);
        if (cleanSettings.ttsProvider !== 'browser') {
          setUsingDeviceVoice(true);
          setDeviceVoiceName(resolveBrowserVoice(cleanSettings.deviceVoice).voiceName);
          setGeminiTtsError(
            err instanceof Error
              ? `HTTP 0: ${err.message}`
              : 'HTTP 0: Unable to reach Chidera-Odesigo server.'
          );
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
      void addStudyMinutes(0.25).then(setStudyLog);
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
        void addStudyMinutes(pomodoroDurationMin).then(setStudyLog);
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
  }, []);

  const buildSpeakOptions = useCallback(
    (callbacks?: {
      provider?: ReaderSettings['ttsProvider'];
      onSentenceStart?: (text: string) => void;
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
          if (activeSource.type === 'website' && !activeSource.isRemoteExtract) {
            void bridge.highlightParagraph(paraIdx);
          }
          void saveProgress(activeSource.id, paraIdx);
          if (paraIdx < activeSource.paragraphs.length) {
            setSavedResumePara(paraIdx > 1 ? paraIdx : null);
            void upsertUnfinishedCourse({
              id: activeSource.id,
              title: activeSource.title,
              type: activeSource.type,
              url: activeSource.url,
              fileName: activeSource.fileName,
              currentParagraph: paraIdx,
              totalParagraphs: activeSource.paragraphs.length,
              updatedAt: Date.now(),
            }).then(setUnfinishedCourses);
          }
        },
        shouldPauseAfterParagraph: (paraIdx) =>
          pauseAtRef.current !== null && paraIdx >= pauseAtRef.current,
      });

      if (!completed || !isReadingRef.current || readingSessionRef.current !== sessionId) {
        return;
      }

      if (pauseAtRef.current !== null && currentParaRef.current >= pauseAtRef.current) {
        const pausedAfter = pauseAtRef.current;
        setPauseAtParagraph(null);
        isReadingRef.current = false;
        setStatus('paused');
        setLastCommandLabel(`Paused after paragraph ${pausedAfter}`);
        return;
      }

      isReadingRef.current = false;
      lipSyncRef.current = { openness: 0, spread: 0 };
      setStatus('finished');
      setCurrentSentenceText('');
      setSavedResumePara(null);
      void removeUnfinishedCourse(activeSource.id).then(setUnfinishedCourses);
      void addStudyMinutes(0.5).then(setStudyLog);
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
          setPreviewSourceNotice(`Preview played via Gemini voice: ${res.voiceName}`);
        } else {
          setDeviceVoiceName(res.voiceName);
          setPreviewSourceNotice(
            `Preview played via Free Device voice: ${res.voiceName}${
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
    void extractCurrentPage(false);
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
      unsub();
    };
  }, [bridge, extractCurrentPage, stopReading]);

  // Priority start: (1) Selection -> (2) Query -> (3) Saved/Stopped position -> (4) Viewport
  const handleSmartPlay = useCallback(
    async (explicitQuery?: string) => {
      const activeSource = sourceRef.current;
      if (!activeSource || activeSource.paragraphs.length === 0) {
        await extractCurrentPage(true);
        return;
      }

      if (activeSource.type === 'website' && !activeSource.isRemoteExtract) {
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

      if (activeSource.type === 'website' && !activeSource.isRemoteExtract) {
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
              : source.title || 'Chidera-Odesigo',
          artist: source.title || 'Chidera-Odesigo',
          album: 'Chidera-Odesigo',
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

    return () => {
      setHandler('play', null);
      setHandler('pause', null);
      setHandler('stop', null);
      setHandler('nexttrack', null);
      setHandler('previoustrack', null);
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

  const handleSaveNote = useCallback(async () => {
    const activeSource = sourceRef.current;
    if (!activeSource) return;
    const para = activeSource.paragraphs[currentParaRef.current - 1];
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
    setLastCommandLabel(`Saved note for paragraph ${para.index}`);
  }, []);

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
        !activeSource.isRemoteExtract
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
      if (activeSource.type === 'website' && !activeSource.isRemoteExtract) {
        void bridge.highlightParagraph(idx);
      }

      setActiveView('expound');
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

        setStatus('answering');
        const spokeRes = await audioController.speakOneShot(
          `${expoundData.spokenAnswer} Shall I continue?`,
          buildSpeakOptions({
            provider: settingsRef.current.ttsProvider,
          })
        );
        if (expoundSessionRef.current === expoundSessionId && spokeRes.completed) {
          setAwaitingContinueSync(true);
          void addStudyMinutes(0.5).then(setStudyLog);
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
    [bridge, buildSpeakOptions, cancelPendingExpound, onActiveParagraphChange]
  );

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
      if (activeSource.type === 'website' && !activeSource.isRemoteExtract) {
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
          void addStudyMinutes(0.5).then(setStudyLog);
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
    [bridge, buildSpeakOptions, cancelPendingExpound, onActiveParagraphChange, setAwaitingContinueSync]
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
        void addStudyMinutes(0.5).then(setStudyLog);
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

  // One-sentence Gemini summary toggle for a specific paragraph card
  const handleToggleParagraphSummary = useCallback(async (para: CourseParagraph) => {
    const activeSource = sourceRef.current;
    if (!activeSource) return;

    const summaryKey = `${activeSource.id}::${para.id}::${para.index}`;
    if (summarizingParagraphs[summaryKey]) return;

    if (paragraphSummaries[summaryKey]) {
      setExpandedSummaries((prev) => ({
        ...prev,
        [summaryKey]: !prev[summaryKey],
      }));
      return;
    }

    setExpandedSummaries((prev) => ({ ...prev, [summaryKey]: true }));
    setSummaryErrors((prev) => {
      const next = { ...prev };
      delete next[summaryKey];
      return next;
    });
    setSummarizingParagraphs((prev) => ({ ...prev, [summaryKey]: true }));

    try {
      const summary = await summarizeParagraphWithServer(settingsRef.current.serverBaseUrl, {
        paragraph: para,
        title: activeSource.title,
        onRateLimit: (notice) => setRateLimitNotice(notice),
      });
      setParagraphSummaries((prev) => ({ ...prev, [summaryKey]: summary }));
    } catch (err) {
      setSummaryErrors((prev) => ({
        ...prev,
        [summaryKey]:
          err instanceof Error ? err.message : 'Unable to summarize this paragraph.',
      }));
    } finally {
      setSummarizingParagraphs((prev) => ({ ...prev, [summaryKey]: false }));
    }
  }, [paragraphSummaries, summarizingParagraphs]);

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
          void addStudyMinutes(0.5).then(setStudyLog);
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
          } else {
            bridge.openExternalUrl(safeHref);
          }
          break;
        }
        case 'expound':
          setLastCommandLabel(
            cmd.paragraph ? `Voice: Expound #${cmd.paragraph}` : 'Voice: Expound'
          );
          void triggerExpound(cmd.paragraph, cmd.question);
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
      cancelPendingExpound();
      audioController.stop();
      voiceRef.current.stop();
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
      onActiveParagraphChange?.(null);
      const saved = await getSavedProgress(parsed.id);
      const startAt = saved && saved > 1 && saved <= parsed.paragraphs.length ? saved : 1;
      setSavedResumePara(saved && saved > 1 ? saved : null);
      if (saved && saved > 1) {
        lastReadParaRef.current = saved;
      }
      if (startAt < parsed.paragraphs.length) {
        void upsertUnfinishedCourse({
          id: parsed.id,
          title: parsed.title,
          type: parsed.type,
          url: parsed.url || normalizedInput,
          currentParagraph: startAt,
          totalParagraphs: parsed.paragraphs.length,
          updatedAt: Date.now(),
        }).then(setUnfinishedCourses);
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
      const lower = file.name.toLowerCase();
      let parsed: CourseSource;
      if (lower.endsWith('.pdf')) {
        parsed = await parsePdfFile(file);
      } else if (lower.endsWith('.epub')) {
        parsed = await parseEpubFile(file);
      } else {
        throw new Error('Please upload a .pdf or .epub file.');
      }

      if (parsed.paragraphs.length === 0) {
        throw new Error('No readable text could be extracted from this file.');
      }

      setSource(parsed);
      onActiveParagraphChange?.(null);
      const saved = await getSavedProgress(parsed.id);
      const startAt = saved && saved > 1 && saved <= parsed.paragraphs.length ? saved : 1;
      setSavedResumePara(saved && saved > 1 ? saved : null);
      if (startAt < parsed.paragraphs.length) {
        void upsertUnfinishedCourse({
          id: parsed.id,
          title: parsed.title,
          type: parsed.type,
          fileName: parsed.fileName,
          currentParagraph: startAt,
          totalParagraphs: parsed.paragraphs.length,
          updatedAt: Date.now(),
        }).then(setUnfinishedCourses);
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

  if (!authReady) {
    return (
      <div className="flex flex-col h-full w-full max-w-[400px] mx-auto bg-[#FFFFFF] text-[#111111] border-l-2 border-[#111111] overflow-y-auto">
        <div className="px-4 pt-3 pb-1 flex items-center justify-between gap-2 shrink-0">
          <span className="font-heading text-base font-bold truncate">Welcome to Odee</span>
          <span className="font-label px-2.5 py-0.5 rounded-full border-2 border-[#111111] bg-[#FFF6A8] text-[#111111]">
            Loading
          </span>
        </div>
        <div className="flex-1 flex flex-col items-center justify-center px-4 py-6">
          <div className="w-full flex flex-col items-center">
            <div className="relative z-0 flex justify-center shrink-0">
              <Mascot status="idle" lipSyncRef={lipSyncRef} sentencePulse={0} width={240} />
            </div>
            <div className="relative z-10 -mt-10 w-full">
              <div className="cr-card p-5 text-center font-body text-sm">Checking session...</div>
            </div>
          </div>
        </div>
      </div>
    );
  }

  if (!authUser) {
    return (
      <div className="flex flex-col h-full w-full max-w-[400px] mx-auto bg-[#FFFFFF] text-[#111111] border-l-2 border-[#111111] overflow-y-auto">
        <div className="px-4 pt-3 pb-1 flex items-center justify-between gap-2 shrink-0">
          <span className="font-heading text-base font-bold truncate">Welcome to Odee</span>
        </div>

        <div className="flex-1 flex flex-col items-center justify-center px-4 py-6">
          <div className="w-full flex flex-col items-center">
            <div className="relative z-0 flex justify-center shrink-0">
              <Mascot status="idle" lipSyncRef={lipSyncRef} sentencePulse={0} width={250} />
            </div>

            <div className="relative z-10 -mt-10 w-full">
              <div className="cr-card p-6 space-y-4">
                <div className="space-y-2 w-full">
                  <h2 className="font-heading text-xl font-bold text-[#111111] text-left">
                    Sign in with Google
                  </h2>
                  <p className="font-body text-sm text-[#111111] text-left">
                    One-click sign-in unlocks AI explanations, comprehension quizzes, course links,
                    and cloud voices while keeping usage protected.
                  </p>
                </div>

                {authError && (
                  <p className="w-full font-body text-xs text-[#111111] bg-[#FFF6A8] px-3 py-2 rounded-[12px] border-2 border-[#111111] text-left">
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
        </div>
      </div>
    );
  }

  return (
    <div className="flex flex-col h-full w-full max-w-[400px] mx-auto bg-[#FFFFFF] text-[#111111] border-l-2 border-[#111111] overflow-y-auto">
      {/* Clean Top Utility Header */}
      <div className="px-4 pt-3 pb-1.5 flex items-center justify-between gap-2 shrink-0 relative z-30">
        <div className="flex items-center gap-1.5 min-w-0">
          <span className="font-heading text-base font-bold truncate">
            {isExtension ? 'Odee' : 'Odee'}
          </span>
          <span
            role={status === 'searching' || status === 'expounding' ? 'status' : undefined}
            aria-live={status === 'searching' || status === 'expounding' ? 'polite' : undefined}
            className={`font-label inline-flex items-center gap-1 px-2 py-0.5 rounded-full border-2 border-[#111111] text-[11px] text-[#111111] ${
              status === 'searching' || status === 'expounding' ? 'bg-[#FFE600]' : 'bg-[#FFF6A8]'
            }`}
          >
            {(status === 'searching' || status === 'expounding') && (
              <Loader2 className="w-3 h-3 animate-spin shrink-0" aria-hidden="true" />
            )}
            <span>{statusText}</span>
          </span>
        </div>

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

        <div className="flex items-center gap-1.5 shrink-0">
          {/* Source Dropdown */}
          <div className="relative" data-dropdown-root="true">
            <button
              type="button"
              onClick={() => {
                setShowSourceMenu((v) => !v);
                setShowToolsMenu(false);
                setShowSpeedMenu(false);
                setShowVoiceMenu(false);
              }}
              aria-haspopup="menu"
              aria-expanded={showSourceMenu}
              className={`h-8 px-2.5 inline-flex items-center gap-1 rounded-full border-2 border-[#111111] font-label text-[11px] cursor-pointer ${
                showSourceMenu || showUrlBar ? 'bg-[#FFE600]' : 'bg-[#FFFFFF] hover:bg-[#FFF6A8]'
              }`}
            >
              <Plus className="w-3.5 h-3.5 shrink-0" />
              <span>Source</span>
              <ChevronDown className="w-3 h-3 shrink-0" />
            </button>

            {showSourceMenu && (
              <div
                role="menu"
                className="absolute right-0 mt-1.5 w-52 cr-card p-1.5 z-40 space-y-1"
              >
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    setShowSourceMenu(false);
                    void extractCurrentPage(false);
                  }}
                  className="w-full flex items-center gap-2.5 px-3 py-2 rounded-[14px] hover:bg-[#FFF6A8] text-left font-body text-xs font-semibold text-[#111111] cursor-pointer"
                >
                  <Globe className="w-4 h-4 shrink-0" />
                  <span>Extract active page</span>
                </button>
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    setShowSourceMenu(false);
                    setShowUrlBar((v) => !v);
                  }}
                  className="w-full flex items-center gap-2.5 px-3 py-2 rounded-[14px] hover:bg-[#FFF6A8] text-left font-body text-xs font-semibold text-[#111111] cursor-pointer"
                >
                  <Link2 className="w-4 h-4 shrink-0" />
                  <span>Load course URL</span>
                </button>
                <button
                  type="button"
                  role="menuitem"
                  disabled={fileLoading}
                  onClick={() => {
                    setShowSourceMenu(false);
                    fileInputRef.current?.click();
                  }}
                  className="w-full flex items-center gap-2.5 px-3 py-2 rounded-[14px] hover:bg-[#FFF6A8] text-left font-body text-xs font-semibold text-[#111111] cursor-pointer disabled:opacity-60"
                >
                  <Upload className="w-4 h-4 shrink-0" />
                  <span>{fileLoading ? 'Reading file...' : 'Upload PDF / EPUB'}</span>
                </button>
              </div>
            )}
          </div>

          {/* Tools Dropdown (Pomodoro, Calendar, Diagnostics) */}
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
              title="Study tools"
              className={`h-8 px-2.5 inline-flex items-center gap-1 rounded-full border-2 border-[#111111] font-label text-[11px] cursor-pointer ${
                pomodoroRunning || pomodoroCompleted || showToolsMenu || showPomodoro
                  ? 'bg-[#FFE600]'
                  : 'bg-[#FFFFFF] hover:bg-[#FFF6A8]'
              }`}
            >
              {pomodoroRunning || pomodoroCompleted ? (
                <>
                  <Timer className="w-3.5 h-3.5 shrink-0" />
                  <span className="tabular-nums">
                    {pomodoroCompleted ? 'Done' : formatTimerSeconds(pomodoroSecondsLeft)}
                  </span>
                </>
              ) : (
                <>
                  <Wrench className="w-3.5 h-3.5 shrink-0" />
                  <span>Tools</span>
                </>
              )}
              <ChevronDown className="w-3 h-3 shrink-0" />
            </button>

            {showToolsMenu && (
              <div
                role="menu"
                className="absolute right-0 mt-1.5 w-52 cr-card p-1.5 z-40 space-y-1"
              >
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    setShowToolsMenu(false);
                    setShowPomodoro((v) => !v);
                  }}
                  className="w-full flex items-center justify-between gap-2 px-3 py-2 rounded-[14px] hover:bg-[#FFF6A8] text-left font-body text-xs font-semibold text-[#111111] cursor-pointer"
                >
                  <span className="inline-flex items-center gap-2.5">
                    <Timer className="w-4 h-4 shrink-0" />
                    <span>Focus timer</span>
                  </span>
                  {(pomodoroRunning || pomodoroCompleted) && (
                    <span className="font-heading text-[11px] font-bold tabular-nums px-2 py-0.5 rounded-full bg-[#FFE600] border border-[#111111]">
                      {pomodoroCompleted ? 'Done' : formatTimerSeconds(pomodoroSecondsLeft)}
                    </span>
                  )}
                </button>
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    setShowToolsMenu(false);
                    setActiveView(activeView === 'calendar' ? 'paragraphs' : 'calendar');
                  }}
                  className="w-full flex items-center justify-between gap-2 px-3 py-2 rounded-[14px] hover:bg-[#FFF6A8] text-left font-body text-xs font-semibold text-[#111111] cursor-pointer"
                >
                  <span className="inline-flex items-center gap-2.5">
                    <Calendar className="w-4 h-4 shrink-0" />
                    <span>Study calendar</span>
                  </span>
                  {activeView === 'calendar' && <Check className="w-3.5 h-3.5 shrink-0" />}
                </button>
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    setShowToolsMenu(false);
                    setShowDiagnostics((v) => !v);
                  }}
                  className="w-full flex items-center justify-between gap-2 px-3 py-2 rounded-[14px] hover:bg-[#FFF6A8] text-left font-body text-xs font-semibold text-[#111111] cursor-pointer"
                >
                  <span className="inline-flex items-center gap-2.5">
                    <FileText className="w-4 h-4 shrink-0" />
                    <span>Diagnostics log</span>
                  </span>
                  <span className="font-heading text-[11px] tabular-nums">
                    {debugEntries.length}
                  </span>
                </button>
              </div>
            )}
          </div>

          <button
            type="button"
            onClick={() => {
              setShowSettings((v) => !v);
              setShowSourceMenu(false);
              setShowToolsMenu(false);
              setShowSpeedMenu(false);
              setShowVoiceMenu(false);
            }}
            title="Voice and playback settings"
            aria-label="Voice and playback settings"
            aria-expanded={showSettings}
            className={`w-8 h-8 inline-flex items-center justify-center rounded-full border-2 border-[#111111] cursor-pointer ${
              showSettings ? 'bg-[#FFE600]' : 'bg-[#FFFFFF] hover:bg-[#FFF6A8]'
            }`}
          >
            <Settings2 className="w-3.5 h-3.5 text-[#111111]" />
          </button>
        </div>
      </div>

      {/* Contextual Notices & Progress Indicator (only shown when active) */}
      {(() => {
        const selectedGeminiVoice = GEMINI_VOICE_IDS.has(settings.voice)
          ? settings.voice
          : 'Kore';
        const showFishBadge =
          !usingDeviceVoice &&
          (activeCloudSource === 'fish' ||
            settings.ttsProvider === 'fish' ||
            (settings.ttsProvider === 'auto' && Boolean(serverHealth?.fishAudioConfigured)));
        const voiceBadgeText = usingDeviceVoice
          ? `Device: ${deviceVoiceName}`
          : showFishBadge
            ? activeCloudLabel || 'Fish Audio'
            : selectedGeminiVoice;
        const hasNotices =
          (usingDeviceVoice && geminiTtsError && settings.ttsProvider !== 'browser') ||
          switchingVoice ||
          Boolean(rateLimitNotice) ||
          status === 'searching' ||
          status === 'expounding';
        return (
          <>
            {hasNotices && (
              <div className="mx-4 mt-1.5 space-y-1.5">
                {((usingDeviceVoice && geminiTtsError && settings.ttsProvider !== 'browser') ||
                  switchingVoice ||
                  rateLimitNotice) && (
                  <div className="flex flex-wrap items-center gap-1.5">
                    {usingDeviceVoice && geminiTtsError && settings.ttsProvider !== 'browser' && (
                      <span className="font-body text-xs text-[#111111] px-2.5 py-1 rounded-[16px] border-2 border-[#111111] bg-[#FFF6A8] break-words">
                        {geminiTtsError}
                      </span>
                    )}

                    {switchingVoice && (
                      <span className="font-label px-3 py-1 rounded-full border-2 border-[#111111] bg-[#FFF6A8] text-[#111111]">
                        Switching voice
                      </span>
                    )}

                    {rateLimitNotice && (
                      <span className="font-label px-3 py-1 rounded-full border-2 border-[#111111] bg-[#FFE600] text-[#111111]">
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
                  className="px-3 py-2 rounded-[16px] border-2 border-[#111111] bg-[#FFF6A8] space-y-1.5"
                >
                  <div className="flex items-center justify-between gap-2 text-xs text-[#111111]">
                    <span className="font-label inline-flex items-center gap-1.5">
                      <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" aria-hidden="true" />
                      {status === 'searching'
                        ? 'Searching course & generating...'
                        : 'Searching web & expounding...'}
                    </span>
                    <span className="font-body text-[11px] font-semibold">Gemini</span>
                  </div>
                  <div
                    role="progressbar"
                    aria-label={
                      status === 'searching'
                        ? 'Searching and processing with Gemini'
                        : 'Expounding and grounding with Gemini'
                    }
                    className="cr-progress-track"
                  >
                    <div className="cr-progress-indeterminate" />
                  </div>
                </div>
              )}
              </div>
            )}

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
              <div className="mx-4 mt-2 p-3.5 cr-card-soft space-y-2">
                <span className="font-label block text-[#111111]">Open Course URL</span>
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
                    aria-label="Course URL"
                    value={courseUrlInput}
                    onChange={(e) => setCourseUrlInput(e.target.value)}
                    placeholder="Paste course URL (https://...)"
                    className="flex-1 min-w-0 min-h-[44px] px-3.5 bg-[#FFFFFF] border-2 border-[#111111] rounded-full font-body text-sm text-[#111111] focus:outline-none focus:bg-[#FFF6A8]"
                  />
                  <button
                    type="submit"
                    disabled={urlLoading}
                    className="cr-btn-primary !min-h-[44px] !px-4 shrink-0 disabled:opacity-60 disabled:cursor-not-allowed"
                  >
                    {urlLoading ? 'Loading...' : 'Open'}
                  </button>
                </form>
                {urlError && (
                  <p className="font-body text-xs text-[#111111] bg-[#FFFFFF] px-3 py-2 rounded-[12px] border-2 border-[#111111]">
                    {urlError}
                  </p>
                )}
              </div>
            )}

            {/* Settings Drawer */}
            {showSettings && (
              <div className="mx-4 mt-2 p-4 cr-card-soft space-y-3 text-sm">
                <div className="flex items-center justify-between gap-2 border-b border-[#111111]/15 pb-2">
                  <span className="font-heading font-bold">Voice, Speed & Volume</span>
                  <span className="font-label truncate">{voiceBadgeText}</span>
                </div>

                <div className="flex items-center justify-between gap-3 py-1 border-b border-[#111111]/15 pb-2.5">
                  <div className="flex items-center gap-2 min-w-0">
                    {settings.darkMode ? (
                      <Moon className="w-4 h-4 text-[#111111] shrink-0" />
                    ) : (
                      <Sun className="w-4 h-4 text-[#111111] shrink-0" />
                    )}
                    <div className="min-w-0">
                      <span className="font-label block">Dark mode</span>
                      <span className="font-body text-xs text-[#111111] block">
                        {settings.darkMode ? 'Dark palette active' : 'Light palette active'}
                      </span>
                    </div>
                  </div>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={settings.darkMode}
                    aria-label="Dark mode"
                    onClick={() => updateSettings({ darkMode: !settings.darkMode })}
                    className={`relative inline-flex items-center w-12 h-7 rounded-full border-2 border-[#111111] transition-colors cursor-pointer shrink-0 ${
                      settings.darkMode ? 'bg-[#FFE600]' : 'bg-[#FFFFFF]'
                    }`}
                  >
                    <span
                      className={`inline-block w-4 h-4 rounded-full border-2 border-[#111111] bg-[#FFFFFF] transition-transform ${
                        settings.darkMode ? 'translate-x-6' : 'translate-x-1'
                      }`}
                    />
                  </button>
                </div>

                <label className="block space-y-1">
                  <span className="font-label">Speed · {settings.speed.toFixed(2)}x</span>
                  <input
                    type="range"
                    aria-label="Speed"
                    min="0.85"
                    max="1.15"
                    step="0.05"
                    value={settings.speed}
                    onChange={(e) => updateSettings({ speed: Number(e.target.value) })}
                    className="w-full accent-[#111111]"
                  />
                </label>

                <label className="block space-y-1">
                  <span className="font-label">
                    Volume · {Math.round(clampVolume(settings.volume) * 100)}%
                  </span>
                  <input
                    type="range"
                    aria-label="Volume"
                    min="0"
                    max="1"
                    step="0.05"
                    value={clampVolume(settings.volume)}
                    onChange={(e) => updateSettings({ volume: Number(e.target.value) })}
                    className="w-full accent-[#111111]"
                  />
                </label>

                <div className="space-y-1.5">
                  <span className="font-label block">Gemini Voice</span>
                  <div className="flex items-center gap-2">
                    <select
                      aria-label="Gemini voice"
                      value={selectedGeminiVoice}
                      onChange={(e) => handleVoiceChange(e.target.value)}
                      className="flex-1 min-w-0 px-3 py-2 bg-[#FFFFFF] border-2 border-[#111111] rounded-full text-xs font-body"
                    >
                      {GEMINI_VOICES.map((v) => (
                        <option key={v.id} value={v.id}>
                          {v.label}
                        </option>
                      ))}
                    </select>
                    <button
                      type="button"
                      onClick={() => void handlePreviewVoice('gemini')}
                      disabled={previewingVoice}
                      className="font-label px-3.5 py-2 rounded-full border-2 border-[#111111] bg-[#FFE600] hover:bg-[#FFF6A8] cursor-pointer shrink-0"
                    >
                      {previewingVoice ? 'Speaking...' : 'Preview'}
                    </button>
                  </div>
                  {previewSourceNotice && (
                    <p className="font-body text-xs text-[#111111] bg-[#FFFFFF] px-3 py-1.5 rounded-[12px] border-2 border-[#111111] break-words">
                      {previewSourceNotice}
                    </p>
                  )}
                </div>

                <div className="grid grid-cols-1 gap-2">
                  <label className="space-y-1">
                    <span className="font-label block">TTS Engine</span>
                    <select
                      value={settings.ttsProvider}
                      onChange={(e) => {
                        const val = e.target.value as ReaderSettings['ttsProvider'];
                        audioController.clearPreloaded();
                        setPreviewSourceNotice(null);
                        updateSettings({ ttsProvider: val });
                        if (val === 'browser') {
                          setUsingDeviceVoice(true);
                          setDeviceVoiceName(
                            resolveBrowserVoice(settingsRef.current.deviceVoice).voiceName
                          );
                          setGeminiTtsError(null);
                        } else if (
                          val === 'fish' &&
                          serverHealth &&
                          !serverHealth.fishAudioConfigured
                        ) {
                          setUsingDeviceVoice(true);
                          setDeviceVoiceName(
                            resolveBrowserVoice(settingsRef.current.deviceVoice).voiceName
                          );
                          setGeminiTtsError(
                            'FISH_AUDIO_API_KEY is not configured — using free device voice.'
                          );
                        } else if (
                          val === 'gemini' &&
                          serverHealth &&
                          !serverHealth.geminiConfigured
                        ) {
                          setUsingDeviceVoice(true);
                          setDeviceVoiceName(
                            resolveBrowserVoice(settingsRef.current.deviceVoice).voiceName
                          );
                          setGeminiTtsError(
                            'GEMINI_API_KEY is not configured — using free device voice.'
                          );
                        } else if (
                          serverHealth?.fishAudioConfigured ||
                          serverHealth?.geminiConfigured
                        ) {
                          const useFish =
                            val === 'fish' ||
                            (val === 'auto' && Boolean(serverHealth?.fishAudioConfigured));
                          setUsingDeviceVoice(false);
                          setActiveCloudSource(useFish ? 'fish' : 'gemini');
                          setActiveCloudLabel(
                            useFish ? 'Fish Audio' : settingsRef.current.voice
                          );
                          setGeminiTtsError(null);
                        } else if (serverHealth) {
                          setUsingDeviceVoice(true);
                          setDeviceVoiceName(
                            resolveBrowserVoice(settingsRef.current.deviceVoice).voiceName
                          );
                          setGeminiTtsError(
                            'Voice API key is not configured — using free device voice.'
                          );
                        }
                      }}
                      className="w-full px-3 py-2 bg-[#FFFFFF] border-2 border-[#111111] rounded-full text-xs font-body"
                    >
                      <option value="auto">Auto (Fish / Gemini → Free voice fallback)</option>
                      <option value="fish">Fish Audio (Consistent · Free fallback)</option>
                      <option value="gemini">Gemini voice (Free fallback)</option>
                      <option value="browser">Free device voice (Always free · Offline)</option>
                    </select>
                  </label>

                  {(settings.ttsProvider === 'fish' ||
                    (settings.ttsProvider === 'auto' && serverHealth?.fishAudioConfigured)) && (
                    <div className="space-y-1">
                      <span className="font-label block">
                        Fish Audio Voice ID (Optional)
                      </span>
                      <div className="flex items-center gap-2">
                        <input
                          type="text"
                          aria-label="Fish Audio voice ID"
                          value={settings.fishVoiceId}
                          onChange={(e) => updateSettings({ fishVoiceId: e.target.value })}
                          placeholder="Leave blank for server default voice"
                          className="flex-1 min-w-0 px-3 py-2 bg-[#FFFFFF] border-2 border-[#111111] rounded-full text-xs font-body"
                        />
                        <button
                          type="button"
                          onClick={() => void handlePreviewVoice('fish')}
                          disabled={previewingVoice}
                          className="font-label px-3.5 py-2 rounded-full border-2 border-[#111111] bg-[#FFE600] hover:bg-[#FFF6A8] cursor-pointer shrink-0"
                        >
                          {previewingVoice ? 'Speaking...' : 'Test'}
                        </button>
                      </div>
                      <p className="font-body text-xs text-[#111111]">
                        If the 90-day Fish Audio key expires or runs out of credits, playback switches smoothly to your free backup voice below.
                      </p>
                    </div>
                  )}

                  {rankedBrowserVoices.length > 0 && (
                    <div className="space-y-1">
                      <span className="font-label block">Free Device Voice (Fallback / Offline)</span>
                      <div className="flex items-center gap-2">
                        <select
                          aria-label="Free device voice"
                          value={settings.deviceVoice || 'auto'}
                          onChange={(e) => handleDeviceVoiceChange(e.target.value)}
                          className="flex-1 min-w-0 px-3 py-2 bg-[#FFFFFF] border-2 border-[#111111] rounded-full text-xs font-body"
                        >
                          <option value="auto">
                            Auto · Best free ({rankedBrowserVoices[0]?.voice.name || 'System default'})
                          </option>
                          {rankedBrowserVoices.map((rv, idx) => (
                            <option
                              key={`${rv.voice.voiceURI}::${rv.voice.name}::${rv.voice.lang}::${idx}`}
                              value={rv.voice.name}
                            >
                              {rv.voice.name} ({rv.tierLabel} · {rv.voice.lang})
                            </option>
                          ))}
                        </select>
                        <button
                          type="button"
                          onClick={() => void handlePreviewVoice('device')}
                          disabled={previewingVoice}
                          className="font-label px-3.5 py-2 rounded-full border-2 border-[#111111] bg-[#FFFFFF] hover:bg-[#FFF6A8] cursor-pointer shrink-0"
                        >
                          {previewingVoice ? 'Speaking...' : 'Test'}
                        </button>
                      </div>
                    </div>
                  )}
                </div>

          <label className="flex items-center gap-2 font-body text-sm cursor-pointer">
            <input
              type="checkbox"
              checked={settings.useAiCleaning}
              onChange={(e) => updateSettings({ useAiCleaning: e.target.checked })}
              className="w-4 h-4 accent-[#111111]"
            />
            Clean symbols and abbreviations with Gemini
          </label>

          {isExtension && (
            <div className="space-y-1">
              <span className="font-label block">Vercel / Backend Server URL</span>
              <div className="flex items-center gap-2">
                <input
                  type="url"
                  aria-label="Vercel or Backend Server URL"
                  value={settings.serverBaseUrl}
                  placeholder="https://your-app.vercel.app"
                  onChange={(e) => {
                    const nextUrl = e.target.value;
                    updateSettings({ serverBaseUrl: nextUrl });
                    const trimmed = nextUrl.trim();
                    if (!trimmed) return;
                    try {
                      const parsed = new URL(trimmed);
                      if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
                        void fetchServerHealth(trimmed)
                          .then((health) => setServerHealth(health))
                          .catch(() => setServerHealth(null));
                      }
                    } catch {
                      // Wait until a valid http(s) URL is entered
                    }
                  }}
                  className="flex-1 min-w-0 px-3 py-1.5 bg-[#FFFFFF] border-2 border-[#111111] rounded-full text-xs"
                />
                <button
                  type="button"
                  onClick={() => {
                    void fetchServerHealth(settingsRef.current.serverBaseUrl)
                      .then((health) => {
                        setServerHealth(health);
                        setGeminiTtsError(null);
                      })
                      .catch(() => setServerHealth(null));
                  }}
                  className="font-label px-3 py-1.5 rounded-full border-2 border-[#111111] bg-[#FFFFFF] hover:bg-[#FFF6A8] cursor-pointer shrink-0"
                >
                  Check
                </button>
              </div>
            </div>
          )}

          <div className="flex items-center justify-between gap-2 pt-2 border-t border-[#111111]/15">
            <div className="min-w-0">
              <span className="font-label block">Signed in as</span>
              <span className="font-body text-xs text-[#111111] truncate block">
                {authUser.displayName || authUser.email || 'Google Account'}
              </span>
            </div>
            <button
              type="button"
              onClick={() => void handleSignOut()}
              className="font-label px-3 py-1.5 rounded-full border-2 border-[#111111] bg-[#FFFFFF] hover:bg-[#FFF6A8] inline-flex items-center gap-1.5 cursor-pointer shrink-0"
            >
              <LogOut className="w-3.5 h-3.5" />
              Sign out
            </button>
          </div>

          <div className="flex items-center gap-2 text-xs pt-1">
            <Headphones className="w-4 h-4 shrink-0" />
            <span>Use headphones so voice commands do not hear playback.</span>
          </div>
        </div>
      )}
          </>
        );
      })()}

      {/* TOP HALF: Large Mascot (~260px wide) sitting behind the white text card */}
      <div className="relative z-0 flex justify-center pt-2 px-4 shrink-0">
        <Mascot
          status={status}
          lipSyncRef={lipSyncRef}
          sentencePulse={sentencePulse}
          width={260}
          expoundActive={activeView === 'expound'}
          quizCompleted={quizCompleted && activeView === 'quiz'}
        />
      </div>

      {/* BOTTOM HALF: Focused ElevenLabs-style Audio Card overlapping the lower mascot body */}
      <div className="relative z-10 -mt-10 px-4 pb-4 space-y-4">
        <div className="cr-card p-4 space-y-3.5">
          {/* Card Header: Course Title & Bold Paragraph Counter */}
          <div className="flex items-end justify-between gap-3">
            <div className="min-w-0">
              <div className="font-label text-[#111111] truncate">
                {source ? source.title : 'Odee'}
              </div>
              <div className="flex items-baseline gap-2 mt-0.5">
                <span className="font-heading text-3xl font-bold tabular-nums leading-none">
                  {totalParagraphs > 0 ? String(currentParaIndex).padStart(2, '0') : '00'}
                </span>
                <span className="font-heading text-base font-bold tabular-nums text-[#111111]">
                  / {String(totalParagraphs).padStart(2, '0')}
                </span>
                {pauseAtParagraph && (
                  <span className="font-label bg-[#FFF6A8] border-2 border-[#111111] rounded-full px-2 py-0.5">
                    Stop @{pauseAtParagraph}
                  </span>
                )}
              </div>
            </div>

            {savedResumePara && savedResumePara !== currentParaIndex && (
              <button
                type="button"
                onClick={() => void startReadingFrom(savedResumePara, 0)}
                className="font-label px-3 py-1.5 rounded-full border-2 border-[#111111] bg-[#FFF6A8] hover:bg-[#FFE600] cursor-pointer shrink-0"
              >
                Resume #{savedResumePara}
              </button>
            )}
          </div>

          {/* 12px High Progress Scrubber */}
          <div className="relative pt-3">
            <div
              className="absolute top-0 -translate-x-1/2 transition-all duration-150"
              style={{ left: `${Math.min(98, Math.max(2, progressPercent))}%` }}
              aria-hidden="true"
            >
              <svg width="12" height="9" viewBox="0 0 12 9">
                <path d="M 6 9 L 0 0 L 12 0 Z" fill="var(--cr-black)" />
              </svg>
            </div>
            <div className="w-full h-[12px] rounded-full border-2 border-[#111111] bg-[#FFFFFF] overflow-hidden">
              <div
                className="h-full bg-[#FFE600] transition-all duration-150"
                style={{ width: `${progressPercent}%` }}
              />
            </div>
          </div>

          {/* Focused Active Caption (2-line compact preview, full text remains in Paragraphs & course page) */}
          <div className="px-3.5 py-2.5 rounded-[16px] bg-[#FFF6A8] border-2 border-[#111111]">
            {currentParagraph ? (
              currentSentenceText && status === 'reading' ? (
                <p className="font-body text-sm font-semibold text-[#111111] line-clamp-3">
                  “{currentSentenceText}”
                </p>
              ) : (
                <p className="font-body text-sm text-[#111111] line-clamp-2">
                  {currentParagraph.rawText}
                </p>
              )
            ) : (
              <p className="font-body text-sm text-[#111111]">
                {extractError || 'Use + Source above to load a page, URL, or PDF/EPUB.'}
              </p>
            )}
          </div>

          {/* Primary Transport & Voice Controls */}
          <div className="space-y-2">
            <div className="grid grid-cols-[auto_1fr_auto] gap-2">
              <button
                type="button"
                onClick={() => void startReadingFrom(Math.max(1, currentParaIndex - 1), 0)}
                title="Previous paragraph"
                aria-label="Previous paragraph"
                className="cr-btn-secondary !px-3.5"
              >
                <SkipBack className="w-4 h-4" />
              </button>

              <button
                type="button"
                onClick={handlePlayOrPause}
                className="cr-btn-primary w-full"
              >
                {status === 'reading' ? (
                  <>
                    <Pause className="w-4 h-4" />
                    Pause
                  </>
                ) : (
                  <>
                    <Play className="w-4 h-4" />
                    {status === 'paused' ? 'Continue' : 'Play'}
                  </>
                )}
              </button>

              <button
                type="button"
                onClick={() =>
                  void startReadingFrom(
                    Math.min(totalParagraphs || 1, currentParaIndex + 1),
                    0
                  )
                }
                title="Next paragraph"
                aria-label="Next paragraph"
                className="cr-btn-secondary !px-3.5"
              >
                <SkipForward className="w-4 h-4" />
              </button>
            </div>

            <div className="grid grid-cols-3 gap-2">
              <button
                type="button"
                onClick={() => void triggerExpound()}
                disabled={loadingExpoundAnswer}
                className="cr-btn-secondary !px-2 w-full disabled:opacity-60 disabled:cursor-not-allowed"
              >
                <Sparkles className="w-3.5 h-3.5 shrink-0" />
                <span>{loadingExpoundAnswer ? 'Thinking...' : 'Expound'}</span>
              </button>

              <button
                type="button"
                onClick={() => void toggleMic()}
                className={micListening ? 'cr-btn-primary !px-2 w-full' : 'cr-btn-secondary !px-2 w-full'}
              >
                {micListening ? <Mic className="w-3.5 h-3.5 shrink-0" /> : <MicOff className="w-3.5 h-3.5 shrink-0" />}
                <span>{micListening ? 'Mic on' : 'Mic off'}</span>
              </button>

              <button
                type="button"
                onClick={handleHardStop}
                className="cr-btn-secondary !px-2 w-full"
              >
                <Square className="w-3.5 h-3.5 shrink-0" />
                <span>Stop</span>
              </button>
            </div>

            {micPermissionDenied && (
              <div
                role="alert"
                className="p-3.5 rounded-[16px] border-2 border-[#111111] bg-[#FFF6A8] space-y-2.5"
              >
                <div className="font-label text-[#111111]">
                  Microphone Permission Needed
                </div>
                <p className="font-body text-xs text-[#111111] leading-snug">
                  Chrome requires explicit microphone permission for voice commands. Allow microphone access to speak commands while reading.
                </p>
                {micError && (
                  <p className="font-body text-xs text-[#111111] leading-snug pt-1 border-t border-[#111111]/20">
                    {micError}
                  </p>
                )}
                <button
                  type="button"
                  onClick={() => void requestMicPermissionAndStart()}
                  disabled={requestingMicPermission}
                  className="cr-btn-primary w-full disabled:opacity-60 disabled:cursor-not-allowed"
                >
                  <Mic className="w-4 h-4" />
                  {requestingMicPermission ? 'Requesting access...' : 'Allow Microphone'}
                </button>
                {(isRunningInIframe() ||
                  (typeof window !== 'undefined' &&
                    window.location.protocol === 'chrome-extension:')) &&
                  typeof window !== 'undefined' && (
                    <a
                      href={window.location.href}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="cr-btn-secondary w-full no-underline"
                    >
                      <ExternalLink className="w-4 h-4" />
                      Open in new tab
                    </a>
                  )}
              </div>
            )}

            {!micPermissionDenied && micError && (
              <div className="p-3 rounded-[16px] border-2 border-[#111111] bg-[#FFF6A8] space-y-2">
                <p className="font-body text-xs text-[#111111] leading-snug">{micError}</p>
                {(isRunningInIframe() || micError.toLowerCase().includes('tab')) &&
                  typeof window !== 'undefined' && (
                    <a
                      href={window.location.href}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="cr-btn-primary w-full no-underline"
                    >
                      <ExternalLink className="w-4 h-4" />
                      Open in new tab
                    </a>
                  )}
              </div>
            )}
          </div>

          {/* ElevenLabs-Inspired Quick Speed & Voice Dropdown Strip */}
          {(() => {
            const selectedGemini = GEMINI_VOICE_IDS.has(settings.voice) ? settings.voice : 'Kore';
            const showFish =
              !usingDeviceVoice &&
              (activeCloudSource === 'fish' ||
                settings.ttsProvider === 'fish' ||
                (settings.ttsProvider === 'auto' && Boolean(serverHealth?.fishAudioConfigured)));
            const voiceButtonLabel = usingDeviceVoice
              ? deviceVoiceName
              : showFish
                ? activeCloudLabel || 'Fish Audio'
                : selectedGemini;

            return (
              <div className="pt-2.5 border-t border-[#F2F2EE] flex items-center justify-between gap-2">
                <div className="flex items-center gap-1.5 min-w-0">
                  {/* Speed Dropdown */}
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
                      className={`h-9 px-3 inline-flex items-center gap-1.5 rounded-full border-2 border-[#111111] font-label text-xs tabular-nums cursor-pointer ${
                        showSpeedMenu ? 'bg-[#FFE600]' : 'bg-[#FFFFFF] hover:bg-[#FFF6A8]'
                      }`}
                    >
                      <Gauge className="w-3.5 h-3.5 shrink-0" />
                      <span>{settings.speed.toFixed(2)}x</span>
                      <ChevronDown className="w-3 h-3 shrink-0" />
                    </button>

                    {showSpeedMenu && (
                      <div
                        role="menu"
                        className="absolute left-0 top-full mt-1.5 w-40 cr-card p-1.5 z-40 space-y-0.5"
                      >
                        {[0.85, 0.9, 0.95, 1.0, 1.05, 1.1, 1.15].map((speedOption) => {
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
                                setLastCommandLabel(`Speed: ${speedOption.toFixed(2)}x`);
                                if (isReadingRef.current && sourceRef.current) {
                                  void startReadingFrom(
                                    currentParaRef.current,
                                    currentSentenceRef.current
                                  );
                                }
                              }}
                              className={`w-full flex items-center justify-between px-3 py-1.5 rounded-[12px] text-xs font-body font-semibold cursor-pointer ${
                                isSelected
                                  ? 'bg-[#FFE600] text-[#111111]'
                                  : 'hover:bg-[#FFF6A8] text-[#111111]'
                              }`}
                            >
                              <span className="tabular-nums">
                                {speedOption.toFixed(2)}x{speedOption === 1 ? ' · Normal' : ''}
                              </span>
                              {isSelected && <Check className="w-3.5 h-3.5 shrink-0" />}
                            </button>
                          );
                        })}
                      </div>
                    )}
                  </div>

                  {/* Voice Dropdown */}
                  <div className="relative min-w-0" data-dropdown-root="true">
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
                      className={`h-9 max-w-[175px] px-3 inline-flex items-center gap-1.5 rounded-full border-2 border-[#111111] font-label text-xs cursor-pointer ${
                        showVoiceMenu ? 'bg-[#FFE600]' : 'bg-[#FFFFFF] hover:bg-[#FFF6A8]'
                      }`}
                    >
                      <Volume2 className="w-3.5 h-3.5 shrink-0" />
                      <span className="truncate">{voiceButtonLabel}</span>
                      <ChevronDown className="w-3 h-3 shrink-0" />
                    </button>

                    {showVoiceMenu && (
                      <div
                        role="menu"
                        className="absolute left-0 top-full mt-1.5 w-60 cr-card p-2.5 z-40 space-y-2"
                      >
                        <div className="space-y-1">
                          <span className="font-label text-[11px] block px-1 text-[#111111]">
                            Narrator Voice
                          </span>
                          <div className="space-y-0.5">
                            {GEMINI_VOICES.map((v) => {
                              const isSelected = selectedGemini === v.id;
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
                                  className={`w-full flex items-center justify-between px-3 py-1.5 rounded-[12px] text-xs font-body font-semibold cursor-pointer ${
                                    isSelected
                                      ? 'bg-[#FFE600] text-[#111111]'
                                      : 'hover:bg-[#FFF6A8] text-[#111111]'
                                  }`}
                                >
                                  <span>{v.label}</span>
                                  {isSelected && <Check className="w-3.5 h-3.5 shrink-0" />}
                                </button>
                              );
                            })}
                          </div>
                        </div>

                        {(usingDeviceVoice || settings.ttsProvider === 'browser') &&
                          rankedBrowserVoices.length > 0 && (
                            <div className="pt-2 border-t border-[#F2F2EE] space-y-1">
                              <span className="font-label text-[11px] block px-1 text-[#111111]">
                                Device Voice
                              </span>
                              <select
                                aria-label="Select free device voice"
                                value={settings.deviceVoice || 'auto'}
                                onChange={(e) => handleDeviceVoiceChange(e.target.value)}
                                className="w-full px-2.5 py-1.5 bg-[#FFF6A8] border-2 border-[#111111] rounded-full font-body text-xs text-[#111111]"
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

                        <div className="pt-2 border-t border-[#F2F2EE] flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => void handlePreviewVoice()}
                            disabled={previewingVoice}
                            className="cr-btn-primary !min-h-[36px] !px-3 w-full text-xs disabled:opacity-60"
                          >
                            {previewingVoice ? 'Speaking...' : 'Preview voice'}
                          </button>
                        </div>

                        {previewSourceNotice && (
                          <p className="font-body text-[11px] text-[#111111] bg-[#FFF6A8] px-2.5 py-1.5 rounded-[10px] border border-[#111111] break-words">
                            {previewSourceNotice}
                          </p>
                        )}
                      </div>
                    )}
                  </div>
                </div>

                <button
                  type="button"
                  onClick={handleRepeat}
                  title="Repeat sentence"
                  aria-label="Repeat sentence"
                  className="w-9 h-9 inline-flex items-center justify-center rounded-full border-2 border-[#111111] bg-[#FFFFFF] hover:bg-[#FFF6A8] shrink-0 cursor-pointer"
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                </button>
              </div>
            );
          })()}

          {/* Optional Voice Feedback */}
          {(interimTranscript || lastCommandLabel) && (
            <div className="pt-2 border-t border-[#F2F2EE] flex items-center justify-between gap-2 text-xs">
              <span className="font-body text-xs text-[#111111] truncate">
                {interimTranscript ? `Hearing: "${interimTranscript}"` : lastCommandLabel}
              </span>
            </div>
          )}
        </div>

        {/* Clean 4-Tab Content Switcher */}
        <div className="grid grid-cols-4 gap-1.5">
          {(
            [
              { id: 'paragraphs', label: 'Read' },
              { id: 'expound', label: 'Expound' },
              { id: 'quiz', label: 'Quiz' },
              { id: 'notes', label: `Notes (${notes.length})` },
            ] as const
          ).map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setActiveView(tab.id)}
              className={`px-2 py-2 rounded-full border-2 border-[#111111] font-label text-[11px] text-center whitespace-nowrap truncate cursor-pointer ${
                activeView === tab.id ? 'bg-[#FFE600]' : 'bg-[#FFFFFF] hover:bg-[#FFF6A8]'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>

        {/* Below-Card Section */}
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
              } else {
                bridge.openExternalUrl(url);
              }
            }}
            onExpoundCurrent={() => void triggerExpound()}
            onFindMoreArticles={() => void triggerFindArticles()}
            onSummarizeArticles={() => void triggerSummarizeArticles()}
          />
        )}

        {activeView === 'paragraphs' && (
          <div className="space-y-3">
            {unfinishedCourses.length > 0 && (
              <div className="cr-card-soft p-3.5 space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-label text-[#111111]">Unfinished courses</span>
                  <span className="font-body text-xs text-[#111111]">
                    Ready to resume hands-free
                  </span>
                </div>
                <ul className="space-y-1.5">
                  {unfinishedCourses.slice(0, 3).map((course) => {
                    const isCurrent = source?.id === course.id;
                    const canResumeDirect = isCurrent || Boolean(course.url);
                    return (
                      <li
                        key={course.id}
                        className="flex items-center justify-between gap-2 px-3 py-2 rounded-[14px] border-2 border-[#111111] bg-[#FFFFFF]"
                      >
                        <div className="min-w-0 flex-1">
                          <div className="font-body text-xs font-semibold text-[#111111] truncate">
                            {course.title}
                          </div>
                          <div className="font-body text-[11px] text-[#111111] tabular-nums">
                            Paragraph {course.currentParagraph} of {course.totalParagraphs}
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
                            className="font-label text-[11px] px-3 py-1 rounded-full border-2 border-[#111111] bg-[#FFE600] hover:bg-[#FFF6A8] cursor-pointer shrink-0"
                          >
                            Resume #{course.currentParagraph}
                          </button>
                        ) : (
                          <button
                            type="button"
                            onClick={() => fileInputRef.current?.click()}
                            className="font-label text-[11px] px-3 py-1 rounded-full border-2 border-[#111111] bg-[#FFFFFF] hover:bg-[#FFF6A8] cursor-pointer shrink-0"
                          >
                            Re-open file
                          </button>
                        )}
                      </li>
                    );
                  })}
                </ul>
              </div>
            )}
            {/* Compact Paragraphs Header + On-Demand Section Search */}
            <div className="space-y-2">
              <div className="flex items-center justify-between gap-2 px-1">
                <span className="font-label text-[#111111]">
                  Paragraphs ({totalParagraphs})
                </span>
                <button
                  type="button"
                  onClick={() => setShowSectionSearch((v) => !v)}
                  aria-expanded={showSectionSearch}
                  className={`font-label text-[11px] px-2.5 py-1 rounded-full border-2 border-[#111111] inline-flex items-center gap-1 cursor-pointer ${
                    showSectionSearch ? 'bg-[#FFE600]' : 'bg-[#FFFFFF] hover:bg-[#FFF6A8]'
                  }`}
                >
                  <Search className="w-3 h-3 shrink-0" />
                  <span>Jump to topic</span>
                </button>
              </div>

              {showSectionSearch && (
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    void handleSmartPlay(startQuery);
                  }}
                  className="flex items-center gap-2"
                >
                  <input
                    type="text"
                    value={startQuery}
                    onChange={(e) => setStartQuery(e.target.value)}
                    placeholder="Start from section about..."
                    className="flex-1 min-w-0 min-h-[44px] px-4 bg-[#FFFFFF] border-2 border-[#111111] rounded-full font-body text-sm text-[#111111] focus:outline-none focus:bg-[#FFF6A8]"
                  />
                  <button type="submit" className="cr-btn-secondary !min-h-[44px] !px-4">
                    Go
                  </button>
                </form>
              )}
            </div>

            {!source || source.paragraphs.length === 0 ? (
              <div className="cr-card p-5 text-center space-y-2">
                <FileText className="w-6 h-6 mx-auto text-[#111111]" />
                <p className="font-body text-[#111111]">
                  Use the + Source dropdown at the top to load a page, URL, or PDF/EPUB.
                </p>
              </div>
            ) : (
              <ul className="space-y-2">
                {source.paragraphs.map((para) => {
                  const isActive = para.index === currentParaIndex;
                  const summaryKey = `${source.id}::${para.id}::${para.index}`;
                  const summaryText = paragraphSummaries[summaryKey];
                  const isSummaryExpanded = Boolean(expandedSummaries[summaryKey]);
                  const isSummarizing = Boolean(summarizingParagraphs[summaryKey]);
                  const summaryErr = summaryErrors[summaryKey];

                  return (
                    <li
                      key={para.id}
                      ref={(el) => {
                        paragraphItemRefs.current[para.index] = el;
                      }}
                      onClick={() => void startReadingFrom(para.index, 0)}
                      className={`p-4 rounded-[24px] border-2 border-[#111111] cursor-pointer transition-colors ${
                        isActive ? 'bg-[#FFF6A8]' : 'bg-[#FFFFFF] hover:bg-[#FFF6A8]/50'
                      }`}
                    >
                      <div className="flex items-start gap-3">
                        <span
                          className={`font-heading font-bold text-sm tabular-nums px-2.5 py-0.5 rounded-full border-2 border-[#111111] shrink-0 ${
                            isActive ? 'bg-[#FFE600]' : 'bg-[#FFFFFF]'
                          }`}
                        >
                          {para.index}
                        </span>
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center justify-between gap-2 mb-1">
                            <div className="font-label text-[#111111] truncate">
                              {para.kind.replace('-', ' ')}
                              {para.pageNumber ? ` · Page ${para.pageNumber}` : ''}
                            </div>
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                void handleToggleParagraphSummary(para);
                              }}
                              disabled={isSummarizing}
                              title={summaryText || 'Generate a one-sentence Gemini summary'}
                              aria-expanded={isSummaryExpanded}
                              className={`font-label text-[11px] px-2.5 py-1 rounded-full border-2 border-[#111111] inline-flex items-center gap-1 cursor-pointer shrink-0 disabled:opacity-60 ${
                                isSummaryExpanded && summaryText
                                  ? 'bg-[#FFE600]'
                                  : 'bg-[#FFFFFF] hover:bg-[#FFF6A8]'
                              }`}
                            >
                              <Sparkles className="w-3 h-3" />
                              {isSummarizing
                                ? 'Summarizing...'
                                : isSummaryExpanded && summaryText
                                  ? 'Hide summary'
                                  : summaryText
                                    ? 'Summary'
                                    : 'Summarize'}
                            </button>
                          </div>
                          <p className="font-body text-[#111111] line-clamp-3">
                            {para.rawText}
                          </p>
                          {(isSummaryExpanded || isSummarizing) && (
                            <div
                              onClick={(e) => e.stopPropagation()}
                              className={`mt-2.5 px-3 py-2 rounded-[14px] border-2 border-[#111111] font-body text-xs text-[#111111] cursor-default ${
                                isActive ? 'bg-[#FFFFFF]' : 'bg-[#FFF6A8]'
                              }`}
                            >
                              {isSummarizing ? (
                                <span className="font-semibold">Generating one-sentence summary...</span>
                              ) : summaryErr ? (
                                <span>{summaryErr}</span>
                              ) : summaryText ? (
                                <span>
                                  <strong>Summary:</strong> {summaryText}
                                </span>
                              ) : null}
                            </div>
                          )}
                        </div>
                      </div>
                    </li>
                  );
                })}
              </ul>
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
                bridge.openExternalUrl(note.sourceUrl);
              }
            }}
            onDeleteNote={(id) => {
              setNotes((prev) => {
                const next = prev.filter((n) => n.id !== id);
                void saveNotesList(next);
                return next;
              });
            }}
            onSaveCurrentNote={() => void handleSaveNote()}
          />
        )}

        {activeView === 'calendar' && (
          <div className="space-y-2.5">
            <div className="flex items-center justify-between px-1">
              <button
                type="button"
                onClick={() => setActiveView('paragraphs')}
                className="font-label text-xs inline-flex items-center gap-1 px-2.5 py-1 rounded-full border-2 border-[#111111] bg-[#FFFFFF] hover:bg-[#FFF6A8] cursor-pointer"
              >
                <ArrowLeft className="w-3.5 h-3.5" />
                <span>Back to reading</span>
              </button>
            </div>
            <StudyCalendar studyLog={studyLog} />
          </div>
        )}

        {/* Diagnostics Log Drawer (hidden unless opened from Tools dropdown) */}
        {showDiagnostics && (
          <div className="cr-card p-4 space-y-2.5">
            <div className="flex items-center justify-between gap-2 pb-2 border-b border-[#F2F2EE]">
              <div>
                <span className="font-label block text-[#111111]">
                  Diagnostics ({debugEntries.length})
                </span>
                <span className="font-body text-xs text-[#111111]">
                  Mic status, heard phrases, and Gemini calls
                </span>
              </div>
              <div className="flex items-center gap-1.5 shrink-0">
                <button
                  type="button"
                  onClick={clearDebugLog}
                  className="font-label px-2.5 py-1 rounded-full border-2 border-[#111111] bg-[#FFFFFF] hover:bg-[#FFF6A8] cursor-pointer"
                >
                  Clear
                </button>
                <button
                  type="button"
                  onClick={() => setShowDiagnostics(false)}
                  aria-label="Close diagnostics"
                  className="w-7 h-7 inline-flex items-center justify-center rounded-full border-2 border-[#111111] bg-[#FFFFFF] hover:bg-[#FFF6A8] cursor-pointer"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>

            {debugEntries.length === 0 ? (
              <p className="font-body text-xs text-[#111111]">
                No diagnostic events recorded yet.
              </p>
            ) : (
              <ul className="max-h-[260px] overflow-y-auto space-y-1.5 pr-1">
                {debugEntries.map((entry) => {
                  const rowBg =
                    entry.ok === false
                      ? 'bg-[#FFF6A8]'
                      : entry.ok === true && entry.category === 'command'
                        ? 'bg-[#FFE600]'
                        : 'bg-[#FFFFFF]';
                  return (
                    <li
                      key={entry.id}
                      className={`p-2 rounded-[12px] border-2 border-[#111111] text-xs font-body text-[#111111] break-words ${rowBg}`}
                    >
                      <span className="font-bold tabular-nums mr-1.5">
                        [{entry.timestamp}]
                      </span>
                      <span className="font-label uppercase mr-1.5 px-1.5 py-0.5 rounded-full border border-[#111111] bg-[#FFFFFF]">
                        {entry.category}
                      </span>
                      <span>{entry.message}</span>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
