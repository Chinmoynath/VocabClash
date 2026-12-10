import {
  FIREBASE_PROJECT_ID,
  PRODUCTION_ORIGIN,
  type AndroidChannelId,
} from './constants.js';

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
  fcmErrorCode: string | null;
  errorMessage: string | null;
  shouldDeactivateToken: boolean;
  attempts: number;
  deliveryNote: string;
}

const MAX_ATTEMPTS = 3;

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

function extractFcmErrorDetails(errorBody: any): {
  status: string;
  fcmErrorCode: string | null;
  message: string;
} {
  const errObj = errorBody?.error || {};
  const status = typeof errObj.status === 'string' ? errObj.status : '';
  const message = typeof errObj.message === 'string' ? errObj.message : '';
  let fcmErrorCode: string | null = null;

  if (Array.isArray(errObj.details)) {
    for (const detail of errObj.details) {
      if (
        detail &&
        typeof detail.errorCode === 'string' &&
        (String(detail['@type'] || '').includes('FcmError') || !fcmErrorCode)
      ) {
        fcmErrorCode = detail.errorCode;
      }
    }
  }

  return { status, fcmErrorCode, message };
}

/**
 * Classifies FCM HTTP v1 errors accurately:
 * - Never deactivates tokens on generic payload/configuration INVALID_ARGUMENT errors.
 * - Deactivates ONLY on confirmed UNREGISTERED, SENDER_ID_MISMATCH, or explicit invalid registration token errors.
 * - Retries ONLY transient errors (429 / 5xx / UNAVAILABLE / INTERNAL / QUOTA_EXCEEDED).
 */
export function classifyFcmError(
  httpStatus: number,
  errorBody: any
): {
  classification: FcmErrorClassification;
  fcmErrorCode: string | null;
  message: string;
  shouldDeactivateToken: boolean;
  retryable: boolean;
} {
  const { status, fcmErrorCode, message } = extractFcmErrorDetails(errorBody);
  const code = (fcmErrorCode || status || '').toUpperCase();
  const lowerMsg = message.toLowerCase();

  // 1. Confirmed unregistered token
  if (code === 'UNREGISTERED' || (httpStatus === 404 && code === 'NOT_FOUND')) {
    return {
      classification: 'unregistered_token',
      fcmErrorCode: code || 'UNREGISTERED',
      message: message || 'Device registration token is no longer registered with FCM.',
      shouldDeactivateToken: true,
      retryable: false,
    };
  }

  // 2. Sender ID mismatch (permanent token mismatch for this project)
  if (code === 'SENDER_ID_MISMATCH') {
    return {
      classification: 'sender_id_mismatch',
      fcmErrorCode: code,
      message: message || 'Registration token does not match this Firebase project sender ID.',
      shouldDeactivateToken: true,
      retryable: false,
    };
  }

  // 3. Distinguish explicit invalid registration token from malformed payload INVALID_ARGUMENT
  if (code === 'INVALID_ARGUMENT' || httpStatus === 400) {
    const isExplicitInvalidToken =
      lowerMsg.includes('registration token is not a valid fcm registration token') ||
      lowerMsg.includes('invalid registration token') ||
      lowerMsg.includes('not a valid fcm registration token') ||
      lowerMsg.includes('the registration token is not valid');

    if (isExplicitInvalidToken) {
      return {
        classification: 'invalid_registration_token',
        fcmErrorCode: code || 'INVALID_ARGUMENT',
        message: message || 'Confirmed invalid FCM registration token.',
        shouldDeactivateToken: true,
        retryable: false,
      };
    }

    return {
      classification: 'payload_or_config_error',
      fcmErrorCode: code || 'INVALID_ARGUMENT',
      message: message || 'FCM rejected message payload or field format (device token NOT deactivated).',
      shouldDeactivateToken: false,
      retryable: false,
    };
  }

  // 4. Auth / IAM permission errors (permanent until IAM fixed — never deactivate device token!)
  if (httpStatus === 401 || httpStatus === 403 || code === 'THIRD_PARTY_AUTH_ERROR' || code === 'PERMISSION_DENIED') {
    return {
      classification: 'auth_or_permission_error',
      fcmErrorCode: code || `HTTP_${httpStatus}`,
      message: message || 'FCM authorization or IAM permission error (verify roles/firebasecloudmessaging.admin).',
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
      fcmErrorCode: code || `HTTP_${httpStatus}`,
      message: message || 'Transient FCM service error.',
      shouldDeactivateToken: false,
      retryable: true,
    };
  }

  return {
    classification: 'unknown_permanent_error',
    fcmErrorCode: code || `HTTP_${httpStatus}`,
    message: message || `FCM returned HTTP ${httpStatus}.`,
    shouldDeactivateToken: false,
    retryable: false,
  };
}

