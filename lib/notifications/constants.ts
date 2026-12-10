export const FIREBASE_PROJECT_ID = 'tactile-world-jq6d2';
export const FIRESTORE_DATABASE_ID =
  'ai-studio-vocabclashgovtex-f49a3d8d-a36c-4264-be13-35bd86c794c3';
export const ANDROID_APPLICATION_ID = 'in.vocabclash.twa';
export const PRODUCTION_ORIGIN = 'https://www.vocabclash.in';

// Strict verified admin identity (no substring checks, no localhost bypass)
export const AUTHORIZED_ADMIN_EMAIL = 'nathchinmoy777@gmail.com';

export const ANDROID_NOTIFICATION_CHANNELS = {
  daily_practice: {
    id: 'daily_practice',
    name: 'Daily Practice',
    description: 'Daily Challenge and vocabulary practice reminders',
  },
  revision_reminders: {
    id: 'revision_reminders',
    name: 'Revision Reminders',
    description: 'Mistake Vault and due vocabulary revision reminders',
  },
  challenges_rankings: {
    id: 'challenges_rankings',
    name: 'Challenges and Rankings',
    description: '1v1 Vocab Duel invites and leaderboard updates',
  },
  important_updates: {
    id: 'important_updates',
    name: 'Important Updates',
    description: 'Important exam alerts, PYQ drops, and account updates',
  },
  offers_announcements: {
    id: 'offers_announcements',
    name: 'Offers and Announcements',
    description: 'Optional announcements and special offers',
  },
} as const;

export type AndroidChannelId = keyof typeof ANDROID_NOTIFICATION_CHANNELS;

export type PreferenceCategoryKey =
  | 'dailyPractice'
  | 'streakReminders'
  | 'mistakeVaultRevision'
  | 'newPyqExamAlerts'
  | 'duelsChallenges'
  | 'productUpdates'
  | 'offersPromotions';

export type CampaignCategoryKey =
  | 'daily_challenge'
  | 'vocab_practice'
  | 'mistake_vault'
  | 'exam_alerts'
  | 'competitions'
  | 'important_updates'
  | 'promotions';

export interface NotificationCategorySpec {
  key: CampaignCategoryKey;
  label: string;
  description: string;
  preferenceKey: PreferenceCategoryKey;
  androidChannelId: AndroidChannelId;
  isEssential: boolean;
}

export const NOTIFICATION_CATEGORIES: Record<CampaignCategoryKey, NotificationCategorySpec> = {
  daily_challenge: {
    key: 'daily_challenge',
    label: 'Daily Challenge',
    description: 'Daily vocabulary challenge availability and gentle reminders',
    preferenceKey: 'dailyPractice',
    androidChannelId: 'daily_practice',
    isEssential: false,
  },
  vocab_practice: {
    key: 'vocab_practice',
    label: 'Vocabulary Practice',
    description: 'Short vocabulary practice drills and weekly study check-ins',
    preferenceKey: 'streakReminders',
    androidChannelId: 'daily_practice',
    isEssential: false,
  },
  mistake_vault: {
    key: 'mistake_vault',
    label: 'Mistake Vault Revision',
    description: 'Reminders to revise saved mistakes and due vocabulary',
    preferenceKey: 'mistakeVaultRevision',
    androidChannelId: 'revision_reminders',
    isEssential: false,
  },
  exam_alerts: {
    key: 'exam_alerts',
    label: 'Exam-Specific Notifications',
    description: 'SSC, Banking, Defence, and DSSSB PYQ additions and exam notices',
    preferenceKey: 'newPyqExamAlerts',
    androidChannelId: 'important_updates',
    isEssential: false,
  },
  competitions: {
    key: 'competitions',
    label: 'Competitions',
    description: '1v1 Vocab Duel Arena and leaderboard updates',
    preferenceKey: 'duelsChallenges',
    androidChannelId: 'challenges_rankings',
    isEssential: false,
  },
  important_updates: {
    key: 'important_updates',
    label: 'Important Updates',
    description: 'Essential VocabClash application updates and service notices',
    preferenceKey: 'productUpdates',
    androidChannelId: 'important_updates',
    isEssential: true,
  },
  promotions: {
    key: 'promotions',
    label: 'Promotional Announcements',
    description: 'Optional announcements and special offers (off by default)',
    preferenceKey: 'offersPromotions',
    androidChannelId: 'offers_announcements',
    isEssential: false,
  },
};

