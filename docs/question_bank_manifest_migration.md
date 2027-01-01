# Question Bank Manifest Migration, Atomic Sync & Rollout Guide (NOT YET DEPLOYED)

This document describes the **proposed** Firestore security rule, one-time admin bootstrap document, server-side atomic commit flow, compatibility with installed Play Store Android versions, rollback steps, and physical Android device profiling checklist.

> **Safety status:** Neither `firestore.rules` nor live Firestore data has been modified or deployed. Until the rule and initial manifest document are deployed by the project owner, ordinary learner clients gracefully fall back to the existing safe cache behavior, never write metadata, and server admin endpoints report `manifestUpdated: false` with `manifestStatus: "missing"` or `"permission_denied"`.

---

## 1. Proposed `firestore.rules` Addition

Add this block next to section `8. Question Bank` in `firestore.rules`:

```rules
// 8c. Question Bank Version Manifest: Public read, Admin-only validated atomic write
match /question_bank_meta/{docId} {
  allow read: if docId == 'manifest';
  allow create, update: if docId == 'manifest'
    && isPyqAdmin()
    && request.resource.data.schemaVersion == 1
    && request.resource.data.version is int
    && request.resource.data.version >= 1
    && request.resource.data.updatedAt is number
    && request.resource.data.minIncrementalVersion is int
    && request.resource.data.minIncrementalVersion >= 0
    && (!('recentChanges' in request.resource.data) || request.resource.data.recentChanges.size() <= 100)
    && (!('recentDeletedIds' in request.resource.data) || request.resource.data.recentDeletedIds.size() <= 100)
    && (!('docCount' in request.resource.data) || (request.resource.data.docCount is int && request.resource.data.docCount >= 0))
    && (
      !('pendingOperation' in request.resource.data)
      || (
        request.resource.data.pendingOperation is map
        && request.resource.data.pendingOperation.operationId is string
        && request.resource.data.pendingOperation.operationId.size() <= 128
        && request.resource.data.pendingOperation.totalChunks is int
        && request.resource.data.pendingOperation.totalChunks >= 1
        && request.resource.data.pendingOperation.completedChunks is list
        && request.resource.data.pendingOperation.completedChunks.size() <= request.resource.data.pendingOperation.totalChunks
        && request.resource.data.pendingOperation.status in ['in_progress', 'completed']
        && request.resource.data.pendingOperation.updatedAt is number
      )
    )
    && (
      resource == null
      || request.resource.data.version > resource.data.version
    );
  allow delete: if false;
}
```

### Security guarantees
- Ordinary learners and unauthenticated users are **strictly read-only** for `question_bank_meta/manifest` (single small document, typically 0.2–4 KiB).
- Only `isPyqAdmin()` (`nathchinmoy777@gmail.com`) can create or advance the manifest.
- `version` is strictly monotonic (`request.resource.data.version > resource.data.version`) so stale/concurrent writes cannot roll the version backwards.
- `recentChanges` and `recentDeletedIds` are capped at `100` items each; overflow advances `minIncrementalVersion` cleanly so the manifest never grows unbounded.
- `pendingOperation` is bounded and tracks chunk indices for idempotent multi-batch recovery.

---

## 2. One-Time Admin Bootstrap Document

After deploying the rule above, create **one** document at:

- **Collection:** `question_bank_meta`
- **Document ID:** `manifest`
- **Initial fields (omit `docCount` unless you enter the exact live count!):**

```json
{
  "schemaVersion": 1,
  "version": 1,
  "updatedAt": 1735732800000,
  "minIncrementalVersion": 0,
  "lastOperation": "bootstrap",
  "recentChanges": [],
  "recentDeletedIds": []
}
```

Set `updatedAt` to the current epoch timestamp in milliseconds.

> **Important:** Do **NOT** set `docCount: 0` if `question_bank` is non-empty. The client safety guard uses `docCount === 0` to distinguish a genuinely empty bank from an anomalous empty response. Omit `docCount` on bootstrap if unsure.

---

## 3. Server-Side Atomic Commit Architecture (Implemented in Preview)

All authorized admin mutation endpoints now commit question changes **and** `question_bank_meta/manifest` updates atomically:

- **Server REST endpoints (`server.ts` + `server/questionBankManifest.ts`):**
  - `POST /api/admin/publish-questions` (supports `publish`, `edit`, `hide`, `restore`, `enrich`, `dedupe`, `purge`):
    - Each chunk (max 20 questions) commits its `question_bank` writes AND the updated `question_bank_meta/manifest` inside a single Firestore REST `:commit` guarded by `currentDocument.updateTime`.
    - `batchMetadata` writes (`pyq_import_batches`) are included in the final atomic chunk.
    - Multi-batch requests (`chunks.length > 1`) persist `pendingOperation` (`operationId`, `completedChunks`, `status`) inside the manifest. Retrying with the same `operationId` skips already-committed chunks (`skippedDuplicateChunks`) with **0 duplicate writes**.
    - Active `in_progress` `pendingOperation` markers are preserved across unrelated single-chunk admin edits so retries remain idempotent.
    - Concurrent admin `409` / `FAILED_PRECONDITION` conflicts re-read the latest manifest, preserve the other admin's `changedIds`/`deletedIds`, and retry cleanly (up to 4 retries).
    - If `manifest` exists and any manifest read/write fails, the endpoint returns `success: false` — it never reports success when sync state wasn't committed.
    - If `manifest` returns `404`/`403` (not deployed yet), `requireManifest: false` (default) allows the write and explicitly reports `manifestUpdated: false, manifestStatus: 'missing' | 'permission_denied'`. Passing `requireManifest: true` aborts before writing.
  - `POST /api/admin/delete-question`:
    - Validates document IDs, chunks deletes (20/chunk), includes linked `question_reports` deletes in the final chunk, and records `recentDeletedIds` tombstones atomically with the deletes.
