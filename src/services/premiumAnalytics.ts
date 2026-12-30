/**
 * Premium Conversion Analytics Funnel (Read-Only Telemetry)
 *
 * Tracks the 4 funnel events across Web (Razorpay) and Android (Google Play Billing):
 * - premium_offer_viewed: when the pricing/upgrade screen is actually visible
 * - premium_buy_clicked: when a user selects a plan and taps Buy
 * - checkout_started: when the payment provider successfully opens checkout
 * - payment_result: when the provider reports a verified success, pending, failed, or cancelled purchase
 *
 * Strict Privacy & Security Guarantees:
 * - Emits ONLY non-sensitive allowlisted parameters:
 *   platform, plan_id, price, currency, entry_point, provider, result_status (on payment_result).
 * - NEVER logs emails, payment tokens, order IDs, personal details, or raw provider errors.
 * - Uses one-way local fingerprints solely in localStorage/memory to prevent duplicate success/pending events.
 * - Read-only: NEVER grants or mutates premium entitlements.
 * - Routes exclusively through existing GA4/Firebase Analytics dispatcher (trackEvent) so events
 *   stream into GA4 DebugView and any connected Google Sheets Events export.
 */

import { SubscriptionPlanId } from '../types';
import { trackEvent } from './analyticsService';
import { isAndroidCapacitor, isAndroidTWA } from '../utils/platform';

export type PremiumAnalyticsPlatform = 'web' | 'android_capacitor' | 'android_twa';
export type PremiumAnalyticsProvider = 'razorpay' | 'google_play' | 'capacitor_google_play';
export type PremiumResultStatus = 'success' | 'pending' | 'failed' | 'cancelled';

export type PremiumEntryPoint =
  | 'top_bar'
  | 'desktop_sidebar'
  | 'arena_home'
  | 'profile_modal'
  | 'house_interstitial'
  | 'interstitial_ad'
  | 'match_summary'
  | 'ai_coach'
  | 'notification'
  | 'restore_purchases'
  | 'pending_recovery'
  | 'unknown';

export interface PremiumFunnelContext {
  planId: SubscriptionPlanId | string;
  price?: number;
  currency?: string;
  entryPoint?: PremiumEntryPoint | string;
  provider?: PremiumAnalyticsProvider | 'capacitor_google_play_unavailable' | string;
  platform?: PremiumAnalyticsPlatform;
}

interface SavedPendingCheckoutContext {
  planId: string;
  price: number;
  currency: string;
  entryPoint: PremiumEntryPoint;
  provider: PremiumAnalyticsProvider;
  platform: PremiumAnalyticsPlatform;
  startedAt: number;
  status: 'initiated' | 'pending';
}

const SUCCESS_FINGERPRINTS_KEY = 'vocabclash_ga4_pmt_success_fps_v1';
const PENDING_FINGERPRINTS_KEY = 'vocabclash_ga4_pmt_pending_fps_v1';
const PENDING_CONTEXT_KEY = 'vocabclash_ga4_pmt_pending_ctx_v1';
const MAX_STORED_FINGERPRINTS = 50;
const PENDING_CONTEXT_TTL_MS = 14 * 24 * 60 * 60 * 1000; // 14 days

const DEFAULT_PLAN_PRICES_INR: Record<string, number> = {
  monthly: 19,
  quarterly: 49,
  six_months: 89,
  annual: 139,
  lifetime: 299,
};

const VALID_ENTRY_POINTS = new Set<string>([
  'top_bar',
  'desktop_sidebar',
  'arena_home',
  'profile_modal',
  'house_interstitial',
  'interstitial_ad',
  'match_summary',
  'ai_coach',
  'notification',
  'restore_purchases',
  'pending_recovery',
  'unknown',
]);

const VALID_PLAN_IDS = new Set<string>([
  'monthly',
  'quarterly',
  'six_months',
  'annual',
  'lifetime',
]);

const inMemorySuccessFps = new Set<string>();
const inMemoryPendingFps = new Set<string>();

function getStorage(): Storage | null {
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      return window.localStorage;
    }
  } catch {
    // ignore storage access issues
  }
  return null;
}

function readStoredStringArray(key: string): string[] {
  const storage = getStorage();
  if (!storage) return [];
  try {
    const raw = storage.getItem(key);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.filter((x): x is string => typeof x === 'string') : [];
  } catch {
    return [];
  }
}

