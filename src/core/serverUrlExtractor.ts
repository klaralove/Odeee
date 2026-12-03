import dns from 'dns/promises';
import net from 'net';
import { parse as parseHtml, type HTMLElement } from 'node-html-parser';
import type { CourseParagraph, CourseSource } from './types';

const MAX_URL_LENGTH = 2048;
const MAX_REDIRECTS = 3;
const FETCH_TIMEOUT_MS = 10000;
const MAX_HTML_BYTES = 2 * 1024 * 1024; // 2 MB

const IGNORE_SELECTOR =
  'nav, aside, footer, header, [role="navigation"], [role="complementary"], [role="banner"], [role="contentinfo"], .sidebar, .nav, .navbar, .toc, .table-of-contents, .breadcrumb, .breadcrumbs, .cookie-banner, .comments, script, style, noscript, svg';

function ipv4ToInt(ip: string): number {
  const parts = ip.split('.').map(Number);
  return (
    ((parts[0] << 24) | (parts[1] << 16) | (parts[2] << 8) | parts[3]) >>> 0
  );
}

function isPrivateOrReservedIpv4(ip: string): boolean {
  if (net.isIPv4(ip) === false) return true;
  const n = ipv4ToInt(ip);
  const inRange = (start: string, maskBits: number) => {
    const mask = maskBits === 0 ? 0 : (~0 << (32 - maskBits)) >>> 0;
    return (n & mask) === (ipv4ToInt(start) & mask);
  };
  return (
    inRange('0.0.0.0', 8) || // "this" network
    inRange('10.0.0.0', 8) || // RFC 1918
    inRange('100.64.0.0', 10) || // CGNAT
    inRange('127.0.0.0', 8) || // Loopback
    inRange('169.254.0.0', 16) || // Link-local / Cloud metadata
    inRange('172.16.0.0', 12) || // RFC 1918
    inRange('192.0.0.0', 24) || // IETF protocol assignments
    inRange('192.0.2.0', 24) || // TEST-NET-1
    inRange('192.168.0.0', 16) || // RFC 1918
    inRange('198.18.0.0', 15) || // Benchmarking
    inRange('198.51.100.0', 24) || // TEST-NET-2
    inRange('203.0.113.0', 24) || // TEST-NET-3
    inRange('224.0.0.0', 4) || // Multicast
    inRange('240.0.0.0', 4) // Reserved / broadcast
  );
}

function isPrivateOrReservedIp(ip: string): boolean {
  const cleanIp = ip.split('%')[0].toLowerCase();
  if (net.isIPv4(cleanIp)) {
    return isPrivateOrReservedIpv4(cleanIp);
  }
  if (!net.isIPv6(cleanIp)) return true;

  if (cleanIp === '::' || cleanIp === '::1') return true;

  // IPv4-mapped IPv6 (e.g. ::ffff:127.0.0.1 or ::ffff:7f00:1)
  if (cleanIp.startsWith('::ffff:')) {
    const tail = cleanIp.slice(7);
    if (net.isIPv4(tail)) {
      return isPrivateOrReservedIpv4(tail);
    }
    const hexMatch = tail.match(/^([0-9a-f]{1,4}):([0-9a-f]{1,4})$/);
    if (hexMatch) {
      const hi = parseInt(hexMatch[1], 16);
      const lo = parseInt(hexMatch[2], 16);
      const ipv4 = `${(hi >> 8) & 0xff}.${hi & 0xff}.${(lo >> 8) & 0xff}.${lo & 0xff}`;
      return isPrivateOrReservedIpv4(ipv4);
    }
  }

  const firstHextet = parseInt(cleanIp.split(':')[0] || '0', 16);
  // fc00::/7 (Unique Local Address), fe80::/10 (Link-local), ff00::/8 (Multicast)
  if ((firstHextet & 0xfe00) === 0xfc00) return true;
  if ((firstHextet & 0xffc0) === 0xfe80) return true;
  if ((firstHextet & 0xff00) === 0xff00) return true;
  // 2001:db8::/32 documentation
  if (cleanIp.startsWith('2001:db8:')) return true;

  return false;
}

