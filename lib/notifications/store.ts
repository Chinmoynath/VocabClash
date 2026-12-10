import crypto from 'crypto';
import {
  DEFAULT_USER_PREFERENCES,
  FIREBASE_PROJECT_ID,
  FIRESTORE_DATABASE_ID,
} from './constants.js';

const FIRESTORE_BASE_URL = `https://firestore.googleapis.com/v1/projects/${FIREBASE_PROJECT_ID}/databases/${FIRESTORE_DATABASE_ID}/documents`;
const FIRESTORE_DOC_RESOURCE_PREFIX = `projects/${FIREBASE_PROJECT_ID}/databases/${FIRESTORE_DATABASE_ID}/documents`;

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
  invalidatedReason?: string | null;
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
    invalidatedReason: reg.invalidatedReason || null,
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
    autoSync?: boolean;
  }
): Promise<SanitizedDeviceRegistration> {
  const now = Date.now();
  const tokenHash = hashToken(params.token);
  const tokenFingerprint = maskTokenFingerprint(params.token);

  // 0. Enforce strict installation ownership: another user cannot overwrite an ACTIVE installation owned by someone else with a different token.
  // Inactive/logged-out installations can be safely reclaimed.
  const existing = await fsGetDoc(
    accessToken,
    `notification_registrations/${encodeURIComponent(params.installationId)}`
  );
  if (
    existing &&
    existing.isActive === true &&
    existing.uid &&
    existing.uid !== params.uid &&
    existing.tokenHash !== tokenHash
  ) {
    throw new DeviceOwnershipError(
      'Forbidden: This installationId is currently owned by another account.'
    );
  }

  // Respect per-device user pause during silent background auto-sync so reloading never overrides explicit device disable
  const preserveUserDisabled =
    params.autoSync === true &&
    existing &&
    existing.uid === params.uid &&
    existing.isActive === false &&
    existing.invalidatedReason === 'user_disabled_device';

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
    isActive: preserveUserDisabled ? false : true,
    invalidatedReason: preserveUserDisabled ? 'user_disabled_device' : null,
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

// ============================================================================
// Phase B: Multi-Device Controls, Test Allowlist, Persistent Inbox & Campaigns
// ============================================================================

async function fsDeleteDoc(accessToken: string, docPath: string): Promise<void> {
  const res = await fetch(`${FIRESTORE_BASE_URL}/${docPath}`, {
    method: 'DELETE',
    headers: { Authorization: `Bearer ${accessToken}` },
  });
  if (res.status === 404) return;
  if (!res.ok) {
    throw await buildFirestoreError(res, 'firestore_write', `Firestore DELETE ${docPath.split('/')[0]}`);
  }
}

async function fsListCollection(
  accessToken: string,
  collectionId: string,
  maxDocs = 1500,
  maskFieldPaths?: string[]
): Promise<Array<Record<string, any>>> {
  const results: Array<Record<string, any>> = [];
  let pageToken = '';

  while (results.length < maxDocs) {
    const pageSize = Math.min(300, maxDocs - results.length);
    const params = new URLSearchParams({ pageSize: String(pageSize) });
    if (pageToken) params.set('pageToken', pageToken);
    if (Array.isArray(maskFieldPaths)) {
      for (const fp of maskFieldPaths) {
        params.append('mask.fieldPaths', fp);
      }
    }

    const res = await fetch(`${FIRESTORE_BASE_URL}/${collectionId}?${params.toString()}`, {
      method: 'GET',
      headers: { Authorization: `Bearer ${accessToken}` },
    });
    if (res.status === 404) break;
    if (!res.ok) {
      throw await buildFirestoreError(res, 'firestore_read', `Firestore LIST ${collectionId}`);
    }
    const json: any = await res.json();
    const docs = Array.isArray(json?.documents) ? json.documents : [];
    for (const d of docs) {
      const parsed = parseFsDoc(d);
      if (parsed) results.push(parsed);
    }
    if (!json?.nextPageToken || docs.length === 0) break;
    pageToken = String(json.nextPageToken);
  }

  return results;
}

export async function setGlobalOutboundPaused(
  accessToken: string,
  paused: boolean,
  actorUid: string,
  actorEmail: string
): Promise<{ globalOutboundPaused: boolean; updatedAt: number }> {
  const now = Date.now();
  await fsSetDoc(
    accessToken,
    'notification_system_config/global',
    {
      globalOutboundPaused: paused,
      phase: 'phase_b_campaigns',
      updatedByUid: actorUid,
      updatedByEmail: actorEmail,
      updatedAt: now,
    }
  );

  const auditId = `audit_${now}_${crypto.randomBytes(4).toString('hex')}`;
  await fsSetDoc(accessToken, `notification_audit_logs/${encodeURIComponent(auditId)}`, {
    id: auditId,
    action: paused ? 'global_outbound_paused' : 'global_outbound_resumed',
    actorUid,
    actorEmail,
    globalOutboundPaused: paused,
    createdAt: now,
  }).catch(() => {});

  return { globalOutboundPaused: paused, updatedAt: now };
}

/**
 * Lists all devices currently bound to a user's UID (active + user-disabled), strictly sanitized.
 */
export async function listUserDevicesAll(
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
    .filter((d) => typeof d.installationId === 'string')
    .sort((a, b) => (Number(b.lastSeenAt) || 0) - (Number(a.lastSeenAt) || 0))
    .map((d) => sanitizeRegistrationForClient(d as StoredDeviceRegistration));
}

/**
 * Server-internal helper returning active registrations (with raw token) for a specific UID.
 */
export async function listUserActiveStoredDevices(
  accessToken: string,
  uid: string
): Promise<StoredDeviceRegistration[]> {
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
    .filter(
      (d) =>
        d.isActive === true &&
        typeof d.installationId === 'string' &&
        typeof d.token === 'string' &&
        d.token.length >= 20
    )
    .sort((a, b) => (Number(b.lastSeenAt) || 0) - (Number(a.lastSeenAt) || 0)) as StoredDeviceRegistration[];
}

/**
 * Allows an authenticated user to disable or re-enable push notifications on one of their own devices
 * without affecting any other registered devices on the same account.
 */
export async function setDeviceEnabledByOwner(
  accessToken: string,
  installationId: string,
  uid: string,
  enabled: boolean
): Promise<SanitizedDeviceRegistration | null> {
  const existing = await fsGetDoc(
    accessToken,
    `notification_registrations/${encodeURIComponent(installationId)}`
  );
  if (!existing) return null;
  if (existing.uid !== uid) {
    throw new DeviceOwnershipError(
      'Forbidden: Cannot modify notification state for a device owned by another account.'
    );
  }

  const now = Date.now();
  const invalidatedReason = enabled ? null : 'user_disabled_device';
  await fsSetDoc(
    accessToken,
    `notification_registrations/${encodeURIComponent(installationId)}`,
    {
      isActive: enabled,
      invalidatedReason,
      updatedAt: now,
    },
    ['isActive', 'invalidatedReason', 'updatedAt']
  );

  return sanitizeRegistrationForClient({
    ...(existing as StoredDeviceRegistration),
    isActive: enabled,
    invalidatedReason,
    updatedAt: now,
  });
}

// ---- Admin-Controlled Test Account Allowlist ----

export interface TestAllowlistAccount {
  uid: string;
  email: string;
  displayName: string;
  note: string;
  addedByEmail: string;
  addedAt: number;
  enabled: boolean;
}

export async function listTestAllowlist(accessToken: string): Promise<TestAllowlistAccount[]> {
  try {
    const docs = await fsListCollection(accessToken, 'notification_test_allowlist', 100);
    return docs
      .filter((d) => typeof d.uid === 'string' && d.enabled !== false)
      .map((d) => ({
        uid: String(d.uid),
        email: typeof d.email === 'string' ? d.email : '',
        displayName: typeof d.displayName === 'string' ? d.displayName : 'Test Account',
        note: typeof d.note === 'string' ? d.note : '',
        addedByEmail: typeof d.addedByEmail === 'string' ? d.addedByEmail : '',
        addedAt: Number(d.addedAt) || 0,
        enabled: d.enabled !== false,
      }))
      .sort((a, b) => b.addedAt - a.addedAt);
  } catch {
    return [];
  }
}

export async function isUidInTestAllowlist(accessToken: string, uid: string): Promise<boolean> {
  const doc = await fsGetDoc(
    accessToken,
    `notification_test_allowlist/${encodeURIComponent(uid)}`
  );
  return Boolean(doc && doc.enabled !== false);
}

export async function upsertTestAllowlistAccount(
  accessToken: string,
  entry: Omit<TestAllowlistAccount, 'addedAt' | 'enabled'>
): Promise<TestAllowlistAccount> {
  const now = Date.now();
  const record: TestAllowlistAccount = {
    uid: entry.uid,
    email: entry.email,
    displayName: entry.displayName,
    note: entry.note,
    addedByEmail: entry.addedByEmail,
    addedAt: now,
    enabled: true,
  };
  await fsSetDoc(
    accessToken,
    `notification_test_allowlist/${encodeURIComponent(entry.uid)}`,
    record
  );
  return record;
}

export async function removeTestAllowlistAccount(
  accessToken: string,
  uid: string
): Promise<void> {
  await fsDeleteDoc(accessToken, `notification_test_allowlist/${encodeURIComponent(uid)}`);
}

// ---- User Profile & Audience Loaders (Read-Only, Zero Fabrication) ----

export interface ExtractedUserProfile {
  uid: string;
  email: string;
  displayName: string;
  targetExam: string | null;
  lastActivityAt: number | null;
}

function extractRealUserProfile(doc: Record<string, any>): ExtractedUserProfile | null {
  const uid = typeof doc.uid === 'string' && doc.uid ? doc.uid : typeof doc._docId === 'string' ? doc._docId : '';
  if (!uid) return null;

  const email =
    typeof doc.email === 'string'
      ? doc.email
      : typeof doc.player?.email === 'string'
      ? doc.player.email
      : '';
  const displayName =
    typeof doc.player?.name === 'string' && doc.player.name.trim()
      ? doc.player.name.trim()
      : typeof doc.displayName === 'string' && doc.displayName.trim()
      ? doc.displayName.trim()
      : email || uid.slice(0, 12);

  // Only read real saved targetExam — never fabricate or default
  const rawExam =
    typeof doc.player?.targetExam === 'string'
      ? doc.player.targetExam.trim()
      : typeof doc.targetExam === 'string'
      ? doc.targetExam.trim()
      : '';
  const targetExam = rawExam || null;

  // Only read real numeric activity timestamps — never fabricate
  const streakTs = typeof doc.streak?.lastActiveTimestamp === 'number' && doc.streak.lastActiveTimestamp > 0
    ? doc.streak.lastActiveTimestamp
    : 0;
  const updatedTs = typeof doc.updatedAt === 'number' && doc.updatedAt > 0 ? doc.updatedAt : 0;
  const maxActivity = Math.max(streakTs, updatedTs);
  const lastActivityAt = maxActivity > 0 ? maxActivity : null;

  return { uid, email, displayName, targetExam, lastActivityAt };
}

const USER_PROFILE_MASK_FIELDS = [
  'uid',
  'email',
  'displayName',
  'player.name',
  'player.email',
  'player.targetExam',
  'targetExam',
  'streak.lastActiveTimestamp',
  'updatedAt',
];

export async function lookupUserProfiles(
  accessToken: string,
  queryText: string
): Promise<ExtractedUserProfile[]> {
  const clean = queryText.trim();
  if (!clean) return [];

  // 1. Direct UID lookup first
  const direct = await fsGetDoc(accessToken, `users/${encodeURIComponent(clean)}`);
  if (direct) {
    const profile = extractRealUserProfile({ ...direct, _docId: clean });
    if (profile) return [profile];
  }

  // 2. Masked scan of users collection for case-insensitive email / name / uid match
  const allUsers = await fsListCollection(accessToken, 'users', 1000, USER_PROFILE_MASK_FIELDS);
  const lower = clean.toLowerCase();
  const matches: ExtractedUserProfile[] = [];
  for (const doc of allUsers) {
    const profile = extractRealUserProfile(doc);
    if (!profile) continue;
    if (
      profile.uid.toLowerCase() === lower ||
      profile.email.toLowerCase().includes(lower) ||
      profile.displayName.toLowerCase().includes(lower)
    ) {
      matches.push(profile);
      if (matches.length >= 15) break;
    }
  }
  return matches;
}

export async function listAllRegistrationsRaw(
  accessToken: string,
  maxDocs = 5000
): Promise<StoredDeviceRegistration[]> {
  const docs = await fsListCollection(accessToken, 'notification_registrations', maxDocs);
  return docs.filter((d) => typeof d.installationId === 'string') as StoredDeviceRegistration[];
}

export async function listAllActiveRegistrations(
  accessToken: string,
  maxDocs = 5000
): Promise<StoredDeviceRegistration[]> {
  const docs = await listAllRegistrationsRaw(accessToken, maxDocs);
  return docs.filter(
    (d) =>
      d.isActive === true &&
      typeof d.uid === 'string' &&
      d.uid.length > 0 &&
      typeof d.token === 'string' &&
      d.token.length >= 20
  );
}

export interface RegistryDiagnosticsSummary {
  totalKnownRegisteredUsers: number;
  totalUsersWithAnyRegistration: number;
  totalKnownRegistrations: number;
  activeRegistrations: {
    total: number;
    android: number;
    web: number;
  };
  inactiveRegistrations: {
    total: number;
    userDisabled: number;
    invalidated: number;
    loggedOutOrOther: number;
  };
  allowlistedTestAccounts: number;
  legacyPushTokensCount: number | null;
}

/**
 * Returns sanitized registry counts across notification_registrations + allowlist,
 * plus a read-only count of legacy push_tokens (never migrated or used for sending).
 */
export async function getRegistryDiagnosticsSummary(
  accessToken: string
): Promise<RegistryDiagnosticsSummary> {
  const [allRegs, allowlist, legacyDocs] = await Promise.all([
    listAllRegistrationsRaw(accessToken, 5000).catch(() => []),
    listTestAllowlist(accessToken).catch(() => []),
    fsListCollection(accessToken, 'push_tokens', 500, ['updatedAt']).catch(() => null),
  ]);

  const activeUsers = new Set<string>();
  const allUsers = new Set<string>();
  let activeAndroid = 0;
  let activeWeb = 0;
  let userDisabled = 0;
  let invalidated = 0;
  let loggedOutOrOther = 0;

  for (const reg of allRegs) {
    if (typeof reg.uid === 'string' && reg.uid) {
      allUsers.add(reg.uid);
    }
    const isValidActive =
      reg.isActive === true &&
      typeof reg.uid === 'string' &&
      reg.uid.length > 0 &&
      typeof reg.token === 'string' &&
      reg.token.length >= 20;

    if (isValidActive) {
      activeUsers.add(reg.uid!);
      if (reg.platform === 'android_native') activeAndroid += 1;
      else activeWeb += 1;
    } else {
      const reason = String(reg.invalidatedReason || '');
      if (reason === 'user_disabled_device') {
        userDisabled += 1;
      } else if (
        reason === 'unregistered_token' ||
        reason === 'invalid_registration_token' ||
        reason === 'sender_id_mismatch'
      ) {
        invalidated += 1;
      } else {
        loggedOutOrOther += 1;
      }
    }
  }

  return {
    totalKnownRegisteredUsers: activeUsers.size,
    totalUsersWithAnyRegistration: allUsers.size,
    totalKnownRegistrations: allRegs.length,
    activeRegistrations: {
      total: activeAndroid + activeWeb,
      android: activeAndroid,
      web: activeWeb,
    },
    inactiveRegistrations: {
      total: userDisabled + invalidated + loggedOutOrOther,
      userDisabled,
      invalidated,
      loggedOutOrOther,
    },
    allowlistedTestAccounts: allowlist.length,
    legacyPushTokensCount: Array.isArray(legacyDocs) ? legacyDocs.length : null,
  };
}

export async function listAllUserProfilesMap(
  accessToken: string,
  maxDocs = 5000
): Promise<Map<string, ExtractedUserProfile>> {
  const docs = await fsListCollection(accessToken, 'users', maxDocs, USER_PROFILE_MASK_FIELDS);
  const map = new Map<string, ExtractedUserProfile>();
  for (const doc of docs) {
    const profile = extractRealUserProfile(doc);
    if (profile) {
      map.set(profile.uid, profile);
    }
  }
  return map;
}

export async function listAllUserPreferencesMap(
  accessToken: string,
  maxDocs = 5000
): Promise<Map<string, Record<string, any>>> {
  const docs = await fsListCollection(accessToken, 'user_notification_preferences', maxDocs);
  const map = new Map<string, Record<string, any>>();
  for (const doc of docs) {
    const uid = typeof doc.uid === 'string' && doc.uid ? doc.uid : doc._docId;
    if (uid) {
      map.set(uid, doc);
    }
  }
  return map;
}

// ---- Anti-Spam Delivery Stats (notification_user_delivery_stats/{uid}) ----

export async function listAllUserDeliveryStatsMap(
  accessToken: string,
  maxDocs = 5000
): Promise<Map<string, number[]>> {
  try {
    const docs = await fsListCollection(accessToken, 'notification_user_delivery_stats', maxDocs);
    const map = new Map<string, number[]>();
    for (const doc of docs) {
      const uid = typeof doc.uid === 'string' && doc.uid ? doc.uid : doc._docId;
      const arr = Array.isArray(doc.sentTimestamps)
        ? doc.sentTimestamps.filter((v: any) => typeof v === 'number' && Number.isFinite(v))
        : [];
      if (uid) map.set(uid, arr);
    }
    return map;
  } catch {
    return new Map();
  }
}

async function fsBatchCommitUpdates(
  accessToken: string,
  items: Array<{ docPath: string; fieldsObj: Record<string, any> }>
): Promise<number> {
  if (items.length === 0) return 0;
  let committed = 0;
  const chunkSize = 400;

  for (let i = 0; i < items.length; i += chunkSize) {
    const chunk = items.slice(i, i + chunkSize);
    const writes = chunk.map((item) => {
      const fields: Record<string, any> = {};
      for (const [k, v] of Object.entries(item.fieldsObj)) {
        if (v !== undefined) fields[k] = toFsValue(v);
      }
      return {
        update: {
          name: `${FIRESTORE_DOC_RESOURCE_PREFIX}/${item.docPath}`,
          fields,
        },
      };
    });

    const res = await fetch(`${FIRESTORE_BASE_URL}:commit`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ writes }),
    });
    if (!res.ok) {
      throw await buildFirestoreError(res, 'firestore_write', 'Firestore batch :commit');
    }
    committed += chunk.length;
  }

  return committed;
}

