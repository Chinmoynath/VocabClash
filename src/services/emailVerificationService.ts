import {
  ActionCodeSettings,
  EmailAuthProvider,
  GoogleAuthProvider,
  User as FirebaseUser,
  applyActionCode,
  reauthenticateWithCredential,
  reauthenticateWithPopup,
  sendEmailVerification,
  verifyBeforeUpdateEmail,
} from 'firebase/auth';
import { auth } from './firebaseService';
import { validateProperEmail } from '../utils/emailValidator';
import { isAndroidCapacitor } from '../utils/platform';

export const RESEND_COOLDOWN_SECONDS = 60;
const COOLDOWN_STORAGE_PREFIX = 'vclash_email_verif_cooldown_';
const LAST_SEND_STATUS_PREFIX = 'vclash_email_verif_status_';
const PENDING_EMAIL_CHANGE_PREFIX = 'vclash_pending_email_change_';
const DISMISSED_BANNER_PREFIX = 'vclash_verif_banner_dismissed_';

export type EmailVerificationErrorKind =
  | 'expired_link'
  | 'invalid_link'
  | 'rate_limited'
  | 'network_error'
  | 'requires_recent_login'
  | 'wrong_password'
  | 'email_in_use'
  | 'invalid_email'
  | 'duplicate_request'
  | 'cooldown_active'
  | 'already_verified'
  | 'unknown';

export interface EmailVerificationResult {
  success: boolean;
  alreadyVerified?: boolean;
  cooldownRemainingSec?: number;
  errorKind?: EmailVerificationErrorKind;
  message?: string;
}

export interface ReloadVerificationResult {
  verified: boolean;
  email: string | null;
  user: FirebaseUser | null;
  refreshedToken: boolean;
  errorKind?: EmailVerificationErrorKind;
  message?: string;
}

export interface IncomingEmailActionResult {
  handled: boolean;
  success: boolean;
  mode?: string;
  verified?: boolean;
  errorKind?: EmailVerificationErrorKind;
  message?: string;
}

const inFlightVerificationSend = new Map<string, Promise<EmailVerificationResult>>();
const inFlightReloadMap = new Map<string, Promise<ReloadVerificationResult>>();

/**
 * Returns true if the Firebase user is an anonymous or internal transient guest session
 * (not a real email/password or Google account).
 */
export function isGuestOrAnonymousUser(user: FirebaseUser | null | undefined): boolean {
  if (!user) return true;
  if (user.isAnonymous) return true;
  const email = (user.email || '').trim().toLowerCase();
  if (email.endsWith('@guest.vocabclash.internal')) return true;
  return false;
}

/**
 * Returns true ONLY if the user is signed into a non-guest account whose trusted
 * Firebase `emailVerified` flag is false.
 * Google Sign-In users always have `emailVerified === true`, so they return false.
 */
export function needsEmailVerification(user: FirebaseUser | null | undefined): boolean {
  if (!user) return false;
  if (isGuestOrAnonymousUser(user)) return false;
  return user.emailVerified !== true;
}

/**
 * Returns true if the user has a password provider attached (email/password account).
 */
export function hasPasswordProvider(user: FirebaseUser | null | undefined): boolean {
  if (!user || !Array.isArray(user.providerData)) return false;
  return user.providerData.some((p) => p?.providerId === 'password');
}

/**
 * Builds ActionCodeSettings without using deprecated Firebase Dynamic Links.
 * On Capacitor Android (`https://localhost` WebView) or local dev origins, targets
 * production web domain (`https://www.vocabclash.in`) so external browser opens cleanly.
 */
export function buildSafeActionCodeSettings(): ActionCodeSettings | undefined {
  if (typeof window === 'undefined') {
    return {
      url: 'https://www.vocabclash.in/?verifiedEmail=1',
      handleCodeInApp: false,
    };
  }

  const origin = window.location.origin || '';
  const hostname = window.location.hostname || '';
  const isCapacitor = isAndroidCapacitor();

  if (
    !isCapacitor &&
    (hostname === 'www.vocabclash.in' || hostname === 'vocabclash.in')
  ) {
    return {
      url: `${origin}/?verifiedEmail=1`,
      handleCodeInApp: false,
    };
  }

  // Capacitor Android (`https://localhost`) or preview origins:
  // Use canonical production web continue URL; never use dynamicLinkDomain (deprecated).
  return {
    url: 'https://www.vocabclash.in/?verifiedEmail=1',
    handleCodeInApp: false,
  };
}

