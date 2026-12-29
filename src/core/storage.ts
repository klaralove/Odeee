import type { ReaderSettings, SavedNote, UnfinishedCourseEntry } from './types';

const DB_NAME = 'course_reader_db';
const DB_VERSION = 1;
const STORE_CLEAN = 'cleaned_paragraphs';
const STORE_PROGRESS = 'reading_progress';
const STORE_NOTES = 'saved_notes';

export function clampSpeed(speed: number): number {
  if (!Number.isFinite(speed)) return 1.0;
  return Math.round(Math.min(2.0, Math.max(0.75, speed)) * 100) / 100;
}

export function clampVolume(volume: number): number {
  if (!Number.isFinite(volume)) return 1.0;
  return Math.round(Math.min(1, Math.max(0, volume)) * 100) / 100;
}

export const DEFAULT_SETTINGS: ReaderSettings = {
  speed: 1.0,
  volume: 1.0,
  voice: 'Kore',
  fishVoiceId: '',
  deviceVoice: 'auto',
  ttsProvider: 'browser',
  useAiCleaning: true,
  darkMode: false,
  micEnabled: false,
  serverBaseUrl:
    typeof window !== 'undefined' && window.location.protocol === 'chrome-extension:'
      ? 'http://localhost:3000'
      : '',
};

function hasChromeStorage(): boolean {
  return typeof chrome !== 'undefined' && Boolean(chrome.storage?.local);
}

function openDb(): Promise<IDBDatabase | null> {
  if (typeof indexedDB === 'undefined') return Promise.resolve(null);
  return new Promise((resolve) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_CLEAN)) {
        db.createObjectStore(STORE_CLEAN);
      }
      if (!db.objectStoreNames.contains(STORE_PROGRESS)) {
        db.createObjectStore(STORE_PROGRESS);
      }
      if (!db.objectStoreNames.contains(STORE_NOTES)) {
        db.createObjectStore(STORE_NOTES, { keyPath: 'id' });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => resolve(null);
  });
}

async function idbGet<T>(storeName: string, key: string): Promise<T | null> {
  const db = await openDb();
  if (!db) return null;
  return new Promise((resolve) => {
    const tx = db.transaction(storeName, 'readonly');
    const req = tx.objectStore(storeName).get(key);
    req.onsuccess = () => resolve((req.result as T) ?? null);
    req.onerror = () => resolve(null);
  });
}

async function idbSet(storeName: string, key: string, value: unknown): Promise<void> {
  const db = await openDb();
  if (!db) return;
  await new Promise<void>((resolve) => {
    const tx = db.transaction(storeName, 'readwrite');
    tx.objectStore(storeName).put(value, key);
    tx.oncomplete = () => resolve();
    tx.onerror = () => resolve();
  });
}

export async function getSavedProgress(sourceId: string): Promise<number | null> {
  const storageKey = `progress:${sourceId}`;
  if (hasChromeStorage()) {
    const res = await chrome.storage.local.get(storageKey);
    if (typeof res[storageKey] === 'number') return res[storageKey];
  }
  const idbVal = await idbGet<number>(STORE_PROGRESS, sourceId);
  if (typeof idbVal === 'number') return idbVal;
  try {
    const raw = localStorage.getItem(`cr_${storageKey}`);
    return raw ? Number(raw) : null;
  } catch {
    return null;
  }
}

export async function saveProgress(sourceId: string, paragraphIndex: number): Promise<void> {
  const storageKey = `progress:${sourceId}`;
  if (hasChromeStorage()) {
    await chrome.storage.local.set({ [storageKey]: paragraphIndex });
  }
  await idbSet(STORE_PROGRESS, sourceId, paragraphIndex);
  try {
    localStorage.setItem(`cr_${storageKey}`, String(paragraphIndex));
  } catch {
    // ignore quota errors
  }
}

export async function getCachedCleanText(cacheKey: string): Promise<string | null> {
  const idbVal = await idbGet<string>(STORE_CLEAN, cacheKey);
  if (idbVal) return idbVal;
  if (hasChromeStorage()) {
    const res = await chrome.storage.local.get(cacheKey);
    if (typeof res[cacheKey] === 'string') return res[cacheKey];
  }
  return null;
}

