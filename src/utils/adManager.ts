import { ADS_ENABLED } from '../services/adSenseService';
import { isAndroidCapacitor } from './platform';

/**
 * =======================================================================
 * NATIVE ADMOB FEATURE FLAG (ANDROID CAPACITOR)
 * =======================================================================
 * Set to `false` to disable all native AdMob initialization, UMP consent,
 * ad preloading, and interstitial/rewarded ad presentation while keeping
 * the entire AdMob integration intact for future re-enabling.
 *
 * To re-enable AdMob in the future:
 *   Option A: Change this default to `true`:
 *     export const ADMOB_ENABLED: boolean = true;
 *   Option B: Configure in your environment/.env:
 *     VITE_ADMOB_ENABLED=true
 * =======================================================================
 */
export const ADMOB_ENABLED: boolean =
  typeof import.meta.env.VITE_ADMOB_ENABLED !== 'undefined'
    ? import.meta.env.VITE_ADMOB_ENABLED === 'true'
    : false;

/**
 * =======================================================================
 * INDEPENDENT NATIVE ADMOB BANNER FLAG (MATCH RESULTS SCREEN ONLY)
 * =======================================================================
 * Controls ONLY the anchored adaptive banner displayed on the 1v1 Match
 * Results summary screen (from the 2nd completed match onward, Android
 * Capacitor only, VIP users excluded).
 *
 * Completely independent from ADMOB_ENABLED so video interstitials and
 * rewarded ads stay disabled unless ADMOB_ENABLED is explicitly enabled.
 *
 * Emergency rollback:
 *   Set VITE_ADMOB_BANNER_ENABLED=false or change the default below to false.
 * =======================================================================
 */
export const ADMOB_BANNER_ENABLED: boolean =
  typeof import.meta.env.VITE_ADMOB_BANNER_ENABLED !== 'undefined'
    ? import.meta.env.VITE_ADMOB_BANNER_ENABLED === 'true'
    : true;

/**
 * =======================================================================
 * TEMPORARY HOUSE INTERSTITIAL FEATURE FLAG
 * =======================================================================
 * Set to `true` to use the shared VocabClash house interstitial across
 * both Web and Android (Capacitor) as a reliable interruption/promo flow.
 * 
 * When set to `false`:
 *   - House interstitial stops appearing on both Web and Android.
 *   - The original AdMob (Android) and AdSense (Web) implementations
 *     remain available for production serving when enabled.
 * =======================================================================
 */
export const USE_HOUSE_INTERSTITIAL: boolean = true;

export { ADS_ENABLED };

const STORAGE_KEY_LAST_AD = 'vocabclash_last_ad_ts_v1';
export const AD_INTERVAL_MS = 10 * 60 * 1000; // 10 minutes (600,000 ms)

/**
 * Checks whether the advertising / break system is active:
 * - On Native Android (Capacitor): Active if Native AdMob is enabled OR House Interstitial is enabled
 * - On Web: Active if House Interstitial is enabled OR AdSense is enabled
 */
export function isAdSystemActive(): boolean {
  if (isAndroidCapacitor()) {
    return ADMOB_ENABLED || USE_HOUSE_INTERSTITIAL;
  }
  return USE_HOUSE_INTERSTITIAL || ADS_ENABLED;
}

export function getLastAdTimestamp(): number {
  if (!isAdSystemActive()) return 0;
  if (typeof window === 'undefined') return 0;
  try {
    const val = localStorage.getItem(STORAGE_KEY_LAST_AD);
    if (!val) {
      // When someone first arrives, initialize to now so they get a full 10-minute grace period
      const init = Date.now();
      localStorage.setItem(STORAGE_KEY_LAST_AD, init.toString());
      return init;
    }
    return parseInt(val, 10) || 0;
  } catch {
    return Date.now();
  }
}

export function recordAdShown(): void {
  if (!isAdSystemActive()) return;
  if (typeof window === 'undefined') return;
  try {
    localStorage.setItem(STORAGE_KEY_LAST_AD, Date.now().toString());
    console.log('[AdMob:cooldown-recorded] 10-minute cooldown timestamp recorded');
  } catch {}
}

export function resetAdTimerForTest(): void {
  if (!isAdSystemActive()) return;
  if (typeof window === 'undefined') return;
  const tenMinsAgo = Date.now() - AD_INTERVAL_MS - 1000;
  try {
    localStorage.setItem(STORAGE_KEY_LAST_AD, tenMinsAgo.toString());
  } catch {}
}

export function isAdDue(isPremium: boolean, matchesPlayed?: number): boolean {
  if (!isAdSystemActive()) return false;
  if (isPremium) return false;
  // Never show an ad after or during the first duel to maximize new user retention
  if (typeof matchesPlayed === 'number' && matchesPlayed <= 1) {
    return false;
  }
  const lastAd = getLastAdTimestamp();
  const elapsed = Date.now() - lastAd;
  return elapsed >= AD_INTERVAL_MS;
}

export function getSecondsUntilNextAd(isPremium: boolean): number {
  if (!isAdSystemActive() || isPremium) return 0;
  const lastAd = getLastAdTimestamp();
  const elapsed = Date.now() - lastAd;
  const remaining = Math.max(0, AD_INTERVAL_MS - elapsed);
  return Math.ceil(remaining / 1000);
}
