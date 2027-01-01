import { initializeApp, getApps } from 'firebase/app';
import { 
  getAuth, 
  initializeAuth,
  browserPopupRedirectResolver,
  indexedDBLocalPersistence,
  browserLocalPersistence,
  inMemoryPersistence,
  GoogleAuthProvider, 
  signInWithPopup, 
  signInWithRedirect,
  getRedirectResult,
  signOut as fbSignOut, 
  onAuthStateChanged,
  createUserWithEmailAndPassword,
  signInWithEmailAndPassword,
  signInAnonymously,
  updateProfile,
  sendPasswordResetEmail,
  deleteUser,
  EmailAuthProvider,
  reauthenticateWithCredential,
  signInWithCredential,
  getAdditionalUserInfo,
  User as FirebaseUser
} from 'firebase/auth';
import { trackSignup, syncAnalyticsUserTypeFromAuth } from './analyticsService';
import { 
  getFirestore, 
  initializeFirestore,
  persistentLocalCache,
  persistentMultipleTabManager,
  setLogLevel,
  doc, 
  getDoc, 
  setDoc,
  updateDoc,
  increment,
  runTransaction,
  deleteDoc,
  getDocFromServer,
  onSnapshot,
  collection,
  getDocs,
  query,
  where,
  orderBy,
  limit,
  documentId,
  writeBatch,
  DocumentSnapshot
} from 'firebase/firestore';
import firebaseConfig from '../../firebase-applet-config.json';
import { isAndroidCapacitor, isAndroidTWA } from '../utils/platform';
import { calculateAuthoritativeLevel } from '../utils/levelUtils';
import { 
  DailyChallengeAttempt,
  deduplicateDailyChallengeHistory,
  extractDailyChallengesFromRootDoc
} from '../utils/dailyChallengeHistoryUtils';
import {
  createDailyChallengeCoordinator,
  DailyChallengeBackfillResult,
  DailyChallengeCommitResult,
  DailyChallengeFetchResult,
  DailyChallengeTransactionContext,
} from './dailyChallengePersistenceCore';
import {
  buildDailyChallengeReviewId,
  DailyChallengeReviewRecord,
  isValidChallengeDateString,
  normalizeDailyChallengeReviewRecord,
} from '../utils/dailyChallengeReviewUtils';
import { PlayerProfile, UserSubscription, DailyStreakState, SavedWord, QuestionCategory, ExamType, OnboardingPreferencesState } from '../types';
import {
  DailyTargetState,
  areDailyTargetStatesEqual,
  getDailyTargetTodayDateString,
  mergeDailyTargetStates,
  sanitizeDailyTargetState,
} from '../utils/dailyTargetManager';
import {
  getTodayDateString,
  mergeStreakStates,
} from '../utils/streakManager';
import { validateProperEmail } from '../utils/emailValidator';
import {
  VaultRemovalTombstone,
  buildVaultChunksMetaKey,
  compactVaultForCloud,
  computeVaultSignature,
  computeVaultTombstonesSignature,
  estimateUtf8Bytes,
  mergeTombstones,
  mergeVaultLists,
  sanitizeTombstones,
  sanitizeVaultList,
  selectInlineVaultSlice,
  shouldFetchVaultChunksForSnapshot,
  splitVaultIntoChunks,
} from '../utils/vaultSyncUtils';
import { safeGetLocalStorage } from '../utils/safeStorage';
import { readReviewMetaFlag, writeReviewMetaFlag } from './reviewStateCache';

// Suppress internal Firestore connection retry & offline warnings
try {
  setLogLevel('silent');
} catch {
  // Ignore in environments where setLogLevel is not available
}

// Initialize Firebase App
const app = getApps().length === 0 ? initializeApp(firebaseConfig) : getApps()[0];

// Standard Firebase Auth instance with browser popup/redirect resolver and multi-tier persistence
let authInstance: ReturnType<typeof getAuth>;
try {
  // getAuth(app) sets up browserPopupRedirectResolver and default persistence automatically in browser
  authInstance = getAuth(app);
} catch {
  try {
    authInstance = initializeAuth(app, {
      popupRedirectResolver: browserPopupRedirectResolver,
      persistence: [indexedDBLocalPersistence, browserLocalPersistence, inMemoryPersistence],
    });
  } catch {
    authInstance = getAuth(app);
  }
}
export const auth = authInstance;

/**
 * Ensures the client has an active authenticated Firebase user identity for online operations.
 * If already logged in (Google, email), returns auth.currentUser immediately.
 * If not logged in, signs in anonymously (or transparent transient guest account
 * if anonymous auth is not enabled in Firebase Console) so request.auth != null
 * and request.auth.uid is genuine for all Firestore security rules.
 */
let guestAuthPromise: Promise<FirebaseUser> | null = null;

export async function ensureAuthenticatedUser(): Promise<FirebaseUser> {
  if (auth.currentUser) {
    return auth.currentUser;
  }

  if (guestAuthPromise) {
    return guestAuthPromise;
  }

  guestAuthPromise = (async () => {
    try {
      // 1. First attempt native Firebase anonymous authentication
      const anonCred = await signInAnonymously(auth);
      return anonCred.user;
    } catch (anonErr: any) {
      console.info('[FIREBASE AUTH] Anonymous provider fallback:', anonErr?.code || anonErr?.message);
      // 2. Fallback to transient authenticated guest account if anonymous auth is not toggled in console
      const guestKey = 'vclash_guest_cred';
      let saved = null;
      try {
        saved = JSON.parse(localStorage.getItem(guestKey) || 'null');
      } catch {}

      if (saved?.email && saved?.password) {
        try {
          const cred = await signInWithEmailAndPassword(auth, saved.email, saved.password);
          return cred.user;
        } catch {}
      }

      // Generate secure transient guest credentials
      const guestEmail = `guest_${Date.now()}_${Math.floor(Math.random() * 1000000)}@guest.vocabclash.internal`;
      const guestPassword = `VC#${Math.random().toString(36).slice(2)}!${Date.now()}`;

      const created = await createUserWithEmailAndPassword(auth, guestEmail, guestPassword);
      try {
        localStorage.setItem(guestKey, JSON.stringify({ email: guestEmail, password: guestPassword }));
      } catch {}
      return created.user;
    } finally {
      guestAuthPromise = null;
    }
  })();

  return guestAuthPromise;
}

// Helper to create configured Google Auth Provider
export function createGoogleProvider(): GoogleAuthProvider {
  const provider = new GoogleAuthProvider();
  provider.setCustomParameters({ prompt: 'select_account' });
  return provider;
}

export const googleProvider = createGoogleProvider();

// Initialize Firestore with persistent IndexedDB local cache + auto-detected long polling fallback
// (reduces repeat cold/warm reads across reloads while preventing Safari/iframe/proxy WebChannel hangs)
let dbInstance: ReturnType<typeof getFirestore>;
try {
  dbInstance = initializeFirestore(
    app,
    {
      experimentalAutoDetectLongPolling: true,
      localCache: persistentLocalCache({ tabManager: persistentMultipleTabManager() }),
    },
    firebaseConfig.firestoreDatabaseId || undefined
  );
} catch {
  try {
    dbInstance = initializeFirestore(
      app,
      { experimentalAutoDetectLongPolling: true },
      firebaseConfig.firestoreDatabaseId || undefined
    );
  } catch {
    try {
      dbInstance = getFirestore(app, firebaseConfig.firestoreDatabaseId || undefined);
    } catch {
      dbInstance = getFirestore(app);
    }
  }
}

export const db = dbInstance;

/**
 * Deterministic canonical JSON serializer (key-order independent) for sync deduplication
 * and read-write feedback loop prevention.
 */
export function stableStringify(value: unknown): string {
  if (value === null || value === undefined) return 'null';
  if (typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) {
    return `[${value.map((item) => stableStringify(item)).join(',')}]`;
  }
  const entries = Object.entries(value as Record<string, unknown>)
    .filter(([, v]) => v !== undefined)
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${stableStringify(v)}`).join(',')}}`;
}

export enum OperationType {
  CREATE = 'create',
  UPDATE = 'update',
  DELETE = 'delete',
  LIST = 'list',
  GET = 'get',
  WRITE = 'write',
}

// Circuit breaker for Firestore quota limit exhaustion to prevent write queue flooding
let quotaExhaustedUntil: number = 0;
let hasLoggedQuotaWarning = false;

export function isFirestoreQuotaExhausted(): boolean {
  if (quotaExhaustedUntil && Date.now() < quotaExhaustedUntil) {
    return true;
  }
  if (quotaExhaustedUntil && Date.now() >= quotaExhaustedUntil) {
    // Reset circuit breaker after cooldown
    quotaExhaustedUntil = 0;
    hasLoggedQuotaWarning = false;
  }
  return false;
}

export function markFirestoreQuotaExhausted(durationMs: number = 30 * 60 * 1000): void {
  quotaExhaustedUntil = Date.now() + durationMs;
  if (!hasLoggedQuotaWarning) {
    console.warn(
      `[Firestore Quota Protection] Free tier write quota reached. Circuit breaker engaged for ${Math.round(durationMs / 60000)} mins. State is securely persisted in local storage.`
    );
    hasLoggedQuotaWarning = true;
  }
}

export interface FirestoreErrorInfo {
  error: string;
  operationType: OperationType;
  path: string | null;
  isQuotaExhausted?: boolean;
  authInfo: {
    userId?: string | null;
    email?: string | null;
    emailVerified?: boolean | null;
    isAnonymous?: boolean | null;
    tenantId?: string | null;
    providerInfo?: {
      providerId?: string | null;
      email?: string | null;
    }[];
  };
}

export function isFirestoreTransactionConflictError(error: unknown): boolean {
  const errMsg = (error instanceof Error ? error.message : String(error || '')).toLowerCase();
  const errCode = typeof (error as any)?.code === 'string' ? String((error as any).code).toLowerCase() : '';
  return (
    errMsg.includes('the stored version does not match the required base version') ||
    errMsg.includes('does not match the required base version') ||
    errMsg.includes('too much contention') ||
    errMsg.includes('cross-transaction contention') ||
    errCode === 'aborted' ||
    (errCode === 'failed-precondition' && (errMsg.includes('version') || errMsg.includes('contention')))
  );
}

export function isFirestoreTransientNetworkError(error: unknown): boolean {
  const errMsg = (error instanceof Error ? error.message : String(error || '')).toLowerCase();
  const errCode = typeof (error as any)?.code === 'string' ? String((error as any).code).toLowerCase() : '';
  const isOfflineBrowser = typeof navigator !== 'undefined' && navigator.onLine === false;
  return (
    isOfflineBrowser ||
    errCode === 'unavailable' ||
    errCode === 'deadline-exceeded' ||
    errMsg.includes('connection failed') ||
    errMsg.includes('client is offline') ||
    errMsg.includes('unavailable') ||
    errMsg.includes('could not reach cloud firestore backend') ||
    errMsg.includes('timed out') ||
    errMsg.includes('deadline-exceeded') ||
    errMsg.includes('network') ||
    errMsg.includes('failed to fetch') ||
    errMsg.includes('transport errored') ||
    errMsg.includes('webchannel') ||
    errMsg.includes('stream closed')
  );
}

export function isActiveAuthenticatedOwner(uid?: string | null): uid is string {
  return Boolean(
    uid &&
      uid !== 'default_user' &&
      !uid.startsWith('guest_') &&
      authInstance?.currentUser &&
      authInstance.currentUser.uid === uid
  );
}

export function isFirestorePermissionDeniedError(error: unknown): boolean {
  const errMsg = (error instanceof Error ? error.message : String(error || '')).toLowerCase();
  const errCode = typeof (error as any)?.code === 'string' ? String((error as any).code).toLowerCase() : '';
  return (
    errCode === 'permission-denied' ||
    errCode.includes('permission-denied') ||
    errMsg.includes('missing or insufficient permissions') ||
    errMsg.includes('permission_denied')
  );
}

export function handleFirestoreError(error: unknown, operationType: OperationType, path: string | null) {
  const errMsg = error instanceof Error ? error.message : String(error);
  const isQuota = 
    errMsg.includes('resource-exhausted') || 
    errMsg.includes('Quota limit exceeded') || 
    errMsg.includes('Quota exceeded') ||
    errMsg.includes('Free daily write units');
  const isConflict = isFirestoreTransactionConflictError(error);
  const isOfflineOrTransient = isConflict || isFirestoreTransientNetworkError(error);

  if (isQuota) {
    markFirestoreQuotaExhausted();
  }

  const errInfo: FirestoreErrorInfo = {
    error: errMsg,
    isQuotaExhausted: isQuota,
    authInfo: {
      userId: auth.currentUser?.uid,
      email: auth.currentUser?.email,
      emailVerified: auth.currentUser?.emailVerified,
      isAnonymous: auth.currentUser?.isAnonymous,
      tenantId: auth.currentUser?.tenantId,
      providerInfo: auth.currentUser?.providerData?.map(provider => ({
        providerId: provider.providerId,
        email: provider.email,
      })) || []
    },
    operationType,
    path
  };

  if (!isQuota && !isOfflineOrTransient) {
    console.error('Firestore Error: ', JSON.stringify(errInfo));
  } else if (isOfflineOrTransient) {
    console.warn(`[Firestore Transient / ${isConflict ? 'Contention' : 'Offline'}] Deferred ${operationType} on ${path || 'doc'}: ${errMsg}`);
  }
  return errInfo;
}

// Initial connection test (warms up Firestore transport on boot and checks offline config)
export async function testFirestoreConnection(): Promise<void> {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    return;
  }
  try {
    await getDocFromServer(doc(db, 'test', 'connection'));
  } catch (error) {
    if (error instanceof Error && error.message.includes('the client is offline')) {
      console.warn('Firestore client is currently offline or connecting...');
    }
  }
}

export interface UserCloudData {
  uid: string;
  email: string | null;
  displayName: string | null;
  photoURL: string | null;
  player: PlayerProfile;
  subscription: UserSubscription;
  streak: DailyStreakState;
  savedWords: SavedWord[];
  vaultChunkCount?: number;
  vaultTotalCount?: number;
  vaultTombstones?: VaultRemovalTombstone[];
  vaultNeedsHealing?: boolean;
  dailyChallengeHistory?: any[];
  practiceFilters?: {
    category: QuestionCategory | 'mixed';
    exam: ExamType;
    subExams?: ExamType[];
  };
  dailyTarget?: DailyTargetState | null;
  onboarding?: OnboardingPreferencesState | null;
  updatedAt: number;
}

// Identifies expected user-input, credential, or network auth rejections so they are logged
// as structured warnings instead of unhandled error stack traces.
export function isExpectedAuthError(error: any): boolean {
  const code = String(error?.code || '').toLowerCase();
  const message = String(error?.message || '').toLowerCase();
  const expectedTokens = [
    'invalid-credential',
    'invalid-login-credentials',
    'wrong-password',
    'user-not-found',
    'user-disabled',
    'email-already-in-use',
    'invalid-email',
    'weak-password',
    'too-many-requests',
    'network-request-failed',
    'popup-closed-by-user',
    'cancelled-popup-request',
    'popup-blocked',
  ];
  return expectedTokens.some((token) => code.includes(token) || message.includes(token));
}

