import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

interface CapturedEvent {
  name: string;
  params: Record<string, any>;
}

const localStore = new Map<string, string>();
const capturedEvents: CapturedEvent[] = [];

const storageMock: Storage = {
  get length() {
    return localStore.size;
  },
  clear() {
    localStore.clear();
  },
  getItem(key: string) {
    return localStore.has(key) ? localStore.get(key)! : null;
  },
  key(index: number) {
    return Array.from(localStore.keys())[index] ?? null;
  },
  removeItem(key: string) {
    localStore.delete(key);
  },
  setItem(key: string, value: string) {
    localStore.set(key, String(value));
  },
};

const mockWindow: any = {
  localStorage: storageMock,
  sessionStorage: storageMock,
  location: {
    origin: 'https://www.vocabclash.in',
    hostname: 'www.vocabclash.in',
    href: 'https://www.vocabclash.in/?debug_mode=true',
    pathname: '/',
    search: '?debug_mode=true',
    hash: '',
  },
  dataLayer: [],
  gtag: (command: string, eventName: string, params?: Record<string, any>) => {
    if (command === 'event') {
      capturedEvents.push({ name: eventName, params: { ...(params || {}) } });
    }
  },
  Capacitor: undefined,
  matchMedia: () => ({ matches: false }),
};

(globalThis as any).localStorage = storageMock;
(globalThis as any).sessionStorage = storageMock;
(globalThis as any).window = mockWindow;
(globalThis as any).document = {
  title: 'VocabClash',
  referrer: '',
  body: { appendChild: () => undefined },
  querySelector: () => null,
  createElement: () => ({}),
};
Object.defineProperty(globalThis, 'navigator', {
  configurable: true,
  value: {
    onLine: true,
    userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)',
  },
});

// Enable GA4 debug mode flag cleanly for test assertions
localStore.set('vocabclash_analytics_debug', 'true');

import {
  classifyPurchaseResultStatus,
  computeLocalDedupeFingerprint,
  getSavedPendingCheckoutContext,
  resetPremiumAnalyticsStateForTests,
  trackCheckoutStarted,
  trackPaymentResult,
  trackPremiumBuyClicked,
  trackPremiumOfferViewed,
  trackRecoveredPurchaseIfPending,
} from '../src/services/premiumAnalytics';
import { trackEvent } from '../src/services/analyticsService';
import { openRazorpayCheckout } from '../src/services/razorpayService';
import type { SubscriptionPlan } from '../src/types';

const ALLOWED_BASE_KEYS = new Set([
  'platform',
  'plan_id',
  'price',
  'currency',
  'entry_point',
  'provider',
  'debug_mode',
]);

const ALLOWED_RESULT_KEYS = new Set([...ALLOWED_BASE_KEYS, 'result_status']);

const MOCK_PLAN: SubscriptionPlan = {
  id: 'quarterly',
  name: 'Quarterly VIP',
  price: 49,
  displayPrice: '₹49',
  perMonthPrice: '₹16/mo',
  periodDurationDays: 90,
  periodLabel: '3 months',
};

function resetAll() {
  capturedEvents.length = 0;
  resetPremiumAnalyticsStateForTests();
  localStore.delete('vclash_is_twa');
  localStore.set('vocabclash_analytics_debug', 'true');
  mockWindow.Capacitor = undefined;
  mockWindow.location.search = '?debug_mode=true';
  (globalThis as any).document.referrer = '';
  (globalThis as any).navigator.onLine = true;
}

let passed = 0;
let failed = 0;

async function test(name: string, fn: () => void | Promise<void>) {
  resetAll();
  try {
    await fn();
    passed += 1;
    console.log(`PASS: ${name}`);
  } catch (err: any) {
    failed += 1;
    console.error(`FAIL: ${name}\n  -> ${err?.stack || err?.message || err}`);
  }
}

