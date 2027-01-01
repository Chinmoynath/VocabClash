import { Question, SavedWord } from '../types';
import {
  isItemMistake,
  isItemSaved,
  sanitizeVaultItem,
  sanitizeVaultList,
} from './vaultManager';

export const LEGACY_VAULT_STORAGE_KEY = 'vocabclash_vault_v2';

export type VaultRemovalScope = 'all' | 'saved_by_me' | 'mistakes';

export interface VaultRemovalTombstone {
  id: string;
  scope: VaultRemovalScope;
  removedAt: number;
}

const TOMBSTONE_TTL_MS = 14 * 24 * 60 * 60 * 1000; // 14 days
const MAX_TOMBSTONES = 200;

function isAuthenticatedUid(uid?: string | null): uid is string {
  return Boolean(uid && uid !== 'default_user' && !uid.startsWith('guest_'));
}

export function getVaultPrimaryStorageKey(userId?: string | null): string {
  if (!isAuthenticatedUid(userId)) {
    return 'vocabclash_vault_v3_guest';
  }
  return `vocabclash_vault_v3_${userId}`;
}

export function getVaultBackupStorageKey(userId?: string | null): string {
  if (!isAuthenticatedUid(userId)) {
    return 'vocabclash_vault_backup_v1_guest';
  }
  return `vocabclash_vault_backup_v1_${userId}`;
}

export function getVaultTombstonesStorageKey(userId?: string | null): string {
  if (!isAuthenticatedUid(userId)) {
    return 'vocabclash_vault_tombstones_v1_guest';
  }
  return `vocabclash_vault_tombstones_v1_${userId}`;
}

export function readVaultTombstones(
  userId?: string | null,
  now: number = Date.now()
): VaultRemovalTombstone[] {
  if (typeof window === 'undefined') return [];
  try {
    if (!window.localStorage) return [];
    const raw = localStorage.getItem(getVaultTombstonesStorageKey(userId));
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter(
        (t): t is VaultRemovalTombstone =>
          Boolean(t) &&
          typeof t.id === 'string' &&
          t.id.length > 0 &&
          (t.scope === 'all' || t.scope === 'saved_by_me' || t.scope === 'mistakes') &&
          typeof t.removedAt === 'number' &&
          now - t.removedAt <= TOMBSTONE_TTL_MS
      )
      .slice(-MAX_TOMBSTONES);
  } catch {
    return [];
  }
}

export function writeVaultTombstones(
  userId: string | null | undefined,
  tombstones: VaultRemovalTombstone[],
  now: number = Date.now()
): void {
  if (typeof window === 'undefined') return;
  try {
    if (!window.localStorage) return;
    const cleaned = tombstones
      .filter((t) => t && t.id && now - t.removedAt <= TOMBSTONE_TTL_MS)
      .slice(-MAX_TOMBSTONES);
    localStorage.setItem(getVaultTombstonesStorageKey(userId), JSON.stringify(cleaned));
  } catch {
    // ignore storage quota errors
  }
}

export function recordVaultRemovalTombstone(
  userId: string | null | undefined,
  questionId: string,
  scope: VaultRemovalScope = 'all',
  now: number = Date.now()
): VaultRemovalTombstone[] {
  if (!questionId) return readVaultTombstones(userId, now);
  const existing = readVaultTombstones(userId, now).filter(
    (t) => !(t.id === questionId && (scope === 'all' || t.scope === scope))
  );
  const next = [...existing, { id: questionId, scope, removedAt: now }].slice(-MAX_TOMBSTONES);
  writeVaultTombstones(userId, next, now);
  return next;
}

export function clearVaultRemovalTombstone(
  userId: string | null | undefined,
  questionId: string,
  scope?: VaultRemovalScope
): void {
  if (!questionId) return;
  const existing = readVaultTombstones(userId);
  const next = existing.filter((t) => {
    if (t.id !== questionId) return true;
    if (!scope || scope === 'all') return false;
    return t.scope !== scope && t.scope !== 'all';
  });
  if (next.length !== existing.length) {
    writeVaultTombstones(userId, next);
  }
}

