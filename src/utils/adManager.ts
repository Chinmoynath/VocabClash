import { ADS_ENABLED } from '../services/adSenseService';
import { isAndroidCapacitor } from './platform';
import { isAppBackgrounded, subscribeAppLifecycle } from './appLifecycleManager';

/**
 * =======================================================================
 * NATIVE ADMOB FEATURE FLAG (ANDROID CAPACITOR)
 * =======================================================================
 * Set to `false` to disable all native AdMob initialization, UMP consent,
 * ad preloading, and interstitial/rewarded ad presentation while keeping
 * the entire AdMob integration intact for future re-enabling.
 */
export const ADMOB_ENABLED: boolean =
  import.meta.env && typeof import.meta.env.VITE_ADMOB_ENABLED !== 'undefined'
    ? import.meta.env.VITE_ADMOB_ENABLED === 'true'
    : false;

/**
 * =======================================================================
 * INDEPENDENT NATIVE ADMOB BANNER FLAG (MATCH RESULTS SCREEN ONLY)
 * =======================================================================
 */
export const ADMOB_BANNER_ENABLED: boolean =
  import.meta.env && typeof import.meta.env.VITE_ADMOB_BANNER_ENABLED !== 'undefined'
    ? import.meta.env.VITE_ADMOB_BANNER_ENABLED === 'true'
    : true;

/**
 * =======================================================================
 * HOUSE INTERSTITIAL / STUDY BREAK FEATURE FLAG
 * =======================================================================
 */
export const USE_HOUSE_INTERSTITIAL: boolean = true;

export { ADS_ENABLED };

// Legacy shared last-ad timestamp key (retained for Play Store review collision guard)
const STORAGE_KEY_LAST_AD = 'vocabclash_last_ad_ts_v1';
const STORAGE_KEY_STUDY_BREAK_STATE = 'vocabclash_study_break_state_v1';

// Core Study Break timing & frequency limits
export const STUDY_BREAK_ACTIVE_USAGE_MS = 10 * 60 * 1000; // 10 minutes foreground active usage
export const STUDY_BREAK_COOLDOWN_MS = 60 * 60 * 1000; // 60 minutes minimum cooldown between promotions
export const STUDY_BREAK_MAX_DAILY_IMPRESSIONS = 2; // Maximum 2 Study Break promotions per local calendar day
export const AD_INTERVAL_MS = STUDY_BREAK_ACTIVE_USAGE_MS; // Compatibility export

const ACTIVE_USAGE_HEARTBEAT_MS = 15_000; // Lightweight 15s local persistence checkpoint while foregrounded
const MAX_HEARTBEAT_STEP_MS = 60_000; // Guard against OS WebView freeze spikes without visibility events

export interface StudyBreakState {
  activeUsageMs: number;
  lastImpressionAt: number;
  dailyCount: number;
  dailyDate: string;
}

export type StudyBreakIneligibilityReason =
  | 'eligible'
  | 'system_inactive'
  | 'subscription_unhydrated'
  | 'vip_user'
  | 'already_open'
  | 'offline'
  | 'backgrounded'
  | 'protected_activity'
  | 'daily_limit_reached'
  | 'active_usage_insufficient'
  | 'cooldown_active';

export interface StudyBreakEligibilityParams {
  isPremium: boolean;
  subscriptionHydrated: boolean;
  isOnline?: boolean;
  isProtectedActivity?: boolean;
  nowMs?: number;
}

export interface StudyBreakEligibilityResult {
  eligible: boolean;
  reason: StudyBreakIneligibilityReason;
  activeUsageMs: number;
  remainingActiveUsageMs: number;
  cooldownElapsedMs: number;
  remainingCooldownMs: number;
  dailyCount: number;
  dailyDate: string;
}

// Runtime session tracker state (zero network/Firebase overhead)
let clockFn: () => number = () => Date.now();
let trackerInitialized = false;
let isTrackerForeground = false;
let activeSegmentStartedAt: number | null = null;
let lastHeartbeatAt: number | null = null;
let heartbeatTimerId: number | null = null;
let lifecycleUnsub: (() => void) | null = null;
let beforeUnloadBound = false;
let activeImpressionOpen = false;
const protectedActivities = new Set<string>();

