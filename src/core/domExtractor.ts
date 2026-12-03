import type { CourseParagraph, CourseSource } from './types';

const IGNORE_SELECTOR =
  'nav, aside, footer, header, [role="navigation"], [role="complementary"], [role="banner"], [role="contentinfo"], .sidebar, .nav, .navbar, .toc, .table-of-contents, .breadcrumb, .breadcrumbs, .cookie-banner, .comments, script, style, noscript, svg';

const BADGE_ATTR = 'data-cr-badge';
const PARA_ATTR = 'data-cr-para-index';
const ACTIVE_CLASS = 'cr-active-paragraph';

function isVisible(el: Element): boolean {
  const style = window.getComputedStyle(el);
  if (style.display === 'none' || style.visibility === 'hidden' || style.opacity === '0') {
    return false;
  }
  const rect = el.getBoundingClientRect();
  return rect.width > 0 && rect.height > 0;
}

function isInsideIgnored(el: Element, root: Element): boolean {
  let curr: Element | null = el;
  while (curr && curr !== root) {
    if (curr.matches(IGNORE_SELECTOR)) return true;
    curr = curr.parentElement;
  }
  return false;
}

/**
 * Locate the primary article/lesson root inside a document or sandbox container.
 */
export function findMainContentRoot(doc: Document | Element): Element {
  const container = 'body' in doc ? doc.body : doc;
  if (!container) return doc as Element;

  const candidates = [
    '.bluedot-lesson-content',
    '.lesson-content',
    '.course-content',
    'article',
    'main',
    '[role="main"]',
    '.markdown-body',
    '.prose',
  ];

  for (const selector of candidates) {
    const match = container.querySelector(selector);
    if (match && (match.textContent?.trim().length ?? 0) > 120) {
      return match;
    }
  }

  // Fallback: score block containers by paragraph text density
  const blocks = Array.from(container.querySelectorAll('div, section'));
  let best: Element = container;
  let bestScore = 0;

  for (const block of blocks) {
    if (block.matches(IGNORE_SELECTOR)) continue;
    const pCount = block.querySelectorAll('p').length;
    const textLen = block.textContent?.trim().length ?? 0;
    const score = pCount * 120 + textLen * 0.25;
    if (score > bestScore) {
      bestScore = score;
      best = block;
    }
  }

  return best;
}

/**
 * Remove existing Course Reader numbered badges and highlights before re-extracting.
 */
export function clearInjectedMarkers(root: Document | Element = document): void {
  root.querySelectorAll(`[${BADGE_ATTR}]`).forEach((el) => el.remove());
  root.querySelectorAll(`[${PARA_ATTR}]`).forEach((el) => {
    el.removeAttribute(PARA_ATTR);
    el.classList.remove(ACTIVE_CLASS, 'cr-para-wrapper');
  });
}

function summarizeTable(table: HTMLTableElement): string {
  const headers = Array.from(table.querySelectorAll('th'))
    .map((th) => th.textContent?.trim())
    .filter(Boolean)
    .slice(0, 6);
  const rows = table.querySelectorAll('tr').length;
  if (headers.length > 0) {
    return `${headers.join(', ')} across ${rows} rows`;
  }
  return `${rows} rows of structured data`;
}

function detectCodeLanguage(pre: HTMLElement): string | undefined {
  const code = pre.querySelector('code');
  const cls = `${pre.className} ${code?.className || ''}`;
  const match = cls.match(/language-([a-z0-9_+-]+)/i);
  if (match) return match[1];
  if (pre.dataset.language) return pre.dataset.language;
  return undefined;
}

function getCleanTextExcludingBadges(el: Element): string {
  const clone = el.cloneNode(true) as Element;
  clone.querySelectorAll(`[${BADGE_ATTR}], sup.footnote, .footnote-ref`).forEach((n) => n.remove());
  return (clone.textContent || '').replace(/\s+/g, ' ').trim();
}

export interface ExtractOptions {
  root?: Element;
  url?: string;
  title?: string;
  onMarkerClick?: (index: number) => void;
}

/**
 * Extract headings, paragraphs, list items, and visual blocks from the active course page,
 * numbering every item sequentially and injecting clickable number markers into the page DOM.
 */
