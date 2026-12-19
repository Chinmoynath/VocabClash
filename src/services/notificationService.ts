import { Capacitor } from '@capacitor/core';
import {
  LocalNotifications,
} from '@capacitor/local-notifications';
import {
  PushNotifications,
  type Token,
  type PushNotificationSchema,
  type ActionPerformed as PushActionPerformed,
} from '@capacitor/push-notifications';
import {
  collection,
  limit,
  onSnapshot,
  orderBy,
  query,
  type Unsubscribe,
} from 'firebase/firestore';
import { auth, db } from './firebaseService';
import { isAndroidCapacitor, isNativeCapacitor, isWebBrowser } from '../utils/platform';
import { resolveVapidConfig } from '../config/notificationConfig';
import { isOnboardingPendingOnFreshLaunch } from '../utils/onboardingManager';
import { isAppBackgrounded, subscribeAppLifecycle } from '../utils/appLifecycleManager';
import { safeGetLocalStorage } from '../utils/safeStorage';
import type {
  AdminCampaignStudioData,
  AdminNotificationStatusResponse,
  AdminTestSendResponse,
  AppNotification,
  AudiencePreviewResult,
  ForegroundNotificationBanner,
  LookupUserResult,
  NotificationActionRoute,
  NotificationCampaignItem,
  NotificationCategory,
  NotificationPlatform,
  NotificationPreferences,
  NotificationReadState,
  PushCapabilityDiagnostics,
  TestAllowlistEntry,
  UserRegisteredDevice,
} from '../types/notifications';

const NOTIFICATION_API_BASE_URL = 'https://www.vocabclash.in';

function resolveNotificationApiUrl(path: string): string {
  const normalized = path.startsWith('/') ? path : `/${path}`;
  return isNativeCapacitor() ? `${NOTIFICATION_API_BASE_URL}${normalized}` : normalized;
}

const STORAGE_KEYS = {
  INSTALLATION_ID: 'vocabclash_notif_installation_id_v1',
  READ_STATE: 'vocabclash_notif_read_state_v2',
  PREFS: 'vocabclash_notif_prefs_v2',
  PROMPT_DISMISSED_AT: 'vocabclash_notif_prompt_dismissed_at_v1',
  PRACTICE_COMPLETED: 'vocabclash_notif_practice_completed_v1',
  REGISTERED_FINGERPRINT: 'vocabclash_notif_token_fp_v1',
  REGISTERED_UID: 'vocabclash_notif_registered_uid_v1',
  PENDING_UNREGISTERS: 'vocabclash_notif_pending_unregisters_v1',
  USER_DISABLED_DEVICE: 'vocabclash_notif_user_disabled_v1',
  DISMISSED_IDS: 'vocabclash_notif_dismissed_ids_v1',
  ANDROID_STARTUP_PROMPTED: 'vocabclash_notif_android_startup_prompted_v1',
};

const PROMPT_DISMISS_COOLDOWN_MS = 7 * 24 * 60 * 60 * 1000; // 7 days

const ANDROID_CHANNELS = [
  {
    id: 'daily_practice',
    name: 'Daily Practice',
    description: 'Daily Challenge and vocabulary practice reminders',
    importance: 3 as const,
  },
  {
    id: 'revision_reminders',
    name: 'Revision Reminders',
    description: 'Mistake Vault and due vocabulary revision reminders',
    importance: 3 as const,
  },
  {
    id: 'challenges_rankings',
    name: 'Challenges and Rankings',
    description: '1v1 Vocab Duel invites and leaderboard updates',
    importance: 3 as const,
  },
  {
    id: 'important_updates',
    name: 'Important Updates',
    description: 'Important exam alerts, PYQ drops, and account updates',
    importance: 4 as const,
  },
  {
    id: 'offers_announcements',
    name: 'Offers and Announcements',
    description: 'Optional announcements and special offers',
    importance: 2 as const,
  },
];

export interface NotificationSnapshot {
  notifications: AppNotification[];
  unreadCount: number;
  hasUnread: boolean;
  preferences: NotificationPreferences;
  foregroundBanner: ForegroundNotificationBanner | null;
  shouldShowPermissionPrompt: boolean;
  inboxHasMore: boolean;
  inboxLoading: boolean;
  inboxLoaded: boolean;
  registeredTokenFingerprint: string | null;
}

type SnapshotListener = (snapshot: NotificationSnapshot) => void;
type RouteListener = (route: NotificationActionRoute) => void;

const DEFAULT_PREFERENCES: NotificationPreferences = {
  masterEnabled: true,
  categories: {
    dailyPractice: true,
    streakReminders: true,
    mistakeVaultRevision: true,
    newPyqExamAlerts: true,
    duelsChallenges: true,
    productUpdates: true,
    offersPromotions: false,
  },
  preferredTimeWindow: 'evening_19',
  frequency: '3_per_week',
  quietHoursStart: 22,
  quietHoursEnd: 7,
  timezone: 'Asia/Kolkata',
};

function safeJsonParse<T>(raw: string | null, fallback: T): T {
  if (!raw) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

function getOrCreateInstallationId(): string {
  if (typeof window === 'undefined') return 'ssr_installation';
  try {
    const existing = localStorage.getItem(STORAGE_KEYS.INSTALLATION_ID);
    if (existing && existing.length >= 12) return existing;
    const randomPart =
      typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
        ? crypto.randomUUID().replace(/-/g, '')
        : `${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 14)}`;
    const prefix = isAndroidCapacitor() ? 'and' : 'web';
    const created = `${prefix}_${randomPart}`;
    localStorage.setItem(STORAGE_KEYS.INSTALLATION_ID, created);
    return created;
  } catch {
    return `ephemeral_${Date.now().toString(36)}`;
  }
}

function detectNotificationPlatform(): NotificationPlatform {
  if (isAndroidCapacitor()) return 'android_native';
  if (typeof navigator === 'undefined') return 'web_other';
  const ua = navigator.userAgent.toLowerCase();
  const isStandalone =
    typeof window !== 'undefined' &&
    (window.matchMedia?.('(display-mode: standalone)')?.matches ||
      (navigator as any).standalone === true);
  if (/iphone|ipad|ipod/.test(ua) && isStandalone) return 'web_safari_pwa';
  if (ua.includes('edg/')) return 'web_edge';
  if (ua.includes('firefox/')) return 'web_firefox';
  if (ua.includes('chrome/') || ua.includes('crios')) return 'web_chrome';
  return 'web_other';
}

function isSafariDesktopBrowser(): boolean {
  if (typeof navigator === 'undefined') return false;
  const ua = navigator.userAgent;
  const isIOS = /iPhone|iPad|iPod/i.test(ua);
  const isSafari = /Safari\//i.test(ua) && !/Chrome\/|Chromium\/|Edg\/|OPR\/|Firefox\/|CriOS|FxiOS/i.test(ua);
  return isSafari && !isIOS;
}

function getDeviceLabel(): string {
  if (isAndroidCapacitor()) return 'Android App (in.vocabclash.twa)';
  if (typeof navigator === 'undefined') return 'Web Browser';
  const ua = navigator.userAgent;
  const isMobile = /Android|iPhone|iPad|Mobile/i.test(ua);
  const browser = ua.includes('Edg/')
    ? 'Edge'
    : ua.includes('Firefox/')
    ? 'Firefox'
    : ua.includes('Chrome/')
    ? 'Chrome'
    : ua.includes('Safari/')
    ? 'Safari'
    : 'Browser';
  return `${browser} (${isMobile ? 'Mobile Web' : 'Desktop Web'})`;
}

function createFreshInstallationId(): string {
  const randomPart =
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID().replace(/-/g, '')
      : `${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 14)}`;
  const prefix = isAndroidCapacitor() ? 'and' : 'web';
  return `${prefix}_${randomPart}`;
}

function getUserTimezone(): string {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || 'Asia/Kolkata';
  } catch {
    return 'Asia/Kolkata';
  }
}

function normalizeDestinationRoute(raw: unknown): NotificationActionRoute {
  if (typeof raw !== 'string') return 'arena';
  const val = raw.trim().toLowerCase();
  switch (val) {
    case 'daily_challenge':
    case 'daily':
      return 'daily_challenge';
    case 'pyq_drill':
    case 'practice':
      return 'pyq_drill';
    case 'mistake_vault':
    case 'mistakes':
      return 'mistake_vault';
    case 'due_revision':
      return 'due_revision';
    case 'arena':
    case 'battle':
    case '1v1':
      return 'arena';
    case 'leaderboard':
      return 'leaderboard';
    case 'ai_coach':
      return 'ai_coach';
    case 'articles':
      return 'articles';
    case 'premium':
      return 'premium';
    default:
      return 'arena';
  }
}

function getWebPushUnsupportedReason(): string | null {
  if (isNativeCapacitor()) return null;
  if (typeof window === 'undefined' || typeof navigator === 'undefined') {
    return 'Browser environment unavailable.';
  }
  const ua = navigator.userAgent.toLowerCase();
  const isIOS = /iphone|ipad|ipod/.test(ua);
  const isStandalone =
    window.matchMedia?.('(display-mode: standalone)')?.matches ||
    (navigator as any).standalone === true;
  if (isIOS && !isStandalone) {
    return 'On iPhone/iPad, tap Share -> Add to Home Screen first to enable Web Push notifications.';
  }
  if (!('Notification' in window) || !('serviceWorker' in navigator) || !('PushManager' in window)) {
    return 'This browser does not support Web Push notifications.';
  }
  if (!window.isSecureContext) {
    return 'Web Push requires HTTPS.';
  }
  return null;
}