async function assertPublicExternalUrl(rawUrl: string): Promise<URL> {
  if (typeof rawUrl !== 'string' || !rawUrl.trim()) {
    throw new Error('Please enter a course URL.');
  }
  if (rawUrl.length > MAX_URL_LENGTH) {
    throw new Error('The URL is too long.');
  }

  let parsed: URL;
  try {
    parsed = new URL(rawUrl.trim());
  } catch {
    throw new Error('Please enter a valid web address (starting with https://).');
  }

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error('Only http:// and https:// course links are supported.');
  }

  if (parsed.username || parsed.password) {
    throw new Error('URLs containing embedded credentials are not supported.');
  }

  const host = parsed.hostname.toLowerCase();
  if (
    !host ||
    host === 'localhost' ||
    host.endsWith('.localhost') ||
    host.endsWith('.local') ||
    host.endsWith('.internal') ||
    host === 'metadata.google.internal'
  ) {
    throw new Error('Local and private network URLs are not allowed.');
  }

  if (net.isIP(host)) {
    if (isPrivateOrReservedIp(host)) {
      throw new Error('Private or reserved IP addresses are not allowed.');
    }
    return parsed;
  }

  let resolved: Array<{ address: string; family: number }>;
  try {
    resolved = await dns.lookup(host, { all: true, verbatim: true });
  } catch {
    throw new Error(`Could not resolve domain "${host}". Check the URL and try again.`);
  }

  if (!resolved || resolved.length === 0) {
    throw new Error(`Could not resolve domain "${host}".`);
  }

  for (const entry of resolved) {
    if (isPrivateOrReservedIp(entry.address)) {
      throw new Error('That domain resolves to a private network address and cannot be fetched.');
    }
  }

  return parsed;
}

function normalizeUrlId(rawUrl: string): string {
  try {
    const u = new URL(rawUrl);
    u.hash = u.hash.startsWith('#/lesson') ? u.hash : '';
    return `${u.origin}${u.pathname}${u.hash}`;
  } catch {
    return rawUrl;
  }
}

async function readBoundedText(res: Response): Promise<string> {
  if (!res.body) {
    const text = await res.text();
    if (Buffer.byteLength(text, 'utf8') > MAX_HTML_BYTES) {
      throw new Error('That webpage is larger than the 2 MB limit.');
    }
    return text;
  }

  const reader = res.body.getReader();
  const chunks: Uint8Array[] = [];
  let totalBytes = 0;

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    if (value) {
      totalBytes += value.byteLength;
      if (totalBytes > MAX_HTML_BYTES) {
        try {
          await reader.cancel();
        } catch {
          // ignore
        }
        throw new Error('That webpage is larger than the 2 MB limit.');
      }
      chunks.push(value);
    }
  }

  return Buffer.concat(chunks.map((c) => Buffer.from(c))).toString('utf8');
}

function findPrimaryRoot(doc: HTMLElement): HTMLElement {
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
    const match = doc.querySelector(selector);
    if (match && match.text.trim().length > 120) {
      return match;
    }
  }

  const blocks = doc.querySelectorAll('div, section');
  let best = doc.querySelector('body') || doc;
  let bestScore = 0;

  for (const block of blocks) {
    if (block.closest(IGNORE_SELECTOR)) continue;
    const pCount = block.querySelectorAll('p').length;
    const textLen = block.text.trim().length;
    const score = pCount * 120 + textLen * 0.25;
    if (score > bestScore) {
      bestScore = score;
      best = block;
    }
  }

  return best;
}

function summarizeTableNode(table: HTMLElement): string {
  const headers = table
    .querySelectorAll('th')
    .map((th) => th.text.replace(/\s+/g, ' ').trim())
    .filter(Boolean)
    .slice(0, 6);
  const rows = table.querySelectorAll('tr').length;
  if (headers.length > 0) {
    return `${headers.join(', ')} across ${rows} rows`;
  }
  return `${rows} rows of structured data`;
}

function detectCodeLanguageNode(pre: HTMLElement): string | undefined {
  const code = pre.querySelector('code');
  const cls = `${pre.getAttribute('class') || ''} ${code?.getAttribute('class') || ''}`;
  const match = cls.match(/language-([a-z0-9_+-]+)/i);
  if (match) return match[1];
  const dataLang = pre.getAttribute('data-language');
  return dataLang || undefined;
}

function cleanNodeText(el: HTMLElement): string {
  el.querySelectorAll('sup.footnote, .footnote-ref').forEach((n) => n.remove());
  return el.text.replace(/\s+/g, ' ').trim();
}

