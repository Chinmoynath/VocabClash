import {
  FIREBASE_PROJECT_ID,
  PRODUCTION_ORIGIN,
  type AndroidChannelId,
} from './constants.js';

export type FcmPayloadMode = 'full' | 'minimal';

export interface FcmSendPayload {
  token: string;
  platform: string;
  title: string;
  body: string;
  channelId: AndroidChannelId;
  notificationId: string;
  testSendId?: string;
  destinationKey: string;
  destinationPath: string;
  category: string;
}

export interface FcmSendOptions {
  payloadMode?: FcmPayloadMode;
  validateOnly?: boolean;
  /**
   * When true (default for full live sends), if FCM rejects with INVALID_ARGUMENT
   * (payload_or_config_error), automatically runs a read-only validate_only=true probe
   * with a minimal { token, notification: { title, body } } message to isolate whether
   * the token/config or an optional platform field caused the rejection.
   */
  runMinimalIsolationProbe?: boolean;
  /**
   * When true (default for full live sends), if FCM rejects the full platform payload with
   * 400 payload_or_config_error AND the minimal validate_only=true probe confirms the token
   * and auth are valid, automatically retries with a compatible core ({ token, notification, data })
   * or minimal ({ token, notification }) payload so delivery succeeds.
   */
  allowSafePayloadFallback?: boolean;
}

export interface FcmFieldViolation {
  field: string;
  description: string;
}

export interface SanitizedFcmErrorDetail {
  type: string;
  errorCode?: string;
  reason?: string;
  domain?: string;
  fieldViolations?: FcmFieldViolation[];
  detail?: string;
}

export interface FcmIsolationDiagnostic {
  probePayloadMode: 'minimal';
  probeValidateOnly: true;
  minimalAccepted: boolean;
  httpStatus: number;
  fcmStatus: string | null;
  fcmErrorCode: string | null;
  errorMessage: string | null;
  fieldViolations: FcmFieldViolation[];
  diagnosis: string;
}

export type FcmErrorClassification =
  | 'accepted'
  | 'unregistered_token'
  | 'invalid_registration_token'
  | 'sender_id_mismatch'
  | 'payload_or_config_error'
  | 'auth_or_permission_error'
  | 'transient_error'
  | 'unknown_permanent_error';

export interface FcmSendResult {
  fcmAccepted: boolean;
  fcmMessageId: string | null;
  httpStatus: number;
  classification: FcmErrorClassification;
  fcmStatus: string | null;
  fcmErrorCode: string | null;
  errorMessage: string | null;
  fieldViolations: FcmFieldViolation[];
  sanitizedDetails: SanitizedFcmErrorDetail[];
  payloadMode: FcmPayloadMode;
  fallbackPayloadUsed?: 'core' | 'minimal' | null;
  validateOnly: boolean;
  shouldDeactivateToken: boolean;
  attempts: number;
  deliveryNote: string;
  isolationDiagnostic: FcmIsolationDiagnostic | null;
}

export interface FcmV1RequestBody {
  validate_only?: boolean;
  message: {
    token: string;
    notification: {
      title: string;
      body: string;
    };
    data?: Record<string, string>;
    android?: {
      priority: 'HIGH' | 'NORMAL';
      ttl: string;
      notification: {
        channel_id: string;
        icon: string;
        color: string;
        tag: string;
        sound: string;
        click_action?: string;
      };
    };
    webpush?: {
      headers: Record<string, string>;
      notification: {
        title: string;
        body: string;
        icon: string;
        badge: string;
        tag: string;
      };
      fcm_options: {
        link: string;
      };
    };
  };
}

const MAX_ATTEMPTS = 3;
const DEFAULT_TTL_SECONDS = 3600;
const MAX_WEBPUSH_TTL_SECONDS = 2419200;
const ALLOWED_WEBPUSH_URGENCIES = new Set(['very-low', 'low', 'normal', 'high']);
const RESERVED_DATA_KEYS = new Set(['from', 'notification', 'message_type']);

export const DEFAULT_WEBPUSH_ICON_URL = `${PRODUCTION_ORIGIN}/icon-192.png`;
export const DEFAULT_WEBPUSH_BADGE_URL = `${PRODUCTION_ORIGIN}/icon-192.png`;

