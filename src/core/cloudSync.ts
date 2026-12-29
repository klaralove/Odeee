import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  limit,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
} from 'firebase/firestore';
import {
  auth,
  db,
  handleFirestoreError,
  OperationType,
  syncUserProfileDoc,
  type User,
} from './firebase';
import {
  clampSpeed,
  clampVolume,
  isSignInPromptMessage,
  loadChatThreadsSync,
  loadLibraryItems,
  loadNotes,
  loadQuizHistory,
  loadSettings,
  loadStudyLog,
  persistChatThreadsSync,
  saveNotesList,
  saveProgress,
  saveSettings,
  upsertLibraryItem,
  type ChatThreadsMap,
} from './storage';
import type {
  AssistantMessage,
  QuizAttempt,
  ReaderSettings,
  SavedNote,
  StudyLog,
  UnfinishedCourseEntry,
} from './types';

function sanitizeDocId(raw: string, prefix = 'id'): string {
  const cleaned = String(raw || '')
    .trim()
    .replace(/[^a-zA-Z0-9_\-]/g, '_')
    .replace(/_+/g, '_')
    .replace(/^_+|_+$/g, '');
  const base = cleaned || prefix;
  if (base.length <= 120) return base;
  // Deterministic short hash suffix so truncated IDs never collide
  let hash = 5381;
  for (let i = 0; i < raw.length; i++) {
    hash = ((hash << 5) + hash + raw.charCodeAt(i)) >>> 0;
  }
  return `${base.slice(0, 108)}_${hash.toString(36)}`;
}

function getVerifiedUid(): string | null {
  const u = auth.currentUser;
  if (!u || !u.emailVerified) return null;
  return u.uid;
}

function isPermError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err);
  return msg.includes('permission-denied') || msg.includes('Missing or insufficient permissions');
}

function compactMessage(msg: AssistantMessage): Record<string, unknown> {
  const clean: Record<string, unknown> = {
    id: String(msg.id || `m_${Date.now()}`).slice(0, 120),
    sender: msg.sender === 'user' ? 'user' : 'assistant',
    text: String(msg.text || '').slice(0, 2000),
    timestamp: typeof msg.timestamp === 'number' && Number.isFinite(msg.timestamp) ? msg.timestamp : Date.now(),
  };
  if (msg.sourceId) clean.sourceId = String(msg.sourceId).slice(0, 200);
  if (typeof msg.paragraphIndex === 'number' && Number.isFinite(msg.paragraphIndex)) {
    clean.paragraphIndex = msg.paragraphIndex;
  }
  if (typeof msg.grounded === 'boolean') clean.grounded = msg.grounded;
  if (Array.isArray(msg.articles) && msg.articles.length > 0) {
    clean.articles = msg.articles.slice(0, 6).map((a) => ({
      title: String(a.title || '').slice(0, 200),
      url: String(a.url || '').slice(0, 600),
      siteName: String(a.siteName || '').slice(0, 120),
      summary: String(a.summary || '').slice(0, 300),
      isBestPick: Boolean(a.isBestPick),
    }));
  }
  return clean;
}

const ensuredProfiles = new Set<string>();
const pendingTimers = new Map<string, ReturnType<typeof setTimeout>>();

function debounceKey(key: string, fn: () => Promise<void>, delayMs = 1500): void {
  const existing = pendingTimers.get(key);
  if (existing) clearTimeout(existing);
  const t = setTimeout(() => {
    pendingTimers.delete(key);
    void fn();
  }, delayMs);
  pendingTimers.set(key, t);
}

async function ensureUserProfile(user: User): Promise<boolean> {
  if (ensuredProfiles.has(user.uid)) return true;
  try {
    await syncUserProfileDoc(user);
    ensuredProfiles.add(user.uid);
    return true;
  } catch {
    return false;
  }
}

