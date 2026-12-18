import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import type { User as FirebaseUser } from 'firebase/auth';

// Minimal Node browser storage + window shim before exercising browser helpers
const localStore = new Map<string, string>();
const sessionStore = new Map<string, string>();

const storageMock = (store: Map<string, string>): Storage => ({
  get length() {
    return store.size;
  },
  clear() {
    store.clear();
  },
  getItem(key: string) {
    return store.has(key) ? store.get(key)! : null;
  },
  key(index: number) {
    return Array.from(store.keys())[index] ?? null;
  },
  removeItem(key: string) {
    store.delete(key);
  },
  setItem(key: string, value: string) {
    store.set(key, String(value));
  },
});

(globalThis as any).localStorage = storageMock(localStore);
(globalThis as any).sessionStorage = storageMock(sessionStore);
(globalThis as any).window = {
  location: {
    origin: 'https://www.vocabclash.in',
    hostname: 'www.vocabclash.in',
    href: 'https://www.vocabclash.in/',
    pathname: '/',
    search: '',
    hash: '',
  },
  history: {
    replaceState: () => undefined,
  },
  Capacitor: undefined,
};
(globalThis as any).document = {
  title: 'VocabClash',
};

import {
  RESEND_COOLDOWN_SECONDS,
  buildSafeActionCodeSettings,
  clearVerificationCooldown,
  dismissVerificationBannerForSession,
  getPendingEmailUpdateTarget,
  getRemainingVerificationCooldownSec,
  hasPasswordProvider,
  isGuestOrAnonymousUser,
  isVerificationBannerDismissed,
  mapEmailVerificationError,
  needsEmailVerification,
  reloadAndRefreshVerifiedUser,
  setPendingEmailUpdateTarget,
  setVerificationCooldown,
} from '../src/services/emailVerificationService';

function makeMockUser(overrides: Partial<FirebaseUser> & { providerIds?: string[] }): FirebaseUser {
  const providerData = (overrides.providerIds || []).map((providerId) => ({
    providerId,
    uid: overrides.email || 'sub-1',
    displayName: overrides.displayName || null,
    email: overrides.email || null,
    phoneNumber: null,
    photoURL: null,
  }));

  return {
    uid: overrides.uid || 'uid_test_1',
    email: overrides.email ?? null,
    emailVerified: overrides.emailVerified ?? false,
    isAnonymous: overrides.isAnonymous ?? false,
    displayName: overrides.displayName ?? 'Aspirant',
    providerData,
    reload: overrides.reload || (async () => undefined),
    getIdToken: overrides.getIdToken || (async () => 'mock-id-token'),
  } as unknown as FirebaseUser;
}

let passed = 0;
let failed = 0;

async function test(name: string, fn: () => void | Promise<void>) {
  try {
    await fn();
    passed += 1;
    console.log(`PASS: ${name}`);
  } catch (err: any) {
    failed += 1;
    console.error(`FAIL: ${name}\n  -> ${err?.stack || err?.message || err}`);
  }
}

