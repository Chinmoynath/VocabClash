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
  batchRecordUserNonEssentialPushes,
  batchUpsertUserInboxEntries,
  deactivateRegistrationByServer,
  findCampaignByIdempotencyKey,
  getGlobalSystemConfig,
  getNotificationCampaign,
  getOwnedActiveDeviceForTestSend,
  getUserNotificationPreferences,
  isUidInTestAllowlist,
  listAllRegistrationsRaw,
  listAllUserDeliveryStatsMap,
  listAllUserPreferencesMap,
  listAllUserProfilesMap,
  listTestAllowlist,
  recordCampaignAuditLog,
  saveNotificationCampaign,
  setGlobalOutboundPaused,
  type CampaignDeviceDispatchSummary,
  type CampaignDiagnostics,
  type ExtractedUserProfile,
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
  totalKnownRegisteredUsers: number;
  totalKnownRegistrations: number;
  eligibleUsers: number;
  eligibleDevices: number;
  pushEligibleDevices: number;
  suppressedOptOut: number;
  suppressedQuietOrCap: number;
  excludedUsersByReason: Record<string, number>;
  excludedDevicesByReason: Record<string, number>;
  diagnosticMode: boolean;
  zeroSendReason: string | null;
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
  totalKnownRegisteredUsers: number;
  totalKnownRegistrations: number;
  eligibleUsers: number;
  eligibleDevices: number;
  pushEligibleDevices: number;
  suppressedOptOut: number;
  suppressedQuietOrCap: number;
  excludedUsersByReason: Record<string, number>;
  excludedDevicesByReason: Record<string, number>;
  diagnosticMode: boolean;
  zeroSendReason: string | null;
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

function addReasonCount(map: Record<string, number>, reason: string, count = 1): void {
  if (count <= 0) return;
  map[reason] = (map[reason] || 0) + count;
}

function isValidActiveRegistration(reg: StoredDeviceRegistration): boolean {
  return (
    reg.isActive === true &&
    typeof reg.uid === 'string' &&
    reg.uid.length > 0 &&
    typeof reg.token === 'string' &&
    reg.token.length >= 20
  );
}

function classifyInactiveDeviceReason(reg: StoredDeviceRegistration): string {
  const reason = String(reg.invalidatedReason || '');
  if (reason === 'user_disabled_device') return 'user_disabled_device';
  if (
    reason === 'unregistered_token' ||
    reason === 'invalid_registration_token' ||
    reason === 'sender_id_mismatch'
  ) {
    return 'invalidated_or_unregistered';
  }
  return 'logged_out_or_inactive';
}

function computeRegistrySnapshot(allRegs: StoredDeviceRegistration[]): {
  totalKnownRegisteredUsers: number;
  totalKnownRegistrations: number;
  activeByUid: Map<string, StoredDeviceRegistration[]>;
  inactiveByUid: Map<string, StoredDeviceRegistration[]>;
} {
  const activeByUid = new Map<string, StoredDeviceRegistration[]>();
  const inactiveByUid = new Map<string, StoredDeviceRegistration[]>();

  for (const reg of allRegs) {
    if (isValidActiveRegistration(reg)) {
      const uid = reg.uid!;
      const list = activeByUid.get(uid) || [];
      list.push(reg);
      activeByUid.set(uid, list);
    } else if (typeof reg.uid === 'string' && reg.uid.length > 0) {
      const list = inactiveByUid.get(reg.uid) || [];
      list.push(reg);
      inactiveByUid.set(reg.uid, list);
    }
  }

  return {
    totalKnownRegisteredUsers: activeByUid.size,
    totalKnownRegistrations: allRegs.length,
    activeByUid,
    inactiveByUid,
  };
}