// Human-readable auth error mapper
export function getFriendlyAuthErrorMessage(error: any): string {
  const code = (error?.code || '').toLowerCase();
  const rawMsg = (error?.message || (typeof error === 'string' ? error : '')).trim();
  const message = rawMsg.toLowerCase();

  if (code.includes('native-google-auth-not-initialized') || message.includes('native_google_auth_not_initialized')) {
    return 'Native Google Sign-In is initializing for this Android app. Please use Email & Password or try again in the next build.';
  }

  if (code.includes('developer-error') || message.includes('developer_error')) {
    return 'Google Sign-In configuration check required (Code 10). Please verify Google Cloud OAuth Client ID, or sign in with Email & Password.';
  }

  if (code.includes('native-google-failed') || code.includes('missing-id-token')) {
    return 'Google account selection could not be completed. Please try again or sign in with Email & Password.';
  }

  if (code.includes('email-already-in-use') || message.includes('email-already-in-use')) {
    return 'An account with this email already exists. Please sign in instead.';
  }
  if (code.includes('invalid-email') || message.includes('invalid-email')) {
    return 'Please enter a valid email address.';
  }
  if (code.includes('weak-password') || message.includes('weak-password')) {
    return 'Password should be at least 6 characters long.';
  }
  if (code.includes('user-disabled') || message.includes('user-disabled')) {
    return 'This account has been disabled. Please contact support@vocabclash.in for assistance.';
  }
  if (
    code.includes('user-not-found') || 
    code.includes('wrong-password') || 
    code.includes('invalid-credential') || 
    code.includes('invalid-login-credentials') || 
    message.includes('invalid-credential') || 
    message.includes('invalid-login-credentials') || 
    message.includes('user-not-found') || 
    message.includes('wrong-password')
  ) {
    return 'Invalid email or password. If you previously signed in with Google, use "Continue with Google" or reset your password.';
  }
  if (code.includes('too-many-requests') || message.includes('too-many-requests')) {
    return 'Too many failed attempts. Please wait a moment and try again.';
  }
  if (code.includes('popup-closed-by-user') || message.includes('popup-closed-by-user') || message.includes('closed-by-user') || message.includes('closed')) {
    return 'Google sign-in popup was dismissed. Click Continue with Google again to sign in.';
  }
  if (code.includes('popup-blocked') || message.includes('popup-blocked') || message.includes('blocked')) {
    return 'Google sign-in popup was blocked by your browser. Please allow popups or use Email Sign-In.';
  }
  if (code.includes('unauthorized-domain') || message.includes('unauthorized-domain')) {
    return 'This preview domain is not yet in Firebase OAuth authorized domains list. Please sign in or register instantly using Email & Password below!';
  }
  if (code.includes('cancelled-popup-request') || message.includes('cancelled-popup-request')) {
    return 'Sign-in was interrupted. Please click Continue with Google again.';
  }
  if (code.includes('web-storage-unsupported') || message.includes('web-storage-unsupported')) {
    return 'Browser cookies or storage are restricted. Please enable cookies or sign in with Email & Password.';
  }
  if (code.includes('operation-not-allowed') || message.includes('operation-not-allowed')) {
    return 'This sign-in method is currently unavailable. Please try another sign-in option below.';
  }
  if (code.includes('network-request-failed') || message.includes('offline') || message.includes('network')) {
    return 'Network connection error. Please check your internet connection and try again.';
  }
  if (
    message.includes('database is closing') ||
    message.includes('closing/hidden') ||
    message.includes('idbdatabase')
  ) {
    return 'Browser storage connection was refreshed. Please tap Sign In again or continue with Email.';
  }

  if (
    code.includes('argument-error') || 
    message.includes('argument-error')
  ) {
    return 'Authentication resolver was refreshed. Please tap Continue with Google again or use Email Sign-In.';
  }

  // Clean raw "Firebase: Error (auth/...)" strings into readable text
  if (rawMsg.includes('Firebase: Error (auth/') || rawMsg.includes('auth/')) {
    const clean = rawMsg
      .replace(/Firebase:\s*Error\s*\(auth\//gi, '')
      .replace(/\)\.?$/g, '')
      .replace(/auth\//g, '')
      .replace(/-/g, ' ');
    return `Authentication notice: ${clean}. You can also use Email & Password below.`;
  }

  return rawMsg || 'Authentication failed. Please try again.';
}

// Request 6-digit OTP for Email Signup
export async function sendSignupOtp(email: string, name?: string): Promise<{ success: boolean; message: string }> {
  try {
    const res = await fetch('/api/auth/send-otp', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: email.trim(), name: name?.trim() }),
    });
    const data = await res.json();
    if (!res.ok) {
      throw new Error(data.error || 'Failed to send verification code.');
    }
    return data;
  } catch (err: any) {
    console.error('sendSignupOtp Error:', err);
    throw err;
  }
}

// Verify 6-digit OTP for Email Signup
export async function verifySignupOtp(email: string, otp: string): Promise<{ success: boolean; message: string }> {
  try {
    const res = await fetch('/api/auth/verify-otp', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: email.trim(), otp: otp.trim() }),
    });
    const data = await res.json();
    if (!res.ok) {
      throw new Error(data.error || 'Invalid or expired OTP code.');
    }
    return data;
  } catch (err: any) {
    console.error('verifySignupOtp Error:', err);
    throw err;
  }
}

// Sign in with Google (Popup with optional redirect fallback & debounce protection)
let isGoogleAuthInProgress = false;

export async function signInWithGoogle(forceRedirect = false): Promise<FirebaseUser | null> {
  const isCapacitor = isAndroidCapacitor();
  console.log(`[Auth Platform] ${isCapacitor ? 'capacitor_native' : 'web'}`);

  // BRANCH 1: NATIVE CAPACITOR ANDROID
  // Embedded Android WebViews fail Google OAuth with 403: disallowed_useragent.
  // We use the native Google Sign-In plugin to retrieve the Google ID token,
  // then hand it off to the existing Firebase Web SDK via signInWithCredential().
  // This guarantees the exact same Firebase UID, security rules, and Firestore profile.
  if (isCapacitor) {
    if (isGoogleAuthInProgress) {
      console.log('[Native Auth] Google Sign-In is already in progress in Capacitor.');
      return null;
    }
    isGoogleAuthInProgress = true;
    console.log('[Native Auth] native sign-in started (useCredentialManager: false)');

    try {
      const { FirebaseAuthentication } = await import('@capacitor-firebase/authentication');
      
      let res;
      try {
        res = await FirebaseAuthentication.signInWithGoogle({
          useCredentialManager: false,
        });
        console.log('[Native Auth] native sign-in returned', {
          resultExists: !!res,
          credentialExists: !!res?.credential,
          idTokenExists: !!res?.credential?.idToken,
        });
      } catch (nativeErr: any) {
        const nativeMsg = String(nativeErr?.message || nativeErr || '');
        const nativeCode = String(nativeErr?.code || '');
        console.error('[Native Auth] native sign-in failed', {
          code: nativeCode,
          message: nativeMsg,
        });

        // Accurate cancellation handling: user dismissed the sheet, tapped outside, or pressed back
        const lowerMsg = nativeMsg.toLowerCase();
        const lowerCode = nativeCode.toLowerCase();
        const isCancelled = 
          lowerMsg.includes('cancel') ||
          lowerCode.includes('cancel') ||
          lowerCode === '16' ||
          /^\s*16(\s*:|$)/.test(lowerMsg) ||
          lowerMsg.includes('12501') ||
          lowerMsg.includes('getcredentialcancellationexception');

        if (isCancelled) {
          console.log('[Native Auth] User cancelled native Google account selector.');
          return null;
        }

        (nativeErr as any).stage = 'native_google_failed';
        throw nativeErr;
      }

      // Explicit verification: result and credential object must exist
      if (!res || !res.credential) {
        console.error('[Native Auth] Native Google Sign-In returned empty response or missing credential object');
        const err = new Error('Native Google Sign-In failed: no credential received from account selector.');
        (err as any).code = 'auth/native-google-failed';
        (err as any).stage = 'native_google_failed';
        throw err;
      }

      // Explicit verification: idToken must exist (presence logged safely, never the raw token)
      const idToken = res.credential.idToken;
      if (!idToken) {
        console.error('[Native Auth] Native Google Sign-In returned credential without idToken');
        const err = new Error('Native Google Sign-In failed: missing ID token in credential from Google account selector.');
        (err as any).code = 'auth/missing-id-token';
        (err as any).stage = 'missing_id_token';
        throw err;
      }

      console.log('[Native Auth] Native Google account selection completed, received ID token. Bridging to Firebase Web SDK signInWithCredential...');
      let userCredential;
      try {
        const credential = GoogleAuthProvider.credential(idToken);
        userCredential = await signInWithCredential(auth, credential);
        console.log('[Native Auth] Firebase Web SDK signInWithCredential success. User UID:', userCredential.user.uid);
      } catch (webCredErr: any) {
        console.error('[Native Auth] Firebase Web SDK signInWithCredential failure:', webCredErr);
        (webCredErr as any).stage = 'firebase_web_credential_failed';
        throw webCredErr;
      }

      syncAnalyticsUserTypeFromAuth(userCredential.user);

      try {
        const addInfo = getAdditionalUserInfo(userCredential);
        if (addInfo?.isNewUser) {
          trackSignup('google');
        }
      } catch {
        // ignore analytics tracking failure
      }

      return userCredential.user;
    } catch (error: any) {
      const msg = String(error?.message || error || '').toLowerCase();
      const code = String(error?.code || '').toLowerCase();

      // DEVELOPER_ERROR / Code 10 handling (accurate detection)
      const isDeveloperError = code === '10' || code === 'auth/developer-error' || msg.includes('developer_error') || /^\s*10(\s*:|$)/.test(msg);
      if (isDeveloperError) {
        console.error(
          '[Native Auth] Google Sign-In DEVELOPER_ERROR (code 10). ' +
          'Verify that the OAuth 2.0 Web Client ID in strings.xml and Google Cloud Console matches the release configuration.'
        );
        const devErr = new Error('Google Sign-In configuration error (Code 10). Please verify OAuth Client ID and package configuration, or sign in with Email & Password.');
        (devErr as any).code = 'auth/developer-error';
        (devErr as any).stage = 'native_google_failed';
        throw devErr;
      }

      // Network error (CommonStatusCodes.NETWORK_ERROR = 7)
      const isNetworkError = code === '7' || /^\s*7(\s*:|$)/.test(msg) || msg.includes('network') || msg.includes('offline');
      if (isNetworkError) {
        const netErr = new Error('Unable to connect to Google services. Please check your internet connection.');
        (netErr as any).code = 'auth/network-request-failed';
        (netErr as any).stage = 'native_google_failed';
        throw netErr;
      }

      console.warn('[Native Auth] Native Google Sign-In flow error:', error);
      throw error;
    } finally {
      isGoogleAuthInProgress = false;
    }
  }

  // BRANCH 2: ANDROID TRUSTED WEB ACTIVITY (TWA) & ANDROID STANDALONE PWA
  // In Chrome Custom Tabs (TWA container), window.open popups fail because CCT isolates
  // the popup from the TWA opener window, causing window.opener.postMessage to fail.
  // Google and Firebase guidelines mandate signInWithRedirect for TWAs.
  if (isAndroidTWA() || forceRedirect) {
    if (isGoogleAuthInProgress) {
      console.log('[Auth: TWA] Google Sign-In is already in progress, avoiding concurrent redirect conflict.');
      return null;
    }
    isGoogleAuthInProgress = true;
    console.log('[Auth: Diagnostic] Sign-in attempt started: method = twa_redirect, provider = google.com');

    try {
      if (typeof sessionStorage !== 'undefined') {
        try {
          sessionStorage.setItem('vclash_auth_redirect_pending', '1');
        } catch {}
      }
      const provider = createGoogleProvider();
      await signInWithRedirect(auth, provider, browserPopupRedirectResolver);
      return null;
    } catch (redirectErr: any) {
      const code = String(redirectErr?.code || '').toLowerCase();
      const msg = String(redirectErr?.message || redirectErr || '').toLowerCase();
      console.error('[Auth: Diagnostic] signInWithRedirect failed:', { code, message: msg });
      throw redirectErr;
    } finally {
      isGoogleAuthInProgress = false;
    }
  }

  // BRANCH 3: STANDARD WEB BROWSER (DESKTOP & MOBILE BROWSER POPUP)
  if (isGoogleAuthInProgress) {
    console.log('Google sign-in is already in progress, avoiding concurrent popup conflict.');
    return null;
  }
  isGoogleAuthInProgress = true;
  console.log('[Auth: Diagnostic] Sign-in attempt started: method = web_popup, provider = google.com');

  try {
    const provider = createGoogleProvider();
    let result;
    try {
      result = await signInWithPopup(auth, provider, browserPopupRedirectResolver);
    } catch (popupErr: any) {
      const pCode = String(popupErr?.code || '').toLowerCase();
      const pMsg = String(popupErr?.message || popupErr || '').toLowerCase();

      // If popup is blocked by browser, automatically fall back to signInWithRedirect
      if (pCode.includes('popup-blocked') || pMsg.includes('popup-blocked')) {
        console.log('[Auth: Diagnostic] Popup blocked by browser. Automatically falling back to signInWithRedirect...');
        await signInWithRedirect(auth, provider, browserPopupRedirectResolver);
        return null;
      }
      throw popupErr;
    }

    syncAnalyticsUserTypeFromAuth(result.user);

    try {
      const addInfo = getAdditionalUserInfo(result);
      if (addInfo?.isNewUser) {
        trackSignup('google');
      }
    } catch {
      // ignore
    }
    console.log('[Auth: Diagnostic] Web popup sign-in completed successfully! User UID:', result.user.uid);
    return result.user;
  } catch (error: any) {
    const code = String(error?.code || '').toLowerCase();
    const msg = String(error?.message || error || '').toLowerCase();

    // If the user closed or cancelled the popup, or a duplicate request was cancelled, resolve cleanly
    if (
      code.includes('cancelled-popup-request') || 
      msg.includes('cancelled-popup-request') ||
      code.includes('popup-closed-by-user') || 
      msg.includes('popup-closed-by-user')
    ) {
      console.log('[Auth: Diagnostic] Google Sign-In popup was closed or cancelled by user.');
      return null;
    }

    if (msg.includes('database is closing') || msg.includes('closing/hidden')) {
      console.warn('Transient IndexedDB closing during popup; retrying Google Sign-in after brief pause...');
      await new Promise(r => setTimeout(r, 400));
      try {
        const retryResult = await signInWithPopup(auth, createGoogleProvider(), browserPopupRedirectResolver);
        syncAnalyticsUserTypeFromAuth(retryResult.user);
        try {
          const addInfo = getAdditionalUserInfo(retryResult);
          if (addInfo?.isNewUser) {
            trackSignup('google');
          }
        } catch {
          // ignore
        }
        console.log('[Auth: Diagnostic] Retry popup sign-in completed successfully! User UID:', retryResult.user.uid);
        return retryResult.user;
      } catch (retryErr) {
        console.warn('Retry after database closing error failed:', retryErr);
        throw retryErr;
      }
    }
    console.warn('[Auth: Diagnostic] Google Sign-In error:', { code, message: msg });
    throw error;
  } finally {
    isGoogleAuthInProgress = false;
  }
}

