import crypto from 'crypto';
import {
  ALLOWED_PLATFORMS,
  ANDROID_APPLICATION_ID,
  ANDROID_NOTIFICATION_CHANNELS,
  AUDIENCE_SPECS,
  NOTIFICATION_CATEGORIES,
  NOTIFICATION_TEMPLATES,
  VALIDATED_DESTINATIONS,
  resolveAudienceSpec,
  resolveCampaignCategory,
  resolveValidatedDestination,
} from './constants.js';
import { requireAuthenticatedUser, requireVerifiedAdmin } from './auth.js';
import { getGoogleAuthConfigSummary, getNotificationsGoogleAccessToken } from './googleAuth.js';
import { sendFcmV1Message } from './fcmClient.js';
import {
  CampaignDispatchError,
  executeCampaignDispatch,
  normalizePlatformFilter,
  resolveCampaignAudience,
  toPublicAudiencePreview,
} from './campaigns.js';
import {
  DeviceOwnershipError,
  FirestoreRequestError,
  PreferencesValidationError,
  deactivateRegistrationByServer,
  deleteInboxEntry,
  getGlobalSystemConfig,
  getNotificationCampaign,
  getOwnedActiveDeviceForTestSend,
  getRegistryDiagnosticsSummary,
  getUserNotificationPreferences,
  incrementCampaignOpenCount,
  listNotificationCampaigns,
  listRecentAdminOpenEvents,
  listRecentAdminTestSends,
  listTestAllowlist,
  listUserActiveDevices,
  listUserDevicesAll,
  listUserInbox,
  lookupUserProfiles,
  markAllInboxRead,
  markInboxEntryRead,
  recordAdminTestSendLog,
  recordCampaignAuditLog,
  recordNotificationOpenEvent,
  removeTestAllowlistAccount,
  saveNotificationCampaign,
  saveUserNotificationPreferences,
  setDeviceEnabledByOwner,
  setGlobalOutboundPaused,
  unregisterDeviceRegistration,
  upsertDeviceRegistration,
  upsertTestAllowlistAccount,
  type NotificationCampaignRecord,
} from './store.js';

// Lightweight sliding-window rate limiter per UID+bucket
const rateBuckets = new Map<string, number[]>();
// Short-window idempotency cache to prevent accidental double-click duplicate test sends
const recentTestRequestCache = new Map<string, { expiresAt: number; response: Record<string, any> }>();

function checkRateLimit(key: string, maxRequests: number, windowMs: number): boolean {
  const now = Date.now();
  const prev = (rateBuckets.get(key) || []).filter((ts) => now - ts < windowMs);
  if (prev.length >= maxRequests) {
    rateBuckets.set(key, prev);
    return false;
  }
  prev.push(now);
  rateBuckets.set(key, prev);
  return true;
}

const ALLOWED_NOTIFICATION_ORIGINS = new Set([
  'https://www.vocabclash.in',
  'https://vocabclash.in',
  'https://localhost',
  'capacitor://localhost',
  'http://localhost',
  'http://localhost:3000',
]);

/**
 * Applies strict origin-allowlisted CORS headers required by the native Capacitor Android WebView
 * (origin `https://localhost`) and production web origins. Never uses wildcard `*` on auth routes.
 * Returns `true` when an OPTIONS preflight request has been answered and the handler should exit.
 */
export function applyNotificationCors(req: any, res: any): boolean {
  const rawOrigin =
    typeof req?.headers?.origin === 'string'
      ? req.headers.origin.trim()
      : typeof req?.headers?.Origin === 'string'
      ? req.headers.Origin.trim()
      : '';

  res.setHeader('Vary', 'Origin');
  if (rawOrigin && ALLOWED_NOTIFICATION_ORIGINS.has(rawOrigin)) {
    res.setHeader('Access-Control-Allow-Origin', rawOrigin);
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, PATCH, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Authorization, Content-Type');
    res.setHeader('Access-Control-Max-Age', '86400');
  }

  if (req?.method === 'OPTIONS') {
    res.setHeader('Cache-Control', 'no-store');
    res.status(204).end();
    return true;
  }
  return false;
}

function sendJson(res: any, status: number, body: Record<string, any>) {
  res.setHeader('Cache-Control', 'no-store');
  return res.status(status).json(body);
}

function parseRequestBody(req: any): Record<string, any> {
  if (!req || req.body == null) return {};
  if (typeof req.body === 'string') {
    try {
      const parsed = JSON.parse(req.body);
      return parsed && typeof parsed === 'object' ? parsed : {};
    } catch {
      return {};
    }
  }
  return typeof req.body === 'object' ? req.body : {};
}

function sanitizeDiagnosticText(raw: unknown): string {
  if (typeof raw !== 'string') return 'unexpected_error';
  return raw
    .replace(/Bearer\s+[A-Za-z0-9._~+/-]+=*/gi, 'Bearer [REDACTED]')
    .replace(/ya29\.[A-Za-z0-9._-]+/g, '[REDACTED_TOKEN]')
    .replace(/eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+/g, '[REDACTED_JWT]')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 240);
}

function buildSanitizedFirestoreFailurePayload(
  fallbackMessage: string,
  err: any
): Record<string, any> {
  if (err instanceof FirestoreRequestError) {
    const permissionHint =
      err.upstreamStatus === 403 || err.firestoreStatus === 'PERMISSION_DENIED'
        ? ' Verify roles/datastore.user and its named Firestore database IAM condition for the notification service account.'
        : '';
    return {
      success: false,
      error: `${fallbackMessage}: ${sanitizeDiagnosticText(err.message)}${permissionHint}`,
      stage: err.stage,
      code: err.firestoreStatus || `HTTP_${err.upstreamStatus}`,
      upstreamStatus: err.upstreamStatus,
    };
  }
  return {
    success: false,
    error: `${fallbackMessage} (${sanitizeDiagnosticText(err?.message || 'unexpected_error')}).`,
    stage: 'server_handler',
  };
}

