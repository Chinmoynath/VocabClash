import { checkAndTrackDailyGoalComplete, checkAndTrackQuestion10 } from '../services/analyticsService';

export interface DailyTargetConfig {
  targetQuestions: number; // default 30, min 20, max 500
  updatedAt?: number;
}

export interface DailyTargetState {
  date: string; // YYYY-MM-DD (local calendar date)
  targetQuestions: number; // default 30, min 20, max 500
  questionsSolvedToday: number;
  isRewardClaimed: boolean;
  lastUpdated: number;
  configUpdatedAt?: number;
}

export type DailyTargetUpdateSource = 'local' | 'cloud' | 'auth' | 'reset';

export interface DailyTargetUpdatedEventDetail extends DailyTargetState {
  __source?: DailyTargetUpdateSource;
  __uid?: string | null;
  __immediateSync?: boolean;
}

const STORAGE_KEY_CONFIG_PREFIX = 'vocabclash_daily_target_config_v3_';
const STORAGE_KEY_STATE_PREFIX = 'vocabclash_daily_target_state_v3_';
export const LEGACY_STORAGE_KEY_DAILY_TARGET_CONFIG = 'vocabclash_daily_target_config_v2';
export const LEGACY_STORAGE_KEY_DAILY_TARGET_STATE = 'vocabclash_daily_target_state_v2';

let activeDailyTargetUid: string | null = null;

export const MIN_DAILY_TARGET = 20;
export const MAX_DAILY_TARGET = 500;
export const DEFAULT_DAILY_TARGET = 30;

function normalizeTargetUid(uid?: string | null): string | null {
  const candidate = uid !== undefined ? uid : activeDailyTargetUid;
  if (!candidate || candidate === 'guest' || candidate === 'default_user' || candidate.startsWith('guest_')) {
    return null;
  }
  return candidate;
}

export function setDailyTargetAuthUid(uid: string | null): void {
  activeDailyTargetUid = normalizeTargetUid(uid);
}

export function getDailyTargetAuthUid(): string | null {
  return activeDailyTargetUid;
}

export function getDailyTargetConfigStorageKey(uid?: string | null): string {
  const target = normalizeTargetUid(uid);
  return target ? `${STORAGE_KEY_CONFIG_PREFIX}${target}` : `${STORAGE_KEY_CONFIG_PREFIX}guest`;
}

export function getDailyTargetStateStorageKey(uid?: string | null): string {
  const target = normalizeTargetUid(uid);
  return target ? `${STORAGE_KEY_STATE_PREFIX}${target}` : `${STORAGE_KEY_STATE_PREFIX}guest`;
}

export function getDailyTargetTodayDateString(date: Date = new Date()): string {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

export function clampDailyTargetQuestions(value: unknown): number {
  const num = Number(value);
  if (!Number.isFinite(num) || num <= 0) return DEFAULT_DAILY_TARGET;
  return Math.max(MIN_DAILY_TARGET, Math.min(MAX_DAILY_TARGET, Math.round(num)));
}

export function computeDailyTargetRewardLP(targetQuestions: number): number {
  const safeTarget = clampDailyTargetQuestions(targetQuestions);
  const baseLP = 50;
  const targetBonus = Math.floor((safeTarget / 10) * 5);
  return baseLP + targetBonus;
}

export function sanitizeDailyTargetState(
  raw: any,
  fallbackTarget: number = DEFAULT_DAILY_TARGET
): DailyTargetState | null {
  if (!raw || typeof raw !== 'object') return null;
  const dateStr = typeof raw.date === 'string' ? raw.date.trim() : '';
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dateStr)) return null;

  const targetQuestions =
    typeof raw.targetQuestions === 'number' && Number.isFinite(raw.targetQuestions)
      ? clampDailyTargetQuestions(raw.targetQuestions)
      : clampDailyTargetQuestions(fallbackTarget);

  const solvedRaw = Number(raw.questionsSolvedToday);
  const questionsSolvedToday =
    Number.isFinite(solvedRaw) && solvedRaw > 0 ? Math.floor(solvedRaw) : 0;

  const lastUpdatedRaw = Number(raw.lastUpdated);
  const lastUpdated =
    Number.isFinite(lastUpdatedRaw) && lastUpdatedRaw > 0 ? Math.floor(lastUpdatedRaw) : 0;

  const configUpdatedRaw = Number(raw.configUpdatedAt);
  const configUpdatedAt =
    Number.isFinite(configUpdatedRaw) && configUpdatedRaw > 0
      ? Math.floor(configUpdatedRaw)
      : undefined;

  return {
    date: dateStr,
    targetQuestions,
    questionsSolvedToday,
    isRewardClaimed: Boolean(raw.isRewardClaimed),
    lastUpdated,
    ...(configUpdatedAt !== undefined ? { configUpdatedAt } : {}),
  };
}

