import assert from 'node:assert/strict';
import {
  QUESTION_BANK_CACHE_SCHEMA_VERSION,
  QUESTION_BANK_MANIFEST_SCHEMA_VERSION,
  type QuestionBankCacheAdapter,
  type QuestionBankCacheSnapshot,
  type QuestionBankManifest,
  flushQuestionBankCache,
  setQuestionBankCacheAdapterForTests,
} from '../src/services/questionBankCache';
import { questionBankEngine } from '../src/services/questionBankEngine';
import {
  type ReviewStateCacheAdapter,
  loadReviewCursorFromCache,
  loadReviewStatesFromCache,
  mergeReviewStateEntry,
  readReviewMetaFlag,
  saveReviewCursorToCache,
  saveReviewStatesToCache,
  setReviewStateCacheAdapterForTests,
  writeReviewMetaFlag,
} from '../src/services/reviewStateCache';
import {
  RESUME_ONLINE_FORCE_MIN_GAP_MS,
  RESUME_RECONCILE_THROTTLE_MS,
  RESUME_SNAPSHOT_FRESH_MS,
  shouldForceOnlineReconcile,
  shouldRunResumeReconcile,
} from '../src/utils/resumeSyncGuard';
import {
  createDailyChallengeCoordinator,
  type DailyChallengeStoreAdapter,
} from '../src/services/dailyChallengePersistenceCore';
import type { ReviewState } from '../src/services/questionReviewScheduler';
import type { Question } from '../src/types';
import {
  VAULT_AUTO_HEAL_COOLDOWN_MS,
  shouldTriggerVaultAutoHeal,
} from '../src/utils/vaultSyncUtils';

interface TestResult {
  name: string;
  passed: boolean;
  error?: string;
}

const results: TestResult[] = [];

async function test(name: string, fn: () => Promise<void> | void) {
  try {
    await fn();
    results.push({ name, passed: true });
    console.log(`PASS: ${name}`);
  } catch (err: any) {
    results.push({ name, passed: false, error: err?.message || String(err) });
    console.error(`FAIL: ${name}\n  -> ${err?.stack || err}`);
  }
}

function makeReviewState(memoryKey: string, overrides: Partial<ReviewState> = {}): ReviewState {
  const now = 1_750_000_000_000;
  return {
    memoryKey,
    category: 'synonyms',
    conceptDisplay: memoryKey.replace(/^word:/, ''),
    firstSeenAt: now - 10_000,
    lastSeenAt: now - 1_000,
    seenCount: 1,
    correctCount: 1,
    wrongCount: 0,
    consecutiveCorrect: 1,
    lapseCount: 0,
    lastResult: 'good',
    lastSeenOrdinal: 1,
    dueAt: now + 86_400_000,
    nextReviewAt: now + 86_400_000,
    dueAfterOrdinal: null,
    level: 'learning',
    recentQuestionIds: ['q1'],
    distinctDaysCount: 1,
    lastDayStr: '2026-12-30',
    updatedAt: now - 1_000,
    ...overrides,
  };
}

function createMemoryReviewAdapter(options: { failWrites?: boolean } = {}): {
  adapter: ReviewStateCacheAdapter;
  states: Map<string, ReviewState[]>;
  cursors: Map<string, number>;
  flags: Map<string, string>;
  writeCalls: number;
} {
  const states = new Map<string, ReviewState[]>();
  const cursors = new Map<string, number>();
  const flags = new Map<string, string>();
  const tracker = { writeCalls: 0 };

  const adapter: ReviewStateCacheAdapter = {
    async readStates(scopeKey) {
      const list = states.get(scopeKey);
      return list ? structuredClone(list) : null;
    },
    async writeStates(scopeKey, next) {
      tracker.writeCalls += 1;
      if (options.failWrites) return false;
      states.set(scopeKey, structuredClone(next));
      return true;
    },
    async removeStates(scopeKey) {
      states.delete(scopeKey);
    },
    async readCursor(uid) {
      return cursors.get(uid) || 0;
    },
    async writeCursor(uid, cursorMs) {
      if (options.failWrites) return false;
      cursors.set(uid, cursorMs);
      return true;
    },
    async readFlag(flagKey) {
      return flags.has(flagKey) ? flags.get(flagKey)! : null;
    },
    async writeFlag(flagKey, value) {
      if (options.failWrites) return false;
      flags.set(flagKey, value);
      return true;
    },
  };

  return {
    adapter,
    states,
    cursors,
    flags,
    get writeCalls() {
      return tracker.writeCalls;
    },
  };
}

