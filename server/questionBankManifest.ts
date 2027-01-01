export const QUESTION_BANK_MANIFEST_SCHEMA_VERSION = 1;
export const QUESTION_BANK_MANIFEST_COLLECTION = 'question_bank_meta';
export const QUESTION_BANK_MANIFEST_DOC_ID = 'manifest';
export const QUESTION_BANK_MANIFEST_MAX_RECENT_CHANGES = 100;
export const QUESTION_BANK_MANIFEST_MAX_TOMBSTONES = 100;

export type ManifestOperationType =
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

export interface ManifestRecentChange {
  id: string;
  version: number;
  updatedAt: number;
}

export interface ManifestDeletionTombstone {
  id: string;
  version: number;
  deletedAt: number;
}

export interface ManifestPendingOperation {
  operationId: string;
  operation: ManifestOperationType;
  totalChunks: number;
  completedChunks: number[];
  status: 'in_progress' | 'completed';
  updatedAt: number;
}

export interface ServerQuestionBankManifest {
  schemaVersion: number;
  version: number;
  updatedAt: number;
  docCount?: number;
  minIncrementalVersion: number;
  fullReconcileRequiredVersion?: number;
  lastOperation?: ManifestOperationType;
  recentChanges: ManifestRecentChange[];
  recentDeletedIds: ManifestDeletionTombstone[];
  pendingOperation?: ManifestPendingOperation;
}

export interface ManifestTransitionInput {
  operation: ManifestOperationType;
  changedIds?: string[];
  deletedIds?: string[];
  docCount?: number;
  forceFullReconcile?: boolean;
  operationId?: string;
  chunkIndex?: number;
  totalChunks?: number;
  now?: number;
}

export interface ManifestDocState {
  exists: boolean;
  updateTime?: string;
  manifest: ServerQuestionBankManifest | null;
  status: 'ok' | 'missing' | 'permission_denied' | 'error';
  errorMessage?: string;
}

export interface AtomicManifestCommitResult {
  success: boolean;
  committedCount: number;
  manifestUpdated: boolean;
  manifestVersion?: number;
  manifestStatus: 'committed' | 'missing' | 'permission_denied' | 'conflict_exhausted' | 'error';
  skippedDuplicateChunks?: number;
  operationId?: string;
  errorStatus?: number;
  error?: string;
}

export interface FirestoreRestDeps {
  fetchImpl: typeof fetch;
  projectId: string;
  databaseId: string;
  authToken: string;
  maxConflictRetries?: number;
  nowFn?: () => number;
}

export function toFsValue(val: any): any {
  if (val === null || val === undefined) return { nullValue: null };
  if (typeof val === 'boolean') return { booleanValue: val };
  if (typeof val === 'number') {
    if (Number.isInteger(val)) return { integerValue: String(val) };
    return { doubleValue: val };
  }
  if (typeof val === 'string') return { stringValue: val };
  if (Array.isArray(val)) {
    return { arrayValue: { values: val.map(toFsValue) } };
  }
  if (typeof val === 'object') {
    const fields: Record<string, any> = {};
    for (const [k, v] of Object.entries(val)) {
      if (v !== undefined) {
        fields[k] = toFsValue(v);
      }
    }
    return { mapValue: { fields } };
  }
  return { stringValue: String(val) };
}

export function fromFsValue(val: any): any {
  if (!val || typeof val !== 'object') return undefined;
  if ('nullValue' in val) return null;
  if ('booleanValue' in val) return Boolean(val.booleanValue);
  if ('integerValue' in val) return Number(val.integerValue);
  if ('doubleValue' in val) return Number(val.doubleValue);
  if ('stringValue' in val) return String(val.stringValue);
  if ('arrayValue' in val) {
    const values = Array.isArray(val.arrayValue?.values) ? val.arrayValue.values : [];
    return values.map(fromFsValue);
  }
  if ('mapValue' in val) {
    const obj: Record<string, any> = {};
    const fields = val.mapValue?.fields || {};
    for (const [k, v] of Object.entries(fields)) {
      obj[k] = fromFsValue(v);
    }
    return obj;
  }
  return undefined;
}