export async function setCachedCleanText(cacheKey: string, cleaned: string): Promise<void> {
  await idbSet(STORE_CLEAN, cacheKey, cleaned);
  if (hasChromeStorage()) {
    await chrome.storage.local.set({ [cacheKey]: cleaned });
  }
}

const TTS_DEFAULT_MIGRATION_KEY = 'cr_tts_default_browser_v1';

async function applyTtsProviderMigration(settings: ReaderSettings): Promise<ReaderSettings> {
  let alreadyMigrated = false;
  if (hasChromeStorage()) {
    const res = await chrome.storage.local.get(TTS_DEFAULT_MIGRATION_KEY);
    alreadyMigrated = Boolean(res[TTS_DEFAULT_MIGRATION_KEY]);
  } else {
    try {
      alreadyMigrated = localStorage.getItem(TTS_DEFAULT_MIGRATION_KEY) === '1';
    } catch {
      alreadyMigrated = false;
    }
  }

  if (alreadyMigrated) return settings;

  if (hasChromeStorage()) {
    await chrome.storage.local.set({ [TTS_DEFAULT_MIGRATION_KEY]: '1' });
  }
  try {
    localStorage.setItem(TTS_DEFAULT_MIGRATION_KEY, '1');
  } catch {
    // ignore
  }

  if (settings.ttsProvider === 'auto') {
    const updated: ReaderSettings = { ...settings, ttsProvider: 'browser' };
    await saveSettings(updated);
    return updated;
  }
  return settings;
}

export async function loadSettings(): Promise<ReaderSettings> {
  const key = 'cr_settings';
  if (hasChromeStorage()) {
    const res = await chrome.storage.local.get(key);
    if (res[key]) {
      const merged: ReaderSettings = { ...DEFAULT_SETTINGS, ...res[key] };
      return applyTtsProviderMigration({
        ...merged,
        speed: clampSpeed(merged.speed),
        volume: clampVolume(merged.volume),
        darkMode: Boolean(merged.darkMode),
      });
    }
  }
  try {
    const raw = localStorage.getItem(key);
    if (raw) {
      const merged: ReaderSettings = { ...DEFAULT_SETTINGS, ...JSON.parse(raw) };
      return applyTtsProviderMigration({
        ...merged,
        speed: clampSpeed(merged.speed),
        volume: clampVolume(merged.volume),
        darkMode: Boolean(merged.darkMode),
      });
    }
  } catch {
    // ignore
  }
  return DEFAULT_SETTINGS;
}

export async function saveSettings(settings: ReaderSettings): Promise<void> {
  const normalized: ReaderSettings = {
    ...settings,
    speed: clampSpeed(settings.speed),
    volume: clampVolume(settings.volume),
    darkMode: Boolean(settings.darkMode),
  };
  const key = 'cr_settings';
  if (hasChromeStorage()) {
    await chrome.storage.local.set({ [key]: normalized });
  }
  try {
    localStorage.setItem(key, JSON.stringify(normalized));
  } catch {
    // ignore
  }
}

export async function loadNotes(): Promise<SavedNote[]> {
  const key = 'cr_notes';
  if (hasChromeStorage()) {
    const res = await chrome.storage.local.get(key);
    if (Array.isArray(res[key])) return res[key];
  }
  try {
    const raw = localStorage.getItem(key);
    if (raw) return JSON.parse(raw);
  } catch {
    // ignore
  }
  const db = await openDb();
  if (!db) return [];
  return new Promise((resolve) => {
    const tx = db.transaction(STORE_NOTES, 'readonly');
    const req = tx.objectStore(STORE_NOTES).getAll();
    req.onsuccess = () => resolve((req.result as SavedNote[]) || []);
    req.onerror = () => resolve([]);
  });
}

export async function saveNotesList(notes: SavedNote[]): Promise<void> {
  const key = 'cr_notes';
  if (hasChromeStorage()) {
    await chrome.storage.local.set({ [key]: notes });
  }
  try {
    localStorage.setItem(key, JSON.stringify(notes));
  } catch {
    // ignore
  }
  const db = await openDb();
  if (!db) return;
  await new Promise<void>((resolve) => {
    const tx = db.transaction(STORE_NOTES, 'readwrite');
    const store = tx.objectStore(STORE_NOTES);
    store.clear();
    for (const note of notes) {
      store.put(note);
    }
    tx.oncomplete = () => resolve();
    tx.onerror = () => resolve();
  });
}