class VocabClashNotificationService {
  private initialized = false;
  private installationId = getOrCreateInstallationId();
  private currentUid: string | null = null;
  private previousUid: string | null = null;
  private adminBroadcasts: Omit<AppNotification, 'isRead'>[] = [];
  private sessionReceivedItems: Omit<AppNotification, 'isRead'>[] = [];
  private persistentInboxItems: AppNotification[] = [];
  private persistentInboxUnreadCount = 0;
  private inboxHasMore = false;
  private inboxNextCursor: number | null = null;
  private inboxLoading = false;
  private inboxLoaded = false;
  private foregroundBanner: ForegroundNotificationBanner | null = null;
  private pendingColdStartRoute: NotificationActionRoute | null = null;
  private firestoreUnsub: Unsubscribe | null = null;
  private listeners = new Set<SnapshotListener>();
  private routeListeners = new Set<RouteListener>();
  private nativeListenersBound = false;
  private swListenerBound = false;
  private lastRegistrationError: string | null = null;
  private registeredTokenFingerprint: string | null = null;
  private practiceCompletedForPrompt = false;
  private isLearningSessionBusy = false;
  private authHydrated = false;
  private pendingNativeToken: string | null = null;
  private nativeRegisterAutoSync = true;
  private nativeRegistrationWaiters: Array<(ok: boolean) => void> = [];
  private swRetryScheduled = false;
  private nativePermissionStatus: 'prompt' | 'prompt-with-rationale' | 'granted' | 'denied' | 'unsupported' = 'prompt';
  private lastAutoSyncAttemptAt = 0;
  private androidStartupPromptInFlight = false;
  private lastInboxFetchedAt = 0;
  private lastInboxFetchedUid: string | null = null;
  private lastPrefsPulledAt = 0;
  private lastPrefsPulledUid: string | null = null;
  private unsubLifecycle: (() => void) | null = null;

  private readState: NotificationReadState;
  private preferences: NotificationPreferences;
  private dismissedIds: string[] = [];

  constructor() {
    this.readState = safeJsonParse<NotificationReadState>(
      safeGetLocalStorage(STORAGE_KEYS.READ_STATE),
      { lastReadAt: 0, readIds: [] }
    );
    this.dismissedIds = safeJsonParse<string[]>(
      safeGetLocalStorage(STORAGE_KEYS.DISMISSED_IDS),
      []
    );
    const savedPrefs = safeJsonParse<Partial<NotificationPreferences>>(
      safeGetLocalStorage(STORAGE_KEYS.PREFS),
      {}
    );
    this.preferences = {
      ...DEFAULT_PREFERENCES,
      ...savedPrefs,
      categories: {
        ...DEFAULT_PREFERENCES.categories,
        ...(savedPrefs.categories || {}),
      },
      timezone: getUserTimezone(),
    };
    this.registeredTokenFingerprint = safeGetLocalStorage(STORAGE_KEYS.REGISTERED_FINGERPRINT);
    this.practiceCompletedForPrompt = safeGetLocalStorage(STORAGE_KEYS.PRACTICE_COMPLETED) === '1';
  }

  public async initialize(uid: string | null): Promise<void> {
    if (this.initialized) {
      await this.setActiveUser(uid);
      return;
    }
    this.initialized = true;
    this.currentUid = uid;
    this.previousUid = uid;

    // 1. Ensure no legacy auto-scheduled 10 AM / 7 PM local notifications remain queued
    await this.cancelLegacyAutoLocalNotifications();

    // 2. Subscribe read-only to legacy notifications collection for Bell compatibility (paused when backgrounded)
    if (!isAppBackgrounded()) {
      this.subscribeToLegacyNotifications();
    }
    if (!this.unsubLifecycle) {
      this.unsubLifecycle = subscribeAppLifecycle(({ isForeground }) => {
        if (!isForeground) {
          this.unsubscribeLegacyNotifications();
        } else {
          this.subscribeToLegacyNotifications();
        }
      });
    }

    // 3. Setup platform-specific listeners; defer Android runtime notification prompt if first-time onboarding is pending
    if (isAndroidCapacitor()) {
      await this.setupAndroidChannelsAndListeners();
      if (!isOnboardingPendingOnFreshLaunch()) {
        this.scheduleAndroidFirstLaunchPermissionPrompt();
      }
    } else if (isWebBrowser()) {
      this.setupWebServiceWorkerMessageListener();
      this.consumeColdStartWebUrlEvent();
    }

    // 4. If user is already signed in AND permission is already granted, silently refresh registration
    if (uid && !isAppBackgrounded()) {
      this.flushPendingUnregisters().catch(() => {});
      if (this.pendingNativeToken) {
        this.registerTokenWithBackend(this.pendingNativeToken, 'android_native', 'granted', true).catch(() => {});
      }
      this.syncRegistrationIfAlreadyGranted().catch(() => {});
      this.pullPreferencesFromBackend(false).catch(() => {});
      this.loadInbox(true, false).catch(() => {});
    }

    if (typeof window !== 'undefined') {
      window.addEventListener('online', () => {
        this.flushPendingUnregisters().catch(() => {});
        if (auth.currentUser && !this.registeredTokenFingerprint && !this.isDeviceLocallyDisabledByUser()) {
          this.syncRegistrationIfAlreadyGranted().catch(() => {});
        }
      });
      const maybeResyncOnActive = () => {
        if (isAppBackgrounded()) return;
        if (!auth.currentUser || this.registeredTokenFingerprint || this.isDeviceLocallyDisabledByUser()) {
          return;
        }
        const now = Date.now();
        if (now - this.lastAutoSyncAttemptAt < 30_000) return;
        this.lastAutoSyncAttemptAt = now;
        this.syncRegistrationIfAlreadyGranted().catch(() => {});
      };
      window.addEventListener('focus', maybeResyncOnActive);
      if (typeof document !== 'undefined') {
        document.addEventListener('visibilitychange', maybeResyncOnActive);
      }
    }

    this.emitSnapshot();
  }

  private clearLocalSessionStateForAccountChange(): void {
    this.rotateInstallationId();
    this.sessionReceivedItems = [];
    this.persistentInboxItems = [];
    this.persistentInboxUnreadCount = 0;
    this.inboxHasMore = false;
    this.inboxNextCursor = null;
    this.inboxLoaded = false;
    this.foregroundBanner = null;
    this.registeredTokenFingerprint = null;
    this.swRetryScheduled = false;
    this.lastAutoSyncAttemptAt = 0;
    this.lastInboxFetchedAt = 0;
    this.lastInboxFetchedUid = null;
    this.lastPrefsPulledAt = 0;
    this.lastPrefsPulledUid = null;
    try {
      localStorage.removeItem(STORAGE_KEYS.REGISTERED_FINGERPRINT);
      localStorage.removeItem(STORAGE_KEYS.REGISTERED_UID);
      localStorage.removeItem(STORAGE_KEYS.USER_DISABLED_DEVICE);
    } catch {
      // ignore
    }
  }

  public async setActiveUser(nextUid: string | null): Promise<void> {
    const prev = this.currentUid;
    if (prev === nextUid) return;

    // Safe logout / account switching: capture outgoing installationId & rotate synchronously BEFORE awaiting network
    if (prev && prev !== nextUid) {
      const outgoingInstallationId = this.installationId;
      this.clearLocalSessionStateForAccountChange();
      this.previousUid = prev;
      this.currentUid = nextUid;
      this.emitSnapshot();
      await this.unregisterDeviceInstallation(
        outgoingInstallationId,
        'account_switch_or_logout',
        prev
      );
    } else {
      this.previousUid = prev;
      this.currentUid = nextUid;
    }

    if (nextUid && !isAppBackgrounded()) {
      this.flushPendingUnregisters().catch(() => {});
      if (this.pendingNativeToken) {
        this.registerTokenWithBackend(this.pendingNativeToken, 'android_native', 'granted', true).catch(() => {});
      }
      this.syncRegistrationIfAlreadyGranted().catch(() => {});
      this.pullPreferencesFromBackend(false).catch(() => {});
      this.loadInbox(true, false).catch(() => {});
    }

    this.emitSnapshot();
  }

  /**
   * Call immediately BEFORE Firebase signOut() while the outgoing user's ID token is still valid,
   * ensuring the server unbinds this installation from the outgoing account cleanly.
   * Synchronously clears currentUid and rotates installationId BEFORE awaiting the network call so:
   *  - A 600ms logout timeout race can never leave the old installationId in localStorage
   *  - Subsequent auth.signOut() -> setActiveUser(null) will not double-unregister or double-rotate
   */
  public async prepareForLogout(): Promise<void> {
    const outgoingUid = this.currentUid || auth.currentUser?.uid || null;
    const outgoingInstallationId = this.installationId;
    this.previousUid = outgoingUid;
    this.currentUid = null;
    this.clearLocalSessionStateForAccountChange();
    this.emitSnapshot();
    await this.unregisterDeviceInstallation(outgoingInstallationId, 'user_logout', outgoingUid);
  }

  private rotateInstallationId(): void {
    const fresh = createFreshInstallationId();
    this.installationId = fresh;
    try {
      localStorage.setItem(STORAGE_KEYS.INSTALLATION_ID, fresh);
    } catch {
      // ignore
    }
  }

  public setAuthHydrated(ready: boolean): void {
    if (this.authHydrated === ready) return;
    this.authHydrated = ready;
    if (ready && this.pendingColdStartRoute && this.routeListeners.size > 0) {
      const queued = this.pendingColdStartRoute;
      this.pendingColdStartRoute = null;
      this.routeListeners.forEach((fn) => {
        try {
          fn(queued);
        } catch {
          // ignore
        }
      });
    }
  }