export async function recordUserNonEssentialPush(
  accessToken: string,
  uid: string,
  timestampMs: number,
  existingTimestamps: number[] = []
): Promise<void> {
  const cutoff = timestampMs - 14 * 24 * 60 * 60 * 1000;
  const pruned = existingTimestamps
    .filter((ts) => typeof ts === 'number' && ts >= cutoff)
    .concat(timestampMs)
    .slice(-30);

  await fsSetDoc(
    accessToken,
    `notification_user_delivery_stats/${encodeURIComponent(uid)}`,
    {
      uid,
      sentTimestamps: pruned,
      lastSentAt: timestampMs,
      updatedAt: timestampMs,
    }
  );
}

export async function batchRecordUserNonEssentialPushes(
  accessToken: string,
  entries: Array<{ uid: string; existingTimestamps: number[] }>,
  timestampMs: number
): Promise<void> {
  if (entries.length === 0) return;
  const cutoff = timestampMs - 14 * 24 * 60 * 60 * 1000;
  const items = entries.map((entry) => {
    const pruned = entry.existingTimestamps
      .filter((ts) => typeof ts === 'number' && ts >= cutoff)
      .concat(timestampMs)
      .slice(-30);
    return {
      docPath: `notification_user_delivery_stats/${encodeURIComponent(entry.uid)}`,
      fieldsObj: {
        uid: entry.uid,
        sentTimestamps: pruned,
        lastSentAt: timestampMs,
        updatedAt: timestampMs,
      },
    };
  });
  await fsBatchCommitUpdates(accessToken, items);
}