export function resolveCampaignCategory(raw: unknown): NotificationCategorySpec | null {
  if (typeof raw !== 'string') return null;
  const key = raw.trim().toLowerCase() as CampaignCategoryKey;
  return NOTIFICATION_CATEGORIES[key] || null;
}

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

export interface AudienceSpec {
  key: AudienceType;
  label: string;
  description: string;
  scope: 'test' | 'broadcast';
  forcedPlatformFilter?: PlatformFilter;
}

export const AUDIENCE_SPECS: Record<AudienceType, AudienceSpec> = {
  my_test_device: {
    key: 'my_test_device',
    label: 'My Selected Test Device',
    description: 'Single active device registered to your admin account',
    scope: 'test',
  },
  all_admin_devices: {
    key: 'all_admin_devices',
    label: 'All My Registered Admin Devices',
    description: 'All active Android and web devices registered to your admin account',
    scope: 'test',
  },
  allowlisted_test_users: {
    key: 'allowlisted_test_users',
    label: 'All Allowlisted Test Accounts',
    description: 'All explicitly allowlisted normal test accounts (works safely while production broadcasts are paused)',
    scope: 'test',
  },
  specific_user: {
    key: 'specific_user',
    label: 'Specific Selected User',
    description: 'All eligible devices for one specific user UID (allowlisted test accounts work while broadcasts are paused)',
    scope: 'test',
  },
  all_opted_in: {
    key: 'all_opted_in',
    label: 'All Eligible Opted-In Users',
    description: 'All opted-in users across selected platforms (requires broadcasts active)',
    scope: 'broadcast',
  },
  all_android: {
    key: 'all_android',
    label: 'All Eligible Android Users',
    description: 'Opted-in users with active native Android app registrations',
    scope: 'broadcast',
    forcedPlatformFilter: 'android',
  },
  all_web: {
    key: 'all_web',
    label: 'All Eligible Website Users',
    description: 'Opted-in users with active website / PWA push registrations',
    scope: 'broadcast',
    forcedPlatformFilter: 'web',
  },
  exam_ssc: {
    key: 'exam_ssc',
    label: 'SSC Aspirants',
    description: 'Opted-in users whose saved profile target exam explicitly matches SSC',
    scope: 'broadcast',
  },
  exam_banking: {
    key: 'exam_banking',
    label: 'Banking Aspirants',
    description: 'Opted-in users whose saved profile target exam explicitly matches Banking / Insurance',
    scope: 'broadcast',
  },
  exam_defence: {
    key: 'exam_defence',
    label: 'Defence Aspirants',
    description: 'Opted-in users whose saved profile target exam explicitly matches CDS / NDA / AFCAT / CAPF',
    scope: 'broadcast',
  },
  exam_dsssb: {
    key: 'exam_dsssb',
    label: 'DSSSB Aspirants',
    description: 'Opted-in users whose saved profile target exam explicitly matches DSSSB',
    scope: 'broadcast',
  },
  inactive_7d: {
    key: 'inactive_7d',
    label: 'Inactive Users (7+ Days)',
    description: 'Opted-in users with verified last-activity timestamp older than 7 days',
    scope: 'broadcast',
  },
};

export function resolveAudienceSpec(raw: unknown): AudienceSpec | null {
  if (typeof raw !== 'string') return null;
  const key = raw.trim().toLowerCase() as AudienceType;
  return AUDIENCE_SPECS[key] || null;
}

export interface ValidatedDestinationSpec {
  key: string;
  label: string;
  path: string;
  defaultChannel: AndroidChannelId;
}