export function extractAndNumberPage(options: ExtractOptions = {}): CourseSource {
  const root = options.root || findMainContentRoot(document);
  clearInjectedMarkers(root);

  const selector = 'h1, h2, h3, h4, p, li, pre, table, figure, img';
  const elements = Array.from(root.querySelectorAll(selector));

  const paragraphs: CourseParagraph[] = [];
  let currentHeading = '';
  const processedEls = new Set<Element>();

  for (const el of elements) {
    if (processedEls.has(el)) continue;
    if (isInsideIgnored(el, root)) continue;
    if (!isVisible(el)) continue;

    const tag = el.tagName.toLowerCase();

    // Skip images inside figure (figure will handle them) or tiny decorative icons
    if (tag === 'img') {
      if (el.closest('figure')) continue;
      const img = el as HTMLImageElement;
      const rect = img.getBoundingClientRect();
      if (rect.width < 80 || rect.height < 60) continue;
      const alt = img.alt?.trim() || '';
      if (!alt) continue;
    }

    // Skip paragraphs inside table or figure captions handled separately
    if ((tag === 'p' || tag === 'li') && (el.closest('table') || el.closest('pre'))) {
      continue;
    }
    if (tag === 'p' && el.closest('figure')) {
      continue;
    }

    let kind: CourseParagraph['kind'] = 'paragraph';
    let rawText = '';
    let headingLevel: number | undefined;
    let altOrCaption: string | undefined;
    let codeLanguage: string | undefined;
    let tableSummary: string | undefined;

    if (tag.startsWith('h')) {
      kind = 'heading';
      headingLevel = Number(tag[1]);
      rawText = getCleanTextExcludingBadges(el);
      if (rawText.length < 2) continue;
      currentHeading = rawText;
    } else if (tag === 'li') {
      kind = 'list-item';
      rawText = getCleanTextExcludingBadges(el);
      if (rawText.length < 8) continue;
    } else if (tag === 'table') {
      kind = 'table';
      tableSummary = summarizeTable(el as HTMLTableElement);
      rawText = `Table covering ${tableSummary}`;
    } else if (tag === 'pre') {
      kind = 'code';
      codeLanguage = detectCodeLanguage(el as HTMLElement);
      rawText = (el.textContent || '').trim().slice(0, 800);
      if (rawText.length < 10) continue;
    } else if (tag === 'figure' || tag === 'img') {
      kind = 'image';
      const img = tag === 'img' ? (el as HTMLImageElement) : el.querySelector('img');
      const figcaption = tag === 'figure' ? el.querySelector('figcaption')?.textContent?.trim() : '';
      const alt = img?.getAttribute('alt')?.trim() || '';
      altOrCaption = [figcaption, alt].filter(Boolean).join('. ');
      if (!altOrCaption) continue;
      rawText = altOrCaption;
      if (img) processedEls.add(img);
    } else {
      kind = 'paragraph';
      rawText = getCleanTextExcludingBadges(el);
      if (rawText.length < 15) continue;
    }

    processedEls.add(el);
    const index = paragraphs.length + 1;
    el.setAttribute(PARA_ATTR, String(index));
    el.classList.add('cr-para-wrapper');

    // Inject clickable numbered marker cleanly using safe DOM APIs
    const badge = document.createElement('span');
    badge.setAttribute(BADGE_ATTR, String(index));
    badge.className = 'cr-para-badge';
    badge.textContent = String(index);
    badge.title = `Paragraph ${index} — Click to read from here`;

    if (options.onMarkerClick) {
      badge.addEventListener('click', (ev) => {
        ev.stopPropagation();
        options.onMarkerClick?.(index);
      });
    }

    if (tag === 'figure' || tag === 'table' || tag === 'pre' || tag === 'img') {
      if (el.parentElement) {
        const wrapper = document.createElement('div');
        wrapper.setAttribute(BADGE_ATTR, String(index));
        wrapper.style.marginBottom = '4px';
        wrapper.appendChild(badge);
        el.insertAdjacentElement('beforebegin', wrapper);
      }
    } else {
      el.insertBefore(badge, el.firstChild);
    }

    paragraphs.push({
      index,
      id: `p_${index}`,
      kind,
      headingLevel,
      headingContext: currentHeading || undefined,
      rawText,
      altOrCaption,
      codeLanguage,
      tableSummary,
    });
  }

  const pageUrl = options.url || (typeof window !== 'undefined' ? window.location.href : 'local');
  const pageTitle =
    options.title ||
    (root.querySelector('h1')?.textContent?.trim() ||
      document.title ||
      'Course Lesson').replace(/\s+/g, ' ');

  return {
    id: normalizeCourseUrl(pageUrl),
    title: pageTitle,
    type: 'website',
    url: pageUrl,
    paragraphs,
  };
}

