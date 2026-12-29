import { parse as parseHtml } from 'node-html-parser';
import type {
  CourseParagraph,
  CourseSource,
  ExploreItem,
  ExploreItemKind,
  ExploreResponse,
  ExploreTopicId,
} from '../core/types';

interface TopicConfig {
  id: ExploreTopicId;
  label: string;
  bookQuery: string;
  paperQuery: string;
  arxivQuery: string;
  essayQuery: string;
  keywords: string[];
}

export const EXPLORE_TOPICS: Record<ExploreTopicId, TopicConfig> = {
  law: {
    id: 'law',
    label: 'Law & Policy',
    bookQuery: 'constitutional law jurisprudence legal theory',
    paperQuery: 'constitutional law legal theory governance',
    arxivQuery: 'all:legal+OR+all:regulation+OR+all:law',
    essayQuery: 'jurisprudence constitutional law legal philosophy',
    keywords: [
      'law', 'legal', 'court', 'statute', 'contract', 'tort', 'criminal', 'constitution',
      'constitutional', 'rights', 'justice', 'jurisprudence', 'policy', 'regulation',
      'lawyer', 'judge', 'trial', 'appeal', 'evidence', 'litigation', 'equity', 'trusts',
      'governance', 'parliament', 'legislation', 'treaty', 'international law', 'human rights',
    ],
  },
  technology: {
    id: 'technology',
    label: 'Technology',
    bookQuery: 'computer science artificial intelligence software design',
    paperQuery: 'large language models software engineering systems',
    arxivQuery: 'cat:cs.AI+OR+cat:cs.SE+OR+cat:cs.LG',
    essayQuery: 'computer science distributed systems artificial intelligence',
    keywords: [
      'code', 'coding', 'software', 'algorithm', 'computer', 'programming', 'ai',
      'artificial intelligence', 'machine learning', 'neural', 'model', 'llm', 'data',
      'database', 'api', 'server', 'web', 'cloud', 'security', 'crypto', 'encryption',
      'system', 'engineering', 'robot', 'tech', 'technology', 'computing', 'python',
      'javascript', 'typescript', 'network', 'hardware',
    ],
  },
  science: {
    id: 'science',
    label: 'Science',
    bookQuery: 'physics biology scientific discovery nature',
    paperQuery: 'neuroscience climate science molecular biology',
    arxivQuery: 'cat:q-bio+OR+cat:physics.pop-ph+OR+cat:astro-ph',
    essayQuery: 'scientific method biology physics cosmology',
    keywords: [
      'science', 'scientific', 'physics', 'quantum', 'biology', 'chemistry', 'genetics',
      'dna', 'evolution', 'climate', 'space', 'astronomy', 'cosmos', 'cell', 'energy',
      'ecology', 'medicine', 'health', 'brain', 'neuroscience', 'research', 'experiment',
      'molecule', 'atom', 'lab', 'nature', 'earth',
    ],
  },
  philosophy: {
    id: 'philosophy',
    label: 'Philosophy',
    bookQuery: 'philosophy ethics stoicism epistemology',
    paperQuery: 'moral philosophy ethics epistemology meaning',
    arxivQuery: 'all:ethics+OR+all:epistemology+OR+all:philosophy',
    essayQuery: 'stoicism virtue ethics philosophy of mind',
    keywords: [
      'philosophy', 'ethics', 'moral', 'virtue', 'stoic', 'stoicism', 'plato', 'aristotle',
      'kant', 'socrates', 'nietzsche', 'meaning', 'truth', 'logic', 'existential',
      'consciousness', 'mind', 'hope', 'love', 'wisdom', 'free will', 'metaphysics',
      'epistemology', 'humanity', 'purpose',
    ],
  },
  literature: {
    id: 'literature',
    label: 'Literature',
    bookQuery: 'classic literature world essays fiction',
    paperQuery: 'literary criticism narrative theory storytelling',
    arxivQuery: 'all:narrative+OR+all:literature',
    essayQuery: 'literary essay storytelling modernist literature',
    keywords: [
      'book', 'books', 'novel', 'fiction', 'literature', 'poetry', 'poem', 'essay',
      'essays', 'writing', 'writer', 'author', 'story', 'stories', 'narrative',
      'reading', 'classic', 'literary', 'memoir', 'drama', 'prose', 'shakespeare',
    ],
  },
  history: {
    id: 'history',
    label: 'History',
    bookQuery: 'world history civilizations historical essays',
    paperQuery: 'economic history social history historiography',
    arxivQuery: 'all:history+AND+all:civilization',
    essayQuery: 'world history renaissance enlightenment industrial revolution',
    keywords: [
      'history', 'historical', 'century', 'empire', 'war', 'revolution', 'ancient',
      'medieval', 'renaissance', 'civilization', 'archive', 'colonial', 'republic',
      'democracy', 'culture', 'heritage', 'biography', 'era', 'timeline',
    ],
  },
  economics: {
    id: 'economics',
    label: 'Economics',
    bookQuery: 'economics macroeconomics markets public policy',
    paperQuery: 'macroeconomics monetary policy economic growth',
    arxivQuery: 'cat:econ.GN+OR+cat:q-fin.EC',
    essayQuery: 'behavioral economics macroeconomics game theory',
    keywords: [
      'economy', 'economics', 'economic', 'market', 'markets', 'finance', 'financial',
      'money', 'inflation', 'trade', 'gdp', 'tax', 'bank', 'banking', 'investment',
      'business', 'startup', 'company', 'strategy', 'capital', 'incentive', 'pricing',
      'game theory', 'macro', 'micro',
    ],
  },
  psychology: {
    id: 'psychology',
    label: 'Psychology',
    bookQuery: 'cognitive psychology habits decision making',
    paperQuery: 'cognitive psychology memory attention decision making',
    arxivQuery: 'all:cognition+OR+all:psychology+OR+all:decision+making',
    essayQuery: 'cognitive bias memory formation behavioral psychology',
    keywords: [
      'psychology', 'psychological', 'mindset', 'habit', 'habits', 'memory', 'attention',
      'focus', 'sleep', 'emotion', 'emotions', 'anxiety', 'stress', 'therapy', 'behavior',
      'behaviour', 'cognitive', 'bias', 'motivation', 'learning', 'perception', 'trauma',
      'happiness', 'relationship', 'relationships',
    ],
  },
};

