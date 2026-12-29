import { parseEpubFile, parsePdfFile } from './fileParser';
import type { CourseParagraph, CourseSource } from './types';

export const DEFAULT_WELCOME_SOURCE: CourseSource = {
  id: 'odee-welcome-guide',
  title: 'Reading Without Falling Behind',
  type: 'website',
  paragraphs: [
    {
      index: 1,
      id: 'p-1',
      kind: 'heading',
      headingLevel: 1,
      rawText: 'Reading Without Falling Behind',
    },
    {
      index: 2,
      id: 'p-2',
      kind: 'paragraph',
      rawText:
        'Ambitious days rarely leave quiet hours for deep reading. Most of us end the week having answered hundreds of messages while the books, essays, and ideas that actually sharpen our thinking sit untouched.',
    },
    {
      index: 3,
      id: 'p-3',
      kind: 'paragraph',
      rawText:
        'Passive audio helps you get through pages, yet the moment a dense argument lands—or your mind drifts mid-task—momentum disappears. Real understanding happens when you can pause, ask why, and keep moving without losing your place.',
    },
    {
      index: 4,
      id: 'p-4',
      kind: 'paragraph',
      rawText:
        'Try interrupting this moment. Tap any word to jump back, press Recap when you miss a line, or ask Odee to explain an idea in plain English. Save anything worth remembering to your Notebook with a single tap.',
    },
  ],
};

export function buildPastedTextSource(rawTitle: string, rawContent: string): CourseSource {
  const trimmed = rawContent.trim();
  const blocks = trimmed
    .split(/\n\s*\n/)
    .map((b) => b.trim())
    .filter(Boolean);
  const effectiveBlocks = blocks.length > 0 ? blocks : [trimmed];
  const paragraphs: CourseParagraph[] = effectiveBlocks.map((block, idx) => {
    const looksLikeHeading = idx === 0 && block.length < 80 && !block.includes('.');
    return {
      index: idx + 1,
      id: `p-${idx + 1}`,
      kind: looksLikeHeading ? 'heading' : 'paragraph',
      headingLevel: looksLikeHeading ? 1 : undefined,
      rawText: block,
    };
  });

  const title = rawTitle.trim() || 'Custom Reading';
  return {
    id: `custom-text-${Date.now()}`,
    title,
    type: 'website',
    paragraphs,
  };
}

export async function parseUploadedDocument(file: File): Promise<CourseSource> {
  const lower = file.name.toLowerCase();
  let parsed: CourseSource;
  if (lower.endsWith('.pdf')) {
    parsed = await parsePdfFile(file);
  } else if (lower.endsWith('.epub')) {
    parsed = await parseEpubFile(file);
  } else {
    throw new Error('Please choose a .pdf or .epub file.');
  }

  if (parsed.paragraphs.length === 0) {
    throw new Error('No readable text could be extracted from this file.');
  }

  return parsed;
}
