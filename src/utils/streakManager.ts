import { DailyStreakState } from '../types';

const STORAGE_KEY_STREAK_PREFIX = 'vocabclash_streak_state_v3_';
const STORAGE_KEY_STREAK_BONUS_PREFIX = 'vocabclash_streak_bonus_date_v3_';
export const LEGACY_STORAGE_KEY_STREAK = 'vocabclash_daily_streak_v2';
export const STORAGE_KEY_STREAK_BONUS_CLAIMED_DATE = 'vocabclash_streak_daily_bonus_claimed_date';

const DATE_KEY_REGEX = /^\d{4}-\d{2}-\d{2}$/;
const MAX_STORED_HISTORY_DAYS = 400;

// Active in-memory UID tracker for currently authenticated session
let activeStreakUid: string | null = null;

export function setActiveStreakUser(uid: string | null): void {
  activeStreakUid = uid;
}

export function getActiveStreakUser(): string | null {
  return activeStreakUid;
}

/**
 * Returns UID-scoped key for daily streak state
 */
export function getStreakStorageKey(uid?: string | null): string {
  const resolved = uid !== undefined ? uid : activeStreakUid;
  if (resolved && resolved !== 'guest' && resolved !== 'default_user') {
    return `${STORAGE_KEY_STREAK_PREFIX}${resolved}`;
  }
  return `${STORAGE_KEY_STREAK_PREFIX}guest`;
}

/**
 * Returns UID-scoped key for daily streak bonus claim date
 */
export function getStreakBonusStorageKey(uid?: string | null): string {
  const resolved = uid !== undefined ? uid : activeStreakUid;
  if (resolved && resolved !== 'guest' && resolved !== 'default_user') {
    return `${STORAGE_KEY_STREAK_BONUS_PREFIX}${resolved}`;
  }
  return `${STORAGE_KEY_STREAK_BONUS_PREFIX}guest`;
}

export function isValidDateKey(dateStr?: string | null): dateStr is string {
  if (!dateStr || typeof dateStr !== 'string') return false;
  if (!DATE_KEY_REGEX.test(dateStr)) return false;
  const [y, m, d] = dateStr.split('-').map(Number);
  if (m < 1 || m > 12 || d < 1 || d > 31) return false;
  const parsed = new Date(y, m - 1, d);
  return (
    parsed.getFullYear() === y &&
    parsed.getMonth() === m - 1 &&
    parsed.getDate() === d
  );
}

/**
 * Keeps only valid YYYY-MM-DD boolean entries up to `maxDate` (when provided)
 * and caps total stored keys to keep Firestore user documents compact.
 */
export function sanitizeStreakHistory(
  history?: Record<string, boolean> | null,
  maxDate?: string
): Record<string, boolean> {
  if (!history || typeof history !== 'object') return {};
  const validDates = Object.keys(history)
    .filter((key) => Boolean(history[key]) && isValidDateKey(key) && (!maxDate || key <= maxDate))
    .sort();

  const bounded =
    validDates.length > MAX_STORED_HISTORY_DAYS
      ? validDates.slice(validDates.length - MAX_STORED_HISTORY_DAYS)
      : validDates;

  const clean: Record<string, boolean> = {};
  for (const dateKey of bounded) {
    clean[dateKey] = true;
  }
  return clean;
}

export function sanitizeClaimedMilestones(list?: unknown): number[] {
  if (!Array.isArray(list)) return [];
  const valid = new Set<number>();
  for (const item of list) {
    const n = Number(item);
    if (Number.isInteger(n) && n > 0 && n <= 3650) {
      valid.add(n);
    }
  }
  return Array.from(valid).sort((a, b) => a - b);
}

/**
 * Factory for a brand new, clean, unhydrated streak state
 */
export function createFreshStreak(): DailyStreakState {
  return {
    currentStreak: 0,
    longestStreak: 0,
    lastActiveDate: '',
    lastActiveTimestamp: 0,
    claimedToday: false,
    lastClaimedBonusDate: '',
    claimedMilestones: [],
    totalDaysActive: 0,
    history: {},
    streakBrokenNotice: false,
  };
}