export function sanitizeTombstones(
  list: unknown,
  now: number = Date.now()
): VaultRemovalTombstone[] {
  if (!Array.isArray(list)) return [];
  const byKey = new Map<string, VaultRemovalTombstone>();
  for (const raw of list) {
    if (
      !raw ||
      typeof (raw as any).id !== 'string' ||
      (raw as any).id.length === 0 ||
      ((raw as any).scope !== 'all' &&
        (raw as any).scope !== 'saved_by_me' &&
        (raw as any).scope !== 'mistakes') ||
      typeof (raw as any).removedAt !== 'number' ||
      now - (raw as any).removedAt > TOMBSTONE_TTL_MS
    ) {
      continue;
    }
    const t = raw as VaultRemovalTombstone;
    const key = `${t.id}::${t.scope}`;
    const prev = byKey.get(key);
    if (!prev || t.removedAt > prev.removedAt) {
      byKey.set(key, { id: t.id, scope: t.scope, removedAt: t.removedAt });
    }
  }
  return Array.from(byKey.values())
    .sort((a, b) => a.removedAt - b.removedAt)
    .slice(-MAX_TOMBSTONES);
}

export function mergeTombstones(
  localTombstones: VaultRemovalTombstone[] = [],
  cloudTombstones: VaultRemovalTombstone[] = [],
  now: number = Date.now()
): VaultRemovalTombstone[] {
  return sanitizeTombstones([...localTombstones, ...cloudTombstones], now);
}

function getItemTimestamp(item: SavedWord): number {
  return Math.max(
    typeof item.savedAt === 'number' ? item.savedAt : 0,
    typeof item.lastReviewedAt === 'number' ? item.lastReviewedAt : 0
  );
}

function pickRicherQuestion(a: Question, b: Question): Question {
  if (a.manuallyVerified && !b.manuallyVerified) return a;
  if (b.manuallyVerified && !a.manuallyVerified) return b;
  if (a.manualOverride && !b.manualOverride) return a;
  if (b.manualOverride && !a.manualOverride) return b;

  const aScore =
    (a.meaning ? 1 : 0) +
    (a.hindiMeaning ? 1 : 0) +
    (a.explanation ? 1 : 0) +
    (a.mnemonic ? 1 : 0) +
    (a.optionDetails?.length ? 2 : 0) +
    (a.updatedAt ? 1 : 0);
  const bScore =
    (b.meaning ? 1 : 0) +
    (b.hindiMeaning ? 1 : 0) +
    (b.explanation ? 1 : 0) +
    (b.mnemonic ? 1 : 0) +
    (b.optionDetails?.length ? 2 : 0) +
    (b.updatedAt ? 1 : 0);

  if (bScore > aScore) return { ...a, ...b };
  return { ...b, ...a };
}

/**
 * Deterministic union merge between local and cloud Mistake Vault lists.
 * - Preserves items present on either side unless suppressed by a newer removal tombstone.
 * - Honors recent explicit removals/unbookmarks via tombstones so deleted items don't resurrect.
 */
