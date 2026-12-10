export type NotificationCategory =
  | 'announcement'
  | 'daily_challenge'
  | 'vocab_practice'
  | 'mistake_vault'
  | 'exam_alerts'
  | 'competitions'
  | 'promotions'
  | 'exam_alert'
  | 'pyq_drop'
  | 'update'
  | 'daily_practice'
  | 'revision_reminders'
  | 'challenges_rankings'
  | 'important_updates'
  | 'offers_announcements';

export type NotificationActionRoute =
  | 'arena'
  | 'daily_challenge'
  | 'pyq_drill'
  | 'practice'
  | 'battle'
  | 'mistake_vault'
  | 'mistakes'
  | 'due_revision'
  | 'leaderboard'
  | 'ai_coach'
  | 'articles'
  | 'premium'
  | 'none';

export type NotificationPlatform =
  | 'android_native'
  | 'web_chrome'
  | 'web_edge'
  | 'web_firefox'
  | 'web_safari_pwa'
  | 'web_other';

export interface AppNotification {
  id: string;
  campaignId?: string;
  title: string;
  body: string;
  category: NotificationCategory;
  source: 'admin' | 'test_push' | 'system' | 'campaign' | 'test_campaign';
  actionRoute?: NotificationActionRoute;
  testSendId?: string;
  createdAt: number;
  sentBy?: string;
  isRead: boolean;
  readAt?: number | null;
  isPersistentInbox?: boolean;
}

export interface NotificationReadState {
  lastReadAt: number;
  readIds: string[];
}

export interface NotificationPreferences {
  masterEnabled: boolean;
  categories: {
    dailyPractice: boolean;
    streakReminders: boolean;
    mistakeVaultRevision: boolean;
    newPyqExamAlerts: boolean;
    duelsChallenges: boolean;
    productUpdates: boolean;
    offersPromotions: boolean;
  };
  preferredTimeWindow: 'morning_10' | 'evening_19' | 'both' | 'custom';
  frequency: 'daily' | '3_per_week' | 'important_only';
  quietHoursStart: number;
  quietHoursEnd: number;
  timezone: string;
}

export interface ForegroundNotificationBanner {
  notificationId: string;
  testSendId?: string;
  title: string;
  body: string;
  destination: NotificationActionRoute;
  platform: string;
  receivedAt: number;
}

export interface PushCapabilityDiagnostics {
  platform: NotificationPlatform;
  browserLabel: string;
  isSafariDesktop: boolean;
  isNativeAndroid: boolean;
  isWebSupported: boolean;
  webUnsupportedReason: string | null;
  vapidKeyConfigured: boolean;
  vapidSource: 'VITE_FIREBASE_VAPID_KEY' | 'VITE_FCM_VAPID_KEY' | 'conflict' | 'missing';
  vapidConflict: boolean;
  vapidWarning: string | null;
  serviceWorkerActive: boolean;
  hasLivePushSubscription: boolean;
  pushEndpointHost: string | null;
  permissionStatus: 'granted' | 'denied' | 'prompt' | 'prompt-with-rationale' | 'unsupported';
  installationId: string;
  deviceRegistered: boolean;
  tokenFingerprint: string | null;
  lastRegistrationError: string | null;
}

export interface AdminTestDeviceInfo {
  installationId: string;
  platform: string;
  tokenFingerprint: string;
  deviceLabel: string;
  permissionStatus: string;
  appVersion: string;
  timezone: string;
  isActive: boolean;
  lastSeenAt: number;
  updatedAt: number;
}