// ---- Authoritative Top-Level Persistent User Inbox (notification_inbox) ----

export interface InboxEntryRecord {
  id: string;
  uid: string;
  campaignId: string;
  title: string;
  body: string;
  category: string;
  destination: string;
  destinationPath: string;
  source: 'campaign' | 'test_campaign';
  createdAt: number;
  isRead: boolean;
  readAt: number | null;
}

/**
 * Deterministic ID `${uid}__${campaignId}` guarantees strictly ONE logical inbox entry
 * per user per campaign, even if the user receives push on multiple devices.
 */
export async function upsertUserInboxEntry(
  accessToken: string,
  params: Omit<InboxEntryRecord, 'id' | 'isRead' | 'readAt'>
): Promise<string> {
  const inboxId = `${params.uid}__${params.campaignId}`;
  const existing = await fsGetDoc(
    accessToken,
    `notification_inbox/${encodeURIComponent(inboxId)}`
  );
  if (existing) {
    return inboxId;
  }

  await fsSetDoc(accessToken, `notification_inbox/${encodeURIComponent(inboxId)}`, {
    id: inboxId,
    uid: params.uid,
    campaignId: params.campaignId,
    title: params.title,
    body: params.body,
    category: params.category,
    destination: params.destination,
    destinationPath: params.destinationPath,
    source: params.source,
    createdAt: params.createdAt,
    isRead: false,
    readAt: null,
  });
  return inboxId;
}

