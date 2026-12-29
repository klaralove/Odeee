import { useEffect, useMemo, useState } from 'react';
import {
  ArrowRight,
  Award,
  BookOpen,
  Clock,
  Copy,
  Download,
  FileText,
  MessageSquare,
  PencilLine,
  Search,
  Settings2,
  Trash2,
} from 'lucide-react';
import { StudyCalendar } from './StudyCalendar';
import { useToast } from './ToastProvider';
import { deleteNoteFromCloud, pushNoteToCloud } from '../core/cloudSync';
import {
  loadBookStudyTotals,
  loadChatThreadsSync,
  loadLibraryItems,
  loadNotes,
  loadQuizHistory,
  loadSourceContent,
  loadStudyLog,
  saveNotesList,
} from '../core/storage';
import {
  downloadMarkdownFile,
  formatNotesAsMarkdown,
  loadNoteComments,
  saveNoteComment,
  type NoteCommentsMap,
} from '../core/readerPrefs';
import { DEFAULT_WELCOME_SOURCE } from '../core/readingSources';
import type {
  BookStudyEntry,
  CourseSource,
  QuizAttempt,
  SavedNote,
  StudyLog,
  UnfinishedCourseEntry,
} from '../core/types';

export type NotebookTab = 'notes' | 'chats' | 'activity';

interface HistoryViewProps {
  initialTab?: NotebookTab;
  onTabChange?: (tab: NotebookTab) => void;
  onOpenReader: (source: CourseSource, startParagraphIndex?: number) => void;
  onOpenGeneralChat: () => void;
  onOpenSearch: () => void;
  onOpenSettings: () => void;
}