/**
 * Clears streak caches for guest or legacy unscoped keys.
 * Authenticated user-scoped caches (vocabclash_streak_state_v3_<uid>) are safely preserved
 * so the user can quickly restore their own streak on future re-login without cross-account leaks.
 */
export function clearStreakCacheForUser(uid?: string | null): void {
  if (typeof window === 'undefined') return;
  try {
    if (!uid || uid === 'guest') {
      localStorage.removeItem(getStreakStorageKey('guest'));
      localStorage.removeItem(getStreakBonusStorageKey('guest'));
    }
    localStorage.removeItem(LEGACY_STORAGE_KEY_STREAK);
    localStorage.removeItem(STORAGE_KEY_STREAK_BONUS_CLAIMED_DATE);
  } catch {}
}

/**
 * Returns YYYY-MM-DD in local time
 */
export function getTodayDateString(offsetDays: number = 0): string {
  const d = new Date();
  if (offsetDays !== 0) {
    d.setDate(d.getDate() + offsetDays);
  }
  const year = d.getFullYear();
  const month = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

/**
 * Calculates calendar day difference (dateStr2 - dateStr1) between 2 YYYY-MM-DD strings.
 * Uses UTC midnight from the parsed Y/M/D components so DST transitions never cause off-by-1 errors.
 */
export function calculateDayDifference(dateStr1: string, dateStr2: string): number {
  if (!isValidDateKey(dateStr1) || !isValidDateKey(dateStr2)) return 999;
  const [y1, m1, d1] = dateStr1.split('-').map(Number);
  const [y2, m2, d2] = dateStr2.split('-').map(Number);
  const utc1 = Date.UTC(y1, m1 - 1, d1);
  const utc2 = Date.UTC(y2, m2 - 1, d2);
  return Math.round((utc2 - utc1) / (1000 * 60 * 60 * 24));
}

/**
 * Returns YYYY-MM-DD shifted by offsetDays from baseDateStr
 */
export function getOffsetDateString(baseDateStr: string, offsetDays: number): string {
  const parts = baseDateStr.split('-').map(Number);
  const d = new Date(parts[0], parts[1] - 1, parts[2]);
  d.setDate(d.getDate() + offsetDays);
  const year = d.getFullYear();
  const month = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

/**
 * Extracts verified active dates from a single DailyStreakState.
 * Only backfills consecutive days ending at `state.lastActiveDate` when a legacy record
 * has `currentStreak > 1` without all intermediate days populated in `history`.
 * Never fabricates dates across a broken streak gap.
 */
export function extractHistoryWithConsecutiveBackfill(
  state?: DailyStreakState | null,
  maxDate?: string
): Record<string, boolean> {
  if (!state) return {};
  const clean = sanitizeStreakHistory(state.history, maxDate);
  const lastActive = isValidDateKey(state.lastActiveDate) ? state.lastActiveDate : '';

  if (lastActive && (!maxDate || lastActive <= maxDate)) {
    clean[lastActive] = true;
    const knownRun = Number.isFinite(state.currentStreak) ? Math.floor(state.currentStreak) : 0;
    if (knownRun > 1) {
      const safeRun = Math.min(knownRun, 365);
      for (let i = 1; i < safeRun; i++) {
        const prevDate = getOffsetDateString(lastActive, -i);
        if (!maxDate || prevDate <= maxDate) {
          clean[prevDate] = true;
        }
      }
    }
  }

  return sanitizeStreakHistory(clean, maxDate);
}

/**
 * Mathematically derives the active consecutive streak and longest streak directly from history map.
 * This guarantees that even if a device had temporary local storage resets or delays, the streak is always
 * correctly restored from the recorded days.
 */
export function calculateStreakFromHistory(
  history: Record<string, boolean> = {},
  today: string = getTodayDateString()
): { currentStreak: number; longestStreak: number; lastActiveDate: string; totalDaysActive: number } {
  const cleanHistory = sanitizeStreakHistory(history, today);
  const activeDates = Object.keys(cleanHistory).sort();
  if (activeDates.length === 0) {
    return { currentStreak: 0, longestStreak: 0, lastActiveDate: '', totalDaysActive: 0 };
  }

  const lastActiveDate = activeDates[activeDates.length - 1];

  // Current streak calculation:
  // 1) If user solved today: walk backwards from today
  // 2) If user has not yet solved today, but was active yesterday: streak is intact, walk backwards from yesterday
  // 3) If user missed >= 1 full calendar day (daysDiff >= 2): current streak is 0
  let currentStreak = 0;
  const daysDiff = calculateDayDifference(lastActiveDate, today);

  if (cleanHistory[today]) {
    let checkDate = today;
    let count = 0;
    while (cleanHistory[checkDate]) {
      count++;
      checkDate = getOffsetDateString(today, -count);
    }
    currentStreak = count;
  } else if (daysDiff === 1) {
    let checkDate = lastActiveDate;
    let count = 0;
    while (cleanHistory[checkDate]) {
      count++;
      checkDate = getOffsetDateString(lastActiveDate, -count);
    }
    currentStreak = count;
  } else {
    currentStreak = 0;
  }

  // Calculate all-time longest streak from history
  let longestStreak = currentStreak;
  let running = 0;
  let prevDate = '';
  for (const d of activeDates) {
    if (!prevDate) {
      running = 1;
    } else {
      const diff = calculateDayDifference(prevDate, d);
      if (diff === 1) {
        running++;
      } else if (diff > 1) {
        running = 1;
      }
    }
    if (running > longestStreak) longestStreak = running;
    prevDate = d;
  }

  return {
    currentStreak,
    longestStreak,
    lastActiveDate,
    totalDaysActive: activeDates.length,
  };
}

/**
 * Intelligently merges streak states from local storage and cloud database.
 * Preserves the union of all active dates and claimed milestones, preventing device desyncs
 * or accidental history wipes, while strictly enforcing streak resets when a day is missed.
 */
export function mergeStreakStates(
  local: DailyStreakState,
  cloud?: DailyStreakState | null,
  today: string = getTodayDateString(),
  _userEmail?: string | null,
  uid?: string | null
): DailyStreakState {
  const targetUid = uid !== undefined ? uid : activeStreakUid;

  const localHistory = extractHistoryWithConsecutiveBackfill(local, today);
  const cloudHistory = extractHistoryWithConsecutiveBackfill(cloud, today);
  const mergedHistory = sanitizeStreakHistory(
    {
      ...localHistory,
      ...cloudHistory,
    },
    today
  );

  const calculated = calculateStreakFromHistory(mergedHistory, today);

  const localLast = isValidDateKey(local.lastActiveDate) && local.lastActiveDate <= today ? local.lastActiveDate : '';
  const cloudLast = cloud && isValidDateKey(cloud.lastActiveDate) && cloud.lastActiveDate <= today ? cloud.lastActiveDate : '';

  const localDiff = localLast ? calculateDayDifference(localLast, today) : 999;
  const cloudDiff = cloudLast ? calculateDayDifference(cloudLast, today) : 999;

  // Only preserve a source's scalar currentStreak if that source's lastActiveDate is today or yesterday
  const validLocalStreak = localDiff <= 1 ? Math.max(0, local.currentStreak || 0) : 0;
  const validCloudStreak = cloud && cloudDiff <= 1 ? Math.max(0, cloud.currentStreak || 0) : 0;

  // When today IS active, calculated.currentStreak already reflects the true unbroken run ending today.
  // Never allow a stale scalar currentStreak from yesterday/older to override a fresh post-break streak.
  let currentStreak = calculated.currentStreak;
  if (mergedHistory[today]) {
    // Only consider scalar streak from a source that was also updated today (e.g., if legacy history was incomplete)
    const todayLocalStreak = localLast === today ? validLocalStreak : 0;
    const todayCloudStreak = cloudLast === today ? validCloudStreak : 0;
    currentStreak = Math.max(calculated.currentStreak, todayLocalStreak, todayCloudStreak, 1);
  } else {
    currentStreak = Math.max(calculated.currentStreak, validLocalStreak, validCloudStreak);
  }

  const longestStreak = Math.max(
    local.longestStreak || 0,
    cloud?.longestStreak || 0,
    calculated.longestStreak,
    currentStreak
  );

  const isClaimedToday =
    isDailyStreakBonusClaimed(local, today, targetUid) ||
    (cloud ? isDailyStreakBonusClaimed(cloud, today, targetUid) : false);

  // Never fabricate `today` as lastActiveDate if user has no activity yet!
  const lastActiveDate = mergedHistory[today]
    ? today
    : calculated.lastActiveDate || cloudLast || localLast || '';

  const mergedClaimedMilestones = sanitizeClaimedMilestones([
    ...(local.claimedMilestones || []),
    ...(cloud?.claimedMilestones || []),
  ]);

  const hadPreviousActiveStreakBeforeBreak =
    currentStreak === 0 &&
    !mergedHistory[today] &&
    Boolean(
      local.streakBrokenNotice ||
        cloud?.streakBrokenNotice ||
        (localDiff >= 2 && (local.currentStreak || 0) > 0) ||
        (cloud && cloudDiff >= 2 && (cloud.currentStreak || 0) > 0)
    );

  const merged: DailyStreakState = {
    currentStreak,
    longestStreak,
    lastActiveDate,
    lastActiveTimestamp: Math.max(local.lastActiveTimestamp || 0, cloud?.lastActiveTimestamp || 0),
    claimedToday: isClaimedToday,
    lastClaimedBonusDate:
      local.lastClaimedBonusDate === today || cloud?.lastClaimedBonusDate === today
        ? today
        : cloud?.lastClaimedBonusDate || local.lastClaimedBonusDate || '',
    claimedMilestones: mergedClaimedMilestones,
    totalDaysActive: calculated.totalDaysActive,
    history: mergedHistory,
    streakBrokenNotice: hadPreviousActiveStreakBeforeBreak,
  };

  return merged;
}

/**
 * Universal global question solved broadcaster.
 * Dispatches an event so that whenever ANY question is solved ANYWHERE in the app
 * (1v1 Arena, Practice Drill, Daily Challenge, Top 100, Mistake Vault, Due Revision),
 * the daily streak and daily target update in real-time.
 */
export function triggerGlobalQuestionSolved(): void {
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent('vocabclash:question-solved'));
  }
}