/**
 * Fast batched inbox write for newly dispatched campaigns using Firestore `:commit`
 * (writes up to 400 deterministic `${uid}__${campaignId}` entries per HTTP call).
 */
export async function batchUpsertUserInboxEntries(
  accessToken: string,
  uids: string[],
  template: Omit<InboxEntryRecord, 'id' | 'uid' | 'isRead' | 'readAt'>
): Promise<number> {
  if (uids.length === 0) return 0;
  const uniqueUids = Array.from(new Set(uids));
  const items = uniqueUids.map((uid) => {
    const inboxId = `${uid}__${template.campaignId}`;
    return {
      docPath: `notification_inbox/${encodeURIComponent(inboxId)}`,
      fieldsObj: {
        id: inboxId,
        uid,
        campaignId: template.campaignId,
        title: template.title,
        body: template.body,
        category: template.category,
        destination: template.destination,
        destinationPath: template.destinationPath,
        source: template.source,
        createdAt: template.createdAt,
        isRead: false,
        readAt: null,
      },
    };
  });
  return fsBatchCommitUpdates(accessToken, items);
}

export async function listUserInbox(
  accessToken: string,
  uid: string,
  pageSize = 20,
  cursorCreatedAt?: number
): Promise<{
  items: InboxEntryRecord[];
  unreadCount: number;
  hasMore: boolean;
  nextCursor: number | null;
}> {
  const safeLimit = Math.min(Math.max(1, pageSize), 50);
  const docs = await fsRunQuery(accessToken, {
    from: [{ collectionId: 'notification_inbox' }],
    where: {
      fieldFilter: {
        field: { fieldPath: 'uid' },
        op: 'EQUAL',
        value: { stringValue: uid },
      },
    },
    limit: 200,
  });

  const allSorted: InboxEntryRecord[] = docs
    .filter((d) => typeof d.id === 'string' && typeof d.title === 'string')
    .map((d) => ({
      id: String(d.id),
      uid: String(d.uid),
      campaignId: String(d.campaignId || ''),
      title: String(d.title),
      body: String(d.body || ''),
      category: String(d.category || 'important_updates'),
      destination: String(d.destination || 'arena'),
      destinationPath: String(d.destinationPath || '/1v1'),
      source: (d.source === 'test_campaign' ? 'test_campaign' : 'campaign') as 'campaign' | 'test_campaign',
      createdAt: Number(d.createdAt) || 0,
      isRead: d.isRead === true,
      readAt: typeof d.readAt === 'number' ? d.readAt : null,
    }))
    .sort((a, b) => b.createdAt - a.createdAt);

  const unreadCount = allSorted.filter((item) => !item.isRead).length;
  const filtered =
    typeof cursorCreatedAt === 'number' && cursorCreatedAt > 0
      ? allSorted.filter((item) => item.createdAt < cursorCreatedAt)
      : allSorted;

  const pageItems = filtered.slice(0, safeLimit);
  const hasMore = filtered.length > safeLimit;
  const nextCursor = hasMore && pageItems.length > 0 ? pageItems[pageItems.length - 1].createdAt : null;

  return { items: pageItems, unreadCount, hasMore, nextCursor };
}

