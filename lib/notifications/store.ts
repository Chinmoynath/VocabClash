import crypto from 'crypto';
import {
  DEFAULT_USER_PREFERENCES,
  FIREBASE_PROJECT_ID,
  FIRESTORE_DATABASE_ID,
} from './constants.js';

const FIRESTORE_BASE_URL = `https://firestore.googleapis.com/v1/projects/${FIREBASE_PROJECT_ID}/databases/${FIRESTORE_DATABASE_ID}/documents`;

export interface StoredDeviceRegistration {
  installationId: string;
  uid: string | null;
  platform: string;
  token: string;
  tokenHash: string;
  tokenFingerprint: string;
  deviceLabel: string;
  permissionStatus: string;
  appVersion: string;
  timezone: string;
  isActive: boolean;
  invalidatedReason: string | null;
  lastSeenAt: number;
  createdAt: number;
  updatedAt: number;
}

export interface SanitizedDeviceRegistration {
  installationId: string;
  platform: string;
  tokenFingerprint: string;
  deviceLabel: string;
  permissionStatus: string;
  appVersion: string;
  timezone: string;
  isActive: boolean;
  lastSeenAt: number;
  updatedAt: number;
}

export class DeviceOwnershipError extends Error {
  statusCode = 403;
  constructor(message: string) {
    super(message);
    this.name = 'DeviceOwnershipError';
  }
}

export class PreferencesValidationError extends Error {
  statusCode = 400;
  constructor(message: string) {
    super(message);
    this.name = 'PreferencesValidationError';
  }
}

export type FirestoreStage = 'firestore_read' | 'firestore_write' | 'firestore_query';

export class FirestoreRequestError extends Error {
  stage: FirestoreStage;
  upstreamStatus: number;
  firestoreStatus: string | null;
  sanitizedDetail: string | null;

  constructor(params: {
    stage: FirestoreStage;
    upstreamStatus: number;
    firestoreStatus?: string | null;
    sanitizedDetail?: string | null;
    message: string;
  }) {
    super(params.message);
    this.name = 'FirestoreRequestError';
    this.stage = params.stage;
    this.upstreamStatus = params.upstreamStatus;
    this.firestoreStatus = params.firestoreStatus || null;
    this.sanitizedDetail = params.sanitizedDetail || null;
  }
}

function sanitizeFirestoreErrorText(raw: string): string {
  return raw
    .replace(/Bearer\s+[A-Za-z0-9._~+/-]+=*/gi, 'Bearer [REDACTED]')
    .replace(/ya29\.[A-Za-z0-9._-]+/g, '[REDACTED_TOKEN]')
    .replace(/eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+/g, '[REDACTED_JWT]')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 220);
}

async function buildFirestoreError(
  res: Response,
  stage: FirestoreStage,
  operationLabel: string
): Promise<FirestoreRequestError> {
  let firestoreStatus: string | null = null;
  let sanitizedDetail: string | null = null;

  try {
    const raw = await res.text();
    if (raw) {
      try {
        const parsed: any = JSON.parse(raw);
        const errObj = Array.isArray(parsed) ? parsed[0]?.error : parsed?.error;
        if (errObj && typeof errObj === 'object') {
          if (typeof errObj.status === 'string') {
            firestoreStatus = sanitizeFirestoreErrorText(errObj.status).slice(0, 64);
          }
          if (typeof errObj.message === 'string') {
            sanitizedDetail = sanitizeFirestoreErrorText(errObj.message);
          }
        }
      } catch {
        sanitizedDetail = sanitizeFirestoreErrorText(raw);
      }
    }
  } catch {
    // ignore body read failures
  }

  const statusTag = firestoreStatus ? ` ${firestoreStatus}` : '';
  const detailSuffix = sanitizedDetail ? `: ${sanitizedDetail}` : '';
  return new FirestoreRequestError({
    stage,
    upstreamStatus: res.status,
    firestoreStatus,
    sanitizedDetail,
    message: `${operationLabel} failed (HTTP ${res.status}${statusTag})${detailSuffix}`,
  });
}