export function mergeVaultLists(
  localList: SavedWord[],
  cloudList: SavedWord[],
  tombstones: VaultRemovalTombstone[] = []
): SavedWord[] {
  const safeLocal = sanitizeVaultList(Array.isArray(localList) ? localList : []);
  const safeCloud = sanitizeVaultList(Array.isArray(cloudList) ? cloudList : []);

  const tombstoneMap = new Map<string, VaultRemovalTombstone[]>();
  for (const t of tombstones) {
    if (!t?.id) continue;
    const arr = tombstoneMap.get(t.id) || [];
    arr.push(t);
    tombstoneMap.set(t.id, arr);
  }

  const byId = new Map<string, SavedWord>();

  const upsert = (incoming: SavedWord) => {
    const id = incoming.question?.id;
    if (!id) return;
    const existing = byId.get(id);
    if (!existing) {
      byId.set(id, incoming);
      return;
    }

    const existingReviewed = typeof existing.lastReviewedAt === 'number' ? existing.lastReviewedAt : 0;
    const incomingReviewed = typeof incoming.lastReviewedAt === 'number' ? incoming.lastReviewedAt : 0;

    let mergedIsMistake = isItemMistake(existing) || isItemMistake(incoming);
    let mergedMistakeCount = Math.max(existing.mistakeCount || 0, incoming.mistakeCount || 0);

    // If one side has a strictly newer flashcard review that cleared the mistake, respect it
    if (incomingReviewed > existingReviewed + 500) {
      mergedIsMistake = isItemMistake(incoming);
      mergedMistakeCount = incoming.mistakeCount || 0;
    } else if (existingReviewed > incomingReviewed + 500) {
      mergedIsMistake = isItemMistake(existing);
      mergedMistakeCount = existing.mistakeCount || 0;
    }

    const mergedSaved = isItemSaved(existing) || isItemSaved(incoming);

    byId.set(id, {
      question: pickRicherQuestion(existing.question, incoming.question),
      savedAt: Math.max(existing.savedAt || 0, incoming.savedAt || 0) || Date.now(),
      mistakeCount: mergedMistakeCount,
      correctCount: Math.max(existing.correctCount || 0, incoming.correctCount || 0),
      isSaved: mergedSaved,
      isUserSaved: mergedSaved,
      isBookmarked: mergedSaved,
      isMistake: mergedIsMistake,
      lastReviewedAt: Math.max(existingReviewed, incomingReviewed) || undefined,
    });
  };

  // Cloud first, then local
  for (const item of safeCloud) upsert(item);
  for (const item of safeLocal) upsert(item);

  const result: SavedWord[] = [];
  for (const [id, item] of byId.entries()) {
    const itemTombstones = tombstoneMap.get(id);
    if (!itemTombstones || itemTombstones.length === 0) {
      result.push(item);
      continue;
    }

    const itemTs = getItemTimestamp(item);
    let nextSaved = isItemSaved(item);
    let nextMistake = isItemMistake(item);
    let nextMistakeCount = item.mistakeCount || 0;
    let removeAll = false;

    for (const t of itemTombstones) {
      if (t.removedAt > itemTs) {
        if (t.scope === 'all') {
          removeAll = true;
          break;
        } else if (t.scope === 'saved_by_me') {
          nextSaved = false;
        } else if (t.scope === 'mistakes') {
          nextMistake = false;
          nextMistakeCount = 0;
        }
      }
    }

    if (removeAll || (!nextSaved && !nextMistake)) {
      continue;
    }

    result.push({
      ...item,
      isSaved: nextSaved,
      isUserSaved: nextSaved,
      isBookmarked: nextSaved,
      isMistake: nextMistake,
      mistakeCount: nextMistakeCount,
    });
  }

  // Keep deterministic newest-first ordering
  result.sort((a, b) => (b.savedAt || 0) - (a.savedAt || 0));
  return result;
}

function parseRawVaultList(raw: string | null): SavedWord[] {
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw);
    if (Array.isArray(parsed)) {
      return sanitizeVaultList(parsed);
    }
    if (parsed && typeof parsed === 'object' && Array.isArray(parsed.savedWords)) {
      return sanitizeVaultList(parsed.savedWords);
    }
  } catch {
    // ignore malformed json
  }
  return [];
}

/**
 * Safely reads cached vault items for a specific UID (or guest) without ever wiping existing data.
 * Recovers from primary v3 key, rolling backup key, and cloud backup snapshot.
 */