/**
 * Monotonic, loss-free merge between local and cloud Daily Target states.
 * Guarantees:
 * - Same-day `questionsSolvedToday` NEVER regresses (always takes Math.max).
 * - Same-day `isRewardClaimed` is sticky true (prevents double LP claims).
 * - Preserves the most recently configured `targetQuestions` across devices and day rollovers.
 */
export function mergeDailyTargetStates(
  localRaw: DailyTargetState | null | undefined,
  cloudRaw: DailyTargetState | null | undefined,
  todayStr: string = getDailyTargetTodayDateString()
): DailyTargetState {
  const local = sanitizeDailyTargetState(localRaw);
  const cloud = sanitizeDailyTargetState(cloudRaw);

  const localIsToday = Boolean(local && local.date === todayStr);
  const cloudIsToday = Boolean(cloud && cloud.date === todayStr);

  // Determine the most up-to-date targetQuestions preference across both records
  const resolveTargetPreference = (): { targetQuestions: number; configUpdatedAt?: number } => {
    if (local && cloud) {
      const localExplicitCfg = typeof local.configUpdatedAt === 'number' && local.configUpdatedAt > 0;
      const cloudExplicitCfg = typeof cloud.configUpdatedAt === 'number' && cloud.configUpdatedAt > 0;

      if (localExplicitCfg && cloudExplicitCfg) {
        if ((cloud.configUpdatedAt as number) > (local.configUpdatedAt as number)) {
          return { targetQuestions: cloud.targetQuestions, configUpdatedAt: cloud.configUpdatedAt };
        }
        if ((local.configUpdatedAt as number) > (cloud.configUpdatedAt as number)) {
          return { targetQuestions: local.targetQuestions, configUpdatedAt: local.configUpdatedAt };
        }
      } else if (cloudExplicitCfg && !localExplicitCfg) {
        return { targetQuestions: cloud.targetQuestions, configUpdatedAt: cloud.configUpdatedAt };
      } else if (localExplicitCfg && !cloudExplicitCfg) {
        return { targetQuestions: local.targetQuestions, configUpdatedAt: local.configUpdatedAt };
      }

      // Neither side has explicit configUpdatedAt (legacy states): preserve non-default choice first
      if (cloud.targetQuestions !== DEFAULT_DAILY_TARGET && local.targetQuestions === DEFAULT_DAILY_TARGET) {
        return { targetQuestions: cloud.targetQuestions, configUpdatedAt: cloud.configUpdatedAt };
      }
      if (local.targetQuestions !== DEFAULT_DAILY_TARGET && cloud.targetQuestions === DEFAULT_DAILY_TARGET) {
        return { targetQuestions: local.targetQuestions, configUpdatedAt: local.configUpdatedAt };
      }

      const localTs = local.lastUpdated ?? 0;
      const cloudTs = cloud.lastUpdated ?? 0;
      if (cloudTs > localTs) {
        return { targetQuestions: cloud.targetQuestions, configUpdatedAt: cloud.configUpdatedAt };
      }
      return { targetQuestions: local.targetQuestions, configUpdatedAt: local.configUpdatedAt };
    }
    if (local) {
      return { targetQuestions: local.targetQuestions, configUpdatedAt: local.configUpdatedAt };
    }
    if (cloud) {
      return { targetQuestions: cloud.targetQuestions, configUpdatedAt: cloud.configUpdatedAt };
    }
    return { targetQuestions: DEFAULT_DAILY_TARGET };
  };

  const { targetQuestions, configUpdatedAt } = resolveTargetPreference();

  if (localIsToday && cloudIsToday && local && cloud) {
    return {
      date: todayStr,
      targetQuestions,
      questionsSolvedToday: Math.max(local.questionsSolvedToday, cloud.questionsSolvedToday),
      isRewardClaimed: Boolean(local.isRewardClaimed || cloud.isRewardClaimed),
      lastUpdated: Math.max(local.lastUpdated || 0, cloud.lastUpdated || 0, Date.now()),
      ...(configUpdatedAt !== undefined ? { configUpdatedAt } : {}),
    };
  }

  if (localIsToday && local) {
    return {
      date: todayStr,
      targetQuestions,
      questionsSolvedToday: local.questionsSolvedToday,
      isRewardClaimed: local.isRewardClaimed,
      lastUpdated: Math.max(local.lastUpdated || 0, Date.now()),
      ...(configUpdatedAt !== undefined ? { configUpdatedAt } : {}),
    };
  }

  if (cloudIsToday && cloud) {
    return {
      date: todayStr,
      targetQuestions,
      questionsSolvedToday: cloud.questionsSolvedToday,
      isRewardClaimed: cloud.isRewardClaimed,
      lastUpdated: Math.max(cloud.lastUpdated || 0, Date.now()),
      ...(configUpdatedAt !== undefined ? { configUpdatedAt } : {}),
    };
  }

  return {
    date: todayStr,
    targetQuestions,
    questionsSolvedToday: 0,
    isRewardClaimed: false,
    lastUpdated: Date.now(),
    ...(configUpdatedAt !== undefined ? { configUpdatedAt } : {}),
  };
}

