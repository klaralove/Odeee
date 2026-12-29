import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Bookmark,
  BookmarkCheck,
  BookOpen,
  ExternalLink,
  FileText,
  Headphones,
  Loader2,
  RefreshCw,
  ScrollText,
  Search,
  Settings,
  X,
} from 'lucide-react';
import lawBanner from '../assets/images/explore_law_editorial_1798389598378.jpg';
import techBanner from '../assets/images/explore_tech_editorial_1798389599554.jpg';
import scienceBanner from '../assets/images/explore_science_editorial_1798389599923.jpg';
import philosophyBanner from '../assets/images/explore_philosophy_editorial_1798389600754.jpg';
import literatureBanner from '../assets/images/explore_literature_editorial_1798389600919.jpg';
import {
  fetchExploreFeed,
  openExploreItemWithServer,
  sanitizeExternalUrl,
} from '../core/apiClient';
import {
  loadSettings,
  saveSourceContent,
  upsertLibraryItem,
} from '../core/storage';
import type {
  CourseSource,
  ExploreItem,
  ExploreItemKind,
  ExploreResponse,
  ExploreTopicId,
} from '../core/types';
import { useToast } from './ToastProvider';

interface ExploreViewProps {
  personalSignals: string[];
  onOpenReader: (source: CourseSource, startParagraphIndex?: number, autoPlay?: boolean) => void;
  onOpenSettings: () => void;
}

interface TopicVisualMeta {
  id: ExploreTopicId;
  label: string;
  banner: string;
  activeBg: string;
  activeText: string;
  softWash: string;
  dotColor: string;
}

const TOPIC_META: TopicVisualMeta[] = [
  {
    id: 'law',
    label: 'Law & Policy',
    banner: lawBanner,
    activeBg: '#1E2A4A',
    activeText: '#F8F4EC',
    softWash: 'rgba(30, 42, 74, 0.08)',
    dotColor: '#2B3F70',
  },
  {
    id: 'technology',
    label: 'Technology',
    banner: techBanner,
    activeBg: '#144D53',
    activeText: '#F4F9F9',
    softWash: 'rgba(20, 77, 83, 0.09)',
    dotColor: '#1E6D75',
  },
  {
    id: 'science',
    label: 'Science',
    banner: scienceBanner,
    activeBg: '#1D4B34',
    activeText: '#F5F9F5',
    softWash: 'rgba(29, 75, 52, 0.09)',
    dotColor: '#2B6E4C',
  },
  {
    id: 'philosophy',
    label: 'Philosophy',
    banner: philosophyBanner,
    activeBg: '#5B2E48',
    activeText: '#FCF5F8',
    softWash: 'rgba(91, 46, 72, 0.09)',
    dotColor: '#7D3E63',
  },
  {
    id: 'literature',
    label: 'Literature',
    banner: literatureBanner,
    activeBg: '#8A3E24',
    activeText: '#FDF7F2',
    softWash: 'rgba(138, 62, 36, 0.09)',
    dotColor: '#B55331',
  },
  {
    id: 'history',
    label: 'History',
    banner: lawBanner,
    activeBg: '#6B4D1E',
    activeText: '#FDF9F1',
    softWash: 'rgba(107, 77, 30, 0.09)',
    dotColor: '#916A2B',
  },
  {
    id: 'economics',
    label: 'Economics',
    banner: techBanner,
    activeBg: '#233D4D',
    activeText: '#F3F8FA',
    softWash: 'rgba(35, 61, 77, 0.09)',
    dotColor: '#335B73',
  },
  {
    id: 'psychology',
    label: 'Psychology',
    banner: philosophyBanner,
    activeBg: '#7A3540',
    activeText: '#FDF5F6',
    softWash: 'rgba(122, 53, 64, 0.09)',
    dotColor: '#A14655',
  },
];

const TOPIC_MAP: Record<ExploreTopicId, TopicVisualMeta> = Object.fromEntries(
  TOPIC_META.map((t) => [t.id, t])
) as Record<ExploreTopicId, TopicVisualMeta>;