function parseRetryAfterMs(retryAfterHeader: string | null): number | null {
  if (!retryAfterHeader) return null;
  const seconds = Number(retryAfterHeader);
  if (Number.isFinite(seconds) && seconds > 0) {
    return Math.min(seconds * 1000, 5000);
  }
  const dateMs = Date.parse(retryAfterHeader);
  if (Number.isFinite(dateMs)) {
    const delta = dateMs - Date.now();
    if (delta > 0) return Math.min(delta, 5000);
  }
  return null;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export function sanitizeFcmText(raw: unknown, secretTokenToScrub?: string): string {
  if (typeof raw !== 'string') return '';
  let text = raw
    .replace(/Bearer\s+[A-Za-z0-9._~+/-]+=*/gi, 'Bearer [REDACTED]')
    .replace(/ya29\.[A-Za-z0-9._-]+/g, '[REDACTED_TOKEN]')
    .replace(/eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+/g, '[REDACTED_JWT]');

  if (secretTokenToScrub && secretTokenToScrub.trim().length >= 16) {
    const escaped = secretTokenToScrub.trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    text = text.replace(new RegExp(escaped, 'g'), '[REDACTED_FCM_TOKEN]');
  }

  return text.replace(/\s+/g, ' ').trim().slice(0, 320);
}

/**
 * Resolves a relative app path to a strictly valid absolute HTTPS URL on PRODUCTION_ORIGIN.
 */
export function resolveAbsoluteHttpsUrl(pathOrUrl: string, fallbackPath = '/'): string {
  const safePath =
    typeof pathOrUrl === 'string' && pathOrUrl.trim().startsWith('/')
      ? pathOrUrl.trim()
      : fallbackPath;
  try {
    const resolved = new URL(safePath, PRODUCTION_ORIGIN);
    if (resolved.protocol !== 'https:' || resolved.origin !== PRODUCTION_ORIGIN) {
      return new URL(fallbackPath, PRODUCTION_ORIGIN).toString();
    }
    return resolved.toString();
  } catch {
    return new URL(fallbackPath, PRODUCTION_ORIGIN).toString();
  }
}

export function isReservedFcmDataKey(key: string): boolean {
  const lower = key.toLowerCase();
  return (
    RESERVED_DATA_KEYS.has(lower) ||
    lower.startsWith('google.') ||
    lower.startsWith('gcm.')
  );
}

/**
 * Builds a strictly string-valued FCM data dictionary with no reserved/unsupported keys.
 */
export function buildSanitizedDataMap(payload: FcmSendPayload): Record<string, string> {
  const safeRelativePath =
    typeof payload.destinationPath === 'string' && payload.destinationPath.trim().startsWith('/')
      ? payload.destinationPath.trim()
      : '/';

  const rawEntries: Array<[string, string | undefined]> = [
    ['notificationId', String(payload.notificationId || '').trim()],
    ['destination', String(payload.destinationKey || 'arena').trim()],
    ['url', safeRelativePath],
    ['category', String(payload.category || payload.channelId || 'important_updates').trim()],
    ['channelId', String(payload.channelId || 'important_updates').trim()],
    ['title', String(payload.title || '').trim()],
    ['body', String(payload.body || '').trim()],
    ['testSendId', payload.testSendId ? String(payload.testSendId).trim() : undefined],
  ];

  const dataMap: Record<string, string> = {};
  for (const [k, v] of rawEntries) {
    if (!k || isReservedFcmDataKey(k)) continue;
    if (v === undefined) continue;
    dataMap[k] = String(v);
  }
  return dataMap;
}

/**
 * Minimal valid FCM HTTP v1 payload (token + title + body only) for isolating
 * token/project/auth issues from optional platform-specific payload fields.
 */
export function buildMinimalFcmPayload(
  payload: Pick<FcmSendPayload, 'token' | 'title' | 'body'>,
  validateOnly = false
): FcmV1RequestBody {
  const body: FcmV1RequestBody = {
    message: {
      token: String(payload.token || '').trim(),
      notification: {
        title: String(payload.title || '').trim(),
        body: String(payload.body || '').trim(),
      },
    },
  };
  if (validateOnly) {
    body.validate_only = true;
  }
  return body;
}

/**
 * Compatible cross-platform core FCM HTTP v1 payload (token + notification + data,
 * omitting optional webpush/android wrapper fields that strict Web Push gateways like
 * Apple Safari web.push.apple.com may reject while still preserving click-routing data).
 */
export function buildCoreFcmPayload(
  payload: FcmSendPayload,
  validateOnly = false
): FcmV1RequestBody {
  const body: FcmV1RequestBody = {
    message: {
      token: String(payload.token || '').trim(),
      notification: {
        title: String(payload.title || '').trim(),
        body: String(payload.body || '').trim(),
      },
      data: buildSanitizedDataMap(payload),
    },
  };
  if (validateOnly) {
    body.validate_only = true;
  }
  return body;
}

/**
 * Android-native FCM HTTP v1 payload (strictly snake_case REST field names, no webpush block).
 */
export function buildAndroidFcmPayload(
  payload: FcmSendPayload,
  validateOnly = false
): FcmV1RequestBody {
  const body: FcmV1RequestBody = {
    message: {
      token: String(payload.token || '').trim(),
      notification: {
        title: String(payload.title || '').trim(),
        body: String(payload.body || '').trim(),
      },
      data: buildSanitizedDataMap(payload),
      android: {
        priority: 'HIGH',
        ttl: `${DEFAULT_TTL_SECONDS}s`,
        notification: {
          channel_id: String(payload.channelId || 'important_updates').trim(),
          icon: 'ic_stat_vocabclash',
          color: '#f59e0b',
          tag: String(payload.notificationId || '').trim(),
          sound: 'default',
        },
      },
    },
  };
  if (validateOnly) {
    body.validate_only = true;
  }
  return body;
}

/**
 * Web Push FCM HTTP v1 payload:
 * - Strictly absolute HTTPS URLs for webpush.fcm_options.link, icon, and badge
 * - RFC 8030 string-only headers (Urgency, TTL in integer seconds)
 * - Strictly snake_case REST field names (fcm_options, validate_only), no android block
 */
export function buildWebPushFcmPayload(
  payload: FcmSendPayload,
  validateOnly = false
): FcmV1RequestBody {
  const absoluteLink = resolveAbsoluteHttpsUrl(payload.destinationPath, '/');
  const iconUrl = resolveAbsoluteHttpsUrl('/icon-192.png', '/icon-192.png');
  const badgeUrl = resolveAbsoluteHttpsUrl('/icon-192.png', '/icon-192.png');

  const body: FcmV1RequestBody = {
    message: {
      token: String(payload.token || '').trim(),
      notification: {
        title: String(payload.title || '').trim(),
        body: String(payload.body || '').trim(),
      },
      data: buildSanitizedDataMap(payload),
      webpush: {
        headers: {
          Urgency: 'high',
          TTL: String(DEFAULT_TTL_SECONDS),
        },
        notification: {
          title: String(payload.title || '').trim(),
          body: String(payload.body || '').trim(),
          icon: iconUrl,
          badge: badgeUrl,
          tag: String(payload.notificationId || '').trim(),
        },
        fcm_options: {
          link: absoluteLink,
        },
      },
    },
  };
  if (validateOnly) {
    body.validate_only = true;
  }
  return body;
}

export function buildFcmV1RequestBody(
  payload: FcmSendPayload,
  options: { payloadMode?: FcmPayloadMode; validateOnly?: boolean } = {}
): FcmV1RequestBody {
  const mode: FcmPayloadMode = options.payloadMode === 'minimal' ? 'minimal' : 'full';
  const validateOnly = options.validateOnly === true;

  if (mode === 'minimal') {
    return buildMinimalFcmPayload(payload, validateOnly);
  }
  if (payload.platform === 'android_native') {
    return buildAndroidFcmPayload(payload, validateOnly);
  }
  return buildWebPushFcmPayload(payload, validateOnly);
}

/**
 * Local pre-flight structural validator for outgoing FCM HTTP v1 REST payloads.
 * Returns a list of field violations (empty array when valid).
 */
export function validateFcmV1RequestBody(body: FcmV1RequestBody): FcmFieldViolation[] {
  const violations: FcmFieldViolation[] = [];
  const msg = body?.message;

  if (!msg || typeof msg !== 'object') {
    return [{ field: 'message', description: 'message object is required.' }];
  }

  const token = typeof msg.token === 'string' ? msg.token.trim() : '';
  if (token.length < 20) {
    violations.push({
      field: 'message.token',
      description: 'Raw FCM registration token must be at least 20 characters.',
    });
  } else if (token.startsWith('…') || token.startsWith('•') || /^[a-f0-9]{64}$/i.test(token)) {
    violations.push({
      field: 'message.token',
      description: 'message.token appears to be a fingerprint or SHA-256 hash instead of a raw FCM registration token.',
    });
  }

  if (!msg.notification || typeof msg.notification.title !== 'string' || !msg.notification.title.trim()) {
    violations.push({
      field: 'message.notification.title',
      description: 'Notification title must be a non-empty string.',
    });
  }
  if (!msg.notification || typeof msg.notification.body !== 'string' || !msg.notification.body.trim()) {
    violations.push({
      field: 'message.notification.body',
      description: 'Notification body must be a non-empty string.',
    });
  }

  if (msg.data !== undefined) {
    for (const [k, v] of Object.entries(msg.data)) {
      if (isReservedFcmDataKey(k)) {
        violations.push({
          field: `message.data.${k}`,
          description: `Reserved FCM data key "${k}" is not allowed.`,
        });
      }
      if (typeof v !== 'string') {
        violations.push({
          field: `message.data.${k}`,
          description: 'All message.data values must be strings.',
        });
      }
    }
  }

  if (msg.android && msg.webpush) {
    violations.push({
      field: 'message',
      description: 'Single-device sends should include either android or webpush config, not both.',
    });
  }

  if (msg.android) {
    if (!/^\d+s$/.test(msg.android.ttl)) {
      violations.push({
        field: 'message.android.ttl',
        description: 'android.ttl must be a Protobuf Duration string ending in "s" (e.g. "3600s").',
      });
    }
    if (!/^#[0-9a-fA-F]{6}$/.test(msg.android.notification.color)) {
      violations.push({
        field: 'message.android.notification.color',
        description: 'android.notification.color must use #RRGGBB format.',
      });
    }
  }

  if (msg.webpush) {
    for (const [hk, hv] of Object.entries(msg.webpush.headers || {})) {
      if (typeof hv !== 'string') {
        violations.push({
          field: `message.webpush.headers.${hk}`,
          description: 'All webpush.headers values must be strings.',
        });
      }
    }
    const ttlStr = msg.webpush.headers?.TTL;
    if (ttlStr !== undefined) {
      if (!/^\d+$/.test(ttlStr) || Number(ttlStr) > MAX_WEBPUSH_TTL_SECONDS) {
        violations.push({
          field: 'message.webpush.headers.TTL',
          description: 'webpush.headers.TTL must be an integer seconds string between 0 and 2419200.',
        });
      }
    }
    const urgency = msg.webpush.headers?.Urgency;
    if (urgency !== undefined && !ALLOWED_WEBPUSH_URGENCIES.has(urgency)) {
      violations.push({
        field: 'message.webpush.headers.Urgency',
        description: 'webpush.headers.Urgency must be one of very-low, low, normal, high.',
      });
    }

    const urlsToCheck: Array<[string, string | undefined]> = [
      ['message.webpush.fcm_options.link', msg.webpush.fcm_options?.link],
      ['message.webpush.notification.icon', msg.webpush.notification?.icon],
      ['message.webpush.notification.badge', msg.webpush.notification?.badge],
    ];
    for (const [fieldPath, urlVal] of urlsToCheck) {
      if (urlVal !== undefined) {
        try {
          const parsed = new URL(urlVal);
          if (parsed.protocol !== 'https:') {
            violations.push({
              field: fieldPath,
              description: `${fieldPath} must use an absolute https:// URL.`,
            });
          }
        } catch {
          violations.push({
            field: fieldPath,
            description: `${fieldPath} must be a valid absolute https:// URL.`,
          });
        }
      }
    }
  }

  return violations;
}

/**
 * Extracts and sanitizes the complete FCM HTTP v1 error structure:
 * - error.status
 * - error.message
 * - google.firebase.fcm.v1.FcmError errorCode
 * - google.rpc.BadRequest fieldViolations
 * - all sanitized error.details entries
 * Never exposes raw registration tokens, credentials, or auth headers.
 */
export function extractFcmErrorDetails(
  errorBody: any,
  secretTokenToScrub?: string
): {
  status: string;
  fcmErrorCode: string | null;
  message: string;
  fieldViolations: FcmFieldViolation[];
  sanitizedDetails: SanitizedFcmErrorDetail[];
} {
  const errObj = errorBody?.error || {};
  const status = typeof errObj.status === 'string' ? sanitizeFcmText(errObj.status, secretTokenToScrub).slice(0, 64) : '';
  const message = typeof errObj.message === 'string' ? sanitizeFcmText(errObj.message, secretTokenToScrub) : '';
  let fcmErrorCode: string | null = null;
  const fieldViolations: FcmFieldViolation[] = [];
  const sanitizedDetails: SanitizedFcmErrorDetail[] = [];

  if (Array.isArray(errObj.details)) {
    for (const detail of errObj.details) {
      if (!detail || typeof detail !== 'object') continue;
      const typeStr = typeof detail['@type'] === 'string' ? sanitizeFcmText(detail['@type'], secretTokenToScrub).slice(0, 120) : 'unknown';
      const entry: SanitizedFcmErrorDetail = { type: typeStr };

      if (typeof detail.errorCode === 'string') {
        const cleanCode = sanitizeFcmText(detail.errorCode, secretTokenToScrub).slice(0, 64);
        entry.errorCode = cleanCode;
        if (typeStr.includes('FcmError') || !fcmErrorCode) {
          fcmErrorCode = cleanCode;
        }
      }

      if (typeof detail.reason === 'string') {
        entry.reason = sanitizeFcmText(detail.reason, secretTokenToScrub).slice(0, 96);
      }
      if (typeof detail.domain === 'string') {
        entry.domain = sanitizeFcmText(detail.domain, secretTokenToScrub).slice(0, 96);
      }
      if (typeof detail.detail === 'string') {
        entry.detail = sanitizeFcmText(detail.detail, secretTokenToScrub);
      }

      if (Array.isArray(detail.fieldViolations)) {
        const parsedViolations: FcmFieldViolation[] = [];
        for (const fv of detail.fieldViolations) {
          if (!fv || typeof fv !== 'object') continue;
          const field = sanitizeFcmText(String(fv.field || 'unknown'), secretTokenToScrub).slice(0, 140);
          const description = sanitizeFcmText(String(fv.description || 'Invalid value'), secretTokenToScrub);
          const item = { field, description };
          parsedViolations.push(item);
          fieldViolations.push(item);
        }
        if (parsedViolations.length > 0) {
          entry.fieldViolations = parsedViolations;
        }
      }

      sanitizedDetails.push(entry);
    }
  }

  return { status, fcmErrorCode, message, fieldViolations, sanitizedDetails };
}

/**
 * Classifies FCM HTTP v1 errors accurately:
 * - Never deactivates tokens on generic payload/configuration INVALID_ARGUMENT errors.
 * - Never deactivates tokens during validate_only dry runs.
 * - Deactivates ONLY on confirmed UNREGISTERED, SENDER_ID_MISMATCH, or explicit invalid registration token errors.
 * - Retries ONLY transient errors (429 / 5xx / UNAVAILABLE / INTERNAL / QUOTA_EXCEEDED).
 */
export function classifyFcmError(
  httpStatus: number,
  errorBody: any,
  secretTokenToScrub?: string
): {
  classification: FcmErrorClassification;
  fcmStatus: string | null;
  fcmErrorCode: string | null;
  message: string;
  fieldViolations: FcmFieldViolation[];
  sanitizedDetails: SanitizedFcmErrorDetail[];
  shouldDeactivateToken: boolean;
  retryable: boolean;
} {
  const { status, fcmErrorCode, message, fieldViolations, sanitizedDetails } =
    extractFcmErrorDetails(errorBody, secretTokenToScrub);
  const code = (fcmErrorCode || status || '').toUpperCase();
  const lowerMsg = message.toLowerCase();

  // 1. Confirmed unregistered token
  if (code === 'UNREGISTERED' || (httpStatus === 404 && code === 'NOT_FOUND')) {
    return {
      classification: 'unregistered_token',
      fcmStatus: status || 'NOT_FOUND',
      fcmErrorCode: code || 'UNREGISTERED',
      message: message || 'Device registration token is no longer registered with FCM.',
      fieldViolations,
      sanitizedDetails,
      shouldDeactivateToken: true,
      retryable: false,
    };
  }

  // 2. Sender ID mismatch (permanent token mismatch for this project)
  if (code === 'SENDER_ID_MISMATCH') {
    return {
      classification: 'sender_id_mismatch',
      fcmStatus: status || 'PERMISSION_DENIED',
      fcmErrorCode: code,
      message: message || 'Registration token does not match this Firebase project sender ID.',
      fieldViolations,
      sanitizedDetails,
      shouldDeactivateToken: true,
      retryable: false,
    };
  }

  // 3. Distinguish explicit invalid registration token from malformed payload INVALID_ARGUMENT
  if (code === 'INVALID_ARGUMENT' || httpStatus === 400) {
    const tokenFieldViolationExplicit = fieldViolations.some((fv) => {
      const f = fv.field.toLowerCase();
      const d = fv.description.toLowerCase();
      return (
        f === 'message.token' &&
        (d.includes('not a valid fcm registration token') ||
          d.includes('invalid registration token') ||
          d.includes('registration token is not valid'))
      );
    });

    const isExplicitInvalidToken =
      tokenFieldViolationExplicit ||
      lowerMsg.includes('registration token is not a valid fcm registration token') ||
      lowerMsg.includes('invalid registration token') ||
      lowerMsg.includes('not a valid fcm registration token') ||
      lowerMsg.includes('the registration token is not valid');

    if (isExplicitInvalidToken) {
      return {
        classification: 'invalid_registration_token',
        fcmStatus: status || 'INVALID_ARGUMENT',
        fcmErrorCode: code || 'INVALID_ARGUMENT',
        message: message || 'Confirmed invalid FCM registration token.',
        fieldViolations,
        sanitizedDetails,
        shouldDeactivateToken: true,
        retryable: false,
      };
    }

    const violationSummary =
      fieldViolations.length > 0
        ? ` [${fieldViolations.map((v) => `${v.field}: ${v.description}`).join('; ')}]`
        : '';

    const detailTags =
      fieldViolations.length === 0 && sanitizedDetails.length > 0
        ? sanitizedDetails
            .map((d) =>
              [d.errorCode, d.reason, d.detail].filter(Boolean).join(': ')
            )
            .filter(Boolean)
            .join('; ')
        : '';
    const detailSummary = detailTags ? ` [${detailTags}]` : '';

    return {
      classification: 'payload_or_config_error',
      fcmStatus: status || 'INVALID_ARGUMENT',
      fcmErrorCode: code || 'INVALID_ARGUMENT',
      message:
        (message || 'FCM rejected message payload or field format (device token NOT deactivated).') +
        violationSummary +
        detailSummary,
      fieldViolations,
      sanitizedDetails,
      shouldDeactivateToken: false,
      retryable: false,
    };
  }

  // 4. Auth / IAM permission errors (permanent until IAM fixed — never deactivate device token!)
  if (
    httpStatus === 401 ||
    httpStatus === 403 ||
    code === 'THIRD_PARTY_AUTH_ERROR' ||
    code === 'PERMISSION_DENIED'
  ) {
    return {
      classification: 'auth_or_permission_error',
      fcmStatus: status || `HTTP_${httpStatus}`,
      fcmErrorCode: code || `HTTP_${httpStatus}`,
      message:
        message ||
        'FCM authorization or IAM permission error (verify roles/firebasecloudmessaging.admin).',
      fieldViolations,
      sanitizedDetails,
      shouldDeactivateToken: false,
      retryable: false,
    };
  }

  // 5. Transient errors eligible for bounded exponential backoff retry
  if (
    httpStatus === 429 ||
    httpStatus >= 500 ||
    code === 'UNAVAILABLE' ||
    code === 'INTERNAL' ||
    code === 'QUOTA_EXCEEDED'
  ) {
    return {
      classification: 'transient_error',
      fcmStatus: status || `HTTP_${httpStatus}`,
      fcmErrorCode: code || `HTTP_${httpStatus}`,
      message: message || 'Transient FCM service error.',
      fieldViolations,
      sanitizedDetails,
      shouldDeactivateToken: false,
      retryable: true,
    };
  }

  return {
    classification: 'unknown_permanent_error',
    fcmStatus: status || `HTTP_${httpStatus}`,
    fcmErrorCode: code || `HTTP_${httpStatus}`,
    message: message || `FCM returned HTTP ${httpStatus}.`,
    fieldViolations,
    sanitizedDetails,
    shouldDeactivateToken: false,
    retryable: false,
  };
}

async function postSingleFcmAttempt(
  endpoint: string,
  accessToken: string,
  fcmBody: FcmV1RequestBody
): Promise<{
  ok: boolean;
  httpStatus: number;
  parsed: any;
  retryAfterHeader: string | null;
}> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 8000);

  const res = await fetch(endpoint, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(fcmBody),
    signal: controller.signal,
  }).finally(() => clearTimeout(timeout));

  const rawText = await res.text();
  let parsed: any = null;
  try {
    parsed = rawText ? JSON.parse(rawText) : null;
  } catch {
    parsed = rawText ? { error: { message: sanitizeFcmText(rawText, fcmBody.message?.token) } } : null;
  }

  return {
    ok: res.ok,
    httpStatus: res.status,
    parsed,
    retryAfterHeader: res.headers.get('retry-after'),
  };
}