export function parseFsDocumentFields(docJson: any): Record<string, any> | null {
  if (!docJson || typeof docJson !== 'object' || !docJson.fields) return null;
  const out: Record<string, any> = {};
  for (const [k, v] of Object.entries(docJson.fields)) {
    out[k] = fromFsValue(v);
  }
  return out;
}

export function normalizeServerManifest(raw: any): ServerQuestionBankManifest | null {
  if (!raw || typeof raw !== 'object') return null;
  const schemaVersion = Number(raw.schemaVersion);
  const version = Number(raw.version);
  if (schemaVersion !== QUESTION_BANK_MANIFEST_SCHEMA_VERSION) return null;
  if (!Number.isInteger(version) || version < 1) return null;

  const updatedAt = typeof raw.updatedAt === 'number' && Number.isFinite(raw.updatedAt) ? raw.updatedAt : 0;
  const minIncrementalVersion =
    Number.isInteger(Number(raw.minIncrementalVersion)) && Number(raw.minIncrementalVersion) >= 0
      ? Number(raw.minIncrementalVersion)
      : 0;
  const fullReconcileRequiredVersion =
    typeof raw.fullReconcileRequiredVersion === 'number' && Number.isInteger(raw.fullReconcileRequiredVersion)
      ? raw.fullReconcileRequiredVersion
      : undefined;
  const docCount =
    typeof raw.docCount === 'number' && Number.isFinite(raw.docCount) && raw.docCount >= 0
      ? Math.floor(raw.docCount)
      : undefined;

  const recentChanges: ManifestRecentChange[] = Array.isArray(raw.recentChanges)
    ? raw.recentChanges
        .filter((item: any) => item && typeof item.id === 'string' && item.id.trim() !== '' && Number.isInteger(Number(item.version)))
        .map((item: any) => ({
          id: String(item.id).trim(),
          version: Number(item.version),
          updatedAt: typeof item.updatedAt === 'number' ? item.updatedAt : updatedAt,
        }))
        .slice(-QUESTION_BANK_MANIFEST_MAX_RECENT_CHANGES)
    : [];

  const recentDeletedIds: ManifestDeletionTombstone[] = Array.isArray(raw.recentDeletedIds)
    ? raw.recentDeletedIds
        .filter((item: any) => item && typeof item.id === 'string' && item.id.trim() !== '' && Number.isInteger(Number(item.version)))
        .map((item: any) => ({
          id: String(item.id).trim(),
          version: Number(item.version),
          deletedAt: typeof item.deletedAt === 'number' ? item.deletedAt : updatedAt,
        }))
        .slice(-QUESTION_BANK_MANIFEST_MAX_TOMBSTONES)
    : [];

  let pendingOperation: ManifestPendingOperation | undefined;
  if (raw.pendingOperation && typeof raw.pendingOperation === 'object' && typeof raw.pendingOperation.operationId === 'string') {
    pendingOperation = {
      operationId: String(raw.pendingOperation.operationId),
      operation: String(raw.pendingOperation.operation || 'publish') as ManifestOperationType,
      totalChunks: Math.max(1, Number(raw.pendingOperation.totalChunks) || 1),
      completedChunks: Array.isArray(raw.pendingOperation.completedChunks)
        ? Array.from<number>(
            new Set<number>(
              raw.pendingOperation.completedChunks
                .map((n: any) => Number(n))
                .filter((n: number) => Number.isInteger(n) && n >= 0)
            )
          ).sort((a, b) => a - b)
        : [],
      status: raw.pendingOperation.status === 'completed' ? 'completed' : 'in_progress',
      updatedAt: typeof raw.pendingOperation.updatedAt === 'number' ? raw.pendingOperation.updatedAt : updatedAt,
    };
  }

  return {
    schemaVersion: QUESTION_BANK_MANIFEST_SCHEMA_VERSION,
    version,
    updatedAt,
    ...(typeof docCount === 'number' ? { docCount } : {}),
    minIncrementalVersion,
    ...(typeof fullReconcileRequiredVersion === 'number' ? { fullReconcileRequiredVersion } : {}),
    ...(typeof raw.lastOperation === 'string' ? { lastOperation: raw.lastOperation as ManifestOperationType } : {}),
    recentChanges,
    recentDeletedIds,
    ...(pendingOperation ? { pendingOperation } : {}),
  };
}

