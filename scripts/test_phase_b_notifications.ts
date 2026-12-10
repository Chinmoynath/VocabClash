import assert from 'node:assert/strict';
import {
  matchExamFamily,
  isUserVerifiedInactive,
  isWithinQuietHours,
  evaluateAntiSpamPolicy,
  deduplicateDevices,
  deviceMatchesPlatformFilter,
} from '../lib/notifications/targeting.js';
import {
  NOTIFICATION_CATEGORIES,
  NOTIFICATION_TEMPLATES,
  AUDIENCE_SPECS,
} from '../lib/notifications/constants.js';
import {
  resolveCampaignAudience,
  executeCampaignDispatch,
  CampaignDispatchError,
} from '../lib/notifications/campaigns.js';
import {
  DeviceOwnershipError,
  deleteInboxEntry,
  getRegistryDiagnosticsSummary,
  listUserInbox,
  markInboxEntryRead,
  setDeviceEnabledByOwner,
  upsertDeviceRegistration,
} from '../lib/notifications/store.js';
import { applyNotificationCors } from '../lib/notifications/handlers.js';

let passed = 0;
function test(name: string, fn: () => void | Promise<void>) {
  return Promise.resolve()
    .then(fn)
    .then(() => {
      passed += 1;
      console.log(`  PASS  ${name}`);
    })
    .catch((err) => {
      console.error(`  FAIL  ${name}`);
      throw err;
    });
}