export function getTodayDateKey(date = new Date()): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export async function loadStudyLog(): Promise<Record<string, number>> {
  const key = 'cr_study_log';
  if (hasChromeStorage()) {
    const res = await chrome.storage.local.get(key);
    if (res[key] && typeof res[key] === 'object') {
      return res[key] as Record<string, number>;
    }
  }
  try {
    const raw = localStorage.getItem(key);
    if (raw) return JSON.parse(raw) as Record<string, number>;
  } catch {
    // ignore
  }
  return {};
}

const BOOK_STUDY_KEY = 'cr_book_study_v1';

export async function loadBookStudyTotals(): Promise<Record<string, import('./types').BookStudyEntry>> {
  try {
    if (hasChromeStorage()) {
      const res = await chrome.storage.local.get(BOOK_STUDY_KEY);
      if (res[BOOK_STUDY_KEY] && typeof res[BOOK_STUDY_KEY] === 'object') {
        return res[BOOK_STUDY_KEY] as Record<string, import('./types').BookStudyEntry>;
      }
    }
    const raw = localStorage.getItem(BOOK_STUDY_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed === 'object') {
        return parsed as Record<string, import('./types').BookStudyEntry>;
      }
    }
  } catch {
    // ignore
  }
  return {};
}

export async function addStudyMinutes(
  minutesDelta: number,
  book?: { sourceId: string; sourceTitle: string }
): Promise<Record<string, number>> {
  const current = await loadStudyLog();
  const today = getTodayDateKey();
  const next = {
    ...current,
    [today]: Math.round(((current[today] || 0) + minutesDelta) * 100) / 100,
  };
  const key = 'cr_study_log';
  if (hasChromeStorage()) {
    await chrome.storage.local.set({ [key]: next });
  }
  try {
    localStorage.setItem(key, JSON.stringify(next));
  } catch {
    // ignore
  }
  if (book && book.sourceId) {
    const totals = await loadBookStudyTotals();
    const prev = totals[book.sourceId];
    const updatedTotals = {
      ...totals,
      [book.sourceId]: {
        sourceId: book.sourceId,
        sourceTitle: book.sourceTitle,
        minutes: Math.round(((prev?.minutes || 0) + minutesDelta) * 10) / 10,
        lastStudiedAt: Date.now(),
      },
    };
    if (hasChromeStorage()) {
      await chrome.storage.local.set({ [BOOK_STUDY_KEY]: updatedTotals });
    }
    try {
      localStorage.setItem(BOOK_STUDY_KEY, JSON.stringify(updatedTotals));
    } catch {
      // ignore
    }
  }
  return next;
}

const UNFINISHED_COURSES_KEY = 'cr_unfinished_courses_v1';
const LIBRARY_ITEMS_KEY = 'cr_library_v1';

async function readStoredList(key: string): Promise<UnfinishedCourseEntry[]> {
  if (hasChromeStorage()) {
    const res = await chrome.storage.local.get(key);
    if (Array.isArray(res[key])) {
      return res[key] as UnfinishedCourseEntry[];
    }
    return [];
  }
  try {
    const raw = localStorage.getItem(key);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) {
        return parsed as UnfinishedCourseEntry[];
      }
    }
  } catch {
    // ignore corrupt storage
  }
  return [];
}

async function persistStoredList(key: string, list: UnfinishedCourseEntry[]): Promise<void> {
  if (hasChromeStorage()) {
    await chrome.storage.local.set({ [key]: list });
  }
  try {
    localStorage.setItem(key, JSON.stringify(list));
  } catch {
    // ignore quota errors
  }
}

export async function loadUnfinishedCourses(): Promise<UnfinishedCourseEntry[]> {
  const list = await readStoredList(UNFINISHED_COURSES_KEY);
  return list
    .filter(
      (c) =>
        c &&
        typeof c.id === 'string' &&
        typeof c.title === 'string' &&
        c.totalParagraphs > 0 &&
        c.currentParagraph < c.totalParagraphs &&
        !c.completed
    )
    .sort((a, b) => b.updatedAt - a.updatedAt)
    .slice(0, 8);
}