async function runMinimalValidateOnlyProbe(
  endpoint: string,
  accessToken: string,
  payload: FcmSendPayload
): Promise<FcmIsolationDiagnostic | null> {
  try {
    const minimalBody = buildMinimalFcmPayload(payload, true);
    const probe = await postSingleFcmAttempt(endpoint, accessToken, minimalBody);

    if (probe.ok) {
      return {
        probePayloadMode: 'minimal',
        probeValidateOnly: true,
        minimalAccepted: true,
        httpStatus: probe.httpStatus,
        fcmStatus: 'OK',
        fcmErrorCode: null,
        errorMessage: null,
        fieldViolations: [],
        diagnosis:
          'Minimal payload (token + title + body) PASSED FCM validate_only=true. Registration token and IAM auth are valid; the rejection originated from an optional platform payload field.',
      };
    }

    const classified = classifyFcmError(probe.httpStatus, probe.parsed, payload.token);
    return {
      probePayloadMode: 'minimal',
      probeValidateOnly: true,
      minimalAccepted: false,
      httpStatus: probe.httpStatus,
      fcmStatus: classified.fcmStatus,
      fcmErrorCode: classified.fcmErrorCode,
      errorMessage: classified.message,
      fieldViolations: classified.fieldViolations,
      diagnosis:
        'Even the minimal payload (token + title + body) FAILED FCM validate_only=true. This isolates the cause to the stored registration token, Firebase project/sender configuration, or FCM endpoint rather than optional webpush/android fields.',
    };
  } catch {
    return null;
  }
}

