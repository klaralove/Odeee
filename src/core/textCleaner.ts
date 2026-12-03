import type { CourseParagraph } from './types';

/**
 * Deterministic fast hash (FNV-1a 32-bit) for paragraph cleaning cache keys.
 */
export function hashParagraphKey(text: string, kind: string): string {
  let hash = 0x811c9dc5;
  const input = `${kind}:${text}`;
  for (let i = 0; i < input.length; i++) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return `cr_clean_v2_${(hash >>> 0).toString(16)}`;
}

const ABBREVIATIONS: Array<[RegExp, string]> = [
  [/\be\.g\.,?\s*/gi, 'for example, '],
  [/\bi\.e\.,?\s*/gi, 'that is, '],
  [/\betc\.(?!\w)/gi, 'and so on'],
  [/\bvs\.?\b/gi, 'versus'],
  [/\bDr\.\s*/g, 'Doctor '],
  [/\bProf\.\s*/g, 'Professor '],
  [/\bMr\.\s*/g, 'Mister '],
  [/\bMs\.\s*/g, 'Miss '],
  [/\bMrs\.\s*/g, 'Missus '],
  [/\bFig\.\s*(\d+)/gi, 'Figure $1'],
  [/\bFigs\.\s*/gi, 'Figures '],
  [/\bEq\.\s*(\d+)/gi, 'Equation $1'],
  [/\bSec\.\s*(\d+)/gi, 'Section $1'],
  [/\bCh\.\s*(\d+)/gi, 'Chapter $1'],
  [/\bw\.r\.t\.\b/gi, 'with respect to'],
  [/\bapprox\.\s*/gi, 'approximately '],
  [/\bmin\.\s*/gi, 'minimum '],
  [/\bmax\.\s*/gi, 'maximum '],
  [/\bLLM\b/g, 'L L M'],
  [/\bLLMs\b/g, 'L L Ms'],
  [/\bRLHF\b/g, 'R L H F'],
  [/\bAPI\b/g, 'A P I'],
  [/\bAPIs\b/g, 'A P Is'],
  [/\bGPU\b/g, 'G P U'],
  [/\bGPUs\b/g, 'G P Us'],
  [/\bSAE\b/g, 'S A E'],
  [/\bSAEs\b/g, 'S A Es'],
];

type SymbolReplacer = string | ((match: string, ...groups: string[]) => string);

const SYMBOLS: Array<[RegExp, SymbolReplacer]> = [
  [/(\d+)\s*%/g, '$1 percent'],
  [/\s*&\s*/g, ' and '],
  [/\s*<=\s*|\s*≤\s*/g, ' less than or equal to '],
  [/\s*>=\s*|\s*≥\s*/g, ' greater than or equal to '],
  [/\s*!=\s*|\s*≠\s*/g, ' not equal to '],
  [/\s*≈\s*/g, ' approximately equals '],
  [/\s*±\s*/g, ' plus or minus '],
  [/\s*->\s*|\s*→\s*|\s*⇒\s*/g, ' leads to '],
  [/\s*<-\s*|\s*←\s*/g, ' comes from '],
  [/\s*>\s*/g, ' greater than '],
  [/\s*<\s*/g, ' less than '],
  [/\s*×\s*/g, ' times '],
  [/\s*÷\s*/g, ' divided by '],
  [
    /\$(\d+(?:,\d{3})*(?:\.\d+)?)\s*(billion|million|thousand|k|m|b)?/gi,
    (_: string, num: string, unit?: string) => {
      const unitWord =
        unit?.toLowerCase() === 'k'
          ? ' thousand'
          : unit?.toLowerCase() === 'm'
            ? ' million'
            : unit?.toLowerCase() === 'b'
              ? ' billion'
              : unit
                ? ` ${unit}`
                : '';
      return `${num}${unitWord} dollars`;
    },
  ],
  [/€(\d+(?:,\d{3})*(?:\.\d+)?)/g, '$1 euros'],
  [/£(\d+(?:,\d{3})*(?:\.\d+)?)/g, '$1 pounds'],
];

/**
 * Deterministic pre-cleaner for natural listening:
 * - Strips markdown syntax, URLs, footnote markers, page numbers
 * - Normalizes curly quotes/apostrophes
 * - Expands abbreviations and symbols into words
 * - Never leaves raw punctuation tokens to be spoken
 */
