import assert from 'node:assert/strict';
import { Question, SavedWord } from '../src/types';
import {
  recordMistakeInVault,
  toggleSaveInVault,
  removeVaultItem,
  isItemSaved,
  isItemMistake,
} from '../src/utils/vaultManager';
import {
  clearLocalVaultForSignOut,
  clearVaultRemovalTombstone,
  compactVaultForCloud,
  computeVaultSignature,
  estimateUtf8Bytes,
  getVaultBackupStorageKey,
  getVaultPrimaryStorageKey,
  mergeTombstones,
  mergeVaultLists,
  readLocalVaultCache,
  readVaultTombstones,
  recordVaultRemovalTombstone,
  sanitizeTombstones,
  selectInlineVaultSlice,
  splitVaultIntoChunks,
  VaultRemovalTombstone,
  writeLocalVaultCache,
} from '../src/utils/vaultSyncUtils';
import { extractSynonymAntonymTarget } from '../src/utils/mistakeVaultCardResolver';

// Mock browser window + localStorage in Node test runner
const store = new Map<string, string>();
(globalThis as any).window = {
  localStorage: {
    getItem: (k: string) => (store.has(k) ? store.get(k)! : null),
    setItem: (k: string, v: string) => store.set(k, String(v)),
    removeItem: (k: string) => store.delete(k),
    clear: () => store.clear(),
    key: (i: number) => Array.from(store.keys())[i] ?? null,
    get length() {
      return store.size;
    },
  },
};
(globalThis as any).localStorage = (globalThis as any).window.localStorage;

function makeQuestion(id: string, word: string, manual = false): Question {
  return {
    id,
    category: 'synonyms',
    wordOrPhrase: word,
    instruction: `Select the most appropriate SYNONYM of "${word}"`,
    options: ['Alpha', 'Beta', 'Gamma', 'Delta'],
    correctIndex: 0,
    meaning: `Meaning of ${word}`,
    hindiMeaning: `${word} का अर्थ`,
    exampleSentence: `This is an example using ${word}.`,
    mnemonic: `Remember ${word} easily.`,
    examHistory: ['SSC CGL 2024 Tier-1'],
    repeatCount: 4,
    importanceLevel: 'high',
    difficulty: 'medium',
    manuallyVerified: manual,
    ...(manual
      ? {
          optionDetails: [
            { option: 'Alpha', englishMeaning: 'Custom Alpha', hindiMeaning: 'अल्फा', isCorrect: true },
          ],
        }
      : {}),
  };
}

// 1. Test UID-scoped reload recovery when legacy v2 key was deleted
{
  store.clear();
  const uid = 'user_abc_123';
  const q1 = makeQuestion('q-1', 'Ubiquitous');
  const vault1 = toggleSaveInVault([], q1).updatedVault;
  writeLocalVaultCache(uid, vault1, { clearLegacy: true });

  // Simulate page reload where v2 key is absent, then accidental unhydrated empty write attempt
  assert.equal(localStorage.getItem('vocabclash_vault_v2'), null);
  writeLocalVaultCache(uid, [], { explicitEmpty: false }); // should NOT wipe backup

  const recovered = readLocalVaultCache(uid);
  assert.equal(recovered.length, 1, 'Vault must recover from backup even if primary was overwritten with []');
  assert.equal(recovered[0].question.id, 'q-1');
  assert.equal(isItemSaved(recovered[0]), true);
}

// 2. Test mergeVaultLists combines local unsynced saves + cloud items without wiping either side
{
  store.clear();
  const uid = 'user_merge_456';
  const qLocal = makeQuestion('q-local', 'Ephemeral');
  const qCloud = makeQuestion('q-cloud', 'Sagacious');

  const localVault = toggleSaveInVault([], qLocal).updatedVault;
  const cloudVault = recordMistakeInVault([], qCloud);

  const merged = mergeVaultLists(localVault, cloudVault, readVaultTombstones(uid));
  assert.equal(merged.length, 2, 'Merge must keep both local unsynced and cloud items');
  assert.equal(isItemSaved(merged.find((w) => w.question.id === 'q-local')!), true);
  assert.equal(isItemMistake(merged.find((w) => w.question.id === 'q-cloud')!), true);
}