function now(): number {
  return clockFn();
}

export function getLocalDateKey(nowMs: number = now()): string {
  const d = new Date(nowMs);
  const year = d.getFullYear();
  const month = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

function createEmptyStudyBreakState(nowMs: number = now()): StudyBreakState {
  return {
    activeUsageMs: 0,
    lastImpressionAt: 0,
    dailyCount: 0,
    dailyDate: getLocalDateKey(nowMs),
  };
}

function normalizeStateForDate(state: StudyBreakState, nowMs: number = now()): {
  state: StudyBreakState;
  changed: boolean;
} {
  const today = getLocalDateKey(nowMs);
  const safeUsage =
    typeof state.activeUsageMs === 'number' && Number.isFinite(state.activeUsageMs) && state.activeUsageMs > 0
      ? Math.floor(state.activeUsageMs)
      : 0;
  const safeLastImpression =
    typeof state.lastImpressionAt === 'number' && Number.isFinite(state.lastImpressionAt) && state.lastImpressionAt > 0
      ? Math.floor(state.lastImpressionAt)
      : 0;
  const safeDailyCount =
    typeof state.dailyCount === 'number' && Number.isFinite(state.dailyCount) && state.dailyCount > 0
      ? Math.floor(state.dailyCount)
      : 0;

  // Reset daily count cleanly at local midnight, preserving any remaining cooldown & active usage
  if (state.dailyDate !== today) {
    return {
      state: {
        activeUsageMs: safeUsage,
        lastImpressionAt: safeLastImpression,
        dailyCount: 0,
        dailyDate: today,
      },
      changed: true,
    };
  }

  return {
    state: {
      activeUsageMs: safeUsage,
      lastImpressionAt: safeLastImpression,
      dailyCount: safeDailyCount,
      dailyDate: today,
    },
    changed:
      safeUsage !== state.activeUsageMs ||
      safeLastImpression !== state.lastImpressionAt ||
      safeDailyCount !== state.dailyCount,
  };
}

export function readPersistedStudyBreakState(nowMs: number = now()): StudyBreakState {
  if (typeof window === 'undefined' || typeof localStorage === 'undefined') {
    return createEmptyStudyBreakState(nowMs);
  }
  try {
    const raw = localStorage.getItem(STORAGE_KEY_STUDY_BREAK_STATE);
    if (!raw) {
      return createEmptyStudyBreakState(nowMs);
    }
    const parsed = JSON.parse(raw) as Partial<StudyBreakState>;
    const normalized = normalizeStateForDate(
      {
        activeUsageMs: Number(parsed?.activeUsageMs) || 0,
        lastImpressionAt: Number(parsed?.lastImpressionAt) || 0,
        dailyCount: Number(parsed?.dailyCount) || 0,
        dailyDate: typeof parsed?.dailyDate === 'string' ? parsed.dailyDate : '',
      },
      nowMs
    );
    if (normalized.changed) {
      persistStudyBreakState(normalized.state);
    }
    return normalized.state;
  } catch {
    return createEmptyStudyBreakState(nowMs);
  }
}

function persistStudyBreakState(state: StudyBreakState): void {
  if (typeof window === 'undefined' || typeof localStorage === 'undefined') return;
  try {
    localStorage.setItem(STORAGE_KEY_STUDY_BREAK_STATE, JSON.stringify(state));
  } catch {}
}

function stopHeartbeatTimer(): void {
  if (heartbeatTimerId !== null && typeof window !== 'undefined') {
    window.clearInterval(heartbeatTimerId);
    heartbeatTimerId = null;
  }
}

function startHeartbeatTimer(): void {
  stopHeartbeatTimer();
  if (typeof window === 'undefined') return;
  heartbeatTimerId = window.setInterval(() => {
    if (!isTrackerForeground || isAppBackgrounded() || activeSegmentStartedAt === null) {
      stopHeartbeatTimer();
      return;
    }
    const currentNow = now();
    const refTs = lastHeartbeatAt ?? activeSegmentStartedAt;
    const rawDelta = Math.max(0, currentNow - refTs);
    // If JS was suspended by OS without firing visibilitychange, prevent attributing sleep time
    const boundedDelta = rawDelta > MAX_HEARTBEAT_STEP_MS ? ACTIVE_USAGE_HEARTBEAT_MS : rawDelta;
    if (boundedDelta > 0) {
      const current = readPersistedStudyBreakState(currentNow);
      persistStudyBreakState({
        ...current,
        activeUsageMs: current.activeUsageMs + boundedDelta,
      });
    }
    activeSegmentStartedAt = currentNow;
    lastHeartbeatAt = currentNow;
  }, ACTIVE_USAGE_HEARTBEAT_MS);
}

/**
 * Flushes any accumulated foreground active usage into localStorage.
 * Does nothing when backgrounded so background duration is never counted.
 */
export function flushActiveUsage(atMs: number = now()): StudyBreakState {
  const current = readPersistedStudyBreakState(atMs);
  if (!isTrackerForeground || activeSegmentStartedAt === null) {
    return current;
  }
  const delta = Math.max(0, atMs - activeSegmentStartedAt);
  activeSegmentStartedAt = atMs;
  lastHeartbeatAt = atMs;
  if (delta <= 0) {
    return current;
  }
  const updated: StudyBreakState = {
    ...current,
    activeUsageMs: current.activeUsageMs + delta,
  };
  persistStudyBreakState(updated);
  return updated;
}

function handleForegroundChange(nextForeground: boolean, timestamp: number): void {
  if (nextForeground === isTrackerForeground) return;
  if (!nextForeground) {
    // Moving to background/hidden: flush foreground duration up to this moment and pause timer
    flushActiveUsage(timestamp);
    isTrackerForeground = false;
    activeSegmentStartedAt = null;
    lastHeartbeatAt = null;
    stopHeartbeatTimer();
  } else {
    // Returning to foreground: resume timer from `timestamp` without counting elapsed background time
    isTrackerForeground = true;
    activeSegmentStartedAt = timestamp;
    lastHeartbeatAt = timestamp;
    readPersistedStudyBreakState(timestamp); // Apply local midnight reset if needed
    startHeartbeatTimer();
  }
}

/**
 * Initializes the foreground-only active usage tracker using appLifecycleManager.
 * Idempotent across renders and StrictMode double-mounts.
 */
export function initStudyBreakTracker(): void {
  if (trackerInitialized) return;
  trackerInitialized = true;

  const initialNow = now();
  readPersistedStudyBreakState(initialNow);

  const initiallyForeground = !isAppBackgrounded();
  isTrackerForeground = initiallyForeground;
  if (initiallyForeground) {
    activeSegmentStartedAt = initialNow;
    lastHeartbeatAt = initialNow;
    startHeartbeatTimer();
  } else {
    activeSegmentStartedAt = null;
    lastHeartbeatAt = null;
  }

  lifecycleUnsub = subscribeAppLifecycle((event) => {
    const ts = typeof event.timestamp === 'number' && Number.isFinite(event.timestamp) ? event.timestamp : now();
    handleForegroundChange(event.isForeground, ts);
  });

  if (typeof window !== 'undefined' && !beforeUnloadBound && typeof window.addEventListener === 'function') {
    beforeUnloadBound = true;
    window.addEventListener('beforeunload', () => {
      flushActiveUsage(now());
    });
  }
}

/**
 * Checks whether the advertising / break system is active.
 */
export function isAdSystemActive(): boolean {
  if (isAndroidCapacitor()) {
    return ADMOB_ENABLED || USE_HOUSE_INTERSTITIAL;
  }
  return USE_HOUSE_INTERSTITIAL || ADS_ENABLED;
}

/**
 * Returns total foreground active usage (ms) accumulated since install or last Study Break impression.
 */
export function getAccumulatedActiveUsageMs(nowMs: number = now()): number {
  const persisted = readPersistedStudyBreakState(nowMs);
  if (!isTrackerForeground || isAppBackgrounded() || activeSegmentStartedAt === null) {
    return persisted.activeUsageMs;
  }
  const liveDelta = Math.max(0, nowMs - activeSegmentStartedAt);
  return persisted.activeUsageMs + liveDelta;
}

/**
 * Protected activity registry so nested quiz/revision/checkout flows block Study Break cleanly.
 */
export function setProtectedActivity(key: string, active: boolean): void {
  if (!key) return;
  if (active) {
    protectedActivities.add(key);
  } else {
    protectedActivities.delete(key);
  }
}

export function hasProtectedActivity(key?: string): boolean {
  if (key) return protectedActivities.has(key);
  return protectedActivities.size > 0;
}

export function isStudyBreakModalOpen(): boolean {
  return activeImpressionOpen;
}

export function markStudyBreakClosed(): void {
  activeImpressionOpen = false;
}

/**
 * Evaluates full Study Break eligibility against all timing, cooldown, daily limit,
 * foreground lifecycle, subscription resolution, VIP exclusion, and protected-flow rules.
 */
export function evaluateStudyBreakEligibility(
  params: StudyBreakEligibilityParams
): StudyBreakEligibilityResult {
  const evalNow = typeof params.nowMs === 'number' ? params.nowMs : now();
  const state = readPersistedStudyBreakState(evalNow);
  const activeUsageMs = getAccumulatedActiveUsageMs(evalNow);
  const remainingActiveUsageMs = Math.max(0, STUDY_BREAK_ACTIVE_USAGE_MS - activeUsageMs);
  const cooldownElapsedMs = state.lastImpressionAt > 0 ? Math.max(0, evalNow - state.lastImpressionAt) : STUDY_BREAK_COOLDOWN_MS;
  const remainingCooldownMs =
    state.lastImpressionAt > 0 ? Math.max(0, STUDY_BREAK_COOLDOWN_MS - cooldownElapsedMs) : 0;

  const fail = (reason: StudyBreakIneligibilityReason): StudyBreakEligibilityResult => ({
    eligible: false,
    reason,
    activeUsageMs,
    remainingActiveUsageMs,
    cooldownElapsedMs,
    remainingCooldownMs,
    dailyCount: state.dailyCount,
    dailyDate: state.dailyDate,
  });

  if (!isAdSystemActive()) return fail('system_inactive');
  if (!params.subscriptionHydrated) return fail('subscription_unhydrated');
  if (params.isPremium) return fail('vip_user');
  if (activeImpressionOpen) return fail('already_open');
  if (params.isOnline === false) return fail('offline');
  if (isAppBackgrounded()) return fail('backgrounded');
  if (params.isProtectedActivity || protectedActivities.size > 0) return fail('protected_activity');
  if (state.dailyCount >= STUDY_BREAK_MAX_DAILY_IMPRESSIONS) return fail('daily_limit_reached');
  if (activeUsageMs < STUDY_BREAK_ACTIVE_USAGE_MS) return fail('active_usage_insufficient');
  if (state.lastImpressionAt > 0 && cooldownElapsedMs < STUDY_BREAK_COOLDOWN_MS) {
    return fail('cooldown_active');
  }

  return {
    eligible: true,
    reason: 'eligible',
    activeUsageMs,
    remainingActiveUsageMs: 0,
    cooldownElapsedMs,
    remainingCooldownMs: 0,
    dailyCount: state.dailyCount,
    dailyDate: state.dailyDate,
  };
}

/**
 * Atomically records a Study Break impression when the promotion opens:
 * - Resets accumulated active usage to 0 (re-starts segment if foregrounded)
 * - Records lastImpressionAt = now
 * - Increments dailyCount (for current local calendar day)
 * - Marks modal open to prevent duplicate/overlapping impressions
 */
export function recordStudyBreakImpression(nowMs: number = now()): boolean {
  if (activeImpressionOpen) return false;
  activeImpressionOpen = true;

  const current = readPersistedStudyBreakState(nowMs);
  const nextState: StudyBreakState = {
    activeUsageMs: 0,
    lastImpressionAt: nowMs,
    dailyCount: current.dailyCount + 1,
    dailyDate: getLocalDateKey(nowMs),
  };
  persistStudyBreakState(nextState);

  if (isTrackerForeground && !isAppBackgrounded()) {
    activeSegmentStartedAt = nowMs;
    lastHeartbeatAt = nowMs;
  } else {
    activeSegmentStartedAt = null;
    lastHeartbeatAt = null;
  }

  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(STORAGE_KEY_LAST_AD, String(nowMs));
    }
  } catch {}

  return true;
}

