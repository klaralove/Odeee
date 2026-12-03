import type { ReaderSettings, SavedNote, UnfinishedCourseEntry } from './types';

const DB_NAME = 'course_reader_db';
const DB_VERSION = 1;
const STORE_CLEAN = 'cleaned_paragraphs';
const STORE_PROGRESS = 'reading_progress';
const STORE_NOTES = 'saved_notes';

export function clampSpeed(speed: number): number {
  if (!Number.isFinite(speed)) return 1.0;
  return Math.round(Math.min(1.15, Math.max(0.85, speed)) * 100) / 100;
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

export async function addStudyMinutes(minutesDelta: number): Promise<Record<string, number>> {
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
  return next;
}

const UNFINISHED_COURSES_KEY = 'cr_unfinished_courses_v1';

export async function loadUnfinishedCourses(): Promise<UnfinishedCourseEntry[]> {
  let list: UnfinishedCourseEntry[] = [];
  if (hasChromeStorage()) {
    const res = await chrome.storage.local.get(UNFINISHED_COURSES_KEY);
    if (Array.isArray(res[UNFINISHED_COURSES_KEY])) {
      list = res[UNFINISHED_COURSES_KEY] as UnfinishedCourseEntry[];
    }
  } else {
    try {
      const raw = localStorage.getItem(UNFINISHED_COURSES_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed)) {
          list = parsed as UnfinishedCourseEntry[];
        }
      }
    } catch {
      list = [];
    }
  }
  return list
    .filter(
      (c) =>
        c &&
        typeof c.id === 'string' &&
        typeof c.title === 'string' &&
        c.totalParagraphs > 0 &&
        c.currentParagraph < c.totalParagraphs
    )
    .sort((a, b) => b.updatedAt - a.updatedAt)
    .slice(0, 8);
}

async function persistUnfinishedCourses(list: UnfinishedCourseEntry[]): Promise<void> {
  if (hasChromeStorage()) {
    await chrome.storage.local.set({ [UNFINISHED_COURSES_KEY]: list });
  }
  try {
    localStorage.setItem(UNFINISHED_COURSES_KEY, JSON.stringify(list));
  } catch {
    // ignore quota errors
  }
}

export async function upsertUnfinishedCourse(
  entry: UnfinishedCourseEntry
): Promise<UnfinishedCourseEntry[]> {
  const current = await loadUnfinishedCourses();
  if (entry.totalParagraphs <= 1 || entry.currentParagraph >= entry.totalParagraphs) {
    const filtered = current.filter((c) => c.id !== entry.id);
    await persistUnfinishedCourses(filtered);
    return filtered;
  }
  const next = [entry, ...current.filter((c) => c.id !== entry.id)].slice(0, 8);
  await persistUnfinishedCourses(next);
  return next;
}

export async function removeUnfinishedCourse(id: string): Promise<UnfinishedCourseEntry[]> {
  const current = await loadUnfinishedCourses();
  const next = current.filter((c) => c.id !== id);
  await persistUnfinishedCourses(next);
  return next;
}