// Direct Google Sign-In via Full-Page Redirect
export async function signInWithGoogleRedirect(): Promise<void> {
  if (isAndroidCapacitor()) {
    // In Capacitor Android, redirect OAuth in WebView is disallowed by Google (403).
    // Delegate directly to the native Google Sign-In flow:
    await signInWithGoogle();
    return;
  }
  const provider = createGoogleProvider();
  await signInWithRedirect(auth, provider, browserPopupRedirectResolver);
}

// Check for pending redirect sign-in result on page load
export async function checkRedirectAuthResult(): Promise<FirebaseUser | null> {
  if (isAndroidCapacitor()) {
    return null;
  }
  try {
    console.log('[Auth: Diagnostic] Checking redirect auth result via getRedirectResult...');
    const res = await getRedirectResult(auth, browserPopupRedirectResolver);
    if (typeof sessionStorage !== 'undefined') {
      try {
        sessionStorage.removeItem('vclash_auth_redirect_pending');
      } catch {}
    }
    if (res?.user) {
      syncAnalyticsUserTypeFromAuth(res.user);
      console.log('[Auth: Diagnostic] getRedirectResult completed successfully! Authenticated User UID:', res.user.uid);
      try {
        const addInfo = getAdditionalUserInfo(res);
        if (addInfo?.isNewUser) {
          trackSignup('google');
        }
      } catch {
        // ignore
      }
      return res.user;
    } else {
      console.log('[Auth: Diagnostic] getRedirectResult returned null (no pending redirect callback).');
    }
    return null;
  } catch (err: any) {
    try {
      if (typeof sessionStorage !== 'undefined') {
        sessionStorage.removeItem('vclash_auth_redirect_pending');
      }
    } catch {}
    const code = String(err?.code || '').toLowerCase();
    const msg = String(err?.message || err || '').toLowerCase();
    console.error('[Auth: Diagnostic] getRedirectResult error:', { code, message: msg });
    return null;
  }
}

let pendingRegistrationDisplayName: string | null = null;

export function getPendingRegistrationDisplayName(): string | null {
  if (pendingRegistrationDisplayName) return pendingRegistrationDisplayName;
  if (typeof window !== 'undefined') {
    try {
      return sessionStorage.getItem('vocabclash_pending_display_name');
    } catch {}
  }
  return null;
}

export function setPendingRegistrationDisplayName(name: string | null): void {
  pendingRegistrationDisplayName = name;
  if (typeof window !== 'undefined') {
    try {
      if (name) {
        sessionStorage.setItem('vocabclash_pending_display_name', name);
      } else {
        sessionStorage.removeItem('vocabclash_pending_display_name');
      }
    } catch {}
  }
}

// Create Account / Register with Email & Password
export async function registerWithEmailPassword(
  email: string, 
  password: string, 
  displayName?: string
): Promise<FirebaseUser> {
  const cleanEmail = email.trim().toLowerCase();
  const validation = validateProperEmail(cleanEmail);
  if (!validation.isValid) {
    throw new Error(validation.error || 'Please enter a valid, non-disposable email address.');
  }

  const trimmedName = displayName?.trim();
  if (trimmedName) {
    setPendingRegistrationDisplayName(trimmedName);
  }
  try {
    const userCredential = await createUserWithEmailAndPassword(auth, cleanEmail, password);
    if (trimmedName) {
      await updateProfile(userCredential.user, {
        displayName: trimmedName,
      });
      try {
        await userCredential.user.reload();
      } catch {}
    }
    const resolvedNewUser = auth.currentUser || userCredential.user;
    syncAnalyticsUserTypeFromAuth(resolvedNewUser);
    trackSignup('email');
    try {
      const { sendVerificationEmailToUser } = await import('./emailVerificationService');
      await sendVerificationEmailToUser(resolvedNewUser, { ignoreCooldown: true });
    } catch (verifErr) {
      console.warn('Initial verification email send notice:', verifErr);
    }
    return resolvedNewUser;
  } catch (error: any) {
    setPendingRegistrationDisplayName(null);
    const errInfo = { code: error?.code || 'unknown', message: error?.message || String(error) };
    if (isExpectedAuthError(error)) {
      console.warn('Email Registration notice:', errInfo);
    } else {
      console.error('Email Registration Error:', errInfo);
    }
    throw error;
  }
}

// Sign In with Email & Password
export async function signInWithEmailPassword(
  email: string, 
  password: string
): Promise<FirebaseUser> {
  try {
    const userCredential = await signInWithEmailAndPassword(auth, email.trim().toLowerCase(), password);
    syncAnalyticsUserTypeFromAuth(userCredential.user);
    return userCredential.user;
  } catch (error: any) {
    const errInfo = { code: error?.code || 'unknown', message: error?.message || String(error) };
    if (isExpectedAuthError(error)) {
      console.warn('Email Sign-In notice:', errInfo);
    } else {
      console.error('Email Sign-In Error:', errInfo);
    }
    throw error;
  }
}

// Send Password Reset Link
export async function sendPasswordReset(email: string): Promise<void> {
  try {
    await sendPasswordResetEmail(auth, email.trim().toLowerCase());
  } catch (error: any) {
    const errInfo = { code: error?.code || 'unknown', message: error?.message || String(error) };
    if (isExpectedAuthError(error)) {
      console.warn('Password Reset notice:', errInfo);
    } else {
      console.error('Password Reset Error:', errInfo);
    }
    throw error;
  }
}

// Sign out with timeout guard so user is never stuck in infinite loading
export async function logOut(): Promise<void> {
  syncAnalyticsUserTypeFromAuth(null);
  try {
    if (isAndroidCapacitor()) {
      try {
        const { FirebaseAuthentication } = await import('@capacitor-firebase/authentication');
        await withTimeout(FirebaseAuthentication.signOut(), 1000, undefined);
      } catch (nativeErr) {
        console.warn('Native signOut notice:', nativeErr);
      }
    }
    await withTimeout(fbSignOut(auth), 1200, undefined);
    clearDailyChallengeFirestoreState();
    latestCloudDailyTargetMap.clear();
  } catch (e) {
    console.warn('Notice during sign out:', e);
  }
}

// Clean deeply to remove any `undefined` fields which Firestore rejects
export function sanitizeForFirestore<T>(data: T): T {
  if (data === undefined || data === null) {
    return null as any;
  }
  if (Array.isArray(data)) {
    return data.map(item => sanitizeForFirestore(item)) as any;
  }
  if (typeof data === 'object' && data !== null) {
    const clean: Record<string, any> = {};
    for (const [key, value] of Object.entries(data as Record<string, any>)) {
      if (value !== undefined) {
        clean[key] = sanitizeForFirestore(value);
      }
    }
    return clean as T;
  }
  return data;
}

// Helper to wrap promises with guaranteed timeout fallback
export async function withTimeout<T>(promise: Promise<T>, timeoutMs: number, fallbackValue: T): Promise<T> {
  let timer: any;
  const timeoutPromise = new Promise<T>((resolve) => {
    timer = setTimeout(() => resolve(fallbackValue), timeoutMs);
  });
  try {
    return await Promise.race([promise, timeoutPromise]);
  } catch (err) {
    throw err;
  } finally {
    clearTimeout(timer);
  }
}

// Firestore SDK mutations are not cancelled by a caller-side timeout.
// Retain the original promise until it actually settles; never enqueue a second
// identical mutation (or a conflicting newer one) merely because a UI wait expired.
class FirestoreWaitTimeoutError extends Error {
  constructor(label: string, timeoutMs: number) {
    super(`${label} timed out after ${timeoutMs}ms (SDK operation may still be pending)`);
    this.name = 'FirestoreWaitTimeoutError';
  }
}

const sdkWriteFlights = new Map<string, { signature: string; promise: Promise<void> }>();

async function awaitTrackedSdkWrite(
  key: string,
  signature: string,
  start: () => Promise<void>,
  timeoutMs: number,
  label: string
): Promise<void> {
  const existing = sdkWriteFlights.get(key);
  if (existing) {
    await withStrictTimeout(existing.promise, timeoutMs, label);
    if (existing.signature === signature) return;
    // A genuinely newer payload must wait until the previous mutation settles.
    return awaitTrackedSdkWrite(key, signature, start, timeoutMs, label);
  }
  const promise = Promise.resolve().then(start);
  const flight = { signature, promise };
  sdkWriteFlights.set(key, flight);
  const release = () => {
    if (sdkWriteFlights.get(key) === flight) sdkWriteFlights.delete(key);
  };
  // Both branches handle settlement, including when callers already timed out.
  promise.then(release, release);
  return withStrictTimeout(promise, timeoutMs, label);
}

// In-memory write tracking & per-UID serialization queue to prevent out-of-order overwrites
const lastSavedPayloadMap = new Map<string, string>();
const lastSavedVaultSigMap = new Map<string, string>();
const userWriteQueueMap = new Map<string, Promise<void>>();

function enqueueUserWrite<T>(uid: string, task: () => Promise<T>): Promise<T> {
  const previous = userWriteQueueMap.get(uid) || Promise.resolve();
  const next = previous.catch(() => {}).then(task);
  const settled = next.then(
    () => {},
    () => {}
  );
  userWriteQueueMap.set(uid, settled);
  return next;
}

/**
 * Runs a Firestore transaction with bounded jittered exponential backoff
 * when optimistic concurrency control rejects due to concurrent document updates
 * (e.g. "the stored version does not match the required base version" / aborted).
 */
async function runTransactionWithRetry<T>(
  operationName: string,
  fn: Parameters<typeof runTransaction<T>>[1],
  options?: { maxAttempts?: number; timeoutMs?: number }
): Promise<T> {
  const maxAttempts = options?.maxAttempts ?? 4;
  const timeoutMs = options?.timeoutMs ?? 12000;
  let lastError: unknown = null;

  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    try {
      return await withStrictTimeout(runTransaction(db, fn), timeoutMs, operationName);
    } catch (err) {
      lastError = err;
      // Caller timeout is not an SDK failure; the original operation may still commit.
      if (err instanceof FirestoreWaitTimeoutError) throw err;
      const isRetryable =
        isFirestoreTransactionConflictError(err) || isFirestoreTransientNetworkError(err);
      if (!isRetryable || attempt === maxAttempts) {
        throw err;
      }
      const baseDelayMs = Math.min(1200, 200 * Math.pow(2, attempt - 1));
      const jitterMs = Math.floor(Math.random() * 150);
      await new Promise((resolve) => setTimeout(resolve, baseDelayMs + jitterMs));
    }
  }

  throw lastError;
}

/**
 * Runs a merged setDoc write with bounded jittered retry when Firestore
 * returns a transient optimistic concurrency conflict or connection drop.
 */
async function setDocWithConflictRetry(
  ref: ReturnType<typeof doc>,
  payload: Record<string, any>,
  operationName: string,
  options?: { maxAttempts?: number; timeoutMs?: number }
): Promise<void> {
  const maxAttempts = options?.maxAttempts ?? 3;
  const timeoutMs = options?.timeoutMs ?? 15000;
  let lastError: unknown = null;

  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    try {
      const ownerUid = ref.path.startsWith('users/') ? ref.path.split('/')[1] : auth.currentUser?.uid;
      const signature = stableStringify({ ...payload, updatedAt: 0 });
      await awaitTrackedSdkWrite(
        `merged:${ref.path}`,
        signature,
        async () => {
          if (!ownerUid || !isActiveAuthenticatedOwner(ownerUid)) throw new Error('Inactive write owner');
          await setDoc(ref, payload, { merge: true });
        },
        timeoutMs,
        operationName
      );
      return;
    } catch (err) {
      lastError = err;
      // Caller timeout is not an SDK failure; the original operation may still commit.
      if (err instanceof FirestoreWaitTimeoutError) throw err;
      const isRetryable =
        isFirestoreTransactionConflictError(err) || isFirestoreTransientNetworkError(err);
      if (!isRetryable || attempt === maxAttempts) {
        throw err;
      }
      const baseDelayMs = Math.min(1200, 250 * Math.pow(2, attempt - 1));
      const jitterMs = Math.floor(Math.random() * 150);
      await new Promise((resolve) => setTimeout(resolve, baseDelayMs + jitterMs));
    }
  }

  throw lastError;
}

// Canonical latest cloud profile tracker to prevent stale local cache overwrites
export const latestCloudLPMap = new Map<string, { rankPoints: number; matchesPlayed: number; matchesWon: number; pyqScore: number }>();
export const latestCloudStreakMap = new Map<string, DailyStreakState>();
export const latestCloudSubscriptionMap = new Map<string, UserSubscription>();
export const latestCloudDailyChallengeMap = new Map<string, DailyChallengeAttempt[]>();
export const latestCloudVaultMap = new Map<string, SavedWord[]>();
// Last confirmed server-side canonical chunk count; cached/pending snapshots cannot trigger root repair.
const confirmedVaultChunkCountByUid = new Map<string, number>();
export const latestCloudTombstonesMap = new Map<string, VaultRemovalTombstone[]>();
export const latestCloudDailyTargetMap = new Map<string, DailyTargetState>();

export interface SaveUserDataOptions {
  /**
   * When false, `savedWords` is omitted from the merge write so an unhydrated
   * session never wipes the user's cloud Mistake Vault.
   */
  vaultHydrated?: boolean;
  /**
   * True only when the user explicitly clicked Save/Remove/Clear in this flow.
   */
  explicitVaultMutation?: boolean;
  /**
   * Local removal tombstones to synchronize across devices.
   */
  tombstones?: VaultRemovalTombstone[];
  /**
   * True only when the user explicitly requested a full stats reset.
   */
  explicitStatsReset?: boolean;
}

const MAX_INLINE_VAULT_BYTES = 340_000;

// Compare only substantive vault fields. Server timestamps never force a re-upload.
const confirmedVaultCanonicalPayloadByUid = new Map<string, string>();
const confirmedVaultMirrorPayloadByUid = new Map<string, string>();
function vaultCanonicalPayloadSignature(data: Record<string, any>): string {
  return stableStringify(sanitizeForFirestore({
    items: Array.isArray(data.items) ? data.items : [],
    tombstones: Array.isArray(data.tombstones) ? data.tombstones : [],
    chunkCount: Number(data.chunkCount || 0),
    totalCount: Number(data.totalCount || 0),
  }));
}
function vaultMirrorPayloadSignature(data: Record<string, any>): string {
  return stableStringify(sanitizeForFirestore({
    savedWords: Array.isArray(data.savedWords) ? data.savedWords : [],
    vaultChunkCount: Number(data.vaultChunkCount || 0),
    vaultTotalCount: Number(data.vaultTotalCount || 0),
  }));
}
function vaultChunkPayloadMatches(existing: Record<string, any> | undefined, index: number, items: SavedWord[]): boolean {
  return Boolean(existing && Number(existing.index) === index &&
    stableStringify(sanitizeForFirestore(existing.items)) === stableStringify(sanitizeForFirestore(items)));
}


/**
 * Preserve existing chunk membership when possible. Prepending a new mistake
 * must not shift every later chunk. The fallback retains the original
 * contiguous index/count contract for existing Android clients.
 */