/**
 * Checks if today's streak daily bonus (+25 LP) has already been claimed today.
 * Strictly checks both in-memory state and localStorage to prevent multi-claiming.
 */
export function isDailyStreakBonusClaimed(
  state: DailyStreakState,
  today: string = getTodayDateString(),
  uid?: string | null
): boolean {
  if (state.lastClaimedBonusDate === today) {
    return true;
  }
  if (typeof window !== 'undefined') {
    try {
      const bonusKey = getStreakBonusStorageKey(uid);
      const localClaimedDate = localStorage.getItem(bonusKey);
      if (localClaimedDate === today) {
        return true;
      }
    } catch {
      // ignore
    }
  }
  return false;
}

/**
 * Checks if user has solved at least one question today
 */
export function isDailyQuestionSolvedToday(
  state: DailyStreakState,
  today: string = getTodayDateString()
): boolean {
  return Boolean(state.history?.[today] || state.lastActiveDate === today);
}

/**
 * Loads stored streak from localStorage for a specific UID and checks for missed days.
 * Never loads another user's streak.
 */
export function getInitialStreak(uid?: string | null): DailyStreakState {
  const today = getTodayDateString();
  const targetUid = uid !== undefined ? uid : activeStreakUid;
  let readFailed = false;

  if (typeof window !== 'undefined') {
    const key = getStreakStorageKey(targetUid);
    try {
      const storage = window.localStorage;
      const saved = storage ? storage.getItem(key) : null;
      if (saved) {
        const parsed = JSON.parse(saved);
        if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
          return evaluateStreakIntegrity(parsed as DailyStreakState, today, targetUid);
        }
        readFailed = true;
      }
    } catch (e) {
      console.error('Failed to parse streak state', e);
      readFailed = true;
    }
  }

  // Brand new / unhydrated user: Starts at fresh 0 days until cloud hydrates or question is solved.
  // Never overwrite disk storage if reading or JSON parsing failed.
  const initial = createFreshStreak();
  if (!readFailed) {
    saveStreakState(initial, targetUid);
  }
  return initial;
}

