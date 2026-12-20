import { isAndroidCapacitor } from '../utils/platform';
import { isAppBackgrounded, subscribeAppLifecycle } from '../utils/appLifecycleManager';
import { ADMOB_ENABLED, ADMOB_BANNER_ENABLED, isAdDue, recordAdShown } from '../utils/adManager';
import {
  AdMob,
  BannerAdPluginEvents,
  BannerAdPosition,
  BannerAdSize,
  InterstitialAdPluginEvents,
  AdmobConsentStatus,
} from '@capacitor-community/admob';

export { ADMOB_ENABLED, ADMOB_BANNER_ENABLED };

/**
 * =======================================================================
 * CENTRAL NATIVE ADMOB SERVICE (CAPACITOR ANDROID ONLY)
 * =======================================================================
 * Independent feature flags:
 * - ADMOB_BANNER_ENABLED: Controls ONLY the anchored adaptive banner on
 *   the 1v1 Match Results summary screen (2nd completed match onward).
 * - ADMOB_ENABLED: Controls interstitial/rewarded ads (kept FALSE so
 *   full-screen video interstitials remain completely disabled).
 *
 * Strict Guarantees:
 * - Android Capacitor only (never initializes or loads in web browsers).
 * - Uses @capacitor-community/admob >= 8.5.1 so banner insets attach to
 *   the banner's own container without overwriting Capacitor SystemBars'
 *   root DecorView OnApplyWindowInsetsListener.
 * - Single-instance banner lifecycle with generation token to prevent
 *   duplicate banners or stale async shows after navigating away.
 * - Suppressed for VIP/Premium subscribers and unhydrated subscriptions.
 * - First completed match (matchesPlayed <= 1) is always ad-free.
 * - Suppressed when device is offline.
 * - Reserves zero space when failed, hidden, or removed.
 * - Uses Google's official test banner ad unit during development.
 * =======================================================================
 */

// Production AdMob Identifiers from Project Specification
export const PROD_ADMOB_APP_ID = 'ca-app-pub-6402582146558440~1650072679';
export const PROD_ADMOB_BANNER_ID =
  import.meta.env.VITE_GOOGLE_ADMOB_UNIT_BANNER || 'ca-app-pub-6402582146558440/4292053355';
export const PROD_ADMOB_INTERSTITIAL_ID = 'ca-app-pub-6402582146558440/7224124091';

// Google Official Android Test Ad Units (Prevents accidental invalid traffic during dev/review)
export const TEST_ADMOB_BANNER_ID = 'ca-app-pub-3940256099942544/6300978111';
export const TEST_ADMOB_INTERSTITIAL_ID = 'ca-app-pub-3940256099942544/1033173712';
export const TEST_ADMOB_REWARDED_ID = 'ca-app-pub-3940256099942544/5224354917';

// Environment Switch: production builds automatically use real AdMob ads via .env.production / import.meta.env.PROD,
// while local development (npm run dev) safely uses official Google test ad units.
// Can be explicitly overridden with VITE_ADMOB_PROD=false for testing release builds.
export const IS_TEST_MODE: boolean =
  import.meta.env.VITE_ADMOB_PROD === 'false'
    ? true
    : (import.meta.env.VITE_ADMOB_PROD === 'true' || import.meta.env.PROD ? false : true);

export function getBannerAdUnitId(): string {
  return IS_TEST_MODE ? TEST_ADMOB_BANNER_ID : PROD_ADMOB_BANNER_ID;
}

export function getInterstitialAdUnitId(): string {
  return IS_TEST_MODE ? TEST_ADMOB_INTERSTITIAL_ID : PROD_ADMOB_INTERSTITIAL_ID;
}

// Service State
let isInitialized = false;
let isInitializing = false;
let isInterstitialLoaded = false;
let isPreparingInterstitial = false;
let interstitialListenersAttached = false;

// Banner Lifecycle State
let isBannerShowing = false;
let isBannerLoading = false;
let bannerListenersAttached = false;
let lifecycleListenerAttached = false;
let currentBannerHeight = 0;
let bannerGeneration = 0;
const bannerHeightListeners = new Set<(height: number) => void>();

function notifyBannerHeight(height: number): void {
  const safeHeight = Number.isFinite(height) && height > 0 ? Math.ceil(height) : 0;
  currentBannerHeight = safeHeight;
  bannerHeightListeners.forEach((cb) => {
    try {
      cb(safeHeight);
    } catch {
      // Never let a UI subscriber error disrupt ad lifecycle cleanup
    }
  });
}

/**
 * Subscribes to live native banner height changes (in dp/CSS px).
 * Emits 0 immediately when no banner is displayed, when failed, or on removal.
 */
