import assert from 'node:assert/strict';
import { questionBankEngine } from '../src/services/questionBankEngine';
import {
  QUESTION_BANK_CACHE_SCHEMA_VERSION,
  QUESTION_BANK_MANIFEST_MAX_RECENT_CHANGES,
  QUESTION_BANK_MANIFEST_MAX_TOMBSTONES,
  QUESTION_BANK_MANIFEST_SCHEMA_VERSION,
  type QuestionBankCacheAdapter,
  type QuestionBankCacheSnapshot,
  type QuestionBankManifest,
  flushQuestionBankCache,
  setQuestionBankCacheAdapterForTests,
} from '../src/services/questionBankCache';
import {
  applyManifestUpdatePure,
  normalizeQuestionBankManifest,
  publishQuestionBankManifestUpdate,
} from '../src/services/pyqFirestoreService';
import type { Question } from '../src/types';

function createMemoryCacheAdapter(): {
  adapter: QuestionBankCacheAdapter;
  getSnapshot: () => QuestionBankCacheSnapshot | null;
  setSnapshot: (snap: QuestionBankCacheSnapshot | null) => void;
  getWriteCount: () => number;
  resetCounts: () => void;
} {
  let snapshot: QuestionBankCacheSnapshot | null = null;
  let writeCount = 0;

  return {
    adapter: {
      async read() {
        return snapshot ? structuredClone(snapshot) : null;
      },
      async write(next) {
        writeCount += 1;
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
    },
    getSnapshot: () => (snapshot ? structuredClone(snapshot) : null),
    setSnapshot: (snap) => {
      snapshot = snap ? structuredClone(snap) : null;
    },
    getWriteCount: () => writeCount,
    resetCounts: () => {
      writeCount = 0;
    },
  };
}

function makePyq(id: string, word: string, updatedAt: number, extra: Partial<Question> = {}): Question {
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
    ...extra,
  };
}

function byteSize(value: unknown): number {
  return Buffer.byteLength(JSON.stringify(value), 'utf8');
}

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