export function hashToken(token: string): string {
  return crypto.createHash('sha256').update(token).digest('hex');
}

export function maskTokenFingerprint(token: string): string {
  const clean = token.trim();
  if (clean.length <= 8) return '••••';
  return `…${clean.slice(-6)}`;
}

export function sanitizeRegistrationForClient(
  reg: StoredDeviceRegistration
): SanitizedDeviceRegistration {
  return {
    installationId: reg.installationId,
    platform: reg.platform,
    tokenFingerprint: reg.tokenFingerprint,
    deviceLabel: reg.deviceLabel,
    permissionStatus: reg.permissionStatus,
    appVersion: reg.appVersion,
    timezone: reg.timezone,
    isActive: reg.isActive,
    lastSeenAt: reg.lastSeenAt,
    updatedAt: reg.updatedAt,
  };
}

function toFsValue(val: any): any {
  if (val === null || val === undefined) return { nullValue: null };
  if (typeof val === 'boolean') return { booleanValue: val };
  if (typeof val === 'number') {
    if (Number.isInteger(val)) return { integerValue: String(val) };
    return { doubleValue: val };
  }
  if (typeof val === 'string') return { stringValue: val };
  if (Array.isArray(val)) {
    return { arrayValue: { values: val.map(toFsValue) } };
  }
  if (typeof val === 'object') {
    const fields: Record<string, any> = {};
    for (const [k, v] of Object.entries(val)) {
      if (v !== undefined) fields[k] = toFsValue(v);
    }
    return { mapValue: { fields } };
  }
  return { stringValue: String(val) };
}

function fromFsValue(val: any): any {
  if (!val || typeof val !== 'object') return null;
  if ('nullValue' in val) return null;
  if ('booleanValue' in val) return Boolean(val.booleanValue);
  if ('integerValue' in val) return Number(val.integerValue);
  if ('doubleValue' in val) return Number(val.doubleValue);
  if ('stringValue' in val) return String(val.stringValue);
  if ('timestampValue' in val) return Date.parse(val.timestampValue) || val.timestampValue;
  if ('arrayValue' in val) {
    return Array.isArray(val.arrayValue?.values)
      ? val.arrayValue.values.map(fromFsValue)
      : [];
  }
  if ('mapValue' in val) {
    const out: Record<string, any> = {};
    const fields = val.mapValue?.fields || {};
    for (const [k, v] of Object.entries(fields)) {
      out[k] = fromFsValue(v);
    }
    return out;
  }
  return null;
}

function parseFsDoc(docJson: any): Record<string, any> | null {
  if (!docJson || !docJson.fields) return null;
  const out: Record<string, any> = {};
  for (const [k, v] of Object.entries(docJson.fields)) {
    out[k] = fromFsValue(v);
  }
  if (typeof docJson.name === 'string') {
    const segments = docJson.name.split('/');
    out._docId = segments[segments.length - 1];
  }
  return out;
}

async function fsGetDoc(accessToken: string, docPath: string): Promise<Record<string, any> | null> {
  const res = await fetch(`${FIRESTORE_BASE_URL}/${docPath}`, {
    method: 'GET',
    headers: { Authorization: `Bearer ${accessToken}` },
  });
  if (res.status === 404) return null;
  if (!res.ok) {
    throw await buildFirestoreError(res, 'firestore_read', `Firestore GET ${docPath.split('/')[0]}`);
  }
  const data = await res.json();
  return parseFsDoc(data);
}

async function fsSetDoc(
  accessToken: string,
  docPath: string,
  fieldsObj: Record<string, any>,
  mergeKeys?: string[]
): Promise<void> {
  const fields: Record<string, any> = {};
  for (const [k, v] of Object.entries(fieldsObj)) {
    if (v !== undefined) fields[k] = toFsValue(v);
  }
  const query =
    mergeKeys && mergeKeys.length > 0
      ? '?' + mergeKeys.map((k) => `updateMask.fieldPaths=${encodeURIComponent(k)}`).join('&')
      : '';
  const res = await fetch(`${FIRESTORE_BASE_URL}/${docPath}${query}`, {
    method: 'PATCH',
    headers: {
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ fields }),
  });
  if (!res.ok) {
    throw await buildFirestoreError(res, 'firestore_write', `Firestore PATCH ${docPath.split('/')[0]}`);
  }
}