export function subscribeBannerHeight(callback: (height: number) => void): () => void {
  bannerHeightListeners.add(callback);
  callback(currentBannerHeight);
  return () => {
    bannerHeightListeners.delete(callback);
  };
}

export function getCurrentBannerHeight(): number {
  return currentBannerHeight;
}

/**
 * Initializes AdMob SDK and UMP privacy consent on Android Capacitor.
 * Safely resolves as a no-op on web browsers or when both banner & interstitial flags are off.
 * Interstitial preloading ONLY runs when ADMOB_ENABLED is explicitly true.
 */
export async function initNativeAdMob(isPremium: boolean = false): Promise<boolean> {
  if ((!ADMOB_ENABLED && !ADMOB_BANNER_ENABLED) || !isAndroidCapacitor()) {
    return false;
  }
  if (isAppBackgrounded() || (typeof navigator !== 'undefined' && navigator.onLine === false)) {
    return false;
  }

  if (isInitialized) {
    return true;
  }

  if (isInitializing) {
    return false;
  }

  isInitializing = true;

  try {
    // 1. Google UMP Consent Gathering (if configured and required in current region)
    try {
      const consentInfo = await AdMob.requestConsentInfo();
      if (
        consentInfo.isConsentFormAvailable &&
        consentInfo.status === AdmobConsentStatus.REQUIRED
      ) {
        await AdMob.showConsentForm();
      }
    } catch (consentErr) {
      console.log('[AdMob] UMP Consent skipped or not applicable:', consentErr);
    }

    // 2. Initialize Google Mobile Ads SDK
    await AdMob.initialize({
      initializeForTesting: IS_TEST_MODE,
    });

    isInitialized = true;
    console.log(
      `[AdMob] Native AdMob initialized (testMode: ${IS_TEST_MODE}, bannerEnabled: ${ADMOB_BANNER_ENABLED}, interstitialEnabled: ${ADMOB_ENABLED})`
    );

    // Ensure no lingering native banner survives initialization without aborting an in-flight show
    if (!isBannerLoading && !isBannerShowing) {
      AdMob.removeBanner().catch(() => {});
    }

    // Setup listeners once
    attachGlobalListeners();

    // Pre-load first interstitial ONLY when global interstitial flag is explicitly enabled for free users
    if (ADMOB_ENABLED && !isPremium) {
      prepareInterstitial(false).catch((e) => {
        console.log('[AdMob] Initial interstitial prep deferred:', e);
      });
    }

    return true;
  } catch (error) {
    console.warn('[AdMob] Failed to initialize Google Mobile Ads SDK:', error);
    return false;
  } finally {
    isInitializing = false;
  }
}

function attachGlobalListeners(): void {
  if (!isAndroidCapacitor()) return;

  if (!lifecycleListenerAttached) {
    lifecycleListenerAttached = true;
    subscribeAppLifecycle(({ isForeground }) => {
      if (!isForeground && (isBannerShowing || isBannerLoading)) {
        removeNativeBanner().catch(() => {});
      }
    });
  }

  if (ADMOB_BANNER_ENABLED && !bannerListenersAttached) {
    bannerListenersAttached = true;

    AdMob.addListener(BannerAdPluginEvents.SizeChanged, (info) => {
      if (!isBannerShowing && !isBannerLoading) {
        notifyBannerHeight(0);
        return;
      }
      const nextHeight = info && typeof info.height === 'number' ? info.height : 0;
      notifyBannerHeight(nextHeight);
    });

    AdMob.addListener(BannerAdPluginEvents.Loaded, () => {
      if (!isBannerShowing && !isBannerLoading) {
        return;
      }
      isBannerLoading = false;
      isBannerShowing = true;
      console.log('[AdMob] Match result banner loaded');
    });

    AdMob.addListener(BannerAdPluginEvents.FailedToLoad, (err) => {
      console.warn('[AdMob:no-fill] Match result banner failed to load:', err);
      isBannerLoading = false;
      isBannerShowing = false;
      notifyBannerHeight(0);
    });
  }

  if (ADMOB_ENABLED && !interstitialListenersAttached) {
    interstitialListenersAttached = true;

    AdMob.addListener(InterstitialAdPluginEvents.Loaded, (info) => {
      console.log('[AdMob] Interstitial loaded:', info);
      isInterstitialLoaded = true;
      isPreparingInterstitial = false;
    });

    AdMob.addListener(InterstitialAdPluginEvents.FailedToLoad, (err) => {
      console.warn('[AdMob:no-fill] Interstitial failed to load:', err);
      isInterstitialLoaded = false;
      isPreparingInterstitial = false;
    });

    AdMob.addListener(InterstitialAdPluginEvents.Dismissed, () => {
      console.log('[AdMob] Interstitial dismissed');
      isInterstitialLoaded = false;
      // Pre-warm next interstitial only while foregrounded and online
      if (!isAppBackgrounded() && (typeof navigator === 'undefined' || navigator.onLine !== false)) {
        prepareInterstitial(false).catch(() => {});
      }
    });

    AdMob.addListener(InterstitialAdPluginEvents.FailedToShow, (err) => {
      console.warn('[AdMob:show-failed] Interstitial failed to show:', err);
      isInterstitialLoaded = false;
      // Do not enter an immediate retry loop
    });
  }
}