function preserveVaultChunkMembership(
  planned: SavedWord[][],
  existing: Map<string, Record<string, any>>,
  maxChunkBytes = 220_000
): SavedWord[][] {
  if (!planned.length || existing.size !== planned.length) return planned;
  const desired = new Map<string, { item: SavedWord; size: number }>();
  for (const item of planned.flat()) {
    const id = item?.question?.id;
    if (!id || desired.has(id)) return planned;
    desired.set(id, { item, size: estimateUtf8Bytes(item) + 1 });
  }
  const groups: SavedWord[][] = planned.map(() => []);
  const sizes = planned.map(() => 2);
  const assigned = new Set<string>();
  for (let index = 0; index < planned.length; index++) {
    const old = existing.get(`chunk_${index}`);
    if (!old || !Array.isArray(old.items)) return planned;
    for (const previous of old.items) {
      const id = previous?.question?.id;
      const next = desired.get(id);
      if (!next || assigned.has(id) || sizes[index] + next.size > maxChunkBytes) continue;
      groups[index].push(next.item);
      sizes[index] += next.size;
      assigned.add(id);
    }
  }
  for (const [id, next] of desired) {
    if (assigned.has(id)) continue;
    let destination = -1;
    for (let index = groups.length - 1; index >= 0; index--) {
      if (sizes[index] + next.size <= maxChunkBytes) { destination = index; break; }
    }
    if (destination < 0) return planned;
    groups[destination].push(next.item);
    sizes[destination] += next.size;
    assigned.add(id);
  }
  // The canonical state and compatibility mirror still advertise the same contiguous count.
  return assigned.size === desired.size ? groups : planned;
}

async function syncVaultOverflowChunks(
  uid: string,
  chunks: SavedWord[][],
  hadPriorChunks: boolean = false
): Promise<boolean> {
  if (!isActiveAuthenticatedOwner(uid)) throw new Error('Inactive vault owner');
  if (chunks.length === 0 && !hadPriorChunks) return false;
  const chunksCol = collection(db, 'users', uid, 'vault_chunks');
  // We already read existing chunks for cleanup. Reuse that authoritative read
  // to upload only changed chunks; a timeout must NOT cause a blind full rewrite.
  const existingSnap = await withTimeout(getDocs(query(chunksCol, limit(30))), 12000, null);
  if (!existingSnap || existingSnap.metadata.fromCache || existingSnap.metadata.hasPendingWrites) {
    throw new Error('Vault chunk comparison pending authoritative read');
  }
  if (!isActiveAuthenticatedOwner(uid)) throw new Error('Inactive vault owner');
  const existingById = new Map(existingSnap.docs.map(item => [item.id, item.data()]));
  const stableChunks = preserveVaultChunkMembership(chunks, existingById);
  const batch = writeBatch(db);
  let hasOps = false;

  stableChunks.forEach((items, index) => {
    const id = `chunk_${index}`;
    if (vaultChunkPayloadMatches(existingById.get(id), index, items)) return;
    batch.set(doc(chunksCol, id), {
      index,
      items: sanitizeForFirestore(items),
      updatedAt: Date.now(),
    });
    hasOps = true;
  });

  existingSnap.forEach((docSnap) => {
    const match = /^chunk_(\d+)$/.exec(docSnap.id);
    if (match && Number(match[1]) >= chunks.length) {
      batch.delete(docSnap.ref);
      hasOps = true;
    }
  });
  if (hasOps) await batch.commit();
  return hasOps;
}

const lastVaultChunksCacheByUid = new Map<string, { metaKey: string; items: SavedWord[] }>();
const inFlightUserFetchMap = new Map<string, Promise<ProfileFetchResult>>();
const legacyRecoveryDoneMemorySet = new Set<string>();
const legacyRecoveryFlagHydratedSet = new Set<string>();

async function fetchVaultOverflowChunks(uid: string): Promise<SavedWord[]> {
  if (!isActiveAuthenticatedOwner(uid)) return [];
  try {
    const chunksCol = collection(db, 'users', uid, 'vault_chunks');
    const snap = await withTimeout(getDocs(query(chunksCol, limit(30))), 6000, null);
    if (!snap || snap.empty) return [];
    const collected: SavedWord[] = [];
    const docsSorted = [...snap.docs].sort((a, b) => {
      const aIdx = Number((a.data()?.index ?? a.id.replace('chunk_', '')) || 0);
      const bIdx = Number((b.data()?.index ?? b.id.replace('chunk_', '')) || 0);
      return aIdx - bIdx;
    });
    for (const d of docsSorted) {
      const chunkData = d.data();
      if (chunkData && Array.isArray(chunkData.items)) {
        collected.push(...sanitizeVaultList(chunkData.items));
      }
    }
    return collected;
  } catch (err) {
    console.warn('[Sync] Failed to fetch vault overflow chunks:', err);
    return [];
  }
}

async function writeCanonicalVaultState(
  uid: string,
  compactedVault: SavedWord[],
  inlineSlice: SavedWord[],
  overflowChunks: SavedWord[][],
  tombstones: VaultRemovalTombstone[]
): Promise<void> {
  if (!isActiveAuthenticatedOwner(uid)) return;
  const signature = stableStringify({ inlineSlice, overflowChunks, tombstones, totalCount: compactedVault.length });
  await awaitTrackedSdkWrite(
    `canonicalVault:${uid}`,
    signature,
    async () => {
      if (!isActiveAuthenticatedOwner(uid)) throw new Error('Inactive vault owner');
      const vaultStateRef = doc(db, 'users', uid, 'vault_state', 'main');
      const hadPriorChunks = overflowChunks.length === 0 && (latestCloudVaultMap.get(uid)?.length || 0) > 100;
      const chunksChanged = overflowChunks.length > 0 || hadPriorChunks
        ? await syncVaultOverflowChunks(uid, overflowChunks, hadPriorChunks)
        : false;
      if (!isActiveAuthenticatedOwner(uid)) throw new Error('Inactive vault owner');
      const canonicalPayload = sanitizeForFirestore({
        items: inlineSlice,
        tombstones: sanitizeTombstones(tombstones),
        totalCount: compactedVault.length,
        chunkCount: overflowChunks.length,
        updatedAt: Date.now(),
      });
      const canonicalSig = vaultCanonicalPayloadSignature(canonicalPayload);
      // A changed chunk requires a new state timestamp so subscribers refresh it.
      if (chunksChanged || confirmedVaultCanonicalPayloadByUid.get(uid) !== canonicalSig) {
        await setDoc(vaultStateRef, canonicalPayload, { merge: true });
        confirmedVaultCanonicalPayloadByUid.set(uid, canonicalSig);
      }
    },
    25000,
    'writeCanonicalVaultState'
  );
}

/**
 * Dedicated fast vault persistence helper:
 * Writes to canonical `users/{uid}/vault_state/main` (+ `vault_chunks`) AND mirrors
 * inline compatibility slice onto `users/{uid}`. Rejects on failure so callers retry.
 */
export async function saveVaultToFirestore(
  uid: string,
  vault: SavedWord[],
  tombstones: VaultRemovalTombstone[] = [],
  _currentUser?: FirebaseUser | null,
  options?: { explicitVaultMutation?: boolean }
): Promise<void> {
  if (!isActiveAuthenticatedOwner(uid)) return;
  if (isFirestoreQuotaExhausted()) {
    throw new Error('Firestore quota circuit breaker active');
  }

  return enqueueUserWrite(uid, async () => {
    if (!isActiveAuthenticatedOwner(uid)) return;
    const path = `users/${uid}/vault_state/main`;
    try {
      let compactedVault = compactVaultForCloud(vault || []);
      const knownCloudVault = latestCloudVaultMap.get(uid);
      const mergedTombstones = mergeTombstones(
        tombstones,
        latestCloudTombstonesMap.get(uid) || []
      );

      if (
        compactedVault.length === 0 &&
        !options?.explicitVaultMutation &&
        knownCloudVault &&
        knownCloudVault.length > 0
      ) {
        console.warn(
          `[Sync] Prevented accidental Mistake Vault wipe in saveVaultToFirestore for ${uid}: preserving ${knownCloudVault.length} cloud items`
        );
        compactedVault = compactVaultForCloud(knownCloudVault);
      }

      const totalVaultBytes = estimateUtf8Bytes(compactedVault);
      const overflowChunks =
        totalVaultBytes > MAX_INLINE_VAULT_BYTES
          ? splitVaultIntoChunks(compactedVault)
          : [];
      const inlineSlice =
        overflowChunks.length > 0
          ? selectInlineVaultSlice(compactedVault, MAX_INLINE_VAULT_BYTES)
          : compactedVault;

      // Update local cloud snapshot backup synchronously first
      if (typeof window !== 'undefined') {
        try {
          const backupKey = `vocabclash_cloud_backup_${uid}`;
          const prevRaw = localStorage.getItem(backupKey);
          const prevObj = prevRaw ? JSON.parse(prevRaw) : {};
          localStorage.setItem(
            backupKey,
            JSON.stringify({
              ...prevObj,
              savedWords: compactedVault,
              vaultChunkCount: overflowChunks.length,
              vaultTotalCount: compactedVault.length,
              vaultTombstones: mergedTombstones,
            })
          );
        } catch {
          // storage full
        }
      }

      // 1. Write canonical isolated vault_state/main (+ overflow chunks)
      await writeCanonicalVaultState(
        uid,
        compactedVault,
        inlineSlice,
        overflowChunks,
        mergedTombstones
      );

      if (!isActiveAuthenticatedOwner(uid)) return;

      // 2. Write root users/{uid} compatibility mirror
      const userDocRef = doc(db, 'users', uid);
      const mirrorPayload = sanitizeForFirestore({
        savedWords: inlineSlice,
        vaultChunkCount: overflowChunks.length,
        vaultTotalCount: compactedVault.length,
        updatedAt: Date.now(),
      });
      const mirrorSig = vaultMirrorPayloadSignature(mirrorPayload);
      if (confirmedVaultMirrorPayloadByUid.get(uid) !== mirrorSig) {
        await setDocWithConflictRetry(userDocRef, mirrorPayload, 'saveVaultMirror', {
          maxAttempts: 3,
          timeoutMs: 15000,
        });
        confirmedVaultMirrorPayloadByUid.set(uid, mirrorSig);
      }

      latestCloudVaultMap.set(uid, compactedVault);
      latestCloudTombstonesMap.set(uid, mergedTombstones);
      lastSavedVaultSigMap.set(uid, computeVaultSignature(compactedVault));
      lastVaultChunksCacheByUid.delete(uid);
    } catch (err) {
      if (!isActiveAuthenticatedOwner(uid) && isFirestorePermissionDeniedError(err)) {
        return;
      }
      handleFirestoreError(err, OperationType.WRITE, path);
      throw err;
    }
  });
}

/**
 * Dedicated atomic Daily Target persistence helper.
 * Uses a Firestore transaction on `users/{uid}` to monotonically merge same-day progress
 * (`Math.max(questionsSolvedToday)`, sticky `isRewardClaimed`, latest `targetQuestions`)
 * so concurrent devices/tabs or stale local caches can NEVER regress progress back to 0.
 */
export async function saveDailyTargetToFirestore(
  uid: string,
  localState: DailyTargetState
): Promise<DailyTargetState | null> {
  if (!isActiveAuthenticatedOwner(uid)) return null;
  const sanitizedLocal = sanitizeDailyTargetState(localState);
  if (!sanitizedLocal) return null;

  const knownCloud = latestCloudDailyTargetMap.get(uid) || null;
  const preMerged = mergeDailyTargetStates(sanitizedLocal, knownCloud, sanitizedLocal.date);

  if (isFirestoreQuotaExhausted()) {
    return preMerged;
  }

  return enqueueUserWrite(uid, async () => {
    if (!isActiveAuthenticatedOwner(uid)) return null;
    const path = `users/${uid}`;
    try {
      const userDocRef = doc(db, 'users', uid);

      let merged: DailyTargetState;
      try {
        merged = await runTransactionWithRetry(
          'saveDailyTargetToFirestore',
          async (tx) => {
            const snap = await tx.get(userDocRef);
            const serverRaw = snap.exists() ? (snap.data() as Record<string, any>)?.dailyTarget : null;
            const serverTarget = sanitizeDailyTargetState(serverRaw);
            const resolved = mergeDailyTargetStates(preMerged, serverTarget, sanitizedLocal.date);

            if (!areDailyTargetStatesEqual(serverTarget, resolved)) {
              tx.set(
                userDocRef,
                sanitizeForFirestore({
                  dailyTarget: resolved,
                  updatedAt: Date.now(),
                }),
                { merge: true }
              );
            }
            return resolved;
          },
          { maxAttempts: 4, timeoutMs: 12000 }
        );
      } catch (txErr) {
        if (!isFirestoreTransactionConflictError(txErr)) {
          throw txErr;
        }
        // Safe monotonic merge fallback if another tab/device continuously updates users/{uid}
        const snap = await withTimeout(getDoc(userDocRef), 6000, null);
        const serverRaw = snap && snap.exists() ? (snap.data() as Record<string, any>)?.dailyTarget : null;
        const serverTarget = sanitizeDailyTargetState(serverRaw);
        merged = mergeDailyTargetStates(preMerged, serverTarget, sanitizedLocal.date);
        if (!areDailyTargetStatesEqual(serverTarget, merged)) {
          await setDocWithConflictRetry(
            userDocRef,
            sanitizeForFirestore({
              dailyTarget: merged,
              updatedAt: Date.now(),
            }),
            'saveDailyTargetFallback',
            { maxAttempts: 3, timeoutMs: 10000 }
          );
        }
      }

      latestCloudDailyTargetMap.set(uid, merged);

      if (typeof window !== 'undefined') {
        try {
          const backupKey = `vocabclash_cloud_backup_${uid}`;
          const prevRaw = localStorage.getItem(backupKey);
          const prevObj = prevRaw ? JSON.parse(prevRaw) : {};
          localStorage.setItem(
            backupKey,
            JSON.stringify({
              ...prevObj,
              dailyTarget: merged,
            })
          );
        } catch {
          // storage full
        }
      }

      return merged;
    } catch (err) {
      if (!isActiveAuthenticatedOwner(uid) && isFirestorePermissionDeniedError(err)) {
        return null;
      }
      handleFirestoreError(err, OperationType.WRITE, path);
      throw err;
    }
  });
}