/**
 * Evaluates whether streak is broken based on today's date while ALWAYS preserving `history`.
 * - If last active was yesterday: streak is intact, pending today's question.
 * - If last active was today: user has already solved a question today.
 * - If last active was >= 2 days ago: user missed a day -> currentStreak resets to 0,
 *   but ALL historical active days in `history` and `longestStreak` remain preserved!
 */
export function evaluateStreakIntegrity(
  state: DailyStreakState,
  today: string = getTodayDateString(),
  uid?: string | null
): DailyStreakState {
  const targetUid = uid !== undefined ? uid : activeStreakUid;
  const isBonusClaimedToday = isDailyStreakBonusClaimed(state, today, targetUid);
  const cleanHistory = extractHistoryWithConsecutiveBackfill(state, today);
  const calculated = calculateStreakFromHistory(cleanHistory, today);
  const claimedMilestones = sanitizeClaimedMilestones(state.claimedMilestones);

  const lastDate = calculated.lastActiveDate || (isValidDateKey(state.lastActiveDate) ? state.lastActiveDate : '');
  const longestStreak = Math.max(state.longestStreak || 0, calculated.longestStreak);

  if (!lastDate) {
    return {
      ...state,
      currentStreak: 0,
      longestStreak,
      lastActiveDate: '',
      claimedToday: isBonusClaimedToday,
      claimedMilestones,
      totalDaysActive: calculated.totalDaysActive,
      history: cleanHistory,
      streakBrokenNotice: false,
    };
  }

  const daysDiff = calculateDayDifference(lastDate, today);

  if (daysDiff === 0 || daysDiff === 1) {
    const resolvedCurrentStreak = Math.max(calculated.currentStreak, state.currentStreak || 0);
    return {
      ...state,
      currentStreak: resolvedCurrentStreak,
      longestStreak: Math.max(longestStreak, resolvedCurrentStreak),
      lastActiveDate: lastDate,
      claimedToday: isBonusClaimedToday,
      claimedMilestones,
      totalDaysActive: calculated.totalDaysActive,
      history: cleanHistory,
      streakBrokenNotice: false,
    };
  }

  // Missed 1 full calendar day or more! (daysDiff >= 2)
  // Current streak resets strictly back to 0, while full history & longestStreak stay intact!
  const updated: DailyStreakState = {
    ...state,
    currentStreak: 0,
    longestStreak,
    lastActiveDate: lastDate,
    claimedToday: isBonusClaimedToday,
    claimedMilestones,
    totalDaysActive: calculated.totalDaysActive,
    history: cleanHistory,
    streakBrokenNotice: Boolean(state.streakBrokenNotice || state.currentStreak > 0),
  };

  if (state.currentStreak !== 0 || Object.keys(cleanHistory).length !== Object.keys(state.history || {}).length) {
    saveStreakState(updated, targetUid);
  }
  return updated;
}