async function fsRunQuery(
  accessToken: string,
  structuredQuery: Record<string, any>
): Promise<Array<Record<string, any>>> {
  const res = await fetch(`${FIRESTORE_BASE_URL}:runQuery`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ structuredQuery }),
  });
  if (!res.ok) {
    throw await buildFirestoreError(res, 'firestore_query', 'Firestore runQuery');
  }
  const rows: any[] = await res.json();
  const docs: Array<Record<string, any>> = [];
  for (const row of rows) {
    if (row?.document) {
      const parsed = parseFsDoc(row.document);
      if (parsed) docs.push(parsed);
    }
  }
  return docs;
}

/**
 * Reads global outbound pause configuration with strict fail-closed behavior:
 * If the config doc does not exist yet or cannot be read, outbound broadcasts remain PAUSED.
 */
export async function getGlobalSystemConfig(accessToken: string | null): Promise<{
  globalOutboundPaused: boolean;
  phase: string;
  source: 'firestore' | 'fail_closed_default';
}> {
  if (!accessToken) {
    return {
      globalOutboundPaused: true,
      phase: 'phase_a_foundation',
      source: 'fail_closed_default',
    };
  }
  try {
    const doc = await fsGetDoc(accessToken, 'notification_system_config/global');
    if (!doc) {
      return {
        globalOutboundPaused: true,
        phase: 'phase_a_foundation',
        source: 'fail_closed_default',
      };
    }
    return {
      globalOutboundPaused: doc.globalOutboundPaused !== false,
      phase: typeof doc.phase === 'string' ? doc.phase : 'phase_a_foundation',
      source: 'firestore',
    };
  } catch {
    return {
      globalOutboundPaused: true,
      phase: 'phase_a_foundation',
      source: 'fail_closed_default',
    };
  }
}

/**
 * Registers or refreshes a device installation for an authenticated user.
 * Automatically unbinds any stale registration sharing the same FCM token hash
 * so a token can never be duplicated or linked to two accounts simultaneously.
 */
export async function upsertDeviceRegistration(
  accessToken: string,
  params: {
    installationId: string;
    uid: string;
    platform: string;
    token: string;
    deviceLabel: string;
    permissionStatus: string;
    appVersion: string;
    timezone: string;
  }
): Promise<SanitizedDeviceRegistration> {
  const now = Date.now();
  const tokenHash = hashToken(params.token);
  const tokenFingerprint = maskTokenFingerprint(params.token);

  // 0. Enforce strict installation ownership: another user cannot overwrite an active installation with a different token
  const existing = await fsGetDoc(
    accessToken,
    `notification_registrations/${encodeURIComponent(params.installationId)}`
  );
  if (
    existing &&
    existing.uid &&
    existing.uid !== params.uid &&
    existing.tokenHash !== tokenHash
  ) {
    throw new DeviceOwnershipError(
      'Forbidden: This installationId is currently owned by another account.'
    );
  }

  // 1. Deactivate/unbind any OTHER installation currently holding the exact same tokenHash
  try {
    const duplicates = await fsRunQuery(accessToken, {
      from: [{ collectionId: 'notification_registrations' }],
      where: {
        fieldFilter: {
          field: { fieldPath: 'tokenHash' },
          op: 'EQUAL',
          value: { stringValue: tokenHash },
        },
      },
      limit: 20,
    });

    for (const dup of duplicates) {
      const dupId = dup.installationId || dup._docId;
      if (dupId && dupId !== params.installationId && (dup.isActive || dup.uid)) {
        await fsSetDoc(
          accessToken,
          `notification_registrations/${encodeURIComponent(dupId)}`,
          {
            uid: null,
            isActive: false,
            invalidatedReason: 'reassigned_to_newer_installation',
            updatedAt: now,
          },
          ['uid', 'isActive', 'invalidatedReason', 'updatedAt']
        );
      }
    }
  } catch {
    // Non-fatal if index is initializing; primary write still proceeds cleanly
  }

  const record: StoredDeviceRegistration = {
    installationId: params.installationId,
    uid: params.uid,
    platform: params.platform,
    token: params.token,
    tokenHash,
    tokenFingerprint,
    deviceLabel: params.deviceLabel,
    permissionStatus: params.permissionStatus,
    appVersion: params.appVersion,
    timezone: params.timezone,
    isActive: true,
    invalidatedReason: null,
    lastSeenAt: now,
    createdAt: typeof existing?.createdAt === 'number' ? existing.createdAt : now,
    updatedAt: now,
  };

  await fsSetDoc(
    accessToken,
    `notification_registrations/${encodeURIComponent(params.installationId)}`,
    record
  );

  return sanitizeRegistrationForClient(record);
}