// Save complete user state to Firestore (decoupled from Daily Challenge history so unrelated
// profile, streak, PYQ practice, and auto-saves never overwrite or bloat Daily Challenge fields)
export async function saveUserDataToFirestore(
  uid: string,
  data: {
    player: PlayerProfile;
    subscription?: UserSubscription;
    streak: DailyStreakState;
    savedWords?: SavedWord[];
    dailyChallengeHistory?: any[];
    practiceFilters?: {
      category: QuestionCategory | 'mixed';
      exam: ExamType;
      subExams?: ExamType[];
    };
    dailyTarget?: DailyTargetState | null;
  },
  currentUser?: FirebaseUser | null,
  options?: SaveUserDataOptions
): Promise<void> {
  if (!isActiveAuthenticatedOwner(uid)) return;

  return enqueueUserWrite(uid, async () => {
    if (!isActiveAuthenticatedOwner(uid)) return;
    const path = `users/${uid}`;
    try {
      const rawPayload: Record<string, any> = {
        uid,
        email: currentUser?.email || data.player.email || null,
        displayName: currentUser?.displayName || data.player.name || null,
        photoURL: currentUser?.photoURL || data.player.photoURL || null,
        player: {
          ...data.player,
          photoURL: currentUser?.photoURL || data.player.photoURL || null,
          email: currentUser?.email || data.player.email || null,
          practiceFilters: data.practiceFilters || data.player.practiceFilters || null,
        },
        streak: data.streak || null,
        practiceFilters: data.practiceFilters || data.player.practiceFilters || null,
        updatedAt: Date.now(),
      };

      // ANTI-REGRESSION SAFEGUARD for Daily Target:
      // Monotonically merge with known cloud state so a stale tab or unhydrated save
      // NEVER overwrites today's solved questions back to 0.
      if (data.dailyTarget) {
        const sanitizedTarget = sanitizeDailyTargetState(data.dailyTarget);
        if (sanitizedTarget) {
          const knownDailyTarget = latestCloudDailyTargetMap.get(uid) || null;
          rawPayload.dailyTarget = mergeDailyTargetStates(
            sanitizedTarget,
            knownDailyTarget,
            sanitizedTarget.date
          );
        }
      }

      const shouldInspectVault = options?.vaultHydrated !== false && data.savedWords !== undefined;
      let fullCompactedVaultForBackup: SavedWord[] | null = null;
      let overflowChunksToWrite: SavedWord[][] = [];
      let inlineVaultForWrite: SavedWord[] = [];
      const mergedTombstones = mergeTombstones(
        options?.tombstones || [],
        latestCloudTombstonesMap.get(uid) || []
      );
      let shouldWriteVault = false;

      if (shouldInspectVault) {
        let compactedVault = compactVaultForCloud(data.savedWords || []);
        const knownCloudVault = latestCloudVaultMap.get(uid);

        // ANTI-WIPE SAFEGUARD: Unhydrated/stale empty array must NEVER wipe a known non-empty cloud vault
        if (
          compactedVault.length === 0 &&
          !options?.explicitVaultMutation &&
          knownCloudVault &&
          knownCloudVault.length > 0
        ) {
          console.warn(`[Sync] Prevented accidental Mistake Vault wipe for ${uid}: preserving ${knownCloudVault.length} cloud items`);
          compactedVault = compactVaultForCloud(knownCloudVault);
        }

        const incomingVaultSig = computeVaultSignature(compactedVault);
        const alreadySyncedVault = lastSavedVaultSigMap.get(uid) === incomingVaultSig;

        if (!alreadySyncedVault) {
          shouldWriteVault = true;
          fullCompactedVaultForBackup = compactedVault;
          const totalVaultBytes = estimateUtf8Bytes(compactedVault);
          if (totalVaultBytes > MAX_INLINE_VAULT_BYTES) {
            overflowChunksToWrite = splitVaultIntoChunks(compactedVault);
            inlineVaultForWrite = selectInlineVaultSlice(compactedVault, MAX_INLINE_VAULT_BYTES);
            rawPayload.savedWords = inlineVaultForWrite;
            rawPayload.vaultChunkCount = overflowChunksToWrite.length;
            rawPayload.vaultTotalCount = compactedVault.length;
          } else {
            inlineVaultForWrite = compactedVault;
            rawPayload.savedWords = compactedVault;
            rawPayload.vaultChunkCount = 0;
            rawPayload.vaultTotalCount = compactedVault.length;
          }
        }
      }

      // Only include subscription field if explicitly provided and actively premium
      // CRITICAL: A client must NEVER write isPremium: false to Firestore just because client time passed or local state expired.
      if (data.subscription !== undefined) {
        const knownSub = latestCloudSubscriptionMap.get(uid);
        const isKnownSubActive = Boolean(knownSub?.isPremium && (knownSub.planId === 'lifetime' || knownSub.purchaseType === 'one_time' || !knownSub.expiresAt || knownSub.expiresAt > Date.now()));

        // ANTI-DOWNGRADE SAFEGUARD: Never overwrite an active cloud subscription with a local free state
        if (!data.subscription?.isPremium && isKnownSubActive && knownSub) {
          console.log(`[Sync] Preserving active cloud subscription for ${uid} against local free state overwrite.`);
          rawPayload.subscription = knownSub;
        } else if (data.subscription?.isPremium) {
          rawPayload.subscription = {
            isPremium: true,
            planId: data.subscription?.planId || null,
            planName: data.subscription?.planName || null,
            subscribedAt: data.subscription?.subscribedAt || null,
            renewalDate: data.subscription?.renewalDate || null,
            autoRenew: Boolean(data.subscription?.autoRenew),
            provider: data.subscription?.provider || null,
            purchaseToken: data.subscription?.purchaseToken || null,
            orderId: data.subscription?.orderId || null,
            purchaseType: data.subscription?.purchaseType || null,
            expiresAt: data.subscription?.expiresAt || null,
            verifiedAt: data.subscription?.verifiedAt || null,
          };
        }
      }

      const cleanPayload = sanitizeForFirestore(rawPayload);

      // ANTI-CONFLICT SAFEGUARD: Stale local free state must NEVER downgrade a known active cloud VIP entitlement!
      const knownSub = latestCloudSubscriptionMap.get(uid);
      if (knownSub && knownSub.isPremium && cleanPayload.subscription && !cleanPayload.subscription.isPremium) {
        console.log(`[Sync] Prevented accidental subscription downgrade for ${uid}: preserving known active cloud VIP (${knownSub.planName || knownSub.planId})`);
        cleanPayload.subscription = knownSub;
      }

      // ANTI-CONFLICT SAFEGUARD: Stale local cache must NEVER overwrite a higher cloud LP or wipe pyqScore to 0
      const knownCloud = latestCloudLPMap.get(uid);
      if (knownCloud && cleanPayload.player && !options?.explicitStatsReset) {
        if (typeof cleanPayload.player.rankPoints === 'number' && cleanPayload.player.rankPoints < knownCloud.rankPoints) {
          console.log(`[Sync] Prevented stale LP overwrite: incoming local ${cleanPayload.player.rankPoints} < known cloud ${knownCloud.rankPoints}`);
          cleanPayload.player.rankPoints = knownCloud.rankPoints;
        }
        const incomingPyq = typeof cleanPayload.player.pyqScore === 'number' ? Math.max(0, cleanPayload.player.pyqScore) : 0;
        if (knownCloud.pyqScore > 0 && incomingPyq === 0) {
          console.log(`[Sync] Prevented stale PYQ pts wipe: preserving known cloud pyqScore ${knownCloud.pyqScore}`);
          cleanPayload.player.pyqScore = knownCloud.pyqScore;
        }
        cleanPayload.player.matchesPlayed = Math.max(cleanPayload.player.matchesPlayed || 0, knownCloud.matchesPlayed || 0);
        cleanPayload.player.matchesWon = Math.max(cleanPayload.player.matchesWon || 0, knownCloud.matchesWon || 0);
      }
      if (cleanPayload.player) {
        cleanPayload.player.level = calculateAuthoritativeLevel(cleanPayload.player.matchesPlayed);
      }

      // ANTI-CONFLICT SAFEGUARD: Merge with known cloud streak using local calendar date so
      // historical active days, longestStreak, and claimedMilestones are NEVER wiped by another tab/device.
      const knownStreak = latestCloudStreakMap.get(uid);
      if (cleanPayload.streak) {
        const localToday = getTodayDateString();
        cleanPayload.streak = mergeStreakStates(
          cleanPayload.streak as DailyStreakState,
          knownStreak || null,
          localToday,
          currentUser?.email || null,
          uid
        );
      }

      // Always keep a clean client-side snapshot backup (preserving existing savedWords if omitted here)
      if (typeof window !== 'undefined') {
        try {
          const backupKey = `vocabclash_cloud_backup_${uid}`;
          let mergedBackup: Record<string, any> = cleanPayload;
          if (!shouldWriteVault) {
            const prevRaw = localStorage.getItem(backupKey);
            const prevObj = prevRaw ? JSON.parse(prevRaw) : null;
            if (prevObj && Array.isArray(prevObj.savedWords)) {
              mergedBackup = {
                ...cleanPayload,
                savedWords: prevObj.savedWords,
                ...(Array.isArray(prevObj.vaultTombstones) ? { vaultTombstones: prevObj.vaultTombstones } : {}),
              };
            }
          } else if (fullCompactedVaultForBackup !== null) {
            mergedBackup = {
              ...cleanPayload,
              savedWords: fullCompactedVaultForBackup,
              vaultTombstones: mergedTombstones,
            };
          }
          localStorage.setItem(backupKey, JSON.stringify(mergedBackup));
        } catch { /* storage full */ }
      }

      // Check if Firestore quota is currently exhausted
      if (isFirestoreQuotaExhausted()) {
        if (shouldWriteVault) {
          throw new Error('Firestore quota circuit breaker active');
        }
        return;
      }

      // Check if substantial payload (ignoring exact updatedAt timestamp & key insertion order) has actually changed
      const comparablePayload = {
        ...cleanPayload,
        // lastUpdated is a recency marker, not progress; keep configUpdatedAt and every semantic field.
        ...(cleanPayload.dailyTarget ? { dailyTarget: { ...cleanPayload.dailyTarget, lastUpdated: 0 } } : {}),
        ...(fullCompactedVaultForBackup !== null ? { savedWords: fullCompactedVaultForBackup } : {}),
        updatedAt: 0,
      };
      const serialized = stableStringify(comparablePayload);
      const lastSaved = lastSavedPayloadMap.get(uid);
      if (lastSaved === serialized) {
        return; // Skip duplicate identical write
      }

      if (!isActiveAuthenticatedOwner(uid)) return;

      const userDocRef = doc(db, 'users', uid);

      // Write canonical isolated vault_state/main (+ overflow chunks) BEFORE updating root mirror
      if (shouldWriteVault && fullCompactedVaultForBackup !== null) {
        await writeCanonicalVaultState(
          uid,
          fullCompactedVaultForBackup,
          inlineVaultForWrite,
          overflowChunksToWrite,
          mergedTombstones
        );
      }

      if (!isActiveAuthenticatedOwner(uid)) return;

      // Do not attach the heavy compatibility mirror to an otherwise small profile update
      // when its contents already match the last confirmed server snapshot.
      const intendedMirrorSig = shouldWriteVault ? vaultMirrorPayloadSignature(cleanPayload) : null;
      if (intendedMirrorSig && confirmedVaultMirrorPayloadByUid.get(uid) === intendedMirrorSig) {
        delete cleanPayload.savedWords;
        delete cleanPayload.vaultChunkCount;
        delete cleanPayload.vaultTotalCount;
      }
      // Use strict timeout so timed-out writes NEVER falsely update lastSavedPayloadMap
      await setDocWithConflictRetry(userDocRef, cleanPayload, 'saveUserDataToFirestore', {
        maxAttempts: 3,
        timeoutMs: 15000,
      });

      lastSavedPayloadMap.set(uid, serialized);
      if (intendedMirrorSig) confirmedVaultMirrorPayloadByUid.set(uid, intendedMirrorSig);

      if (fullCompactedVaultForBackup !== null) {
        latestCloudVaultMap.set(uid, fullCompactedVaultForBackup);
        latestCloudTombstonesMap.set(uid, mergedTombstones);
        lastSavedVaultSigMap.set(uid, computeVaultSignature(fullCompactedVaultForBackup));
      }
      if (cleanPayload.player && typeof cleanPayload.player.rankPoints === 'number') {
        latestCloudLPMap.set(uid, {
          rankPoints: cleanPayload.player.rankPoints,
          matchesPlayed: cleanPayload.player.matchesPlayed || 0,
          matchesWon: cleanPayload.player.matchesWon || 0,
          pyqScore: typeof cleanPayload.player.pyqScore === 'number' ? Math.max(0, cleanPayload.player.pyqScore) : 0,
        });
      }
      if (cleanPayload.streak && typeof cleanPayload.streak.currentStreak === 'number') {
        latestCloudStreakMap.set(uid, cleanPayload.streak as DailyStreakState);
      }
      if (cleanPayload.dailyTarget) {
        const savedDailyTarget = sanitizeDailyTargetState(cleanPayload.dailyTarget);
        if (savedDailyTarget) {
          latestCloudDailyTargetMap.set(uid, savedDailyTarget);
        }
      }
    } catch (err) {
      if (!isActiveAuthenticatedOwner(uid) && isFirestorePermissionDeniedError(err)) {
        return;
      }
      handleFirestoreError(err, OperationType.WRITE, path);
      throw err;
    }
  });
}

/**
 * Atomically increments or adjusts user LP in Firestore and updates leaderboard & caches.
 * Uses atomic Firestore transactions / field increments so concurrent devices never overwrite each other.
 */
export async function atomicIncrementLPInFirestore(
  uid: string,
  lpDelta: number,
  additionalUpdates?: {
    matchesPlayedDelta?: number;
    matchesWonDelta?: number;
    winStreak?: number;
    pyqScoreDelta?: number;
    targetExam?: string;
  }
): Promise<number | null> {
  if (!isActiveAuthenticatedOwner(uid) || lpDelta === 0) {
    return null;
  }

  return enqueueUserWrite(uid, async () => {
    if (!isActiveAuthenticatedOwner(uid)) {
      return null;
    }
    const userDocRef = doc(db, 'users', uid);
    const leaderboardDocRef = doc(db, 'leaderboard', uid);

    try {
      let finalLP = 0;
      await runTransactionWithRetry(
        'atomicIncrementLPInFirestore',
        async (transaction) => {
          const userDoc = await transaction.get(userDocRef);
          const userData = userDoc.exists() ? userDoc.data() : null;
          const currentLP = (userData?.player?.rankPoints as number) ?? (userData?.rankPoints as number) ?? 0;
          const newLP = Math.max(0, currentLP + lpDelta);
          finalLP = newLP;

          const currentMatchesPlayed = (userData?.player?.matchesPlayed as number) ?? 0;
          const currentMatchesWon = (userData?.player?.matchesWon as number) ?? 0;
          const newMatchesPlayed = currentMatchesPlayed + (additionalUpdates?.matchesPlayedDelta || 0);
          const newMatchesWon = currentMatchesWon + (additionalUpdates?.matchesWonDelta || 0);
          const accuracyRate = newMatchesPlayed > 0 ? Math.round((newMatchesWon / newMatchesPlayed) * 100) : 0;

          const userUpdate: Record<string, any> = {
            'player.rankPoints': newLP,
            'player.matchesPlayed': newMatchesPlayed,
            'player.matchesWon': newMatchesWon,
            'player.accuracyRate': accuracyRate,
            'player.level': calculateAuthoritativeLevel(newMatchesPlayed),
            updatedAt: Date.now(),
          };

          if (additionalUpdates?.winStreak !== undefined) {
            userUpdate['player.winStreak'] = additionalUpdates.winStreak;
          }
          if (additionalUpdates?.pyqScoreDelta) {
            const currentPyq = (userData?.player?.pyqScore as number) ?? 0;
            userUpdate['player.pyqScore'] = Math.max(0, currentPyq + additionalUpdates.pyqScoreDelta);
          }
          if (additionalUpdates?.targetExam) {
            userUpdate['player.targetExam'] = additionalUpdates.targetExam;
          }

          transaction.set(userDocRef, userUpdate, { merge: true });

          // Keep public leaderboard doc in sync ONLY for verified users
          if (auth.currentUser?.uid === uid && auth.currentUser.emailVerified === true) {
            const leaderboardUpdate: Record<string, any> = {
              uid,
              rankPoints: newLP,
              matchesPlayed: newMatchesPlayed,
              matchesWon: newMatchesWon,
              winRate: accuracyRate,
              updatedAt: Date.now(),
            };
            if (userData?.player?.name) leaderboardUpdate.name = userData.player.name;
            if (userData?.player?.avatar) leaderboardUpdate.avatar = userData.player.avatar;
            if (userData?.player?.photoURL) leaderboardUpdate.photoURL = userData.player.photoURL;
            if (userData?.player?.targetExam) leaderboardUpdate.targetExam = userData.player.targetExam;
            transaction.set(leaderboardDocRef, leaderboardUpdate, { merge: true });
          }
        },
        { maxAttempts: 4, timeoutMs: 12000 }
      );

      const prevCloud = latestCloudLPMap.get(uid);
      latestCloudLPMap.set(uid, {
        rankPoints: finalLP,
        matchesPlayed: (prevCloud?.matchesPlayed || 0) + (additionalUpdates?.matchesPlayedDelta || 0),
        matchesWon: (prevCloud?.matchesWon || 0) + (additionalUpdates?.matchesWonDelta || 0),
        pyqScore: Math.max(0, (prevCloud?.pyqScore || 0) + (additionalUpdates?.pyqScoreDelta || 0)),
      });

      console.log(`[Atomic LP] Successfully updated Firestore LP for ${uid}: delta=${lpDelta >= 0 ? '+' : ''}${lpDelta} -> new LP=${finalLP}`);
      return finalLP;
    } catch (err) {
      if (!isActiveAuthenticatedOwner(uid)) {
        return null;
      }
      console.warn('[Atomic LP] Transaction fallback to updateDoc:', err);
      try {
        await updateDoc(userDocRef, {
          'player.rankPoints': increment(lpDelta),
          updatedAt: Date.now(),
        });
        if (auth.currentUser?.uid === uid && auth.currentUser.emailVerified === true) {
          await updateDoc(leaderboardDocRef, {
            rankPoints: increment(lpDelta),
            updatedAt: Date.now(),
          }).catch(() => {});
        }
        return null;
      } catch (fallbackErr) {
        if (!isActiveAuthenticatedOwner(uid) && isFirestorePermissionDeniedError(fallbackErr)) {
          return null;
        }
        console.error('[Atomic LP] Update failed:', fallbackErr);
        return null;
      }
    }
  });
}