/**
 * Pure atomic transition for `question_bank_meta/manifest`.
 * Keeps change/tombstone windows strictly bounded at 100 entries, advances
 * `minIncrementalVersion` whenever anything overflows or a full reconcile is required,
 * and tracks multi-batch `operationId` progress for idempotent retry recovery.
 */
export function computeNextServerManifest(
  prevRaw: ServerQuestionBankManifest | null,
  input: ManifestTransitionInput
): ServerQuestionBankManifest {
  const nowMs = input.now ?? Date.now();
  const prev = prevRaw && prevRaw.schemaVersion === QUESTION_BANK_MANIFEST_SCHEMA_VERSION ? prevRaw : null;
  const nextVersion = (prev?.version || 0) + 1;

  const uniqueChangedIds = Array.from(new Set((input.changedIds || []).map((id) => String(id || '').trim()).filter(Boolean)));
  const uniqueDeletedIds = Array.from(new Set((input.deletedIds || []).map((id) => String(id || '').trim()).filter(Boolean)));
  const deletedSetNow = new Set(uniqueDeletedIds);
  const changedSetNow = new Set(uniqueChangedIds);

  let minIncrementalVersion = prev?.minIncrementalVersion ?? 0;
  let fullReconcileRequiredVersion = prev?.fullReconcileRequiredVersion;

  const prevChanges = (prev?.recentChanges || []).filter(
    (c) => !changedSetNow.has(c.id) && !deletedSetNow.has(c.id)
  );
  const appendedChanges: ManifestRecentChange[] = uniqueChangedIds
    .filter((id) => !deletedSetNow.has(id))
    .map((id) => ({ id, version: nextVersion, updatedAt: nowMs }));

  let nextRecentChanges = [...prevChanges, ...appendedChanges];
  if (nextRecentChanges.length > QUESTION_BANK_MANIFEST_MAX_RECENT_CHANGES) {
    const overflowCount = nextRecentChanges.length - QUESTION_BANK_MANIFEST_MAX_RECENT_CHANGES;
    const evicted = nextRecentChanges.slice(0, overflowCount);
    const maxEvictedVer = evicted.reduce((max, item) => Math.max(max, item.version), 0);
    if (maxEvictedVer > minIncrementalVersion) {
      minIncrementalVersion = maxEvictedVer;
    }
    nextRecentChanges = nextRecentChanges.slice(overflowCount);
  }

  const prevDeleted = (prev?.recentDeletedIds || []).filter(
    (t) => !deletedSetNow.has(t.id) && !changedSetNow.has(t.id)
  );
  const appendedDeleted: ManifestDeletionTombstone[] = uniqueDeletedIds.map((id) => ({
    id,
    version: nextVersion,
    deletedAt: nowMs,
  }));

  let nextRecentDeleted = [...prevDeleted, ...appendedDeleted];
  if (nextRecentDeleted.length > QUESTION_BANK_MANIFEST_MAX_TOMBSTONES) {
    const overflowCount = nextRecentDeleted.length - QUESTION_BANK_MANIFEST_MAX_TOMBSTONES;
    const evicted = nextRecentDeleted.slice(0, overflowCount);
    const maxEvictedVer = evicted.reduce((max, item) => Math.max(max, item.version), 0);
    if (maxEvictedVer > minIncrementalVersion) {
      minIncrementalVersion = maxEvictedVer;
    }
    nextRecentDeleted = nextRecentDeleted.slice(overflowCount);
  }

  if (
    input.forceFullReconcile ||
    uniqueChangedIds.length > QUESTION_BANK_MANIFEST_MAX_RECENT_CHANGES ||
    uniqueDeletedIds.length > QUESTION_BANK_MANIFEST_MAX_TOMBSTONES
  ) {
    minIncrementalVersion = nextVersion;
    fullReconcileRequiredVersion = nextVersion;
    nextRecentChanges = [];
    if (input.forceFullReconcile || uniqueDeletedIds.length > QUESTION_BANK_MANIFEST_MAX_TOMBSTONES) {
      nextRecentDeleted = [];
    }
  }

  let pendingOperation: ManifestPendingOperation | undefined;
  if (input.operationId && typeof input.chunkIndex === 'number' && typeof input.totalChunks === 'number' && input.totalChunks > 1) {
    const existingSameOp = prev?.pendingOperation?.operationId === input.operationId ? prev.pendingOperation : null;
    const completedSet = new Set<number>(existingSameOp?.completedChunks || []);
    completedSet.add(input.chunkIndex);
    const completedChunks = Array.from(completedSet).sort((a, b) => a - b);
    const allDone = completedChunks.length >= input.totalChunks;
    pendingOperation = {
      operationId: input.operationId,
      operation: input.operation,
      totalChunks: input.totalChunks,
      completedChunks,
      status: allDone ? 'completed' : 'in_progress',
      updatedAt: nowMs,
    };
  } else if (prev?.pendingOperation?.status === 'in_progress') {
    pendingOperation = prev.pendingOperation;
  }

  const nextDocCount =
    typeof input.docCount === 'number' && Number.isFinite(input.docCount) && input.docCount >= 0
      ? Math.floor(input.docCount)
      : prev?.docCount;

  return {
    schemaVersion: QUESTION_BANK_MANIFEST_SCHEMA_VERSION,
    version: nextVersion,
    updatedAt: nowMs,
    ...(typeof nextDocCount === 'number' ? { docCount: nextDocCount } : {}),
    minIncrementalVersion,
    ...(typeof fullReconcileRequiredVersion === 'number' ? { fullReconcileRequiredVersion } : {}),
    lastOperation: input.operation,
    recentChanges: nextRecentChanges,
    recentDeletedIds: nextRecentDeleted,
    ...(pendingOperation ? { pendingOperation } : {}),
  };
}

