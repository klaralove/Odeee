import { Bookmark, ExternalLink, Trash2 } from 'lucide-react';
import { sanitizeExternalUrl } from '../core/apiClient';
import type { SavedNote } from '../core/types';

interface NotesPanelProps {
  notes: SavedNote[];
  currentSourceId?: string;
  onJumpToParagraph: (note: SavedNote) => void;
  onDeleteNote: (noteId: string) => void;
  onSaveCurrentNote: () => void;
}

export function NotesPanel({
  notes,
  currentSourceId,
  onJumpToParagraph,
  onDeleteNote,
  onSaveCurrentNote,
}: NotesPanelProps) {
  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between gap-2">
        <span className="font-heading text-base font-bold tabular-nums text-[#111111]">
          {notes.length} {notes.length === 1 ? 'note' : 'notes'}
        </span>
        <button
          type="button"
          onClick={onSaveCurrentNote}
          className="cr-btn-primary"
        >
          <Bookmark className="w-4 h-4" />
          Note this
        </button>
      </div>

      {notes.length === 0 ? (
        <div className="cr-card p-5 text-center font-body text-[#111111]">
          Say "note this" while listening or tap above to save the current paragraph with a link back.
        </div>
      ) : (
        <ul className="space-y-3">
          {notes.map((note) => {
            const isCurrentSource = note.sourceId === currentSourceId;
            const safeUrl = note.sourceUrl ? sanitizeExternalUrl(note.sourceUrl) : null;
            return (
              <li key={note.id} className="cr-card p-4 space-y-2">
                <div className="flex items-start justify-between gap-2 pb-2 border-b border-[#F2F2EE]">
                  <div className="min-w-0">
                    <div className="font-heading text-sm font-bold tabular-nums text-[#111111]">
                      Paragraph {note.paragraphIndex} · {note.sourceTitle}
                    </div>
                    {note.headingContext && (
                      <div className="font-label text-[#111111] truncate mt-0.5">
                        {note.headingContext}
                      </div>
                    )}
                  </div>
                  <button
                    type="button"
                    onClick={() => onDeleteNote(note.id)}
                    aria-label="Delete note"
                    className="p-2 rounded-full border-2 border-[#111111] bg-[#FFFFFF] hover:bg-[#FFF6A8] text-[#111111] cursor-pointer shrink-0"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>

                <p className="font-body text-[#111111] line-clamp-3">{note.excerpt}</p>

                <button
                  type="button"
                  onClick={() => onJumpToParagraph(note)}
                  className="cr-btn-secondary w-full"
                >
                  {isCurrentSource ? 'Jump to paragraph' : 'Open source'}
                  {!isCurrentSource && safeUrl && <ExternalLink className="w-4 h-4" />}
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
