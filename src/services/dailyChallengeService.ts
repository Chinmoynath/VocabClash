import { PlayerProfile } from '../types';
import { 
  DailyChallengeAttempt,
  DailyChallengeReportStats,
  getTodayDateString,
  formatDisplayDate,
  formatDuration,
  normalizeDailyChallengeAttempt,
  deduplicateDailyChallengeHistory,
  getLast30DaysRange,
  getLast30DaysChallengeAttempts,
  getCalendarDayOffset,
  calculateDailyChallengeReportStats
} from '../utils/dailyChallengeHistoryUtils';
import { 
  commitDailyChallengeToFirestore,
  backfillDailyChallengesToCanonicalFirestore,
  fetchDailyChallengeWindowFromFirestore,
  fetchDailyChallengeReviewFromFirestore,
  clearDailyChallengeFirestoreState,
  DailyChallengeCommitResult,
  DailyChallengeReviewFetchResult,
  auth 
} from './firebaseService';
import { computeDailyChallengeLP } from './dailyChallengePersistenceCore';
import {
  DailyChallengeReviewRecord,
  isValidChallengeDateString,
  normalizeDailyChallengeReviewRecord,
} from '../utils/dailyChallengeReviewUtils';

export type {
  DailyChallengeAttempt,
  DailyChallengeReportStats,
  DailyChallengeCommitResult,
  DailyChallengeReviewFetchResult,
};
export { 
  getTodayDateString, 
  formatDisplayDate, 
  formatDuration, 
  normalizeDailyChallengeAttempt, 
  deduplicateDailyChallengeHistory, 
  getLast30DaysRange, 
  getLast30DaysChallengeAttempts, 
  getCalendarDayOffset,
  calculateDailyChallengeReportStats 
};

// Clean v2 storage keys
const STORAGE_KEY_V2_PREFIX = 'vocabclash_daily_challenge_v2_';
const STORAGE_KEY_V2_LEGACY = 'vocabclash_daily_challenge_v2';
const OLD_STORAGE_KEY = 'vocabclash_daily_challenge_history';
const PENDING_QUEUE_PREFIX = 'vocabclash_dc_pending_v1_';
const REVIEW_STORAGE_PREFIX = 'vocabclash_dc_review_v1_';

// Bounded retry backoff delays (ms) when canonical Firestore commit fails or times out
const RETRY_BACKOFF_DELAYS_MS = [4000, 12000];
const activeRetryTimers = new Map<string, ReturnType<typeof setTimeout>>();

/**
 * Returns user-specific storage key to completely isolate data between accounts on the same phone/device
 */
export function getDailyChallengeStorageKey(userId?: string | null): string {
  const uid = userId || auth.currentUser?.uid;
  if (uid && uid !== 'default_user' && !uid.startsWith('guest_')) {
    return `${STORAGE_KEY_V2_PREFIX}${uid}`;
  }
  return `${STORAGE_KEY_V2_PREFIX}guest`;
}

function getPendingQueueStorageKey(userId: string): string {
  return `${PENDING_QUEUE_PREFIX}${userId}`;
}

function getReviewStoragePrefixForUser(userId?: string | null): string {
  const uid = userId || auth.currentUser?.uid;
  if (uid && uid !== 'default_user' && !uid.startsWith('guest_')) {
    return `${REVIEW_STORAGE_PREFIX}${uid}_`;
  }
  return `${REVIEW_STORAGE_PREFIX}guest_`;
}

function getReviewStorageKey(date: string, userId?: string | null): string {
  return `${getReviewStoragePrefixForUser(userId)}${date}`;
}

export function saveLocalDailyChallengeReview(
  review: DailyChallengeReviewRecord,
  userId?: string | null
): void {
  if (typeof window === 'undefined' || !review || !isValidChallengeDateString(review.date)) return;
  try {
    const key = getReviewStorageKey(review.date, userId);
    // Keep local review storage bounded to the most recent 35 days for this user
    const prefix = getReviewStoragePrefixForUser(userId);
    const reviewKeys: string[] = [];
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      if (k && k.startsWith(prefix)) reviewKeys.push(k);
    }
    if (reviewKeys.length >= 35) {
      reviewKeys.sort(); // oldest YYYY-MM-DD first
      const toPrune = reviewKeys.slice(0, Math.max(0, reviewKeys.length - 34));
      toPrune.forEach((k) => {
        if (k !== key) localStorage.removeItem(k);
      });
    }
    localStorage.setItem(key, JSON.stringify(review));
  } catch (err) {
    console.warn('[Daily Challenge] Failed to cache local review:', err);
  }
}