export function mapEmailVerificationError(error: any): {
  kind: EmailVerificationErrorKind;
  message: string;
} {
  const code = String(error?.code || '').toLowerCase();
  const msg = String(error?.message || error || '').toLowerCase();

  if (code.includes('expired-action-code') || msg.includes('expired-action-code')) {
    return {
      kind: 'expired_link',
      message: 'This verification link has expired. Please tap "Resend verification email" to get a fresh link.',
    };
  }

  if (
    code.includes('invalid-action-code') ||
    msg.includes('invalid-action-code') ||
    code.includes('user-token-expired')
  ) {
    return {
      kind: 'invalid_link',
      message: 'This verification link is invalid or has already been used. Tap "I\'ve verified my email" or request a new link.',
    };
  }

  if (
    code.includes('too-many-requests') ||
    msg.includes('too-many-requests') ||
    msg.includes('quota') ||
    msg.includes('rate limit')
  ) {
    return {
      kind: 'rate_limited',
      message: 'Too many verification requests sent recently. Please wait a minute and check your inbox (including Spam/Promotions).',
    };
  }

  if (
    code.includes('network-request-failed') ||
    msg.includes('network-request-failed') ||
    msg.includes('failed to fetch') ||
    msg.includes('offline')
  ) {
    return {
      kind: 'network_error',
      message: 'Network connection error while contacting Firebase. Please check your internet and try again.',
    };
  }

  if (code.includes('requires-recent-login') || msg.includes('requires-recent-login')) {
    return {
      kind: 'requires_recent_login',
      message: 'For your security, please enter your current password to confirm this email change.',
    };
  }

  if (
    code.includes('wrong-password') ||
    code.includes('invalid-credential') ||
    code.includes('invalid-login-credentials') ||
    msg.includes('wrong-password') ||
    msg.includes('invalid-credential')
  ) {
    return {
      kind: 'wrong_password',
      message: 'Incorrect current password. Please check your password and try again.',
    };
  }

  if (code.includes('email-already-in-use') || msg.includes('email-already-in-use')) {
    return {
      kind: 'email_in_use',
      message: 'That email address is already linked to another VocabClash account.',
    };
  }

  if (code.includes('invalid-email') || msg.includes('invalid-email')) {
    return {
      kind: 'invalid_email',
      message: 'Please enter a valid, non-disposable email address.',
    };
  }

  return {
    kind: 'unknown',
    message:
      error?.message && !String(error.message).includes('Firebase: Error')
        ? String(error.message)
        : 'Could not complete email verification request right now. Please try again.',
  };
}

export function getRemainingVerificationCooldownSec(uid?: string | null): number {
  if (!uid || typeof window === 'undefined') return 0;
  try {
    const raw = localStorage.getItem(`${COOLDOWN_STORAGE_PREFIX}${uid}`);
    if (!raw) return 0;
    const expiresAt = Number(raw);
    if (!Number.isFinite(expiresAt) || expiresAt <= Date.now()) {
      localStorage.removeItem(`${COOLDOWN_STORAGE_PREFIX}${uid}`);
      return 0;
    }
    return Math.ceil((expiresAt - Date.now()) / 1000);
  } catch {
    return 0;
  }
}

export function setVerificationCooldown(
  uid: string,
  seconds: number = RESEND_COOLDOWN_SECONDS
): void {
  if (!uid || typeof window === 'undefined') return;
  try {
    const expiresAt = Date.now() + Math.max(0, seconds) * 1000;
    localStorage.setItem(`${COOLDOWN_STORAGE_PREFIX}${uid}`, String(expiresAt));
  } catch {
    // ignore storage limits
  }
}

export function clearVerificationCooldown(uid: string): void {
  if (!uid || typeof window === 'undefined') return;
  try {
    localStorage.removeItem(`${COOLDOWN_STORAGE_PREFIX}${uid}`);
  } catch {}
}

function recordLastSendStatus(
  uid: string,
  status: { sentAt: number; success: boolean; email: string | null; message?: string }
): void {
  if (!uid || typeof window === 'undefined') return;
  try {
    sessionStorage.setItem(`${LAST_SEND_STATUS_PREFIX}${uid}`, JSON.stringify(status));
  } catch {}
}