/**
 * Claims the daily streak bonus (+25 LP).
 * STRICT RULE: Can only be claimed ONCE per calendar day per UID!
 */
export function claimDailyStreakBonus(
  state: DailyStreakState,
  today: string = getTodayDateString(),
  uid?: string | null
): { success: boolean; rewardLP: number; updatedStreak: DailyStreakState; error?: string } {
  const targetUid = uid !== undefined ? uid : activeStreakUid;
  // 1. Guard against claiming more than once per day
  if (isDailyStreakBonusClaimed(state, today, targetUid)) {
    return {
      success: false,
      rewardLP: 0,
      updatedStreak: state,
      error: 'ALREADY_CLAIMED',
    };
  }

  // 2. Guard: Must have solved at least 1 question today
  const isSolvedToday = isDailyQuestionSolvedToday(state, today);
  if (!isSolvedToday) {
    return {
      success: false,
      rewardLP: 0,
      updatedStreak: state,
      error: 'NOT_SOLVED_TODAY',
    };
  }

  // 3. Mark claimed both in state and localStorage
  const updated: DailyStreakState = {
    ...state,
    claimedToday: true,
    lastClaimedBonusDate: today,
  };

  saveStreakState(updated, targetUid);

  if (typeof window !== 'undefined') {
    try {
      localStorage.setItem(getStreakBonusStorageKey(targetUid), today);
      if (targetUid && targetUid !== 'guest') {
        localStorage.removeItem(STORAGE_KEY_STREAK_BONUS_CLAIMED_DATE);
      }
    } catch {
      // ignore
    }
  }

  return {
    success: true,
    rewardLP: 25,
    updatedStreak: updated,
  };
}

