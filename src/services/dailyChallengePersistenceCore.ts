import {
  DailyChallengeAttempt,
  deduplicateDailyChallengeHistory,
  extractDailyChallengesFromRootDoc,
  getLast30DaysRange,
  getTodayDateString,
  normalizeDailyChallengeAttempt,
} from '../utils/dailyChallengeHistoryUtils';
import {
  buildDailyChallengeId,
  buildDailyChallengeReviewFirestorePayload,
  buildDailyChallengeReviewId,
  DailyChallengeReviewRecord,
} from '../utils/dailyChallengeReviewUtils';

export const DAILY_CHALLENGE_SCHEMA_VERSION = 2;
export const DEFAULT_READ_CACHE_TTL_MS = 60_000;
export const DEFAULT_BACKFILL_BATCH_LIMIT = 15;

export interface DailyChallengeFetchResult {
  /** Deduplicated attempts within the rolling 30 IST calendar days (plus any recovered dates). */
  attempts: DailyChallengeAttempt[];
  /** Exact YYYY-MM-DD document IDs verified present in canonical `users/{uid}/dailyChallenges`. */
  canonicalDates: Set<string>;
  /** Attempts found in legacy locations (root doc or `daily_challenges`) that are NOT yet in canonical subcollection. */
  missingFromCanonical: DailyChallengeAttempt[];
  /** Whether a controlled one-time legacy subcollection scan was executed during this fetch. */
  legacyScanExecuted: boolean;
  /** Whether this result was served from in-memory TTL cache. */
  fromCache: boolean;
}

export interface DailyChallengeCommitResult {
  status: 'synced' | 'already_completed' | 'pending_retry';
  attempt: DailyChallengeAttempt;
  lpAwarded: number;
  authoritativeTotalLP?: number;
  error?: string;
}

export interface DailyChallengeBackfillResult {
  attempted: number;
  written: number;
  skippedExisting: number;
  failedDates: string[];
  remainingCount: number;
  completed: boolean;
}

export interface DailyChallengeTransactionContext {
  getCanonicalDay(uid: string, date: string): Promise<Record<string, any> | null>;
  getUserRoot(uid: string): Promise<Record<string, any> | null>;
  setCanonicalDay(uid: string, date: string, payload: Record<string, any>): void;
  setReviewDoc?(reviewId: string, payload: Record<string, any>): void;
  mergeUserRoot(uid: string, payload: Record<string, any>): void;
}

/**
 * Minimal storage adapter implemented by Firebase Firestore in production
 * and by an in-memory transactional simulator in automated tests.
 */
export interface DailyChallengeStoreAdapter {
  queryCanonicalRange(
    uid: string,
    startDate: string,
    endDate: string,
    maxDocs: number
  ): Promise<Array<{ id: string; data: Record<string, any> }>>;
  getCanonicalDayDoc(uid: string, date: string): Promise<Record<string, any> | null>;
  queryLegacySubcollection(
    uid: string,
    maxDocs: number
  ): Promise<Array<{ id: string; data: Record<string, any> }>>;
  getUserRootDoc(uid: string): Promise<Record<string, any> | null>;
  runTransaction<T>(fn: (tx: DailyChallengeTransactionContext) => Promise<T>): Promise<T>;
  isQuotaExhausted?: () => boolean;
  sanitizePayload?: <T>(value: T) => T;
  getCurrentEmail?: () => string | null;
  now?: () => number;
}

export interface DailyChallengeCoordinatorOptions {
  readCacheTtlMs?: number;
  backfillBatchLimit?: number;
  isLegacyRecoveryDone?: (uid: string) => boolean;
  markLegacyRecoveryDone?: (uid: string) => void;
}

interface ReadCacheEntry {
  fetchedAt: number;
  todayStr: string;
  result: DailyChallengeFetchResult;
}

/**
 * Pure helper computing the exact existing Daily Challenge LP formula:
 * 25 base LP + 2 LP per correct answer.
 */