function sanitizeId(raw: unknown, maxLen = 128): string {
  if (typeof raw !== 'string') return '';
  return raw.trim().replace(/[^a-zA-Z0-9._:-]/g, '').slice(0, maxLen);
}

function sanitizeShortText(raw: unknown, maxLen: number): string {
  if (typeof raw !== 'string') return '';
  return raw.trim().slice(0, maxLen);
}

export async function handleRegisterDevice(req: any, res: any) {
  if (applyNotificationCors(req, res)) return;
  if (req.method !== 'POST') {
    return sendJson(res, 405, { success: false, error: 'Method Not Allowed' });
  }

  let caller;
  try {
    caller = await requireAuthenticatedUser(req);
  } catch (err: any) {
    return sendJson(res, err?.statusCode || 401, { success: false, error: err?.message || 'Unauthorized' });
  }

  if (!checkRateLimit(`reg:${caller.uid}`, 20, 60_000)) {
    return sendJson(res, 429, { success: false, error: 'Too many registration requests. Try again shortly.' });
  }

  const body = parseRequestBody(req);
  const installationId = sanitizeId(body.installationId, 96);
  const platform = sanitizeShortText(body.platform, 32);
  const token = typeof body.token === 'string' ? body.token.trim() : '';
  const deviceLabel = sanitizeShortText(body.deviceLabel, 80) || platform;
  const permissionStatus = sanitizeShortText(body.permissionStatus, 32) || 'granted';
  const appVersion = sanitizeShortText(body.appVersion, 32) || 'unknown';
  const timezone = sanitizeShortText(body.timezone, 64) || 'Asia/Kolkata';

  if (!installationId || installationId.length < 8) {
    return sendJson(res, 400, { success: false, error: 'Valid installationId (8-96 chars) is required.' });
  }
  if (!ALLOWED_PLATFORMS.has(platform)) {
    return sendJson(res, 400, { success: false, error: 'Unsupported notification platform.' });
  }
  if (token.length < 20 || token.length > 512) {
    return sendJson(res, 400, { success: false, error: 'Invalid FCM registration token length.' });
  }

  const googleAuth = await getNotificationsGoogleAccessToken(req);
  if (!googleAuth.accessToken) {
    const authDetail = sanitizeDiagnosticText(
      googleAuth.error || 'Notification backend WIF credentials unavailable'
    );
    console.error('[Notifications] Device registration auth failed:', {
      stage: googleAuth.stage,
      authMode: googleAuth.authMode,
      upstreamStatus: googleAuth.upstreamStatus,
      upstreamCode: googleAuth.upstreamCode,
      error: authDetail,
    });
    return sendJson(res, 503, {
      success: false,
      error: `Notification backend auth failed (${googleAuth.stage || 'google_auth'}): ${authDetail}`,
      stage: googleAuth.stage || 'google_auth',
      code: googleAuth.upstreamCode || (googleAuth.upstreamStatus ? `HTTP_${googleAuth.upstreamStatus}` : 'AUTH_UNAVAILABLE'),
      upstreamStatus: googleAuth.upstreamStatus || null,
      authMode: googleAuth.authMode,
    });
  }

  try {
    const registration = await upsertDeviceRegistration(googleAuth.accessToken, {
      installationId,
      uid: caller.uid,
      platform,
      token,
      deviceLabel,
      permissionStatus,
      appVersion,
      timezone,
      autoSync: body.autoSync === true,
    });

    return sendJson(res, 200, {
      success: true,
      registration,
    });
  } catch (err: any) {
    if (err instanceof DeviceOwnershipError || err?.statusCode === 403) {
      return sendJson(res, 403, { success: false, error: err?.message || 'Forbidden: Device ownership mismatch.' });
    }
    const diagnostic = buildSanitizedFirestoreFailurePayload(
      'Failed to persist device registration',
      err
    );
    console.error('[Notifications] Device registration failed:', diagnostic);
    return sendJson(res, 500, diagnostic);
  }
}

export async function handleUnregisterDevice(req: any, res: any) {
  if (applyNotificationCors(req, res)) return;
  if (req.method !== 'POST') {
    return sendJson(res, 405, { success: false, error: 'Method Not Allowed' });
  }

  let caller;
  try {
    caller = await requireAuthenticatedUser(req);
  } catch (err: any) {
    return sendJson(res, err?.statusCode || 401, { success: false, error: err?.message || 'Unauthorized' });
  }

  const body = parseRequestBody(req);
  const installationId = sanitizeId(body.installationId, 96);
  const reason = sanitizeShortText(body.reason, 48) || 'user_logout';
  if (!installationId) {
    return sendJson(res, 400, { success: false, error: 'installationId is required.' });
  }

  const googleAuth = await getNotificationsGoogleAccessToken(req);
  if (!googleAuth.accessToken) {
    return sendJson(res, 200, {
      success: true,
      unregistered: false,
      note: 'Backend credentials not configured; local device state cleared.',
    });
  }

  try {
    const unregistered = await unregisterDeviceRegistration(
      googleAuth.accessToken,
      installationId,
      caller.uid,
      reason
    );
    return sendJson(res, 200, { success: true, unregistered });
  } catch (err: any) {
    if (err instanceof DeviceOwnershipError || err?.statusCode === 403) {
      return sendJson(res, 403, { success: false, error: err?.message || 'Forbidden: Device ownership mismatch.' });
    }
    const diagnostic = buildSanitizedFirestoreFailurePayload('Failed to unregister device', err);
    console.error('[Notifications] Unregister failed:', diagnostic);
    return sendJson(res, 500, diagnostic);
  }
}

