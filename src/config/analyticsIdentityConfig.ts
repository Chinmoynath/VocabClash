/**
 * GA4 User Classification Configuration (`user_type` user property)
 *
 * Allowed GA4 values (strictly non-PII):
 *   - 'founder'
 *   - 'tester'
 *   - 'customer'
 *
 * Privacy guarantee:
 *   Firebase UIDs and account details are ONLY evaluated locally in the client
 *   to derive the 3-value `user_type` enum. Raw UIDs, emails, and names are
 *   NEVER sent to Google Analytics 4.
 *
 * Configuration options (works on both Web and Capacitor Android):
 *   1. Recommended: set environment variables before building (`npm run build` / `npm run ship`):
 *        VITE_GA_FOUNDER_UIDS="your_firebase_uid"
 *        VITE_GA_TESTER_UIDS="tester_uid_1,tester_uid_2"
 *   2. Or add static Firebase Auth UIDs directly to FOUNDER_FIREBASE_UIDS / TESTER_FIREBASE_UIDS below.
 */

export type AnalyticsUserType = 'founder' | 'tester' | 'customer';

/**
 * Local storage key holding ONLY the non-PII resolved enum ('founder' | 'tester' | 'customer').
 * Read synchronously by index.html BEFORE gtag('config', ...) so early GA4 hits on both
 * Web and Capacitor Android inherit the correct user_type immediately on cold start.
 */
export const ANALYTICS_USER_TYPE_STORAGE_KEY = 'vocabclash_ga4_user_type_v1';

/**
 * Optional local cache of the founder's resolved Firebase UID when no explicit
 * VITE_GA_FOUNDER_UIDS / FOUNDER_FIREBASE_UIDS has been configured yet.
 * Never transmitted to GA4.
 */
const FOUNDER_UID_BOOTSTRAP_STORAGE_KEY = 'vocabclash_ga4_founder_uid_v1';
const FOUNDER_BOOTSTRAP_EMAIL = 'nathchinmoy777@gmail.com';

/**
 * Static Founder Firebase Auth UIDs (optional — can also be supplied via VITE_GA_FOUNDER_UIDS).
 */
export const FOUNDER_FIREBASE_UIDS: readonly string[] = [
  // Add your Firebase Authentication UID here (or set VITE_GA_FOUNDER_UIDS in .env / Vercel)
];

/**
 * Static Tester Firebase Auth UIDs (optional — can also be supplied via VITE_GA_TESTER_UIDS).
 */
export const TESTER_FIREBASE_UIDS: readonly string[] = [
  // Add tester Firebase Authentication UIDs here (or set VITE_GA_TESTER_UIDS in .env / Vercel)
];

export interface AnalyticsAuthIdentity {
  uid?: string | null;
  isAnonymous?: boolean | null;
  email?: string | null;
}

const VALID_ANALYTICS_USER_TYPES: ReadonlySet<AnalyticsUserType> = new Set([
  'founder',
  'tester',
  'customer',
]);

function readViteEnvString(key: string): string {
  try {
    const env =
      typeof import.meta !== 'undefined' && (import.meta as { env?: Record<string, unknown> }).env
        ? (import.meta as { env: Record<string, unknown> }).env
        : undefined;
    const raw = env?.[key];
    return typeof raw === 'string' ? raw : '';
  } catch {
    return '';
  }
}

export function parseUidList(raw?: string | null): string[] {
  if (!raw || typeof raw !== 'string') return [];
  return raw
    .split(/[\s,;]+/)
    .map((entry) => entry.trim())
    .filter((entry) => entry.length > 0 && !entry.startsWith('YOUR_'));
}

function readBootstrappedFounderUid(): string | null {
  if (typeof window === 'undefined') return null;
  try {
    const uid = window.localStorage.getItem(FOUNDER_UID_BOOTSTRAP_STORAGE_KEY);
    return uid && uid.trim().length > 0 ? uid.trim() : null;
  } catch {
    return null;
  }
}

function persistBootstrappedFounderUid(uid: string): void {
  if (typeof window === 'undefined' || !uid) return;
  try {
    window.localStorage.setItem(FOUNDER_UID_BOOTSTRAP_STORAGE_KEY, uid);
  } catch {
    // Ignore storage failures in restricted webviews/private browsing
  }
}

export function isValidAnalyticsUserType(value: unknown): value is AnalyticsUserType {
  return typeof value === 'string' && VALID_ANALYTICS_USER_TYPES.has(value as AnalyticsUserType);
}