export function areDailyTargetStatesEqual(
  a: DailyTargetState | null | undefined,
  b: DailyTargetState | null | undefined
): boolean {
  if (!a && !b) return true;
  if (!a || !b) return false;
  return (
    a.date === b.date &&
    a.targetQuestions === b.targetQuestions &&
    a.questionsSolvedToday === b.questionsSolvedToday &&
    Boolean(a.isRewardClaimed) === Boolean(b.isRewardClaimed)
  );
}

function persistTargetConfigSilently(
  targetQuestions: number,
  targetUid: string | null,
  updatedAt?: number
): void {
  if (typeof window === 'undefined') return;
  try {
    if (!window.localStorage) return;
    const sanitized = clampDailyTargetQuestions(targetQuestions);
    localStorage.setItem(
      getDailyTargetConfigStorageKey(targetUid),
      JSON.stringify({
        targetQuestions: sanitized,
        ...(typeof updatedAt === 'number' && updatedAt > 0 ? { updatedAt } : {}),
      })
    );
    if (targetUid) {
      localStorage.removeItem(LEGACY_STORAGE_KEY_DAILY_TARGET_CONFIG);
    }
  } catch {
    // ignore storage errors
  }
}

export function getDailyTargetConfig(uid?: string | null): DailyTargetConfig {
  const targetUid = normalizeTargetUid(uid);
  if (typeof window !== 'undefined') {
    try {
      if (window.localStorage) {
        const raw = localStorage.getItem(getDailyTargetConfigStorageKey(targetUid));
        if (raw) {
          const parsed = JSON.parse(raw);
          const target = clampDailyTargetQuestions(parsed.targetQuestions);
          const updatedAt =
            typeof parsed.updatedAt === 'number' && Number.isFinite(parsed.updatedAt)
              ? parsed.updatedAt
              : undefined;
          return { targetQuestions: target, ...(updatedAt !== undefined ? { updatedAt } : {}) };
        }
      }
    } catch {
      // fallback
    }
  }
  return { targetQuestions: DEFAULT_DAILY_TARGET };
}

export function saveDailyTargetConfig(config: DailyTargetConfig, uid?: string | null): DailyTargetState {
  const targetUid = normalizeTargetUid(uid);
  const sanitizedTarget = clampDailyTargetQuestions(config.targetQuestions);
  const now = Date.now();
  persistTargetConfigSilently(sanitizedTarget, targetUid, now);

  const state = getDailyTargetState(targetUid);
  const updated: DailyTargetState = {
    ...state,
    targetQuestions: sanitizedTarget,
    configUpdatedAt: now,
    lastUpdated: now,
  };
  saveDailyTargetState(updated, targetUid, { source: 'local', immediateSync: true });
  return updated;
}

/**
 * Pure read of today's Daily Target state for the active (or specified) user.
 * Never dispatches DOM events during render; silently initializes a new day record if needed.
 */