const TOPIC_IDS = Object.keys(EXPLORE_TOPICS) as ExploreTopicId[];
const USER_AGENT = 'OdeeReader/1.0 (https://odee.app)';
const CACHE_TTL_MS = 30 * 60 * 1000;
const MAX_CACHE_ENTRIES = 80;

const exploreCache = new Map<string, { expiresAt: number; data: ExploreResponse }>();
const openCache = new Map<string, { expiresAt: number; source: CourseSource }>();

function safeHttpUrl(raw: unknown): string | null {
  if (typeof raw !== 'string' || !raw.trim()) return null;
  try {
    const parsed = new URL(raw.trim());
    if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
      return parsed.toString();
    }
    return null;
  } catch {
    return null;
  }
}

function stripHtmlAndWhitespace(raw: unknown, maxLen = 420): string {
  if (typeof raw !== 'string') return '';
  const withoutTags = raw.replace(/<[^>]+>/g, ' ').replace(/&nbsp;/gi, ' ');
  const decoded = withoutTags
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'");
  const normalized = decoded.replace(/\s+/g, ' ').trim();
  if (normalized.length <= maxLen) return normalized;
  return `${normalized.slice(0, maxLen - 3).trimEnd()}...`;
}

function reconstructOpenAlexAbstract(index: unknown): string {
  if (!index || typeof index !== 'object') return '';
  const entries = Object.entries(index as Record<string, unknown>);
  if (entries.length === 0) return '';
  const words: string[] = [];
  for (const [word, positions] of entries) {
    if (!Array.isArray(positions)) continue;
    for (const pos of positions) {
      if (typeof pos === 'number' && pos >= 0 && pos < 600) {
        words[pos] = word;
      }
    }
  }
  return stripHtmlAndWhitespace(words.filter(Boolean).join(' '), 500);
}

function hashAccentIndex(seed: string): number {
  let h = 0;
  for (let i = 0; i < seed.length; i++) {
    h = (h * 31 + seed.charCodeAt(i)) | 0;
  }
  return Math.abs(h) % 6;
}

function estimateReadTime(text: string): string {
  const words = text.trim().split(/\s+/).filter(Boolean).length;
  const mins = Math.max(2, Math.round(words / 200));
  return `${mins} min`;
}