function writeStoredStringArray(key: string, items: string[]): void {
  const storage = getStorage();
  if (!storage) return;
  try {
    storage.setItem(key, JSON.stringify(items.slice(-MAX_STORED_FINGERPRINTS)));
  } catch {
    // ignore quota errors
  }
}

/**
 * Deterministic one-way local fingerprint for event deduplication.
 * Raw order IDs and purchase tokens are NEVER stored in plain text or emitted to GA4.
 */
export function computeLocalDedupeFingerprint(
  provider: string,
  planId: string,
  txKey: string
): string {
  const input = `${provider}|${planId}|${txKey}`;
  let h1 = 0x811c9dc5;
  let h2 = 0x01000193;
  for (let i = 0; i < input.length; i++) {
    const c = input.charCodeAt(i);
    h1 ^= c;
    h1 = Math.imul(h1, 0x01000193);
    h2 ^= c + i;
    h2 = Math.imul(h2, 0x85ebca6b);
  }
  return `fp_${(h1 >>> 0).toString(16)}_${(h2 >>> 0).toString(16)}`;
}

export function resolvePremiumAnalyticsPlatform(): PremiumAnalyticsPlatform {
  if (isAndroidCapacitor()) return 'android_capacitor';
  if (isAndroidTWA()) return 'android_twa';
  return 'web';
}

export function normalizePremiumAnalyticsProvider(
  provider?: string | null
): PremiumAnalyticsProvider {
  const p = String(provider || '').toLowerCase();
  if (p === 'capacitor_google_play' || p === 'capacitor_google_play_unavailable') {
    return 'capacitor_google_play';
  }
  if (p === 'google_play') {
    return isAndroidCapacitor() ? 'capacitor_google_play' : 'google_play';
  }
  if (p === 'razorpay') {
    return 'razorpay';
  }
  if (isAndroidCapacitor()) return 'capacitor_google_play';
  if (isAndroidTWA()) return 'google_play';
  return 'razorpay';
}

export function normalizePlanId(planId?: string | null): string {
  const p = String(planId || '').toLowerCase().trim();
  return VALID_PLAN_IDS.has(p) ? p : 'unknown';
}

export function normalizeEntryPoint(entryPoint?: string | null): PremiumEntryPoint {
  const e = String(entryPoint || '').toLowerCase().trim();
  return (VALID_ENTRY_POINTS.has(e) ? e : 'unknown') as PremiumEntryPoint;
}

export function resolvePriceForPlanId(planId?: string | null, explicitPrice?: number): number {
  if (typeof explicitPrice === 'number' && Number.isFinite(explicitPrice) && explicitPrice >= 0) {
    return Math.round(explicitPrice * 100) / 100;
  }
  const normalized = normalizePlanId(planId);
  return DEFAULT_PLAN_PRICES_INR[normalized] ?? 0;
}

export function normalizeCurrencyCode(currency?: string | null): string {
  const c = String(currency || 'INR').trim().toUpperCase();
  return /^[A-Z]{3}$/.test(c) ? c : 'INR';
}

/**
 * Distinguishes cancelled, pending, and failed outcomes strictly without ever returning raw error text.
 */
export function classifyPurchaseResultStatus(errorOrState: unknown): Exclude<PremiumResultStatus, 'success'> {
  let msg = '';
  let name = '';
  let numericCode: number | undefined;

  if (typeof errorOrState === 'string') {
    msg = errorOrState;
  } else if (typeof errorOrState === 'number') {
    numericCode = errorOrState;
  } else if (errorOrState && typeof errorOrState === 'object') {
    const obj = errorOrState as Record<string, any>;
    name = String(obj.name || '');
    msg = String(obj.purchaseState ?? obj.subscriptionState ?? obj.reason ?? obj.description ?? obj.message ?? '');
    if (typeof obj.code === 'number') numericCode = obj.code;
    else if (typeof obj.responseCode === 'number') numericCode = obj.responseCode;
  }

  const lower = msg.toLowerCase();
  const lowerName = name.toLowerCase();

  // Google Play Billing numeric codes: 1 = USER_CANCELED
  if (
    numericCode === 1 ||
    lowerName === 'aborterror' ||
    lower.includes('payment window closed by user') ||
    lower.includes('user_cancelled') ||
    lower.includes('user_canceled') ||
    lower.includes('user cancelled') ||
    lower.includes('user canceled') ||
    lower.includes('payment was cancelled') ||
    lower.includes('payment was canceled') ||
    lower.includes('checkout was cancelled') ||
    lower.includes('checkout was canceled') ||
    lower.includes('purchase cancelled') ||
    lower.includes('purchase canceled') ||
    lower === 'cancelled' ||
    lower === 'canceled'
  ) {
    return 'cancelled';
  }

  // Pending purchase states (must NEVER be reported as success or failed)
  if (
    lower === 'pending' ||
    lower === '2' ||
    numericCode === 2 ||
    lower.includes('subscription_state_pending') ||
    lower.includes('purchasestate: pending') ||
    lower.includes('purchase_state_pending') ||
    lower.includes('payment_pending') ||
    lower.includes('payment is pending') ||
    lower.includes('pending confirmation') ||
    lower.includes('awaiting payment') ||
    lower.includes('state: pending')
  ) {
    return 'pending';
  }

  return 'failed';
}