export function getLocalDailyChallengeReview(
  date: string,
  userId?: string | null
): DailyChallengeReviewRecord | null {
  if (typeof window === 'undefined' || !isValidChallengeDateString(date)) return null;
  try {
    const raw = localStorage.getItem(getReviewStorageKey(date, userId));
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    const normalized = normalizeDailyChallengeReviewRecord(parsed);
    if (!normalized) return null;
    // Strict ownership verification on local cache
    const effectiveUid =
      userId && userId !== 'default_user' && !userId.startsWith('guest_')
        ? userId
        : auth.currentUser?.uid || null;
    if (
      effectiveUid &&
      normalized.uid &&
      normalized.uid !== 'guest' &&
      normalized.uid !== effectiveUid
    ) {
      return null;
    }
    return normalized;
  } catch {
    return null;
  }
}

/**
 * Reads attempts awaiting confirmed canonical Firestore persistence for a specific user.
 */
export function getPendingDailyChallengeAttempts(userId?: string | null): DailyChallengeAttempt[] {
  if (typeof window === 'undefined' || !userId || userId === 'default_user' || userId.startsWith('guest_')) {
    return [];
  }
  try {
    const raw = localStorage.getItem(getPendingQueueStorageKey(userId));
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return deduplicateDailyChallengeHistory(parsed);
  } catch {
    return [];
  }
}

function enqueuePendingAttempt(userId: string, attempt: DailyChallengeAttempt): void {
  if (typeof window === 'undefined' || !userId || userId === 'default_user' || userId.startsWith('guest_')) {
    return;
  }
  try {
    const current = getPendingDailyChallengeAttempts(userId);
    const updated = deduplicateDailyChallengeHistory([...current, attempt]);
    localStorage.setItem(getPendingQueueStorageKey(userId), JSON.stringify(updated));
  } catch (err) {
    console.warn('[Daily Challenge] Failed to enqueue pending attempt:', err);
  }
}

function dequeuePendingAttempt(userId: string, date: string): void {
  if (typeof window === 'undefined' || !userId) return;
  try {
    const current = getPendingDailyChallengeAttempts(userId);
    const remaining = current.filter(a => a.date !== date);
    if (remaining.length === 0) {
      localStorage.removeItem(getPendingQueueStorageKey(userId));
    } else {
      localStorage.setItem(getPendingQueueStorageKey(userId), JSON.stringify(remaining));
    }
  } catch {}
}

/**
 * Strips any leaked attempts that belong to another account without deleting genuine user history
 */
export function sanitizeDailyChallengeHistory(
  history: DailyChallengeAttempt[],
  userId?: string | null,
  userEmail?: string | null
): DailyChallengeAttempt[] {
  if (!Array.isArray(history)) return [];

  const effectiveEmail = (userEmail || auth.currentUser?.email || '').toLowerCase().trim();

  const filtered = history.filter(attempt => {
    if (!attempt || !attempt.date) return false;

    // Filter attempts with mismatching user IDs if explicitly tagged with another authenticated user
    if (
      attempt.userId && 
      userId && 
      attempt.userId !== userId && 
      !attempt.userId.startsWith('guest_') && 
      !userId.startsWith('guest_')
    ) {
      return false;
    }

    // Filter attempts with mismatching user email if explicitly tagged with another account
    if (
      attempt.userEmail &&
      effectiveEmail &&
      attempt.userEmail.toLowerCase().trim() !== effectiveEmail
    ) {
      return false;
    }

    return true;
  });

  return deduplicateDailyChallengeHistory(filtered);
}

/**
 * Reads and cleans user-isolated local history
 */
