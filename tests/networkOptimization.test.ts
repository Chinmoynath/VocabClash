import assert from 'node:assert/strict';

// Minimal Node browser storage + window shim before importing app services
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
  localStorage: (globalThis as any).localStorage,
  sessionStorage: (globalThis as any).sessionStorage,
  addEventListener: () => undefined,
  removeEventListener: () => undefined,
};
(globalThis as any).document = {
  title: 'VocabClash',
  visibilityState: 'visible',
  addEventListener: () => undefined,
  removeEventListener: () => undefined,
};

import type { Question } from '../src/types';
import {
  QuestionBankCacheAdapter,
  QuestionBankCacheSnapshot,
  QUESTION_BANK_CACHE_SCHEMA_VERSION,
  flushQuestionBankCache,
  setQuestionBankCacheAdapterForTests,
} from '../src/services/questionBankCache';
import { questionBankEngine } from '../src/services/questionBankEngine';

function createMemoryCacheAdapter(): {
  adapter: QuestionBankCacheAdapter;
  getSnapshot: () => QuestionBankCacheSnapshot | null;
} {
  let stored: QuestionBankCacheSnapshot | null = null;
  return {
    getSnapshot: () => stored,
    adapter: {
      async read() {
        return stored ? JSON.parse(JSON.stringify(stored)) : null;
      },
      async write(snapshot: QuestionBankCacheSnapshot) {
        stored = JSON.parse(JSON.stringify(snapshot));
      },
      async touchMeta(partial) {
        if (!stored) return;
        stored = {
          ...stored,
          meta: {
            ...stored.meta,
            ...partial,
          },
        };
      },
      async clear() {
        stored = null;
      },
    },
  };
}