export function detectInterestsFromSignals(signals: string[]): ExploreTopicId[] {
  const cleaned = signals
    .filter((s): s is string => typeof s === 'string')
    .map((s) => s.toLowerCase().slice(0, 240))
    .join(' ');

  if (!cleaned.trim()) return ['literature', 'philosophy', 'science', 'law'];

  const scores = new Map<ExploreTopicId, number>();
  for (const topicId of TOPIC_IDS) {
    let score = 0;
    for (const kw of EXPLORE_TOPICS[topicId].keywords) {
      if (kw.includes(' ')) {
        if (cleaned.includes(kw)) score += 3;
      } else {
        const re = new RegExp(`\\b${kw.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`, 'g');
        const matches = cleaned.match(re);
        if (matches) score += Math.min(matches.length, 4) * (kw.length >= 5 ? 2 : 1);
      }
    }
    if (score > 0) scores.set(topicId, score);
  }

  const ranked = [...scores.entries()]
    .sort((a, b) => b[1] - a[1])
    .map(([id]) => id);

  if (ranked.length === 0) return ['literature', 'philosophy', 'science', 'law'];
  const defaults: ExploreTopicId[] = ['law', 'technology', 'science', 'philosophy', 'literature'];
  for (const fallback of defaults) {
    if (ranked.length >= 4) break;
    if (!ranked.includes(fallback)) ranked.push(fallback);
  }
  return ranked.slice(0, 4);
}

function normalizeTopicId(raw: unknown): ExploreTopicId | null {
  if (typeof raw !== 'string') return null;
  const lower = raw.trim().toLowerCase() as ExploreTopicId;
  return lower in EXPLORE_TOPICS ? lower : null;
}

function trimCache<T>(map: Map<string, T>) {
  while (map.size > MAX_CACHE_ENTRIES) {
    const firstKey = map.keys().next().value;
    if (firstKey === undefined) break;
    map.delete(firstKey);
  }
}

async function fetchOpenLibraryBooks(query: string, limit = 10): Promise<ExploreItem[]> {
  const url = `https://openlibrary.org/search.json?q=${encodeURIComponent(query)}&limit=${limit}&fields=key,title,author_name,first_publish_year,cover_i,subject,ia`;
  const res = await fetch(url, {
    headers: { 'User-Agent': USER_AGENT },
    signal: AbortSignal.timeout(6500),
  });
  if (!res.ok) return [];
  const data = (await res.json()) as { docs?: Array<Record<string, unknown>> };
  const docs = Array.isArray(data.docs) ? data.docs : [];

  const items: ExploreItem[] = [];
  const seen = new Set<string>();
  for (const doc of docs) {
    const key = typeof doc.key === 'string' ? doc.key : '';
    const title = typeof doc.title === 'string' ? doc.title.trim() : '';
    if (!key || !title) continue;
    const dedupeKey = title.toLowerCase();
    if (seen.has(dedupeKey)) continue;
    seen.add(dedupeKey);

    const authors = Array.isArray(doc.author_name)
      ? doc.author_name.filter((a): a is string => typeof a === 'string').slice(0, 2)
      : [];
    const coverId = typeof doc.cover_i === 'number' && doc.cover_i > 0 ? doc.cover_i : null;
    const iaIds = Array.isArray(doc.ia)
      ? doc.ia.filter((id): id is string => typeof id === 'string')
      : [];
    const subjects = Array.isArray(doc.subject)
      ? doc.subject
          .filter((s): s is string => typeof s === 'string' && s.length < 28)
          .slice(0, 3)
      : [];
    const year =
      typeof doc.first_publish_year === 'number' && doc.first_publish_year > 0
        ? doc.first_publish_year
        : undefined;

    const externalUrl = safeHttpUrl(`https://openlibrary.org${key}`) || 'https://openlibrary.org';
    items.push({
      id: `ol:${key}`,
      kind: 'book',
      title: title.slice(0, 120),
      author: authors.length > 0 ? authors.join(', ') : 'Unknown author',
      year,
      sourceName: iaIds.length > 0 ? 'Open Library · Readable' : 'Open Library',
      summary:
        subjects.length > 0
          ? `Explores ${subjects.join(', ').toLowerCase()}. Open in Odee to inspect its overview and listen hands-free.`
          : 'Published volume indexed in Open Library. Open in Odee to inspect its overview and save it to your shelf.',
      externalUrl,
      coverUrl: coverId ? `https://covers.openlibrary.org/b/id/${coverId}-M.jpg` : undefined,
      subjectTags: subjects,
      accentIndex: hashAccentIndex(key),
      olKey: key,
      archiveId: iaIds[0],
      readTimeLabel: iaIds.length > 0 ? 'Full edition' : 'Book overview',
    });
    if (items.length >= 8) break;
  }
  return items;
}