export function readLocalVaultCache(
  userId?: string | null,
  opts?: { includeGuestFallback?: boolean }
): SavedWord[] {
  if (typeof window === 'undefined') return [];
  try {
    if (!window.localStorage) return [];
    const tombstones = readVaultTombstones(userId);

    if (isAuthenticatedUid(userId)) {
      const primary = parseRawVaultList(localStorage.getItem(getVaultPrimaryStorageKey(userId)));
      const backup = parseRawVaultList(localStorage.getItem(getVaultBackupStorageKey(userId)));
      const cloudBackup = parseRawVaultList(
        localStorage.getItem(`vocabclash_cloud_backup_${userId}`)
      );

      let merged = mergeVaultLists(primary, backup, tombstones);
      merged = mergeVaultLists(merged, cloudBackup, tombstones);

      if (opts?.includeGuestFallback) {
        const guestV3 = parseRawVaultList(localStorage.getItem(getVaultPrimaryStorageKey(null)));
        const legacyV2 = parseRawVaultList(localStorage.getItem(LEGACY_VAULT_STORAGE_KEY));
        const guestMerged = mergeVaultLists(guestV3, legacyV2, tombstones);
        if (guestMerged.length > 0) {
          merged = mergeVaultLists(merged, guestMerged, tombstones);
        }
      }

      return merged;
    }

    const guestPrimary = parseRawVaultList(localStorage.getItem(getVaultPrimaryStorageKey(null)));
    const legacy = parseRawVaultList(localStorage.getItem(LEGACY_VAULT_STORAGE_KEY));
    const guestBackup = parseRawVaultList(localStorage.getItem(getVaultBackupStorageKey(null)));

    let merged = mergeVaultLists(guestPrimary, legacy, tombstones);
    merged = mergeVaultLists(merged, guestBackup, tombstones);
    return merged;
  } catch {
    return [];
  }
}

/**
 * Persists vault to localStorage safely.
 * Never overwrites the rolling backup with `[]` unless `explicitEmpty === true` (user intentionally emptied vault).
 */
export function writeLocalVaultCache(
  userId: string | null | undefined,
  vault: SavedWord[],
  opts?: { explicitEmpty?: boolean; clearLegacy?: boolean }
): void {
  if (typeof window === 'undefined') return;
  try {
    if (!window.localStorage) return;
    const serialized = JSON.stringify(vault);
    localStorage.setItem(getVaultPrimaryStorageKey(userId), serialized);
    if (vault.length > 0 || opts?.explicitEmpty) {
      localStorage.setItem(getVaultBackupStorageKey(userId), serialized);
    }
    if (opts?.clearLegacy && isAuthenticatedUid(userId)) {
      localStorage.removeItem(LEGACY_VAULT_STORAGE_KEY);
    }
  } catch {
    // ignore storage quota errors
  }
}

export function estimateUtf8Bytes(value: unknown): number {
  const json = typeof value === 'string' ? value : JSON.stringify(value);
  if (typeof TextEncoder !== 'undefined') {
    return new TextEncoder().encode(json).length;
  }
  return json.length * 2;
}

/**
 * Compacts a SavedWord item for Firestore storage so hundreds/thousands of questions
 * fit cleanly within Firestore limits while preserving all user state and essential question metadata.
 * Derivable auto-enriched option breakdowns are omitted unless manually edited/verified, because
 * `sanitizeVaultItem` -> `enrichQuestionWithEducation` restores them deterministically on read.
 */