export function readCachedAnalyticsUserType(): AnalyticsUserType {
  if (typeof window === 'undefined') return 'customer';
  try {
    const cached = window.localStorage.getItem(ANALYTICS_USER_TYPE_STORAGE_KEY);
    return isValidAnalyticsUserType(cached) ? cached : 'customer';
  } catch {
    return 'customer';
  }
}

export function writeCachedAnalyticsUserType(userType: AnalyticsUserType): void {
  if (typeof window === 'undefined') return;
  if (!isValidAnalyticsUserType(userType)) return;
  try {
    window.localStorage.setItem(ANALYTICS_USER_TYPE_STORAGE_KEY, userType);
  } catch {
    // Ignore storage failures in restricted webviews/private browsing
  }
}

export function getExplicitFounderUids(): Set<string> {
  const uids = new Set<string>();
  for (const uid of FOUNDER_FIREBASE_UIDS) {
    const clean = uid.trim();
    if (clean) uids.add(clean);
  }
  for (const uid of parseUidList(readViteEnvString('VITE_GA_FOUNDER_UIDS'))) {
    uids.add(uid);
  }
  for (const uid of parseUidList(readViteEnvString('VITE_GA_FOUNDER_UID'))) {
    uids.add(uid);
  }
  return uids;
}

export function getConfiguredFounderUids(): Set<string> {
  const explicit = getExplicitFounderUids();
  if (explicit.size > 0) {
    return explicit;
  }
  const bootstrapped = readBootstrappedFounderUid();
  if (bootstrapped) {
    explicit.add(bootstrapped);
  }
  return explicit;
}

export function getConfiguredTesterUids(): Set<string> {
  const uids = new Set<string>();
  for (const uid of TESTER_FIREBASE_UIDS) {
    const clean = uid.trim();
    if (clean) uids.add(clean);
  }
  for (const uid of parseUidList(readViteEnvString('VITE_GA_TESTER_UIDS'))) {
    uids.add(uid);
  }
  return uids;
}

function isGuestOrInvalidUid(uid?: string | null): boolean {
  if (!uid || typeof uid !== 'string') return true;
  const clean = uid.trim();
  return clean.length === 0 || clean === 'default_user' || clean.startsWith('guest_');
}

/**
 * Classifies a Firebase Authentication UID into 'founder' | 'tester' | 'customer'.
 * Precedence: founder > tester > customer.
 */
export function resolveAnalyticsUserTypeFromUid(
  uid?: string | null,
  overrides?: { founderUids?: ReadonlySet<string>; testerUids?: ReadonlySet<string> }
): AnalyticsUserType {
  if (isGuestOrInvalidUid(uid)) {
    return 'customer';
  }

  const cleanUid = (uid as string).trim();
  const founderUids = overrides?.founderUids ?? getConfiguredFounderUids();
  if (founderUids.has(cleanUid)) {
    return 'founder';
  }

  const testerUids = overrides?.testerUids ?? getConfiguredTesterUids();
  if (testerUids.has(cleanUid)) {
    return 'tester';
  }

  return 'customer';
}

/**
 * Classifies a Firebase Auth user (or null/logged-out visitor) into
 * 'founder' | 'tester' | 'customer'.
 *
 * Anonymous users, transient guest accounts (@guest.vocabclash.internal),
 * regular signed-in users, and logged-out visitors all resolve to 'customer'.
 */
export function resolveAnalyticsUserType(
  user?: AnalyticsAuthIdentity | null,
  overrides?: { founderUids?: ReadonlySet<string>; testerUids?: ReadonlySet<string> }
): AnalyticsUserType {
  if (!user || user.isAnonymous === true) {
    return 'customer';
  }

  if (isGuestOrInvalidUid(user.uid)) {
    return 'customer';
  }

  const cleanUid = (user.uid as string).trim();
  const cleanEmail = typeof user.email === 'string' ? user.email.trim().toLowerCase() : '';

  if (cleanEmail.endsWith('@guest.vocabclash.internal')) {
    return 'customer';
  }

  const byUid = resolveAnalyticsUserTypeFromUid(cleanUid, overrides);
  if (byUid === 'founder') {
    return 'founder';
  }

  // Zero-config bridge: if explicit founder UIDs haven't been entered into env/config yet,
  // detect the existing founder Firebase account locally and bind their UID for subsequent UID-only matching.
  const hasExplicitFounderConfig = overrides?.founderUids
    ? overrides.founderUids.size > 0
    : getExplicitFounderUids().size > 0;

  if (!hasExplicitFounderConfig && cleanEmail === FOUNDER_BOOTSTRAP_EMAIL) {
    persistBootstrappedFounderUid(cleanUid);
    return 'founder';
  }

  return byUid;
}