export function normalizeCourseUrl(rawUrl: string): string {
  try {
    const u = new URL(rawUrl);
    u.hash = u.hash.startsWith('#/lesson') ? u.hash : '';
    return `${u.origin}${u.pathname}${u.hash}`;
  } catch {
    return rawUrl;
  }
}

/**
 * Highlight the currently spoken paragraph on the page and scroll it smoothly into view.
 */
export function highlightParagraphOnPage(
  index: number | null,
  root: Document | Element = document
): void {
  root.querySelectorAll(`.${ACTIVE_CLASS}`).forEach((el) => el.classList.remove(ACTIVE_CLASS));
  if (index === null) return;

  const target = root.querySelector(`[${PARA_ATTR}="${index}"]`);
  if (!target) return;

  target.classList.add(ACTIVE_CLASS);
  target.scrollIntoView({ behavior: 'smooth', block: 'center' });
}

/**
 * Priority 1: Check if user currently has text selected inside a numbered paragraph.
 */
export function getSelectionStartIndex(root: Document | Element = document): number | null {
  const sel = window.getSelection();
  if (!sel || sel.isCollapsed || !sel.toString().trim()) return null;

  const anchorNode = sel.anchorNode;
  if (!anchorNode) return null;

  const el = anchorNode.nodeType === Node.ELEMENT_NODE
    ? (anchorNode as Element)
    : anchorNode.parentElement;

  const paraEl = el?.closest(`[${PARA_ATTR}]`);
  if (!paraEl || (root !== document && !root.contains(paraEl))) return null;

  const idx = Number(paraEl.getAttribute(PARA_ATTR));
  return Number.isFinite(idx) && idx > 0 ? idx : null;
}

/**
 * Priority 3: First numbered paragraph visible inside the current viewport.
 */
export function getViewportFirstParagraphIndex(
  root: Document | Element = document,
  scrollContainer?: Element | null
): number {
  const nodes = Array.from(root.querySelectorAll(`[${PARA_ATTR}]`));
  if (nodes.length === 0) return 1;

  const viewportTop = scrollContainer ? scrollContainer.getBoundingClientRect().top : 0;
  const viewportBottom = scrollContainer
    ? scrollContainer.getBoundingClientRect().bottom
    : window.innerHeight;

  for (const node of nodes) {
    const rect = node.getBoundingClientRect();
    if (rect.bottom > viewportTop + 24 && rect.top < viewportBottom - 24) {
      const idx = Number(node.getAttribute(PARA_ATTR));
      if (Number.isFinite(idx) && idx > 0) return idx;
    }
  }

  return 1;
}

/**
 * Local fuzzy match against headings and paragraphs for "start from the section about X".
 * Returns confidence in [0, 1] and best paragraph index.
 */
export function fuzzyMatchStartQuery(
  query: string,
  paragraphs: CourseParagraph[]
): { index: number; confidence: number } {
  const cleanQuery = query
    .toLowerCase()
    .replace(/^(?:start\s+from|jump\s+to|go\s+to)\s+(?:the\s+)?(?:section\s+about|part\s+about|paragraph\s+about)?\s*/i, '')
    .trim();

  if (!cleanQuery || paragraphs.length === 0) {
    return { index: 1, confidence: 0 };
  }

  const tokens = cleanQuery.split(/\s+/).filter((t) => t.length > 2);
  let bestIdx = 1;
  let bestScore = 0;

  for (const p of paragraphs) {
    const hay = `${p.headingContext || ''} ${p.rawText}`.toLowerCase();
    let score = 0;
    if (hay.includes(cleanQuery)) {
      score += p.kind === 'heading' ? 1.0 : 0.75;
    }
    if (tokens.length > 0) {
      let matched = 0;
      for (const tok of tokens) {
        if (hay.includes(tok)) matched++;
      }
      const ratio = matched / tokens.length;
      score = Math.max(score, ratio * (p.kind === 'heading' ? 0.9 : 0.65));
    }
    if (score > bestScore) {
      bestScore = score;
      bestIdx = p.index;
    }
  }

  return { index: bestIdx, confidence: bestScore };
}
