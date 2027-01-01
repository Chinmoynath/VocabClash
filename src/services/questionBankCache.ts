import { Question } from '../types';

export const QUESTION_BANK_CACHE_DB_NAME = 'vocabclash_qb_cache_v1';
export const QUESTION_BANK_CACHE_STORE_NAME = 'kv';
export const QUESTION_BANK_CACHE_SCHEMA_VERSION = 1;

export const QUESTION_BANK_FRESH_TTL_MS = 10 * 60 * 1000; // 10 minutes
export const QUESTION_BANK_MANIFEST_CHECK_TTL_MS = 10 * 60 * 1000; // 10 minutes throttle for manifest version checks
export const QUESTION_BANK_FULL_RECONCILE_TTL_MS = 24 * 60 * 60 * 1000; // Legacy fallback only (when server manifest does not exist yet)
export const QUESTION_BANK_MANIFEST_SCHEMA_VERSION = 1;
export const QUESTION_BANK_MANIFEST_MAX_TOMBSTONES = 100;
export const QUESTION_BANK_MANIFEST_MAX_RECENT_CHANGES = 100;
export const QUESTION_BANK_MANIFEST_COLLECTION = 'question_bank_meta';
export const QUESTION_BANK_MANIFEST_DOC_ID = 'manifest';

export type QuestionBankManifestOperation =
  | 'bootstrap'
  | 'publish'
  | 'edit'
  | 'hide'
  | 'restore'
  | 'delete'
  | 'batch_delete'
  | 'enrich'
  | 'dedupe'
  | 'purge';

export interface QuestionBankDeletionTombstone {
  id: string;
  version: number;
  deletedAt: number;
}

export interface QuestionBankRecentChange {
  id: string;
  version: number;
  updatedAt: number;
}

export interface QuestionBankManifest {
  schemaVersion: number;
  version: number;
  updatedAt: number;
  docCount?: number;
  minIncrementalVersion: number;
  fullReconcileRequiredVersion?: number;
  lastOperation?: QuestionBankManifestOperation;
  recentChanges?: QuestionBankRecentChange[];
  recentDeletedIds?: QuestionBankDeletionTombstone[];
}

export type QuestionBankManifestFetchResult =
  | { status: 'ok'; manifest: QuestionBankManifest }
  | { status: 'missing' }
  | { status: 'unavailable'; reason?: string };

export interface QuestionBankCacheMeta {
  schemaVersion: number;
  manifestVersion: number;
  syncedManifestVersion?: number;
  manifestUpdatedAt?: number;
  lastManifestCheckAt?: number;
  pendingManifestVersion?: number;
  syncInProgress?: boolean;
  sourceMode?: 'manifest' | 'legacy';
  lastFetchedAt: number;
  lastSyncedUpdatedAt: number;
  lastFullReconcileAt: number;
  deletedQuestionIds: string[];
  questionCount: number;
  overrideCount: number;
}

export interface QuestionBankCacheSnapshot {
  meta: QuestionBankCacheMeta;
  questions: Question[];
  canonicalOverrides: Question[];
}

export interface QuestionBankCacheAdapter {
  read(): Promise<QuestionBankCacheSnapshot | null>;
  write(snapshot: QuestionBankCacheSnapshot): Promise<void>;
  touchMeta?(partial: Partial<QuestionBankCacheMeta>): Promise<void>;
  clear(): Promise<void>;
}

const META_KEY = 'meta';
const PAYLOAD_KEY = 'payload';

