import { Browser } from '@capacitor/browser';
import { isAndroidCapacitor } from '../utils/platform';
import { getTodayDateString } from '../utils/streakManager';
import { AD_COOLDOWN_MS, getLastAdTimestamp } from './studyVipPromoService';

export const PLAY_STORE_REVIEW_URL =
  'https://play.google.com/store/apps/details?id=in.vocabclash.twa&pcampaignid=web_share';

export const PLAY_STORE_REVIEW_STORAGE_KEY = 'vocabclash_play_store_review_v1';
export const REQUIRED_USAGE_DAYS_BEFORE_PROMPT = 5;
export const SNOOZE_INTERVAL_DAYS = 5;

export type PlayStoreReviewStatus = 'pending' | 'snoozed' | 'rated' | 'declined';

export interface PlayStoreReviewState {
  /** Distinct local calendar dates (YYYY-MM-DD) the mobile app was actively used */
  activeDates: string[];
  status: PlayStoreReviewStatus;
  snoozedAtDate: string | null;
  snoozedAtTimestamp: number | null;
  lastShownDate: string | null;
  shownCount: number;
  resolvedAtTimestamp: number | null;
}

const VALID_YMD_REGEX = /^\d{4}-\d{2}-\d{2}$/;
const MAX_STORED_DATES = 120;

/**
 * Strictly true only inside the VocabClash Android mobile app (Capacitor or Play Store TWA),
 * never on the regular desktop or mobile web browser.
 */
export function isVocabClashMobileApp(): boolean {
  if (typeof window === 'undefined') return false;
  if (isAndroidCapacitor()) return true;

  // Include Play-distributed TWA runtime strictly (never generic Chrome mobile browser)
  try {
    if (
      typeof document !== 'undefined' &&
      typeof document.referrer === 'string' &&
      document.referrer.includes('android-app://in.vocabclash.twa')
    ) {
      return true;
    }
    if ('getDigitalGoodsService' in window && typeof (window as any).getDigitalGoodsService === 'function') {
      return true;
    }
  } catch {
    // ignore environment probe errors
  }

  return false;
}

/**
 * Parses a YYYY-MM-DD string into UTC midnight milliseconds to compute exact calendar day diffs
 * without daylight-saving drift.
 */
export function diffLocalCalendarDays(fromYmd: string, toYmd: string): number {
  if (!VALID_YMD_REGEX.test(fromYmd) || !VALID_YMD_REGEX.test(toYmd)) {
    return 0;
  }
  const [fy, fm, fd] = fromYmd.split('-').map(Number);
  const [ty, tm, td] = toYmd.split('-').map(Number);
  const fromUtc = Date.UTC(fy, fm - 1, fd);
  const toUtc = Date.UTC(ty, tm - 1, td);
  return Math.round((toUtc - fromUtc) / 86_400_000);
}

function createDefaultState(): PlayStoreReviewState {
  return {
    activeDates: [],
    status: 'pending',
    snoozedAtDate: null,
    snoozedAtTimestamp: null,
    lastShownDate: null,
    shownCount: 0,
    resolvedAtTimestamp: null,
  };
}

function sanitizeActiveDates(rawDates: unknown): string[] {
  if (!Array.isArray(rawDates)) return [];
  const unique = new Set<string>();
  for (const item of rawDates) {
    if (typeof item === 'string' && VALID_YMD_REGEX.test(item)) {
      unique.add(item);
    }
  }
  const sorted = Array.from(unique).sort();
  if (sorted.length > MAX_STORED_DATES) {
    return sorted.slice(sorted.length - MAX_STORED_DATES);
  }
  return sorted;
}