export async function pushSettingsToCloud(settings: ReaderSettings): Promise<void> {
  const uid = getVerifiedUid();
  if (!uid) return;
  const user = auth.currentUser;
  if (!user || !(await ensureUserProfile(user))) return;

  const path = `users/${uid}/sync/settings`;
  const ref = doc(db, 'users', uid, 'sync', 'settings');
  const payload = {
    voice: String(settings.voice || 'Kore').slice(0, 80),
    speed: clampSpeed(settings.speed),
    volume: clampVolume(settings.volume),
    ttsProvider: (['auto', 'gemini', 'fish', 'browser'].includes(settings.ttsProvider)
      ? settings.ttsProvider
      : 'browser') as ReaderSettings['ttsProvider'],
    useAiCleaning: Boolean(settings.useAiCleaning),
    darkMode: Boolean(settings.darkMode),
  };

  try {
    const snap = await getDoc(ref);
    if (snap.exists()) {
      await updateDoc(ref, { ...payload, updatedAt: serverTimestamp() });
    } else {
      await setDoc(ref, {
        ownerId: uid,
        ...payload,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }
  } catch (err) {
    if (isPermError(err)) handleFirestoreError(err, OperationType.WRITE, path);
  }
}

export function scheduleSettingsSync(settings: ReaderSettings): void {
  debounceKey('settings', () => pushSettingsToCloud(settings), 1200);
}

export async function pushLibraryItemToCloud(entry: UnfinishedCourseEntry): Promise<void> {
  const uid = getVerifiedUid();
  if (!uid || !entry.id || !entry.title || entry.totalParagraphs <= 0) return;
  const user = auth.currentUser;
  if (!user || !(await ensureUserProfile(user))) return;

  const itemId = sanitizeDocId(entry.id, 'item');
  const path = `users/${uid}/library/${itemId}`;
  const ref = doc(db, 'users', uid, 'library', itemId);

  const mutable: Record<string, unknown> = {
    title: entry.title.slice(0, 300),
    currentParagraph: Math.max(0, Math.min(100000, Math.round(entry.currentParagraph))),
    totalParagraphs: Math.max(1, Math.min(100000, Math.round(entry.totalParagraphs))),
    completed: Boolean(entry.completed),
    updatedAtMs: typeof entry.updatedAt === 'number' ? entry.updatedAt : Date.now(),
  };
  if (entry.url) mutable.url = entry.url.slice(0, 1000);
  if (entry.fileName) mutable.fileName = entry.fileName.slice(0, 300);
  if (typeof entry.finishedAt === 'number' && Number.isFinite(entry.finishedAt)) {
    mutable.finishedAtMs = entry.finishedAt;
  }

  try {
    const snap = await getDoc(ref);
    if (snap.exists()) {
      await updateDoc(ref, { ...mutable, updatedAt: serverTimestamp() });
    } else {
      await setDoc(ref, {
        ownerId: uid,
        sourceId: entry.id.slice(0, 200),
        sourceType: entry.type === 'pdf' || entry.type === 'epub' ? entry.type : 'website',
        ...mutable,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }
  } catch (err) {
    if (isPermError(err)) handleFirestoreError(err, OperationType.WRITE, path);
  }
}

export function scheduleLibraryItemSync(entry: UnfinishedCourseEntry): void {
  debounceKey(`lib_${entry.id}`, () => pushLibraryItemToCloud(entry), 1800);
}

export async function deleteLibraryItemFromCloud(sourceId: string): Promise<void> {
  const uid = getVerifiedUid();
  if (!uid || !sourceId) return;
  const itemId = sanitizeDocId(sourceId, 'item');
  const path = `users/${uid}/library/${itemId}`;
  try {
    await deleteDoc(doc(db, 'users', uid, 'library', itemId));
  } catch (err) {
    if (isPermError(err)) handleFirestoreError(err, OperationType.DELETE, path);
  }
}

export async function pushNoteToCloud(note: SavedNote): Promise<void> {
  const uid = getVerifiedUid();
  if (!uid || !note.id || !note.excerpt) return;
  const user = auth.currentUser;
  if (!user || !(await ensureUserProfile(user))) return;

  const noteId = sanitizeDocId(note.id, 'note');
  const path = `users/${uid}/notes/${noteId}`;
  const ref = doc(db, 'users', uid, 'notes', noteId);

  const mutable: Record<string, unknown> = {
    sourceTitle: (note.sourceTitle || 'Untitled').slice(0, 300),
    excerpt: note.excerpt.slice(0, 1000),
  };
  if (note.sourceUrl) mutable.sourceUrl = note.sourceUrl.slice(0, 1000);
  if (note.headingContext) mutable.headingContext = note.headingContext.slice(0, 300);

  try {
    const snap = await getDoc(ref);
    if (snap.exists()) {
      await updateDoc(ref, { ...mutable, updatedAt: serverTimestamp() });
    } else {
      await setDoc(ref, {
        ownerId: uid,
        noteId,
        sourceId: (note.sourceId || 'unknown').slice(0, 200),
        sourceType: note.sourceType === 'pdf' || note.sourceType === 'epub' ? note.sourceType : 'website',
        paragraphIndex: Math.max(1, Math.min(100000, Math.round(note.paragraphIndex || 1))),
        createdAtMs: typeof note.createdAt === 'number' ? note.createdAt : Date.now(),
        ...mutable,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }
  } catch (err) {
    if (isPermError(err)) handleFirestoreError(err, OperationType.WRITE, path);
  }
}

export async function deleteNoteFromCloud(noteIdRaw: string): Promise<void> {
  const uid = getVerifiedUid();
  if (!uid || !noteIdRaw) return;
  const noteId = sanitizeDocId(noteIdRaw, 'note');
  const path = `users/${uid}/notes/${noteId}`;
  try {
    await deleteDoc(doc(db, 'users', uid, 'notes', noteId));
  } catch (err) {
    if (isPermError(err)) handleFirestoreError(err, OperationType.DELETE, path);
  }
}

export async function pushChatThreadToCloud(
  threadIdRaw: string,
  messages: AssistantMessage[]
): Promise<void> {
  const uid = getVerifiedUid();
  if (!uid || !threadIdRaw || !Array.isArray(messages) || messages.length === 0) return;
  const cleanMessages = messages.filter((m) => !isSignInPromptMessage(m));
  if (cleanMessages.length === 0) return;
  const user = auth.currentUser;
  if (!user || !(await ensureUserProfile(user))) return;

  const threadId = sanitizeDocId(threadIdRaw, 'thread');
  const path = `users/${uid}/threads/${threadId}`;
  const ref = doc(db, 'users', uid, 'threads', threadId);
  const compact = cleanMessages.slice(-25).map(compactMessage);

  try {
    const snap = await getDoc(ref);
    if (snap.exists()) {
      await updateDoc(ref, {
        messages: compact,
        updatedAtMs: Date.now(),
        updatedAt: serverTimestamp(),
      });
    } else {
      await setDoc(ref, {
        ownerId: uid,
        threadId: threadIdRaw.slice(0, 200),
        messages: compact,
        updatedAtMs: Date.now(),
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }
  } catch (err) {
    if (isPermError(err)) handleFirestoreError(err, OperationType.WRITE, path);
  }
}

export function scheduleChatThreadSync(threadId: string, messages: AssistantMessage[]): void {
  debounceKey(`thread_${threadId}`, () => pushChatThreadToCloud(threadId, messages), 2000);
}

export async function pushQuizAttemptToCloud(attempt: QuizAttempt): Promise<void> {
  const uid = getVerifiedUid();
  if (!uid || !attempt.id || attempt.total <= 0) return;
  const user = auth.currentUser;
  if (!user || !(await ensureUserProfile(user))) return;

  const attemptId = sanitizeDocId(attempt.id, 'quiz');
  const path = `users/${uid}/quizzes/${attemptId}`;
  const ref = doc(db, 'users', uid, 'quizzes', attemptId);

  try {
    const snap = await getDoc(ref);
    if (snap.exists()) return;
    await setDoc(ref, {
      ownerId: uid,
      attemptId,
      sourceId: (attempt.sourceId || 'unknown').slice(0, 200),
      sourceTitle: (attempt.sourceTitle || 'Untitled').slice(0, 300),
      score: Math.max(0, Math.min(1000, Math.round(attempt.score))),
      total: Math.max(1, Math.min(1000, Math.round(attempt.total))),
      completedAtMs: typeof attempt.completedAt === 'number' ? attempt.completedAt : Date.now(),
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    if (isPermError(err)) handleFirestoreError(err, OperationType.CREATE, path);
  }
}

export async function pushStudyDayToCloud(dateKey: string, minutes: number): Promise<void> {
  const uid = getVerifiedUid();
  if (!uid || !/^\d{4}-\d{2}-\d{2}$/.test(dateKey)) return;
  const user = auth.currentUser;
  if (!user || !(await ensureUserProfile(user))) return;

  const safeMinutes = Math.max(0, Math.min(1440, Math.round(minutes * 100) / 100));
  const path = `users/${uid}/studyDays/${dateKey}`;
  const ref = doc(db, 'users', uid, 'studyDays', dateKey);

  try {
    const snap = await getDoc(ref);
    if (snap.exists()) {
      const prev = Number(snap.data()?.minutes || 0);
      if (safeMinutes <= prev) return;
      await updateDoc(ref, { minutes: safeMinutes, updatedAt: serverTimestamp() });
    } else {
      await setDoc(ref, {
        ownerId: uid,
        dateKey,
        minutes: safeMinutes,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }
  } catch (err) {
    if (isPermError(err)) handleFirestoreError(err, OperationType.WRITE, path);
  }
}

export function scheduleStudyDaySync(dateKey: string, minutes: number): void {
  debounceKey(`study_${dateKey}`, () => pushStudyDayToCloud(dateKey, minutes), 4000);
}

/**
 * Full bi-directional sync on sign-in / app open (quota-bounded one-time reads).
 * Merges remote state cleanly with local storage so overlay & web destination stay in lockstep.
 */
export async function syncAllFromCloud(user: User): Promise<{
  libraryCount: number;
  notesCount: number;
  threadsUpdated: boolean;
  threads: ChatThreadsMap;
}> {
  if (!user.emailVerified) {
    return {
      libraryCount: 0,
      notesCount: 0,
      threadsUpdated: false,
      threads: loadChatThreadsSync(),
    };
  }

  await ensureUserProfile(user);
  const uid = user.uid;

  const [localSettings, localLibrary, localNotes, localThreads, localQuizzes, localStudyLog] =
    await Promise.all([
      loadSettings(),
      loadLibraryItems(),
      loadNotes(),
      Promise.resolve(loadChatThreadsSync()),
      loadQuizHistory(),
      loadStudyLog(),
    ]);

  // 1. Settings (cloud wins when present, else push local)
  try {
    const settingsRef = doc(db, 'users', uid, 'sync', 'settings');
    const settingsSnap = await getDoc(settingsRef);
    if (settingsSnap.exists()) {
      const d = settingsSnap.data();
      const mergedSettings: ReaderSettings = {
        ...localSettings,
        voice: typeof d.voice === 'string' ? d.voice : localSettings.voice,
        speed: typeof d.speed === 'number' ? clampSpeed(d.speed) : localSettings.speed,
        volume: typeof d.volume === 'number' ? clampVolume(d.volume) : localSettings.volume,
        ttsProvider:
          d.ttsProvider === 'auto' ||
          d.ttsProvider === 'gemini' ||
          d.ttsProvider === 'fish' ||
          d.ttsProvider === 'browser'
            ? d.ttsProvider
            : localSettings.ttsProvider,
        useAiCleaning:
          typeof d.useAiCleaning === 'boolean' ? d.useAiCleaning : localSettings.useAiCleaning,
        darkMode: typeof d.darkMode === 'boolean' ? d.darkMode : localSettings.darkMode,
      };
      await saveSettings(mergedSettings);
    } else {
      await pushSettingsToCloud(localSettings);
    }
  } catch (err) {
    if (isPermError(err)) handleFirestoreError(err, OperationType.GET, `users/${uid}/sync/settings`);
  }

  // 2. Library items (newest updatedAt wins)
  let libraryCount = localLibrary.length;
  try {
    const q = query(
      collection(db, 'users', uid, 'library'),
      where('ownerId', '==', uid),
      limit(100)
    );
    const snap = await getDocs(q);
    const bySourceId = new Map<string, UnfinishedCourseEntry>();
    for (const item of localLibrary) bySourceId.set(item.id, item);

    const seenCloud = new Set<string>();
    for (const d of snap.docs) {
      const data = d.data();
      const sourceId = String(data.sourceId || '');
      if (!sourceId) continue;
      seenCloud.add(sourceId);
      const remoteEntry: UnfinishedCourseEntry = {
        id: sourceId,
        title: String(data.title || 'Untitled'),
        type: data.sourceType === 'pdf' || data.sourceType === 'epub' ? data.sourceType : 'website',
        url: typeof data.url === 'string' ? data.url : undefined,
        fileName: typeof data.fileName === 'string' ? data.fileName : undefined,
        currentParagraph: Number(data.currentParagraph || 1),
        totalParagraphs: Number(data.totalParagraphs || 1),
        updatedAt: Number(data.updatedAtMs || Date.now()),
        completed: Boolean(data.completed),
        finishedAt: typeof data.finishedAtMs === 'number' ? data.finishedAtMs : undefined,
      };
      const local = bySourceId.get(sourceId);
      if (!local || remoteEntry.updatedAt > local.updatedAt) {
        bySourceId.set(sourceId, remoteEntry);
        await upsertLibraryItem(remoteEntry);
        await saveProgress(sourceId, remoteEntry.currentParagraph);
      } else if (local.updatedAt > remoteEntry.updatedAt) {
        await pushLibraryItemToCloud(local);
      }
    }

    // Push local-only books (cap at 15 on initial sync to stay quota-friendly)
    let pushed = 0;
    for (const local of localLibrary) {
      if (!seenCloud.has(local.id) && pushed < 15) {
        await pushLibraryItemToCloud(local);
        pushed++;
      }
    }
    libraryCount = bySourceId.size;
  } catch (err) {
    if (isPermError(err)) handleFirestoreError(err, OperationType.LIST, `users/${uid}/library`);
  }

  // 3. Saved notes (union by noteId)
  let notesCount = localNotes.length;
  try {
    const q = query(
      collection(db, 'users', uid, 'notes'),
      where('ownerId', '==', uid),
      limit(150)
    );
    const snap = await getDocs(q);
    const noteMap = new Map<string, SavedNote>();
    for (const n of localNotes) noteMap.set(sanitizeDocId(n.id, 'note'), n);

    const seenCloud = new Set<string>();
    for (const d of snap.docs) {
      const data = d.data();
      const noteId = String(data.noteId || d.id);
      seenCloud.add(noteId);
      if (!noteMap.has(noteId)) {
        noteMap.set(noteId, {
          id: noteId,
          sourceId: String(data.sourceId || ''),
          sourceTitle: String(data.sourceTitle || 'Untitled'),
          sourceType:
            data.sourceType === 'pdf' || data.sourceType === 'epub' ? data.sourceType : 'website',
          sourceUrl: typeof data.sourceUrl === 'string' ? data.sourceUrl : undefined,
          paragraphIndex: Number(data.paragraphIndex || 1),
          headingContext: typeof data.headingContext === 'string' ? data.headingContext : undefined,
          excerpt: String(data.excerpt || ''),
          createdAt: Number(data.createdAtMs || Date.now()),
        });
      }
    }

    const mergedNotes = Array.from(noteMap.values()).sort((a, b) => b.createdAt - a.createdAt);
    if (mergedNotes.length !== localNotes.length) {
      await saveNotesList(mergedNotes);
    }

    let pushed = 0;
    for (const n of localNotes) {
      const safeId = sanitizeDocId(n.id, 'note');
      if (!seenCloud.has(safeId) && pushed < 20) {
        await pushNoteToCloud(n);
        pushed++;
      }
    }
    notesCount = mergedNotes.length;
  } catch (err) {
    if (isPermError(err)) handleFirestoreError(err, OperationType.LIST, `users/${uid}/notes`);
  }

  // 4. Ask Odee per-book chat threads
  const mergedThreads: ChatThreadsMap = { ...localThreads };
  let threadsUpdated = false;
  try {
    const q = query(
      collection(db, 'users', uid, 'threads'),
      where('ownerId', '==', uid),
      limit(40)
    );
    const snap = await getDocs(q);
    const seenCloud = new Set<string>();
    for (const d of snap.docs) {
      const data = d.data();
      const threadId = String(data.threadId || d.id);
      seenCloud.add(threadId);
      const rawRemote = Array.isArray(data.messages)
        ? (data.messages as AssistantMessage[]).filter(
            (m) => m && typeof m === 'object' && typeof m.text === 'string'
          )
        : [];
      const remoteMsgs = rawRemote.filter((m) => !isSignInPromptMessage(m));
      const remoteHadSignIn = remoteMsgs.length !== rawRemote.length;
      const localMsgs = (mergedThreads[threadId] || []).filter((m) => !isSignInPromptMessage(m));
      if (localMsgs.length !== (mergedThreads[threadId] || []).length) {
        mergedThreads[threadId] = localMsgs;
        threadsUpdated = true;
      }
      if (remoteMsgs.length > localMsgs.length) {
        mergedThreads[threadId] = remoteMsgs;
        threadsUpdated = true;
        if (remoteHadSignIn) {
          await pushChatThreadToCloud(threadId, remoteMsgs);
        }
      } else if (localMsgs.length > remoteMsgs.length || remoteHadSignIn) {
        await pushChatThreadToCloud(threadId, localMsgs);
      }
    }

    let pushed = 0;
    for (const [tid, msgs] of Object.entries(localThreads)) {
      const cleanLocal = msgs.filter((m) => !isSignInPromptMessage(m));
      const nonWelcome = cleanLocal.filter((m) => m.id !== 'msg-welcome');
      if (!seenCloud.has(tid) && nonWelcome.length > 0 && pushed < 10) {
        await pushChatThreadToCloud(tid, cleanLocal);
        pushed++;
      }
    }

    if (threadsUpdated) {
      persistChatThreadsSync(mergedThreads);
    }
  } catch (err) {
    if (isPermError(err)) handleFirestoreError(err, OperationType.LIST, `users/${uid}/threads`);
  }

  // 5. Quiz history (union, cap write-back)
  try {
    const q = query(
      collection(db, 'users', uid, 'quizzes'),
      where('ownerId', '==', uid),
      limit(50)
    );
    const snap = await getDocs(q);
    const seenCloud = new Set<string>();
    const quizMap = new Map<string, QuizAttempt>();
    for (const qa of localQuizzes) quizMap.set(sanitizeDocId(qa.id, 'quiz'), qa);

    for (const d of snap.docs) {
      const data = d.data();
      const attemptId = String(data.attemptId || d.id);
      seenCloud.add(attemptId);
      if (!quizMap.has(attemptId)) {
        quizMap.set(attemptId, {
          id: attemptId,
          sourceId: String(data.sourceId || ''),
          sourceTitle: String(data.sourceTitle || 'Untitled'),
          score: Number(data.score || 0),
          total: Number(data.total || 1),
          completedAt: Number(data.completedAtMs || Date.now()),
        });
      }
    }

    const mergedQuizzes = Array.from(quizMap.values())
      .sort((a, b) => b.completedAt - a.completedAt)
      .slice(0, 50);
    if (mergedQuizzes.length !== localQuizzes.length) {
      try {
        localStorage.setItem('cr_quiz_history_v1', JSON.stringify(mergedQuizzes));
        if (typeof chrome !== 'undefined' && chrome.storage?.local) {
          await chrome.storage.local.set({ cr_quiz_history_v1: mergedQuizzes });
        }
      } catch {
        // ignore
      }
    }

    let pushed = 0;
    for (const qa of localQuizzes) {
      if (!seenCloud.has(sanitizeDocId(qa.id, 'quiz')) && pushed < 10) {
        await pushQuizAttemptToCloud(qa);
        pushed++;
      }
    }
  } catch (err) {
    if (isPermError(err)) handleFirestoreError(err, OperationType.LIST, `users/${uid}/quizzes`);
  }

  // 6. Study days (max minutes per day wins)
  try {
    const q = query(
      collection(db, 'users', uid, 'studyDays'),
      where('ownerId', '==', uid),
      limit(90)
    );
    const snap = await getDocs(q);
    const mergedLog: StudyLog = { ...localStudyLog };
    const seenCloud = new Set<string>();
    let logChanged = false;

    for (const d of snap.docs) {
      const data = d.data();
      const dateKey = String(data.dateKey || d.id);
      if (!/^\d{4}-\d{2}-\d{2}$/.test(dateKey)) continue;
      seenCloud.add(dateKey);
      const remoteMins = Number(data.minutes || 0);
      const localMins = Number(mergedLog[dateKey] || 0);
      if (remoteMins > localMins) {
        mergedLog[dateKey] = remoteMins;
        logChanged = true;
      } else if (localMins > remoteMins) {
        await pushStudyDayToCloud(dateKey, localMins);
      }
    }

    if (logChanged) {
      try {
        localStorage.setItem('cr_study_log', JSON.stringify(mergedLog));
        if (typeof chrome !== 'undefined' && chrome.storage?.local) {
          await chrome.storage.local.set({ cr_study_log: mergedLog });
        }
      } catch {
        // ignore
      }
    }

    let pushed = 0;
    for (const [dk, mins] of Object.entries(localStudyLog)) {
      if (!seenCloud.has(dk) && mins > 0 && pushed < 15) {
        await pushStudyDayToCloud(dk, mins);
        pushed++;
      }
    }
  } catch (err) {
    if (isPermError(err)) handleFirestoreError(err, OperationType.LIST, `users/${uid}/studyDays`);
  }

  return { libraryCount, notesCount, threadsUpdated, threads: mergedThreads };
}

export function clearCloudSyncState(): void {
  ensuredProfiles.clear();
  for (const timer of pendingTimers.values()) {
    clearTimeout(timer);
  }
  pendingTimers.clear();
}