// Curated clothbound hardcover palettes for books without cover art or on image failure
const COVER_PALETTES = [
  { bg: 'linear-gradient(145deg, #1E2A4A 0%, #2D406B 100%)', fg: '#F8F2E4', accent: '#E8C56E' },
  { bg: 'linear-gradient(145deg, #7A3222 0%, #9E4A32 100%)', fg: '#FDF6EE', accent: '#F2C94C' },
  { bg: 'linear-gradient(145deg, #1C4A36 0%, #2D6B4F 100%)', fg: '#F2F9F4', accent: '#C8E6B5' },
  { bg: 'linear-gradient(145deg, #542C47 0%, #783F66 100%)', fg: '#FDF4F9', accent: '#F0B6C9' },
  { bg: 'linear-gradient(145deg, #144952 0%, #246D78 100%)', fg: '#F2FAFA', accent: '#9ADDE2' },
  { bg: 'linear-gradient(145deg, #6E4F16 0%, #966F24 100%)', fg: '#FDF9EF', accent: '#F6DC8C' },
];

type KindFilter = 'all' | ExploreItemKind;

function kindLabel(kind: ExploreItemKind): string {
  if (kind === 'book') return 'Book';
  if (kind === 'paper') return 'Research paper';
  return 'Essay';
}

function BookCover({
  item,
  className = '',
}: {
  item: ExploreItem;
  className?: string;
}) {
  const [imgFailed, setImgFailed] = useState(false);
  const palette = COVER_PALETTES[item.accentIndex % COVER_PALETTES.length];
  const showImage = Boolean(item.coverUrl) && !imgFailed;

  if (showImage && item.coverUrl) {
    return (
      <div
        className={`relative overflow-hidden rounded-xl shadow-[0_8px_22px_rgba(20,20,19,0.14)] ${className}`}
        style={{ background: palette.bg }}
      >
        <img
          src={item.coverUrl}
          alt={`Cover of ${item.title}`}
          referrerPolicy="no-referrer"
          onError={() => setImgFailed(true)}
          className="w-full h-full object-cover transition-transform duration-300 group-hover:scale-[1.03]"
          loading="lazy"
        />
      </div>
    );
  }

  return (
    <div
      className={`relative overflow-hidden rounded-xl p-4 flex flex-col justify-between shadow-[0_8px_22px_rgba(20,20,19,0.14)] ${className}`}
      style={{ background: palette.bg, color: palette.fg }}
    >
      <div
        className="text-[10px] font-medium tracking-wide opacity-85 truncate"
        style={{ color: palette.accent }}
      >
        {item.year ? String(item.year) : 'Volume'}
      </div>
      <div className="space-y-2 my-auto py-2">
        <p className="font-serif-read font-semibold text-sm leading-snug line-clamp-4">
          {item.title}
        </p>
        <div
          className="w-8 h-[1.5px] opacity-75"
          style={{ backgroundColor: palette.accent }}
        />
      </div>
      <p className="text-[11px] opacity-85 truncate">{item.author}</p>
    </div>
  );
}