export async function markInboxEntryRead(
  accessToken: string,
  uid: string,
  inboxId: string
): Promise<boolean> {
  const existing = await fsGetDoc(
    accessToken,
    `notification_inbox/${encodeURIComponent(inboxId)}`
  );
  if (!existing) return false;
  if (existing.uid !== uid) {
    throw new DeviceOwnershipError('Forbidden: Cannot update another user inbox entry.');
  }
  if (existing.isRead === true) return true;

  await fsSetDoc(
    accessToken,
    `notification_inbox/${encodeURIComponent(inboxId)}`,
    { isRead: true, readAt: Date.now() },
    ['isRead', 'readAt']
  );
  return true;
}

export async function markAllInboxRead(accessToken: string, uid: string): Promise<number> {
  const docs = await fsRunQuery(accessToken, {
    from: [{ collectionId: 'notification_inbox' }],
    where: {
      fieldFilter: {
        field: { fieldPath: 'uid' },
        op: 'EQUAL',
        value: { stringValue: uid },
      },
    },
    limit: 200,
  });

  const unread = docs.filter((d) => d.isRead !== true && typeof d.id === 'string');
  const now = Date.now();
  await Promise.all(
    unread.map((d) =>
      fsSetDoc(
        accessToken,
        `notification_inbox/${encodeURIComponent(d.id)}`,
        { isRead: true, readAt: now },
        ['isRead', 'readAt']
      ).catch(() => {})
    )
  );
  return unread.length;
}

