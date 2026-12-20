import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

// Minimal DOM & storage environment for Node execution under tsx
const storageMap = new Map<string, string>();
const localStorageMock = {
  getItem: (key: string) => (storageMap.has(key) ? storageMap.get(key)! : null),
  setItem: (key: string, value: string) => {
    storageMap.set(key, String(value));
  },
  removeItem: (key: string) => {
    storageMap.delete(key);
  },
  clear: () => {
    storageMap.clear();
  },
};

const docListeners = new Map<string, Set<Function>>();
const winListeners = new Map<string, Set<Function>>();

(globalThis as any).localStorage = localStorageMock;
(globalThis as any).document = {
  visibilityState: 'visible',
  referrer: '',
  addEventListener: (type: string, cb: Function) => {
    if (!docListeners.has(type)) docListeners.set(type, new Set());
    docListeners.get(type)!.add(cb);
  },
  removeEventListener: (type: string, cb: Function) => {
    docListeners.get(type)?.delete(cb);
  },
};
(globalThis as any).window = {
  localStorage: localStorageMock,
  setInterval: globalThis.setInterval.bind(globalThis),
  clearInterval: globalThis.clearInterval.bind(globalThis),
  addEventListener: (type: string, cb: Function) => {
    if (!winListeners.has(type)) winListeners.set(type, new Set());
    winListeners.get(type)!.add(cb);
  },
  removeEventListener: (type: string, cb: Function) => {
    winListeners.get(type)?.delete(cb);
  },
};

import {
  STUDY_BREAK_ACTIVE_USAGE_MS,
  STUDY_BREAK_COOLDOWN_MS,
  STUDY_BREAK_MAX_DAILY_IMPRESSIONS,
  initStudyBreakTracker,
  flushActiveUsage,
  getAccumulatedActiveUsageMs,
  evaluateStudyBreakEligibility,
  recordStudyBreakImpression,
  markStudyBreakClosed,
  isStudyBreakModalOpen,
  setProtectedActivity,
  hasProtectedActivity,
  readPersistedStudyBreakState,
  setStudyBreakClockForTests,
  resetStudyBreakStateForTests,
} from '../src/utils/adManager';
import {
  setAppBackgroundedForTests,
  resetAppLifecycleForTests,
} from '../src/utils/appLifecycleManager';

const ORIGINAL_DATE_NOW = Date.now;
let virtualNowMs = new Date(2026, 11, 19, 10, 0, 0, 0).getTime();

function installVirtualClock(startMs: number) {
  virtualNowMs = startMs;
  Date.now = () => virtualNowMs;
  setStudyBreakClockForTests(() => virtualNowMs);
}

function advanceTime(ms: number) {
  virtualNowMs += ms;
}

function setupFreshTestEnv(startMs = new Date(2026, 11, 19, 10, 0, 0, 0).getTime()) {
  storageMap.clear();
  installVirtualClock(startMs);
  (globalThis as any).document.visibilityState = 'visible';
  resetAppLifecycleForTests();
  setAppBackgroundedForTests(false);
  resetStudyBreakStateForTests(true);
  initStudyBreakTracker();
}