export function computeDailyChallengeLP(correctCount: number): number {
  const safeCorrect = Math.max(0, Math.min(20, Math.round(correctCount || 0)));
  return 25 + safeCorrect * 2;
}

/**
 * Builds a canonical Firestore document payload for `users/{uid}/dailyChallenges/{YYYY-MM-DD}`.
 */
export function buildCanonicalDayPayload(
  uid: string,
  attempt: DailyChallengeAttempt,
  options: {
    lpAwarded: boolean;
    rankPointsAwarded: number;
    userEmail?: string | null;
    nowMs: number;
    hasQuestionReview?: boolean;
  }
): Record<string, any> {
  const totalQuestions = attempt.totalQuestions ?? 20;
  const answeredCount = attempt.answeredCount ?? totalQuestions;
  const unansweredCount = Math.max(0, totalQuestions - answeredCount);
  const hasReview = options.hasQuestionReview ?? attempt.hasQuestionReview;

  return {
    completed: true,
    challengeId: attempt.challengeId || buildDailyChallengeId(attempt.date),
    date: attempt.date,
    timestamp: attempt.timestamp || options.nowMs,
    totalQuestions,
    answeredCount,
    correctCount: attempt.correctCount ?? attempt.score ?? 0,
    wrongCount: attempt.wrongCount ?? 0,
    unansweredCount,
    score: attempt.score ?? 0,
    maxMarks: attempt.maxMarks ?? totalQuestions,
    percentage: attempt.percentage ?? 0,
    timeTakenSeconds: attempt.timeTakenSeconds ?? 0,
    rankPointsAwarded: options.rankPointsAwarded,
    lpAwarded: options.lpAwarded,
    schemaVersion: DAILY_CHALLENGE_SCHEMA_VERSION,
    uid,
    userId: uid,
    userEmail: attempt.userEmail || options.userEmail || null,
    updatedAt: options.nowMs,
    ...(typeof hasReview === 'boolean' ? { hasQuestionReview: hasReview } : {}),
    ...(attempt.categoryBreakdown ? { categoryBreakdown: attempt.categoryBreakdown } : {}),
  };
}

/**
 * Builds a bounded root compatibility `dailyChallengeHistory` array for older published Android builds.
 * CRITICAL SAFETY INVARIANT:
 * - Always retains all attempts within the rolling 30 IST calendar days.
 * - NEVER drops an attempt older than 30 days unless its date is explicitly confirmed present
 *   in `confirmedCanonicalDates` (guaranteeing the only copy of a historical record is never truncated).
 */
export function buildSafeRootCompatibilityHistory(
  existingRootAttempts: DailyChallengeAttempt[],
  newAttempt: DailyChallengeAttempt,
  confirmedCanonicalDates: Set<string>,
  todayStr: string
): DailyChallengeAttempt[] {
  const merged = deduplicateDailyChallengeHistory([...existingRootAttempts, newAttempt]);
  const { startDate } = getLast30DaysRange(todayStr);

  return merged.filter((att) => {
    if (att.date >= startDate) return true;
    // Retain older attempts on root doc if not yet verified in canonical subcollection
    return !confirmedCanonicalDates.has(att.date);
  });
}

/**
 * Coordinates canonical Daily Challenge reads, in-flight request deduplication,
 * TTL caching, surgical idempotent backfill, and atomic transactional completions.
 */