export async function handlePreferences(req: any, res: any) {
  if (applyNotificationCors(req, res)) return;
  if (req.method !== 'GET' && req.method !== 'PUT') {
    return sendJson(res, 405, { success: false, error: 'Method Not Allowed' });
  }

  let caller;
  try {
    caller = await requireAuthenticatedUser(req);
  } catch (err: any) {
    return sendJson(res, err?.statusCode || 401, { success: false, error: err?.message || 'Unauthorized' });
  }

  const googleAuth = await getNotificationsGoogleAccessToken(req);
  if (!googleAuth.accessToken) {
    return sendJson(res, 503, {
      success: false,
      error: `Notification preference store auth failed (${googleAuth.stage || 'google_auth'}): ${sanitizeDiagnosticText(googleAuth.error || 'missing WIF credentials')}`,
      stage: googleAuth.stage || 'google_auth',
      upstreamStatus: googleAuth.upstreamStatus || null,
    });
  }

  try {
    if (req.method === 'GET') {
      const preferences = await getUserNotificationPreferences(googleAuth.accessToken, caller.uid);
      return sendJson(res, 200, { success: true, preferences });
    }

    const updated = await saveUserNotificationPreferences(
      googleAuth.accessToken,
      caller.uid,
      parseRequestBody(req)
    );
    return sendJson(res, 200, { success: true, preferences: updated });
  } catch (err: any) {
    if (err instanceof PreferencesValidationError || err?.statusCode === 400) {
      return sendJson(res, 400, { success: false, error: err?.message || 'Invalid notification preferences payload.' });
    }
    const diagnostic = buildSanitizedFirestoreFailurePayload(
      'Failed to access notification preferences',
      err
    );
    console.error('[Notifications] Preferences error:', diagnostic);
    return sendJson(res, 500, diagnostic);
  }
}

export async function handleRecordOpenEvent(req: any, res: any) {
  if (applyNotificationCors(req, res)) return;
  if (req.method !== 'POST') {
    return sendJson(res, 405, { success: false, error: 'Method Not Allowed' });
  }

  let caller;
  try {
    caller = await requireAuthenticatedUser(req);
  } catch (err: any) {
    return sendJson(res, err?.statusCode || 401, { success: false, error: err?.message || 'Unauthorized' });
  }

  if (!checkRateLimit(`open:${caller.uid}`, 30, 60_000)) {
    return sendJson(res, 429, { success: false, error: 'Rate limit exceeded.' });
  }

  const body = parseRequestBody(req);
  const notificationId = sanitizeId(body.notificationId, 120);
  const testSendId = sanitizeId(body.testSendId, 120) || null;
  const installationId = sanitizeId(body.installationId, 96) || null;
  const platform = sanitizeShortText(body.platform, 32) || 'unknown';
  const destination = sanitizeShortText(body.destination, 48) || 'arena';
  const launchMode = sanitizeShortText(body.launchMode, 32) || 'unknown';

  if (!notificationId) {
    return sendJson(res, 400, { success: false, error: 'notificationId is required.' });
  }

  const googleAuth = await getNotificationsGoogleAccessToken(req);
  if (!googleAuth.accessToken) {
    return sendJson(res, 202, {
      success: true,
      persisted: false,
      note: 'Open event accepted (backend storage not configured yet).',
    });
  }

  try {
    const eventId = await recordNotificationOpenEvent(googleAuth.accessToken, {
      notificationId,
      testSendId,
      uid: caller.uid,
      installationId,
      platform,
      destination,
      launchMode,
    });
    const campaignIdToCredit = notificationId.startsWith('camp_')
      ? notificationId
      : testSendId && testSendId.startsWith('camp_')
      ? testSendId
      : null;
    if (campaignIdToCredit) {
      await incrementCampaignOpenCount(googleAuth.accessToken, campaignIdToCredit).catch(() => {});
    }
    return sendJson(res, 200, { success: true, persisted: true, eventId });
  } catch (err: any) {
    const diagnostic = buildSanitizedFirestoreFailurePayload('Failed to record open event', err);
    console.error('[Notifications] Open event record error:', diagnostic);
    return sendJson(res, 500, diagnostic);
  }
}

export async function handleAdminGetStatus(req: any, res: any) {
  if (applyNotificationCors(req, res)) return;
  if (req.method !== 'GET') {
    return sendJson(res, 405, { success: false, error: 'Method Not Allowed' });
  }

  let admin;
  try {
    admin = await requireVerifiedAdmin(req);
  } catch (err: any) {
    return sendJson(res, err?.statusCode || 403, { success: false, error: err?.message || 'Forbidden' });
  }

  const googleAuth = await getNotificationsGoogleAccessToken(req);
  const authSummary = getGoogleAuthConfigSummary();
  const systemConfig = await getGlobalSystemConfig(googleAuth.accessToken);

  let myDevices: any[] = [];
  let recentTestSends: any[] = [];
  let recentOpenEvents: any[] = [];

  if (googleAuth.accessToken) {
    try {
      [myDevices, recentTestSends, recentOpenEvents] = await Promise.all([
        listUserActiveDevices(googleAuth.accessToken, admin.uid),
        listRecentAdminTestSends(googleAuth.accessToken, admin.uid),
        listRecentAdminOpenEvents(googleAuth.accessToken, admin.uid),
      ]);
    } catch (err: any) {
      console.error('[Notifications Admin] Status fetch warning:', err?.message || 'unknown_error');
    }
  }

  const androidDeviceCount = myDevices.filter((d) => d.platform === 'android_native').length;
  const webDeviceCount = myDevices.filter((d) => d.platform !== 'android_native').length;

  return sendJson(res, 200, {
    success: true,
    adminEmail: admin.email,
    globalOutboundPaused: systemConfig.globalOutboundPaused,
    systemConfigSource: systemConfig.source,
    phase: 'phase_b_campaigns',
    backend: {
      fcmReady: Boolean(googleAuth.accessToken),
      authMode: googleAuth.authMode,
      serviceAccountEmail: googleAuth.serviceAccountEmail,
      dedicatedServiceAccountConfigured: authSummary.dedicatedServiceAccountConfigured,
      stage: googleAuth.stage || (googleAuth.accessToken ? 'ok' : 'google_auth'),
      upstreamStatus: googleAuth.upstreamStatus || null,
      error: googleAuth.accessToken ? null : (googleAuth.error || null),
    },
    android: {
      applicationId: ANDROID_APPLICATION_ID,
      registeredAdminTestDevices: androidDeviceCount,
      channels: Object.values(ANDROID_NOTIFICATION_CHANNELS),
    },
    web: {
      registeredAdminTestDevices: webDeviceCount,
    },
    destinations: Object.values(VALIDATED_DESTINATIONS),
    myTestDevices: myDevices,
    recentTestSends,
    recentOpenEvents,
  });
}