function cleanAndGetLocalHistory(userId?: string | null): DailyChallengeAttempt[] {
  if (typeof window === 'undefined') return [];
  try {
    const key = getDailyChallengeStorageKey(userId);
    const raw = localStorage.getItem(key);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) {
        return sanitizeDailyChallengeHistory(parsed, userId);
      }
    }

    // Clean legacy un-scoped keys so they never leak between accounts
    localStorage.removeItem(STORAGE_KEY_V2_LEGACY);
    localStorage.removeItem(OLD_STORAGE_KEY);

    return [];
  } catch (err) {
    console.warn('[Daily Challenge] Failed to read local history:', err);
    return [];
  }
}

/**
 * Loads the user-isolated daily challenge history
 */
export function getDailyChallengeHistory(userId?: string | null): DailyChallengeAttempt[] {
  return cleanAndGetLocalHistory(userId);
}

/**
 * Sets user-isolated history directly
 */
export function setDailyChallengeHistoryForUser(userId?: string | null, history: DailyChallengeAttempt[] = []): void {
  if (typeof window === 'undefined') return;
  try {
    const key = getDailyChallengeStorageKey(userId);
    const sanitized = sanitizeDailyChallengeHistory(history, userId);
    localStorage.setItem(key, JSON.stringify(sanitized));
  } catch (err) {
    console.warn('[Daily Challenge] Failed to write user history:', err);
  }
}

/**
 * Clears local cache and in-memory Firestore read caches for a user, or all caches on logout
 */
export function clearDailyChallengeLocalCache(userId?: string | null): void {
  clearDailyChallengeFirestoreState(userId || undefined);

  // Cancel any pending retry timers on logout/switch
  if (!userId) {
    activeRetryTimers.forEach((timer) => clearTimeout(timer));
    activeRetryTimers.clear();
  } else {
    activeRetryTimers.forEach((timer, key) => {
      if (key.startsWith(`${userId}:`)) {
        clearTimeout(timer);
        activeRetryTimers.delete(key);
      }
    });
  }

  if (typeof window === 'undefined') return;
  try {
    if (userId) {
      localStorage.removeItem(getDailyChallengeStorageKey(userId));
      localStorage.removeItem(getPendingQueueStorageKey(userId));
      const reviewPrefix = getReviewStoragePrefixForUser(userId);
      const userReviewKeys: string[] = [];
      for (let i = 0; i < localStorage.length; i++) {
        const k = localStorage.key(i);
        if (k && k.startsWith(reviewPrefix)) userReviewKeys.push(k);
      }
      userReviewKeys.forEach(k => localStorage.removeItem(k));
    } else {
      localStorage.removeItem(STORAGE_KEY_V2_LEGACY);
      localStorage.removeItem(OLD_STORAGE_KEY);
      localStorage.removeItem(`${STORAGE_KEY_V2_PREFIX}guest`);
      const keysToRemove: string[] = [];
      for (let i = 0; i < localStorage.length; i++) {
        const k = localStorage.key(i);
        if (
          k &&
          (k.startsWith(STORAGE_KEY_V2_PREFIX) ||
            k.startsWith(PENDING_QUEUE_PREFIX) ||
            k.startsWith(REVIEW_STORAGE_PREFIX))
        ) {
          keysToRemove.push(k);
        }
      }
      keysToRemove.forEach(k => localStorage.removeItem(k));
    }
  } catch (err) {
    console.warn('[Daily Challenge] Failed to clear local cache:', err);
  }
}

/**
 * Merges external cloud attempts with local user attempts, preserving all unique dates
 */
export function mergeDailyChallengeHistory(cloudAttempts: DailyChallengeAttempt[], userId?: string | null): DailyChallengeAttempt[] {
  const local = getDailyChallengeHistory(userId);
  const cloudList = Array.isArray(cloudAttempts) ? cloudAttempts : [];

  const sanitizedCloud = sanitizeDailyChallengeHistory(cloudList, userId);
  const combined = [...local, ...sanitizedCloud];
  const merged = deduplicateDailyChallengeHistory(combined);

  setDailyChallengeHistoryForUser(userId, merged);
  return merged;
}

/**
 * Checks if the user has completed today's daily challenge
 */
export function getTodayChallengeAttempt(userId?: string | null): DailyChallengeAttempt | null {
  const history = getDailyChallengeHistory(userId);
  const today = getTodayDateString();
  return history.find(a => a.date === today) || null;
}