export function compactSavedWordForCloud(item: SavedWord): SavedWord {
  const q = item.question;
  if (!q) return item;

  const keepFull = Boolean(q.manuallyVerified || q.manualOverride);
  const compactQuestion: Question = {
    id: q.id,
    category: q.category,
    wordOrPhrase: q.wordOrPhrase,
    options: Array.isArray(q.options) ? q.options : [],
    correctIndex: typeof q.correctIndex === 'number' ? q.correctIndex : 0,
    meaning: q.meaning || '',
    hindiMeaning: q.hindiMeaning || '',
    exampleSentence: q.exampleSentence || '',
    mnemonic: q.mnemonic || '',
    examHistory: Array.isArray(q.examHistory) ? q.examHistory.slice(0, 6) : [],
    repeatCount: typeof q.repeatCount === 'number' ? q.repeatCount : 1,
    importanceLevel: q.importanceLevel || 'high',
    difficulty: q.difficulty || 'medium',
  };

  if (q.instruction) compactQuestion.instruction = q.instruction;
  if (q.correctAnswerMeaning) compactQuestion.correctAnswerMeaning = q.correctAnswerMeaning;
  if (q.correctAnswerHindi) compactQuestion.correctAnswerHindi = q.correctAnswerHindi;
  if (q.rootWordInfo) compactQuestion.rootWordInfo = q.rootWordInfo;
  if (q.explanation) compactQuestion.explanation = q.explanation;
  if (q.question) compactQuestion.question = q.question;
  if (q.tier) compactQuestion.tier = q.tier;
  if (q.exam) compactQuestion.exam = q.exam;
  if (typeof q.year === 'number') compactQuestion.year = q.year;
  if (q.examFamily) compactQuestion.examFamily = q.examFamily;
  if (q.memoryKey) compactQuestion.memoryKey = q.memoryKey;
  if (q.conceptKey) compactQuestion.conceptKey = q.conceptKey;
  if (typeof q.isPYQ === 'boolean') compactQuestion.isPYQ = q.isPYQ;
  if (typeof q.verified === 'boolean') compactQuestion.verified = q.verified;
  if (q.manuallyVerified) compactQuestion.manuallyVerified = q.manuallyVerified;
  if (q.manualOverride) compactQuestion.manualOverride = q.manualOverride;
  if (q.sourceType) compactQuestion.sourceType = q.sourceType;
  if (Array.isArray(q.appearances) && q.appearances.length > 0) {
    compactQuestion.appearances = q.appearances.slice(0, 5);
  }
  if (keepFull && Array.isArray(q.optionDetails)) {
    compactQuestion.optionDetails = q.optionDetails;
  }

  return {
    question: compactQuestion,
    savedAt: item.savedAt || Date.now(),
    mistakeCount: Math.max(0, item.mistakeCount || 0),
    correctCount: Math.max(0, item.correctCount || 0),
    isSaved: isItemSaved(item),
    isUserSaved: isItemSaved(item),
    isBookmarked: isItemSaved(item),
    isMistake: isItemMistake(item),
    ...(typeof item.lastReviewedAt === 'number' ? { lastReviewedAt: item.lastReviewedAt } : {}),
  };
}

export function compactVaultForCloud(vault: SavedWord[]): SavedWord[] {
  const sanitized = sanitizeVaultList(Array.isArray(vault) ? vault : []);
  return sanitized.map(compactSavedWordForCloud);
}

/**
 * Splits a compacted vault into chunks bounded by `maxChunkBytes` for overflow storage
 * in `users/{uid}/vault_chunks/chunk_{i}` when a user has hundreds of saved/mistake questions.
 */
export function splitVaultIntoChunks(
  compactedVault: SavedWord[],
  maxChunkBytes: number = 220_000
): SavedWord[][] {
  if (compactedVault.length === 0) return [];
  const chunks: SavedWord[][] = [];
  let currentChunk: SavedWord[] = [];
  let currentBytes = 2; // []

  for (const item of compactedVault) {
    const itemBytes = estimateUtf8Bytes(item) + 1;
    if (currentChunk.length > 0 && currentBytes + itemBytes > maxChunkBytes) {
      chunks.push(currentChunk);
      currentChunk = [item];
      currentBytes = 2 + itemBytes;
    } else {
      currentChunk.push(item);
      currentBytes += itemBytes;
    }
  }
  if (currentChunk.length > 0) {
    chunks.push(currentChunk);
  }
  return chunks;
}

/**
 * Selects the newest slice of items that fits safely inside `maxInlineBytes`
 * for the root `users/{uid}.savedWords` compatibility array.
 */