// Lightweight in-memory Firestore REST + FCM HTTP v1 fetch mock for end-to-end campaign tests
function createMockFetchHarness() {
  const docs = new Map<string, any>(); // key = "collection/docId" -> { name, fields }
  const fcmCalls: Array<{ token: string; body: any }> = [];

  const toFsVal = (v: any): any => {
    if (v === null || v === undefined) return { nullValue: null };
    if (typeof v === 'boolean') return { booleanValue: v };
    if (typeof v === 'number') {
      return Number.isInteger(v) ? { integerValue: String(v) } : { doubleValue: v };
    }
    if (typeof v === 'string') return { stringValue: v };
    if (Array.isArray(v)) return { arrayValue: { values: v.map(toFsVal) } };
    if (typeof v === 'object') {
      const fields: Record<string, any> = {};
      for (const [k, val] of Object.entries(v)) {
        if (val !== undefined) fields[k] = toFsVal(val);
      }
      return { mapValue: { fields } };
    }
    return { stringValue: String(v) };
  };

  const fromFsVal = (val: any): any => {
    if (!val || typeof val !== 'object') return null;
    if ('nullValue' in val) return null;
    if ('booleanValue' in val) return Boolean(val.booleanValue);
    if ('integerValue' in val) return Number(val.integerValue);
    if ('doubleValue' in val) return Number(val.doubleValue);
    if ('stringValue' in val) return String(val.stringValue);
    if ('arrayValue' in val) return (val.arrayValue?.values || []).map(fromFsVal);
    if ('mapValue' in val) {
      const out: Record<string, any> = {};
      for (const [k, v] of Object.entries(val.mapValue?.fields || {})) out[k] = fromFsVal(v);
      return out;
    }
    return null;
  };

  const seedDoc = (path: string, data: Record<string, any>) => {
    const fields: Record<string, any> = {};
    for (const [k, v] of Object.entries(data)) {
      if (v !== undefined) fields[k] = toFsVal(v);
    }
    docs.set(path, {
      name: `projects/tactile-world-jq6d2/databases/db/documents/${path}`,
      fields,
    });
  };

  const mockFetch = async (urlInput: any, init?: RequestInit): Promise<Response> => {
    const url = String(urlInput);
    const method = (init?.method || 'GET').toUpperCase();

    // FCM HTTP v1 endpoint
    if (url.includes('fcm.googleapis.com/v1/projects/')) {
      const body = init?.body ? JSON.parse(String(init.body)) : {};
      fcmCalls.push({ token: body?.message?.token || '', body });
      return new Response(
        JSON.stringify({ name: `projects/tactile-world-jq6d2/messages/msg_${fcmCalls.length}` }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }

    // Firestore batch :commit
    if (url.endsWith(':commit') && method === 'POST') {
      const req = init?.body ? JSON.parse(String(init.body)) : {};
      const writes = Array.isArray(req.writes) ? req.writes : [];
      const writeResults = writes.map((w: any) => {
        const update = w?.update;
        if (update && typeof update.name === 'string') {
          const docMarker = '/documents/';
          const mIdx = update.name.indexOf(docMarker);
          const path = decodeURIComponent(
            mIdx !== -1 ? update.name.slice(mIdx + docMarker.length) : update.name
          );
          docs.set(path, {
            name: `projects/tactile-world-jq6d2/databases/db/documents/${path}`,
            fields: update.fields || {},
          });
        }
        return { updateTime: new Date().toISOString() };
      });
      return new Response(JSON.stringify({ writeResults }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }

    // Firestore runQuery
    if (url.endsWith(':runQuery') && method === 'POST') {
      const req = init?.body ? JSON.parse(String(init.body)) : {};
      const sq = req.structuredQuery || {};
      const colId = sq.from?.[0]?.collectionId;
      const filterField = sq.where?.fieldFilter?.field?.fieldPath;
      const filterVal = fromFsVal(sq.where?.fieldFilter?.value);
      const rows: any[] = [];
      for (const [key, doc] of docs.entries()) {
        if (!key.startsWith(`${colId}/`)) continue;
        if (filterField) {
          const docFieldVal = fromFsVal(doc.fields?.[filterField]);
          if (docFieldVal !== filterVal) continue;
        }
        rows.push({ document: doc });
      }
      return new Response(JSON.stringify(rows), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }

    // Firestore document/collection path
    const marker = '/documents/';
    const idx = url.indexOf(marker);
    if (idx !== -1) {
      const [rawPath, queryStr] = url.slice(idx + marker.length).split('?');
      const path = decodeURIComponent(rawPath);
      const segments = path.split('/').filter(Boolean);

      // List collection (1 segment)
      if (segments.length === 1 && method === 'GET') {
        const colId = segments[0];
        const documents: any[] = [];
        for (const [key, doc] of docs.entries()) {
          if (key.startsWith(`${colId}/`)) documents.push(doc);
        }
        return new Response(JSON.stringify({ documents }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }

      // Single document operations (2 segments)
      if (method === 'GET') {
        const doc = docs.get(path);
        if (!doc) return new Response(JSON.stringify({ error: { status: 'NOT_FOUND' } }), { status: 404 });
        return new Response(JSON.stringify(doc), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }

      if (method === 'PATCH') {
        const body = init?.body ? JSON.parse(String(init.body)) : {};
        const params = new URLSearchParams(queryStr || '');
        const mask = params.getAll('updateMask.fieldPaths');
        const existing = docs.get(path);
        const mergedFields =
          mask.length > 0 && existing
            ? { ...existing.fields, ...(body.fields || {}) }
            : { ...(body.fields || {}) };
        docs.set(path, {
          name: `projects/tactile-world-jq6d2/databases/db/documents/${path}`,
          fields: mergedFields,
        });
        return new Response(JSON.stringify(docs.get(path)), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }

      if (method === 'DELETE') {
        docs.delete(path);
        return new Response('{}', { status: 200 });
      }
    }

    throw new Error(`Unexpected fetch URL in mock: ${method} ${url}`);
  };

  return { docs, fcmCalls, seedDoc, mockFetch };
}

async function runAll() {
  console.log('Running Phase B Notification System Verification Tests...\n');

  await test('1. Constants define 7 categories mapped 1:1 to preference keys, 12 audiences, and 7 templates', () => {
    assert.equal(Object.keys(NOTIFICATION_CATEGORIES).length, 7);
    assert.equal(Object.keys(AUDIENCE_SPECS).length, 12);
    assert.equal(NOTIFICATION_TEMPLATES.length, 7);
    const prefKeys = new Set(Object.values(NOTIFICATION_CATEGORIES).map((c) => c.preferenceKey));
    assert.equal(prefKeys.size, 7);
  });

  await test('2. Exam family matching is exact and NEVER fabricates missing/null profiles', () => {
    assert.equal(matchExamFamily('SSC CGL - GST Inspector (4600 GP)', 'ssc'), true);
    assert.equal(matchExamFamily('SSC CHSL - Postal Assistant', 'ssc'), true);
    assert.equal(matchExamFamily('Bank PO (SBI / IBPS Probationary Officer)', 'banking'), true);
    assert.equal(matchExamFamily('RBI Grade B Officer', 'banking'), true);
    assert.equal(matchExamFamily('CDS & NDA Officer Entry', 'defence'), true);
    assert.equal(matchExamFamily('UPSC CAPF (Assistant Commandant)', 'defence'), true);
    assert.equal(matchExamFamily('DSSSB - Assistant Section Officer', 'dsssb'), true);

    // Zero fabrication on missing / unrelated values
    assert.equal(matchExamFamily(null, 'ssc'), false);
    assert.equal(matchExamFamily(undefined, 'banking'), false);
    assert.equal(matchExamFamily('', 'defence'), false);
    assert.equal(matchExamFamily('Bank PO', 'ssc'), false);
  });

  await test('3. Verified 7+ day inactivity excludes missing/zero timestamps and recent users', () => {
    const now = Date.UTC(2026, 9, 20, 12, 0, 0);
    const eightDaysAgo = now - 8 * 24 * 60 * 60 * 1000;
    const twoDaysAgo = now - 2 * 24 * 60 * 60 * 1000;

    assert.equal(isUserVerifiedInactive(eightDaysAgo, now, 7), true);
    assert.equal(isUserVerifiedInactive(twoDaysAgo, now, 7), false);
    assert.equal(isUserVerifiedInactive(null, now, 7), false);
    assert.equal(isUserVerifiedInactive(0, now, 7), false);
    assert.equal(isUserVerifiedInactive(undefined, now, 7), false);
  });

  await test('4. Quiet hours (10 PM - 7 AM Asia/Kolkata) enforced accurately', () => {
    // 18:00 UTC = 23:30 IST (inside 22:00 - 07:00 quiet hours)
    const lateNightIst = Date.UTC(2026, 9, 20, 18, 0, 0);
    // 06:00 UTC = 11:30 IST (outside quiet hours)
    const middayIst = Date.UTC(2026, 9, 20, 6, 0, 0);

    assert.equal(isWithinQuietHours(lateNightIst, 22, 7, 'Asia/Kolkata'), true);
    assert.equal(isWithinQuietHours(middayIst, 22, 7, 'Asia/Kolkata'), false);
  });

  await test('5. Anti-spam policy enforces opt-outs, quiet hours, 1/day + 3/week default, daily, and essential bypass', () => {
    const middayIst = Date.UTC(2026, 9, 20, 6, 0, 0);
    const lateNightIst = Date.UTC(2026, 9, 20, 18, 0, 0);

    // Master opt-out
    const masterOff = evaluateAntiSpamPolicy({
      prefs: { masterEnabled: false },
      category: 'daily_challenge',
      recentNonEssentialPushTimestamps: [],
      nowMs: middayIst,
    });
    assert.equal(masterOff.pushAllowed, false);
    assert.equal(masterOff.inboxAllowed, false);

    // Category opt-out (TEST G)
    const catOff = evaluateAntiSpamPolicy({
      prefs: {
        masterEnabled: true,
        categories: {
          dailyPractice: false,
          streakReminders: true,
          mistakeVaultRevision: true,
          newPyqExamAlerts: true,
          duelsChallenges: true,
          productUpdates: true,
          offersPromotions: false,
        },
      },
      category: 'daily_challenge',
      recentNonEssentialPushTimestamps: [],
      nowMs: middayIst,
    });
    assert.equal(catOff.pushAllowed, false);
    assert.equal(catOff.inboxAllowed, false);
    assert.equal(catOff.suppressionReason, 'category_opted_out');

    // Quiet hours blocks push, keeps in-app inbox
    const quiet = evaluateAntiSpamPolicy({
      prefs: { masterEnabled: true, quietHoursStart: 22, quietHoursEnd: 7, timezone: 'Asia/Kolkata' },
      category: 'daily_challenge',
      recentNonEssentialPushTimestamps: [],
      nowMs: lateNightIst,
    });
    assert.equal(quiet.pushAllowed, false);
    assert.equal(quiet.inboxAllowed, true);
    assert.equal(quiet.suppressionReason, 'quiet_hours');

    // Daily cap (1 per 24h)
    const dailyCap = evaluateAntiSpamPolicy({
      prefs: { masterEnabled: true, frequency: '3_per_week' },
      category: 'vocab_practice',
      recentNonEssentialPushTimestamps: [middayIst - 2 * 60 * 60 * 1000],
      nowMs: middayIst,
    });
    assert.equal(dailyCap.pushAllowed, false);
    assert.equal(dailyCap.suppressionReason, 'daily_cap_reached');

    // Weekly cap (3 per 7d default)
    const weeklyCap = evaluateAntiSpamPolicy({
      prefs: { masterEnabled: true, frequency: '3_per_week' },
      category: 'vocab_practice',
      recentNonEssentialPushTimestamps: [
        middayIst - 2 * 86400_000,
        middayIst - 4 * 86400_000,
        middayIst - 6 * 86400_000,
      ],
      nowMs: middayIst,
    });
    assert.equal(weeklyCap.pushAllowed, false);
    assert.equal(weeklyCap.suppressionReason, 'weekly_cap_reached');

    // User selected 'daily' allows 4th push in a week if >24h since last
    const dailyOptIn = evaluateAntiSpamPolicy({
      prefs: { masterEnabled: true, frequency: 'daily' },
      category: 'vocab_practice',
      recentNonEssentialPushTimestamps: [
        middayIst - 2 * 86400_000,
        middayIst - 4 * 86400_000,
        middayIst - 6 * 86400_000,
      ],
      nowMs: middayIst,
    });
    assert.equal(dailyOptIn.pushAllowed, true);

    // Essential update allowed during quiet hours when opted in
    const essential = evaluateAntiSpamPolicy({
      prefs: { masterEnabled: true, quietHoursStart: 22, quietHoursEnd: 7, timezone: 'Asia/Kolkata' },
      category: 'important_updates',
      recentNonEssentialPushTimestamps: [middayIst - 1000],
      nowMs: lateNightIst,
    });
    assert.equal(essential.pushAllowed, true);
    assert.equal(essential.inboxAllowed, true);
  });

  await test('6. Multi-device deduplication retains distinct active devices & drops duplicate tokenHash / inactive devices', () => {
    const deduped = deduplicateDevices([
      {
        installationId: 'web_phone_1',
        uid: 'u1',
        platform: 'web_chrome',
        token: 'token_phone_abcdefghijklmnopqrstuvwxyz',
        tokenHash: 'hash_phone',
        tokenFingerprint: '…uvwxyz',
        deviceLabel: 'Chrome Mobile',
        permissionStatus: 'granted',
        appVersion: 'phase-b',
        timezone: 'Asia/Kolkata',
        isActive: true,
        invalidatedReason: null,
        lastSeenAt: 200,
        createdAt: 100,
        updatedAt: 200,
      },
      {
        installationId: 'web_phone_stale_dup',
        uid: 'u1',
        platform: 'web_chrome',
        token: 'token_phone_abcdefghijklmnopqrstuvwxyz',
        tokenHash: 'hash_phone',
        tokenFingerprint: '…uvwxyz',
        deviceLabel: 'Chrome Mobile Stale',
        permissionStatus: 'granted',
        appVersion: 'phase-a',
        timezone: 'Asia/Kolkata',
        isActive: true,
        invalidatedReason: null,
        lastSeenAt: 150,
        createdAt: 90,
        updatedAt: 150,
      },
      {
        installationId: 'web_mac_2',
        uid: 'u1',
        platform: 'web_other',
        token: 'token_mac_12345678901234567890123456',
        tokenHash: 'hash_mac',
        tokenFingerprint: '…123456',
        deviceLabel: 'Safari Desktop',
        permissionStatus: 'granted',
        appVersion: 'phase-b',
        timezone: 'Asia/Kolkata',
        isActive: true,
        invalidatedReason: null,
        lastSeenAt: 180,
        createdAt: 100,
        updatedAt: 180,
      },
      {
        installationId: 'and_disabled_3',
        uid: 'u1',
        platform: 'android_native',
        token: 'token_and_12345678901234567890123456',
        tokenHash: 'hash_and',
        tokenFingerprint: '…123456',
        deviceLabel: 'Android App',
        permissionStatus: 'granted',
        appVersion: 'phase-b',
        timezone: 'Asia/Kolkata',
        isActive: false,
        invalidatedReason: 'user_disabled_device',
        lastSeenAt: 250,
        createdAt: 100,
        updatedAt: 250,
      },
    ]);

    assert.equal(deduped.length, 2);
    assert.deepEqual(
      deduped.map((d) => d.installationId),
      ['web_phone_1', 'web_mac_2']
    );
    assert.equal(deviceMatchesPlatformFilter('android_native', 'android'), true);
    assert.equal(deviceMatchesPlatformFilter('web_chrome', 'android'), false);
    assert.equal(deviceMatchesPlatformFilter('web_chrome', 'web'), true);
  });

  // ---- End-to-End Mocked Campaign & Inbox Tests (TESTS A, B, C, E, F, G, H, I) ----
  const originalFetch = globalThis.fetch;
  const harness = createMockFetchHarness();
  globalThis.fetch = harness.mockFetch as any;

  try {
    // Seed globalOutboundPaused = true (default safe state)
    harness.seedDoc('notification_system_config/global', {
      globalOutboundPaused: true,
      phase: 'phase_b_campaigns',
    });

    // Seed Admin with TWO devices (Phone + Mac)
    harness.seedDoc('notification_registrations/admin_phone', {
      installationId: 'admin_phone',
      uid: 'admin_uid',
      platform: 'web_chrome',
      token: 'fcm_token_admin_phone_12345678901234567890',
      tokenHash: 'hash_admin_phone',
      tokenFingerprint: '…567890',
      deviceLabel: 'Chrome (Mobile Web)',
      permissionStatus: 'granted',
      appVersion: 'phase-b',
      timezone: 'Asia/Kolkata',
      isActive: true,
      invalidatedReason: null,
      lastSeenAt: 2000,
      createdAt: 1000,
      updatedAt: 2000,
    });
    harness.seedDoc('notification_registrations/admin_mac', {
      installationId: 'admin_mac',
      uid: 'admin_uid',
      platform: 'web_other',
      token: 'fcm_token_admin_mac_1234567890123456789012',
      tokenHash: 'hash_admin_mac',
      tokenFingerprint: '…789012',
      deviceLabel: 'Safari (Desktop Web)',
      permissionStatus: 'granted',
      appVersion: 'phase-b',
      timezone: 'Asia/Kolkata',
      isActive: true,
      invalidatedReason: null,
      lastSeenAt: 1900,
      createdAt: 1000,
      updatedAt: 1900,
    });

    // Seed Allowlisted Normal Test User with 2 devices (Phone + Tablet)
    harness.seedDoc('notification_test_allowlist/test_user_uid', {
      uid: 'test_user_uid',
      email: 'tester@example.com',
      displayName: 'Test Learner',
      note: 'Authorized test user',
      addedByEmail: 'nathchinmoy777@gmail.com',
      addedAt: 1000,
      enabled: true,
    });
    harness.seedDoc('notification_registrations/test_user_dev1', {
      installationId: 'test_user_dev1',
      uid: 'test_user_uid',
      platform: 'web_chrome',
      token: 'fcm_token_test_user_dev1_12345678901234567',
      tokenHash: 'hash_test_dev1',
      tokenFingerprint: '…234567',
      deviceLabel: 'Test Phone',
      permissionStatus: 'granted',
      appVersion: 'phase-b',
      timezone: 'Asia/Kolkata',
      isActive: true,
      invalidatedReason: null,
      lastSeenAt: 2000,
      createdAt: 1000,
      updatedAt: 2000,
    });
    harness.seedDoc('notification_registrations/test_user_dev2', {
      installationId: 'test_user_dev2',
      uid: 'test_user_uid',
      platform: 'android_native',
      token: 'fcm_token_test_user_dev2_12345678901234567',
      tokenHash: 'hash_test_dev2',
      tokenFingerprint: '…234567',
      deviceLabel: 'Test Android',
      permissionStatus: 'granted',
      appVersion: 'phase-b',
      timezone: 'Asia/Kolkata',
      isActive: true,
      invalidatedReason: null,
      lastSeenAt: 1800,
      createdAt: 1000,
      updatedAt: 1800,
    });

    // Seed Non-Allowlisted Production User
    harness.seedDoc('users/prod_user_uid', {
      uid: 'prod_user_uid',
      email: 'prod@example.com',
      player: { name: 'Prod Aspirant', targetExam: 'SSC CGL - GST Inspector' },
    });
    harness.seedDoc('notification_registrations/prod_dev1', {
      installationId: 'prod_dev1',
      uid: 'prod_user_uid',
      platform: 'web_chrome',
      token: 'fcm_token_prod_user_dev1_12345678901234567',
      tokenHash: 'hash_prod_dev1',
      tokenFingerprint: '…234567',
      deviceLabel: 'Prod Chrome',
      permissionStatus: 'granted',
      appVersion: 'phase-b',
      timezone: 'Asia/Kolkata',
      isActive: true,
      invalidatedReason: null,
      lastSeenAt: 2000,
      createdAt: 1000,
      updatedAt: 2000,
    });

    await test('7. TEST A: Single selected admin test device sends to ONLY that device while paused', async () => {
      harness.fcmCalls.length = 0;
      const res = await executeCampaignDispatch(
        'mock_access_token',
        { uid: 'admin_uid', email: 'nathchinmoy777@gmail.com' },
        {
          idempotencyKey: 'idem_test_a_001',
          title: 'Test A Single Device',
          body: 'Only selected admin phone should receive this.',
          category: 'daily_challenge',
          destination: 'daily_challenge',
          audienceType: 'my_test_device',
          platformFilter: 'both',
          targetInstallationId: 'admin_phone',
          bypassQuietAndCapsForAdminTest: true,
          confirmed: true,
        }
      );
      assert.equal(res.campaign.metrics.fcmAccepted, 1);
      assert.equal(res.campaign.metrics.inboxEntriesCreated, 1);
      assert.equal(harness.fcmCalls.length, 1);
      assert.equal(harness.fcmCalls[0].token, 'fcm_token_admin_phone_12345678901234567890');
    });

    await test('8. TEST B & H: All admin devices sends push to BOTH devices (2) while creating strictly ONE inbox entry', async () => {
      harness.fcmCalls.length = 0;
      const res = await executeCampaignDispatch(
        'mock_access_token',
        { uid: 'admin_uid', email: 'nathchinmoy777@gmail.com' },
        {
          idempotencyKey: 'idem_test_b_002',
          title: 'Test B Multi-Device',
          body: 'Both Phone and Mac receive push; single inbox entry created.',
          category: 'important_updates',
          destination: 'arena',
          audienceType: 'all_admin_devices',
          platformFilter: 'both',
          bypassQuietAndCapsForAdminTest: true,
          confirmed: true,
        }
      );
      assert.equal(res.campaign.metrics.eligibleUsers, 1);
      assert.equal(res.campaign.metrics.fcmAccepted, 2);
      assert.equal(res.campaign.metrics.inboxEntriesCreated, 1);
      assert.equal(harness.fcmCalls.length, 2);

      // Verify single inbox doc ID format `${uid}__${campaignId}` & cross-device read sync
      const expectedInboxId = `admin_uid__${res.campaign.id}`;
      const inboxBefore = await listUserInbox('mock_access_token', 'admin_uid', 20);
      const itemBefore = inboxBefore.items.find((i) => i.id === expectedInboxId);
      assert.ok(itemBefore, 'Expected deterministic inbox entry for admin_uid');
      assert.equal(itemBefore?.isRead, false);

      // Mark read from Device 1 -> Device 2 immediately sees isRead === true
      await markInboxEntryRead('mock_access_token', 'admin_uid', expectedInboxId);
      const inboxAfter = await listUserInbox('mock_access_token', 'admin_uid', 20);
      const itemAfter = inboxAfter.items.find((i) => i.id === expectedInboxId);
      assert.equal(itemAfter?.isRead, true);
    });

    await test('9. TEST C & E: Allowlisted normal user receives push across ALL active devices while paused; non-allowlisted user is BLOCKED', async () => {
      harness.fcmCalls.length = 0;
      const res = await executeCampaignDispatch(
        'mock_access_token',
        { uid: 'admin_uid', email: 'nathchinmoy777@gmail.com' },
        {
          idempotencyKey: 'idem_test_c_allowlisted',
          title: 'Test C Allowlisted User',
          body: 'Allowlisted test account receives on both devices.',
          category: 'important_updates',
          destination: 'pyq_drill',
          audienceType: 'specific_user',
          platformFilter: 'both',
          targetUid: 'test_user_uid',
          bypassQuietAndCapsForAdminTest: true,
          confirmed: true,
        }
      );
      assert.equal(res.campaign.scope, 'test');
      assert.equal(res.campaign.metrics.fcmAccepted, 2);
      assert.equal(res.campaign.metrics.inboxEntriesCreated, 1);

      // Non-allowlisted user must be blocked while globalOutboundPaused === true
      await assert.rejects(
        () =>
          executeCampaignDispatch(
            'mock_access_token',
            { uid: 'admin_uid', email: 'nathchinmoy777@gmail.com' },
            {
              idempotencyKey: 'idem_test_c_blocked',
              title: 'Blocked Prod User',
              body: 'Must fail while paused.',
              category: 'important_updates',
              destination: 'arena',
              audienceType: 'specific_user',
              platformFilter: 'both',
              targetUid: 'prod_user_uid',
              confirmed: true,
            }
          ),
        (err: any) => err instanceof CampaignDispatchError && err.code === 'GLOBAL_OUTBOUND_PAUSED'
      );
    });

    await test('10. TEST F: Disabling one device skips ONLY that device while user’s second device still receives push', async () => {
      await setDeviceEnabledByOwner('mock_access_token', 'test_user_dev1', 'test_user_uid', false);
      harness.fcmCalls.length = 0;
      const res = await executeCampaignDispatch(
        'mock_access_token',
        { uid: 'admin_uid', email: 'nathchinmoy777@gmail.com' },
        {
          idempotencyKey: 'idem_test_f_partial_disable',
          title: 'Test F Partial Device Disable',
          body: 'Only enabled device should receive push.',
          category: 'important_updates',
          destination: 'mistake_vault',
          audienceType: 'specific_user',
          platformFilter: 'both',
          targetUid: 'test_user_uid',
          bypassQuietAndCapsForAdminTest: true,
          confirmed: true,
        }
      );
      assert.equal(res.campaign.metrics.fcmAccepted, 1);
      assert.equal(harness.fcmCalls.length, 1);
      assert.equal(harness.fcmCalls[0].token, 'fcm_token_test_user_dev2_12345678901234567');
    });

    await test('11. TEST I: Idempotency key prevents accidental duplicate broadcasts (0 extra FCM calls)', async () => {
      harness.fcmCalls.length = 0;
      const dup = await executeCampaignDispatch(
        'mock_access_token',
        { uid: 'admin_uid', email: 'nathchinmoy777@gmail.com' },
        {
          idempotencyKey: 'idem_test_a_001',
          title: 'Test A Single Device',
          body: 'Duplicate click should be deduplicated.',
          category: 'daily_challenge',
          destination: 'daily_challenge',
          audienceType: 'my_test_device',
          platformFilter: 'both',
          targetInstallationId: 'admin_phone',
          bypassQuietAndCapsForAdminTest: true,
          confirmed: true,
        }
      );
      assert.equal(dup.deduplicated, true);
      assert.equal(harness.fcmCalls.length, 0);
    });

    await test('12. General production broadcast (exam_ssc) is strictly blocked while globalOutboundPaused is true', async () => {
      const preview = await resolveCampaignAudience('mock_access_token', {
        adminUid: 'admin_uid',
        audienceType: 'exam_ssc',
        category: 'exam_alerts',
        platformFilter: 'both',
        nowMs: Date.UTC(2026, 9, 20, 6, 0, 0),
      });
      assert.equal(preview.globalOutboundPaused, true);
      assert.equal(preview.allowedWhilePaused, false);
      assert.equal(preview.eligibleUsers, 1); // prod_user_uid matches SSC CGL

      await assert.rejects(
        () =>
          executeCampaignDispatch(
            'mock_access_token',
            { uid: 'admin_uid', email: 'nathchinmoy777@gmail.com' },
            {
              idempotencyKey: 'idem_prod_blocked',
              title: 'SSC PYQ Alert',
              body: 'Must be blocked while globalOutboundPaused is true.',
              category: 'exam_alerts',
              destination: 'pyq_drill',
              audienceType: 'exam_ssc',
              platformFilter: 'both',
              confirmed: true,
            }
          ),
        (err: any) => err instanceof CampaignDispatchError && err.code === 'GLOBAL_OUTBOUND_PAUSED'
      );
    });

    await test('13. Test-mode sends NEVER consume normal educational campaign frequency quotas', async () => {
      // Test A sent a non-essential daily_challenge test campaign to admin_uid earlier;
      // verify notification_user_delivery_stats/admin_uid was NOT written!
      assert.equal(harness.docs.has('notification_user_delivery_stats/admin_uid'), false);
    });

    await test('14. allowlisted_test_users targets all allowlisted accounts while paused & reports sanitized diagnostics (no raw tokens)', async () => {
      harness.fcmCalls.length = 0;
      const res = await executeCampaignDispatch(
        'mock_access_token',
        { uid: 'admin_uid', email: 'nathchinmoy777@gmail.com' },
        {
          idempotencyKey: 'idem_allowlist_group_001',
          title: 'Allowlist Group Test',
          body: 'Reaches active devices on allowlisted accounts only.',
          category: 'daily_challenge',
          destination: 'daily_challenge',
          audienceType: 'allowlisted_test_users',
          platformFilter: 'both',
          confirmed: true,
        }
      );
      assert.equal(res.campaign.scope, 'test');
      assert.equal(res.campaign.metrics.fcmAccepted, 1); // test_user_dev2 is active; test_user_dev1 was disabled in Test 10
      assert.equal(harness.fcmCalls.length, 1);
      assert.equal(res.campaign.diagnostics?.excludedDevicesByReason.user_disabled_device, 1);
      assert.equal(res.campaign.diagnostics?.fcmAttempted, 1);
      assert.equal(res.campaign.diagnostics?.deviceDispatches.length, 1);
      // Confirm raw token NEVER appears in serialized campaign record
      const serialized = JSON.stringify(res.campaign);
      assert.ok(!serialized.includes('fcm_token_test_user_dev2_12345678901234567'));
      // Confirm test send did not consume test_user_uid production quota
      assert.equal(harness.docs.has('notification_user_delivery_stats/test_user_uid'), false);
    });

    await test('15. autoSync preserves user_disabled_device pause while explicit register re-enables; inactive installationId can be reclaimed', async () => {
      // test_user_dev1 is currently user_disabled_device for test_user_uid
      const autoSynced = await upsertDeviceRegistration('mock_access_token', {
        installationId: 'test_user_dev1',
        uid: 'test_user_uid',
        platform: 'web_chrome',
        token: 'fcm_token_test_user_dev1_refreshed_1234567890',
        deviceLabel: 'Test Phone',
        permissionStatus: 'granted',
        appVersion: 'phase-b',
        timezone: 'Asia/Kolkata',
        autoSync: true,
      });
      assert.equal(autoSynced.isActive, false);
      assert.equal(autoSynced.invalidatedReason, 'user_disabled_device');

      // Explicit user click (autoSync: false) re-enables cleanly
      const explicit = await upsertDeviceRegistration('mock_access_token', {
        installationId: 'test_user_dev1',
        uid: 'test_user_uid',
        platform: 'web_chrome',
        token: 'fcm_token_test_user_dev1_refreshed_1234567890',
        deviceLabel: 'Test Phone',
        permissionStatus: 'granted',
        appVersion: 'phase-b',
        timezone: 'Asia/Kolkata',
        autoSync: false,
      });
      assert.equal(explicit.isActive, true);

      // Inactive logged-out installation can be safely reclaimed by another user without 403
      harness.seedDoc('notification_registrations/logged_out_inst', {
        installationId: 'logged_out_inst',
        uid: 'old_user',
        platform: 'web_chrome',
        token: 'old_token_12345678901234567890123456',
        tokenHash: 'old_hash',
        tokenFingerprint: '…3456',
        deviceLabel: 'Old',
        permissionStatus: 'granted',
        appVersion: 'phase-b',
        timezone: 'Asia/Kolkata',
        isActive: false,
        invalidatedReason: 'user_logout',
        lastSeenAt: 1000,
        createdAt: 1000,
        updatedAt: 1000,
      });
      const reclaimed = await upsertDeviceRegistration('mock_access_token', {
        installationId: 'logged_out_inst',
        uid: 'new_user',
        platform: 'web_chrome',
        token: 'new_token_12345678901234567890123456',
        deviceLabel: 'New',
        permissionStatus: 'granted',
        appVersion: 'phase-b',
        timezone: 'Asia/Kolkata',
      });
      assert.equal(reclaimed.isActive, true);
    });

    await test('16. Registry diagnostics summary reports accurate live counts without migrating legacy push_tokens', async () => {
      harness.seedDoc('push_tokens/legacy_doc_1', { updatedAt: 12345 });
      const summary = await getRegistryDiagnosticsSummary('mock_access_token');
      assert.ok(summary.totalKnownRegisteredUsers >= 3);
      assert.ok(summary.activeRegistrations.android >= 1);
      assert.ok(summary.activeRegistrations.web >= 3);
      assert.equal(summary.allowlistedTestAccounts, 1);
      assert.equal(summary.legacyPushTokensCount, 1);
    });

    await test('17. Strict CORS allowlist supports Capacitor Android (https://localhost) and blocks untrusted origins', () => {
      const makeMockRes = () => {
        const headers: Record<string, string> = {};
        let statusCode = 0;
        let ended = false;
        return {
          headers,
          get statusCode() {
            return statusCode;
          },
          get ended() {
            return ended;
          },
          setHeader(k: string, v: string) {
            headers[k] = v;
          },
          status(code: number) {
            statusCode = code;
            return {
              end() {
                ended = true;
              },
            };
          },
        };
      };

      // Capacitor Android preflight allowed
      const resAndroid = makeMockRes();
      const handled = applyNotificationCors(
        { method: 'OPTIONS', headers: { origin: 'https://localhost' } },
        resAndroid
      );
      assert.equal(handled, true);
      assert.equal(resAndroid.statusCode, 204);
      assert.equal(resAndroid.headers['Access-Control-Allow-Origin'], 'https://localhost');

      // Untrusted origin receives NO Access-Control-Allow-Origin (never wildcard '*')
      const resEvil = makeMockRes();
      applyNotificationCors(
        { method: 'POST', headers: { origin: 'https://evil.example.com' } },
        resEvil
      );
      assert.equal(resEvil.headers['Access-Control-Allow-Origin'], undefined);
      assert.equal(resEvil.headers['Vary'], 'Origin');
    });

    await test('18. 1-send global broadcast (enableGlobalBroadcasts: true) unpauses & delivers to ALL accounts/emails globally', async () => {
      // Seed another non-admin user who ONLY has a device registration (no users/{uid} doc)
      harness.seedDoc('notification_registrations/other_email_dev1', {
        installationId: 'other_email_dev1',
        uid: 'other_email_uid',
        platform: 'android_native',
        token: 'fcm_token_other_email_user_1234567890123456',
        tokenHash: 'hash_other_email',
        tokenFingerprint: '…123456',
        deviceLabel: 'Other Email Android',
        permissionStatus: 'granted',
        appVersion: 'phase-b',
        timezone: 'Asia/Kolkata',
        isActive: true,
        invalidatedReason: null,
        lastSeenAt: 2100,
        createdAt: 1000,
        updatedAt: 2100,
      });

      // Reset global pause to true to simulate 1-click send from paused state
      harness.seedDoc('notification_system_config/global', {
        globalOutboundPaused: true,
        phase: 'phase_b_campaigns',
      });

      // Without enableGlobalBroadcasts: true, all_opted_in must STILL reject
      await assert.rejects(
        () =>
          executeCampaignDispatch(
            'mock_access_token',
            { uid: 'admin_uid', email: 'nathchinmoy777@gmail.com' },
            {
              idempotencyKey: 'idem_global_blocked_no_flag',
              title: 'Blocked Global',
              body: 'Blocked without enableGlobalBroadcasts.',
              category: 'important_updates',
              destination: 'arena',
              audienceType: 'all_opted_in',
              platformFilter: 'both',
              confirmed: true,
            }
          ),
        (err: any) => err instanceof CampaignDispatchError && err.code === 'GLOBAL_OUTBOUND_PAUSED'
      );

      // With enableGlobalBroadcasts: true, 1 send unpauses AND reaches ALL active users across different emails
      // Active devices expected:
      // - admin_uid: admin_phone + admin_mac (2)
      // - test_user_uid: test_user_dev1 (re-enabled in Test 15) + test_user_dev2 (2)
      // - prod_user_uid: prod_dev1 (1)
      // - new_user (from Test 15 reclaim): logged_out_inst (1)
      // - other_email_uid: other_email_dev1 (1)
      // Total = 5 users, 7 devices
      harness.fcmCalls.length = 0;
      const res = await executeCampaignDispatch(
        'mock_access_token',
        { uid: 'admin_uid', email: 'nathchinmoy777@gmail.com' },
        {
          idempotencyKey: 'idem_global_one_click_001',
          title: 'Global Announcement',
          body: 'Everyone globally across all signed-in emails receives this!',
          category: 'important_updates',
          destination: 'daily_challenge',
          audienceType: 'all_opted_in',
          platformFilter: 'both',
          confirmed: true,
          enableGlobalBroadcasts: true,
        }
      );

      assert.equal(res.campaign.scope, 'broadcast');
      assert.equal(res.campaign.metrics.eligibleUsers, 5);
      assert.equal(res.campaign.metrics.fcmAccepted, 7);
      assert.equal(res.campaign.metrics.inboxEntriesCreated, 5);
      assert.equal(harness.fcmCalls.length, 7);

      const sentTokens = new Set(harness.fcmCalls.map((c) => c.token));
      assert.ok(sentTokens.has('fcm_token_admin_phone_12345678901234567890'));
      assert.ok(sentTokens.has('fcm_token_prod_user_dev1_12345678901234567'));
      assert.ok(sentTokens.has('fcm_token_other_email_user_1234567890123456'));

      // Confirm inbox entry was created via :commit for non-admin user
      const otherInbox = await listUserInbox('mock_access_token', 'other_email_uid', 10);
      assert.equal(otherInbox.items.length, 1);
      assert.equal(otherInbox.items[0].title, 'Global Announcement');

      // Confirm globalOutboundPaused is now false
      const cfg = harness.docs.get('notification_system_config/global');
      assert.equal(cfg?.fields?.globalOutboundPaused?.booleanValue, false);
    });

    await test('19. Campaign dispatch runs progressive fallback & surfaces isolation diagnosis on Safari/WebPush HTTP 400', async () => {
      // Simulate Safari token returning 400 Invalid argument. on full webpush payload, passing minimal validate_only + core fallback;
      // and another device failing both full and minimal validate_only with HTTP 400 Invalid argument.
      const prevFetch = globalThis.fetch;
      globalThis.fetch = (async (urlInput: any, init?: RequestInit): Promise<Response> => {
        const url = String(urlInput);
        if (url.includes('fcm.googleapis.com/v1/projects/')) {
          const parsed = init?.body ? JSON.parse(String(init.body)) : {};
          const token = parsed?.message?.token || '';
          const hasWebpush = Boolean(parsed?.message?.webpush);

          if (token === 'fcm_token_admin_mac_1234567890123456789012' && hasWebpush) {
            return new Response(
              JSON.stringify({
                error: { code: 400, status: 'INVALID_ARGUMENT', message: 'Invalid argument.' },
              }),
              { status: 400, headers: { 'Content-Type': 'application/json' } }
            );
          }

          if (token === 'fcm_token_admin_phone_12345678901234567890') {
            return new Response(
              JSON.stringify({
                error: { code: 400, status: 'INVALID_ARGUMENT', message: 'Invalid argument.' },
              }),
              { status: 400, headers: { 'Content-Type': 'application/json' } }
            );
          }
        }
        return harness.mockFetch(urlInput, init);
      }) as any;

      try {
        const res = await executeCampaignDispatch(
          'mock_access_token',
          { uid: 'admin_uid', email: 'nathchinmoy777@gmail.com' },
          {
            idempotencyKey: 'idem_safari_400_isolation',
            title: 'Safari WebPush Fallback Check',
            body: 'Verifies fallback delivery and isolation diagnostics.',
            category: 'important_updates',
            destination: 'daily_challenge',
            audienceType: 'all_admin_devices',
            platformFilter: 'both',
            confirmed: true,
          }
        );

        assert.equal(res.campaign.metrics.fcmAccepted, 1);
        assert.equal(res.campaign.metrics.fcmRejected, 1);
        const dispatches = res.campaign.diagnostics?.deviceDispatches || [];
        const macDispatch = dispatches.find((d) => d.platform === 'web_other');
        const phoneDispatch = dispatches.find((d) => d.platform === 'web_chrome');

        assert.equal(macDispatch?.status, 'fcm_accepted');
        assert.equal(macDispatch?.fallbackPayloadUsed, 'core');

        assert.equal(phoneDispatch?.status, 'fcm_rejected');
        assert.equal(phoneDispatch?.minimalTokenValid, false);
        assert.ok(phoneDispatch?.isolationDiagnosis?.includes('FAILED FCM validate_only=true'));
      } finally {
        globalThis.fetch = prevFetch;
      }
    });

    await test('20. deleteInboxEntry deletes owned inbox item permanently and rejects non-owner deletion', async () => {
      const before = await listUserInbox('mock_access_token', 'other_email_uid', 10);
      assert.equal(before.items.length, 1);
      const targetInboxId = before.items[0].id;

      // Non-owner must be rejected with DeviceOwnershipError
      await assert.rejects(
        () => deleteInboxEntry('mock_access_token', 'prod_user_uid', targetInboxId),
        (err: any) => err instanceof DeviceOwnershipError && err.statusCode === 403
      );

      // Owner deletion removes the item from Firestore inbox
      const deleted = await deleteInboxEntry('mock_access_token', 'other_email_uid', targetInboxId);
      assert.equal(deleted, true);

      const after = await listUserInbox('mock_access_token', 'other_email_uid', 10);
      assert.equal(after.items.length, 0);

      // Deleting an already deleted / missing item returns false cleanly
      const missing = await deleteInboxEntry('mock_access_token', 'other_email_uid', targetInboxId);
      assert.equal(missing, false);
    });
  } finally {
    globalThis.fetch = originalFetch;
  }

  console.log(`\nAll ${passed} Phase B notification verification tests PASSED!`);
}

runAll().catch((err) => {
  console.error('\nPhase B tests FAILED:', err);
  process.exit(1);
});