/**
 * Claims a one-time streak milestone bonus (e.g., 3d -> +50 LP, 7d -> +150 LP, 14d -> +350 LP, 30d -> +1000 LP).
 * Unlocked once the user's currentStreak or longestStreak reaches `days`.
 */
export function claimStreakMilestoneReward(
  state: DailyStreakState,
  days: number,
  rewardLP: number,
  uid?: string | null
): { success: boolean; rewardLP: number; updatedStreak: DailyStreakState; error?: 'ALREADY_CLAIMED' | 'NOT_UNLOCKED' } {
  const targetUid = uid !== undefined ? uid : activeStreakUid;
  const claimed = sanitizeClaimedMilestones(state.claimedMilestones);
  if (claimed.includes(days)) {
    return { success: false, rewardLP: 0, updatedStreak: state, error: 'ALREADY_CLAIMED' };
  }

  const bestStreak = Math.max(state.currentStreak || 0, state.longestStreak || 0);
  if (bestStreak < days) {
    return { success: false, rewardLP: 0, updatedStreak: state, error: 'NOT_UNLOCKED' };
  }

  const nextClaimed = sanitizeClaimedMilestones([...claimed, days]);
  const updated: DailyStreakState = {
    ...state,
    claimedMilestones: nextClaimed,
  };

  saveStreakState(updated, targetUid);
  return { success: true, rewardLP, updatedStreak: updated };
}

/**
 * Called when user solves at least 1 question from anywhere (Live Duel, Practice Mode, Top 100, Daily Challenge, Mistake Vault).
 * - Always preserves ALL previous active dates in `history`
 * - If first question today & yesterday was active -> streak += 1
 * - If first question today & missed previous day (daysSinceLast >= 2) or new -> streak resets cleanly to 1
 * - If already solved today -> retains current streak
 */
