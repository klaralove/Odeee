import * as pdfjsLib from 'pdfjs-dist';
import ePub from 'epubjs';
import { stripRepeatedPageFurniture } from './textCleaner';
import type { CourseParagraph, CourseSource } from './types';

function configurePdfWorker(): void {
  if (typeof window === 'undefined') return;
  if (window.location.protocol === 'chrome-extension:' && typeof chrome !== 'undefined' && chrome.runtime?.getURL) {
    pdfjsLib.GlobalWorkerOptions.workerSrc = chrome.runtime.getURL('pdf.worker.min.mjs');
  } else {
    pdfjsLib.GlobalWorkerOptions.workerSrc = new URL(
      'pdfjs-dist/build/pdf.worker.min.mjs',
      import.meta.url
    ).toString();
  }
}

/**
 * Extract paragraphs page-by-page from an uploaded PDF file using PDF.js.
 */
export async function parsePdfFile(file: File): Promise<CourseSource> {
  configurePdfWorker();
  const buffer = await file.arrayBuffer();
  const loadingTask = pdfjsLib.getDocument({ data: new Uint8Array(buffer) });
  const pdf = await loadingTask.promise;

  const rawPagesLines: string[][] = [];

  for (let pageNum = 1; pageNum <= pdf.numPages; pageNum++) {
    const page = await pdf.getPage(pageNum);
    const textContent = await page.getTextContent();
    const items = textContent.items as Array<{
      str?: string;
      transform?: number[];
      hasEOL?: boolean;
    }>;

    const lines: string[] = [];
    let currentLine = '';
    let lastY: number | null = null;

    for (const item of items) {
      const str = item.str ?? '';
      const y = item.transform ? Math.round(item.transform[5]) : null;
      if (lastY !== null && y !== null && Math.abs(y - lastY) > 4) {
        if (currentLine.trim()) lines.push(currentLine.trim());
        currentLine = str;
      } else {
        currentLine += (currentLine && str && !currentLine.endsWith(' ') ? ' ' : '') + str;
      }
      if (item.hasEOL && currentLine.trim()) {
        lines.push(currentLine.trim());
        currentLine = '';
      }
      if (y !== null) lastY = y;
    }
    if (currentLine.trim()) lines.push(currentLine.trim());
    rawPagesLines.push(lines);
  }

  const cleanedPages = stripRepeatedPageFurniture(rawPagesLines);
  const paragraphs: CourseParagraph[] = [];

  cleanedPages.forEach((lines, pageIndex) => {
    const pageNumber = pageIndex + 1;
    let bufferText = '';

    const flush = () => {
      const text = bufferText.replace(/\s+/g, ' ').trim();
      bufferText = '';
      if (text.length < 8) return;
      const isShortHeading =
        text.length < 90 && !/[.!?]$/.test(text) && /^[A-Z0-9]/.test(text);
      paragraphs.push({
        index: paragraphs.length + 1,
        id: `pdf_p_${paragraphs.length + 1}`,
        kind: isShortHeading ? 'heading' : 'paragraph',
        headingLevel: isShortHeading ? 2 : undefined,
        pageNumber,
        rawText: text,
      });
    };

    for (const line of lines) {
      const trimmed = line.trim();
      if (!trimmed) {
        flush();
        continue;
      }
      // Heuristic: hyphenated word wrap across lines
      if (bufferText.endsWith('-')) {
        bufferText = bufferText.slice(0, -1) + trimmed;
      } else {
        bufferText = bufferText ? `${bufferText} ${trimmed}` : trimmed;
      }

      // Break paragraph on terminal punctuation + reasonable length or heading-like short line
      const endsSentence = /[.!?]["']?$/.test(trimmed);
      if (endsSentence && bufferText.length > 220) {
        flush();
      } else if (trimmed.length < 65 && !endsSentence && bufferText === trimmed) {
        flush();
      }
    }
    flush();
  });

  const fileId = `pdf:${file.name}:${file.size}`;
  return {
    id: fileId,
    title: file.name.replace(/\.pdf$/i, ''),
    type: 'pdf',
    fileName: file.name,
    totalPages: pdf.numPages,
    paragraphs,
  };
}

/**
 * Extract chapters and paragraphs from an uploaded EPUB file using EPUB.js.
 */
export async function parseEpubFile(file: File): Promise<CourseSource> {
  const buffer = await file.arrayBuffer();
  const book = ePub(buffer);
  await book.ready;

  const metadata = await book.loaded.metadata;
  const spine = await book.loaded.spine;
  const spineItems = (spine as unknown as { spineItems?: Array<{ href: string; load: (r: any) => Promise<Document> }> })?.spineItems || [];

  const paragraphs: CourseParagraph[] = [];
  let pageNumber = 0;

  for (const item of spineItems) {
    pageNumber++;
    try {
      const loadedDoc = await item.load(book.load.bind(book));
      const doc: Document | null =
        loadedDoc instanceof Document
          ? loadedDoc
          : typeof loadedDoc === 'string'
            ? new DOMParser().parseFromString(loadedDoc, 'text/html')
            : null;
      if (!doc) continue;

      const nodes = Array.from(doc.querySelectorAll('h1, h2, h3, h4, p, li, blockquote, pre, table'));
      let currentHeading = '';

      for (const node of nodes) {
        const tag = node.tagName.toLowerCase();
        const text = (node.textContent || '').replace(/\s+/g, ' ').trim();
        if (text.length < 4) continue;

        let kind: CourseParagraph['kind'] = 'paragraph';
        let headingLevel: number | undefined;
        if (tag.startsWith('h')) {
          kind = 'heading';
          headingLevel = Number(tag[1]);
          currentHeading = text;
        } else if (tag === 'li') {
          kind = 'list-item';
        } else if (tag === 'pre') {
          kind = 'code';
        } else if (tag === 'table') {
          kind = 'table';
        } else if (text.length < 15) {
          continue;
        }

        paragraphs.push({
          index: paragraphs.length + 1,
          id: `epub_p_${paragraphs.length + 1}`,
          kind,
          headingLevel,
          headingContext: currentHeading || undefined,
          pageNumber,
          rawText: text,
        });
      }
    } catch {
      // Skip unreadable spine section gracefully
    }
  }

  book.destroy();
  const fileId = `epub:${file.name}:${file.size}`;
  return {
    id: fileId,
    title: metadata?.title || file.name.replace(/\.epub$/i, ''),
    type: 'epub',
    fileName: file.name,
    totalPages: pageNumber,
    paragraphs,
  };
}
