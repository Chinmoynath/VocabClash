import assert from 'node:assert/strict';
import {
  buildAndroidFcmPayload,
  buildFcmV1RequestBody,
  buildMinimalFcmPayload,
  buildWebPushFcmPayload,
  classifyFcmError,
  extractFcmErrorDetails,
  sendFcmV1Message,
  validateFcmV1RequestBody,
  type FcmSendPayload,
} from '../lib/notifications/fcmClient.js';

const SAMPLE_RAW_TOKEN =
  'fK8xYz1234567890:APA91bHun4MxP5egoKMwt2KZFBaFUH-1RYqxSampleValidLengthRegistrationToken999';

const BASE_PAYLOAD: FcmSendPayload = {
  token: SAMPLE_RAW_TOKEN,
  platform: 'web_chrome',
  title: 'VocabClash Phase A Push Test',
  body: 'Tap to verify deep-link routing and observable open-event tracking.',
  channelId: 'daily_practice',
  notificationId: 'test_1765344000000_abcd1234',
  testSendId: 'test_1765344000000_abcd1234',
  destinationKey: 'daily_challenge',
  destinationPath: '/?mode=daily',
  category: 'daily_practice',
};

let passed = 0;
async function test(name: string, fn: () => void | Promise<void>) {
  await fn();
  passed += 1;
  console.log(`PASS: ${name}`);
}