function buildManifestFields(manifest: ServerQuestionBankManifest): Record<string, any> {
  const fields: Record<string, any> = {};
  for (const [k, v] of Object.entries(manifest)) {
    if (v !== undefined) {
      fields[k] = toFsValue(v);
    }
  }
  return fields;
}

export async function readServerManifest(deps: FirestoreRestDeps): Promise<ManifestDocState> {
  const manifestUrl = `https://firestore.googleapis.com/v1/projects/${deps.projectId}/databases/${deps.databaseId}/documents/${QUESTION_BANK_MANIFEST_COLLECTION}/${QUESTION_BANK_MANIFEST_DOC_ID}`;
  try {
    const res = await deps.fetchImpl(manifestUrl, {
      method: 'GET',
      headers: {
        Authorization: `Bearer ${deps.authToken}`,
      },
    });
    if (res.status === 404) {
      return { exists: false, manifest: null, status: 'missing' };
    }
    if (res.status === 403 || res.status === 401) {
      const errText = await res.text().catch(() => '');
      return { exists: false, manifest: null, status: 'permission_denied', errorMessage: errText };
    }
    if (!res.ok) {
      const errText = await res.text().catch(() => '');
      return { exists: false, manifest: null, status: 'error', errorMessage: errText || `HTTP ${res.status}` };
    }
    const json: any = await res.json();
    const parsed = parseFsDocumentFields(json);
    const manifest = normalizeServerManifest(parsed);
    if (!manifest) {
      return {
        exists: true,
        updateTime: typeof json?.updateTime === 'string' ? json.updateTime : undefined,
        manifest: null,
        status: 'error',
        errorMessage: 'Malformed manifest document schema',
      };
    }
    return {
      exists: true,
      updateTime: typeof json?.updateTime === 'string' ? json.updateTime : undefined,
      manifest,
      status: 'ok',
    };
  } catch (err: any) {
    return { exists: false, manifest: null, status: 'error', errorMessage: err?.message || 'Manifest read failed' };
  }
}

function isPreconditionConflict(status: number, errorText: string): boolean {
  if (status === 409) return true;
  if (status === 400 || status === 412) {
    const lower = String(errorText || '').toLowerCase();
    return (
      lower.includes('failed_precondition') ||
      lower.includes('aborted') ||
      lower.includes('update time') ||
      lower.includes('updatetime') ||
      lower.includes('precondition')
    );
  }
  return false;
}