  public setLearningSessionBusy(busy: boolean): void {
    if (this.isLearningSessionBusy === busy) return;
    this.isLearningSessionBusy = busy;
    this.emitSnapshot();
  }

  /**
   * Marks that the learner completed meaningful practice (PYQ drill, Daily Challenge, or duel),
   * enabling the non-intrusive contextual permission prompt if permission has not been decided yet.
   */
  public markMeaningfulPracticeCompleted(): void {
    this.practiceCompletedForPrompt = true;
    try {
      localStorage.setItem(STORAGE_KEYS.PRACTICE_COMPLETED, '1');
    } catch {
      // ignore
    }
    this.emitSnapshot();
  }

  public dismissContextualPrompt(): void {
    try {
      localStorage.setItem(STORAGE_KEYS.PROMPT_DISMISSED_AT, String(Date.now()));
    } catch {
      // ignore
    }
    this.emitSnapshot();
  }

  public dismissForegroundBanner(): void {
    this.foregroundBanner = null;
    this.emitSnapshot();
  }

  public openForegroundBanner(): void {
    const banner = this.foregroundBanner;
    if (!banner) return;
    this.foregroundBanner = null;
    this.recordOpenEvent({
      notificationId: banner.notificationId,
      testSendId: banner.testSendId,
      destination: banner.destination,
      platform: banner.platform,
      launchMode: 'foreground_banner',
    }).catch(() => {});
    this.dispatchRoute(banner.destination);
    this.emitSnapshot();
  }

  public subscribe(listener: SnapshotListener): () => void {
    this.listeners.add(listener);
    listener(this.getSnapshot());
    return () => {
      this.listeners.delete(listener);
    };
  }

  public onNotificationRoute(listener: RouteListener): () => void {
    this.routeListeners.add(listener);
    if (this.pendingColdStartRoute && this.authHydrated) {
      const queued = this.pendingColdStartRoute;
      this.pendingColdStartRoute = null;
      setTimeout(() => listener(queued), 0);
    }
    return () => {
      this.routeListeners.delete(listener);
    };
  }

  public getSnapshot(): NotificationSnapshot {
    const merged = this.buildMergedNotifications();
    const localUnread = merged.filter((n) => !n.isPersistentInbox && !n.isRead).length;
    const persistentUnread = this.inboxLoaded
      ? this.persistentInboxUnreadCount
      : merged.filter((n) => n.isPersistentInbox && !n.isRead).length;
    const unreadCount = Math.max(
      merged.filter((n) => !n.isRead).length,
      persistentUnread + localUnread
    );
    return {
      notifications: merged,
      unreadCount,
      hasUnread: unreadCount > 0,
      preferences: this.preferences,
      foregroundBanner: this.foregroundBanner,
      shouldShowPermissionPrompt: this.computeShouldShowContextualPrompt(),
      inboxHasMore: this.inboxHasMore,
      inboxLoading: this.inboxLoading,
      inboxLoaded: this.inboxLoaded,
      registeredTokenFingerprint: this.registeredTokenFingerprint,
    };
  }

  private computeShouldShowContextualPrompt(): boolean {
    if (!this.currentUid) return false;
    if (this.isLearningSessionBusy) return false;
    if (!this.preferences.masterEnabled) return false;

    try {
      const dismissedAt = Number(localStorage.getItem(STORAGE_KEYS.PROMPT_DISMISSED_AT) || '0');
      if (dismissedAt > 0 && Date.now() - dismissedAt < PROMPT_DISMISS_COOLDOWN_MS) {
        return false;
      }
    } catch {
      // ignore
    }

    if (isAndroidCapacitor()) {
      // Show only if native permission isn't explicitly denied/unsupported AND device isn't already registered
      if (
        this.nativePermissionStatus === 'denied' ||
        this.nativePermissionStatus === 'unsupported'
      ) {
        return false;
      }
      return !this.registeredTokenFingerprint;
    }

    if (isWebBrowser()) {
      if (getWebPushUnsupportedReason()) return false;
      const vapid = resolveVapidConfig();
      if (!vapid.isConfigured || vapid.hasConflict) return false;
      if (typeof Notification === 'undefined') return false;
      return Notification.permission === 'default';
    }

    return false;
  }

  private buildMergedNotifications(): AppNotification[] {
    const readSet = new Set(this.readState.readIds);
    const dismissedSet = new Set(this.dismissedIds);
    const result: AppNotification[] = [];
    const seenIds = new Set<string>();
    const seenCampaignIds = new Set<string>();

    // 1. Authoritative server-persisted user inbox items take precedence (1 entry per user per campaign)
    for (const item of this.persistentInboxItems) {
      if (dismissedSet.has(item.id) || (item.campaignId && dismissedSet.has(item.campaignId))) {
        continue;
      }
      seenIds.add(item.id);
      if (item.campaignId) seenCampaignIds.add(item.campaignId);
      result.push(item);
    }

    // 2. Session foreground pushes (skip if already represented by authoritative persistent inbox entry)
    for (const item of this.sessionReceivedItems) {
      if (
        dismissedSet.has(item.id) ||
        seenIds.has(item.id) ||
        seenCampaignIds.has(item.id)
      ) {
        continue;
      }
      seenIds.add(item.id);
      result.push({
        ...item,
        isRead: readSet.has(item.id) || item.createdAt <= this.readState.lastReadAt,
      });
    }

    // 3. Legacy public announcements (read-only compatibility)
    for (const item of this.adminBroadcasts) {
      if (dismissedSet.has(item.id) || seenIds.has(item.id)) continue;
      seenIds.add(item.id);
      result.push({
        ...item,
        isRead: readSet.has(item.id) || item.createdAt <= this.readState.lastReadAt,
      });
    }

    return result.sort((a, b) => b.createdAt - a.createdAt);
  }

  private emitSnapshot(): void {
    const snap = this.getSnapshot();
    this.listeners.forEach((listener) => {
      try {
        listener(snap);
      } catch {
        // ignore subscriber errors
      }
    });
  }

  private dispatchRoute(route: NotificationActionRoute): void {
    if (route === 'none') return;
    if (this.routeListeners.size === 0 || !this.authHydrated) {
      this.pendingColdStartRoute = route;
      return;
    }
    this.routeListeners.forEach((fn) => {
      try {
        fn(route);
      } catch {
        // ignore
      }
    });
  }

  public markAllAsRead(_uid?: string | null): void {
    const now = Date.now();
    const allIds = this.buildMergedNotifications().map((n) => n.id);
    this.readState = {
      lastReadAt: Math.max(now, this.readState.lastReadAt),
      readIds: Array.from(new Set([...this.readState.readIds, ...allIds])).slice(-150),
    };
    this.persistReadState();

    // Update persistent inbox items optimistically & sync cross-device via server API
    const hadPersistentUnread = this.persistentInboxItems.some((item) => !item.isRead) || this.persistentInboxUnreadCount > 0;
    this.persistentInboxItems = this.persistentInboxItems.map((item) => ({
      ...item,
      isRead: true,
      readAt: item.readAt || now,
    }));
    this.persistentInboxUnreadCount = 0;
    this.emitSnapshot();

    if (hadPersistentUnread && auth.currentUser) {
      this.syncMarkAllInboxRead().catch(() => {});
    }
  }

  public markOneAsRead(notificationId: string, _uid?: string | null): void {
    let changed = false;
    if (!this.readState.readIds.includes(notificationId)) {
      this.readState = {
        ...this.readState,
        readIds: [...this.readState.readIds, notificationId].slice(-150),
      };
      this.persistReadState();
      changed = true;
    }

    // Match either direct inboxId or campaignId
    const matchedPersistent = this.persistentInboxItems.find(
      (item) => item.id === notificationId || item.campaignId === notificationId
    );
    if (matchedPersistent && !matchedPersistent.isRead) {
      const now = Date.now();
      this.persistentInboxItems = this.persistentInboxItems.map((item) =>
        item.id === matchedPersistent.id ? { ...item, isRead: true, readAt: now } : item
      );
      this.persistentInboxUnreadCount = Math.max(0, this.persistentInboxUnreadCount - 1);
      changed = true;
      if (auth.currentUser) {
        this.syncMarkInboxRead(matchedPersistent.id).catch(() => {});
      }
    }

    if (changed) {
      this.emitSnapshot();
    }
  }

  public deleteNotification(notification: AppNotification | string): void {
    const targetId = typeof notification === 'string' ? notification : notification.id;
    if (!targetId) return;

    const matchedPersistent = this.persistentInboxItems.find(
      (item) => item.id === targetId || item.campaignId === targetId
    );
    const campaignId =
      typeof notification === 'object'
        ? notification.campaignId || matchedPersistent?.campaignId
        : matchedPersistent?.campaignId;

    const idsToDismiss = [targetId];
    if (matchedPersistent?.id && matchedPersistent.id !== targetId) {
      idsToDismiss.push(matchedPersistent.id);
    }
    if (campaignId && !idsToDismiss.includes(campaignId)) {
      idsToDismiss.push(campaignId);
    }

    this.dismissedIds = Array.from(new Set([...this.dismissedIds, ...idsToDismiss])).slice(-200);
    this.persistDismissedIds();

    this.sessionReceivedItems = this.sessionReceivedItems.filter(
      (item) => item.id !== targetId && (!campaignId || item.id !== campaignId)
    );

    const removedPersistent = this.persistentInboxItems.filter(
      (item) =>
        item.id === targetId ||
        (campaignId ? item.campaignId === campaignId || item.id === campaignId : false)
    );
    if (removedPersistent.length > 0) {
      const removedUnreadCount = removedPersistent.filter((item) => !item.isRead).length;
      const removedIds = new Set(removedPersistent.map((item) => item.id));
      this.persistentInboxItems = this.persistentInboxItems.filter((item) => !removedIds.has(item.id));
      this.persistentInboxUnreadCount = Math.max(
        0,
        this.persistentInboxUnreadCount - removedUnreadCount
      );
    }

    this.emitSnapshot();

    const shouldDeleteOnServer =
      (typeof notification === 'object' && notification.isPersistentInbox) ||
      Boolean(matchedPersistent);

    if (shouldDeleteOnServer && auth.currentUser) {
      this.syncDeleteInboxEntry(matchedPersistent?.id || targetId).catch(() => {});
    }
  }