export async function deleteInboxEntry(
  accessToken: string,
  uid: string,
  inboxId: string
): Promise<boolean> {
  const docPath = `notification_inbox/${encodeURIComponent(inboxId)}`;
  const existing = await fsGetDoc(accessToken, docPath);
  if (!existing) return false;
  if (existing.uid !== uid) {
    throw new DeviceOwnershipError('Forbidden: Cannot delete another user inbox entry.');
  }
  await fsDeleteDoc(accessToken, docPath);
  return true;
}

// ---- Campaigns, Drafts & Metrics (notification_campaigns) ----

export interface CampaignDeviceDispatchSummary {
  deviceLabel: string;
  platform: string;
  tokenFingerprint: string;
  status: 'fcm_accepted' | 'fcm_rejected';
  httpStatus: number;
  classification: string;
  fcmStatus?: string | null;
  fcmErrorCode?: string | null;
  fieldViolations?: Array<{ field: string; description: string }>;
  isolationDiagnosis?: string | null;
  minimalTokenValid?: boolean | null;
  fallbackPayloadUsed?: 'core' | 'minimal' | null;
  errorMessage: string | null;
}

export interface CampaignDiagnostics {
  totalKnownRegisteredUsers: number;
  totalKnownRegistrations: number;
  fcmAttempted: number;
  platformBreakdown: {
    android: number;
    web: number;
  };
  excludedUsersByReason: Record<string, number>;
  excludedDevicesByReason: Record<string, number>;
  diagnosticMode: boolean;
  zeroSendReason: string | null;
  deviceDispatches: CampaignDeviceDispatchSummary[];
}