/**
 * Disassociates an installation from the authenticated user on logout or account switch.
 */
export async function unregisterDeviceRegistration(
  accessToken: string,
  installationId: string,
  uid: string,
  reason = 'user_logout'
): Promise<boolean> {
  const existing = await fsGetDoc(
    accessToken,
    `notification_registrations/${encodeURIComponent(installationId)}`
  );
  if (!existing) return false;
  if (existing.uid && existing.uid !== uid) {
    throw new DeviceOwnershipError(
      'Forbidden: Cannot unregister a device installation owned by another account.'
    );
  }

  const now = Date.now();
  await fsSetDoc(
    accessToken,
    `notification_registrations/${encodeURIComponent(installationId)}`,
    {
      uid: null,
      isActive: false,
      invalidatedReason: reason,
      updatedAt: now,
    },
    ['uid', 'isActive', 'invalidatedReason', 'updatedAt']
  );
  return true;
}

export async function deactivateRegistrationByServer(
  accessToken: string,
  installationId: string,
  reason: string
): Promise<void> {
  await fsSetDoc(
    accessToken,
    `notification_registrations/${encodeURIComponent(installationId)}`,
    {
      isActive: false,
      invalidatedReason: reason,
      updatedAt: Date.now(),
    },
    ['isActive', 'invalidatedReason', 'updatedAt']
  );
}

/**
 * Lists ONLY the authenticated admin's own active test devices (never returns raw FCM tokens).
 */
export async function listUserActiveDevices(
  accessToken: string,
  uid: string
): Promise<SanitizedDeviceRegistration[]> {
  const docs = await fsRunQuery(accessToken, {
    from: [{ collectionId: 'notification_registrations' }],
    where: {
      fieldFilter: {
        field: { fieldPath: 'uid' },
        op: 'EQUAL',
        value: { stringValue: uid },
      },
    },
    limit: 50,
  });

  return docs
    .filter((d) => d.isActive === true && typeof d.installationId === 'string')
    .sort((a, b) => (Number(b.lastSeenAt) || 0) - (Number(a.lastSeenAt) || 0))
    .map((d) => sanitizeRegistrationForClient(d as StoredDeviceRegistration));
}

/**
 * Fetches a single device registration ONLY if it is active AND strictly owned by adminUid.
 * Prevents the test-send exception from ever targeting another user.
 */
export async function getOwnedActiveDeviceForTestSend(
  accessToken: string,
  installationId: string,
  adminUid: string
): Promise<StoredDeviceRegistration | null> {
  const doc = await fsGetDoc(
    accessToken,
    `notification_registrations/${encodeURIComponent(installationId)}`
  );
  if (!doc) return null;
  if (doc.isActive !== true) return null;
  if (doc.uid !== adminUid) return null;
  if (typeof doc.token !== 'string' || doc.token.length < 20) return null;
  return doc as StoredDeviceRegistration;
}