export async function sendFcmV1Message(
  accessToken: string,
  payload: FcmSendPayload,
  options: FcmSendOptions = {}
): Promise<FcmSendResult> {
  const endpoint = `https://fcm.googleapis.com/v1/projects/${FIREBASE_PROJECT_ID}/messages:send`;
  const payloadMode: FcmPayloadMode = options.payloadMode === 'minimal' ? 'minimal' : 'full';
  const validateOnly = options.validateOnly === true;
  const shouldRunIsolationProbe =
    options.runMinimalIsolationProbe !== false && payloadMode === 'full' && !validateOnly;
  const allowSafePayloadFallback =
    options.allowSafePayloadFallback !== false && payloadMode === 'full' && !validateOnly;

  const fcmBody = buildFcmV1RequestBody(payload, { payloadMode, validateOnly });

  // Local pre-flight validation prevents malformed requests from ever hitting FCM
  const localViolations = validateFcmV1RequestBody(fcmBody);
  if (localViolations.length > 0) {
    return {
      fcmAccepted: false,
      fcmMessageId: null,
      httpStatus: 400,
      classification: 'payload_or_config_error',
      fcmStatus: 'LOCAL_PREFLIGHT_INVALID_ARGUMENT',
      fcmErrorCode: 'INVALID_ARGUMENT',
      errorMessage: `Pre-flight FCM payload validation failed: ${localViolations
        .map((v) => `${v.field}: ${v.description}`)
        .join('; ')}`,
      fieldViolations: localViolations,
      sanitizedDetails: [
        {
          type: 'local.preflight.BadRequest',
          fieldViolations: localViolations,
        },
      ],
      payloadMode,
      fallbackPayloadUsed: null,
      validateOnly,
      shouldDeactivateToken: false,
      attempts: 0,
      deliveryNote: 'Blocked by local pre-flight validator before contacting FCM. Device registration remains intact.',
      isolationDiagnostic: null,
    };
  }

  let lastResult: FcmSendResult | null = null;
  const maxAttempts = validateOnly ? 1 : MAX_ATTEMPTS;

  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    try {
      const response = await postSingleFcmAttempt(endpoint, accessToken, fcmBody);

      if (response.ok) {
        return {
          fcmAccepted: true,
          fcmMessageId: typeof response.parsed?.name === 'string' ? response.parsed.name : null,
          httpStatus: response.httpStatus,
          classification: 'accepted',
          fcmStatus: 'OK',
          fcmErrorCode: null,
          errorMessage: null,
          fieldViolations: [],
          sanitizedDetails: [],
          payloadMode,
          fallbackPayloadUsed: null,
          validateOnly,
          shouldDeactivateToken: false,
          attempts: attempt,
          deliveryNote: validateOnly
            ? `FCM HTTP v1 validate_only=true PASSED (${payloadMode} payload). No notification was delivered to the device.`
            : `Accepted by FCM HTTP v1 (${payloadMode} payload). Acceptance does not guarantee device rendering; verify on the target device and check Open Events after tapping.`,
          isolationDiagnostic: null,
        };
      }

      const classified = classifyFcmError(response.httpStatus, response.parsed, payload.token);
      const shouldDeactivateToken = validateOnly ? false : classified.shouldDeactivateToken;

      let isolationDiagnostic: FcmIsolationDiagnostic | null = null;
      if (shouldRunIsolationProbe && classified.classification === 'payload_or_config_error') {
        isolationDiagnostic = await runMinimalValidateOnlyProbe(endpoint, accessToken, payload);

        // If minimal validate_only=true passed, the token and IAM config are 100% healthy and an
        // optional platform wrapper field (e.g. webpush.headers / notification / fcm_options) caused the 400.
        // Automatically retry with core ({ token, notification, data }) then minimal ({ token, notification }).
        if (allowSafePayloadFallback && isolationDiagnostic?.minimalAccepted) {
          const coreBody = buildCoreFcmPayload(payload, false);
          if (validateFcmV1RequestBody(coreBody).length === 0) {
            const coreRes = await postSingleFcmAttempt(endpoint, accessToken, coreBody).catch(() => null);
            if (coreRes?.ok) {
              return {
                fcmAccepted: true,
                fcmMessageId: typeof coreRes.parsed?.name === 'string' ? coreRes.parsed.name : null,
                httpStatus: coreRes.httpStatus,
                classification: 'accepted',
                fcmStatus: 'OK',
                fcmErrorCode: null,
                errorMessage: null,
                fieldViolations: [],
                sanitizedDetails: [],
                payloadMode,
                fallbackPayloadUsed: 'core',
                validateOnly: false,
                shouldDeactivateToken: false,
                attempts: attempt + 1,
                deliveryNote:
                  'Full platform payload returned HTTP 400; automatic safe fallback (core notification + click data) was accepted by FCM HTTP v1.',
                isolationDiagnostic,
              };
            }
          }

          const minimalLiveBody = buildMinimalFcmPayload(payload, false);
          if (validateFcmV1RequestBody(minimalLiveBody).length === 0) {
            const minRes = await postSingleFcmAttempt(endpoint, accessToken, minimalLiveBody).catch(() => null);
            if (minRes?.ok) {
              return {
                fcmAccepted: true,
                fcmMessageId: typeof minRes.parsed?.name === 'string' ? minRes.parsed.name : null,
                httpStatus: minRes.httpStatus,
                classification: 'accepted',
                fcmStatus: 'OK',
                fcmErrorCode: null,
                errorMessage: null,
                fieldViolations: [],
                sanitizedDetails: [],
                payloadMode,
                fallbackPayloadUsed: 'minimal',
                validateOnly: false,
                shouldDeactivateToken: false,
                attempts: attempt + 2,
                deliveryNote:
                  'Full platform payload returned HTTP 400; automatic minimal fallback (token + title + body) was accepted by FCM HTTP v1.',
                isolationDiagnostic,
              };
            }
          }
        }
      }

      lastResult = {
        fcmAccepted: false,
        fcmMessageId: null,
        httpStatus: response.httpStatus,
        classification: classified.classification,
        fcmStatus: classified.fcmStatus,
        fcmErrorCode: classified.fcmErrorCode,
        errorMessage: classified.message,
        fieldViolations: classified.fieldViolations,
        sanitizedDetails: classified.sanitizedDetails,
        payloadMode,
        fallbackPayloadUsed: null,
        validateOnly,
        shouldDeactivateToken,
        attempts: attempt,
        deliveryNote: shouldDeactivateToken
          ? 'FCM rejected token permanently. Registration has been deactivated.'
          : validateOnly
          ? 'FCM validate_only=true rejected request. Device registration remains intact.'
          : 'FCM rejected request. Device registration remains intact.',
        isolationDiagnostic,
      };

      if (!classified.retryable || attempt >= maxAttempts) {
        return lastResult;
      }

      const retryAfterMs = parseRetryAfterMs(response.retryAfterHeader);
      const baseDelay = attempt === 1 ? 500 : 1400;
      const jitter = Math.floor(Math.random() * 250);
      await sleep(retryAfterMs ?? baseDelay + jitter);
    } catch (err: any) {
      lastResult = {
        fcmAccepted: false,
        fcmMessageId: null,
        httpStatus: 0,
        classification: 'transient_error',
        fcmStatus: 'NETWORK_ERROR',
        fcmErrorCode: 'NETWORK_ERROR',
        errorMessage:
          err?.name === 'AbortError'
            ? 'FCM request timed out'
            : sanitizeFcmText(err?.message || 'Network error', payload.token),
        fieldViolations: [],
        sanitizedDetails: [],
        payloadMode,
        validateOnly,
        shouldDeactivateToken: false,
        attempts: attempt,
        deliveryNote: 'Transient network error contacting FCM.',
        isolationDiagnostic: null,
      };

      if (attempt >= maxAttempts) {
        return lastResult;
      }

      const baseDelay = attempt === 1 ? 500 : 1400;
      const jitter = Math.floor(Math.random() * 250);
      await sleep(baseDelay + jitter);
    }
  }

  return (
    lastResult || {
      fcmAccepted: false,
      fcmMessageId: null,
      httpStatus: 0,
      classification: 'transient_error',
      fcmStatus: 'UNKNOWN',
      fcmErrorCode: 'UNKNOWN',
      errorMessage: 'FCM dispatch failed after retries',
      fieldViolations: [],
      sanitizedDetails: [],
      payloadMode,
      validateOnly,
      shouldDeactivateToken: false,
      attempts: maxAttempts,
      deliveryNote: 'Dispatch failed.',
      isolationDiagnostic: null,
    }
  );
}