const LEGACY_RECOVERY_FLAG_PREFIX = 'vocabclash_dc_legacy_recovered_v1_';

/**
 * Helper that rejects (rather than resolving undefined) if a Firestore write/transaction exceeds timeoutMs.
 * Ensures timed-out writes are never mistakenly treated as "cloud saved".
 */
function withStrictTimeout<T>(promise: Promise<T>, timeoutMs: number, label: string): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => {
      reject(new FirestoreWaitTimeoutError(label, timeoutMs));
    }, timeoutMs);
    promise.then(
      (val) => {
        clearTimeout(timer);
        resolve(val);
      },
      (err) => {
        clearTimeout(timer);
        reject(err);
      }
    );
  });
}

const dailyChallengeCoordinator = createDailyChallengeCoordinator(
  {
    async queryCanonicalRange(uid, startDate, endDate, maxDocs) {
      if (!isActiveAuthenticatedOwner(uid)) return [];
      const colRef = collection(db, 'users', uid, 'dailyChallenges');
      const q = query(
        colRef,
        where(documentId(), '>=', startDate),
        where(documentId(), '<=', endDate),
        orderBy(documentId(), 'asc'),
        limit(maxDocs)
      );
      const snap = await withTimeout(getDocs(q), 8000, null);
      if (!snap || snap.empty) return [];
      const rows: Array<{ id: string; data: Record<string, any> }> = [];
      snap.forEach((d) => {
        rows.push({ id: d.id, data: d.data() || {} });
      });
      return rows;
    },

    async getCanonicalDayDoc(uid, date) {
      if (!isActiveAuthenticatedOwner(uid)) return null;
      const ref = doc(db, 'users', uid, 'dailyChallenges', date);
      const snap = await withTimeout(getDoc(ref), 8000, null);
      return snap && snap.exists() ? (snap.data() || null) : null;
    },

    async queryLegacySubcollection(uid, maxDocs) {
      if (!isActiveAuthenticatedOwner(uid)) return [];
      const colRef = collection(db, 'users', uid, 'daily_challenges');
      const q = query(colRef, limit(maxDocs));
      const snap = await withTimeout(getDocs(q), 8000, null);
      if (!snap || snap.empty) return [];
      const rows: Array<{ id: string; data: Record<string, any> }> = [];
      snap.forEach((d) => {
        rows.push({ id: d.id, data: d.data() || {} });
      });
      return rows;
    },

    async getUserRootDoc(uid) {
      if (!isActiveAuthenticatedOwner(uid)) return null;
      const ref = doc(db, 'users', uid);
      const snap = await withTimeout(getDoc(ref), 8000, null);
      return snap && snap.exists() ? (snap.data() || null) : null;
    },

    async runTransaction<T>(fn: (tx: DailyChallengeTransactionContext) => Promise<T>): Promise<T> {
      const execute = () =>
        runTransactionWithRetry(
          'DailyChallengeTransaction',
          async (firestoreTx) => {
            const ctx: DailyChallengeTransactionContext = {
              async getCanonicalDay(uid, date) {
                const ref = doc(db, 'users', uid, 'dailyChallenges', date);
                const snap = await firestoreTx.get(ref);
                return snap.exists() ? (snap.data() || null) : null;
              },
              async getUserRoot(uid) {
                const ref = doc(db, 'users', uid);
                const snap = await firestoreTx.get(ref);
                return snap.exists() ? (snap.data() || null) : null;
              },
              setCanonicalDay(uid, date, payload) {
                const ref = doc(db, 'users', uid, 'dailyChallenges', date);
                firestoreTx.set(ref, payload, { merge: true });
              },
              setReviewDoc(reviewId, payload) {
                const ref = doc(db, 'daily_challenge_reviews', reviewId);
                firestoreTx.set(ref, payload);
              },
              mergeUserRoot(uid, payload) {
                const ref = doc(db, 'users', uid);
                firestoreTx.set(ref, payload, { merge: true });
              },
            };
            return fn(ctx);
          },
          { maxAttempts: 4, timeoutMs: 12000 }
        );

      const activeUid = auth.currentUser?.uid;
      if (!isActiveAuthenticatedOwner(activeUid)) {
        throw new Error('User not authenticated');
      }
      return enqueueUserWrite(activeUid, async () => {
        if (!isActiveAuthenticatedOwner(activeUid)) {
          throw new Error('User not authenticated');
        }
        return execute();
      });
    },

    isQuotaExhausted: () => isFirestoreQuotaExhausted(),
    sanitizePayload: (val) => sanitizeForFirestore(val),
    getCurrentEmail: () => auth.currentUser?.email || null,
  },
  {
    isLegacyRecoveryDone(uid) {
      if (legacyRecoveryDoneMemorySet.has(uid)) return true;
      if (typeof window === 'undefined') return false;
      try {
        if (localStorage.getItem(`${LEGACY_RECOVERY_FLAG_PREFIX}${uid}`) === 'done') {
          legacyRecoveryDoneMemorySet.add(uid);
          return true;
        }
      } catch {}
      // Lazy non-blocking check in IndexedDB so quota-exhausted localStorage never loops forever
      if (!legacyRecoveryFlagHydratedSet.has(uid)) {
        legacyRecoveryFlagHydratedSet.add(uid);
        readReviewMetaFlag(`${LEGACY_RECOVERY_FLAG_PREFIX}${uid}`).then((val) => {
          if (val === 'done') {
            legacyRecoveryDoneMemorySet.add(uid);
          }
        }).catch(() => {});
      }
      return false;
    },
    markLegacyRecoveryDone(uid) {
      legacyRecoveryDoneMemorySet.add(uid);
      if (typeof window === 'undefined') return;
      try {
        localStorage.setItem(`${LEGACY_RECOVERY_FLAG_PREFIX}${uid}`, 'done');
      } catch {}
      // Mirror to IndexedDB so it survives reloads even when localStorage is full
      writeReviewMetaFlag(`${LEGACY_RECOVERY_FLAG_PREFIX}${uid}`, 'done').catch(() => {});
    },
  }
);

export type {
  DailyChallengeBackfillResult,
  DailyChallengeCommitResult,
  DailyChallengeFetchResult,
};

export function invalidateDailyChallengeReadCache(uid?: string): void {
  dailyChallengeCoordinator.invalidateCache(uid);
}

const dailyChallengeReviewCacheMap = new Map<string, DailyChallengeReviewRecord | null>();

export function clearDailyChallengeFirestoreState(uid?: string): void {
  dailyChallengeCoordinator.clearUserState(uid);
  if (uid) {
    latestCloudDailyChallengeMap.delete(uid);
    lastVaultChunksCacheByUid.delete(uid);
    inFlightUserFetchMap.delete(uid);
    legacyRecoveryDoneMemorySet.delete(uid);
    legacyRecoveryFlagHydratedSet.delete(uid);
    const prefix = `${uid}_`;
    dailyChallengeReviewCacheMap.forEach((_val, key) => {
      if (key.startsWith(prefix)) {
        dailyChallengeReviewCacheMap.delete(key);
      }
    });
  } else {
    latestCloudDailyChallengeMap.clear();
    lastVaultChunksCacheByUid.clear();
    inFlightUserFetchMap.clear();
    legacyRecoveryDoneMemorySet.clear();
    legacyRecoveryFlagHydratedSet.clear();
    dailyChallengeReviewCacheMap.clear();
  }
}

export interface DailyChallengeReviewFetchResult {
  status: 'found' | 'unavailable' | 'denied' | 'error';
  review: DailyChallengeReviewRecord | null;
  error?: string;
}

/**
 * Lazy-loads an immutable Daily Challenge solution review document from
 * `/daily_challenge_reviews/{uid}_{YYYY-MM-DD}` strictly for the authenticated owner.
 * Firestore rules independently enforce ownership + verified completion of that date.
 */
export async function fetchDailyChallengeReviewFromFirestore(
  uid: string,
  date: string,
  opts?: { forceRefresh?: boolean }
): Promise<DailyChallengeReviewFetchResult> {
  if (!uid || uid === 'default_user' || uid.startsWith('guest_') || !isValidChallengeDateString(date)) {
    return { status: 'unavailable', review: null };
  }

  // Strict client-side ownership guard (backed by Firestore rules on server)
  if (!auth.currentUser || auth.currentUser.uid !== uid) {
    return { status: 'denied', review: null, error: 'Authentication mismatch' };
  }

  const reviewId = buildDailyChallengeReviewId(uid, date);
  if (!opts?.forceRefresh && dailyChallengeReviewCacheMap.has(reviewId)) {
    const cached = dailyChallengeReviewCacheMap.get(reviewId) ?? null;
    return cached
      ? { status: 'found', review: cached }
      : { status: 'unavailable', review: null };
  }

  if (isFirestoreQuotaExhausted()) {
    return { status: 'error', review: null, error: 'Cloud service temporarily busy. Please try again later.' };
  }

  try {
    const ref = doc(db, 'daily_challenge_reviews', reviewId);
    const snap = await withStrictTimeout(getDoc(ref), 8000, 'DailyChallengeReviewFetch');

    if (!snap || !snap.exists()) {
      dailyChallengeReviewCacheMap.set(reviewId, null);
      return { status: 'unavailable', review: null };
    }

    const normalized = normalizeDailyChallengeReviewRecord({
      ...snap.data(),
      reviewId: snap.id,
      date: snap.data()?.date || date,
      uid: snap.data()?.uid || uid,
    });

    if (!normalized) {
      dailyChallengeReviewCacheMap.set(reviewId, null);
      return { status: 'unavailable', review: null };
    }

    dailyChallengeReviewCacheMap.set(reviewId, normalized);
    return { status: 'found', review: normalized };
  } catch (err: any) {
    const code = String(err?.code || '').toLowerCase();
    const message = String(err?.message || '');
    if (code.includes('permission-denied') || message.toLowerCase().includes('permission')) {
      return {
        status: 'denied',
        review: null,
        error: 'Solutions are only available after you complete this Daily Challenge.',
      };
    }
    console.warn(`[Daily Challenge Review] Fetch failed for ${reviewId}:`, err);
    return {
      status: 'error',
      review: null,
      error: message || 'Unable to load challenge solutions right now.',
    };
  }
}

/**
 * Atomically commits a completed Daily Challenge attempt to canonical `users/{uid}/dailyChallenges/{YYYY-MM-DD}`,
 * optionally writes the immutable solution review doc `daily_challenge_reviews/{uid}_{YYYY-MM-DD}` in the same transaction,
 * increments `player.rankPoints` idempotently (once per calendar day across concurrent devices & retries),
 * and updates the bounded compatibility `users/{uid}.dailyChallengeHistory` array for published Android builds.
 */
export async function commitDailyChallengeToFirestore(
  uid: string,
  attempt: DailyChallengeAttempt,
  reviewRecord?: DailyChallengeReviewRecord | null
): Promise<DailyChallengeCommitResult> {
  const result = await dailyChallengeCoordinator.commitDailyChallengeAttempt(uid, attempt, {
    reviewRecord: reviewRecord || null,
  });

  if (result.status === 'synced' || result.status === 'already_completed') {
    const known = dailyChallengeCoordinator.getKnownHistory(uid);
    if (known.length > 0) {
      latestCloudDailyChallengeMap.set(uid, known);
    }
    if (
      result.status === 'synced' &&
      reviewRecord &&
      reviewRecord.date === result.attempt.date
    ) {
      const reviewId = buildDailyChallengeReviewId(uid, result.attempt.date);
      dailyChallengeReviewCacheMap.set(reviewId, {
        ...reviewRecord,
        reviewId,
        uid,
        rankPointsAwarded: result.attempt.rankPointsAwarded ?? result.lpAwarded,
      });
    }
    if (typeof result.authoritativeTotalLP === 'number' && isFinite(result.authoritativeTotalLP)) {
      const existingLP = latestCloudLPMap.get(uid);
      latestCloudLPMap.set(uid, {
        rankPoints: Math.max(existingLP?.rankPoints || 0, result.authoritativeTotalLP),
        matchesPlayed: existingLP?.matchesPlayed || 0,
        matchesWon: existingLP?.matchesWon || 0,
        pyqScore: existingLP?.pyqScore || 0,
      });
    }
  }

  return result;
}

/**
 * Surgical, idempotent, resumable backfill that writes ONLY dates missing from canonical
 * `users/{uid}/dailyChallenges/{YYYY-MM-DD}` without rewriting unchanged historical records.
 */
export async function backfillDailyChallengesToCanonicalFirestore(
  uid: string,
  candidates: DailyChallengeAttempt[],
  opts?: {
    knownCanonicalDates?: Set<string>;
    maxBatch?: number;
    markLegacyRecoveryWhenComplete?: boolean;
  }
): Promise<DailyChallengeBackfillResult> {
  const result = await dailyChallengeCoordinator.backfillMissingCanonicalRecords(uid, candidates, opts);
  const known = dailyChallengeCoordinator.getKnownHistory(uid);
  if (known.length > 0) {
    latestCloudDailyChallengeMap.set(uid, known);
  }
  return result;
}

