export const RESUME_RECONCILE_THROTTLE_MS = 90_000;
export const RESUME_SNAPSHOT_FRESH_MS = 45_000;
export const RESUME_ONLINE_FORCE_MIN_GAP_MS = 30_000;

export interface ResumeReconcileDecisionInput {
  uid: string | null | undefined;
  lastReconcileAt: number;
  lastSnapshotAt: number;
  inFlight: boolean;
  force?: boolean;
  online?: boolean;
  hidden?: boolean;
  now?: number;
  throttleMs?: number;
  snapshotFreshMs?: number;
}

/**
 * Prevents redundant profile + Daily Challenge + vault fetches on rapid focus,
 * visibilitychange, online, and tab-switch bursts while still allowing legitimate
 * cross-device reconciles when the real-time listener hasn't recently emitted.
 */
export function shouldRunResumeReconcile(input: ResumeReconcileDecisionInput): boolean {
  if (!input.uid || input.uid === 'default_user') return false;
  if (input.online === false) return false;
  if (!input.force && input.hidden === true) return false;
  if (input.inFlight) return false;

  const now = input.now ?? Date.now();
  const throttleMs = input.throttleMs ?? RESUME_RECONCILE_THROTTLE_MS;
  const snapshotFreshMs = input.snapshotFreshMs ?? RESUME_SNAPSHOT_FRESH_MS;

  if (!input.force) {
    if (input.lastReconcileAt > 0 && now - input.lastReconcileAt < throttleMs) {
      return false;
    }
    if (input.lastSnapshotAt > 0 && now - input.lastSnapshotAt < snapshotFreshMs) {
      return false;
    }
  }
  return true;
}

/**
 * Computes whether an `online` event should bypass the normal 90s resume throttle.
 * Crucially returns false when `lastReconcileAt === 0` so an `online` event firing
 * right after startup doesn't force an immediate duplicate cloud read.
 */
export function shouldForceOnlineReconcile(
  lastReconcileAt: number,
  now: number = Date.now(),
  minGapMs: number = RESUME_ONLINE_FORCE_MIN_GAP_MS
): boolean {
  if (lastReconcileAt <= 0) return false;
  return now - lastReconcileAt > minGapMs;
}