- **Client SDK fallback & bulk tools (`src/services/pyqFirestoreService.ts`, `src/services/pyqQualityAuditService.ts`):**
  - REST callers pass a stable `operationId` and skip redundant client `publishQuestionBankManifestUpdate()` when the server reports `manifestUpdated: true` (or `missing`/`permission_denied`).
  - Single-doc SDK paths (`updateQuestionEnrichment`, `saveAdminQuestionEdit` fallback, `deleteQuestionFromFirestore` fallback) run inside `runTransaction` with `question_bank_meta/manifest` when it exists (preserving `manualOverride` / `manuallyVerified` checks).
  - Multi-batch SDK paths (`publishApprovedQuestionsToFirestore` fallback, `backfillBatchEnrichments`, `deleteQuestionsBatch`) advance the manifest **after each committed chunk**.
  - `purgeQuestionsByExam` advances the manifest in a `finally` block whenever `deletedDocCount > 0 || updatedDocCount > 0`, even if a mid-purge chunk throws.

---

## 4. Compatibility with Existing Play Store Android Installs

- **Older installed Android builds** do not read `question_bank_meta/manifest`; they ignore the new collection completely and continue operating unchanged.
- **New Android builds (after rollout)** check `question_bank_meta/manifest` first; if the doc or rule is missing, they automatically fall back to the existing cache behavior without errors or data loss.
- **No schema break:** IndexedDB `vocabclash_qb_cache_v1` keeps `schemaVersion: 1` with optional metadata fields.

---

## 5. Safe Rollout Order

1. Deploy the proposed `question_bank_meta` rule in `firestore.rules`.
2. Create the initial `question_bank_meta/manifest` document as `nathchinmoy777@gmail.com` (omit `docCount` unless exact).
3. Deploy the updated `server.ts` / web bundle (with atomic manifest commits and vault listener/auto-heal guards).
4. Verify one learner session caches `syncedManifestVersion: 1` and performs **0 full-bank queries** on subsequent warm reloads.
5. Perform one small admin edit/publish and confirm:
   - API response returns `manifestUpdated: true` and `manifestVersion: 2`.
   - Next warm learner check (after the 10-minute throttle) reads **1 manifest doc + 1 changed question doc**.
6. Perform one test delete on a disposable question and confirm `recentDeletedIds` records the tombstone and removes it from cached clients.
7. Optional: Once all environments have the rule and bootstrap document deployed, callers can pass `requireManifest: true` to enforce strict fail-closed publishing.

---

## 6. Rollback Procedure

1. **Instant safe rollback (no code deploy needed):** Delete `question_bank_meta/manifest` (or revert its Firestore rule). Clients detect `missing`/`unavailable`, preserve existing IndexedDB caches, and fall back to the prior behavior; server admin endpoints report `manifestUpdated: false, manifestStatus: 'missing'`.
2. **Code rollback:** Revert changes in:
   - `server/questionBankManifest.ts`
   - `server.ts` (`/api/admin/publish-questions`, `/api/admin/delete-question`)
   - `src/services/questionBankCache.ts`
   - `src/services/questionBankEngine.ts`
   - `src/services/pyqFirestoreService.ts`
   - `src/services/pyqQualityAuditService.ts`
   - `src/services/firebaseService.ts`
   - `src/utils/vaultSyncUtils.ts`
   - `src/App.tsx`
   - `src/components/AdminPyqImporter.tsx`

---

## 7. Physical Android Device Network Profiling Checklist (`NOT VERIFIED` in Container)

Sustained ~136–220 KB/s idle traffic on the installed Play Store Android app **cannot be verified inside this headless container** (no Chromium/Playwright or physical Android device attached). After verifying the preview changes, profile an affected Android device with:

1. **Chrome Remote WebView DevTools (`chrome://inspect`)** connected via USB to the debug/profileable Android build:
   - Open the **Network** tab, clear traffic after Home / 1v1 Arena / PYQ Drill / Ranks settles, and record **60 seconds idle**.
   - Check specifically for:
     - Repeated `users/{uid}/vault_chunks` `runQuery` / `batchGet` requests (addressed by the new `shouldFetchVaultChunksForSnapshot` guard).
     - Repeated `users/{uid}/vault_state/main` or `users/{uid}` writes (addressed by the new `shouldTriggerVaultAutoHeal` 30s cooldown + compacted signature check).
     - Firestore `Listen/channel` reconnects or HTTP long-polling cycles caused by `experimentalAutoDetectLongPolling: true` in `src/services/firebaseService.ts` (kept intentionally for Safari/iframe compatibility — only adjust if the device capture proves Capacitor WebView is looping on long-polling!).
     - Repeated `question_bank` queries (should be 0 when warm and unchanged).
2. **Android Studio Network Inspector** to verify whether native traffic (Firebase Auth token refresh, FCM registration, Play Billing, AdMob) contributes anything during idle.
3. Capture endpoint/type, request count, transferred bytes, retry interval, and initiator (do **not** log auth tokens, order IDs, or personal data).