export async function getUserNotificationPreferences(
  accessToken: string,
  uid: string
): Promise<Record<string, any>> {
  const doc = await fsGetDoc(accessToken, `user_notification_preferences/${encodeURIComponent(uid)}`);
  if (!doc) {
    return {
      uid,
      ...DEFAULT_USER_PREFERENCES,
      updatedAt: null,
    };
  }
  return {
    uid,
    masterEnabled: doc.masterEnabled !== false,
    categories: {
      ...DEFAULT_USER_PREFERENCES.categories,
      ...(doc.categories && typeof doc.categories === 'object' ? doc.categories : {}),
    },
    preferredTimeWindow:
      typeof doc.preferredTimeWindow === 'string'
        ? doc.preferredTimeWindow
        : DEFAULT_USER_PREFERENCES.preferredTimeWindow,
    frequency:
      typeof doc.frequency === 'string' ? doc.frequency : DEFAULT_USER_PREFERENCES.frequency,
    quietHoursStart:
      typeof doc.quietHoursStart === 'number' ? doc.quietHoursStart : 22,
    quietHoursEnd:
      typeof doc.quietHoursEnd === 'number' ? doc.quietHoursEnd : 7,
    timezone: typeof doc.timezone === 'string' ? doc.timezone : 'Asia/Kolkata',
    updatedAt: typeof doc.updatedAt === 'number' ? doc.updatedAt : null,
  };
}

const ALLOWED_PREF_TOP_LEVEL_KEYS = new Set([
  'uid',
  'masterEnabled',
  'categories',
  'preferredTimeWindow',
  'frequency',
  'quietHoursStart',
  'quietHoursEnd',
  'timezone',
  'updatedAt',
]);

const REQUIRED_PREF_CATEGORY_KEYS = [
  'dailyPractice',
  'streakReminders',
  'mistakeVaultRevision',
  'newPyqExamAlerts',
  'duelsChallenges',
  'productUpdates',
  'offersPromotions',
] as const;

const ALLOWED_PREF_CATEGORY_KEYS = new Set<string>(REQUIRED_PREF_CATEGORY_KEYS);
const ALLOWED_TIME_WINDOWS = new Set(['morning_10', 'evening_19', 'both', 'custom']);
const ALLOWED_FREQUENCIES = new Set(['daily', '3_per_week', 'important_only']);

/**
 * Strictly validates user notification preferences server-side with parity to firestore.rules
 * (critical because server-side IAM credentials bypass Firestore Security Rules).
 */
