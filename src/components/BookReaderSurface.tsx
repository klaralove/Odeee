import { useEffect, useMemo, useRef, useState } from 'react';
import {
  BookmarkPlus,
  ChevronLeft,
  ChevronRight,
  History,
  List,
  Search,
  Sparkles,
  X,
} from 'lucide-react';
import { splitIntoSentences } from '../core/textCleaner';
import {
  buildChapters,
  estimateMinutesRemaining,
  type ReaderAppearancePrefs,
  type ReaderFontSize,
  type ReaderLineHeight,
  type ReaderTheme,
} from '../core/readerPrefs';
import type { CourseParagraph, CourseSource, ReaderStatus } from '../core/types';

export interface ActiveWordPointer {
  paragraphIndex: number;
  spokenText: string;
  charIndex: number;
  charLength: number;
}

interface BookReaderSurfaceProps {
  source: CourseSource;
  currentParaIndex: number;
  status: ReaderStatus;
  activeWord: ActiveWordPointer | null;
  currentSentenceText: string;
  onStartFromParagraph: (paragraphIndex: number, sentenceIndex?: number) => void;
  onExplainParagraph: (paragraphIndex: number) => void;
  onSaveNoteForParagraph: (paragraphIndex: number) => void;
  showSearchBar: boolean;
  onToggleSearchBar: () => void;
  searchQuery: string;
  onSearchQueryChange: (q: string) => void;
  onSubmitSearch: (q: string) => void;
  savedParagraphIndices?: number[];
  playbackSpeed?: number;
  appearancePrefs?: ReaderAppearancePrefs;
  onUpdateAppearancePrefs?: (patch: Partial<ReaderAppearancePrefs>) => void;
  onQuickRecap?: () => void;
}

interface Token {
  text: string;
  isWord: boolean;
  wordIdx: number;
  normalized: string;
  sentenceIdx: number;
}

interface PageBucket {
  pageNumber: number;
  label: string;
  paragraphs: CourseParagraph[];
}

function normalizeWord(w: string): string {
  return w.toLowerCase().replace(/[^a-z0-9]/g, '');
}

/**
 * Tokenize a paragraph into display tokens (words + whitespace)
 * along with sequential word index and estimated sentence index so
 * clicking any word jumps straight to its sentence.
 */
function tokenizeParagraph(rawText: string): {
  tokens: Token[];
  words: Array<{ wordIdx: number; normalized: string; sentenceIdx: number }>;
} {
  const sentences = splitIntoSentences(rawText);
  // Build sentence start character offsets inside rawText
  const sentenceStarts: number[] = [];
  let cursor = 0;
  for (const s of sentences) {
    const pos = rawText.indexOf(s, cursor);
    if (pos >= 0) {
      sentenceStarts.push(pos);
      cursor = pos + s.length;
    } else {
      sentenceStarts.push(cursor);
    }
  }

  const parts = rawText.split(/(\s+)/);
  const tokens: Token[] = [];
  const words: Array<{ wordIdx: number; normalized: string; sentenceIdx: number }> = [];
  let charPos = 0;
  let wordCounter = 0;

  for (const part of parts) {
    if (!part) continue;
    const isSpace = /^\s+$/.test(part);

    // Find which sentence this character offset belongs to
    let sentenceIdx = 0;
    for (let i = sentenceStarts.length - 1; i >= 0; i--) {
      if (charPos >= sentenceStarts[i]) {
        sentenceIdx = i;
        break;
      }
    }

    if (isSpace) {
      tokens.push({
        text: part,
        isWord: false,
        wordIdx: -1,
        normalized: '',
        sentenceIdx,
      });
    } else {
      const normalized = normalizeWord(part);
      const wIdx = wordCounter++;
      tokens.push({
        text: part,
        isWord: true,
        wordIdx: wIdx,
        normalized,
        sentenceIdx,
      });
      words.push({ wordIdx: wIdx, normalized, sentenceIdx });
    }
    charPos += part.length;
  }

  return { tokens, words };
}

/**
 * Map a spoken chunk + charIndex onto the displayed paragraph's word index.
 */