export const VALIDATED_DESTINATIONS: Record<string, ValidatedDestinationSpec> = {
  daily_challenge: {
    key: 'daily_challenge',
    label: 'Daily Challenge',
    path: '/?mode=daily',
    defaultChannel: 'daily_practice',
  },
  pyq_drill: {
    key: 'pyq_drill',
    label: 'PYQ Drill / Practice',
    path: '/pyq-drill',
    defaultChannel: 'daily_practice',
  },
  mistake_vault: {
    key: 'mistake_vault',
    label: 'Mistake Vault',
    path: '/mistake-vault',
    defaultChannel: 'revision_reminders',
  },
  due_revision: {
    key: 'due_revision',
    label: 'Vocabulary Due Revision',
    path: '/mistake-vault?mode=due-revision',
    defaultChannel: 'revision_reminders',
  },
  arena: {
    key: 'arena',
    label: '1v1 Vocab Duel Arena',
    path: '/1v1',
    defaultChannel: 'challenges_rankings',
  },
  leaderboard: {
    key: 'leaderboard',
    label: 'All-India Leaderboard',
    path: '/leaderboard',
    defaultChannel: 'challenges_rankings',
  },
  ai_coach: {
    key: 'ai_coach',
    label: 'AI Vocab Coach',
    path: '/ai-coach',
    defaultChannel: 'daily_practice',
  },
  articles: {
    key: 'articles',
    label: 'Exam Study Articles',
    path: '/articles',
    defaultChannel: 'important_updates',
  },
  premium: {
    key: 'premium',
    label: 'VocabClash VIP Pass',
    path: '/?modal=premium',
    defaultChannel: 'offers_announcements',
  },
};

export function resolveValidatedDestination(
  rawKey: unknown
): ValidatedDestinationSpec | null {
  if (typeof rawKey !== 'string') return null;
  const normalized = rawKey.trim().toLowerCase();
  if (normalized === 'practice') return VALIDATED_DESTINATIONS.pyq_drill;
  if (normalized === 'mistakes') return VALIDATED_DESTINATIONS.mistake_vault;
  if (normalized === 'battle') return VALIDATED_DESTINATIONS.arena;
  return VALIDATED_DESTINATIONS[normalized] || null;
}

export interface NotificationTemplateSpec {
  id: string;
  name: string;
  title: string;
  body: string;
  category: CampaignCategoryKey;
  destination: string;
}

export const NOTIFICATION_TEMPLATES: NotificationTemplateSpec[] = [
  {
    id: 'daily_challenge_live',
    name: "Today's Daily Challenge is live",
    title: "Today's Daily Challenge is live",
    body: 'Attempt today’s fresh vocabulary set on VocabClash to build steady exam readiness.',
    category: 'daily_challenge',
    destination: 'daily_challenge',
  },
  {
    id: 'practice_10_vocab',
    name: 'Practise 10 vocabulary questions',
    title: 'Practise 10 vocabulary questions',
    body: 'Take a quick 5-minute drill on synonyms, antonyms, idioms, and one-word substitutions.',
    category: 'vocab_practice',
    destination: 'pyq_drill',
  },
  {
    id: 'revise_mistakes',
    name: 'Revise your previous mistakes',
    title: 'Revise your previous mistakes',
    body: 'Review saved words in your Mistake Vault to strengthen recall before exam day.',
    category: 'mistake_vault',
    destination: 'mistake_vault',
  },
  {
    id: 'exam_pyq_practice',
    name: 'Exam-specific PYQ practice',
    title: 'Practise verified exam PYQs',
    body: 'Open PYQ Drill to practise previous-year vocabulary questions for SSC, Banking, Defence, and DSSSB.',
    category: 'exam_alerts',
    destination: 'pyq_drill',
  },
  {
    id: 'new_vocab_added',
    name: 'New vocabulary questions added',
    title: 'New vocabulary questions added',
    body: 'Fresh exam-focused vocabulary questions are now available in VocabClash PYQ Drill.',
    category: 'exam_alerts',
    destination: 'pyq_drill',
  },
  {
    id: 'important_app_update',
    name: 'Important application update',
    title: 'VocabClash app update available',
    body: 'We have published improvements to practice stability and study tools. Open VocabClash to explore.',
    category: 'important_updates',
    destination: 'arena',
  },
  {
    id: 'weekly_learning_reminder',
    name: 'Weekly learning reminder',
    title: 'Weekly vocabulary revision check-in',
    body: 'Set aside a few minutes this week to revise due vocabulary and keep your preparation on track.',
    category: 'vocab_practice',
    destination: 'due_revision',
  },
];

export const ALLOWED_PLATFORMS = new Set([
  'android_native',
  'web_chrome',
  'web_edge',
  'web_firefox',
  'web_safari_pwa',
  'web_other',
]);

export const DEFAULT_USER_PREFERENCES = {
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
