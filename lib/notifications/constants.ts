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