async function fetchOpenAlexPapers(query: string, limit = 8): Promise<ExploreItem[]> {
  const url = `https://api.openalex.org/works?search=${encodeURIComponent(query)}&per-page=${limit}&filter=is_oa:true&sort=publication_year:desc`;
  const res = await fetch(url, {
    headers: { 'User-Agent': USER_AGENT },
    signal: AbortSignal.timeout(5000),
  });
  if (!res.ok) return [];
  const data = (await res.json()) as { results?: Array<Record<string, unknown>> };
  const results = Array.isArray(data.results) ? data.results : [];

  const items: ExploreItem[] = [];
  const seen = new Set<string>();
  for (const w of results) {
    const title = stripHtmlAndWhitespace(w.title, 140);
    if (!title) continue;
    const dedupeKey = title.toLowerCase();
    if (seen.has(dedupeKey)) continue;
    seen.add(dedupeKey);

    const authorships = Array.isArray(w.authorships) ? w.authorships : [];
    const authors = authorships
      .map((a) => (a && typeof a === 'object' ? (a as { author?: { display_name?: unknown } }).author?.display_name : ''))
      .filter((n): n is string => typeof n === 'string' && n.trim().length > 0)
      .slice(0, 2);

    const primaryLoc = w.primary_location as
      | { landing_page_url?: unknown; pdf_url?: unknown; source?: { display_name?: unknown } }
      | undefined;
    const externalUrl =
      safeHttpUrl(primaryLoc?.landing_page_url) ||
      safeHttpUrl(primaryLoc?.pdf_url) ||
      safeHttpUrl(w.doi) ||
      safeHttpUrl(w.id);
    if (!externalUrl) continue;

    const abstract = reconstructOpenAlexAbstract(w.abstract_inverted_index);
    const venue =
      typeof primaryLoc?.source?.display_name === 'string'
        ? primaryLoc.source.display_name.slice(0, 48)
        : 'OpenAlex';
    const year =
      typeof w.publication_year === 'number' && w.publication_year > 1900
        ? w.publication_year
        : undefined;

    const concepts = Array.isArray(w.concepts)
      ? w.concepts
          .map((c) => (c && typeof c === 'object' ? (c as { display_name?: unknown }).display_name : ''))
          .filter((n): n is string => typeof n === 'string' && n.length < 28)
          .slice(0, 3)
      : [];

    const idRaw = typeof w.id === 'string' ? w.id.split('/').pop() || title.slice(0, 24) : title.slice(0, 24);
    items.push({
      id: `oa:${idRaw}`,
      kind: 'paper',
      title,
      author: authors.length > 0 ? authors.join(', ') : 'Research authors',
      year,
      sourceName: venue,
      summary: abstract || 'Open-access research paper indexed in OpenAlex. Tap to listen to the overview and jump to the full study.',
      externalUrl,
      subjectTags: concepts,
      accentIndex: hashAccentIndex(idRaw),
      readTimeLabel: abstract ? estimateReadTime(abstract) : 'Paper brief',
    });
    if (items.length >= 6) break;
  }
  return items;
}

