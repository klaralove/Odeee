import { Bookmark, ExternalLink, Trash2 } from 'lucide-react';
import { sanitizeExternalUrl } from '../core/apiClient';
import type { SavedNote } from '../core/types';

interface NotesPanelProps {
  notes: SavedNote[];
  currentSourceId?: string;
  onJumpToParagraph: (note: SavedNote) => void;
  onDeleteNote: (noteId: string) => void;
  onSaveCurrentNote: () => void;
  noteComments?: Record<string, string>;
}

export function NotesPanel({
  notes,
  currentSourceId,
  onJumpToParagraph,
  onDeleteNote,
  onSaveCurrentNote,
  noteComments,
}: NotesPanelProps) {
  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between gap-2">
        <span className="font-heading text-sm font-semibold tabular-nums text-[var(--cr-ink)]">
          {notes.length} {notes.length === 1 ? 'note' : 'notes'}
        </span>
        <button
          type="button"
          onClick={onSaveCurrentNote}
          className="cr-btn-primary !min-h-[38px] !px-4 text-xs"
        >
          <Bookmark className="w-3.5 h-3.5" />
          Note this
        </button>
      </div>

      {notes.length === 0 ? (
        <div className="cr-card p-6 text-center font-body text-sm text-[var(--cr-ink-secondary)]">
          Say &ldquo;note this&rdquo; while listening or tap above to save the current section with a link back.
        </div>
      ) : (
        <ul className="divide-y divide-[var(--cr-hairline)] border-t border-b border-[var(--cr-hairline)]">
          {notes.map((note) => {
            const isCurrentSource = note.sourceId === currentSourceId;
            const safeUrl = note.sourceUrl ? sanitizeExternalUrl(note.sourceUrl) : null;
            const takeaway = noteComments?.[note.id];
            return (
              <li key={note.id} className="py-4 space-y-2.5">
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <div className="font-heading text-xs font-semibold tabular-nums text-[var(--cr-muted)]">
                      Section {note.paragraphIndex} · {note.sourceTitle}
                    </div>
                    {note.headingContext && (
                      <div className="font-label text-xs text-[var(--cr-ink-secondary)] truncate mt-0.5">
                        {note.headingContext}
                      </div>
                    )}
                  </div>
                  <button
                    type="button"
                    onClick={() => onDeleteNote(note.id)}
                    aria-label="Delete note"
                    className="p-1.5 rounded-full hover:bg-[var(--cr-wash)] text-[var(--cr-muted)] hover:text-[var(--cr-ink)] cursor-pointer shrink-0 transition-colors"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>

                <p className="font-serif-read text-[15px] leading-relaxed text-[var(--cr-ink)] line-clamp-3">
                  &ldquo;{note.excerpt}&rdquo;
                </p>

                {takeaway && (
                  <p className="font-body text-xs text-[var(--cr-ink-secondary)] bg-[var(--cr-wash)] px-3 py-2 rounded-xl">
                    {takeaway}
                  </p>
                )}

                <button
                  type="button"
                  onClick={() => onJumpToParagraph(note)}
                  className="font-label text-xs text-[var(--cr-ink-secondary)] hover:text-[var(--cr-ink)] inline-flex items-center gap-1 hover:underline cursor-pointer"
                >
                  {isCurrentSource ? 'Jump to section' : 'Open source'}
                  {!isCurrentSource && safeUrl && <ExternalLink className="w-3 h-3" />}
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
