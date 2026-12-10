import crypto from 'crypto';
import {
  ALLOWED_PLATFORMS,
  ANDROID_APPLICATION_ID,
  ANDROID_NOTIFICATION_CHANNELS,
  VALIDATED_DESTINATIONS,
  resolveValidatedDestination,
} from './constants.js';
import { requireAuthenticatedUser, requireVerifiedAdmin } from './auth.js';
import { getGoogleAuthConfigSummary, getNotificationsGoogleAccessToken } from './googleAuth.js';
import { sendFcmV1Message } from './fcmClient.js';
import {
  DeviceOwnershipError,
  FirestoreRequestError,
  PreferencesValidationError,
  deactivateRegistrationByServer,
  getGlobalSystemConfig,
  getOwnedActiveDeviceForTestSend,
  getUserNotificationPreferences,
  listRecentAdminOpenEvents,
  listRecentAdminTestSends,
  listUserActiveDevices,
  recordAdminTestSendLog,
  recordNotificationOpenEvent,
  saveUserNotificationPreferences,
  unregisterDeviceRegistration,
  upsertDeviceRegistration,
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
    return sendJson(res, 200, { success: true, persisted: true, eventId });
  } catch (err: any) {
    const diagnostic = buildSanitizedFirestoreFailurePayload('Failed to record open event', err);
    console.error('[Notifications] Open event record error:', diagnostic);
    return sendJson(res, 500, diagnostic);
  }
}

export async function handleAdminGetStatus(req: any, res: any) {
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
    phase: 'phase_a_foundation',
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