async function fetchCrossRefPapers(query: string, limit = 6): Promise<ExploreItem[]> {
  const url = `https://api.crossref.org/works?query=${encodeURIComponent(query)}&rows=${limit}&sort=published&order=desc&select=title,author,published,URL,abstract,container-title,DOI`;
  const res = await fetch(url, {
    headers: { 'User-Agent': USER_AGENT },
    signal: AbortSignal.timeout(6000),
  });
  if (!res.ok) return [];
  const data = (await res.json()) as { message?: { items?: Array<Record<string, unknown>> } };
  const rawItems = Array.isArray(data.message?.items) ? data.message.items : [];

  const items: ExploreItem[] = [];
  for (const w of rawItems) {
    const titleArr = Array.isArray(w.title) ? w.title : [];
    const title = stripHtmlAndWhitespace(titleArr[0], 140);
    if (!title) continue;
    const externalUrl = safeHttpUrl(w.URL);
    if (!externalUrl) continue;

    const rawAuthors = Array.isArray(w.author) ? w.author : [];
    const authors = rawAuthors
      .map((a) => {
        if (!a || typeof a !== 'object') return '';
        const rec = a as { given?: unknown; family?: unknown };
        return [rec.given, rec.family].filter((s) => typeof s === 'string' && s).join(' ');
      })
      .filter(Boolean)
      .slice(0, 2);

    const dateParts = (w.published as { 'date-parts'?: number[][] } | undefined)?.['date-parts'];
    const year = Array.isArray(dateParts?.[0]) && typeof dateParts[0][0] === 'number'
      ? dateParts[0][0]
      : undefined;
    const venueArr = Array.isArray(w['container-title']) ? w['container-title'] : [];
    const venue = typeof venueArr[0] === 'string' ? venueArr[0].slice(0, 48) : 'CrossRef Journal';
    const abstract = stripHtmlAndWhitespace(w.abstract, 480);
    const doi = typeof w.DOI === 'string' ? w.DOI : title.slice(0, 24);

    items.push({
      id: `cr:${doi}`,
      kind: 'paper',
      title,
      author: authors.length > 0 ? authors.join(', ') : 'Research authors',
      year,
      sourceName: venue,
      summary: abstract || 'Peer-reviewed publication indexed in CrossRef. Open to inspect details and listen.',
      externalUrl,
      subjectTags: [],
      accentIndex: hashAccentIndex(doi),
      readTimeLabel: abstract ? estimateReadTime(abstract) : 'Paper brief',
    });
  }
  return items;
}

async function fetchArxivPapers(arxivQuery: string, maxResults = 5): Promise<ExploreItem[]> {
  const url = `https://export.arxiv.org/api/query?search_query=${arxivQuery}&max_results=${maxResults}&sortBy=submittedDate&sortOrder=descending`;
  const res = await fetch(url, {
    headers: { 'User-Agent': USER_AGENT },
    signal: AbortSignal.timeout(6500),
  });
  if (!res.ok) return [];
  const xml = await res.text();
  const root = parseHtml(xml);
  const entries = root.querySelectorAll('entry');

  const items: ExploreItem[] = [];
  for (const entry of entries) {
    const idUrl = safeHttpUrl(entry.querySelector('id')?.textContent || '');
    const title = stripHtmlAndWhitespace(entry.querySelector('title')?.textContent || '', 140);
    const summary = stripHtmlAndWhitespace(entry.querySelector('summary')?.textContent || '', 500);
    if (!title || !idUrl) continue;
    const published = entry.querySelector('published')?.textContent || '';
    const yearMatch = published.match(/^(\d{4})/);
    const year = yearMatch ? Number(yearMatch[1]) : undefined;
    const authors = entry
      .querySelectorAll('author name')
      .map((n) => stripHtmlAndWhitespace(n.textContent, 40))
      .filter(Boolean)
      .slice(0, 2);

    const cat = entry.querySelector('category')?.getAttribute('term') || '';
    const shortId = idUrl.split('/').pop() || title.slice(0, 20);
    items.push({
      id: `ax:${shortId}`,
      kind: 'paper',
      title,
      author: authors.length > 0 ? authors.join(', ') : 'arXiv authors',
      year,
      sourceName: 'arXiv Preprint',
      summary: summary || 'Fresh research preprint on arXiv.',
      externalUrl: idUrl,
      subjectTags: cat ? [cat] : [],
      accentIndex: hashAccentIndex(shortId),
      readTimeLabel: summary ? estimateReadTime(summary) : 'Preprint brief',
    });
  }
  return items;
}

async function fetchWikipediaEssays(query: string, limit = 6): Promise<ExploreItem[]> {
  const url = `https://en.wikipedia.org/w/api.php?action=query&list=search&srsearch=${encodeURIComponent(query)}&format=json&srlimit=${limit}`;
  const res = await fetch(url, {
    headers: { 'User-Agent': USER_AGENT },
    signal: AbortSignal.timeout(4500),
  });
  if (!res.ok) return [];
  const data = (await res.json()) as {
    query?: { search?: Array<{ pageid?: number; title?: string; snippet?: string; wordcount?: number }> };
  };
  const results = Array.isArray(data.query?.search) ? data.query.search : [];

  const items: ExploreItem[] = [];
  for (const r of results) {
    const title = typeof r.title === 'string' ? r.title.trim() : '';
    if (!title) continue;
    const snippet = stripHtmlAndWhitespace(r.snippet || '', 300);
    const words = typeof r.wordcount === 'number' && r.wordcount > 0 ? r.wordcount : 1200;
    const readMins = Math.max(3, Math.min(25, Math.round(words / 220)));
    const wikiUrl = safeHttpUrl(`https://en.wikipedia.org/wiki/${encodeURIComponent(title.replace(/ /g, '_'))}`);
    if (!wikiUrl) continue;

    items.push({
      id: `wk:${r.pageid || title}`,
      kind: 'essay',
      title,
      author: 'Reference Essay',
      sourceName: 'Wikipedia · Full audio',
      summary: snippet || 'Long-form overview ready to listen to directly inside Odee.',
      externalUrl: wikiUrl,
      subjectTags: ['Full essay'],
      accentIndex: hashAccentIndex(title),
      wikiTitle: title,
      readTimeLabel: `${readMins} min`,
    });
  }
  return items;
}

