import assert from 'node:assert/strict';
import {
  QUESTION_BANK_MANIFEST_MAX_RECENT_CHANGES,
  QUESTION_BANK_MANIFEST_MAX_TOMBSTONES,
  computeNextServerManifest,
  commitWritesAtomicallyWithManifest,
  parseFsDocumentFields,
  toFsValue,
  type ServerQuestionBankManifest,
} from '../server/questionBankManifest';
import {
  VAULT_AUTO_HEAL_COOLDOWN_MS,
  buildVaultChunksMetaKey,
  computeVaultTombstonesSignature,
  shouldFetchVaultChunksForSnapshot,
  shouldTriggerVaultAutoHeal,
} from '../src/utils/vaultSyncUtils';

interface MockDoc {
  fields: Record<string, any>;
  updateTime: string;
}

class InMemoryFirestoreRest {
  docs = new Map<string, MockDoc>();
  private seq = 1;
  commitCalls: Array<{ writes: any[]; status: number }> = [];
  readCalls = 0;
  private failHook: ((ctx: { method: string; url: string; body?: any; commitIndex: number }) => Response | null) | null = null;
  private concurrentHook: ((ctx: { commitIndex: number; docs: Map<string, MockDoc> }) => void) | null = null;

  constructor(private projectId: string, private databaseId: string) {}

  docPath(col: string, id: string): string {
    return `projects/${this.projectId}/databases/${this.databaseId}/documents/${col}/${id}`;
  }

  seedManifest(manifest: ServerQuestionBankManifest): void {
    const fields: Record<string, any> = {};
    for (const [k, v] of Object.entries(manifest)) {
      if (v !== undefined) fields[k] = toFsValue(v);
    }
    this.docs.set(this.docPath('question_bank_meta', 'manifest'), {
      fields,
      updateTime: `2027-01-01T00:00:0${this.seq++}.000000Z`,
    });
  }

  getManifest(): ServerQuestionBankManifest | null {
    const d = this.docs.get(this.docPath('question_bank_meta', 'manifest'));
    if (!d) return null;
    return parseFsDocumentFields({ fields: d.fields }) as ServerQuestionBankManifest;
  }

  setFailHook(hook: typeof this.failHook): void {
    this.failHook = hook;
  }

  setConcurrentHook(hook: typeof this.concurrentHook): void {
    this.concurrentHook = hook;
  }