export interface NotificationCampaignRecord {
  id: string;
  status: 'draft' | 'sending' | 'completed' | 'cancelled';
  scope: 'test' | 'broadcast';
  idempotencyKey: string | null;
  title: string;
  body: string;
  category: string;
  destination: string;
  destinationPath: string;
  audienceType: string;
  targetInstallationId: string | null;
  targetUid: string | null;
  platformFilter: 'both' | 'android' | 'web';
  createdByUid: string;
  createdByEmail: string;
  createdAt: number;
  updatedAt: number;
  sentAt: number | null;
  metrics: {
    eligibleUsers: number;
    eligibleDevices: number;
    pushEligibleDevices: number;
    suppressedQuietOrCap: number;
    suppressedOptOut: number;
    fcmAccepted: number;
    fcmRejected: number;
    invalidRegistrations: number;
    inboxEntriesCreated: number;
    openEvents: number;
  };
  diagnostics?: CampaignDiagnostics;
  sampleErrors?: Array<{
    platform: string;
    tokenFingerprint: string;
    classification: string;
    httpStatus: number;
    fcmStatus?: string | null;
    fcmErrorCode?: string | null;
    fieldViolations?: Array<{ field: string; description: string }>;
    isolationDiagnosis?: string | null;
    minimalTokenValid?: boolean | null;
    errorMessage: string;
  }>;
}