export function recordDailyQuestionSolved(
  state: DailyStreakState,
  today: string = getTodayDateString(),
  uid?: string | null
): { updatedStreak: DailyStreakState; isNewStreakDay: boolean } {
  const targetUid = uid !== undefined ? uid : activeStreakUid;
  const isBonusClaimed = isDailyStreakBonusClaimed(state, today, targetUid);
  const isAlreadySolvedToday = Boolean(state.history?.[today] || state.lastActiveDate === today);

  // Preserve full prior history (and backfill any active consecutive run ending at prior lastActiveDate)
  const priorHistory = extractHistoryWithConsecutiveBackfill(state, today);
  const updatedHistory = sanitizeStreakHistory(
    {
      ...priorHistory,
      [today]: true,
    },
    today
  );

  const { currentStreak: calcStreak, longestStreak: calcLongest, totalDaysActive } =
    calculateStreakFromHistory(updatedHistory, today);

  const prevLastActive = isValidDateKey(state.lastActiveDate) ? state.lastActiveDate : '';
  const daysSinceLast = prevLastActive ? calculateDayDifference(prevLastActive, today) : 999;

  let finalCurrentStreak: number;
  if (isAlreadySolvedToday) {
    finalCurrentStreak = Math.max(calcStreak, state.currentStreak || 1, 1);
  } else if (daysSinceLast === 1) {
    // Consecutive day right after yesterday -> increment streak
    finalCurrentStreak = Math.max(calcStreak, (state.currentStreak || 0) + 1, 1);
  } else {
    // Missed at least one full day (daysSinceLast >= 2) or brand new -> streak restarts from calcStreak (1)
    finalCurrentStreak = Math.max(calcStreak, 1);
  }

  const finalLongestStreak = Math.max(
    state.longestStreak || 0,
    calcLongest,
    finalCurrentStreak
  );

  const updated: DailyStreakState = {
    ...state,
    currentStreak: finalCurrentStreak,
    longestStreak: finalLongestStreak,
    lastActiveDate: today,
    lastActiveTimestamp: Date.now(),
    claimedToday: isBonusClaimed,
    lastClaimedBonusDate: state.lastClaimedBonusDate || '',
    claimedMilestones: sanitizeClaimedMilestones(state.claimedMilestones),
    totalDaysActive,
    history: updatedHistory,
    streakBrokenNotice: false,
  };

  saveStreakState(updated, targetUid);
  return { updatedStreak: updated, isNewStreakDay: !isAlreadySolvedToday };
}

export interface StreakCalendarDay {
  dateStr: string;
  dayName: string;
  dayNum: number;
  isToday: boolean;
  isActive: boolean;
  isMissed: boolean;
  isInCurrentStreak: boolean;
}

/**
 * Builds the 7-day rolling activity calendar from REAL recorded `history` dates,
 * so breaking a streak on one day NEVER erases flames from earlier practiced days!
 */
export function getLast7DaysActivity(
  state: DailyStreakState,
  today: string = getTodayDateString()
): StreakCalendarDay[] {
  const history = extractHistoryWithConsecutiveBackfill(state, today);
  const isSolvedToday = Boolean(history[today] || state.lastActiveDate === today);

  // Determine which dates belong to the current unbroken streak run
  const currentRunDates = new Set<string>();
  const runLength = Math.max(0, state.currentStreak || 0);
  if (runLength > 0) {
    const startOffset = isSolvedToday ? 0 : 1;
    for (let k = 0; k < Math.min(runLength, 7); k++) {
      currentRunDates.add(getOffsetDateString(today, -(startOffset + k)));
    }
  }

  const [ty, tm, td] = today.split('-').map(Number);

  return Array.from({ length: 7 }, (_, i) => {
    const offset = 6 - i; // 6 (6 days ago), 5, 4, 3, 2, 1 (yesterday), 0 (today)
    const d = new Date(ty, tm - 1, td - offset);
    const dateStr = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    const dayName = d.toLocaleDateString('en-US', { weekday: 'short' });
    const isToday = offset === 0;
    const isInCurrentStreak = currentRunDates.has(dateStr);
    const isActive = Boolean(history[dateStr] || isInCurrentStreak);
    const isMissed = !isToday && !isActive;

    return {
      dateStr,
      dayName,
      dayNum: d.getDate(),
      isToday,
      isActive,
      isMissed,
      isInCurrentStreak,
    };
  });
}

export function saveStreakState(state: DailyStreakState, uid?: string | null): void {
  if (typeof window === 'undefined') return;
  const targetUid = uid !== undefined ? uid : activeStreakUid;
  const key = getStreakStorageKey(targetUid);
  try {
    localStorage.setItem(key, JSON.stringify(state));
    // Clean up legacy global key if an authenticated user is active
    if (targetUid && targetUid !== 'guest') {
      localStorage.removeItem(LEGACY_STORAGE_KEY_STREAK);
    }
  } catch {}
}