// 3. Test tombstones prevent stale backup/cloud resurrection, and re-saving clears tombstone
{
  store.clear();
  const uid = 'user_tomb_789';
  const q1 = makeQuestion('q-del', 'Obdurate');
  const oldTs = Date.now() - 10_000;
  const cloudVault: SavedWord[] = [
    {
      question: q1,
      savedAt: oldTs,
      mistakeCount: 1,
      correctCount: 0,
      isSaved: true,
      isBookmarked: true,
      isUserSaved: true,
      isMistake: true,
    },
  ];

  // User unbookmarks only (scope: saved_by_me)
  const afterUnbookmark = removeVaultItem(cloudVault, 'q-del', 'saved_by_me');
  recordVaultRemovalTombstone(uid, 'q-del', 'saved_by_me', Date.now());
  const mergedAfterUnbookmark = mergeVaultLists(afterUnbookmark, cloudVault, readVaultTombstones(uid));
  assert.equal(mergedAfterUnbookmark.length, 1);
  assert.equal(isItemSaved(mergedAfterUnbookmark[0]), false, 'Unbookmarked item must remain unsaved after cloud merge');
  assert.equal(isItemMistake(mergedAfterUnbookmark[0]), true, 'Mistake flag must stay intact when unbookmarking');

  // User deletes completely (scope: all)
  const afterDeleteAll = removeVaultItem(mergedAfterUnbookmark, 'q-del', 'all');
  recordVaultRemovalTombstone(uid, 'q-del', 'all', Date.now());
  const mergedAfterDelete = mergeVaultLists(afterDeleteAll, cloudVault, readVaultTombstones(uid));
  assert.equal(mergedAfterDelete.length, 0, 'Deleted item must not resurrect from stale cloud snapshot');

  // User re-saves q-del later -> clears tombstone
  clearVaultRemovalTombstone(uid, 'q-del', 'saved_by_me');
  const reSaved = toggleSaveInVault(mergedAfterDelete, q1).updatedVault;
  const mergedAfterResave = mergeVaultLists(reSaved, [], readVaultTombstones(uid));
  assert.equal(mergedAfterResave.length, 1);
  assert.equal(isItemSaved(mergedAfterResave[0]), true);
}

// 4. Test compaction & overflow chunking stay strictly below Firestore 1 MiB doc limit
{
  const manyItems: SavedWord[] = [];
  for (let i = 0; i < 900; i++) {
    const q = makeQuestion(`q-${i}`, `Word${i}`, i === 0);
    // Simulate bloated auto-enriched optionDetails on every question
    if (i > 0) {
      q.optionDetails = [
        { option: 'Alpha', englishMeaning: 'A'.repeat(120), hindiMeaning: 'क'.repeat(60), explanation: 'E'.repeat(160) },
        { option: 'Beta', englishMeaning: 'B'.repeat(120), hindiMeaning: 'ख'.repeat(60), explanation: 'E'.repeat(160) },
        { option: 'Gamma', englishMeaning: 'G'.repeat(120), hindiMeaning: 'ग'.repeat(60), explanation: 'E'.repeat(160) },
        { option: 'Delta', englishMeaning: 'D'.repeat(120), hindiMeaning: 'घ'.repeat(60), explanation: 'E'.repeat(160) },
      ];
    }
    manyItems.push({
      question: q,
      savedAt: Date.now() - i * 1000,
      mistakeCount: i % 2,
      correctCount: 0,
      isSaved: true,
      isBookmarked: true,
      isUserSaved: true,
      isMistake: i % 2 === 1,
    });
  }

  const rawBytes = estimateUtf8Bytes(manyItems);
  const compacted = compactVaultForCloud(manyItems);
  const compactBytes = estimateUtf8Bytes(compacted);
  assert.ok(compactBytes < rawBytes, 'Compaction should significantly reduce payload size');
  assert.ok(compacted[0].question.optionDetails?.length === 1, 'Manually verified optionDetails must be preserved');

  const inlineSlice = selectInlineVaultSlice(compacted, 380_000);
  assert.ok(estimateUtf8Bytes(inlineSlice) <= 380_000, 'Inline root doc slice must fit safely under budget');
  assert.ok(inlineSlice.length < compacted.length, '900 items should trigger chunk splitting cleanly');

  const chunks = splitVaultIntoChunks(compacted, 220_000);
  assert.ok(chunks.length >= 2, 'Should produce bounded chunks');
  for (const chunk of chunks) {
    assert.ok(estimateUtf8Bytes(chunk) <= 220_000, 'Each chunk must stay well below 1 MiB Firestore limit');
  }
  const reconstructedCount = chunks.reduce((sum, c) => sum + c.length, 0);
  assert.equal(reconstructedCount, compacted.length, 'Chunks must reconstruct 100% of items without loss');
}

// 5. Test sign-out cleanup isolates UID keys
{
  const uid = 'user_logout_999';
  writeLocalVaultCache(uid, toggleSaveInVault([], makeQuestion('q-out', 'Tenacious')).updatedVault);
  assert.ok(localStorage.getItem(getVaultPrimaryStorageKey(uid)));
  assert.ok(localStorage.getItem(getVaultBackupStorageKey(uid)));
  clearLocalVaultForSignOut(uid);
  assert.equal(localStorage.getItem(getVaultPrimaryStorageKey(uid)), null);
  assert.equal(localStorage.getItem(getVaultBackupStorageKey(uid)), null);
}

