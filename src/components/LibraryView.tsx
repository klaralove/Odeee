import { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowRight,
  BookOpen,
  ChevronDown,
  FileText,
  Link2,
  Loader2,
  Plus,
  Search,
  Settings2,
  Sparkles,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { extractCourseUrlWithServer } from '../core/apiClient';
import { deleteLibraryItemFromCloud, scheduleLibraryItemSync } from '../core/cloudSync';
import { useToast } from './ToastProvider';
import { estimateLibraryMinutesLeft } from '../core/readerPrefs';
import {
  buildPastedTextSource,
  DEFAULT_WELCOME_SOURCE,
  parseUploadedDocument,
} from '../core/readingSources';
import {
  loadLibraryItems,
  loadSettings,
  loadSourceContent,
  removeLibraryItem,
  saveSourceContent,
  upsertLibraryItem,
  upsertUnfinishedCourse,
} from '../core/storage';
import type { CourseSource, UnfinishedCourseEntry } from '../core/types';

type LibraryFilter = 'all' | 'reading' | 'finished' | 'pdf' | 'epub' | 'website';
type LibrarySort = 'recent' | 'title' | 'progress';

interface LibraryViewProps {
  onOpenReader: (source: CourseSource, startParagraphIndex?: number) => void;
  onOpenSearch: () => void;
  onOpenSettings: () => void;
}

export function LibraryView({
  onOpenReader,
  onOpenSearch,
  onOpenSettings,
}: LibraryViewProps) {
  const { showToast } = useToast();
  const [books, setBooks] = useState<UnfinishedCourseEntry[]>([]);
  const [playbackSpeed, setPlaybackSpeed] = useState<number>(1.0);
  const [loading, setLoading] = useState(true);
  const [fileLoading, setFileLoading] = useState(false);
  const [fileStage, setFileStage] = useState<string>('Reading document pages...');
  const [error, setError] = useState<string | null>(null);
  const [missingBook, setMissingBook] = useState<UnfinishedCourseEntry | null>(null);

  // Search, filter & sort
  const [searchQuery, setSearchQuery] = useState('');
  const [filter, setFilter] = useState<LibraryFilter>('all');
  const [sortBy, setSortBy] = useState<LibrarySort>('recent');

  // Modals & dropdown menu for add actions
  const [showAddMenu, setShowAddMenu] = useState(false);
  const [showPasteModal, setShowPasteModal] = useState(false);
  const [showLinkModal, setShowLinkModal] = useState(false);
  const [pasteTitle, setPasteTitle] = useState('');
  const [pasteContent, setPasteContent] = useState('');
  const [linkInput, setLinkInput] = useState('');
  const [linkLoading, setLinkLoading] = useState(false);

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const reattachInputRef = useRef<HTMLInputElement | null>(null);
  const addMenuRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    void loadLibraryItems().then((res) => {
      setBooks(res);
      setLoading(false);
    });
    void loadSettings().then((s) => setPlaybackSpeed(s.speed || 1.0));
  }, []);

  useEffect(() => {
    if (!showAddMenu) return;
    const handlePointerDown = (e: MouseEvent) => {
      if (addMenuRef.current && !addMenuRef.current.contains(e.target as Node)) {
        setShowAddMenu(false);
      }
    };
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setShowAddMenu(false);
    };
    document.addEventListener('mousedown', handlePointerDown);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handlePointerDown);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [showAddMenu]);

  useEffect(() => {
    if (!showPasteModal && !showLinkModal) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setShowPasteModal(false);
        setShowLinkModal(false);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [showPasteModal, showLinkModal]);

  const filteredBooks = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const list = books.filter((item) => {
      const isFinished =
        Boolean(item.completed) || item.currentParagraph >= item.totalParagraphs;
      if (filter === 'reading' && isFinished) return false;
      if (filter === 'finished' && !isFinished) return false;
      if ((filter === 'pdf' || filter === 'epub' || filter === 'website') && item.type !== filter) {
        return false;
      }
      if (!q) return true;
      return (
        item.title.toLowerCase().includes(q) ||
        (item.fileName && item.fileName.toLowerCase().includes(q)) ||
        (item.url && item.url.toLowerCase().includes(q))
      );
    });

    const sorted = [...list];
    if (sortBy === 'title') {
      sorted.sort((a, b) => a.title.localeCompare(b.title));
    } else if (sortBy === 'progress') {
      sorted.sort((a, b) => {
        const pa = a.totalParagraphs > 0 ? a.currentParagraph / a.totalParagraphs : 0;
        const pb = b.totalParagraphs > 0 ? b.currentParagraph / b.totalParagraphs : 0;
        return pb - pa;
      });
    } else {
      sorted.sort((a, b) => b.updatedAt - a.updatedAt);
    }
    return sorted;
  }, [books, searchQuery, filter, sortBy]);

  const handleFileUpload = async (file: File, reattachTarget?: UnfinishedCourseEntry | null) => {
    setFileLoading(true);
    setFileStage('Reading document pages...');
    setError(null);
    try {
      const parsed = await parseUploadedDocument(file);
      setFileStage('Preparing sections for audio...');
      const finalSource: CourseSource = reattachTarget
        ? {
            ...parsed,
            id: reattachTarget.id,
            title: reattachTarget.title || parsed.title,
          }
        : parsed;

      await saveSourceContent(finalSource);
      const startAt = reattachTarget
        ? Math.min(reattachTarget.currentParagraph, finalSource.paragraphs.length)
        : 1;
      const entry: UnfinishedCourseEntry = {
        id: finalSource.id,
        title: finalSource.title,
        type: finalSource.type,
        fileName: finalSource.fileName,
        currentParagraph: startAt,
        totalParagraphs: finalSource.paragraphs.length,
        updatedAt: Date.now(),
        completed: reattachTarget?.completed ?? false,
      };
      const updated = await upsertLibraryItem(entry);
      await upsertUnfinishedCourse(entry);
      setBooks(updated);
      setMissingBook(null);
      showToast({ message: `Added "${finalSource.title}"`, variant: 'success' });
      onOpenReader(finalSource, startAt);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Could not read document.';
      setError(msg);
      showToast({ message: msg, variant: 'error' });
    } finally {
      setFileLoading(false);
      setFileStage('Reading document pages...');
    }
  };

  const handlePasteSubmit = async () => {
    const trimmed = pasteContent.trim();
    if (!trimmed) return;
    const newSource = buildPastedTextSource(pasteTitle, trimmed);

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
    const updated = await upsertLibraryItem(entry);
    await upsertUnfinishedCourse(entry);
    setBooks(updated);
    setShowPasteModal(false);
    setPasteTitle('');
    setPasteContent('');
    onOpenReader(newSource, 1);
  };

  const handleLinkSubmit = async () => {
    const trimmed = linkInput.trim();
    if (!trimmed) return;
    const normalized = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
    setLinkLoading(true);
    setError(null);
    try {
      const settings = await loadSettings();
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
      const updated = await upsertLibraryItem(entry);
      await upsertUnfinishedCourse(entry);
      setBooks(updated);
      setShowLinkModal(false);
      setLinkInput('');
      onOpenReader(parsed, 1);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not fetch web article.');
    } finally {
      setLinkLoading(false);
    }
  };

  const handleRemove = async (id: string, e: React.MouseEvent) => {
    e.stopPropagation();
    const removed = books.find((b) => b.id === id);
    const next = await removeLibraryItem(id);
    void deleteLibraryItemFromCloud(id);
    setBooks(next);
    if (missingBook?.id === id) setMissingBook(null);

    if (removed) {
      showToast({
        message: `Removed "${removed.title}"`,
        variant: 'info',
        action: {
          label: 'Undo',
          onClick: async () => {
            const restoredList = await upsertLibraryItem(removed);
            await upsertUnfinishedCourse(removed);
            scheduleLibraryItemSync(removed);
            setBooks(restoredList);
          },
        },
      });
    }
  };

  const handleOpenBook = async (item: UnfinishedCourseEntry) => {
    const isFinished =
      Boolean(item.completed) || item.currentParagraph >= item.totalParagraphs;
    const startSection = isFinished ? 1 : item.currentParagraph;
    const cached = await loadSourceContent(item.id);
    if (cached && cached.paragraphs.length > 0) {
      onOpenReader(cached, startSection);
      return;
    }
    if (item.id === DEFAULT_WELCOME_SOURCE.id) {
      onOpenReader(DEFAULT_WELCOME_SOURCE, startSection);
      return;
    }
    if (item.url) {
      try {
        const settings = await loadSettings();
        const extracted = await extractCourseUrlWithServer(
          settings.serverBaseUrl,
          item.url
        );
        await saveSourceContent(extracted);
        onOpenReader(extracted, startSection);
        return;
      } catch {
        // fall through to honest re-attach prompt
      }
    }
    setMissingBook(item);
  };

  return (
    <main
      id="main-content"
      className="flex-1 w-full max-w-[740px] mx-auto px-5 sm:px-6 pt-6 sm:pt-8 pb-28 space-y-6"
    >
      {/* Minimal Header */}
      <header className="flex items-start justify-between gap-4">
        <div className="min-w-0 space-y-0.5">
          <h1 className="font-heading text-2xl sm:text-[28px] font-semibold tracking-tight text-[var(--cr-ink)]">
            Library
          </h1>
          <p className="font-body text-sm text-[var(--cr-muted)]">
            Every book, PDF, EPUB, and article you&rsquo;ve saved.
          </p>
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          <button
            type="button"
            onClick={onOpenSearch}
            className="w-10 h-10 inline-flex items-center justify-center rounded-full text-[var(--cr-ink-secondary)] hover:bg-[var(--cr-wash)] hover:text-[var(--cr-ink)] cursor-pointer transition-colors"
            title="Search everything (⌘K)"
            aria-label="Search everything"
          >
            <Search className="w-[18px] h-[18px]" />
          </button>
          <button
            type="button"
            onClick={onOpenSettings}
            className="w-10 h-10 inline-flex items-center justify-center rounded-full text-[var(--cr-ink-secondary)] hover:bg-[var(--cr-wash)] hover:text-[var(--cr-ink)] cursor-pointer transition-colors"
            title="Settings"
            aria-label="Settings"
          >
            <Settings2 className="w-[18px] h-[18px]" />
          </button>
        </div>
      </header>

      {/* Action Bar: Count + Single Add Dropdown */}
      <div className="flex items-center justify-between gap-3">
        <span className="font-body text-sm text-[var(--cr-muted)] tabular-nums">
          {filteredBooks.length} {filteredBooks.length === 1 ? 'read' : 'reads'}
          {filteredBooks.length !== books.length ? ` of ${books.length}` : ''}
        </span>

        <div className="relative" ref={addMenuRef}>
          <button
            type="button"
            onClick={() => setShowAddMenu((v) => !v)}
            disabled={fileLoading}
            aria-haspopup="menu"
            aria-expanded={showAddMenu}
            className="cr-btn-primary !min-h-[38px] !px-4 text-xs inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 disabled:opacity-60"
          >
            {fileLoading ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" />
            ) : (
              <Plus className="w-3.5 h-3.5 shrink-0" />
            )}
            <span>{fileLoading ? fileStage : 'Add'}</span>
            <ChevronDown
              className={`w-3.5 h-3.5 shrink-0 transition-transform duration-150 ${
                showAddMenu ? 'rotate-180' : ''
              }`}
            />
          </button>

          {showAddMenu && (
            <div
              role="menu"
              className="absolute right-0 top-full mt-2 w-56 rounded-2xl border border-[var(--cr-hairline)] bg-[var(--cr-surface)] p-1.5 z-40 space-y-0.5"
              style={{ boxShadow: 'var(--cr-shadow-modal)' }}
            >
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  setShowAddMenu(false);
                  fileInputRef.current?.click();
                }}
                disabled={fileLoading}
                className="w-full h-10 flex items-center gap-2.5 px-3 rounded-xl hover:bg-[var(--cr-wash)] text-left font-body text-xs font-medium text-[var(--cr-ink)] cursor-pointer transition-colors disabled:opacity-60"
              >
                <Upload className="w-4 h-4 shrink-0 text-[var(--cr-ink-secondary)]" />
                <span>Upload PDF / EPUB</span>
              </button>

              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  setShowAddMenu(false);
                  setShowPasteModal(true);
                }}
                className="w-full h-10 flex items-center gap-2.5 px-3 rounded-xl hover:bg-[var(--cr-wash)] text-left font-body text-xs font-medium text-[var(--cr-ink)] cursor-pointer transition-colors"
              >
                <FileText className="w-4 h-4 shrink-0 text-[var(--cr-ink-secondary)]" />
                <span>Paste text</span>
              </button>

              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  setShowAddMenu(false);
                  setShowLinkModal(true);
                }}
                className="w-full h-10 flex items-center gap-2.5 px-3 rounded-xl hover:bg-[var(--cr-wash)] text-left font-body text-xs font-medium text-[var(--cr-ink)] cursor-pointer transition-colors"
              >
                <Link2 className="w-4 h-4 shrink-0 text-[var(--cr-ink-secondary)]" />
                <span>Add article link</span>
              </button>
            </div>
          )}
        </div>
      </div>

      {/* Filter & Search Bar */}
      {books.length > 0 && (
        <div className="space-y-3">
          <div className="flex flex-col sm:flex-row gap-2">
            <div className="relative flex-1">
              <Search className="w-4 h-4 absolute left-3.5 top-1/2 -translate-y-1/2 text-[var(--cr-muted)]" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Filter by title, filename, or link..."
                className="cr-input pl-10 text-sm w-full"
              />
            </div>
            <select
              aria-label="Sort library"
              value={sortBy}
              onChange={(e) => setSortBy(e.target.value as LibrarySort)}
              className="h-[42px] px-3.5 bg-[var(--cr-surface)] border border-[var(--cr-hairline-strong)] rounded-xl font-label text-xs text-[var(--cr-ink)] cursor-pointer"
            >
              <option value="recent">Recent</option>
              <option value="title">Title A–Z</option>
              <option value="progress">Progress</option>
            </select>
          </div>

          <div className="flex items-center gap-1 overflow-x-auto pb-0.5" role="group" aria-label="Filter reads">
            {(
              [
                { id: 'all', label: 'All' },
                { id: 'reading', label: 'In progress' },
                { id: 'finished', label: 'Finished' },
                { id: 'pdf', label: 'PDF' },
                { id: 'epub', label: 'EPUB' },
                { id: 'website', label: 'Web' },
              ] as const
            ).map((chip) => (
              <button
                key={chip.id}
                type="button"
                onClick={() => setFilter(chip.id)}
                className={`px-3 py-1.5 rounded-full font-label text-xs whitespace-nowrap shrink-0 cursor-pointer transition-colors ${
                  filter === chip.id
                    ? 'bg-[var(--cr-ink)] text-[var(--cr-surface)]'
                    : 'text-[var(--cr-muted)] hover:bg-[var(--cr-wash)] hover:text-[var(--cr-ink)]'
                }`}
              >
                {chip.label}
              </button>
            ))}
          </div>
        </div>
      )}

      {error && (
        <div className="text-xs text-[var(--cr-ink)] bg-[var(--cr-highlight-soft)] border border-[var(--cr-hairline)] px-4 py-3 rounded-xl">
          {error}
        </div>
      )}

      {/* Missing Local File Re-attach Banner */}
      {missingBook && (
        <div className="rounded-2xl p-4 bg-[var(--cr-highlight-soft)] border border-[var(--cr-hairline-strong)] flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="space-y-0.5 min-w-0">
            <p className="font-heading text-sm font-semibold text-[var(--cr-ink)]">
              Re-add this file to keep listening
            </p>
            <p className="font-body text-xs text-[var(--cr-ink-secondary)]">
              Drop &ldquo;{missingBook.fileName || missingBook.title}&rdquo; back in to resume at Section{' '}
              {missingBook.currentParagraph}.
            </p>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => reattachInputRef.current?.click()}
              className="cr-btn-primary !min-h-[36px] !px-3.5 text-xs inline-flex items-center gap-1.5"
            >
              <Upload className="w-3.5 h-3.5" />
              <span>Re-add file</span>
            </button>
            <button
              type="button"
              onClick={() => setMissingBook(null)}
              aria-label="Dismiss"
              className="p-1.5 rounded-full hover:bg-[var(--cr-surface)] text-[var(--cr-muted)] cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>
      )}

      {/* Hidden File Inputs */}
      <input
        ref={fileInputRef}
        type="file"
        accept=".pdf,.epub"
        className="hidden"
        onChange={(e) => {
          const f = e.target.files?.[0];
          if (f) void handleFileUpload(f, null);
          e.target.value = '';
        }}
      />
      <input
        ref={reattachInputRef}
        type="file"
        accept=".pdf,.epub"
        className="hidden"
        onChange={(e) => {
          const f = e.target.files?.[0];
          if (f) void handleFileUpload(f, missingBook);
          e.target.value = '';
        }}
      />

      {/* Hairline Reading List */}
      <div>
        {loading ? (
          <div
            className="divide-y divide-[var(--cr-hairline)] border-t border-b border-[var(--cr-hairline)]"
            aria-busy="true"
            aria-label="Loading library"
          >
            {[0, 1, 2].map((i) => (
              <div
                key={i}
                className="py-5 flex items-center justify-between gap-4 animate-pulse"
              >
                <div className="min-w-0 flex-1 space-y-2.5">
                  <div className="h-4 w-3/4 max-w-xs rounded-full bg-[var(--cr-wash)]" />
                  <div className="h-3 w-40 rounded-full bg-[var(--cr-wash)]" />
                  <div className="h-[2px] w-44 rounded-full bg-[var(--cr-wash)]" />
                </div>
                <div className="h-8 w-20 rounded-full bg-[var(--cr-wash)] shrink-0" />
              </div>
            ))}
          </div>
        ) : books.length === 0 ? (
          <div className="py-12 border-t border-b border-[var(--cr-hairline)] text-center space-y-3">
            <BookOpen className="w-7 h-7 mx-auto text-[var(--cr-muted)]" />
            <div className="space-y-1">
              <h3 className="font-heading text-base font-semibold text-[var(--cr-ink)]">
                Nothing queued yet
              </h3>
              <p className="font-body text-sm text-[var(--cr-muted)] max-w-sm mx-auto">
                Add a PDF, EPUB, article link, or pasted text—or try the Welcome Guide.
              </p>
            </div>
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              className="cr-btn-primary !min-h-[38px] !px-4 text-xs inline-flex items-center gap-1.5"
            >
              <Upload className="w-3.5 h-3.5" />
              <span>Add your first read</span>
            </button>
          </div>
        ) : filteredBooks.length === 0 ? (
          <div className="py-10 border-t border-b border-[var(--cr-hairline)] text-center space-y-2">
            <p className="font-heading text-sm font-medium text-[var(--cr-ink)]">
              No matching reads
            </p>
            <button
              type="button"
              onClick={() => {
                setSearchQuery('');
                setFilter('all');
              }}
              className="font-label text-xs text-[var(--cr-muted)] hover:text-[var(--cr-ink)] underline cursor-pointer"
            >
              Clear filters
            </button>
          </div>
        ) : (
          <div className="divide-y divide-[var(--cr-hairline)] border-t border-b border-[var(--cr-hairline)]">
            {filteredBooks.map((item) => {
              const isFinished =
                Boolean(item.completed) || item.currentParagraph >= item.totalParagraphs;
              const percent = isFinished
                ? 100
                : Math.round((item.currentParagraph / item.totalParagraphs) * 100);
              const formatLabel =
                item.type === 'pdf' ? 'PDF' : item.type === 'epub' ? 'EPUB' : 'Article';

              return (
                <div
                  key={item.id}
                  onClick={() => void handleOpenBook(item)}
                  className="py-4 sm:py-5 flex items-center justify-between gap-4 cursor-pointer group"
                >
                  <div className="min-w-0 flex-1 space-y-1.5">
                    <h3 className="font-heading text-[15px] sm:text-base font-medium text-[var(--cr-ink)] truncate group-hover:opacity-75 transition-opacity">
                      {item.title}
                    </h3>

                    <div className="text-xs font-body text-[var(--cr-muted)] tabular-nums">
                      <span>{formatLabel}</span>
                      <span aria-hidden="true"> &middot; </span>
                      {isFinished ? (
                        <span className="text-[var(--cr-ink-secondary)] font-medium">Finished</span>
                      ) : (
                        <>
                          <span>
                            Section {item.currentParagraph} of {item.totalParagraphs}
                          </span>
                          <span aria-hidden="true"> &middot; </span>
                          <span>{percent}%</span>
                          <span aria-hidden="true"> &middot; </span>
                          <span>
                            ~{estimateLibraryMinutesLeft(item.currentParagraph, item.totalParagraphs, playbackSpeed)}m left
                          </span>
                        </>
                      )}
                    </div>

                    <div className="w-44 max-w-full bg-[var(--cr-hairline)] h-[2px] rounded-full overflow-hidden">
                      <div
                        className={`h-full rounded-full transition-all duration-300 ${
                          isFinished ? 'bg-[var(--cr-yellow)]' : 'bg-[var(--cr-ink)]'
                        }`}
                        style={{ width: `${Math.max(4, percent)}%` }}
                      />
                    </div>
                  </div>

                  <div className="flex items-center gap-1.5 shrink-0">
                    <button
                      type="button"
                      onClick={(e) => void handleRemove(item.id, e)}
                      className="w-9 h-9 rounded-full inline-flex items-center justify-center text-[var(--cr-muted)] hover:bg-[var(--cr-wash)] hover:text-[var(--cr-ink)] cursor-pointer transition-colors"
                      title="Remove from library"
                      aria-label={`Remove ${item.title}`}
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                    <button
                      type="button"
                      className="h-8 px-3.5 rounded-full bg-[var(--cr-wash)] group-hover:bg-[var(--cr-ink)] group-hover:text-[var(--cr-surface)] text-[var(--cr-ink)] font-label text-xs inline-flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap"
                    >
                      <span>{isFinished ? 'Listen again' : 'Read'}</span>
                      <ArrowRight className="w-3 h-3" />
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Paste Text Modal */}
      {showPasteModal && (
        <div
          className="fixed inset-0 z-50 bg-black/35 backdrop-blur-xs flex items-center justify-center p-4"
          onClick={() => setShowPasteModal(false)}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-label="Paste text"
            onClick={(e) => e.stopPropagation()}
            className="cr-modal w-full max-w-lg p-6 space-y-4"
          >
            <div className="flex items-center justify-between">
              <h3 className="font-heading text-base font-semibold text-[var(--cr-ink)]">
                Paste text to listen
              </h3>
              <button
                type="button"
                onClick={() => setShowPasteModal(false)}
                className="p-1.5 rounded-full hover:bg-[var(--cr-wash)] text-[var(--cr-muted)] hover:text-[var(--cr-ink)] cursor-pointer"
                aria-label="Close"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="space-y-3">
              <div>
                <label className="font-label text-xs text-[var(--cr-ink-secondary)] block mb-1.5">
                  Title (optional)
                </label>
                <input
                  type="text"
                  placeholder="Chapter 3 notes"
                  value={pasteTitle}
                  onChange={(e) => setPasteTitle(e.target.value)}
                  className="cr-input text-sm w-full"
                />
              </div>
              <div>
                <label className="font-label text-xs text-[var(--cr-ink-secondary)] block mb-1.5">
                  Content
                </label>
                <textarea
                  rows={6}
                  placeholder="Paste article, report, or notes..."
                  value={pasteContent}
                  onChange={(e) => setPasteContent(e.target.value)}
                  className="cr-input text-sm w-full font-body resize-y"
                />
              </div>
            </div>
            <div className="flex items-center justify-end gap-2 pt-1">
              <button
                type="button"
                onClick={() => setShowPasteModal(false)}
                className="cr-btn-secondary !min-h-[38px] text-xs"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={!pasteContent.trim()}
                onClick={() => void handlePasteSubmit()}
                className="cr-btn-primary !min-h-[38px] text-xs disabled:opacity-40"
              >
                Save &amp; Listen
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Article Link Modal */}
      {showLinkModal && (
        <div
          className="fixed inset-0 z-50 bg-black/35 backdrop-blur-xs flex items-center justify-center p-4"
          onClick={() => setShowLinkModal(false)}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-label="Add article link"
            onClick={(e) => e.stopPropagation()}
            className="cr-modal w-full max-w-md p-6 space-y-4"
          >
            <div className="flex items-center justify-between">
              <h3 className="font-heading text-base font-semibold text-[var(--cr-ink)]">
                Add article link
              </h3>
              <button
                type="button"
                onClick={() => setShowLinkModal(false)}
                className="p-1.5 rounded-full hover:bg-[var(--cr-wash)] text-[var(--cr-muted)] hover:text-[var(--cr-ink)] cursor-pointer"
                aria-label="Close"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="space-y-2">
              <label className="font-label text-xs text-[var(--cr-ink-secondary)] block">
                Webpage URL
              </label>
              <input
                type="url"
                placeholder="https://example.com/article"
                value={linkInput}
                onChange={(e) => setLinkInput(e.target.value)}
                className="cr-input text-sm w-full"
              />
            </div>
            <div className="flex items-center justify-end gap-2 pt-1">
              <button
                type="button"
                onClick={() => setShowLinkModal(false)}
                className="cr-btn-secondary !min-h-[38px] text-xs"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={linkLoading || !linkInput.trim()}
                onClick={() => void handleLinkSubmit()}
                className="cr-btn-primary !min-h-[38px] text-xs disabled:opacity-40 inline-flex items-center gap-1.5"
              >
                {linkLoading && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                <span>{linkLoading ? 'Fetching article...' : 'Fetch & Listen'}</span>
              </button>
            </div>
          </div>
        </div>
      )}
    </main>
  );
}