/**
 * Displays the anchored adaptive banner exclusively for the 1v1 Match Results screen.
 * Strictly enforces:
 * - Android Capacitor only (no-op in browsers)
 * - Independent ADMOB_BANNER_ENABLED rollback flag
 * - Subscription hydrated & non-VIP
 * - First completed match ad-free (matchesPlayed > 1)
 * - Online check
 * - Single-instance & generation-token race protection
 */
export async function showMatchResultBanner(
  isPremium: boolean,
  matchesPlayed: number,
  subscriptionHydrated: boolean = false
): Promise<boolean> {
  if (
    !ADMOB_BANNER_ENABLED ||
    !isAndroidCapacitor() ||
    !subscriptionHydrated ||
    isPremium ||
    matchesPlayed <= 1
  ) {
    await removeNativeBanner();
    return false;
  }

  // Never attempt banner loading while backgrounded or offline
  if (isAppBackgrounded() || (typeof navigator !== 'undefined' && navigator.onLine === false)) {
    await removeNativeBanner();
    return false;
  }

  // Prevent duplicate banner instances
  if (isBannerShowing || isBannerLoading) {
    return true;
  }

  const gen = ++bannerGeneration;
  isBannerLoading = true;

  try {
    const ready = await initNativeAdMob(isPremium);
    if (gen !== bannerGeneration) {
      return false;
    }
    if (!ready && !isInitialized) {
      isBannerLoading = false;
      isBannerShowing = false;
      notifyBannerHeight(0);
      return false;
    }

    attachGlobalListeners();

    // Ask plugin for expected adaptive height ahead of load so initial layout doesn't jump unnecessarily
    try {
      const size = await AdMob.getAdaptiveBannerSize();
      if (gen === bannerGeneration && size && size.height > 0) {
        notifyBannerHeight(size.height);
      }
    } catch {
      // Safe fallback: SizeChanged event will report actual height when loaded
    }

    if (gen !== bannerGeneration) {
      return false;
    }

    await AdMob.showBanner({
      adId: getBannerAdUnitId(),
      adSize: BannerAdSize.ADAPTIVE_BANNER,
      position: BannerAdPosition.BOTTOM_CENTER,
      margin: 0,
      isTesting: IS_TEST_MODE,
    });

    if (gen !== bannerGeneration) {
      // User left the results screen or became VIP while showBanner was awaiting
      try {
        await AdMob.removeBanner();
      } catch {
        // Ignore if already removed
      }
      isBannerLoading = false;
      isBannerShowing = false;
      notifyBannerHeight(0);
      return false;
    }

    isBannerShowing = true;
    isBannerLoading = false;
    return true;
  } catch (error) {
    console.warn('[AdMob:banner-failed] showMatchResultBanner error:', error);
    if (gen === bannerGeneration) {
      isBannerLoading = false;
      isBannerShowing = false;
      notifyBannerHeight(0);
    }
    return false;
  }
}

/**
 * Legacy helper retained as a no-op so no global/bottom banner can be accidentally triggered
 * outside the 1v1 Match Results screen.
 */
export async function showNativeBanner(_isPremium: boolean): Promise<boolean> {
  return false;
}

/**
 * Destroys and removes any active native banner cleanly.
 */
export async function hideNativeBanner(): Promise<void> {
  await removeNativeBanner();
}

/**
 * No-op: Banners are strictly scoped to the Match Results screen lifecycle.
 */
export async function resumeNativeBanner(_isPremium: boolean): Promise<void> {
  // No-op
}

/**
 * Destroys and cleans up any active or in-flight native banner immediately.
 */
export async function removeNativeBanner(): Promise<void> {
  bannerGeneration += 1;
  isBannerLoading = false;
  isBannerShowing = false;
  notifyBannerHeight(0);

  if (!isAndroidCapacitor()) return;
  try {
    await AdMob.removeBanner();
  } catch {
    // Ignore if not loaded or already destroyed
  }
}

/**
 * Pre-loads a native interstitial ad into memory.
 */