export async function handleAdminTestSend(req: any, res: any) {
  if (applyNotificationCors(req, res)) return;
  if (req.method !== 'POST') {
    return sendJson(res, 405, { success: false, error: 'Method Not Allowed' });
  }

  let admin;
  try {
    admin = await requireVerifiedAdmin(req);
  } catch (err: any) {
    return sendJson(res, err?.statusCode || 403, { success: false, error: err?.message || 'Forbidden' });
  }

  if (!checkRateLimit(`admin-test:${admin.uid}`, 12, 60_000)) {
    return sendJson(res, 429, { success: false, error: 'Test-send rate limit reached (max 12/min).' });
  }

  const reqBody = parseRequestBody(req);

  // Strictly forbid broadcast / multi-user fields in Phase A test-send
  if (reqBody.broadcast === true || reqBody.targetSegment || reqBody.targetUid) {
    return sendJson(res, 403, {
      success: false,
      error: 'Forbidden: Phase A test-send only allows targeting one of your own registered test devices.',
    });
  }

  const targetInstallationId = sanitizeId(reqBody.targetInstallationId, 96);
  const clientRequestId = sanitizeId(reqBody.clientRequestId, 96);
  const title = sanitizeShortText(reqBody.title, 100);
  const body = sanitizeShortText(reqBody.body, 300);
  const destinationSpec = resolveValidatedDestination(reqBody.destination);
  const payloadMode = reqBody.payloadMode === 'minimal' ? 'minimal' : 'full';
  const validateOnly = reqBody.validateOnly === true;

  if (clientRequestId && !validateOnly) {
    const cacheKey = `${admin.uid}:${clientRequestId}`;
    const cached = recentTestRequestCache.get(cacheKey);
    if (cached && cached.expiresAt > Date.now()) {
      return sendJson(res, 200, {
        ...cached.response,
        deduplicated: true,
      });
    }
  }

  if (!targetInstallationId) {
    return sendJson(res, 400, { success: false, error: 'Select one of your registered test devices first.' });
  }
  if (!title || !body) {
    return sendJson(res, 400, { success: false, error: 'Title (1-100 chars) and message body (1-300 chars) are required.' });
  }
  if (!destinationSpec) {
    return sendJson(res, 400, { success: false, error: 'Invalid or unallowlisted notification destination.' });
  }

  const googleAuth = await getNotificationsGoogleAccessToken(req);
  if (!googleAuth.accessToken) {
    return sendJson(res, 503, {
      success: false,
      error: `FCM backend authentication is not configured yet (${googleAuth.error || 'missing WIF credentials'}).`,
      authMode: googleAuth.authMode,
    });
  }

  const systemConfig = await getGlobalSystemConfig(googleAuth.accessToken);

  // HARD SECURITY INVARIANT: Verify target installation is active AND belongs exclusively to admin.uid
  const ownedDevice = await getOwnedActiveDeviceForTestSend(
    googleAuth.accessToken,
    targetInstallationId,
    admin.uid
  );

  if (!ownedDevice) {
    return sendJson(res, 403, {
      success: false,
      error:
        'Forbidden or not found: Target device must be an active installation registered to your own verified administrator account.',
    });
  }

  const testSendId = `test_${Date.now()}_${crypto.randomBytes(4).toString('hex')}`;
  const fcmResult = await sendFcmV1Message(
    googleAuth.accessToken,
    {
      token: ownedDevice.token,
      platform: ownedDevice.platform,
      title,
      body,
      channelId: destinationSpec.defaultChannel,
      notificationId: testSendId,
      testSendId,
      destinationKey: destinationSpec.key,
      destinationPath: destinationSpec.path,
      category: destinationSpec.defaultChannel,
    },
    {
      payloadMode,
      validateOnly,
      runMinimalIsolationProbe: payloadMode === 'full' && !validateOnly,
    }
  );

  if (!fcmResult.fcmAccepted) {
    console.error('[Notifications Admin] FCM HTTP v1 rejected test-send:', {
      testSendId,
      targetPlatform: ownedDevice.platform,
      targetTokenFingerprint: ownedDevice.tokenFingerprint,
      payloadMode: fcmResult.payloadMode,
      validateOnly: fcmResult.validateOnly,
      httpStatus: fcmResult.httpStatus,
      fcmStatus: fcmResult.fcmStatus,
      fcmErrorCode: fcmResult.fcmErrorCode,
      classification: fcmResult.classification,
      fieldViolations: fcmResult.fieldViolations,
      sanitizedDetails: fcmResult.sanitizedDetails,
      isolationDiagnostic: fcmResult.isolationDiagnostic
        ? {
            minimalAccepted: fcmResult.isolationDiagnostic.minimalAccepted,
            httpStatus: fcmResult.isolationDiagnostic.httpStatus,
            fcmStatus: fcmResult.isolationDiagnostic.fcmStatus,
            fcmErrorCode: fcmResult.isolationDiagnostic.fcmErrorCode,
            fieldViolations: fcmResult.isolationDiagnostic.fieldViolations,
          }
        : null,
    });
  }

  // Deactivate token ONLY when FCM confirms UNREGISTERED / invalid registration token (never on payload errors or validate_only)
  if (fcmResult.shouldDeactivateToken && !validateOnly) {
    await deactivateRegistrationByServer(
      googleAuth.accessToken,
      ownedDevice.installationId,
      fcmResult.classification
    ).catch(() => {});
  }

  // Always audit test-send in notification_logs + notification_audit_logs (no raw token stored!)
  await recordAdminTestSendLog(googleAuth.accessToken, {
    testSendId,
    adminUid: admin.uid,
    adminEmail: admin.email || 'admin',
    targetInstallationId: ownedDevice.installationId,
    targetPlatform: ownedDevice.platform,
    targetTokenFingerprint: ownedDevice.tokenFingerprint,
    title,
    body,
    destinationKey: destinationSpec.key,
    channelId: destinationSpec.defaultChannel,
    fcmAccepted: fcmResult.fcmAccepted,
    fcmMessageId: fcmResult.fcmMessageId,
    httpStatus: fcmResult.httpStatus,
    classification: fcmResult.classification,
    fcmStatus: fcmResult.fcmStatus,
    fcmErrorCode: fcmResult.fcmErrorCode,
    errorMessage: fcmResult.errorMessage,
    fieldViolations: fcmResult.fieldViolations,
    payloadMode: fcmResult.payloadMode,
    validateOnly: fcmResult.validateOnly,
    isolationDiagnosis: fcmResult.isolationDiagnostic?.diagnosis || null,
    attempts: fcmResult.attempts,
    globalOutboundPausedAtSend: systemConfig.globalOutboundPaused,
  }).catch((err) => {
    console.error('[Notifications Admin] Audit log write warning:', err?.message || 'unknown_error');
  });

  const responsePayload = {
    success: fcmResult.fcmAccepted,
    testSendId,
    globalOutboundPaused: systemConfig.globalOutboundPaused,
    targetDevice: {
      installationId: ownedDevice.installationId,
      platform: ownedDevice.platform,
      deviceLabel: ownedDevice.deviceLabel,
      tokenFingerprint: ownedDevice.tokenFingerprint,
    },
    destination: destinationSpec,
    payloadMode: fcmResult.payloadMode,
    validateOnly: fcmResult.validateOnly,
    fcmAccepted: fcmResult.fcmAccepted,
    fcmMessageId: fcmResult.fcmMessageId,
    httpStatus: fcmResult.httpStatus,
    fcmStatus: fcmResult.fcmStatus,
    classification: fcmResult.classification,
    fcmErrorCode: fcmResult.fcmErrorCode,
    error: fcmResult.errorMessage,
    fieldViolations: fcmResult.fieldViolations,
    sanitizedDetails: fcmResult.sanitizedDetails,
    isolationDiagnostic: fcmResult.isolationDiagnostic,
    tokenDeactivated: fcmResult.shouldDeactivateToken && !validateOnly,
    attempts: fcmResult.attempts,
    deliveryNote: fcmResult.deliveryNote,
  };

  if (clientRequestId && fcmResult.fcmAccepted && !validateOnly) {
    recentTestRequestCache.set(`${admin.uid}:${clientRequestId}`, {
      expiresAt: Date.now() + 15_000,
      response: responsePayload,
    });
  }

  return sendJson(res, fcmResult.fcmAccepted ? 200 : 502, responsePayload);
}