export function getDailyTargetState(uid?: string | null): DailyTargetState {
  const today = getDailyTargetTodayDateString();
  const targetUid = normalizeTargetUid(uid);
  const config = getDailyTargetConfig(targetUid);
  let readFailed = false;

  if (typeof window !== 'undefined') {
    try {
      const storage = window.localStorage;
      if (storage) {
        const raw = storage.getItem(getDailyTargetStateStorageKey(targetUid));
        if (raw) {
          const parsed = sanitizeDailyTargetState(JSON.parse(raw), config.targetQuestions);
          if (!parsed) {
            readFailed = true;
          } else if (parsed.date === today) {
            // Keep config & state targetQuestions synchronized using the newer timestamp
            const cfgTs = config.updatedAt ?? 0;
            const stateCfgTs = parsed.configUpdatedAt ?? 0;
            if (cfgTs > stateCfgTs && config.targetQuestions !== parsed.targetQuestions) {
              parsed.targetQuestions = config.targetQuestions;
              parsed.configUpdatedAt = cfgTs;
            }
            return parsed;
          }
        }
      } else {
        readFailed = true;
      }
    } catch {
      readFailed = true;
    }
  }

  const fresh: DailyTargetState = {
    date: today,
    targetQuestions: config.targetQuestions,
    questionsSolvedToday: 0,
    isRewardClaimed: false,
    lastUpdated: Date.now(),
    ...(config.updatedAt !== undefined ? { configUpdatedAt: config.updatedAt } : {}),
  };

  // Persist silently without dispatching events during a render-phase read,
  // ONLY when storage read succeeded (never overwrite existing progress on read/parse failure).
  if (!readFailed) {
    saveDailyTargetState(fresh, targetUid, { silent: true, source: 'local' });
  }
  return fresh;
}

export function saveDailyTargetState(
  state: DailyTargetState,
  uid?: string | null,
  options?: {
    silent?: boolean;
    source?: DailyTargetUpdateSource;
    immediateSync?: boolean;
  }
): DailyTargetState {
  const targetUid = normalizeTargetUid(uid);
  const source: DailyTargetUpdateSource = options?.source || 'local';
  const today = getDailyTargetTodayDateString();
  const config = getDailyTargetConfig(targetUid);
  let nextState = sanitizeDailyTargetState(state, config.targetQuestions) || {
    date: today,
    targetQuestions: config.targetQuestions,
    questionsSolvedToday: 0,
    isRewardClaimed: false,
    lastUpdated: Date.now(),
  };

  // Anti-regression guard: a cloud hydration write must NEVER overwrite higher same-day local progress
  if (source === 'cloud' && typeof window !== 'undefined') {
    try {
      if (window.localStorage) {
        const existingRaw = localStorage.getItem(getDailyTargetStateStorageKey(targetUid));
        if (existingRaw) {
          const existing = sanitizeDailyTargetState(JSON.parse(existingRaw), config.targetQuestions);
          if (existing && existing.date === nextState.date) {
            nextState = mergeDailyTargetStates(existing, nextState, nextState.date);
          }
        }
      }
    } catch {
      // ignore
    }
  }

  if (typeof window !== 'undefined') {
    try {
      if (window.localStorage) {
        localStorage.setItem(getDailyTargetStateStorageKey(targetUid), JSON.stringify(nextState));
        // Keep config storage synced with state's targetQuestions so cloud target preferences stick
        persistTargetConfigSilently(
          nextState.targetQuestions,
          targetUid,
          nextState.configUpdatedAt ?? nextState.lastUpdated
        );
        if (targetUid) {
          localStorage.removeItem(LEGACY_STORAGE_KEY_DAILY_TARGET_STATE);
        }
      }
    } catch {
      // ignore storage errors
    }
    if (!options?.silent) {
      const detail: DailyTargetUpdatedEventDetail = {
        ...nextState,
        __source: source,
        __uid: targetUid,
        __immediateSync: Boolean(options?.immediateSync),
      };
      window.dispatchEvent(new CustomEvent('daily-target-updated', { detail }));
    }
  }

  return nextState;
}

