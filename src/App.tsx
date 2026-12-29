import { useCallback, useEffect, useMemo, useState } from 'react';
import { ErrorBoundary } from './components/ErrorBoundary';
import { GlobalSearchModal } from './components/GlobalSearchModal';
import { HomeScreen } from './components/HomeScreen';
import { ExploreView } from './components/ExploreView';
import { LibraryView } from './components/LibraryView';
import { HistoryView, type NotebookTab } from './components/HistoryView';
import { ProfileView } from './components/ProfileView';
import { BottomNav, type PrimaryTab } from './components/BottomNav';
import { OdeeCompanionPane } from './components/OdeeCompanionPane';
import { SidePanelApp } from './components/SidePanelApp';
import { ToastProvider, useToast } from './components/ToastProvider';
import {
  clearCloudSyncState,
  scheduleChatThreadSync,
  syncAllFromCloud,
} from './core/cloudSync';
import {
  auth,
  onAuthStateChanged,
  signInWithGoogle,
  signOutUser,
  type User,
} from './core/firebase';
import { DEFAULT_WELCOME_SOURCE } from './core/readingSources';
import {
  createWelcomeGreeting,
  isSignInPromptMessage,
  loadChatThreadsSync,
  loadSourceContent,
  loadUnfinishedCourses,
  persistChatThreadsSync,
  type ChatThreadsMap,
} from './core/storage';
import type { AssistantMessage, CourseSource, UnfinishedCourseEntry } from './core/types';
import { Loader2, X } from 'lucide-react';

type AppRoute =
  | { view: 'home' }
  | { view: 'explore' }
  | { view: 'library' }
  | { view: 'notebook'; tab: NotebookTab }
  | { view: 'settings' }
  | { view: 'reader'; sourceId: string };

function parseLocationRoute(): AppRoute {
  if (typeof window === 'undefined') return { view: 'home' };
  const path = window.location.pathname;
  const params = new URLSearchParams(window.location.search);

  if (path === '/explore') return { view: 'explore' };
  if (path === '/library') return { view: 'library' };
  if (path === '/notebook' || path === '/history') {
    const rawTab = params.get('tab');
    const tab: NotebookTab =
      rawTab === 'chats' || rawTab === 'activity' ? rawTab : 'notes';
    return { view: 'notebook', tab };
  }
  if (path === '/settings' || path === '/profile') return { view: 'settings' };
  if (path.startsWith('/read/')) {
    const id = decodeURIComponent(path.slice('/read/'.length));
    if (id) return { view: 'reader', sourceId: id };
  }
  return { view: 'home' };
}

function buildRoutePath(route: AppRoute): string {
  switch (route.view) {
    case 'explore':
      return '/explore';
    case 'library':
      return '/library';
    case 'notebook':
      return route.tab === 'notes' ? '/notebook' : `/notebook?tab=${route.tab}`;
    case 'settings':
      return '/settings';
    case 'reader':
      return `/read/${encodeURIComponent(route.sourceId)}`;
    default:
      return '/';
  }
}