async function run() {
  await test('Allowlisted-only params on all 4 funnel events (Web / Razorpay)', () => {
    const ctx = {
      planId: 'quarterly',
      price: 49,
      currency: 'INR',
      entryPoint: 'arena_home' as const,
      provider: 'razorpay' as const,
      // Intentionally attach unexpected sensitive fields to verify strict allowlist
      email: 'secret@example.com',
      order_id: 'order_123456',
      payment_id: 'pay_abcdef',
      purchase_token: 'tok_secret',
      signature: 'sig_xyz',
      raw_error: 'Sensitive stack trace',
      error_message: 'Bad card',
      uid: 'firebase_uid_999',
      name: 'Test Aspirant',
    } as any;

    trackPremiumOfferViewed(ctx);
    trackPremiumBuyClicked(ctx);
    trackCheckoutStarted(ctx);
    trackPaymentResult(ctx, 'success', 'pay_abcdef');

    assert.equal(capturedEvents.length, 4);
    assert.deepEqual(
      capturedEvents.map((e) => e.name),
      ['premium_offer_viewed', 'premium_buy_clicked', 'checkout_started', 'payment_result']
    );

    for (let i = 0; i < 3; i++) {
      const keys = Object.keys(capturedEvents[i].params);
      for (const k of keys) {
        assert.ok(ALLOWED_BASE_KEYS.has(k), `Unexpected key "${k}" on ${capturedEvents[i].name}`);
      }
      assert.equal(capturedEvents[i].params.platform, 'web');
      assert.equal(capturedEvents[i].params.plan_id, 'quarterly');
      assert.equal(capturedEvents[i].params.price, 49);
      assert.equal(capturedEvents[i].params.currency, 'INR');
      assert.equal(capturedEvents[i].params.entry_point, 'arena_home');
      assert.equal(capturedEvents[i].params.provider, 'razorpay');
    }

    const resultEvent = capturedEvents[3];
    for (const k of Object.keys(resultEvent.params)) {
      assert.ok(ALLOWED_RESULT_KEYS.has(k), `Unexpected key "${k}" on payment_result`);
    }
    assert.equal(resultEvent.params.result_status, 'success');

    // Confirm raw dedupeKey was never persisted in plain text in localStorage
    const allStoredValues = Array.from(localStore.values()).join(' ');
    assert.ok(!allStoredValues.includes('pay_abcdef'), 'Raw payment ID must not be stored in localStorage');
    assert.ok(!allStoredValues.includes('secret@example.com'), 'Email must not be stored in localStorage');
  });

  await test('analyticsService.trackEvent strips sensitive billing and PII keys', () => {
    trackEvent('test_sanitize_check', {
      platform: 'web',
      plan_id: 'monthly',
      email: 'user@example.com',
      order_id: 'order_secret',
      orderId: 'orderSecret2',
      payment_id: 'pay_secret',
      paymentId: 'paySecret2',
      purchase_token: 'ptok_secret',
      purchaseToken: 'ptokSecret2',
      signature: 'sig_secret',
      receipt: 'rcpt_secret',
      contact: '9999999999',
      raw_error: 'stack trace',
      error_message: 'raw message',
      token: 'jwt_secret',
      uid: 'uid_secret',
      name: 'User Name',
      innocent_email_value: 'leak@example.org',
    });

    assert.equal(capturedEvents.length, 1);
    assert.deepEqual(capturedEvents[0].params, {
      platform: 'web',
      plan_id: 'monthly',
      debug_mode: true,
    });
  });

  await test('Android TWA and Capacitor Android platform/provider mapping', () => {
    // TWA environment (android-app referrer)
    (globalThis as any).document.referrer = 'android-app://in.vocabclash.twa';
    trackPremiumOfferViewed({
      planId: 'annual',
      entryPoint: 'top_bar',
      provider: 'google_play',
    });
    assert.equal(capturedEvents[0].params.platform, 'android_twa');
    assert.equal(capturedEvents[0].params.provider, 'google_play');
    assert.equal(capturedEvents[0].params.price, 139);

    // Capacitor Android environment
    (globalThis as any).document.referrer = '';
    mockWindow.Capacitor = {
      isNativePlatform: () => true,
      getPlatform: () => 'android',
    };
    trackCheckoutStarted({
      planId: 'lifetime',
      entryPoint: 'profile_modal',
      provider: 'capacitor_google_play',
    });
    assert.equal(capturedEvents[1].params.platform, 'android_capacitor');
    assert.equal(capturedEvents[1].params.provider, 'capacitor_google_play');
    assert.equal(capturedEvents[1].params.price, 299);
  });

  await test('classifyPurchaseResultStatus accurately distinguishes cancelled, pending, and failed', () => {
    // Cancelled
    assert.equal(classifyPurchaseResultStatus({ name: 'AbortError' }), 'cancelled');
    assert.equal(classifyPurchaseResultStatus({ code: 1 }), 'cancelled');
    assert.equal(classifyPurchaseResultStatus({ responseCode: 1 }), 'cancelled');
    assert.equal(classifyPurchaseResultStatus('Payment window closed by user'), 'cancelled');
    assert.equal(classifyPurchaseResultStatus('USER_CANCELED'), 'cancelled');

    // Pending
    assert.equal(classifyPurchaseResultStatus('pending'), 'pending');
    assert.equal(classifyPurchaseResultStatus({ code: 2 }), 'pending');
    assert.equal(classifyPurchaseResultStatus({ purchaseState: 'PENDING' }), 'pending');
    assert.equal(classifyPurchaseResultStatus('State: SUBSCRIPTION_STATE_PENDING'), 'pending');
    assert.equal(classifyPurchaseResultStatus('Payment is pending confirmation on Google Play.'), 'pending');
    assert.equal(classifyPurchaseResultStatus('purchaseState: PENDING'), 'pending');

    // Failed
    assert.equal(classifyPurchaseResultStatus('Signature mismatch'), 'failed');
    assert.equal(classifyPurchaseResultStatus({ code: 6, message: 'Billing unavailable' }), 'failed');
    assert.equal(classifyPurchaseResultStatus(new Error('Network error')), 'failed');
  });

  await test('Pending stays distinct from success, keeps context, and later recovery emits success once', () => {
    const ctx = {
      planId: 'annual',
      price: 139,
      currency: 'INR',
      entryPoint: 'match_summary' as const,
      provider: 'capacitor_google_play' as const,
      platform: 'android_capacitor' as const,
    };

    trackCheckoutStarted(ctx);
    const pendingSent1 = trackPaymentResult(ctx, 'pending', 'GPA.1234-PENDING');
    const pendingSent2 = trackPaymentResult(ctx, 'pending', 'GPA.1234-PENDING');

    assert.equal(pendingSent1, true);
    assert.equal(pendingSent2, false, 'Duplicate pending event must be suppressed');

    const saved = getSavedPendingCheckoutContext('annual');
    assert.ok(saved, 'Pending checkout context must remain saved while payment is pending');
    assert.equal(saved!.status, 'pending');
    assert.equal(saved!.entryPoint, 'match_summary');

    // Later purchase finishes and is recovered during restore/reconciliation
    const recovered1 = trackRecoveredPurchaseIfPending({
      planId: 'annual',
      provider: 'capacitor_google_play',
      dedupeKey: 'GPA.1234-PENDING',
    });
    assert.equal(recovered1, true, 'Recovered purchase must emit success event');
    assert.equal(getSavedPendingCheckoutContext('annual'), null, 'Pending context must be cleared after success');

    // Duplicate recovery / repeat callback with same key must be suppressed
    const recovered2 = trackRecoveredPurchaseIfPending({
      planId: 'annual',
      provider: 'capacitor_google_play',
      dedupeKey: 'GPA.1234-PENDING',
    });
    assert.equal(recovered2, false);

    const directDup = trackPaymentResult(ctx, 'success', 'GPA.1234-PENDING');
    assert.equal(directDup, false, 'Duplicate success event with same dedupeKey must be suppressed');

    assert.deepEqual(
      capturedEvents.map((e) => [e.name, e.params.result_status]),
      [
        ['checkout_started', undefined],
        ['payment_result', 'pending'],
        ['payment_result', 'success'],
      ]
    );
    assert.equal(capturedEvents[2].params.entry_point, 'match_summary');
    assert.equal(capturedEvents[2].params.price, 139);
    assert.equal(capturedEvents[2].params.platform, 'android_capacitor');
  });

  await test('Unrelated historical restore does NOT emit a fake payment_result', () => {
    const sent = trackRecoveredPurchaseIfPending({
      planId: 'monthly',
      provider: 'google_play',
      dedupeKey: 'GPA.OLD-RESTORE-1',
    });
    assert.equal(sent, false);
    assert.equal(capturedEvents.length, 0);
  });

  await test('computeLocalDedupeFingerprint is deterministic and opaque', () => {
    const token = 'very-sensitive-play-purchase-token-xyz';
    const fp1 = computeLocalDedupeFingerprint('google_play', 'annual', token);
    const fp2 = computeLocalDedupeFingerprint('google_play', 'annual', token);
    const fp3 = computeLocalDedupeFingerprint('razorpay', 'annual', token);
    assert.equal(fp1, fp2);
    assert.notEqual(fp1, fp3);
    assert.ok(!fp1.includes(token));
    assert.ok(fp1.startsWith('fp_'));
  });

  await test('openRazorpayCheckout: emits checkout_started after open() and prevents double-emit on failed -> dismiss', async () => {
    let capturedOptions: any = null;
    const listeners: Record<string, (arg: any) => void> = {};

    mockWindow.Razorpay = class MockRazorpay {
      constructor(opts: any) {
        capturedOptions = opts;
      }
      on(event: string, cb: (arg: any) => void) {
        listeners[event] = cb;
      }
      open() {
        // simulate checkout opened cleanly
      }
    };

    const errors: any[] = [];
    await openRazorpayCheckout({
      plan: MOCK_PLAN,
      order: { id: 'order_client_mock_1', amount: 4900, currency: 'INR', keyId: 'rzp_test_123' },
      entryPoint: 'desktop_sidebar',
      onSuccess: () => undefined,
      onError: (err) => errors.push(err),
    });

    assert.equal(capturedEvents.length, 1);
    assert.equal(capturedEvents[0].name, 'checkout_started');
    assert.equal(capturedEvents[0].params.platform, 'web');
    assert.equal(capturedEvents[0].params.entry_point, 'desktop_sidebar');
    assert.equal(capturedEvents[0].params.provider, 'razorpay');

    // Simulate gateway failure followed immediately by modal dismiss
    listeners['payment.failed']({ error: { description: 'Card declined by issuer' } });
    capturedOptions.modal.ondismiss();

    assert.equal(capturedEvents.length, 2, 'payment.failed + ondismiss must emit only one payment_result');
    assert.equal(capturedEvents[1].name, 'payment_result');
    assert.equal(capturedEvents[1].params.result_status, 'failed');
    assert.equal(JSON.stringify(capturedEvents).includes('Card declined'), false, 'Raw provider error must not be logged');
    assert.equal(errors.length, 2);
  });

  await test('openRazorpayCheckout: dismiss emits cancelled, throw on open() suppresses checkout_started', async () => {
    // Case 1: open() throws -> no checkout_started or payment_result
    mockWindow.Razorpay = class ThrowingRazorpay {
      constructor() {}
      on() {}
      open() {
        throw new Error('SDK init crash');
      }
    };

    let throwCaught = false;
    await openRazorpayCheckout({
      plan: MOCK_PLAN,
      order: { id: 'order_client_mock_2', amount: 4900, currency: 'INR', keyId: 'rzp_test_123' },
      entryPoint: 'top_bar',
      onSuccess: () => undefined,
      onError: () => { throwCaught = true; },
    });
    assert.equal(throwCaught, true);
    assert.equal(capturedEvents.length, 0);

    // Case 2: open() succeeds, user dismisses -> cancelled
    let dismissOptions: any = null;
    mockWindow.Razorpay = class DismissRazorpay {
      constructor(opts: any) { dismissOptions = opts; }
      on() {}
      open() {}
    };
    await openRazorpayCheckout({
      plan: MOCK_PLAN,
      order: { id: 'order_client_mock_3', amount: 4900, currency: 'INR', keyId: 'rzp_test_123' },
      entryPoint: 'top_bar',
      onSuccess: () => undefined,
      onError: () => undefined,
    });
    dismissOptions.modal.ondismiss();

    assert.deepEqual(
      capturedEvents.map((e) => [e.name, e.params.result_status]),
      [
        ['checkout_started', undefined],
        ['payment_result', 'cancelled'],
      ]
    );
  });

  await test('openRazorpayCheckout: pending handler emits pending, duplicate success suppressed', async () => {
    let opts: any = null;
    mockWindow.Razorpay = class HandlerRazorpay {
      constructor(o: any) { opts = o; }
      on() {}
      open() {}
    };

    await openRazorpayCheckout({
      plan: MOCK_PLAN,
      order: { id: 'order_client_mock_4', amount: 4900, currency: 'INR', keyId: 'rzp_test_123' },
      entryPoint: 'ai_coach',
      onSuccess: () => undefined,
      onError: () => undefined,
    });
    await opts.handler({ razorpay_payment_id: 'pay_pend_1', status: 'pending' });
    assert.equal(capturedEvents[1].params.result_status, 'pending');

    // Second checkout attempt completing with same payment ID twice
    let opts2: any = null;
    mockWindow.Razorpay = class HandlerRazorpay2 {
      constructor(o: any) { opts2 = o; }
      on() {}
      open() {}
    };
    await openRazorpayCheckout({
      plan: MOCK_PLAN,
      order: { id: 'order_client_mock_5', amount: 4900, currency: 'INR', keyId: 'rzp_test_123' },
      entryPoint: 'ai_coach',
      onSuccess: () => undefined,
      onError: () => undefined,
    });
    await opts2.handler({ razorpay_payment_id: 'pay_ok_1' });
    // Repeating same payment ID in a third attempt must suppress duplicate success
    let opts3: any = null;
    mockWindow.Razorpay = class HandlerRazorpay3 {
      constructor(o: any) { opts3 = o; }
      on() {}
      open() {}
    };
    await openRazorpayCheckout({
      plan: MOCK_PLAN,
      order: { id: 'order_client_mock_6', amount: 4900, currency: 'INR', keyId: 'rzp_test_123' },
      entryPoint: 'ai_coach',
      onSuccess: () => undefined,
      onError: () => undefined,
    });
    await opts3.handler({ razorpay_payment_id: 'pay_ok_1' });

    const successEvents = capturedEvents.filter(
      (e) => e.name === 'payment_result' && e.params.result_status === 'success'
    );
    assert.equal(successEvents.length, 1, 'Duplicate success for same Razorpay payment ID must be suppressed');
  });

  await test('Static wiring check: PremiumModal & App pass entryPoint and avoid side effects', () => {
    const modalSrc = fs.readFileSync(path.resolve('src/components/PremiumModal.tsx'), 'utf8');
    assert.ok(modalSrc.includes('trackPremiumOfferViewed'), 'PremiumModal must emit premium_offer_viewed');
    assert.ok(modalSrc.includes('trackPremiumBuyClicked'), 'PremiumModal must emit premium_buy_clicked');
    const handlePurchaseIdx = modalSrc.indexOf('const handlePurchase = async () =>');
    assert.ok(handlePurchaseIdx > -1, 'PremiumModal must define handlePurchase');
    const handlePurchaseSrc = modalSrc.slice(handlePurchaseIdx);
    const buyClickedIdx = handlePurchaseSrc.indexOf('trackPremiumBuyClicked(');
    const authGateIdx = handlePurchaseSrc.indexOf('if (!currentUser || isGuestOrAnonymousUser(currentUser))');
    assert.ok(buyClickedIdx > -1, 'handlePurchase must call trackPremiumBuyClicked');
    assert.ok(authGateIdx > -1, 'handlePurchase must retain auth gate check');
    assert.ok(
      buyClickedIdx < authGateIdx,
      'premium_buy_clicked should fire before auth gate so pre-checkout drop-offs are tracked'
    );
    assert.ok(modalSrc.includes('entryPoint'), 'PremiumModal must forward entryPoint to purchasePlan');

    const appSrc = fs.readFileSync(path.resolve('src/App.tsx'), 'utf8');
    assert.ok(appSrc.includes('entryPoint={premiumEntryPoint}'), 'App must pass entryPoint to PremiumModal');
    const directOpens = appSrc.match(/setShowPremiumModal\(true\)/g) || [];
    assert.equal(directOpens.length, 1, 'Only openPremiumModal should call setShowPremiumModal(true) in App.tsx');

    const paSrc = fs.readFileSync(path.resolve('src/services/premiumAnalytics.ts'), 'utf8');
    assert.ok(!paSrc.includes('firestore') && !paSrc.includes('setSubscription'), 'premiumAnalytics must remain strictly read-only telemetry');
  });

  console.log(`\nSummary: ${passed} passed, ${failed} failed`);
  if (failed > 0) {
    process.exit(1);
  }
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
