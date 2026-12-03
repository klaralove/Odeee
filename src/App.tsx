import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ErrorBoundary } from './components/ErrorBoundary';
import { ExtensionGuideModal } from './components/ExtensionGuideModal';
import { SampleCoursePage } from './components/SampleCoursePage';
import { SidePanelApp } from './components/SidePanelApp';
import { DomSandboxBridge } from './core/bridge';

function parseLessonHash(): number {
  if (typeof window === 'undefined') return 1;
  const match = window.location.hash.match(/#\/lesson\/(\d+)/);
  const num = match ? Number(match[1]) : 1;
  return num >= 1 && num <= 3 ? num : 1;
}

export default function App() {
  const [lessonId, setLessonId] = useState<number>(parseLessonHash);
  const [guideOpen, setGuideOpen] = useState(false);
  const [showVoiceHelp, setShowVoiceHelp] = useState(false);

  const courseRootRef = useRef<HTMLDivElement | null>(null);
  const scrollStageRef = useRef<HTMLDivElement | null>(null);

  const handleSelectLesson = useCallback((id: number) => {
    setLessonId(id);
    window.location.hash = `#/lesson/${id}`;
  }, []);

  useEffect(() => {
    const onHashChange = () => {
      setLessonId(parseLessonHash());
    };
    window.addEventListener('hashchange', onHashChange);
    return () => window.removeEventListener('hashchange', onHashChange);
  }, []);

  const bridge = useMemo(
    () =>
      new DomSandboxBridge({
        getRoot: () => courseRootRef.current,
        getScrollContainer: () => scrollStageRef.current,
        getCurrentUrl: () => window.location.href,
        getCurrentTitle: () => {
          const h1 = courseRootRef.current?.querySelector('h1')?.textContent?.trim();
          return h1 || 'AI Safety Fundamentals';
        },
      }),
    []
  );

  return (
    <ErrorBoundary>
      <div className="min-h-screen lg:h-screen flex flex-col bg-[#FFFFFF] text-[#111111] lg:overflow-hidden">
      {/* 3-Zone Top Bar */}
      <header className="flex items-center justify-between gap-8 px-6 py-3 bg-[#FFFFFF] border-b-2 border-[#111111] shrink-0">
        <a
          href="#/lesson/1"
          onClick={(e) => {
            e.preventDefault();
            handleSelectLesson(1);
          }}
          className="font-heading text-xl font-bold tracking-tight text-[#111111] whitespace-nowrap shrink-0"
        >
          Chidera-Odesigo
        </a>

        <nav className="hidden md:flex items-center gap-6">
          <button
            type="button"
            onClick={() => setShowVoiceHelp(false)}
            className={`font-label whitespace-nowrap shrink-0 cursor-pointer ${
              !showVoiceHelp ? 'underline decoration-2 underline-offset-4' : ''
            }`}
          >
            Course Workspace
          </button>
          <button
            type="button"
            onClick={() => setShowVoiceHelp((v) => !v)}
            className={`font-label whitespace-nowrap shrink-0 cursor-pointer ${
              showVoiceHelp ? 'underline decoration-2 underline-offset-4' : ''
            }`}
          >
            Voice Commands
          </button>
          <button
            type="button"
            onClick={() => setGuideOpen(true)}
            className="font-label whitespace-nowrap shrink-0 cursor-pointer"
          >
            Chrome Setup
          </button>
        </nav>

        <div className="flex items-center gap-3 shrink-0">
          <button
            type="button"
            onClick={() => setGuideOpen(true)}
            className="cr-btn-primary"
          >
            Extension Guide
          </button>
        </div>
      </header>

      {/* Two-Zone Layout: Interactive Course Stage + 400px Side Panel */}
      <div className="flex-1 min-h-0 grid grid-cols-1 lg:grid-cols-[1fr_400px]">
        <main ref={scrollStageRef} className="overflow-y-auto p-5 md:p-8 space-y-6 bg-[#FFFFFF]">
          {showVoiceHelp && (
            <section className="cr-card-soft p-5 space-y-3">
              <div className="flex items-center justify-between pb-2 border-b border-[#111111]/15">
                <h2 className="font-heading text-lg font-bold text-[#111111]">
                  Supported Voice Commands
                </h2>
                <button
                  type="button"
                  onClick={() => setShowVoiceHelp(false)}
                  className="font-label underline cursor-pointer"
                >
                  Dismiss
                </button>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-x-6 gap-y-2 text-sm font-body text-[#111111]">
                <div>
                  <strong>"stop" / "pause"</strong> — Pause reading immediately
                </div>
                <div>
                  <strong>"continue" / "resume"</strong> — Resume from paused sentence
                </div>
                <div>
                  <strong>"repeat" / "go back"</strong> — Replay current or previous sentence
                </div>
                <div>
                  <strong>"next / previous paragraph"</strong> — Step across paragraphs
                </div>
                <div>
                  <strong>"go to paragraph 5"</strong> — Jump directly to paragraph number
                </div>
                <div>
                  <strong>"pause at paragraph 8"</strong> — Stop after paragraph 8
                </div>
                <div>
                  <strong>"expound" / "explain that"</strong> — Simple spoken explanation
                </div>
                <div>
                  <strong>"go deeper" / "related articles"</strong> — Fetch extra web articles
                </div>
                <div>
                  <strong>"summarize articles" / "open article 1"</strong> — Summarize or open only when asked
                </div>
                <div>
                  <strong>"quiz me" / "note this"</strong> — 3 spoken questions or save note
                </div>
                <div>
                  <strong>"speak faster" / "speak slower"</strong> — Adjust reading speed step-by-step
                </div>
              </div>
            </section>
          )}

          <div ref={courseRootRef}>
            <SampleCoursePage lessonId={lessonId} onSelectLesson={handleSelectLesson} />
          </div>
        </main>

        <aside className="min-h-[600px] lg:min-h-0 lg:h-full overflow-hidden flex justify-center bg-[#FFFFFF]">
          <SidePanelApp bridge={bridge} isExtension={false} />
        </aside>
      </div>

      <ExtensionGuideModal open={guideOpen} onClose={() => setGuideOpen(false)} />
      </div>
    </ErrorBoundary>
  );
}
