import type { ReviewState } from './questionReviewScheduler';

export const REVIEW_CACHE_DB_NAME = 'vocabclash_review_cache_v1';
export const REVIEW_CACHE_STORE_NAME = 'kv';

export interface ReviewStateCacheAdapter {
  readStates(scopeKey: string): Promise<ReviewState[] | null>;
  writeStates(scopeKey: string, states: ReviewState[]): Promise<boolean>;
  removeStates(scopeKey: string): Promise<void>;
  readCursor(uid: string): Promise<number>;
  writeCursor(uid: string, cursorMs: number): Promise<boolean>;
  readFlag(flagKey: string): Promise<string | null>;
  writeFlag(flagKey: string, value: string): Promise<boolean>;
}

function getStatesKey(scopeKey: string): string {
  return `states:${scopeKey || 'guest'}`;
}

function getCursorKey(uid: string): string {
  return `cursor:${uid}`;
}

function openReviewDb(versionOverride?: number): Promise<IDBDatabase | null> {
  if (typeof window === 'undefined' || typeof window.indexedDB === 'undefined') {
    return Promise.resolve(null);
  }
  return new Promise((resolve) => {
    try {
      const request =
        typeof versionOverride === 'number'
          ? window.indexedDB.open(REVIEW_CACHE_DB_NAME, versionOverride)
          : window.indexedDB.open(REVIEW_CACHE_DB_NAME, 1);
      request.onupgradeneeded = () => {
        const db = request.result;
        if (!db.objectStoreNames.contains(REVIEW_CACHE_STORE_NAME)) {
          db.createObjectStore(REVIEW_CACHE_STORE_NAME);
        }
      };
      request.onsuccess = () => {
        const db = request.result;
        if (!db.objectStoreNames.contains(REVIEW_CACHE_STORE_NAME) && typeof versionOverride !== 'number') {
          const nextVer = (db.version || 1) + 1;
          try {
            db.close();
          } catch {}
          openReviewDb(nextVer).then(resolve);
          return;
        }
        resolve(db);
      };
      request.onerror = () => resolve(null);
      request.onblocked = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

function idbRead<T>(db: IDBDatabase, key: string): Promise<T | null> {
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(REVIEW_CACHE_STORE_NAME, 'readonly');
      const store = tx.objectStore(REVIEW_CACHE_STORE_NAME);
      const req = store.get(key);
      req.onsuccess = () => resolve(req.result === undefined ? null : (req.result as T));
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

function idbWrite(db: IDBDatabase, key: string, value: any): Promise<boolean> {
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(REVIEW_CACHE_STORE_NAME, 'readwrite');
      const store = tx.objectStore(REVIEW_CACHE_STORE_NAME);
      store.put(value, key);
      tx.oncomplete = () => resolve(true);
      tx.onerror = () => resolve(false);
      tx.onabort = () => resolve(false);
    } catch {
      resolve(false);
    }
  });
}

function idbDelete(db: IDBDatabase, key: string): Promise<void> {
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(REVIEW_CACHE_STORE_NAME, 'readwrite');
      const store = tx.objectStore(REVIEW_CACHE_STORE_NAME);
      store.delete(key);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
      tx.onabort = () => resolve();
    } catch {
      resolve();
    }
  });
}

const idbAdapter: ReviewStateCacheAdapter = {
  async readStates(scopeKey) {
    const db = await openReviewDb();
    if (!db) return null;
    try {
      const val = await idbRead<ReviewState[]>(db, getStatesKey(scopeKey));
      return Array.isArray(val) ? val : null;
    } finally {
      try {
        db.close();
      } catch {}
    }
  },
  async writeStates(scopeKey, states) {
    const db = await openReviewDb();
    if (!db) return false;
    try {
      return await idbWrite(db, getStatesKey(scopeKey), states);
    } finally {
      try {
        db.close();
      } catch {}
    }
  },
  async removeStates(scopeKey) {
    const db = await openReviewDb();
    if (!db) return;
    try {
      await idbDelete(db, getStatesKey(scopeKey));
    } finally {
      try {
        db.close();
      } catch {}
    }
  },
  async readCursor(uid) {
    if (!uid) return 0;
    const db = await openReviewDb();
    if (!db) return 0;
    try {
      const val = await idbRead<number>(db, getCursorKey(uid));
      return typeof val === 'number' && Number.isFinite(val) && val > 0 ? val : 0;
    } finally {
      try {
        db.close();
      } catch {}
    }
  },
  async writeCursor(uid, cursorMs) {
    if (!uid || !Number.isFinite(cursorMs) || cursorMs <= 0) return false;
    const db = await openReviewDb();
    if (!db) return false;
    try {
      return await idbWrite(db, getCursorKey(uid), cursorMs);
    } finally {
      try {
        db.close();
      } catch {}
    }
  },
  async readFlag(flagKey) {
    const db = await openReviewDb();
    if (!db) return null;
    try {
      const val = await idbRead<string>(db, `flag:${flagKey}`);
      return typeof val === 'string' ? val : null;
    } finally {
      try {
        db.close();
      } catch {}
    }
  },
  async writeFlag(flagKey, value) {
    const db = await openReviewDb();
    if (!db) return false;
    try {
      return await idbWrite(db, `flag:${flagKey}`, value);
    } finally {
      try {
        db.close();
      } catch {}
    }
  },
};

