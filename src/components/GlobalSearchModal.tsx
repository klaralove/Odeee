import { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowRight,
  BookOpen,
  FileText,
  MessageSquare,
  Search,
  X,
} from 'lucide-react';
import {
  loadChatThreadsSync,
  loadLibraryItems,
  loadNotes,
  loadSourceContent,
} from '../core/storage';
import { DEFAULT_WELCOME_SOURCE } from '../core/readingSources';
import type { CourseSource, SavedNote, UnfinishedCourseEntry } from '../core/types';

interface GlobalSearchModalProps {
  open: boolean;
  onClose: () => void;
  onOpenReader: (source: CourseSource, startParagraphIndex?: number) => void;
  onOpenNotebook: (tab: 'notes' | 'chats' | 'activity') => void;
  onJumpToGeneralChat: () => void;
}

export function GlobalSearchModal({
  open,
  onClose,
  onOpenReader,
  onOpenNotebook,
  onJumpToGeneralChat,
}: GlobalSearchModalProps) {
  const [query, setQuery] = useState('');
  const [books, setBooks] = useState<UnfinishedCourseEntry[]>([]);
  const [notes, setNotes] = useState<SavedNote[]>([]);
  const inputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (!open) return;
    setQuery('');
    void loadLibraryItems().then(setBooks);
    void loadNotes().then(setNotes);
    setTimeout(() => inputRef.current?.focus(), 40);
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  const threads = useMemo(() => (open ? loadChatThreadsSync() : {}), [open]);

  const bookMap = useMemo(() => {
    const map = new Map<string, string>();
    for (const b of books) map.set(b.id, b.title);
    map.set(DEFAULT_WELCOME_SOURCE.id, DEFAULT_WELCOME_SOURCE.title);
    return map;
  }, [books]);

  const results = useMemo(() => {
    const q = query.trim().toLowerCase();
    const matchedBooks = books
      .filter(
        (b) =>
          !q ||
          b.title.toLowerCase().includes(q) ||
          (b.fileName && b.fileName.toLowerCase().includes(q)) ||
          (b.url && b.url.toLowerCase().includes(q))
      )
      .slice(0, 5);

    const matchedNotes = notes
      .filter(
        (n) =>
          !q ||
          n.excerpt.toLowerCase().includes(q) ||
          n.sourceTitle.toLowerCase().includes(q) ||
          (n.headingContext && n.headingContext.toLowerCase().includes(q))
      )
      .slice(0, 5);

    const matchedChats: Array<{
      threadId: string;
      threadTitle: string;
      snippet: string;
      sender: 'user' | 'assistant';
    }> = [];

    for (const [threadId, msgs] of Object.entries(threads)) {
      const threadTitle =
        threadId === 'general' ? 'General Chat' : bookMap.get(threadId) || 'Saved Book Chat';
      for (let i = msgs.length - 1; i >= 0; i--) {
        const m = msgs[i];
        if (!q || m.text.toLowerCase().includes(q) || threadTitle.toLowerCase().includes(q)) {
          matchedChats.push({
            threadId,
            threadTitle,
            snippet: m.text,
            sender: m.sender,
          });
          break;
        }
      }
      if (matchedChats.length >= 5) break;
    }

    return { matchedBooks, matchedNotes, matchedChats };
  }, [query, books, notes, threads, bookMap]);

  if (!open) return null;

  const openBook = async (id: string, fallback: CourseSource, section = 1) => {
    const cached = await loadSourceContent(id);
    onClose();
    if (cached && cached.paragraphs.length > 0) {
      onOpenReader(cached, section);
      return;
    }
    if (id === DEFAULT_WELCOME_SOURCE.id) {
      onOpenReader(DEFAULT_WELCOME_SOURCE, section);
      return;
    }
    onOpenReader(fallback, section);
  };

  const hasAny =
    results.matchedBooks.length > 0 ||
    results.matchedNotes.length > 0 ||
    results.matchedChats.length > 0;

  return (
    <div
      className="fixed inset-0 z-50 bg-black/35 backdrop-blur-xs flex items-start justify-center p-4 pt-16 sm:pt-24"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Global search"
        onClick={(e) => e.stopPropagation()}
        className="cr-modal w-full max-w-lg overflow-hidden flex flex-col max-h-[72vh]"
      >
        <div className="flex items-center gap-3 px-4 py-3.5 border-b border-[var(--cr-hairline)]">
          <Search className="w-4 h-4 text-[var(--cr-muted)] shrink-0" />
          <input
            ref={inputRef}
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search library, notes, and chats..."
            className="flex-1 bg-transparent border-0 text-sm text-[var(--cr-ink)] placeholder:text-[var(--cr-muted)] focus:outline-none"
          />
          <button
            type="button"
            onClick={onClose}
            aria-label="Close search"
            className="p-1.5 rounded-full text-[var(--cr-muted)] hover:text-[var(--cr-ink)] hover:bg-[var(--cr-wash)] cursor-pointer transition-colors"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="overflow-y-auto p-3 space-y-4">
          {!hasAny && (
            <p className="text-center text-sm font-body text-[var(--cr-muted)] py-8">
              No matching reads, notes, or chats found.
            </p>
          )}

          {results.matchedBooks.length > 0 && (
            <div className="space-y-1">
              <div className="px-2.5 flex items-center justify-between text-xs font-label text-[var(--cr-muted)]">
                <span>Library</span>
                <span className="tabular-nums">{results.matchedBooks.length}</span>
              </div>
              {results.matchedBooks.map((book) => {
                const isFinished =
                  Boolean(book.completed) || book.currentParagraph >= book.totalParagraphs;
                return (
                  <button
                    key={book.id}
                    type="button"
                    onClick={() =>
                      void openBook(
                        book.id,
                        {
                          id: book.id,
                          title: book.title,
                          type: book.type,
                          url: book.url,
                          fileName: book.fileName,
                          paragraphs: [],
                        },
                        isFinished ? 1 : book.currentParagraph
                      )
                    }
                    className="w-full text-left px-2.5 py-2.5 rounded-xl hover:bg-[var(--cr-wash)] flex items-center justify-between gap-3 cursor-pointer transition-colors"
                  >
                    <div className="flex items-center gap-2.5 min-w-0">
                      <BookOpen className="w-4 h-4 shrink-0 text-[var(--cr-ink-secondary)]" />
                      <div className="min-w-0">
                        <span className="font-heading text-sm font-medium text-[var(--cr-ink)] truncate block">
                          {book.title}
                        </span>
                        <span className="font-body text-xs text-[var(--cr-muted)] tabular-nums">
                          {isFinished
                            ? 'Finished'
                            : `Section ${book.currentParagraph} of ${book.totalParagraphs}`}
                        </span>
                      </div>
                    </div>
                    <ArrowRight className="w-4 h-4 shrink-0 text-[var(--cr-muted)]" />
                  </button>
                );
              })}
            </div>
          )}

          {results.matchedNotes.length > 0 && (
            <div className="space-y-1">
              <div className="px-2.5 flex items-center justify-between text-xs font-label text-[var(--cr-muted)]">
                <span>Notes &amp; highlights</span>
                <button
                  type="button"
                  onClick={() => {
                    onClose();
                    onOpenNotebook('notes');
                  }}
                  className="hover:text-[var(--cr-ink)] cursor-pointer transition-colors"
                >
                  View all
                </button>
              </div>
              {results.matchedNotes.map((note) => (
                <button
                  key={note.id}
                  type="button"
                  onClick={() =>
                    void openBook(
                      note.sourceId,
                      {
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
                      },
                      note.paragraphIndex
                    )
                  }
                  className="w-full text-left px-2.5 py-2.5 rounded-xl hover:bg-[var(--cr-wash)] flex items-start gap-2.5 cursor-pointer transition-colors"
                >
                  <FileText className="w-4 h-4 shrink-0 text-[var(--cr-ink-secondary)] mt-0.5" />
                  <div className="min-w-0 flex-1">
                    <span className="font-body text-xs text-[var(--cr-ink)] line-clamp-2 block">
                      &ldquo;{note.excerpt}&rdquo;
                    </span>
                    <span className="font-body text-[11px] text-[var(--cr-muted)] block mt-0.5 tabular-nums">
                      {note.sourceTitle} &middot; Section {note.paragraphIndex}
                    </span>
                  </div>
                </button>
              ))}
            </div>
          )}

          {results.matchedChats.length > 0 && (
            <div className="space-y-1">
              <div className="px-2.5 flex items-center justify-between text-xs font-label text-[var(--cr-muted)]">
                <span>Saved chats</span>
                <button
                  type="button"
                  onClick={() => {
                    onClose();
                    onOpenNotebook('chats');
                  }}
                  className="hover:text-[var(--cr-ink)] cursor-pointer transition-colors"
                >
                  View all
                </button>
              </div>
              {results.matchedChats.map((chat) => (
                <button
                  key={chat.threadId}
                  type="button"
                  onClick={() => {
                    if (chat.threadId === 'general') {
                      onClose();
                      onJumpToGeneralChat();
                    } else {
                      void openBook(
                        chat.threadId,
                        {
                          id: chat.threadId,
                          title: chat.threadTitle,
                          type: 'website',
                          paragraphs: [],
                        },
                        1
                      );
                    }
                  }}
                  className="w-full text-left px-2.5 py-2.5 rounded-xl hover:bg-[var(--cr-wash)] flex items-start gap-2.5 cursor-pointer transition-colors"
                >
                  <MessageSquare className="w-4 h-4 shrink-0 text-[var(--cr-ink-secondary)] mt-0.5" />
                  <div className="min-w-0 flex-1">
                    <span className="font-heading text-xs font-medium text-[var(--cr-ink)] block">
                      {chat.threadTitle}
                    </span>
                    <span className="font-body text-xs text-[var(--cr-muted)] line-clamp-1 block">
                      {chat.snippet}
                    </span>
                  </div>
                </button>
              ))}
            </div>
          )}
        </div>

        <div className="px-4 py-2.5 border-t border-[var(--cr-hairline)] bg-[var(--cr-wash)]/55 flex items-center justify-between text-[11px] font-label text-[var(--cr-muted)]">
          <span>Esc to close</span>
          <span>⌘K / Ctrl+K</span>
        </div>
      </div>
    </div>
  );
}