export function createDailyChallengeCoordinator(
  adapter: DailyChallengeStoreAdapter,
  options: DailyChallengeCoordinatorOptions = {}
) {
  const readCacheTtlMs = options.readCacheTtlMs ?? DEFAULT_READ_CACHE_TTL_MS;
  const backfillBatchLimit = options.backfillBatchLimit ?? DEFAULT_BACKFILL_BATCH_LIMIT;
  const now = () => (adapter.now ? adapter.now() : Date.now());
  const sanitize = <T>(val: T): T => (adapter.sanitizePayload ? adapter.sanitizePayload(val) : val);

  const inFlightFetchMap = new Map<string, Promise<DailyChallengeFetchResult>>();
  const inFlightBackfillMap = new Map<string, Promise<DailyChallengeBackfillResult>>();
  const readCacheMap = new Map<string, ReadCacheEntry>();
  const knownCanonicalDatesMap = new Map<string, Set<string>>();
  const knownHistoryMap = new Map<string, DailyChallengeAttempt[]>();

  const getCanonicalDateSet = (uid: string): Set<string> => {
    let set = knownCanonicalDatesMap.get(uid);
    if (!set) {
      set = new Set<string>();
      knownCanonicalDatesMap.set(uid, set);
    }
    return set;
  };

  const invalidateCache = (uid?: string) => {
    if (uid) {
      readCacheMap.delete(uid);
    } else {
      readCacheMap.clear();
    }
  };

  const clearUserState = (uid?: string) => {
    if (uid) {
      readCacheMap.delete(uid);
      inFlightFetchMap.delete(uid);
      inFlightBackfillMap.delete(uid);
      knownCanonicalDatesMap.delete(uid);
      knownHistoryMap.delete(uid);
    } else {
      readCacheMap.clear();
      inFlightFetchMap.clear();
      inFlightBackfillMap.clear();
      knownCanonicalDatesMap.clear();
      knownHistoryMap.clear();
    }
  };

  const getKnownHistory = (uid: string): DailyChallengeAttempt[] => {
    return knownHistoryMap.get(uid) || [];
  };

  const recordKnownHistory = (uid: string, attempts: DailyChallengeAttempt[]) => {
    if (!uid || !Array.isArray(attempts) || attempts.length === 0) return;
    const prev = knownHistoryMap.get(uid) || [];
    const merged = deduplicateDailyChallengeHistory([...prev, ...attempts]);
    knownHistoryMap.set(uid, merged);
  };

  /**
   * Shared, deduplicated, 30-day date-bounded retrieval for both startup (`fetchUserDataWithStatus`)
   * and dashboard (`DailyChallengeCard` / `syncDailyChallengeWithBackend`).
   */
  async function fetchWindowHistory(
    uid: string,
    fetchOpts: {
      todayStr?: string;
      existingRootData?: Record<string, any> | null;
      forceRefresh?: boolean;
      includeLegacyRecovery?: boolean;
    } = {}
  ): Promise<DailyChallengeFetchResult> {
    const emptyResult: DailyChallengeFetchResult = {
      attempts: [],
      canonicalDates: new Set<string>(),
      missingFromCanonical: [],
      legacyScanExecuted: false,
      fromCache: false,
    };

    if (!uid || uid === 'default_user' || uid.startsWith('guest_')) {
      return emptyResult;
    }

    const todayStr = fetchOpts.todayStr || getTodayDateString(new Date(now()));

    // 1. Return valid TTL cache if not forced
    if (!fetchOpts.forceRefresh) {
      const cached = readCacheMap.get(uid);
      if (
        cached &&
        cached.todayStr === todayStr &&
        now() - cached.fetchedAt < readCacheTtlMs
      ) {
        return {
          ...cached.result,
          canonicalDates: new Set(cached.result.canonicalDates),
          fromCache: true,
        };
      }
    }

    // 2. Deduplicate simultaneous in-flight requests for the same UID
    const existingPromise = inFlightFetchMap.get(uid);
    if (existingPromise) {
      return existingPromise;
    }

    const runFetch = async (): Promise<DailyChallengeFetchResult> => {
      const { startDate, endDate } = getLast30DaysRange(todayStr);
      const canonicalDateSet = getCanonicalDateSet(uid);
      const canonicalAttempts: DailyChallengeAttempt[] = [];
      const legacyCandidates: DailyChallengeAttempt[] = [];
      let legacyScanExecuted = false;

      // A. Primary bounded 30-day query on canonical `users/{uid}/dailyChallenges`
      const canonicalDocs = await adapter.queryCanonicalRange(uid, startDate, endDate, 31);
      for (const docItem of canonicalDocs) {
        const normalized = normalizeDailyChallengeAttempt({
          ...docItem.data,
          date: docItem.data?.date || docItem.id,
        });
        if (normalized && normalized.date) {
          canonicalDateSet.add(normalized.date);
          canonicalAttempts.push(normalized);
        }
      }

      // B. Extract legacy records from already-fetched root doc (0 extra reads if provided!)
      const shouldRunLegacyRecovery =
        fetchOpts.includeLegacyRecovery !== false &&
        !(options.isLegacyRecoveryDone ? options.isLegacyRecoveryDone(uid) : false);

      let rootData = fetchOpts.existingRootData;
      if (rootData === undefined && shouldRunLegacyRecovery) {
        rootData = await adapter.getUserRootDoc(uid);
      }

      if (rootData && typeof rootData === 'object') {
        const rootExtracted = extractDailyChallengesFromRootDoc(rootData);
        legacyCandidates.push(...rootExtracted);
      }

      // C. Controlled one-time legacy scan of `users/{uid}/daily_challenges` (never repeated on every open once done)
      if (shouldRunLegacyRecovery) {
        legacyScanExecuted = true;
        const legacyDocs = await adapter.queryLegacySubcollection(uid, 100);
        for (const docItem of legacyDocs) {
          const normalized = normalizeDailyChallengeAttempt({
            ...docItem.data,
            date: docItem.data?.date || docItem.id,
          });
          if (normalized && normalized.date) {
            legacyCandidates.push(normalized);
          }
        }
      }

      const deduplicatedLegacy = deduplicateDailyChallengeHistory(legacyCandidates);

      // Identify dates present in legacy sources that are NOT verified in canonical subcollection
      // Note: for dates outside the 30-day query window, verify existence before assuming missing during backfill
      const missingFromCanonical = deduplicatedLegacy.filter(
        (att) => !canonicalDateSet.has(att.date)
      );

      // Combine canonical + legacy within the 30-day window (plus preserve any older recovered attempts for backfill)
      const allKnown = deduplicateDailyChallengeHistory([
        ...canonicalAttempts,
        ...deduplicatedLegacy,
      ]);
      recordKnownHistory(uid, allKnown);

      const windowAttempts = allKnown.filter(
        (att) => att.date >= startDate && att.date <= endDate
      );

      // If controlled legacy scan ran and there are zero missing records to backfill, mark recovery done!
      if (legacyScanExecuted && missingFromCanonical.length === 0 && options.markLegacyRecoveryDone) {
        options.markLegacyRecoveryDone(uid);
      }

      const result: DailyChallengeFetchResult = {
        attempts: windowAttempts,
        canonicalDates: new Set(canonicalDateSet),
        missingFromCanonical,
        legacyScanExecuted,
        fromCache: false,
      };

      readCacheMap.set(uid, {
        fetchedAt: now(),
        todayStr,
        result,
      });

      return result;
    };

    const promise = runFetch().finally(() => {
      if (inFlightFetchMap.get(uid) === promise) {
        inFlightFetchMap.delete(uid);
      }
    });

    inFlightFetchMap.set(uid, promise);
    return promise;
  }

  /**
   * Surgical, idempotent, resumable backfill into canonical `users/{uid}/dailyChallenges/{YYYY-MM-DD}`.
   * - Writes ONLY dates missing from the canonical subcollection.
   * - Checks existence inside a transaction per missing document so an existing canonical record
   *   (including dates outside the 30-day read window or written by another device) is NEVER overwritten.
   * - Never rewrites unchanged historical attempts.
   * - Marks legacy recovery complete ONLY when zero dates remain unbackfilled and zero writes failed.
   */
  async function backfillMissingCanonicalRecords(
    uid: string,
    candidateAttempts: DailyChallengeAttempt[],
    opts: {
      knownCanonicalDates?: Set<string>;
      maxBatch?: number;
      markLegacyRecoveryWhenComplete?: boolean;
    } = {}
  ): Promise<DailyChallengeBackfillResult> {
    if (!uid || uid === 'default_user' || uid.startsWith('guest_')) {
      return {
        attempted: 0,
        written: 0,
        skippedExisting: 0,
        failedDates: [],
        remainingCount: 0,
        completed: true,
      };
    }

    if (adapter.isQuotaExhausted && adapter.isQuotaExhausted()) {
      return {
        attempted: 0,
        written: 0,
        skippedExisting: 0,
        failedDates: candidateAttempts.map((a) => a.date),
        remainingCount: candidateAttempts.length,
        completed: false,
      };
    }

    const canonicalDateSet = getCanonicalDateSet(uid);
    if (opts.knownCanonicalDates) {
      opts.knownCanonicalDates.forEach((d) => canonicalDateSet.add(d));
    }

    const dedupedCandidates = deduplicateDailyChallengeHistory(candidateAttempts);
    const missingAll = dedupedCandidates.filter((att) => !canonicalDateSet.has(att.date));

    if (missingAll.length === 0) {
      if (opts.markLegacyRecoveryWhenComplete && options.markLegacyRecoveryDone) {
        options.markLegacyRecoveryDone(uid);
      }
      return {
        attempted: 0,
        written: 0,
        skippedExisting: 0,
        failedDates: [],
        remainingCount: 0,
        completed: true,
      };
    }

    const existingBackfill = inFlightBackfillMap.get(uid);
    if (existingBackfill) {
      return existingBackfill;
    }

    const runBackfill = async (): Promise<DailyChallengeBackfillResult> => {
      const batchLimit = Math.max(1, opts.maxBatch ?? backfillBatchLimit);
      // Prioritize newest missing dates first so the 30-day report stabilizes immediately
      const prioritized = [...missingAll].sort((a, b) => b.date.localeCompare(a.date));
      const batch = prioritized.slice(0, batchLimit);
      const remainingAfterBatch = Math.max(0, prioritized.length - batch.length);

      let written = 0;
      let skippedExisting = 0;
      const failedDates: string[] = [];

      for (const att of batch) {
        try {
          const outcome = await adapter.runTransaction(async (tx) => {
            const existing = await tx.getCanonicalDay(uid, att.date);
            if (existing) {
              return 'exists' as const;
            }
            const payload = sanitize(
              buildCanonicalDayPayload(uid, att, {
                lpAwarded: (att.rankPointsAwarded || 0) > 0,
                rankPointsAwarded: att.rankPointsAwarded || 0,
                userEmail: att.userEmail || adapter.getCurrentEmail?.() || null,
                nowMs: now(),
              })
            );
            tx.setCanonicalDay(uid, att.date, payload);
            return 'written' as const;
          });

          canonicalDateSet.add(att.date);
          if (outcome === 'written') {
            written++;
          } else {
            skippedExisting++;
          }
        } catch (err) {
          console.warn(`[Daily Challenge Backfill] Failed for ${uid}/${att.date}:`, err);
          failedDates.push(att.date);
        }
      }

      const completed = failedDates.length === 0 && remainingAfterBatch === 0;
      if (completed && opts.markLegacyRecoveryWhenComplete && options.markLegacyRecoveryDone) {
        options.markLegacyRecoveryDone(uid);
      }

      if (written > 0) {
        invalidateCache(uid);
      }

      return {
        attempted: batch.length,
        written,
        skippedExisting,
        failedDates,
        remainingCount: remainingAfterBatch + failedDates.length,
        completed,
      };
    };

    const backfillPromise = runBackfill().finally(() => {
      if (inFlightBackfillMap.get(uid) === backfillPromise) {
        inFlightBackfillMap.delete(uid);
      }
    });
    inFlightBackfillMap.set(uid, backfillPromise);
    return backfillPromise;
  }

  /**
   * Atomically commits a completed Daily Challenge attempt using a single Firestore transaction:
   * 1. Reads canonical `users/{uid}/dailyChallenges/{date}` and root `users/{uid}`.
   * 2. Enforces single official completion + single LP award per calendar date across devices & retries.
   * 3. Writes canonical day doc + atomically increments `player.rankPoints` + updates bounded root
   *    compatibility `dailyChallengeHistory` (preserving compatibility with published Android builds
   *    without duplicating `dailyChallenges` map or writing `daily_challenges`, and never truncating
   *    any un-migrated historical attempt).
   * 4. Returns explicit outcome (`synced` | `already_completed` | `pending_retry`) — never swallows failures.
   */
  async function commitDailyChallengeAttempt(
    uid: string,
    rawAttempt: DailyChallengeAttempt,
    commitOpts: { todayStr?: string; reviewRecord?: DailyChallengeReviewRecord | null } = {}
  ): Promise<DailyChallengeCommitResult> {
    const normalized = normalizeDailyChallengeAttempt(rawAttempt);
    if (!normalized) {
      return {
        status: 'pending_retry',
        attempt: rawAttempt,
        lpAwarded: 0,
        error: 'Invalid Daily Challenge attempt payload',
      };
    }

    if (!uid || uid === 'default_user' || uid.startsWith('guest_')) {
      return {
        status: 'pending_retry',
        attempt: normalized,
        lpAwarded: 0,
        error: 'User not authenticated',
      };
    }

    if (adapter.isQuotaExhausted && adapter.isQuotaExhausted()) {
      return {
        status: 'pending_retry',
        attempt: normalized,
        lpAwarded: 0,
        error: 'Firestore quota exhausted',
      };
    }

    const todayStr = commitOpts.todayStr || getTodayDateString(new Date(now()));
    const canonicalDateSet = getCanonicalDateSet(uid);

    try {
      const txResult = await adapter.runTransaction(async (tx) => {
        const [existingDayDoc, userRootDoc] = await Promise.all([
          tx.getCanonicalDay(uid, normalized.date),
          tx.getUserRoot(uid),
        ]);

        const currentLP =
          typeof userRootDoc?.player?.rankPoints === 'number' && isFinite(userRootDoc.player.rankPoints)
            ? userRootDoc.player.rankPoints
            : typeof userRootDoc?.rankPoints === 'number' && isFinite(userRootDoc.rankPoints)
            ? userRootDoc.rankPoints
            : 0;

        // Case 1: Canonical document already exists -> idempotent guard (concurrent device or post-timeout retry)
        if (existingDayDoc) {
          const serverAttempt =
            normalizeDailyChallengeAttempt({
              ...existingDayDoc,
              date: existingDayDoc.date || normalized.date,
            }) || normalized;

          return {
            status: 'already_completed' as const,
            attempt: serverAttempt,
            lpAwarded: 0,
            authoritativeTotalLP: currentLP,
          };
        }

        // Check if an older Android client already recorded this date on the root document
        const existingRootAttempts = extractDailyChallengesFromRootDoc(userRootDoc);
        const existingRootSameDay = existingRootAttempts.find((a) => a.date === normalized.date);

        const nowMs = now();

        if (existingRootSameDay) {
          // Promote existing root record to canonical subcollection without awarding duplicate LP
          const promotedPayload = sanitize(
            buildCanonicalDayPayload(uid, existingRootSameDay, {
              lpAwarded: true,
              rankPointsAwarded:
                existingRootSameDay.rankPointsAwarded ||
                computeDailyChallengeLP(existingRootSameDay.correctCount),
              userEmail: existingRootSameDay.userEmail || adapter.getCurrentEmail?.() || null,
              nowMs,
            })
          );
          tx.setCanonicalDay(uid, normalized.date, promotedPayload);

          const promotedAttempt =
            normalizeDailyChallengeAttempt(promotedPayload) || existingRootSameDay;

          return {
            status: 'already_completed' as const,
            attempt: promotedAttempt,
            lpAwarded: 0,
            authoritativeTotalLP: currentLP,
          };
        }

        // Case 2: First authoritative completion for this calendar date
        const lpToAward = computeDailyChallengeLP(normalized.correctCount);
        const newTotalLP = Math.max(0, currentLP + lpToAward);

        const validReviewRecord =
          commitOpts.reviewRecord &&
          commitOpts.reviewRecord.date === normalized.date &&
          Array.isArray(commitOpts.reviewRecord.questions) &&
          commitOpts.reviewRecord.questions.length > 0
            ? commitOpts.reviewRecord
            : null;

        const canonicalPayload = sanitize(
          buildCanonicalDayPayload(uid, normalized, {
            lpAwarded: true,
            rankPointsAwarded: lpToAward,
            userEmail: normalized.userEmail || adapter.getCurrentEmail?.() || null,
            nowMs,
            hasQuestionReview: Boolean(validReviewRecord),
          })
        );

        const finalizedAttempt =
          normalizeDailyChallengeAttempt(canonicalPayload) || {
            ...normalized,
            rankPointsAwarded: lpToAward,
            hasQuestionReview: Boolean(validReviewRecord),
          };

        // Track current date as confirmed canonical for root compatibility bounding
        const confirmedForBounding = new Set(canonicalDateSet);
        confirmedForBounding.add(finalizedAttempt.date);

        const nextRootHistory = sanitize(
          buildSafeRootCompatibilityHistory(
            existingRootAttempts,
            finalizedAttempt,
            confirmedForBounding,
            todayStr
          )
        );

        // Atomic transaction writes:
        // 1. Canonical daily document: users/{uid}/dailyChallenges/{YYYY-MM-DD}
        tx.setCanonicalDay(uid, finalizedAttempt.date, canonicalPayload);

        // 2. Immutable solution review document: daily_challenge_reviews/{uid}_{YYYY-MM-DD}
        //    Written ONLY atomically on first official completion so users cannot tamper or preview solutions.
        if (validReviewRecord && tx.setReviewDoc) {
          const reviewId = buildDailyChallengeReviewId(uid, finalizedAttempt.date);
          const reviewPayload = sanitize(
            buildDailyChallengeReviewFirestorePayload(uid, validReviewRecord, lpToAward, nowMs)
          );
          tx.setReviewDoc(reviewId, reviewPayload);
        }

        // 2. Root user document: atomic LP increment + bounded compatibility dailyChallengeHistory
        //    (does NOT write redundant `dailyChallenges` map or legacy `daily_challenges` subcollection)
        tx.mergeUserRoot(
          uid,
          sanitize({
            player: {
              rankPoints: newTotalLP,
            },
            dailyChallengeHistory: nextRootHistory,
            updatedAt: nowMs,
          })
        );

        return {
          status: 'synced' as const,
          attempt: finalizedAttempt,
          lpAwarded: lpToAward,
          authoritativeTotalLP: newTotalLP,
        };
      });

      canonicalDateSet.add(txResult.attempt.date);
      recordKnownHistory(uid, [txResult.attempt]);
      invalidateCache(uid);

      return txResult;
    } catch (err: any) {
      const errorMessage = err?.message || String(err || 'Transaction failed');
      console.warn(
        `[Daily Challenge Persistence] Canonical commit failed for ${uid}/${normalized.date}:`,
        errorMessage
      );
      return {
        status: 'pending_retry',
        attempt: normalized,
        lpAwarded: 0,
        error: errorMessage,
      };
    }
  }

  return {
    fetchWindowHistory,
    backfillMissingCanonicalRecords,
    commitDailyChallengeAttempt,
    invalidateCache,
    clearUserState,
    getKnownHistory,
    recordKnownHistory,
    getKnownCanonicalDates: (uid: string) => new Set(getCanonicalDateSet(uid)),
  };
}