export async function getExploreFeed(params: {
  query?: string;
  topic?: string;
  signals?: string[];
  refresh?: boolean;
}): Promise<ExploreResponse> {
  const safeQuery = typeof params.query === 'string' ? params.query.trim().slice(0, 120) : '';
  const safeSignals = Array.isArray(params.signals)
    ? params.signals
        .filter((s): s is string => typeof s === 'string' && s.trim().length > 0)
        .slice(0, 10)
        .map((s) => s.trim().slice(0, 180))
    : [];

  const detectedInterests = detectInterestsFromSignals(safeSignals);
  const explicitTopic = normalizeTopicId(params.topic);
  const activeTopic: ExploreTopicId = explicitTopic || detectedInterests[0] || 'law';
  const topicCfg = EXPLORE_TOPICS[activeTopic];

  const isPersonalized = !safeQuery && !explicitTopic && safeSignals.length > 0;
  const cacheKey = `${activeTopic}|${safeQuery.toLowerCase()}|${isPersonalized ? 'p' : 'g'}`;

  if (!params.refresh) {
    const cached = exploreCache.get(cacheKey);
    if (cached && cached.expiresAt > Date.now()) {
      return {
        ...cached.data,
        detectedInterests,
        personalized: isPersonalized,
        personalizedReason: isPersonalized
          ? `Tailored from your recent reading and chats around ${topicCfg.label}`
          : cached.data.personalizedReason,
      };
    }
  }

  const bookQuery = safeQuery || topicCfg.bookQuery;
  const paperQuery = safeQuery || topicCfg.paperQuery;
  const essayQuery = safeQuery || topicCfg.essayQuery;
  const arxivQuery = safeQuery
    ? `all:${encodeURIComponent(safeQuery.replace(/\s+/g, '+AND+'))}`
    : topicCfg.arxivQuery;

  const [booksRes, openAlexRes, arxivRes, essaysRes] = await Promise.allSettled([
    fetchOpenLibraryBooks(bookQuery, 10),
    fetchOpenAlexPapers(paperQuery, 8),
    fetchArxivPapers(arxivQuery, 5),
    fetchWikipediaEssays(essayQuery, 6),
  ]);

  const books = booksRes.status === 'fulfilled' ? booksRes.value : [];
  let papers = openAlexRes.status === 'fulfilled' ? openAlexRes.value : [];
  const arxiv = arxivRes.status === 'fulfilled' ? arxivRes.value : [];
  const essays = essaysRes.status === 'fulfilled' ? essaysRes.value : [];

  if (papers.length < 3) {
    const crossRef = await fetchCrossRefPapers(paperQuery, 6).catch(() => []);
    papers = [...papers, ...crossRef];
  }

  const mergedPapers: ExploreItem[] = [];
  const seenPaperTitles = new Set<string>();
  for (const p of [...papers, ...arxiv]) {
    const key = p.title.toLowerCase();
    if (seenPaperTitles.has(key)) continue;
    seenPaperTitles.add(key);
    mergedPapers.push(p);
    if (mergedPapers.length >= 8) break;
  }

  // Pick a compelling featured item with rich description or cover
  const featured =
    mergedPapers.find((p) => p.summary.length > 140) ||
    books.find((b) => Boolean(b.coverUrl)) ||
    essays[0] ||
    books[0] ||
    mergedPapers[0] ||
    null;

  const response: ExploreResponse = {
    topic: activeTopic,
    topicLabel: topicCfg.label,
    query: safeQuery,
    personalized: isPersonalized,
    personalizedReason: safeQuery
      ? `Books, papers, and essays matching “${safeQuery}”`
      : isPersonalized
        ? `Tailored from your recent reading and chats around ${topicCfg.label}`
        : `Curated books, papers, and essays in ${topicCfg.label}`,
    detectedInterests,
    featured,
    books,
    papers: mergedPapers,
    essays,
    fetchedAt: Date.now(),
  };

  if (books.length > 0 || mergedPapers.length > 0 || essays.length > 0) {
    exploreCache.set(cacheKey, { expiresAt: Date.now() + CACHE_TTL_MS, data: response });
    trimCache(exploreCache);
  }

  return response;
}