// ============================================================================
// Phase B Handlers: Persistent User Inbox, Per-Device Controls & Admin Studio
// ============================================================================

export async function handleUserInbox(req: any, res: any) {
  if (applyNotificationCors(req, res)) return;
  if (req.method !== 'GET' && req.method !== 'POST') {
    return sendJson(res, 405, { success: false, error: 'Method Not Allowed' });
  }

  let caller;
  try {
    caller = await requireAuthenticatedUser(req);
  } catch (err: any) {
    return sendJson(res, err?.statusCode || 401, {
      success: false,
      error: err?.message || 'Unauthorized',
    });
  }

  if (!checkRateLimit(`inbox:${caller.uid}`, 60, 60_000)) {
    return sendJson(res, 429, { success: false, error: 'Rate limit exceeded.' });
  }

  const googleAuth = await getNotificationsGoogleAccessToken(req);
  if (!googleAuth.accessToken) {
    return sendJson(res, 503, {
      success: false,
      error: `Notification inbox auth unavailable (${googleAuth.stage || 'google_auth'}).`,
    });
  }

  try {
    if (req.method === 'GET') {
      const limitRaw = Number(req.query?.limit);
      const limit = Number.isFinite(limitRaw) && limitRaw > 0 ? Math.min(limitRaw, 50) : 20;
      const cursorRaw = Number(req.query?.cursor);
      const cursor = Number.isFinite(cursorRaw) && cursorRaw > 0 ? cursorRaw : undefined;

      const data = await listUserInbox(googleAuth.accessToken, caller.uid, limit, cursor);
      return sendJson(res, 200, {
        success: true,
        items: data.items,
        unreadCount: data.unreadCount,
        hasMore: data.hasMore,
        nextCursor: data.nextCursor,
      });
    }

    const body = parseRequestBody(req);
    const action = sanitizeShortText(body.action, 32);

    if (action === 'mark_read') {
      const inboxId = sanitizeId(body.inboxId, 180);
      if (!inboxId) {
        return sendJson(res, 400, { success: false, error: 'inboxId is required.' });
      }
      const updated = await markInboxEntryRead(googleAuth.accessToken, caller.uid, inboxId);
      return sendJson(res, 200, { success: true, updated });
    }

    if (action === 'mark_all_read') {
      const updatedCount = await markAllInboxRead(googleAuth.accessToken, caller.uid);
      return sendJson(res, 200, { success: true, updatedCount });
    }

    if (action === 'delete') {
      const inboxId = sanitizeId(body.inboxId, 180);
      if (!inboxId) {
        return sendJson(res, 400, { success: false, error: 'inboxId is required.' });
      }
      const deleted = await deleteInboxEntry(googleAuth.accessToken, caller.uid, inboxId);
      return sendJson(res, 200, { success: true, deleted });
    }

    return sendJson(res, 400, {
      success: false,
      error: 'Unsupported inbox action. Use mark_read, mark_all_read, or delete.',
    });
  } catch (err: any) {
    if (err instanceof DeviceOwnershipError || err?.statusCode === 403) {
      return sendJson(res, 403, { success: false, error: err?.message || 'Forbidden' });
    }
    const diagnostic = buildSanitizedFirestoreFailurePayload('Failed to access notification inbox', err);
    console.error('[Notifications] Inbox error:', diagnostic);
    return sendJson(res, 500, diagnostic);
  }
}