export function recordQuestionSolvedForDailyTarget(
  count: number = 1,
  uid?: string | null
): DailyTargetState {
  const increment = Math.max(0, Math.floor(Number(count) || 0));
  const targetUid = normalizeTargetUid(uid);
  const state = getDailyTargetState(targetUid);
  if (increment === 0) return state;

  const prevSolved = state.questionsSolvedToday;
  const nextSolved = prevSolved + increment;
  const crossedGoal = prevSolved < state.targetQuestions && nextSolved >= state.targetQuestions;

  const updated: DailyTargetState = {
    ...state,
    questionsSolvedToday: nextSolved,
    lastUpdated: Date.now(),
  };
  saveDailyTargetState(updated, targetUid, {
    source: 'local',
    immediateSync: crossedGoal,
  });

  // GA4 Tracking: 10 legitimate questions answered milestone (once per day)
  checkAndTrackQuestion10(updated.questionsSolvedToday);

  // GA4 Tracking: Daily goal crossed target (e.g. 29 -> 30, once per day)
  if (crossedGoal) {
    checkAndTrackDailyGoalComplete(updated.targetQuestions);
  }

  return updated;
}

/**
 * Raises today's `questionsSolvedToday` up to a verified activity floor (e.g. completed Daily Challenge
 * answered count + today's recorded PYQ/battle attempts) if local/cloud state ever fell behind.
 * Never lowers progress and never fabricates counts beyond verified today activity.
 */
export function reconcileDailyTargetFloor(
  minSolvedToday: number,
  uid?: string | null,
  options?: { immediateSync?: boolean; source?: DailyTargetUpdateSource }
): { state: DailyTargetState; changed: boolean } {
  const safeMin = Math.max(0, Math.floor(Number(minSolvedToday) || 0));
  const targetUid = normalizeTargetUid(uid);
  const current = getDailyTargetState(targetUid);

  if (safeMin <= current.questionsSolvedToday) {
    return { state: current, changed: false };
  }

  const healed: DailyTargetState = {
    ...current,
    questionsSolvedToday: safeMin,
    lastUpdated: Math.max(current.lastUpdated || 0, Date.now()),
  };
  saveDailyTargetState(healed, targetUid, {
    source: options?.source ?? 'local',
    immediateSync: Boolean(options?.immediateSync),
  });
  return { state: healed, changed: true };
}

export function claimDailyTargetReward(
  uid?: string | null
): { success: boolean; rewardLP: number; state: DailyTargetState } {
  const targetUid = normalizeTargetUid(uid);
  const state = getDailyTargetState(targetUid);
  const isReached = state.questionsSolvedToday >= state.targetQuestions;

  if (!isReached || state.isRewardClaimed) {
    return { success: false, rewardLP: 0, state };
  }

  const updated: DailyTargetState = {
    ...state,
    isRewardClaimed: true,
    lastUpdated: Date.now(),
  };
  saveDailyTargetState(updated, targetUid, {
    source: 'local',
    immediateSync: true,
  });

  const totalRewardLP = computeDailyTargetRewardLP(updated.targetQuestions);
  return { success: true, rewardLP: totalRewardLP, state: updated };
}

export function getTimeUntilMidnight(): { hours: number; minutes: number; seconds: number; formatted: string } {
  const now = new Date();
  const midnight = new Date(now);
  midnight.setHours(24, 0, 0, 0);

  const diffMs = Math.max(0, midnight.getTime() - now.getTime());
  const totalSeconds = Math.floor(diffMs / 1000);

  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;

  const formatted = `${String(hours).padStart(2, '0')}h ${String(minutes).padStart(2, '0')}m ${String(seconds).padStart(2, '0')}s`;

  return { hours, minutes, seconds, formatted };
}

/**
 * Resets daily target state and config upon sign out so guest starts fresh
 */
export function resetDailyTargetState(uid?: string | null): void {
  try {
    if (uid) {
      localStorage.removeItem(getDailyTargetStateStorageKey(uid));
      localStorage.removeItem(getDailyTargetConfigStorageKey(uid));
    } else {
      localStorage.removeItem(getDailyTargetStateStorageKey('guest'));
      localStorage.removeItem(getDailyTargetConfigStorageKey('guest'));
    }
    localStorage.removeItem(LEGACY_STORAGE_KEY_DAILY_TARGET_STATE);
    localStorage.removeItem(LEGACY_STORAGE_KEY_DAILY_TARGET_CONFIG);
    if (typeof window !== 'undefined') {
      const fresh = getDailyTargetState(null);
      const detail: DailyTargetUpdatedEventDetail = {
        ...fresh,
        __source: 'reset',
        __uid: null,
      };
      window.dispatchEvent(new CustomEvent('daily-target-updated', { detail }));
    }
  } catch {
    // ignore
  }
}
