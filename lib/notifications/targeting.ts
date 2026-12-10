import {
  DEFAULT_USER_PREFERENCES,
  NOTIFICATION_CATEGORIES,
  type AudienceType,
  type CampaignCategoryKey,
  type PlatformFilter,
} from './constants.js';
import type { StoredDeviceRegistration } from './store.js';

export type ExamFamily = 'ssc' | 'banking' | 'defence' | 'dsssb';

export interface UserNotificationPrefsRecord {
  uid: string;
  masterEnabled: boolean;
  categories: {
    dailyPractice: boolean;
    streakReminders: boolean;
    mistakeVaultRevision: boolean;
    newPyqExamAlerts: boolean;
    duelsChallenges: boolean;
    productUpdates: boolean;
    offersPromotions: boolean;
  };
  preferredTimeWindow: string;
  frequency: 'daily' | '3_per_week' | 'important_only' | string;
  quietHoursStart: number;
  quietHoursEnd: number;
  timezone: string;
}

export interface UserProfileRecord {
  uid: string;
  email?: string;
  displayName?: string;
  targetExam?: string | null;
  lastActivityAt?: number | null;
}

/**
 * Matches ONLY explicit saved targetExam strings on users/{uid}.
 * Never fabricates or defaults missing targetExam values.
 */
export function matchExamFamily(targetExam: unknown, family: ExamFamily): boolean {
  if (typeof targetExam !== 'string') return false;
  const trimmed = targetExam.trim();
  if (!trimmed) return false;

  switch (family) {
    case 'ssc':
      return /\bssc\b/i.test(trimmed);
    case 'banking':
      return /\b(bank|banking|sbi|ibps|rbi|nabard|sebi|lic)\b/i.test(trimmed);
    case 'defence':
      return /\b(cds|nda|afcat|capf|defence|defense)\b/i.test(trimmed);
    case 'dsssb':
      return /\bdsssb\b/i.test(trimmed);
    default:
      return false;
  }
}

/**
 * Evaluates verified inactivity based ONLY on explicit numeric activity timestamps
 * (streak.lastActiveTimestamp or updatedAt > 0). Users lacking reliable activity timestamps
 * are excluded (never fabricated).
 */
export function isUserVerifiedInactive(
  lastActivityAt: unknown,
  nowMs: number,
  thresholdDays = 7
): boolean {
  if (typeof lastActivityAt !== 'number' || !Number.isFinite(lastActivityAt) || lastActivityAt <= 0) {
    return false;
  }
  const thresholdMs = thresholdDays * 24 * 60 * 60 * 1000;
  return nowMs - lastActivityAt >= thresholdMs;
}

/**
 * Returns local hour (0..23) in the user's IANA timezone, falling back to Asia/Kolkata.
 */
export function getLocalHourInTimezone(nowMs: number, timezone?: string): number {
  const tz = typeof timezone === 'string' && timezone.trim() ? timezone.trim() : 'Asia/Kolkata';
  try {
    const formatted = new Intl.DateTimeFormat('en-US', {
      timeZone: tz,
      hour: 'numeric',
      hour12: false,
    }).format(new Date(nowMs));
    const parsed = Number.parseInt(formatted, 10);
    if (Number.isFinite(parsed)) {
      return parsed === 24 ? 0 : parsed % 24;
    }
  } catch {
    // Fallback to IST (UTC+5:30)
  }
  const istDate = new Date(nowMs + 330 * 60 * 1000);
  return istDate.getUTCHours();
}

/**
 * Checks whether nowMs falls within [quietHoursStart, quietHoursEnd) in the given timezone.
 * Supports overnight windows (e.g. 22 -> 7) and daytime windows (e.g. 13 -> 15).
 */
export function isWithinQuietHours(
  nowMs: number,
  quietHoursStart: number,
  quietHoursEnd: number,
  timezone?: string
): boolean {
  const start = Number.isInteger(quietHoursStart) ? quietHoursStart : 22;
  const end = Number.isInteger(quietHoursEnd) ? quietHoursEnd : 7;
  if (start === end) return false;

  const hour = getLocalHourInTimezone(nowMs, timezone);
  if (start > end) {
    // Overnight window, e.g. 22:00 to 07:00
    return hour >= start || hour < end;
  }
  return hour >= start && hour < end;
}

export interface AntiSpamEvaluation {
  inboxAllowed: boolean;
  pushAllowed: boolean;
  suppressionReason:
    | null
    | 'master_disabled'
    | 'category_opted_out'
    | 'frequency_important_only'
    | 'quiet_hours'
    | 'daily_cap_reached'
    | 'weekly_cap_reached';
}

/**
 * Evaluates user notification preferences, quiet hours (default 10 PM – 7 AM),
 * and frequency limits (default max 1 non-essential push/day and 3/week unless user selects daily).
 */
