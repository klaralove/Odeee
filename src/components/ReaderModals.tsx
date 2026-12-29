import { Play, X } from 'lucide-react';
import type { DebugEntry } from '../core/debugLog';

interface ReaderDiagnosticsDrawerProps {
  debugEntries: DebugEntry[];
  onClear: () => void;
  onClose: () => void;
}

export function ReaderDiagnosticsDrawer({
  debugEntries,
  onClear,
  onClose,
}: ReaderDiagnosticsDrawerProps) {
  return (
    <div className="cr-card p-4 space-y-3">
      <div className="flex items-center justify-between gap-2 pb-2.5 border-b border-[var(--cr-hairline)]">
        <div>
          <span className="font-heading text-sm font-semibold block text-[var(--cr-ink)]">
            Audio check ({debugEntries.length})
          </span>
          <span className="font-body text-xs text-[var(--cr-muted)]">
            Mic status, heard phrases, and voice calls
          </span>
        </div>
        <div className="flex items-center gap-1.5 shrink-0">
          <button
            type="button"
            onClick={onClear}
            className="font-label text-xs px-2.5 py-1 rounded-full hover:bg-[var(--cr-wash)] text-[var(--cr-muted)] hover:text-[var(--cr-ink)] cursor-pointer transition-colors"
          >
            Clear
          </button>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close audio check"
            className="w-7 h-7 inline-flex items-center justify-center rounded-full hover:bg-[var(--cr-wash)] text-[var(--cr-ink-secondary)] hover:text-[var(--cr-ink)] cursor-pointer transition-colors"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      {debugEntries.length === 0 ? (
        <p className="font-body text-xs text-[var(--cr-muted)]">
          No audio check events recorded yet.
        </p>
      ) : (
        <ul className="max-h-[260px] overflow-y-auto divide-y divide-[var(--cr-hairline)] pr-1">
          {debugEntries.map((entry) => {
            const rowBg =
              entry.ok === false
                ? 'bg-[var(--cr-highlight-soft)] px-2 rounded-lg'
                : 'px-1';
            return (
              <li
                key={entry.id}
                className={`py-2 text-xs font-body text-[var(--cr-ink)] break-words ${rowBg}`}
              >
                <span className="font-medium tabular-nums mr-1.5 text-[var(--cr-muted)]">
                  [{entry.timestamp}]
                </span>
                <span className="font-label text-[11px] mr-1.5 px-1.5 py-0.5 rounded bg-[var(--cr-wash)] text-[var(--cr-ink-secondary)]">
                  {entry.category}
                </span>
                <span>{entry.message}</span>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}

interface PasteTextModalProps {
  title: string;
  content: string;
  onTitleChange: (title: string) => void;
  onContentChange: (content: string) => void;
  onClose: () => void;
  onSubmit: () => void;
}

export function PasteTextModal({
  title,
  content,
  onTitleChange,
  onContentChange,
  onClose,
  onSubmit,
}: PasteTextModalProps) {
  return (
    <div className="fixed inset-0 z-50 bg-black/35 backdrop-blur-xs flex items-center justify-center p-4">
      <div className="cr-modal w-full max-w-lg p-6 space-y-4">
        <div className="flex items-center justify-between pb-3 border-b border-[var(--cr-hairline)]">
          <h3 className="font-heading text-base font-semibold text-[var(--cr-ink)]">
            Paste Text to Read
          </h3>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-full hover:bg-[var(--cr-wash)] cursor-pointer text-[var(--cr-ink-secondary)] hover:text-[var(--cr-ink)] transition-colors"
            aria-label="Close modal"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
        <div className="space-y-3">
          <div>
            <label className="font-label text-xs text-[var(--cr-ink-secondary)] block mb-1">
              Title (optional)
            </label>
            <input
              type="text"
              placeholder="e.g. My Notes / Chapter 1"
              value={title}
              onChange={(e) => onTitleChange(e.target.value)}
              className="cr-input text-sm w-full"
            />
          </div>
          <div>
            <label className="font-label text-xs text-[var(--cr-ink-secondary)] block mb-1">
              Text content
            </label>
            <textarea
              rows={6}
              placeholder="Paste any article, notes, or chapter here..."
              value={content}
              onChange={(e) => onContentChange(e.target.value)}
              className="cr-input text-sm w-full font-body resize-y"
            />
          </div>
        </div>
        <div className="flex items-center justify-end gap-2 pt-2">
          <button
            type="button"
            onClick={onClose}
            className="cr-btn-secondary text-xs"
          >
            Cancel
          </button>
          <button
            type="button"
            disabled={!content.trim()}
            onClick={onSubmit}
            className="cr-btn-primary text-xs disabled:opacity-40"
          >
            <Play className="w-3.5 h-3.5 mr-1" />
            Save &amp; Listen
          </button>
        </div>
      </div>
    </div>
  );
}