export function HistoryView({
  initialTab = 'notes',
  onTabChange,
  onOpenReader,
  onOpenGeneralChat,
  onOpenSearch,
  onOpenSettings,
}: HistoryViewProps) {
  const { showToast } = useToast();
  const [activeTab, setActiveTab] = useState<NotebookTab>(initialTab);
  const [notes, setNotes] = useState<SavedNote[]>([]);
  const [books, setBooks] = useState<UnfinishedCourseEntry[]>([]);
  const [studyLog, setStudyLog] = useState<StudyLog>({});
  const [bookStudy, setBookStudy] = useState<Record<string, BookStudyEntry>>({});
  const [quizHistory, setQuizHistory] = useState<QuizAttempt[]>([]);
  const [searchQuery, setSearchQuery] = useState('');
  const [bookFilter, setBookFilter] = useState<string>('all');
  const [chatSearch, setChatSearch] = useState('');
  const [noteComments, setNoteComments] = useState<NoteCommentsMap>(() => loadNoteComments());
  const [editingNoteId, setEditingNoteId] = useState<string | null>(null);
  const [commentDraft, setCommentDraft] = useState('');

  useEffect(() => {
    setActiveTab(initialTab);
  }, [initialTab]);

  useEffect(() => {
    void loadNotes().then(setNotes);
    void loadLibraryItems().then(setBooks);
    void loadStudyLog().then(setStudyLog);
    void loadBookStudyTotals().then(setBookStudy);
    void loadQuizHistory().then(setQuizHistory);
  }, []);

  const selectTab = (tab: NotebookTab) => {
    setActiveTab(tab);
    onTabChange?.(tab);
  };

  const handleDeleteNote = async (id: string) => {
    const removed = notes.find((n) => n.id === id);
    const removedIndex = notes.findIndex((n) => n.id === id);
    const next = notes.filter((n) => n.id !== id);
    setNotes(next);
    await saveNotesList(next);
    void deleteNoteFromCloud(id);

    if (removed) {
      showToast({
        message: 'Note removed from Notebook',
        variant: 'info',
        action: {
          label: 'Undo',
          onClick: async () => {
            const latest = await loadNotes();
            if (latest.some((n) => n.id === removed.id)) return;
            const restored = [...latest];
            restored.splice(Math.max(0, Math.min(removedIndex, restored.length)), 0, removed);
            setNotes(restored);
            await saveNotesList(restored);
            void pushNoteToCloud(removed);
          },
        },
      });
    }
  };

  const threads = useMemo(() => loadChatThreadsSync(), [activeTab]);

  const bookTitleMap = useMemo(() => {
    const map = new Map<string, string>();
    for (const b of books) map.set(b.id, b.title);
    map.set(DEFAULT_WELCOME_SOURCE.id, DEFAULT_WELCOME_SOURCE.title);
    return map;
  }, [books]);

  const noteBookOptions = useMemo(() => {
    const unique = new Map<string, string>();
    for (const n of notes) unique.set(n.sourceId, n.sourceTitle);
    return Array.from(unique.entries());
  }, [notes]);

  const filteredNotes = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return notes.filter((n) => {
      if (bookFilter !== 'all' && n.sourceId !== bookFilter) return false;
      if (!q) return true;
      return (
        n.excerpt.toLowerCase().includes(q) ||
        n.sourceTitle.toLowerCase().includes(q) ||
        (n.headingContext && n.headingContext.toLowerCase().includes(q)) ||
        (noteComments[n.id] && noteComments[n.id].toLowerCase().includes(q))
      );
    });
  }, [notes, searchQuery, bookFilter, noteComments]);

  const handleSaveTakeaway = (noteId: string) => {
    const next = saveNoteComment(noteId, commentDraft);
    setNoteComments(next);
    setEditingNoteId(null);
    setCommentDraft('');
    showToast({
      message: commentDraft.trim() ? 'Takeaway saved' : 'Takeaway removed',
      variant: 'success',
    });
  };

  const handleCopyMarkdown = async () => {
    if (filteredNotes.length === 0) return;
    const title =
      bookFilter !== 'all'
        ? `${noteBookOptions.find(([id]) => id === bookFilter)?.[1] || 'Book'} — Notes`
        : 'Odee Highlights & Notes';
    const md = formatNotesAsMarkdown(filteredNotes, noteComments, title);
    try {
      await navigator.clipboard.writeText(md);
      showToast({ message: 'Copied notes as Markdown', variant: 'success' });
    } catch {
      downloadMarkdownFile('odee-notes.md', md);
      showToast({ message: 'Downloaded Markdown file', variant: 'success' });
    }
  };

  const handleDownloadMarkdown = () => {
    if (filteredNotes.length === 0) return;
    const activeTitle =
      bookFilter !== 'all'
        ? noteBookOptions.find(([id]) => id === bookFilter)?.[1] || 'odee-notes'
        : 'odee-notes';
    const md = formatNotesAsMarkdown(
      filteredNotes,
      noteComments,
      bookFilter !== 'all' ? `${activeTitle} — Notes` : 'Odee Highlights & Notes'
    );
    const slug = activeTitle
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-|-$/g, '')
      .slice(0, 48);
    downloadMarkdownFile(`${slug || 'odee-notes'}.md`, md);
    showToast({ message: 'Downloaded .md file', variant: 'success' });
  };

  const threadSummaries = useMemo(() => {
    const q = chatSearch.trim().toLowerCase();
    return Object.entries(threads)
      .map(([threadId, msgs]) => {
        const title =
          threadId === 'general'
            ? 'General Chat'
            : bookTitleMap.get(threadId) || 'Saved Book Chat';
        const lastMsg = msgs[msgs.length - 1];
        return { threadId, title, msgs, lastMsg };
      })
      .filter((t) => {
        if (!q) return true;
        return (
          t.title.toLowerCase().includes(q) ||
          t.msgs.some((m) => m.text.toLowerCase().includes(q))
        );
      })
      .sort((a, b) => (b.lastMsg?.timestamp || 0) - (a.lastMsg?.timestamp || 0));
  }, [threads, bookTitleMap, chatSearch]);

  const topStudiedBooks = useMemo(() => {
    return Object.values(bookStudy).sort((a, b) => b.minutes - a.minutes).slice(0, 6);
  }, [bookStudy]);

  const todayKey = useMemo(() => {
    const d = new Date();
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  }, []);

  const todayMinutes = Math.round((studyLog[todayKey] || 0) * 10) / 10;
  const totalMinutes = useMemo(() => {
    const vals = Object.values(studyLog);
    return Math.round(vals.reduce((acc, m) => acc + (typeof m === 'number' ? m : 0), 0) * 10) / 10;
  }, [studyLog]);

  return (
    <main
      id="main-content"
      className="flex-1 w-full max-w-[740px] mx-auto px-5 sm:px-6 pt-6 sm:pt-8 pb-28 space-y-6"
    >
      {/* Minimal Header */}
      <header className="flex items-start justify-between gap-4">
        <div className="min-w-0 space-y-0.5">
          <h1 className="font-heading text-2xl sm:text-[28px] font-semibold tracking-tight text-[var(--cr-ink)]">
            Notebook
          </h1>
          <p className="font-body text-sm text-[var(--cr-muted)]">
            Notes, saved chats, quizzes, and listening activity.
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

      {/* Quiet Segmented Tab Switcher */}
      <div
        className="inline-flex items-center p-1 bg-[var(--cr-wash)] rounded-full gap-0.5 max-w-full overflow-x-auto"
        role="tablist"
        aria-label="Notebook sections"
      >
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === 'notes'}
          onClick={() => selectTab('notes')}
          className={`px-3.5 py-1.5 rounded-full font-label text-xs cursor-pointer transition-colors inline-flex items-center gap-1.5 whitespace-nowrap ${
            activeTab === 'notes'
              ? 'bg-[var(--cr-surface)] text-[var(--cr-ink)] shadow-xs'
              : 'text-[var(--cr-muted)] hover:text-[var(--cr-ink)]'
          }`}
        >
          <FileText className="w-3.5 h-3.5 shrink-0" />
          <span>Notes ({notes.length})</span>
        </button>

        <button
          type="button"
          role="tab"
          aria-selected={activeTab === 'chats'}
          onClick={() => selectTab('chats')}
          className={`px-3.5 py-1.5 rounded-full font-label text-xs cursor-pointer transition-colors inline-flex items-center gap-1.5 whitespace-nowrap ${
            activeTab === 'chats'
              ? 'bg-[var(--cr-surface)] text-[var(--cr-ink)] shadow-xs'
              : 'text-[var(--cr-muted)] hover:text-[var(--cr-ink)]'
          }`}
        >
          <MessageSquare className="w-3.5 h-3.5 shrink-0" />
          <span>Chats ({threadSummaries.length})</span>
        </button>

        <button
          type="button"
          role="tab"
          aria-selected={activeTab === 'activity'}
          onClick={() => selectTab('activity')}
          className={`px-3.5 py-1.5 rounded-full font-label text-xs cursor-pointer transition-colors inline-flex items-center gap-1.5 whitespace-nowrap ${
            activeTab === 'activity'
              ? 'bg-[var(--cr-surface)] text-[var(--cr-ink)] shadow-xs'
              : 'text-[var(--cr-muted)] hover:text-[var(--cr-ink)]'
          }`}
        >
          <Clock className="w-3.5 h-3.5 shrink-0" />
          <span>Activity</span>
        </button>
      </div>

      {/* Tab 1: Notes & Highlights */}
      {activeTab === 'notes' && (
        <div className="space-y-4">
          {notes.length > 0 && (
            <div className="space-y-2">
              <div className="flex flex-col sm:flex-row gap-2">
                <div className="relative flex-1">
                  <Search className="w-4 h-4 absolute left-3.5 top-1/2 -translate-y-1/2 text-[var(--cr-muted)]" />
                  <input
                    type="text"
                    placeholder="Search notes, takeaways, or titles..."
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    className="cr-input pl-10 text-sm w-full"
                  />
                </div>
                {noteBookOptions.length > 1 && (
                  <select
                    aria-label="Filter notes by read"
                    value={bookFilter}
                    onChange={(e) => setBookFilter(e.target.value)}
                    className="h-[44px] px-3.5 bg-[var(--cr-surface)] border border-[var(--cr-hairline-strong)] rounded-xl font-label text-xs text-[var(--cr-ink)] max-w-[200px] truncate cursor-pointer"
                  >
                    <option value="all">All reads</option>
                    {noteBookOptions.map(([id, title]) => (
                      <option key={id} value={id}>
                        {title}
                      </option>
                    ))}
                  </select>
                )}
              </div>

              {filteredNotes.length > 0 && (
                <div className="flex items-center justify-end gap-1.5">
                  <button
                    type="button"
                    onClick={() => void handleCopyMarkdown()}
                    className="h-7 px-2.5 rounded-full text-[var(--cr-muted)] hover:bg-[var(--cr-wash)] hover:text-[var(--cr-ink)] font-label text-[11px] inline-flex items-center gap-1 cursor-pointer transition-colors"
                    title="Copy filtered notes as Markdown"
                  >
                    <Copy className="w-3 h-3" />
                    <span>Copy Markdown</span>
                  </button>
                  <button
                    type="button"
                    onClick={handleDownloadMarkdown}
                    className="h-7 px-2.5 rounded-full text-[var(--cr-muted)] hover:bg-[var(--cr-wash)] hover:text-[var(--cr-ink)] font-label text-[11px] inline-flex items-center gap-1 cursor-pointer transition-colors"
                    title="Download filtered notes as .md file"
                  >
                    <Download className="w-3 h-3" />
                    <span>Export .md</span>
                  </button>
                </div>
              )}
            </div>
          )}

          {filteredNotes.length === 0 ? (
            <div className="py-12 border-t border-b border-[var(--cr-hairline)] text-center space-y-2">
              <FileText className="w-7 h-7 mx-auto text-[var(--cr-muted)]" />
              <h3 className="font-heading text-base font-semibold text-[var(--cr-ink)]">
                {notes.length === 0 ? 'No notes saved yet' : 'No matching notes found'}
              </h3>
              <p className="font-body text-sm text-[var(--cr-muted)] max-w-sm mx-auto">
                While listening, say &ldquo;note this&rdquo; or tap <strong>Save note</strong> on any section to keep highlights here.
              </p>
            </div>
          ) : (
            <div className="divide-y divide-[var(--cr-hairline)] border-t border-b border-[var(--cr-hairline)]">
              {filteredNotes.map((note) => (
                <div key={note.id} className="py-5 space-y-2.5">
                  <div className="flex items-center justify-between gap-2 text-xs font-body text-[var(--cr-muted)] tabular-nums">
                    <span className="font-medium text-[var(--cr-ink)] truncate">
                      {note.sourceTitle}
                    </span>
                    <span className="shrink-0">Section {note.paragraphIndex}</span>
                  </div>

                  <p className="font-serif-read text-[16px] text-[var(--cr-ink)] whitespace-pre-wrap leading-relaxed">
                    &ldquo;{note.excerpt}&rdquo;
                  </p>

                  {editingNoteId === note.id ? (
                    <div className="space-y-2 pt-1">
                      <textarea
                        rows={2}
                        autoFocus
                        value={commentDraft}
                        onChange={(e) => setCommentDraft(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === 'Escape') {
                            setEditingNoteId(null);
                            setCommentDraft('');
                          } else if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) {
                            e.preventDefault();
                            handleSaveTakeaway(note.id);
                          }
                        }}
                        placeholder="Add your own takeaway or how you'll apply this..."
                        className="cr-input w-full text-xs font-body resize-y"
                      />
                      <div className="flex items-center justify-end gap-1.5">
                        <button
                          type="button"
                          onClick={() => {
                            setEditingNoteId(null);
                            setCommentDraft('');
                          }}
                          className="h-7 px-3 rounded-full text-xs font-label text-[var(--cr-muted)] hover:bg-[var(--cr-wash)] hover:text-[var(--cr-ink)] cursor-pointer"
                        >
                          Cancel
                        </button>
                        <button
                          type="button"
                          onClick={() => handleSaveTakeaway(note.id)}
                          className="h-7 px-3 rounded-full bg-[var(--cr-ink)] text-[var(--cr-surface)] text-xs font-label cursor-pointer hover:opacity-90"
                        >
                          Save takeaway
                        </button>
                      </div>
                    </div>
                  ) : noteComments[note.id] ? (
                    <p className="font-body text-xs text-[var(--cr-ink-secondary)] bg-[var(--cr-wash)] px-3 py-2 rounded-xl whitespace-pre-wrap">
                      {noteComments[note.id]}
                    </p>
                  ) : null}

                  <div className="flex items-center justify-between pt-1 text-xs">
                    <span className="font-body text-[11px] text-[var(--cr-muted)] tabular-nums">
                      {new Date(note.createdAt).toLocaleDateString()}
                    </span>

                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => {
                          setEditingNoteId(note.id);
                          setCommentDraft(noteComments[note.id] || '');
                        }}
                        className="h-8 px-2.5 rounded-full inline-flex items-center gap-1 hover:bg-[var(--cr-wash)] text-[var(--cr-muted)] hover:text-[var(--cr-ink)] font-label text-[11px] cursor-pointer transition-colors"
                        title={noteComments[note.id] ? 'Edit takeaway' : 'Add takeaway'}
                      >
                        <PencilLine className="w-3.5 h-3.5" />
                        <span>{noteComments[note.id] ? 'Edit' : 'Add note'}</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleDeleteNote(note.id)}
                        className="w-8 h-8 rounded-full inline-flex items-center justify-center hover:bg-[var(--cr-wash)] text-[var(--cr-muted)] hover:text-[var(--cr-ink)] cursor-pointer transition-colors"
                        title="Delete note"
                        aria-label="Delete note"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          void (async () => {
                            const cached = await loadSourceContent(note.sourceId);
                            if (cached && cached.paragraphs.length > 0) {
                              onOpenReader(cached, note.paragraphIndex);
                              return;
                            }
                            if (note.sourceId === DEFAULT_WELCOME_SOURCE.id) {
                              onOpenReader(DEFAULT_WELCOME_SOURCE, note.paragraphIndex);
                              return;
                            }
                            const src: CourseSource = {
                              id: note.sourceId,
                              title: note.sourceTitle,
                              type: note.sourceType,
                              url: note.sourceUrl,
                              paragraphs: [
                                {
                                  index: note.paragraphIndex,
                                  id: `p-${note.paragraphIndex}`,
                                  kind: 'paragraph',
                                  rawText: note.excerpt,
                                },
                              ],
                            };
                            onOpenReader(src, note.paragraphIndex);
                          })();
                        }}
                        className="h-8 px-3 rounded-full bg-[var(--cr-wash)] hover:bg-[var(--cr-ink)] hover:text-[var(--cr-surface)] text-[var(--cr-ink)] font-label text-xs inline-flex items-center gap-1 cursor-pointer transition-colors"
                      >
                        <span>Open section</span>
                        <ArrowRight className="w-3 h-3" />
                      </button>
                    </div>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Tab 2: Scoped Per-Book Chat Threads */}
      {activeTab === 'chats' && (
        <div className="space-y-4">
          <div className="relative">
            <Search className="w-4 h-4 absolute left-3.5 top-1/2 -translate-y-1/2 text-[var(--cr-muted)]" />
            <input
              type="text"
              placeholder="Search conversations by title or message..."
              value={chatSearch}
              onChange={(e) => setChatSearch(e.target.value)}
              className="cr-input pl-10 text-sm w-full"
            />
          </div>

          {threadSummaries.length === 0 ? (
            <div className="py-12 border-t border-b border-[var(--cr-hairline)] text-center space-y-2">
              <MessageSquare className="w-7 h-7 mx-auto text-[var(--cr-muted)]" />
              <h3 className="font-heading text-base font-semibold text-[var(--cr-ink)]">
                No matching conversations
              </h3>
              <p className="font-body text-sm text-[var(--cr-muted)] max-w-sm mx-auto">
                Each read keeps its own conversation thread with Odee.
              </p>
            </div>
          ) : (
            <div className="divide-y divide-[var(--cr-hairline)] border-t border-b border-[var(--cr-hairline)]">
              {threadSummaries.map((thread) => (
                <div
                  key={thread.threadId}
                  onClick={() => {
                    if (thread.threadId === 'general') {
                      onOpenGeneralChat();
                      return;
                    }
                    void (async () => {
                      const cached = await loadSourceContent(thread.threadId);
                      if (cached && cached.paragraphs.length > 0) {
                        onOpenReader(cached, 1);
                        return;
                      }
                      if (thread.threadId === DEFAULT_WELCOME_SOURCE.id) {
                        onOpenReader(DEFAULT_WELCOME_SOURCE, 1);
                        return;
                      }
                      onOpenGeneralChat();
                    })();
                  }}
                  className="py-4 cursor-pointer flex items-center justify-between gap-4 group"
                >
                  <div className="min-w-0 flex-1 space-y-1">
                    <div className="flex items-center gap-2 text-xs font-body text-[var(--cr-muted)]">
                      {thread.threadId === 'general' ? (
                        <MessageSquare className="w-3.5 h-3.5 text-[var(--cr-ink-secondary)] shrink-0" />
                      ) : (
                        <BookOpen className="w-3.5 h-3.5 text-[var(--cr-ink-secondary)] shrink-0" />
                      )}
                      <span className="font-heading text-sm font-medium text-[var(--cr-ink)] truncate group-hover:opacity-75 transition-opacity">
                        {thread.title}
                      </span>
                      <span aria-hidden="true">&middot;</span>
                      <span className="tabular-nums shrink-0">{thread.msgs.length} msgs</span>
                    </div>
                    <p className="font-body text-xs text-[var(--cr-muted)] line-clamp-2 pl-5.5">
                      {thread.lastMsg?.text}
                    </p>
                  </div>
                  <ArrowRight className="w-4 h-4 shrink-0 text-[var(--cr-muted)] group-hover:text-[var(--cr-ink)] transition-colors" />
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Tab 3: Listening Activity */}
      {activeTab === 'activity' && (
        <div className="space-y-6">
          <div className="grid grid-cols-2 gap-6 py-4 border-t border-b border-[var(--cr-hairline)]">
            <div className="space-y-0.5">
              <span className="font-label text-xs text-[var(--cr-muted)]">Today</span>
              <div className="flex items-baseline gap-1.5">
                <span className="font-heading text-3xl font-semibold text-[var(--cr-ink)] tabular-nums">
                  {todayMinutes}
                </span>
                <span className="font-body text-xs text-[var(--cr-muted)]">min</span>
              </div>
            </div>

            <div className="space-y-0.5">
              <span className="font-label text-xs text-[var(--cr-muted)]">All time</span>
              <div className="flex items-baseline gap-1.5">
                <span className="font-heading text-3xl font-semibold text-[var(--cr-ink)] tabular-nums">
                  {totalMinutes}
                </span>
                <span className="font-body text-xs text-[var(--cr-muted)]">min</span>
              </div>
            </div>
          </div>

          <StudyCalendar studyLog={studyLog} />

          {topStudiedBooks.length > 0 && (
            <div className="space-y-2.5">
              <h3 className="font-heading text-sm font-semibold text-[var(--cr-ink)]">
                Time by read
              </h3>
              <div className="divide-y divide-[var(--cr-hairline)] border-t border-b border-[var(--cr-hairline)]">
                {topStudiedBooks.map((b) => (
                  <div
                    key={b.sourceId}
                    className="py-3 flex items-center justify-between gap-3 text-sm font-body"
                  >
                    <span className="truncate text-[var(--cr-ink)]">{b.sourceTitle}</span>
                    <span className="font-label text-xs text-[var(--cr-muted)] shrink-0 tabular-nums">
                      {b.minutes} min
                    </span>
                  </div>
                ))}
              </div>
            </div>
          )}

          <div className="space-y-2.5">
            <h3 className="font-heading text-sm font-semibold text-[var(--cr-ink)] flex items-center gap-2">
              <Award className="w-4 h-4 text-[var(--cr-ink-secondary)]" />
              <span>Quiz history</span>
            </h3>
            {quizHistory.length === 0 ? (
              <p className="font-body text-sm text-[var(--cr-muted)] py-3 border-t border-b border-[var(--cr-hairline)]">
                Complete a quiz inside the reader to track your scores here.
              </p>
            ) : (
              <div className="divide-y divide-[var(--cr-hairline)] border-t border-b border-[var(--cr-hairline)]">
                {quizHistory.map((q) => (
                  <div
                    key={q.id}
                    className="flex items-center justify-between gap-3 py-3 text-sm"
                  >
                    <div className="min-w-0">
                      <span className="font-heading font-medium text-[var(--cr-ink)] truncate block">
                        {q.sourceTitle}
                      </span>
                      <span className="font-body text-xs text-[var(--cr-muted)] tabular-nums">
                        {new Date(q.completedAt).toLocaleDateString()}
                      </span>
                    </div>
                    <span className="font-label text-xs font-semibold text-[var(--cr-ink)] shrink-0 tabular-nums">
                      {q.score} / {q.total}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}
    </main>
  );
}
