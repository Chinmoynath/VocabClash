import crypto from 'crypto';
import {
  AUDIENCE_SPECS,
  NOTIFICATION_CATEGORIES,
  resolveAudienceSpec,
  resolveCampaignCategory,
  resolveValidatedDestination,
  type AudienceType,
  type CampaignCategoryKey,
  type PlatformFilter,
} from './constants.js';
import { sendFcmV1Message } from './fcmClient.js';
import {
  deactivateRegistrationByServer,
  findCampaignByIdempotencyKey,
  getGlobalSystemConfig,
  getNotificationCampaign,
  getOwnedActiveDeviceForTestSend,
  getUserNotificationPreferences,
  isUidInTestAllowlist,
  listAllActiveRegistrations,
  listAllUserDeliveryStatsMap,
  listAllUserPreferencesMap,
  listAllUserProfilesMap,
  listUserActiveStoredDevices,
  recordCampaignAuditLog,
  recordUserNonEssentialPush,
  saveNotificationCampaign,
  upsertUserInboxEntry,
  type NotificationCampaignRecord,
  type StoredDeviceRegistration,
} from './store.js';
import {
  deduplicateDevices,
  deviceMatchesPlatformFilter,
  evaluateAntiSpamPolicy,
  userMatchesAudienceSegment,
  type UserNotificationPrefsRecord,
} from './targeting.js';

export interface CampaignAudiencePlan {
  audienceType: AudienceType;
  scope: 'test' | 'broadcast';
  platformFilter: PlatformFilter;
  globalOutboundPaused: boolean;
  allowedWhilePaused: boolean;
  blockedReason: string | null;
  eligibleUsers: number;
  eligibleDevices: number;
  pushEligibleDevices: number;
  suppressedOptOut: number;
  suppressedQuietOrCap: number;
  platformBreakdown: {
    android: number;
    web: number;
  };
  inboxRecipientUids: string[];
  pushTargets: Array<{
    uid: string;
    device: StoredDeviceRegistration;
    recentTimestamps: number[];
  }>;
}

export interface CampaignAudiencePreview {
  audienceType: AudienceType;
  scope: 'test' | 'broadcast';
  platformFilter: PlatformFilter;
  globalOutboundPaused: boolean;
  allowedWhilePaused: boolean;
  blockedReason: string | null;
  eligibleUsers: number;
  eligibleDevices: number;
  pushEligibleDevices: number;
  suppressedOptOut: number;
  suppressedQuietOrCap: number;
  platformBreakdown: {
    android: number;
    web: number;
  };
}

export class CampaignDispatchError extends Error {
  statusCode: number;
  code: string;
  constructor(statusCode: number, code: string, message: string) {
    super(message);
    this.name = 'CampaignDispatchError';
    this.statusCode = statusCode;
    this.code = code;
  }
}

// In-process idempotency guard against concurrent double-click bursts
const inFlightIdempotencyKeys = new Set<string>();

async function runInBatches<T, R>(
  items: T[],
  batchSize: number,
  worker: (item: T) => Promise<R>
): Promise<R[]> {
  const results: R[] = [];
  for (let i = 0; i < items.length; i += batchSize) {
    const slice = items.slice(i, i + batchSize);
    const chunk = await Promise.all(slice.map(worker));
    results.push(...chunk);
  }
  return results;
}

export function normalizePlatformFilter(raw: unknown): PlatformFilter {
  if (raw === 'android' || raw === 'web' || raw === 'both') return raw;
  return 'both';
}

/**
 * Pure server-side audience resolution & anti-spam evaluation.
 * Never fabricates exam preferences or activity data.
 * Never allows bypassing quiet hours / frequency caps on general production broadcasts.
 */