export function ExploreView({
  personalSignals,
  onOpenReader,
  onOpenSettings,
}: ExploreViewProps) {
  const { showToast } = useToast();
  const [serverBaseUrl, setServerBaseUrl] = useState('');
  const [feed, setFeed] = useState<ExploreResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [selectedTopic, setSelectedTopic] = useState<ExploreTopicId | null>(null);
  const [searchDraft, setSearchDraft] = useState('');
  const [activeQuery, setActiveQuery] = useState('');
  const [kindFilter, setKindFilter] = useState<KindFilter>('all');

  const [previewItem, setPreviewItem] = useState<ExploreItem | null>(null);
  const [openingId, setOpeningId] = useState<string | null>(null);
  const [savedIds, setSavedIds] = useState<Set<string>>(() => new Set());
  const [savingId, setSavingId] = useState<string | null>(null);

  const abortRef = useRef<AbortController | null>(null);
  const signalsKey = useMemo(() => personalSignals.slice(0, 8).join('|'), [personalSignals]);

  useEffect(() => {
    void loadSettings().then((s) => {
      if (s.serverBaseUrl) setServerBaseUrl(s.serverBaseUrl);
    });
  }, []);

  const loadFeed = useCallback(
    async (opts: { topic?: ExploreTopicId | null; query?: string; refresh?: boolean } = {}) => {
      abortRef.current?.abort();
      const controller = new AbortController();
      abortRef.current = controller;

      const isManualRefresh = Boolean(opts.refresh);
      if (isManualRefresh) setRefreshing(true);
      else setLoading(true);
      setError(null);

      try {
        const data = await fetchExploreFeed(serverBaseUrl, {
          topic: opts.topic || undefined,
          query: opts.query ?? activeQuery,
          signals: personalSignals,
          refresh: isManualRefresh,
          signal: controller.signal,
        });
        if (!controller.signal.aborted) {
          setFeed(data);
        }
      } catch (err) {
        if (err instanceof DOMException && err.name === 'AbortError') return;
        const msg =
          err instanceof Error
            ? err.message
            : 'Could not load Explore picks right now.';
        setError(msg);
      } finally {
        if (!controller.signal.aborted) {
          setLoading(false);
          setRefreshing(false);
        }
      }
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [serverBaseUrl, signalsKey]
  );

  useEffect(() => {
    void loadFeed({ topic: selectedTopic, query: activeQuery });
    return () => abortRef.current?.abort();
  }, [selectedTopic, activeQuery, loadFeed]);

  // Escape closes preview modal
  useEffect(() => {
    if (!previewItem) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setPreviewItem(null);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [previewItem]);

  const handleSearchSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const cleaned = searchDraft.trim();
    setActiveQuery(cleaned);
    if (cleaned) setSelectedTopic(null);
  };

  const handleClearSearch = () => {
    setSearchDraft('');
    setActiveQuery('');
  };

  const prepareAndSaveSource = async (item: ExploreItem): Promise<CourseSource> => {
    const source = await openExploreItemWithServer(serverBaseUrl, item);
    await saveSourceContent(source);
    await upsertLibraryItem({
      id: source.id,
      title: source.title,
      type: 'website',
      url: source.url,
      currentParagraph: 1,
      totalParagraphs: source.paragraphs.length,
      updatedAt: Date.now(),
    });
    setSavedIds((prev) => new Set(prev).add(item.id));
    return source;
  };

  const handleListenItem = async (item: ExploreItem) => {
    setOpeningId(item.id);
    try {
      const source = await prepareAndSaveSource(item);
      setPreviewItem(null);
      onOpenReader(source, 1, false);
    } catch (err) {
      showToast({
        message: err instanceof Error ? err.message : 'Could not open this item in Odee.',
        variant: 'error',
      });
    } finally {
      setOpeningId(null);
    }
  };

  const handleSaveItem = async (item: ExploreItem) => {
    setSavingId(item.id);
    try {
      await prepareAndSaveSource(item);
      showToast({ message: `Saved “${item.title}” to your library.`, variant: 'success' });
    } catch (err) {
      showToast({
        message: err instanceof Error ? err.message : 'Could not save this item right now.',
        variant: 'error',
      });
    } finally {
      setSavingId(null);
    }
  };

  const activeTopicMeta = TOPIC_MAP[selectedTopic || feed?.topic || 'law'];
  const orderedTopics = useMemo(() => {
    const detected = feed?.detectedInterests || [];
    const seen = new Set<ExploreTopicId>();
    const out: TopicVisualMeta[] = [];
    for (const id of detected) {
      if (TOPIC_MAP[id] && !seen.has(id)) {
        seen.add(id);
        out.push(TOPIC_MAP[id]);
      }
    }
    for (const t of TOPIC_META) {
      if (!seen.has(t.id)) out.push(t);
    }
    return out;
  }, [feed?.detectedInterests]);

  const showBooks = kindFilter === 'all' || kindFilter === 'book';
  const showPapers = kindFilter === 'all' || kindFilter === 'paper';
  const showEssays = kindFilter === 'all' || kindFilter === 'essay';

  const hasAnyContent =
    Boolean(feed?.books.length) ||
    Boolean(feed?.papers.length) ||
    Boolean(feed?.essays.length);

  return (
    <div className="min-h-screen flex flex-col bg-[var(--cr-bg)] text-[var(--cr-ink)] pb-24">
      {/* Compact Sticky Header */}
      <header className="sticky top-0 z-30 h-14 px-4 sm:px-6 bg-[color-mix(in_srgb,var(--cr-bg)_90%,transparent)] backdrop-blur-md border-b border-[var(--cr-hairline)]">
        <div className="max-w-5xl mx-auto h-full flex items-center justify-between gap-4">
          <h1 className="font-heading text-lg font-semibold text-[var(--cr-ink)] tracking-tight whitespace-nowrap shrink-0">
            Explore
          </h1>
          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={() => void loadFeed({ topic: selectedTopic, query: activeQuery, refresh: true })}
              disabled={refreshing || loading}
              className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-full text-[var(--cr-muted)] hover:text-[var(--cr-ink)] hover:bg-[var(--cr-wash)] transition-colors cursor-pointer disabled:opacity-50"
              aria-label="Refresh Explore recommendations"
            >
              <RefreshCw className={`w-[18px] h-[18px] ${refreshing ? 'animate-spin' : ''}`} />
            </button>
            <button
              type="button"
              onClick={onOpenSettings}
              className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-full text-[var(--cr-muted)] hover:text-[var(--cr-ink)] hover:bg-[var(--cr-wash)] transition-colors cursor-pointer"
              aria-label="Open settings"
            >
              <Settings className="w-[18px] h-[18px]" />
            </button>
          </div>
        </div>
      </header>

      <main id="main-content" className="flex-1 w-full max-w-5xl mx-auto px-4 sm:px-6 pt-5 space-y-8">
        {/* Intro + Search */}
        <section className="space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-3">
            <div className="space-y-1 max-w-xl">
              <p className="text-sm text-[var(--cr-ink-secondary)] leading-relaxed">
                {feed?.personalizedReason ||
                  'Books, essays, and new research papers curated around how you read and think.'}
              </p>
            </div>
            <form
              onSubmit={handleSearchSubmit}
              className="relative w-full sm:w-80 shrink-0"
              role="search"
            >
              <Search
                className="w-4 h-4 text-[var(--cr-muted)] absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none"
                aria-hidden="true"
              />
              <input
                type="text"
                value={searchDraft}
                onChange={(e) => setSearchDraft(e.target.value)}
                placeholder="Search books, law, tech, papers..."
                aria-label="Search Explore topics"
                className="w-full min-h-[42px] pl-10 pr-9 rounded-full border border-[var(--cr-hairline-strong)] bg-[var(--cr-surface)] text-sm text-[var(--cr-ink)] placeholder:text-[var(--cr-muted)] focus:outline-none focus:border-[var(--cr-ink)] transition-colors"
              />
              {searchDraft && (
                <button
                  type="button"
                  onClick={handleClearSearch}
                  aria-label="Clear search"
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 rounded-full text-[var(--cr-muted)] hover:text-[var(--cr-ink)] cursor-pointer"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              )}
            </form>
          </div>

          {/* Interactive Topic Shelf Selector */}
          <div
            className="flex items-center gap-2 overflow-x-auto pb-1 -mx-4 px-4 sm:mx-0 sm:px-0 cr-composer-input"
            role="tablist"
            aria-label="Browse by subject"
          >
            {orderedTopics.map((topic) => {
              const isSelected = !activeQuery && (selectedTopic || feed?.topic) === topic.id;
              return (
                <button
                  key={topic.id}
                  type="button"
                  role="tab"
                  aria-selected={isSelected}
                  onClick={() => {
                    setActiveQuery('');
                    setSearchDraft('');
                    setSelectedTopic(topic.id);
                  }}
                  style={
                    isSelected
                      ? { backgroundColor: topic.activeBg, color: topic.activeText }
                      : { backgroundColor: topic.softWash }
                  }
                  className={`min-h-[38px] px-4 rounded-full text-xs sm:text-sm font-medium whitespace-nowrap shrink-0 cursor-pointer transition-all duration-150 ${
                    isSelected
                      ? 'shadow-sm'
                      : 'text-[var(--cr-ink)] hover:opacity-85'
                  }`}
                >
                  {topic.label}
                </button>
              );
            })}
          </div>
        </section>

        {/* Loading Skeleton */}
        {loading && !feed && (
          <div className="space-y-8 animate-pulse" aria-busy="true" aria-label="Loading Explore picks">
            <div className="h-64 sm:h-72 rounded-3xl bg-[var(--cr-wash)]" />
            <div className="space-y-3">
              <div className="h-5 w-44 rounded bg-[var(--cr-wash)]" />
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-4">
                {[0, 1, 2, 3].map((i) => (
                  <div key={i} className="space-y-2">
                    <div className="aspect-[3/4] rounded-xl bg-[var(--cr-wash)]" />
                    <div className="h-4 w-3/4 rounded bg-[var(--cr-wash)]" />
                    <div className="h-3 w-1/2 rounded bg-[var(--cr-wash)]" />
                  </div>
                ))}
              </div>
            </div>
          </div>
        )}

        {/* Error State */}
        {error && !loading && (
          <div className="cr-card p-6 sm:p-8 text-center space-y-3">
            <p className="font-heading text-base font-semibold text-[var(--cr-ink)]">
              Could not reach the reading shelves right now
            </p>
            <p className="text-sm text-[var(--cr-ink-secondary)] max-w-md mx-auto">
              {error}
            </p>
            <button
              type="button"
              onClick={() => void loadFeed({ topic: selectedTopic, query: activeQuery, refresh: true })}
              className="cr-btn-primary mt-2"
            >
              Try again
            </button>
          </div>
        )}

        {/* Main Editorial Showcase */}
        {!error && feed && (
          <div className={`space-y-10 transition-opacity duration-200 ${loading ? 'opacity-65' : 'opacity-100'}`}>
            {/* Featured Hero Banner */}
            {feed.featured && (
              <section
                aria-label="Featured pick"
                className="relative overflow-hidden rounded-3xl min-h-[270px] sm:min-h-[300px] flex items-end shadow-[0_18px_48px_rgba(20,20,19,0.16)]"
                style={{ backgroundColor: activeTopicMeta.activeBg }}
              >
                <img
                  src={activeTopicMeta.banner}
                  alt=""
                  aria-hidden="true"
                  className="absolute inset-0 w-full h-full object-cover"
                />
                <div
                  className="absolute inset-0"
                  style={{
                    background:
                      'linear-gradient(to top, rgba(16,15,14,0.92) 0%, rgba(16,15,14,0.62) 52%, rgba(16,15,14,0.22) 100%)',
                  }}
                />
                <div className="relative z-10 w-full p-6 sm:p-8 flex flex-col sm:flex-row sm:items-end justify-between gap-5">
                  <div className="space-y-2.5 max-w-2xl text-[#FAFAF8]">
                    <div className="flex items-center gap-2 text-xs text-white/80">
                      <span>Featured {kindLabel(feed.featured.kind).toLowerCase()}</span>
                      <span aria-hidden="true">·</span>
                      <span>{feed.topicLabel}</span>
                      {feed.featured.year && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span className="tabular-nums">{feed.featured.year}</span>
                        </>
                      )}
                    </div>
                    <h2
                      className="font-serif-read font-semibold text-2xl sm:text-3xl leading-tight tracking-tight text-white"
                      style={{ textWrap: 'balance' }}
                    >
                      {feed.featured.title}
                    </h2>
                    <p className="text-sm text-white/80 line-clamp-2 leading-relaxed">
                      {feed.featured.summary}
                    </p>
                    <p className="text-xs text-white/70">
                      {feed.featured.author}
                      {feed.featured.readTimeLabel ? ` · ${feed.featured.readTimeLabel}` : ''}
                    </p>
                  </div>
                  <div className="flex items-center gap-2.5 shrink-0">
                    <button
                      type="button"
                      onClick={() => void handleListenItem(feed.featured!)}
                      disabled={openingId === feed.featured.id}
                      className="min-h-[44px] px-5 rounded-full bg-[#F2C94C] text-[#141413] font-medium text-sm flex items-center gap-2 hover:brightness-95 active:scale-[0.985] transition-all cursor-pointer whitespace-nowrap disabled:opacity-70"
                    >
                      {openingId === feed.featured.id ? (
                        <Loader2 className="w-4 h-4 animate-spin" />
                      ) : (
                        <Headphones className="w-4 h-4" />
                      )}
                      <span>Open in Odee</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => setPreviewItem(feed.featured)}
                      className="min-h-[44px] px-4 rounded-full bg-white/15 backdrop-blur-sm text-white text-sm font-medium hover:bg-white/25 transition-colors cursor-pointer whitespace-nowrap"
                    >
                      Preview
                    </button>
                  </div>
                </div>
              </section>
            )}

            {/* Interactive Format Filter Bar */}
            <div className="flex items-center justify-between gap-4 flex-wrap">
              <div
                className="inline-flex items-center gap-1 p-1 rounded-xl bg-[var(--cr-wash)]"
                role="tablist"
                aria-label="Filter by format"
              >
                {(
                  [
                    { id: 'all', label: 'All' },
                    { id: 'book', label: 'Books' },
                    { id: 'paper', label: 'Papers' },
                    { id: 'essay', label: 'Essays' },
                  ] as const
                ).map((opt) => {
                  const active = kindFilter === opt.id;
                  return (
                    <button
                      key={opt.id}
                      type="button"
                      role="tab"
                      aria-selected={active}
                      onClick={() => setKindFilter(opt.id)}
                      className={`min-h-[34px] px-3.5 rounded-lg text-xs sm:text-sm font-medium transition-colors cursor-pointer whitespace-nowrap ${
                        active
                          ? 'bg-[var(--cr-surface)] text-[var(--cr-ink)] shadow-xs'
                          : 'text-[var(--cr-muted)] hover:text-[var(--cr-ink)]'
                      }`}
                    >
                      {opt.label}
                    </button>
                  );
                })}
              </div>
              {activeQuery && (
                <button
                  type="button"
                  onClick={handleClearSearch}
                  className="text-xs font-medium text-[var(--cr-muted)] hover:text-[var(--cr-ink)] underline underline-offset-4 cursor-pointer"
                >
                  Clear “{activeQuery}”
                </button>
              )}
            </div>

            {!hasAnyContent && (
              <div className="cr-card p-8 text-center space-y-2">
                <p className="font-heading text-base font-semibold">No picks found for that search</p>
                <p className="text-sm text-[var(--cr-ink-secondary)]">
                  Try a broader term like “constitutional law”, “machine learning”, or “stoicism”.
                </p>
              </div>
            )}

            {/* Books Shelf */}
            {showBooks && feed.books.length > 0 && (
              <section className="space-y-4">
                <div className="flex items-baseline justify-between gap-3">
                  <div className="flex items-center gap-2">
                    <BookOpen className="w-4 h-4" style={{ color: activeTopicMeta.dotColor }} aria-hidden="true" />
                    <h3 className="font-heading text-lg font-semibold text-[var(--cr-ink)]">
                      Books worth hearing
                    </h3>
                  </div>
                  <span className="text-xs text-[var(--cr-muted)] tabular-nums">
                    {feed.books.length} picks
                  </span>
                </div>

                <div className="grid grid-cols-2 sm:grid-cols-4 gap-4 sm:gap-5">
                  {feed.books.slice(0, 8).map((book) => (
                    <button
                      key={book.id}
                      type="button"
                      onClick={() => setPreviewItem(book)}
                      className="group text-left flex flex-col gap-2.5 cursor-pointer focus-visible:outline-2 rounded-xl"
                    >
                      <BookCover item={book} className="w-full aspect-[3/4]" />
                      <div className="space-y-0.5 min-w-0">
                        <p className="text-sm font-medium text-[var(--cr-ink)] leading-snug line-clamp-2 group-hover:underline underline-offset-2">
                          {book.title}
                        </p>
                        <p className="text-xs text-[var(--cr-muted)] truncate">
                          {book.author}
                          {book.year ? ` · ${book.year}` : ''}
                        </p>
                      </div>
                    </button>
                  ))}
                </div>
              </section>
            )}

            {/* New Research Papers Shelf */}
            {showPapers && feed.papers.length > 0 && (
              <section className="space-y-4">
                <div className="flex items-baseline justify-between gap-3">
                  <div className="flex items-center gap-2">
                    <FileText className="w-4 h-4" style={{ color: activeTopicMeta.dotColor }} aria-hidden="true" />
                    <h3 className="font-heading text-lg font-semibold text-[var(--cr-ink)]">
                      New research papers
                    </h3>
                  </div>
                  <span className="text-xs text-[var(--cr-muted)] tabular-nums">
                    {feed.papers.length} open papers
                  </span>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  {feed.papers.slice(0, 6).map((paper) => {
                    const palette = COVER_PALETTES[paper.accentIndex % COVER_PALETTES.length];
                    return (
                      <div
                        key={paper.id}
                        role="button"
                        tabIndex={0}
                        onClick={() => setPreviewItem(paper)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter' || e.key === ' ') {
                            e.preventDefault();
                            setPreviewItem(paper);
                          }
                        }}
                        className="group relative overflow-hidden rounded-2xl bg-[var(--cr-surface)] border border-[var(--cr-hairline)] p-5 flex flex-col justify-between gap-3 hover:border-[var(--cr-hairline-strong)] transition-all cursor-pointer"
                      >
                        <div
                          className="h-1 w-12 rounded-full opacity-90"
                          style={{ background: palette.bg }}
                          aria-hidden="true"
                        />
                        <div className="space-y-2">
                          <div className="flex items-center gap-1.5 text-xs text-[var(--cr-muted)] truncate">
                            <span className="truncate">{paper.sourceName}</span>
                            {paper.year && (
                              <>
                                <span aria-hidden="true">·</span>
                                <span className="tabular-nums shrink-0">{paper.year}</span>
                              </>
                            )}
                          </div>
                          <h4 className="font-serif-read font-semibold text-base leading-snug text-[var(--cr-ink)] line-clamp-2 group-hover:underline underline-offset-2">
                            {paper.title}
                          </h4>
                          <p className="text-xs sm:text-sm text-[var(--cr-ink-secondary)] line-clamp-2 leading-relaxed">
                            {paper.summary}
                          </p>
                        </div>
                        <div className="flex items-center justify-between gap-2 pt-1 text-xs">
                          <span className="text-[var(--cr-muted)] truncate">{paper.author}</span>
                          <span className="font-medium text-[var(--cr-ink)] shrink-0">
                            {paper.readTimeLabel || 'Read brief'}
                          </span>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </section>
            )}

            {/* Essays & Overviews Shelf */}
            {showEssays && feed.essays.length > 0 && (
              <section className="space-y-4">
                <div className="flex items-baseline justify-between gap-3">
                  <div className="flex items-center gap-2">
                    <ScrollText className="w-4 h-4" style={{ color: activeTopicMeta.dotColor }} aria-hidden="true" />
                    <h3 className="font-heading text-lg font-semibold text-[var(--cr-ink)]">
                      Essays to listen to now
                    </h3>
                  </div>
                  <span className="text-xs text-[var(--cr-muted)] tabular-nums">
                    {feed.essays.length} ready
                  </span>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
                  {feed.essays.slice(0, 6).map((essay) => {
                    const palette = COVER_PALETTES[essay.accentIndex % COVER_PALETTES.length];
                    return (
                      <button
                        key={essay.id}
                        type="button"
                        onClick={() => setPreviewItem(essay)}
                        className="group text-left rounded-2xl p-5 flex flex-col justify-between gap-4 min-h-[158px] text-white transition-transform duration-200 hover:-translate-y-0.5 cursor-pointer shadow-[0_8px_24px_rgba(20,20,19,0.12)]"
                        style={{ background: palette.bg }}
                      >
                        <div className="space-y-2">
                          <div
                            className="text-[11px] opacity-90"
                            style={{ color: palette.accent }}
                          >
                            Essay · {essay.readTimeLabel || 'Full audio'}
                          </div>
                          <h4 className="font-serif-read font-semibold text-base leading-snug line-clamp-2">
                            {essay.title}
                          </h4>
                          <p className="text-xs opacity-80 line-clamp-2 leading-relaxed">
                            {essay.summary}
                          </p>
                        </div>
                        <div className="flex items-center gap-1.5 text-xs font-medium opacity-95">
                          <Headphones className="w-3.5 h-3.5" aria-hidden="true" />
                          <span>Open in Odee</span>
                        </div>
                      </button>
                    );
                  })}
                </div>
              </section>
            )}
          </div>
        )}
      </main>

      {/* Preview Bottom Sheet / Modal */}
      {previewItem && (
        <div
          className="fixed inset-0 z-50 bg-black/45 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-4"
          onClick={() => setPreviewItem(null)}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-label={previewItem.title}
            onClick={(e) => e.stopPropagation()}
            className="w-full sm:max-w-lg max-h-[88vh] overflow-y-auto rounded-t-3xl sm:rounded-3xl bg-[var(--cr-surface)] border border-[var(--cr-hairline)] shadow-[var(--cr-shadow-modal)] p-6 space-y-5"
          >
            <div className="w-10 h-1 bg-[var(--cr-hairline-strong)] rounded-full mx-auto -mt-2 sm:hidden" />

            <div className="flex items-start justify-between gap-4">
              <div className="flex items-start gap-4 min-w-0">
                {previewItem.kind === 'book' && (
                  <BookCover item={previewItem} className="w-20 aspect-[3/4] shrink-0" />
                )}
                <div className="space-y-1.5 min-w-0">
                  <div className="flex items-center gap-1.5 text-xs text-[var(--cr-muted)] flex-wrap">
                    <span>{kindLabel(previewItem.kind)}</span>
                    {previewItem.year && (
                      <>
                        <span aria-hidden="true">·</span>
                        <span className="tabular-nums">{previewItem.year}</span>
                      </>
                    )}
                    {previewItem.readTimeLabel && (
                      <>
                        <span aria-hidden="true">·</span>
                        <span>{previewItem.readTimeLabel}</span>
                      </>
                    )}
                  </div>
                  <h2 className="font-serif-read font-semibold text-xl leading-snug text-[var(--cr-ink)]">
                    {previewItem.title}
                  </h2>
                  <p className="text-sm text-[var(--cr-ink-secondary)]">
                    {previewItem.author}
                  </p>
                  <p className="text-xs text-[var(--cr-muted)]">{previewItem.sourceName}</p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setPreviewItem(null)}
                className="min-h-[38px] min-w-[38px] flex items-center justify-center rounded-full text-[var(--cr-muted)] hover:text-[var(--cr-ink)] hover:bg-[var(--cr-wash)] cursor-pointer shrink-0"
                aria-label="Close preview"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <p className="text-sm text-[var(--cr-ink-secondary)] leading-relaxed whitespace-pre-line">
              {previewItem.summary}
            </p>

            {previewItem.subjectTags.length > 0 && (
              <p className="text-xs text-[var(--cr-muted)]">
                {previewItem.subjectTags.join(' · ')}
              </p>
            )}

            <div className="flex flex-wrap items-center gap-2.5 pt-2">
              <button
                type="button"
                onClick={() => void handleListenItem(previewItem)}
                disabled={openingId === previewItem.id}
                className="cr-btn-primary flex-1 sm:flex-none justify-center"
              >
                {openingId === previewItem.id ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin" />
                    <span>Opening...</span>
                  </>
                ) : (
                  <>
                    <Headphones className="w-4 h-4" />
                    <span>Open in Odee</span>
                  </>
                )}
              </button>

              <button
                type="button"
                onClick={() => void handleSaveItem(previewItem)}
                disabled={savingId === previewItem.id || savedIds.has(previewItem.id)}
                className="cr-btn-secondary justify-center"
              >
                {savedIds.has(previewItem.id) ? (
                  <>
                    <BookmarkCheck className="w-4 h-4" />
                    <span>Saved</span>
                  </>
                ) : savingId === previewItem.id ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin" />
                    <span>Saving...</span>
                  </>
                ) : (
                  <>
                    <Bookmark className="w-4 h-4" />
                    <span>Save</span>
                  </>
                )}
              </button>

              {sanitizeExternalUrl(previewItem.externalUrl) && (
                <a
                  href={sanitizeExternalUrl(previewItem.externalUrl)!}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="cr-btn-secondary justify-center"
                >
                  <ExternalLink className="w-4 h-4" />
                  <span>Source</span>
                </a>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
