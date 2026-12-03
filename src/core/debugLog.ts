export type DebugCategory = 'mic' | 'heard' | 'command' | 'gemini' | 'voice';

export interface DebugEntry {
  id: number;
  timestamp: string;
  category: DebugCategory;
  message: string;
  ok?: boolean;
}

type Listener = (entries: DebugEntry[]) => void;

const MAX_ENTRIES = 200;
let seq = 1;
let entries: DebugEntry[] = [];
const listeners = new Set<Listener>();

function formatTimestamp(date = new Date()): string {
  const h = String(date.getHours()).padStart(2, '0');
  const m = String(date.getMinutes()).padStart(2, '0');
  const s = String(date.getSeconds()).padStart(2, '0');
  const ms = String(date.getMilliseconds()).padStart(3, '0');
  return `${h}:${m}:${s}.${ms}`;
}

function notify(): void {
  const snapshot = [...entries];
  for (const listener of listeners) {
    listener(snapshot);
  }
}

export function addDebugEntry(
  category: DebugCategory,
  message: string,
  ok?: boolean
): void {
  entries = [
    ...entries.slice(-(MAX_ENTRIES - 1)),
    {
      id: seq++,
      timestamp: formatTimestamp(),
      category,
      message,
      ok,
    },
  ];
  notify();
}

export function clearDebugLog(): void {
  entries = [];
  notify();
}

export function getDebugLog(): DebugEntry[] {
  return [...entries];
}

export function subscribeDebugLog(listener: Listener): () => void {
  listeners.add(listener);
  listener([...entries]);
  return () => {
    listeners.delete(listener);
  };
}