/**
 * Returns true if today's challenge was already attempted
 */
export function hasCompletedTodayChallenge(userId?: string | null): boolean {
  return getTodayChallengeAttempt(userId) !== null;
}

/**
 * Persists a single attempt through the atomic canonical Firestore transaction with explicit outcome handling.
 * - Never claims success if the transaction fails or times out.
 * - Retains pending attempts in local durable storage and retries with bounded backoff.
 * - Reconciles cleanly with zero duplicate LP if another device or a prior timed-out write already committed.
 */
async function persistAttemptToCanonicalWithRetry(
  uid: string,
  attempt: DailyChallengeAttempt,
  retryIndex: number = 0,
  reviewRecord?: DailyChallengeReviewRecord | null
): Promise<DailyChallengeCommitResult> {
  const timerKey = `${uid}:${attempt.date}`;
  const existingTimer = activeRetryTimers.get(timerKey);
  if (existingTimer) {
    clearTimeout(existingTimer);
    activeRetryTimers.delete(timerKey);
  }

  const effectiveReview = reviewRecord ?? getLocalDailyChallengeReview(attempt.date, uid);
  const result = await commitDailyChallengeToFirestore(uid, attempt, effectiveReview);

  if (result.status === 'synced') {
    dequeuePendingAttempt(uid, attempt.date);

    // Replace local record with authoritative server record
    const localHistory = getDailyChallengeHistory(uid);
    const updated = deduplicateDailyChallengeHistory([
      ...localHistory.filter(a => a.date !== result.attempt.date),
      result.attempt,
    ]);
    setDailyChallengeHistoryForUser(uid, updated);

    if (typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent('daily-challenge-updated'));
      window.dispatchEvent(
        new CustomEvent('daily-challenge-synced', {
          detail: {
            attempt: result.attempt,
            lpAwarded: result.lpAwarded,
            authoritativeTotalLP: result.authoritativeTotalLP,
          },
        })
      );
    }

    console.log(
      `[Daily Challenge] Canonical cloud sync confirmed: date=${result.attempt.date}, lpAwarded=${result.lpAwarded}, score=${result.attempt.score}/${result.attempt.maxMarks}`
    );
    return result;
  }

  if (result.status === 'already_completed') {
    dequeuePendingAttempt(uid, attempt.date);

    // Reconcile local state to the server-authoritative attempt (never overwrite newer/first server record)
    const localHistory = getDailyChallengeHistory(uid);
    const reconciled = deduplicateDailyChallengeHistory([
      ...localHistory.filter(a => a.date !== result.attempt.date),
      result.attempt,
    ]);
    setDailyChallengeHistoryForUser(uid, reconciled);

    if (typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent('daily-challenge-updated'));
      window.dispatchEvent(
        new CustomEvent('daily-challenge-reconciled', {
          detail: {
            attempt: result.attempt,
            lpAwarded: 0,
            authoritativeTotalLP: result.authoritativeTotalLP,
          },
        })
      );
    }

    console.log(
      `[Daily Challenge] Reconciled with existing server completion (no duplicate LP): date=${result.attempt.date}`
    );
    return result;
  }

  // status === 'pending_retry': keep safely in pending queue and schedule bounded retry
  console.warn(
    `[Daily Challenge] Cloud sync pending retry (attempt ${retryIndex + 1}) for date=${attempt.date}: ${result.error || 'network/timeout'}`
  );

  if (retryIndex < RETRY_BACKOFF_DELAYS_MS.length && typeof window !== 'undefined') {
    const delayMs = RETRY_BACKOFF_DELAYS_MS[retryIndex];
    const timer = setTimeout(() => {
      activeRetryTimers.delete(timerKey);
      // Only retry if still signed in as the same UID
      if (auth.currentUser?.uid === uid) {
        persistAttemptToCanonicalWithRetry(uid, attempt, retryIndex + 1, effectiveReview).catch(() => {});
      }
    }, delayMs);
    activeRetryTimers.set(timerKey, timer);
  }

  return result;
}

/**
 * Flushes any pending locally-saved attempts whose earlier canonical Firestore write failed or timed out.
 * Idempotent and safe to run on startup, reconnect, or repeated syncs.
 */