  public async loadInbox(reset = true, force = false): Promise<void> {
    const user = auth.currentUser;
    if (!user) return;
    if (this.inboxLoading) return;
    if (!force && isAppBackgrounded()) return;
    if (!reset && !this.inboxHasMore) return;
    if (
      reset &&
      !force &&
      this.inboxLoaded &&
      this.lastInboxFetchedUid === user.uid &&
      Date.now() - this.lastInboxFetchedAt < 180_000
    ) {
      return;
    }

    this.inboxLoading = true;
    this.emitSnapshot();
    try {
      const idToken = await user.getIdToken();
      const params = new URLSearchParams({ limit: '20' });
      if (!reset && this.inboxNextCursor) {
        params.set('cursor', String(this.inboxNextCursor));
      }
      const res = await fetch(resolveNotificationApiUrl(`/api/notifications/inbox?${params.toString()}`), {
        method: 'GET',
        headers: { Authorization: `Bearer ${idToken}` },
      });
      if (!res.ok) return;
      const data = await res.json();
      if (!data?.success || !Array.isArray(data.items)) return;

      const dismissedSet = new Set(this.dismissedIds);
      const readSet = new Set(this.readState.readIds);
      const mappedAll: AppNotification[] = data.items.map((raw: any) => ({
        id: String(raw.id),
        campaignId: typeof raw.campaignId === 'string' ? raw.campaignId : undefined,
        title: String(raw.title || ''),
        body: String(raw.body || ''),
        category: (raw.category || 'important_updates') as NotificationCategory,
        source: raw.source === 'test_campaign' ? 'test_campaign' : 'campaign',
        actionRoute: normalizeDestinationRoute(raw.destination),
        createdAt: Number(raw.createdAt) || Date.now(),
        isRead: raw.isRead === true,
        readAt: typeof raw.readAt === 'number' ? raw.readAt : null,
        isPersistentInbox: true,
      }));
      const dismissedUnreadOnServer = mappedAll.filter(
        (m) => !m.isRead && (dismissedSet.has(m.id) || (m.campaignId && dismissedSet.has(m.campaignId)))
      ).length;

      // Reconcile cold-start push taps (Android/Web) that ran markOneAsRead before loadInbox finished
      const locallyReadPendingSync: string[] = [];
      const mapped = mappedAll
        .filter((m) => !dismissedSet.has(m.id) && (!m.campaignId || !dismissedSet.has(m.campaignId)))
        .map((m) => {
          if (!m.isRead && (readSet.has(m.id) || (m.campaignId && readSet.has(m.campaignId)))) {
            locallyReadPendingSync.push(m.id);
            return { ...m, isRead: true, readAt: m.readAt || Date.now() };
          }
          return m;
        });

      locallyReadPendingSync.forEach((id) => {
        this.syncMarkInboxRead(id).catch(() => {});
      });

      if (reset) {
        this.persistentInboxItems = mapped;
      } else {
        const existingIds = new Set(this.persistentInboxItems.map((i) => i.id));
        const nextItems = mapped.filter((i) => !existingIds.has(i.id));
        this.persistentInboxItems = [...this.persistentInboxItems, ...nextItems];
      }

      const rawUnread = typeof data.unreadCount === 'number' ? data.unreadCount : 0;
      this.persistentInboxUnreadCount = Math.max(
        0,
        rawUnread - dismissedUnreadOnServer - locallyReadPendingSync.length
      );
      this.inboxHasMore = data.hasMore === true;
      this.inboxNextCursor = typeof data.nextCursor === 'number' ? data.nextCursor : null;
      this.inboxLoaded = true;
      this.lastInboxFetchedAt = Date.now();
      this.lastInboxFetchedUid = user.uid;
    } catch {
      // non-fatal
    } finally {
      this.inboxLoading = false;
      this.emitSnapshot();
    }
  }