async function run() {
  await test('Web Push full payload serializes cleanly to official FCM HTTP v1 REST JSON', () => {
    const built = buildWebPushFcmPayload(BASE_PAYLOAD, false);
    const serialized = JSON.parse(JSON.stringify(built));

    assert.equal(serialized.validate_only, undefined);
    assert.equal(serialized.message.token, SAMPLE_RAW_TOKEN);
    assert.equal(serialized.message.notification.title, BASE_PAYLOAD.title);
    assert.equal(serialized.message.notification.body, BASE_PAYLOAD.body);

    // Must not contain Android config on Web Push
    assert.equal(serialized.message.android, undefined);

    // All data values must be strings & no reserved keys
    assert.ok(serialized.message.data && typeof serialized.message.data === 'object');
    for (const [k, v] of Object.entries(serialized.message.data)) {
      assert.equal(typeof v, 'string', `message.data.${k} must be string`);
      assert.notEqual(k.toLowerCase(), 'from');
      assert.notEqual(k.toLowerCase(), 'notification');
      assert.notEqual(k.toLowerCase(), 'message_type');
      assert.ok(!k.toLowerCase().startsWith('google.'));
      assert.ok(!k.toLowerCase().startsWith('gcm.'));
    }

    // Web Push headers must be string values with numeric TTL (no "s" suffix)
    assert.equal(serialized.message.webpush.headers.Urgency, 'high');
    assert.equal(serialized.message.webpush.headers.TTL, '3600');
    for (const [k, v] of Object.entries(serialized.message.webpush.headers)) {
      assert.equal(typeof v, 'string', `webpush.headers.${k} must be string`);
    }

    // Absolute HTTPS URLs required for link, icon, and badge
    assert.equal(
      serialized.message.webpush.fcm_options.link,
      'https://www.vocabclash.in/?mode=daily'
    );
    assert.equal(
      serialized.message.webpush.notification.icon,
      'https://www.vocabclash.in/icon-192.png'
    );
    assert.equal(
      serialized.message.webpush.notification.badge,
      'https://www.vocabclash.in/icon-192.png'
    );

    // REST snake_case field names only (no camelCase Admin SDK keys)
    assert.equal((serialized.message.webpush as any).fcmOptions, undefined);
    assert.equal(validateFcmV1RequestBody(serialized).length, 0);
  });

  await test('Android native full payload serializes cleanly to official FCM HTTP v1 REST JSON', () => {
    const androidInput: FcmSendPayload = {
      ...BASE_PAYLOAD,
      platform: 'android_native',
      destinationKey: 'mistake_vault',
      destinationPath: '/mistake-vault',
      channelId: 'revision_reminders',
      category: 'revision_reminders',
    };
    const built = buildAndroidFcmPayload(androidInput, false);
    const serialized = JSON.parse(JSON.stringify(built));

    assert.equal(serialized.validate_only, undefined);
    assert.equal(serialized.message.webpush, undefined);
    assert.equal(serialized.message.android.priority, 'HIGH');
    assert.equal(serialized.message.android.ttl, '3600s');
    assert.equal(serialized.message.android.notification.channel_id, 'revision_reminders');
    assert.equal(serialized.message.android.notification.click_action, undefined);
    assert.equal(serialized.message.android.notification.color, '#f59e0b');
    assert.equal((serialized.message.android.notification as any).channelId, undefined);
    assert.equal((serialized.message.android.notification as any).clickAction, undefined);
    assert.equal(validateFcmV1RequestBody(serialized).length, 0);
  });

  await test('Minimal payload + validate_only=true contains only token, title, body, and validate_only', () => {
    const built = buildFcmV1RequestBody(BASE_PAYLOAD, {
      payloadMode: 'minimal',
      validateOnly: true,
    });
    const serialized = JSON.parse(JSON.stringify(built));

    assert.equal(serialized.validate_only, true);
    assert.deepEqual(Object.keys(serialized.message).sort(), ['notification', 'token']);
    assert.equal(serialized.message.token, SAMPLE_RAW_TOKEN);
    assert.equal(serialized.message.notification.title, BASE_PAYLOAD.title);
    assert.equal(serialized.message.notification.body, BASE_PAYLOAD.body);
    assert.equal(serialized.message.data, undefined);
    assert.equal(serialized.message.webpush, undefined);
    assert.equal(serialized.message.android, undefined);
    assert.equal(validateFcmV1RequestBody(serialized).length, 0);
  });

  await test('Pre-flight validator rejects relative icon/badge URLs, hashed tokens, and malformed TTLs', () => {
    const badWeb = buildWebPushFcmPayload(BASE_PAYLOAD);
    badWeb.message.webpush!.notification.icon = '/icon-192.png';
    badWeb.message.webpush!.headers.TTL = '3600s';
    const webViolations = validateFcmV1RequestBody(badWeb);
    assert.ok(webViolations.some((v) => v.field === 'message.webpush.notification.icon'));
    assert.ok(webViolations.some((v) => v.field === 'message.webpush.headers.TTL'));

    const hashedTokenPayload = buildMinimalFcmPayload({
      ...BASE_PAYLOAD,
      token: 'a'.repeat(64),
    });
    const hashViolations = validateFcmV1RequestBody(hashedTokenPayload);
    assert.ok(hashViolations.some((v) => v.field === 'message.token'));

    const badAndroid = buildAndroidFcmPayload({ ...BASE_PAYLOAD, platform: 'android_native' });
    badAndroid.message.android!.ttl = '3600';
    const androidViolations = validateFcmV1RequestBody(badAndroid);
    assert.ok(androidViolations.some((v) => v.field === 'message.android.ttl'));
  });

  await test('extractFcmErrorDetails captures BadRequest fieldViolations, FcmError errorCode, and redacts secrets', () => {
    const mockErrorBody = {
      error: {
        code: 400,
        message: `Invalid argument. Bearer ya29.secret_oauth_token ${SAMPLE_RAW_TOKEN}`,
        status: 'INVALID_ARGUMENT',
        details: [
          {
            '@type': 'type.googleapis.com/google.rpc.BadRequest',
            fieldViolations: [
              {
                field: 'message.webpush.notification.icon',
                description: `Must be an absolute HTTPS URL (token=${SAMPLE_RAW_TOKEN})`,
              },
            ],
          },
          {
            '@type': 'type.googleapis.com/google.firebase.fcm.v1.FcmError',
            errorCode: 'INVALID_ARGUMENT',
          },
        ],
      },
    };

    const extracted = extractFcmErrorDetails(mockErrorBody, SAMPLE_RAW_TOKEN);
    assert.equal(extracted.status, 'INVALID_ARGUMENT');
    assert.equal(extracted.fcmErrorCode, 'INVALID_ARGUMENT');
    assert.equal(extracted.fieldViolations.length, 1);
    assert.equal(extracted.fieldViolations[0].field, 'message.webpush.notification.icon');
    assert.ok(!extracted.message.includes(SAMPLE_RAW_TOKEN));
    assert.ok(!extracted.message.includes('ya29.secret_oauth_token'));
    assert.ok(!extracted.fieldViolations[0].description.includes(SAMPLE_RAW_TOKEN));

    const classified = classifyFcmError(400, mockErrorBody, SAMPLE_RAW_TOKEN);
    assert.equal(classified.classification, 'payload_or_config_error');
    assert.equal(classified.shouldDeactivateToken, false);
    assert.equal(classified.fieldViolations.length, 1);
  });

  await test('classifyFcmError deactivates ONLY on confirmed UNREGISTERED / explicit invalid token', () => {
    const unregistered = classifyFcmError(404, {
      error: {
        code: 404,
        status: 'NOT_FOUND',
        message: 'Requested entity was not found.',
        details: [
          {
            '@type': 'type.googleapis.com/google.firebase.fcm.v1.FcmError',
            errorCode: 'UNREGISTERED',
          },
        ],
      },
    });
    assert.equal(unregistered.classification, 'unregistered_token');
    assert.equal(unregistered.shouldDeactivateToken, true);

    const explicitInvalidToken = classifyFcmError(400, {
      error: {
        code: 400,
        status: 'INVALID_ARGUMENT',
        message: 'The registration token is not a valid FCM registration token',
      },
    });
    assert.equal(explicitInvalidToken.classification, 'invalid_registration_token');
    assert.equal(explicitInvalidToken.shouldDeactivateToken, true);
  });

  await test('sendFcmV1Message probes minimal validate_only and automatically recovers via core fallback when minimal passes', async () => {
    const originalFetch = globalThis.fetch;
    const capturedBodies: any[] = [];
    let callIndex = 0;

    globalThis.fetch = (async (_url: any, init: any) => {
      callIndex += 1;
      capturedBodies.push(JSON.parse(String(init?.body || '{}')));
      if (callIndex === 1) {
        return new Response(
          JSON.stringify({
            error: {
              code: 400,
              message: 'Invalid argument.',
              status: 'INVALID_ARGUMENT',
              details: [
                {
                  '@type': 'type.googleapis.com/google.rpc.BadRequest',
                  fieldViolations: [
                    { field: 'message.webpush.headers', description: 'Invalid header' },
                  ],
                },
                {
                  '@type': 'type.googleapis.com/google.firebase.fcm.v1.FcmError',
                  errorCode: 'INVALID_ARGUMENT',
                },
              ],
            },
          }),
          { status: 400, headers: { 'Content-Type': 'application/json' } }
        );
      }
      return new Response(
        JSON.stringify({ name: 'projects/tactile-world-jq6d2/messages/fallback-ok' }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }) as any;

    try {
      const result = await sendFcmV1Message('fake_access_token', BASE_PAYLOAD, {
        payloadMode: 'full',
        validateOnly: false,
      });

      assert.equal(callIndex, 3);
      assert.equal(result.fcmAccepted, true);
      assert.equal(result.fallbackPayloadUsed, 'core');
      assert.equal(result.fcmMessageId, 'projects/tactile-world-jq6d2/messages/fallback-ok');
      assert.ok(result.isolationDiagnostic);
      assert.equal(result.isolationDiagnostic?.minimalAccepted, true);
      // Call 2 is validate_only=true minimal probe
      assert.equal(capturedBodies[1].validate_only, true);
      assert.equal(capturedBodies[1].message.webpush, undefined);
      assert.equal(capturedBodies[1].message.data, undefined);
      // Call 3 is live core fallback (notification + data, no webpush wrapper)
      assert.equal(capturedBodies[2].validate_only, undefined);
      assert.equal(capturedBodies[2].message.webpush, undefined);
      assert.ok(capturedBodies[2].message.data?.destination);
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  await test('sendFcmV1Message surfaces minimal-probe failure diagnosis without deactivating token on generic 400 INVALID_ARGUMENT', async () => {
    const originalFetch = globalThis.fetch;
    let callIndex = 0;

    globalThis.fetch = (async () => {
      callIndex += 1;
      return new Response(
        JSON.stringify({
          error: {
            code: 400,
            message: 'Invalid argument.',
            status: 'INVALID_ARGUMENT',
          },
        }),
        { status: 400, headers: { 'Content-Type': 'application/json' } }
      );
    }) as any;

    try {
      const result = await sendFcmV1Message('fake_access_token', { ...BASE_PAYLOAD, platform: 'web_other' }, {
        payloadMode: 'full',
        validateOnly: false,
      });

      assert.equal(callIndex, 2);
      assert.equal(result.fcmAccepted, false);
      assert.equal(result.httpStatus, 400);
      assert.equal(result.classification, 'payload_or_config_error');
      assert.equal(result.shouldDeactivateToken, false);
      assert.ok(result.isolationDiagnostic);
      assert.equal(result.isolationDiagnostic?.minimalAccepted, false);
      assert.ok(result.isolationDiagnostic?.diagnosis.includes('FAILED FCM validate_only=true'));
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  await test('sendFcmV1Message with validateOnly=true never deactivates token even on UNREGISTERED', async () => {
    const originalFetch = globalThis.fetch;
    globalThis.fetch = (async () =>
      new Response(
        JSON.stringify({
          error: {
            code: 404,
            status: 'NOT_FOUND',
            message: 'Requested entity was not found.',
            details: [
              {
                '@type': 'type.googleapis.com/google.firebase.fcm.v1.FcmError',
                errorCode: 'UNREGISTERED',
              },
            ],
          },
        }),
        { status: 404, headers: { 'Content-Type': 'application/json' } }
      )) as any;

    try {
      const result = await sendFcmV1Message('fake_access_token', BASE_PAYLOAD, {
        payloadMode: 'minimal',
        validateOnly: true,
      });
      assert.equal(result.fcmAccepted, false);
      assert.equal(result.validateOnly, true);
      assert.equal(result.shouldDeactivateToken, false);
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  console.log(`\nALL ${passed} FCM HTTP v1 REGRESSION TESTS PASSED.`);
}

run().catch((err) => {
  console.error('TEST FAILED:', err);
  process.exit(1);
});