export async function flushPendingDailyChallengeAttempts(uid?: string | null): Promise<number> {
  if (!uid || uid === 'default_user' || uid.startsWith('guest_')) return 0;
  const pending = getPendingDailyChallengeAttempts(uid);
  if (pending.length === 0) return 0;

  let flushedCount = 0;
  for (const att of pending) {
    const res = await persistAttemptToCanonicalWithRetry(uid, att, RETRY_BACKOFF_DELAYS_MS.length);
    if (res.status === 'synced' || res.status === 'already_completed') {
      flushedCount++;
    }
  }
  return flushedCount;
}

/**
 * Saves a completed daily challenge attempt locally, enqueues durable pending sync,
 * and atomically commits to canonical Firestore (`users/{uid}/dailyChallenges/{date}` + idempotent LP).
 * Only awards LP on the FIRST official attempt of the day (enforced both locally and transactionally in Firestore).
 */
export function saveDailyChallengeAttempt(
  attempt: DailyChallengeAttempt,
  player?: PlayerProfile,
  reviewRecord?: DailyChallengeReviewRecord | null
): { history: DailyChallengeAttempt[]; rankPointsGained: number } {
  const effectiveUid = auth.currentUser?.uid || (player?.id && !player.id.startsWith('guest_') ? player.id : null);
  const effectiveEmail = auth.currentUser?.email || player?.email;

  const existingHistory = getDailyChallengeHistory(effectiveUid);
  const existingTodayAttempt = existingHistory.find(a => a.date === attempt.date);

  // LP is awarded exactly once per day on the first official completion (exact existing formula: 25 + correctCount * 2)
  const isFirstAttemptToday = !existingTodayAttempt;
  const rankPointsGained = isFirstAttemptToday ? computeDailyChallengeLP(attempt.correctCount) : 0;

  const finalizedReview: DailyChallengeReviewRecord | null =
    isFirstAttemptToday && reviewRecord && reviewRecord.date === attempt.date && reviewRecord.questions.length > 0
      ? {
          ...reviewRecord,
          uid: effectiveUid || 'guest',
          rankPointsAwarded: rankPointsGained,
        }
      : null;

  const normalized = normalizeDailyChallengeAttempt({
    ...attempt,
    rankPointsAwarded: isFirstAttemptToday ? rankPointsGained : (existingTodayAttempt?.rankPointsAwarded || 0),
    hasQuestionReview: finalizedReview ? true : existingTodayAttempt?.hasQuestionReview,
    userId: effectiveUid || undefined,
    userEmail: effectiveEmail || undefined,
  });

  const finalizedAttempt: DailyChallengeAttempt = normalized || {
    ...attempt,
    rankPointsAwarded: isFirstAttemptToday ? rankPointsGained : (existingTodayAttempt?.rankPointsAwarded || 0),
    hasQuestionReview: finalizedReview ? true : existingTodayAttempt?.hasQuestionReview,
    userId: effectiveUid || undefined,
    userEmail: effectiveEmail || undefined,
  };

  // Preserve all existing dates while recording today's attempt
  const filteredHistory = existingHistory.filter(a => a.date !== attempt.date);
  const updatedHistory = deduplicateDailyChallengeHistory([...filteredHistory, finalizedAttempt]);

  // 1. User-scoped Local Storage persistence (summary + immutable review snapshot)
  setDailyChallengeHistoryForUser(effectiveUid, updatedHistory);
  if (finalizedReview) {
    saveLocalDailyChallengeReview(finalizedReview, effectiveUid);
  }

  // 2. Durable pending queue + Atomic Canonical Firestore Transaction (idempotent LP + cross-device safe)
  if (effectiveUid) {
    enqueuePendingAttempt(effectiveUid, finalizedAttempt);
    persistAttemptToCanonicalWithRetry(effectiveUid, finalizedAttempt, 0, finalizedReview).catch(err => {
      console.warn('[Daily Challenge] Canonical commit error (retained in pending queue):', err);
    });
  }

  // 3. Sync with Backend Server API (asynchronous fallback)
  const userId = effectiveUid || 'guest_user';
  try {
    fetch('/api/daily-challenge/attempt', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ userId, attempt: finalizedAttempt }),
    }).catch(err => {
      console.warn('[Daily Challenge] Backend sync notice:', err);
    });
  } catch {
    // ignore fetch error in offline modes
  }

  // 4. Notify UI components immediately (server reconciliation will correct if concurrent completion occurred)
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent('daily-challenge-updated'));
    if (rankPointsGained > 0) {
      window.dispatchEvent(
        new CustomEvent('daily-challenge-completed', {
          detail: { attempt: finalizedAttempt, rankPointsGained },
        })
      );
    }
  }

  console.log(
    `[Daily Challenge] Recorded locally (pending cloud confirmation): date=${finalizedAttempt.date}, expectedLP=${rankPointsGained}, score=${finalizedAttempt.score}/${finalizedAttempt.maxMarks}`
  );

  return { history: updatedHistory, rankPointsGained };
}

