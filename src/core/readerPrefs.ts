import type { CourseParagraph, SavedNote } from './types';

export type ReaderFontFamily = 'serif' | 'sans';
export type ReaderFontSize = 'sm' | 'md' | 'lg' | 'xl';
export type ReaderLineHeight = 'compact' | 'normal' | 'relaxed';
export type ReaderTheme = 'paper' | 'sepia' | 'dark';

export interface ReaderAppearancePrefs {
  fontFamily: ReaderFontFamily;
  fontSize: ReaderFontSize;
  lineHeight: ReaderLineHeight;
  theme: ReaderTheme;
}

export const DEFAULT_APPEARANCE_PREFS: ReaderAppearancePrefs = {
  fontFamily: 'serif',
  fontSize: 'md',
  lineHeight: 'normal',
  theme: 'paper',
};

const APPEARANCE_KEY = 'cr_reader_appearance_v1';
const NOTE_COMMENTS_KEY = 'cr_note_comments_v1';

export type NoteCommentsMap = Record<string, string>;

export function loadAppearancePrefs(): ReaderAppearancePrefs {
  try {
    const raw = localStorage.getItem(APPEARANCE_KEY);
    if (!raw) return DEFAULT_APPEARANCE_PREFS;
    const parsed = JSON.parse(raw) as Partial<ReaderAppearancePrefs>;
    return {
      fontFamily: parsed.fontFamily === 'sans' ? 'sans' : 'serif',
      fontSize:
        parsed.fontSize === 'sm' ||
        parsed.fontSize === 'md' ||
        parsed.fontSize === 'lg' ||
        parsed.fontSize === 'xl'
          ? parsed.fontSize
          : 'md',
      lineHeight:
        parsed.lineHeight === 'compact' ||
        parsed.lineHeight === 'normal' ||
        parsed.lineHeight === 'relaxed'
          ? parsed.lineHeight
          : 'normal',
      theme:
        parsed.theme === 'sepia' || parsed.theme === 'dark' || parsed.theme === 'paper'
          ? parsed.theme
          : 'paper',
    };
  } catch {
    return DEFAULT_APPEARANCE_PREFS;
  }
}

export function saveAppearancePrefs(prefs: ReaderAppearancePrefs): void {
  try {
    localStorage.setItem(APPEARANCE_KEY, JSON.stringify(prefs));
  } catch {
    // ignore quota errors
  }
  if (typeof document !== 'undefined') {
    if (prefs.theme === 'dark') {
      document.documentElement.setAttribute('data-theme', 'dark');
    } else if (prefs.theme === 'sepia') {
      document.documentElement.setAttribute('data-theme', 'sepia');
    } else {
      document.documentElement.removeAttribute('data-theme');
    }
  }
}

export function loadNoteComments(): NoteCommentsMap {
  try {
    const raw = localStorage.getItem(NOTE_COMMENTS_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== 'object') return {};
    const clean: NoteCommentsMap = {};
    for (const [k, v] of Object.entries(parsed as Record<string, unknown>)) {
      if (typeof v === 'string' && v.trim()) {
        clean[k] = v;
      }
    }
    return clean;
  } catch {
    return {};
  }
}

export function saveNoteComment(noteId: string, comment: string): NoteCommentsMap {
  const current = loadNoteComments();
  const trimmed = comment.trim();
  if (trimmed) {
    current[noteId] = trimmed;
  } else {
    delete current[noteId];
  }
  try {
    localStorage.setItem(NOTE_COMMENTS_KEY, JSON.stringify(current));
  } catch {
    // ignore quota errors
  }
  return { ...current };
}

export function estimateMinutesRemaining(
  paragraphs: CourseParagraph[],
  currentParagraphIndex: number,
  speed = 1.0
): number {
  const effectiveSpeed = Math.max(0.5, Math.min(2.5, Number.isFinite(speed) ? speed : 1.0));
  const remainingWords = paragraphs
    .filter((p) => p.index >= currentParagraphIndex)
    .reduce((acc, p) => acc + p.rawText.split(/\s+/).filter(Boolean).length, 0);
  if (remainingWords === 0) return 0;
  const wpm = 165 * effectiveSpeed;
  return Math.max(1, Math.ceil(remainingWords / wpm));
}

export function estimateLibraryMinutesLeft(
  currentParagraph: number,
  totalParagraphs: number,
  speed = 1.0
): number {
  const remainingSections = Math.max(0, totalParagraphs - currentParagraph);
  if (remainingSections === 0) return 0;
  const effectiveSpeed = Math.max(0.5, Math.min(2.5, Number.isFinite(speed) ? speed : 1.0));
  const approxWords = remainingSections * 65;
  return Math.max(1, Math.ceil(approxWords / (165 * effectiveSpeed)));
}

export interface ChapterEntry {
  paragraphIndex: number;
  title: string;
  level: number;
}

export function buildChapters(paragraphs: CourseParagraph[]): ChapterEntry[] {
  const chapters: ChapterEntry[] = [];
  const seenTitles = new Set<string>();

  for (const para of paragraphs) {
    if (para.kind === 'heading') {
      const title = para.rawText.trim().replace(/\s+/g, ' ');
      if (title.length >= 2 && title.length <= 120 && !seenTitles.has(`${para.index}:${title}`)) {
        seenTitles.add(`${para.index}:${title}`);
        chapters.push({
          paragraphIndex: para.index,
          title,
          level: para.headingLevel || 1,
        });
      }
    }
  }

  // Fallback: group by distinct headingContext values if no explicit heading blocks exist
  if (chapters.length < 2) {
    const contextChapters: ChapterEntry[] = [];
    let lastCtx = '';
    for (const para of paragraphs) {
      const ctx = para.headingContext?.trim() || '';
      if (ctx && ctx !== lastCtx && ctx.length <= 120) {
        lastCtx = ctx;
        contextChapters.push({
          paragraphIndex: para.index,
          title: ctx,
          level: 1,
        });
      }
    }
    if (contextChapters.length >= 2) return contextChapters;
  }

  return chapters;
}

export function formatNotesAsMarkdown(
  notes: SavedNote[],
  comments: NoteCommentsMap,
  heading = 'Odee Highlights & Notes'
): string {
  const lines: string[] = [`# ${heading}`, ''];

  // Group notes by source title while preserving order
  const groups = new Map<string, SavedNote[]>();
  for (const note of notes) {
    const existing = groups.get(note.sourceTitle) || [];
    existing.push(note);
    groups.set(note.sourceTitle, existing);
  }

  for (const [sourceTitle, items] of groups.entries()) {
    lines.push(`## ${sourceTitle}`, '');
    const sorted = [...items].sort((a, b) => a.paragraphIndex - b.paragraphIndex);
    for (const item of sorted) {
      const meta = item.headingContext
        ? `Section ${item.paragraphIndex} · ${item.headingContext}`
        : `Section ${item.paragraphIndex}`;
      lines.push(`> ${item.excerpt.replace(/\n+/g, '\n> ')}`);
      const comment = comments[item.id]?.trim();
      if (comment) {
        lines.push('', `**Takeaway:** ${comment}`);
      }
      lines.push('', `— *${meta}*`, '');
    }
  }

  return lines.join('\n').trim() + '\n';
}

export function downloadMarkdownFile(filename: string, content: string): void {
  const safeName = filename.toLowerCase().endsWith('.md') ? filename : `${filename}.md`;
  const blob = new Blob([content], { type: 'text/markdown;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = safeName;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