async function run() {
  // 1. User status classification (Req 1, 6, 9, 10)
  await test('Google Sign-In verified user is NOT prompted for email verification', () => {
    const googleUser = makeMockUser({
      uid: 'google_u1',
      email: 'student@gmail.com',
      emailVerified: true,
      isAnonymous: false,
      providerIds: ['google.com'],
    });
    assert.equal(isGuestOrAnonymousUser(googleUser), false);
    assert.equal(needsEmailVerification(googleUser), false);
    assert.equal(hasPasswordProvider(googleUser), false);
  });

  await test('Verified email/password user does NOT trigger verification gate', () => {
    const verifiedEmailUser = makeMockUser({
      uid: 'email_u1',
      email: 'aspirant@example.com',
      emailVerified: true,
      isAnonymous: false,
      providerIds: ['password'],
    });
    assert.equal(isGuestOrAnonymousUser(verifiedEmailUser), false);
    assert.equal(needsEmailVerification(verifiedEmailUser), false);
    assert.equal(hasPasswordProvider(verifiedEmailUser), true);
  });

  await test('Unverified email/password user requires verification', () => {
    const unverifiedUser = makeMockUser({
      uid: 'email_u2',
      email: 'pending@example.com',
      emailVerified: false,
      isAnonymous: false,
      providerIds: ['password'],
    });
    assert.equal(isGuestOrAnonymousUser(unverifiedUser), false);
    assert.equal(needsEmailVerification(unverifiedUser), true);
    assert.equal(hasPasswordProvider(unverifiedUser), true);
  });

  await test('Anonymous and transient guest sessions are treated as guests and excluded from email verification modal', () => {
    const anonUser = makeMockUser({ uid: 'anon_1', email: null, isAnonymous: true });
    const internalGuest = makeMockUser({
      uid: 'guest_internal_1',
      email: 'guest_12345_999@guest.vocabclash.internal',
      emailVerified: false,
      isAnonymous: false,
    });
    assert.equal(isGuestOrAnonymousUser(null), true);
    assert.equal(isGuestOrAnonymousUser(anonUser), true);
    assert.equal(isGuestOrAnonymousUser(internalGuest), true);
    assert.equal(needsEmailVerification(null), false);
    assert.equal(needsEmailVerification(anonUser), false);
    assert.equal(needsEmailVerification(internalGuest), false);
  });

  // 2. ActionCodeSettings & Android/Web return handling (Req 11)
  await test('ActionCodeSettings targets www.vocabclash.in with handleCodeInApp=false and never sets dynamicLinkDomain', () => {
    (globalThis as any).window.location.origin = 'https://www.vocabclash.in';
    (globalThis as any).window.location.hostname = 'www.vocabclash.in';
    (globalThis as any).window.Capacitor = undefined;

    const webSettings = buildSafeActionCodeSettings();
    assert.ok(webSettings);
    assert.equal(webSettings!.url, 'https://www.vocabclash.in/?verifiedEmail=1');
    assert.equal(webSettings!.handleCodeInApp, false);
    assert.equal('dynamicLinkDomain' in webSettings!, false);

    // Capacitor Android origin (https://localhost) must still point to external browser web URL
    (globalThis as any).window.location.origin = 'https://localhost';
    (globalThis as any).window.location.hostname = 'localhost';
    (globalThis as any).window.Capacitor = { isNativePlatform: () => true, getPlatform: () => 'android' };

    const androidSettings = buildSafeActionCodeSettings();
    assert.ok(androidSettings);
    assert.equal(androidSettings!.url, 'https://www.vocabclash.in/?verifiedEmail=1');
    assert.equal(androidSettings!.handleCodeInApp, false);
    assert.equal('dynamicLinkDomain' in androidSettings!, false);

    (globalThis as any).window.Capacitor = undefined;
  });

  // 3. Cooldown, banner dismissal, and pending email change helpers (Req 4, 9)
  await test('60-second resend cooldown tracks remaining time and clears cleanly', () => {
    assert.equal(RESEND_COOLDOWN_SECONDS, 60);
    const uid = 'cooldown_uid';
    clearVerificationCooldown(uid);
    assert.equal(getRemainingVerificationCooldownSec(uid), 0);

    setVerificationCooldown(uid, 60);
    const remaining = getRemainingVerificationCooldownSec(uid);
    assert.ok(remaining >= 58 && remaining <= 60, `Expected 58-60s remaining, got ${remaining}`);

    clearVerificationCooldown(uid);
    assert.equal(getRemainingVerificationCooldownSec(uid), 0);
  });

  await test('Verification banner dismissal and pending email update target persist per-UID in sessionStorage', () => {
    const uid = 'banner_uid';
    assert.equal(isVerificationBannerDismissed(uid), false);
    dismissVerificationBannerForSession(uid);
    assert.equal(isVerificationBannerDismissed(uid), true);

    assert.equal(getPendingEmailUpdateTarget(uid), null);
    setPendingEmailUpdateTarget(uid, 'new.aspirant@gmail.com');
    assert.equal(getPendingEmailUpdateTarget(uid), 'new.aspirant@gmail.com');
    setPendingEmailUpdateTarget(uid, null);
    assert.equal(getPendingEmailUpdateTarget(uid), null);
  });

  // 4. Error mapping (Req 12)
  await test('Firebase verification error codes map cleanly to user-friendly messages', () => {
    assert.equal(mapEmailVerificationError({ code: 'auth/expired-action-code' }).kind, 'expired_link');
    assert.equal(mapEmailVerificationError({ code: 'auth/invalid-action-code' }).kind, 'invalid_link');
    assert.equal(mapEmailVerificationError({ code: 'auth/too-many-requests' }).kind, 'rate_limited');
    assert.equal(mapEmailVerificationError({ code: 'auth/network-request-failed' }).kind, 'network_error');
    assert.equal(mapEmailVerificationError({ code: 'auth/requires-recent-login' }).kind, 'requires_recent_login');
    assert.equal(mapEmailVerificationError({ code: 'auth/wrong-password' }).kind, 'wrong_password');
    assert.equal(mapEmailVerificationError({ code: 'auth/email-already-in-use' }).kind, 'email_in_use');
    assert.equal(mapEmailVerificationError({ code: 'auth/invalid-email' }).kind, 'invalid_email');
  });

  // 5. Reload & force token refresh on verification completion (Req 5)
  await test('reloadAndRefreshVerifiedUser reloads Firebase user and calls getIdToken(true) once emailVerified becomes true', async () => {
    let reloadCalls = 0;
    let forceRefreshCalls = 0;

    const mockUser = makeMockUser({
      uid: 'reload_uid_1',
      email: 'verifyme@gmail.com',
      emailVerified: false,
      providerIds: ['password'],
      reload: async () => {
        reloadCalls += 1;
        (mockUser as any).emailVerified = true;
      },
      getIdToken: async (forceRefresh?: boolean) => {
        if (forceRefresh) forceRefreshCalls += 1;
        return 'fresh-verified-jwt';
      },
    });

    setVerificationCooldown('reload_uid_1', 60);
    setPendingEmailUpdateTarget('reload_uid_1', 'verifyme@gmail.com');

    const res = await reloadAndRefreshVerifiedUser(mockUser);
    assert.equal(reloadCalls, 1);
    assert.equal(forceRefreshCalls, 1);
    assert.equal(res.verified, true);
    assert.equal(res.refreshedToken, true);
    assert.equal(getRemainingVerificationCooldownSec('reload_uid_1'), 0);
    assert.equal(getPendingEmailUpdateTarget('reload_uid_1'), null);
  });

  await test('reloadAndRefreshVerifiedUser does NOT force refresh token while emailVerified remains false', async () => {
    let reloadCalls = 0;
    let forceRefreshCalls = 0;

    const mockUser = makeMockUser({
      uid: 'reload_uid_2',
      email: 'stillpending@gmail.com',
      emailVerified: false,
      providerIds: ['password'],
      reload: async () => {
        reloadCalls += 1;
      },
      getIdToken: async (forceRefresh?: boolean) => {
        if (forceRefresh) forceRefreshCalls += 1;
        return 'old-unverified-jwt';
      },
    });

    const res = await reloadAndRefreshVerifiedUser(mockUser);
    assert.equal(reloadCalls, 1);
    assert.equal(forceRefreshCalls, 0);
    assert.equal(res.verified, false);
    assert.equal(res.refreshedToken, false);
  });

  // 6. Structural & Security Audits across Backend, Rules, and UI (Req 6, 7, 8, 9, 10, 11)
  const repoRoot = path.resolve(process.cwd());

  await test('Zero usage of deprecated Firebase Dynamic Links (dynamicLinkDomain) across src/', () => {
    const walk = (dir: string): string[] => {
      const entries = fs.readdirSync(dir, { withFileTypes: true });
      const files: string[] = [];
      for (const entry of entries) {
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) {
          files.push(...walk(full));
        } else if (/\.(ts|tsx|js|jsx)$/.test(entry.name)) {
          files.push(full);
        }
      }
      return files;
    };

    const srcFiles = walk(path.join(repoRoot, 'src'));
    for (const file of srcFiles) {
      const content = fs.readFileSync(file, 'utf8');
      const hasDynamicLinkProperty = /dynamicLinkDomain\s*:/.test(content);
      const hasDynamicLinkImport = /firebase\/dynamic-links|firebase\.dynamicLinks/.test(content);
      assert.equal(
        hasDynamicLinkProperty || hasDynamicLinkImport,
        false,
        `Deprecated Firebase Dynamic Links usage found in ${path.relative(repoRoot, file)}`
      );
    }
  });

  await test('PremiumModal removes Guest purchase bypass buttons and keeps Restore Purchases', () => {
    const premiumSrc = fs.readFileSync(path.join(repoRoot, 'src/components/PremiumModal.tsx'), 'utf8');
    assert.equal(
      premiumSrc.includes('Skip login and proceed as Guest anyway'),
      false,
      'Guest bypass button must not exist in PremiumModal.tsx'
    );
    assert.ok(premiumSrc.includes('needsEmailVerification'), 'PremiumModal must gate unverified accounts');
    assert.ok(premiumSrc.includes('onRequireVerification'), 'PremiumModal must accept onRequireVerification');
    assert.ok(premiumSrc.includes('handleRestorePurchases'), 'PremiumModal must preserve Restore Purchases for existing VIPs');
  });

  await test('server.ts and api/payments/google/verify.ts enforce trusted email_verified claims on backend routes', () => {
    const serverSrc = fs.readFileSync(path.join(repoRoot, 'server.ts'), 'utf8');
    const playApiSrc = fs.readFileSync(path.join(repoRoot, 'api/payments/google/verify.ts'), 'utf8');

    assert.ok(serverSrc.includes('requireVerifiedEmailCaller'), 'server.ts must define requireVerifiedEmailCaller');
    assert.ok(serverSrc.includes('EMAIL_VERIFICATION_REQUIRED'), 'server.ts must return EMAIL_VERIFICATION_REQUIRED');

    for (const route of [
      '/api/payment/create-order',
      '/api/payment/verify',
      '/api/lobby/create',
      '/api/lobby/join',
      '/api/lobby/start',
    ]) {
      assert.ok(serverSrc.includes(route), `Missing route ${route} in server.ts`);
    }

    assert.ok(serverSrc.includes("app.post('/api/payments/google/verify'"), 'Google Play verify route missing in server.ts');
    assert.ok(serverSrc.includes("app.post('/api/matchmaking/join'"), 'Matchmaking join route missing in server.ts');
    assert.ok(playApiSrc.includes('EMAIL_VERIFICATION_REQUIRED'), 'api/payments/google/verify.ts must enforce email verification');
    assert.ok(playApiSrc.includes('isRestore'), 'api/payments/google/verify.ts must preserve existing VIP restore support');
  });

  await test('firestore.rules enforces trusted request.auth.token.email_verified, protects VIP/email fields, and preserves free practice', () => {
    const rulesSrc = fs.readFileSync(path.join(repoRoot, 'firestore.rules'), 'utf8');

    assert.ok(rulesSrc.includes('allow read, write: if false;'), 'Default-deny rule must be present');
    assert.ok(rulesSrc.includes('request.auth.token.email_verified == true'), 'Must trust Firebase token email_verified claim');
    assert.ok(rulesSrc.includes('function isSafeUserProfileWrite()'), 'Must include anti-spoof user profile guard');
    assert.ok(rulesSrc.includes("!('emailVerified' in request.resource.data)"), 'Must reject client-controlled emailVerified field');
    assert.ok(rulesSrc.includes("match /users/{userId}/{document=**}"), 'Must preserve free practice subcollections');

    for (const col of [
      'match /users/{userId}',
      'match /matchmaking_queue/{uid}',
      'match /match_queue/{ticketId}',
      'match /live_rooms/{roomId}',
      'match /friend_lobbies/{lobbyCode}',
      'match /friendRooms/{lobbyCode}',
      'match /leaderboard_users/{userId}',
      'match /leaderboard/{userId}',
      'match /google_play_purchases/{tokenHash}',
      'match /daily_challenge_reviews/{reviewId}',
    ]) {
      assert.ok(rulesSrc.includes(col), `Missing Firestore rules match block: ${col}`);
    }
  });

  console.log(`\nTest Summary: ${passed} passed, ${failed} failed`);
  if (failed > 0) {
    process.exit(1);
  }
}

run().catch((err) => {
  console.error('Unhandled test runner error:', err);
  process.exit(1);
});