function buildAllowlistedPayload(
  ctx: PremiumFunnelContext,
  resultStatus?: PremiumResultStatus
): Record<string, string | number> {
  const planId = normalizePlanId(ctx.planId);
  const payload: Record<string, string | number> = {
    platform: ctx.platform || resolvePremiumAnalyticsPlatform(),
    plan_id: planId,
    price: resolvePriceForPlanId(planId, ctx.price),
    currency: normalizeCurrencyCode(ctx.currency),
    entry_point: normalizeEntryPoint(ctx.entryPoint),
    provider: normalizePremiumAnalyticsProvider(ctx.provider),
  };

  if (resultStatus) {
    payload.result_status = resultStatus;
  }

  return payload;
}

function savePendingCheckoutContext(
  ctx: PremiumFunnelContext,
  status: 'initiated' | 'pending'
): void {
  const storage = getStorage();
  if (!storage) return;
  try {
    const planId = normalizePlanId(ctx.planId);
    const existing = getSavedPendingCheckoutContext();
    const record: SavedPendingCheckoutContext = {
      planId,
      price: resolvePriceForPlanId(planId, ctx.price),
      currency: normalizeCurrencyCode(ctx.currency),
      entryPoint:
        ctx.entryPoint && ctx.entryPoint !== 'unknown'
          ? normalizeEntryPoint(ctx.entryPoint)
          : existing?.planId === planId
          ? existing.entryPoint
          : 'unknown',
      provider: normalizePremiumAnalyticsProvider(ctx.provider),
      platform: ctx.platform || resolvePremiumAnalyticsPlatform(),
      startedAt: Date.now(),
      status,
    };
    storage.setItem(PENDING_CONTEXT_KEY, JSON.stringify(record));
  } catch {
    // ignore storage errors
  }
}

