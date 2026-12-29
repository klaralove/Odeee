import { BookOpen, Compass, Home, NotebookPen, Play } from 'lucide-react';
import type { CourseSource, UnfinishedCourseEntry } from '../core/types';

export type PrimaryTab = 'home' | 'explore' | 'library' | 'notebook';

interface BottomNavProps {
  activeTab: PrimaryTab | 'settings';
  onSelectTab: (tab: PrimaryTab) => void;
  activeSource: CourseSource | null;
  activeProgress?: UnfinishedCourseEntry | null;
  onResume: () => void;
}

export function BottomNav({
  activeTab,
  onSelectTab,
  activeSource,
  activeProgress,
  onResume,
}: BottomNavProps) {
  const resumeTitle = activeSource?.title || activeProgress?.title || null;
  const resumeMeta =
    activeProgress && activeProgress.totalParagraphs > 0
      ? `Section ${activeProgress.currentParagraph} of ${activeProgress.totalParagraphs}`
      : null;

  // Hide mini-player on Home (where Continue listening already lives) so there's zero duplication
  const showMiniResume = Boolean(resumeTitle) && activeTab !== 'home' && activeTab !== 'settings';

  return (
    <nav
      aria-label="Primary navigation"
      className="fixed bottom-0 left-0 right-0 z-40 bg-[color-mix(in_srgb,var(--cr-bg)_90%,transparent)] backdrop-blur-md border-t border-[var(--cr-hairline)]"
    >
      <div className="max-w-3xl mx-auto flex flex-col">
        {showMiniResume && (
          <button
            type="button"
            onClick={onResume}
            className="flex items-center justify-between gap-3 px-4 sm:px-6 py-2 border-b border-[var(--cr-hairline)] hover:bg-[var(--cr-wash)] transition-colors text-left cursor-pointer w-full"
          >
            <div className="flex items-center gap-2 min-w-0">
              <Play className="w-3.5 h-3.5 shrink-0 fill-current text-[var(--cr-ink)]" aria-hidden="true" />
              <span className="text-xs font-medium text-[var(--cr-ink)] truncate">
                {resumeTitle}
              </span>
              {resumeMeta && (
                <span className="text-xs text-[var(--cr-muted)] shrink-0 tabular-nums hidden sm:inline">
                  · {resumeMeta}
                </span>
              )}
            </div>
            <span className="text-xs font-medium text-[var(--cr-muted)] shrink-0">Resume</span>
          </button>
        )}

        <div className="grid grid-cols-4 h-14 items-center px-2">
          {(
            [
              { id: 'home', label: 'Home', Icon: Home },
              { id: 'explore', label: 'Explore', Icon: Compass },
              { id: 'library', label: 'Library', Icon: BookOpen },
              { id: 'notebook', label: 'Notebook', Icon: NotebookPen },
            ] as const
          ).map(({ id, label, Icon }) => {
            const isActive = activeTab === id;
            return (
              <button
                key={id}
                type="button"
                onClick={() => onSelectTab(id)}
                className={`flex flex-col items-center justify-center gap-1 h-full cursor-pointer transition-colors ${
                  isActive
                    ? 'text-[var(--cr-ink)]'
                    : 'text-[var(--cr-muted)] hover:text-[var(--cr-ink)]'
                }`}
                aria-label={label}
                aria-current={isActive ? 'page' : undefined}
              >
                <Icon className="w-[18px] h-[18px] shrink-0" strokeWidth={isActive ? 2.2 : 1.75} />
                <span className={`text-[11px] leading-none ${isActive ? 'font-semibold' : 'font-normal'}`}>
                  {label}
                </span>
              </button>
            );
          })}
        </div>
      </div>
    </nav>
  );
}