export function getPlayStoreReviewState(): PlayStoreReviewState {
  if (typeof window === 'undefined') {
    return createDefaultState();
  }

  try {
    const raw = localStorage.getItem(PLAY_STORE_REVIEW_STORAGE_KEY);
    if (!raw) {
      return createDefaultState();
    }
    const parsed = JSON.parse(raw);
    const status: PlayStoreReviewStatus =
      parsed?.status === 'snoozed' || parsed?.status === 'rated' || parsed?.status === 'declined'
        ? parsed.status
        : 'pending';

    return {
      activeDates: sanitizeActiveDates(parsed?.activeDates),
      status,
      snoozedAtDate:
        typeof parsed?.snoozedAtDate === 'string' && VALID_YMD_REGEX.test(parsed.snoozedAtDate)
          ? parsed.snoozedAtDate
          : null,
      snoozedAtTimestamp:
        typeof parsed?.snoozedAtTimestamp === 'number' && Number.isFinite(parsed.snoozedAtTimestamp)
          ? parsed.snoozedAtTimestamp
          : null,
      lastShownDate:
        typeof parsed?.lastShownDate === 'string' && VALID_YMD_REGEX.test(parsed.lastShownDate)
          ? parsed.lastShownDate
          : null,
      shownCount: Math.max(0, Number(parsed?.shownCount) || 0),
      resolvedAtTimestamp:
        typeof parsed?.resolvedAtTimestamp === 'number' && Number.isFinite(parsed.resolvedAtTimestamp)
          ? parsed.resolvedAtTimestamp
          : null,
    };
  } catch {
    return createDefaultState();
  }
}

export function savePlayStoreReviewState(state: PlayStoreReviewState): void {
  if (typeof window === 'undefined') return;
  try {
    localStorage.setItem(PLAY_STORE_REVIEW_STORAGE_KEY, JSON.stringify(state));
  } catch (err) {
    console.warn('[PlayStoreReview] Failed to persist local state:', err);
  }
}

/**
 * Records today's local date as an active usage day when running inside the mobile app.
 * Returns the updated state. Does nothing on standard web browsers.
 */
export function recordMobileAppUsageDay(
  todayDateStr?: string,
  options?: { forceMobile?: boolean }
): PlayStoreReviewState {
  const current = getPlayStoreReviewState();
  const isMobile = options?.forceMobile ?? isVocabClashMobileApp();
  if (!isMobile) {
    return current;
  }

  const today = todayDateStr && VALID_YMD_REGEX.test(todayDateStr) ? todayDateStr : getTodayDateString();
  if (current.activeDates.includes(today)) {
    return current;
  }

  const nextDates = sanitizeActiveDates([...current.activeDates, today]);
  const updated: PlayStoreReviewState = {
    ...current,
    activeDates: nextDates,
  };
  savePlayStoreReviewState(updated);
  return updated;
}

/**
 * Evaluates whether the Play Store rating prompt should be shown right now.
 * - Strictly mobile app only
 * - Shows starting on the 5th distinct usage day (Days 1-4 stay quiet)
 * - If user tapped "Later", waits 5 full days before showing again
 * - Never shows twice on the same calendar day
 * - Never shows if user already tapped "Let's go" or "No"
 * - Avoids colliding right on top of an ad / Study Break banner
 */
export function isPlayStoreReviewEligible(
  todayDateStr?: string,
  options?: { forceMobile?: boolean; ignoreAdCooldown?: boolean }
): boolean {
  const isMobile = options?.forceMobile ?? isVocabClashMobileApp();
  if (!isMobile) {
    return false;
  }

  const today = todayDateStr && VALID_YMD_REGEX.test(todayDateStr) ? todayDateStr : getTodayDateString();
  const state = recordMobileAppUsageDay(today, { forceMobile: isMobile });

  if (state.status === 'rated' || state.status === 'declined') {
    return false;
  }

  if (state.lastShownDate === today) {
    return false;
  }

  if (!options?.ignoreAdCooldown) {
    const lastAdTs = getLastAdTimestamp();
    if (lastAdTs > 0 && Date.now() - lastAdTs < AD_COOLDOWN_MS) {
      return false;
    }
  }

  if (state.status === 'pending') {
    return state.activeDates.length >= REQUIRED_USAGE_DAYS_BEFORE_PROMPT;
  }

  // state.status === 'snoozed' ("Later" pressed previously)
  if (!state.snoozedAtDate) {
    return state.activeDates.length >= REQUIRED_USAGE_DAYS_BEFORE_PROMPT;
  }

  const daysSinceSnooze = diffLocalCalendarDays(state.snoozedAtDate, today);
  return daysSinceSnooze >= SNOOZE_INTERVAL_DAYS;
}