export function getSavedPendingCheckoutContext(
  expectedPlanId?: string | null
): SavedPendingCheckoutContext | null {
  const storage = getStorage();
  if (!storage) return null;
  try {
    const raw = storage.getItem(PENDING_CONTEXT_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as SavedPendingCheckoutContext;
    if (!parsed || typeof parsed.startedAt !== 'number') return null;
    if (Date.now() - parsed.startedAt > PENDING_CONTEXT_TTL_MS) {
      storage.removeItem(PENDING_CONTEXT_KEY);
      return null;
    }
    if (expectedPlanId && normalizePlanId(expectedPlanId) !== normalizePlanId(parsed.planId)) {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

export function clearSavedPendingCheckoutContext(): void {
  const storage = getStorage();
  if (!storage) return;
  try {
    storage.removeItem(PENDING_CONTEXT_KEY);
  } catch {
    // ignore storage errors
  }
}

function hasFingerprint(fp: string, memSet: Set<string>, storageKey: string): boolean {
  if (memSet.has(fp)) return true;
  const stored = readStoredStringArray(storageKey);
  if (stored.includes(fp)) {
    memSet.add(fp);
    return true;
  }
  return false;
}

function recordFingerprint(fp: string, memSet: Set<string>, storageKey: string): void {
  memSet.add(fp);
  const stored = readStoredStringArray(storageKey);
  if (!stored.includes(fp)) {
    stored.push(fp);
    writeStoredStringArray(storageKey, stored);
  }
}

/**
 * 1. Fired when the pricing / upgrade screen is actually visible on screen.
 */
export function trackPremiumOfferViewed(ctx: PremiumFunnelContext): void {
  trackEvent('premium_offer_viewed', buildAllowlistedPayload(ctx));
}

/**
 * 2. Fired when a user selects a plan and taps the Buy / Upgrade button.
 */
export function trackPremiumBuyClicked(ctx: PremiumFunnelContext): void {
  trackEvent('premium_buy_clicked', buildAllowlistedPayload(ctx));
}

/**
 * 3. Fired when the payment provider successfully opens checkout / purchase sheet.
 */
export function trackCheckoutStarted(ctx: PremiumFunnelContext): void {
  savePendingCheckoutContext(ctx, 'initiated');
  trackEvent('checkout_started', buildAllowlistedPayload(ctx));
}

/**
 * 4. Fired when the payment provider reports a verified success, pending, failed, or cancelled result.
 * - Deduplicates `success` and `pending` events using a one-way local fingerprint (never sent to GA4).
 * - Clears pending checkout context after a verified `success`.
 */
export function trackPaymentResult(
  ctx: PremiumFunnelContext,
  resultStatus: PremiumResultStatus,
  dedupeKey?: string | null
): boolean {
  const provider = normalizePremiumAnalyticsProvider(ctx.provider);
  const planId = normalizePlanId(ctx.planId);

  if (resultStatus === 'success') {
    if (dedupeKey && dedupeKey.trim().length > 0) {
      const fp = computeLocalDedupeFingerprint(provider, planId, dedupeKey.trim());
      if (hasFingerprint(fp, inMemorySuccessFps, SUCCESS_FINGERPRINTS_KEY)) {
        return false; // Duplicate success suppressed
      }
      recordFingerprint(fp, inMemorySuccessFps, SUCCESS_FINGERPRINTS_KEY);
    }
    const saved = getSavedPendingCheckoutContext(planId);
    const mergedCtx: PremiumFunnelContext = {
      ...ctx,
      entryPoint:
        ctx.entryPoint && ctx.entryPoint !== 'unknown'
          ? ctx.entryPoint
          : saved?.entryPoint || 'unknown',
      price: ctx.price ?? saved?.price,
      currency: ctx.currency || saved?.currency || 'INR',
      provider,
      platform: ctx.platform || saved?.platform || resolvePremiumAnalyticsPlatform(),
    };
    clearSavedPendingCheckoutContext();
    trackEvent('payment_result', buildAllowlistedPayload(mergedCtx, 'success'));
    return true;
  }

  if (resultStatus === 'pending') {
    if (dedupeKey && dedupeKey.trim().length > 0) {
      const fp = computeLocalDedupeFingerprint(provider, planId, dedupeKey.trim());
      if (hasFingerprint(fp, inMemoryPendingFps, PENDING_FINGERPRINTS_KEY)) {
        return false; // Duplicate pending suppressed
      }
      recordFingerprint(fp, inMemoryPendingFps, PENDING_FINGERPRINTS_KEY);
    }
    savePendingCheckoutContext(ctx, 'pending');
    trackEvent('payment_result', buildAllowlistedPayload(ctx, 'pending'));
    return true;
  }

  // 'failed' or 'cancelled'
  clearSavedPendingCheckoutContext();
  trackEvent('payment_result', buildAllowlistedPayload(ctx, resultStatus));
  return true;
}

/**
 * Handles analytics attribution when a previously initiated or pending Google Play purchase
 * is verified later during restore / reconciliation.
 * Never fires for unrelated historical restores unless a matching pending/initiated context exists.
 */
export function trackRecoveredPurchaseIfPending(params: {
  planId: string;
  provider: PremiumAnalyticsProvider;
  dedupeKey?: string | null;
  price?: number;
  currency?: string;
}): boolean {
  const saved = getSavedPendingCheckoutContext(params.planId);
  if (!saved) {
    return false;
  }
  return trackPaymentResult(
    {
      planId: params.planId,
      price: params.price ?? saved.price,
      currency: params.currency || saved.currency || 'INR',
      entryPoint: saved.entryPoint !== 'unknown' ? saved.entryPoint : 'pending_recovery',
      provider: params.provider,
      platform: saved.platform,
    },
    'success',
    params.dedupeKey
  );
}

/**
 * Test-only helper to reset in-memory deduplication sets.
 */
export function resetPremiumAnalyticsStateForTests(): void {
  inMemorySuccessFps.clear();
  inMemoryPendingFps.clear();
  const storage = getStorage();
  if (storage) {
    try {
      storage.removeItem(SUCCESS_FINGERPRINTS_KEY);
      storage.removeItem(PENDING_FINGERPRINTS_KEY);
      storage.removeItem(PENDING_CONTEXT_KEY);
    } catch {
      // ignore
    }
  }
}