  fetchImpl: typeof fetch = async (input: any, init?: RequestInit): Promise<Response> => {
    const url = String(input);
    const method = (init?.method || 'GET').toUpperCase();

    if (this.failHook) {
      const injected = this.failHook({
        method,
        url,
        body: init?.body ? JSON.parse(String(init.body)) : undefined,
        commitIndex: this.commitCalls.length,
      });
      if (injected) {
        if (method === 'POST' && url.endsWith(':commit')) {
          this.commitCalls.push({
            writes: init?.body ? JSON.parse(String(init.body)).writes : [],
            status: injected.status,
          });
        }
        return injected;
      }
    }

    if (method === 'GET') {
      this.readCalls += 1;
      const match = url.match(/\/documents\/(.+)$/);
      const name = match ? `projects/${this.projectId}/databases/${this.databaseId}/documents/${match[1]}` : '';
      const doc = this.docs.get(name);
      if (!doc) {
        return new Response(JSON.stringify({ error: { status: 'NOT_FOUND', message: 'Document not found' } }), {
          status: 404,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      return new Response(JSON.stringify({ name, fields: doc.fields, updateTime: doc.updateTime }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }

    if (method === 'POST' && url.endsWith(':commit')) {
      const body = JSON.parse(String(init?.body || '{}'));
      const writes: any[] = Array.isArray(body.writes) ? body.writes : [];

      if (this.concurrentHook) {
        const hook = this.concurrentHook;
        this.concurrentHook = null;
        hook({ commitIndex: this.commitCalls.length, docs: this.docs });
      }

      // Check currentDocument.updateTime preconditions atomically before applying ANY write
      for (const w of writes) {
        const targetName = w.update?.name || w.delete;
        if (w.currentDocument?.updateTime) {
          const existing = this.docs.get(targetName);
          if (!existing || existing.updateTime !== w.currentDocument.updateTime) {
            this.commitCalls.push({ writes, status: 409 });
            return new Response(
              JSON.stringify({ error: { status: 'FAILED_PRECONDITION', message: 'Document updateTime mismatch' } }),
              { status: 409, headers: { 'Content-Type': 'application/json' } }
            );
          }
        }
      }

      const writeResults: any[] = [];
      for (const w of writes) {
        const nextUpdateTime = `2027-01-01T00:00:${String(this.seq++).padStart(2, '0')}.000000Z`;
        if (w.update) {
          this.docs.set(w.update.name, { fields: w.update.fields, updateTime: nextUpdateTime });
          writeResults.push({ updateTime: nextUpdateTime });
        } else if (w.delete) {
          this.docs.delete(w.delete);
          writeResults.push({});
        }
      }

      this.commitCalls.push({ writes, status: 200 });
      return new Response(JSON.stringify({ writeResults }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }

    return new Response('Unhandled mock request', { status: 500 });
  };
}

const PROJECT_ID = 'tactile-world-jq6d2';
const DB_ID = 'mock-db-id';

function makeQuestionWrite(id: string) {
  return {
    update: {
      name: `projects/${PROJECT_ID}/databases/${DB_ID}/documents/question_bank/${id}`,
      fields: { id: toFsValue(id), wordOrPhrase: toFsValue(`Word ${id}`) },
    },
  };
}

async function runTests() {
  let passed = 0;

  // Test 1: Single-batch atomic commit updates question + manifest together with updateTime precondition
  {
    const fs = new InMemoryFirestoreRest(PROJECT_ID, DB_ID);
    fs.seedManifest({
      schemaVersion: 1,
      version: 1,
      updatedAt: 1000,
      minIncrementalVersion: 0,
      lastOperation: 'bootstrap',
      recentChanges: [],
      recentDeletedIds: [],
    });

    const res = await commitWritesAtomicallyWithManifest(
      {
        chunks: [{ writes: [makeQuestionWrite('q1')], changedIds: ['q1'], itemCount: 1 }],
        operation: 'publish',
        operationId: 'op_single_1',
      },
      { fetchImpl: fs.fetchImpl, projectId: PROJECT_ID, databaseId: DB_ID, authToken: 'tok', nowFn: () => 2000 }
    );

    assert.equal(res.success, true);
    assert.equal(res.manifestUpdated, true);
    assert.equal(res.manifestVersion, 2);
    assert.equal(res.manifestStatus, 'committed');
    assert.equal(fs.commitCalls.length, 1);
    const writes = fs.commitCalls[0].writes;
    assert.equal(writes.length, 2, 'Question write and manifest write must commit in ONE atomic request');
    assert.ok(writes[1].currentDocument?.updateTime, 'Manifest write must include updateTime precondition');
    assert.equal(fs.getManifest()?.version, 2);
    assert.deepEqual(fs.getManifest()?.recentChanges.map((c) => c.id), ['q1']);
    passed++;
  }

  // Test 2: Interrupted multi-batch recovery with same operationId skips already-committed chunks
  {
    const fs = new InMemoryFirestoreRest(PROJECT_ID, DB_ID);
    fs.seedManifest({
      schemaVersion: 1,
      version: 5,
      updatedAt: 1000,
      minIncrementalVersion: 0,
      lastOperation: 'bootstrap',
      recentChanges: [],
      recentDeletedIds: [],
    });

    // Fail chunk 1 (second commit) on first attempt
    fs.setFailHook(({ method, commitIndex }) => {
      if (method === 'POST' && commitIndex === 1) {
        return new Response(JSON.stringify({ error: { message: 'Simulated network drop' } }), { status: 503 });
      }
      return null;
    });

    const chunks = [
      { writes: [makeQuestionWrite('a1'), makeQuestionWrite('a2')], changedIds: ['a1', 'a2'], itemCount: 2 },
      { writes: [makeQuestionWrite('b1'), makeQuestionWrite('b2')], changedIds: ['b1', 'b2'], itemCount: 2 },
    ];

    const firstAttempt = await commitWritesAtomicallyWithManifest(
      { chunks, operation: 'publish', operationId: 'op_multi_retry_1' },
      { fetchImpl: fs.fetchImpl, projectId: PROJECT_ID, databaseId: DB_ID, authToken: 'tok', nowFn: () => 3000 }
    );
    assert.equal(firstAttempt.success, false, 'Interrupted multi-batch must NOT report success');
    assert.equal(firstAttempt.committedCount, 2);
    assert.equal(fs.getManifest()?.pendingOperation?.operationId, 'op_multi_retry_1');
    assert.deepEqual(fs.getManifest()?.pendingOperation?.completedChunks, [0]);
    assert.equal(fs.getManifest()?.pendingOperation?.status, 'in_progress');

    // Simulate an unrelated single-chunk admin edit arriving BEFORE the retry — must NOT wipe pendingOperation!
    const concurrentSingle = await commitWritesAtomicallyWithManifest(
      {
        chunks: [{ writes: [makeQuestionWrite('solo1')], changedIds: ['solo1'], itemCount: 1 }],
        operation: 'edit',
      },
      { fetchImpl: fs.fetchImpl, projectId: PROJECT_ID, databaseId: DB_ID, authToken: 'tok', nowFn: () => 3500 }
    );
    assert.equal(concurrentSingle.success, true);
    assert.equal(fs.getManifest()?.pendingOperation?.operationId, 'op_multi_retry_1');
    assert.equal(fs.getManifest()?.pendingOperation?.status, 'in_progress');

    // Retry the original multi-batch operationId: chunk 0 must be skipped (0 duplicate writes!)
    fs.setFailHook(null);
    const commitsBeforeRetry = fs.commitCalls.length;
    const retryRes = await commitWritesAtomicallyWithManifest(
      { chunks, operation: 'publish', operationId: 'op_multi_retry_1' },
      { fetchImpl: fs.fetchImpl, projectId: PROJECT_ID, databaseId: DB_ID, authToken: 'tok', nowFn: () => 4000 }
    );
    assert.equal(retryRes.success, true);
    assert.equal(retryRes.skippedDuplicateChunks, 1);
    assert.equal(fs.commitCalls.length - commitsBeforeRetry, 1, 'Only chunk 1 should execute on retry');
    assert.equal(fs.getManifest()?.pendingOperation?.status, 'completed');
    assert.deepEqual(fs.getManifest()?.pendingOperation?.completedChunks, [0, 1]);
    assert.ok(fs.docs.has(fs.docPath('question_bank', 'b1')));
    assert.ok(fs.docs.has(fs.docPath('question_bank', 'solo1')));
    passed++;
  }

  // Test 3: Concurrent admin precondition conflict (409) retries cleanly and preserves both admins' IDs
  {
    const fs = new InMemoryFirestoreRest(PROJECT_ID, DB_ID);
    fs.seedManifest({
      schemaVersion: 1,
      version: 10,
      updatedAt: 1000,
      minIncrementalVersion: 0,
      lastOperation: 'bootstrap',
      recentChanges: [],
      recentDeletedIds: [],
    });

    // Inject another admin's commit right before our first :commit executes
    fs.setConcurrentHook(({ docs }) => {
      const other = computeNextServerManifest(fs.getManifest(), {
        operation: 'edit',
        changedIds: ['other_admin_q'],
        now: 1500,
      });
      const fields: Record<string, any> = {};
      for (const [k, v] of Object.entries(other)) {
        if (v !== undefined) fields[k] = toFsValue(v);
      }
      docs.set(fs.docPath('question_bank_meta', 'manifest'), {
        fields,
        updateTime: '2027-01-01T00:00:59.999999Z',
      });
    });

    const res = await commitWritesAtomicallyWithManifest(
      {
        chunks: [{ writes: [makeQuestionWrite('my_q')], changedIds: ['my_q'], itemCount: 1 }],
        operation: 'publish',
      },
      { fetchImpl: fs.fetchImpl, projectId: PROJECT_ID, databaseId: DB_ID, authToken: 'tok', nowFn: () => 2000 }
    );

    assert.equal(res.success, true);
    assert.equal(res.manifestVersion, 12);
    assert.equal(fs.commitCalls.length, 2);
    assert.equal(fs.commitCalls[0].status, 409);
    assert.equal(fs.commitCalls[1].status, 200);
    const finalIds = fs.getManifest()?.recentChanges.map((c) => c.id) || [];
    assert.ok(finalIds.includes('other_admin_q'), 'Concurrent admin edit ID must be preserved');
    assert.ok(finalIds.includes('my_q'), 'Retried admin publish ID must be present');
    passed++;
  }

  // Test 4: Manifest window overflow (>100 changes / >100 tombstones) advances minIncrementalVersion
  {
    let m: ServerQuestionBankManifest = {
      schemaVersion: 1,
      version: 1,
      updatedAt: 1000,
      minIncrementalVersion: 0,
      lastOperation: 'bootstrap',
      recentChanges: [],
      recentDeletedIds: [],
    };
    for (let i = 1; i <= QUESTION_BANK_MANIFEST_MAX_RECENT_CHANGES + 25; i++) {
      m = computeNextServerManifest(m, { operation: 'edit', changedIds: [`q_${i}`], now: 1000 + i });
    }
    assert.equal(m.recentChanges.length, QUESTION_BANK_MANIFEST_MAX_RECENT_CHANGES);
    assert.ok(m.minIncrementalVersion >= 26, `Expected minIncrementalVersion >= 26, got ${m.minIncrementalVersion}`);

    for (let i = 1; i <= QUESTION_BANK_MANIFEST_MAX_TOMBSTONES + 10; i++) {
      m = computeNextServerManifest(m, { operation: 'delete', deletedIds: [`del_${i}`], now: 5000 + i });
    }
    assert.equal(m.recentDeletedIds.length, QUESTION_BANK_MANIFEST_MAX_TOMBSTONES);
    assert.ok(m.minIncrementalVersion > 126);
    passed++;
  }

  // Test 5: Missing / permission_denied manifest respects requireManifest flag
  {
    const fs = new InMemoryFirestoreRest(PROJECT_ID, DB_ID); // No manifest seeded (404)
    const strictRes = await commitWritesAtomicallyWithManifest(
      {
        chunks: [{ writes: [makeQuestionWrite('q_strict')], changedIds: ['q_strict'], itemCount: 1 }],
        operation: 'publish',
        requireManifest: true,
      },
      { fetchImpl: fs.fetchImpl, projectId: PROJECT_ID, databaseId: DB_ID, authToken: 'tok' }
    );
    assert.equal(strictRes.success, false);
    assert.equal(strictRes.manifestStatus, 'missing');
    assert.equal(fs.commitCalls.length, 0, 'Must abort before committing writes when requireManifest is true');

    const compatRes = await commitWritesAtomicallyWithManifest(
      {
        chunks: [{ writes: [makeQuestionWrite('q_compat')], changedIds: ['q_compat'], itemCount: 1 }],
        operation: 'publish',
        requireManifest: false,
      },
      { fetchImpl: fs.fetchImpl, projectId: PROJECT_ID, databaseId: DB_ID, authToken: 'tok' }
    );
    assert.equal(compatRes.success, true);
    assert.equal(compatRes.manifestUpdated, false);
    assert.equal(compatRes.manifestStatus, 'missing');
    passed++;
  }

  // Test 6: Manifest read error (503) while manifest exists returns success: false (never lies!)
  {
    const fs = new InMemoryFirestoreRest(PROJECT_ID, DB_ID);
    fs.setFailHook(({ method }) => {
      if (method === 'GET') {
        return new Response(JSON.stringify({ error: { message: 'Backend unavailable' } }), { status: 503 });
      }
      return null;
    });
    const res = await commitWritesAtomicallyWithManifest(
      {
        chunks: [{ writes: [makeQuestionWrite('q_err')], changedIds: ['q_err'], itemCount: 1 }],
        operation: 'publish',
      },
      { fetchImpl: fs.fetchImpl, projectId: PROJECT_ID, databaseId: DB_ID, authToken: 'tok' }
    );
    assert.equal(res.success, false);
    assert.equal(res.manifestStatus, 'error');
    assert.equal(fs.commitCalls.length, 0);
    passed++;
  }

  // Test 7: Atomic delete records tombstone in the same commit
  {
    const fs = new InMemoryFirestoreRest(PROJECT_ID, DB_ID);
    fs.seedManifest({
      schemaVersion: 1,
      version: 3,
      updatedAt: 1000,
      minIncrementalVersion: 0,
      lastOperation: 'publish',
      recentChanges: [{ id: 'del_target', version: 3, updatedAt: 1000 }],
      recentDeletedIds: [],
    });
    fs.docs.set(fs.docPath('question_bank', 'del_target'), {
      fields: { id: toFsValue('del_target') },
      updateTime: '2027-01-01T00:00:02.000000Z',
    });

    const delRes = await commitWritesAtomicallyWithManifest(
      {
        chunks: [
          {
            writes: [{ delete: fs.docPath('question_bank', 'del_target') }],
            deletedIds: ['del_target'],
            itemCount: 1,
          },
        ],
        operation: 'delete',
      },
      { fetchImpl: fs.fetchImpl, projectId: PROJECT_ID, databaseId: DB_ID, authToken: 'tok', nowFn: () => 5000 }
    );
    assert.equal(delRes.success, true);
    assert.equal(delRes.manifestVersion, 4);
    assert.equal(fs.docs.has(fs.docPath('question_bank', 'del_target')), false);
    assert.deepEqual(fs.getManifest()?.recentChanges, [], 'Deleted ID should be cleared from recentChanges');
    assert.deepEqual(fs.getManifest()?.recentDeletedIds.map((t) => t.id), ['del_target']);
    passed++;
  }

  // Test 8: Idle vault chunk fetch guard eliminates redundant getDocs calls on local echoes & unchanged snapshots
  {
    const meta1 = buildVaultChunksMetaKey(3, 120, 1700000000000);
    const meta2 = buildVaultChunksMetaKey(3, 121, 1700000005000);

    // Initial snapshot -> fetch once
    assert.equal(
      shouldFetchVaultChunksForSnapshot({
        chunkCount: 3,
        hasPendingWrites: false,
        metaKey: meta1,
        lastFetchedMetaKey: null,
        hasCachedItems: false,
      }),
      true
    );
    // 10 repeated unchanged snapshots -> 0 extra fetches
    let extraFetches = 0;
    for (let i = 0; i < 10; i++) {
      if (
        shouldFetchVaultChunksForSnapshot({
          chunkCount: 3,
          hasPendingWrites: false,
          metaKey: meta1,
          lastFetchedMetaKey: meta1,
          hasCachedItems: true,
        })
      ) {
        extraFetches++;
      }
    }
    assert.equal(extraFetches, 0);
    // Local write echo with pending writes -> 0 fetches even if updatedAt changed
    assert.equal(
      shouldFetchVaultChunksForSnapshot({
        chunkCount: 3,
        hasPendingWrites: true,
        metaKey: meta2,
        lastFetchedMetaKey: meta1,
        hasCachedItems: true,
      }),
      false
    );
    // Genuine remote update -> fetches once
    assert.equal(
      shouldFetchVaultChunksForSnapshot({
        chunkCount: 3,
        hasPendingWrites: false,
        metaKey: meta2,
        lastFetchedMetaKey: meta1,
        hasCachedItems: true,
      }),
      true
    );
    // Zero chunks -> never fetches
    assert.equal(
      shouldFetchVaultChunksForSnapshot({
        chunkCount: 0,
        hasPendingWrites: false,
        metaKey: '0:10:1',
        lastFetchedMetaKey: null,
        hasCachedItems: false,
      }),
      false
    );
    passed++;
  }

  // Test 9: Auto-heal cooldown guard breaks continuous saveVaultToFirestore <-> onSnapshot feedback loop
  {
    const baseNow = 100_000;
    // Matches compacted cloud -> never heals
    assert.equal(
      shouldTriggerVaultAutoHeal({
        uid: 'u1',
        mergedSig: 'sig_a',
        cloudCompactedSig: 'sig_a',
        vaultNeedsHealing: false,
        inFlight: false,
        lastAttempt: null,
        now: baseNow,
      }),
      false
    );
    // Genuine divergence -> heals once
    assert.equal(
      shouldTriggerVaultAutoHeal({
        uid: 'u1',
        mergedSig: 'sig_b',
        cloudCompactedSig: 'sig_a',
        vaultNeedsHealing: true,
        inFlight: false,
        lastAttempt: null,
        now: baseNow,
      }),
      true
    );
    // While in-flight -> blocked
    assert.equal(
      shouldTriggerVaultAutoHeal({
        uid: 'u1',
        mergedSig: 'sig_b',
        cloudCompactedSig: 'sig_a',
        vaultNeedsHealing: true,
        inFlight: true,
        lastAttempt: { uid: 'u1', sig: 'sig_b', at: baseNow },
        now: baseNow + 100,
      }),
      false
    );
    // Within 30s cooldown for same uid+sig -> blocked
    assert.equal(
      shouldTriggerVaultAutoHeal({
        uid: 'u1',
        mergedSig: 'sig_b',
        cloudCompactedSig: 'sig_a',
        vaultNeedsHealing: true,
        inFlight: false,
        lastAttempt: { uid: 'u1', sig: 'sig_b', at: baseNow },
        now: baseNow + VAULT_AUTO_HEAL_COOLDOWN_MS - 1000,
      }),
      false
    );
    // After cooldown expires -> allowed to retry once
    assert.equal(
      shouldTriggerVaultAutoHeal({
        uid: 'u1',
        mergedSig: 'sig_b',
        cloudCompactedSig: 'sig_a',
        vaultNeedsHealing: true,
        inFlight: false,
        lastAttempt: { uid: 'u1', sig: 'sig_b', at: baseNow },
        now: baseNow + VAULT_AUTO_HEAL_COOLDOWN_MS + 1,
      }),
      true
    );
    // Tombstones signature determinism
    assert.equal(
      computeVaultTombstonesSignature([
        { id: 'b', scope: 'saved_by_me', removedAt: 2 },
        { id: 'a', scope: 'mistakes', removedAt: 1 },
      ]),
      computeVaultTombstonesSignature([
        { id: 'a', scope: 'mistakes', removedAt: 1 },
        { id: 'b', scope: 'saved_by_me', removedAt: 2 },
      ])
    );
    passed++;
  }

  // Test 10: Simulated 60-second idle harness measurement (isolated fixture — NOT live network!)
  {
    const chunkMeta = buildVaultChunksMetaKey(4, 200, 1700000100000);
    const snapshotEvents = 12; // e.g., simulated 1 snapshot / 5s over 60s
    let beforeChunkQueries = 0;
    let afterChunkQueries = 0;
    let lastMeta: string | null = null;
    let hasCached = false;

    for (let i = 0; i < snapshotEvents; i++) {
      // BEFORE fix: every snapshot called fetchVaultOverflowChunks(uid) (limit 30 = 4 chunk reads each)
      beforeChunkQueries += 4;
      // AFTER fix: guarded by metaKey + hasPendingWrites
      if (
        shouldFetchVaultChunksForSnapshot({
          chunkCount: 4,
          hasPendingWrites: i % 2 === 1,
          metaKey: chunkMeta,
          lastFetchedMetaKey: lastMeta,
          hasCachedItems: hasCached,
        })
      ) {
        afterChunkQueries += 4;
        lastMeta = chunkMeta;
        hasCached = true;
      }
    }

    assert.equal(beforeChunkQueries, 48);
    assert.equal(afterChunkQueries, 4);

    // Simulated 60s auto-heal loop (if vaultNeedsHealing stayed true across 12 snapshots)
    let beforeHealWrites = 0;
    let afterHealWrites = 0;
    let lastAttempt: { uid: string; sig: string; at: number } | null = null;
    for (let i = 0; i < snapshotEvents; i++) {
      const t = i * 5000;
      beforeHealWrites += 1;
      if (
        shouldTriggerVaultAutoHeal({
          uid: 'u_idle',
          mergedSig: 'sig_x',
          cloudCompactedSig: 'sig_y',
          vaultNeedsHealing: true,
          inFlight: false,
          lastAttempt,
          now: t,
        })
      ) {
        afterHealWrites += 1;
        lastAttempt = { uid: 'u_idle', sig: 'sig_x', at: t };
      }
    }
    assert.equal(beforeHealWrites, 12);
    assert.equal(afterHealWrites, 2, '30s cooldown limits 60s persistent mismatch to 2 attempts instead of 12+');
    console.log(
      `[Fixture 60s Idle Simulation] vault_chunks reads: before=${beforeChunkQueries} -> after=${afterChunkQueries} | auto-heal writes: before=${beforeHealWrites} -> after=${afterHealWrites}`
    );
    passed++;
  }

  console.log(`ALL ${passed} serverManifestAndIdleSync tests PASSED`);
}

runTests().catch((err) => {
  console.error('TEST FAILED:', err);
  process.exit(1);
});