async function runTests() {
  try {
    // -----------------------------------------------------------------------
    // 1. ACTIVE USAGE REQUIREMENT: First Study Break requires 10m foreground
    // -----------------------------------------------------------------------
    setupFreshTestEnv();
    assert.equal(getAccumulatedActiveUsageMs(), 0);
    assert.equal(
      evaluateStudyBreakEligibility({ isPremium: false, subscriptionHydrated: true }).reason,
      'active_usage_insufficient'
    );

    advanceTime(5 * 60 * 1000);
    assert.equal(getAccumulatedActiveUsageMs(), 5 * 60 * 1000);
    assert.equal(
      evaluateStudyBreakEligibility({ isPremium: false, subscriptionHydrated: true }).eligible,
      false
    );

    advanceTime(4 * 60 * 1000 + 59 * 1000);
    assert.equal(
      evaluateStudyBreakEligibility({ isPremium: false, subscriptionHydrated: true }).eligible,
      false,
      '9m59s must still be blocked'
    );

    advanceTime(1000); // exact 10m
    assert.equal(getAccumulatedActiveUsageMs(), STUDY_BREAK_ACTIVE_USAGE_MS);
    assert.equal(
      evaluateStudyBreakEligibility({ isPremium: false, subscriptionHydrated: true }).eligible,
      true,
      '10m foreground active usage should make first Study Break eligible'
    );

    // -----------------------------------------------------------------------
    // 2. BACKGROUND / PAUSE / RESUME: Background elapsed time MUST NOT count
    // -----------------------------------------------------------------------
    setupFreshTestEnv();
    advanceTime(6 * 60 * 1000); // 6m foreground
    assert.equal(getAccumulatedActiveUsageMs(), 6 * 60 * 1000);

    // Background / minimize / tab hidden
    setAppBackgroundedForTests(true);
    assert.equal(
      evaluateStudyBreakEligibility({ isPremium: false, subscriptionHydrated: true }).reason,
      'backgrounded'
    );

    // Sit in background for 30 minutes
    advanceTime(30 * 60 * 1000);
    assert.equal(
      getAccumulatedActiveUsageMs(),
      6 * 60 * 1000,
      'Background elapsed time must never increment active usage'
    );

    // Resume to foreground
    setAppBackgroundedForTests(false);
    assert.equal(
      getAccumulatedActiveUsageMs(),
      6 * 60 * 1000,
      'Resuming after background must keep usage paused at 6m'
    );
    assert.equal(
      evaluateStudyBreakEligibility({ isPremium: false, subscriptionHydrated: true }).reason,
      'active_usage_insufficient',
      'Resuming must NOT trigger promotion because only 6m foreground elapsed'
    );

    // Accumulate remaining 4m in foreground
    advanceTime(4 * 60 * 1000);
    assert.equal(getAccumulatedActiveUsageMs(), 10 * 60 * 1000);
    assert.equal(
      evaluateStudyBreakEligibility({ isPremium: false, subscriptionHydrated: true }).eligible,
      true
    );

    // -----------------------------------------------------------------------
    // 3. PERSISTENCE ACROSS APP RESTARTS
    // -----------------------------------------------------------------------
    setupFreshTestEnv();
    advanceTime(7 * 60 * 1000);
    flushActiveUsage();
    // Simulate app closed & killed, idle for 20 minutes while closed
    resetStudyBreakStateForTests(false);
    advanceTime(20 * 60 * 1000);
    initStudyBreakTracker();

    assert.equal(
      getAccumulatedActiveUsageMs(),
      7 * 60 * 1000,
      'App restart must restore persisted 7m active usage and ignore closed duration'
    );
    assert.equal(
      evaluateStudyBreakEligibility({ isPremium: false, subscriptionHydrated: true }).eligible,
      false
    );
    advanceTime(3 * 60 * 1000);
    assert.equal(
      evaluateStudyBreakEligibility({ isPremium: false, subscriptionHydrated: true }).eligible,
      true
    );

    // -----------------------------------------------------------------------
    // 4. COOLDOWN + ACTIVE USAGE DUAL GATE (60m cooldown AND 10m active)
    // -----------------------------------------------------------------------
    assert.equal(recordStudyBreakImpression(), true, 'Impression #1 recorded');
    assert.equal(isStudyBreakModalOpen(), true);
    markStudyBreakClosed();

    const afterFirstState = readPersistedStudyBreakState();
    assert.equal(afterFirstState.dailyCount, 1);
    assert.equal(afterFirstState.activeUsageMs, 0, 'Active usage resets to 0 after impression');

    // Spend 20m active usage continuously (< 60m cooldown) -> MUST stay blocked
    advanceTime(20 * 60 * 1000);
    const shortCooldownCheck = evaluateStudyBreakEligibility({
      isPremium: false,
      subscriptionHydrated: true,
    });
    assert.equal(shortCooldownCheck.eligible, false);
    assert.equal(shortCooldownCheck.reason, 'cooldown_active');

    // Reset and verify reverse case: 70m cooldown elapsed (mostly background), only 4m active -> MUST stay blocked
    setupFreshTestEnv();
    advanceTime(10 * 60 * 1000);
    assert.equal(recordStudyBreakImpression(), true);
    markStudyBreakClosed();

    advanceTime(2 * 60 * 1000); // 2m foreground
    setAppBackgroundedForTests(true);
    advanceTime(68 * 60 * 1000); // 68m background (total cooldown elapsed: 70m >= 60m)
    setAppBackgroundedForTests(false);
    advanceTime(2 * 60 * 1000); // +2m foreground = 4m total active < 10m

    const reverseDualCheck = evaluateStudyBreakEligibility({
      isPremium: false,
      subscriptionHydrated: true,
    });
    assert.equal(reverseDualCheck.eligible, false);
    assert.equal(
      reverseDualCheck.reason,
      'active_usage_insufficient',
      'Even after 70m cooldown, <10m active usage must stay blocked'
    );

    // Add 6m foreground active usage -> now 10m active AND 78m cooldown -> eligible!
    advanceTime(6 * 60 * 1000);
    assert.equal(
      evaluateStudyBreakEligibility({ isPremium: false, subscriptionHydrated: true }).eligible,
      true,
      'Both 60m cooldown AND 10m active usage satisfied -> eligible'
    );

    // -----------------------------------------------------------------------
    // 5. DAILY LIMIT: Max 2 impressions per local calendar day
    // -----------------------------------------------------------------------
    assert.equal(recordStudyBreakImpression(), true, 'Impression #2 recorded');
    markStudyBreakClosed();
    assert.equal(readPersistedStudyBreakState().dailyCount, STUDY_BREAK_MAX_DAILY_IMPRESSIONS);

    // Even after 2 hours cooldown and 20m active usage on the same local day -> blocked!
    advanceTime(2 * 60 * 60 * 1000);
    const dailyCapCheck = evaluateStudyBreakEligibility({
      isPremium: false,
      subscriptionHydrated: true,
    });
    assert.equal(dailyCapCheck.eligible, false);
    assert.equal(dailyCapCheck.reason, 'daily_limit_reached');

    // Persists daily limit across app restarts on the same day
    flushActiveUsage();
    resetStudyBreakStateForTests(false);
    initStudyBreakTracker();
    assert.equal(
      evaluateStudyBreakEligibility({ isPremium: false, subscriptionHydrated: true }).reason,
      'daily_limit_reached'
    );

    // -----------------------------------------------------------------------
    // 6. LOCAL MIDNIGHT RESET PRESERVES REMAINING 60-MIN COOLDOWN
    // -----------------------------------------------------------------------
    // Start Day 1 at 23:40 local time; record 2nd impression at 23:40
    const dec19_2325 = new Date(2026, 11, 19, 23, 25, 0, 0).getTime();
    setupFreshTestEnv(dec19_2325);
    advanceTime(10 * 60 * 1000); // 23:35 -> Impression #1 (only testing cooldown across midnight via #2 or #1)
    assert.equal(recordStudyBreakImpression(), true);
    markStudyBreakClosed();

    // Advance only 5m to 23:40? Wait: let's test realistic Impression #2 at 23:40 after Day 1 #1 at 22:00!
    setupFreshTestEnv(new Date(2026, 11, 19, 22, 0, 0, 0).getTime());
    advanceTime(10 * 60 * 1000); // 22:10 -> Imp #1
    assert.equal(recordStudyBreakImpression(), true);
    markStudyBreakClosed();

    advanceTime(80 * 60 * 1000); // 23:30 (cooldown 80m >= 60m, active 80m >= 10m)
    advanceTime(10 * 60 * 1000); // 23:40 -> Imp #2 (now dailyCount === 2, lastImpressionAt = 23:40)
    assert.equal(recordStudyBreakImpression(), true);
    markStudyBreakClosed();
    assert.equal(readPersistedStudyBreakState().dailyCount, 2);

    // Cross local midnight into Dec 20 00:15 (only 35 minutes since 23:40 Imp #2!)
    // Background during midnight sleep, wake up at 00:05 and use actively for 10m until 00:15
    setAppBackgroundedForTests(true);
    advanceTime(25 * 60 * 1000); // 00:05 Dec 20
    setAppBackgroundedForTests(false);
    advanceTime(10 * 60 * 1000); // 00:15 Dec 20 (activeUsage = 10m, cooldownElapsed = 35m < 60m)

    const postMidnightDuringCooldown = evaluateStudyBreakEligibility({
      isPremium: false,
      subscriptionHydrated: true,
    });
    assert.equal(postMidnightDuringCooldown.dailyCount, 0, 'Daily count must reset to 0 at local midnight');
    assert.equal(postMidnightDuringCooldown.eligible, false, 'Remaining 60m cooldown MUST be preserved across midnight');
    assert.equal(postMidnightDuringCooldown.reason, 'cooldown_active');
    assert.equal(postMidnightDuringCooldown.remainingCooldownMs, STUDY_BREAK_COOLDOWN_MS - 35 * 60 * 1000);

    // Advance another 25m to 00:40 Dec 20 (exact 60m since 23:40 Imp #2) -> Now eligible!
    advanceTime(25 * 60 * 1000);
    const postMidnightCooldownComplete = evaluateStudyBreakEligibility({
      isPremium: false,
      subscriptionHydrated: true,
    });
    assert.equal(postMidnightCooldownComplete.dailyCount, 0);
    assert.equal(postMidnightCooldownComplete.eligible, true);

    // -----------------------------------------------------------------------
    // 7. VIP EXCLUSION & SUBSCRIPTION HYDRATION GUARD
    // -----------------------------------------------------------------------
    setupFreshTestEnv();
    advanceTime(15 * 60 * 1000);
    assert.equal(
      evaluateStudyBreakEligibility({ isPremium: false, subscriptionHydrated: false }).reason,
      'subscription_unhydrated',
      'Must wait until subscription status is resolved'
    );
    assert.equal(
      evaluateStudyBreakEligibility({ isPremium: true, subscriptionHydrated: true }).reason,
      'vip_user',
      'VIP users must never see Study Break'
    );

    // -----------------------------------------------------------------------
    // 8. PROTECTED ACTIVITY DEFERRAL
    // -----------------------------------------------------------------------
    assert.equal(
      evaluateStudyBreakEligibility({
        isPremium: false,
        subscriptionHydrated: true,
        isProtectedActivity: true,
      }).reason,
      'protected_activity'
    );
    setProtectedActivity('practice_active_question', true);
    assert.equal(hasProtectedActivity(), true);
    assert.equal(
      evaluateStudyBreakEligibility({ isPremium: false, subscriptionHydrated: true }).reason,
      'protected_activity'
    );
    // Deferral does NOT consume impression or reset active usage
    assert.equal(readPersistedStudyBreakState().dailyCount, 0);
    assert.equal(getAccumulatedActiveUsageMs(), 15 * 60 * 1000);

    // Clearing protected activity allows next eligible tab switch to show immediately
    setProtectedActivity('practice_active_question', false);
    assert.equal(
      evaluateStudyBreakEligibility({ isPremium: false, subscriptionHydrated: true }).eligible,
      true
    );

    // -----------------------------------------------------------------------
    // 9. DUPLICATE IMPRESSION & OVERLAPPING MODAL PREVENTION
    // -----------------------------------------------------------------------
    assert.equal(recordStudyBreakImpression(), true);
    assert.equal(recordStudyBreakImpression(), false, 'Cannot record duplicate overlapping impression while open');
    assert.equal(
      evaluateStudyBreakEligibility({ isPremium: false, subscriptionHydrated: true }).reason,
      'already_open'
    );
    markStudyBreakClosed();
    assert.equal(isStudyBreakModalOpen(), false);

    // -----------------------------------------------------------------------
    // 10. UI, TRIGGER SCOPE & PRESERVATION CHECKS
    // -----------------------------------------------------------------------
    const modalSource = fs.readFileSync(
      path.resolve(process.cwd(), 'src/components/HouseInterstitialModal.tsx'),
      'utf8'
    );
    assert.ok(!modalSource.includes('house-ad-countdown-pill'), 'Must NOT contain forced countdown pill');
    assert.ok(!modalSource.includes('setInterval'), 'Must NOT run countdown timer interval');
    assert.ok(modalSource.includes('house-ad-close-circle-btn'), 'Skip/close button must render immediately');
    assert.ok(modalSource.includes('₹19/month'), 'Existing pricing must be preserved');
    assert.ok(modalSource.includes('Study Break'), 'Existing Study Break copy must be preserved');

    const appSource = fs.readFileSync(path.resolve(process.cwd(), 'src/App.tsx'), 'utf8');
    assert.ok(appSource.includes('initStudyBreakTracker()'), 'App must initialize Study Break tracker');
    assert.ok(appSource.includes('evaluateStudyBreakEligibility('), 'App must use unified eligibility check');
    assert.ok(appSource.includes('recordStudyBreakImpression()'), 'App must record impression atomically');
    assert.ok(appSource.includes('isStudyBreakModalOpen()'), 'Play Store review gate must check Study Break modal lock');
    // Verify triggerAdIfDue is ONLY invoked inside handleNavigateTab (plus its own definition)
    const triggerMatches = appSource.match(/triggerAdIfDue/g) || [];
    assert.equal(triggerMatches.length, 2, 'triggerAdIfDue must exist strictly as definition + single call in handleNavigateTab');

    const adMobSource = fs.readFileSync(path.resolve(process.cwd(), 'src/services/adMobService.ts'), 'utf8');
    assert.ok(adMobSource.includes('showMatchResultBanner'), 'Match-result AdMob banner must remain untouched');
    assert.ok(adMobSource.includes('matchesPlayed <= 1'), 'Native AdMob post-first-match guard must remain intact');

    console.log('ALL STUDY BREAK TESTS PASSED (10/10 scenarios)');
  } finally {
    Date.now = ORIGINAL_DATE_NOW;
    setStudyBreakClockForTests(null);
    resetAppLifecycleForTests();
    resetStudyBreakStateForTests(true);
  }
}

runTests().catch((err) => {
  console.error('Study Break tests failed:', err);
  process.exit(1);
});