function extractParagraphsFromHtml(
  html: string,
  finalUrl: string
): { title: string; paragraphs: CourseParagraph[] } {
  const doc = parseHtml(html);

  const pageTitle =
    doc.querySelector('h1')?.text.replace(/\s+/g, ' ').trim() ||
    doc.querySelector('title')?.text.replace(/\s+/g, ' ').trim() ||
    new URL(finalUrl).hostname;

  // Strip navigation/chrome/script elements before finding main content
  doc.querySelectorAll(IGNORE_SELECTOR).forEach((el) => el.remove());

  const root = findPrimaryRoot(doc);
  const elements = root.querySelectorAll('h1, h2, h3, h4, p, li, pre, table, figure, img');

  const paragraphs: CourseParagraph[] = [];
  let currentHeading = '';
  const processedEls = new Set<HTMLElement>();

  for (const el of elements) {
    if (processedEls.has(el)) continue;

    const tag = el.tagName.toLowerCase();

    if (tag === 'img') {
      if (el.closest('figure')) continue;
      const alt = el.getAttribute('alt')?.trim() || '';
      if (!alt) continue;
    }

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
      rawText = cleanNodeText(el);
      if (rawText.length < 2) continue;
      currentHeading = rawText;
    } else if (tag === 'li') {
      kind = 'list-item';
      rawText = cleanNodeText(el);
      if (rawText.length < 8) continue;
    } else if (tag === 'table') {
      kind = 'table';
      tableSummary = summarizeTableNode(el);
      rawText = `Table covering ${tableSummary}`;
    } else if (tag === 'pre') {
      kind = 'code';
      codeLanguage = detectCodeLanguageNode(el);
      rawText = el.text.trim().slice(0, 800);
      if (rawText.length < 10) continue;
    } else if (tag === 'figure' || tag === 'img') {
      kind = 'image';
      const img = tag === 'img' ? el : el.querySelector('img');
      const figcaption = tag === 'figure' ? el.querySelector('figcaption')?.text.trim() : '';
      const alt = img?.getAttribute('alt')?.trim() || '';
      altOrCaption = [figcaption, alt].filter(Boolean).join('. ');
      if (!altOrCaption) continue;
      rawText = altOrCaption;
      if (img) processedEls.add(img);
    } else {
      kind = 'paragraph';
      rawText = cleanNodeText(el);
      if (rawText.length < 15) continue;
    }

    processedEls.add(el);
    const index = paragraphs.length + 1;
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

  return { title: pageTitle, paragraphs };
}

export async function fetchAndExtractCourseUrl(rawInputUrl: string): Promise<CourseSource> {
  let currentUrl = await assertPublicExternalUrl(rawInputUrl);
  let res: Response | null = null;

  for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
    res = await fetch(currentUrl.toString(), {
      method: 'GET',
      redirect: 'manual',
      signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
      headers: {
        'User-Agent':
          'Mozilla/5.0 (compatible; ChideraOdesigo/1.0; +https://chidera-odesigo.local)',
        Accept: 'text/html,application/xhtml+xml,text/plain;q=0.9,*/*;q=0.5',
      },
    });

    if (res.status >= 300 && res.status < 400) {
      const location = res.headers.get('location');
      if (!location) {
        throw new Error('The course page returned an empty redirect.');
      }
      if (hop === MAX_REDIRECTS) {
        throw new Error('Too many redirects while loading that URL.');
      }
      const nextUrl = new URL(location, currentUrl);
      currentUrl = await assertPublicExternalUrl(nextUrl.toString());
      continue;
    }
    break;
  }

  if (!res) {
    throw new Error('Unable to reach that course URL.');
  }

  if (!res.ok) {
    if (res.status === 401 || res.status === 403) {
      throw new Error(
        'This page requires sign-in or blocks external fetching. Save the lesson as a PDF and upload it instead.'
      );
    }
    throw new Error(`Could not load course URL (HTTP ${res.status}).`);
  }

  const contentType = (res.headers.get('content-type') || '').toLowerCase();
  if (contentType.includes('application/pdf')) {
    throw new Error(
      'That link points directly to a PDF file. Download the PDF and upload it using the upload button.'
    );
  }
  if (
    contentType &&
    !contentType.includes('text/html') &&
    !contentType.includes('application/xhtml+xml') &&
    !contentType.includes('text/plain')
  ) {
    throw new Error(`Unsupported page format (${contentType.split(';')[0]}).`);
  }

  const bodyText = await readBoundedText(res);
  const finalUrl = currentUrl.toString();

  if (contentType.includes('text/plain')) {
    const blocks = bodyText
      .split(/\n{2,}/)
      .map((s) => s.replace(/\s+/g, ' ').trim())
      .filter((s) => s.length >= 15);
    const paragraphs: CourseParagraph[] = blocks.map((rawText, idx) => ({
      index: idx + 1,
      id: `p_${idx + 1}`,
      kind: 'paragraph',
      rawText,
    }));
    if (paragraphs.length === 0) {
      throw new Error('No readable text found at that URL.');
    }
    return {
      id: normalizeUrlId(finalUrl),
      title: currentUrl.hostname,
      type: 'website',
      url: finalUrl,
      isRemoteExtract: true,
      paragraphs,
    };
  }

  const { title, paragraphs } = extractParagraphsFromHtml(bodyText, finalUrl);
  if (paragraphs.length === 0) {
    throw new Error(
      'No readable lesson text was found (the site may require login or load content with JavaScript). Save the page as a PDF and upload it instead.'
    );
  }

  return {
    id: normalizeUrlId(finalUrl),
    title,
    type: 'website',
    url: finalUrl,
    isRemoteExtract: true,
    paragraphs,
  };
}