export async function resolveCampaignAudience(
  accessToken: string,
  params: {
    adminUid: string;
    audienceType: AudienceType;
    category: CampaignCategoryKey;
    platformFilter: PlatformFilter;
    targetInstallationId?: string | null;
    targetUid?: string | null;
    bypassQuietAndCapsForAdminTest?: boolean;
    nowMs?: number;
  }
): Promise<CampaignAudiencePlan> {
  const nowMs = params.nowMs ?? Date.now();
  const audienceSpec = AUDIENCE_SPECS[params.audienceType];
  if (!audienceSpec) {
    throw new CampaignDispatchError(400, 'INVALID_AUDIENCE', 'Unsupported notification audience.');
  }

  const effectivePlatformFilter: PlatformFilter =
    audienceSpec.forcedPlatformFilter || params.platformFilter || 'both';
  const systemConfig = await getGlobalSystemConfig(accessToken);

  // 1. Single selected admin test device
  if (params.audienceType === 'my_test_device') {
    const installId = (params.targetInstallationId || '').trim();
    if (!installId) {
      return {
        audienceType: params.audienceType,
        scope: 'test',
        platformFilter: effectivePlatformFilter,
        globalOutboundPaused: systemConfig.globalOutboundPaused,
        allowedWhilePaused: true,
        blockedReason: 'Select one of your registered admin test devices first.',
        eligibleUsers: 0,
        eligibleDevices: 0,
        pushEligibleDevices: 0,
        suppressedOptOut: 0,
        suppressedQuietOrCap: 0,
        platformBreakdown: { android: 0, web: 0 },
        inboxRecipientUids: [],
        pushTargets: [],
      };
    }

    const ownedDevice = await getOwnedActiveDeviceForTestSend(
      accessToken,
      installId,
      params.adminUid
    );
    if (!ownedDevice) {
      return {
        audienceType: params.audienceType,
        scope: 'test',
        platformFilter: effectivePlatformFilter,
        globalOutboundPaused: systemConfig.globalOutboundPaused,
        allowedWhilePaused: true,
        blockedReason:
          'Selected test device is not active or does not belong to your verified admin account.',
        eligibleUsers: 0,
        eligibleDevices: 0,
        pushEligibleDevices: 0,
        suppressedOptOut: 0,
        suppressedQuietOrCap: 0,
        platformBreakdown: { android: 0, web: 0 },
        inboxRecipientUids: [],
        pushTargets: [],
      };
    }

    const prefs = (await getUserNotificationPreferences(
      accessToken,
      params.adminUid
    )) as Partial<UserNotificationPrefsRecord>;
    const evalResult = evaluateAntiSpamPolicy({
      prefs,
      category: params.category,
      recentNonEssentialPushTimestamps: [],
      nowMs,
      bypassQuietAndCapsForAdminTest: params.bypassQuietAndCapsForAdminTest !== false,
    });

    const matchesPlatform = deviceMatchesPlatformFilter(
      ownedDevice.platform,
      effectivePlatformFilter
    );
    const pushTargets =
      evalResult.pushAllowed && matchesPlatform
        ? [{ uid: params.adminUid, device: ownedDevice, recentTimestamps: [] }]
        : [];
    const inboxRecipientUids = evalResult.inboxAllowed ? [params.adminUid] : [];

    return {
      audienceType: params.audienceType,
      scope: 'test',
      platformFilter: effectivePlatformFilter,
      globalOutboundPaused: systemConfig.globalOutboundPaused,
      allowedWhilePaused: true,
      blockedReason: null,
      eligibleUsers: inboxRecipientUids.length,
      eligibleDevices: matchesPlatform ? 1 : 0,
      pushEligibleDevices: pushTargets.length,
      suppressedOptOut:
        evalResult.suppressionReason === 'master_disabled' ||
        evalResult.suppressionReason === 'category_opted_out'
          ? 1
          : 0,
      suppressedQuietOrCap:
        evalResult.suppressionReason === 'quiet_hours' ||
        evalResult.suppressionReason === 'daily_cap_reached' ||
        evalResult.suppressionReason === 'weekly_cap_reached' ||
        evalResult.suppressionReason === 'frequency_important_only'
          ? 1
          : 0,
      platformBreakdown: {
        android: pushTargets.filter((t) => t.device.platform === 'android_native').length,
        web: pushTargets.filter((t) => t.device.platform !== 'android_native').length,
      },
      inboxRecipientUids,
      pushTargets,
    };
  }

  // 2. All registered active devices owned by the verified admin
  if (params.audienceType === 'all_admin_devices') {
    const [rawDevices, prefs] = await Promise.all([
      listUserActiveStoredDevices(accessToken, params.adminUid),
      getUserNotificationPreferences(accessToken, params.adminUid),
    ]);
    const filtered = deduplicateDevices(
      rawDevices.filter((d) => deviceMatchesPlatformFilter(d.platform, effectivePlatformFilter))
    );

    const evalResult = evaluateAntiSpamPolicy({
      prefs: prefs as Partial<UserNotificationPrefsRecord>,
      category: params.category,
      recentNonEssentialPushTimestamps: [],
      nowMs,
      bypassQuietAndCapsForAdminTest: params.bypassQuietAndCapsForAdminTest !== false,
    });

    const inboxRecipientUids = evalResult.inboxAllowed ? [params.adminUid] : [];
    const pushTargets = evalResult.pushAllowed
      ? filtered.map((device) => ({ uid: params.adminUid, device, recentTimestamps: [] }))
      : [];

    return {
      audienceType: params.audienceType,
      scope: 'test',
      platformFilter: effectivePlatformFilter,
      globalOutboundPaused: systemConfig.globalOutboundPaused,
      allowedWhilePaused: true,
      blockedReason: null,
      eligibleUsers: inboxRecipientUids.length,
      eligibleDevices: filtered.length,
      pushEligibleDevices: pushTargets.length,
      suppressedOptOut:
        evalResult.suppressionReason === 'master_disabled' ||
        evalResult.suppressionReason === 'category_opted_out'
          ? 1
          : 0,
      suppressedQuietOrCap:
        evalResult.suppressionReason === 'quiet_hours' ||
        evalResult.suppressionReason === 'daily_cap_reached' ||
        evalResult.suppressionReason === 'weekly_cap_reached' ||
        evalResult.suppressionReason === 'frequency_important_only'
          ? 1
          : 0,
      platformBreakdown: {
        android: pushTargets.filter((t) => t.device.platform === 'android_native').length,
        web: pushTargets.filter((t) => t.device.platform !== 'android_native').length,
      },
      inboxRecipientUids,
      pushTargets,
    };
  }

  // 3. Specific selected user UID (allowlisted test accounts or admin work while paused; others require broadcasts active)
  if (params.audienceType === 'specific_user') {
    const targetUid = (params.targetUid || '').trim();
    if (!targetUid) {
      return {
        audienceType: params.audienceType,
        scope: 'test',
        platformFilter: effectivePlatformFilter,
        globalOutboundPaused: systemConfig.globalOutboundPaused,
        allowedWhilePaused: false,
        blockedReason: 'Select a specific user UID first.',
        eligibleUsers: 0,
        eligibleDevices: 0,
        pushEligibleDevices: 0,
        suppressedOptOut: 0,
        suppressedQuietOrCap: 0,
        platformBreakdown: { android: 0, web: 0 },
        inboxRecipientUids: [],
        pushTargets: [],
      };
    }

    const isAdminSelf = targetUid === params.adminUid;
    const isAllowlisted = isAdminSelf || (await isUidInTestAllowlist(accessToken, targetUid));
    const scope: 'test' | 'broadcast' = isAllowlisted ? 'test' : 'broadcast';
    const allowedWhilePaused = isAllowlisted;

    const blockedReason =
      systemConfig.globalOutboundPaused && !allowedWhilePaused
        ? 'Global outbound broadcasts are PAUSED. Add this account to the Test Account Allowlist to run audited cross-account tests while broadcasts remain paused.'
        : null;

    const [rawDevices, prefs, statsMap] = await Promise.all([
      listUserActiveStoredDevices(accessToken, targetUid),
      getUserNotificationPreferences(accessToken, targetUid),
      listAllUserDeliveryStatsMap(accessToken, 500),
    ]);
    const recentTimestamps = statsMap.get(targetUid) || [];
    const filtered = deduplicateDevices(
      rawDevices.filter((d) => deviceMatchesPlatformFilter(d.platform, effectivePlatformFilter))
    );

    // Only allow quiet-hour / cap bypass for explicitly allowlisted test accounts when requested
    const evalResult = evaluateAntiSpamPolicy({
      prefs: prefs as Partial<UserNotificationPrefsRecord>,
      category: params.category,
      recentNonEssentialPushTimestamps: recentTimestamps,
      nowMs,
      bypassQuietAndCapsForAdminTest:
        isAllowlisted && params.bypassQuietAndCapsForAdminTest === true,
    });

    const inboxRecipientUids = evalResult.inboxAllowed ? [targetUid] : [];
    const pushTargets = evalResult.pushAllowed
      ? filtered.map((device) => ({ uid: targetUid, device, recentTimestamps }))
      : [];

    return {
      audienceType: params.audienceType,
      scope,
      platformFilter: effectivePlatformFilter,
      globalOutboundPaused: systemConfig.globalOutboundPaused,
      allowedWhilePaused,
      blockedReason,
      eligibleUsers: inboxRecipientUids.length,
      eligibleDevices: filtered.length,
      pushEligibleDevices: pushTargets.length,
      suppressedOptOut:
        evalResult.suppressionReason === 'master_disabled' ||
        evalResult.suppressionReason === 'category_opted_out'
          ? 1
          : 0,
      suppressedQuietOrCap:
        evalResult.suppressionReason === 'quiet_hours' ||
        evalResult.suppressionReason === 'daily_cap_reached' ||
        evalResult.suppressionReason === 'weekly_cap_reached' ||
        evalResult.suppressionReason === 'frequency_important_only'
          ? 1
          : 0,
      platformBreakdown: {
        android: pushTargets.filter((t) => t.device.platform === 'android_native').length,
        web: pushTargets.filter((t) => t.device.platform !== 'android_native').length,
      },
      inboxRecipientUids,
      pushTargets,
    };
  }

  // 4. General broadcast audiences (strictly blocked when globalOutboundPaused === true; never bypass anti-spam)
  const [allRegistrations, profilesMap, prefsMap, deliveryStatsMap] = await Promise.all([
    listAllActiveRegistrations(accessToken, 2500),
    listAllUserProfilesMap(accessToken, 2500),
    listAllUserPreferencesMap(accessToken, 2500),
    listAllUserDeliveryStatsMap(accessToken, 2500),
  ]);

  // Group all active registrations by UID
  const devicesByUid = new Map<string, StoredDeviceRegistration[]>();
  for (const reg of allRegistrations) {
    if (!reg.uid) continue;
    const list = devicesByUid.get(reg.uid) || [];
    list.push(reg);
    devicesByUid.set(reg.uid, list);
  }

  // Union of known user UIDs across profiles, preferences, and active device registrations
  const candidateUids = new Set<string>();
  for (const uid of profilesMap.keys()) candidateUids.add(uid);
  for (const uid of prefsMap.keys()) candidateUids.add(uid);
  for (const uid of devicesByUid.keys()) candidateUids.add(uid);

  const inboxRecipientUids: string[] = [];
  const pushTargets: Array<{
    uid: string;
    device: StoredDeviceRegistration;
    recentTimestamps: number[];
  }> = [];

  let eligibleDevices = 0;
  let suppressedOptOut = 0;
  let suppressedQuietOrCap = 0;

  for (const uid of candidateUids) {
    const profile = profilesMap.get(uid) || null;
    const uidDevicesAll = deduplicateDevices(devicesByUid.get(uid) || []);
    const hasActiveAndroid = uidDevicesAll.some((d) => d.platform === 'android_native');
    const hasActiveWeb = uidDevicesAll.some((d) => d.platform !== 'android_native');

    const matchesSegment = userMatchesAudienceSegment(
      params.audienceType,
      profile,
      hasActiveAndroid,
      hasActiveWeb,
      nowMs
    );
    if (!matchesSegment) continue;

    // Platform filter enforcement for platform-specific sends
    const platformMatchingDevices = uidDevicesAll.filter((d) =>
      deviceMatchesPlatformFilter(d.platform, effectivePlatformFilter)
    );
    if (effectivePlatformFilter !== 'both' && platformMatchingDevices.length === 0) {
      continue;
    }

    const prefs = (prefsMap.get(uid) || null) as Partial<UserNotificationPrefsRecord> | null;
    const recentTimestamps = deliveryStatsMap.get(uid) || [];

    const evalResult = evaluateAntiSpamPolicy({
      prefs,
      category: params.category,
      recentNonEssentialPushTimestamps: recentTimestamps,
      nowMs,
      bypassQuietAndCapsForAdminTest: false, // NEVER bypass anti-spam for general broadcasts
    });

    if (
      evalResult.suppressionReason === 'master_disabled' ||
      evalResult.suppressionReason === 'category_opted_out'
    ) {
      suppressedOptOut += 1;
    } else if (
      evalResult.suppressionReason === 'quiet_hours' ||
      evalResult.suppressionReason === 'daily_cap_reached' ||
      evalResult.suppressionReason === 'weekly_cap_reached' ||
      evalResult.suppressionReason === 'frequency_important_only'
    ) {
      suppressedQuietOrCap += 1;
    }

    if (evalResult.inboxAllowed) {
      inboxRecipientUids.push(uid);
      eligibleDevices += platformMatchingDevices.length;
    }

    if (evalResult.pushAllowed) {
      for (const device of platformMatchingDevices) {
        pushTargets.push({ uid, device, recentTimestamps });
      }
    }
  }

  const blockedReason = systemConfig.globalOutboundPaused
    ? 'Global outbound broadcasts are currently PAUSED. Use My Selected Test Device, All My Registered Admin Devices, or an allowlisted Specific User for safe testing, or explicitly resume broadcasts when ready.'
    : null;

  return {
    audienceType: params.audienceType,
    scope: 'broadcast',
    platformFilter: effectivePlatformFilter,
    globalOutboundPaused: systemConfig.globalOutboundPaused,
    allowedWhilePaused: false,
    blockedReason,
    eligibleUsers: inboxRecipientUids.length,
    eligibleDevices,
    pushEligibleDevices: pushTargets.length,
    suppressedOptOut,
    suppressedQuietOrCap,
    platformBreakdown: {
      android: pushTargets.filter((t) => t.device.platform === 'android_native').length,
      web: pushTargets.filter((t) => t.device.platform !== 'android_native').length,
    },
    inboxRecipientUids,
    pushTargets,
  };
}