export async function handleUserDevices(req: any, res: any) {
  if (applyNotificationCors(req, res)) return;
  if (req.method !== 'GET' && req.method !== 'PATCH') {
    return sendJson(res, 405, { success: false, error: 'Method Not Allowed' });
  }

  let caller;
  try {
    caller = await requireAuthenticatedUser(req);
  } catch (err: any) {
    return sendJson(res, err?.statusCode || 401, {
      success: false,
      error: err?.message || 'Unauthorized',
    });
  }

  if (!checkRateLimit(`devices:${caller.uid}`, 40, 60_000)) {
    return sendJson(res, 429, { success: false, error: 'Rate limit exceeded.' });
  }

  const googleAuth = await getNotificationsGoogleAccessToken(req);
  if (!googleAuth.accessToken) {
    return sendJson(res, 503, {
      success: false,
      error: `Device registry auth unavailable (${googleAuth.stage || 'google_auth'}).`,
    });
  }

  try {
    if (req.method === 'GET') {
      const devices = await listUserDevicesAll(googleAuth.accessToken, caller.uid);
      return sendJson(res, 200, { success: true, devices });
    }

    const body = parseRequestBody(req);
    const installationId = sanitizeId(body.installationId, 96);
    if (!installationId) {
      return sendJson(res, 400, { success: false, error: 'installationId is required.' });
    }
    if (typeof body.enabled !== 'boolean') {
      return sendJson(res, 400, { success: false, error: 'enabled boolean is required.' });
    }

    const updated = await setDeviceEnabledByOwner(
      googleAuth.accessToken,
      installationId,
      caller.uid,
      body.enabled
    );
    if (!updated) {
      return sendJson(res, 404, { success: false, error: 'Device registration not found.' });
    }
    return sendJson(res, 200, { success: true, device: updated });
  } catch (err: any) {
    if (err instanceof DeviceOwnershipError || err?.statusCode === 403) {
      return sendJson(res, 403, { success: false, error: err?.message || 'Forbidden' });
    }
    const diagnostic = buildSanitizedFirestoreFailurePayload('Failed to manage user devices', err);
    console.error('[Notifications] User devices error:', diagnostic);
    return sendJson(res, 500, diagnostic);
  }
}