export function cleanTextDeterministic(input: string): string {
  if (!input) return '';

  let text = input
    // Normalize curly quotes and apostrophes
    .replace(/[\u2018\u2019\u201A\u201B]/g, "'")
    .replace(/[\u201C\u201D\u201E\u201F]/g, '"')
    .replace(/[\u2013\u2014]/g, ', ')
    .replace(/\u2026/g, '...')
    .replace(/\u00A0/g, ' ');

  // Remove markdown links [label](url) -> label
  text = text.replace(/\[([^\]]+)\]\((?:https?:\/\/|mailto:|#)[^)]+\)/g, '$1');

  // Remove raw URLs
  text = text.replace(/https?:\/\/[^\s)]+/gi, '');
  text = text.replace(/\bwww\.[^\s)]+/gi, '');

  // Remove markdown symbols (# headings, **bold**, *italic*, __, ~~, inline `code`, > quotes)
  text = text
    .replace(/^#{1,6}\s+/gm, '')
    .replace(/^>\s+/gm, '')
    .replace(/```[\s\S]*?```/g, '')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/\*\*([^*]+)\*\*/g, '$1')
    .replace(/__([^_]+)__/g, '$1')
    .replace(/\*([^*]+)\*/g, '$1')
    .replace(/_([^_]+)_/g, '$1')
    .replace(/~~([^~]+)~~/g, '$1');

  // Remove footnote markers: [1], [12], [^1], (1) at word ends, †, ‡, *, superscripts
  text = text
    .replace(/\[\^?\d+(?:[-,]\d+)*\]/g, '')
    .replace(/[\u00B9\u00B2\u00B3\u2070-\u2079]+/g, '')
    .replace(/[†‡§¶•▪▫◆◇★☆✓✔✕✖]/g, ' ');

  // Remove standalone page numbers like "Page 12", "p. 12", "- 12 -"
  text = text
    .replace(/\bPage\s+\d+(?:\s+of\s+\d+)?\b/gi, '')
    .replace(/^\s*[-–—]?\s*\d{1,4}\s*[-–—]?\s*$/gm, '');

  // Expand abbreviations and symbols
  for (const [pattern, replacement] of ABBREVIATIONS) {
    text = text.replace(pattern, replacement);
  }
  for (const [pattern, replacement] of SYMBOLS) {
    text =
      typeof replacement === 'string'
        ? text.replace(pattern, replacement)
        : text.replace(pattern, replacement);
  }

  // Remove stray quotation marks / brackets / slashes / asterisks that TTS engines sometimes verbalize
  text = text
    .replace(/["()[\]{}<>|\\/*~^@#_+=`]/g, ' ')
    .replace(/\s+([.,!?;:])/g, '$1')
    .replace(/([.,!?;:]){2,}/g, '$1')
    .replace(/\s+/g, ' ')
    .trim();

  // Ensure terminal punctuation for clean sentence pacing
  if (text && !/[.!?]$/.test(text)) {
    text += '.';
  }

  return text;
}

/**
 * Fallback one-sentence spoken description for visual blocks (tables, code, images)
 * when Gemini is unavailable or before the server responds.
 */
export function describeVisualBlockFallback(para: CourseParagraph): string {
  if (para.kind === 'image') {
    const desc = cleanTextDeterministic(para.altOrCaption || para.rawText || '');
    if (desc && desc !== '.') {
      return `There is an illustration showing ${desc.replace(/\.$/, '')}.`;
    }
    return 'There is a visual diagram here illustrating the surrounding concept.';
  }

  if (para.kind === 'code') {
    const lang = para.codeLanguage ? ` in ${para.codeLanguage}` : '';
    return `There is a code example${lang} demonstrating the implementation described in this section.`;
  }

  if (para.kind === 'table') {
    const summary = cleanTextDeterministic(para.tableSummary || '');
    if (summary && summary !== '.') {
      return `There is a data table comparing ${summary.replace(/\.$/, '')}.`;
    }
    return 'There is a reference table organizing the key concepts in this section.';
  }

  return cleanTextDeterministic(para.rawText);
}

/**
 * Split cleaned prose into individual speakable sentences for sub-300ms Stop responsiveness
 * and 2-sentence lookahead pre-fetching.
 */
export function splitIntoSentences(text: string): string[] {
  const normalized = text.replace(/\s+/g, ' ').trim();
  if (!normalized) return [];

  // Split on sentence boundaries followed by whitespace and uppercase/digit/quote
  const rawParts = normalized.match(/[^.!?]+(?:[.!?]+|$)/g) || [normalized];
  const sentences: string[] = [];

  for (const part of rawParts) {
    const trimmed = part.trim();
    if (!trimmed || trimmed === '.') continue;
    // Merge very short fragments (< 14 chars) with previous sentence to avoid choppy pauses
    if (sentences.length > 0 && trimmed.length < 14) {
      sentences[sentences.length - 1] = `${sentences[sentences.length - 1]} ${trimmed}`.trim();
    } else {
      sentences.push(trimmed);
    }
  }

  return sentences;
}

/**
 * Detect and remove repeated headers/footers across multi-page PDF/EPUB documents.
 */
export function stripRepeatedPageFurniture(pagesLines: string[][]): string[][] {
  if (pagesLines.length < 3) return pagesLines;

  const topCounts = new Map<string, number>();
  const bottomCounts = new Map<string, number>();

  for (const lines of pagesLines) {
    if (lines.length === 0) continue;
    const top = lines[0].trim().replace(/\d+/g, '#');
    const bottom = lines[lines.length - 1].trim().replace(/\d+/g, '#');
    if (top.length > 2 && top.length < 120) {
      topCounts.set(top, (topCounts.get(top) || 0) + 1);
    }
    if (bottom.length > 2 && bottom.length < 120) {
      bottomCounts.set(bottom, (bottomCounts.get(bottom) || 0) + 1);
    }
  }

  const threshold = Math.max(2, Math.floor(pagesLines.length * 0.4));

  return pagesLines.map((lines) => {
    if (lines.length === 0) return lines;
    const filtered = [...lines];
    const firstKey = filtered[0].trim().replace(/\d+/g, '#');
    if ((topCounts.get(firstKey) || 0) >= threshold || /^\d{1,4}$/.test(filtered[0].trim())) {
      filtered.shift();
    }
    if (filtered.length > 0) {
      const lastKey = filtered[filtered.length - 1].trim().replace(/\d+/g, '#');
      if (
        (bottomCounts.get(lastKey) || 0) >= threshold ||
        /^(?:page\s*)?\d{1,4}$/i.test(filtered[filtered.length - 1].trim())
      ) {
        filtered.pop();
      }
    }
    return filtered;
  });
}