function resolveHighlightedWordIndex(
  paraWords: Array<{ wordIdx: number; normalized: string }>,
  spokenText: string,
  charIndex: number
): number | null {
  if (paraWords.length === 0 || !spokenText) return null;

  // Find which word inside spokenText contains charIndex
  const spokenMatches: Array<{ norm: string; start: number; end: number }> = [];
  const re = /\S+/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(spokenText)) !== null) {
    spokenMatches.push({
      norm: normalizeWord(m[0]),
      start: m.index,
      end: m.index + m[0].length,
    });
  }
  if (spokenMatches.length === 0) return null;

  let spokenWordIdx = 0;
  for (let i = 0; i < spokenMatches.length; i++) {
    if (charIndex >= spokenMatches[i].start) {
      spokenWordIdx = i;
    } else {
      break;
    }
  }

  const targetNorm = spokenMatches[spokenWordIdx]?.norm || '';
  if (!targetNorm) return Math.min(paraWords.length - 1, spokenWordIdx);

  // Anchor the start of spokenText inside paraWords using first 2 non-empty normalized words
  const anchorWords = spokenMatches.map((s) => s.norm).filter(Boolean).slice(0, 3);
  let anchorParaIdx = 0;

  if (anchorWords.length > 0) {
    for (let i = 0; i < paraWords.length; i++) {
      if (paraWords[i].normalized === anchorWords[0]) {
        const nextMatch =
          anchorWords.length === 1 ||
          (i + 1 < paraWords.length && paraWords[i + 1].normalized === anchorWords[1]) ||
          (i + 2 < paraWords.length && paraWords[i + 2].normalized === anchorWords[1]);
        if (nextMatch) {
          anchorParaIdx = i;
          break;
        }
      }
    }
  }

  // Search within a tight window around anchorParaIdx + spokenWordIdx for exact match
  const estimated = Math.min(paraWords.length - 1, anchorParaIdx + spokenWordIdx);
  if (paraWords[estimated]?.normalized === targetNorm) {
    return estimated;
  }

  for (let offset = 1; offset <= 5; offset++) {
    if (estimated + offset < paraWords.length && paraWords[estimated + offset].normalized === targetNorm) {
      return estimated + offset;
    }
    if (estimated - offset >= 0 && paraWords[estimated - offset].normalized === targetNorm) {
      return estimated - offset;
    }
  }

  return estimated;
}

/**
 * Group paragraphs cleanly into natural reading pages ("turning pages")
 * while keeping short articles (< 14 paragraphs) on a single calm page.
 */
function buildBookPages(paragraphs: CourseParagraph[]): PageBucket[] {
  if (paragraphs.length === 0) return [];
  if (paragraphs.length <= 13) {
    return [{ pageNumber: 1, label: 'Page 1', paragraphs }];
  }

  const hasPdfPages = paragraphs.some((p) => typeof p.pageNumber === 'number' && p.pageNumber > 0);
  if (hasPdfPages) {
    const pages: PageBucket[] = [];
    let currentBucket: CourseParagraph[] = [];
    let currentPdfPage = paragraphs[0].pageNumber || 1;

    for (const para of paragraphs) {
      const pNum = para.pageNumber || currentPdfPage;
      if (pNum !== currentPdfPage && currentBucket.length >= 4) {
        pages.push({
          pageNumber: pages.length + 1,
          label: `Page ${currentPdfPage}`,
          paragraphs: currentBucket,
        });
        currentBucket = [];
        currentPdfPage = pNum;
      }
      currentBucket.push(para);
    }
    if (currentBucket.length > 0) {
      pages.push({
        pageNumber: pages.length + 1,
        label: `Page ${currentPdfPage}`,
        paragraphs: currentBucket,
      });
    }
    if (pages.length > 1) return pages;
  }

  // Otherwise group ~10 paragraphs per page, breaking cleanly before headings when possible
  const pages: PageBucket[] = [];
  let bucket: CourseParagraph[] = [];
  for (const para of paragraphs) {
    const shouldBreakForHeading =
      para.kind === 'heading' && bucket.length >= 6;
    const reachedMax = bucket.length >= 11;
    if (shouldBreakForHeading || reachedMax) {
      pages.push({
        pageNumber: pages.length + 1,
        label: `Page ${pages.length + 1}`,
        paragraphs: bucket,
      });
      bucket = [];
    }
    bucket.push(para);
  }
  if (bucket.length > 0) {
    pages.push({
      pageNumber: pages.length + 1,
      label: `Page ${pages.length + 1}`,
      paragraphs: bucket,
    });
  }
  return pages;
}