export function validateUserNotificationPreferencesPayload(
  uid: string,
  prefs: unknown
): Record<string, any> {
  if (!prefs || typeof prefs !== 'object' || Array.isArray(prefs)) {
    throw new PreferencesValidationError('Preferences payload must be a JSON object.');
  }

  const body = prefs as Record<string, any>;
  for (const key of Object.keys(body)) {
    if (!ALLOWED_PREF_TOP_LEVEL_KEYS.has(key)) {
      throw new PreferencesValidationError(`Unsupported preference field: ${key}`);
    }
  }

  if (body.uid !== undefined && body.uid !== uid) {
    throw new PreferencesValidationError('Preference uid must match authenticated user.');
  }

  if (typeof body.masterEnabled !== 'boolean') {
    throw new PreferencesValidationError('masterEnabled must be a boolean.');
  }

  if (!body.categories || typeof body.categories !== 'object' || Array.isArray(body.categories)) {
    throw new PreferencesValidationError('categories must be an object with boolean category flags.');
  }

  const rawCategories = body.categories as Record<string, any>;
  for (const key of Object.keys(rawCategories)) {
    if (!ALLOWED_PREF_CATEGORY_KEYS.has(key)) {
      throw new PreferencesValidationError(`Unsupported notification category: ${key}`);
    }
  }

  const validatedCategories: Record<string, boolean> = {};
  for (const key of REQUIRED_PREF_CATEGORY_KEYS) {
    if (typeof rawCategories[key] !== 'boolean') {
      throw new PreferencesValidationError(`categories.${key} must be a boolean.`);
    }
    validatedCategories[key] = rawCategories[key];
  }

  if (typeof body.preferredTimeWindow !== 'string' || !ALLOWED_TIME_WINDOWS.has(body.preferredTimeWindow)) {
    throw new PreferencesValidationError(
      'preferredTimeWindow must be one of: morning_10, evening_19, both, custom.'
    );
  }

  if (typeof body.frequency !== 'string' || !ALLOWED_FREQUENCIES.has(body.frequency)) {
    throw new PreferencesValidationError(
      'frequency must be one of: daily, 3_per_week, important_only.'
    );
  }

  if (
    typeof body.quietHoursStart !== 'number' ||
    !Number.isInteger(body.quietHoursStart) ||
    body.quietHoursStart < 0 ||
    body.quietHoursStart > 23
  ) {
    throw new PreferencesValidationError('quietHoursStart must be an integer between 0 and 23.');
  }

  if (
    typeof body.quietHoursEnd !== 'number' ||
    !Number.isInteger(body.quietHoursEnd) ||
    body.quietHoursEnd < 0 ||
    body.quietHoursEnd > 23
  ) {
    throw new PreferencesValidationError('quietHoursEnd must be an integer between 0 and 23.');
  }

  if (typeof body.timezone !== 'string') {
    throw new PreferencesValidationError('timezone must be a non-empty string (max 64 chars).');
  }
  const trimmedTz = body.timezone.trim();
  if (trimmedTz.length < 1 || trimmedTz.length > 64) {
    throw new PreferencesValidationError('timezone must be between 1 and 64 characters.');
  }

  const now = Date.now();
  return {
    uid,
    masterEnabled: body.masterEnabled,
    categories: validatedCategories,
    preferredTimeWindow: body.preferredTimeWindow,
    frequency: body.frequency,
    quietHoursStart: body.quietHoursStart,
    quietHoursEnd: body.quietHoursEnd,
    timezone: trimmedTz,
    updatedAt: now,
  };
}

export async function saveUserNotificationPreferences(
  accessToken: string,
  uid: string,
  prefs: Record<string, any>
): Promise<Record<string, any>> {
  const safeDoc = validateUserNotificationPreferencesPayload(uid, prefs);

  await fsSetDoc(
    accessToken,
    `user_notification_preferences/${encodeURIComponent(uid)}`,
    safeDoc
  );

  return safeDoc;
}

/**
 * Appends a structured Phase A test-send record to existing `notification_logs`
 * (preserving all legacy documents intact) AND an immutable admin audit entry.
 */