function buildZeroSendReason(params: {
  pushEligibleDevices: number;
  blockedReason: string | null;
  excludedUsersByReason: Record<string, number>;
  excludedDevicesByReason: Record<string, number>;
  audienceType: AudienceType;
  platformFilter: PlatformFilter;
}): string | null {
  if (params.pushEligibleDevices > 0) return null;
  if (params.blockedReason) return params.blockedReason;

  const parts: string[] = [];
  const u = params.excludedUsersByReason;
  const d = params.excludedDevicesByReason;

  if (u.master_disabled) parts.push(`${u.master_disabled} user(s) disabled all notifications`);
  if (u.category_opted_out) parts.push(`${u.category_opted_out} user(s) opted out of this category`);
  if (u.quiet_hours) parts.push(`${u.quiet_hours} user(s) in quiet hours (10 PM–7 AM IST)`);
  if (u.daily_cap_reached) parts.push(`${u.daily_cap_reached} user(s) reached daily frequency cap`);
  if (u.weekly_cap_reached) parts.push(`${u.weekly_cap_reached} user(s) reached weekly frequency cap`);
  if (u.frequency_important_only) {
    parts.push(`${u.frequency_important_only} user(s) set frequency to Important Updates Only`);
  }
  if (d.user_disabled_device) parts.push(`${d.user_disabled_device} device(s) disabled by user`);
  if (d.invalidated_or_unregistered) {
    parts.push(`${d.invalidated_or_unregistered} device(s) had invalidated/unregistered tokens`);
  }
  if (d.platform_filter_mismatch) {
    parts.push(`${d.platform_filter_mismatch} active device(s) excluded by platform filter (${params.platformFilter})`);
  }
  if (u.no_active_registered_device) {
    parts.push(
      `${u.no_active_registered_device} targeted user(s) have no active registered push device (open VocabClash on target device and tap Enable Reminders on This Device)`
    );
  }

  if (parts.length > 0) {
    return `0 push-eligible devices: ${parts.join('; ')}.`;
  }

  if (params.audienceType === 'allowlisted_test_users') {
    return '0 push-eligible devices across allowlisted test accounts. Verify each test account has enabled reminders on at least one device.';
  }
  return '0 push-eligible devices matched this audience, platform filter, and preference policy.';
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

  const [systemConfig, allRegsRaw] = await Promise.all([
    getGlobalSystemConfig(accessToken),
    listAllRegistrationsRaw(accessToken, 5000),
  ]);
  const registry = computeRegistrySnapshot(allRegsRaw);

  const excludedUsersByReason: Record<string, number> = {};
  const excludedDevicesByReason: Record<string, number> = {};

  // 1. Single selected admin test device
  if (params.audienceType === 'my_test_device') {
    const diagnosticMode = params.bypassQuietAndCapsForAdminTest !== false;
    const installId = (params.targetInstallationId || '').trim();
    if (!installId) {
      const blockedReason = 'Select one of your registered admin test devices first.';
      return {
        audienceType: params.audienceType,
        scope: 'test',
        platformFilter: effectivePlatformFilter,
        globalOutboundPaused: systemConfig.globalOutboundPaused,
        allowedWhilePaused: true,
        blockedReason,
        totalKnownRegisteredUsers: registry.totalKnownRegisteredUsers,
        totalKnownRegistrations: registry.totalKnownRegistrations,
        eligibleUsers: 0,
        eligibleDevices: 0,
        pushEligibleDevices: 0,
        suppressedOptOut: 0,
        suppressedQuietOrCap: 0,
        excludedUsersByReason,
        excludedDevicesByReason,
        diagnosticMode,
        zeroSendReason: blockedReason,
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
      addReasonCount(excludedDevicesByReason, 'selected_device_inactive_or_unowned');
      const blockedReason =
        'Selected test device is not active or does not belong to your verified admin account.';
      return {
        audienceType: params.audienceType,
        scope: 'test',
        platformFilter: effectivePlatformFilter,
        globalOutboundPaused: systemConfig.globalOutboundPaused,
        allowedWhilePaused: true,
        blockedReason,
        totalKnownRegisteredUsers: registry.totalKnownRegisteredUsers,
        totalKnownRegistrations: registry.totalKnownRegistrations,
        eligibleUsers: 0,
        eligibleDevices: 0,
        pushEligibleDevices: 0,
        suppressedOptOut: 0,
        suppressedQuietOrCap: 0,
        excludedUsersByReason,
        excludedDevicesByReason,
        diagnosticMode,
        zeroSendReason: blockedReason,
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
      bypassQuietAndCapsForAdminTest: diagnosticMode,
    });

    const matchesPlatform = deviceMatchesPlatformFilter(
      ownedDevice.platform,
      effectivePlatformFilter
    );
    if (!matchesPlatform) {
      addReasonCount(excludedDevicesByReason, 'platform_filter_mismatch');
    }
    if (evalResult.suppressionReason) {
      addReasonCount(excludedUsersByReason, evalResult.suppressionReason);
      if (matchesPlatform) {
        addReasonCount(excludedDevicesByReason, evalResult.suppressionReason);
      }
    }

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
      totalKnownRegisteredUsers: registry.totalKnownRegisteredUsers,
      totalKnownRegistrations: registry.totalKnownRegistrations,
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
      excludedUsersByReason,
      excludedDevicesByReason,
      diagnosticMode,
      zeroSendReason: buildZeroSendReason({
        pushEligibleDevices: pushTargets.length,
        blockedReason: null,
        excludedUsersByReason,
        excludedDevicesByReason,
        audienceType: params.audienceType,
        platformFilter: effectivePlatformFilter,
      }),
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
    const diagnosticMode = params.bypassQuietAndCapsForAdminTest !== false;
    const rawActive = registry.activeByUid.get(params.adminUid) || [];
    const rawInactive = registry.inactiveByUid.get(params.adminUid) || [];
    const prefs = (await getUserNotificationPreferences(
      accessToken,
      params.adminUid
    )) as Partial<UserNotificationPrefsRecord>;

    for (const inact of rawInactive) {
      addReasonCount(excludedDevicesByReason, classifyInactiveDeviceReason(inact));
    }

    const dedupedActive = deduplicateDevices(rawActive);
    const dedupDropped = rawActive.length - dedupedActive.length;
    if (dedupDropped > 0) {
      addReasonCount(excludedDevicesByReason, 'duplicate_token_deduped', dedupDropped);
    }

    const filtered = dedupedActive.filter((d) =>
      deviceMatchesPlatformFilter(d.platform, effectivePlatformFilter)
    );
    const platformExcluded = dedupedActive.length - filtered.length;
    if (platformExcluded > 0) {
      addReasonCount(excludedDevicesByReason, 'platform_filter_mismatch', platformExcluded);
    }

    const evalResult = evaluateAntiSpamPolicy({
      prefs,
      category: params.category,
      recentNonEssentialPushTimestamps: [],
      nowMs,
      bypassQuietAndCapsForAdminTest: diagnosticMode,
    });

    if (evalResult.suppressionReason) {
      addReasonCount(excludedUsersByReason, evalResult.suppressionReason);
      if (filtered.length > 0) {
        addReasonCount(excludedDevicesByReason, evalResult.suppressionReason, filtered.length);
      }
    } else if (filtered.length === 0) {
      addReasonCount(excludedUsersByReason, 'no_active_registered_device');
    }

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
      totalKnownRegisteredUsers: registry.totalKnownRegisteredUsers,
      totalKnownRegistrations: registry.totalKnownRegistrations,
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
      excludedUsersByReason,
      excludedDevicesByReason,
      diagnosticMode,
      zeroSendReason: buildZeroSendReason({
        pushEligibleDevices: pushTargets.length,
        blockedReason: null,
        excludedUsersByReason,
        excludedDevicesByReason,
        audienceType: params.audienceType,
        platformFilter: effectivePlatformFilter,
      }),
      platformBreakdown: {
        android: pushTargets.filter((t) => t.device.platform === 'android_native').length,
        web: pushTargets.filter((t) => t.device.platform !== 'android_native').length,
      },
      inboxRecipientUids,
      pushTargets,
    };
  }

  // 3. All Allowlisted Test Accounts (works while globalOutboundPaused === true; never touches non-allowlisted users)
  if (params.audienceType === 'allowlisted_test_users') {
    const diagnosticMode = params.bypassQuietAndCapsForAdminTest !== false;
    const [allowlist, prefsMap, deliveryStatsMap] = await Promise.all([
      listTestAllowlist(accessToken),
      listAllUserPreferencesMap(accessToken, 2500),
      listAllUserDeliveryStatsMap(accessToken, 2500),
    ]);

    if (allowlist.length === 0) {
      const blockedReason =
        'No test accounts are currently in the Test Account Allowlist. Add a test receiver account in the History & Allowlist tab first.';
      return {
        audienceType: params.audienceType,
        scope: 'test',
        platformFilter: effectivePlatformFilter,
        globalOutboundPaused: systemConfig.globalOutboundPaused,
        allowedWhilePaused: true,
        blockedReason,
        totalKnownRegisteredUsers: registry.totalKnownRegisteredUsers,
        totalKnownRegistrations: registry.totalKnownRegistrations,
        eligibleUsers: 0,
        eligibleDevices: 0,
        pushEligibleDevices: 0,
        suppressedOptOut: 0,
        suppressedQuietOrCap: 0,
        excludedUsersByReason,
        excludedDevicesByReason,
        diagnosticMode,
        zeroSendReason: blockedReason,
        platformBreakdown: { android: 0, web: 0 },
        inboxRecipientUids: [],
        pushTargets: [],
      };
    }

    const inboxRecipientUids: string[] = [];
    const pushTargets: Array<{
      uid: string;
      device: StoredDeviceRegistration;
      recentTimestamps: number[];
    }> = [];
    let eligibleDevices = 0;
    let suppressedOptOut = 0;
    let suppressedQuietOrCap = 0;

    for (const acc of allowlist) {
      const uid = acc.uid;
      const rawActive = registry.activeByUid.get(uid) || [];
      const rawInactive = registry.inactiveByUid.get(uid) || [];
      for (const inact of rawInactive) {
        addReasonCount(excludedDevicesByReason, classifyInactiveDeviceReason(inact));
      }

      const dedupedActive = deduplicateDevices(rawActive);
      const dedupDropped = rawActive.length - dedupedActive.length;
      if (dedupDropped > 0) {
        addReasonCount(excludedDevicesByReason, 'duplicate_token_deduped', dedupDropped);
      }

      const filtered = dedupedActive.filter((d) =>
        deviceMatchesPlatformFilter(d.platform, effectivePlatformFilter)
      );
      const platformExcluded = dedupedActive.length - filtered.length;
      if (platformExcluded > 0) {
        addReasonCount(excludedDevicesByReason, 'platform_filter_mismatch', platformExcluded);
      }

      const prefs = (prefsMap.get(uid) || null) as Partial<UserNotificationPrefsRecord> | null;
      const recentTimestamps = deliveryStatsMap.get(uid) || [];

      const evalResult = evaluateAntiSpamPolicy({
        prefs,
        category: params.category,
        recentNonEssentialPushTimestamps: recentTimestamps,
        nowMs,
        bypassQuietAndCapsForAdminTest: diagnosticMode,
      });

      if (
        evalResult.suppressionReason === 'master_disabled' ||
        evalResult.suppressionReason === 'category_opted_out'
      ) {
        suppressedOptOut += 1;
        addReasonCount(excludedUsersByReason, evalResult.suppressionReason);
        if (filtered.length > 0) {
          addReasonCount(excludedDevicesByReason, evalResult.suppressionReason, filtered.length);
        }
      } else if (
        evalResult.suppressionReason === 'quiet_hours' ||
        evalResult.suppressionReason === 'daily_cap_reached' ||
        evalResult.suppressionReason === 'weekly_cap_reached' ||
        evalResult.suppressionReason === 'frequency_important_only'
      ) {
        suppressedQuietOrCap += 1;
        addReasonCount(excludedUsersByReason, evalResult.suppressionReason);
        if (filtered.length > 0) {
          addReasonCount(excludedDevicesByReason, evalResult.suppressionReason, filtered.length);
        }
      } else if (filtered.length === 0) {
        addReasonCount(excludedUsersByReason, 'no_active_registered_device');
      }

      if (evalResult.inboxAllowed) {
        inboxRecipientUids.push(uid);
        eligibleDevices += filtered.length;
      }
      if (evalResult.pushAllowed) {
        for (const device of filtered) {
          pushTargets.push({ uid, device, recentTimestamps });
        }
      }
    }

    return {
      audienceType: params.audienceType,
      scope: 'test',
      platformFilter: effectivePlatformFilter,
      globalOutboundPaused: systemConfig.globalOutboundPaused,
      allowedWhilePaused: true,
      blockedReason: null,
      totalKnownRegisteredUsers: registry.totalKnownRegisteredUsers,
      totalKnownRegistrations: registry.totalKnownRegistrations,
      eligibleUsers: inboxRecipientUids.length,
      eligibleDevices,
      pushEligibleDevices: pushTargets.length,
      suppressedOptOut,
      suppressedQuietOrCap,
      excludedUsersByReason,
      excludedDevicesByReason,
      diagnosticMode,
      zeroSendReason: buildZeroSendReason({
        pushEligibleDevices: pushTargets.length,
        blockedReason: null,
        excludedUsersByReason,
        excludedDevicesByReason,
        audienceType: params.audienceType,
        platformFilter: effectivePlatformFilter,
      }),
      platformBreakdown: {
        android: pushTargets.filter((t) => t.device.platform === 'android_native').length,
        web: pushTargets.filter((t) => t.device.platform !== 'android_native').length,
      },
      inboxRecipientUids,
      pushTargets,
    };
  }

  // 4. Specific selected user UID (allowlisted test accounts or admin work while paused; others require broadcasts active)
  if (params.audienceType === 'specific_user') {
    const targetUid = (params.targetUid || '').trim();
    if (!targetUid) {
      const blockedReason = 'Select a specific user UID first.';
      return {
        audienceType: params.audienceType,
        scope: 'test',
        platformFilter: effectivePlatformFilter,
        globalOutboundPaused: systemConfig.globalOutboundPaused,
        allowedWhilePaused: false,
        blockedReason,
        totalKnownRegisteredUsers: registry.totalKnownRegisteredUsers,
        totalKnownRegistrations: registry.totalKnownRegistrations,
        eligibleUsers: 0,
        eligibleDevices: 0,
        pushEligibleDevices: 0,
        suppressedOptOut: 0,
        suppressedQuietOrCap: 0,
        excludedUsersByReason,
        excludedDevicesByReason,
        diagnosticMode: false,
        zeroSendReason: blockedReason,
        platformBreakdown: { android: 0, web: 0 },
        inboxRecipientUids: [],
        pushTargets: [],
      };
    }

    const isAdminSelf = targetUid === params.adminUid;
    const isAllowlisted = isAdminSelf || (await isUidInTestAllowlist(accessToken, targetUid));
    const scope: 'test' | 'broadcast' = isAllowlisted ? 'test' : 'broadcast';
    const allowedWhilePaused = isAllowlisted;
    const diagnosticMode = isAllowlisted && params.bypassQuietAndCapsForAdminTest !== false;

    const blockedReason =
      systemConfig.globalOutboundPaused && !allowedWhilePaused
        ? 'Global outbound broadcasts are PAUSED. Add this account to the Test Account Allowlist to run audited cross-account tests while broadcasts remain paused.'
        : null;

    const [prefs, statsMap] = await Promise.all([
      getUserNotificationPreferences(accessToken, targetUid),
      listAllUserDeliveryStatsMap(accessToken, 500),
    ]);
    const recentTimestamps = statsMap.get(targetUid) || [];
    const rawActive = registry.activeByUid.get(targetUid) || [];
    const rawInactive = registry.inactiveByUid.get(targetUid) || [];

    for (const inact of rawInactive) {
      addReasonCount(excludedDevicesByReason, classifyInactiveDeviceReason(inact));
    }

    const dedupedActive = deduplicateDevices(rawActive);
    const dedupDropped = rawActive.length - dedupedActive.length;
    if (dedupDropped > 0) {
      addReasonCount(excludedDevicesByReason, 'duplicate_token_deduped', dedupDropped);
    }

    const filtered = dedupedActive.filter((d) =>
      deviceMatchesPlatformFilter(d.platform, effectivePlatformFilter)
    );
    const platformExcluded = dedupedActive.length - filtered.length;
    if (platformExcluded > 0) {
      addReasonCount(excludedDevicesByReason, 'platform_filter_mismatch', platformExcluded);
    }

    // Only allow quiet-hour / cap diagnostic bypass for explicitly allowlisted test accounts (never general users)
    const evalResult = evaluateAntiSpamPolicy({
      prefs: prefs as Partial<UserNotificationPrefsRecord>,
      category: params.category,
      recentNonEssentialPushTimestamps: recentTimestamps,
      nowMs,
      bypassQuietAndCapsForAdminTest: diagnosticMode,
    });

    if (evalResult.suppressionReason) {
      addReasonCount(excludedUsersByReason, evalResult.suppressionReason);
      if (filtered.length > 0) {
        addReasonCount(excludedDevicesByReason, evalResult.suppressionReason, filtered.length);
      }
    } else if (filtered.length === 0) {
      addReasonCount(excludedUsersByReason, 'no_active_registered_device');
    }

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
      totalKnownRegisteredUsers: registry.totalKnownRegisteredUsers,
      totalKnownRegistrations: registry.totalKnownRegistrations,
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
      excludedUsersByReason,
      excludedDevicesByReason,
      diagnosticMode,
      zeroSendReason: buildZeroSendReason({
        pushEligibleDevices: pushTargets.length,
        blockedReason,
        excludedUsersByReason,
        excludedDevicesByReason,
        audienceType: params.audienceType,
        platformFilter: effectivePlatformFilter,
      }),
      platformBreakdown: {
        android: pushTargets.filter((t) => t.device.platform === 'android_native').length,
        web: pushTargets.filter((t) => t.device.platform !== 'android_native').length,
      },
      inboxRecipientUids,
      pushTargets,
    };
  }

  // 5. General broadcast audiences (strictly blocked when globalOutboundPaused === true; never bypass anti-spam)
  // Only scan `users` collection for exam/inactivity segments so global broadcasts & previews stay fast and never time out.
  const needsUserProfiles =
    params.audienceType === 'exam_ssc' ||
    params.audienceType === 'exam_banking' ||
    params.audienceType === 'exam_defence' ||
    params.audienceType === 'exam_dsssb' ||
    params.audienceType === 'inactive_7d';

  const [profilesMap, prefsMap, deliveryStatsMap] = await Promise.all([
    needsUserProfiles
      ? listAllUserProfilesMap(accessToken, 5000)
      : Promise.resolve(new Map<string, ExtractedUserProfile>()),
    listAllUserPreferencesMap(accessToken, 5000),
    listAllUserDeliveryStatsMap(accessToken, 5000),
  ]);

  // Count globally inactive registrations for diagnostics
  for (const reg of allRegsRaw) {
    if (!isValidActiveRegistration(reg)) {
      addReasonCount(excludedDevicesByReason, classifyInactiveDeviceReason(reg));
    }
  }

  // Union of known user UIDs across profiles (when loaded), preferences, and active device registrations
  const candidateUids = new Set<string>();
  for (const uid of profilesMap.keys()) candidateUids.add(uid);
  for (const uid of prefsMap.keys()) candidateUids.add(uid);
  for (const uid of registry.activeByUid.keys()) candidateUids.add(uid);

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
    const rawActive = registry.activeByUid.get(uid) || [];
    const uidDevicesAll = deduplicateDevices(rawActive);
    const dedupDropped = rawActive.length - uidDevicesAll.length;
    if (dedupDropped > 0) {
      addReasonCount(excludedDevicesByReason, 'duplicate_token_deduped', dedupDropped);
    }

    const hasActiveAndroid = uidDevicesAll.some((d) => d.platform === 'android_native');
    const hasActiveWeb = uidDevicesAll.some((d) => d.platform !== 'android_native');

    const matchesSegment = userMatchesAudienceSegment(
      params.audienceType,
      profile,
      hasActiveAndroid,
      hasActiveWeb,
      nowMs
    );
    if (!matchesSegment) {
      addReasonCount(excludedUsersByReason, 'segment_mismatch');
      if (uidDevicesAll.length > 0) {
        addReasonCount(excludedDevicesByReason, 'segment_mismatch', uidDevicesAll.length);
      }
      continue;
    }

    // Platform filter enforcement for platform-specific sends
    const platformMatchingDevices = uidDevicesAll.filter((d) =>
      deviceMatchesPlatformFilter(d.platform, effectivePlatformFilter)
    );
    const platformExcluded = uidDevicesAll.length - platformMatchingDevices.length;
    if (platformExcluded > 0) {
      addReasonCount(excludedDevicesByReason, 'platform_filter_mismatch', platformExcluded);
    }
    if (effectivePlatformFilter !== 'both' && platformMatchingDevices.length === 0) {
      addReasonCount(excludedUsersByReason, 'platform_filter_mismatch');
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
      addReasonCount(excludedUsersByReason, evalResult.suppressionReason);
      if (platformMatchingDevices.length > 0) {
        addReasonCount(
          excludedDevicesByReason,
          evalResult.suppressionReason,
          platformMatchingDevices.length
        );
      }
    } else if (
      evalResult.suppressionReason === 'quiet_hours' ||
      evalResult.suppressionReason === 'daily_cap_reached' ||
      evalResult.suppressionReason === 'weekly_cap_reached' ||
      evalResult.suppressionReason === 'frequency_important_only'
    ) {
      suppressedQuietOrCap += 1;
      addReasonCount(excludedUsersByReason, evalResult.suppressionReason);
      if (platformMatchingDevices.length > 0) {
        addReasonCount(
          excludedDevicesByReason,
          evalResult.suppressionReason,
          platformMatchingDevices.length
        );
      }
    } else if (platformMatchingDevices.length === 0) {
      addReasonCount(excludedUsersByReason, 'no_active_registered_device');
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
    ? 'Global outbound broadcasts are currently PAUSED. Use My Selected Test Device, All My Registered Admin Devices, All Allowlisted Test Accounts, or an allowlisted Specific User for safe testing, or explicitly resume broadcasts when ready.'
    : null;

  return {
    audienceType: params.audienceType,
    scope: 'broadcast',
    platformFilter: effectivePlatformFilter,
    globalOutboundPaused: systemConfig.globalOutboundPaused,
    allowedWhilePaused: false,
    blockedReason,
    totalKnownRegisteredUsers: registry.totalKnownRegisteredUsers,
    totalKnownRegistrations: registry.totalKnownRegistrations,
    eligibleUsers: inboxRecipientUids.length,
    eligibleDevices,
    pushEligibleDevices: pushTargets.length,
    suppressedOptOut,
    suppressedQuietOrCap,
    excludedUsersByReason,
    excludedDevicesByReason,
    diagnosticMode: false,
    zeroSendReason: buildZeroSendReason({
      pushEligibleDevices: pushTargets.length,
      blockedReason,
      excludedUsersByReason,
      excludedDevicesByReason,
      audienceType: params.audienceType,
      platformFilter: effectivePlatformFilter,
    }),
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
    totalKnownRegisteredUsers: plan.totalKnownRegisteredUsers,
    totalKnownRegistrations: plan.totalKnownRegistrations,
    eligibleUsers: plan.eligibleUsers,
    eligibleDevices: plan.eligibleDevices,
    pushEligibleDevices: plan.pushEligibleDevices,
    suppressedOptOut: plan.suppressedOptOut,
    suppressedQuietOrCap: plan.suppressedQuietOrCap,
    excludedUsersByReason: plan.excludedUsersByReason,
    excludedDevicesByReason: plan.excludedDevicesByReason,
    diagnosticMode: plan.diagnosticMode,
    zeroSendReason: plan.zeroSendReason,
    platformBreakdown: plan.platformBreakdown,
  };
}