export function toPublicAudiencePreview(plan: CampaignAudiencePlan): CampaignAudiencePreview {
  return {
    audienceType: plan.audienceType,
    scope: plan.scope,
    platformFilter: plan.platformFilter,
    globalOutboundPaused: plan.globalOutboundPaused,
    allowedWhilePaused: plan.allowedWhilePaused,
    blockedReason: plan.blockedReason,
    eligibleUsers: plan.eligibleUsers,
    eligibleDevices: plan.eligibleDevices,
    pushEligibleDevices: plan.pushEligibleDevices,
    suppressedOptOut: plan.suppressedOptOut,
    suppressedQuietOrCap: plan.suppressedQuietOrCap,
    platformBreakdown: plan.platformBreakdown,
  };
}

/**
 * Executes a verified admin notification campaign (test scope or production broadcast):
 * - Enforces globalOutboundPaused fail-closed for general broadcasts
 * - Enforces idempotencyKey deduplication to prevent accidental double-broadcasts
 * - Creates strictly ONE persistent in-app inbox entry per eligible user
 * - Dispatches FCM HTTP v1 pushes to all deduplicated push-eligible devices
 * - Deactivates permanently unregistered tokens only on confirmed FCM permanent errors
 * - Records full sanitized metrics + immutable admin audit log
 */