function createMockLocalStorage(options: { throwQuotaOnSet?: boolean } = {}) {
  const store = new Map<string, string>();
  const removedKeys: string[] = [];
  let clearCalls = 0;

  const mock = {
    get length() {
      return store.size;
    },
    key(i: number) {
      return Array.from(store.keys())[i] ?? null;
    },
    getItem(k: string) {
      return store.has(k) ? store.get(k)! : null;
    },
    setItem(k: string, v: string) {
      if (options.throwQuotaOnSet) {
        const err: any = new Error('The quota has been exceeded.');
        err.name = 'QuotaExceededError';
        throw err;
      }
      store.set(k, String(v));
    },
    removeItem(k: string) {
      removedKeys.push(k);
      store.delete(k);
    },
    clear() {
      clearCalls += 1;
      store.clear();
    },
  };

  return {
    mock,
    store,
    removedKeys,
    getClearCalls: () => clearCalls,
  };
}

function makePyq(id: string, word: string, updatedAt: number): Question {
  return {
    id,
    canonicalQuestionId: id,
    category: 'synonyms',
    wordOrPhrase: word,
    instruction: 'Select the most appropriate SYNONYM of the given word:',
    options: ['Alpha', 'Beta', 'Gamma', 'Delta'],
    correctIndex: 0,
    meaning: `Meaning of ${word}`,
    hindiMeaning: `अर्थ: ${word}`,
    exampleSentence: `Sentence containing ${word}.`,
    mnemonic: `Mnemonic for ${word}`,
    examFamily: 'SSC',
    exam: 'SSC CGL',
    year: 2024,
    tier: 'Tier-1',
    appearances: [{ examFamily: 'SSC', exam: 'SSC CGL', year: 2024, tier: 'Tier-1' }],
    examHistory: ['SSC CGL Tier-1 2024'],
    repeatCount: 1,
    importanceLevel: 'high',
    difficulty: 'medium',
    sourceType: 'verified_pyq',
    isPYQ: true,
    verified: true,
    createdAt: updatedAt - 1000,
    updatedAt,
  };
}

function createMemoryQuestionBankAdapter() {
  let snapshot: QuestionBankCacheSnapshot | null = null;
  let fullWrites = 0;

  const adapter: QuestionBankCacheAdapter = {
    async read() {
      return snapshot ? structuredClone(snapshot) : null;
    },
    async write(next) {
      fullWrites += 1;
      snapshot = structuredClone(next);
    },
    async touchMeta(partial) {
      if (!snapshot) return;
      snapshot = {
        ...snapshot,
        meta: {
          ...snapshot.meta,
          ...partial,
          schemaVersion: QUESTION_BANK_CACHE_SCHEMA_VERSION,
        },
      };
    },
    async clear() {
      snapshot = null;
    },
  };

  return {
    adapter,
    getSnapshot: () => (snapshot ? structuredClone(snapshot) : null),
    setSnapshot: (next: QuestionBankCacheSnapshot | null) => {
      snapshot = next ? structuredClone(next) : null;
    },
    getFullWrites: () => fullWrites,
  };
}