/**
 * Records that the popup has been presented today so it cannot spam multiple times in one day.
 */
export function markPlayStoreReviewShown(todayDateStr?: string): PlayStoreReviewState {
  const current = getPlayStoreReviewState();
  const today = todayDateStr && VALID_YMD_REGEX.test(todayDateStr) ? todayDateStr : getTodayDateString();
  const updated: PlayStoreReviewState = {
    ...current,
    lastShownDate: today,
    shownCount: current.shownCount + 1,
  };
  savePlayStoreReviewState(updated);
  return updated;
}

/**
 * User tapped "Later" — snoozes for 5 days, then re-prompts from the 5th day onward.
 */
export function snoozePlayStoreReview(todayDateStr?: string): PlayStoreReviewState {
  const current = getPlayStoreReviewState();
  const today = todayDateStr && VALID_YMD_REGEX.test(todayDateStr) ? todayDateStr : getTodayDateString();
  const updated: PlayStoreReviewState = {
    ...current,
    status: 'snoozed',
    snoozedAtDate: today,
    snoozedAtTimestamp: Date.now(),
    lastShownDate: today,
  };
  savePlayStoreReviewState(updated);
  return updated;
}

/**
 * User tapped "No" — permanently opts out of future rating popups.
 */
export function declinePlayStoreReview(todayDateStr?: string): PlayStoreReviewState {
  const current = getPlayStoreReviewState();
  const today = todayDateStr && VALID_YMD_REGEX.test(todayDateStr) ? todayDateStr : getTodayDateString();
  const updated: PlayStoreReviewState = {
    ...current,
    status: 'declined',
    lastShownDate: today,
    resolvedAtTimestamp: Date.now(),
  };
  savePlayStoreReviewState(updated);
  return updated;
}

/**
 * User tapped "Let's go" — marks as rated so we stop prompting and opens Play Store listing.
 */
export async function acceptPlayStoreReviewAndOpenStore(
  todayDateStr?: string
): Promise<PlayStoreReviewState> {
  const current = getPlayStoreReviewState();
  const today = todayDateStr && VALID_YMD_REGEX.test(todayDateStr) ? todayDateStr : getTodayDateString();
  const updated: PlayStoreReviewState = {
    ...current,
    status: 'rated',
    lastShownDate: today,
    resolvedAtTimestamp: Date.now(),
  };
  savePlayStoreReviewState(updated);

  await openPlayStoreListing();
  return updated;
}

/**
 * Opens the VocabClash Google Play listing directly in the native Play Store app when available,
 * falling back gracefully to Capacitor Browser or standard window.open.
 */
export async function openPlayStoreListing(): Promise<void> {
  if (typeof window === 'undefined') return;

  if (isAndroidCapacitor()) {
    try {
      // Android system intent hands play.google.com app links straight to Google Play Store app
      const opened = window.open(PLAY_STORE_REVIEW_URL, '_system');
      if (opened !== null) {
        return;
      }
    } catch {
      // fall through to Browser plugin
    }

    try {
      await Browser.open({ url: PLAY_STORE_REVIEW_URL, presentationStyle: 'popover' });
      return;
    } catch (err) {
      console.warn('[PlayStoreReview] Browser.open fallback notice:', err);
    }
  }

  try {
    window.open(PLAY_STORE_REVIEW_URL, '_blank', 'noopener,noreferrer');
  } catch (err) {
    console.warn('[PlayStoreReview] window.open fallback notice:', err);
  }
}