export async function executeCampaignDispatch(
  accessToken: string,
  admin: { uid: string; email: string },
  params: {
    draftId?: string | null;
    idempotencyKey?: string | null;
    title: string;
    body: string;
    category: string;
    destination: string;
    audienceType: string;
    platformFilter: string;
    targetInstallationId?: string | null;
    targetUid?: string | null;
    bypassQuietAndCapsForAdminTest?: boolean;
    confirmed?: boolean;
  }
): Promise<{
  deduplicated: boolean;
  campaign: NotificationCampaignRecord;
  deliveryNote: string;
}> {
  const title = params.title.trim().slice(0, 100);
  const body = params.body.trim().slice(0, 300);
  if (!title || !body) {
    throw new CampaignDispatchError(
      400,
      'INVALID_CONTENT',
      'Title (1-100 chars) and message body (1-300 chars) are required.'
    );
  }

  const catSpec = resolveCampaignCategory(params.category);
  if (!catSpec) {
    throw new CampaignDispatchError(400, 'INVALID_CATEGORY', 'Unsupported notification category.');
  }

  const destSpec = resolveValidatedDestination(params.destination);
  if (!destSpec) {
    throw new CampaignDispatchError(
      400,
      'INVALID_DESTINATION',
      'Invalid or unallowlisted notification destination.'
    );
  }

  const audienceSpec = resolveAudienceSpec(params.audienceType);
  if (!audienceSpec) {
    throw new CampaignDispatchError(400, 'INVALID_AUDIENCE', 'Unsupported notification audience.');
  }

  const platformFilter = normalizePlatformFilter(params.platformFilter);
  const idempotencyKey =
    typeof params.idempotencyKey === 'string' && params.idempotencyKey.trim().length >= 8
      ? params.idempotencyKey.trim().slice(0, 96)
      : null;

  // 1. Idempotency check (prevents accidental double clicks / network retries from double-broadcasting)
  if (idempotencyKey) {
    if (inFlightIdempotencyKeys.has(idempotencyKey)) {
      throw new CampaignDispatchError(
        409,
        'CAMPAIGN_IN_FLIGHT',
        'A campaign dispatch with this idempotencyKey is already in progress.'
      );
    }
    const existing = await findCampaignByIdempotencyKey(accessToken, idempotencyKey);
    if (existing) {
      return {
        deduplicated: true,
        campaign: existing,
        deliveryNote:
          'Idempotency key matched an already-dispatched campaign. Duplicate broadcast prevented.',
      };
    }
    inFlightIdempotencyKeys.add(idempotencyKey);
  }

  try {
    // 2. Server-side audience resolution
    const plan = await resolveCampaignAudience(accessToken, {
      adminUid: admin.uid,
      audienceType: audienceSpec.key,
      category: catSpec.key,
      platformFilter,
      targetInstallationId: params.targetInstallationId,
      targetUid: params.targetUid,
      bypassQuietAndCapsForAdminTest: params.bypassQuietAndCapsForAdminTest,
    });

    // 3. Enforce global outbound pause for general production broadcasts
    if (plan.globalOutboundPaused && !plan.allowedWhilePaused) {
      throw new CampaignDispatchError(
        403,
        'GLOBAL_OUTBOUND_PAUSED',
        plan.blockedReason ||
          'Global outbound broadcasts are currently PAUSED. Broadcast blocked for safety.'
      );
    }

    if (plan.blockedReason && plan.eligibleUsers === 0) {
      throw new CampaignDispatchError(400, 'TARGET_UNAVAILABLE', plan.blockedReason);
    }

    // 4. Require explicit confirmation for broadcast scope
    if (plan.scope === 'broadcast' && params.confirmed !== true) {
      throw new CampaignDispatchError(
        400,
        'CONFIRMATION_REQUIRED',
        'Production broadcast campaigns require explicit final confirmation.'
      );
    }

    if (plan.eligibleUsers === 0 && plan.pushTargets.length === 0) {
      throw new CampaignDispatchError(
        400,
        'NO_ELIGIBLE_RECIPIENTS',
        'No eligible recipients matched this audience and category preference (check opt-outs, quiet hours, or registered devices).'
      );
    }

    const now = Date.now();
    let campaignId = `camp_${now}_${crypto.randomBytes(4).toString('hex')}`;

    // Promote existing draft if provided and valid
    if (params.draftId && params.draftId.startsWith('camp_')) {
      const existingDraft = await getNotificationCampaign(accessToken, params.draftId);
      if (existingDraft && existingDraft.status === 'draft') {
        campaignId = existingDraft.id;
      }
    }

    const initialRecord: NotificationCampaignRecord = {
      id: campaignId,
      status: 'sending',
      scope: plan.scope,
      idempotencyKey,
      title,
      body,
      category: catSpec.key,
      destination: destSpec.key,
      destinationPath: destSpec.path,
      audienceType: plan.audienceType,
      targetInstallationId: params.targetInstallationId || null,
      targetUid: params.targetUid || null,
      platformFilter: plan.platformFilter,
      createdByUid: admin.uid,
      createdByEmail: admin.email,
      createdAt: now,
      updatedAt: now,
      sentAt: now,
      metrics: {
        eligibleUsers: plan.eligibleUsers,
        eligibleDevices: plan.eligibleDevices,
        pushEligibleDevices: plan.pushEligibleDevices,
        suppressedQuietOrCap: plan.suppressedQuietOrCap,
        suppressedOptOut: plan.suppressedOptOut,
        fcmAccepted: 0,
        fcmRejected: 0,
        invalidRegistrations: 0,
        inboxEntriesCreated: 0,
        openEvents: 0,
      },
      sampleErrors: [],
    };

    await saveNotificationCampaign(accessToken, initialRecord);

    // 5. Create strictly ONE authoritative in-app inbox entry per eligible user
    let inboxEntriesCreated = 0;
    await runInBatches(plan.inboxRecipientUids, 15, async (uid) => {
      try {
        await upsertUserInboxEntry(accessToken, {
          uid,
          campaignId,
          title,
          body,
          category: catSpec.key,
          destination: destSpec.key,
          destinationPath: destSpec.path,
          source: plan.scope === 'test' ? 'test_campaign' : 'campaign',
          createdAt: now,
        });
        inboxEntriesCreated += 1;
      } catch {
        // Non-fatal for other recipients
      }
    });

    // 6. Dispatch FCM HTTP v1 notifications to every deduplicated push-eligible device
    let fcmAccepted = 0;
    let fcmRejected = 0;
    let invalidRegistrations = 0;
    const sampleErrors: NonNullable<NotificationCampaignRecord['sampleErrors']> = [];
    const uidsWithAcceptedPush = new Map<string, number[]>();

    await runInBatches(plan.pushTargets, 10, async (target) => {
      const fcmResult = await sendFcmV1Message(
        accessToken,
        {
          token: target.device.token,
          platform: target.device.platform,
          title,
          body,
          channelId: catSpec.androidChannelId,
          notificationId: campaignId,
          testSendId: plan.scope === 'test' ? campaignId : undefined,
          destinationKey: destSpec.key,
          destinationPath: destSpec.path,
          category: catSpec.key,
        },
        {
          payloadMode: 'full',
          validateOnly: false,
          runMinimalIsolationProbe: false,
        }
      );

      if (fcmResult.fcmAccepted) {
        fcmAccepted += 1;
        if (!uidsWithAcceptedPush.has(target.uid)) {
          uidsWithAcceptedPush.set(target.uid, target.recentTimestamps);
        }
      } else {
        fcmRejected += 1;
        if (sampleErrors.length < 10) {
          sampleErrors.push({
            platform: target.device.platform,
            tokenFingerprint: target.device.tokenFingerprint,
            classification: fcmResult.classification,
            httpStatus: fcmResult.httpStatus,
            errorMessage: fcmResult.errorMessage || 'FCM rejected message',
          });
        }
        if (fcmResult.shouldDeactivateToken) {
          invalidRegistrations += 1;
          await deactivateRegistrationByServer(
            accessToken,
            target.device.installationId,
            fcmResult.classification
          ).catch(() => {});
        }
      }
    });

    // 7. Record anti-spam frequency ledger once per UID (non-essential categories only)
    if (!catSpec.isEssential && uidsWithAcceptedPush.size > 0) {
      const acceptedEntries = Array.from(uidsWithAcceptedPush.entries());
      await runInBatches(acceptedEntries, 15, async ([uid, existingTs]) => {
        await recordUserNonEssentialPush(accessToken, uid, now, existingTs).catch(() => {});
      });
    }

    // 8. Finalize campaign record & immutable audit log
    const completedRecord: NotificationCampaignRecord = {
      ...initialRecord,
      status: 'completed',
      updatedAt: Date.now(),
      metrics: {
        eligibleUsers: plan.eligibleUsers,
        eligibleDevices: plan.eligibleDevices,
        pushEligibleDevices: plan.pushEligibleDevices,
        suppressedQuietOrCap: plan.suppressedQuietOrCap,
        suppressedOptOut: plan.suppressedOptOut,
        fcmAccepted,
        fcmRejected,
        invalidRegistrations,
        inboxEntriesCreated,
        openEvents: 0,
      },
      sampleErrors,
    };

    await saveNotificationCampaign(accessToken, completedRecord);
    await recordCampaignAuditLog(accessToken, {
      action: plan.scope === 'test' ? 'campaign_test_send' : 'campaign_broadcast_send',
      actorUid: admin.uid,
      actorEmail: admin.email,
      campaignId,
      scope: plan.scope,
      audienceType: plan.audienceType,
      eligibleUsers: plan.eligibleUsers,
      eligibleDevices: plan.eligibleDevices,
      fcmAccepted,
      fcmRejected,
      inboxEntriesCreated,
      globalOutboundPaused: plan.globalOutboundPaused,
      detail: `${catSpec.label} -> ${destSpec.label} (${plan.platformFilter})`,
    }).catch(() => {});

    const deliveryNote =
      fcmAccepted > 0
        ? `FCM HTTP v1 accepted ${fcmAccepted}/${plan.pushEligibleDevices} device request(s) and created ${inboxEntriesCreated} in-app inbox item(s). Note: FCM acceptance confirms Google queued the message, not physical rendering on the device — verify on target devices and inspect Open Events.`
        : inboxEntriesCreated > 0
        ? `Created ${inboxEntriesCreated} in-app inbox item(s). No push requests were accepted by FCM (${fcmRejected} rejected, ${plan.pushEligibleDevices} push-eligible).`
        : 'Campaign completed with 0 accepted pushes.';

    return {
      deduplicated: false,
      campaign: completedRecord,
      deliveryNote,
    };
  } finally {
    if (idempotencyKey) {
      inFlightIdempotencyKeys.delete(idempotencyKey);
    }
  }
}

export const PHASE_B_CATEGORY_LIST = Object.values(NOTIFICATION_CATEGORIES);
export const PHASE_B_AUDIENCE_LIST = Object.values(AUDIENCE_SPECS);