function openDatabase(versionOverride?: number): Promise<IDBDatabase | null> {
  if (typeof window === 'undefined' || typeof window.indexedDB === 'undefined') {
    return Promise.resolve(null);
  }
  return new Promise((resolve) => {
    try {
      const request =
        typeof versionOverride === 'number'
          ? window.indexedDB.open(QUESTION_BANK_CACHE_DB_NAME, versionOverride)
          : window.indexedDB.open(QUESTION_BANK_CACHE_DB_NAME, 1);
      request.onupgradeneeded = () => {
        const db = request.result;
        if (!db.objectStoreNames.contains(QUESTION_BANK_CACHE_STORE_NAME)) {
          db.createObjectStore(QUESTION_BANK_CACHE_STORE_NAME);
        }
      };
      request.onsuccess = () => {
        const db = request.result;
        if (!db.objectStoreNames.contains(QUESTION_BANK_CACHE_STORE_NAME) && typeof versionOverride !== 'number') {
          const nextVer = (db.version || 1) + 1;
          try {
            db.close();
          } catch {}
          openDatabase(nextVer).then(resolve);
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

function idbGet<T>(db: IDBDatabase, key: string): Promise<T | null> {
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(QUESTION_BANK_CACHE_STORE_NAME, 'readonly');
      const store = tx.objectStore(QUESTION_BANK_CACHE_STORE_NAME);
      const req = store.get(key);
      req.onsuccess = () => resolve((req.result as T) ?? null);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

const idbAdapter: QuestionBankCacheAdapter = {
  async read(): Promise<QuestionBankCacheSnapshot | null> {
    const db = await openDatabase();
    if (!db) return null;
    try {
      const [meta, payload] = await Promise.all([
        idbGet<QuestionBankCacheMeta>(db, META_KEY),
        idbGet<{ questions?: Question[]; canonicalOverrides?: Question[] }>(db, PAYLOAD_KEY),
      ]);
      if (!meta || meta.schemaVersion !== QUESTION_BANK_CACHE_SCHEMA_VERSION) {
        return null;
      }
      if (!payload || (!Array.isArray(payload.questions) && !Array.isArray(payload.canonicalOverrides))) {
        return null;
      }
      return {
        meta,
        questions: Array.isArray(payload.questions) ? payload.questions : [],
        canonicalOverrides: Array.isArray(payload.canonicalOverrides) ? payload.canonicalOverrides : [],
      };
    } catch {
      return null;
    } finally {
      try {
        db.close();
      } catch {
        // Ignore close errors
      }
    }
  },

  async write(snapshot: QuestionBankCacheSnapshot): Promise<void> {
    const db = await openDatabase();
    if (!db) return;
    await new Promise<void>((resolve) => {
      try {
        const tx = db.transaction(QUESTION_BANK_CACHE_STORE_NAME, 'readwrite');
        const store = tx.objectStore(QUESTION_BANK_CACHE_STORE_NAME);
        store.put(snapshot.meta, META_KEY);
        store.put(
          {
            questions: snapshot.questions,
            canonicalOverrides: snapshot.canonicalOverrides,
          },
          PAYLOAD_KEY
        );
        tx.oncomplete = () => resolve();
        tx.onerror = () => resolve();
        tx.onabort = () => resolve();
      } catch {
        resolve();
      }
    }).finally(() => {
      try {
        db.close();
      } catch {
        // Ignore close errors
      }
    });
  },

  async touchMeta(partial: Partial<QuestionBankCacheMeta>): Promise<void> {
    const db = await openDatabase();
    if (!db) return;
    try {
      const existing = await idbGet<QuestionBankCacheMeta>(db, META_KEY);
      if (!existing || existing.schemaVersion !== QUESTION_BANK_CACHE_SCHEMA_VERSION) {
        return;
      }
      const nextMeta: QuestionBankCacheMeta = {
        ...existing,
        ...partial,
        schemaVersion: QUESTION_BANK_CACHE_SCHEMA_VERSION,
      };
      await new Promise<void>((resolve) => {
        try {
          const tx = db.transaction(QUESTION_BANK_CACHE_STORE_NAME, 'readwrite');
          const store = tx.objectStore(QUESTION_BANK_CACHE_STORE_NAME);
          store.put(nextMeta, META_KEY);
          tx.oncomplete = () => resolve();
          tx.onerror = () => resolve();
          tx.onabort = () => resolve();
        } catch {
          resolve();
        }
      });
    } catch {
      // Non-fatal
    } finally {
      try {
        db.close();
      } catch {
        // Ignore close errors
      }
    }
  },

  async clear(): Promise<void> {
    const db = await openDatabase();
    if (!db) return;
    await new Promise<void>((resolve) => {
      try {
        const tx = db.transaction(QUESTION_BANK_CACHE_STORE_NAME, 'readwrite');
        const store = tx.objectStore(QUESTION_BANK_CACHE_STORE_NAME);
        store.clear();
        tx.oncomplete = () => resolve();
        tx.onerror = () => resolve();
        tx.onabort = () => resolve();
      } catch {
        resolve();
      }
    }).finally(() => {
      try {
        db.close();
      } catch {
        // Ignore close errors
      }
    });
  },
};

let activeAdapter: QuestionBankCacheAdapter = idbAdapter;
let writeQueue: Promise<void> = Promise.resolve();

export function setQuestionBankCacheAdapterForTests(adapter: QuestionBankCacheAdapter | null): void {
  activeAdapter = adapter || idbAdapter;
  writeQueue = Promise.resolve();
}

export async function loadQuestionBankCache(): Promise<QuestionBankCacheSnapshot | null> {
  try {
    return await activeAdapter.read();
  } catch {
    return null;
  }
}

export function saveQuestionBankCache(snapshot: QuestionBankCacheSnapshot): Promise<void> {
  writeQueue = writeQueue
    .catch(() => undefined)
    .then(() => activeAdapter.write(snapshot))
    .catch(() => undefined);
  return writeQueue;
}

export function touchQuestionBankCacheMeta(partial: Partial<QuestionBankCacheMeta>): Promise<void> {
  writeQueue = writeQueue
    .catch(() => undefined)
    .then(async () => {
      if (activeAdapter.touchMeta) {
        await activeAdapter.touchMeta(partial);
      } else {
        const existing = await activeAdapter.read();
        if (existing) {
          await activeAdapter.write({
            ...existing,
            meta: {
              ...existing.meta,
              ...partial,
              schemaVersion: QUESTION_BANK_CACHE_SCHEMA_VERSION,
            },
          });
        }
      }
    })
    .catch(() => undefined);
  return writeQueue;
}

export function clearQuestionBankCache(): Promise<void> {
  writeQueue = writeQueue
    .catch(() => undefined)
    .then(() => activeAdapter.clear())
    .catch(() => undefined);
  return writeQueue;
}

export function flushQuestionBankCache(): Promise<void> {
  return writeQueue.catch(() => undefined);
}