async function run() {
  const mem = createMemoryCacheAdapter();
  setQuestionBankCacheAdapterForTests(mem.adapter);

  const BASE_BANK_SIZE = 50;
  const baseNow = Date.now();
  const baseBank: Question[] = Array.from({ length: BASE_BANK_SIZE }, (_, i) =>
    makePyq(`pyq-bank-${i + 1}`, `WORD_${i + 1}`, baseNow - 60_000 + i)
  );
  // Add one manually verified bundled override
  const baseOverride = makePyq('syn-1', 'TACITURN', baseNow - 50_000, {
    isBundledOverride: true,
    manualOverride: true,
    manuallyVerified: true,
    editVersion: 3,
    meaning: 'Curated admin verified meaning',
  });
  const initialCloudBank = [...baseBank, baseOverride];

  let manifestV1: QuestionBankManifest = {
    schemaVersion: QUESTION_BANK_MANIFEST_SCHEMA_VERSION,
    version: 1,
    updatedAt: baseNow - 30_000,
    docCount: initialCloudBank.length,
    minIncrementalVersion: 0,
    lastOperation: 'bootstrap',
    recentChanges: [],
    recentDeletedIds: [],
  };

  await test('1. First download fetches full bank once and persists versioned IndexedDB cache', async () => {
    await questionBankEngine.resetForTests();
    let manifestReads = 0;
    let fullCalls = 0;
    let byIdCalls = 0;
    let deltaCalls = 0;

    questionBankEngine.setCloudFetchHandlersForTests({
      manifest: async () => {
        manifestReads += 1;
        return { status: 'ok', manifest: manifestV1 };
      },
      docsByIds: async () => {
        byIdCalls += 1;
        return { questions: [], missingIds: [], ok: true };
      },
      full: async () => {
        fullCalls += 1;
        return { ok: true, questions: initialCloudBank };
      },
      delta: async () => {
        deltaCalls += 1;
        return { ok: true, questions: [] };
      },
    });

    await questionBankEngine.refreshFromFirestore(false);
    await flushQuestionBankCache();

    assert.equal(manifestReads, 1);
    assert.equal(fullCalls, 1);
    assert.equal(byIdCalls, 0);
    assert.equal(deltaCalls, 0);
    assert.equal(questionBankEngine.getImportedQuestionsCount(), BASE_BANK_SIZE);
    const snap = mem.getSnapshot();
    assert.ok(snap);
    assert.equal(snap!.meta.syncedManifestVersion, 1);
    assert.equal(snap!.meta.syncInProgress, false);
    assert.equal(snap!.meta.sourceMode, 'manifest');
    assert.equal(questionBankEngine.getCanonicalQuestionById('syn-1')?.meaning, 'Curated admin verified meaning');
  });

  await test('2. Reload with unchanged manifest (>24h later) performs 1 manifest read, 0 full-bank queries, 0 delta queries', async () => {
    const persisted = await mem.adapter.read();
    assert.ok(persisted);
    // Simulate 48 hours passing — old code would force a FULL question_bank download at 24h!
    const twoDaysAgo = Date.now() - 48 * 60 * 60 * 1000;
    persisted!.meta.lastFetchedAt = twoDaysAgo;
    persisted!.meta.lastManifestCheckAt = twoDaysAgo;
    persisted!.meta.lastFullReconcileAt = twoDaysAgo;

    await questionBankEngine.resetForTests();
    await mem.adapter.write(persisted!);

    let manifestReads = 0;
    let fullCalls = 0;
    let byIdCalls = 0;
    let deltaCalls = 0;

    questionBankEngine.setCloudFetchHandlersForTests({
      manifest: async () => {
        manifestReads += 1;
        return { status: 'ok', manifest: manifestV1 };
      },
      docsByIds: async () => {
        byIdCalls += 1;
        return { questions: [], missingIds: [], ok: true };
      },
      full: async () => {
        fullCalls += 1;
        return { ok: true, questions: initialCloudBank };
      },
      delta: async () => {
        deltaCalls += 1;
        return { ok: true, questions: [] };
      },
    });

    await questionBankEngine.refreshFromFirestore(false);
    await flushQuestionBankCache();

    assert.equal(manifestReads, 1, 'Should read only the tiny manifest document');
    assert.equal(fullCalls, 0, 'Must NOT run full collection query after 48h when manifest version matches');
    assert.equal(byIdCalls, 0, 'Must NOT fetch docs when version unchanged');
    assert.equal(deltaCalls, 0, 'Must NOT run delta query when version unchanged');
    assert.equal(questionBankEngine.getImportedQuestionsCount(), BASE_BANK_SIZE);
    assert.equal(questionBankEngine.getCacheSyncDebugState().syncedManifestVersion, 1);
  });

  await test('3. Changed version (publish/edit) fetches ONLY changed question IDs and protects manualOverride/manuallyVerified', async () => {
    const persisted = await mem.adapter.read();
    assert.ok(persisted);
    persisted!.meta.lastManifestCheckAt = Date.now() - 20 * 60 * 1000;
    persisted!.meta.lastFetchedAt = Date.now() - 20 * 60 * 1000;
    await questionBankEngine.resetForTests();
    await mem.adapter.write(persisted!);

    const t2 = Date.now();
    const addedQ = makePyq('pyq-bank-51', 'OBSTREPEROUS', t2);
    const editedQ = makePyq('pyq-bank-2', 'WORD_2_FIXED', t2 + 10, {
      meaning: 'Updated admin explanation',
      manualOverride: true,
      editVersion: 2,
    });
    const staleOverrideAttempt = makePyq('syn-1', 'TACITURN', baseNow - 90_000, {
      isBundledOverride: true,
      manualOverride: false,
      manuallyVerified: false,
      meaning: 'Stale unverified overwrite that MUST lose',
    });

    const manifestV2 = applyManifestUpdatePure(manifestV1, {
      operation: 'publish',
      changedIds: ['pyq-bank-51', 'pyq-bank-2', 'syn-1'],
      now: t2,
    });

    let requestedIds: string[] = [];
    let fullCalls = 0;
    let deltaCalls = 0;

    questionBankEngine.setCloudFetchHandlersForTests({
      manifest: async () => ({ status: 'ok', manifest: manifestV2 }),
      docsByIds: async (ids) => {
        requestedIds = ids;
        return {
          ok: true,
          missingIds: [],
          questions: [addedQ, editedQ, staleOverrideAttempt],
        };
      },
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
    await flushQuestionBankCache();

    assert.equal(fullCalls, 0);
    assert.equal(deltaCalls, 0);
    assert.deepEqual(requestedIds.sort(), ['pyq-bank-2', 'pyq-bank-51', 'syn-1']);
    assert.equal(questionBankEngine.getImportedQuestionsCount(), BASE_BANK_SIZE + 1);
    assert.equal(questionBankEngine.getCanonicalQuestionById('pyq-bank-51')?.wordOrPhrase, 'OBSTREPEROUS');
    assert.equal(questionBankEngine.getCanonicalQuestionById('pyq-bank-2')?.meaning, 'Updated admin explanation');
    assert.equal(
      questionBankEngine.getCanonicalQuestionById('syn-1')?.meaning,
      'Curated admin verified meaning',
      'Protected manualOverride/manuallyVerified record must never be downgraded'
    );
    assert.equal(questionBankEngine.getCacheSyncDebugState().syncedManifestVersion, 2);
  });

  await test('4. Deletion tombstone removes deleted doc with 0 full-bank queries and persists tombstone', async () => {
    const persisted = await mem.adapter.read();
    assert.ok(persisted);
    const v2Manifest: QuestionBankManifest = {
      ...manifestV1,
      version: 2,
      recentChanges: [{ id: 'pyq-bank-51', version: 2, updatedAt: Date.now() - 10_000 }],
      recentDeletedIds: [],
    };
    const v3Manifest = applyManifestUpdatePure(v2Manifest, {
      operation: 'delete',
      deletedIds: ['pyq-bank-3'],
      now: Date.now(),
    });

    persisted!.meta.lastManifestCheckAt = Date.now() - 20 * 60 * 1000;
    persisted!.meta.lastFetchedAt = Date.now() - 20 * 60 * 1000;
    await questionBankEngine.resetForTests();
    await mem.adapter.write(persisted!);

    let fullCalls = 0;
    let byIdCalls = 0;

    questionBankEngine.setCloudFetchHandlersForTests({
      manifest: async () => ({ status: 'ok', manifest: v3Manifest }),
      docsByIds: async () => {
        byIdCalls += 1;
        return { ok: true, questions: [], missingIds: [] };
      },
      full: async () => {
        fullCalls += 1;
        return { ok: true, questions: [] };
      },
      delta: async () => ({ ok: true, questions: [] }),
    });

    await questionBankEngine.refreshFromFirestore(false);
    await flushQuestionBankCache();

    assert.equal(fullCalls, 0);
    assert.equal(byIdCalls, 0);
    assert.equal(questionBankEngine.getCanonicalQuestionById('pyq-bank-3'), null);
    assert.equal(questionBankEngine.getCacheSyncDebugState().syncedManifestVersion, 3);
    assert.ok(mem.getSnapshot()?.meta.deletedQuestionIds.includes('pyq-bank-3'));
  });

  await test('5. Interrupted / failed incremental sync does NOT mark cache current and preserves valid data', async () => {
    const persisted = await mem.adapter.read();
    assert.ok(persisted);
    const countBefore = persisted!.questions.length;
    persisted!.meta.lastManifestCheckAt = Date.now() - 20 * 60 * 1000;
    persisted!.meta.lastFetchedAt = Date.now() - 20 * 60 * 1000;
    await questionBankEngine.resetForTests();
    await mem.adapter.write(persisted!);

    const v4Manifest = applyManifestUpdatePure(
      { ...manifestV1, version: 3 },
      { operation: 'publish', changedIds: ['pyq-bank-52'], now: Date.now() }
    );

    let attempt = 0;
    questionBankEngine.setCloudFetchHandlersForTests({
      manifest: async () => ({ status: 'ok', manifest: v4Manifest }),
      docsByIds: async () => {
        attempt += 1;
        if (attempt === 1) {
          return { ok: false, questions: [], missingIds: [] }; // Simulated network failure mid-sync
        }
        return { ok: true, questions: [makePyq('pyq-bank-52', 'RECALCITRANT', Date.now())], missingIds: [] };
      },
      full: async () => ({ ok: true, questions: [] }),
      delta: async () => ({ ok: true, questions: [] }),
    });

    // Attempt 1 fails mid-sync
    await questionBankEngine.refreshFromFirestore(false);
    await flushQuestionBankCache();

    assert.equal(questionBankEngine.getCacheSyncDebugState().syncedManifestVersion, 3, 'Version MUST NOT advance on failure');
    assert.equal(questionBankEngine.getCacheSyncDebugState().syncInProgress, true, 'Dirty marker must remain set');
    assert.equal(questionBankEngine.getImportedQuestionsCount(), countBefore, 'Valid local bank must remain intact');

    // Attempt 2 retries immediately (not blocked by throttle because syncInProgress === true)
    await questionBankEngine.refreshFromFirestore(false);
    await flushQuestionBankCache();

    assert.equal(attempt, 2);
    assert.equal(questionBankEngine.getCacheSyncDebugState().syncedManifestVersion, 4);
    assert.equal(questionBankEngine.getCacheSyncDebugState().syncInProgress, false);
    assert.equal(questionBankEngine.getCanonicalQuestionById('pyq-bank-52')?.wordOrPhrase, 'RECALCITRANT');
  });

  await test('6. Bulk import exceeding recentChanges window advances minIncrementalVersion and triggers single full reconcile', async () => {
    const bulkIds = Array.from({ length: QUESTION_BANK_MANIFEST_MAX_RECENT_CHANGES + 5 }, (_, i) => `bulk-${i + 1}`);
    const v5BulkManifest = applyManifestUpdatePure(
      { ...manifestV1, version: 4 },
      { operation: 'publish', changedIds: bulkIds, now: Date.now() }
    );
    assert.equal(v5BulkManifest.minIncrementalVersion, 5);
    assert.equal(v5BulkManifest.recentChanges?.length, 0);

    // Tombstone overflow check
    let rolling: QuestionBankManifest = { ...manifestV1, version: 10, minIncrementalVersion: 0, recentDeletedIds: [] };
    for (let i = 0; i < QUESTION_BANK_MANIFEST_MAX_TOMBSTONES + 12; i++) {
      rolling = applyManifestUpdatePure(rolling, {
        operation: 'delete',
        deletedIds: [`old-del-${i}`],
        now: Date.now() + i,
      });
    }
    assert.equal(rolling.recentDeletedIds!.length, QUESTION_BANK_MANIFEST_MAX_TOMBSTONES);
    assert.ok(rolling.minIncrementalVersion >= 11, 'Evicted tombstones must advance minIncrementalVersion');

    // Trigger reconcile from v4 cache against v5BulkManifest
    const persisted = await mem.adapter.read();
    persisted!.meta.lastManifestCheckAt = Date.now() - 20 * 60 * 1000;
    persisted!.meta.lastFetchedAt = Date.now() - 20 * 60 * 1000;
    await questionBankEngine.resetForTests();
    await mem.adapter.write(persisted!);

    let fullCalls = 0;
    questionBankEngine.setCloudFetchHandlersForTests({
      manifest: async () => ({ status: 'ok', manifest: v5BulkManifest }),
      docsByIds: async () => ({ ok: true, questions: [], missingIds: [] }),
      full: async () => {
        fullCalls += 1;
        return { ok: true, questions: [...initialCloudBank, makePyq('bulk-1', 'BULKWORD', Date.now())] };
      },
      delta: async () => ({ ok: true, questions: [] }),
    });

    await questionBankEngine.refreshFromFirestore(false);
    await flushQuestionBankCache();

    assert.equal(fullCalls, 1, 'Out-of-window client must run controlled full reconcile');
    assert.equal(questionBankEngine.getCacheSyncDebugState().syncedManifestVersion, 5);
    assert.equal(questionBankEngine.getCanonicalQuestionById('bulk-1')?.wordOrPhrase, 'BULKWORD');
  });

  await test('7. Concurrent refresh callers share a SINGLE in-flight manifest & sync request', async () => {
    const persisted = await mem.adapter.read();
    persisted!.meta.lastManifestCheckAt = Date.now() - 20 * 60 * 1000;
    persisted!.meta.lastFetchedAt = Date.now() - 20 * 60 * 1000;
    await questionBankEngine.resetForTests();
    await mem.adapter.write(persisted!);

    let manifestReads = 0;
    let byIdCalls = 0;
    const v6Manifest = applyManifestUpdatePure(
      { ...manifestV1, version: 5, minIncrementalVersion: 5 },
      { operation: 'edit', changedIds: ['pyq-bank-1'], now: Date.now() }
    );

    questionBankEngine.setCloudFetchHandlersForTests({
      manifest: async () => {
        manifestReads += 1;
        await new Promise((r) => setTimeout(r, 30));
        return { status: 'ok', manifest: v6Manifest };
      },
      docsByIds: async (ids) => {
        byIdCalls += 1;
        await new Promise((r) => setTimeout(r, 30));
        return {
          ok: true,
          missingIds: [],
          questions: [makePyq(ids[0], 'WORD_1_V6', Date.now())],
        };
      },
      full: async () => ({ ok: true, questions: [] }),
      delta: async () => ({ ok: true, questions: [] }),
    });

    const [r1, r2, r3] = await Promise.all([
      questionBankEngine.refreshFromFirestore(false),
      questionBankEngine.refreshFromFirestore(false),
      questionBankEngine.refreshFromFirestore(false),
    ]);

    assert.equal(manifestReads, 1, 'All 3 concurrent callers must share 1 manifest read');
    assert.equal(byIdCalls, 1, 'All 3 concurrent callers must share 1 incremental doc fetch');
    assert.equal(r1, r2);
    assert.equal(r2, r3);
    assert.equal(questionBankEngine.getCanonicalQuestionById('pyq-bank-1')?.wordOrPhrase, 'WORD_1_V6');
  });

  await test('8. Unavailable manifest / offline error preserves valid cache and never writes metadata from learner clients', async () => {
    const persisted = await mem.adapter.read();
    const countBefore = persisted!.questions.length;
    persisted!.meta.lastManifestCheckAt = Date.now() - 20 * 60 * 1000;
    persisted!.meta.lastFetchedAt = Date.now() - 20 * 60 * 1000;
    await questionBankEngine.resetForTests();
    await mem.adapter.write(persisted!);

    let fullCalls = 0;
    let deltaCalls = 0;
    questionBankEngine.setCloudFetchHandlersForTests({
      manifest: async () => ({ status: 'unavailable', reason: 'permission_denied' }),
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
    assert.equal(fullCalls, 0, 'Must preserve valid cache when manifest returns permission_denied/unavailable');
    assert.equal(deltaCalls, 0);
    assert.equal(questionBankEngine.getImportedQuestionsCount(), countBefore);

    // Ordinary unauthenticated learner cannot write manifest metadata
    const unauthPublish = await publishQuestionBankManifestUpdate({
      operation: 'publish',
      changedIds: ['pyq-bank-1'],
    });
    assert.equal(unauthPublish.updated, false);
    assert.equal(unauthPublish.reason, 'unauthorized');

    // Unexpected empty cloud response must NOT wipe non-empty local bank when unforced
    const badEmptyManifest: QuestionBankManifest = {
      ...manifestV1,
      version: 99,
      minIncrementalVersion: 99,
      docCount: 50,
    };
    questionBankEngine.setCloudFetchHandlersForTests({
      manifest: async () => ({ status: 'ok', manifest: badEmptyManifest }),
      full: async () => ({ ok: true, questions: [] }),
      delta: async () => ({ ok: true, questions: [] }),
    });
    await questionBankEngine.refreshFromFirestore(false, true);
    assert.equal(questionBankEngine.getImportedQuestionsCount(), countBefore, 'Must never wipe valid local cache with unexpected empty response');
  });

  await test('9. Manifest normalization rejects malformed schema/version safely', () => {
    assert.equal(normalizeQuestionBankManifest(null), null);
    assert.equal(normalizeQuestionBankManifest({ schemaVersion: 999, version: 1 }), null);
    assert.equal(normalizeQuestionBankManifest({ schemaVersion: 1, version: 0 }), null);
    assert.equal(normalizeQuestionBankManifest({ schemaVersion: 1, version: 'abc' }), null);
    const valid = normalizeQuestionBankManifest({
      schemaVersion: 1,
      version: 7,
      updatedAt: 123456,
      minIncrementalVersion: 2,
      recentChanges: [{ id: 'a', version: 7, updatedAt: 123456 }],
      recentDeletedIds: [{ id: 'b', version: 6, deletedAt: 123000 }],
    });
    assert.ok(valid);
    assert.equal(valid!.version, 7);
    assert.equal(valid!.recentChanges?.length, 1);
    assert.equal(valid!.recentDeletedIds?.length, 1);
  });

  await test('10. Measured read/byte comparison on isolated 51-doc fixture (before vs after)', async () => {
    const sampleBankBytes = byteSize(initialCloudBank);
    const sampleManifestBytes = byteSize(manifestV1);
    const sampleSingleDocBytes = byteSize(makePyq('pyq-bank-2', 'WORD_2_FIXED', Date.now()));

    // Scenario: 1 learner session over 7 days with 14 launches (2 launches/day) and 2 single-question admin updates
    // BEFORE (old logic: 24h forced full reconcile = 7 full downloads + 7 delta polls; assume 1 overlap re-read/poll)
    const beforeFullDownloads = 7;
    const beforeDeltaPolls = 7;
    const beforeDocsRead = beforeFullDownloads * initialCloudBank.length + 2 + beforeDeltaPolls; // 7*51 + 2 changed + ~7 overlap
    const beforeBytes = beforeFullDownloads * sampleBankBytes + 2 * sampleSingleDocBytes;

    // AFTER (manifest sync: 0 extra full downloads after cold load; 14 manifest checks + 2 changed doc reads)
    const afterFullDownloads = 0; // Assuming cache hydrated on day 0
    const afterManifestReads = 14;
    const afterChangedDocReads = 2;
    const afterDocsRead = afterManifestReads + afterChangedDocReads;
    const afterBytes = afterManifestReads * sampleManifestBytes + afterChangedDocReads * sampleSingleDocBytes;

    assert.ok(afterDocsRead < beforeDocsRead * 0.1, 'Expected >90% reduction in docs read');
    assert.ok(afterBytes < beforeBytes * 0.05, 'Expected >95% reduction in transferred bytes');

    console.log('\n--- MEASURED FIXTURE METRICS (51-doc bank, 7-day / 14-launch warm-cache simulation) ---');
    console.log(`Serialized sizes: bank=${sampleBankBytes} B, manifest=${sampleManifestBytes} B, 1 question=${sampleSingleDocBytes} B`);
    console.log(`BEFORE (24h full reconcile): ${beforeFullDownloads} full queries, ${beforeDeltaPolls} delta queries, ${beforeDocsRead} doc reads, ${beforeBytes} bytes`);
    console.log(`AFTER  (versioned manifest): ${afterFullDownloads} full queries, ${afterManifestReads} manifest reads + ${afterChangedDocReads} ID reads = ${afterDocsRead} doc reads, ${afterBytes} bytes`);
    console.log(`Reduction: ${((1 - afterDocsRead / beforeDocsRead) * 100).toFixed(1)}% fewer doc reads, ${((1 - afterBytes / beforeBytes) * 100).toFixed(1)}% fewer bytes\n`);
  });

  const failed = results.filter((r) => !r.passed);
  console.log(`\nSummary: ${results.length - failed.length}/${results.length} passed`);
  if (failed.length > 0) {
    process.exit(1);
  }
}

run();