  private async syncMarkInboxRead(inboxId: string): Promise<void> {
    const user = auth.currentUser;
    if (!user) return;
    const idToken = await user.getIdToken();
    await fetch(resolveNotificationApiUrl('/api/notifications/inbox'), {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${idToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ action: 'mark_read', inboxId }),
    });
  }

  private async syncMarkAllInboxRead(): Promise<void> {
    const user = auth.currentUser;
    if (!user) return;
    const idToken = await user.getIdToken();
    await fetch(resolveNotificationApiUrl('/api/notifications/inbox'), {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${idToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ action: 'mark_all_read' }),
    });
  }

  private async syncDeleteInboxEntry(inboxId: string): Promise<void> {
    const user = auth.currentUser;
    if (!user) return;
    const idToken = await user.getIdToken();
    await fetch(resolveNotificationApiUrl('/api/notifications/inbox'), {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${idToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ action: 'delete', inboxId }),
    });
  }

  private persistDismissedIds(): void {
    try {
      localStorage.setItem(STORAGE_KEYS.DISMISSED_IDS, JSON.stringify(this.dismissedIds));
    } catch {
      // ignore
    }
  }

  private persistReadState(): void {
    try {
      localStorage.setItem(STORAGE_KEYS.READ_STATE, JSON.stringify(this.readState));
    } catch {
      // ignore
    }
  }

  private async cancelLegacyAutoLocalNotifications(): Promise<void> {
    if (!isAndroidCapacitor() || !Capacitor.isPluginAvailable('LocalNotifications')) return;
    try {
      const pending = await LocalNotifications.getPending();
      const legacyIds = (pending?.notifications || [])
        .filter((n) => (n.id >= 101000 && n.id <= 101020) || (n.id >= 190000 && n.id <= 190020))
        .map((n) => ({ id: n.id }));
      if (legacyIds.length > 0) {
        await LocalNotifications.cancel({ notifications: legacyIds });
      }
    } catch {
      // non-fatal
    }
  }

  private unsubscribeLegacyNotifications(): void {
    if (this.firestoreUnsub) {
      try {
        this.firestoreUnsub();
      } catch {
        // ignore
      }
      this.firestoreUnsub = null;
    }
  }

  private subscribeToLegacyNotifications(): void {
    if (this.firestoreUnsub || isAppBackgrounded()) return;
    try {
      const q = query(
        collection(db, 'notifications'),
        orderBy('createdAt', 'desc'),
        limit(20)
      );
      this.firestoreUnsub = onSnapshot(
        q,
        (snapshot) => {
          const items: Omit<AppNotification, 'isRead'>[] = [];
          snapshot.forEach((docSnap) => {
            const d = docSnap.data();
            if (!d || typeof d.title !== 'string' || typeof d.body !== 'string') return;
            items.push({
              id: docSnap.id,
              title: d.title,
              body: d.body,
              category: d.category || 'announcement',
              source: 'admin',
              actionRoute: normalizeDestinationRoute(d.actionRoute),
              createdAt: typeof d.createdAt === 'number' ? d.createdAt : Date.now(),
              sentBy: typeof d.sentBy === 'string' ? d.sentBy : undefined,
            });
          });
          this.adminBroadcasts = items;
          this.emitSnapshot();
        },
        () => {
          // Silently ignore if offline or rules restrict
        }
      );
    } catch {
      // ignore
    }
  }

  private async setupAndroidChannelsAndListeners(): Promise<void> {
    if (!Capacitor.isPluginAvailable('PushNotifications')) {
      this.nativePermissionStatus = 'unsupported';
      return;
    }

    try {
      const perm = await PushNotifications.checkPermissions();
      this.nativePermissionStatus =
        (perm.receive as typeof this.nativePermissionStatus) || 'prompt';
    } catch {
      this.nativePermissionStatus = 'prompt';
    }

    // Create all 5 semantic Android notification channels (also created natively in MainActivity.java)
    for (const ch of ANDROID_CHANNELS) {
      try {
        await PushNotifications.createChannel({
          id: ch.id,
          name: ch.name,
          description: ch.description,
          importance: ch.importance,
          visibility: 1,
          vibration: ch.importance >= 3,
          sound: 'default',
        });
      } catch {
        // non-fatal
      }
    }

    if (this.nativeListenersBound) return;
    this.nativeListenersBound = true;

    await PushNotifications.addListener('registration', (token: Token) => {
      if (token?.value && token.value.length >= 20) {
        this.pendingNativeToken = token.value;
        const autoSync = this.nativeRegisterAutoSync;
        this.nativeRegisterAutoSync = true;
        if (auth.currentUser) {
          this.registerTokenWithBackend(token.value, 'android_native', 'granted', autoSync)
            .then((ok) => {
              const waiters = this.nativeRegistrationWaiters.splice(0);
              waiters.forEach((resolve) => resolve(ok));
            })
            .catch(() => {
              const waiters = this.nativeRegistrationWaiters.splice(0);
              waiters.forEach((resolve) => resolve(false));
            });
        }
      }
    });

    await PushNotifications.addListener('registrationError', (err: any) => {
      this.lastRegistrationError =
        typeof err?.error === 'string'
          ? err.error
          : 'Android FCM registration error (verify google-services.json matches in.vocabclash.twa).';
      const waiters = this.nativeRegistrationWaiters.splice(0);
      waiters.forEach((resolve) => resolve(false));
      this.emitSnapshot();
    });

    // Foreground push: render a single coordinated in-app banner (never duplicate via LocalNotifications)
    await PushNotifications.addListener(
      'pushNotificationReceived',
      (notification: PushNotificationSchema) => {
        const data = (notification.data || {}) as Record<string, any>;
        const title = String(notification.title || data.title || '').trim();
        const body = String(notification.body || data.body || '').trim();
        if (!title || !body) return;

        const notificationId = String(data.notificationId || data.testSendId || `fcm_${Date.now()}`);
        const testSendId = typeof data.testSendId === 'string' ? data.testSendId : undefined;
        const destination = normalizeDestinationRoute(data.destination || data.actionRoute);

        this.sessionReceivedItems = [
          {
            id: notificationId,
            title,
            body,
            category: data.category || 'important_updates',
            source: (testSendId ? 'test_push' : 'admin') as 'test_push' | 'admin',
            actionRoute: destination,
            testSendId,
            createdAt: Date.now(),
          },
          ...this.sessionReceivedItems.filter((x) => x.id !== notificationId),
        ].slice(0, 20);

        this.foregroundBanner = {
          notificationId,
          testSendId,
          title,
          body,
          destination,
          platform: 'android_native',
          receivedAt: Date.now(),
        };
        this.loadInbox(true, true).catch(() => {});
        this.emitSnapshot();
      }
    );

    // Background & cold-start tap navigation + observable open event reporting
    await PushNotifications.addListener(
      'pushNotificationActionPerformed',
      (action: PushActionPerformed) => {
        const data = (action?.notification?.data || {}) as Record<string, any>;
        const notificationId = String(
          data.notificationId || data.testSendId || action?.notification?.id || `tap_${Date.now()}`
        );
        const testSendId = typeof data.testSendId === 'string' ? data.testSendId : undefined;
        const destination = normalizeDestinationRoute(data.destination || data.actionRoute);

        this.markOneAsRead(notificationId);
        this.recordOpenEvent({
          notificationId,
          testSendId,
          destination,
          platform: 'android_native',
          launchMode: this.routeListeners.size === 0 ? 'cold_start' : 'background_tap',
        }).catch(() => {});
        this.dispatchRoute(destination);
      }
    );
  }

  private setupWebServiceWorkerMessageListener(): void {
    if (this.swListenerBound || typeof navigator === 'undefined' || !('serviceWorker' in navigator)) {
      return;
    }
    this.swListenerBound = true;

    navigator.serviceWorker.addEventListener('message', (event: MessageEvent) => {
      const msg = event?.data;
      if (!msg || typeof msg !== 'object') return;

      if (msg.type === 'VOCABCLASH_PUSH_FOREGROUND' && msg.payload) {
        const p = msg.payload;
        const destination = normalizeDestinationRoute(p.destination);
        const notificationId = String(p.notificationId || p.testSendId || `web_${Date.now()}`);
        const testSendId = typeof p.testSendId === 'string' && p.testSendId ? p.testSendId : undefined;

        this.sessionReceivedItems = [
          {
            id: notificationId,
            title: String(p.title || ''),
            body: String(p.body || ''),
            category: p.category || 'important_updates',
            source: (testSendId ? 'test_push' : 'admin') as 'test_push' | 'admin',
            actionRoute: destination,
            testSendId,
            createdAt: Date.now(),
          },
          ...this.sessionReceivedItems.filter((x) => x.id !== notificationId),
        ].slice(0, 20);

        if (typeof document === 'undefined' || document.visibilityState === 'visible') {
          this.foregroundBanner = {
            notificationId,
            testSendId,
            title: String(p.title || ''),
            body: String(p.body || ''),
            destination,
            platform: detectNotificationPlatform(),
            receivedAt: Date.now(),
          };
        }
        this.loadInbox(true).catch(() => {});
        this.emitSnapshot();
      } else if (msg.type === 'VOCABCLASH_NOTIFICATION_CLICK' && msg.payload) {
        const p = msg.payload;
        const destination = normalizeDestinationRoute(p.destination);
        const notificationId = String(p.notificationId || p.testSendId || `webclick_${Date.now()}`);
        const testSendId = typeof p.testSendId === 'string' && p.testSendId ? p.testSendId : undefined;

        this.markOneAsRead(notificationId);
        this.recordOpenEvent({
          notificationId,
          testSendId,
          destination,
          platform: detectNotificationPlatform(),
          launchMode: String(p.launchMode || 'warm_tab'),
        }).catch(() => {});
        this.dispatchRoute(destination);
      }
    });
  }

  private consumeColdStartWebUrlEvent(): void {
    if (typeof window === 'undefined') return;
    try {
      const url = new URL(window.location.href);
      const nid = url.searchParams.get('vc_nid');
      const tid = url.searchParams.get('vc_tid');
      const dest = url.searchParams.get('vc_dest');
      const src = url.searchParams.get('vc_src');

      if (!nid && !tid && !dest) return;

      const destination = normalizeDestinationRoute(dest);
      if (nid) this.markOneAsRead(nid);

      // Clean tracking params from address bar without breaking SPA URL
      url.searchParams.delete('vc_nid');
      url.searchParams.delete('vc_tid');
      url.searchParams.delete('vc_dest');
      url.searchParams.delete('vc_src');
      window.history.replaceState(null, '', url.pathname + url.search + url.hash);

      this.dispatchRoute(destination);

      // Defer open-event reporting briefly so Firebase Auth hydrates on cold start
      setTimeout(() => {
        this.recordOpenEvent({
          notificationId: nid || tid || `cold_${Date.now()}`,
          testSendId: tid || undefined,
          destination,
          platform: src || detectNotificationPlatform(),
          launchMode: 'cold_start_web',
        }).catch(() => {});
      }, 1500);
    } catch {
      // ignore URL parsing errors
    }
  }

  private isDeviceLocallyDisabledByUser(): boolean {
    try {
      return localStorage.getItem(STORAGE_KEYS.USER_DISABLED_DEVICE) === '1';
    } catch {
      return false;
    }
  }

  /**
   * On fresh Android installs (Android 13+ / API 33+), trigger the native system
   * "Allow VocabClash to send you notifications?" dialog once right after the
   * initial splash screen settles, then register FCM immediately if granted.
   */
  private scheduleAndroidFirstLaunchPermissionPrompt(): void {
    if (!isAndroidCapacitor() || !Capacitor.isPluginAvailable('PushNotifications')) {
      return;
    }
    if (this.androidStartupPromptInFlight || this.isDeviceLocallyDisabledByUser()) {
      return;
    }
    try {
      if (localStorage.getItem(STORAGE_KEYS.ANDROID_STARTUP_PROMPTED) === '1') {
        return;
      }
    } catch {
      // continue if localStorage is unavailable
    }

    this.androidStartupPromptInFlight = true;
    const runPrompt = async () => {
      try {
        let perm = await PushNotifications.checkPermissions();
        this.nativePermissionStatus =
          (perm.receive as typeof this.nativePermissionStatus) || 'prompt';

        if (perm.receive === 'prompt' || perm.receive === 'prompt-with-rationale') {
          try {
            localStorage.setItem(STORAGE_KEYS.ANDROID_STARTUP_PROMPTED, '1');
          } catch {
            // ignore
          }
          perm = await PushNotifications.requestPermissions();
          this.nativePermissionStatus =
            (perm.receive as typeof this.nativePermissionStatus) || 'prompt';
        } else if (perm.receive === 'granted' || perm.receive === 'denied') {
          try {
            localStorage.setItem(STORAGE_KEYS.ANDROID_STARTUP_PROMPTED, '1');
          } catch {
            // ignore
          }
        }

        if (perm.receive === 'granted') {
          this.nativeRegisterAutoSync = true;
          await PushNotifications.register();
        }
        this.emitSnapshot();
      } catch {
        // Non-fatal: user can still enable notifications anytime in settings
      } finally {
        this.androidStartupPromptInFlight = false;
      }
    };

    // Wait briefly so the native SplashScreen fade-out completes before showing the system dialog
    if (typeof window !== 'undefined') {
      window.setTimeout(() => {
        runPrompt().catch(() => {});
      }, 600);
    } else {
      runPrompt().catch(() => {});
    }
  }

  private async syncRegistrationIfAlreadyGranted(): Promise<void> {
    if (!auth.currentUser) return;
    // Respect explicit user per-device disable so reloading never silently re-enables a paused device
    if (this.isDeviceLocallyDisabledByUser()) return;

    if (isAndroidCapacitor() && Capacitor.isPluginAvailable('PushNotifications')) {
      const perm = await PushNotifications.checkPermissions();
      this.nativePermissionStatus =
        (perm.receive as typeof this.nativePermissionStatus) || 'prompt';
      if (perm.receive === 'granted') {
        this.nativeRegisterAutoSync = true;
        await PushNotifications.register();
      } else {
        this.emitSnapshot();
      }
      return;
    }

    if (isWebBrowser() && !getWebPushUnsupportedReason()) {
      const vapid = resolveVapidConfig();
      if (typeof Notification !== 'undefined' && Notification.permission === 'granted' && vapid.isConfigured) {
        const ok = await this.obtainAndRegisterWebToken(false);
        if (!ok && !this.swRetryScheduled && typeof window !== 'undefined') {
          // One delayed retry in case /sw.js was still activating on initial load
          this.swRetryScheduled = true;
          setTimeout(() => {
            if (auth.currentUser && !this.isDeviceLocallyDisabledByUser()) {
              this.obtainAndRegisterWebToken(false).catch(() => {});
            }
          }, 2500);
        }
      }
    }
  }

  /**
   * Explicit user-initiated permission & device registration flow (called ONLY on user click).
   */
  public async requestPermissionAndRegister(): Promise<{
    success: boolean;
    permissionStatus: string;
    message: string;
  }> {
    this.lastRegistrationError = null;

    if (!auth.currentUser) {
      return {
        success: false,
        permissionStatus: 'prompt',
        message: 'Sign in to VocabClash first so notifications can be safely bound to your account.',
      };
    }

    // Explicit user action clears any prior per-device pause flag
    try {
      localStorage.removeItem(STORAGE_KEYS.USER_DISABLED_DEVICE);
    } catch {
      // ignore
    }

    // 1. Native Android flow
    if (isAndroidCapacitor()) {
      if (!Capacitor.isPluginAvailable('PushNotifications')) {
        return {
          success: false,
          permissionStatus: 'unsupported',
          message: 'Native PushNotifications plugin is not available in this Android build.',
        };
      }

      try {
        let perm = await PushNotifications.checkPermissions();
        if (perm.receive !== 'granted') {
          perm = await PushNotifications.requestPermissions();
        }
        this.nativePermissionStatus =
          (perm.receive as typeof this.nativePermissionStatus) || 'prompt';
        if (perm.receive !== 'granted') {
          this.emitSnapshot();
          return {
            success: false,
            permissionStatus: perm.receive,
            message:
              'Notification permission was not granted. You can enable it anytime in Android App Settings -> VocabClash -> Notifications.',
          };
        }

        // Wait for native FCM token callback + backend Firestore persistence confirmation
        this.nativeRegisterAutoSync = false;
        const persistencePromise = new Promise<boolean>((resolve) => {
          let settled = false;
          const done = (ok: boolean) => {
            if (settled) return;
            settled = true;
            clearTimeout(timer);
            resolve(ok);
          };
          this.nativeRegistrationWaiters.push(done);
          const timer = setTimeout(async () => {
            if (this.pendingNativeToken) {
              const fallbackOk = await this.registerTokenWithBackend(
                this.pendingNativeToken,
                'android_native',
                'granted',
                false
              ).catch(() => false);
              done(fallbackOk);
            } else {
              done(false);
            }
          }, 6500);
        });

        await PushNotifications.register();
        const persisted = await persistencePromise;
        this.emitSnapshot();

        return persisted
          ? {
              success: true,
              permissionStatus: 'granted',
              message: 'Android push notifications enabled and device registered with VocabClash!',
            }
          : {
              success: false,
              permissionStatus: 'granted',
              message:
                this.lastRegistrationError ||
                'Android permission granted, but FCM token registration did not complete (verify google-services.json and network connection).',
            };
      } catch (err: any) {
        this.lastRegistrationError = err?.message || 'Android push registration failed.';
        this.emitSnapshot();
        return {
          success: false,
          permissionStatus: 'denied',
          message: this.lastRegistrationError,
        };
      }
    }

    // 2. Web / Installed PWA flow (never runs inside Capacitor WebView)
    const unsupported = getWebPushUnsupportedReason();
    if (unsupported) {
      return {
        success: false,
        permissionStatus: 'unsupported',
        message: unsupported,
      };
    }

    const vapid = resolveVapidConfig();
    if (!vapid.isConfigured || vapid.hasConflict) {
      return {
        success: false,
        permissionStatus: typeof Notification !== 'undefined' ? Notification.permission : 'unsupported',
        message:
          vapid.warningMessage ||
          'Web Push VAPID key is not configured in this deployment yet.',
      };
    }

    try {
      const permission = await Notification.requestPermission();
      if (permission !== 'granted') {
        this.emitSnapshot();
        return {
          success: false,
          permissionStatus: permission,
          message:
            permission === 'denied'
              ? 'Browser notifications are blocked for this site. Re-enable them in your browser site settings.'
              : 'Notification permission dismissed. You can enable reminders anytime later.',
        };
      }

      const ok = await this.obtainAndRegisterWebToken(true);
      this.emitSnapshot();
      return ok
        ? {
            success: true,
            permissionStatus: 'granted',
            message: 'Browser push notifications enabled and device registered!',
          }
        : {
            success: false,
            permissionStatus: 'granted',
            message:
              this.lastRegistrationError ||
              'Permission granted, but device registration could not reach the backend yet.',
          };
    } catch (err: any) {
      this.lastRegistrationError = err?.message || 'Browser push registration error.';
      this.emitSnapshot();
      return {
        success: false,
        permissionStatus: 'denied',
        message: this.lastRegistrationError,
      };
    }
  }

  private async ensureCanonicalServiceWorkerRegistration(): Promise<ServiceWorkerRegistration | null> {
    if (!isWebBrowser() || !('serviceWorker' in navigator)) return null;
    try {
      let reg = await navigator.serviceWorker.getRegistration('/');
      const scriptUrl =
        reg?.active?.scriptURL || reg?.installing?.scriptURL || reg?.waiting?.scriptURL || '';
      if (!reg || !scriptUrl.endsWith('/sw.js')) {
        reg = await navigator.serviceWorker.register('/sw.js', {
          scope: '/',
          updateViaCache: 'none',
        });
      }
      // Return the resolved, activated registration (critical for Safari 16+ PushManager)
      const readyReg = await navigator.serviceWorker.ready;
      const readyScriptUrl = readyReg?.active?.scriptURL || '';
      if (readyReg?.active && readyScriptUrl.endsWith('/sw.js')) {
        return readyReg;
      }
      return reg?.active ? reg : readyReg;
    } catch {
      return null;
    }
  }

  private async obtainAndRegisterWebToken(userInitiated = false): Promise<boolean> {
    if (!isWebBrowser()) return false;
    const vapid = resolveVapidConfig();
    if (!vapid.isConfigured || vapid.hasConflict) {
      this.lastRegistrationError = vapid.warningMessage;
      return false;
    }

    const safariDesktop = isSafariDesktopBrowser();

    try {
      const messagingMod = await import('firebase/messaging');
      const supported = await messagingMod.isSupported();
      if (!supported) {
        this.lastRegistrationError = 'Firebase Web Messaging is not supported in this browser.';
        return false;
      }

      const swReg = await this.ensureCanonicalServiceWorkerRegistration();
      if (!swReg || !swReg.active) {
        this.lastRegistrationError = 'Canonical /sw.js service worker is not active yet. Reload once and retry.';
        return false;
      }

      // Explicitly pass canonical /sw.js registration so Firebase never requests /firebase-messaging-sw.js
      const messaging = messagingMod.getMessaging(auth.app);
      let token = '';

      try {
        token = await messagingMod.getToken(messaging, {
          vapidKey: vapid.vapidKey,
          serviceWorkerRegistration: swReg,
        });
      } catch (firstErr: any) {
        const firstMsg = String(firstErr?.message || firstErr || '');
        const isPushServiceErr =
          /push service error|registration failed|aborterror/i.test(firstMsg) ||
          firstErr?.name === 'AbortError';

        // On explicit user click, if a stale local browser PushSubscription caused APNs/FCM push service rejection,
        // unsubscribe ONLY the local browser PushSubscription (never touching Firestore registrations) and retry once.
        if (userInitiated && isPushServiceErr && swReg.pushManager) {
          try {
            const existingSub = await swReg.pushManager.getSubscription();
            if (existingSub) {
              await existingSub.unsubscribe().catch(() => false);
            }
            await new Promise((resolve) => setTimeout(resolve, 250));
            const freshSwReg = (await this.ensureCanonicalServiceWorkerRegistration()) || swReg;
            token = await messagingMod.getToken(messaging, {
              vapidKey: vapid.vapidKey,
              serviceWorkerRegistration: freshSwReg,
            });
          } catch (retryErr: any) {
            const retryMsg = String(retryErr?.message || firstMsg || 'Web FCM token acquisition failed.');
            this.lastRegistrationError = safariDesktop
              ? `Safari Desktop push subscription failed (${retryMsg}). Verify macOS 13+ / Safari 16+, use a non-Private window, check Safari Settings -> Websites -> Notifications -> www.vocabclash.in is set to Allow, and retry. Note: an older Firestore registration does not mean this Safari profile holds an active push subscription.`
              : retryMsg;
            return false;
          }
        } else {
          this.lastRegistrationError =
            safariDesktop && isPushServiceErr
              ? `Safari Desktop push subscription failed (${firstMsg}). Check Safari Settings -> Websites -> Notifications -> Allow (non-Private window) and click Register This Device to retry.`
              : firstMsg || 'Web FCM token acquisition failed.';
          return false;
        }
      }

      if (!token || token.length < 20) {
        this.lastRegistrationError = 'Could not obtain Web FCM registration token.';
        return false;
      }

      return await this.registerTokenWithBackend(
        token,
        detectNotificationPlatform(),
        'granted',
        !userInitiated
      );
    } catch (err: any) {
      this.lastRegistrationError = err?.message || 'Web FCM token acquisition failed.';
      return false;
    }
  }

  private async registerTokenWithBackend(
    token: string,
    platform: NotificationPlatform,
    permissionStatus: string,
    autoSync = false,
    allowOwnershipRetry = true
  ): Promise<boolean> {
    const user = auth.currentUser;
    if (!user) return false;

    // Prevent installationId collision if a different user signed in without a clean logout
    try {
      const prevRegisteredUid = localStorage.getItem(STORAGE_KEYS.REGISTERED_UID);
      if (prevRegisteredUid && prevRegisteredUid !== user.uid) {
        this.rotateInstallationId();
      }
    } catch {
      // ignore
    }

    try {
      const idToken = await user.getIdToken();
      const res = await fetch(resolveNotificationApiUrl('/api/notifications/register-device'), {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${idToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          installationId: this.installationId,
          platform,
          token,
          deviceLabel: getDeviceLabel(),
          permissionStatus,
          appVersion: 'phase-b',
          timezone: getUserTimezone(),
          autoSync,
        }),
      });

      const rawText = await res.text().catch(() => '');
      let data: any = {};
      try {
        data = rawText ? JSON.parse(rawText) : {};
      } catch {
        data = {};
      }

      // If another account still owns this stale installationId, rotate once and retry cleanly
      if (res.status === 403 && allowOwnershipRetry) {
        this.rotateInstallationId();
        return this.registerTokenWithBackend(token, platform, permissionStatus, autoSync, false);
      }

      if (!res.ok || !data?.success) {
        const serverMsg = typeof data?.error === 'string' && data.error.trim() ? data.error.trim() : '';
        const stageTag =
          typeof data?.stage === 'string' && data.stage.trim() && !serverMsg.includes(data.stage)
            ? ` [${data.stage}]`
            : '';
        this.lastRegistrationError = serverMsg
          ? `${serverMsg}${stageTag}`
          : `Registration server returned HTTP ${res.status} (non-JSON serverless error).`;
        this.emitSnapshot();
        return false;
      }

      const isActiveOnServer = data?.registration?.isActive !== false;
      this.registeredTokenFingerprint = isActiveOnServer
        ? data?.registration?.tokenFingerprint || null
        : null;
      this.lastRegistrationError = null;
      try {
        if (isActiveOnServer && this.registeredTokenFingerprint) {
          localStorage.setItem(STORAGE_KEYS.REGISTERED_FINGERPRINT, this.registeredTokenFingerprint);
          localStorage.removeItem(STORAGE_KEYS.USER_DISABLED_DEVICE);
        } else if (data?.registration?.invalidatedReason === 'user_disabled_device') {
          localStorage.setItem(STORAGE_KEYS.USER_DISABLED_DEVICE, '1');
          localStorage.removeItem(STORAGE_KEYS.REGISTERED_FINGERPRINT);
        }
        localStorage.setItem(STORAGE_KEYS.REGISTERED_UID, user.uid);
      } catch {
        // ignore
      }
      this.emitSnapshot();
      return isActiveOnServer;
    } catch (err: any) {
      this.lastRegistrationError = err?.message || 'Network error registering device.';
      this.emitSnapshot();
      return false;
    }
  }

  private queuePendingUnregister(installationId: string, uid: string | null, reason: string): void {
    try {
      const existing = safeJsonParse<Array<{ installationId: string; uid: string | null; reason: string; queuedAt: number }>>(
        localStorage.getItem(STORAGE_KEYS.PENDING_UNREGISTERS),
        []
      );
      if (existing.some((e) => e.installationId === installationId)) return;
      existing.push({ installationId, uid, reason, queuedAt: Date.now() });
      localStorage.setItem(STORAGE_KEYS.PENDING_UNREGISTERS, JSON.stringify(existing.slice(-10)));
    } catch {
      // ignore
    }
  }

  private async flushPendingUnregisters(): Promise<void> {
    const user = auth.currentUser;
    if (!user || (typeof navigator !== 'undefined' && navigator.onLine === false)) return;
    try {
      const queue = safeJsonParse<Array<{ installationId: string; uid: string | null; reason: string; queuedAt: number }>>(
        localStorage.getItem(STORAGE_KEYS.PENDING_UNREGISTERS),
        []
      );
      if (queue.length === 0) return;
      const idToken = await user.getIdToken();
      const remaining: typeof queue = [];

      for (const item of queue) {
        // Only flush items belonging to the currently signed-in account (other accounts are invalidated via tokenHash uniqueness)
        if (item.uid && item.uid !== user.uid) {
          remaining.push(item);
          continue;
        }
        try {
          const res = await fetch(resolveNotificationApiUrl('/api/notifications/unregister-device'), {
            method: 'POST',
            headers: {
              Authorization: `Bearer ${idToken}`,
              'Content-Type': 'application/json',
            },
            body: JSON.stringify({
              installationId: item.installationId,
              reason: `${item.reason}_retry`,
            }),
          });
          if (!res.ok && res.status !== 403 && res.status !== 404) {
            remaining.push(item);
          }
        } catch {
          remaining.push(item);
        }
      }

      if (remaining.length === 0) {
        localStorage.removeItem(STORAGE_KEYS.PENDING_UNREGISTERS);
      } else {
        localStorage.setItem(STORAGE_KEYS.PENDING_UNREGISTERS, JSON.stringify(remaining));
      }
    } catch {
      // non-fatal
    }
  }

  private async unregisterDeviceInstallation(
    installationToUnbind: string,
    reason: string,
    outgoingUid: string | null
  ): Promise<void> {
    const user = auth.currentUser;
    if (!user) {
      if (outgoingUid) {
        this.queuePendingUnregister(installationToUnbind, outgoingUid, reason);
      }
      return;
    }
    try {
      const idToken = await user.getIdToken();
      const res = await fetch(resolveNotificationApiUrl('/api/notifications/unregister-device'), {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${idToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          installationId: installationToUnbind,
          reason,
        }),
      });
      if (!res.ok) {
        this.queuePendingUnregister(installationToUnbind, outgoingUid || user.uid, reason);
      }
    } catch {
      this.queuePendingUnregister(installationToUnbind, outgoingUid || user.uid, reason);
    }
  }

  private async recordOpenEvent(params: {
    notificationId: string;
    testSendId?: string;
    destination: string;
    platform: string;
    launchMode: string;
  }): Promise<void> {
    const user = auth.currentUser;
    if (!user) return;
    try {
      const idToken = await user.getIdToken();
      await fetch(resolveNotificationApiUrl('/api/notifications/events/open'), {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${idToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          notificationId: params.notificationId,
          testSendId: params.testSendId || undefined,
          installationId: this.installationId,
          platform: params.platform,
          destination: params.destination,
          launchMode: params.launchMode,
        }),
      });
    } catch {
      // non-fatal
    }
  }

  private async pullPreferencesFromBackend(force = false): Promise<void> {
    const user = auth.currentUser;
    if (!user) return;
    if (!force && isAppBackgrounded()) return;
    if (
      !force &&
      this.lastPrefsPulledUid === user.uid &&
      Date.now() - this.lastPrefsPulledAt < 300_000
    ) {
      return;
    }
    try {
      const idToken = await user.getIdToken();
      const res = await fetch(resolveNotificationApiUrl('/api/notifications/preferences'), {
        method: 'GET',
        headers: { Authorization: `Bearer ${idToken}` },
      });
      if (!res.ok) return;
      const data = await res.json();
      this.lastPrefsPulledAt = Date.now();
      this.lastPrefsPulledUid = user.uid;
      if (data?.success && data?.preferences) {
        this.preferences = {
          ...DEFAULT_PREFERENCES,
          ...data.preferences,
          categories: {
            ...DEFAULT_PREFERENCES.categories,
            ...(data.preferences.categories || {}),
          },
        };
        localStorage.setItem(STORAGE_KEYS.PREFS, JSON.stringify(this.preferences));
        this.emitSnapshot();
      }
    } catch {
      // non-fatal
    }
  }

  public async updatePreferences(partial: Partial<NotificationPreferences>): Promise<void> {
    this.preferences = {
      ...this.preferences,
      ...partial,
      categories: {
        ...this.preferences.categories,
        ...(partial.categories || {}),
      },
      timezone: getUserTimezone(),
    };
    try {
      localStorage.setItem(STORAGE_KEYS.PREFS, JSON.stringify(this.preferences));
    } catch {
      // ignore
    }
    this.emitSnapshot();

    const user = auth.currentUser;
    if (!user) return;
    try {
      const idToken = await user.getIdToken();
      await fetch(resolveNotificationApiUrl('/api/notifications/preferences'), {
        method: 'PUT',
        headers: {
          Authorization: `Bearer ${idToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(this.preferences),
      });
    } catch {
      // local preferences still persisted
    }
  }

  public async getDiagnostics(): Promise<PushCapabilityDiagnostics> {
    const platform = detectNotificationPlatform();
    const browserLabel = getDeviceLabel();
    const isSafariDesktop = isSafariDesktopBrowser();
    const isNativeAndroid = isAndroidCapacitor();
    const webUnsupportedReason = isNativeAndroid ? null : getWebPushUnsupportedReason();
    const vapid = resolveVapidConfig();

    let permissionStatus: PushCapabilityDiagnostics['permissionStatus'] = 'unsupported';
    let serviceWorkerActive = false;
    let hasLivePushSubscription = false;
    let pushEndpointHost: string | null = null;

    if (isNativeAndroid) {
      if (Capacitor.isPluginAvailable('PushNotifications')) {
        try {
          const perm = await PushNotifications.checkPermissions();
          permissionStatus = perm.receive as PushCapabilityDiagnostics['permissionStatus'];
        } catch {
          permissionStatus = 'unsupported';
        }
      }
    } else if (!webUnsupportedReason) {
      if (typeof Notification !== 'undefined') {
        permissionStatus =
          Notification.permission === 'default'
            ? 'prompt'
            : (Notification.permission as PushCapabilityDiagnostics['permissionStatus']);
      }
      if ('serviceWorker' in navigator) {
        try {
          const reg = await navigator.serviceWorker.getRegistration('/');
          const scriptUrl = reg?.active?.scriptURL || '';
          serviceWorkerActive = Boolean(reg?.active && scriptUrl.endsWith('/sw.js'));
          if (reg?.active && reg.pushManager) {
            const sub = await reg.pushManager.getSubscription().catch(() => null);
            if (sub && sub.endpoint) {
              hasLivePushSubscription = true;
              try {
                pushEndpointHost = new URL(sub.endpoint).host;
              } catch {
                pushEndpointHost = null;
              }
            }
          }
        } catch {
          serviceWorkerActive = false;
        }
      }
    }

    return {
      platform,
      browserLabel,
      isSafariDesktop,
      isNativeAndroid,
      isWebSupported: !isNativeAndroid && !webUnsupportedReason,
      webUnsupportedReason,
      vapidKeyConfigured: vapid.isConfigured,
      vapidSource: vapid.source,
      vapidConflict: vapid.hasConflict,
      vapidWarning: vapid.warningMessage,
      serviceWorkerActive,
      hasLivePushSubscription,
      pushEndpointHost,
      permissionStatus,
      installationId: this.installationId,
      deviceRegistered: Boolean(this.registeredTokenFingerprint),
      tokenFingerprint: this.registeredTokenFingerprint,
      lastRegistrationError: this.lastRegistrationError,
    };
  }

  public async fetchAdminStatus(): Promise<AdminNotificationStatusResponse> {
    const user = auth.currentUser;
    if (!user) {
      return {
        success: false,
        globalOutboundPaused: true,
        systemConfigSource: 'fail_closed_default',
        phase: 'phase_a_foundation',
        backend: {
          fcmReady: false,
          authMode: 'unconfigured',
          serviceAccountEmail: null,
          dedicatedServiceAccountConfigured: false,
          error: 'Sign in with your verified administrator account.',
        },
        android: { applicationId: 'in.vocabclash.twa', registeredAdminTestDevices: 0, channels: [] },
        web: { registeredAdminTestDevices: 0 },
        destinations: [],
        myTestDevices: [],
        recentTestSends: [],
        recentOpenEvents: [],
        error: 'Not signed in.',
      };
    }

    const idToken = await user.getIdToken();
    const res = await fetch(resolveNotificationApiUrl('/api/admin/notifications/status'), {
      method: 'GET',
      headers: { Authorization: `Bearer ${idToken}` },
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw new Error(data?.error || `Admin status request rejected (HTTP ${res.status})`);
    }
    return data as AdminNotificationStatusResponse;
  }

  public async sendAdminTestNotification(params: {
    targetInstallationId: string;
    title: string;
    body: string;
    destination: string;
    payloadMode?: 'full' | 'minimal';
    validateOnly?: boolean;
  }): Promise<AdminTestSendResponse> {
    const user = auth.currentUser;
    if (!user) {
      return { success: false, error: 'Sign in with your verified administrator account.' };
    }

    const idToken = await user.getIdToken();
    const clientRequestId = `req_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
    const res = await fetch(resolveNotificationApiUrl('/api/admin/notifications/test-send'), {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${idToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ ...params, clientRequestId }),
    });
    const data = await res.json().catch(() => ({}));
    return data as AdminTestSendResponse;
  }

  // ---- Phase B: Per-Device Controls & Admin Notification Studio APIs ----

  public async fetchMyDevices(): Promise<UserRegisteredDevice[]> {
    const user = auth.currentUser;
    if (!user) return [];
    try {
      const idToken = await user.getIdToken();
      const res = await fetch(resolveNotificationApiUrl('/api/notifications/devices'), {
        method: 'GET',
        headers: { Authorization: `Bearer ${idToken}` },
      });
      if (!res.ok) return [];
      const data = await res.json();
      return Array.isArray(data?.devices) ? (data.devices as UserRegisteredDevice[]) : [];
    } catch {
      return [];
    }
  }

  public async setMyDeviceEnabled(
    installationId: string,
    enabled: boolean
  ): Promise<{ success: boolean; device?: UserRegisteredDevice; error?: string }> {
    const user = auth.currentUser;
    if (!user) return { success: false, error: 'Sign in required.' };
    try {
      const idToken = await user.getIdToken();
      const res = await fetch(resolveNotificationApiUrl('/api/notifications/devices'), {
        method: 'PATCH',
        headers: {
          Authorization: `Bearer ${idToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ installationId, enabled }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data?.success) {
        return { success: false, error: data?.error || `HTTP ${res.status}` };
      }

      if (installationId === this.installationId) {
        if (!enabled) {
          this.registeredTokenFingerprint = null;
          try {
            localStorage.removeItem(STORAGE_KEYS.REGISTERED_FINGERPRINT);
            localStorage.setItem(STORAGE_KEYS.USER_DISABLED_DEVICE, '1');
          } catch {
            // ignore
          }
        } else if (data?.device?.tokenFingerprint) {
          this.registeredTokenFingerprint = data.device.tokenFingerprint;
          try {
            localStorage.setItem(STORAGE_KEYS.REGISTERED_FINGERPRINT, data.device.tokenFingerprint);
            localStorage.removeItem(STORAGE_KEYS.USER_DISABLED_DEVICE);
          } catch {
            // ignore
          }
        }
        this.emitSnapshot();
      }

      return { success: true, device: data.device as UserRegisteredDevice };
    } catch (err: any) {
      return { success: false, error: err?.message || 'Failed to update device.' };
    }
  }

  public async fetchAdminCampaignStudio(): Promise<AdminCampaignStudioData> {
    const user = auth.currentUser;
    if (!user) {
      throw new Error('Sign in with your verified administrator account.');
    }
    const idToken = await user.getIdToken();
    const res = await fetch(resolveNotificationApiUrl('/api/admin/notifications/campaigns'), {
      method: 'GET',
      headers: { Authorization: `Bearer ${idToken}` },
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || !data?.success) {
      throw new Error(data?.error || `Failed to load Admin Notification Studio (HTTP ${res.status})`);
    }
    return data as AdminCampaignStudioData;
  }

  private async postAdminCampaignAction(payload: Record<string, any>): Promise<any> {
    const user = auth.currentUser;
    if (!user) {
      throw new Error('Sign in with your verified administrator account.');
    }
    const idToken = await user.getIdToken();
    const res = await fetch(resolveNotificationApiUrl('/api/admin/notifications/campaigns'), {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${idToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(payload),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      return { success: false, status: res.status, ...data };
    }
    return data;
  }

  public async previewAdminAudience(params: {
    audienceType: string;
    category: string;
    platformFilter: string;
    targetInstallationId?: string;
    targetUid?: string;
    bypassQuietAndCapsForAdminTest?: boolean;
  }): Promise<{ success: boolean; preview?: AudiencePreviewResult; error?: string }> {
    return this.postAdminCampaignAction({ action: 'preview_audience', ...params });
  }

  public async saveAdminDraft(params: {
    draftId?: string | null;
    title: string;
    body: string;
    category: string;
    destination: string;
    audienceType: string;
    platformFilter: string;
    targetInstallationId?: string;
    targetUid?: string;
  }): Promise<{ success: boolean; draft?: NotificationCampaignItem; error?: string }> {
    return this.postAdminCampaignAction({ action: 'save_draft', ...params });
  }

  public async cancelAdminDraft(draftId: string): Promise<{ success: boolean; error?: string }> {
    return this.postAdminCampaignAction({ action: 'cancel_draft', draftId });
  }

  public async sendAdminCampaign(params: {
    draftId?: string | null;
    idempotencyKey: string;
    title: string;
    body: string;
    category: string;
    destination: string;
    audienceType: string;
    platformFilter: string;
    targetInstallationId?: string;
    targetUid?: string;
    bypassQuietAndCapsForAdminTest?: boolean;
    confirmed: boolean;
    enableGlobalBroadcasts?: boolean;
  }): Promise<{
    success: boolean;
    deduplicated?: boolean;
    campaign?: NotificationCampaignItem;
    deliveryNote?: string;
    code?: string;
    error?: string;
  }> {
    return this.postAdminCampaignAction({ action: 'send_campaign', ...params });
  }

  public async setGlobalOutboundPaused(
    paused: boolean,
    confirmed = false
  ): Promise<{ success: boolean; globalOutboundPaused?: boolean; error?: string }> {
    return this.postAdminCampaignAction({ action: 'set_global_pause', paused, confirmed });
  }

  public async lookupAdminUsers(
    query: string
  ): Promise<{ success: boolean; users?: LookupUserResult[]; error?: string }> {
    return this.postAdminCampaignAction({ action: 'lookup_user', query });
  }

  public async addTestAllowlistAccount(params: {
    uid: string;
    email?: string;
    displayName?: string;
    note?: string;
  }): Promise<{ success: boolean; account?: TestAllowlistEntry; error?: string }> {
    return this.postAdminCampaignAction({ action: 'add_test_account', ...params });
  }

  public async removeTestAllowlistAccount(
    uid: string
  ): Promise<{ success: boolean; error?: string }> {
    return this.postAdminCampaignAction({ action: 'remove_test_account', uid });
  }
}

export const notificationService = new VocabClashNotificationService();