export async function handleAdminCampaigns(req: any, res: any) {
  if (applyNotificationCors(req, res)) return;
  if (req.method !== 'GET' && req.method !== 'POST') {
    return sendJson(res, 405, { success: false, error: 'Method Not Allowed' });
  }

  // HARD SECURITY INVARIANT: Strictly verified admin only — normal users always get 403
  let admin;
  try {
    admin = await requireVerifiedAdmin(req);
  } catch (err: any) {
    return sendJson(res, err?.statusCode || 403, {
      success: false,
      error: err?.message || 'Forbidden: Verified administrator privileges required.',
    });
  }

  if (!checkRateLimit(`admin-camp:${admin.uid}`, 45, 60_000)) {
    return sendJson(res, 429, { success: false, error: 'Admin campaign rate limit reached.' });
  }

  const googleAuth = await getNotificationsGoogleAccessToken(req);
  if (!googleAuth.accessToken) {
    return sendJson(res, 503, {
      success: false,
      error: `Notification backend auth unavailable (${googleAuth.stage || 'google_auth'}): ${sanitizeDiagnosticText(
        googleAuth.error || 'missing WIF credentials'
      )}`,
    });
  }

  try {
    if (req.method === 'GET') {
      const [systemConfig, myTestDevices, allowlistRaw, allCampaigns, registrySummary] =
        await Promise.all([
          getGlobalSystemConfig(googleAuth.accessToken),
          listUserActiveDevices(googleAuth.accessToken, admin.uid),
          listTestAllowlist(googleAuth.accessToken),
          listNotificationCampaigns(googleAuth.accessToken, 50),
          getRegistryDiagnosticsSummary(googleAuth.accessToken),
        ]);

      // Attach sanitized active device counts to each allowlisted test account
      const allowlist = await Promise.all(
        allowlistRaw.map(async (acc) => {
          const devices = await listUserActiveDevices(googleAuth.accessToken!, acc.uid).catch(
            () => []
          );
          return {
            ...acc,
            activeDeviceCount: devices.length,
            androidDeviceCount: devices.filter((d) => d.platform === 'android_native').length,
            webDeviceCount: devices.filter((d) => d.platform !== 'android_native').length,
          };
        })
      );

      const drafts = allCampaigns.filter((c) => c.status === 'draft');
      const campaigns = allCampaigns.filter((c) => c.status !== 'draft');

      return sendJson(res, 200, {
        success: true,
        adminEmail: admin.email,
        globalOutboundPaused: systemConfig.globalOutboundPaused,
        systemConfigSource: systemConfig.source,
        registrySummary,
        categories: Object.values(NOTIFICATION_CATEGORIES),
        audiences: Object.values(AUDIENCE_SPECS),
        destinations: Object.values(VALIDATED_DESTINATIONS),
        templates: NOTIFICATION_TEMPLATES,
        myTestDevices,
        allowlist,
        drafts,
        campaigns,
      });
    }

    const body = parseRequestBody(req);
    const action = sanitizeShortText(body.action, 40);

    // 1. Live server-side audience count preview (no messages sent)
    if (action === 'preview_audience') {
      const audienceSpec = resolveAudienceSpec(body.audienceType);
      const catSpec = resolveCampaignCategory(body.category) || NOTIFICATION_CATEGORIES.important_updates;
      if (!audienceSpec) {
        return sendJson(res, 400, { success: false, error: 'Unsupported audienceType.' });
      }
      const plan = await resolveCampaignAudience(googleAuth.accessToken, {
        adminUid: admin.uid,
        audienceType: audienceSpec.key,
        category: catSpec.key,
        platformFilter: normalizePlatformFilter(body.platformFilter),
        targetInstallationId: sanitizeId(body.targetInstallationId, 96) || null,
        targetUid: sanitizeId(body.targetUid, 128) || null,
        bypassQuietAndCapsForAdminTest:
          typeof body.bypassQuietAndCapsForAdminTest === 'boolean'
            ? body.bypassQuietAndCapsForAdminTest
            : undefined,
      });
      return sendJson(res, 200, {
        success: true,
        preview: toPublicAudiencePreview(plan),
      });
    }

    // 2. Save or update campaign draft
    if (action === 'save_draft') {
      const title = sanitizeShortText(body.title, 100);
      const msgBody = sanitizeShortText(body.body, 300);
      const catSpec = resolveCampaignCategory(body.category);
      const destSpec = resolveValidatedDestination(body.destination);
      const audienceSpec = resolveAudienceSpec(body.audienceType);
      if (!title || !msgBody) {
        return sendJson(res, 400, { success: false, error: 'Title and message body are required.' });
      }
      if (!catSpec || !destSpec || !audienceSpec) {
        return sendJson(res, 400, {
          success: false,
          error: 'Valid category, destination, and audienceType are required.',
        });
      }

      const now = Date.now();
      const existingDraftId = sanitizeId(body.draftId, 96);
      let draftId = `camp_${now}_${crypto.randomBytes(4).toString('hex')}`;
      let createdAt = now;
      if (existingDraftId && existingDraftId.startsWith('camp_')) {
        const existing = await getNotificationCampaign(googleAuth.accessToken, existingDraftId);
        if (existing && existing.status === 'draft') {
          draftId = existing.id;
          createdAt = existing.createdAt;
        }
      }

      const draft: NotificationCampaignRecord = {
        id: draftId,
        status: 'draft',
        scope: audienceSpec.scope,
        idempotencyKey: null,
        title,
        body: msgBody,
        category: catSpec.key,
        destination: destSpec.key,
        destinationPath: destSpec.path,
        audienceType: audienceSpec.key,
        targetInstallationId: sanitizeId(body.targetInstallationId, 96) || null,
        targetUid: sanitizeId(body.targetUid, 128) || null,
        platformFilter: audienceSpec.forcedPlatformFilter || normalizePlatformFilter(body.platformFilter),
        createdByUid: admin.uid,
        createdByEmail: admin.email || 'admin',
        createdAt,
        updatedAt: now,
        sentAt: null,
        metrics: {
          eligibleUsers: 0,
          eligibleDevices: 0,
          pushEligibleDevices: 0,
          suppressedQuietOrCap: 0,
          suppressedOptOut: 0,
          fcmAccepted: 0,
          fcmRejected: 0,
          invalidRegistrations: 0,
          inboxEntriesCreated: 0,
          openEvents: 0,
        },
      };

      await saveNotificationCampaign(googleAuth.accessToken, draft);
      await recordCampaignAuditLog(googleAuth.accessToken, {
        action: 'campaign_draft_saved',
        actorUid: admin.uid,
        actorEmail: admin.email || 'admin',
        campaignId: draft.id,
        audienceType: draft.audienceType,
      }).catch(() => {});

      return sendJson(res, 200, { success: true, draft });
    }

    // 3. Cancel an existing draft
    if (action === 'cancel_draft') {
      const draftId = sanitizeId(body.draftId, 96);
      if (!draftId) {
        return sendJson(res, 400, { success: false, error: 'draftId is required.' });
      }
      const existing = await getNotificationCampaign(googleAuth.accessToken, draftId);
      if (!existing || existing.status !== 'draft') {
        return sendJson(res, 404, { success: false, error: 'Draft campaign not found.' });
      }

      const cancelled: NotificationCampaignRecord = {
        ...existing,
        status: 'cancelled',
        updatedAt: Date.now(),
      };
      await saveNotificationCampaign(googleAuth.accessToken, cancelled);
      await recordCampaignAuditLog(googleAuth.accessToken, {
        action: 'campaign_draft_cancelled',
        actorUid: admin.uid,
        actorEmail: admin.email || 'admin',
        campaignId: draftId,
      }).catch(() => {});

      return sendJson(res, 200, { success: true, campaign: cancelled });
    }

    // 4. Execute campaign send (test scope or production broadcast)
    if (action === 'send_campaign') {
      const result = await executeCampaignDispatch(
        googleAuth.accessToken,
        { uid: admin.uid, email: admin.email || 'admin' },
        {
          draftId: sanitizeId(body.draftId, 96) || null,
          idempotencyKey: sanitizeId(body.idempotencyKey, 96) || null,
          title: sanitizeShortText(body.title, 100),
          body: sanitizeShortText(body.body, 300),
          category: sanitizeShortText(body.category, 40),
          destination: sanitizeShortText(body.destination, 48),
          audienceType: sanitizeShortText(body.audienceType, 40),
          platformFilter: sanitizeShortText(body.platformFilter, 16) || 'both',
          targetInstallationId: sanitizeId(body.targetInstallationId, 96) || null,
          targetUid: sanitizeId(body.targetUid, 128) || null,
          bypassQuietAndCapsForAdminTest:
            typeof body.bypassQuietAndCapsForAdminTest === 'boolean'
              ? body.bypassQuietAndCapsForAdminTest
              : undefined,
          confirmed: body.confirmed === true,
          enableGlobalBroadcasts: body.enableGlobalBroadcasts === true,
        }
      );

      return sendJson(res, 200, {
        success: true,
        deduplicated: result.deduplicated,
        campaign: result.campaign,
        deliveryNote: result.deliveryNote,
      });
    }

    // 5. Global outbound pause safety switch
    if (action === 'set_global_pause') {
      if (typeof body.paused !== 'boolean') {
        return sendJson(res, 400, { success: false, error: 'paused boolean is required.' });
      }
      if (body.paused === false && body.confirmed !== true) {
        return sendJson(res, 400, {
          success: false,
          error: 'Explicit confirmation is required before enabling production broadcasts.',
        });
      }
      const updated = await setGlobalOutboundPaused(
        googleAuth.accessToken,
        body.paused,
        admin.uid,
        admin.email || 'admin'
      );
      return sendJson(res, 200, {
        success: true,
        globalOutboundPaused: updated.globalOutboundPaused,
        updatedAt: updated.updatedAt,
      });
    }

    // 6. Search users by UID / email / name (read-only, sanitized)
    if (action === 'lookup_user') {
      const query = sanitizeShortText(body.query, 100);
      if (query.length < 2) {
        return sendJson(res, 400, { success: false, error: 'Enter at least 2 characters to search.' });
      }
      const [profiles, allowlist] = await Promise.all([
        lookupUserProfiles(googleAuth.accessToken, query),
        listTestAllowlist(googleAuth.accessToken),
      ]);
      const allowSet = new Set(allowlist.map((a) => a.uid));
      const enriched = await Promise.all(
        profiles.map(async (p) => {
          const devices = await listUserActiveDevices(googleAuth.accessToken!, p.uid).catch(
            () => []
          );
          return {
            uid: p.uid,
            email: p.email,
            displayName: p.displayName,
            targetExam: p.targetExam,
            isAllowlisted: allowSet.has(p.uid) || p.uid === admin.uid,
            activeDeviceCount: devices.length,
            androidDeviceCount: devices.filter((d) => d.platform === 'android_native').length,
            webDeviceCount: devices.filter((d) => d.platform !== 'android_native').length,
          };
        })
      );
      return sendJson(res, 200, { success: true, users: enriched });
    }

    // 7. Add explicitly authorized test account to allowlist (never grants sending privileges!)
    if (action === 'add_test_account') {
      const targetUid = sanitizeId(body.uid, 128);
      if (!targetUid) {
        return sendJson(res, 400, { success: false, error: 'Valid target uid is required.' });
      }
      const profiles = await lookupUserProfiles(googleAuth.accessToken, targetUid);
      const matched = profiles.find((p) => p.uid === targetUid);
      const record = await upsertTestAllowlistAccount(googleAuth.accessToken, {
        uid: targetUid,
        email: matched?.email || sanitizeShortText(body.email, 120),
        displayName:
          matched?.displayName || sanitizeShortText(body.displayName, 80) || 'Test Account',
        note: sanitizeShortText(body.note, 140),
        addedByEmail: admin.email || 'admin',
      });
      await recordCampaignAuditLog(googleAuth.accessToken, {
        action: 'test_allowlist_added',
        actorUid: admin.uid,
        actorEmail: admin.email || 'admin',
        detail: `Added test receiver UID ${targetUid}`,
      }).catch(() => {});
      return sendJson(res, 200, { success: true, account: record });
    }

    // 8. Remove test account from allowlist
    if (action === 'remove_test_account') {
      const targetUid = sanitizeId(body.uid, 128);
      if (!targetUid) {
        return sendJson(res, 400, { success: false, error: 'Valid target uid is required.' });
      }
      await removeTestAllowlistAccount(googleAuth.accessToken, targetUid);
      await recordCampaignAuditLog(googleAuth.accessToken, {
        action: 'test_allowlist_removed',
        actorUid: admin.uid,
        actorEmail: admin.email || 'admin',
        detail: `Removed test receiver UID ${targetUid}`,
      }).catch(() => {});
      return sendJson(res, 200, { success: true, removedUid: targetUid });
    }

    return sendJson(res, 400, { success: false, error: `Unsupported action: ${action}` });
  } catch (err: any) {
    if (err instanceof CampaignDispatchError) {
      return sendJson(res, err.statusCode, {
        success: false,
        code: err.code,
        error: err.message,
      });
    }
    const diagnostic = buildSanitizedFirestoreFailurePayload(
      'Admin campaign operation failed',
      err
    );
    console.error('[Notifications Admin] Campaign error:', diagnostic);
    return sendJson(res, 500, diagnostic);
  }
}