export async function upsertUnfinishedCourse(
  entry: UnfinishedCourseEntry
): Promise<UnfinishedCourseEntry[]> {
  const current = await loadUnfinishedCourses();
  if (entry.completed || entry.totalParagraphs <= 1 || entry.currentParagraph >= entry.totalParagraphs) {
    const filtered = current.filter((c) => c.id !== entry.id);
    await persistStoredList(UNFINISHED_COURSES_KEY, filtered);
    return filtered;
  }
  const next = [entry, ...current.filter((c) => c.id !== entry.id)].slice(0, 8);
  await persistStoredList(UNFINISHED_COURSES_KEY, next);
  return next;
}

export async function removeUnfinishedCourse(id: string): Promise<UnfinishedCourseEntry[]> {
  const current = await loadUnfinishedCourses();
  const next = current.filter((c) => c.id !== id);
  await persistStoredList(UNFINISHED_COURSES_KEY, next);
  return next;
}

export async function loadLibraryItems(): Promise<UnfinishedCourseEntry[]> {
  let list = await readStoredList(LIBRARY_ITEMS_KEY);
  if (list.length === 0) {
    const legacy = await readStoredList(UNFINISHED_COURSES_KEY);
    if (legacy.length > 0) {
      list = legacy.filter((c) => c && typeof c.id === 'string' && typeof c.title === 'string');
      await persistStoredList(LIBRARY_ITEMS_KEY, list);
    }
  }
  return list
    .filter(
      (c) =>
        c &&
        typeof c.id === 'string' &&
        typeof c.title === 'string' &&
        c.totalParagraphs > 0
    )
    .sort((a, b) => b.updatedAt - a.updatedAt);
}

export async function upsertLibraryItem(
  entry: UnfinishedCourseEntry
): Promise<UnfinishedCourseEntry[]> {
  const current = await loadLibraryItems();
  const existing = current.find((c) => c.id === entry.id);
  const completed =
    entry.completed ??
    (entry.totalParagraphs > 0 && entry.currentParagraph >= entry.totalParagraphs);
  const merged: UnfinishedCourseEntry = {
    ...existing,
    ...entry,
    completed,
    finishedAt: completed ? entry.finishedAt ?? existing?.finishedAt ?? Date.now() : undefined,
  };
  const next = [merged, ...current.filter((c) => c.id !== entry.id)].slice(0, 100);
  await persistStoredList(LIBRARY_ITEMS_KEY, next);
  return next;
}

export async function removeLibraryItem(id: string): Promise<UnfinishedCourseEntry[]> {
  const current = await loadLibraryItems();
  const next = current.filter((c) => c.id !== id);
  await persistStoredList(LIBRARY_ITEMS_KEY, next);
  // Also clear from unfinished resume list so deleted books disappear everywhere
  await removeUnfinishedCourse(id);
  return next;
}

const SOURCE_CONTENT_PREFIX = 'source_content:';

export async function saveSourceContent(source: import('./types').CourseSource): Promise<void> {
  if (!source || !source.id || !Array.isArray(source.paragraphs) || source.paragraphs.length === 0) {
    return;
  }
  const key = `${SOURCE_CONTENT_PREFIX}${source.id}`;
  await idbSet(STORE_CLEAN, key, source);
  try {
    const serialized = JSON.stringify(source);
    if (serialized.length < 400_000) {
      localStorage.setItem(`cr_${key}`, serialized);
    }
  } catch {
    // ignore storage quota errors
  }
}

export async function loadSourceContent(
  sourceId: string
): Promise<import('./types').CourseSource | null> {
  if (!sourceId) return null;
  const key = `${SOURCE_CONTENT_PREFIX}${sourceId}`;
  const idbVal = await idbGet<import('./types').CourseSource>(STORE_CLEAN, key);
  if (idbVal && Array.isArray(idbVal.paragraphs) && idbVal.paragraphs.length > 0) {
    return idbVal;
  }
  try {
    const raw = localStorage.getItem(`cr_${key}`);
    if (raw) {
      const parsed = JSON.parse(raw) as import('./types').CourseSource;
      if (parsed && Array.isArray(parsed.paragraphs) && parsed.paragraphs.length > 0) {
        return parsed;
      }
    }
  } catch {
    // ignore
  }
  return null;
}

// Per-book chat threads (auto-migrates legacy cr_assistant_messages_v1 into 'general')
const CHAT_THREADS_KEY = 'cr_chat_threads_v1';
const LEGACY_MESSAGES_KEY = 'cr_assistant_messages_v1';
const QUIZ_HISTORY_KEY = 'cr_quiz_history_v1';