export function BookReaderSurface({
  source,
  currentParaIndex,
  status,
  activeWord,
  currentSentenceText,
  onStartFromParagraph,
  onExplainParagraph,
  onSaveNoteForParagraph,
  showSearchBar,
  onToggleSearchBar,
  searchQuery,
  onSearchQueryChange,
  onSubmitSearch,
  savedParagraphIndices,
  playbackSpeed = 1.0,
  appearancePrefs,
  onUpdateAppearancePrefs,
  onQuickRecap,
}: BookReaderSurfaceProps) {
  const [tipDismissed, setTipDismissed] = useState<boolean>(() => {
    try {
      return localStorage.getItem('cr_book_tip_dismissed_v1') === '1';
    } catch {
      return false;
    }
  });
  const [showToc, setShowToc] = useState(false);
  const [showAppearance, setShowAppearance] = useState(false);
  const [recapDismissedFor, setRecapDismissedFor] = useState<string | null>(null);
  const controlsRef = useRef<HTMLDivElement | null>(null);

  const pages = useMemo(() => buildBookPages(source.paragraphs), [source.paragraphs]);
  const chapters = useMemo(() => buildChapters(source.paragraphs), [source.paragraphs]);
  const [manualPageIdx, setManualPageIdx] = useState<number>(0);
  const [matchCursor, setMatchCursor] = useState<number>(0);

  useEffect(() => {
    if (!showToc && !showAppearance) return;
    const handlePointer = (e: MouseEvent) => {
      if (controlsRef.current && !controlsRef.current.contains(e.target as Node)) {
        setShowToc(false);
        setShowAppearance(false);
      }
    };
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setShowToc(false);
        setShowAppearance(false);
      }
    };
    document.addEventListener('mousedown', handlePointer);
    document.addEventListener('keydown', handleKey);
    return () => {
      document.removeEventListener('mousedown', handlePointer);
      document.removeEventListener('keydown', handleKey);
    };
  }, [showToc, showAppearance]);

  const savedNoteSet = useMemo(
    () => new Set<number>(savedParagraphIndices ?? []),
    [savedParagraphIndices]
  );

  const trimmedQuery = searchQuery.trim().toLowerCase();

  const searchMatches = useMemo(() => {
    if (!trimmedQuery) return [];
    const hits: { paragraphIndex: number; pageIdx: number }[] = [];
    pages.forEach((pg, pageIdx) => {
      pg.paragraphs.forEach((p) => {
        if (p.rawText.toLowerCase().includes(trimmedQuery)) {
          hits.push({ paragraphIndex: p.index, pageIdx });
        }
      });
    });
    return hits;
  }, [pages, trimmedQuery]);

  const matchedParaSet = useMemo(
    () => new Set<number>(searchMatches.map((h) => h.paragraphIndex)),
    [searchMatches]
  );

  useEffect(() => {
    setMatchCursor(0);
    if (searchMatches.length > 0) {
      setManualPageIdx(searchMatches[0].pageIdx);
    }
  }, [trimmedQuery, source.id, searchMatches.length]);

  const jumpToSearchHit = (rawIdx: number) => {
    if (searchMatches.length === 0) return;
    const wrapped =
      ((rawIdx % searchMatches.length) + searchMatches.length) % searchMatches.length;
    setMatchCursor(wrapped);
    setManualPageIdx(searchMatches[wrapped].pageIdx);
  };

  // Locate which page contains currentParaIndex
  const activeParaPageIdx = useMemo(() => {
    const found = pages.findIndex((pg) =>
      pg.paragraphs.some((p) => p.index === currentParaIndex)
    );
    return found >= 0 ? found : 0;
  }, [pages, currentParaIndex]);

  // Automatically flip page when Odee reads or user jumps to another paragraph
  useEffect(() => {
    setManualPageIdx(activeParaPageIdx);
  }, [activeParaPageIdx, source.id]);

  const safePageIdx = Math.min(pages.length - 1, Math.max(0, manualPageIdx));
  const currentPage = pages[safePageIdx];

  // Estimate remaining listening time adjusted for current playback speed
  const remainingMinutes = useMemo(
    () => estimateMinutesRemaining(source.paragraphs, currentParaIndex, playbackSpeed),
    [source.paragraphs, currentParaIndex, playbackSpeed]
  );

  // Determine active chapter for Contents highlighting
  const activeChapterParaIdx = useMemo(() => {
    let found = chapters[0]?.paragraphIndex ?? -1;
    for (const ch of chapters) {
      if (ch.paragraphIndex <= currentParaIndex) {
        found = ch.paragraphIndex;
      } else {
        break;
      }
    }
    return found;
  }, [chapters, currentParaIndex]);

  // Dynamic typography classes from Aa popover
  const fontFamilyClass =
    appearancePrefs?.fontFamily === 'sans' ? 'font-body' : 'font-serif-read';
  const fontSizeClass = (() => {
    switch (appearancePrefs?.fontSize) {
      case 'sm':
        return 'text-[15.5px] sm:text-[17px]';
      case 'lg':
        return 'text-[19px] sm:text-[21px]';
      case 'xl':
        return 'text-[21px] sm:text-[24px]';
      default:
        return 'text-[17px] sm:text-[19px]';
    }
  })();
  const lineHeightClass = (() => {
    switch (appearancePrefs?.lineHeight) {
      case 'compact':
        return 'leading-[1.6]';
      case 'relaxed':
        return 'leading-[2.05]';
      default:
        return 'leading-[1.85]';
    }
  })();

  const showWelcomeBackRecap =
    Boolean(onQuickRecap) &&
    currentParaIndex > 2 &&
    (status === 'idle' || status === 'paused') &&
    recapDismissedFor !== source.id;

  const activeWordElRef = useRef<HTMLSpanElement | null>(null);
  const activeParaElRef = useRef<HTMLDivElement | null>(null);
  const rootRef = useRef<HTMLDivElement | null>(null);
  const lastProgrammaticScrollAtRef = useRef<number>(0);
  const [autoFollowPaused, setAutoFollowPaused] = useState(false);

  // Pause auto-follow immediately whenever the user scrolls manually (wheel, touch, or scroll keys)
  useEffect(() => {
    const el = rootRef.current;
    if (!el) return;
    const scrollParent = el.closest('.overflow-y-auto') as HTMLElement | null;
    const target: EventTarget = scrollParent || window;

    const pauseFollow = () => {
      if (performance.now() - lastProgrammaticScrollAtRef.current < 600) return;
      if (status === 'reading') {
        setAutoFollowPaused(true);
      }
    };

    const onKeyScroll = (e: Event) => {
      const ke = e as KeyboardEvent;
      if (
        ke.key === 'ArrowDown' ||
        ke.key === 'ArrowUp' ||
        ke.key === 'PageDown' ||
        ke.key === 'PageUp' ||
        ke.key === 'Home' ||
        ke.key === 'End'
      ) {
        pauseFollow();
      }
    };

    target.addEventListener('wheel', pauseFollow, { passive: true });
    target.addEventListener('touchmove', pauseFollow, { passive: true });
    window.addEventListener('keydown', onKeyScroll, { passive: true });
    return () => {
      target.removeEventListener('wheel', pauseFollow);
      target.removeEventListener('touchmove', pauseFollow);
      window.removeEventListener('keydown', onKeyScroll);
    };
  }, [status]);

  // Re-enable auto-follow when playback starts/stops cleanly
  useEffect(() => {
    if (status !== 'reading') {
      setAutoFollowPaused(false);
    }
  }, [status, source.id]);

  // Gentle auto-scroll only when moving to a new paragraph AND the user hasn't scrolled away
  useEffect(() => {
    if (status !== 'reading' || autoFollowPaused) return;
    const target = activeParaElRef.current;
    if (!target) return;
    const rect = target.getBoundingClientRect();
    const vh = window.innerHeight || 700;
    if (rect.top < 72 || rect.bottom > vh - 120) {
      lastProgrammaticScrollAtRef.current = performance.now();
      target.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    }
  }, [status, currentParaIndex, autoFollowPaused]);

  const handleJumpToReading = () => {
    setAutoFollowPaused(false);
    const target = activeWordElRef.current || activeParaElRef.current;
    if (target) {
      lastProgrammaticScrollAtRef.current = performance.now();
      target.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }
  };

  const handleDismissTip = () => {
    setTipDismissed(true);
    try {
      localStorage.setItem('cr_book_tip_dismissed_v1', '1');
    } catch {
      // ignore
    }
  };

  if (!currentPage) return null;

  return (
    <div ref={rootRef} className="space-y-5">
      {status === 'reading' && autoFollowPaused && (
        <div className="sticky top-2 z-20 flex justify-center pointer-events-none">
          <button
            type="button"
            onClick={handleJumpToReading}
            className="pointer-events-auto h-8 px-3.5 rounded-full bg-[var(--cr-ink)] text-[var(--cr-surface)] text-xs font-label shadow-md hover:opacity-90 cursor-pointer transition-opacity"
          >
            Jump to current line
          </button>
        </div>
      )}
      {/* Subtle Non-Blocking Reading Tip */}
      {!tipDismissed && (
        <div className="flex items-center justify-between gap-3 px-3.5 py-2.5 rounded-xl bg-[var(--cr-wash)] text-xs font-body text-[var(--cr-ink-secondary)]">
          <span>
            Tap any word to jump playback there, or tap <strong className="text-[var(--cr-ink)]">Ask Odee</strong> to talk through an idea.
          </span>
          <button
            type="button"
            onClick={handleDismissTip}
            className="p-1 rounded-full hover:bg-[var(--cr-surface)] text-[var(--cr-muted)] hover:text-[var(--cr-ink)] shrink-0 cursor-pointer transition-colors"
            aria-label="Dismiss tip"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* Quiet Welcome-Back Recap Strip (when resuming mid-read) */}
      {showWelcomeBackRecap && (
        <div className="flex items-center justify-between gap-3 px-3.5 py-2.5 rounded-xl bg-[var(--cr-highlight-soft)] border border-[var(--cr-hairline)] text-xs font-body text-[var(--cr-ink)]">
          <span className="truncate">
            Picked up at <strong>Section {currentParaIndex}</strong>
          </span>
          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={() => {
                setRecapDismissedFor(source.id);
                onQuickRecap?.();
              }}
              className="h-7 px-3 rounded-full bg-[var(--cr-ink)] text-[var(--cr-surface)] font-label text-[11px] inline-flex items-center gap-1 cursor-pointer hover:opacity-90 transition-opacity"
            >
              <History className="w-3 h-3" />
              <span>Quick recap</span>
            </button>
            <button
              type="button"
              onClick={() => setRecapDismissedFor(source.id)}
              aria-label="Dismiss recap prompt"
              className="p-1 rounded-full hover:bg-[var(--cr-surface)] text-[var(--cr-muted)] hover:text-[var(--cr-ink)] cursor-pointer"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      )}

      {/* Quiet Page Metadata + Contents, Aa & Find Controls */}
      <div
        ref={controlsRef}
        className="relative flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-[var(--cr-hairline)]"
      >
        <div className="flex items-center gap-2 text-xs font-body text-[var(--cr-muted)] tabular-nums min-w-0">
          <span className="font-medium text-[var(--cr-ink-secondary)] truncate">
            {pages.length > 1 ? `${currentPage.label} of ${pages.length}` : source.title}
          </span>
          <span aria-hidden="true">&middot;</span>
          <span className="shrink-0">~{remainingMinutes} min left</span>
        </div>

        <div className="flex items-center gap-1 shrink-0">
          {chapters.length >= 2 && (
            <button
              type="button"
              onClick={() => {
                setShowToc((v) => !v);
                setShowAppearance(false);
              }}
              aria-expanded={showToc}
              className={`h-8 px-2.5 rounded-full font-label text-xs inline-flex items-center gap-1.5 cursor-pointer transition-colors ${
                showToc
                  ? 'bg-[var(--cr-ink)] text-[var(--cr-surface)]'
                  : 'text-[var(--cr-muted)] hover:bg-[var(--cr-wash)] hover:text-[var(--cr-ink)]'
              }`}
              title="Table of contents"
            >
              <List className="w-3.5 h-3.5 shrink-0" />
              <span className="hidden sm:inline">Contents</span>
            </button>
          )}

          {onUpdateAppearancePrefs && appearancePrefs && (
            <button
              type="button"
              onClick={() => {
                setShowAppearance((v) => !v);
                setShowToc(false);
              }}
              aria-expanded={showAppearance}
              className={`h-8 px-2.5 rounded-full font-serif-read font-semibold text-xs inline-flex items-center cursor-pointer transition-colors ${
                showAppearance
                  ? 'bg-[var(--cr-ink)] text-[var(--cr-surface)]'
                  : 'text-[var(--cr-muted)] hover:bg-[var(--cr-wash)] hover:text-[var(--cr-ink)]'
              }`}
              title="Text & theme"
              aria-label="Reading appearance"
            >
              Aa
            </button>
          )}

          <button
            type="button"
            onClick={() => {
              setShowToc(false);
              setShowAppearance(false);
              onToggleSearchBar();
            }}
            aria-expanded={showSearchBar}
            className={`h-8 px-2.5 rounded-full font-label text-xs inline-flex items-center gap-1.5 cursor-pointer transition-colors ${
              showSearchBar
                ? 'bg-[var(--cr-ink)] text-[var(--cr-surface)]'
                : 'text-[var(--cr-muted)] hover:bg-[var(--cr-wash)] hover:text-[var(--cr-ink)]'
            }`}
          >
            <Search className="w-3.5 h-3.5 shrink-0" />
            <span className="hidden sm:inline">Find</span>
          </button>
        </div>

        {/* Contents Popover */}
        {showToc && chapters.length >= 2 && (
          <div
            role="dialog"
            aria-label="Table of contents"
            className="absolute right-0 top-full mt-2 w-72 max-w-[92vw] max-h-80 overflow-y-auto rounded-2xl border border-[var(--cr-hairline)] bg-[var(--cr-surface)] p-2 z-40"
            style={{ boxShadow: 'var(--cr-shadow-modal)' }}
          >
            <div className="px-2.5 py-1.5 font-label text-[11px] text-[var(--cr-muted)] flex items-center justify-between">
              <span>Contents</span>
              <span className="tabular-nums">{chapters.length}</span>
            </div>
            <ul className="divide-y divide-[var(--cr-hairline)]">
              {chapters.map((ch) => {
                const isCurrent = ch.paragraphIndex === activeChapterParaIdx;
                return (
                  <li key={`${ch.paragraphIndex}-${ch.title}`}>
                    <button
                      type="button"
                      onClick={() => {
                        setShowToc(false);
                        onStartFromParagraph(ch.paragraphIndex, 0);
                      }}
                      className={`w-full text-left px-2.5 py-2 rounded-lg flex items-center justify-between gap-2 text-xs font-body cursor-pointer transition-colors ${
                        isCurrent
                          ? 'bg-[var(--cr-highlight-soft)] text-[var(--cr-ink)] font-medium'
                          : 'text-[var(--cr-ink-secondary)] hover:bg-[var(--cr-wash)] hover:text-[var(--cr-ink)]'
                      }`}
                    >
                      <span
                        className={`truncate ${ch.level >= 3 ? 'pl-3' : ''}`}
                      >
                        {ch.title}
                      </span>
                      <span className="font-label text-[11px] text-[var(--cr-muted)] tabular-nums shrink-0">
                        #{ch.paragraphIndex}
                      </span>
                    </button>
                  </li>
                );
              })}
            </ul>
          </div>
        )}

        {/* Typography & Theme (Aa) Popover */}
        {showAppearance && appearancePrefs && onUpdateAppearancePrefs && (
          <div
            role="dialog"
            aria-label="Reading appearance"
            className="absolute right-0 top-full mt-2 w-64 max-w-[92vw] rounded-2xl border border-[var(--cr-hairline)] bg-[var(--cr-surface)] p-4 z-40 space-y-3.5"
            style={{ boxShadow: 'var(--cr-shadow-modal)' }}
          >
            {/* Theme */}
            <div className="space-y-1.5">
              <span className="font-label text-[11px] text-[var(--cr-muted)] block">Theme</span>
              <div className="grid grid-cols-3 gap-1.5">
                {(
                  [
                    { id: 'paper', label: 'Paper', bg: '#FAFAF8', ink: '#141413' },
                    { id: 'sepia', label: 'Sepia', bg: '#F4EDE0', ink: '#2C2318' },
                    { id: 'dark', label: 'Dark', bg: '#141413', ink: '#F3F2EE' },
                  ] as Array<{ id: ReaderTheme; label: string; bg: string; ink: string }>
                ).map((t) => {
                  const selected = appearancePrefs.theme === t.id;
                  return (
                    <button
                      key={t.id}
                      type="button"
                      onClick={() => onUpdateAppearancePrefs({ theme: t.id })}
                      style={{ backgroundColor: t.bg, color: t.ink }}
                      className={`h-8 rounded-full font-label text-xs cursor-pointer transition-all ${
                        selected
                          ? 'ring-2 ring-[var(--cr-ink)] ring-offset-1 ring-offset-[var(--cr-surface)] font-semibold'
                          : 'border border-[var(--cr-hairline-strong)] opacity-85 hover:opacity-100'
                      }`}
                    >
                      {t.label}
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Font Family */}
            <div className="space-y-1.5">
              <span className="font-label text-[11px] text-[var(--cr-muted)] block">Typeface</span>
              <div className="grid grid-cols-2 gap-1.5 p-0.5 rounded-full bg-[var(--cr-wash)]">
                <button
                  type="button"
                  onClick={() => onUpdateAppearancePrefs({ fontFamily: 'serif' })}
                  className={`h-7 rounded-full font-serif-read text-xs cursor-pointer transition-colors ${
                    appearancePrefs.fontFamily === 'serif'
                      ? 'bg-[var(--cr-surface)] text-[var(--cr-ink)] font-semibold shadow-xs'
                      : 'text-[var(--cr-muted)] hover:text-[var(--cr-ink)]'
                  }`}
                >
                  Serif
                </button>
                <button
                  type="button"
                  onClick={() => onUpdateAppearancePrefs({ fontFamily: 'sans' })}
                  className={`h-7 rounded-full font-body text-xs cursor-pointer transition-colors ${
                    appearancePrefs.fontFamily === 'sans'
                      ? 'bg-[var(--cr-surface)] text-[var(--cr-ink)] font-semibold shadow-xs'
                      : 'text-[var(--cr-muted)] hover:text-[var(--cr-ink)]'
                  }`}
                >
                  Sans
                </button>
              </div>
            </div>

            {/* Text Size */}
            <div className="space-y-1.5">
              <span className="font-label text-[11px] text-[var(--cr-muted)] block">Size</span>
              <div className="grid grid-cols-4 gap-1 p-0.5 rounded-full bg-[var(--cr-wash)]">
                {(
                  [
                    { id: 'sm', label: 'S' },
                    { id: 'md', label: 'M' },
                    { id: 'lg', label: 'L' },
                    { id: 'xl', label: 'XL' },
                  ] as Array<{ id: ReaderFontSize; label: string }>
                ).map((s) => (
                  <button
                    key={s.id}
                    type="button"
                    onClick={() => onUpdateAppearancePrefs({ fontSize: s.id })}
                    className={`h-7 rounded-full font-label text-xs cursor-pointer transition-colors ${
                      appearancePrefs.fontSize === s.id
                        ? 'bg-[var(--cr-surface)] text-[var(--cr-ink)] font-semibold shadow-xs'
                        : 'text-[var(--cr-muted)] hover:text-[var(--cr-ink)]'
                    }`}
                  >
                    {s.label}
                  </button>
                ))}
              </div>
            </div>

            {/* Line Spacing */}
            <div className="space-y-1.5">
              <span className="font-label text-[11px] text-[var(--cr-muted)] block">Spacing</span>
              <div className="grid grid-cols-3 gap-1 p-0.5 rounded-full bg-[var(--cr-wash)]">
                {(
                  [
                    { id: 'compact', label: 'Tight' },
                    { id: 'normal', label: 'Normal' },
                    { id: 'relaxed', label: 'Airy' },
                  ] as Array<{ id: ReaderLineHeight; label: string }>
                ).map((lh) => (
                  <button
                    key={lh.id}
                    type="button"
                    onClick={() => onUpdateAppearancePrefs({ lineHeight: lh.id })}
                    className={`h-7 rounded-full font-label text-xs cursor-pointer transition-colors ${
                      appearancePrefs.lineHeight === lh.id
                        ? 'bg-[var(--cr-surface)] text-[var(--cr-ink)] font-semibold shadow-xs'
                        : 'text-[var(--cr-muted)] hover:text-[var(--cr-ink)]'
                    }`}
                  >
                    {lh.label}
                  </button>
                ))}
              </div>
            </div>
          </div>
        )}
      </div>

      {showSearchBar && (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (searchMatches.length > 0) {
              jumpToSearchHit(matchCursor);
              onStartFromParagraph(searchMatches[matchCursor].paragraphIndex, 0);
            } else {
              onSubmitSearch(searchQuery);
            }
          }}
          className="flex flex-wrap items-center gap-2"
        >
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => onSearchQueryChange(e.target.value)}
            placeholder="Find words or jump to a section..."
            className="cr-input flex-1 min-w-[180px] text-sm"
          />
          {trimmedQuery && (
            <div className="inline-flex items-center gap-1 px-2.5 h-[42px] rounded-xl border border-[var(--cr-hairline)] bg-[var(--cr-surface)] text-xs font-label text-[var(--cr-ink-secondary)] tabular-nums">
              <span>
                {searchMatches.length > 0
                  ? `${matchCursor + 1} of ${searchMatches.length}`
                  : '0 matches'}
              </span>
              {searchMatches.length > 1 && (
                <>
                  <button
                    type="button"
                    aria-label="Previous match"
                    onClick={() => jumpToSearchHit(matchCursor - 1)}
                    className="p-0.5 rounded-full hover:bg-[var(--cr-wash)] text-[var(--cr-ink)] cursor-pointer"
                  >
                    <ChevronLeft className="w-3.5 h-3.5" />
                  </button>
                  <button
                    type="button"
                    aria-label="Next match"
                    onClick={() => jumpToSearchHit(matchCursor + 1)}
                    className="p-0.5 rounded-full hover:bg-[var(--cr-wash)] text-[var(--cr-ink)] cursor-pointer"
                  >
                    <ChevronRight className="w-3.5 h-3.5" />
                  </button>
                </>
              )}
            </div>
          )}
          <button type="submit" className="cr-btn-primary !min-h-[42px] !px-4 text-xs">
            Go
          </button>
        </form>
      )}

      {/* Full-Bleed Calm Editorial Reading Canvas */}
      <article className="py-2 sm:py-4">
        <div className="max-w-[66ch] mx-auto space-y-5">
          {currentPage.paragraphs.map((para) => {
            const isActivePara = para.index === currentParaIndex;
            const { tokens, words } = tokenizeParagraph(para.rawText);

            let highlightedWordIdx: number | null = null;
            if (isActivePara && status === 'reading') {
              if (activeWord && activeWord.paragraphIndex === para.index) {
                highlightedWordIdx = resolveHighlightedWordIndex(
                  words,
                  activeWord.spokenText,
                  activeWord.charIndex
                );
              } else if (currentSentenceText) {
                highlightedWordIdx = resolveHighlightedWordIndex(words, currentSentenceText, 0);
              }
            }

            const isHeading = para.kind === 'heading';
            const isListItem = para.kind === 'list-item';
            const hasSavedNote = savedNoteSet.has(para.index);
            const isSearchHit = Boolean(trimmedQuery && matchedParaSet.has(para.index));

            return (
              <div
                key={para.id}
                ref={isActivePara ? activeParaElRef : undefined}
                className={`group rounded-2xl transition-colors duration-200 px-3.5 -mx-3.5 ${
                  isActivePara
                    ? 'bg-[var(--cr-highlight-soft)] py-3'
                    : isSearchHit
                      ? 'bg-[var(--cr-wash)] py-2.5 ring-1 ring-[var(--cr-hairline-strong)]'
                      : 'hover:bg-[var(--cr-wash)]/55 py-1.5'
                }`}
              >
                {hasSavedNote && (
                  <span className="inline-flex items-center gap-1 text-[11px] font-label text-[var(--cr-muted)] mb-1.5">
                    <BookmarkPlus className="w-3 h-3 text-[var(--cr-ink-secondary)]" />
                    <span>Saved note</span>
                  </span>
                )}
                <p
                  className={
                    isHeading
                      ? 'font-heading text-xl sm:text-[26px] font-semibold text-[var(--cr-ink)] leading-snug tracking-tight pt-2'
                      : isListItem
                        ? `${fontFamilyClass} ${fontSizeClass} ${lineHeightClass} text-[var(--cr-ink)] pl-5 relative before:content-["•"] before:absolute before:left-1 before:text-[var(--cr-muted)]`
                        : `${fontFamilyClass} ${fontSizeClass} ${lineHeightClass} text-[var(--cr-ink)]`
                  }
                >
                  {tokens.map((tok, tIdx) => {
                    if (!tok.isWord) {
                      return <span key={tIdx}>{tok.text}</span>;
                    }

                    const isWordHighlighted =
                      isActivePara &&
                      status === 'reading' &&
                      highlightedWordIdx !== null &&
                      tok.wordIdx === highlightedWordIdx;
                    const isQueryWordMatch =
                      Boolean(trimmedQuery) && tok.text.toLowerCase().includes(trimmedQuery);

                    return (
                      <span
                        key={tIdx}
                        ref={isWordHighlighted ? activeWordElRef : undefined}
                        onClick={(e) => {
                          e.stopPropagation();
                          onStartFromParagraph(para.index, tok.sentenceIdx);
                        }}
                        title="Tap to start listening from here"
                        className={`cursor-pointer rounded-[4px] transition-colors duration-100 ${
                          isWordHighlighted
                            ? 'bg-[var(--cr-highlight)] text-[var(--cr-ink)] px-0.5 -mx-0.5'
                            : isQueryWordMatch
                              ? 'bg-[var(--cr-highlight)]/60 text-[var(--cr-ink)] underline decoration-[var(--cr-ink-secondary)] px-0.5'
                              : 'hover:bg-[var(--cr-wash)]'
                        }`}
                      >
                        {tok.text}
                      </span>
                    );
                  })}
                </p>

                {/* Quiet micro-actions only on the active section */}
                {isActivePara && (
                  <div className="mt-2.5 flex flex-wrap items-center gap-3">
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        onExplainParagraph(para.index);
                      }}
                      className="inline-flex items-center gap-1.5 text-xs font-label text-[var(--cr-ink-secondary)] hover:text-[var(--cr-ink)] cursor-pointer transition-colors"
                    >
                      <Sparkles className="w-3.5 h-3.5" />
                      <span>Explain</span>
                    </button>
                    <span aria-hidden="true" className="text-[var(--cr-hairline-strong)]">&middot;</span>
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        onSaveNoteForParagraph(para.index);
                      }}
                      className="inline-flex items-center gap-1.5 text-xs font-label text-[var(--cr-ink-secondary)] hover:text-[var(--cr-ink)] cursor-pointer transition-colors"
                    >
                      <BookmarkPlus className="w-3.5 h-3.5" />
                      <span>Save note</span>
                    </button>
                  </div>
                )}
              </div>
            );
          })}
        </div>

        {/* Quiet Page Navigation */}
        {pages.length > 1 && (
          <div className="max-w-[66ch] mx-auto pt-8 mt-8 border-t border-[var(--cr-hairline)] flex items-center justify-between gap-3">
            <button
              type="button"
              disabled={safePageIdx === 0}
              onClick={() => {
                const prev = Math.max(0, safePageIdx - 1);
                setManualPageIdx(prev);
                window.scrollTo({ top: 0, behavior: 'smooth' });
              }}
              className="cr-btn-secondary !min-h-[38px] !px-4 text-xs disabled:opacity-35 disabled:cursor-not-allowed inline-flex items-center gap-1"
            >
              <ChevronLeft className="w-4 h-4" />
              <span>Previous</span>
            </button>

            <span className="font-body text-xs text-[var(--cr-muted)] tabular-nums">
              {safePageIdx + 1} / {pages.length}
            </span>

            <button
              type="button"
              disabled={safePageIdx >= pages.length - 1}
              onClick={() => {
                const next = Math.min(pages.length - 1, safePageIdx + 1);
                setManualPageIdx(next);
                window.scrollTo({ top: 0, behavior: 'smooth' });
              }}
              className="cr-btn-secondary !min-h-[38px] !px-4 text-xs disabled:opacity-35 disabled:cursor-not-allowed inline-flex items-center gap-1"
            >
              <span>Next</span>
              <ChevronRight className="w-4 h-4" />
            </button>
          </div>
        )}
      </article>
    </div>
  );
}