export function evaluateAntiSpamPolicy(params: {
  prefs?: Partial<UserNotificationPrefsRecord> | null;
  category: CampaignCategoryKey;
  recentNonEssentialPushTimestamps: number[];
  nowMs: number;
  bypassQuietAndCapsForAdminTest?: boolean;
}): AntiSpamEvaluation {
  const catSpec = NOTIFICATION_CATEGORIES[params.category] || NOTIFICATION_CATEGORIES.important_updates;
  const prefs: UserNotificationPrefsRecord = {
    uid: params.prefs?.uid || '',
    masterEnabled:
      params.prefs?.masterEnabled !== undefined
        ? params.prefs.masterEnabled
        : DEFAULT_USER_PREFERENCES.masterEnabled,
    categories: {
      ...DEFAULT_USER_PREFERENCES.categories,
      ...(params.prefs?.categories || {}),
    },
    preferredTimeWindow:
      params.prefs?.preferredTimeWindow || DEFAULT_USER_PREFERENCES.preferredTimeWindow,
    frequency: params.prefs?.frequency || DEFAULT_USER_PREFERENCES.frequency,
    quietHoursStart:
      typeof params.prefs?.quietHoursStart === 'number'
        ? params.prefs.quietHoursStart
        : DEFAULT_USER_PREFERENCES.quietHoursStart,
    quietHoursEnd:
      typeof params.prefs?.quietHoursEnd === 'number'
        ? params.prefs.quietHoursEnd
        : DEFAULT_USER_PREFERENCES.quietHoursEnd,
    timezone: params.prefs?.timezone || DEFAULT_USER_PREFERENCES.timezone,
  };

  // 1. Master opt-out (always respected for push; non-essential inbox also skipped)
  if (!prefs.masterEnabled) {
    return {
      inboxAllowed: catSpec.isEssential,
      pushAllowed: false,
      suppressionReason: 'master_disabled',
    };
  }

  // 2. Per-category opt-out (strictly respected)
  const categoryEnabled = prefs.categories[catSpec.preferenceKey] === true;
  if (!categoryEnabled) {
    return {
      inboxAllowed: false,
      pushAllowed: false,
      suppressionReason: 'category_opted_out',
    };
  }

  // Essential updates bypass non-essential frequency caps & quiet hours once opted in
  if (catSpec.isEssential) {
    return {
      inboxAllowed: true,
      pushAllowed: true,
      suppressionReason: null,
    };
  }

  // Explicit admin diagnostic override ONLY for admin/allowlisted test sends (never general broadcasts)
  if (params.bypassQuietAndCapsForAdminTest) {
    return {
      inboxAllowed: true,
      pushAllowed: true,
      suppressionReason: null,
    };
  }

  // 3. Frequency = important_only suppresses non-essential pushes (in-app inbox still receives opted-in item)
  if (prefs.frequency === 'important_only') {
    return {
      inboxAllowed: true,
      pushAllowed: false,
      suppressionReason: 'frequency_important_only',
    };
  }

  // 4. Quiet hours check in user's timezone (default 10 PM – 7 AM)
  if (isWithinQuietHours(params.nowMs, prefs.quietHoursStart, prefs.quietHoursEnd, prefs.timezone)) {
    return {
      inboxAllowed: true,
      pushAllowed: false,
      suppressionReason: 'quiet_hours',
    };
  }

  // 5. Rolling frequency caps for non-essential pushes
  const dayMs = 24 * 60 * 60 * 1000;
  const weekMs = 7 * dayMs;
  const recent24h = params.recentNonEssentialPushTimestamps.filter(
    (ts) => typeof ts === 'number' && params.nowMs - ts < dayMs && ts <= params.nowMs
  );
  const recent7d = params.recentNonEssentialPushTimestamps.filter(
    (ts) => typeof ts === 'number' && params.nowMs - ts < weekMs && ts <= params.nowMs
  );

  // Max 1 non-essential push per 24h for all users
  if (recent24h.length >= 1) {
    return {
      inboxAllowed: true,
      pushAllowed: false,
      suppressionReason: 'daily_cap_reached',
    };
  }

  // Max 3 non-essential pushes per 7d unless user explicitly opted into 'daily'
  const weeklyLimit = prefs.frequency === 'daily' ? 7 : 3;
  if (recent7d.length >= weeklyLimit) {
    return {
      inboxAllowed: true,
      pushAllowed: false,
      suppressionReason: 'weekly_cap_reached',
    };
  }

  return {
    inboxAllowed: true,
    pushAllowed: true,
    suppressionReason: null,
  };
}

export function deviceMatchesPlatformFilter(
  platform: string,
  platformFilter: PlatformFilter
): boolean {
  if (platformFilter === 'android') return platform === 'android_native';
  if (platformFilter === 'web') return platform !== 'android_native';
  return true;
}

/**
 * Deduplicates active device registrations by tokenHash (and installationId)
 * so the same physical token/installation never receives duplicate pushes.
 */
export function deduplicateDevices(
  devices: StoredDeviceRegistration[]
): StoredDeviceRegistration[] {
  const sorted = [...devices].sort((a, b) => (Number(b.lastSeenAt) || 0) - (Number(a.lastSeenAt) || 0));
  const seenTokens = new Set<string>();
  const seenInstallations = new Set<string>();
  const unique: StoredDeviceRegistration[] = [];

  for (const dev of sorted) {
    if (!dev.isActive || !dev.uid || typeof dev.token !== 'string' || dev.token.length < 20) {
      continue;
    }
    const tokenKey = dev.tokenHash || dev.token;
    if (seenTokens.has(tokenKey) || seenInstallations.has(dev.installationId)) {
      continue;
    }
    seenTokens.add(tokenKey);
    seenInstallations.add(dev.installationId);
    unique.push(dev);
  }
  return unique;
}

export function userMatchesAudienceSegment(
  audience: AudienceType,
  profile: UserProfileRecord | null,
  hasActiveAndroid: boolean,
  hasActiveWeb: boolean,
  nowMs: number
): boolean {
  switch (audience) {
    case 'all_opted_in':
      return true;
    case 'all_android':
      return hasActiveAndroid;
    case 'all_web':
      return hasActiveWeb;
    case 'exam_ssc':
      return matchExamFamily(profile?.targetExam, 'ssc');
    case 'exam_banking':
      return matchExamFamily(profile?.targetExam, 'banking');
    case 'exam_defence':
      return matchExamFamily(profile?.targetExam, 'defence');
    case 'exam_dsssb':
      return matchExamFamily(profile?.targetExam, 'dsssb');
    case 'inactive_7d':
      return isUserVerifiedInactive(profile?.lastActivityAt, nowMs, 7);
    default:
      return false;
  }
}