/**
 * Backward-compatible wrapper routing single-attempt saves to the atomic canonical transaction
 * and history-sync calls to surgical missing-only canonical backfill (never rewriting unchanged history).
 */
export async function saveDailyChallengeToFirestore(
  uid: string,
  attempt: any,
  fullHistory: any[]
): Promise<void> {
  if (!uid || uid === 'default_user' || uid.startsWith('guest_')) return;
  if (attempt && attempt.date) {
    await commitDailyChallengeToFirestore(uid, attempt);
    return;
  }
  if (Array.isArray(fullHistory) && fullHistory.length > 0) {
    await backfillDailyChallengesToCanonicalFirestore(uid, fullHistory);
  }
}

/**
 * Deletes a specific day attempt from a user's dailyChallenges subcollection
 */
export async function deleteDailyChallengeDayFromFirestore(uid: string, date: string): Promise<void> {
  if (!isActiveAuthenticatedOwner(uid) || !date) return;
  try {
    const dayDocRef1 = doc(db, 'users', uid, 'dailyChallenges', date);
    const dayDocRef2 = doc(db, 'users', uid, 'daily_challenges', date);
    await Promise.allSettled([
      withTimeout(deleteDoc(dayDocRef1), 4000, undefined),
      withTimeout(deleteDoc(dayDocRef2), 4000, undefined)
    ]);
    invalidateDailyChallengeReadCache(uid);
  } catch (err) {
    console.warn('[DAILY CHALLENGE FIRESTORE] Notice deleting day attempt:', err);
  }
}

/**
 * Shared, deduplicated, 30-day date-bounded retrieval for startup and dashboard views.
 * Eliminates duplicate startup scans, reuses TTL cache, and performs controlled one-time legacy recovery.
 */
export async function fetchDailyChallengeWindowFromFirestore(
  uid: string,
  opts?: {
    existingRootData?: Record<string, any> | null;
    forceRefresh?: boolean;
    includeLegacyRecovery?: boolean;
  }
): Promise<DailyChallengeFetchResult> {
  const result = await dailyChallengeCoordinator.fetchWindowHistory(uid, opts);
  const known = dailyChallengeCoordinator.getKnownHistory(uid);
  if (known.length > 0) {
    latestCloudDailyChallengeMap.set(uid, known);
  }
  return result;
}

/**
 * Returns the user's deduplicated Daily Challenge attempts for the rolling last 30 IST calendar days.
 */
export async function fetchDailyChallengeHistoryFromFirestore(
  uid: string,
  opts?: {
    existingRootData?: Record<string, any> | null;
    forceRefresh?: boolean;
  }
): Promise<DailyChallengeAttempt[]> {
  const res = await fetchDailyChallengeWindowFromFirestore(uid, opts);
  return res.attempts;
}

/**
 * Fast targeted update for player profile (name, avatar, photoURL, targetExam, etc.)
 * Writes directly to `users/{uid}` with merge: true without serializing huge savedWords arrays.
 * This executes in milliseconds and ensures the chosen target exam and profile details are instantly persisted.
 */
export async function saveUserProfileFieldsToFirestore(
  uid: string,
  player: PlayerProfile,
  currentUser?: FirebaseUser | null
): Promise<void> {
  if (!isActiveAuthenticatedOwner(uid)) return;
  const rawPayload = {
    uid,
    displayName: player.name || currentUser?.displayName || null,
    photoURL: player.photoURL !== undefined ? player.photoURL : (currentUser?.photoURL || null),
    email: player.email || currentUser?.email || null,
    player: {
      ...player,
      photoURL: player.photoURL !== undefined ? player.photoURL : (currentUser?.photoURL || null),
      email: player.email || currentUser?.email || null,
    },
    updatedAt: Date.now(),
  };
  const cleanPayload = sanitizeForFirestore(rawPayload);

  // Save local backup snapshot immediately
  if (typeof window !== 'undefined') {
    try {
      const key = `vocabclash_cloud_backup_${uid}`;
      const existingRaw = localStorage.getItem(key);
      const existingData = existingRaw ? JSON.parse(existingRaw) : {};
      existingData.player = cleanPayload.player;
      existingData.displayName = cleanPayload.displayName;
      existingData.photoURL = cleanPayload.photoURL;
      existingData.updatedAt = cleanPayload.updatedAt;
      localStorage.setItem(key, JSON.stringify(existingData));
    } catch { /* storage full */ }
  }

  return enqueueUserWrite(uid, async () => {
    if (!isActiveAuthenticatedOwner(uid)) return;
    const path = `users/${uid}`;
    try {
      const userDocRef = doc(db, 'users', uid);
      await setDocWithConflictRetry(userDocRef, cleanPayload, 'saveUserProfileFieldsToFirestore', {
        maxAttempts: 3,
        timeoutMs: 6000,
      });
    } catch (err) {
      if (!isActiveAuthenticatedOwner(uid) && isFirestorePermissionDeniedError(err)) {
        return;
      }
      handleFirestoreError(err, OperationType.WRITE, path);
    }
  });
}

/**
 * Targeted merge persistence for first-time onboarding preferences.
 * Writes ONLY onboarding metadata, target exam, preferredExams, and practiceFilters
 * using dot-free nested merge so existing LP, rank, tier, streak, vault, and
 * subscription fields are NEVER overwritten.
 */
export async function saveOnboardingPreferencesToFirestore(
  uid: string,
  payload: {
    targetExam: string;
    preferredExams?: ExamType[];
    practiceFilters?: {
      category: QuestionCategory | 'mixed';
      exam: ExamType;
      subExams?: ExamType[];
    };
    onboarding: OnboardingPreferencesState;
  }
): Promise<void> {
  if (!isActiveAuthenticatedOwner(uid)) return;

  const mergePayload = sanitizeForFirestore({
    uid,
    player: {
      targetExam: payload.targetExam,
      ...(Array.isArray(payload.preferredExams) ? { preferredExams: payload.preferredExams } : {}),
      ...(payload.practiceFilters ? { practiceFilters: payload.practiceFilters } : {}),
    },
    ...(payload.practiceFilters ? { practiceFilters: payload.practiceFilters } : {}),
    onboarding: payload.onboarding,
    updatedAt: Date.now(),
  });

  if (typeof window !== 'undefined') {
    try {
      const key = `vocabclash_cloud_backup_${uid}`;
      const existingRaw = localStorage.getItem(key);
      const existingData = existingRaw ? JSON.parse(existingRaw) : {};
      existingData.player = {
        ...(existingData.player || {}),
        ...mergePayload.player,
      };
      if (mergePayload.practiceFilters) {
        existingData.practiceFilters = mergePayload.practiceFilters;
      }
      existingData.onboarding = mergePayload.onboarding;
      existingData.updatedAt = mergePayload.updatedAt;
      localStorage.setItem(key, JSON.stringify(existingData));
    } catch {
      // ignore quota errors
    }
  }

  if (isFirestoreQuotaExhausted()) {
    throw new Error('Cloud sync is temporarily busy. Your choices are saved locally.');
  }

  return enqueueUserWrite(uid, async () => {
    if (!isActiveAuthenticatedOwner(uid)) return;
    const path = `users/${uid}`;
    try {
      const userDocRef = doc(db, 'users', uid);
      await setDocWithConflictRetry(userDocRef, mergePayload, 'saveOnboardingPreferencesToFirestore', {
        maxAttempts: 3,
        timeoutMs: 10000,
      });
    } catch (err) {
      if (!isActiveAuthenticatedOwner(uid) && isFirestorePermissionDeniedError(err)) {
        return;
      }
      handleFirestoreError(err, OperationType.WRITE, path);
      throw err;
    }
  });
}

export type ProfileFetchStatus = 'FOUND' | 'NOT_FOUND' | 'ERROR_OR_TIMEOUT';

export interface ProfileFetchResult {
  status: ProfileFetchStatus;
  data: UserCloudData | null;
  error?: unknown;
}

/**
 * Fetch user state from Firestore with explicit status distinction:
 * - FOUND: docSnap.exists() === true (authoritative cloud profile found)
 * - NOT_FOUND: Positively confirmed docSnap.exists() === false (confirmed new user)
 * - ERROR_OR_TIMEOUT: Network error, timeout, or Firestore permission issue (NEVER create default profile)
 */
export async function fetchUserDataWithStatus(
  uid: string,
  timeoutMs: number = 8000
): Promise<ProfileFetchResult> {
  if (!isActiveAuthenticatedOwner(uid)) return { status: 'ERROR_OR_TIMEOUT', data: null };
  const existingFlight = inFlightUserFetchMap.get(uid);
  if (existingFlight) return existingFlight;

  const flight = _fetchUserDataWithStatusImpl(uid, timeoutMs).finally(() => {
    if (inFlightUserFetchMap.get(uid) === flight) {
      inFlightUserFetchMap.delete(uid);
    }
  });
  inFlightUserFetchMap.set(uid, flight);
  return flight;
}

async function _fetchUserDataWithStatusImpl(
  uid: string,
  timeoutMs: number = 8000
): Promise<ProfileFetchResult> {
  const path = `users/${uid}`;
  
  try {
    if (isFirestoreQuotaExhausted() && typeof window !== 'undefined') {
      const cached = safeGetLocalStorage(`vocabclash_cloud_backup_${uid}`);
      if (cached) {
        try {
          const parsed = JSON.parse(cached);
          if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
            return { status: 'FOUND', data: parsed as UserCloudData };
          }
        } catch {
          // Ignore corrupted local backup and fall through cleanly to Firestore read
        }
      }
    }

    const userDocRef = doc(db, 'users', uid);
    const vaultStateRef = doc(db, 'users', uid, 'vault_state', 'main');
    const TIMEOUT_TOKEN = Symbol('FETCH_TIMEOUT');

    let docSnapResult: any;
    let vaultStateSnap: DocumentSnapshot | null = null;
    try {
      const vaultStatePromise = getDoc(vaultStateRef).catch(() => null);
      docSnapResult = await Promise.race([
        getDoc(userDocRef),
        new Promise(resolve => setTimeout(() => resolve(TIMEOUT_TOKEN), timeoutMs))
      ]);
      if (docSnapResult !== TIMEOUT_TOKEN) {
        vaultStateSnap = await withTimeout(vaultStatePromise, 4000, null);
      }
    } catch (getDocErr) {
      console.warn(`[Firestore] getDoc failed with error for ${uid}:`, getDocErr);
      return { status: 'ERROR_OR_TIMEOUT', data: null, error: getDocErr };
    }

    // 1. Timeout occurred - do NOT interpret as NOT_FOUND!
    if (docSnapResult === TIMEOUT_TOKEN) {
      console.warn(`[Firestore] getDoc timed out after ${timeoutMs}ms for ${uid}`);
      if (typeof window !== 'undefined') {
        const cached = safeGetLocalStorage(`vocabclash_cloud_backup_${uid}`);
        if (cached) {
          try {
            const parsed = JSON.parse(cached);
            if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
              return { status: 'ERROR_OR_TIMEOUT', data: parsed as UserCloudData };
            }
          } catch {}
        }
      }
      return { status: 'ERROR_OR_TIMEOUT', data: null };
    }

    const docSnap = docSnapResult as DocumentSnapshot;

    // 2. Document exists: positively confirmed FOUND
    if (docSnap && docSnap.exists()) {
      const data = docSnap.data() as UserCloudData;

      try {
        // Reuse the already-fetched root doc data (0 redundant root reads) and shared 30-day cache
        const windowRes = await fetchDailyChallengeWindowFromFirestore(uid, {
          existingRootData: data as Record<string, any>,
        });
        if (windowRes.attempts.length > 0) {
          data.dailyChallengeHistory = windowRes.attempts;
        }
        // Surgically backfill only legacy dates missing from canonical `users/{uid}/dailyChallenges`
        if (windowRes.missingFromCanonical.length > 0) {
          backfillDailyChallengesToCanonicalFirestore(uid, windowRes.missingFromCanonical, {
            knownCanonicalDates: windowRes.canonicalDates,
            markLegacyRecoveryWhenComplete: windowRes.legacyScanExecuted,
          }).catch(() => {});
        }
      } catch {}

      // Rehydrate full Mistake Vault from ALL cloud sources:
      // 1) canonical `users/{uid}/vault_state/main`
      // 2) legacy/compatibility `users/{uid}.savedWords`
      // 3) overflow `users/{uid}/vault_chunks`
      const rootVault = Array.isArray(data.savedWords) ? sanitizeVaultList(data.savedWords) : [];
      const vaultStateData = vaultStateSnap && vaultStateSnap.exists() ? (vaultStateSnap.data() as Record<string, any>) : null;
      const canonicalVault = vaultStateData && Array.isArray(vaultStateData.items)
        ? sanitizeVaultList(vaultStateData.items)
        : [];
      const cloudTombstones = sanitizeTombstones(vaultStateData?.tombstones);
      const expectedChunkCount = Math.max(
        Number(data.vaultChunkCount || 0),
        Number(vaultStateData?.chunkCount || 0)
      );

      let chunkItems: SavedWord[] = [];
      if (expectedChunkCount > 0) {
        const metaKey = buildVaultChunksMetaKey(
          expectedChunkCount,
          Number(vaultStateData?.totalCount || data.vaultTotalCount || canonicalVault.length || 0),
          Number(vaultStateData?.updatedAt || data.updatedAt || 0)
        );
        const sharedChunkCache = lastVaultChunksCacheByUid.get(uid);
        if (sharedChunkCache && sharedChunkCache.metaKey === metaKey && sharedChunkCache.items.length > 0) {
          chunkItems = sharedChunkCache.items;
        } else {
          chunkItems = await fetchVaultOverflowChunks(uid);
          if (chunkItems.length > 0) {
            lastVaultChunksCacheByUid.set(uid, { metaKey, items: chunkItems });
          }
        }
      }

      let resolvedCloudVault = mergeVaultLists(rootVault, canonicalVault, cloudTombstones);
      if (chunkItems.length > 0) {
        resolvedCloudVault = mergeVaultLists(resolvedCloudVault, chunkItems, cloudTombstones);
      }

      // Detect if canonical `vault_state/main` needs migration/creation OR root doc was clobbered by an old client
      const rootSig = computeVaultSignature(rootVault);
      const resolvedSig = computeVaultSignature(resolvedCloudVault);
      const rootConfirmed = !docSnap.metadata.fromCache && !docSnap.metadata.hasPendingWrites;
      const canonicalConfirmed = Boolean(vaultStateSnap && !vaultStateSnap.metadata.fromCache && !vaultStateSnap.metadata.hasPendingWrites);
      if (rootConfirmed) confirmedVaultMirrorPayloadByUid.set(uid, vaultMirrorPayloadSignature(data));
      if (canonicalConfirmed && vaultStateSnap?.exists() && vaultStateData) {
        confirmedVaultCanonicalPayloadByUid.set(uid, vaultCanonicalPayloadSignature(vaultStateData));
        confirmedVaultChunkCountByUid.set(uid, Number(vaultStateData?.chunkCount || 0));
      }
      // Null means read failed/timed out, NOT that the canonical document is absent.
      // Never migrate/repair from an incomplete read of a chunked vault.
      const canRepairInline = rootConfirmed && canonicalConfirmed && expectedChunkCount === 0;
      const rootWasClobbered = canRepairInline && Boolean(vaultStateSnap?.exists()) && resolvedCloudVault.length > 0 && rootSig !== resolvedSig;
      const canonicalMissing = canRepairInline && vaultStateSnap?.exists() === false && resolvedCloudVault.length > 0;
      data.vaultNeedsHealing = rootWasClobbered || canonicalMissing;
      data.vaultTombstones = cloudTombstones;
      data.savedWords = resolvedCloudVault;

      latestCloudVaultMap.set(uid, resolvedCloudVault);
      latestCloudTombstonesMap.set(uid, cloudTombstones);
      if (!data.vaultNeedsHealing) {
        lastSavedVaultSigMap.set(uid, resolvedSig);
      }

      if (data.player && typeof data.player.rankPoints === 'number') {
        latestCloudLPMap.set(uid, {
          rankPoints: data.player.rankPoints,
          matchesPlayed: data.player.matchesPlayed || 0,
          matchesWon: data.player.matchesWon || 0,
          pyqScore: typeof data.player.pyqScore === 'number' ? Math.max(0, data.player.pyqScore) : 0,
        });
        console.log(`[Sync] Fetched authoritative cloud profile for ${uid}: LP=${data.player.rankPoints}, PYQ=${data.player.pyqScore || 0}, Vault=${resolvedCloudVault.length} (root=${rootVault.length}, canonical=${canonicalVault.length})`);
      }
      if (data.subscription) {
        latestCloudSubscriptionMap.set(uid, data.subscription);
      }
      if (data.streak && typeof data.streak.currentStreak === 'number') {
        const prevKnownStreak = latestCloudStreakMap.get(uid) || null;
        const normalizedCloudStreak = mergeStreakStates(
          data.streak,
          prevKnownStreak,
          getTodayDateString(),
          null,
          uid
        );
        data.streak = normalizedCloudStreak;
        latestCloudStreakMap.set(uid, normalizedCloudStreak);
      }
      if (data.dailyTarget) {
        const sanitizedCloudTarget = sanitizeDailyTargetState(data.dailyTarget);
        if (sanitizedCloudTarget) {
          const prevKnown = latestCloudDailyTargetMap.get(uid) || null;
          const mergedKnown = mergeDailyTargetStates(
            prevKnown,
            sanitizedCloudTarget,
            getDailyTargetTodayDateString()
          );
          data.dailyTarget = mergedKnown;
          latestCloudDailyTargetMap.set(uid, mergedKnown);
        }
      }
      if (typeof window !== 'undefined') {
        try {
          localStorage.setItem(`vocabclash_cloud_backup_${uid}`, JSON.stringify(data));
        } catch { /* ignore */ }
      }
      return { status: 'FOUND', data };
    }

    // 3. Positively confirmed that document does NOT exist in Firestore
    if (docSnap && !docSnap.exists()) {
      // Check if canonical vault_state/main exists even without root doc
      if (vaultStateSnap && vaultStateSnap.exists()) {
        const vaultStateData = vaultStateSnap.data() as Record<string, any>;
        const canonicalVault = Array.isArray(vaultStateData.items) ? sanitizeVaultList(vaultStateData.items) : [];
        const cloudTombstones = sanitizeTombstones(vaultStateData.tombstones);
        latestCloudVaultMap.set(uid, canonicalVault);
        latestCloudTombstonesMap.set(uid, cloudTombstones);
      }
      console.log(`[Sync] Positively confirmed: User doc for ${uid} does NOT exist (docSnap.exists() === false)`);
      return { status: 'NOT_FOUND', data: null };
    }

    return { status: 'ERROR_OR_TIMEOUT', data: null };
  } catch (err) {
    handleFirestoreError(err, OperationType.GET, path);
    if (typeof window !== 'undefined') {
      const cached = safeGetLocalStorage(`vocabclash_cloud_backup_${uid}`);
      if (cached) {
        try {
          const parsed = JSON.parse(cached);
          if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
            return { status: 'ERROR_OR_TIMEOUT', data: parsed as UserCloudData, error: err };
          }
        } catch { /* ignore */ }
      }
    }
    return { status: 'ERROR_OR_TIMEOUT', data: null, error: err };
  }
}