export type ChatThreadsMap = Record<string, import('./types').AssistantMessage[]>;

export function createWelcomeGreeting(): import('./types').AssistantMessage {
  return {
    id: 'msg-welcome',
    sender: 'assistant',
    text: "I'm Odee. Drop a book, PDF, or article link—or ask anything right here.",
    timestamp: Date.now(),
  };
}

export function isSignInPromptMessage(m: {
  sender?: string;
  text?: unknown;
  needsSignIn?: unknown;
}): boolean {
  if (m.needsSignIn) return true;
  return (
    m.sender === 'assistant' &&
    typeof m.text === 'string' &&
    /^Sign in with Google to (chat with Odee|fetch and read webpage links)/i.test(m.text.trim())
  );
}

function normalizeMessages(list: unknown): import('./types').AssistantMessage[] {
  if (!Array.isArray(list)) return [];
  return list
    .filter(
      (m) =>
        m &&
        typeof m === 'object' &&
        typeof (m as { text?: unknown }).text === 'string' &&
        !isSignInPromptMessage(m as { sender?: string; text?: unknown; needsSignIn?: unknown })
    )
    .map((m) => {
      const msg = m as import('./types').AssistantMessage;
      return msg.sender === 'assistant'
        ? { ...msg, text: msg.text.replace(/\bOdi\b/g, 'Odee') }
        : msg;
    });
}

export function loadChatThreadsSync(): ChatThreadsMap {
  try {
    const raw = localStorage.getItem(CHAT_THREADS_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as Record<string, unknown>;
      if (parsed && typeof parsed === 'object') {
        const clean: ChatThreadsMap = {};
        for (const [k, v] of Object.entries(parsed)) {
          const msgs = normalizeMessages(v);
          if (msgs.length > 0) clean[k] = msgs;
        }
        if (Object.keys(clean).length > 0) return clean;
      }
    }
    const legacy = localStorage.getItem(LEGACY_MESSAGES_KEY);
    if (legacy) {
      const msgs = normalizeMessages(JSON.parse(legacy));
      if (msgs.length > 0) {
        const migrated: ChatThreadsMap = { general: msgs };
        localStorage.setItem(CHAT_THREADS_KEY, JSON.stringify(migrated));
        return migrated;
      }
    }
  } catch {
    // ignore corrupt storage
  }
  return { general: [createWelcomeGreeting()] };
}

export function persistChatThreadsSync(threads: ChatThreadsMap): void {
  const trimmed: ChatThreadsMap = {};
  for (const [k, msgs] of Object.entries(threads)) {
    if (Array.isArray(msgs)) {
      const clean = msgs.filter((m) => !isSignInPromptMessage(m));
      if (clean.length > 0) {
        trimmed[k] = clean.slice(-30);
      }
    }
  }
  try {
    localStorage.setItem(CHAT_THREADS_KEY, JSON.stringify(trimmed));
    if (trimmed.general) {
      localStorage.setItem(LEGACY_MESSAGES_KEY, JSON.stringify(trimmed.general.slice(-24)));
    }
  } catch {
    // ignore quota errors
  }
}

export async function loadQuizHistory(): Promise<import('./types').QuizAttempt[]> {
  try {
    if (hasChromeStorage()) {
      const res = await chrome.storage.local.get(QUIZ_HISTORY_KEY);
      if (Array.isArray(res[QUIZ_HISTORY_KEY])) {
        return res[QUIZ_HISTORY_KEY] as import('./types').QuizAttempt[];
      }
    }
    const raw = localStorage.getItem(QUIZ_HISTORY_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) {
        return parsed as import('./types').QuizAttempt[];
      }
    }
  } catch {
    // ignore
  }
  return [];
}

export async function saveQuizAttempt(
  attempt: import('./types').QuizAttempt
): Promise<import('./types').QuizAttempt[]> {
  const current = await loadQuizHistory();
  const next = [attempt, ...current.filter((a) => a.id !== attempt.id)].slice(0, 50);
  if (hasChromeStorage()) {
    await chrome.storage.local.set({ [QUIZ_HISTORY_KEY]: next });
  }
  try {
    localStorage.setItem(QUIZ_HISTORY_KEY, JSON.stringify(next));
  } catch {
    // ignore quota errors
  }
  return next;
}