/**
 * Synchronizes Daily Challenge history with canonical Firestore using the shared 30-day bounded
 * deduplicated coordinator:
 * 1. Flushes any pending retries from prior failed/timed-out completions.
 * 2. Reuses startup TTL cache / in-flight promise (eliminating duplicate startup reads).
 * 3. Surgically backfills ONLY dates missing from canonical `users/{uid}/dailyChallenges`.
 */
export async function syncDailyChallengeWithBackend(
  userId?: string | null,
  userEmail?: string | null
): Promise<DailyChallengeAttempt[]> {
  const effectiveUid = auth.currentUser?.uid || (userId && userId !== 'default_user' && !userId.startsWith('guest_') ? userId : null);
  const effectiveEmail = userEmail || auth.currentUser?.email;

  const localBefore = getDailyChallengeHistory(effectiveUid);

  // 1. First priority: Canonical Firestore Cloud Sync (30-day bounded, cached & deduplicated)
  if (effectiveUid) {
    try {
      // Flush any locally queued attempts from prior failed/timed-out writes first
      await flushPendingDailyChallengeAttempts(effectiveUid);

      const windowRes = await fetchDailyChallengeWindowFromFirestore(effectiveUid);
      const cleanCloud = sanitizeDailyChallengeHistory(windowRes.attempts, effectiveUid, effectiveEmail);

      // Merge cloud attempts with local attempts so neither is lost
      const merged = mergeDailyChallengeHistory(cleanCloud, effectiveUid);

      const todayStr = getTodayDateString();
      const todayAttempt = merged.find(a => a.date === todayStr);
      console.log(
        `[Sync] Daily Challenge synced (${windowRes.fromCache ? 'cache' : 'canonical-30d'}): date=${todayStr}, completed=${!!todayAttempt}, score=${todayAttempt?.score ?? 0}`
      );

      // Surgical backfill: identify dates missing specifically from canonical subcollection
      // (both from local-only 30-day records AND from controlled one-time legacy recovery)
      const { startDate, endDate } = getLast30DaysRange(todayStr);
      const localWindowMissing = merged.filter(
        a => a.date >= startDate && a.date <= endDate && !windowRes.canonicalDates.has(a.date)
      );
      const missingForCanonical = deduplicateDailyChallengeHistory([
        ...windowRes.missingFromCanonical,
        ...localWindowMissing,
      ]);

      if (missingForCanonical.length > 0) {
        backfillDailyChallengesToCanonicalFirestore(effectiveUid, missingForCanonical, {
          knownCanonicalDates: windowRes.canonicalDates,
          markLegacyRecoveryWhenComplete: windowRes.legacyScanExecuted,
        }).catch(() => {});
      }

      return merged;
    } catch (err) {
      console.warn('[Daily Challenge] Firestore sync notice:', err);
    }
  }

  // 2. Secondary fallback: Node backend API (only when user has active ID)
  if (effectiveUid) {
    try {
      const res = await fetch(`/api/daily-challenge/history?userId=${encodeURIComponent(effectiveUid)}`);
      if (res.ok) {
        const data = await res.json();
        if (data && data.success && Array.isArray(data.history)) {
          const cleanBackend = sanitizeDailyChallengeHistory(data.history, effectiveUid, effectiveEmail);
          const merged = mergeDailyChallengeHistory(cleanBackend, effectiveUid);
          return merged;
        }
      }
    } catch (err) {
      console.warn('[Daily Challenge] Backend fetch notice:', err);
    }
  }

  return localBefore;
}