export async function saveNotificationCampaign(
  accessToken: string,
  campaign: NotificationCampaignRecord
): Promise<void> {
  await fsSetDoc(
    accessToken,
    `notification_campaigns/${encodeURIComponent(campaign.id)}`,
    campaign
  );
}

export async function getNotificationCampaign(
  accessToken: string,
  campaignId: string
): Promise<NotificationCampaignRecord | null> {
  const doc = await fsGetDoc(
    accessToken,
    `notification_campaigns/${encodeURIComponent(campaignId)}`
  );
  return doc ? (doc as NotificationCampaignRecord) : null;
}

export async function findCampaignByIdempotencyKey(
  accessToken: string,
  idempotencyKey: string
): Promise<NotificationCampaignRecord | null> {
  if (!idempotencyKey) return null;
  try {
    const docs = await fsRunQuery(accessToken, {
      from: [{ collectionId: 'notification_campaigns' }],
      where: {
        fieldFilter: {
          field: { fieldPath: 'idempotencyKey' },
          op: 'EQUAL',
          value: { stringValue: idempotencyKey },
        },
      },
      limit: 1,
    });
    return docs.length > 0 ? (docs[0] as NotificationCampaignRecord) : null;
  } catch {
    return null;
  }
}

export async function listNotificationCampaigns(
  accessToken: string,
  maxItems = 35
): Promise<NotificationCampaignRecord[]> {
  try {
    const docs = await fsListCollection(accessToken, 'notification_campaigns', 150);
    return docs
      .filter((d) => typeof d.id === 'string' && typeof d.title === 'string')
      .sort((a, b) => (Number(b.updatedAt) || Number(b.createdAt) || 0) - (Number(a.updatedAt) || Number(a.createdAt) || 0))
      .slice(0, maxItems) as NotificationCampaignRecord[];
  } catch {
    return [];
  }
}

export async function incrementCampaignOpenCount(
  accessToken: string,
  campaignId: string
): Promise<void> {
  if (!campaignId || !campaignId.startsWith('camp_')) return;
  try {
    const existing = await fsGetDoc(
      accessToken,
      `notification_campaigns/${encodeURIComponent(campaignId)}`
    );
    if (!existing || !existing.metrics) return;
    const nextOpens = (Number(existing.metrics.openEvents) || 0) + 1;
    await fsSetDoc(
      accessToken,
      `notification_campaigns/${encodeURIComponent(campaignId)}`,
      {
        metrics: {
          ...existing.metrics,
          openEvents: nextOpens,
        },
        updatedAt: Date.now(),
      },
      ['metrics', 'updatedAt']
    );
  } catch {
    // non-fatal
  }
}

export async function recordCampaignAuditLog(
  accessToken: string,
  entry: {
    action: string;
    actorUid: string;
    actorEmail: string;
    campaignId?: string | null;
    scope?: string;
    audienceType?: string;
    eligibleUsers?: number;
    eligibleDevices?: number;
    fcmAccepted?: number;
    fcmRejected?: number;
    inboxEntriesCreated?: number;
    globalOutboundPaused?: boolean;
    detail?: string;
  }
): Promise<void> {
  const now = Date.now();
  const auditId = `audit_${now}_${crypto.randomBytes(4).toString('hex')}`;
  await fsSetDoc(accessToken, `notification_audit_logs/${encodeURIComponent(auditId)}`, {
    id: auditId,
    ...entry,
    createdAt: now,
  });
}