/**
 * Executes a verified admin notification campaign (test scope or production broadcast):
 * - Enforces globalOutboundPaused fail-closed for general broadcasts
 * - Enforces idempotencyKey deduplication to prevent accidental double-broadcasts
 * - Creates strictly ONE persistent in-app inbox entry per eligible user
 * - Dispatches FCM HTTP v1 pushes to all deduplicated push-eligible devices (awaited before returning)
 * - Deactivates permanently unregistered tokens only on confirmed FCM permanent errors
 * - NEVER consumes normal production anti-spam quotas during audited test sends
 * - Records full sanitized diagnostics, metrics + immutable admin audit log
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
    enableGlobalBroadcasts?: boolean;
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
    let plan = await resolveCampaignAudience(accessToken, {
      adminUid: admin.uid,
      audienceType: audienceSpec.key,
      category: catSpec.key,
      platformFilter,
      targetInstallationId: params.targetInstallationId,
      targetUid: params.targetUid,
      bypassQuietAndCapsForAdminTest: params.bypassQuietAndCapsForAdminTest,
    });

    // 3. Enforce global outbound pause for general production broadcasts.
    // Verified admin can explicitly confirm enabling global broadcasts in 1 send via enableGlobalBroadcasts: true.
    if (plan.globalOutboundPaused && !plan.allowedWhilePaused) {
      if (params.confirmed === true && params.enableGlobalBroadcasts === true) {
        await setGlobalOutboundPaused(accessToken, false, admin.uid, admin.email);
        plan = {
          ...plan,
          globalOutboundPaused: false,
          blockedReason: null,
          zeroSendReason:
            plan.pushTargets.length > 0
              ? null
              : buildZeroSendReason({
                  pushEligibleDevices: plan.pushTargets.length,
                  blockedReason: null,
                  excludedUsersByReason: plan.excludedUsersByReason,
                  excludedDevicesByReason: plan.excludedDevicesByReason,
                  audienceType: plan.audienceType,
                  platformFilter: plan.platformFilter,
                }),
        };
      } else {
        throw new CampaignDispatchError(
          403,
          'GLOBAL_OUTBOUND_PAUSED',
          plan.blockedReason ||
            'Global outbound broadcasts are currently PAUSED. Broadcast blocked for safety.'
        );
      }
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
        plan.zeroSendReason ||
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

    // 5. Dispatch FCM HTTP v1 notifications FIRST to every deduplicated push-eligible device
    // (Awaited fully before serverless function returns so every push goes out immediately without waiting on inbox loops)
    let fcmAccepted = 0;
    let fcmRejected = 0;
    let invalidRegistrations = 0;
    const sampleErrors: NonNullable<NotificationCampaignRecord['sampleErrors']> = [];
    const deviceDispatches: CampaignDeviceDispatchSummary[] = [];
    const uidsWithAcceptedPush = new Map<string, number[]>();

    await runInBatches(plan.pushTargets, 20, async (target) => {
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
          runMinimalIsolationProbe: true,
          allowSafePayloadFallback: true,
        }
      );

      if (deviceDispatches.length < 25) {
        deviceDispatches.push({
          deviceLabel: target.device.deviceLabel || target.device.platform,
          platform: target.device.platform,
          tokenFingerprint: target.device.tokenFingerprint,
          status: fcmResult.fcmAccepted ? 'fcm_accepted' : 'fcm_rejected',
          httpStatus: fcmResult.httpStatus,
          classification: fcmResult.classification,
          fcmStatus: fcmResult.fcmStatus,
          fcmErrorCode: fcmResult.fcmErrorCode,
          fieldViolations: fcmResult.fieldViolations?.slice(0, 5) || [],
          isolationDiagnosis: fcmResult.isolationDiagnostic?.diagnosis || null,
          minimalTokenValid: fcmResult.isolationDiagnostic
            ? fcmResult.isolationDiagnostic.minimalAccepted
            : null,
          fallbackPayloadUsed: fcmResult.fallbackPayloadUsed || null,
          errorMessage: fcmResult.fcmAccepted ? null : (fcmResult.errorMessage || 'FCM rejected message'),
        });
      }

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
            fcmStatus: fcmResult.fcmStatus,
            fcmErrorCode: fcmResult.fcmErrorCode,
            fieldViolations: fcmResult.fieldViolations?.slice(0, 5) || [],
            isolationDiagnosis: fcmResult.isolationDiagnostic?.diagnosis || null,
            minimalTokenValid: fcmResult.isolationDiagnostic
              ? fcmResult.isolationDiagnostic.minimalAccepted
              : null,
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

    // 6. Create strictly ONE authoritative in-app inbox entry per eligible user via fast batched :commit
    let inboxEntriesCreated = 0;
    try {
      inboxEntriesCreated = await batchUpsertUserInboxEntries(
        accessToken,
        plan.inboxRecipientUids,
        {
          campaignId,
          title,
          body,
          category: catSpec.key,
          destination: destSpec.key,
          destinationPath: destSpec.path,
          source: plan.scope === 'test' ? 'test_campaign' : 'campaign',
          createdAt: now,
        }
      );
    } catch {
      inboxEntriesCreated = 0;
    }

    // 7. Record anti-spam frequency ledger ONLY for normal production broadcasts (non-essential categories).
    // Audited test/diagnostic sends MUST NOT consume normal educational campaign quotas.
    if (plan.scope === 'broadcast' && !catSpec.isEssential && uidsWithAcceptedPush.size > 0) {
      const acceptedEntries = Array.from(uidsWithAcceptedPush.entries()).map(
        ([uid, existingTimestamps]) => ({ uid, existingTimestamps })
      );
      await batchRecordUserNonEssentialPushes(accessToken, acceptedEntries, now).catch(() => {});
    }

    // Compute final zero-send explanation if 0 pushes were accepted by FCM
    let finalZeroSendReason: string | null = null;
    if (fcmAccepted === 0) {
      if (plan.pushTargets.length === 0) {
        finalZeroSendReason =
          plan.zeroSendReason ||
          '0 push-eligible devices were matched after applying targeting, platform filters, and user preferences.';
      } else {
        const firstErr = sampleErrors[0];
        const diagNote = firstErr?.isolationDiagnosis
          ? ` Diagnosis: ${firstErr.isolationDiagnosis}`
          : '';
        finalZeroSendReason = firstErr
          ? `All ${fcmRejected} FCM push attempt(s) were rejected by Google FCM (first error: HTTP ${firstErr.httpStatus} ${firstErr.classification} — ${firstErr.errorMessage}).${diagNote}`
          : `All ${fcmRejected} FCM push attempt(s) were rejected by Google FCM.`;
      }
    }

    const diagnostics: CampaignDiagnostics = {
      totalKnownRegisteredUsers: plan.totalKnownRegisteredUsers,
      totalKnownRegistrations: plan.totalKnownRegistrations,
      fcmAttempted: plan.pushTargets.length,
      platformBreakdown: plan.platformBreakdown,
      excludedUsersByReason: plan.excludedUsersByReason,
      excludedDevicesByReason: plan.excludedDevicesByReason,
      diagnosticMode: plan.diagnosticMode,
      zeroSendReason: finalZeroSendReason,
      deviceDispatches,
    };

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
      diagnostics,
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
      detail: `${catSpec.label} -> ${destSpec.label} (${plan.platformFilter})${finalZeroSendReason ? ` | 0-push: ${finalZeroSendReason.slice(0, 120)}` : ''}`,
    }).catch(() => {});

    const deliveryNote =
      fcmAccepted > 0
        ? `FCM HTTP v1 accepted ${fcmAccepted}/${plan.pushEligibleDevices} device request(s) and created ${inboxEntriesCreated} in-app inbox item(s). Note: FCM acceptance confirms Google queued the message, NOT confirmed physical display on the device — verify on target devices and inspect Open Events.`
        : `WARNING — 0 push notifications were accepted by FCM (${plan.pushTargets.length} attempted, ${fcmRejected} rejected; ${inboxEntriesCreated} in-app inbox item(s) created). ${finalZeroSendReason || ''}`;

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