/**
 * Legacy helper retained for AdMob/PlayStoreReview compatibility.
 */
export function getLastAdTimestamp(): number {
  if (!isAdSystemActive()) return 0;
  const state = readPersistedStudyBreakState();
  if (state.lastImpressionAt > 0) {
    return state.lastImpressionAt;
  }
  if (typeof window === 'undefined') return 0;
  try {
    const val = localStorage.getItem(STORAGE_KEY_LAST_AD);
    return val ? parseInt(val, 10) || 0 : 0;
  } catch {
    return 0;
  }
}

export function recordAdShown(): void {
  if (!isAdSystemActive()) return;
  if (typeof window === 'undefined') return;
  const currentNow = now();
  try {
    localStorage.setItem(STORAGE_KEY_LAST_AD, String(currentNow));
  } catch {}
  if (!activeImpressionOpen) {
    const current = readPersistedStudyBreakState(currentNow);
    persistStudyBreakState({
      activeUsageMs: 0,
      lastImpressionAt: currentNow,
      dailyCount: current.dailyCount + 1,
      dailyDate: getLocalDateKey(currentNow),
    });
    if (isTrackerForeground && !isAppBackgrounded()) {
      activeSegmentStartedAt = currentNow;
      lastHeartbeatAt = currentNow;
    }
  }
}