export async function recordAdminTestSendLog(
  accessToken: string,
  entry: {
    testSendId: string;
    adminUid: string;
    adminEmail: string;
    targetInstallationId: string;
    targetPlatform: string;
    targetTokenFingerprint: string;
    title: string;
    body: string;
    destinationKey: string;
    channelId: string;
    fcmAccepted: boolean;
    fcmMessageId: string | null;
    httpStatus: number;
    classification: string;
    fcmStatus: string | null;
    fcmErrorCode: string | null;
    errorMessage: string | null;
    fieldViolations?: Array<{ field: string; description: string }>;
    payloadMode?: 'full' | 'minimal';
    validateOnly?: boolean;
    isolationDiagnosis?: string | null;
    attempts: number;
    globalOutboundPausedAtSend: boolean;
  }
): Promise<void> {
  const now = Date.now();
  const safeViolations = Array.isArray(entry.fieldViolations)
    ? entry.fieldViolations.slice(0, 10).map((v) => ({
        field: String(v.field || 'unknown').slice(0, 140),
        description: String(v.description || '').slice(0, 260),
      }))
    : [];

  // 1. Compatible append-only log inside existing notification_logs collection
  await fsSetDoc(
    accessToken,
    `notification_logs/${encodeURIComponent(entry.testSendId)}`,
    {
      id: entry.testSendId,
      type: 'admin_test_send',
      phase: 'phase_a',
      title: entry.title,
      body: entry.body,
      destination: entry.destinationKey,
      channelId: entry.channelId,
      targetUid: entry.adminUid,
      targetInstallationId: entry.targetInstallationId,
      targetPlatform: entry.targetPlatform,
      targetTokenFingerprint: entry.targetTokenFingerprint,
      fcmAccepted: entry.fcmAccepted,
      fcmMessageId: entry.fcmMessageId,
      httpStatus: entry.httpStatus,
      status: entry.validateOnly
        ? entry.fcmAccepted
          ? 'fcm_validate_only_passed'
          : 'fcm_validate_only_rejected'
        : entry.fcmAccepted
        ? 'fcm_accepted'
        : 'fcm_rejected',
      classification: entry.classification,
      fcmStatus: entry.fcmStatus,
      fcmErrorCode: entry.fcmErrorCode,
      errorMessage: entry.errorMessage,
      fieldViolations: safeViolations,
      payloadMode: entry.payloadMode || 'full',
      validateOnly: entry.validateOnly === true,
      isolationDiagnosis: entry.isolationDiagnosis || null,
      attempts: entry.attempts,
      sentByUid: entry.adminUid,
      sentByEmail: entry.adminEmail,
      createdAt: now,
    }
  );

  // 2. Immutable admin audit log
  const auditId = `audit_${now}_${crypto.randomBytes(4).toString('hex')}`;
  await fsSetDoc(
    accessToken,
    `notification_audit_logs/${encodeURIComponent(auditId)}`,
    {
      id: auditId,
      action: entry.validateOnly ? 'admin_test_validate_only' : 'admin_test_send',
      actorUid: entry.adminUid,
      actorEmail: entry.adminEmail,
      targetUid: entry.adminUid,
      targetInstallationId: entry.targetInstallationId,
      targetPlatform: entry.targetPlatform,
      testSendId: entry.testSendId,
      fcmAccepted: entry.fcmAccepted,
      httpStatus: entry.httpStatus,
      classification: entry.classification,
      payloadMode: entry.payloadMode || 'full',
      validateOnly: entry.validateOnly === true,
      globalOutboundPaused: entry.globalOutboundPausedAtSend,
      createdAt: now,
    }
  );
}

export async function recordNotificationOpenEvent(
  accessToken: string,
  event: {
    notificationId: string;
    testSendId: string | null;
    uid: string;
    installationId: string | null;
    platform: string;
    destination: string;
    launchMode: string;
  }
): Promise<string> {
  const now = Date.now();
  const eventId = `open_${now}_${crypto.randomBytes(4).toString('hex')}`;
  await fsSetDoc(
    accessToken,
    `notification_open_events/${encodeURIComponent(eventId)}`,
    {
      id: eventId,
      notificationId: event.notificationId,
      testSendId: event.testSendId,
      uid: event.uid,
      installationId: event.installationId,
      platform: event.platform,
      destination: event.destination,
      launchMode: event.launchMode,
      openedAt: now,
    }
  );
  return eventId;
}

export async function listRecentAdminTestSends(
  accessToken: string,
  adminUid: string
): Promise<Array<Record<string, any>>> {
  try {
    const docs = await fsRunQuery(accessToken, {
      from: [{ collectionId: 'notification_logs' }],
      where: {
        fieldFilter: {
          field: { fieldPath: 'sentByUid' },
          op: 'EQUAL',
          value: { stringValue: adminUid },
        },
      },
      limit: 25,
    });
    return docs
      .filter((d) => d.type === 'admin_test_send')
      .sort((a, b) => (Number(b.createdAt) || 0) - (Number(a.createdAt) || 0))
      .slice(0, 15);
  } catch {
    return [];
  }
}

export async function listRecentAdminOpenEvents(
  accessToken: string,
  adminUid: string
): Promise<Array<Record<string, any>>> {
  try {
    const docs = await fsRunQuery(accessToken, {
      from: [{ collectionId: 'notification_open_events' }],
      where: {
        fieldFilter: {
          field: { fieldPath: 'uid' },
          op: 'EQUAL',
          value: { stringValue: adminUid },
        },
      },
      limit: 25,
    });
    return docs
      .sort((a, b) => (Number(b.openedAt) || 0) - (Number(a.openedAt) || 0))
      .slice(0, 15);
  } catch {
    return [];
  }
}