function splitTextIntoParagraphs(text: string, prefix: string): CourseParagraph[] {
  const rawBlocks = text
    .split(/\n{2,}/)
    .map((b) => b.trim())
    .filter((b) => b.length >= 25)
    .slice(0, 60);

  const paragraphs: CourseParagraph[] = [];
  let currentHeading = '';
  for (const block of rawBlocks) {
    const headingMatch = block.match(/^={2,}\s*(.+?)\s*={2,}$/);
    if (headingMatch) {
      currentHeading = headingMatch[1].trim();
      paragraphs.push({
        index: paragraphs.length + 1,
        id: `${prefix}-p-${paragraphs.length + 1}`,
        kind: 'heading',
        headingLevel: 2,
        headingContext: currentHeading,
        rawText: currentHeading,
      });
      continue;
    }
    const clean = block.replace(/^={2,}|={2,}$/g, '').replace(/\s+/g, ' ').trim();
    if (!clean) continue;
    paragraphs.push({
      index: paragraphs.length + 1,
      id: `${prefix}-p-${paragraphs.length + 1}`,
      kind: 'paragraph',
      headingContext: currentHeading || undefined,
      rawText: clean.slice(0, 1800),
    });
  }
  return paragraphs;
}

export async function openExploreItemAsCourseSource(rawItem: unknown): Promise<CourseSource> {
  if (!rawItem || typeof rawItem !== 'object') {
    throw new Error('Missing item details.');
  }
  const input = rawItem as Record<string, unknown>;
  const kind = input.kind as ExploreItemKind;
  if (kind !== 'book' && kind !== 'paper' && kind !== 'essay') {
    throw new Error('Unsupported item type.');
  }

  const id = typeof input.id === 'string' ? input.id.slice(0, 120) : `exp-${Date.now()}`;
  const title = stripHtmlAndWhitespace(input.title, 180) || 'Explore reading';
  const author = stripHtmlAndWhitespace(input.author, 100) || 'Unknown author';
  const sourceName = stripHtmlAndWhitespace(input.sourceName, 80) || 'Explore';
  const summary = stripHtmlAndWhitespace(input.summary, 1200);
  const year = typeof input.year === 'number' && input.year > 1000 && input.year < 2100 ? input.year : undefined;
  const externalUrl = safeHttpUrl(input.externalUrl) || undefined;
  const wikiTitle = typeof input.wikiTitle === 'string' ? input.wikiTitle.trim().slice(0, 160) : '';
  const olKey = typeof input.olKey === 'string' && /^\/works\/OL\d+W$/i.test(input.olKey.trim())
    ? input.olKey.trim()
    : '';

  const cached = openCache.get(id);
  if (cached && cached.expiresAt > Date.now()) {
    return cached.source;
  }

  const paragraphs: CourseParagraph[] = [];

  if (kind === 'essay' && wikiTitle) {
    const apiUrl = `https://en.wikipedia.org/w/api.php?action=query&prop=extracts&explaintext=1&exlimit=1&titles=${encodeURIComponent(wikiTitle)}&format=json`;
    const res = await fetch(apiUrl, {
      headers: { 'User-Agent': USER_AGENT },
      signal: AbortSignal.timeout(7000),
    }).catch(() => null);
    if (res && res.ok) {
      const data = (await res.json()) as {
        query?: { pages?: Record<string, { extract?: string }> };
      };
      const page = Object.values(data.query?.pages || {})[0];
      if (page?.extract) {
        const parsed = splitTextIntoParagraphs(page.extract, `exp-${id}`);
        paragraphs.push(...parsed);
      }
    }
  } else if (kind === 'book' && olKey) {
    const workUrl = `https://openlibrary.org${olKey}.json`;
    const res = await fetch(workUrl, {
      headers: { 'User-Agent': USER_AGENT },
      signal: AbortSignal.timeout(6500),
    }).catch(() => null);

    let description = '';
    let subjects: string[] = [];
    if (res && res.ok) {
      const work = (await res.json()) as {
        description?: string | { value?: string };
        subjects?: unknown[];
      };
      description =
        typeof work.description === 'string'
          ? work.description
          : typeof work.description?.value === 'string'
            ? work.description.value
            : '';
      subjects = Array.isArray(work.subjects)
        ? work.subjects.filter((s): s is string => typeof s === 'string').slice(0, 8)
        : [];
    }

    paragraphs.push({
      index: 1,
      id: `${id}-p-1`,
      kind: 'heading',
      headingLevel: 2,
      rawText: `${title}${year ? ` (${year})` : ''}`,
    });
    paragraphs.push({
      index: 2,
      id: `${id}-p-2`,
      kind: 'paragraph',
      rawText: `By ${author}. Published in ${sourceName.replace(' · Readable', '')}.`,
    });
    const cleanDesc = stripHtmlAndWhitespace(description, 2600);
    if (cleanDesc) {
      const descChunks = cleanDesc.split(/(?<=[.!?])\s+(?=[A-Z])/);
      let buffer = '';
      for (const sentence of descChunks) {
        if ((buffer + ' ' + sentence).length > 520 && buffer) {
          paragraphs.push({
            index: paragraphs.length + 1,
            id: `${id}-p-${paragraphs.length + 1}`,
            kind: 'paragraph',
            rawText: buffer.trim(),
          });
          buffer = sentence;
        } else {
          buffer = buffer ? `${buffer} ${sentence}` : sentence;
        }
      }
      if (buffer.trim()) {
        paragraphs.push({
          index: paragraphs.length + 1,
          id: `${id}-p-${paragraphs.length + 1}`,
          kind: 'paragraph',
          rawText: buffer.trim(),
        });
      }
    } else if (summary) {
      paragraphs.push({
        index: paragraphs.length + 1,
        id: `${id}-p-${paragraphs.length + 1}`,
        kind: 'paragraph',
        rawText: summary,
      });
    }
    if (subjects.length > 0) {
      paragraphs.push({
        index: paragraphs.length + 1,
        id: `${id}-p-${paragraphs.length + 1}`,
        kind: 'paragraph',
        rawText: `Key themes covered in this book include ${subjects.join(', ')}.`,
      });
    }
  }

  if (paragraphs.length === 0) {
    paragraphs.push({
      index: 1,
      id: `${id}-p-1`,
      kind: 'heading',
      headingLevel: 2,
      rawText: title,
    });
    paragraphs.push({
      index: 2,
      id: `${id}-p-2`,
      kind: 'paragraph',
      rawText: `${author}${year ? ` · ${year}` : ''} · ${sourceName}.`,
    });
    if (summary) {
      const chunks = summary.split(/(?<=[.!?])\s+(?=[A-Z])/);
      let buf = '';
      for (const s of chunks) {
        if ((buf + ' ' + s).length > 480 && buf) {
          paragraphs.push({
            index: paragraphs.length + 1,
            id: `${id}-p-${paragraphs.length + 1}`,
            kind: 'paragraph',
            rawText: buf.trim(),
          });
          buf = s;
        } else {
          buf = buf ? `${buf} ${s}` : s;
        }
      }
      if (buf.trim()) {
        paragraphs.push({
          index: paragraphs.length + 1,
          id: `${id}-p-${paragraphs.length + 1}`,
          kind: 'paragraph',
          rawText: buf.trim(),
        });
      }
    }
    if (externalUrl) {
      paragraphs.push({
        index: paragraphs.length + 1,
        id: `${id}-p-${paragraphs.length + 1}`,
        kind: 'paragraph',
        rawText:
          kind === 'paper'
            ? 'You can ask Odee to explain any concept in this paper abstract, or open the original publication link to read or download the full PDF.'
            : 'Open the original source link anytime if you would like to read the full edition.',
      });
    }
  }

  const courseSource: CourseSource = {
    id: `explore:${id}`,
    title,
    type: 'website',
    url: externalUrl,
    isRemoteExtract: true,
    paragraphs,
  };

  openCache.set(id, { expiresAt: Date.now() + CACHE_TTL_MS, source: courseSource });
  trimCache(openCache);
  return courseSource;
}