/**
 * Executes chunked Firestore REST writes/deletes where EVERY chunk is committed
 * atomically with a precondition-checked `question_bank_meta/manifest` version advance.
 *
 * Guarantees:
 * - Closing the admin browser tab right after sending a chunk can NEVER leave the manifest stale.
 * - Concurrent admin publishes retry cleanly on `updateTime` precondition conflict without losing IDs.
 * - Multi-batch operations track `operationId` + `completedChunks` inside the manifest for idempotent recovery.
 * - Never reports `success: true` if a manifest-backed commit fails.
 */
export async function commitWritesAtomicallyWithManifest(
  params: {
    chunks: Array<{
      writes: any[];
      changedIds?: string[];
      deletedIds?: string[];
      itemCount: number;
    }>;
    operation: ManifestOperationType;
    operationId?: string;
    forceFullReconcile?: boolean;
    extraWritesOnFinalChunk?: any[];
    requireManifest?: boolean;
  },
  deps: FirestoreRestDeps
): Promise<AtomicManifestCommitResult> {
  const {
    chunks,
    operation,
    operationId,
    forceFullReconcile = false,
    extraWritesOnFinalChunk = [],
    requireManifest = false,
  } = params;
  const maxRetries = deps.maxConflictRetries ?? 4;
  const nowFn = deps.nowFn ?? Date.now;
  const commitUrl = `https://firestore.googleapis.com/v1/projects/${deps.projectId}/databases/${deps.databaseId}/documents:commit`;
  const manifestDocName = `projects/${deps.projectId}/databases/${deps.databaseId}/documents/${QUESTION_BANK_MANIFEST_COLLECTION}/${QUESTION_BANK_MANIFEST_DOC_ID}`;

  let totalCommitted = 0;
  let skippedDuplicateChunks = 0;
  let lastManifestVersion: number | undefined;
  let manifestUpdated = false;
  let manifestStatus: AtomicManifestCommitResult['manifestStatus'] = 'missing';

  // Initial check: determine whether manifest exists & is writable before committing data
  const initialState = await readServerManifest(deps);

  if (initialState.status === 'permission_denied' || initialState.status === 'missing') {
    if (requireManifest) {
      return {
        success: false,
        committedCount: 0,
        manifestUpdated: false,
        manifestStatus: initialState.status,
        operationId,
        errorStatus: initialState.status === 'permission_denied' ? 403 : 409,
        error: `Required question_bank_meta/manifest is ${initialState.status}; aborting to prevent unsynchronized writes.`,
      };
    }
    manifestStatus = initialState.status;
    // Manifest not migrated/deployed yet: commit writes cleanly and explicitly report manifestUpdated=false
    for (let idx = 0; idx < chunks.length; idx++) {
      const chunk = chunks[idx];
      const writes = [...chunk.writes];
      if (idx === chunks.length - 1 && extraWritesOnFinalChunk.length > 0) {
        writes.push(...extraWritesOnFinalChunk);
      }
      const res = await deps.fetchImpl(commitUrl, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${deps.authToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ writes }),
      });
      if (!res.ok) {
        const errorText = await res.text().catch(() => '');
        return {
          success: false,
          committedCount: totalCommitted,
          manifestUpdated: false,
          manifestStatus,
          operationId,
          errorStatus: res.status,
          error: `Firestore commit error (${res.status}): ${errorText}`,
        };
      }
      totalCommitted += chunk.itemCount;
    }
    return {
      success: true,
      committedCount: totalCommitted,
      manifestUpdated: false,
      manifestStatus,
      operationId,
    };
  }

  if (initialState.status !== 'ok' || !initialState.manifest || !initialState.updateTime) {
    return {
      success: false,
      committedCount: 0,
      manifestUpdated: false,
      manifestStatus: 'error',
      operationId,
      errorStatus: 503,
      error: `Could not read question_bank_meta/manifest: ${initialState.errorMessage || 'unknown error'}`,
    };
  }

  let currentState = initialState;

  for (let idx = 0; idx < chunks.length; idx++) {
    const chunk = chunks[idx];
    let chunkCommitted = false;

    for (let attempt = 0; attempt <= maxRetries; attempt++) {
      if (attempt > 0) {
        const refreshed = await readServerManifest(deps);
        if (refreshed.status !== 'ok' || !refreshed.manifest || !refreshed.updateTime) {
          return {
            success: false,
            committedCount: totalCommitted,
            manifestUpdated,
            manifestVersion: lastManifestVersion,
            manifestStatus: 'error',
            skippedDuplicateChunks,
            operationId,
            errorStatus: 503,
            error: `Manifest refresh failed during retry for chunk ${idx + 1}/${chunks.length}: ${refreshed.errorMessage || refreshed.status}`,
          };
        }
        currentState = refreshed;
      }

      // Idempotency guard: if retrying an interrupted multi-batch operationId,
      // skip chunks already durably recorded in manifest.pendingOperation.completedChunks
      if (
        operationId &&
        currentState.manifest?.pendingOperation?.operationId === operationId &&
        currentState.manifest.pendingOperation.completedChunks.includes(idx)
      ) {
        totalCommitted += chunk.itemCount;
        skippedDuplicateChunks += 1;
        lastManifestVersion = currentState.manifest.version;
        manifestUpdated = true;
        manifestStatus = 'committed';
        chunkCommitted = true;
        break;
      }

      const nextManifest = computeNextServerManifest(currentState.manifest, {
        operation,
        changedIds: chunk.changedIds,
        deletedIds: chunk.deletedIds,
        forceFullReconcile: forceFullReconcile && idx === chunks.length - 1,
        operationId,
        chunkIndex: idx,
        totalChunks: chunks.length,
        now: nowFn(),
      });

      const manifestWriteOp: any = {
        update: {
          name: manifestDocName,
          fields: buildManifestFields(nextManifest),
        },
        currentDocument: {
          updateTime: currentState.updateTime,
        },
      };

      const writes = [...chunk.writes, manifestWriteOp];
      if (idx === chunks.length - 1 && extraWritesOnFinalChunk.length > 0) {
        writes.push(...extraWritesOnFinalChunk);
      }

      const res = await deps.fetchImpl(commitUrl, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${deps.authToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ writes }),
      });

      if (res.ok) {
        const resJson: any = await res.json().catch(() => null);
        const writeResults = Array.isArray(resJson?.writeResults) ? resJson.writeResults : [];
        const manifestResultIdx = chunk.writes.length;
        const nextUpdateTime =
          typeof writeResults[manifestResultIdx]?.updateTime === 'string'
            ? writeResults[manifestResultIdx].updateTime
            : undefined;

        totalCommitted += chunk.itemCount;
        lastManifestVersion = nextManifest.version;
        manifestUpdated = true;
        manifestStatus = 'committed';
        currentState = {
          exists: true,
          updateTime: nextUpdateTime,
          manifest: nextManifest,
          status: 'ok',
        };
        // If response omitted updateTime, force fresh read on next chunk
        if (!nextUpdateTime && idx + 1 < chunks.length) {
          const refreshedNext = await readServerManifest(deps);
          if (refreshedNext.status === 'ok' && refreshedNext.manifest && refreshedNext.updateTime) {
            currentState = refreshedNext;
          }
        }
        chunkCommitted = true;
        break;
      }

      const errorText = await res.text().catch(() => '');
      if (isPreconditionConflict(res.status, errorText) && attempt < maxRetries) {
        continue;
      }

      return {
        success: false,
        committedCount: totalCommitted,
        manifestUpdated,
        manifestVersion: lastManifestVersion,
        manifestStatus: isPreconditionConflict(res.status, errorText) ? 'conflict_exhausted' : 'error',
        skippedDuplicateChunks,
        operationId,
        errorStatus: res.status,
        error: `Atomic Firestore commit failed (${res.status}) at chunk ${idx + 1}/${chunks.length}: ${errorText}`,
      };
    }

    if (!chunkCommitted) {
      return {
        success: false,
        committedCount: totalCommitted,
        manifestUpdated,
        manifestVersion: lastManifestVersion,
        manifestStatus: 'conflict_exhausted',
        skippedDuplicateChunks,
        operationId,
        errorStatus: 409,
        error: `Manifest precondition conflict persisted after ${maxRetries} retries at chunk ${idx + 1}/${chunks.length}.`,
      };
    }
  }

  return {
    success: true,
    committedCount: totalCommitted,
    manifestUpdated,
    manifestVersion: lastManifestVersion,
    manifestStatus,
    skippedDuplicateChunks,
    operationId,
  };
}