// 6. Test sanitizeTombstones & mergeTombstones (TTL filtering, deduplication, cross-device propagation)
{
  const now = 1_750_000_000_000;
  const expired = now - 15 * 24 * 60 * 60 * 1000; // > 14 days
  const tLocal: VaultRemovalTombstone[] = [
    { id: 'q-a', scope: 'all', removedAt: now - 5_000 },
    { id: 'q-expired', scope: 'all', removedAt: expired },
  ];
  const tCloud: VaultRemovalTombstone[] = [
    { id: 'q-a', scope: 'all', removedAt: now - 1_000 }, // newer
    { id: 'q-b', scope: 'saved_by_me', removedAt: now - 2_000 },
  ];

  const sanitized = sanitizeTombstones([...tLocal, ...tCloud, { id: '', scope: 'all', removedAt: now }], now);
  assert.equal(sanitized.length, 2, 'Expired and malformed tombstones must be filtered out');
  assert.equal(sanitized.find((t) => t.id === 'q-a')?.removedAt, now - 1_000, 'Newest tombstone timestamp wins');

  const mergedTombstones = mergeTombstones(tLocal, tCloud, now);
  assert.equal(mergedTombstones.length, 2);
  assert.ok(mergedTombstones.some((t) => t.id === 'q-b' && t.scope === 'saved_by_me'));
}

// 7. Test computeVaultSignature detects flag/count/review mutations even when vault lengths match
{
  const q1 = makeQuestion('q-sig-1', 'Ephemeral');
  const q2 = makeQuestion('q-sig-2', 'Lucid');
  const baseA = recordMistakeInVault(toggleSaveInVault([], q1).updatedVault, q2);
  const sigBase = computeVaultSignature(baseA);

  // Re-ordering yields identical signature
  const reordered = [...baseA].reverse();
  assert.equal(computeVaultSignature(reordered), sigBase, 'Signature should be order-independent');

  // Changing mistake/saved flag or counts produces a different signature
  const unbookmarked = removeVaultItem(baseA, 'q-sig-1', 'saved_by_me');
  assert.notEqual(computeVaultSignature(unbookmarked), sigBase, 'Signature must detect saved flag mutation');

  const reviewed: SavedWord[] = baseA.map((item, idx) =>
    idx === 0 ? { ...item, correctCount: item.correctCount + 1, lastReviewedAt: Date.now() } : item
  );
  assert.notEqual(computeVaultSignature(reviewed), sigBase, 'Signature must detect review count/timestamp change');
  assert.equal(computeVaultSignature([]), 'empty');
}

// 8. Test root-clobber recovery: stale/wiped root [] never destroys canonical vault items
{
  const now = Date.now();
  const qKeep1 = makeQuestion('q-keep-1', 'Public');
  const qKeep2 = makeQuestion('q-keep-2', 'Frankness');
  const qDeletedOnOtherDevice = makeQuestion('q-deleted-other', 'Obsolete');

  const canonicalVault: SavedWord[] = [
    {
      question: qKeep1,
      savedAt: now - 50_000,
      mistakeCount: 1,
      correctCount: 0,
      isSaved: false,
      isBookmarked: false,
      isUserSaved: false,
      isMistake: true,
    },
    {
      question: qKeep2,
      savedAt: now - 40_000,
      mistakeCount: 2,
      correctCount: 0,
      isSaved: true,
      isBookmarked: true,
      isUserSaved: true,
      isMistake: true,
    },
    {
      question: qDeletedOnOtherDevice,
      savedAt: now - 30_000,
      mistakeCount: 1,
      correctCount: 0,
      isSaved: true,
      isBookmarked: true,
      isUserSaved: true,
      isMistake: false,
    },
  ];

  // Simulate old client clobbering root `savedWords` to `[]` while cloud tombstone removes only `q-deleted-other`
  const wipedRoot: SavedWord[] = [];
  const cloudTombstones: VaultRemovalTombstone[] = [
    { id: 'q-deleted-other', scope: 'all', removedAt: now - 5_000 },
  ];

  const recovered = mergeVaultLists(wipedRoot, canonicalVault, cloudTombstones);
  assert.equal(recovered.length, 2, 'Canonical items must survive wiped root while honoring tombstones');
  assert.ok(recovered.some((w) => w.question.id === 'q-keep-1'));
  assert.ok(recovered.some((w) => w.question.id === 'q-keep-2'));
  assert.ok(!recovered.some((w) => w.question.id === 'q-deleted-other'));
}

// 9. Test extractSynonymAntonymTarget strips word:/concept:/term: prefixes cleanly
{
  const qPublic: Question = {
    ...makeQuestion('q-prefix-1', 'Select the most appropriate ANTONYM of the highlighted word.'),
    category: 'antonyms',
    conceptKey: 'word:public',
  };
  assert.equal(extractSynonymAntonymTarget(qPublic, 'Clandestine'), 'PUBLIC');

  const qShortLived: Question = {
    ...makeQuestion('q-prefix-2', 'Choose the synonym of the given word.'),
    category: 'synonyms',
    conceptKey: 'word:short-lived',
  };
  assert.equal(extractSynonymAntonymTarget(qShortLived, 'Ephemeral'), 'SHORT-LIVED');

  const qConcept: Question = {
    ...makeQuestion('q-prefix-3', 'Choose the antonym of the given word.'),
    category: 'antonyms',
    conceptKey: 'concept:frankness',
  };
  assert.equal(extractSynonymAntonymTarget(qConcept, 'Guile'), 'FRANKNESS');
}

console.log('✅ All Mistake Vault persistence, merge, tombstone, compaction, chunking, recovery, and title tests passed!');
