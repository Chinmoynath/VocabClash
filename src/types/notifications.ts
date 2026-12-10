export type NotificationCategory =
  | 'announcement'
  | 'daily_challenge'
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
  title: string;
  body: string;
  category: NotificationCategory;
  source: 'admin' | 'test_push' | 'system';
  actionRoute?: NotificationActionRoute;
  testSendId?: string;
  createdAt: number;
  sentBy?: string;
  isRead: boolean;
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