// Fetch user state from Firestore (backward-compatible wrapper returning UserCloudData | null)
export async function fetchUserDataFromFirestore(uid: string, timeoutMs: number = 8000): Promise<UserCloudData | null> {
  const result = await fetchUserDataWithStatus(uid, timeoutMs);
  return result.data;
}

/**
 * Real-time listener for cross-device synchronization.
 * Subscribes to BOTH `users/{uid}` and canonical `users/{uid}/vault_state/main`
 * so updates on any device sync instantly AND stale root writes can never wipe the vault.
 */
export function subscribeToUserCloudData(
  uid: string,
  onUpdate: (data: UserCloudData) => void
): () => void {
  if (!isActiveAuthenticatedOwner(uid) || isFirestoreQuotaExhausted()) {
    return () => {};
  }
  try {
    const userDocRef = doc(db, 'users', uid);
    const vaultStateRef = doc(db, 'users', uid, 'vault_state', 'main');
    let lastFetchedChunksMetaKey: string | null = null;
    let cachedChunkItems: SavedWord[] = [];
    let lastEmittedVaultCompositeSig: string | null = null;
    let lastEmittedRootSig: string | null = null;

    const unsubRoot = onSnapshot(
      userDocRef,
      (docSnap) => {
        // ACTIVE-UID GUARD: Stale callback rejection if account changed or logged out while queued
        const currentActiveUid = authInstance?.currentUser?.uid;
        if (!currentActiveUid || currentActiveUid !== uid) {
          console.warn('[User Cloud Listener] Stale snapshot callback ignored for inactive UID:', uid, 'active is:', currentActiveUid);
          return;
        }
        if (docSnap.exists()) {
          const data = docSnap.data() as UserCloudData;
          if (!docSnap.metadata.fromCache && !docSnap.metadata.hasPendingWrites) {
            confirmedVaultMirrorPayloadByUid.set(uid, vaultMirrorPayloadSignature(data));
          }
          if (data.player && typeof data.player.rankPoints === 'number') {
            latestCloudLPMap.set(uid, {
              rankPoints: data.player.rankPoints,
              matchesPlayed: data.player.matchesPlayed || 0,
              matchesWon: data.player.matchesWon || 0,
              pyqScore: typeof data.player.pyqScore === 'number' ? Math.max(0, data.player.pyqScore) : 0,
            });
          }
          if (data.streak && typeof data.streak.currentStreak === 'number') {
            const prevKnownStreak = latestCloudStreakMap.get(uid) || null;
            const normalizedSnapStreak = mergeStreakStates(
              data.streak,
              prevKnownStreak,
              getTodayDateString(),
              null,
              uid
            );
            data.streak = normalizedSnapStreak;
            latestCloudStreakMap.set(uid, normalizedSnapStreak);
          }
          if (data.subscription) {
            latestCloudSubscriptionMap.set(uid, data.subscription);
          }
          if (data.dailyTarget) {
            const sanitizedSnapTarget = sanitizeDailyTargetState(data.dailyTarget);
            if (sanitizedSnapTarget) {
              const prevKnown = latestCloudDailyTargetMap.get(uid) || null;
              const mergedSnapTarget = mergeDailyTargetStates(
                prevKnown,
                sanitizedSnapTarget,
                getDailyTargetTodayDateString()
              );
              data.dailyTarget = mergedSnapTarget;
              latestCloudDailyTargetMap.set(uid, mergedSnapTarget);
            }
          }

          const knownTombstones = latestCloudTombstonesMap.get(uid) || [];
          const knownVault = latestCloudVaultMap.get(uid) || [];

          if (Array.isArray(data.savedWords)) {
            const sanitizedSnapVault = sanitizeVaultList(data.savedWords);
            // Anti-clobber: even if root savedWords shrank or came from an older build without tombstones,
            // merge with canonical knownVault honoring tombstones rather than wiping!
            const combinedVault = mergeVaultLists(sanitizedSnapVault, knownVault, knownTombstones);
            const isLocalEcho = Boolean(docSnap.metadata?.hasPendingWrites);
            const rootLostItems =
              !isLocalEcho &&
              !docSnap.metadata.fromCache &&
              confirmedVaultChunkCountByUid.get(uid) === 0 &&
              combinedVault.length > sanitizedSnapVault.length &&
              (!data.vaultChunkCount || data.vaultChunkCount === 0);
            if (rootLostItems) {
              data.vaultNeedsHealing = true;
            }
            data.savedWords = combinedVault;
            data.vaultTombstones = knownTombstones;
            latestCloudVaultMap.set(uid, combinedVault);
          } else if (knownVault.length > 0) {
            data.savedWords = knownVault;
            data.vaultTombstones = knownTombstones;
          }

          const extractedDaily = extractDailyChallengesFromRootDoc(data as Record<string, any>);
          const knownDaily = dailyChallengeCoordinator.getKnownHistory(uid);
          const knownCanonical = dailyChallengeCoordinator.getKnownCanonicalDates(uid);
          const hasUnseenDate = extractedDaily.some((att) => !knownCanonical.has(att.date));
          if (hasUnseenDate) {
            dailyChallengeCoordinator.invalidateCache(uid);
          }
          const mergedDaily = deduplicateDailyChallengeHistory([...knownDaily, ...extractedDaily]);
          if (mergedDaily.length > 0) {
            dailyChallengeCoordinator.recordKnownHistory(uid, mergedDaily);
            latestCloudDailyChallengeMap.set(uid, mergedDaily);
            data.dailyChallengeHistory = mergedDaily;
          }
          const rootSig = stableStringify({
            ...data,
            updatedAt: 0,
            ...(data.dailyTarget ? { dailyTarget: { ...data.dailyTarget, lastUpdated: 0 } } : {}),
          });
          if (rootSig !== lastEmittedRootSig || data.vaultNeedsHealing) {
            lastEmittedRootSig = rootSig;
            onUpdate(data);
          }
        }
      },
      (err) => {
        console.warn('[User Cloud Listener Notice]:', err);
      }
    );

    const unsubVaultState = onSnapshot(
      vaultStateRef,
      async (vaultSnap) => {
        const currentActiveUid = authInstance?.currentUser?.uid;
        if (!currentActiveUid || currentActiveUid !== uid) {
          return;
        }
        if (!vaultSnap.exists()) return;
        const rawState = vaultSnap.data() as Record<string, any>;
        const stateItems = Array.isArray(rawState.items) ? sanitizeVaultList(rawState.items) : [];
        const cloudTombstones = mergeTombstones(
          latestCloudTombstonesMap.get(uid) || [],
          sanitizeTombstones(rawState.tombstones)
        );
        latestCloudTombstonesMap.set(uid, cloudTombstones);

        const chunkCount = Number(rawState.chunkCount || 0);
        const totalCount = Number(rawState.totalCount || stateItems.length || 0);
        const updatedAt = Number(rawState.updatedAt || 0);
        const metaKey = buildVaultChunksMetaKey(chunkCount, totalCount, updatedAt);
        const hasPendingWrites = Boolean(vaultSnap.metadata?.hasPendingWrites);
        if (!hasPendingWrites && !vaultSnap.metadata.fromCache) {
          confirmedVaultCanonicalPayloadByUid.set(uid, vaultCanonicalPayloadSignature(rawState));
          confirmedVaultChunkCountByUid.set(uid, chunkCount);
        }

        let allItems = stateItems;
        if (chunkCount > 0) {
          const sharedChunkCache = lastVaultChunksCacheByUid.get(uid);
          if (sharedChunkCache && sharedChunkCache.metaKey === metaKey && sharedChunkCache.items.length > 0 && !lastFetchedChunksMetaKey) {
            cachedChunkItems = sharedChunkCache.items;
            lastFetchedChunksMetaKey = metaKey;
          }
          if (
            shouldFetchVaultChunksForSnapshot({
              chunkCount,
              hasPendingWrites,
              metaKey,
              lastFetchedMetaKey: lastFetchedChunksMetaKey,
              hasCachedItems: cachedChunkItems.length > 0,
            })
          ) {
            const chunkItems = await fetchVaultOverflowChunks(uid);
            if (authInstance?.currentUser?.uid !== uid) return;
            cachedChunkItems = chunkItems;
            lastFetchedChunksMetaKey = metaKey;
            if (chunkItems.length > 0) {
              lastVaultChunksCacheByUid.set(uid, { metaKey, items: chunkItems });
            }
          }
          if (cachedChunkItems.length > 0) {
            allItems = mergeVaultLists(stateItems, cachedChunkItems, cloudTombstones);
          }
        } else {
          cachedChunkItems = [];
          lastFetchedChunksMetaKey = metaKey;
          lastVaultChunksCacheByUid.delete(uid);
        }

        // Apply incoming tombstones to knownVault cleanly
        const merged = mergeVaultLists(allItems, latestCloudVaultMap.get(uid) || [], cloudTombstones);
        latestCloudVaultMap.set(uid, merged);

        const compositeSig = `${computeVaultSignature(merged)}::${computeVaultTombstonesSignature(cloudTombstones)}`;
        if (compositeSig === lastEmittedVaultCompositeSig) {
          return;
        }
        lastEmittedVaultCompositeSig = compositeSig;

        onUpdate({
          uid,
          savedWords: merged,
          vaultTombstones: cloudTombstones,
        } as UserCloudData);
      },
      (err) => {
        console.warn('[Vault State Listener Notice]:', err);
      }
    );

    return () => {
      unsubRoot();
      unsubVaultState();
    };
  } catch (err) {
    console.warn('[User Cloud Listener Setup]:', err);
    return () => {};
  }
}

// Delete user account and all Firestore documents
export async function deleteUserAccountAndData(
  currentUser: FirebaseUser,
  password?: string
): Promise<{ success: boolean; requiresReauth?: boolean; error?: string }> {
  try {
    // 1. Delete Firestore user document and canonical vault state
    try {
      const userDocRef = doc(db, 'users', currentUser.uid);
      const vaultStateRef = doc(db, 'users', currentUser.uid, 'vault_state', 'main');
      await Promise.allSettled([deleteDoc(vaultStateRef), deleteDoc(userDocRef)]);
      try {
        const { clearLocalVaultForSignOut } = await import('../utils/vaultSyncUtils');
        clearLocalVaultForSignOut(currentUser.uid);
      } catch {}
    } catch (dbErr) {
      console.warn("Notice deleting user doc:", dbErr);
    }

    // 2. Delete Firebase Auth user
    try {
      await deleteUser(currentUser);
      return { success: true };
    } catch (authErr: any) {
      if (authErr?.code === 'auth/requires-recent-login') {
        if (password && currentUser.email) {
          const credential = EmailAuthProvider.credential(currentUser.email, password);
          await reauthenticateWithCredential(currentUser, credential);
          await deleteUser(currentUser);
          return { success: true };
        }
        return { 
          success: false, 
          requiresReauth: true, 
          error: 'Please re-authenticate with your password to delete your account.' 
        };
      }
      throw authErr;
    }
  } catch (err: any) {
    console.error("Account Deletion Error:", err);
    return { 
      success: false, 
      error: err?.message || 'Failed to delete account. Please try again.' 
    };
  }
}