async function run() {
  await test('1. mergeReviewStateEntry preserves higher counts, newer timestamps, and dueAt/nextReviewAt', () => {
    const older = makeReviewState('word:taciturn', {
      seenCount: 5,
      correctCount: 4,
      wrongCount: 1,
      distinctDaysCount: 3,
      updatedAt: 1000,
      lastSeenAt: 1000,
      level: 'familiar',
      dueAt: 2000,
      nextReviewAt: undefined,
    });
    const newer = makeReviewState('word:taciturn', {
      seenCount: 2,
      correctCount: 2,
      wrongCount: 0,
      distinctDaysCount: 1,
      updatedAt: 5000,
      lastSeenAt: 5000,
      level: 'strong',
      dueAt: 9999,
      nextReviewAt: 9999,
    });

    const merged = mergeReviewStateEntry(older, newer);
    assert.equal(merged.level, 'strong');
    assert.equal(merged.seenCount, 5);
    assert.equal(merged.correctCount, 4);
    assert.equal(merged.wrongCount, 1);
    assert.equal(merged.distinctDaysCount, 3);
    assert.equal(merged.updatedAt, 5000);
    assert.equal(merged.dueAt, 9999);
    assert.equal(merged.nextReviewAt, 9999);

    // Reverse order produces same non-destructive maximums
    const mergedReverse = mergeReviewStateEntry(newer, older);
    assert.equal(mergedReverse.level, 'strong');
    assert.equal(mergedReverse.seenCount, 5);
    assert.equal(mergedReverse.correctCount, 4);
    assert.equal(mergedReverse.wrongCount, 1);
    assert.equal(mergedReverse.updatedAt, 5000);
  });

  await test('2. reviewStateCache persists states, cursor, and recovery flags even when localStorage throws QuotaExceededError', async () => {
    const mem = createMemoryReviewAdapter();
    setReviewStateCacheAdapterForTests(mem.adapter);

    const ls = createMockLocalStorage({ throwQuotaOnSet: true });
    // Pre-populate an unrelated key that must never be touched
    ls.store.set('vocabclash_user_theme', 'cream');
    const originalWindow = (globalThis as any).window;
    const originalLS = (globalThis as any).localStorage;
    (globalThis as any).window = { localStorage: ls.mock };
    (globalThis as any).localStorage = ls.mock;

    try {
      const sample = [
        makeReviewState('word:alacrity', { seenCount: 3, correctCount: 2, wrongCount: 1 }),
        makeReviewState('word:laconic', { seenCount: 4, correctCount: 4, wrongCount: 0, level: 'strong' }),
      ];

      assert.equal(await saveReviewStatesToCache('uid-123', sample), true);
      assert.equal(await saveReviewCursorToCache('uid-123', 1_750_001_000_000), true);
      assert.equal(await writeReviewMetaFlag('vocabclash_dc_legacy_recovery_uid-123', 'done'), true);

      const loaded = await loadReviewStatesFromCache('uid-123');
      assert.ok(loaded && loaded.length === 2);
      assert.equal(loaded![1].memoryKey, 'word:laconic');
      assert.equal(await loadReviewCursorFromCache('uid-123'), 1_750_001_000_000);
      assert.equal(await readReviewMetaFlag('vocabclash_dc_legacy_recovery_uid-123'), 'done');

      // localStorage was never cleared and unrelated key remains intact
      assert.equal(ls.getClearCalls(), 0);
      assert.equal(ls.store.get('vocabclash_user_theme'), 'cream');
    } finally {
      (globalThis as any).window = originalWindow;
      (globalThis as any).localStorage = originalLS;
      setReviewStateCacheAdapterForTests(null);
    }
  });

  await test('3. QuestionReviewScheduler migration removes ONLY its own localStorage key after verified IDB write and preserves fallback on IDB failure', async () => {
    const originalWindow = (globalThis as any).window;
    const originalLS = (globalThis as any).localStorage;
    const originalDoc = (globalThis as any).document;

    // 3a. Successful IDB migration removes ONLY vocabclash_review_states_v3[_uid], never clear()
    const okAdapter = createMemoryReviewAdapter({ failWrites: false });
    setReviewStateCacheAdapterForTests(okAdapter.adapter);

    const lsOk = createMockLocalStorage();
    lsOk.store.set('vocabclash_user_prefs', '{"sound":true}');
    lsOk.store.set(
      'vocabclash_review_states_v3_uid-mig',
      JSON.stringify([makeReviewState('word:abate', { seenCount: 6, correctCount: 5 })])
    );

    (globalThis as any).window = {
      localStorage: lsOk.mock,
      addEventListener: () => {},
      dispatchEvent: () => true,
    };
    (globalThis as any).localStorage = lsOk.mock;
    (globalThis as any).document = {
      visibilityState: 'visible',
      addEventListener: () => {},
    };

    try {
      const { questionReviewScheduler } = await import('../src/services/questionReviewScheduler');
      // Simulate hydrating an authenticated user through the scheduler's real migration path
      (questionReviewScheduler as any).initialized = false;
      (questionReviewScheduler as any).currentAuthUid = 'uid-mig';
      (questionReviewScheduler as any).reviewStates.clear();
      (questionReviewScheduler as any).idbHydrationPromiseByScope.clear();
      questionReviewScheduler.init();
      await (questionReviewScheduler as any).ensureIndexedDBHydrated('uid-mig');

      const migrated = await loadReviewStatesFromCache('uid-mig');
      assert.ok(migrated && migrated.some((s) => s.memoryKey === 'word:abate' && s.seenCount === 6));
      assert.equal(lsOk.getClearCalls(), 0, 'Must NEVER call localStorage.clear()');
      assert.equal(lsOk.store.get('vocabclash_user_prefs'), '{"sound":true}', 'Unrelated localStorage key must remain intact');
      assert.equal(lsOk.store.has('vocabclash_review_states_v3_uid-mig'), false, 'Only scheduler key should be removed after IDB write succeeds');

      // 3b. When IDB write fails, localStorage key is preserved (never deleted) and fallback write succeeds
      const failAdapter = createMemoryReviewAdapter({ failWrites: true });
      setReviewStateCacheAdapterForTests(failAdapter.adapter);

      const lsFail = createMockLocalStorage();
      lsFail.store.set('vocabclash_user_prefs', '{"sound":false}');
      lsFail.store.set(
        'vocabclash_review_states_v3_uid-fail',
        JSON.stringify([makeReviewState('word:candid', { seenCount: 2, correctCount: 2 })])
      );
      (globalThis as any).window.localStorage = lsFail.mock;
      (globalThis as any).localStorage = lsFail.mock;

      (questionReviewScheduler as any).currentAuthUid = 'uid-fail';
      (questionReviewScheduler as any).reviewStates.clear();
      (questionReviewScheduler as any).idbHydrationPromiseByScope.clear();
      (questionReviewScheduler as any).loadFromLocalStorage();
      await (questionReviewScheduler as any).ensureIndexedDBHydrated('uid-fail');

      assert.equal(lsFail.getClearCalls(), 0);
      assert.equal(
        lsFail.store.has('vocabclash_review_states_v3_uid-fail'),
        true,
        'Must keep localStorage review states intact when IndexedDB write fails'
      );
      assert.equal(lsFail.store.get('vocabclash_user_prefs'), '{"sound":false}');

      // 3c. Single quota warning behavior when both IDB and localStorage fail
      const lsQuota = createMockLocalStorage({ throwQuotaOnSet: true });
      (globalThis as any).window.localStorage = lsQuota.mock;
      (globalThis as any).localStorage = lsQuota.mock;
      (questionReviewScheduler as any).localStorageQuotaWarned = false;

      const origWarn = console.warn;
      let warnCount = 0;
      console.warn = (...args: any[]) => {
        if (String(args[0] || '').includes('Failed to save review states')) {
          warnCount += 1;
        }
      };
      try {
        (questionReviewScheduler as any).saveToLocalStorage(true);
        (questionReviewScheduler as any).saveToLocalStorage(true);
        await new Promise((r) => setTimeout(r, 20));
        assert.equal(warnCount, 1, 'Quota warning must log only once per failure streak');
      } finally {
        console.warn = origWarn;
      }
    } finally {
      (globalThis as any).window = originalWindow;
      (globalThis as any).localStorage = originalLS;
      (globalThis as any).document = originalDoc;
      setReviewStateCacheAdapterForTests(null);
    }
  });

  await test('4. shouldRunResumeReconcile and shouldForceOnlineReconcile deduplicate bursts without blocking legitimate refreshes', () => {
    const t0 = 1_750_000_000_000;

    // Startup online event right after mount (lastReconcileAt === 0) must NOT force a duplicate read
    assert.equal(shouldForceOnlineReconcile(0, t0), false);
    assert.equal(shouldForceOnlineReconcile(t0, t0 + 10_000), false);
    assert.equal(shouldForceOnlineReconcile(t0, t0 + RESUME_ONLINE_FORCE_MIN_GAP_MS + 1), true);

    // Burst: first reconcile allowed, subsequent visibility/focus/inFlight blocked
    assert.equal(
      shouldRunResumeReconcile({
        uid: 'uid-1',
        lastReconcileAt: 0,
        lastSnapshotAt: 0,
        inFlight: false,
        now: t0,
      }),
      true
    );
    assert.equal(
      shouldRunResumeReconcile({
        uid: 'uid-1',
        lastReconcileAt: 0,
        lastSnapshotAt: 0,
        inFlight: true,
        now: t0 + 100,
      }),
      false
    );
    assert.equal(
      shouldRunResumeReconcile({
        uid: 'uid-1',
        lastReconcileAt: t0,
        lastSnapshotAt: 0,
        inFlight: false,
        now: t0 + 15_000,
      }),
      false
    );

    // Blocked when onSnapshot emitted recently (< 45s) even if lastReconcileAt is old
    assert.equal(
      shouldRunResumeReconcile({
        uid: 'uid-1',
        lastReconcileAt: t0 - RESUME_RECONCILE_THROTTLE_MS - 5_000,
        lastSnapshotAt: t0 - 10_000,
        inFlight: false,
        now: t0,
      }),
      false
    );

    // Allowed once both throttle (90s) and snapshot freshness (45s) have elapsed
    assert.equal(
      shouldRunResumeReconcile({
        uid: 'uid-1',
        lastReconcileAt: t0 - RESUME_RECONCILE_THROTTLE_MS - 1,
        lastSnapshotAt: t0 - RESUME_SNAPSHOT_FRESH_MS - 1,
        inFlight: false,
        now: t0,
      }),
      true
    );

    // Hidden/offline/guest skipped unless forced (and offline/guest always skipped)
    assert.equal(
      shouldRunResumeReconcile({
        uid: 'uid-1',
        lastReconcileAt: 0,
        lastSnapshotAt: 0,
        inFlight: false,
        hidden: true,
        now: t0,
      }),
      false
    );
    assert.equal(
      shouldRunResumeReconcile({
        uid: 'default_user',
        lastReconcileAt: 0,
        lastSnapshotAt: 0,
        inFlight: false,
        force: true,
        now: t0,
      }),
      false
    );
  });

  await test('5. shouldTriggerVaultAutoHeal enforces 30s cooldown to prevent unguarded commit loops', () => {
    const t0 = 1_750_000_000_000;
    assert.equal(
      shouldTriggerVaultAutoHeal({
        uid: 'uid-vault-1',
        mergedSig: 'a:1:0:0:0:1',
        cloudCompactedSig: 'a:1:0:0:0:0',
        inFlight: false,
        lastAttempt: { uid: 'uid-vault-1', sig: 'a:1:0:0:0:1', at: t0 },
        now: t0 + 1_000,
      }),
      false
    );
    assert.equal(
      shouldTriggerVaultAutoHeal({
        uid: 'uid-vault-1',
        mergedSig: 'a:1:0:0:0:1',
        cloudCompactedSig: 'a:1:0:0:0:0',
        inFlight: true,
        lastAttempt: null,
        now: t0 + VAULT_AUTO_HEAL_COOLDOWN_MS + 1,
      }),
      false
    );
    assert.equal(
      shouldTriggerVaultAutoHeal({
        uid: 'uid-vault-1',
        mergedSig: 'a:1:0:0:0:1',
        cloudCompactedSig: 'a:1:0:0:0:0',
        inFlight: false,
        lastAttempt: { uid: 'uid-vault-1', sig: 'a:1:0:0:0:1', at: t0 },
        now: t0 + VAULT_AUTO_HEAL_COOLDOWN_MS + 1,
      }),
      true
    );
  });

  await test('6. dailyChallengePersistenceCore deduplicates concurrent backfillMissingCanonicalRecords per UID', async () => {
    let txCalls = 0;
    const canonical = new Map<string, Record<string, any>>();

    const adapter: DailyChallengeStoreAdapter = {
      async queryCanonicalRange() {
        return [];
      },
      async getCanonicalDayDoc(_uid, date) {
        return canonical.get(date) || null;
      },
      async queryLegacySubcollection() {
        return [];
      },
      async getUserRootDoc() {
        return null;
      },
      async runTransaction(fn) {
        txCalls += 1;
        await new Promise((r) => setTimeout(r, 15));
        return fn({
          async getCanonicalDay(_uid, date) {
            return canonical.get(date) || null;
          },
          async getUserRoot() {
            return null;
          },
          setCanonicalDay(_uid, date, payload) {
            canonical.set(date, payload);
          },
          mergeUserRoot() {},
        });
      },
      isQuotaExhausted: () => false,
      sanitizePayload: (v) => v,
      getCurrentEmail: () => 'learner@example.com',
      now: () => 1_750_000_000_000,
    };

    const coordinator = createDailyChallengeCoordinator(adapter);
    const candidates = [
      {
        date: '2026-12-28',
        score: 15,
        maxMarks: 20,
        percentage: 75,
        totalQuestions: 20,
        answeredCount: 20,
        correctCount: 15,
        wrongCount: 5,
        timeTakenSeconds: 180,
        timestamp: 1_750_000_000_000,
        completedAt: 1_750_000_000_000,
        rankPointsAwarded: 55,
      },
      {
        date: '2026-12-29',
        score: 18,
        maxMarks: 20,
        percentage: 90,
        totalQuestions: 20,
        answeredCount: 20,
        correctCount: 18,
        wrongCount: 2,
        timeTakenSeconds: 150,
        timestamp: 1_750_000_001_000,
        completedAt: 1_750_000_001_000,
        rankPointsAwarded: 61,
      },
    ];

    const [res1, res2] = await Promise.all([
      coordinator.backfillMissingCanonicalRecords('uid-dc-1', candidates),
      coordinator.backfillMissingCanonicalRecords('uid-dc-1', candidates),
    ]);

    assert.equal(txCalls, 2, 'Concurrent backfills must share ONE pass (1 tx per missing date, not 2x)');
    assert.equal(res1.written, 2);
    assert.equal(res2.written, 2);

    coordinator.clearUserState('uid-dc-1');
  });

  await test('7. Manifest-absent -> bootstrap transition reconciles writes made while manifest was absent, then returns to 0 full fetches', async () => {
    const qbMem = createMemoryQuestionBankAdapter();
    setQuestionBankCacheAdapterForTests(qbMem.adapter);

    const t0 = Date.now();
    const q1 = makePyq('pyq-pre-1', 'PRE_EXISTING', t0 - 120_000);
    const q2WhileAbsent = makePyq('pyq-absent-2', 'ADDED_WHILE_MANIFEST_ABSENT', t0 - 30_000);

    let cloudBank: Question[] = [q1];
    let manifestState: { status: 'missing' } | { status: 'ok'; manifest: QuestionBankManifest } = {
      status: 'missing',
    };
    let manifestReads = 0;
    let fullFetches = 0;

    try {
      await questionBankEngine.resetForTests();
      questionBankEngine.setCloudFetchHandlersForTests({
        manifest: async () => {
          manifestReads += 1;
          return manifestState;
        },
        docsByIds: async () => ({ questions: [], missingIds: [], ok: true }),
        full: async () => {
          fullFetches += 1;
          return { ok: true, questions: cloudBank };
        },
        delta: async () => ({ ok: true, questions: [] }),
      });

      // Phase A: Manifest missing -> legacy cache gets q1 with syncedManifestVersion === 0
      await questionBankEngine.refreshFromFirestore(false);
      await flushQuestionBankCache();
      assert.equal(fullFetches, 1);
      const snapA = qbMem.getSnapshot();
      assert.ok(snapA);
      assert.equal(snapA!.meta.syncedManifestVersion, 0);
      assert.equal(snapA!.meta.sourceMode, 'legacy');

      // Phase B: Admin writes q2 while manifest is still absent, then operator bootstraps manifest v1
      cloudBank = [q1, q2WhileAbsent];
      manifestState = {
        status: 'ok',
        manifest: {
          schemaVersion: QUESTION_BANK_MANIFEST_SCHEMA_VERSION,
          version: 1,
          updatedAt: t0,
          minIncrementalVersion: 0,
          lastOperation: 'bootstrap',
          recentChanges: [],
          recentDeletedIds: [],
        },
      };

      // Simulate reload after manifest check TTL has elapsed
      const olderThanTtl = t0 - 2 * 60 * 60 * 1000;
      snapA!.meta.lastFetchedAt = olderThanTtl;
      snapA!.meta.lastManifestCheckAt = olderThanTtl;
      await questionBankEngine.resetForTests();
      await qbMem.adapter.write(snapA!);
      questionBankEngine.setCloudFetchHandlersForTests({
        manifest: async () => {
          manifestReads += 1;
          return manifestState;
        },
        docsByIds: async () => ({ questions: [], missingIds: [], ok: true }),
        full: async () => {
          fullFetches += 1;
          return { ok: true, questions: cloudBank };
        },
        delta: async () => ({ ok: true, questions: [] }),
      });

      // Phase C: Client sees manifest v1 for the first time -> MUST run 1 full reconcile capturing q2
      await questionBankEngine.refreshFromFirestore(false);
      await flushQuestionBankCache();
      assert.equal(fullFetches, 2, 'Legacy client transitioning to bootstrapped manifest must run exactly one full reconcile');
      assert.equal(
        questionBankEngine.getCanonicalQuestionById('pyq-absent-2')?.wordOrPhrase,
        'ADDED_WHILE_MANIFEST_ABSENT'
      );
      const snapC = qbMem.getSnapshot();
      assert.ok(snapC);
      assert.equal(snapC!.meta.syncedManifestVersion, 1);
      assert.equal(snapC!.meta.sourceMode, 'manifest');

      // Phase D: Subsequent reload past TTL with unchanged manifest v1 -> 0 full fetches!
      snapC!.meta.lastFetchedAt = olderThanTtl;
      snapC!.meta.lastManifestCheckAt = olderThanTtl;
      await questionBankEngine.resetForTests();
      await qbMem.adapter.write(snapC!);
      questionBankEngine.setCloudFetchHandlersForTests({
        manifest: async () => {
          manifestReads += 1;
          return manifestState;
        },
        docsByIds: async () => ({ questions: [], missingIds: [], ok: true }),
        full: async () => {
          fullFetches += 1;
          return { ok: true, questions: cloudBank };
        },
        delta: async () => ({ ok: true, questions: [] }),
      });
      await questionBankEngine.refreshFromFirestore(false);
      await flushQuestionBankCache();
      assert.equal(fullFetches, 2, 'Subsequent checks with unchanged manifest v1 must perform 0 full fetches');
      assert.equal(manifestReads, 3);
    } finally {
      setQuestionBankCacheAdapterForTests(null);
    }
  });

  const failed = results.filter((r) => !r.passed);
  console.log(`\nSummary: ${results.length - failed.length}/${results.length} passed`);
  if (failed.length > 0) {
    process.exit(1);
  }
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