function makePyq(id: string, word: string, updatedAt: number, extra?: Partial<Question>): Question {
  return {
    id,
    canonicalQuestionId: id,
    category: 'synonyms',
    wordOrPhrase: word,
    instruction: 'Select the most appropriate SYNONYM of the given word:',
    options: ['Alpha', 'Beta', 'Gamma', 'Delta'],
    correctIndex: 0,
    meaning: `${word} meaning`,
    hindiMeaning: `${word} hindi`,
    exampleSentence: `Example with ${word}.`,
    mnemonic: `Mnemonic ${word}`,
    rootWordInfo: `Root ${word}`,
    explanation: `Explanation ${word}`,
    examFamily: 'SSC',
    exam: 'SSC CGL',
    year: 2024,
    tier: 'Tier-I',
    repeatCount: 3,
    importanceLevel: 'high',
    difficulty: 'medium',
    isPYQ: true,
    verified: true,
    sourceType: 'verified_pyq',
    updatedAt,
    createdAt: updatedAt - 1000,
    ...(extra || {}),
  } as Question;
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
  const mem = createMemoryCacheAdapter();
  setQuestionBankCacheAdapterForTests(mem.adapter);

  await test('Phase 1: Cold load fetches full question bank once and persists IndexedDB cache', async () => {
    await questionBankEngine.resetForTests();
    let fullCalls = 0;
    let deltaCalls = 0;
    const now = Date.now();

    questionBankEngine.setCloudFetchHandlersForTests({
      full: async () => {
        fullCalls += 1;
        return {
          ok: true,
          questions: [
            makePyq('pyq-cgl-1', 'ABNEGATION', now - 10000),
            makePyq('syn-1', 'TACITURN', now - 9000, {
              isBundledOverride: true,
              manualOverride: true,
              manuallyVerified: true,
              editVersion: 2,
              meaning: 'Verified bundled meaning override',
            }),
          ],
        };
      },
      delta: async () => {
        deltaCalls += 1;
        return { ok: true, questions: [] };
      },
    });

    await questionBankEngine.refreshFromFirestore(false);
    assert.equal(fullCalls, 1);
    assert.equal(deltaCalls, 0);
    assert.equal(questionBankEngine.getImportedQuestionsCount(), 1);
    const snap = mem.getSnapshot();
    assert.ok(snap, 'Cache snapshot must be saved after cold load');
    assert.equal(snap!.meta.schemaVersion, QUESTION_BANK_CACHE_SCHEMA_VERSION);
    assert.equal(snap!.questions.length, 1);
    assert.equal(snap!.canonicalOverrides.length, 1);
    assert.equal(snap!.canonicalOverrides[0].meaning, 'Verified bundled meaning override');
  });

  await test('Phase 1: Warm startup within TTL hydrates from IndexedDB with ZERO Firestore reads', async () => {
    // Re-create clean in-memory engine state WITHOUT clearing persisted IndexedDB adapter
    await (async () => {
      // Simulate app restart preserving persisted snapshot
      const persisted = await mem.adapter.read();
      assert.ok(persisted);
      await questionBankEngine.resetForTests();
      await mem.adapter.write(persisted!);
    })();

    let fullCalls = 0;
    let deltaCalls = 0;
    questionBankEngine.setCloudFetchHandlersForTests({
      full: async () => {
        fullCalls += 1;
        return { ok: true, questions: [] };
      },
      delta: async () => {
        deltaCalls += 1;
        return { ok: true, questions: [] };
      },
    });

    await questionBankEngine.refreshFromFirestore(false);
    assert.equal(fullCalls, 0, 'Warm startup must not download full question_bank');
    assert.equal(deltaCalls, 0, 'Warm startup within 10m TTL must not even run delta query');
    assert.equal(questionBankEngine.getImportedQuestionsCount(), 1);
    const overrideQ = questionBankEngine.getCanonicalQuestionById('syn-1');
    assert.equal(overrideQ?.meaning, 'Verified bundled meaning override');
    assert.equal(overrideQ?.manuallyVerified, true);
  });

  await test('Phase 1: Stale cache (>10m, <24h) runs incremental delta sync and protects manual edits & hidden/deleted questions', async () => {
    const persisted = await mem.adapter.read();
    assert.ok(persisted);
    const now = Date.now();
    // Simulate cache fetched 15 minutes ago, full reconciled 2 hours ago
    persisted!.meta.lastFetchedAt = now - 15 * 60 * 1000;
    persisted!.meta.lastFullReconcileAt = now - 2 * 60 * 60 * 1000;
    persisted!.meta.lastSyncedUpdatedAt = now - 15 * 60 * 1000;
    await questionBankEngine.resetForTests();
    await mem.adapter.write(persisted!);

    let fullCalls = 0;
    let deltaSinceArgs: number[] = [];

    questionBankEngine.setCloudFetchHandlersForTests({
      full: async () => {
        fullCalls += 1;
        return { ok: true, questions: [] };
      },
      delta: async (since) => {
        deltaSinceArgs.push(since);
        return {
          ok: true,
          questions: [
            makePyq('pyq-cgl-2', 'OBDURATE', now - 2000),
            // Simulate stale unedited incoming trying to overwrite manually verified override syn-1
            makePyq('syn-1', 'TACITURN', now - 20000, {
              isBundledOverride: true,
              manualOverride: false,
              manuallyVerified: false,
              meaning: 'Stale unverified meaning that must NOT win',
            }),
          ],
        };
      },
    });

    await questionBankEngine.refreshFromFirestore(false);
    assert.equal(fullCalls, 0, 'Should use incremental delta instead of full collection fetch');
    assert.equal(deltaSinceArgs.length, 1);
    assert.equal(questionBankEngine.getImportedQuestionsCount(), 2);

    const syn1 = questionBankEngine.getCanonicalQuestionById('syn-1');
    assert.equal(syn1?.meaning, 'Verified bundled meaning override', 'Manual override must stay protected');

    // Verify local hide & delete persist to cache
    questionBankEngine.hideQuestionById('pyq-cgl-2', { hiddenReason: 'Duplicate' });
    const playableAfterHide = questionBankEngine.getPlayablePool('synonyms');
    assert.equal(playableAfterHide.some((q) => q.id === 'pyq-cgl-2'), false, 'Hidden question must be excluded');

    questionBankEngine.deleteQuestionById('pyq-cgl-1');
    await flushQuestionBankCache();
    assert.equal(questionBankEngine.getCanonicalQuestionById('pyq-cgl-1'), null, 'Deleted question must be null');
    const updatedSnap = mem.getSnapshot();
    assert.ok(updatedSnap?.meta.deletedQuestionIds.includes('pyq-cgl-1'), 'Deleted ID must persist in cache meta');
  });

  await test('Phase 1: Offline startup hydrates full cached bank with zero cloud fetches', async () => {
    const persisted = await mem.adapter.read();
    assert.ok(persisted);
    persisted!.meta.lastFetchedAt = Date.now() - 60 * 60 * 1000;
    await questionBankEngine.resetForTests();
    await mem.adapter.write(persisted!);

    const prevNav = (globalThis as any).navigator;
    Object.defineProperty(globalThis, 'navigator', { value: { onLine: false }, configurable: true });
    let cloudCalls = 0;
    questionBankEngine.setCloudFetchHandlersForTests({
      full: async () => { cloudCalls++; return { ok: true, questions: [] }; },
      delta: async () => { cloudCalls++; return { ok: true, questions: [] }; },
    });

    await questionBankEngine.refreshFromFirestore(false);
    assert.equal(cloudCalls, 0, 'Offline startup must skip Firestore reads');
    assert.ok(questionBankEngine.getCanonicalQuestionById('pyq-cgl-2') !== null || questionBankEngine.getPlayablePool('synonyms').length > 0);
    Object.defineProperty(globalThis, 'navigator', { value: prevNav, configurable: true });
  });

  await test('Phase 2: index.html does NOT eagerly load Razorpay checkout.js; razorpayService loads on demand', async () => {
    const fs = await import('node:fs');
    const path = await import('node:path');
    const html = fs.readFileSync(path.join(process.cwd(), 'index.html'), 'utf8');
    const rzpSvc = fs.readFileSync(path.join(process.cwd(), 'src/services/razorpayService.ts'), 'utf8');
    assert.equal(/<script[^>]*checkout\.razorpay\.com/i.test(html), false, 'index.html must not eagerly include Razorpay script');
    assert.ok(rzpSvc.includes('loadRazorpayScript'), 'razorpayService.ts must retain on-demand loadRazorpayScript');
  });

  await test('Phase 3: stableStringify produces key-order-independent signatures and App/review scheduler include loop/throttle guards', async () => {
    const fs = await import('node:fs');
    const path = await import('node:path');
    const { stableStringify } = await import('../src/services/firebaseService');

    const payloadA = {
      uid: 'u1',
      streak: { currentStreak: 5, longestStreak: 10, history: { '2026-12-18': true, '2026-12-19': true } },
      player: { rankPoints: 1200, name: 'Aspirant' },
    };
    const payloadB = {
      player: { name: 'Aspirant', rankPoints: 1200 },
      streak: { history: { '2026-12-19': true, '2026-12-18': true }, longestStreak: 10, currentStreak: 5 },
      uid: 'u1',
    };
    assert.equal(stableStringify(payloadA), stableStringify(payloadB), 'Re-ordered keys must serialize identically to avoid duplicate Firestore writes');

    const schedulerSrc = fs.readFileSync(path.join(process.cwd(), 'src/services/questionReviewScheduler.ts'), 'utf8');
    const appSrc = fs.readFileSync(path.join(process.cwd(), 'src/App.tsx'), 'utf8');
    const firebaseSrc = fs.readFileSync(path.join(process.cwd(), 'src/services/firebaseService.ts'), 'utf8');

    assert.ok(firebaseSrc.includes('persistentLocalCache'), 'Firestore persistentLocalCache must be configured');
    assert.ok(schedulerSrc.includes('STORAGE_KEY_REVIEW_CURSOR_PREFIX'), 'Scheduler must persist incremental sync cursor per UID');
    assert.ok(schedulerSrc.includes('REVIEW_RECONCILE_THROTTLE_MS = 120000'), 'Scheduler reconcile must throttle >= 120s');
    const resumeGuardSrc = fs.readFileSync(path.join(process.cwd(), 'src/utils/resumeSyncGuard.ts'), 'utf8');
    assert.ok(
      resumeGuardSrc.includes('RESUME_RECONCILE_THROTTLE_MS = 90_000') &&
        appSrc.includes('shouldRunResumeReconcile'),
      'App resume reconcile must throttle >= 90s via resumeSyncGuard'
    );
    assert.ok(appSrc.includes('lastVaultTabSyncAtMapRef'), 'Mistake Vault tab switch must avoid redundant refetches');
  });

  await test('Phase 4: Leaderboard fetches max 100 top entries + server count, avoids tab-switch fetches, and supports manual refresh', async () => {
    const { LEADERBOARD_FETCH_LIMIT } = await import('../src/services/leaderboardService');
    const { rankStore } = await import('../src/services/rankStore');
    assert.equal(LEADERBOARD_FETCH_LIMIT, 100);

    rankStore.resetForTests();
    let fetchCalls = 0;
    let lastMaxUsers = 0;

    rankStore.setFetcherForTests(async ({ maxUsers }) => {
      fetchCalls += 1;
      lastMaxUsers = maxUsers ?? 0;
      return {
        topUsers: [
          {
            rank: 1,
            id: 'u-top',
            name: 'Top Aspirant',
            avatar: '👨‍💼',
            countryCode: 'IN',
            targetExam: 'SSC CGL',
            rankPoints: 2500,
            winRate: 80,
            winStreak: 5,
            matchesPlayed: 20,
            matchesWon: 16,
            isCurrentUser: false,
          },
        ],
        totalParticipants: 131,
        currentUserInTopList: false,
        currentUserExistsInLeaderboard: false,
        currentUserGlobalRank: 115,
        fetchedAt: Date.now(),
      };
    });

    // Non-forced silentRevalidate must NOT fetch
    rankStore.silentRevalidate(false);
    assert.equal(fetchCalls, 0, 'Non-forced silentRevalidate must not trigger network fetch');
    assert.equal(rankStore.isSubscriptionActive(), false);

    // Mount Ranks view on cold empty cache -> bootstraps once with maxUsers = 100
    rankStore.mountRanksView();
    await new Promise((r) => setTimeout(r, 15));
    assert.equal(fetchCalls, 1);
    assert.equal(lastMaxUsers, 100);
    assert.equal(rankStore.getSnapshot().leaderboard.totalAspirants, 131);

    // Unmount and remount Ranks tab repeatedly -> ZERO extra fetches
    rankStore.unmountRanksView();
    rankStore.mountRanksView();
    rankStore.unmountRanksView();
    rankStore.mountRanksView();
    await new Promise((r) => setTimeout(r, 15));
    assert.equal(fetchCalls, 1, 'Tab switches and remounts must reuse verified snapshot without fetching');

    // Manual refresh forces one fresh fetch
    await rankStore.refreshLeaderboard({ force: true, reason: 'manual' });
    assert.equal(fetchCalls, 2);

    rankStore.unmountRanksView();
    rankStore.setFetcherForTests(null);
    rankStore.resetForTests();
  });

  await test('Phase 5: Live-room HTTP polling runs ONLY when Firestore fails/stalls and stops upon Firestore recovery (never on native)', async () => {
    const { createConditionalLiveRoomSubscription } = await import('../src/services/realtimeMatchmaking');

    // Case 1: Healthy Firestore -> 0 HTTP poll calls
    let httpPolls1 = 0;
    let emitData1: ((r: any) => void) | null = null;
    const unsub1 = createConditionalLiveRoomSubscription(
      () => undefined,
      undefined,
      {
        hasFirestoreAuth: true,
        isNativeCapacitor: false,
        stallTimeoutMs: 40,
        pollIntervalMs: 15,
        attachFirestoreListener: (onData) => {
          emitData1 = onData;
          return () => undefined;
        },
        pollHttpRoom: async () => {
          httpPolls1 += 1;
          return null;
        },
      }
    );
    emitData1!({ id: 'r1', roomId: 'r1' } as any);
    await new Promise((r) => setTimeout(r, 70));
    unsub1();
    assert.equal(httpPolls1, 0, 'Healthy Firestore listener must trigger ZERO HTTP room polls');

    // Case 2: Firestore stalls/errors on Web -> HTTP poll runs, then stops when Firestore recovers
    let httpPolls2 = 0;
    let emitData2: ((r: any) => void) | null = null;
    let emitErr2: ((e: any) => void) | null = null;
    const unsub2 = createConditionalLiveRoomSubscription(
      () => undefined,
      undefined,
      {
        hasFirestoreAuth: true,
        isNativeCapacitor: false,
        stallTimeoutMs: 20,
        pollIntervalMs: 15,
        attachFirestoreListener: (onData, onErr) => {
          emitData2 = onData;
          emitErr2 = onErr;
          return () => undefined;
        },
        pollHttpRoom: async () => {
          httpPolls2 += 1;
          return null;
        },
      }
    );
    emitErr2!(new Error('transient'));
    await new Promise((r) => setTimeout(r, 55));
    const pollsBeforeRecovery = httpPolls2;
    assert.ok(pollsBeforeRecovery >= 1, 'Stalled/errored Firestore on Web must activate HTTP fallback polling');

    // Firestore recovers -> stops HTTP polling
    emitData2!({ id: 'r2', roomId: 'r2' } as any);
    await new Promise((r) => setTimeout(r, 55));
    const pollsAfterRecovery = httpPolls2;
    unsub2();
    assert.equal(pollsAfterRecovery, pollsBeforeRecovery, 'HTTP fallback must stop once Firestore delivers snapshots');

    // Case 3: Native Capacitor -> NEVER polls relative HTTP /api/match/room even on Firestore error
    let httpPollsNative = 0;
    let emitErrNative: ((e: any) => void) | null = null;
    const unsubNative = createConditionalLiveRoomSubscription(
      () => undefined,
      undefined,
      {
        hasFirestoreAuth: true,
        isNativeCapacitor: true,
        stallTimeoutMs: 20,
        pollIntervalMs: 15,
        attachFirestoreListener: (_onData, onErr) => {
          emitErrNative = onErr;
          return () => undefined;
        },
        pollHttpRoom: async () => {
          httpPollsNative += 1;
          return null;
        },
      }
    );
    emitErrNative!(new Error('offline'));
    await new Promise((r) => setTimeout(r, 60));
    unsubNative();
    assert.equal(httpPollsNative, 0, 'Native Capacitor must never run HTTP fallback polling');
  });

  await test('Phase 6: App lifecycle manager deduplicates transitions and pauses listeners when backgrounded', async () => {
    const fs = await import('node:fs');
    const path = await import('node:path');
    const {
      isAppBackgrounded,
      subscribeAppLifecycle,
      setAppBackgroundedForTests,
      resetAppLifecycleForTests,
    } = await import('../src/utils/appLifecycleManager');

    resetAppLifecycleForTests();
    assert.equal(isAppBackgrounded(), false);

    const events: boolean[] = [];
    const unsub = subscribeAppLifecycle(({ isForeground }) => events.push(isForeground));

    setAppBackgroundedForTests(true);
    setAppBackgroundedForTests(true); // duplicate must be ignored
    assert.equal(isAppBackgrounded(), true);
    assert.deepEqual(events, [false]);

    setAppBackgroundedForTests(false);
    assert.equal(isAppBackgrounded(), false);
    assert.deepEqual(events, [false, true]);

    unsub();
    resetAppLifecycleForTests();

    const appSrc = fs.readFileSync(path.join(process.cwd(), 'src/App.tsx'), 'utf8');
    const notifSrc = fs.readFileSync(path.join(process.cwd(), 'src/services/notificationService.ts'), 'utf8');
    const statsSrc = fs.readFileSync(path.join(process.cwd(), 'src/components/UserStatsModal.tsx'), 'utf8');
    assert.ok(appSrc.includes('subscribeAppLifecycle'), 'App.tsx must pause cloud listener when backgrounded');
    assert.ok(notifSrc.includes('unsubscribeLegacyNotifications'), 'notificationService must pause legacy notifications listener when backgrounded');
    assert.ok(statsSrc.includes('subscribeAppLifecycle'), 'UserStatsModal must pause stats listener when backgrounded');
  });

  await test('Phase 7: Analytics debug requires explicit opt-in, Vercel telemetry disables on non-prod/native hosts, and AdMob/AdSense guard background/offline', async () => {
    const fs = await import('node:fs');
    const path = await import('node:path');
    const { isAnalyticsDebugMode, trackEvent, trackPageView } = await import('../src/services/analyticsService');
    const { shouldEnableVercelTelemetry } = await import('../src/utils/telemetryGate');

    // Reset window.location to localhost without debug params -> debug must be FALSE
    const prevLoc = (globalThis as any).window.location;
    (globalThis as any).window.location = {
      ...prevLoc,
      hostname: 'localhost',
      search: '',
      origin: 'http://localhost:3000',
    };
    localStore.delete('vocabclash_analytics_debug');
    localStore.delete('vocabclash_ga_debug');
    assert.equal(isAnalyticsDebugMode(), false, 'localhost must NOT auto-enable GA4 debug_mode');

    (globalThis as any).window.location = {
      ...prevLoc,
      hostname: 'ais-dev-abc.asia-east1.run.app',
      search: '',
    };
    assert.equal(isAnalyticsDebugMode(), false, 'run.app preview host must NOT auto-enable GA4 debug_mode');

    // Explicit opt-in enables debug mode
    (globalThis as any).window.location = { ...prevLoc, search: '?ga_debug=1' };
    assert.equal(isAnalyticsDebugMode(), true, 'Explicit ?ga_debug=1 must enable GA4 debug_mode');
    (globalThis as any).window.location = { ...prevLoc, search: '' };
    localStore.set('vocabclash_analytics_debug', 'true');
    assert.equal(isAnalyticsDebugMode(), true, 'localStorage opt-in must enable GA4 debug_mode');
    localStore.delete('vocabclash_analytics_debug');
    (globalThis as any).window.location = prevLoc;

    // Offline events must be skipped
    const pushedEvents: any[] = [];
    (globalThis as any).window.dataLayer = pushedEvents;
    const prevNav = (globalThis as any).navigator;
    Object.defineProperty(globalThis, 'navigator', { value: { onLine: false }, configurable: true });
    trackEvent('test_offline_event', { foo: 'bar' });
    trackPageView('/offline-path', 'Offline');
    assert.equal(pushedEvents.length, 0, 'Offline analytics calls must not dispatch events');
    Object.defineProperty(globalThis, 'navigator', { value: prevNav, configurable: true });
    delete (globalThis as any).window.dataLayer;

    // Vercel telemetry gate checks
    assert.equal(shouldEnableVercelTelemetry({ isNative: true, hostname: 'www.vocabclash.in' }), false);
    assert.equal(shouldEnableVercelTelemetry({ isNative: false, hostname: 'localhost' }), false);
    assert.equal(shouldEnableVercelTelemetry({ isNative: false, hostname: '127.0.0.1' }), false);
    assert.equal(shouldEnableVercelTelemetry({ isNative: false, hostname: 'ais-dev-123.asia-east1.run.app' }), false);
    assert.equal(shouldEnableVercelTelemetry({ isNative: false, hostname: 'www.vocabclash.in' }), true);

    // Source checks for AdMob/AdSense background & offline guards and main.tsx telemetry gate
    const adMobSrc = fs.readFileSync(path.join(process.cwd(), 'src/services/adMobService.ts'), 'utf8');
    const adSenseSrc = fs.readFileSync(path.join(process.cwd(), 'src/services/adSenseService.ts'), 'utf8');
    const mainSrc = fs.readFileSync(path.join(process.cwd(), 'src/main.tsx'), 'utf8');
    assert.ok(adMobSrc.includes('isAppBackgrounded()'), 'adMobService must guard init/loads with isAppBackgrounded()');
    assert.ok(adMobSrc.includes('subscribeAppLifecycle'), 'adMobService must remove active banner on background transition');
    assert.ok(adSenseSrc.includes('isAppBackgrounded()'), 'adSenseService must guard script load/push with isAppBackgrounded()');
    assert.ok(mainSrc.includes('shouldEnableVercelTelemetry()'), 'main.tsx must gate SpeedInsights and Analytics');
  });

  // Restore real adapters cleanly
  questionBankEngine.setCloudFetchHandlersForTests(null);
  setQuestionBankCacheAdapterForTests(null);

  console.log(`\nNetwork Optimization Tests: ${passed} passed, ${failed} failed`);
  if (failed > 0) process.exit(1);
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