function AppContent() {
  const { showToast } = useToast();
  const [authUser, setAuthUser] = useState<User | null>(null);
  const [route, setRoute] = useState<AppRoute>(() => parseLocationRoute());
  const [lastPrimaryTab, setLastPrimaryTab] = useState<PrimaryTab>('home');
  const [activeSource, setActiveSource] = useState<CourseSource | null>(null);
  const [activeParagraphIndex, setActiveParagraphIndex] = useState<number>(1);
  const [liveParagraphIndex, setLiveParagraphIndex] = useState<number>(1);
  const [autoPlayOnOpen, setAutoPlayOnOpen] = useState<boolean>(false);
  const [unfinishedList, setUnfinishedList] = useState<UnfinishedCourseEntry[]>([]);
  const [searchOpen, setSearchOpen] = useState(false);
  const [assistantOpen, setAssistantOpen] = useState<boolean>(false);

  // Scoped per-book & per-session chat threads
  const [chatThreads, setChatThreads] = useState<ChatThreadsMap>(() => loadChatThreadsSync());
  const [activeHomeChatId, setActiveHomeChatId] = useState<string>(() => `chat-${Date.now()}`);

  // Quick Sign In Dialog State
  const [showAuthModal, setShowAuthModal] = useState(false);
  const [authBusy, setAuthBusy] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);

  const navigate = useCallback((next: AppRoute, replace = false) => {
    setRoute(next);
    if (
      next.view === 'home' ||
      next.view === 'explore' ||
      next.view === 'library' ||
      next.view === 'notebook'
    ) {
      setLastPrimaryTab(next.view);
    }
    if (typeof window !== 'undefined') {
      const targetPath = buildRoutePath(next);
      if (window.location.pathname + window.location.search !== targetPath) {
        if (replace) {
          window.history.replaceState(null, '', targetPath);
        } else {
          window.history.pushState(null, '', targetPath);
        }
      }
    }
  }, []);

  useEffect(() => {
    const onPopState = () => {
      const parsed = parseLocationRoute();
      setRoute(parsed);
      if (
        parsed.view === 'home' ||
        parsed.view === 'explore' ||
        parsed.view === 'library' ||
        parsed.view === 'notebook'
      ) {
        setLastPrimaryTab(parsed.view);
      }
    };
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, []);

  // Global Cmd/Ctrl+K search shortcut
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setSearchOpen((v) => !v);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  // Escape closes auth modal
  useEffect(() => {
    if (!showAuthModal) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setShowAuthModal(false);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [showAuthModal]);

  useEffect(() => {
    const unsub = onAuthStateChanged(auth, (user) => {
      setAuthUser(user);
      if (user) {
        setChatThreads((prev) => {
          let changed = false;
          const next: ChatThreadsMap = {};
          for (const [tid, msgs] of Object.entries(prev)) {
            const clean = msgs.filter((m) => !isSignInPromptMessage(m));
            if (clean.length !== msgs.length) changed = true;
            if (clean.length > 0) next[tid] = clean;
          }
          return changed ? next : prev;
        });
        void syncAllFromCloud(user)
          .then((res) => {
            if (res.threadsUpdated) {
              setChatThreads(res.threads);
            }
            void loadUnfinishedCourses().then(setUnfinishedList);
          })
          .catch(() => {
            showToast({
              message: 'Could not sync your cloud data right now.',
              variant: 'error',
            });
          });
      }
    });
    return unsub;
  }, [showToast]);

  useEffect(() => {
    void loadUnfinishedCourses().then(setUnfinishedList);
  }, [route.view, activeSource?.id]);

  // Ensure speech stops immediately whenever navigating away from the reader
  useEffect(() => {
    if (route.view === 'reader') return;
    setAutoPlayOnOpen(false);
    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      try {
        window.speechSynthesis.cancel();
      } catch {
        // ignore
      }
    }
  }, [route.view]);

  // Restore book from URL when landing directly on /read/:id or refreshing
  useEffect(() => {
    if (route.view !== 'reader') return;
    if (activeSource?.id === route.sourceId) return;
    let active = true;
    void (async () => {
      if (route.sourceId === DEFAULT_WELCOME_SOURCE.id) {
        if (active) setActiveSource(DEFAULT_WELCOME_SOURCE);
        return;
      }
      const cached = await loadSourceContent(route.sourceId);
      if (!active) return;
      if (cached && cached.paragraphs.length > 0) {
        setActiveSource(cached);
      } else {
        navigate({ view: 'library' }, true);
      }
    })();
    return () => {
      active = false;
    };
  }, [route, activeSource?.id, navigate]);

  useEffect(() => {
    persistChatThreadsSync(chatThreads);
  }, [chatThreads]);

  const currentThreadId =
    route.view === 'reader' && activeSource
      ? activeSource.id
      : activeSource?.id || activeHomeChatId;

  const activeThreadMessages = useMemo<AssistantMessage[]>(() => {
    const existing = chatThreads[currentThreadId];
    if (existing && existing.length > 0) return existing;
    if (route.view === 'home' && !activeSource) return [];
    if (currentThreadId === 'general') return [createWelcomeGreeting()];
    return [
      {
        id: `welcome-${currentThreadId}`,
        sender: 'assistant',
        text: `This thread stays linked to "${activeSource?.title || 'this read'}". Tap "Ask Odee" below, "Explain this" on any section, or ask a question right here.`,
        timestamp: Date.now(),
        sourceId: currentThreadId,
      },
    ];
  }, [chatThreads, currentThreadId, activeSource, route.view]);

  const recentChats = useMemo(() => {
    return Object.entries(chatThreads)
      .map(([id, msgs]) => {
        const realMsgs = msgs.filter((m) => m.id !== 'msg-welcome' && !m.id.startsWith('welcome-'));
        if (realMsgs.length === 0) return null;
        const firstUser = realMsgs.find((m) => m.sender === 'user');
        const firstSource = realMsgs.find((m) => m.source?.title)?.source;
        const title =
          firstUser?.text?.trim().slice(0, 60) ||
          firstSource?.title ||
          'Chat with Odee';
        const lastTs = realMsgs[realMsgs.length - 1]?.timestamp || 0;
        return {
          id,
          title,
          updatedAt: lastTs,
          sourceId: firstSource?.id || (id !== 'general' && !id.startsWith('chat-') ? id : undefined),
        };
      })
      .filter((item): item is NonNullable<typeof item> => Boolean(item))
      .sort((a, b) => b.updatedAt - a.updatedAt);
  }, [chatThreads]);

  const addMessageToThread = useCallback(
    (threadId: string, msg: AssistantMessage) => {
      setChatThreads((prev) => {
        const current = prev[threadId] ?? [];
        const nextThread = [
          ...current,
          {
            ...msg,
            sourceId:
              msg.sourceId ??
              (threadId === 'general' || threadId.startsWith('chat-') ? undefined : threadId),
          },
        ];
        scheduleChatThreadSync(threadId, nextThread);
        return {
          ...prev,
          [threadId]: nextThread,
        };
      });
    },
    []
  );

  const handleAddMessage = useCallback(
    (msg: AssistantMessage) => {
      addMessageToThread(currentThreadId, msg);
    },
    [addMessageToThread, currentThreadId]
  );

  const handleClearChat = useCallback(() => {
    setChatThreads((prev) => {
      const next = { ...prev };
      if (currentThreadId === 'general') {
        const fresh = [createWelcomeGreeting()];
        next.general = fresh;
        scheduleChatThreadSync('general', fresh);
      } else {
        delete next[currentThreadId];
      }
      return next;
    });
  }, [currentThreadId]);

  const handleNewHomeChat = useCallback(() => {
    setActiveSource(null);
    setActiveHomeChatId(`chat-${Date.now()}`);
  }, []);

  const handleSelectRecentChat = useCallback(
    (chatId: string) => {
      const msgs = chatThreads[chatId] || [];
      const linkedSource = msgs.find((m) => m.source?.paragraphs?.length)?.source || null;
      if (linkedSource) {
        setActiveSource(linkedSource);
      } else if (chatId === 'general' || chatId.startsWith('chat-')) {
        setActiveSource(null);
        setActiveHomeChatId(chatId);
      } else {
        setActiveSource(null);
        setActiveHomeChatId(chatId);
        void loadSourceContent(chatId).then((src) => {
          if (src) setActiveSource(src);
        });
      }
      navigate({ view: 'home' });
    },
    [chatThreads, navigate]
  );

  const handleDeleteRecentChat = useCallback(
    (chatId: string) => {
      setChatThreads((prev) => {
        const next = { ...prev };
        delete next[chatId];
        return next;
      });
      if (chatId === activeHomeChatId) {
        setActiveHomeChatId(`chat-${Date.now()}`);
      }
      if (activeSource?.id === chatId) {
        setActiveSource(null);
      }
    },
    [activeHomeChatId, activeSource?.id]
  );

  const handleSignIn = async () => {
    setAuthBusy(true);
    setAuthError(null);
    try {
      const user = await signInWithGoogle();
      if (user) {
        setShowAuthModal(false);
        showToast({
          message: `Signed in as ${user.displayName || user.email || 'Google user'}`,
          variant: 'success',
        });
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Could not sign in with Google.';
      setAuthError(msg);
      showToast({ message: msg, variant: 'error' });
    } finally {
      setAuthBusy(false);
    }
  };

  const handleSignOut = async () => {
    clearCloudSyncState();
    await signOutUser().catch(() => undefined);
    setAuthUser(null);
    showToast({ message: 'Signed out. Reading as guest.', variant: 'info' });
  };

  const handleOpenReader = useCallback(
    (source: CourseSource, startParagraphIndex = 1, autoPlay = false) => {
      setActiveSource(source);
      setActiveParagraphIndex(startParagraphIndex);
      setLiveParagraphIndex(startParagraphIndex);
      setAutoPlayOnOpen(autoPlay);
      navigate({ view: 'reader', sourceId: source.id });
    },
    [navigate]
  );

  const handleResumeFromBar = useCallback(() => {
    if (activeSource) {
      handleOpenReader(activeSource, liveParagraphIndex || 1, false);
      return;
    }
    const latest = unfinishedList[0];
    if (!latest) return;
    void (async () => {
      const cached = await loadSourceContent(latest.id);
      if (cached && cached.paragraphs.length > 0) {
        handleOpenReader(cached, latest.currentParagraph, false);
      } else if (latest.id === DEFAULT_WELCOME_SOURCE.id) {
        handleOpenReader(DEFAULT_WELCOME_SOURCE, latest.currentParagraph, false);
      } else {
        navigate({ view: 'library' });
      }
    })();
  }, [activeSource, liveParagraphIndex, unfinishedList, handleOpenReader, navigate]);

  const handleExplainIntoCompanion = useCallback(
    (payload: {
      sourceId: string;
      paragraphIndex: number;
      question?: string;
      answer: string;
      articles?: AssistantMessage['articles'];
      grounded?: boolean;
    }) => {
      if (payload.question) {
        addMessageToThread(payload.sourceId, {
          id: `usr-exp-${Date.now()}`,
          sender: 'user',
          text: payload.question,
          timestamp: Date.now(),
          sourceId: payload.sourceId,
          paragraphIndex: payload.paragraphIndex,
        });
      }
      addMessageToThread(payload.sourceId, {
        id: `ast-exp-${Date.now() + 1}`,
        sender: 'assistant',
        text: payload.answer,
        timestamp: Date.now(),
        sourceId: payload.sourceId,
        paragraphIndex: payload.paragraphIndex,
        articles: payload.articles,
        grounded: payload.grounded,
      });
      setAssistantOpen(true);
    },
    [addMessageToThread]
  );

  const activeProgress = useMemo(() => {
    if (activeSource) {
      return unfinishedList.find((u) => u.id === activeSource.id) || null;
    }
    return unfinishedList[0] || null;
  }, [activeSource, unfinishedList]);

  const personalSignals = useMemo<string[]>(() => {
    const signals: string[] = [];
    for (const item of unfinishedList) {
      if (item.id !== DEFAULT_WELCOME_SOURCE.id && item.title?.trim()) {
        signals.push(item.title.trim().slice(0, 120));
      }
      if (signals.length >= 4) break;
    }
    const recentUserTexts = Object.values(chatThreads)
      .flat()
      .filter((m) => m.sender === 'user' && m.text.trim().length > 2)
      .sort((a, b) => b.timestamp - a.timestamp)
      .slice(0, 6)
      .map((m) => m.text.trim().slice(0, 160));
    signals.push(...recentUserTexts);
    return signals.slice(0, 10);
  }, [unfinishedList, chatThreads]);

  const navTabValue: PrimaryTab | 'settings' =
    route.view === 'explore'
      ? 'explore'
      : route.view === 'library'
        ? 'library'
        : route.view === 'notebook'
          ? 'notebook'
          : route.view === 'settings'
            ? 'settings'
            : 'home';

  return (
    <ErrorBoundary>
      <a href="#main-content" className="cr-skip-link">
        Skip to content
      </a>
      <div className="min-h-screen flex flex-col bg-[var(--cr-bg)] text-[var(--cr-ink)]">
        {/* Co-Present Reading Workspace + Slide-Over Odee Companion */}
        {route.view === 'reader' ? (
          <div id="main-content" className="flex-1 flex h-screen overflow-hidden bg-[var(--cr-bg)] relative">
            {/* Primary Focused Reader Pane */}
            <div className="flex-1 min-w-0 h-full overflow-hidden">
              <SidePanelApp
                isExtension={false}
                initialSource={activeSource}
                initialParagraphIndex={activeParagraphIndex}
                autoPlayOnMount={autoPlayOnOpen}
                onBackToHome={() =>
                  navigate(
                    lastPrimaryTab === 'notebook'
                      ? { view: 'notebook', tab: 'notes' }
                      : { view: lastPrimaryTab }
                  )
                }
                onOpenSettings={() => navigate({ view: 'settings' })}
                onOpenSearch={() => setSearchOpen(true)}
                onOpenNotebook={(tab = 'activity') => navigate({ view: 'notebook', tab })}
                onExplainIntoChat={handleExplainIntoCompanion}
                onSourceLoaded={(s) => setActiveSource(s)}
                onActiveParagraphChange={(idx) => {
                  if (idx && idx > 0) setLiveParagraphIndex(idx);
                }}
                assistantOpen={assistantOpen}
                onToggleAssistant={() => setAssistantOpen((v) => !v)}
              />
            </div>

            {/* Desktop Split-Pane Companion (>= 1024px) */}
            {assistantOpen && (
              <div className="hidden lg:flex w-[360px] xl:w-[400px] shrink-0 h-full border-l border-[var(--cr-hairline)] flex-col bg-[var(--cr-surface)]">
                <OdeeCompanionPane
                  messages={activeThreadMessages}
                  onAddMessage={handleAddMessage}
                  onClearChat={handleClearChat}
                  activeSource={activeSource}
                  currentParagraphIndex={liveParagraphIndex}
                  onJumpToParagraph={(idx) => setActiveParagraphIndex(idx)}
                  onClose={() => setAssistantOpen(false)}
                  onSignInRequest={() => setShowAuthModal(true)}
                />
              </div>
            )}

            {/* Mobile / Tablet Slide-Over Companion Drawer (< 1024px) */}
            {assistantOpen && (
              <div className="lg:hidden fixed inset-0 z-50 bg-black/35 backdrop-blur-xs flex justify-end">
                <div className="w-full max-w-md h-full bg-[var(--cr-surface)] border-l border-[var(--cr-hairline)] shadow-2xl flex flex-col">
                  <OdeeCompanionPane
                    messages={activeThreadMessages}
                    onAddMessage={handleAddMessage}
                    onClearChat={handleClearChat}
                    activeSource={activeSource}
                    currentParagraphIndex={liveParagraphIndex}
                    onJumpToParagraph={(idx) => {
                      setActiveParagraphIndex(idx);
                      setAssistantOpen(false);
                    }}
                    onClose={() => setAssistantOpen(false)}
                    onSignInRequest={() => setShowAuthModal(true)}
                  />
                </div>
              </div>
            )}
          </div>
        ) : (
          /* Main App Shell with 3 Primary Destinations + Unified Settings Route */
          <div className="flex-1 flex flex-col">
            {route.view === 'home' && (
              <HomeScreen
                authUser={authUser}
                messages={activeThreadMessages}
                onAddMessage={handleAddMessage}
                onClearChat={handleNewHomeChat}
                recentChats={recentChats}
                activeChatId={currentThreadId}
                onSelectChat={handleSelectRecentChat}
                onDeleteChat={handleDeleteRecentChat}
                activeSource={activeSource}
                onSelectSource={setActiveSource}
                onOpenReader={handleOpenReader}
                onSelectTab={(tab) => {
                  if (tab === 'library') navigate({ view: 'library' });
                  else if (tab === 'history') navigate({ view: 'notebook', tab: 'notes' });
                  else if (tab === 'profile') navigate({ view: 'settings' });
                  else navigate({ view: 'home' });
                }}
                onOpenSearch={() => setSearchOpen(true)}
                onSignInRequest={() => setShowAuthModal(true)}
              />
            )}

            {route.view === 'explore' && (
              <ExploreView
                personalSignals={personalSignals}
                onOpenReader={handleOpenReader}
                onOpenSettings={() => navigate({ view: 'settings' })}
              />
            )}

            {route.view === 'library' && (
              <LibraryView
                onOpenReader={(src, idx) => handleOpenReader(src, idx, false)}
                onOpenSearch={() => setSearchOpen(true)}
                onOpenSettings={() => navigate({ view: 'settings' })}
              />
            )}

            {route.view === 'notebook' && (
              <HistoryView
                initialTab={route.tab}
                onTabChange={(tab) => navigate({ view: 'notebook', tab }, true)}
                onOpenReader={(src, idx) => handleOpenReader(src, idx, false)}
                onOpenGeneralChat={() => {
                  setActiveSource(null);
                  navigate({ view: 'home' });
                }}
                onOpenSearch={() => setSearchOpen(true)}
                onOpenSettings={() => navigate({ view: 'settings' })}
              />
            )}

            {route.view === 'settings' && (
              <ProfileView
                authUser={authUser}
                onSignIn={() => setShowAuthModal(true)}
                onSignOut={handleSignOut}
                onBackToHome={() =>
                  navigate(
                    lastPrimaryTab === 'notebook'
                      ? { view: 'notebook', tab: 'notes' }
                      : { view: lastPrimaryTab }
                  )
                }
              />
            )}

            <BottomNav
              activeTab={navTabValue}
              onSelectTab={(tab) => {
                if (tab === 'notebook') {
                  navigate({ view: 'notebook', tab: 'notes' });
                } else {
                  navigate({ view: tab });
                }
                window.scrollTo({ top: 0, behavior: 'smooth' });
              }}
              activeSource={activeSource}
              activeProgress={activeProgress}
              onResume={handleResumeFromBar}
            />
          </div>
        )}

        {/* Global Search Modal (Cmd/Ctrl+K) */}
        <GlobalSearchModal
          open={searchOpen}
          onClose={() => setSearchOpen(false)}
          onOpenReader={(src, idx) => handleOpenReader(src, idx, false)}
          onOpenNotebook={(tab) => navigate({ view: 'notebook', tab })}
          onJumpToGeneralChat={() => {
            setActiveSource(null);
            navigate({ view: 'home' });
          }}
        />

        {/* Quick Sign In Modal */}
        {showAuthModal && (
          <div
            className="fixed inset-0 z-50 bg-black/35 backdrop-blur-xs flex items-center justify-center p-4"
            onClick={() => setShowAuthModal(false)}
          >
            <div
              role="dialog"
              aria-modal="true"
              aria-label="Sign in to Odee"
              onClick={(e) => e.stopPropagation()}
              className="cr-modal w-full max-w-sm p-6 space-y-5"
            >
              <div className="flex items-start justify-between gap-3">
                <div className="space-y-1">
                  <h3 className="font-heading text-lg font-semibold text-[var(--cr-ink)]">
                    Sign in to Odee
                  </h3>
                  <p className="font-body text-sm text-[var(--cr-ink-secondary)] leading-relaxed">
                    Sync your library, listening progress, and notes across devices. You can keep listening as a guest anytime.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setShowAuthModal(false)}
                  className="p-1.5 rounded-full hover:bg-[var(--cr-wash)] text-[var(--cr-muted)] hover:text-[var(--cr-ink)] cursor-pointer shrink-0 transition-colors"
                  aria-label="Close sign in"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              {authError && (
                <p className="font-body text-xs text-[var(--cr-ink)] bg-[var(--cr-wash)] p-3 rounded-xl border border-[var(--cr-hairline-strong)]">
                  {authError}
                </p>
              )}

              <div className="space-y-2">
                <button
                  type="button"
                  onClick={() => void handleSignIn()}
                  disabled={authBusy}
                  className="cr-btn-primary w-full justify-center"
                >
                  {authBusy ? (
                    <>
                      <Loader2 className="w-4 h-4 animate-spin" />
                      <span>Signing in...</span>
                    </>
                  ) : (
                    <span>Continue with Google</span>
                  )}
                </button>

                <button
                  type="button"
                  onClick={() => setShowAuthModal(false)}
                  className="cr-btn-secondary w-full justify-center border-transparent bg-transparent hover:bg-[var(--cr-wash)]"
                >
                  Continue as guest
                </button>
              </div>
            </div>
          </div>
        )}
      </div>
    </ErrorBoundary>
  );
}

export default function App() {
  return (
    <ToastProvider>
      <AppContent />
    </ToastProvider>
  );
}