export function getLastVerificationSendStatus(uid?: string | null): {
  sentAt: number;
  success: boolean;
  email: string | null;
  message?: string;
} | null {
  if (!uid || typeof window === 'undefined') return null;
  try {
    const raw = sessionStorage.getItem(`${LAST_SEND_STATUS_PREFIX}${uid}`);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

export function setPendingEmailUpdateTarget(uid: string, newEmail: string | null): void {
  if (!uid || typeof window === 'undefined') return;
  try {
    if (newEmail) {
      sessionStorage.setItem(`${PENDING_EMAIL_CHANGE_PREFIX}${uid}`, newEmail);
    } else {
      sessionStorage.removeItem(`${PENDING_EMAIL_CHANGE_PREFIX}${uid}`);
    }
  } catch {}
}

export function getPendingEmailUpdateTarget(uid?: string | null): string | null {
  if (!uid || typeof window === 'undefined') return null;
  try {
    return sessionStorage.getItem(`${PENDING_EMAIL_CHANGE_PREFIX}${uid}`);
  } catch {
    return null;
  }
}

export function isVerificationBannerDismissed(uid?: string | null): boolean {
  if (!uid || typeof window === 'undefined') return false;
  try {
    return sessionStorage.getItem(`${DISMISSED_BANNER_PREFIX}${uid}`) === '1';
  } catch {
    return false;
  }
}

export function dismissVerificationBannerForSession(uid?: string | null): void {
  if (!uid || typeof window === 'undefined') return;
  try {
    sessionStorage.setItem(`${DISMISSED_BANNER_PREFIX}${uid}`, '1');
  } catch {}
}

/**
 * Sends Firebase's built-in verification email with:
 * - 60-second persisted resend cooldown
 * - in-flight deduplication against double taps / duplicate calls
 * - fallback to default sendEmailVerification(user) if custom continueUrl is rejected
 */
export async function sendVerificationEmailToUser(
  targetUser?: FirebaseUser | null,
  options?: { ignoreCooldown?: boolean }
): Promise<EmailVerificationResult> {
  const user = targetUser || auth.currentUser;
  if (!user || isGuestOrAnonymousUser(user)) {
    return {
      success: false,
      errorKind: 'invalid_email',
      message: 'Please sign in with your email account first.',
    };
  }

  if (user.emailVerified) {
    return {
      success: true,
      alreadyVerified: true,
      message: 'Your email address is already verified.',
    };
  }

  const uid = user.uid;

  // Deduplicate concurrent requests for the same UID
  const activePromise = inFlightVerificationSend.get(uid);
  if (activePromise) {
    return activePromise;
  }

  // Enforce 60-second resend cooldown
  if (!options?.ignoreCooldown) {
    const remaining = getRemainingVerificationCooldownSec(uid);
    if (remaining > 0) {
      return {
        success: false,
        cooldownRemainingSec: remaining,
        errorKind: 'cooldown_active',
        message: `Please wait ${remaining}s before requesting another verification email.`,
      };
    }
  }

  const task = (async (): Promise<EmailVerificationResult> => {
    try {
      const actionSettings = buildSafeActionCodeSettings();
      try {
        await sendEmailVerification(user, actionSettings);
      } catch (innerErr: any) {
        const innerCode = String(innerErr?.code || '').toLowerCase();
        // If continue URL isn't in Firebase Console Authorized Domains on a staging preview,
        // retry with default Firebase handler so verification still succeeds cleanly.
        if (
          innerCode.includes('unauthorized-continue-uri') ||
          innerCode.includes('invalid-continue-uri') ||
          innerCode.includes('missing-continue-uri')
        ) {
          await sendEmailVerification(user);
        } else {
          throw innerErr;
        }
      }

      setVerificationCooldown(uid, RESEND_COOLDOWN_SECONDS);
      recordLastSendStatus(uid, {
        sentAt: Date.now(),
        success: true,
        email: user.email || null,
        message: `Verification link sent to ${user.email || 'your email address'}.`,
      });

      return {
        success: true,
        cooldownRemainingSec: RESEND_COOLDOWN_SECONDS,
        message: `Verification email sent to ${user.email || 'your inbox'}. Please check your Inbox and Spam folder.`,
      };
    } catch (err: any) {
      const mapped = mapEmailVerificationError(err);
      if (mapped.kind === 'rate_limited') {
        setVerificationCooldown(uid, RESEND_COOLDOWN_SECONDS);
      }
      recordLastSendStatus(uid, {
        sentAt: Date.now(),
        success: false,
        email: user.email || null,
        message: mapped.message,
      });
      return {
        success: false,
        cooldownRemainingSec: mapped.kind === 'rate_limited' ? RESEND_COOLDOWN_SECONDS : 0,
        errorKind: mapped.kind,
        message: mapped.message,
      };
    } finally {
      inFlightVerificationSend.delete(uid);
    }
  })();

  inFlightVerificationSend.set(uid, task);
  return task;
}

/**
 * Reloads the current Firebase Auth user record from Firebase servers.
 * When `emailVerified` transitions to true, forces an ID token refresh (`getIdToken(true)`)
 * so Firestore rules (`request.auth.token.email_verified`) and backend API calls immediately
 * receive the updated trusted claim.
 */
export async function reloadAndRefreshVerifiedUser(
  targetUser?: FirebaseUser | null
): Promise<ReloadVerificationResult> {
  const user = targetUser || auth.currentUser;
  if (!user) {
    return {
      verified: false,
      email: null,
      user: null,
      refreshedToken: false,
    };
  }

  const uid = user.uid;
  const activeReload = inFlightReloadMap.get(uid);
  if (activeReload) {
    return activeReload;
  }

  const task = (async (): Promise<ReloadVerificationResult> => {
    const wasVerified = user.emailVerified === true;
    try {
      await user.reload();
      const updatedUser = auth.currentUser || user;
      const nowVerified = updatedUser.emailVerified === true;

      let refreshedToken = false;
      if (nowVerified) {
        try {
          await updatedUser.getIdToken(true);
          refreshedToken = true;
        } catch (tokenErr) {
          console.warn('[EmailVerification] Token refresh after reload notice:', tokenErr);
        }
        // Clear pending email update target if verification completed
        if (updatedUser.email && getPendingEmailUpdateTarget(uid) === updatedUser.email.toLowerCase()) {
          setPendingEmailUpdateTarget(uid, null);
        }
      }

      if (!wasVerified && nowVerified) {
        clearVerificationCooldown(uid);
      }

      return {
        verified: nowVerified,
        email: updatedUser.email || null,
        user: updatedUser,
        refreshedToken,
      };
    } catch (err: any) {
      const mapped = mapEmailVerificationError(err);
      return {
        verified: user.emailVerified === true,
        email: user.email || null,
        user,
        refreshedToken: false,
        errorKind: mapped.kind,
        message: mapped.message,
      };
    } finally {
      inFlightReloadMap.delete(uid);
    }
  })();

  inFlightReloadMap.set(uid, task);
  return task;
}

/**
 * Handles in-app verification return URLs when `mode=verifyEmail` or `mode=verifyAndChangeEmail`
 * and `oobCode` are present in the URL, or when `verifiedEmail=1` return flag is present.
 * Gracefully maps expired & invalid action codes.
 */
export async function handleIncomingEmailActionUrl(): Promise<IncomingEmailActionResult> {
  if (typeof window === 'undefined') {
    return { handled: false, success: false };
  }

  try {
    const url = new URL(window.location.href);
    const mode = url.searchParams.get('mode') || '';
    const oobCode = url.searchParams.get('oobCode') || '';
    const verifiedFlag = url.searchParams.get('verifiedEmail');

    const cleanupUrlParams = () => {
      try {
        ['mode', 'oobCode', 'apiKey', 'lang', 'verifiedEmail', 'continueUrl'].forEach((param) => {
          url.searchParams.delete(param);
        });
        window.history.replaceState({}, document.title, url.pathname + url.search + url.hash);
      } catch {}
    };

    if (
      oobCode &&
      (mode === 'verifyEmail' || mode === 'verifyAndChangeEmail' || mode === 'recoverEmail')
    ) {
      try {
        await applyActionCode(auth, oobCode);
        cleanupUrlParams();
        const reloadRes = await reloadAndRefreshVerifiedUser(auth.currentUser);
        return {
          handled: true,
          success: true,
          mode,
          verified: reloadRes.verified,
          message: reloadRes.verified
            ? 'Your email has been verified! Full VocabClash access is now unlocked.'
            : 'Email action confirmed. Please sign in to refresh your verified session.',
        };
      } catch (err: any) {
        cleanupUrlParams();
        const mapped = mapEmailVerificationError(err);
        return {
          handled: true,
          success: false,
          mode,
          verified: auth.currentUser?.emailVerified === true,
          errorKind: mapped.kind,
          message: mapped.message,
        };
      }
    }

    if (verifiedFlag === '1') {
      cleanupUrlParams();
      if (auth.currentUser) {
        const reloadRes = await reloadAndRefreshVerifiedUser(auth.currentUser);
        return {
          handled: true,
          success: reloadRes.verified,
          mode: 'return_check',
          verified: reloadRes.verified,
          message: reloadRes.verified
            ? 'Email verified! Your VocabClash account is ready.'
            : 'Verification is still pending. Please open the link in your email inbox first.',
        };
      }
    }
  } catch (err) {
    console.warn('[EmailVerification] Incoming URL parse notice:', err);
  }

  return { handled: false, success: false };
}

/**
 * Securely changes the registered email for an unverified user after reauthenticating
 * with their current credentials (EmailAuthProvider password or Google popup),
 * then sends Firebase's built-in verification link to the new email address.
 */
export async function changeUnverifiedUserEmail(params: {
  newEmail: string;
  currentPassword?: string;
  targetUser?: FirebaseUser | null;
}): Promise<EmailVerificationResult> {
  const user = params.targetUser || auth.currentUser;
  if (!user || isGuestOrAnonymousUser(user)) {
    return {
      success: false,
      errorKind: 'invalid_email',
      message: 'Please sign in first before changing your email address.',
    };
  }

  const cleanNewEmail = params.newEmail.trim().toLowerCase();
  const validation = validateProperEmail(cleanNewEmail);
  if (!validation.isValid) {
    return {
      success: false,
      errorKind: 'invalid_email',
      message: validation.error || 'Please enter a valid email address.',
    };
  }

  const currentEmail = (user.email || '').trim().toLowerCase();
  if (cleanNewEmail === currentEmail) {
    return {
      success: false,
      errorKind: 'invalid_email',
      message: 'Please enter a different email address than your current one.',
    };
  }

  try {
    // 1. Secure reauthentication before mutating email
    if (hasPasswordProvider(user)) {
      if (!params.currentPassword) {
        return {
          success: false,
          errorKind: 'requires_recent_login',
          message: 'Please enter your current password to verify your identity before changing email.',
        };
      }
      if (!user.email) {
        return {
          success: false,
          errorKind: 'unknown',
          message: 'Current account email could not be determined.',
        };
      }
      const cred = EmailAuthProvider.credential(user.email, params.currentPassword);
      await reauthenticateWithCredential(user, cred);
    } else if (
      user.providerData?.some((p) => p?.providerId === 'google.com') &&
      !isAndroidCapacitor()
    ) {
      await reauthenticateWithPopup(user, new GoogleAuthProvider());
    }

    // 2. Firebase recommended secure change flow: verifies ownership of new email before applying
    const actionSettings = buildSafeActionCodeSettings();
    try {
      await verifyBeforeUpdateEmail(user, cleanNewEmail, actionSettings);
    } catch (innerErr: any) {
      const innerCode = String(innerErr?.code || '').toLowerCase();
      if (
        innerCode.includes('unauthorized-continue-uri') ||
        innerCode.includes('invalid-continue-uri') ||
        innerCode.includes('missing-continue-uri')
      ) {
        await verifyBeforeUpdateEmail(user, cleanNewEmail);
      } else {
        throw innerErr;
      }
    }

    setPendingEmailUpdateTarget(user.uid, cleanNewEmail);
    setVerificationCooldown(user.uid, RESEND_COOLDOWN_SECONDS);
    recordLastSendStatus(user.uid, {
      sentAt: Date.now(),
      success: true,
      email: cleanNewEmail,
      message: `Confirmation & verification link sent to ${cleanNewEmail}.`,
    });

    return {
      success: true,
      cooldownRemainingSec: RESEND_COOLDOWN_SECONDS,
      message: `Verification link sent to ${cleanNewEmail}. Open that link to confirm your new email, then tap "I've verified my email".`,
    };
  } catch (err: any) {
    const mapped = mapEmailVerificationError(err);
    return {
      success: false,
      errorKind: mapped.kind,
      message: mapped.message,
    };
  }
}