/**
 * Lazy-loads immutable question-level solution review for a single completed Daily Challenge date.
 * Security & Integrity Guarantees:
 * - Never exposes solutions for uncompleted challenges (verifies attempt completion locally and in Firestore rules).
 * - Never regenerates historical questions from today's question bank or fabricates missing records.
 * - Returns status 'unavailable' cleanly for older aggregate-only attempts that predate question-level logging.
 */
export async function loadDailyChallengeReview(
  date: string,
  completedAttempt: DailyChallengeAttempt | null | undefined,
  userId?: string | null,
  opts?: { forceRefresh?: boolean }
): Promise<DailyChallengeReviewFetchResult> {
  if (!isValidChallengeDateString(date)) {
    return { status: 'unavailable', review: null };
  }

  // Gate 1: Must correspond to an officially completed attempt for this date
  if (!completedAttempt || completedAttempt.date !== date) {
    return {
      status: 'denied',
      review: null,
      error: 'Complete this Daily Challenge first to unlock detailed solution review.',
    };
  }

  const effectiveUid =
    auth.currentUser?.uid ||
    (userId && userId !== 'default_user' && !userId.startsWith('guest_') ? userId : null);

  // Gate 2: Check user-isolated local review cache first (instant & offline-safe)
  const localReview = getLocalDailyChallengeReview(date, effectiveUid);
  if (localReview && !opts?.forceRefresh) {
    return { status: 'found', review: localReview };
  }

  // Gate 3: Lazy-load authoritative immutable review document from Firestore for signed-in users
  if (effectiveUid && auth.currentUser?.uid === effectiveUid) {
    const cloudRes = await fetchDailyChallengeReviewFromFirestore(effectiveUid, date, opts);
    if (cloudRes.status === 'found' && cloudRes.review) {
      saveLocalDailyChallengeReview(cloudRes.review, effectiveUid);
      return cloudRes;
    }
    // If offline/error but we have a valid local copy, serve local copy cleanly
    if (localReview) {
      return { status: 'found', review: localReview };
    }
    return cloudRes;
  }

  if (localReview) {
    return { status: 'found', review: localReview };
  }

  return { status: 'unavailable', review: null };
}

/**
 * Returns remaining time until midnight in India Standard Time (Asia/Kolkata)
 */
export function getTimeUntilNextReset(): { hours: number; minutes: number; seconds: number; formatted: string } {
  try {
    const now = new Date();
    const formatter = new Intl.DateTimeFormat('en-US', {
      timeZone: 'Asia/Kolkata',
      hour: 'numeric',
      minute: 'numeric',
      second: 'numeric',
      hour12: false,
    });
    const parts = formatter.formatToParts(now);
    let h = 0, m = 0, s = 0;
    for (const p of parts) {
      if (p.type === 'hour') h = parseInt(p.value, 10) % 24;
      if (p.type === 'minute') m = parseInt(p.value, 10);
      if (p.type === 'second') s = parseInt(p.value, 10);
    }
    const currentSecondsInDay = h * 3600 + m * 60 + s;
    const remainingSeconds = Math.max(0, 86400 - currentSecondsInDay);
    const hours = Math.floor(remainingSeconds / 3600);
    const minutes = Math.floor((remainingSeconds % 3600) / 60);
    const seconds = remainingSeconds % 60;
    const formatted = `${hours}h ${minutes}m ${seconds}s`;
    return { hours, minutes, seconds, formatted };
  } catch {
    const now = new Date();
    const midnight = new Date(now);
    midnight.setHours(24, 0, 0, 0);
    const diffMs = Math.max(0, midnight.getTime() - now.getTime());
    const hours = Math.floor(diffMs / (1000 * 60 * 60));
    const minutes = Math.floor((diffMs % (1000 * 60 * 60)) / (1000 * 60));
    const seconds = Math.floor((diffMs % (1000 * 60)) / 1000);
    const formatted = `${hours}h ${minutes}m ${seconds}s`;
    return { hours, minutes, seconds, formatted };
  }
}
