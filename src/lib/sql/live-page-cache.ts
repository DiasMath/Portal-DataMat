/** Short-lived, per-user browser cache for Live API plans and collected pages. */

const DB_NAME = 'datamat-live-api-cache';
const STORE = 'entries';
const TTL_MS = 15 * 60_000;
const MAX_ENTRY_BYTES = 8 * 1024 * 1024;
const MAX_ENTRIES = 20;

type Entry = {
  key: string;
  userId: string;
  sourceId: string;
  savedAt: number;
  expiresAt: number;
  value: unknown;
};

const memory = new Map<string, Entry>();
let database: Promise<IDBDatabase> | null = null;
let writesSincePrune = 0;

function openDatabase(): Promise<IDBDatabase> {
  if (!database) database = new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, 1);
    request.onupgradeneeded = () => {
      const store = request.result.createObjectStore(STORE, { keyPath: 'key' });
      store.createIndex('sourceId', 'sourceId');
      store.createIndex('userId', 'userId');
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  }).catch((error) => { database = null; throw error; });
  return database!;
}

function transact<T>(mode: IDBTransactionMode, run: (store: IDBObjectStore, resolve: (value: T) => void, reject: (reason: unknown) => void) => void): Promise<T> {
  return openDatabase().then((db) => new Promise<T>((resolve, reject) => {
    const transaction = db.transaction(STORE, mode);
    let result: T;
    transaction.oncomplete = () => resolve(result);
    transaction.onerror = () => reject(transaction.error);
    transaction.onabort = () => reject(transaction.error);
    run(transaction.objectStore(STORE), (value) => { result = value; }, reject);
  }));
}

export function liveCacheKey(kind: 'plan' | 'pages', userId: string, sourceId: string, ...parts: unknown[]): string {
  return JSON.stringify([kind, userId, sourceId, ...parts]);
}

export async function getLiveCache<T>(key: string, userId: string): Promise<T | null> {
  const cached = memory.get(key);
  if (cached && cached.userId === userId && cached.expiresAt > Date.now()) return cached.value as T;
  memory.delete(key);
  try {
    const entry = await transact<Entry | undefined>('readonly', (store, resolve, reject) => {
      const request = store.get(key);
      request.onsuccess = () => resolve(request.result as Entry | undefined);
      request.onerror = () => reject(request.error);
    });
    if (!entry || entry.userId !== userId || entry.expiresAt <= Date.now()) {
      if (entry) void deleteLiveCache(key);
      return null;
    }
    memory.set(key, entry);
    return entry.value as T;
  } catch { return null; } // Browsers can disable persistent storage; execution still works.
}

export async function putLiveCache(key: string, userId: string, sourceId: string, value: unknown): Promise<void> {
  let size: number;
  try { size = JSON.stringify(value).length * 2; }
  catch { return; }
  if (size > MAX_ENTRY_BYTES) return;
  const now = Date.now();
  const entry: Entry = { key, userId, sourceId, savedAt: now, expiresAt: now + TTL_MS, value };
  memory.set(key, entry);
  if (memory.size > MAX_ENTRIES) memory.delete(memory.keys().next().value!);
  try {
    await transact<void>('readwrite', (store, resolve, reject) => {
      const request = store.put(entry);
      request.onsuccess = () => resolve();
      request.onerror = () => reject(request.error);
    });
    if (++writesSincePrune >= 5) {
      writesSincePrune = 0;
      await pruneLiveCache();
    }
  } catch { /* Quota or private mode: keep the memory cache only. */ }
}

async function pruneLiveCache(): Promise<void> {
  await transact<void>('readwrite', (store, resolve, reject) => {
    const entries: Array<{ key: string; savedAt: number; expiresAt: number }> = [];
    const cursor = store.openCursor();
    cursor.onsuccess = () => {
      const current = cursor.result;
      if (current) {
        const { key, savedAt, expiresAt } = current.value as Entry;
        entries.push({ key, savedAt, expiresAt });
        current.continue();
        return;
      }
      entries.sort((a, b) => b.savedAt - a.savedAt);
      entries.forEach((entry, index) => {
        if (index >= MAX_ENTRIES || entry.expiresAt <= Date.now()) {
          store.delete(entry.key);
          memory.delete(entry.key);
        }
      });
      resolve();
    };
    cursor.onerror = () => reject(cursor.error);
  });
}

export async function deleteLiveCache(key: string): Promise<void> {
  memory.delete(key);
  try {
    await transact<void>('readwrite', (store, resolve, reject) => {
      const request = store.delete(key);
      request.onsuccess = () => resolve();
      request.onerror = () => reject(request.error);
    });
  } catch { /* Browser storage is optional. */ }
}

export async function clearLiveCache(sourceId?: string): Promise<void> {
  for (const [key, entry] of memory) if (!sourceId || entry.sourceId === sourceId) memory.delete(key);
  try {
    await transact<void>('readwrite', (store, resolve, reject) => {
      if (!sourceId) {
        const request = store.clear();
        request.onsuccess = () => resolve();
        request.onerror = () => reject(request.error);
        return;
      }
      const request = store.index('sourceId').openKeyCursor(IDBKeyRange.only(sourceId));
      request.onsuccess = () => {
        const cursor = request.result;
        if (cursor) { store.delete(cursor.primaryKey); cursor.continue(); }
        else resolve();
      };
      request.onerror = () => reject(request.error);
    });
  } catch { /* Browser storage is optional. */ }
}