export function selectInlineVaultSlice(
  compactedVault: SavedWord[],
  maxInlineBytes: number = 420_000
): SavedWord[] {
  const slice: SavedWord[] = [];
  let currentBytes = 2;
  for (const item of compactedVault) {
    const itemBytes = estimateUtf8Bytes(item) + 1;
    if (slice.length > 0 && currentBytes + itemBytes > maxInlineBytes) {
      break;
    }
    slice.push(item);
    currentBytes += itemBytes;
  }
  return slice;
}

export function clearLocalVaultForSignOut(specificUid?: string | null): void {
  if (typeof window === 'undefined') return;
  try {
    if (!window.localStorage) return;
    localStorage.removeItem(LEGACY_VAULT_STORAGE_KEY);
    localStorage.removeItem(getVaultPrimaryStorageKey(null));
    localStorage.removeItem(getVaultBackupStorageKey(null));
    localStorage.removeItem(getVaultTombstonesStorageKey(null));
    if (isAuthenticatedUid(specificUid)) {
      localStorage.removeItem(getVaultPrimaryStorageKey(specificUid));
      localStorage.removeItem(getVaultBackupStorageKey(specificUid));
      localStorage.removeItem(getVaultTombstonesStorageKey(specificUid));
    }
  } catch {
    // ignore
  }
}

export function computeVaultSignature(vault: SavedWord[]): string {
  if (!Array.isArray(vault) || vault.length === 0) return 'empty';
  return vault
    .map((item) => {
      const id = item?.question?.id || '';
      const saved = isItemSaved(item) ? 1 : 0;
      const mistake = isItemMistake(item) ? 1 : 0;
      const mc = item?.mistakeCount || 0;
      const cc = item?.correctCount || 0;
      const lr = item?.lastReviewedAt || 0;
      return `${id}:${saved}:${mistake}:${mc}:${cc}:${lr}`;
    })
    .sort()
    .join('|');
}

export function computeVaultTombstonesSignature(tombstones: VaultRemovalTombstone[]): string {
  if (!Array.isArray(tombstones) || tombstones.length === 0) return 'empty';
  return tombstones
    .map((t) => `${t?.id || ''}:${t?.scope || ''}:${t?.removedAt || 0}`)
    .sort()
    .join('|');
}

export function buildVaultChunksMetaKey(
  chunkCount: number,
  totalCount: number,
  updatedAt: number
): string {
  return `${Number(chunkCount) || 0}:${Number(totalCount) || 0}:${Number(updatedAt) || 0}`;
}

export function shouldFetchVaultChunksForSnapshot(params: {
  chunkCount: number;
  hasPendingWrites: boolean;
  metaKey: string;
  lastFetchedMetaKey: string | null;
  hasCachedItems: boolean;
}): boolean {
  if ((Number(params.chunkCount) || 0) <= 0) return false;
  if (params.hasPendingWrites) return false;
  if (params.hasCachedItems && params.lastFetchedMetaKey === params.metaKey) return false;
  return true;
}

export const VAULT_AUTO_HEAL_COOLDOWN_MS = 30_000;

export function shouldTriggerVaultAutoHeal(params: {
  uid: string;
  mergedSig: string;
  cloudCompactedSig: string;
  vaultNeedsHealing?: boolean;
  inFlight: boolean;
  lastAttempt: { uid: string; sig: string; at: number } | null;
  now?: number;
  cooldownMs?: number;
}): boolean {
  const needsHeal = Boolean(params.vaultNeedsHealing || params.mergedSig !== params.cloudCompactedSig);
  if (!needsHeal) return false;
  if (params.inFlight) return false;
  const now = params.now ?? Date.now();
  const cooldownMs = params.cooldownMs ?? VAULT_AUTO_HEAL_COOLDOWN_MS;
  if (
    params.lastAttempt &&
    params.lastAttempt.uid === params.uid &&
    params.lastAttempt.sig === params.mergedSig &&
    now - params.lastAttempt.at < cooldownMs
  ) {
    return false;
  }
  return true;
}

export { sanitizeVaultItem, sanitizeVaultList, isItemSaved, isItemMistake };