export async function prepareInterstitial(isPremium: boolean): Promise<boolean> {
  if (!ADMOB_ENABLED || !isAndroidCapacitor() || isPremium) {
    return false;
  }

  // Never attempt ad loading while backgrounded or offline
  if (isAppBackgrounded() || (typeof navigator !== 'undefined' && navigator.onLine === false)) {
    return false;
  }

  if (isInterstitialLoaded || isPreparingInterstitial) {
    return isInterstitialLoaded;
  }

  isPreparingInterstitial = true;

  try {
    const ready = await initNativeAdMob(isPremium);
    if (!ready && !isInitialized) {
      isPreparingInterstitial = false;
      return false;
    }

    const adId = getInterstitialAdUnitId();
    await AdMob.prepareInterstitial({
      adId,
      isTesting: IS_TEST_MODE,
    });

    isInterstitialLoaded = true;
    isPreparingInterstitial = false;
    return true;
  } catch (error) {
    console.warn('[AdMob] prepareInterstitial error:', error);
    isInterstitialLoaded = false;
    isPreparingInterstitial = false;
    return false;
  }
}

/**
 * Shows a native interstitial ad if ready, respecting frequency cooldowns.
 * Guaranteed never to throw or block product flow if unavailable.
 * Returns true if native ad actually displayed; false if unavailable/failed.
 */
export async function showNativeInterstitialIfDue(
  isPremium: boolean,
  matchesPlayed?: number,
  subscriptionHydrated: boolean = true
): Promise<boolean> {
  if (!ADMOB_ENABLED || !subscriptionHydrated || !isAndroidCapacitor() || isPremium) {
    return false;
  }
  console.log('[AdMob:trigger] Evaluating ad eligibility');

  // Never show ad if device is currently offline
  if (typeof navigator !== 'undefined' && !navigator.onLine) {
    return false;
  }

  if (typeof matchesPlayed === 'number' && matchesPlayed <= 1) {
    return false;
  }

  // Check existing cooldown and eligibility
  if (!isAdDue(isPremium, matchesPlayed)) {
    return false;
  }
  console.log('[AdMob:due] 10-minute cooldown reached');

  try {
    // If not prepared yet, attempt rapid preparation
    if (!isInterstitialLoaded) {
      console.log('[AdMob:not-ready] Interstitial not in memory, attempting load');
      const prepared = await prepareInterstitial(isPremium);
      if (!prepared || !isInterstitialLoaded) {
        console.log('[AdMob:no-fill] Interstitial could not be prepared in time');
        return false;
      }
    }

    console.log('[AdMob:show-attempt] Presenting native interstitial');
    await AdMob.showInterstitial();
    console.log('[AdMob:show-success] Native interstitial displayed successfully');
    isInterstitialLoaded = false;
    recordAdShown();
    return true;
  } catch (error) {
    console.warn('[AdMob:show-failed] showInterstitial failed to display (continuing normally):', error);
    isInterstitialLoaded = false;
    // Do not immediately loop retry here; fallback house modal handles this trigger
    return false;
  }
}

/**
 * Force shows a test interstitial (used by test buttons or debug flows).
 */
export async function showTestNativeInterstitial(): Promise<boolean> {
  if (!ADMOB_ENABLED || !isAndroidCapacitor()) return false;
  try {
    console.log('[AdMob:show-attempt] Showing test native interstitial');
    await prepareInterstitial(false);
    await AdMob.showInterstitial();
    console.log('[AdMob:show-success] Test native interstitial displayed');
    recordAdShown();
    return true;
  } catch (error) {
    console.warn('[AdMob:show-failed] showTestNativeInterstitial error:', error);
    return false;
  }
}

/**
 * Rewarded Ad Preparation (Stubs prepared per specification; no UI fabricated).
 */
export async function prepareRewardedAd(isPremium: boolean): Promise<boolean> {
  if (!ADMOB_ENABLED || !isAndroidCapacitor() || isPremium) return false;
  if (isAppBackgrounded() || (typeof navigator !== 'undefined' && navigator.onLine === false)) return false;
  try {
    const ready = await initNativeAdMob(isPremium);
    if (!ready && !isInitialized) return false;

    const adId = IS_TEST_MODE
      ? TEST_ADMOB_REWARDED_ID
      : (import.meta.env.VITE_ADMOB_REWARDED_ID || TEST_ADMOB_REWARDED_ID);

    await AdMob.prepareRewardVideoAd({
      adId,
      isTesting: IS_TEST_MODE,
    });
    return true;
  } catch (err) {
    console.warn('[AdMob] prepareRewardedAd error:', err);
    return false;
  }
}

/**
 * App lifecycle helper: Banners are completely disabled; interstitials are NEVER
 * shown on app backgrounding, resume, or switching applications.
 */
export async function handleAdMobAppStateChange(
  isActive: boolean,
  _isPremium: boolean
): Promise<void> {
  // Remove active native banner when app goes to background so no ad refresh traffic continues while hidden
  if (!isActive) {
    await removeNativeBanner();
  }
}