export async function sendFcmV1Message(
  accessToken: string,
  payload: FcmSendPayload
): Promise<FcmSendResult> {
  const endpoint = `https://fcm.googleapis.com/v1/projects/${FIREBASE_PROJECT_ID}/messages:send`;
  const absoluteLink = `${PRODUCTION_ORIGIN}${payload.destinationPath.startsWith('/') ? payload.destinationPath : '/'}`;

  const dataMap: Record<string, string> = {
    notificationId: payload.notificationId,
    destination: payload.destinationKey,
    url: payload.destinationPath,
    category: payload.category,
    channelId: payload.channelId,
    title: payload.title,
    body: payload.body,
  };
  if (payload.testSendId) {
    dataMap.testSendId = payload.testSendId;
  }

  const fcmBody: any = {
    message: {
      token: payload.token,
      notification: {
        title: payload.title,
        body: payload.body,
      },
      data: dataMap,
    },
  };

  if (payload.platform === 'android_native') {
    fcmBody.message.android = {
      priority: 'HIGH',
      ttl: '3600s',
      notification: {
        channel_id: payload.channelId,
        icon: 'ic_stat_vocabclash',
        color: '#f59e0b',
        tag: payload.notificationId,
        sound: 'default',
        click_action: 'FCM_PLUGIN_ACTIVITY',
      },
    };
  } else {
    fcmBody.message.webpush = {
      headers: {
        Urgency: 'high',
        TTL: '3600',
      },
      notification: {
        title: payload.title,
        body: payload.body,
        icon: '/icon-192.png',
        badge: '/icon-192.png',
        tag: payload.notificationId,
      },
      fcm_options: {
        link: absoluteLink,
      },
    };
  }

  let lastResult: FcmSendResult | null = null;

  for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
    try {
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
        parsed = null;
      }

      if (res.ok) {
        return {
          fcmAccepted: true,
          fcmMessageId: typeof parsed?.name === 'string' ? parsed.name : null,
          httpStatus: res.status,
          classification: 'accepted',
          fcmErrorCode: null,
          errorMessage: null,
          shouldDeactivateToken: false,
          attempts: attempt,
          deliveryNote:
            'Accepted by FCM HTTP v1. Acceptance does not guarantee device rendering; verify on the target device and check Open Events after tapping.',
        };
      }

      const classified = classifyFcmError(res.status, parsed);
      lastResult = {
        fcmAccepted: false,
        fcmMessageId: null,
        httpStatus: res.status,
        classification: classified.classification,
        fcmErrorCode: classified.fcmErrorCode,
        errorMessage: classified.message,
        shouldDeactivateToken: classified.shouldDeactivateToken,
        attempts: attempt,
        deliveryNote: classified.shouldDeactivateToken
          ? 'FCM rejected token permanently. Registration has been deactivated.'
          : 'FCM rejected request. Device registration remains intact.',
      };

      if (!classified.retryable || attempt >= MAX_ATTEMPTS) {
        return lastResult;
      }

      const retryAfterMs = parseRetryAfterMs(res.headers.get('retry-after'));
      const baseDelay = attempt === 1 ? 500 : 1400;
      const jitter = Math.floor(Math.random() * 250);
      await sleep(retryAfterMs ?? baseDelay + jitter);
    } catch (err: any) {
      lastResult = {
        fcmAccepted: false,
        fcmMessageId: null,
        httpStatus: 0,
        classification: 'transient_error',
        fcmErrorCode: 'NETWORK_ERROR',
        errorMessage: err?.name === 'AbortError' ? 'FCM request timed out' : (err?.message || 'Network error'),
        shouldDeactivateToken: false,
        attempts: attempt,
        deliveryNote: 'Transient network error contacting FCM.',
      };

      if (attempt >= MAX_ATTEMPTS) {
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
      fcmErrorCode: 'UNKNOWN',
      errorMessage: 'FCM dispatch failed after retries',
      shouldDeactivateToken: false,
      attempts: MAX_ATTEMPTS,
      deliveryNote: 'Dispatch failed.',
    }
  );
}