let activeAdapter: ReviewStateCacheAdapter = idbAdapter;
let writeQueue: Promise<any> = Promise.resolve();

export function setReviewStateCacheAdapterForTests(adapter: ReviewStateCacheAdapter | null): void {
  activeAdapter = adapter || idbAdapter;
  writeQueue = Promise.resolve();
}

export async function loadReviewStatesFromCache(scopeKey: string): Promise<ReviewState[] | null> {
  try {
    return await activeAdapter.readStates(scopeKey);
  } catch {
    return null;
  }
}

export function saveReviewStatesToCache(scopeKey: string, states: ReviewState[]): Promise<boolean> {
  const next = writeQueue
    .catch(() => undefined)
    .then(() => activeAdapter.writeStates(scopeKey, states))
    .catch(() => false);
  writeQueue = next;
  return next;
}

export function removeReviewStatesFromCache(scopeKey: string): Promise<void> {
  const next = writeQueue
    .catch(() => undefined)
    .then(() => activeAdapter.removeStates(scopeKey))
    .catch(() => undefined);
  writeQueue = next;
  return next;
}

export async function loadReviewCursorFromCache(uid: string): Promise<number> {
  try {
    return await activeAdapter.readCursor(uid);
  } catch {
    return 0;
  }
}

export function saveReviewCursorToCache(uid: string, cursorMs: number): Promise<boolean> {
  const next = writeQueue
    .catch(() => undefined)
    .then(() => activeAdapter.writeCursor(uid, cursorMs))
    .catch(() => false);
  writeQueue = next;
  return next;
}

export async function readReviewMetaFlag(flagKey: string): Promise<string | null> {
  try {
    return await activeAdapter.readFlag(flagKey);
  } catch {
    return null;
  }
}

export function writeReviewMetaFlag(flagKey: string, value: string): Promise<boolean> {
  const next = writeQueue
    .catch(() => undefined)
    .then(() => activeAdapter.writeFlag(flagKey, value))
    .catch(() => false);
  writeQueue = next;
  return next;
}

/**
 * Pure non-destructive merge of two ReviewState snapshots so migrating between
 * localStorage and IndexedDB never drops newer progress or pending counts.
 */
export function mergeReviewStateEntry(existing: ReviewState | undefined, incoming: ReviewState): ReviewState {
  if (!existing) {
    return {
      ...incoming,
      nextReviewAt: incoming.nextReviewAt || incoming.dueAt,
    };
  }
  const existingTs = existing.updatedAt || existing.lastSeenAt || 0;
  const incomingTs = incoming.updatedAt || incoming.lastSeenAt || 0;
  const winner = incomingTs >= existingTs ? incoming : existing;
  const loser = incomingTs >= existingTs ? existing : incoming;
  return {
    ...loser,
    ...winner,
    seenCount: Math.max(existing.seenCount || 0, incoming.seenCount || 0),
    correctCount: Math.max(existing.correctCount || 0, incoming.correctCount || 0),
    wrongCount: Math.max(existing.wrongCount || 0, incoming.wrongCount || 0),
    distinctDaysCount: Math.max(existing.distinctDaysCount || 0, incoming.distinctDaysCount || 0),
    nextReviewAt: winner.nextReviewAt || winner.dueAt || loser.nextReviewAt || loser.dueAt,
    dueAt: winner.dueAt || winner.nextReviewAt || loser.dueAt || loser.nextReviewAt,
    updatedAt: Math.max(existingTs, incomingTs),
  };
}