export function resetAdTimerForTest(): void {
  if (!isAdSystemActive()) return;
  if (typeof window === 'undefined') return;
  const currentNow = now();
  const state = readPersistedStudyBreakState(currentNow);
  persistStudyBreakState({
    ...state,
    activeUsageMs: STUDY_BREAK_ACTIVE_USAGE_MS + 1000,
    lastImpressionAt: state.lastImpressionAt > 0 ? currentNow - STUDY_BREAK_COOLDOWN_MS - 1000 : 0,
  });
}

export function isAdDue(
  isPremium: boolean,
  _matchesPlayed?: number,
  subscriptionHydrated: boolean = true
): boolean {
  return evaluateStudyBreakEligibility({
    isPremium,
    subscriptionHydrated,
  }).eligible;
}

export function getSecondsUntilNextAd(isPremium: boolean): number {
  if (!isAdSystemActive() || isPremium) return 0;
  const evalRes = evaluateStudyBreakEligibility({
    isPremium,
    subscriptionHydrated: true,
  });
  return Math.ceil(Math.max(evalRes.remainingActiveUsageMs, evalRes.remainingCooldownMs) / 1000);
}

// --- Test Utilities ---
export function setStudyBreakClockForTests(fn: (() => number) | null): void {
  clockFn = fn || (() => Date.now());
}

export function resetStudyBreakStateForTests(clearStorage: boolean = true): void {
  stopHeartbeatTimer();
  if (lifecycleUnsub) {
    lifecycleUnsub();
    lifecycleUnsub = null;
  }
  trackerInitialized = false;
  isTrackerForeground = false;
  activeSegmentStartedAt = null;
  lastHeartbeatAt = null;
  activeImpressionOpen = false;
  protectedActivities.clear();

  if (clearStorage && typeof localStorage !== 'undefined') {
    try {
      localStorage.removeItem(STORAGE_KEY_STUDY_BREAK_STATE);
      localStorage.removeItem(STORAGE_KEY_LAST_AD);
    } catch {}
  }
}