export interface AdminNotificationStatusResponse {
  success: boolean;
  adminEmail?: string;
  globalOutboundPaused: boolean;
  systemConfigSource: 'firestore' | 'fail_closed_default';
  phase: string;
  backend: {
    fcmReady: boolean;
    authMode: string;
    serviceAccountEmail: string | null;
    dedicatedServiceAccountConfigured: boolean;
    stage?: string;
    upstreamStatus?: number | null;
    error: string | null;
  };
  android: {
    applicationId: string;
    registeredAdminTestDevices: number;
    channels: Array<{ id: string; name: string; description: string }>;
  };
  web: {
    registeredAdminTestDevices: number;
  };
  destinations: Array<{
    key: string;
    label: string;
    path: string;
    defaultChannel: string;
  }>;
  myTestDevices: AdminTestDeviceInfo[];
  recentTestSends: Array<Record<string, any>>;
  recentOpenEvents: Array<Record<string, any>>;
  error?: string;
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

export interface AdminTestSendResponse {
  success: boolean;
  testSendId?: string;
  globalOutboundPaused?: boolean;
  targetDevice?: {
    installationId: string;
    platform: string;
    deviceLabel: string;
    tokenFingerprint: string;
  };
  payloadMode?: 'full' | 'minimal';
  validateOnly?: boolean;
  fcmAccepted?: boolean;
  fcmMessageId?: string | null;
  httpStatus?: number;
  fcmStatus?: string | null;
  classification?: string;
  fcmErrorCode?: string | null;
  fieldViolations?: FcmFieldViolation[];
  sanitizedDetails?: SanitizedFcmErrorDetail[];
  isolationDiagnostic?: FcmIsolationDiagnostic | null;
  tokenDeactivated?: boolean;
  attempts?: number;
  deliveryNote?: string;
  error?: string;
}

// ---- Phase B Types ----

export type CampaignCategoryKey =
  | 'daily_challenge'
  | 'vocab_practice'
  | 'mistake_vault'
  | 'exam_alerts'
  | 'competitions'
  | 'important_updates'
  | 'promotions';

export type AudienceType =
  | 'my_test_device'
  | 'all_admin_devices'
  | 'allowlisted_test_users'
  | 'specific_user'
  | 'all_opted_in'
  | 'all_android'
  | 'all_web'
  | 'exam_ssc'
  | 'exam_banking'
  | 'exam_defence'
  | 'exam_dsssb'
  | 'inactive_7d';

export type PlatformFilter = 'both' | 'android' | 'web';

export interface UserRegisteredDevice {
  installationId: string;
  platform: string;
  tokenFingerprint: string;
  deviceLabel: string;
  permissionStatus: string;
  appVersion: string;
  timezone: string;
  isActive: boolean;
  invalidatedReason?: string | null;
  lastSeenAt: number;
  updatedAt: number;
}

export interface CampaignCategoryOption {
  key: CampaignCategoryKey;
  label: string;
  description: string;
  preferenceKey: keyof NotificationPreferences['categories'];
  androidChannelId: string;
  isEssential: boolean;
}

export interface AudienceOption {
  key: AudienceType;
  label: string;
  description: string;
  scope: 'test' | 'broadcast';
  forcedPlatformFilter?: PlatformFilter;
}

export interface NotificationTemplateOption {
  id: string;
  name: string;
  title: string;
  body: string;
  category: CampaignCategoryKey;
  destination: string;
}

export interface TestAllowlistEntry {
  uid: string;
  email: string;
  displayName: string;
  note: string;
  addedByEmail: string;
  addedAt: number;
  enabled: boolean;
  activeDeviceCount?: number;
  androidDeviceCount?: number;
  webDeviceCount?: number;
}

export interface LookupUserResult {
  uid: string;
  email: string;
  displayName: string;
  targetExam: string | null;
  isAllowlisted: boolean;
  activeDeviceCount: number;
  androidDeviceCount: number;
  webDeviceCount: number;
}

export interface RegistryDiagnosticsSummary {
  totalKnownRegisteredUsers: number;
  totalUsersWithAnyRegistration: number;
  totalKnownRegistrations: number;
  activeRegistrations: {
    total: number;
    android: number;
    web: number;
  };
  inactiveRegistrations: {
    total: number;
    userDisabled: number;
    invalidated: number;
    loggedOutOrOther: number;
  };
  allowlistedTestAccounts: number;
  legacyPushTokensCount: number | null;
}

export interface CampaignDeviceDispatchSummary {
  deviceLabel: string;
  platform: string;
  tokenFingerprint: string;
  status: 'fcm_accepted' | 'fcm_rejected';
  httpStatus: number;
  classification: string;
  fcmStatus?: string | null;
  fcmErrorCode?: string | null;
  fieldViolations?: FcmFieldViolation[];
  isolationDiagnosis?: string | null;
  minimalTokenValid?: boolean | null;
  fallbackPayloadUsed?: 'core' | 'minimal' | null;
  errorMessage: string | null;
}

export interface CampaignDiagnostics {
  totalKnownRegisteredUsers: number;
  totalKnownRegistrations: number;
  fcmAttempted: number;
  platformBreakdown: {
    android: number;
    web: number;
  };
  excludedUsersByReason: Record<string, number>;
  excludedDevicesByReason: Record<string, number>;
  diagnosticMode: boolean;
  zeroSendReason: string | null;
  deviceDispatches: CampaignDeviceDispatchSummary[];
}

export interface AudiencePreviewResult {
  audienceType: AudienceType;
  scope: 'test' | 'broadcast';
  platformFilter: PlatformFilter;
  globalOutboundPaused: boolean;
  allowedWhilePaused: boolean;
  blockedReason: string | null;
  totalKnownRegisteredUsers?: number;
  totalKnownRegistrations?: number;
  eligibleUsers: number;
  eligibleDevices: number;
  pushEligibleDevices: number;
  suppressedOptOut: number;
  suppressedQuietOrCap: number;
  excludedUsersByReason?: Record<string, number>;
  excludedDevicesByReason?: Record<string, number>;
  diagnosticMode?: boolean;
  zeroSendReason?: string | null;
  platformBreakdown: {
    android: number;
    web: number;
  };
}

export interface NotificationCampaignItem {
  id: string;
  status: 'draft' | 'sending' | 'completed' | 'cancelled';
  scope: 'test' | 'broadcast';
  idempotencyKey: string | null;
  title: string;
  body: string;
  category: CampaignCategoryKey | string;
  destination: string;
  destinationPath: string;
  audienceType: AudienceType | string;
  targetInstallationId: string | null;
  targetUid: string | null;
  platformFilter: PlatformFilter;
  createdByUid: string;
  createdByEmail: string;
  createdAt: number;
  updatedAt: number;
  sentAt: number | null;
  metrics: {
    eligibleUsers: number;
    eligibleDevices: number;
    pushEligibleDevices: number;
    suppressedQuietOrCap: number;
    suppressedOptOut: number;
    fcmAccepted: number;
    fcmRejected: number;
    invalidRegistrations: number;
    inboxEntriesCreated: number;
    openEvents: number;
  };
  diagnostics?: CampaignDiagnostics;
  sampleErrors?: Array<{
    platform: string;
    tokenFingerprint: string;
    classification: string;
    httpStatus: number;
    fcmStatus?: string | null;
    fcmErrorCode?: string | null;
    fieldViolations?: FcmFieldViolation[];
    isolationDiagnosis?: string | null;
    minimalTokenValid?: boolean | null;
    errorMessage: string;
  }>;
}

export interface AdminCampaignStudioData {
  success: boolean;
  adminEmail?: string;
  globalOutboundPaused: boolean;
  systemConfigSource: 'firestore' | 'fail_closed_default';
  registrySummary?: RegistryDiagnosticsSummary;
  categories: CampaignCategoryOption[];
  audiences: AudienceOption[];
  destinations: Array<{
    key: string;
    label: string;
    path: string;
    defaultChannel: string;
  }>;
  templates: NotificationTemplateOption[];
  myTestDevices: AdminTestDeviceInfo[];
  allowlist: TestAllowlistEntry[];
  drafts: NotificationCampaignItem[];
  campaigns: NotificationCampaignItem[];
  error?: string;
}
