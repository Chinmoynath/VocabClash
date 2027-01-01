import React, { useState, useEffect, useRef, useCallback, useMemo } from 'react';
import { motion, AnimatePresence } from 'motion/react';
import { 
  PlayerProfile, 
  QuestionCategory, 
  ExamType, 
  MatchState, 
  Question, 
  SavedWord,
  PlayerAnswerRecord,
  UserSubscription,
  DailyStreakState
} from './types';
import { 
  getFilteredQuestions, 
  getFirstMatchQuestions,
  getSpeedBlitzSessionQuestions,
  deduplicateAndEnsureCount,
  generateMatchedOpponent, 
  getTierFromLP, 
  getTierTitle 
} from './services/matchmakingService';
import { questionReviewScheduler } from './services/questionReviewScheduler';
import { LiveRoomFinalResult, forfeitLiveRoom } from './services/realtimeMatchmaking';
import { soundManager } from './utils/audio';
import {
  initStudyBreakTracker,
  evaluateStudyBreakEligibility,
  recordStudyBreakImpression,
  markStudyBreakClosed,
  isStudyBreakModalOpen,
  hasProtectedActivity,
  resetAdTimerForTest,
  ADMOB_ENABLED,
  ADMOB_BANNER_ENABLED,
  ADS_ENABLED,
  USE_HOUSE_INTERSTITIAL,
  isAdSystemActive,
} from './utils/adManager';
import { deriveSubExamsFromExamType, matchesExamFamilyFilter, matchesExamFilterSelection, normalizeSubExamSelection } from './utils/examFamilyUtils';
import { extractCleanUserName, formatNameFromEmail, resolvePlayerName } from './utils/nameHelper';
import { calculateAuthoritativeLevel } from './utils/levelUtils';
import { 
  getInitialStreak, 
  saveStreakState, 
  evaluateStreakIntegrity,
  recordDailyQuestionSolved,
  calculateStreakFromHistory,
  mergeStreakStates,
  getTodayDateString,
  setActiveStreakUser,
  clearStreakCacheForUser,
  getStreakStorageKey,
  STORAGE_KEY_STREAK_BONUS_CLAIMED_DATE,
  triggerGlobalQuestionSolved
} from './utils/streakManager';
import { 
  recordQuestionSolvedForDailyTarget,
  getDailyTargetState,
  saveDailyTargetState,
  resetDailyTargetState,
  setDailyTargetAuthUid,
  DailyTargetState,
  DailyTargetUpdatedEventDetail,
  areDailyTargetStatesEqual,
  getDailyTargetTodayDateString,
  mergeDailyTargetStates,
  reconcileDailyTargetFloor,
  saveDailyTargetConfig
} from './utils/dailyTargetManager';
import { 
  isItemSaved,
  isItemMistake,
  sanitizeVaultList,
  recordMistakeInVault,
  toggleSaveInVault,
  removeVaultItem
} from './utils/vaultManager';
import {
  clearLocalVaultForSignOut,
  clearVaultRemovalTombstone,
  compactVaultForCloud,
  computeVaultSignature,
  getVaultPrimaryStorageKey,
  getVaultTombstonesStorageKey,
  mergeTombstones,
  mergeVaultLists,
  readLocalVaultCache,
  readVaultTombstones,
  recordVaultRemovalTombstone,
  shouldTriggerVaultAutoHeal,
  writeLocalVaultCache,
  writeVaultTombstones
} from './utils/vaultSyncUtils';
import {
  safeGetLocalStorage,
  safeSetLocalStorage,
  safeRemoveLocalStorage,
} from './utils/safeStorage';
import {
  shouldForceOnlineReconcile,
  shouldRunResumeReconcile,
} from './utils/resumeSyncGuard';
import { 
  auth, 
  saveUserDataToFirestore, 
  saveVaultToFirestore,
  saveUserProfileFieldsToFirestore,
  fetchUserDataFromFirestore,
  fetchUserDataWithStatus,
  subscribeToUserCloudData,
  type UserCloudData,
  stableStringify,
  testFirestoreConnection,
  checkRedirectAuthResult,
  getPendingRegistrationDisplayName,
  setPendingRegistrationDisplayName,
  saveDailyChallengeToFirestore,
  backfillDailyChallengesToCanonicalFirestore,
  deleteDailyChallengeDayFromFirestore,
  saveDailyTargetToFirestore,
  saveOnboardingPreferencesToFirestore
} from './services/firebaseService';
import { 
  mergeDailyChallengeHistory, 
  getDailyChallengeHistory,
  setDailyChallengeHistoryForUser,
  clearDailyChallengeLocalCache,
  sanitizeDailyChallengeHistory,
  getTodayChallengeAttempt,
  DailyChallengeAttempt
} from './services/dailyChallengeService';
import { 
  resolveManualEntitlement, 
  resolveEffectiveSubscription, 
  INITIAL_SUBSCRIPTION 
} from './services/subscriptionEntitlements';
import { syncUserToLeaderboard } from './services/leaderboardService';
import { rankStore } from './services/rankStore';
import { onAuthStateChanged, User as FirebaseUser } from 'firebase/auth';
import { AndroidDeviceShell } from './components/AndroidDeviceShell';
import { ErrorBoundary } from './components/ErrorBoundary';
import { TopBar } from './components/TopBar';
import { DesktopSidebar } from './components/DesktopSidebar';
import { BottomNavBar, TabType } from './components/BottomNavBar';
import { ArenaHome } from './components/ArenaHome';
import { Top100Page } from './components/Top100Page';
import { top100ProgressService } from './services/top100ProgressService';
import { MatchmakingModal } from './components/MatchmakingModal';
import { LiveDuelArena } from './components/LiveDuelArena';
import { MatchSummary } from './components/MatchSummary';
import { MistakeVault } from './components/MistakeVault';
import { PracticeMode, saveStoredActiveDrill, saveStoredPyqFilterPreferences } from './components/PracticeMode';
import { calculateMentorAnalytics } from './services/mentorAnalyticsService';
import { buildWeakAreasDrillQuestions } from './services/aiMentorCoachingService';
import { LeaderboardView } from './components/LeaderboardView';
import { AiTutorModal } from './components/AiTutorModal';
import { AiTutorTab } from './components/AiTutorTab';
import { ProfileModal } from './components/ProfileModal';
import { EditProfileModal } from './components/EditProfileModal';
import { SscTop100CompletionModal } from './components/SscTop100CompletionModal';
import { SscTop100Category, getTop100Questions, SSC_TOP_100_META } from './data/sscTop100';
import {
  recordSscTop100Answer,
  markSscTop100CategoryCompleted,
  sscTop100Service,
  applyCanonicalOverridesToSscQuestions,
} from './services/sscTop100Service';
import { PremiumModal } from './components/PremiumModal';
import { PremiumEntryPoint } from './services/premiumAnalytics';
import { InterstitialAdModal } from './components/InterstitialAdModal';
import { HouseInterstitialModal } from './components/HouseInterstitialModal';
import { PlayStoreReviewModal } from './components/PlayStoreReviewModal';
import { StreakModal } from './components/StreakModal';
import {
  PersonalizedOnboardingFlow,
  type OnboardingSavePayload,
  type OnboardingSaveResult,
} from './components/PersonalizedOnboardingFlow';
import {
  LEGACY_ONBOARDING_SEEN_KEY,
  ONBOARDING_VERSION,
  getStoredOnboardingState,
  isOnboardingPendingOnFreshLaunch,
  resolveOnboardingExamPreferences,
  resolveOnboardingTransferForAuth,
  saveStoredOnboardingState,
  shouldBypassOnboarding,
  type OnboardingStep,
} from './utils/onboardingManager';
import { AppGuideModal } from './components/AppGuideModal';
import { DueRevisionSessionModal } from './components/DueRevisionSessionModal';
import { MistakeQuizModal } from './components/MistakeQuizModal';
import { PlayModeSelectorModal } from './components/PlayModeSelectorModal';
import { AdminNotificationSender } from './components/AdminNotificationSender';
import { NotificationPermissionPrompt } from './components/NotificationPermissionPrompt';
import { ForegroundNotificationToast } from './components/ForegroundNotificationToast';
import { notificationService, type NotificationSnapshot } from './services/notificationService';
import type { NotificationActionRoute } from './types/notifications';
import { FriendLobbyModal } from './components/FriendLobbyModal';
import { AdminPyqImporter } from './components/AdminPyqImporter';
import { UserStatsModal } from './components/UserStatsModal';
import { OfflineWarningModal } from './components/OfflineWarningModal';
import { SeoPublicPage } from './components/SeoPublicPage';
import { ShareableChallengeView } from './components/ShareableChallengeView';
import {
  extractChallengeTokenFromLocation,
  extractSafeUtmParams,
  type SafeUtmParams,
} from './services/shareableChallengeService';
import {
  isYearWiseSupportedForExamSelection,
  parseValidExamYear,
} from './services/yearWisePyqProgress';
import { SEO_PAGES } from './data/seoContentData';
import { updatePageSeo } from './utils/seoMetaManager';
import { isAppBackgrounded, subscribeAppLifecycle } from './utils/appLifecycleManager';
import { networkManager } from './utils/networkManager';
import { recordQuestionAttempt, resetUserStats, hydrateStatsFromCloud, setUserStatsAuthUid, getDailyStatsMap, getPersistentTotals, computeDerivedPyqScoreFloor } from './utils/userStatsManager';
import { resetAuthoritativeAttempts } from './services/attemptTrackingService';
import { clearSeenHistory } from './utils/questionHistoryManager';
import {
  isVocabClashMobileApp,
  recordMobileAppUsageDay,
  isPlayStoreReviewEligible,
  markPlayStoreReviewShown,
  snoozePlayStoreReview,
  declinePlayStoreReview,
  acceptPlayStoreReviewAndOpenStore,
  getPlayStoreReviewState,
} from './services/playStoreReviewService';
import { ArticlesDashboard } from './components/admin/ArticlesDashboard';
import { ArticleEditor } from './components/admin/ArticleEditor';
import { PublicArticlesIndex } from './components/public/PublicArticlesIndex';
import { PublicArticleDetail } from './components/public/PublicArticleDetail';
import { Article } from './types/article';
import { canAccessArticlesSection } from './services/articleService';
import { isUserAdmin } from './services/pyqFirestoreService';
import { BattleAnalyticsDashboard } from './components/admin/BattleAnalyticsDashboard';
import { recordTabForLaunch, resolveInitialTab } from './utils/launchRoutingManager';
import { 
  recordBattleStarted, 
  recordBattleCompleted, 
  recordBattleAbandoned, 
  recordBattleSignupCompleted 
} from './services/battleAnalyticsService';
import { battleHistoryService } from './services/battleHistoryService';
import { 
  trackPageView, 
  trackPracticeStart, 
  trackQuestionAnswered, 
  trackPracticeComplete, 
  trackTop100Start, 
  trackTop100Complete,
  normalizeAnalyticsCategory,
  normalizeAnalyticsExamFamily,
  initializeAnalyticsUserType,
  syncAnalyticsUserTypeFromAuth
} from './services/analyticsService';

import { initOtaUpdateService, checkForOtaUpdate } from './services/otaUpdateService';

import { 
  initNativeAdMob, 
  removeNativeBanner,
  showNativeInterstitialIfDue,
  showTestNativeInterstitial
} from './services/adMobService';
import { isAndroidCapacitor, isNativeCapacitor, configureNativeStatusBar } from './utils/platform';
import { restoreCapacitorPlayPurchases } from './services/capacitorPlayBillingService';
import { App as CapacitorApp } from '@capacitor/app';
import { SplashScreen } from '@capacitor/splash-screen';
import { StatusBar, Style } from '@capacitor/status-bar';
import { Network } from '@capacitor/network';

const STORAGE_KEY_PLAYER = 'vocabclash_player_v5';
const STORAGE_KEY_VAULT = 'vocabclash_vault_v2';
const STORAGE_KEY_SUBSCRIPTION = 'vocabclash_subscription_v2';

export function getPlayerStorageKey(userId?: string | null): string {
  if (!userId || userId === 'default_user' || userId.startsWith('guest_')) {
    return 'vocabclash_player_profile_guest';
  }
  return `vocabclash_player_profile_${userId}`;
}

export function getSubscriptionStorageKey(userId?: string | null): string {
  if (!userId || userId === 'default_user' || userId.startsWith('guest_')) {
    return 'vocabclash_subscription_v3_guest';
  }
  return `vocabclash_subscription_v3_${userId}`;
}

export function getVaultStorageKey(userId?: string | null): string {
  return getVaultPrimaryStorageKey(userId);
}

export interface HeaderVisualCache {
  displayName: string;
  avatar: string;
  photoURL?: string | null;
  level: number;
  rankPoints: number;
  tierTitle?: string;
  email?: string;
}

export function getHeaderCacheKey(uid: string): string {
  return `vocabclash_header_${uid}`;
}

export function getHeaderCache(uid: string): HeaderVisualCache | null {
  if (typeof window === 'undefined' || !uid || uid === 'default_user' || uid.startsWith('guest_')) return null;
  try {
    const raw = localStorage.getItem(getHeaderCacheKey(uid));
    if (raw) {
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed.displayName === 'string' && parsed.displayName !== 'Govt Aspirant') {
        return parsed;
      }
    }
  } catch {}
  return null;
}

export function setHeaderCache(uid: string, data: HeaderVisualCache): void {
  if (typeof window === 'undefined' || !uid || uid === 'default_user' || uid.startsWith('guest_')) return;
  try {
    localStorage.setItem(getHeaderCacheKey(uid), JSON.stringify(data));
  } catch {}
}

export function cleanupLegacyUnscopedPlayerStorage(): void {
  if (typeof window === 'undefined') return;
  try {
    localStorage.removeItem(STORAGE_KEY_PLAYER);
    localStorage.removeItem('vocabclash_player_v3');
    localStorage.removeItem('vocabclash_player_v2');
    localStorage.removeItem('vocabclash_player_v1');
    localStorage.removeItem('vocabclash_player_profile');
  } catch {}
}

let inMemoryFallbackGuestId: string | null = null;

function generateFreshGuestId(): string {
  return `guest_${Date.now().toString(36)}_${Math.random().toString(36).substring(2, 8)}`;
}

// Generates and persists a unique device guest ID so no two guest devices ever collide
export function getOrCreateGuestId(): string {
  if (typeof window !== 'undefined') {
    try {
      const storage = window.localStorage;
      if (storage) {
        let gid = storage.getItem('vocabclash_guest_uid');
        if (!gid || gid === 'user-live-1' || gid === 'user-cgl-1') {
          gid = inMemoryFallbackGuestId || generateFreshGuestId();
          inMemoryFallbackGuestId = gid;
          try {
            storage.setItem('vocabclash_guest_uid', gid);
          } catch { /* ignore restricted/quota writes */ }
        } else {
          inMemoryFallbackGuestId = gid;
        }
        return gid;
      }
    } catch { /* ignore restricted storage */ }
  }
  if (!inMemoryFallbackGuestId) {
    inMemoryFallbackGuestId = generateFreshGuestId();
  }
  return inMemoryFallbackGuestId;
}

export type SubscriptionEntitlementStatus = 'unknown' | 'confirmed_free' | 'confirmed_vip';

export function resolveInitialSubscriptionEntitlement(uid?: string | null): {
  subscription: UserSubscription;
  status: SubscriptionEntitlementStatus;
  hydrated: boolean;
} {
  const targetUid = uid !== undefined ? uid : safeGetLocalStorage('vocabclash_last_active_user_uid');
  const userKey = getSubscriptionStorageKey(targetUid);
  const saved = safeGetLocalStorage(userKey) || safeGetLocalStorage(STORAGE_KEY_SUBSCRIPTION);
  if (saved) {
    try {
      const parsed = JSON.parse(saved);
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        const effective = resolveEffectiveSubscription(parsed);
        if (effective.isPremium) {
          return {
            subscription: effective,
            status: 'confirmed_vip',
            hydrated: true,
          };
        }
      }
    } catch {
      // Corrupted cache must remain unknown rather than downgrading to confirmed_free
    }
  }
  return {
    subscription: { ...INITIAL_SUBSCRIPTION },
    status: 'unknown',
    hydrated: false,
  };
}

export function resolveSubscriptionOnCloudTimeout(params: {
  uid: string;
  email?: string | null;
  cloudBackupSubscription?: UserSubscription | null;
  cachedUserSubscriptionRaw?: string | null;
  inMemorySubscription?: UserSubscription | null;
  isSwitchingUser: boolean;
  now?: number;
}): {
  subscription: UserSubscription | null;
  status: SubscriptionEntitlementStatus;
  hydrated: boolean;
} {
  const now = params.now ?? Date.now();
  const manual = resolveManualEntitlement(params.uid, params.email);
  if (manual && manual.isPremium) {
    return { subscription: manual, status: 'confirmed_vip', hydrated: true };
  }

  if (params.cloudBackupSubscription) {
    const effectiveBackup = resolveEffectiveSubscription(params.cloudBackupSubscription, now);
    if (effectiveBackup.isPremium) {
      return { subscription: effectiveBackup, status: 'confirmed_vip', hydrated: true };
    }
  }

  if (params.cachedUserSubscriptionRaw) {
    try {
      const parsed = JSON.parse(params.cachedUserSubscriptionRaw);
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        const effectiveCached = resolveEffectiveSubscription(parsed, now);
        if (effectiveCached.isPremium) {
          return { subscription: effectiveCached, status: 'confirmed_vip', hydrated: true };
        }
      }
    } catch {
      // Corrupted cache must never downgrade VIP or resolve as confirmed_free
    }
  }

  if (!params.isSwitchingUser && params.inMemorySubscription) {
    const effectiveInMem = resolveEffectiveSubscription(params.inMemorySubscription, now);
    if (effectiveInMem.isPremium) {
      return { subscription: effectiveInMem, status: 'confirmed_vip', hydrated: true };
    }
  }

  return {
    subscription: null,
    status: 'unknown',
    hydrated: false,
  };
}

const resolveTargetExam = (cloudExam?: string | null, localExam?: string | null): string => {
  const explicit = safeGetLocalStorage('vocabclash_user_chosen_target_exam');
  if (explicit && explicit.trim()) return explicit;
  // If local exam is customized (not the legacy default), prefer it over a stale default
  if (localExam && localExam !== 'SSC CGL 2026 (GST Inspector)' && localExam.trim()) {
    return localExam;
  }
  if (cloudExam && cloudExam !== 'SSC CGL 2026 (GST Inspector)' && cloudExam.trim()) {
    return cloudExam;
  }
  if (cloudExam && cloudExam.trim()) {
    return cloudExam;
  }
  if (localExam && localExam.trim()) {
    return localExam;
  }
  return 'SSC CGL - Assistant Section Officer (ASO - CSS / MEA / IB / 4600 GP)';
};

const INITIAL_PLAYER: PlayerProfile = {
  id: getOrCreateGuestId(),
  name: 'Govt Aspirant',
  avatar: '👨‍💼',
  country: 'India',
  countryCode: 'IN',
  targetExam: safeGetLocalStorage('vocabclash_user_chosen_target_exam') || 'SSC CGL - Assistant Section Officer (ASO - CSS / MEA / IB / 4600 GP)',
  rankPoints: 0,
  pyqScore: 0,
  tier: 'Aspirant',
  tierTitle: '🥉 Govt Job Aspirant',
  level: 1,
  matchesPlayed: 0,
  matchesWon: 0,
  winStreak: 0,
  accuracyRate: 0,
  bestCategory: 'synonyms',
  badges: ['🏛️ SSC CGL Aspirant'],
};

/**
 * Sanitizes and repairs contaminated accounts (e.g. Suraj Kumar inheriting Chinmoy's 1340 LP).
 * Restores genuine baseline stats while preserving earned daily challenge bonuses and preventing future leaks.
 */
export function sanitizeAndRepairPlayerProfile(
  rawProfile: PlayerProfile,
  authUser: { uid: string; email?: string | null; displayName?: string | null }
): { player: PlayerProfile; wasRepaired: boolean } {
  const currentLP = typeof rawProfile.rankPoints === 'number' ? Math.max(0, rawProfile.rankPoints) : 0;
  const currentTier = getTierFromLP(currentLP);
  const authoritativeLevel = calculateAuthoritativeLevel(rawProfile.matchesPlayed);
  return {
    player: {
      ...rawProfile,
      id: authUser.uid,
      email: authUser.email || rawProfile.email || undefined,
      rankPoints: currentLP,
      level: authoritativeLevel,
      tier: currentTier,
      tierTitle: getTierTitle(currentTier),
    },
    wasRepaired: false,
  };
}

// Helper to sanitize and cleanse any lingering demo template state
function sanitizeProfile(raw: any, googleUser?: FirebaseUser | null): PlayerProfile {
  const deviceGuestId = getOrCreateGuestId();
  if (!raw) return { ...INITIAL_PLAYER, id: googleUser ? googleUser.uid : deviceGuestId };

  // Only genuinely hardcoded mock demo accounts from legacy tests are demo accounts
  const isHardcodedDemoAccount = 
    (raw.id === 'user-cgl-1' || raw.id === 'user-live-1') ||
    (raw.name === 'Aspirant Rahul' && !raw.email && !googleUser?.email);

  const cleanUserName = extractCleanUserName(googleUser?.displayName, googleUser?.email);

  if (isHardcodedDemoAccount) {
    return {
      ...INITIAL_PLAYER,
      id: googleUser ? googleUser.uid : deviceGuestId,
      name: cleanUserName || 'Govt Aspirant',
      photoURL: googleUser?.photoURL || undefined,
      email: googleUser?.email || undefined,
      rankPoints: 0,
      pyqScore: 0,
      tier: 'Aspirant',
      tierTitle: '🥉 Govt Job Aspirant',
      level: 1,
      matchesPlayed: 0,
      matchesWon: 0,
      winStreak: 0,
      accuracyRate: 0,
    };
  }

  let rankPoints = typeof raw.rankPoints === 'number' ? Math.max(0, raw.rankPoints) : 0;
  let pyqScore = typeof raw.pyqScore === 'number' ? Math.max(0, raw.pyqScore) : 0;
  let matchesPlayed = typeof raw.matchesPlayed === 'number' ? Math.max(0, raw.matchesPlayed) : 0;
  let matchesWon = typeof raw.matchesWon === 'number' ? Math.max(0, raw.matchesWon) : 0;
  let winStreak = typeof raw.winStreak === 'number' ? Math.max(0, raw.winStreak) : 0;
  let accuracyRate = matchesPlayed > 0 ? Math.round((matchesWon / matchesPlayed) * 100) : 0;
  let level = calculateAuthoritativeLevel(matchesPlayed);

  const userEmail = googleUser?.email;
  let effectiveName = resolvePlayerName({
    cloudName: raw.name,
    authDisplayName: googleUser?.displayName,
    email: userEmail,
  });

  const tier = getTierFromLP(rankPoints);
  const tierTitle = getTierTitle(tier);

  const resolvedId = googleUser ? googleUser.uid : (raw.id && raw.id !== 'user-live-1' && raw.id !== 'user-cgl-1' ? raw.id : deviceGuestId);

  const rawPracticeFilters = raw.practiceFilters && typeof raw.practiceFilters === 'object' && raw.practiceFilters.category && raw.practiceFilters.exam
    ? raw.practiceFilters
    : null;
  const normalizedPracticeSub = rawPracticeFilters
    ? normalizeSubExamSelection(rawPracticeFilters.exam, Array.isArray(rawPracticeFilters.subExams) ? rawPracticeFilters.subExams : undefined)
    : null;
  const practiceFilters = rawPracticeFilters && normalizedPracticeSub
    ? {
        category: rawPracticeFilters.category,
        exam: normalizedPracticeSub.canonicalExam,
        subExams: normalizedPracticeSub.subExams,
      }
    : undefined;

  const resolvedTargetExam = resolveTargetExam(raw.targetExam);

  return {
    ...INITIAL_PLAYER,
    ...raw,
    id: resolvedId,
    name: effectiveName || cleanUserName || 'Govt Aspirant',
    targetExam: resolvedTargetExam,
    photoURL: googleUser?.photoURL || raw.photoURL || undefined,
    email: userEmail || undefined,
    rankPoints,
    pyqScore,
    tier,
    tierTitle,
    matchesPlayed,
    matchesWon,
    winStreak,
    accuracyRate,
    level,
    createdAt: raw.createdAt || (googleUser?.metadata?.creationTime ? new Date(googleUser.metadata.creationTime).getTime() : Date.now()),
    ...(practiceFilters ? { practiceFilters } : {}),
  };
}

/**
 * Purge all user-specific data from local caches and reset all managers upon user sign out
 * Ensures guest starts completely fresh with 0 questions, 0 daily target progress, and no lingering stats
 */
export function clearUserDataOnSignOut(specificUid?: string | null) {
  if (typeof window === 'undefined') return;

  // 1. Reset user profile, vault, subscription, streak from localStorage
  try {
    localStorage.removeItem('vocabclash_last_active_user_uid');
    localStorage.removeItem('vocabclash_player_profile_guest');
    localStorage.removeItem(STORAGE_KEY_VAULT);
    localStorage.removeItem(STORAGE_KEY_SUBSCRIPTION);
    localStorage.removeItem('vocabclash_daily_streak_v2');
    localStorage.removeItem(STORAGE_KEY_STREAK_BONUS_CLAIMED_DATE);
    localStorage.removeItem('vocabclash_study_vip_promo_v1_guest');
    cleanupLegacyUnscopedPlayerStorage();
    // Clear guest/legacy vault keys only; preserve UID-scoped vault v3/backup/tombstones
    // (mirroring streak v3 behavior) so transient auth nulls or re-logins never wipe local recovery.
    clearLocalVaultForSignOut(null);

    if (specificUid) {
      localStorage.removeItem(getPlayerStorageKey(specificUid));
      localStorage.removeItem(getSubscriptionStorageKey(specificUid));
      localStorage.removeItem(getHeaderCacheKey(specificUid));
      localStorage.removeItem(`vocabclash:user:${specificUid}:stats`);
      localStorage.removeItem(`vocabclash:user:${specificUid}:rank_snapshot_v1`);
    }

    // Clean up session-specific keys while preserving user's own UID-scoped streak & vault caches
    const keysToRemove: string[] = [];
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      if (k) {
        if (specificUid && k.includes(specificUid)) {
          // Keep UID-scoped streak & vault caches intact on logout/transient auth null for future re-login
          if (
            !k.startsWith('vocabclash_streak_state_v3_') &&
            !k.startsWith('vocabclash_streak_bonus_v3_') &&
            !k.startsWith('vocabclash_vault_v3_') &&
            !k.startsWith('vocabclash_vault_backup_v1_') &&
            !k.startsWith('vocabclash_vault_tombstones_v1_') &&
            !k.startsWith('vocabclash_cloud_backup_')
          ) {
            keysToRemove.push(k);
          }
        } else if (!specificUid && (
          k.startsWith('vocabclash:user:') || 
          k.startsWith('vocabclash_player_profile_') ||
          k.startsWith('vocabclash_daily_target_') ||
          k.startsWith('vocabclash_daily_stats_v3_') ||
          k.startsWith('vocabclash_stats_totals_v3_') ||
          k.startsWith('vocabclash_header_')
        ) && !k.endsWith('_guest')) {
          keysToRemove.push(k);
        }
      }
    }
    keysToRemove.forEach(k => localStorage.removeItem(k));
  } catch {}

  // Reset streak manager active user and cache
  clearStreakCacheForUser(specificUid);
  setActiveStreakUser(null);

  // Reset daily target active user and cache
  setDailyTargetAuthUid(null);
  resetDailyTargetState(specificUid);

  // Reset user stats active user and cache
  setUserStatsAuthUid(null);
  resetUserStats(specificUid);

  // Reset global in-memory rank store and unsubscribe Firestore listeners
  rankStore.handleLogout(specificUid);

  // 6. Reset SSC Top 100 progress
  sscTop100Service.resetLocalProgress();

  // 7. Reset active practice drill & daily progress
  saveStoredActiveDrill(null);
  try {
    localStorage.removeItem('vocabclash_pyq_daily_progress');
    localStorage.removeItem('vocabclash_pyq_filter_pref');
  } catch {}

  // 8. Reset question seen history
  clearSeenHistory();

  // 9. Reset mastery map
  try {
    localStorage.removeItem('vocabclash_pyq_mastery_v2');
  } catch {}

  // 10. Clear mentor cached reports & AI usage
  try {
    localStorage.removeItem('vocabclash_ai_daily_usage_v2');
  } catch {}

  // 11. Clear daily challenge storage & caches
  clearDailyChallengeLocalCache();

  // 12. Reset battle history & analytics
  try {
    localStorage.removeItem('vocabclash_battle_history_v1');
    localStorage.removeItem('vocabclash_battle_summary_v1');
    localStorage.removeItem('vocabclash_battle_events_v1');
  } catch {}

  // 13. Dispatch events so all UI listeners (DailyCommandCenterCard, DailyTargetCard, TopBar, DailyChallengeCard) update immediately
  window.dispatchEvent(new CustomEvent('daily-target-updated'));
  window.dispatchEvent(new CustomEvent('user-stats-updated'));
  window.dispatchEvent(new CustomEvent('daily-challenge-updated'));
  window.dispatchEvent(new CustomEvent('storage'));
}

// Helper for virtual SPA route tracking in GA4
function getVirtualRouteDetails(params: {
  activeSeoSlug: string | null;
  activeArticleSlug?: string | null;
  isViewingArticlesIndex?: boolean;
  isViewingTop100?: boolean;
  activeChallengeToken?: string | null;
  showAdminArticles?: boolean;
  matchState: MatchState | null;
  isMatchmaking: boolean;
  currentTab: TabType;
}): { page_path: string; page_title: string } {
  if (params.showAdminArticles) {
    return {
      page_path: '/admin/articles',
      page_title: 'VocabClash Editorial Studio (Admin)',
    };
  }

  if (params.activeArticleSlug) {
    return {
      page_path: `/articles/${params.activeArticleSlug}`,
      page_title: `VocabClash Article: ${params.activeArticleSlug}`,
    };
  }

  if (params.isViewingArticlesIndex) {
    return {
      page_path: '/articles',
      page_title: 'VocabClash Articles & Editorial Hub',
    };
  }

  if (params.activeSeoSlug) {
    const slugKey = params.activeSeoSlug.replace(/^\//, '');
    const seoPage = SEO_PAGES[slugKey];
    return {
      page_path: params.activeSeoSlug,
      page_title: seoPage ? seoPage.title : 'SSC Vocabulary Guide',
    };
  }

  if (params.matchState || params.isMatchmaking) {
    return {
      page_path: '/1v1',
      page_title: '1v1 Arena',
    };
  }

  if (params.isViewingTop100) {
    return {
      page_path: '/top-100',
      page_title: 'Top 100 High-Yield Vocabulary',
    };
  }

  if (params.activeChallengeToken) {
    return {
      page_path: `/challenge/${encodeURIComponent(params.activeChallengeToken)}`,
      page_title: '5-Question PYQ Vocab Challenge',
    };
  }

  switch (params.currentTab) {
    case 'practice':
      return {
        page_path: '/pyq-drill',
        page_title: 'PYQ Drill',
      };
    case 'mistakes':
      return {
        page_path: '/mistake-vault',
        page_title: 'Mistake Vault',
      };
    case 'leaderboard':
      return {
        page_path: '/ranks',
        page_title: 'Ranks Leaderboard',
      };
    case 'ai_coach':
      return {
        page_path: '/ai-mentor',
        page_title: 'AI Vocab Mentor',
      };
    case 'arena':
    default:
      return {
        page_path: '/',
        page_title: 'home',
      };
  }
}

export default function App() {
  // Firebase Auth state
  const [currentUser, setCurrentUser] = useState<FirebaseUser | null>(null);
  const [isSyncing, setIsSyncing] = useState<boolean>(false);
  const isInitialCloudLoad = useRef<boolean>(true);
  const previousUserUidRef = useRef<string | null>(null);
  // Stable ref to track currently active authenticated UID across async operations
  const activeAuthUidRef = useRef<string | null>(null);
  // Track one-time native Google Play ownership reconciliation per authenticated login
  const reconciledGooglePlayUidRef = useRef<string | null>(null);
  const isReconcilingPlayBillingRef = useRef<boolean>(false);

  // Player state persisted in localStorage & Cloud
  const [player, setPlayer] = useState<PlayerProfile>(() => {
    if (typeof window !== 'undefined') {
      try {
        // Clean up legacy unscoped localStorage keys
        localStorage.removeItem('vocabclash_player_v1');
        localStorage.removeItem('vocabclash_player_v2');
        localStorage.removeItem('vocabclash_player_v3');
        localStorage.removeItem(STORAGE_KEY_PLAYER); // Remove dead legacy key

        // 1. Synchronously restore last active authenticated user profile if valid
        const lastActiveUid = localStorage.getItem('vocabclash_last_active_user_uid');
        if (lastActiveUid && !lastActiveUid.startsWith('guest_') && lastActiveUid !== 'default_user') {
          const userScopedRaw = localStorage.getItem(getPlayerStorageKey(lastActiveUid));
          if (userScopedRaw) {
            const parsed = JSON.parse(userScopedRaw);
            if (parsed && typeof parsed.name === 'string' && parsed.name && parsed.name !== 'Govt Aspirant') {
              return sanitizeProfile({
                ...parsed,
                id: lastActiveUid,
              });
            }
          }
        }

        // 2. Fallback to guest profile cache if available
        const guestRaw = localStorage.getItem(getPlayerStorageKey(null));
        if (guestRaw) {
          const parsed = JSON.parse(guestRaw);
          if (parsed && typeof parsed === 'object') {
            return sanitizeProfile(parsed);
          }
        }
      } catch { /* ignore */ }
    }
    return INITIAL_PLAYER;
  });

  const playerRef = useRef<PlayerProfile>(player);
  playerRef.current = player;

  // Saved words (Mistake vault) — restored from UID-scoped v3 cache, backup, or legacy v2
  const [savedWords, setSavedWords] = useState<SavedWord[]>(() => {
    const lastActiveUid = safeGetLocalStorage('vocabclash_last_active_user_uid');
    return readLocalVaultCache(lastActiveUid, { includeGuestFallback: false });
  });
  const savedWordsRef = useRef<SavedWord[]>(savedWords);
  savedWordsRef.current = savedWords;
  const [vaultHydratedUid, setVaultHydratedUid] = useState<string | null>(null);
  const vaultHydratedUidRef = useRef<string | null>(null);
  const vaultExplicitMutationRef = useRef<boolean>(false);
  const vaultDirtyRef = useRef<boolean>(false);
  const lastVaultTabSyncAtMapRef = useRef<Map<string, number>>(new Map());
  const vaultSyncTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const vaultRetryTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const vaultMutationRevisionRef = useRef(0);
  const vaultMutationFlightUidRef = useRef<string | null>(null);
  const vaultBatchStartRef = useRef<{ uid: string; at: number } | null>(null);
  const vaultHealInFlightRef = useRef<boolean>(false);
  const lastVaultHealAttemptRef = useRef<{ uid: string; sig: string; at: number } | null>(null);
  const lastCloudSnapshotAtRef = useRef<{ uid: string; at: number } | null>(null);
  const lastResumeReconcileAtRef = useRef<{ uid: string; at: number } | null>(null);
  const resumeReconcileInFlightRef = useRef<boolean>(false);
  const vaultBackgroundFlushInFlightRef = useRef<boolean>(false);

  // VIP / Premium Subscription state & tri-state entitlement tracker
  const initialSubscriptionResolutionRef = useRef(resolveInitialSubscriptionEntitlement());
  const [subscription, setSubscription] = useState<UserSubscription>(
    () => initialSubscriptionResolutionRef.current.subscription
  );
  const subscriptionRef = useRef<UserSubscription>(subscription);
  subscriptionRef.current = subscription;

  const [subscriptionStatus, setSubscriptionStatus] = useState<SubscriptionEntitlementStatus>(
    () => initialSubscriptionResolutionRef.current.status
  );
  const subscriptionStatusRef = useRef<SubscriptionEntitlementStatus>(subscriptionStatus);
  subscriptionStatusRef.current = subscriptionStatus;

  // Explicit subscription entitlement hydration guard:
  // Starts FALSE when app/auth session begins and entitlement has not yet resolved from cloud/billing.
  // Becomes TRUE when confirmed from Firestore, valid VIP cache, Play Billing, guest state,
  // or after the bounded unknown-network grace period (without persisting isPremium: false).
  const [subscriptionHydrated, setSubscriptionHydrated] = useState<boolean>(
    () => initialSubscriptionResolutionRef.current.hydrated
  );
  const subscriptionHydratedRef = useRef<boolean>(subscriptionHydrated);
  const subscriptionTimeoutReleaseRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const clearSubscriptionTimeoutRelease = useCallback(() => {
    if (subscriptionTimeoutReleaseRef.current) {
      clearTimeout(subscriptionTimeoutReleaseRef.current);
      subscriptionTimeoutReleaseRef.current = null;
    }
  }, []);

  const scheduleBoundedSubscriptionHydrationRelease = useCallback((expectedUid: string) => {
    clearSubscriptionTimeoutRelease();
    subscriptionTimeoutReleaseRef.current = setTimeout(() => {
      subscriptionTimeoutReleaseRef.current = null;
      if (
        activeAuthUidRef.current === expectedUid &&
        subscriptionStatusRef.current === 'unknown' &&
        !subscriptionRef.current.isPremium
      ) {
        // Release ad/UI hydration lock after bounded grace window while keeping status 'unknown'
        // so unknown network state neither suppresses ads forever nor writes free state to storage.
        subscriptionHydratedRef.current = true;
        setSubscriptionHydrated(true);
      }
    }, 4500);
  }, [clearSubscriptionTimeoutRelease]);

  // Keep refs synchronized with state
  useEffect(() => {
    subscriptionHydratedRef.current = subscriptionHydrated;
  }, [subscriptionHydrated]);

  useEffect(() => {
    return () => {
      clearSubscriptionTimeoutRelease();
    };
  }, [clearSubscriptionTimeoutRelease]);

  // Daily Streak state (evaluates day difference and resets to 0 if 1 day missed)
  const [streak, setStreak] = useState<DailyStreakState>(() => getInitialStreak());
  const streakRef = useRef<DailyStreakState>(streak);
  streakRef.current = streak;
  // Hydration ownership guard: tracks exactly which UID owns the current in-memory streak state
  const [streakHydratedUid, setStreakHydratedUid] = useState<string | null>(null);
  const streakHydratedUidRef = useRef<string | null>(null);

  // Daily Target cloud sync timers & self-healing floor helpers
  const dailyTargetSyncTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const dailyTargetPendingSyncRef = useRef<{ uid: string; state: DailyTargetState } | null>(null);

  const computeVerifiedTodaySolvedFloor = useCallback(
    (uid?: string | null, historyOverride?: DailyChallengeAttempt[] | null): number => {
      const localToday = getDailyTargetTodayDateString();
      const history = Array.isArray(historyOverride)
        ? historyOverride
        : getDailyChallengeHistory(uid);

      // 1. Daily Challenge questions answered today (disjoint from userStatsManager.recordQuestionAttempt)
      let challengeAnsweredToday = 0;
      for (const attempt of history) {
        if (!attempt) continue;
        const matchesByDate = attempt.date === localToday;
        const matchesByTimestamp =
          typeof attempt.timestamp === 'number' &&
          Number.isFinite(attempt.timestamp) &&
          getDailyTargetTodayDateString(new Date(attempt.timestamp)) === localToday;
        if (matchesByDate || matchesByTimestamp) {
          const answered =
            typeof attempt.answeredCount === 'number' && Number.isFinite(attempt.answeredCount)
              ? Math.max(0, Math.floor(attempt.answeredCount))
              : Math.max(0, Math.floor((attempt.correctCount || 0) + (attempt.wrongCount || 0)));
          if (answered > challengeAnsweredToday) {
            challengeAnsweredToday = answered;
          }
        }
      }

      // 2. PYQ Drill + 1v1 Battle questions answered today (recorded in dailyStatsMap[localToday].solved)
      const dailyStats = getDailyStatsMap(uid);
      const practiceAndBattleToday = Math.max(0, Math.floor(dailyStats[localToday]?.solved || 0));

      return challengeAnsweredToday + practiceAndBattleToday;
    },
    []
  );

  const flushDailyTargetToCloud = useCallback(
    async (uid: string, stateOverride?: DailyTargetState | null): Promise<DailyTargetState | null> => {
      if (dailyTargetSyncTimerRef.current) {
        clearTimeout(dailyTargetSyncTimerRef.current);
        dailyTargetSyncTimerRef.current = null;
      }
      dailyTargetPendingSyncRef.current = null;
      if (!uid || uid === 'default_user' || activeAuthUidRef.current !== uid) {
        return null;
      }
      const candidate = stateOverride || getDailyTargetState(uid);
      const merged = await saveDailyTargetToFirestore(uid, candidate);
      if (activeAuthUidRef.current !== uid) {
        return merged;
      }
      if (merged && !areDailyTargetStatesEqual(getDailyTargetState(uid), merged)) {
        saveDailyTargetState(merged, uid, { source: 'cloud' });
      }
      return merged;
    },
    []
  );

  const reconcileUserDailyTarget = useCallback(
    (
      uid: string,
      cloudDailyTarget?: DailyTargetState | null,
      historyOverride?: DailyChallengeAttempt[] | null
    ): DailyTargetState => {
      const targetToday = getDailyTargetTodayDateString();
      const localTarget = getDailyTargetState(uid);
      let merged = mergeDailyTargetStates(localTarget, cloudDailyTarget, targetToday);
      const verifiedFloor = computeVerifiedTodaySolvedFloor(uid, historyOverride);
      if (verifiedFloor > merged.questionsSolvedToday) {
        merged = {
          ...merged,
          questionsSolvedToday: verifiedFloor,
          lastUpdated: Math.max(merged.lastUpdated || 0, Date.now()),
        };
      }
      saveDailyTargetState(merged, uid, { source: 'cloud' });
      if (
        uid &&
        uid !== 'default_user' &&
        activeAuthUidRef.current === uid &&
        (!cloudDailyTarget || !areDailyTargetStatesEqual(cloudDailyTarget, merged))
      ) {
        saveDailyTargetToFirestore(uid, merged).catch(() => {});
      }
      return merged;
    },
    [computeVerifiedTodaySolvedFloor]
  );

  // Navigation & View state (Smart cold-launch routing: opens PYQ Drill if last main section was PYQ Drill, else 1v1 Arena)
  const [currentTab, setCurrentTab] = useState<TabType>(() => {
    return resolveInitialTab();
  });
  const [selectedCategory, setSelectedCategory] = useState<QuestionCategory | 'mixed'>('mixed');
  const [selectedExam, setSelectedExam] = useState<ExamType>(() => {
    if (typeof window !== 'undefined') {
      try {
        const saved = localStorage.getItem('vocabclash_pyq_filter_pref') || localStorage.getItem('vocabclash_pyq_filter_preferences_v1');
        if (saved) {
          const parsed = JSON.parse(saved);
          if (parsed && parsed.exam) return parsed.exam;
        }
      } catch {}
    }
    return 'ALL';
  });
  const [soundEnabled, setSoundEnabled] = useState<boolean>(() => {
    if (typeof window !== 'undefined') {
      try {
        return localStorage.getItem('vocabclash_sound_enabled_v1') === 'true';
      } catch {}
    }
    return false;
  });

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const onSoundChanged = (event: Event) => {
      const next = (event as CustomEvent<boolean>).detail;
      if (typeof next === 'boolean') {
        setSoundEnabled(next);
      }
    };
    window.addEventListener('vocabclash:sound-changed', onSoundChanged);
    return () => window.removeEventListener('vocabclash:sound-changed', onSoundChanged);
  }, []);

  // Persistent PYQ Practice Filters (Persists across tabs, sessions, and cloud devices)
  const [practiceFilters, setPracticeFilters] = useState<{ category: QuestionCategory | 'mixed'; exam: ExamType; subExams?: ExamType[]; year?: number | null }>(() => {
    if (typeof window !== 'undefined') {
      try {
        const saved = localStorage.getItem('vocabclash_pyq_filter_preferences_v1') || localStorage.getItem('vocabclash_pyq_filter_pref');
        if (saved) {
          const parsed = JSON.parse(saved);
          if (parsed && (parsed.category || parsed.exam)) {
            const normalized = normalizeSubExamSelection(parsed.exam || 'ALL', Array.isArray(parsed.subExams) ? parsed.subExams : undefined);
            const yearSupported = isYearWiseSupportedForExamSelection(normalized.canonicalExam, normalized.subExams);
            return {
              category: parsed.category || 'mixed',
              exam: normalized.canonicalExam,
              subExams: normalized.subExams,
              year: yearSupported ? parseValidExamYear(parsed.year) : null,
            };
          }
        }
      } catch {}
    }
    return { category: 'mixed', exam: 'ALL', subExams: [], year: null };
  });

  const handleSelectExam = (newExam: ExamType) => {
    const normalized = normalizeSubExamSelection(newExam, deriveSubExamsFromExamType(newExam));
    setSelectedExam(normalized.canonicalExam);
    const yearSupported = isYearWiseSupportedForExamSelection(normalized.canonicalExam, normalized.subExams);
    const nextFilters = {
      ...practiceFilters,
      exam: normalized.canonicalExam,
      subExams: normalized.subExams,
      year: yearSupported ? (practiceFilters.year ?? null) : null,
    };
    setPracticeFilters(nextFilters);
    try {
      localStorage.setItem('vocabclash_pyq_filter_pref', JSON.stringify(nextFilters));
      localStorage.setItem('vocabclash_pyq_filter_preferences_v1', JSON.stringify(nextFilters));
    } catch {}
    setPlayer(prev => ({
      ...prev,
      practiceFilters: nextFilters,
    }));
    // If a custom target queue from another exam was active, clear it so user's filter takes effect
    if (practiceCustomQueue) {
      const allMatch = practiceCustomQueue.every(q => matchesExamFilterSelection(q, normalized.canonicalExam, normalized.subExams));
      if (!allMatch) {
        setPracticeCustomQueue(null);
        setPracticeModeBannerTitle(null);
        setActiveSscTop100Category(null);
      }
    }
  };

  const handleUpdatePracticeFilter = (
    newCat: QuestionCategory | 'mixed',
    newExam: ExamType,
    newSubExams?: ExamType[],
    newYear?: number | null
  ) => {
    const normalized = normalizeSubExamSelection(newExam, newSubExams);
    const yearSupported = isYearWiseSupportedForExamSelection(normalized.canonicalExam, normalized.subExams);
    const nextYear = !yearSupported
      ? null
      : newYear !== undefined
      ? parseValidExamYear(newYear)
      : parseValidExamYear(practiceFilters.year);
    const nextFilters = {
      category: newCat,
      exam: normalized.canonicalExam,
      subExams: normalized.subExams,
      year: nextYear,
    };
    setPracticeFilters(nextFilters);
    setSelectedExam(normalized.canonicalExam);
    try {
      localStorage.setItem('vocabclash_pyq_filter_pref', JSON.stringify(nextFilters));
      localStorage.setItem('vocabclash_pyq_filter_preferences_v1', JSON.stringify(nextFilters));
    } catch {}
    setPlayer(prev => ({
      ...prev,
      practiceFilters: nextFilters,
    }));
    // If a custom target queue from another exam was active, clear it so user's filter takes effect
    if (practiceCustomQueue) {
      const allMatch = practiceCustomQueue.every(q => matchesExamFilterSelection(q, normalized.canonicalExam, normalized.subExams));
      if (!allMatch) {
        setPracticeCustomQueue(null);
        setPracticeModeBannerTitle(null);
        setActiveSscTop100Category(null);
      }
    }
  };

  // Targeted Coaching Drill Queue (from AI Vocab Mentor & SSC Top 100)
  const [practiceCustomQueue, setPracticeCustomQueue] = useState<Question[] | null>(null);
  const [practiceModeBannerTitle, setPracticeModeBannerTitle] = useState<string | null>(null);
  const [practiceCustomBadge, setPracticeCustomBadge] = useState<string | null>(null);

  // SSC Top 100 Drill State
  const [activeSscTop100Category, setActiveSscTop100Category] = useState<SscTop100Category | null>(null);
  const [sscTop100InitialIndex, setSscTop100InitialIndex] = useState<number>(0);
  const [sscTop100InitialCorrect, setSscTop100InitialCorrect] = useState<number>(0);
  const [showSscTop100CompletionModal, setShowSscTop100CompletionModal] = useState<boolean>(false);
  const [sscTop100SummaryData, setSscTop100SummaryData] = useState<{
    category: SscTop100Category;
    score: number;
    accuracy: number;
    mistakeCount: number;
    totalSolved: number;
  } | null>(null);

  // Matchmaking & Game state
  const [isMatchmaking, setIsMatchmaking] = useState<boolean>(false);
  const [matchMode, setMatchMode] = useState<'1v1_ranked' | 'quick_duel' | 'daily_challenge'>('1v1_ranked');
  const [matchedOpponent, setMatchedOpponent] = useState<PlayerProfile | null>(null);
  const [matchState, setMatchState] = useState<MatchState | null>(null);
  const [isMatchCompleted, setIsMatchCompleted] = useState<boolean>(false);
  const matchStartTimeRef = useRef<number>(0);

  // 1v1 Battle Analytics & Funnel Dashboard
  const [showBattleAnalytics, setShowBattleAnalytics] = useState<boolean>(() => {
    if (typeof window !== 'undefined') {
      const p = window.location.pathname.toLowerCase();
      const h = window.location.hash.toLowerCase();
      return (
        p.includes('/admin/analytics') ||
        p.includes('/admin/battle-analytics') ||
        h.includes('admin-analytics') ||
        h.includes('admin-battle-analytics') ||
        window.location.search.includes('admin=analytics')
      );
    }
    return false;
  });

  // Modals
  const [activeAiQuestion, setActiveAiQuestion] = useState<Question | null>(null);
  const [showAiModal, setShowAiModal] = useState<boolean>(false);
  const [showProfileModal, setShowProfileModal] = useState<boolean>(false);
  const [showEditProfileModal, setShowEditProfileModal] = useState<boolean>(false);
  const [editProfileReturnToProfile, setEditProfileReturnToProfile] = useState<boolean>(false);
  const [showPremiumModal, setShowPremiumModal] = useState<boolean>(false);
  const [premiumEntryPoint, setPremiumEntryPoint] = useState<PremiumEntryPoint>('unknown');
  const openPremiumModal = useCallback((entryPoint: PremiumEntryPoint) => {
    setPremiumEntryPoint(entryPoint);
    setShowPremiumModal(true);
  }, []);
  const [showAdModal, setShowAdModal] = useState<boolean>(false);
  const [showHouseAdModal, setShowHouseAdModal] = useState<boolean>(false);
  const [showStreakModal, setShowStreakModal] = useState<boolean>(false);
  const [showStatsModal, setShowStatsModal] = useState<boolean>(false);
  const [showAppGuideModal, setShowAppGuideModal] = useState<boolean>(false);
  // Personalized first-time onboarding modal — evaluated synchronously on launch so first-time visitors never see an Arena flash
  const [showTourModal, setShowTourModal] = useState<boolean>(() => isOnboardingPendingOnFreshLaunch());
  const [onboardingEntryPoint, setOnboardingEntryPoint] = useState<'first_launch' | 'manual'>('first_launch');
  const onboardingBackHandlerRef = useRef<(() => boolean) | null>(null);
  const resumeOnboardingAfterProfileCloseRef = useRef<boolean>(false);
  const [shouldShowPyqFilterGuidance, setShouldShowPyqFilterGuidance] = useState<boolean>(false);
  const [showPlayModeModal, setShowPlayModeModal] = useState<boolean>(false);
  const [showFriendLobbyModal, setShowFriendLobbyModal] = useState<boolean>(false);
  const [showOfflineWarningModal, setShowOfflineWarningModal] = useState<boolean>(false);
  const [showDueRevisionModal, setShowDueRevisionModal] = useState<boolean>(false);
  const [dueRevisionWords, setDueRevisionWords] = useState<SavedWord[]>([]);
  const [showMistakeQuizModal, setShowMistakeQuizModal] = useState<boolean>(false);
  const [showPlayStoreReviewModal, setShowPlayStoreReviewModal] = useState<boolean>(false);
  const [playStoreReviewActiveDays, setPlayStoreReviewActiveDays] = useState<number>(5);
  const appMountTimeRef = useRef<number>(Date.now());
  const isEvaluatingStudyBreakRef = useRef<boolean>(false);

  const handleStartDueRevision = (dueWords: SavedWord[]) => {
    setDueRevisionWords(dueWords);
    setShowDueRevisionModal(true);
  };

  // Article Publishing System & Public Articles routing states
  const [showAdminArticles, setShowAdminArticles] = useState<boolean>(() => {
    if (typeof window !== 'undefined') {
      const p = window.location.pathname.toLowerCase();
      return p === '/admin/articles' || p === '/admin/articles/' || window.location.hash.includes('admin-articles');
    }
    return false;
  });
  const [adminArticleMode, setAdminArticleMode] = useState<'dashboard' | 'editor'>('dashboard');
  const [editingArticle, setEditingArticle] = useState<Article | null>(null);

  const [isViewingArticlesIndex, setIsViewingArticlesIndex] = useState<boolean>(() => {
    if (typeof window !== 'undefined') {
      const p = window.location.pathname.toLowerCase();
      const hash = window.location.hash.toLowerCase();
      return p === '/articles' || p === '/articles/' || hash === '#/articles' || hash === '#/articles/';
    }
    return false;
  });

  const [activeArticleSlug, setActiveArticleSlug] = useState<string | null>(() => {
    if (typeof window !== 'undefined') {
      const p = window.location.pathname.toLowerCase();
      if (p.startsWith('/articles/') && p !== '/articles/' && !p.startsWith('/articles/category')) {
        const slug = p.replace(/^\/articles\/?/, '').split('/')[0].split('?')[0].trim();
        return decodeURIComponent(slug) || null;
      }
      const hash = window.location.hash.toLowerCase();
      if (hash.startsWith('#/articles/')) {
        const hashSlug = hash.replace(/^#\/articles\/?/, '').split('/')[0].split('?')[0].trim();
        return decodeURIComponent(hashSlug) || null;
      }
      const params = new URLSearchParams(window.location.search);
      const qSlug = params.get('article') || params.get('slug');
      if (qSlug) return decodeURIComponent(qSlug);
    }
    return null;
  });

  const [activeSeoSlug, setActiveSeoSlug] = useState<string | null>(() => {
    if (typeof window !== 'undefined') {
      const rawPath = window.location.pathname.toLowerCase();
      const key = rawPath.replace(/^\//, '').trim();
      if (key && SEO_PAGES[key]) {
        return `/${key}`;
      }
    }
    return null;
  });
  const [isViewingTop100, setIsViewingTop100] = useState<boolean>(() => {
    if (typeof window !== 'undefined') {
      const p = window.location.pathname.toLowerCase();
      const h = window.location.hash.toLowerCase();
      return p === '/top-100' || p === '/top-100/' || h === '#/top-100';
    }
    return false;
  });
  const [activeChallengeToken, setActiveChallengeToken] = useState<string | null>(() => {
    if (typeof window !== 'undefined') {
      return extractChallengeTokenFromLocation(window.location.pathname, window.location.hash);
    }
    return null;
  });
  const [challengeUtmParams, setChallengeUtmParams] = useState<SafeUtmParams>(() => {
    if (typeof window !== 'undefined') {
      return extractSafeUtmParams(window.location.search);
    }
    return {};
  });
  const openShareableChallenge = useCallback((token: string) => {
    setActiveChallengeToken(token);
    setIsViewingTop100(false);
    setIsViewingArticlesIndex(false);
    setActiveArticleSlug(null);
    setActiveSeoSlug(null);
    if (typeof window !== 'undefined') {
      try {
        const nextUrl = `/challenge/${encodeURIComponent(token)}${window.location.search || ''}`;
        window.history.pushState(null, '', nextUrl);
      } catch {
        // ignore history error
      }
    }
  }, []);
  const closeShareableChallenge = useCallback((navigateTab?: 'arena' | 'practice') => {
    setActiveChallengeToken(null);
    if (navigateTab) {
      setCurrentTab(navigateTab);
    }
    if (typeof window !== 'undefined' && window.location.pathname.toLowerCase().startsWith('/challenge')) {
      try {
        window.history.replaceState(null, '', navigateTab === 'practice' ? '/pyq-drill' : '/');
      } catch {
        // ignore
      }
    }
  }, []);
  const [friendLobbyInitialCode, setFriendLobbyInitialCode] = useState<string>('');
  const [forfeitNotice, setForfeitNotice] = useState<string | null>(null);
  const [showAdminImporter, setShowAdminImporter] = useState<boolean>(() => {
    if (typeof window !== 'undefined') {
      const p = window.location.pathname.toLowerCase();
      if (p.includes('/admin/articles')) return false;
      return (
        p.includes('/admin/pyq-import') ||
        p === '/admin' ||
        p === '/admin/' ||
        window.location.hash.includes('admin-pyq') ||
        window.location.search.includes('admin=pyq')
      );
    }
    return false;
  });
  const [showAdminPushModal, setShowAdminPushModal] = useState<boolean>(false);
  const [notifSnapshot, setNotifSnapshot] = useState<NotificationSnapshot>(() =>
    notificationService.getSnapshot()
  );

  // Listen to hash / route changes for private admin portal, public articles, and public SEO guides
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const handleHashOrPopState = () => {
      const rawPath = window.location.pathname.toLowerCase();

      // 0. Admin 1v1 Battle Analytics Route (/admin/analytics, /admin/battle-analytics, #admin-analytics)
      const isAnalyticsRoute = 
        rawPath.includes('/admin/analytics') ||
        rawPath.includes('/admin/battle-analytics') ||
        window.location.hash.includes('admin-analytics') ||
        window.location.hash.includes('admin-battle-analytics') ||
        window.location.search.includes('admin=analytics');
      setShowBattleAnalytics(isAnalyticsRoute);
      if (isAnalyticsRoute) {
        setShowAdminArticles(false);
        setShowAdminImporter(false);
        setIsViewingArticlesIndex(false);
        setActiveArticleSlug(null);
        setActiveSeoSlug(null);
        return;
      }

      // 1. Admin Articles Route (/admin/articles)
      if (rawPath === '/admin/articles' || rawPath === '/admin/articles/' || window.location.hash.includes('admin-articles')) {
        setShowAdminArticles(true);
        setShowAdminImporter(false);
        setIsViewingArticlesIndex(false);
        setActiveArticleSlug(null);
        setActiveSeoSlug(null);
        return;
      }
      setShowAdminArticles(false);

      // 2. Admin PYQ Import Route
      const isAdminRoute = 
        rawPath.includes('/admin/pyq-import') ||
        rawPath === '/admin' ||
        rawPath === '/admin/' ||
        window.location.hash.includes('admin-pyq') ||
        window.location.search.includes('admin=pyq');
      setShowAdminImporter(isAdminRoute);
      if (isAdminRoute) {
        setIsViewingArticlesIndex(false);
        setActiveArticleSlug(null);
        setActiveSeoSlug(null);
        return;
      }

      // 3. Public Articles Index Route (/articles or #/articles)
      const hash = window.location.hash.toLowerCase();
      if (rawPath === '/articles' || rawPath === '/articles/' || hash === '#/articles' || hash === '#/articles/') {
        setIsViewingArticlesIndex(true);
        setActiveArticleSlug(null);
        setActiveSeoSlug(null);
        return;
      }

      // 4. Public Article Detail Route (/articles/:slug or #/articles/:slug or ?article=:slug)
      if (rawPath.startsWith('/articles/')) {
        const slug = rawPath.replace(/^\/articles\/?/, '').split('/')[0].split('?')[0].trim();
        if (slug) {
          setActiveArticleSlug(decodeURIComponent(slug));
          setIsViewingArticlesIndex(false);
          setActiveSeoSlug(null);
          return;
        }
      }
      if (hash.startsWith('#/articles/')) {
        const hashSlug = hash.replace(/^#\/articles\/?/, '').split('/')[0].split('?')[0].trim();
        if (hashSlug) {
          setActiveArticleSlug(decodeURIComponent(hashSlug));
          setIsViewingArticlesIndex(false);
          setActiveSeoSlug(null);
          return;
        }
      }
      const searchParams = new URLSearchParams(window.location.search);
      const queryArticle = searchParams.get('article') || searchParams.get('slug');
      if (queryArticle) {
        setActiveArticleSlug(decodeURIComponent(queryArticle));
        setIsViewingArticlesIndex(false);
        setActiveSeoSlug(null);
        return;
      }

      // 4b. Standalone Top 100 Route (/top-100 or #/top-100)
      if (rawPath === '/top-100' || rawPath === '/top-100/' || hash === '#/top-100') {
        setIsViewingTop100(true);
        setActiveChallengeToken(null);
        setIsViewingArticlesIndex(false);
        setActiveArticleSlug(null);
        setActiveSeoSlug(null);
        return;
      }

      // 4c. Shareable 5-Question Vocab Challenge Route (/challenge/:token or #/challenge/:token)
      const detectedChallengeToken = extractChallengeTokenFromLocation(window.location.pathname, window.location.hash);
      if (detectedChallengeToken) {
        setActiveChallengeToken(detectedChallengeToken);
        setChallengeUtmParams(extractSafeUtmParams(window.location.search));
        setIsViewingTop100(false);
        setIsViewingArticlesIndex(false);
        setActiveArticleSlug(null);
        setActiveSeoSlug(null);
        return;
      }

      // Clear article, standalone Top 100 & challenge views if navigating away
      setActiveChallengeToken(null);
      setIsViewingTop100(false);
      setIsViewingArticlesIndex(false);
      setActiveArticleSlug(null);

      // 5. Existing SEO topic hubs and tab routes
      const key = rawPath.replace(/^\//, '').trim();
      if (key && SEO_PAGES[key]) {
        setActiveSeoSlug(`/${key}`);
      } else {
        setActiveSeoSlug(null);
        updatePageSeo(null);
        if (rawPath.includes('/pyq-drill') || rawPath.includes('/practice')) {
          setCurrentTab('practice');
        } else if (rawPath.includes('/mistake-vault') || rawPath.includes('/vault') || rawPath.includes('/mistakes')) {
          setCurrentTab('mistakes');
        } else if (rawPath.includes('/ranks') || rawPath.includes('/leaderboard')) {
          setCurrentTab('leaderboard');
        } else if (rawPath.includes('/ai-coach') || rawPath.includes('/ai-mentor')) {
          setCurrentTab('ai_coach');
        } else if (rawPath === '/' || rawPath === '/1v1') {
          setCurrentTab('arena');
        }
      }
    };

    window.addEventListener('popstate', handleHashOrPopState);
    window.addEventListener('hashchange', handleHashOrPopState);
    return () => {
      window.removeEventListener('popstate', handleHashOrPopState);
      window.removeEventListener('hashchange', handleHashOrPopState);
    };
  }, []);

  // GA4 Virtual SPA Page Tracking (page_path, page_title, page_location)
  useEffect(() => {
    if (typeof window === 'undefined') return;

    const route = getVirtualRouteDetails({
      activeSeoSlug,
      activeArticleSlug,
      isViewingArticlesIndex,
      isViewingTop100,
      activeChallengeToken,
      showAdminArticles,
      matchState,
      isMatchmaking,
      currentTab,
    });

    // Synchronize browser history URL if switching views inside the SPA (never overwrite /challenge or strip UTMs)
    if (!activeChallengeToken && !activeSeoSlug && !activeArticleSlug && !isViewingArticlesIndex && !showAdminArticles && window.location.pathname !== route.page_path) {
      try {
        window.history.replaceState(null, '', route.page_path);
      } catch {
        // ignore
      }
    }

    // Ensure GA4 user_type user property is initialized before firing virtual page_view
    if (auth.currentUser) {
      syncAnalyticsUserTypeFromAuth(auth.currentUser);
    } else {
      initializeAnalyticsUserType();
    }

    // Safely fire virtual page_view (analyticsService deduplicates identical successive paths; preserve UTMs on challenge URLs)
    const locationUrl = activeChallengeToken
      ? window.location.href
      : window.location.origin + route.page_path;
    trackPageView(
      route.page_path,
      route.page_title,
      locationUrl
    );
  }, [currentTab, activeSeoSlug, activeArticleSlug, isViewingArticlesIndex, isViewingTop100, activeChallengeToken, showAdminArticles, Boolean(matchState), isMatchmaking]);

  // Track current main tab for smart cold-launch routing
  useEffect(() => {
    recordTabForLaunch(currentTab);
  }, [currentTab]);

  // Safe OTA Live-Update Initialization & Background Check
  useEffect(() => {
    initOtaUpdateService().then(() => {
      // Check for OTA updates silently in the background
      checkForOtaUpdate();
    });
  }, []);

  // Initialize Native AdMob on Android Capacitor (interstitial flag OR independent banner flag for non-VIP users)
  useEffect(() => {
    if (
      isAndroidCapacitor() &&
      subscriptionHydrated &&
      (ADMOB_ENABLED || (ADMOB_BANNER_ENABLED && !subscription.isPremium))
    ) {
      initNativeAdMob(subscription.isPremium);
    }
  }, [subscriptionHydrated, subscription.isPremium]);

  // Record distinct active calendar days exclusively inside the VocabClash Android mobile app
  useEffect(() => {
    if (isVocabClashMobileApp()) {
      recordMobileAppUsageDay();
    }
    initStudyBreakTracker();
  }, []);

  // Instantly dismiss house ad / interstitial modals and native banner if user is or becomes VIP
  useEffect(() => {
    if (subscription.isPremium) {
      markStudyBreakClosed();
      setShowHouseAdModal(false);
      setShowAdModal(false);
      removeNativeBanner().catch(() => {});
    }
  }, [subscription.isPremium]);

  // Update default SEO meta tags when not on a specific SEO guide page
  useEffect(() => {
    if (!activeSeoSlug) {
      updatePageSeo(null);
    }
  }, [activeSeoSlug]);

  // Auto-detect friend lobby code from URL parameters (e.g. ?lobby=492810 or ?join=492810)
  useEffect(() => {
    if (typeof window !== 'undefined') {
      try {
        const urlParams = new URLSearchParams(window.location.search);
        const lobbyParam = urlParams.get('lobby') || urlParams.get('join') || urlParams.get('room');
        if (lobbyParam) {
          const cleanCode = lobbyParam.trim().replace(/\D/g, '');
          if (cleanCode.length === 6) {
            setFriendLobbyInitialCode(cleanCode);
            setShowFriendLobbyModal(true);
          }
        }
      } catch {
        // ignore URL parsing error
      }
    }
  }, []);

  // Onboarding eligibility is evaluated strictly after auth + profile hydration in onAuthStateChanged
  // so existing/returning users never see a first-launch flash while their cloud profile loads.

  // Track window/tab close during active match as match abandonment
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const handleBeforeUnload = () => {
      if (matchState && !isMatchCompleted) {
        try {
          recordBattleAbandoned({
            matchId: matchState.matchId,
            mode: (matchState.mode as any) || '1v1_ranked',
            isGuest: !currentUser,
            isRealPlayer: Boolean(matchState.isRealPlayer),
            roundCount: matchState.questions?.length || 5,
            currentQuestionIndex: matchState.currentQuestionIndex,
            questionsAnswered: matchState.playerAnswers?.length || 0,
            reason: 'window_close',
            userId: currentUser?.uid,
          });

          // Record as definitive loss in 30-day battle history
          battleHistoryService.recordMatch({
            id: matchState.matchId,
            timestamp: Date.now(),
            mode: (matchState.mode as any) || '1v1_ranked',
            category: matchState.categoryFilter,
            exam: matchState.examFilter,
            playerScore: matchState.playerScore,
            opponentScore: matchState.opponentScore,
            opponentName: matchState.opponent?.name || 'Opponent',
            opponentAvatar: matchState.opponent?.avatar,
            isWin: false,
            isDraw: false,
            lpDelta: -15,
          });

          // Deduct -15 LP and increment matchesPlayed in local cache
          const nextMatchesPlayed = (player.matchesPlayed || 0) + 1;
          const nextMatchesWon = player.matchesWon || 0;
          const nextLP = Math.max(0, (player.rankPoints || 0) - 15);
          const nextAccuracy = Math.round((nextMatchesWon / nextMatchesPlayed) * 100);
          const localUpdated: PlayerProfile = {
            ...player,
            matchesPlayed: nextMatchesPlayed,
            matchesWon: nextMatchesWon,
            rankPoints: nextLP,
            level: calculateAuthoritativeLevel(nextMatchesPlayed),
            winStreak: 0,
            accuracyRate: nextAccuracy,
          };
          localStorage.setItem('vocabclash_user_profile', JSON.stringify(localUpdated));

          if (matchState.isRealPlayer && (matchState.realRoomId || matchState.matchId)) {
            const rId = matchState.realRoomId || matchState.matchId;
            forfeitLiveRoom(rId, player.id, matchState.opponent?.id).catch(() => {});
          }
        } catch {}
      }
    };
    window.addEventListener('beforeunload', handleBeforeUnload);
    return () => {
      window.removeEventListener('beforeunload', handleBeforeUnload);
    };
  }, [matchState, isMatchCompleted, currentUser, player]);

  // Listen to Firebase Auth state & sync with Google Account
  const [sessionLoaded, setSessionLoaded] = useState<boolean>(false);
  const [isAuthResolving, setIsAuthResolving] = useState<boolean>(true);
  const [isProfileReady, setIsProfileReady] = useState<boolean>(() => {
    if (typeof window !== 'undefined') {
      try {
        const lastActiveUid = localStorage.getItem('vocabclash_last_active_user_uid');
        if (lastActiveUid && !lastActiveUid.startsWith('guest_') && lastActiveUid !== 'default_user') {
          const cached = localStorage.getItem(getPlayerStorageKey(lastActiveUid));
          if (cached) {
            const parsed = JSON.parse(cached);
            if (parsed && typeof parsed.name === 'string' && parsed.name && parsed.name !== 'Govt Aspirant') {
              return true;
            }
          }
        }
      } catch {}
    }
    return false;
  });

  useEffect(() => {
    // Validate Firestore connection on boot
    testFirestoreConnection().catch(() => {});

    // Check if coming back from Google redirect auth
    checkRedirectAuthResult().catch(err => {
      console.warn('Redirect auth check completed:', err);
    });

    const unsubscribe = onAuthStateChanged(auth, async (user) => {
      if (user) {
        syncAnalyticsUserTypeFromAuth(user);
        setIsAuthResolving(false);
        console.log('[Native Auth] onAuthStateChanged user restored:', {
          uid: user.uid,
          isAnonymous: user.isAnonymous,
          providerId: user.providerData?.[0]?.providerId || 'firebase'
        });
        const lastActiveUid = safeGetLocalStorage('vocabclash_last_active_user_uid');
        const previousUid = previousUserUidRef.current;
        const priorUid = previousUid || lastActiveUid;
        const isSwitchingUser = !!priorUid && priorUid !== user.uid;
        if (isSwitchingUser) {
          console.log('[Auth] Account switch detected:', priorUid, '->', user.uid, '- purging previous user local cache');
          clearSubscriptionTimeoutRelease();
          clearUserDataOnSignOut(priorUid);
          setPlayer({ ...INITIAL_PLAYER });
          setSubscription({ ...INITIAL_SUBSCRIPTION });
          subscriptionStatusRef.current = 'unknown';
          setSubscriptionStatus('unknown');
          subscriptionHydratedRef.current = false;
          setSubscriptionHydrated(false);
          savedWordsRef.current = [];
          setSavedWords([]);
          vaultHydratedUidRef.current = null;
          setVaultHydratedUid(null);
          vaultExplicitMutationRef.current = false;
          vaultDirtyRef.current = false;
          setIsProfileReady(false);
        }
        safeSetLocalStorage('vocabclash_last_active_user_uid', user.uid);

        // SYNCHRONOUS USER SUBSCRIPTION RESTORATION:
        // If user already has a valid active VIP subscription cached under their UID, hydrate immediately
        const userSubKey = getSubscriptionStorageKey(user.uid);
        const cachedUserSubRaw = safeGetLocalStorage(userSubKey);
        if (cachedUserSubRaw) {
          try {
            const parsedRaw = JSON.parse(cachedUserSubRaw);
            if (parsedRaw && typeof parsedRaw === 'object' && !Array.isArray(parsedRaw)) {
              const parsedCachedSub = resolveEffectiveSubscription(parsedRaw);
              if (parsedCachedSub.isPremium) {
                clearSubscriptionTimeoutRelease();
                setSubscription(parsedCachedSub);
                subscriptionStatusRef.current = 'confirmed_vip';
                setSubscriptionStatus('confirmed_vip');
                subscriptionHydratedRef.current = true;
                setSubscriptionHydrated(true);
              }
            }
          } catch {}
        }
        activeAuthUidRef.current = user.uid;
        previousUserUidRef.current = user.uid;
        setCurrentUser(user);
        questionReviewScheduler.setAuthUser(user.uid);
        setActiveStreakUser(user.uid);
        setDailyTargetAuthUid(user.uid);
        setUserStatsAuthUid(user.uid);
        if (typeof window !== 'undefined') {
          const preloadedDailyTarget = getDailyTargetState(user.uid);
          window.dispatchEvent(
            new CustomEvent('daily-target-updated', {
              detail: {
                ...preloadedDailyTarget,
                __source: 'auth',
                __uid: user.uid,
              },
            })
          );
        }

        // IMMEDIATE STREAK & VAULT ACCOUNT ISOLATION:
        // Invalidate previous user's streak/vault ownership so old state is never saved under user.uid
        setStreakHydratedUid(null);
        streakHydratedUidRef.current = null;
        setVaultHydratedUid(null);
        vaultHydratedUidRef.current = null;
        // Synchronously load user.uid's own local streak & vault cache
        const hasExplicitLocalStreak = Boolean(safeGetLocalStorage(getStreakStorageKey(user.uid)));
        const userPreloadStreak = getInitialStreak(user.uid);
        setStreak(userPreloadStreak);
        if (hasExplicitLocalStreak && activeAuthUidRef.current === user.uid) {
          streakHydratedUidRef.current = user.uid;
          setStreakHydratedUid(user.uid);
        }
        const preloadedLocalVault = isSwitchingUser
          ? []
          : readLocalVaultCache(user.uid, { includeGuestFallback: true });
        if (preloadedLocalVault.length > 0 && activeAuthUidRef.current === user.uid) {
          savedWordsRef.current = preloadedLocalVault;
          setSavedWords(preloadedLocalVault);
        }

        // Read full UID-scoped local profile BEFORE building immediatePlayer so pyqScore & match stats
        // are never transiently wiped to 0 in localStorage before cloud hydration finishes.
        let storedUserProfile: Partial<PlayerProfile> | null = null;
        if (!isSwitchingUser) {
          try {
            const rawStored = localStorage.getItem(getPlayerStorageKey(user.uid));
            if (rawStored) {
              storedUserProfile = JSON.parse(rawStored);
            }
          } catch {}
        }

        const cachedVisual = !isSwitchingUser ? (getHeaderCache(user.uid) || (() => {
          if (storedUserProfile && storedUserProfile.name && storedUserProfile.name !== 'Govt Aspirant') {
            return {
              displayName: extractCleanUserName(storedUserProfile.name, storedUserProfile.email || user.email),
              avatar: storedUserProfile.avatar || '👨‍💼',
              photoURL: storedUserProfile.photoURL || user.photoURL || null,
              level: storedUserProfile.level || 1,
              rankPoints: storedUserProfile.rankPoints || 0,
              tierTitle: storedUserProfile.tierTitle,
              email: storedUserProfile.email || user.email || undefined,
            };
          }
          return null;
        })()) : null;

        const pendingRegName = getPendingRegistrationDisplayName();
        const effectiveAuthDisplayName = user.displayName?.trim() || pendingRegName;
        const cleanAuthName = effectiveAuthDisplayName || extractCleanUserName(user.displayName, user.email);

        // Immediate canonical name & avatar resolution:
        // 1. Valid user-scoped cached profile if present and not default
        // 2. Authenticated Firebase user displayName / cleanAuthName
        // 3. Generic INITIAL_PLAYER fallback
        const immediateName = (cachedVisual && cachedVisual.displayName && cachedVisual.displayName !== INITIAL_PLAYER.name)
          ? cachedVisual.displayName
          : (cleanAuthName && cleanAuthName !== INITIAL_PLAYER.name
              ? cleanAuthName
              : (user.displayName || extractCleanUserName(null, user.email) || INITIAL_PLAYER.name));

        const immediateAvatar = cachedVisual?.avatar || INITIAL_PLAYER.avatar;
        const immediatePhoto = user.photoURL || cachedVisual?.photoURL || null;
        const immediateLP = Math.max(
          cachedVisual?.rankPoints ?? 0,
          storedUserProfile?.rankPoints ?? 0,
          playerRef.current.rankPoints > 0 ? playerRef.current.rankPoints : INITIAL_PLAYER.rankPoints
        );
        const immediatePyqScore = Math.max(
          typeof storedUserProfile?.pyqScore === 'number' ? storedUserProfile.pyqScore : 0,
          playerRef.current.id === user.uid && typeof playerRef.current.pyqScore === 'number' ? playerRef.current.pyqScore : 0,
          computeDerivedPyqScoreFloor(user.uid)
        );
        const immediateMatchesPlayed = Math.max(
          storedUserProfile?.matchesPlayed || 0,
          playerRef.current.matchesPlayed || 0
        );
        const immediateLevel = calculateAuthoritativeLevel(immediateMatchesPlayed);
        const immediateTier = getTierFromLP(immediateLP);
        const immediateTierTitle = getTierTitle(immediateTier);

        const immediatePlayer: PlayerProfile = {
          ...INITIAL_PLAYER,
          ...(storedUserProfile || {}),
          ...playerRef.current,
          id: user.uid,
          name: immediateName || INITIAL_PLAYER.name,
          avatar: immediateAvatar,
          photoURL: immediatePhoto,
          email: user.email || storedUserProfile?.email || playerRef.current.email || undefined,
          rankPoints: immediateLP,
          pyqScore: immediatePyqScore,
          matchesPlayed: immediateMatchesPlayed,
          matchesWon: Math.max(storedUserProfile?.matchesWon || 0, playerRef.current.matchesWon || 0),
          level: immediateLevel,
          tier: immediateTier,
          tierTitle: immediateTierTitle,
        };

        // Immediately update React player state: TopBar and all tabs update INSTANTLY!
        setPlayer(immediatePlayer);
        setIsProfileReady(true);
        // Perform 1 decoupled background leaderboard refresh for authenticated session init
        rankStore.initializeAuthenticatedSession(user, immediatePlayer);
        setHeaderCache(user.uid, {
          displayName: immediatePlayer.name,
          avatar: immediatePlayer.avatar,
          photoURL: immediatePlayer.photoURL,
          level: immediatePlayer.level,
          rankPoints: immediatePlayer.rankPoints,
          tierTitle: immediatePlayer.tierTitle,
          email: immediatePlayer.email,
        });

        console.log(`[Sync] User authenticated: ${user.uid} (${user.email || 'no-email'})`);

        try {
          recordBattleSignupCompleted(user.uid, user.providerData?.[0]?.providerId || 'google');
        } catch {}
        hydrateStatsFromCloud(user.uid)
          .then(() => {
            if (activeAuthUidRef.current !== user.uid) return;
            const floor = computeVerifiedTodaySolvedFloor(user.uid);
            const { state: healed, changed } = reconcileDailyTargetFloor(floor, user.uid, { source: 'cloud' });
            if (changed) {
              saveDailyTargetToFirestore(user.uid, healed).catch(() => {});
            }
            // Self-heal wiped PYQ points from authoritative cloud lifetime stats (+10 right / -2 wrong)
            const derivedPyqFloor = computeDerivedPyqScoreFloor(user.uid);
            if (derivedPyqFloor > 0) {
              setPlayer((prev) => {
                if (prev.id !== user.uid || (prev.pyqScore || 0) >= derivedPyqFloor) return prev;
                const healedPlayer = { ...prev, pyqScore: derivedPyqFloor };
                try {
                  localStorage.setItem(getPlayerStorageKey(user.uid), JSON.stringify(healedPlayer));
                } catch {}
                return healedPlayer;
              });
            }
          })
          .catch(e => console.warn('Hydrate stats error:', e));
        setIsSyncing(true);
        try {
          // Read user-scoped local player state right now before overwriting
          let localPlayer: PlayerProfile = { ...INITIAL_PLAYER, id: user.uid };
          if (!isSwitchingUser) {
            try {
              const userScopedRaw = localStorage.getItem(getPlayerStorageKey(user.uid));
              if (userScopedRaw) {
                localPlayer = JSON.parse(userScopedRaw);
              }
            } catch { /* ignore */ }
          }

          // Try to load existing cloud data for this user with explicit status distinction
          const fetchResult = await fetchUserDataWithStatus(user.uid, 8000);

          // ACTIVE-UID GUARD: Verify that this UID is STILL the currently active authenticated user!
          // If the user switched accounts while the request was in flight, reject the result completely.
          if (activeAuthUidRef.current !== user.uid) {
            console.log(`[Sync] Stale cloud data response ignored for inactive UID: ${user.uid} (active is: ${activeAuthUidRef.current})`);
            return;
          }
          if (fetchResult.status === 'FOUND') {
            lastResumeReconcileAtRef.current = { uid: user.uid, at: Date.now() };
          }

          const cloudData = fetchResult.data;
          const cloudLP = cloudData?.player?.rankPoints ?? 0;
          const localLP = localPlayer?.rankPoints ?? 0;
          console.log(`[Sync] Profile fetch status: ${fetchResult.status}, Cloud LP: ${cloudLP}, Local LP: ${localLP}`);

          const pendingRegName = getPendingRegistrationDisplayName();
          const effectiveAuthDisplayName = user.displayName?.trim() || pendingRegName;
          const cleanAuthName = effectiveAuthDisplayName || extractCleanUserName(user.displayName, user.email);
          
          if (fetchResult.status === 'FOUND' && cloudData && cloudData.player) {
            const cloudP = cloudData.player;
            // Clean up cloud name by prioritizing authenticated identity and fixing synthetic email artifacts
            let resolvedName = resolvePlayerName({
              cloudName: cloudP.name,
              localName: localPlayer.name,
              authDisplayName: effectiveAuthDisplayName,
              email: user.email,
            });

            // SANITIZE & REPAIR: Never merge cross-account stats with Math.max!
            // The cloud profile is the authoritative source of truth.
            const { player: repairedPlayer, wasRepaired } = sanitizeAndRepairPlayerProfile(cloudP, user);

            const resolvedTargetExam = resolveTargetExam(repairedPlayer.targetExam, localPlayer.targetExam);
            if (typeof window !== 'undefined') {
              try {
                localStorage.setItem('vocabclash_user_chosen_target_exam', resolvedTargetExam);
              } catch {}
            }

            const derivedPyqFloor = computeDerivedPyqScoreFloor(user.uid);
            const cloudPyqScore = typeof repairedPlayer.pyqScore === 'number' ? Math.max(0, repairedPlayer.pyqScore) : 0;
            const localPyqScore = typeof localPlayer.pyqScore === 'number' ? Math.max(0, localPlayer.pyqScore) : 0;
            const reconciledPyqScore = Math.max(cloudPyqScore, localPyqScore, derivedPyqFloor);

            const resolvedPlayer: PlayerProfile = {
              ...INITIAL_PLAYER,
              ...repairedPlayer,
              id: user.uid,
              name: resolvedName || cleanAuthName || repairedPlayer.name || 'Govt Aspirant',
              avatar: repairedPlayer.avatar || '👨‍💼',
              country: repairedPlayer.country || 'India',
              countryCode: repairedPlayer.countryCode || 'IN',
              targetExam: resolvedTargetExam,
              photoURL: repairedPlayer.photoURL === null ? null : (repairedPlayer.photoURL || user.photoURL || undefined),
              email: user.email || repairedPlayer.email || undefined,
              pyqScore: reconciledPyqScore,
              badges: repairedPlayer.badges || ['🏛️ SSC CGL Aspirant'],
              ...(repairedPlayer.practiceFilters || practiceFilters
                ? { practiceFilters: repairedPlayer.practiceFilters || practiceFilters }
                : {}),
            };

            setPlayer(resolvedPlayer);
            rankStore.handleAuthChange(user, resolvedPlayer);
            console.log(`[Sync] Reconciled LP -> ${resolvedPlayer.rankPoints}`);
            try {
              localStorage.setItem(getPlayerStorageKey(user.uid), JSON.stringify(resolvedPlayer));
            } catch {}

            // Update UID-scoped visual header cache for instant render on future reloads
            setHeaderCache(user.uid, {
              displayName: extractCleanUserName(resolvedPlayer.name, resolvedPlayer.email),
              avatar: resolvedPlayer.avatar || '👨‍💼',
              photoURL: resolvedPlayer.photoURL || null,
              level: resolvedPlayer.level,
              rankPoints: resolvedPlayer.rankPoints,
              tierTitle: resolvedPlayer.tierTitle,
              email: resolvedPlayer.email,
            });
            setIsProfileReady(true);

            // If profile was contaminated or exam updated, push repaired stats to Firestore users & leaderboard
            if (wasRepaired || cloudP.targetExam !== resolvedTargetExam) {
              saveUserProfileFieldsToFirestore(user.uid, resolvedPlayer, user).catch(() => {});
              syncUserToLeaderboard(resolvedPlayer, user.uid).catch(() => {});
            }

            if (cloudP.practiceFilters) {
              const normalizedCloud = normalizeSubExamSelection(
                cloudP.practiceFilters.exam,
                Array.isArray(cloudP.practiceFilters.subExams) ? cloudP.practiceFilters.subExams : undefined
              );
              const sanitizedCloudFilters = {
                category: cloudP.practiceFilters.category,
                exam: normalizedCloud.canonicalExam,
                subExams: normalizedCloud.subExams,
              };
              setPracticeFilters(sanitizedCloudFilters);
              if (sanitizedCloudFilters.exam) {
                setSelectedExam(sanitizedCloudFilters.exam);
              }
              try {
                localStorage.setItem('vocabclash_pyq_filter_pref', JSON.stringify(sanitizedCloudFilters));
                localStorage.setItem('vocabclash_pyq_filter_preferences_v1', JSON.stringify(sanitizedCloudFilters));
              } catch {}
            }

            const manualEntitlement = resolveManualEntitlement(user.uid, user.email);
            let candidateSub: UserSubscription | null = null;
            if (cloudData.subscription) {
              candidateSub = cloudData.subscription;
              if (manualEntitlement?.isPremium && (!cloudData.subscription.isPremium || (cloudData.subscription.expiresAt && cloudData.subscription.expiresAt < Date.now()))) {
                candidateSub = manualEntitlement;
              }
            } else if (manualEntitlement) {
              candidateSub = manualEntitlement;
            }
            const resolvedSub = resolveEffectiveSubscription(candidateSub);

            if (activeAuthUidRef.current === user.uid) {
              clearSubscriptionTimeoutRelease();
              const nextSubStatus: SubscriptionEntitlementStatus = resolvedSub.isPremium ? 'confirmed_vip' : 'confirmed_free';
              setSubscription(resolvedSub);
              subscriptionStatusRef.current = nextSubStatus;
              setSubscriptionStatus(nextSubStatus);
              subscriptionHydratedRef.current = true;
              setSubscriptionHydrated(true);
              safeSetLocalStorage(STORAGE_KEY_SUBSCRIPTION, JSON.stringify(resolvedSub));
              safeSetLocalStorage(getSubscriptionStorageKey(user.uid), JSON.stringify(resolvedSub));
              if (resolvedSub.isPremium) {
                markStudyBreakClosed();
                setShowHouseAdModal(false);
              }
            }

            // Intelligently merge streak states across devices using union of active days
            // CRITICAL ACCOUNT ISOLATION: Local streak MUST be read for this specific user, not from previous user's in-memory streak!
            const userLocalStreak = getInitialStreak(user.uid);
            const mergedStreak = mergeStreakStates(userLocalStreak, cloudData.streak, getTodayDateString(), user.email, user.uid);

            // Merge cloud Mistake Vault with any local cached/unsynced items & removal tombstones
            const userTombstones = mergeTombstones(
              readVaultTombstones(user.uid),
              cloudData.vaultTombstones || []
            );
            writeVaultTombstones(user.uid, userTombstones);
            const localVaultForUser = isSwitchingUser
              ? []
              : mergeVaultLists(
                  readLocalVaultCache(user.uid, { includeGuestFallback: true }),
                  savedWordsRef.current,
                  userTombstones
                );
            const cloudVaultForUser = Array.isArray(cloudData.savedWords)
              ? sanitizeVaultList(cloudData.savedWords)
              : [];
            const mergedVault = mergeVaultLists(localVaultForUser, cloudVaultForUser, userTombstones);
            const hasVaultDiff =
              computeVaultSignature(mergedVault) !== computeVaultSignature(cloudVaultForUser) ||
              Boolean(cloudData.vaultNeedsHealing);

            if (activeAuthUidRef.current === user.uid) {
              savedWordsRef.current = mergedVault;
              setSavedWords(mergedVault);
              vaultHydratedUidRef.current = user.uid;
              setVaultHydratedUid(user.uid);
              vaultDirtyRef.current = hasVaultDiff;
              writeLocalVaultCache(user.uid, mergedVault, {
                explicitEmpty: mergedVault.length === 0,
                clearLegacy: true,
              });
            }
            // Safely merge cloud challenge history with user local records without ever wiping
            const cloudHistory = Array.isArray(cloudData.dailyChallengeHistory) ? cloudData.dailyChallengeHistory : [];
            const mergedHistory = mergeDailyChallengeHistory(cloudHistory, user.uid);
            const todayStr = getTodayDateString();
            const todayAttempt = mergedHistory.find(a => a.date === todayStr);
            console.log(`[Sync] Daily Challenge synced: date=${todayStr}, completed=${!!todayAttempt}, score=${todayAttempt?.score ?? 0}`);

            // Monotonically merge Daily Target across local + cloud + verified today's solved floor
            // Never allows stale cloud 0 to overwrite local 20, and self-heals previously wiped progress!
            const mergedDailyTarget = reconcileUserDailyTarget(user.uid, cloudData.dailyTarget, mergedHistory);

            // Ingest all completed genuine challenge dates into streak history to ensure streak integrity
            for (const attempt of mergedHistory) {
              if (attempt?.date) {
                mergedStreak.history[attempt.date] = true;
              }
            }
            const recalc = calculateStreakFromHistory(mergedStreak.history, todayStr);
            mergedStreak.currentStreak = Math.max(mergedStreak.currentStreak, recalc.currentStreak);
            mergedStreak.longestStreak = Math.max(mergedStreak.longestStreak, recalc.longestStreak, mergedStreak.currentStreak);
            mergedStreak.totalDaysActive = recalc.totalDaysActive;
            if (recalc.lastActiveDate && (!mergedStreak.lastActiveDate || recalc.lastActiveDate > mergedStreak.lastActiveDate)) {
              mergedStreak.lastActiveDate = recalc.lastActiveDate;
            }

            // ACTIVE-UID GUARD: Verify that this UID is still the active authenticated user
            if (activeAuthUidRef.current !== user.uid) {
              console.log(`[Sync] Stale cloud streak merge ignored for inactive UID: ${user.uid}`);
              return;
            }

            setStreak(mergedStreak);
            saveStreakState(mergedStreak, user.uid);
            streakHydratedUidRef.current = user.uid;
            setStreakHydratedUid(user.uid);

            if (typeof window !== 'undefined') {
              window.dispatchEvent(new CustomEvent('daily-challenge-updated'));
              window.dispatchEvent(new CustomEvent('user-stats-updated'));
              window.dispatchEvent(
                new CustomEvent('daily-target-updated', {
                  detail: {
                    ...mergedDailyTarget,
                    __source: 'cloud',
                    __uid: user.uid,
                  },
                })
              );
            }

            // Asynchronously write clean repaired data back to Firestore only when cloud actually differs
            if (activeAuthUidRef.current === user.uid) {
              if (hasVaultDiff) {
                saveVaultToFirestore(user.uid, mergedVault, userTombstones, user, {
                  explicitVaultMutation: vaultExplicitMutationRef.current,
                })
                  .then(() => {
                    if (activeAuthUidRef.current === user.uid) {
                      vaultDirtyRef.current = false;
                    }
                  })
                  .catch(() => {
                    vaultDirtyRef.current = true;
                  });
              }

              const cloudHistoryCount = Object.keys(cloudData.streak?.history || {}).filter(
                (k) => Boolean(cloudData.streak?.history?.[k])
              ).length;
              const mergedHistoryCount = Object.keys(mergedStreak.history || {}).filter(
                (k) => Boolean(mergedStreak.history?.[k])
              ).length;
              const cloudMilestoneCount = Array.isArray(cloudData.streak?.claimedMilestones)
                ? cloudData.streak!.claimedMilestones!.length
                : 0;
              const mergedMilestoneCount = Array.isArray(mergedStreak.claimedMilestones)
                ? mergedStreak.claimedMilestones.length
                : 0;

              const needsProfileOrStreakSync =
                wasRepaired ||
                cloudP.targetExam !== resolvedTargetExam ||
                resolvedPlayer.rankPoints !== (cloudP.rankPoints ?? 0) ||
                resolvedPlayer.pyqScore !== (cloudP.pyqScore ?? 0) ||
                mergedStreak.currentStreak !== (cloudData.streak?.currentStreak ?? 0) ||
                mergedStreak.longestStreak !== (cloudData.streak?.longestStreak ?? 0) ||
                mergedStreak.lastActiveDate !== (cloudData.streak?.lastActiveDate ?? '') ||
                mergedHistoryCount !== cloudHistoryCount ||
                mergedMilestoneCount !== cloudMilestoneCount ||
                (!cloudData.subscription && resolvedSub.isPremium);

              if (needsProfileOrStreakSync) {
                saveUserDataToFirestore(
                  user.uid,
                  { 
                    player: resolvedPlayer, 
                    subscription: resolvedSub, 
                    streak: mergedStreak, 
                    savedWords: mergedVault,
                    dailyTarget: mergedDailyTarget,
                  },
                  user,
                  {
                    vaultHydrated: hasVaultDiff,
                    explicitVaultMutation: false,
                    tombstones: userTombstones,
                  }
                )
                  .then(() => {
                    if (activeAuthUidRef.current === user.uid) {
                      vaultDirtyRef.current = false;
                    }
                  })
                  .catch((err) => console.warn('Background sync notice:', err));
              }
              if (wasRepaired || cloudP.targetExam !== resolvedTargetExam) {
                syncUserToLeaderboard(resolvedPlayer, user.uid).catch((err) => console.warn('Leaderboard sync notice:', err));
              }
            }

            // Evaluate onboarding eligibility for returning cloud user (existing users bypass automatically)
            {
              const localOnb = getStoredOnboardingState(user.uid);
              const legacySeen =
                safeGetLocalStorage(LEGACY_ONBOARDING_SEEN_KEY) === 'true';
              const totals = getPersistentTotals(user.uid);
              const dailyMap = getDailyStatsMap(user.uid);
              const bypass = shouldBypassOnboarding({
                uid: user.uid,
                cloudProfileStatus: 'FOUND',
                cloudOnboarding: cloudData.onboarding,
                localOnboarding: localOnb,
                legacySeenFlag: legacySeen,
                player: resolvedPlayer,
                streak: mergedStreak,
                dailyTarget: mergedDailyTarget,
                savedWordsCount: mergedVault.length,
                dailyChallengeCount: mergedHistory.length,
                totalQuestionsSolved: totals.totalSolved,
                dailyStatsDaysCount: Object.keys(dailyMap).length,
                routePathname: typeof window !== 'undefined' ? window.location.pathname : '',
                routeHash: typeof window !== 'undefined' ? window.location.hash : '',
                routeSearch: typeof window !== 'undefined' ? window.location.search : '',
              });
              resumeOnboardingAfterProfileCloseRef.current = false;
              if (bypass) {
                setShowTourModal(false);
                if (cloudData.onboarding?.completed || cloudData.onboarding?.skipped) {
                  saveStoredOnboardingState(cloudData.onboarding, user.uid);
                } else if (typeof window !== 'undefined') {
                  try {
                    localStorage.setItem(LEGACY_ONBOARDING_SEEN_KEY, 'true');
                  } catch {}
                }
              } else {
                setOnboardingEntryPoint('first_launch');
                setShowTourModal(true);
              }
            }
          } else if (fetchResult.status === 'NOT_FOUND') {
            // CRITICAL SAFETY GUARD:
            // Positively confirmed that Firestore document does NOT exist (docSnap.exists() === false).
            // ONLY in this verified state is a first-time user profile created and written to Firestore!
            const isGenuineGuest = 
              !localPlayer.email && 
              typeof localPlayer.id === 'string' && 
              localPlayer.id.startsWith('guest_') && 
              (localPlayer.rankPoints ?? 0) < 300;

            let initialLP = isGenuineGuest ? Math.max(0, localPlayer.rankPoints || 0) : 0;
            let initialPYQScore = isGenuineGuest ? (localPlayer.pyqScore || 0) : 0;
            let initialMatches = isGenuineGuest ? (localPlayer.matchesPlayed || 0) : 0;
            let initialWins = isGenuineGuest ? (localPlayer.matchesWon || 0) : 0;
            let initialWinStreak = isGenuineGuest ? (localPlayer.winStreak || 0) : 0;

            const initialAccuracy = initialMatches > 0 ? Math.round((initialWins / initialMatches) * 100) : 0;
            const initialTier = getTierFromLP(initialLP);
            const initialTierTitle = getTierTitle(initialTier);
            const initialLevel = calculateAuthoritativeLevel(initialMatches);

            const resolvedTargetExam = resolveTargetExam(null, localPlayer.targetExam);
            if (typeof window !== 'undefined') {
              try {
                localStorage.setItem('vocabclash_user_chosen_target_exam', resolvedTargetExam);
              } catch {}
            }

            const resolvedNewName = resolvePlayerName({
              cloudName: null,
              localName: localPlayer.name,
              authDisplayName: effectiveAuthDisplayName,
              email: user.email,
            });

            const newPlayer: PlayerProfile = {
              ...INITIAL_PLAYER,
              id: user.uid,
              name: resolvedNewName || immediateName || INITIAL_PLAYER.name,
              avatar: localPlayer.avatar || immediateAvatar,
              country: localPlayer.country || 'India',
              countryCode: localPlayer.countryCode || 'IN',
              targetExam: resolvedTargetExam,
              photoURL: user.photoURL || undefined,
              email: user.email || undefined,
              rankPoints: initialLP,
              pyqScore: initialPYQScore,
              tier: initialTier,
              tierTitle: initialTierTitle,
              level: initialLevel,
              matchesPlayed: initialMatches,
              matchesWon: initialWins,
              winStreak: initialWinStreak,
              accuracyRate: initialAccuracy,
              bestCategory: localPlayer.bestCategory || 'synonyms',
              badges: localPlayer.badges || ['🏛️ SSC CGL Aspirant'],
              practiceFilters: localPlayer.practiceFilters || practiceFilters,
            };

            const existingGuestHistory = getDailyChallengeHistory(null);
            const userHistory = mergeDailyChallengeHistory(existingGuestHistory, user.uid);
            const freshUserStreak = getInitialStreak(user.uid);
            // ACTIVE-UID GUARD: Verify that this UID is still the active authenticated user
            if (activeAuthUidRef.current !== user.uid) {
              console.log(`[Sync] Stale not-found streak update ignored for inactive UID: ${user.uid}`);
              return;
            }

            setStreak(freshUserStreak);
            saveStreakState(freshUserStreak, user.uid);
            streakHydratedUidRef.current = user.uid;
            setStreakHydratedUid(user.uid);

            setPlayer(newPlayer);
            rankStore.handleAuthChange(user, newPlayer);
            try {
              localStorage.setItem(getPlayerStorageKey(user.uid), JSON.stringify(newPlayer));
            } catch {}

            // Update UID-scoped visual header cache for instant render on future reloads
            setHeaderCache(user.uid, {
              displayName: extractCleanUserName(newPlayer.name, newPlayer.email),
              avatar: newPlayer.avatar || '👨‍💼',
              photoURL: newPlayer.photoURL || null,
              level: newPlayer.level,
              rankPoints: newPlayer.rankPoints,
              tierTitle: newPlayer.tierTitle,
              email: newPlayer.email,
            });
            setIsProfileReady(true);

            clearSubscriptionTimeoutRelease();
            const manualEntitlement = resolveManualEntitlement(user.uid, user.email);
            if (manualEntitlement) {
              setSubscription(manualEntitlement);
              subscriptionStatusRef.current = manualEntitlement.isPremium ? 'confirmed_vip' : 'confirmed_free';
              setSubscriptionStatus(subscriptionStatusRef.current);
            } else {
              setSubscription(INITIAL_SUBSCRIPTION);
              subscriptionStatusRef.current = 'confirmed_free';
              setSubscriptionStatus('confirmed_free');
            }
            subscriptionHydratedRef.current = true;
            setSubscriptionHydrated(true);

            const initialUserVault = mergeVaultLists(
              isSwitchingUser ? [] : readLocalVaultCache(user.uid, { includeGuestFallback: isGenuineGuest }),
              isSwitchingUser ? [] : savedWordsRef.current,
              readVaultTombstones(user.uid)
            );
            if (activeAuthUidRef.current === user.uid) {
              savedWordsRef.current = initialUserVault;
              setSavedWords(initialUserVault);
              vaultHydratedUidRef.current = user.uid;
              setVaultHydratedUid(user.uid);
              writeLocalVaultCache(user.uid, initialUserVault, {
                explicitEmpty: initialUserVault.length === 0,
                clearLegacy: true,
              });
            }

            if (activeAuthUidRef.current === user.uid) {
              const userTombstones = readVaultTombstones(user.uid);
              const initialDailyTarget = reconcileUserDailyTarget(user.uid, null, userHistory);
              saveUserDataToFirestore(
                user.uid,
                { 
                  player: newPlayer, 
                  ...(manualEntitlement ? { subscription: manualEntitlement } : {}),
                  streak: freshUserStreak, 
                  savedWords: initialUserVault, 
                  dailyTarget: initialDailyTarget,
                },
                user,
                { vaultHydrated: true, tombstones: userTombstones }
              ).catch((err) => console.warn('Initial save notice:', err));
              if (userHistory.length > 0) {
                backfillDailyChallengesToCanonicalFirestore(user.uid, userHistory).catch(() => {});
              }
              syncUserToLeaderboard(newPlayer, user.uid).catch((err) => console.warn('Leaderboard sync notice:', err));
            }

            // Carry over guest onboarding preferences for brand-new accounts, or show first-time onboarding
            {
              const guestOnb = getStoredOnboardingState(null);
              const transfer = resolveOnboardingTransferForAuth({
                cloudProfileStatus: 'NOT_FOUND',
                guestOnboarding: guestOnb,
              });
              resumeOnboardingAfterProfileCloseRef.current = false;

              if (transfer.shouldApplyGuestPreferences && transfer.resolvedOnboarding) {
                const carried = transfer.resolvedOnboarding;
                const resolvedExamPrefs = resolveOnboardingExamPreferences(carried.selectedExams);
                const carriedNormalized = normalizeSubExamSelection(
                  resolvedExamPrefs.practiceFilterExam,
                  deriveSubExamsFromExamType(resolvedExamPrefs.practiceFilterExam)
                );
                const carriedFilters = {
                  category: (newPlayer.practiceFilters?.category || 'mixed') as QuestionCategory | 'mixed',
                  exam: carriedNormalized.canonicalExam,
                  subExams: carriedNormalized.subExams,
                };
                const updatedNewPlayer: PlayerProfile = {
                  ...newPlayer,
                  targetExam: resolvedExamPrefs.targetExam,
                  preferredExams: resolvedExamPrefs.selectedExams,
                  practiceFilters: carriedFilters,
                };
                setPlayer(updatedNewPlayer);
                setSelectedExam(resolvedExamPrefs.practiceFilterExam);
                setPracticeFilters(carriedFilters);
                saveStoredPyqFilterPreferences(carriedFilters);
                saveStoredOnboardingState(carried, user.uid);
                saveDailyTargetConfig({ targetQuestions: carried.dailyGoal }, user.uid);
                if (typeof window !== 'undefined') {
                  try {
                    localStorage.setItem('vocabclash_user_chosen_target_exam', resolvedExamPrefs.targetExam);
                    localStorage.setItem('vocabclash_pyq_filter_pref', JSON.stringify(carriedFilters));
                    localStorage.setItem(getPlayerStorageKey(user.uid), JSON.stringify(updatedNewPlayer));
                  } catch {}
                }
                saveOnboardingPreferencesToFirestore(user.uid, {
                  targetExam: resolvedExamPrefs.targetExam,
                  preferredExams: resolvedExamPrefs.selectedExams,
                  practiceFilters: carriedFilters,
                  onboarding: carried,
                }).catch(() => {});
                setShowTourModal(false);
              } else {
                const localOnb = getStoredOnboardingState(user.uid);
                const legacySeen =
                  safeGetLocalStorage(LEGACY_ONBOARDING_SEEN_KEY) === 'true';
                const totals = getPersistentTotals(user.uid);
                const dailyMap = getDailyStatsMap(user.uid);
                const bypass = shouldBypassOnboarding({
                  uid: user.uid,
                  cloudProfileStatus: 'NOT_FOUND',
                  cloudOnboarding: null,
                  localOnboarding: localOnb,
                  legacySeenFlag: legacySeen,
                  player: newPlayer,
                  streak: freshUserStreak,
                  dailyTarget: getDailyTargetState(user.uid),
                  savedWordsCount: initialUserVault.length,
                  dailyChallengeCount: userHistory.length,
                  totalQuestionsSolved: totals.totalSolved,
                  dailyStatsDaysCount: Object.keys(dailyMap).length,
                  routePathname: typeof window !== 'undefined' ? window.location.pathname : '',
                  routeHash: typeof window !== 'undefined' ? window.location.hash : '',
                  routeSearch: typeof window !== 'undefined' ? window.location.search : '',
                });
                if (!bypass) {
                  setOnboardingEntryPoint('first_launch');
                  setShowTourModal(true);
                } else {
                  setShowTourModal(false);
                }
              }
            }
          } else {
            // fetchResult.status === 'ERROR_OR_TIMEOUT'
            // Timeout, network failure, or Firestore error.
            // CRITICAL SAFETY RULE: NEVER overwrite cloud data or downgrade VIP entitlement!
            console.warn(`[Sync] Cloud profile fetch timed out or failed for ${user.uid} (${fetchResult.status}). Preserving authenticated UI state without cloud overwrite.`);
            
            const timeoutResolution = resolveSubscriptionOnCloudTimeout({
              uid: user.uid,
              email: user.email,
              cloudBackupSubscription: cloudData?.subscription || null,
              cachedUserSubscriptionRaw: safeGetLocalStorage(getSubscriptionStorageKey(user.uid)) || (!isSwitchingUser ? safeGetLocalStorage(STORAGE_KEY_SUBSCRIPTION) : null),
              inMemorySubscription: subscriptionRef.current,
              isSwitchingUser,
            });
            if (timeoutResolution.status === 'confirmed_vip' && timeoutResolution.subscription) {
              clearSubscriptionTimeoutRelease();
              setSubscription(timeoutResolution.subscription);
              subscriptionStatusRef.current = 'confirmed_vip';
              setSubscriptionStatus('confirmed_vip');
              subscriptionHydratedRef.current = true;
              setSubscriptionHydrated(true);
              safeSetLocalStorage(STORAGE_KEY_SUBSCRIPTION, JSON.stringify(timeoutResolution.subscription));
              safeSetLocalStorage(getSubscriptionStorageKey(user.uid), JSON.stringify(timeoutResolution.subscription));
              markStudyBreakClosed();
              setShowHouseAdModal(false);
            } else {
              subscriptionStatusRef.current = 'unknown';
              setSubscriptionStatus('unknown');
              // Do not immediately confirm free; allow a bounded grace window before releasing ads/UI
              scheduleBoundedSubscriptionHydrationRelease(user.uid);
            }

            // Preserve any cached local/backup vault items during transient network timeout
            const fallbackTombstones = readVaultTombstones(user.uid);
            const fallbackVault = mergeVaultLists(
              mergeVaultLists(
                isSwitchingUser ? [] : readLocalVaultCache(user.uid, { includeGuestFallback: true }),
                isSwitchingUser ? [] : savedWordsRef.current,
                fallbackTombstones
              ),
              Array.isArray(cloudData?.savedWords) ? cloudData.savedWords : [],
              fallbackTombstones
            );
            if (fallbackVault.length > 0 && activeAuthUidRef.current === user.uid) {
              savedWordsRef.current = fallbackVault;
              setSavedWords(fallbackVault);
              vaultDirtyRef.current = true;
              writeLocalVaultCache(user.uid, fallbackVault);
            }

            // If user had local player cache with positive progress, keep it active
            if (localPlayer && typeof localPlayer.rankPoints === 'number' && localPlayer.rankPoints > 0) {
              setPlayer(prev => {
                const resolvedMatchesPlayed = localPlayer.matchesPlayed ?? prev.matchesPlayed ?? 0;
                return {
                  ...prev,
                  ...localPlayer,
                  id: user.uid,
                  name: (prev.name && prev.name !== INITIAL_PLAYER.name) ? prev.name : localPlayer.name,
                  photoURL: user.photoURL || localPlayer.photoURL || prev.photoURL,
                  email: user.email || prev.email,
                  level: calculateAuthoritativeLevel(resolvedMatchesPlayed),
                };
              });
            }
            // If user had an existing UID-scoped local streak cache explicitly stored, mark ownership as user.uid
            const hadExplicitLocalStreak = Boolean(safeGetLocalStorage(getStreakStorageKey(user.uid)));
            if (hadExplicitLocalStreak && activeAuthUidRef.current === user.uid) {
              streakHydratedUidRef.current = user.uid;
              setStreakHydratedUid(user.uid);
            }
            // Schedule an automatic recovery fetch so vault & subscription recover cleanly as soon as network responds
            setTimeout(() => {
              const needsVaultRecovery = vaultHydratedUidRef.current !== user.uid;
              const needsSubRecovery = subscriptionStatusRef.current === 'unknown';
              if (activeAuthUidRef.current !== user.uid || (!needsVaultRecovery && !needsSubRecovery)) return;
              fetchUserDataWithStatus(user.uid, 8000)
                .then((retryRes) => {
                  if (activeAuthUidRef.current !== user.uid) return;
                  if (retryRes.status === 'FOUND' && retryRes.data) {
                    const retryManual = resolveManualEntitlement(user.uid, user.email);
                    let retryCandidate: UserSubscription | null = null;
                    if (retryRes.data.subscription) {
                      retryCandidate = retryRes.data.subscription;
                      if (retryManual?.isPremium && (!retryRes.data.subscription.isPremium || (retryRes.data.subscription.expiresAt && retryRes.data.subscription.expiresAt < Date.now()))) {
                        retryCandidate = retryManual;
                      }
                    } else if (retryManual) {
                      retryCandidate = retryManual;
                    }
                    const retryResolvedSub = resolveEffectiveSubscription(retryCandidate);
                    if (retryResolvedSub.isPremium || subscriptionStatusRef.current !== 'confirmed_vip') {
                      clearSubscriptionTimeoutRelease();
                      const nextStatus: SubscriptionEntitlementStatus = retryResolvedSub.isPremium ? 'confirmed_vip' : 'confirmed_free';
                      setSubscription(retryResolvedSub);
                      subscriptionStatusRef.current = nextStatus;
                      setSubscriptionStatus(nextStatus);
                      subscriptionHydratedRef.current = true;
                      setSubscriptionHydrated(true);
                      safeSetLocalStorage(STORAGE_KEY_SUBSCRIPTION, JSON.stringify(retryResolvedSub));
                      safeSetLocalStorage(getSubscriptionStorageKey(user.uid), JSON.stringify(retryResolvedSub));
                      if (retryResolvedSub.isPremium) {
                        markStudyBreakClosed();
                        setShowHouseAdModal(false);
                      }
                    }

                    const retryTombstones = mergeTombstones(
                      readVaultTombstones(user.uid),
                      retryRes.data.vaultTombstones || []
                    );
                    writeVaultTombstones(user.uid, retryTombstones);
                    const localCur = mergeVaultLists(
                      readLocalVaultCache(user.uid, { includeGuestFallback: true }),
                      savedWordsRef.current,
                      retryTombstones
                    );
                    const cloudCur = Array.isArray(retryRes.data.savedWords) ? retryRes.data.savedWords : [];
                    const reconciled = mergeVaultLists(localCur, cloudCur, retryTombstones);
                    vaultHydratedUidRef.current = user.uid;
                    setVaultHydratedUid(user.uid);
                    savedWordsRef.current = reconciled;
                    setSavedWords(reconciled);
                    writeLocalVaultCache(user.uid, reconciled, {
                      explicitEmpty: reconciled.length === 0,
                      clearLegacy: true,
                    });
                    if (
                      computeVaultSignature(reconciled) !== computeVaultSignature(cloudCur) ||
                      retryRes.data.vaultNeedsHealing
                    ) {
                      saveVaultToFirestore(user.uid, reconciled, retryTombstones, user, {
                        explicitVaultMutation: vaultExplicitMutationRef.current,
                      })
                        .then(() => {
                          vaultDirtyRef.current = false;
                        })
                        .catch(() => {
                          vaultDirtyRef.current = true;
                        });
                    }
                    if (retryRes.data.dailyTarget || retryRes.data.dailyChallengeHistory) {
                      const retryHistory = Array.isArray(retryRes.data.dailyChallengeHistory)
                        ? mergeDailyChallengeHistory(retryRes.data.dailyChallengeHistory, user.uid)
                        : null;
                      reconcileUserDailyTarget(user.uid, retryRes.data.dailyTarget, retryHistory);
                    }
                  } else if (retryRes.status === 'NOT_FOUND' && subscriptionStatusRef.current !== 'confirmed_vip') {
                    clearSubscriptionTimeoutRelease();
                    const retryManual = resolveManualEntitlement(user.uid, user.email);
                    const nextSub = retryManual || { ...INITIAL_SUBSCRIPTION };
                    const nextStatus: SubscriptionEntitlementStatus = nextSub.isPremium ? 'confirmed_vip' : 'confirmed_free';
                    setSubscription(nextSub);
                    subscriptionStatusRef.current = nextStatus;
                    setSubscriptionStatus(nextStatus);
                    subscriptionHydratedRef.current = true;
                    setSubscriptionHydrated(true);
                  }
                })
                .catch(() => {})
                .finally(() => {
                  if (activeAuthUidRef.current === user.uid && subscriptionStatusRef.current === 'unknown') {
                    clearSubscriptionTimeoutRelease();
                    subscriptionHydratedRef.current = true;
                    setSubscriptionHydrated(true);
                  }
                });
            }, 4000);
          }
        } catch (error) {
          if (activeAuthUidRef.current === user.uid) {
            console.warn('Session cloud data fetch failed, keeping local state safe:', error);
            if (subscriptionStatusRef.current === 'unknown' && !subscriptionRef.current.isPremium) {
              scheduleBoundedSubscriptionHydrationRelease(user.uid);
            }
          }
        } finally {
          if (activeAuthUidRef.current === user.uid) {
            setIsAuthResolving(false);
            setIsSyncing(false);
            setSessionLoaded(true);
            setIsProfileReady(true);
            if (subscriptionStatusRef.current !== 'unknown' || subscriptionRef.current.isPremium) {
              clearSubscriptionTimeoutRelease();
              subscriptionHydratedRef.current = true;
              setSubscriptionHydrated(true);
            }
          }
        }
      } else {
        // If transitioning from a logged-in user to null (e.g. sign out occurred or token revoked)
        clearSubscriptionTimeoutRelease();
        syncAnalyticsUserTypeFromAuth(null);
        top100ProgressService.handleSignOut();
        activeAuthUidRef.current = null;
        reconciledGooglePlayUidRef.current = null;
        isReconcilingPlayBillingRef.current = false;
        setStreakHydratedUid(null);
        streakHydratedUidRef.current = null;
        setVaultHydratedUid(null);
        vaultHydratedUidRef.current = null;
        vaultExplicitMutationRef.current = false;
        vaultDirtyRef.current = false;
        const signingOutUid = previousUserUidRef.current || safeGetLocalStorage('vocabclash_last_active_user_uid');
        if (signingOutUid) {
          clearUserDataOnSignOut(signingOutUid);
        }
        safeRemoveLocalStorage('vocabclash_last_active_user_uid');
        setPlayer({ ...INITIAL_PLAYER });
        setSubscription({ ...INITIAL_SUBSCRIPTION });
        subscriptionStatusRef.current = 'confirmed_free';
        setSubscriptionStatus('confirmed_free');
        subscriptionHydratedRef.current = true;
        setSubscriptionHydrated(true);
        savedWordsRef.current = [];
        setSavedWords([]);
        setStreak(getInitialStreak('guest'));
        setActiveStreakUser(null);
        setDailyTargetAuthUid(null);
        setUserStatsAuthUid(null);
        if (typeof window !== 'undefined') {
          const guestTarget = getDailyTargetState(null);
          window.dispatchEvent(
            new CustomEvent('daily-target-updated', {
              detail: {
                ...guestTarget,
                __source: 'reset',
                __uid: 'guest',
              },
            })
          );
        }
        rankStore.handleLogout(signingOutUid);
        previousUserUidRef.current = null;
        setCurrentUser(null);
        questionReviewScheduler.setAuthUser(null);
        setIsAuthResolving(false);
        setIsSyncing(false);
        setSessionLoaded(true);
        setIsProfileReady(true);

        // Evaluate guest first-launch onboarding strictly after auth resolves (never flashes for signed-in users)
        {
          const guestOnb = getStoredOnboardingState(null);
          const legacySeen = safeGetLocalStorage(LEGACY_ONBOARDING_SEEN_KEY) === 'true';
          const guestStreak = getInitialStreak('guest');
          const guestTarget = getDailyTargetState(null);
          const guestTotals = getPersistentTotals(null);
          const guestDailyMap = getDailyStatsMap(null);
          const guestVault = readLocalVaultCache(null);
          const guestChallengeHistory = getDailyChallengeHistory(null);
          let guestPlayer: Partial<PlayerProfile> = INITIAL_PLAYER;
          if (typeof window !== 'undefined') {
            try {
              const rawGuest = localStorage.getItem(getPlayerStorageKey(null));
              if (rawGuest) guestPlayer = JSON.parse(rawGuest);
            } catch {}
          }

          const bypass = shouldBypassOnboarding({
            uid: null,
            cloudProfileStatus: 'GUEST',
            cloudOnboarding: null,
            localOnboarding: guestOnb,
            legacySeenFlag: legacySeen,
            player: guestPlayer,
            streak: guestStreak,
            dailyTarget: guestTarget,
            savedWordsCount: guestVault.length,
            dailyChallengeCount: guestChallengeHistory.length,
            totalQuestionsSolved: guestTotals.totalSolved,
            dailyStatsDaysCount: Object.keys(guestDailyMap).length,
            routePathname: typeof window !== 'undefined' ? window.location.pathname : '',
            routeHash: typeof window !== 'undefined' ? window.location.hash : '',
            routeSearch: typeof window !== 'undefined' ? window.location.search : '',
          });

          if (!bypass && !signingOutUid) {
            setOnboardingEntryPoint('first_launch');
            setShowTourModal(true);
          } else if (bypass && !resumeOnboardingAfterProfileCloseRef.current) {
            setShowTourModal(false);
          }
        }
      }
    });

    return () => unsubscribe();
  }, []);

  // Synchronize player state into global rank store on initial mount
  useEffect(() => {
    rankStore.updatePlayer(player);
  }, []);

  // Save to user-scoped localStorage on change
  useEffect(() => {
    try {
      if (currentUser?.uid && !currentUser.isAnonymous) {
        // Authenticated user: ONLY persist if player belongs to this user and is not the default guest placeholder
        if (player.id === currentUser.uid && player.name && player.name !== 'Govt Aspirant') {
          const key = getPlayerStorageKey(currentUser.uid);
          localStorage.setItem(key, JSON.stringify(player));
          setHeaderCache(currentUser.uid, {
            displayName: extractCleanUserName(player.name, player.email),
            avatar: player.avatar || '👨‍💼',
            photoURL: player.photoURL || null,
            level: player.level || 1,
            rankPoints: player.rankPoints || 0,
            tierTitle: player.tierTitle,
            email: player.email || currentUser.email || undefined,
          });
        }
      } else {
        // Guest user: persist only into guest key
        const guestKey = getPlayerStorageKey(null);
        localStorage.setItem(guestKey, JSON.stringify(player));
      }
    } catch {}
  }, [player, currentUser]);

  // Persist vault to localStorage ONLY once hydration ownership is established (or in confirmed guest mode)
  useEffect(() => {
    savedWordsRef.current = savedWords;
    if (currentUser?.uid) {
      if (vaultHydratedUidRef.current === currentUser.uid) {
        writeLocalVaultCache(currentUser.uid, savedWords, {
          explicitEmpty: vaultExplicitMutationRef.current && savedWords.length === 0,
          clearLegacy: true,
        });
      }
    } else if (!isAuthResolving) {
      writeLocalVaultCache(null, savedWords, {
        explicitEmpty: vaultExplicitMutationRef.current && savedWords.length === 0,
      });
    }
  }, [savedWords, currentUser, vaultHydratedUid, isAuthResolving]);

  useEffect(() => {
    if (subscriptionStatus === 'unknown' && !subscription.isPremium) {
      return;
    }
    const key = getSubscriptionStorageKey(currentUser?.uid);
    safeSetLocalStorage(key, JSON.stringify(subscription));
    if (currentUser?.uid) {
      safeRemoveLocalStorage(STORAGE_KEY_SUBSCRIPTION);
    }
  }, [subscription, subscriptionStatus, currentUser]);

  // Save to user-scoped localStorage on streak change (Strictly guarded by streak hydration ownership)
  useEffect(() => {
    if (currentUser?.uid) {
      if (streakHydratedUidRef.current === currentUser.uid) {
        saveStreakState(streak, currentUser.uid);
      }
    } else {
      // Guest mode persists into guest streak key
      saveStreakState(streak, null);
    }
  }, [streak, currentUser, streakHydratedUid]);

  // Sync to Firestore when state changes if user is logged in & session is fully loaded
  useEffect(() => {
    if (currentUser && sessionLoaded && !isSyncing && activeAuthUidRef.current === currentUser.uid && streakHydratedUidRef.current === currentUser.uid) {
      const timer = setTimeout(() => {
        // ACTIVE-UID & OWNERSHIP GUARD: Never write stale or unhydrated streak/vault to Firestore
        if (activeAuthUidRef.current !== currentUser.uid || streakHydratedUidRef.current !== currentUser.uid) {
          return;
        }
        // Vault has its own locally durable, batched mutation pipeline.
        saveUserDataToFirestore(
          currentUser.uid,
          { 
            player, 
            subscription: (subscriptionStatusRef.current === 'unknown' && !subscription.isPremium) ? undefined : subscription, 
            streak, 
            dailyTarget: getDailyTargetState(currentUser.uid),
          },
          currentUser,
          {
            vaultHydrated: false,
          }
        ).catch(() => {});
      }, 1000);
      return () => clearTimeout(timer);
    }
  }, [player, subscription, streak, savedWords, currentUser, sessionLoaded, isSyncing, streakHydratedUid, vaultHydratedUid]);

  // Dedicated Firestore sync for Daily Target updates (debounced on each question, immediate on goal/claim/config/hide)
  useEffect(() => {
    const activeUid = currentUser?.uid;
    if (!activeUid || activeUid === 'default_user' || !sessionLoaded) return;

    const onDailyTargetUpdated = (e: Event) => {
      const detail = (e as CustomEvent<DailyTargetUpdatedEventDetail>).detail;
      if (!detail || detail.__source !== 'local') return;
      if (activeAuthUidRef.current !== activeUid) return;
      if (detail.__uid && detail.__uid !== activeUid && detail.__uid !== 'guest') return;

      const cleanState: DailyTargetState = {
        date: detail.date,
        targetQuestions: detail.targetQuestions,
        questionsSolvedToday: detail.questionsSolvedToday,
        isRewardClaimed: detail.isRewardClaimed,
        lastUpdated: detail.lastUpdated,
        ...(typeof detail.configUpdatedAt === 'number' ? { configUpdatedAt: detail.configUpdatedAt } : {}),
      };

      dailyTargetPendingSyncRef.current = { uid: activeUid, state: cleanState };

      if (detail.__immediateSync) {
        flushDailyTargetToCloud(activeUid, cleanState).catch(() => {});
        return;
      }

      if (dailyTargetSyncTimerRef.current) {
        clearTimeout(dailyTargetSyncTimerRef.current);
      }
      dailyTargetSyncTimerRef.current = setTimeout(() => {
        dailyTargetSyncTimerRef.current = null;
        if (activeAuthUidRef.current === activeUid) {
          flushDailyTargetToCloud(activeUid, dailyTargetPendingSyncRef.current?.state || cleanState).catch(() => {});
        }
      }, 1200);
    };

    const flushPendingOnHide = () => {
      const pending = dailyTargetPendingSyncRef.current;
      if (pending && pending.uid === activeUid && activeAuthUidRef.current === activeUid) {
        flushDailyTargetToCloud(activeUid, pending.state).catch(() => {});
      }
    };

    const onVisibilityChange = () => {
      if (document.visibilityState === 'hidden') {
        flushPendingOnHide();
      }
    };

    window.addEventListener('daily-target-updated', onDailyTargetUpdated);
    document.addEventListener('visibilitychange', onVisibilityChange);
    window.addEventListener('pagehide', flushPendingOnHide);

    return () => {
      window.removeEventListener('daily-target-updated', onDailyTargetUpdated);
      document.removeEventListener('visibilitychange', onVisibilityChange);
      window.removeEventListener('pagehide', flushPendingOnHide);
      if (dailyTargetSyncTimerRef.current) {
        clearTimeout(dailyTargetSyncTimerRef.current);
        dailyTargetSyncTimerRef.current = null;
      }
      const pending = dailyTargetPendingSyncRef.current;
      if (pending && pending.uid === activeUid && activeAuthUidRef.current === activeUid) {
        flushDailyTargetToCloud(activeUid, pending.state).catch(() => {});
      }
    };
  }, [currentUser?.uid, sessionLoaded, flushDailyTargetToCloud]);

  // Real-time listener for instant cross-device sync (paused automatically when backgrounded)
  useEffect(() => {
    if (!currentUser || !sessionLoaded || currentUser.uid === 'default_user') return;
    const listenerUid = currentUser.uid;
    let activeUnsubscribe: (() => void) | null = null;
    let disposed = false;

    const handleCloudSnapshot = (cloudData: UserCloudData) => {
      // ACTIVE-UID GUARD: Ignore snapshot if listenerUid is no longer the active authenticated UID
      if (!listenerUid || activeAuthUidRef.current !== listenerUid || currentUser.uid !== listenerUid) {
        console.warn('[Sync] Ignored stale real-time cloud data for:', listenerUid);
        return;
      }
      lastCloudSnapshotAtRef.current = { uid: listenerUid, at: Date.now() };
      if (cloudData.subscription && activeAuthUidRef.current === listenerUid && currentUser.uid === listenerUid) {
        clearSubscriptionTimeoutRelease();
        const manualEntitlement = resolveManualEntitlement(listenerUid, currentUser.email);
        let candidateSub = cloudData.subscription;
        if (manualEntitlement?.isPremium && (!cloudData.subscription.isPremium || (cloudData.subscription.expiresAt && cloudData.subscription.expiresAt < Date.now()))) {
          candidateSub = manualEntitlement;
        }
        const cloudSub = resolveEffectiveSubscription(candidateSub);
        const nextStatus: SubscriptionEntitlementStatus = cloudSub.isPremium ? 'confirmed_vip' : 'confirmed_free';
        if (stableStringify(subscriptionRef.current) !== stableStringify(cloudSub)) {
          setSubscription(cloudSub);
          safeSetLocalStorage(STORAGE_KEY_SUBSCRIPTION, JSON.stringify(cloudSub));
          safeSetLocalStorage(getSubscriptionStorageKey(listenerUid), JSON.stringify(cloudSub));
        }
        if (subscriptionStatusRef.current !== nextStatus) {
          subscriptionStatusRef.current = nextStatus;
          setSubscriptionStatus(nextStatus);
        }
        if (!subscriptionHydratedRef.current) {
          subscriptionHydratedRef.current = true;
          setSubscriptionHydrated(true);
        }
        if (cloudSub.isPremium) {
          markStudyBreakClosed();
          setShowHouseAdModal(false);
        }
      }
      if (Array.isArray(cloudData.savedWords) && activeAuthUidRef.current === listenerUid) {
        const tombstones = mergeTombstones(
          readVaultTombstones(listenerUid),
          cloudData.vaultTombstones || []
        );
        writeVaultTombstones(listenerUid, tombstones);
        const baseLocal = vaultHydratedUidRef.current === listenerUid
          ? savedWordsRef.current
          : readLocalVaultCache(listenerUid);
        const mergedVault = mergeVaultLists(baseLocal, cloudData.savedWords, tombstones);
        if (vaultHydratedUidRef.current !== listenerUid) {
          vaultHydratedUidRef.current = listenerUid;
          setVaultHydratedUid(listenerUid);
        }
        const changed = computeVaultSignature(mergedVault) !== computeVaultSignature(savedWordsRef.current);
        if (changed) {
          savedWordsRef.current = mergedVault;
          setSavedWords(mergedVault);
          writeLocalVaultCache(listenerUid, mergedVault, {
            explicitEmpty: mergedVault.length === 0,
            clearLegacy: true,
          });
        }
        const mergedCompactedSig = computeVaultSignature(compactVaultForCloud(mergedVault));
        const cloudCompactedSig = computeVaultSignature(compactVaultForCloud(cloudData.savedWords));
        if (
          (vaultDirtyRef.current || cloudData.vaultNeedsHealing === true) &&
          shouldTriggerVaultAutoHeal({
            uid: listenerUid,
            mergedSig: mergedCompactedSig,
            cloudCompactedSig,
            vaultNeedsHealing: cloudData.vaultNeedsHealing,
            inFlight: vaultHealInFlightRef.current,
            lastAttempt: lastVaultHealAttemptRef.current,
          })
        ) {
          vaultHealInFlightRef.current = true;
          lastVaultHealAttemptRef.current = {
            uid: listenerUid,
            sig: mergedCompactedSig,
            at: Date.now(),
          };
          saveVaultToFirestore(listenerUid, mergedVault, tombstones, currentUser, {
            explicitVaultMutation: vaultExplicitMutationRef.current,
          })
            .then(() => {
              if (activeAuthUidRef.current === listenerUid) {
                vaultDirtyRef.current = false;
              }
            })
            .catch(() => {
              vaultDirtyRef.current = true;
            })
            .finally(() => {
              vaultHealInFlightRef.current = false;
            });
        }
      }
      let mergedRtHistory: DailyChallengeAttempt[] | null = null;
      if (cloudData.dailyChallengeHistory && Array.isArray(cloudData.dailyChallengeHistory)) {
        const clean = sanitizeDailyChallengeHistory(cloudData.dailyChallengeHistory, currentUser.uid, currentUser.email);
        mergedRtHistory = mergeDailyChallengeHistory(clean, currentUser.uid);
        window.dispatchEvent(new CustomEvent('daily-challenge-updated'));
      }
      if (cloudData.streak || (mergedRtHistory && mergedRtHistory.length > 0)) {
        setStreak(prev => {
          if (activeAuthUidRef.current !== listenerUid) return prev;
          // MERGE ONLY BELONGING DATA:
          // If in-memory streak is not yet hydrated for listenerUid, load B's local cache directly rather than merging B's cloud data with Account A's state.
          const baseStreak = (streakHydratedUidRef.current === listenerUid)
            ? prev
            : getInitialStreak(listenerUid);
          const todayStr = getTodayDateString();
          const merged = mergeStreakStates(baseStreak, cloudData.streak, todayStr, currentUser.email, listenerUid);
          if (mergedRtHistory && mergedRtHistory.length > 0) {
            for (const attempt of mergedRtHistory) {
              if (attempt?.date) merged.history[attempt.date] = true;
            }
            const recalc = calculateStreakFromHistory(merged.history, todayStr);
            merged.currentStreak = Math.max(merged.currentStreak, recalc.currentStreak);
            merged.longestStreak = Math.max(merged.longestStreak, recalc.longestStreak, merged.currentStreak);
            merged.totalDaysActive = recalc.totalDaysActive;
            if (recalc.lastActiveDate && (!merged.lastActiveDate || recalc.lastActiveDate > merged.lastActiveDate)) {
              merged.lastActiveDate = recalc.lastActiveDate;
            }
          }
          if (activeAuthUidRef.current === listenerUid && streakHydratedUidRef.current !== listenerUid) {
            streakHydratedUidRef.current = listenerUid;
            setStreakHydratedUid(listenerUid);
          }
          if (stableStringify(merged) === stableStringify(prev)) {
            return prev;
          }
          if (activeAuthUidRef.current === listenerUid) {
            saveStreakState(merged, listenerUid);
          }
          return merged;
        });
      }
      if (cloudData.dailyTarget || mergedRtHistory) {
        reconcileUserDailyTarget(listenerUid, cloudData.dailyTarget, mergedRtHistory);
      }
      if (cloudData.player) {
        const currentPlayer = playerRef.current;
        const cloudLp = cloudData.player.rankPoints ?? 0;
        const localLp = currentPlayer.rankPoints ?? 0;
        const cloudPlayed = cloudData.player.matchesPlayed ?? 0;
        const localPlayed = currentPlayer.matchesPlayed ?? 0;

        if (cloudLp !== localLp || cloudPlayed > localPlayed) {
          console.log(`[Sync] Cloud LP: ${cloudLp}, Local LP: ${localLp}`);
          const reconciledLP = Math.max(localLp, cloudLp);
          const reconciledPlayed = Math.max(localPlayed, cloudPlayed);
          const reconciledWon = Math.max(currentPlayer.matchesWon || 0, cloudData.player.matchesWon || 0);
          const newTier = getTierFromLP(reconciledLP);
          const newTierTitle = getTierTitle(newTier);

          const updated: PlayerProfile = {
            ...currentPlayer,
            rankPoints: reconciledLP,
            matchesPlayed: reconciledPlayed,
            matchesWon: reconciledWon,
            level: calculateAuthoritativeLevel(reconciledPlayed),
            tier: newTier,
            tierTitle: newTierTitle,
          };

          try {
            localStorage.setItem(getPlayerStorageKey(currentUser.uid), JSON.stringify(updated));
          } catch {}

          setHeaderCache(currentUser.uid, {
            displayName: extractCleanUserName(updated.name, updated.email),
            avatar: updated.avatar || '👨‍💼',
            photoURL: updated.photoURL || null,
            level: updated.level,
            rankPoints: updated.rankPoints,
            tierTitle: updated.tierTitle,
            email: updated.email,
          });

          setPlayer(updated);
          rankStore.updatePlayer(updated);
          console.log(`[Sync] Reconciled LP -> ${reconciledLP}`);
        }
      }
    };

    const attachCloudListener = () => {
      if (disposed || activeUnsubscribe || isAppBackgrounded()) return;
      if (!listenerUid || activeAuthUidRef.current !== listenerUid) return;
      activeUnsubscribe = subscribeToUserCloudData(listenerUid, handleCloudSnapshot);
    };

    const detachCloudListener = () => {
      if (activeUnsubscribe) {
        try {
          activeUnsubscribe();
        } catch {}
        activeUnsubscribe = null;
      }
    };

    attachCloudListener();
    const unsubLifecycle = subscribeAppLifecycle(({ isForeground }) => {
      if (isForeground) {
        attachCloudListener();
      } else {
        detachCloudListener();
      }
    });

    return () => {
      disposed = true;
      unsubLifecycle();
      detachCloudListener();
    };
  }, [currentUser?.uid, sessionLoaded]);

  // Cross-device App Resume & Network Reconnection Reconciliation
  useEffect(() => {
    if (!currentUser || currentUser.uid === 'default_user') return;

    const performReconcile = async (force: boolean = false) => {
      const uid = currentUser.uid;
      const now = Date.now();
      const lastReconcileAt = lastResumeReconcileAtRef.current?.uid === uid ? lastResumeReconcileAtRef.current.at : 0;
      const lastSnapshotAt = lastCloudSnapshotAtRef.current?.uid === uid ? lastCloudSnapshotAtRef.current.at : 0;
      if (
        !shouldRunResumeReconcile({
          uid,
          lastReconcileAt,
          lastSnapshotAt,
          inFlight: resumeReconcileInFlightRef.current,
          force,
          online: typeof navigator === 'undefined' ? true : navigator.onLine !== false,
          hidden: typeof document === 'undefined' ? false : document.visibilityState === 'hidden',
          now,
        })
      ) {
        return;
      }
      resumeReconcileInFlightRef.current = true;
      lastResumeReconcileAtRef.current = { uid, at: now };
      console.log('[Sync] Resume trigger detected -> checking cloud state...');

      try {
        const freshCloud = await fetchUserDataFromFirestore(uid, 4500);
        // ACTIVE-UID GUARD: Verify that this UID is still the active authenticated user
        if (!currentUser?.uid || activeAuthUidRef.current !== uid) {
          console.log('[Sync] Stale resume reconcile ignored for inactive UID:', uid);
          return;
        }
        if (freshCloud) {
          if (freshCloud.player) {
            const currentPlayer = playerRef.current;
            const cloudLp = freshCloud.player.rankPoints ?? 0;
            const localLp = currentPlayer.rankPoints ?? 0;
            const cloudPlayed = freshCloud.player.matchesPlayed ?? 0;
            const localPlayed = currentPlayer.matchesPlayed ?? 0;

            const isCurrentPlayerStaleIdentity =
              !currentPlayer.name ||
              currentPlayer.name === 'Govt Aspirant' ||
              currentPlayer.id !== currentUser.uid ||
              (Boolean(freshCloud.player.name) && freshCloud.player.name !== 'Govt Aspirant' && currentPlayer.name !== freshCloud.player.name);

            if (cloudLp !== localLp || cloudPlayed > localPlayed || isCurrentPlayerStaleIdentity) {
              console.log(`[Sync] Reconcile trigger: Cloud LP=${cloudLp}, Local LP=${localLp}, StaleIdentity=${isCurrentPlayerStaleIdentity}`);
              const reconciledLP = Math.max(localLp, cloudLp);
              const reconciledPlayed = Math.max(localPlayed, cloudPlayed);
              const reconciledWon = Math.max(currentPlayer.matchesWon || 0, freshCloud.player.matchesWon || 0);
              const newTier = getTierFromLP(reconciledLP);
              const newTierTitle = getTierTitle(newTier);

              const resolvedName = resolvePlayerName({
                cloudName: freshCloud.player.name,
                localName: currentPlayer.name,
                authDisplayName: currentUser.displayName,
                email: currentUser.email,
              });

              const updated: PlayerProfile = {
                ...currentPlayer,
                ...freshCloud.player,
                id: currentUser.uid,
                name: resolvedName || currentPlayer.name || 'Govt Aspirant',
                avatar: freshCloud.player.avatar || currentPlayer.avatar || '👨‍💼',
                photoURL: freshCloud.player.photoURL === null ? null : (freshCloud.player.photoURL || currentUser.photoURL || currentPlayer.photoURL),
                email: currentUser.email || freshCloud.player.email || currentPlayer.email,
                rankPoints: reconciledLP,
                matchesPlayed: reconciledPlayed,
                matchesWon: reconciledWon,
                level: calculateAuthoritativeLevel(reconciledPlayed),
                tier: newTier,
                tierTitle: newTierTitle,
              };

              try {
                localStorage.setItem(getPlayerStorageKey(currentUser.uid), JSON.stringify(updated));
              } catch {}

              setHeaderCache(currentUser.uid, {
                displayName: extractCleanUserName(updated.name, updated.email),
                avatar: updated.avatar || '👨‍💼',
                photoURL: updated.photoURL || null,
                level: updated.level,
                rankPoints: updated.rankPoints,
                tierTitle: updated.tierTitle,
                email: updated.email,
              });

              setPlayer(updated);
              rankStore.updatePlayer(updated);
              console.log(`[Sync] Reconciled LP -> ${reconciledLP}, Name -> ${updated.name}`);
            }
          }

          let mergedReconcileHistory: DailyChallengeAttempt[] | null = null;
          if (freshCloud.dailyChallengeHistory && Array.isArray(freshCloud.dailyChallengeHistory)) {
            const clean = sanitizeDailyChallengeHistory(freshCloud.dailyChallengeHistory, currentUser.uid, currentUser.email);
            mergedReconcileHistory = mergeDailyChallengeHistory(clean, currentUser.uid);
            const todayStr = getTodayDateString();
            const todayAttempt = mergedReconcileHistory.find(a => a.date === todayStr);
            console.log(`[Sync] Daily Challenge synced: date=${todayStr}, completed=${!!todayAttempt}, score=${todayAttempt?.score ?? 0}`);
            window.dispatchEvent(new CustomEvent('daily-challenge-updated'));
          }

          if (freshCloud.dailyTarget || mergedReconcileHistory) {
            reconcileUserDailyTarget(currentUser.uid, freshCloud.dailyTarget, mergedReconcileHistory);
          }

          if (freshCloud.streak || (mergedReconcileHistory && mergedReconcileHistory.length > 0)) {
            setStreak(prev => {
              if (activeAuthUidRef.current !== currentUser.uid) return prev;
              const baseStreak = (streakHydratedUidRef.current === currentUser.uid)
                ? prev
                : getInitialStreak(currentUser.uid);
              const todayStr = getTodayDateString();
              const merged = mergeStreakStates(baseStreak, freshCloud.streak, todayStr, currentUser.email, currentUser.uid);
              if (mergedReconcileHistory && mergedReconcileHistory.length > 0) {
                for (const attempt of mergedReconcileHistory) {
                  if (attempt?.date) merged.history[attempt.date] = true;
                }
                const recalc = calculateStreakFromHistory(merged.history, todayStr);
                merged.currentStreak = Math.max(merged.currentStreak, recalc.currentStreak);
                merged.longestStreak = Math.max(merged.longestStreak, recalc.longestStreak, merged.currentStreak);
                merged.totalDaysActive = recalc.totalDaysActive;
                if (recalc.lastActiveDate && (!merged.lastActiveDate || recalc.lastActiveDate > merged.lastActiveDate)) {
                  merged.lastActiveDate = recalc.lastActiveDate;
                }
              }
              if (activeAuthUidRef.current === currentUser.uid && streakHydratedUidRef.current !== currentUser.uid) {
                streakHydratedUidRef.current = currentUser.uid;
                setStreakHydratedUid(currentUser.uid);
              }
              if (stableStringify(merged) === stableStringify(prev)) {
                return prev;
              }
              if (activeAuthUidRef.current === currentUser.uid) {
                saveStreakState(merged, currentUser.uid);
              }
              return merged;
            });
          } else {
            // Re-evaluate integrity on resume so midnight rollovers reflect immediately
            setStreak(prev => {
              const evaluated = evaluateStreakIntegrity(prev, getTodayDateString(), currentUser.uid);
              return stableStringify(evaluated) === stableStringify(prev) ? prev : evaluated;
            });
          }

          if (activeAuthUidRef.current === currentUser.uid) {
            const manualEntitlement = resolveManualEntitlement(currentUser.uid, currentUser.email);
            if (freshCloud.subscription || manualEntitlement || subscriptionStatusRef.current === 'unknown') {
              clearSubscriptionTimeoutRelease();
              let candidateSub: UserSubscription | null = freshCloud.subscription || null;
              if (manualEntitlement?.isPremium && (!candidateSub || !candidateSub.isPremium || (candidateSub.expiresAt && candidateSub.expiresAt < Date.now()))) {
                candidateSub = manualEntitlement;
              }
              const effectiveSub = resolveEffectiveSubscription(candidateSub);
              const nextStatus: SubscriptionEntitlementStatus = effectiveSub.isPremium ? 'confirmed_vip' : 'confirmed_free';
              if (stableStringify(subscriptionRef.current) !== stableStringify(effectiveSub)) {
                setSubscription(effectiveSub);
                safeSetLocalStorage(STORAGE_KEY_SUBSCRIPTION, JSON.stringify(effectiveSub));
                safeSetLocalStorage(getSubscriptionStorageKey(currentUser.uid), JSON.stringify(effectiveSub));
              }
              if (subscriptionStatusRef.current !== nextStatus) {
                subscriptionStatusRef.current = nextStatus;
                setSubscriptionStatus(nextStatus);
              }
              if (!subscriptionHydratedRef.current) {
                subscriptionHydratedRef.current = true;
                setSubscriptionHydrated(true);
              }
              if (effectiveSub.isPremium) {
                markStudyBreakClosed();
                setShowHouseAdModal(false);
              }
            }
          }

          if (Array.isArray(freshCloud.savedWords) && activeAuthUidRef.current === currentUser.uid) {
            const tombstones = mergeTombstones(
              readVaultTombstones(currentUser.uid),
              freshCloud.vaultTombstones || []
            );
            writeVaultTombstones(currentUser.uid, tombstones);
            const localVault = mergeVaultLists(
              readLocalVaultCache(currentUser.uid),
              savedWordsRef.current,
              tombstones
            );
            const mergedVault = mergeVaultLists(localVault, freshCloud.savedWords, tombstones);
            if (vaultHydratedUidRef.current !== currentUser.uid) {
              vaultHydratedUidRef.current = currentUser.uid;
              setVaultHydratedUid(currentUser.uid);
            }
            if (computeVaultSignature(mergedVault) !== computeVaultSignature(savedWordsRef.current)) {
              savedWordsRef.current = mergedVault;
              setSavedWords(mergedVault);
              writeLocalVaultCache(currentUser.uid, mergedVault, {
                explicitEmpty: mergedVault.length === 0,
                clearLegacy: true,
              });
            }
            const mergedCompactedSig = computeVaultSignature(compactVaultForCloud(mergedVault));
            const cloudCompactedSig = computeVaultSignature(compactVaultForCloud(freshCloud.savedWords));
            const shouldHealVault = shouldTriggerVaultAutoHeal({
              uid: currentUser.uid,
              mergedSig: mergedCompactedSig,
              cloudCompactedSig,
              vaultNeedsHealing: freshCloud.vaultNeedsHealing,
              inFlight: vaultHealInFlightRef.current,
              lastAttempt: lastVaultHealAttemptRef.current,
            });
            if (!vaultHealInFlightRef.current && (vaultDirtyRef.current || (freshCloud.vaultNeedsHealing === true && shouldHealVault))) {
              vaultHealInFlightRef.current = true;
              lastVaultHealAttemptRef.current = {
                uid: currentUser.uid,
                sig: mergedCompactedSig,
                at: Date.now(),
              };
              saveVaultToFirestore(currentUser.uid, mergedVault, tombstones, currentUser, {
                explicitVaultMutation: vaultExplicitMutationRef.current,
              })
                .then(() => {
                  vaultDirtyRef.current = false;
                })
                .catch(() => {
                  vaultDirtyRef.current = true;
                })
                .finally(() => {
                  vaultHealInFlightRef.current = false;
                });
            }
          }
        }
      } catch (err) {
        console.warn('[Sync] Reconcile notice:', err);
      } finally {
        resumeReconcileInFlightRef.current = false;
      }
    };

    const flushPendingVaultOnBackground = () => {
      if (
        !currentUser?.uid ||
        activeAuthUidRef.current !== currentUser.uid ||
        !vaultDirtyRef.current ||
        vaultHydratedUidRef.current !== currentUser.uid ||
        vaultBackgroundFlushInFlightRef.current
      ) {
        return;
      }
      vaultBackgroundFlushInFlightRef.current = true;
      if (vaultSyncTimerRef.current) { clearTimeout(vaultSyncTimerRef.current); vaultSyncTimerRef.current = null; }
      vaultBatchStartRef.current = null;
      const revision = vaultMutationRevisionRef.current;
      const tombstones = readVaultTombstones(currentUser.uid);
      saveVaultToFirestore(currentUser.uid, savedWordsRef.current, tombstones, currentUser, {
        explicitVaultMutation: vaultExplicitMutationRef.current,
      })
        .then(() => {
          if (activeAuthUidRef.current === currentUser.uid && vaultMutationRevisionRef.current === revision) {
            vaultDirtyRef.current = false;
          }
        })
        .catch(() => {})
        .finally(() => {
          vaultBackgroundFlushInFlightRef.current = false;
        });
    };

    // 1. Web visibilitychange
    const handleVisibilityChange = () => {
      if (document.visibilityState === 'hidden') {
        flushPendingVaultOnBackground();
      } else if (document.visibilityState === 'visible') {
        performReconcile();
      }
    };
    document.addEventListener('visibilitychange', handleVisibilityChange);

    // 2. Window focus, pagehide, and cross-tab localStorage sync
    const handleFocus = () => performReconcile();
    const handlePageHide = () => flushPendingVaultOnBackground();
    const handleStorageSync = (e: StorageEvent) => {
      if (!e.key || activeAuthUidRef.current !== currentUser.uid) return;
      const expectedPrimary = getVaultPrimaryStorageKey(currentUser.uid);
      const expectedTombstone = getVaultTombstonesStorageKey(currentUser.uid);
      if (e.key !== expectedPrimary && e.key !== expectedTombstone) return;
      const tombstones = readVaultTombstones(currentUser.uid);
      const syncedLocal = readLocalVaultCache(currentUser.uid);
      const merged = mergeVaultLists(savedWordsRef.current, syncedLocal, tombstones);
      if (computeVaultSignature(merged) !== computeVaultSignature(savedWordsRef.current)) {
        savedWordsRef.current = merged;
        setSavedWords(merged);
      }
    };
    window.addEventListener('focus', handleFocus);
    window.addEventListener('pagehide', handlePageHide);
    window.addEventListener('storage', handleStorageSync);

    // 3. Online event (do NOT force right after mount when lastReconcileAt is 0)
    const handleOnline = () => {
      const lastReconcileAt = lastResumeReconcileAtRef.current?.uid === currentUser.uid
        ? lastResumeReconcileAtRef.current.at
        : 0;
      performReconcile(shouldForceOnlineReconcile(lastReconcileAt));
    };
    window.addEventListener('online', handleOnline);

    // 4. Capacitor AppState change (for native Android app resume from background)
    let removeCapacitorListener: (() => void) | null = null;
    import('@capacitor/app').then(({ App: CapApp }) => {
      const listenerPromise = CapApp.addListener('appStateChange', (state) => {
        if (state.isActive) {
          if (isVocabClashMobileApp()) {
            recordMobileAppUsageDay();
          }
          performReconcile();
        } else {
          flushPendingVaultOnBackground();
        }
      });
      listenerPromise.then(handle => {
        removeCapacitorListener = () => handle.remove();
      }).catch(() => {});
    }).catch(() => {});

    return () => {
      document.removeEventListener('visibilitychange', handleVisibilityChange);
      window.removeEventListener('focus', handleFocus);
      window.removeEventListener('pagehide', handlePageHide);
      window.removeEventListener('storage', handleStorageSync);
      window.removeEventListener('online', handleOnline);
      if (removeCapacitorListener) {
        removeCapacitorListener();
      }
    };
  }, [currentUser?.uid]);

  // Immediately flush dirty vault changes & fetch cloud vault on Mistake Vault tab ONLY when unhydrated or stale (>2m)
  useEffect(() => {
    if (currentTab !== 'mistakes' || !currentUser?.uid || currentUser.uid === 'default_user') return;
    const uid = currentUser.uid;
    if (activeAuthUidRef.current !== uid) return;

    const tombstones = readVaultTombstones(uid);
    if (vaultDirtyRef.current && vaultHydratedUidRef.current === uid) {
      saveVaultToFirestore(uid, savedWordsRef.current, tombstones, currentUser, {
        explicitVaultMutation: vaultExplicitMutationRef.current,
      })
        .then(() => {
          vaultDirtyRef.current = false;
        })
        .catch(() => {});
    }

    const lastTabSyncAt = lastVaultTabSyncAtMapRef.current.get(uid) || 0;
    const needsTabFetch = vaultHydratedUidRef.current !== uid || (Date.now() - lastTabSyncAt > 120000);
    if (!needsTabFetch) return;
    if (typeof navigator !== 'undefined' && navigator.onLine === false) return;

    fetchUserDataWithStatus(uid, 8000)
      .then((res) => {
        if (activeAuthUidRef.current !== uid) return;
        if (res.status === 'FOUND' && res.data && Array.isArray(res.data.savedWords)) {
          lastVaultTabSyncAtMapRef.current.set(uid, Date.now());
          const mergedTombstones = mergeTombstones(readVaultTombstones(uid), res.data.vaultTombstones || []);
          writeVaultTombstones(uid, mergedTombstones);
          const localCur = mergeVaultLists(
            readLocalVaultCache(uid),
            savedWordsRef.current,
            mergedTombstones
          );
          const merged = mergeVaultLists(localCur, res.data.savedWords, mergedTombstones);
          if (vaultHydratedUidRef.current !== uid) {
            vaultHydratedUidRef.current = uid;
            setVaultHydratedUid(uid);
          }
          if (computeVaultSignature(merged) !== computeVaultSignature(savedWordsRef.current)) {
            savedWordsRef.current = merged;
            setSavedWords(merged);
            writeLocalVaultCache(uid, merged, {
              explicitEmpty: merged.length === 0,
              clearLegacy: true,
            });
          }
          const mergedCompactedSig = computeVaultSignature(compactVaultForCloud(merged));
          const cloudCompactedSig = computeVaultSignature(compactVaultForCloud(res.data.savedWords));
          if (
            shouldTriggerVaultAutoHeal({
              uid,
              mergedSig: mergedCompactedSig,
              cloudCompactedSig,
              vaultNeedsHealing: res.data.vaultNeedsHealing,
              inFlight: vaultHealInFlightRef.current,
              lastAttempt: lastVaultHealAttemptRef.current,
            })
          ) {
            vaultHealInFlightRef.current = true;
            lastVaultHealAttemptRef.current = {
              uid,
              sig: mergedCompactedSig,
              at: Date.now(),
            };
            saveVaultToFirestore(uid, merged, mergedTombstones, currentUser, {
              explicitVaultMutation: vaultExplicitMutationRef.current,
            })
              .then(() => {
                vaultDirtyRef.current = false;
              })
              .catch(() => {})
              .finally(() => {
                vaultHealInFlightRef.current = false;
              });
          }
        }
      })
      .catch(() => {});
  }, [currentTab, currentUser?.uid]);

  // Native Android Google Play ownership reconciliation:
  // Runs ONCE per authenticated login/session initialization on Android Capacitor devices only.
  // Performs safe backend verification of any owned Google Play purchases without opening the purchase sheet.
  useEffect(() => {
    // 1. Android native only
    if (!isAndroidCapacitor()) return;

    // 2. Authenticated Firebase user only
    if (!currentUser || !currentUser.uid || currentUser.uid === 'default_user' || !sessionLoaded) return;

    const targetUid = currentUser.uid;
    const targetEmail = currentUser.email || undefined;

    // 3. Once per login/app initialization (prevent duplicate calls)
    if (reconciledGooglePlayUidRef.current === targetUid || isReconcilingPlayBillingRef.current) {
      return;
    }

    reconciledGooglePlayUidRef.current = targetUid;
    isReconcilingPlayBillingRef.current = true;

    console.log(`[GooglePlayReconcile] Initiating one-time native Google Play ownership check for ${targetUid}...`);

    restoreCapacitorPlayPurchases(targetUid, targetEmail)
      .then((verifiedSub) => {
        isReconcilingPlayBillingRef.current = false;
        // ACTIVE-UID GUARD: Ensure user has not logged out or switched accounts during verification
        if (activeAuthUidRef.current !== targetUid) {
          console.log('[GooglePlayReconcile] Inactive UID discard:', targetUid);
          return;
        }

        if (verifiedSub && verifiedSub.isPremium) {
          const effectiveSub = resolveEffectiveSubscription(verifiedSub);
          if (effectiveSub.isPremium) {
            clearSubscriptionTimeoutRelease();
            console.log('[GooglePlayReconcile] Confirmed active Google Play entitlement from backend:', effectiveSub.planId);
            setSubscription(effectiveSub);
            subscriptionStatusRef.current = 'confirmed_vip';
            setSubscriptionStatus('confirmed_vip');
            subscriptionHydratedRef.current = true;
            setSubscriptionHydrated(true);
            safeSetLocalStorage(STORAGE_KEY_SUBSCRIPTION, JSON.stringify(effectiveSub));
            safeSetLocalStorage(getSubscriptionStorageKey(targetUid), JSON.stringify(effectiveSub));
            markStudyBreakClosed();
            setShowHouseAdModal(false);
            if (typeof window !== 'undefined') {
              window.dispatchEvent(new CustomEvent('user-stats-updated'));
            }
          }
        } else {
          console.log('[GooglePlayReconcile] No active unlinked Google Play purchases found for', targetUid);
        }
      })
      .catch((reconcileErr) => {
        isReconcilingPlayBillingRef.current = false;
        console.warn('[GooglePlayReconcile] Notice during background check:', reconcileErr);
      });
  }, [currentUser?.uid, sessionLoaded]);

  // Daily challenge completion LP awarding and authoritative server reconciliation
  useEffect(() => {
    const applyLocalLpUpdate = (targetLP: number, syncLeaderboard: boolean) => {
      const currentPlayer = playerRef.current;
      const newTier = getTierFromLP(targetLP);
      const newTierTitle = getTierTitle(newTier);
      const updated: PlayerProfile = {
        ...currentPlayer,
        rankPoints: targetLP,
        level: calculateAuthoritativeLevel(currentPlayer.matchesPlayed),
        tier: newTier,
        tierTitle: newTierTitle,
      };
      if (currentUser?.uid) {
        try {
          localStorage.setItem(getPlayerStorageKey(currentUser.uid), JSON.stringify(updated));
        } catch {}
        setHeaderCache(currentUser.uid, {
          displayName: extractCleanUserName(updated.name, updated.email),
          avatar: updated.avatar || '👨‍💼',
          photoURL: updated.photoURL || null,
          level: updated.level,
          rankPoints: updated.rankPoints,
          tierTitle: updated.tierTitle,
          email: updated.email,
        });
      }
      setPlayer(updated);
      if (syncLeaderboard && currentUser?.uid) {
        rankStore.handleRankingMutation(updated, currentUser.uid);
      } else {
        rankStore.updatePlayer(updated);
      }
    };

    const handleDailyChallengeCompleted = (e: any) => {
      notificationService.markMeaningfulPracticeCompleted();
      const { rankPointsGained } = e.detail || {};
      if (typeof rankPointsGained === 'number' && rankPointsGained > 0) {
        // Optimistic local UI update; authoritative Firestore LP increment is committed atomically
        // inside commitDailyChallengeToFirestore (no competing saveUserDataToFirestore overwrite).
        const newLP = (playerRef.current.rankPoints || 0) + rankPointsGained;
        applyLocalLpUpdate(newLP, false);
        console.log(`[Sync] Daily Challenge LP applied locally (awaiting canonical commit): +${rankPointsGained} LP -> ${newLP}`);
      }
    };

    const handleDailyChallengeSynced = (e: any) => {
      const { authoritativeTotalLP } = e.detail || {};
      if (typeof authoritativeTotalLP === 'number' && isFinite(authoritativeTotalLP)) {
        applyLocalLpUpdate(authoritativeTotalLP, true);
      }
    };

    const handleDailyChallengeReconciled = (e: any) => {
      const { authoritativeTotalLP } = e.detail || {};
      if (typeof authoritativeTotalLP === 'number' && isFinite(authoritativeTotalLP)) {
        // Concurrent device already earned today's LP: snap local state back to authoritative LP
        applyLocalLpUpdate(authoritativeTotalLP, false);
      }
    };

    window.addEventListener('daily-challenge-completed', handleDailyChallengeCompleted);
    window.addEventListener('daily-challenge-synced', handleDailyChallengeSynced);
    window.addEventListener('daily-challenge-reconciled', handleDailyChallengeReconciled);
    return () => {
      window.removeEventListener('daily-challenge-completed', handleDailyChallengeCompleted);
      window.removeEventListener('daily-challenge-synced', handleDailyChallengeSynced);
      window.removeEventListener('daily-challenge-reconciled', handleDailyChallengeReconciled);
    };
  }, [currentUser]);

  const handleToggleSound = () => {
    const nextVal = !soundEnabled;
    setSoundEnabled(nextVal);
    soundManager.setSoundEnabled(nextVal);
    if (nextVal) {
      soundManager.playTap();
    }
  };

  const handleManualSync = async () => {
    if (!currentUser) return;
    setIsSyncing(true);
    try {
      await saveUserDataToFirestore(
        currentUser.uid,
        { player, subscription, streak, savedWords: savedWordsRef.current },
        currentUser,
        {
          vaultHydrated: vaultHydratedUidRef.current === currentUser.uid,
          explicitVaultMutation: vaultExplicitMutationRef.current,
        }
      );
    } catch {}
    setTimeout(() => {
      setIsSyncing(false);
    }, 400);
  };

  // Canonical reactive handler for user auth changes across all modals and screens
  const handleUserAuthChange = (user: FirebaseUser | null) => {
    if (user) {
      syncAnalyticsUserTypeFromAuth(user);
      const cleanAuthName = extractCleanUserName(user.displayName, user.email);
      const effectiveName = (cleanAuthName && cleanAuthName !== INITIAL_PLAYER.name) 
        ? cleanAuthName 
        : (user.displayName || extractCleanUserName(null, user.email) || INITIAL_PLAYER.name);
      const effectivePhoto = user.photoURL || null;

      setCurrentUser(user);
      previousUserUidRef.current = user.uid;
      safeSetLocalStorage('vocabclash_last_active_user_uid', user.uid);
      setPlayer(prev => {
        const nextName = (prev.name && prev.name !== INITIAL_PLAYER.name && prev.id === user.uid)
          ? prev.name
          : effectiveName;
        const nextAvatar = prev.avatar || INITIAL_PLAYER.avatar;
        const nextPhoto = effectivePhoto || prev.photoURL;
        const updatedPlayer: PlayerProfile = {
          ...prev,
          id: user.uid,
          name: nextName,
          avatar: nextAvatar,
          photoURL: nextPhoto,
          email: user.email || prev.email,
          level: calculateAuthoritativeLevel(prev.matchesPlayed),
        };
        rankStore.updatePlayer(updatedPlayer);
        if (typeof window !== 'undefined') {
          setHeaderCache(user.uid, {
            displayName: nextName,
            avatar: nextAvatar,
            photoURL: nextPhoto,
            level: updatedPlayer.level,
            rankPoints: updatedPlayer.rankPoints,
            tierTitle: updatedPlayer.tierTitle,
            email: user.email || undefined,
          });
        }
        return updatedPlayer;
      });
      setIsProfileReady(true);
    } else {
      handleSignOutUser();
    }
  };

  // Sign out user: bounded pre-signout cloud flush (only while auth token is still valid), then logout
  const handleSignOutUser = async () => {
    syncAnalyticsUserTypeFromAuth(null);
    top100ProgressService.handleSignOut();
    setIsSyncing(false);
    const userToSignOut = currentUser;
    const canFlushCloudBeforeSignOut = Boolean(
      userToSignOut?.uid && auth.currentUser?.uid === userToSignOut.uid
    );
    const wasStreakHydratedForUser = !!userToSignOut && streakHydratedUidRef.current === userToSignOut.uid;
    const wasVaultHydratedForUser = !!userToSignOut && vaultHydratedUidRef.current === userToSignOut.uid;
    const vaultSnapshotToSave = wasVaultHydratedForUser ? savedWordsRef.current : undefined;
    const wasExplicitVaultMutation = vaultExplicitMutationRef.current;
    const currentDailyTargetSnapshot = userToSignOut?.uid ? getDailyTargetState(userToSignOut.uid) : null;
    const userStreakSnapshot = userToSignOut?.uid
      ? (wasStreakHydratedForUser ? streak : getInitialStreak(userToSignOut.uid))
      : null;

    // 1. Flush pending cloud writes BEFORE clearing scheduler state or calling auth.signOut()
    // CRITICAL: NEVER include subscription in logout save - a logout must NEVER modify cloud entitlement!
    if (canFlushCloudBeforeSignOut && userToSignOut && currentDailyTargetSnapshot && userStreakSnapshot) {
      try {
        await Promise.race([
          Promise.allSettled([
            saveUserDataToFirestore(
              userToSignOut.uid,
              {
                player,
                streak: userStreakSnapshot,
                ...(wasVaultHydratedForUser ? { savedWords: vaultSnapshotToSave } : {}),
                dailyTarget: currentDailyTargetSnapshot,
              },
              userToSignOut,
              {
                vaultHydrated: wasVaultHydratedForUser,
                explicitVaultMutation: wasExplicitVaultMutation,
              }
            ),
            saveDailyTargetToFirestore(userToSignOut.uid, currentDailyTargetSnapshot),
            questionReviewScheduler.flushCloudSync(),
          ]),
          new Promise((r) => setTimeout(r, 800)),
        ]);
      } catch (err) {
        console.warn('Error saving before sign out:', err);
      }
    }

    // 1b. Disassociate push installation BEFORE Firebase signOut revokes the ID token
    if (canFlushCloudBeforeSignOut) {
      try {
        await Promise.race([
          notificationService.prepareForLogout(),
          new Promise((r) => setTimeout(r, 600)),
        ]);
      } catch {
        // non-fatal during logout
      }
    }

    activeAuthUidRef.current = null;
    reconciledGooglePlayUidRef.current = null;
    isReconcilingPlayBillingRef.current = false;
    setStreakHydratedUid(null);
    streakHydratedUidRef.current = null;
    setVaultHydratedUid(null);
    vaultHydratedUidRef.current = null;
    vaultExplicitMutationRef.current = false;
    vaultDirtyRef.current = false;

    // Immediately clear active user's identity from UI so their avatar/name vanishes instantly
    setIsProfileReady(true);
    clearSubscriptionTimeoutRelease();
    setPlayer({ ...INITIAL_PLAYER });
    setSubscription({ ...INITIAL_SUBSCRIPTION });
    subscriptionStatusRef.current = 'confirmed_free';
    setSubscriptionStatus('confirmed_free');
    subscriptionHydratedRef.current = true;
    setSubscriptionHydrated(true);
    savedWordsRef.current = [];
    setSavedWords([]);
    setStreak(getInitialStreak('guest'));
    setActiveStreakUser(null);
    setDailyTargetAuthUid(null);
    setUserStatsAuthUid(null);
    setCurrentUser(null);
    previousUserUidRef.current = null;
    questionReviewScheduler.setAuthUser(null);
    rankStore.handleLogout(userToSignOut?.uid);
    safeRemoveLocalStorage('vocabclash_last_active_user_uid');
    if (typeof window !== 'undefined' && userToSignOut?.uid) {
      clearUserDataOnSignOut(userToSignOut.uid);
    }

    // 2. Perform sign out with timeout
    try {
      await Promise.race([
        auth.signOut(),
        new Promise(r => setTimeout(r, 800))
      ]);
    } catch (err) {
      console.warn('Firebase sign out notice:', err);
    }

    // 3. Instantly clear all authenticated user session data and return to guest mode
    clearUserDataOnSignOut(userToSignOut?.uid);
    rankStore.handleLogout(userToSignOut?.uid);
    setActiveStreakUser(null);
    setDailyTargetAuthUid(null);
    setUserStatsAuthUid(null);
    setIsSyncing(false);
    setIsProfileReady(true);
  };

  // Check Study Break eligibility strictly during main tab switches
  const triggerAdIfDue = async (options?: { overrideMatchesPlayed?: number; wasViewingTop100?: boolean }) => {
    if (isEvaluatingStudyBreakRef.current) return;

    const hasOpenProtectedFlow =
      isMatchmaking ||
      matchState !== null ||
      Boolean(options?.wasViewingTop100) ||
      isViewingTop100 ||
      Boolean(practiceCustomQueue) ||
      Boolean(activeSscTop100Category) ||
      Boolean(activeAiQuestion) ||
      Boolean(activeArticleSlug) ||
      Boolean(activeSeoSlug) ||
      isViewingArticlesIndex ||
      showTourModal ||
      isOnboardingPendingOnFreshLaunch() ||
      showPremiumModal ||
      showProfileModal ||
      showEditProfileModal ||
      showAiModal ||
      showStatsModal ||
      showHouseAdModal ||
      showAdModal ||
      showStreakModal ||
      showAppGuideModal ||
      showPlayModeModal ||
      showFriendLobbyModal ||
      showOfflineWarningModal ||
      showDueRevisionModal ||
      showMistakeQuizModal ||
      showPlayStoreReviewModal ||
      showSscTop100CompletionModal ||
      showAdminArticles ||
      showAdminImporter ||
      showAdminPushModal ||
      showBattleAnalytics ||
      hasProtectedActivity();

    const eligibility = evaluateStudyBreakEligibility({
      isPremium: subscription.isPremium,
      subscriptionHydrated: subscriptionHydratedRef.current && subscriptionHydrated,
      isOnline: networkManager.isOnline(),
      isProtectedActivity: hasOpenProtectedFlow,
    });

    if (!eligibility.eligible) {
      return;
    }

    isEvaluatingStudyBreakRef.current = true;
    try {
      if (isAndroidCapacitor()) {
        if (ADMOB_ENABLED) {
          console.log('[AdMob:trigger] Study Break eligible on tab switch (Android)');
          const showedNative = await showNativeInterstitialIfDue(
            subscription.isPremium,
            options?.overrideMatchesPlayed,
            subscriptionHydratedRef.current
          );
          if (showedNative) {
            return;
          }
        }
      }

      if (!USE_HOUSE_INTERSTITIAL) {
        return;
      }

      // Re-verify right before presenting in case subscription resolved or user opened a modal asynchronously
      const latestCheck = evaluateStudyBreakEligibility({
        isPremium: subscription.isPremium,
        subscriptionHydrated: subscriptionHydratedRef.current && subscriptionHydrated,
        isOnline: networkManager.isOnline(),
        isProtectedActivity: hasProtectedActivity() || isMatchmaking || matchState !== null || showPremiumModal || showTourModal,
      });
      if (!latestCheck.eligible) {
        return;
      }

      if (recordStudyBreakImpression()) {
        setShowHouseAdModal(true);
      }
    } finally {
      isEvaluatingStudyBreakRef.current = false;
    }
  };

  // Safe non-intrusive gate for 5-day mobile Play Store rating prompt
  const canSafelyShowPlayStoreReview = useCallback((): boolean => {
    if (!isVocabClashMobileApp()) return false;
    if (Date.now() - appMountTimeRef.current < 10_000) return false;
    if (isStudyBreakModalOpen()) return false;

    if (
      showPlayStoreReviewModal ||
      showPremiumModal ||
      showProfileModal ||
      showEditProfileModal ||
      showAiModal ||
      showStatsModal ||
      showHouseAdModal ||
      showAdModal ||
      showStreakModal ||
      showAppGuideModal ||
      showTourModal ||
      showPlayModeModal ||
      showFriendLobbyModal ||
      showOfflineWarningModal ||
      showDueRevisionModal ||
      showMistakeQuizModal ||
      showAdminArticles ||
      showAdminImporter ||
      showAdminPushModal ||
      showBattleAnalytics ||
      showSscTop100CompletionModal ||
      isMatchmaking ||
      matchState !== null ||
      Boolean(activeAiQuestion) ||
      Boolean(activeArticleSlug) ||
      Boolean(activeSeoSlug) ||
      isViewingArticlesIndex ||
      isViewingTop100 ||
      Boolean(practiceCustomQueue) ||
      Boolean(activeSscTop100Category)
    ) {
      return false;
    }

    return isPlayStoreReviewEligible();
  }, [
    showPlayStoreReviewModal,
    showPremiumModal,
    showProfileModal,
    showEditProfileModal,
    showAiModal,
    showStatsModal,
    showHouseAdModal,
    showAdModal,
    showStreakModal,
    showAppGuideModal,
    showTourModal,
    showPlayModeModal,
    showFriendLobbyModal,
    showOfflineWarningModal,
    showDueRevisionModal,
    showMistakeQuizModal,
    showAdminArticles,
    showAdminImporter,
    showAdminPushModal,
    showBattleAnalytics,
    showSscTop100CompletionModal,
    isMatchmaking,
    matchState,
    activeAiQuestion,
    activeArticleSlug,
    activeSeoSlug,
    isViewingArticlesIndex,
    isViewingTop100,
    practiceCustomQueue,
    activeSscTop100Category,
  ]);

  const tryOpenPlayStoreReviewModal = useCallback((): boolean => {
    if (!canSafelyShowPlayStoreReview()) return false;
    const updatedState = markPlayStoreReviewShown();
    setPlayStoreReviewActiveDays(updatedState.activeDates.length);
    setShowPlayStoreReviewModal(true);
    return true;
  }, [canSafelyShowPlayStoreReview]);

  // Trigger Play Store rating prompt softly during calm idle dwell outside active quizzes/duels
  useEffect(() => {
    if (!isVocabClashMobileApp()) return;
    if (currentTab === 'practice' || currentTab === 'ai_coach') return;
    if (showTourModal || isMatchmaking || matchState !== null) return;

    const timer = window.setTimeout(() => {
      tryOpenPlayStoreReviewModal();
    }, 11_000);

    return () => window.clearTimeout(timer);
  }, [currentTab, showTourModal, isMatchmaking, matchState, tryOpenPlayStoreReviewModal]);

  // Switch main navigation tabs — the ONLY place where the Study Break can trigger
  const handleNavigateTab = (newTab: TabType, options?: { skipAdBreak?: boolean }) => {
    const wasViewingTop100 = isViewingTop100;
    if (isViewingTop100) {
      setIsViewingTop100(false);
    }
    if (newTab !== currentTab) {
      if (!options?.skipAdBreak && subscriptionHydratedRef.current && subscriptionHydrated && !subscription.isPremium) {
        triggerAdIfDue({ wasViewingTop100 });
      }
      if (newTab === 'arena') {
        window.setTimeout(() => {
          tryOpenPlayStoreReviewModal();
        }, 450);
      }
      setCurrentTab(newTab);
    }
  };

  // Start matchmaking flow (with offline check)
  const handleStartMatchmaking = (mode: '1v1_ranked' | 'quick_duel' | 'daily_challenge') => {
    if (!networkManager.isOnline()) {
      setShowOfflineWarningModal(true);
      return;
    }
    setMatchMode(mode);
    const opp = generateMatchedOpponent(player.rankPoints, selectedExam, {
      accuracyRate: player.accuracyRate,
      matchesPlayed: player.matchesPlayed,
      pyqScore: player.pyqScore,
    });
    setMatchedOpponent(opp);
    setIsMatchmaking(true);
  };

  const handleOpenFriendLobbyModal = () => {
    if (!networkManager.isOnline()) {
      setShowOfflineWarningModal(true);
      return;
    }
    setShowFriendLobbyModal(true);
  };

  // When matchmaking countdown finishes -> transition to Live Duel
  const handleReadyToFight = (
    finalOpponent: PlayerProfile, 
    isRealPlayer: boolean = false, 
    matchedQuestions?: Question[], 
    sharedRoomId?: string
  ) => {
    const opp = finalOpponent || matchedOpponent;
    if (!opp) return;

    removeNativeBanner().catch(() => {});

    const isFirstTimeMatch = player.matchesPlayed === 0 && matchMode !== 'quick_duel';
    const roundCount = matchMode === 'quick_duel' ? 10 : (isFirstTimeMatch ? 10 : 20);
    
    let questions: Question[];
    if (isRealPlayer && matchedQuestions && matchedQuestions.length > 0) {
      // Authoritative synchronized question list from Real-Time Matchmaker or Friend Lobby
      questions = matchedQuestions;
    } else if (matchMode === 'quick_duel') {
      // Speed Blitz: Exactly 10 unique questions by stable database ID, anti-repetition across sessions
      if (matchedQuestions && matchedQuestions.length > 0) {
        questions = deduplicateAndEnsureCount(matchedQuestions, selectedCategory, selectedExam, 10);
      } else {
        questions = getSpeedBlitzSessionQuestions(selectedCategory, selectedExam, 10);
      }
    } else {
      // Standard / Ranked Duels:
      if (matchedQuestions && matchedQuestions.length > 0) {
        questions = deduplicateAndEnsureCount(matchedQuestions, selectedCategory, selectedExam, roundCount);
      } else if (isFirstTimeMatch && selectedCategory === 'mixed') {
        questions = getFirstMatchQuestions(selectedExam);
      } else {
        questions = getFilteredQuestions(selectedCategory, selectedExam, roundCount);
      }
    }

    const newMatch: MatchState = {
      matchId: sharedRoomId || `match-${Date.now()}`,
      isRealPlayer,
      realRoomId: sharedRoomId,
      mode: matchMode,
      categoryFilter: selectedCategory,
      examFilter: selectedExam,
      opponent: opp,
      questions,
      currentQuestionIndex: 0,
      playerScore: 0,
      opponentScore: 0,
      playerAnswers: [],
      opponentAnswers: [],
      status: 'in_round',
      questionStartTime: Date.now(),
      timeRemainingSec: 15,
      comboStreak: 0,
      opponentCombo: 0,
      activeEmotes: [],
      powerups: {
        fiftyFiftyUsed: false,
        freezeTimeUsed: false,
        hintUsed: false,
      },
      eliminatedOptionIndices: [],
      isTimeFrozen: false,
      hintRevealed: false,
    };

    setMatchedOpponent(opp);
    setMatchState(newMatch);
    setIsMatchmaking(false);
    setIsMatchCompleted(false);

    const matchStartTime = Date.now();
    matchStartTimeRef.current = matchStartTime;

    try {
      recordBattleStarted({
        matchId: newMatch.matchId,
        mode: matchMode,
        isGuest: !currentUser,
        isRealPlayer,
        roundCount: questions.length,
        userId: currentUser?.uid,
        category: selectedCategory,
        exam: selectedExam,
      });
    } catch {}

    // GA4: practice_start for 1v1 Arena match
    trackPracticeStart({
      practice_type: '1v1',
      category: normalizeAnalyticsCategory(selectedCategory),
      exam_family: normalizeAnalyticsExamFamily(selectedExam),
    });
  };

  // Automatic streak tracking: solving at least 1 question daily advances or starts the streak
  // Persisted to local storage immediately; synced to cloud via debounced session state effect
  const handleRecordQuestionSolved = useCallback(() => {
    setStreak(prev => {
      const { updatedStreak } = recordDailyQuestionSolved(prev, getTodayDateString(), currentUser?.uid);
      if (currentUser?.uid) {
        if (streakHydratedUidRef.current === currentUser.uid) {
          saveStreakState(updatedStreak, currentUser.uid);
        }
      } else {
        saveStreakState(updatedStreak, null);
      }
      return updatedStreak;
    });
    // Also track towards user's daily question target
    recordQuestionSolvedForDailyTarget(1, currentUser?.uid);
  }, [currentUser]);

  // Global question solved listener: fires whenever a question is answered anywhere in the app
  useEffect(() => {
    const onQuestionSolvedEvent = () => {
      handleRecordQuestionSolved();
    };
    window.addEventListener('vocabclash:question-solved', onQuestionSolvedEvent);
    return () => {
      window.removeEventListener('vocabclash:question-solved', onQuestionSolvedEvent);
    };
  }, [handleRecordQuestionSolved]);

  // Reward LP directly from Daily Targets or bonuses
  const handleRewardLP = (lpDelta: number) => {
    setPlayer(prev => {
      const newLP = Math.max(100, prev.rankPoints + lpDelta);
      const newTier = getTierFromLP(newLP);
      const newTierTitle = getTierTitle(newTier);
      return {
        ...prev,
        rankPoints: newLP,
        tier: newTier,
        tierTitle: newTierTitle,
      };
    });
  };

  // Called each time a question round completes
  const handleAnswerQuestion = (
    playerAns: PlayerAnswerRecord,
    opponentAns: PlayerAnswerRecord,
    scores: { playerScore: number; opponentScore: number; combo: number; opponentCombo: number }
  ) => {
    if (!matchState) return;

    // Automatically count question towards today's daily streak and daily target
    handleRecordQuestionSolved();

    const currentQ = matchState.questions[matchState.currentQuestionIndex];
    if (currentQ) {
      recordQuestionAttempt({
        isCorrect: playerAns.isCorrect,
        responseTimeMs: playerAns.timeTakenMs,
        category: currentQ.category,
        pyqPoints: playerAns.isCorrect ? 10 : 0,
        questionId: currentQ.id,
        conceptKey: currentQ.wordOrPhrase || currentQ.memoryKey || currentQ.question,
        source: 'battle',
      });

      // GA4: question_answered for 1v1 Arena duel round
      trackQuestionAnswered({
        practice_type: '1v1',
        category: normalizeAnalyticsCategory(currentQ.category || selectedCategory),
        exam_family: normalizeAnalyticsExamFamily((currentQ as any)?.examTag || selectedExam),
        correct: playerAns.isCorrect,
      });
    }

    // Automatically add incorrect questions to Mistake Vault (WITHOUT marking as Saved)
    if (!playerAns.isCorrect && currentQ) {
      handleRecordMistake(currentQ);
    }

    setMatchState(prev => {
      if (!prev) return null;
      const nextIndex = prev.currentQuestionIndex + 1;
      return {
        ...prev,
        currentQuestionIndex: nextIndex,
        playerScore: scores.playerScore,
        opponentScore: scores.opponentScore,
        comboStreak: scores.combo,
        opponentCombo: scores.opponentCombo,
        playerAnswers: [...prev.playerAnswers, playerAns],
        opponentAnswers: [...prev.opponentAnswers, opponentAns],
      };
    });
  };

  // Called when all rounds of the duel complete (Never during rounds)
  const handleCompleteMatch = (
    authoritativeResult?: LiveRoomFinalResult,
    finalScores?: { playerScore: number; opponentScore: number; combo?: number; opponentCombo?: number }
  ) => {
    if (!matchState) return;

    let finalPlayerScore = finalScores?.playerScore ?? matchState.playerScore;
    let finalOpponentScore = finalScores?.opponentScore ?? matchState.opponentScore;
    const finalComboStreak = finalScores?.combo ?? matchState.comboStreak;
    const finalOpponentCombo = finalScores?.opponentCombo ?? matchState.opponentCombo;

    // Direct, definitive winner determination based on scores
    let isWinner = finalPlayerScore > finalOpponentScore;
    let isDraw = !isWinner && finalPlayerScore === finalOpponentScore;

    // If authoritative result explicitly designated winner and scores are tied, use it
    if (authoritativeResult?.finalised) {
      if (authoritativeResult.winnerId === player.id && !isWinner) {
        isWinner = true;
        isDraw = false;
      } else if (authoritativeResult.winnerId === 'draw' && finalPlayerScore === finalOpponentScore) {
        isDraw = true;
        isWinner = false;
      }
    }

    const lpDelta = isWinner ? 30 + (finalComboStreak > 2 ? 5 : 0) : isDraw ? 5 : -15;

    const newLP = Math.max(100, player.rankPoints + lpDelta);
    const newTier = getTierFromLP(newLP);
    const newTierTitle = getTierTitle(newTier);

    const nextMatchesPlayed = player.matchesPlayed + 1;
    const nextMatchesWon = isWinner ? player.matchesWon + 1 : player.matchesWon;
    const nextWinStreak = isWinner ? player.winStreak + 1 : 0;
    const nextAccuracy = Math.round((nextMatchesWon / nextMatchesPlayed) * 100);
    const nextLevel = calculateAuthoritativeLevel(nextMatchesPlayed);

    const updatedPlayer: PlayerProfile = {
      ...player,
      rankPoints: newLP,
      tier: newTier,
      tierTitle: newTierTitle,
      matchesPlayed: nextMatchesPlayed,
      matchesWon: nextMatchesWon,
      winStreak: nextWinStreak,
      accuracyRate: nextAccuracy,
      level: nextLevel,
    };

    setPlayer(updatedPlayer);
    rankStore.handleBattleCompleted(updatedPlayer, currentUser?.uid);

    setMatchState(prev => prev ? {
      ...prev,
      playerScore: finalPlayerScore,
      opponentScore: finalOpponentScore,
      comboStreak: finalComboStreak,
      opponentCombo: finalOpponentCombo,
      finalResult: authoritativeResult,
    } : null);

    setIsMatchCompleted(true);

    if (matchState) {
      const durationSec = Math.max(
        1,
        Math.round((Date.now() - (matchStartTimeRef.current || matchState.questionStartTime || Date.now())) / 1000)
      );
      try {
        recordBattleCompleted({
          matchId: matchState.matchId,
          mode: (matchState.mode as any) || '1v1_ranked',
          isGuest: !currentUser,
          isRealPlayer: Boolean(matchState.isRealPlayer),
          roundCount: matchState.questions?.length || 5,
          questionsAnswered: matchState.playerAnswers?.length || 5,
          durationSec,
          outcome: isWinner ? 'win' : isDraw ? 'draw' : 'loss',
          playerScore: finalPlayerScore,
          opponentScore: finalOpponentScore,
          userId: currentUser?.uid,
        });

        // Record to local 30-day battle history
        battleHistoryService.recordMatch({
          id: matchState.matchId,
          timestamp: Date.now(),
          mode: (matchState.mode as any) || '1v1_ranked',
          category: matchState.categoryFilter,
          exam: matchState.examFilter,
          playerScore: finalPlayerScore,
          opponentScore: finalOpponentScore,
          opponentName: matchState.opponent?.name || 'Opponent',
          opponentAvatar: matchState.opponent?.avatar,
          isWin: isWinner,
          isDraw: isDraw,
          lpDelta,
        });
      } catch {}

      const totalAns = matchState.playerAnswers.length;
      const correctAns = matchState.playerAnswers.filter(a => a.isCorrect).length;
      const accuracy = Math.round((correctAns / Math.max(1, totalAns)) * 100);
      trackPracticeComplete({
        practice_type: '1v1',
        questions_answered: totalAns,
        correct_count: correctAns,
        accuracy,
      });
      notificationService.markMeaningfulPracticeCompleted();
    }

    // Immediately persist match results to Firestore if user is signed in
    if (currentUser) {
      saveUserDataToFirestore(
        currentUser.uid,
        { player: updatedPlayer, subscription, streak, savedWords: savedWordsRef.current },
        currentUser,
        {
          vaultHydrated: vaultHydratedUidRef.current === currentUser.uid,
          explicitVaultMutation: vaultExplicitMutationRef.current,
        }
      ).catch(err => console.warn('Instant cloud save after match completion failed:', err));
    }

    // Never trigger the Study Break / ₹19 VIP ad break after a 1v1 Vocab Duel
  };

  // Synchronously persist any vault change to state, localStorage, and fast canonical cloud flush with retry
  const commitVaultMutation = (nextVault: SavedWord[]) => {
    savedWordsRef.current = nextVault;
    setSavedWords(nextVault);
    vaultExplicitMutationRef.current = true;
    vaultDirtyRef.current = true;
    vaultMutationRevisionRef.current += 1;

    const uid = currentUser?.uid || null;
    writeLocalVaultCache(uid, nextVault, {
      explicitEmpty: nextVault.length === 0,
      ...(uid ? { clearLegacy: true } : {}),
    });

    if (!uid || uid === 'default_user' || activeAuthUidRef.current !== uid) return;
    if (vaultSyncTimerRef.current) clearTimeout(vaultSyncTimerRef.current);
    if (vaultRetryTimerRef.current) clearTimeout(vaultRetryTimerRef.current);

    const pushVaultNow = async (isRetry = false) => {
      if (activeAuthUidRef.current !== uid || !vaultDirtyRef.current) return;
      // If a batch is still awaiting acknowledgement, keep edits local and do not enqueue more full saves.
      if (vaultMutationFlightUidRef.current === uid) {
        vaultSyncTimerRef.current = setTimeout(() => { void pushVaultNow(isRetry); }, 2000);
        return;
      }
      vaultSyncTimerRef.current = null;
      vaultBatchStartRef.current = null;
      vaultMutationFlightUidRef.current = uid;
      let revision = vaultMutationRevisionRef.current;
      try {
        if (vaultHydratedUidRef.current !== uid) {
          const res = await fetchUserDataWithStatus(uid, 8000);
          if (activeAuthUidRef.current !== uid) return;
          if (res.status !== 'FOUND' || !res.data) throw new Error('Vault hydration pending');
          const mergedTombstones = mergeTombstones(readVaultTombstones(uid), res.data.vaultTombstones || []);
          writeVaultTombstones(uid, mergedTombstones);
          const cloudCur = Array.isArray(res.data.savedWords) ? res.data.savedWords : [];
          const merged = mergeVaultLists(savedWordsRef.current, cloudCur, mergedTombstones);
          vaultHydratedUidRef.current = uid;
          setVaultHydratedUid(uid);
          savedWordsRef.current = merged;
          setSavedWords(merged);
          writeLocalVaultCache(uid, merged, { explicitEmpty: merged.length === 0, clearLegacy: true });
        }
        if (activeAuthUidRef.current !== uid) return;
        revision = vaultMutationRevisionRef.current;
        await saveVaultToFirestore(uid, savedWordsRef.current, readVaultTombstones(uid), currentUser, {
          explicitVaultMutation: true,
        });
        if (activeAuthUidRef.current !== uid) return;
        // Do not mark newer local edits as saved by an earlier batch.
        if (vaultMutationRevisionRef.current === revision) {
          vaultDirtyRef.current = false;
        }
      } catch {
        if (activeAuthUidRef.current === uid) {
          vaultDirtyRef.current = true;
          if (!isRetry && vaultMutationRevisionRef.current === revision) {
            if (vaultRetryTimerRef.current) clearTimeout(vaultRetryTimerRef.current);
            vaultRetryTimerRef.current = setTimeout(() => { void pushVaultNow(true); }, 6000);
          }
        }
      } finally {
        if (vaultMutationFlightUidRef.current === uid) vaultMutationFlightUidRef.current = null;
      }
    };

    // Keep local progress immediate; combine nearby answers into one cloud sync.
    // Bound the delay during continuous practice and flush on hide via the existing lifecycle handler.
    const now = Date.now();
    if (vaultBatchStartRef.current?.uid !== uid) vaultBatchStartRef.current = { uid, at: now };
    const remaining = Math.max(0, 20000 - (now - vaultBatchStartRef.current.at));
    vaultSyncTimerRef.current = setTimeout(() => { void pushVaultNow(); }, Math.min(8000, remaining));
  };

  // Record question mistake in vault (does NOT mark as Saved/Bookmarked)
  const handleRecordMistake = (q: Question) => {
    if (!q?.id) return;
    clearVaultRemovalTombstone(currentUser?.uid, q.id, 'mistakes');
    const nextVault = recordMistakeInVault(savedWordsRef.current, q);
    commitVaultMutation(nextVault);
  };

  // Explicit user bookmark/save action (toggles Saved status independently of Mistakes)
  const handleBookmarkQuestion = (q: Question) => {
    soundManager.playTap();
    if (!q?.id) return;
    const { updatedVault, isNowSaved } = toggleSaveInVault(savedWordsRef.current, q);
    if (isNowSaved) {
      clearVaultRemovalTombstone(currentUser?.uid, q.id, 'saved_by_me');
    } else {
      recordVaultRemovalTombstone(currentUser?.uid, q.id, 'saved_by_me');
    }
    commitVaultMutation(updatedVault);
  };

  // Toggle user Saved status from MistakeVault or other views
  const handleToggleUserSaved = (questionId: string, question?: Question) => {
    soundManager.playTap();
    const targetQ = question || savedWordsRef.current.find(item => item.question.id === questionId)?.question;
    if (!targetQ) return;
    const { updatedVault, isNowSaved } = toggleSaveInVault(savedWordsRef.current, targetQ);
    if (isNowSaved) {
      clearVaultRemovalTombstone(currentUser?.uid, targetQ.id, 'saved_by_me');
    } else {
      recordVaultRemovalTombstone(currentUser?.uid, targetQ.id, 'saved_by_me');
    }
    commitVaultMutation(updatedVault);
  };

  // Remove word according to active scope (mistakes only, saved only, or all)
  const handleRemoveSavedWord = (questionId: string, scope?: 'all' | 'saved_by_me' | 'mistakes') => {
    soundManager.playTap();
    if (!questionId) return;
    recordVaultRemovalTombstone(currentUser?.uid, questionId, scope || 'all');
    const nextVault = removeVaultItem(savedWordsRef.current, questionId, scope);
    commitVaultMutation(nextVault);
  };

  const handleOpenAiTutor = (q: Question) => {
    setActiveAiQuestion(q);
    setShowAiModal(true);
  };

  const handleStartSscTop100Drill = (cat: SscTop100Category, resumeIndex = 0, initialCorrect = 0) => {
    soundManager.playTap();
    // GA4: top100_start and practice_start
    trackTop100Start(cat, resumeIndex);
    trackPracticeStart({
      practice_type: 'ssc_top100',
      category: normalizeAnalyticsCategory(cat),
      exam_family: 'ssc',
    });
    const questions = applyCanonicalOverridesToSscQuestions(getTop100Questions(cat));
    const safeResumeIndex = Math.min(Math.max(0, resumeIndex), Math.max(0, questions.length - 1));
    setActiveSscTop100Category(cat);
    setSscTop100InitialIndex(safeResumeIndex);
    setSscTop100InitialCorrect(initialCorrect);
    setPracticeCustomBadge('SSC TOP 100');
    saveStoredActiveDrill(null);
    setPracticeCustomQueue(questions);
    const categoryTitle =
      cat === 'synonyms' ? 'Synonyms Drill' :
      cat === 'antonyms' ? 'Antonyms Drill' :
      cat === 'ows' ? 'One Word Substitutions Drill' :
      'Idioms & Phrases Drill';
    setPracticeModeBannerTitle(categoryTitle);
    setCurrentTab('practice');
  };

  const handleSendEmote = (emoji: string) => {
    if (!matchState) return;
    setMatchState(prev => {
      if (!prev) return null;
      return {
        ...prev,
        activeEmotes: [
          ...prev.activeEmotes,
          { sender: 'player', emoji, timestamp: Date.now() },
        ],
      };
    });
  };

  const handleLeaveMatch = () => {
    soundManager.playWrong();

    // If leaving an active match in progress, penalize with -15 LP and reset win streak
    if (matchState && !isMatchCompleted) {
      try {
        recordBattleAbandoned({
          matchId: matchState.matchId,
          mode: (matchState.mode as any) || '1v1_ranked',
          isGuest: !currentUser,
          isRealPlayer: Boolean(matchState.isRealPlayer),
          roundCount: matchState.questions.length,
          currentQuestionIndex: matchState.currentQuestionIndex,
          questionsAnswered: matchState.playerAnswers.length,
          reason: 'forfeit',
          userId: currentUser?.uid,
        });

        // Record to local 30-day battle history as loss
        battleHistoryService.recordMatch({
          id: matchState.matchId,
          timestamp: Date.now(),
          mode: (matchState.mode as any) || '1v1_ranked',
          category: matchState.categoryFilter,
          exam: matchState.examFilter,
          playerScore: matchState.playerScore,
          opponentScore: matchState.opponentScore,
          opponentName: matchState.opponent?.name || 'Opponent',
          opponentAvatar: matchState.opponent?.avatar,
          isWin: false,
          isDraw: false,
          lpDelta: -15,
        });
      } catch {}

      const forfeitPenalty = -15;
      const newLP = Math.max(0, player.rankPoints + forfeitPenalty);
      const newTier = getTierFromLP(newLP);
      const newTierTitle = getTierTitle(newTier);

      const nextMatchesPlayed = (player.matchesPlayed || 0) + 1;
      const nextMatchesWon = player.matchesWon || 0; // Won matches remain unchanged, increasing loss count
      const nextAccuracy = Math.round((nextMatchesWon / nextMatchesPlayed) * 100);

      const updatedPlayer: PlayerProfile = {
        ...player,
        rankPoints: newLP,
        tier: newTier,
        tierTitle: newTierTitle,
        matchesPlayed: nextMatchesPlayed,
        matchesWon: nextMatchesWon,
        level: calculateAuthoritativeLevel(nextMatchesPlayed),
        winStreak: 0, // Forfeiting breaks active win streak
        accuracyRate: nextAccuracy,
      };

      setPlayer(updatedPlayer);
      rankStore.handleBattleCompleted(updatedPlayer, currentUser?.uid);

      // Instantly persist penalty to Firestore if user is authenticated
      if (currentUser) {
        saveUserDataToFirestore(
          currentUser.uid,
          { player: updatedPlayer, subscription, streak, savedWords: savedWordsRef.current },
          currentUser,
          {
            vaultHydrated: vaultHydratedUidRef.current === currentUser.uid,
            explicitVaultMutation: vaultExplicitMutationRef.current,
          }
        ).catch(err => console.warn('Instant cloud save after match forfeit failed:', err));
      }

      // If it's a real live room, broadcast forfeit result to opponent in Firestore
      if (matchState.isRealPlayer && (matchState.realRoomId || matchState.matchId)) {
        const rId = matchState.realRoomId || matchState.matchId;
        forfeitLiveRoom(rId, player.id, matchState.opponent?.id).catch(err => console.warn('Failed to broadcast room forfeit:', err));
      }

      // Display floating forfeit penalty notification
      setForfeitNotice('⚠️ Match Forfeited (Counted as Loss): -15 LP deducted & win streak reset');
      setTimeout(() => {
        setForfeitNotice(null);
      }, 4500);
    }

    setMatchState(null);
    setIsMatchCompleted(false);
    setCurrentTab('arena');
  };

  const handleTriggerTestAd = async () => {
    if (!isAdSystemActive()) return;
    resetAdTimerForTest();
    if (isAndroidCapacitor()) {
      if (ADMOB_ENABLED) {
        const showed = await showTestNativeInterstitial();
        if (!showed && USE_HOUSE_INTERSTITIAL) {
          console.log('[AdMob:fallback-house] Test native ad failed; showing Study Break modal fallback');
          if (recordStudyBreakImpression()) {
            setShowHouseAdModal(true);
          }
        }
      } else if (USE_HOUSE_INTERSTITIAL) {
        if (recordStudyBreakImpression()) {
          setShowHouseAdModal(true);
        }
      }
    } else if (USE_HOUSE_INTERSTITIAL) {
      if (recordStudyBreakImpression()) {
        setShowHouseAdModal(true);
      }
    }
  };

  const handleResetStats = async () => {
    const cleanAuthName = extractCleanUserName(currentUser?.displayName, currentUser?.email);
    const resolvedExam = resolveTargetExam(null, player.targetExam);
    const cleanPlayer: PlayerProfile = {
      id: currentUser ? currentUser.uid : 'user-live-1',
      name: cleanAuthName || player.name || 'Govt Aspirant',
      avatar: player.avatar || '👨‍💼',
      country: 'India',
      countryCode: 'IN',
      targetExam: resolvedExam,
      photoURL: currentUser?.photoURL || player.photoURL || undefined,
      email: currentUser?.email || player.email || undefined,
      rankPoints: 0,
      pyqScore: 0,
      tier: 'Aspirant',
      tierTitle: '🥉 Govt Job Aspirant',
      level: 1,
      matchesPlayed: 0,
      matchesWon: 0,
      winStreak: 0,
      accuracyRate: 0,
      bestCategory: player.bestCategory || 'synonyms',
      badges: ['🏛️ SSC CGL Aspirant'],
    };

    setPlayer(cleanPlayer);
    rankStore.updatePlayer(cleanPlayer);

    if (currentUser) {
      setIsSyncing(true);
      try {
        await saveUserDataToFirestore(
          currentUser.uid,
          { player: cleanPlayer, subscription, streak, savedWords: savedWordsRef.current },
          currentUser,
          {
            vaultHydrated: vaultHydratedUidRef.current === currentUser.uid,
            explicitVaultMutation: vaultExplicitMutationRef.current,
            tombstones: readVaultTombstones(currentUser.uid),
            explicitStatsReset: true,
          }
        );
      } catch {}
      setIsSyncing(false);
    }
  };

  const handleUpdatePlayerProfile = async (updated: Partial<PlayerProfile>) => {
    const updatedTargetExam = updated.targetExam
      ? updated.targetExam
      : resolveTargetExam(null, player.targetExam);

    if (updated.targetExam && typeof window !== 'undefined') {
      try {
        localStorage.setItem('vocabclash_user_chosen_target_exam', updated.targetExam);
      } catch {}
    }

    const updatedPlayer: PlayerProfile = {
      ...player,
      ...updated,
      level: calculateAuthoritativeLevel(updated.matchesPlayed ?? player.matchesPlayed),
      targetExam: updatedTargetExam,
    };

    setPlayer(updatedPlayer);
    rankStore.updatePlayer(updatedPlayer);

    try {
      const key = getPlayerStorageKey(currentUser?.uid || player.id);
      localStorage.setItem(key, JSON.stringify(updatedPlayer));
    } catch { /* storage quota */ }

    // Fast asynchronous sync to Firestore users and leaderboard collections
    if (currentUser && !currentUser.isAnonymous) {
      try {
        await saveUserProfileFieldsToFirestore(currentUser.uid, updatedPlayer, currentUser);
        rankStore.handleRankingMutation(updatedPlayer, currentUser.uid);
      } catch (err) {
        console.warn('Fast profile sync notice:', err);
      }
    }
  };

  const handleAddLP = (amount: number) => {
    const newLP = player.rankPoints + amount;
    const newTier = getTierFromLP(newLP);
    const newTierTitle = getTierTitle(newTier);
    const updated: PlayerProfile = {
      ...player,
      rankPoints: newLP,
      tier: newTier,
      tierTitle: newTierTitle,
    };
    setPlayer(updated);
    rankStore.updatePlayer(updated);
  };

  const handleUpdatePyqScore = (delta: number) => {
    setPlayer(prev => {
      const currentScore = typeof prev.pyqScore === 'number' ? prev.pyqScore : 0;
      const newScore = Math.max(0, currentScore + delta);
      return {
        ...prev,
        pyqScore: newScore,
      };
    });
  };

  const { bookmarkedIds, activeMistakeCount } = useMemo(() => {
    const ids: string[] = [];
    let mistakes = 0;
    for (const word of savedWords) {
      if (isItemSaved(word)) ids.push(word.question.id);
      if (isItemMistake(word)) mistakes++;
    }
    return { bookmarkedIds: ids, activeMistakeCount: mistakes };
  }, [savedWords]);
  const activeSeoPage = activeSeoSlug ? SEO_PAGES[activeSeoSlug.replace(/^\//, '')] : null;

  // Handler for practice CTAs originating from articles
  const handleStartPracticeFromArticle = (route: string) => {
    if (typeof window !== 'undefined') {
      window.history.pushState(null, '', '/');
    }
    const r = (route || '').toLowerCase();
    if (r.includes('mistake') || r.includes('vault')) {
      setCurrentTab('mistakes');
    } else if (r.includes('1v1') || r.includes('arena') || r.includes('duel')) {
      setCurrentTab('arena');
      setShowPlayModeModal(true);
    } else {
      setCurrentTab('practice');
    }
  };


  // --- NATIVE ANDROID POLISH ---
  useEffect(() => {
    if (!isNativeCapacitor()) return;

    // 1. Ensure WebView starts BELOW the native status bar (no overlay)
    configureNativeStatusBar().catch(() => {});

    // 2. Hide Native Splash Screen ONLY once initial UI has completed initial paint
    let raf2: number;
    const raf1 = requestAnimationFrame(() => {
      raf2 = requestAnimationFrame(() => {
        SplashScreen.hide({ fadeOutDuration: 200 }).catch(() => {});
      });
    });

    const fallbackTimer = setTimeout(() => {
      SplashScreen.hide({ fadeOutDuration: 200 }).catch(() => {});
    }, 1500);

    return () => {
      cancelAnimationFrame(raf1);
      if (raf2) cancelAnimationFrame(raf2);
      clearTimeout(fallbackTimer);
    };
  }, []);

  useEffect(() => {
    if (!isNativeCapacitor()) return;

    let backListener = null;
    CapacitorApp.addListener('backButton', () => {
      // Modals
      if (showAiModal) { setShowAiModal(false); return; }
      if (showProfileModal) { setShowProfileModal(false); return; }
      if (showEditProfileModal) { setShowEditProfileModal(false); return; }
      if (showPremiumModal) { setShowPremiumModal(false); return; }
      if (showHouseAdModal) { markStudyBreakClosed(); setShowHouseAdModal(false); return; }
      if (showAdModal) { setShowAdModal(false); return; }
      if (showStreakModal) { setShowStreakModal(false); return; }
      if (showStatsModal) { setShowStatsModal(false); return; }
      if (showAppGuideModal) { setShowAppGuideModal(false); return; }
      if (showTourModal) {
        if (onboardingBackHandlerRef.current && onboardingBackHandlerRef.current()) {
          return;
        }
        setShowTourModal(false);
        return;
      }
      if (showPlayModeModal) { setShowPlayModeModal(false); return; }
      if (showFriendLobbyModal) { setShowFriendLobbyModal(false); return; }
      if (showOfflineWarningModal) { setShowOfflineWarningModal(false); return; }
      if (showDueRevisionModal) { setShowDueRevisionModal(false); return; }
      if (showAdminArticles) { setShowAdminArticles(false); return; }
      if (showAdminImporter) { setShowAdminImporter(false); return; }
      if (showAdminPushModal) { setShowAdminPushModal(false); return; }
      if (showBattleAnalytics) { setShowBattleAnalytics(false); return; }
      if (showSscTop100CompletionModal) { setShowSscTop100CompletionModal(false); return; }
      if (showPlayStoreReviewModal) {
        snoozePlayStoreReview();
        setShowPlayStoreReviewModal(false);
        return;
      }

      // Subscreens
      if (activeAiQuestion) { setActiveAiQuestion(null); return; }
      if (activeArticleSlug) { setActiveArticleSlug(null); return; }
      if (activeSeoSlug) { setActiveSeoSlug(null); return; }
      if (isViewingArticlesIndex) { setIsViewingArticlesIndex(false); return; }
      if (isViewingTop100) { setIsViewingTop100(false); return; }
      if (activeChallengeToken) { closeShareableChallenge('arena'); return; }

      // Active Drill
      if (practiceCustomQueue || activeSscTop100Category) {
        setPracticeCustomQueue(null);
        setActiveSscTop100Category(null);
        setPracticeModeBannerTitle(null);
        return;
      }

      // 1v1 Match
      if (isMatchmaking || matchState) {
        if (window.confirm("Abandon current battle?")) {
           if (isMatchmaking) {
             setIsMatchmaking(false);
           } else if (matchState) {
             if (matchState.realRoomId) {
               forfeitLiveRoom(matchState.realRoomId, player.id);
             }
             setMatchState(null);
           }
        }
        return;
      }

      // Root tabs navigation
      if (currentTab !== 'arena') {
        setCurrentTab('arena');
        return;
      }

      // Root of roots -> minimize
      CapacitorApp.minimizeApp();
    }).then(listener => {
      backListener = listener;
    });

    return () => {
      if (backListener) backListener.remove();
    };
  }, [
    showAiModal, showProfileModal, showEditProfileModal, showPremiumModal, showAdModal, showHouseAdModal,
    showStreakModal, showStatsModal, showAppGuideModal, showTourModal, showPlayModeModal,
    showFriendLobbyModal, showOfflineWarningModal, showDueRevisionModal, showPlayStoreReviewModal,
    showAdminArticles, showAdminImporter, showAdminPushModal, showBattleAnalytics, showSscTop100CompletionModal,
    activeAiQuestion, activeArticleSlug, activeSeoSlug, isViewingArticlesIndex, isViewingTop100, activeChallengeToken, closeShareableChallenge,
    practiceCustomQueue, activeSscTop100Category, isMatchmaking, matchState, currentTab, player.id
  ]);

  // --- PHASE A NOTIFICATION ENGINE (Android + Web FCM, Safe Deep Links, Contextual Prompt) ---
  const handleNotificationRoute = useCallback((route: NotificationActionRoute) => {
    switch (route) {
      case 'daily_challenge':
        handleStartMatchmaking('daily_challenge');
        break;
      case 'pyq_drill':
      case 'practice':
        handleNavigateTab('practice', { skipAdBreak: true });
        break;
      case 'battle':
      case 'arena':
        handleNavigateTab('arena', { skipAdBreak: true });
        break;
      case 'mistake_vault':
      case 'mistakes':
        handleNavigateTab('mistakes', { skipAdBreak: true });
        break;
      case 'due_revision':
        handleNavigateTab('mistakes', { skipAdBreak: true });
        break;
      case 'leaderboard':
        handleNavigateTab('leaderboard', { skipAdBreak: true });
        break;
      case 'ai_coach':
        handleNavigateTab('ai_coach', { skipAdBreak: true });
        break;
      case 'articles':
        if (canAccessArticlesSection(currentUser?.email)) {
          setIsViewingArticlesIndex(true);
          setActiveArticleSlug(null);
          setActiveSeoSlug(null);
          if (typeof window !== 'undefined') {
            window.history.pushState(null, '', '/articles');
          }
        }
        break;
      case 'premium':
        if (!subscription.isPremium) {
          openPremiumModal('notification');
        }
        break;
      default:
        break;
    }
  }, [handleNavigateTab, handleStartMatchmaking, subscription.isPremium, currentUser?.email, openPremiumModal]);

  useEffect(() => {
    notificationService.initialize(currentUser?.uid || null).catch(() => {});
    return notificationService.subscribe(setNotifSnapshot);
  }, []);

  useEffect(() => {
    notificationService.setActiveUser(currentUser?.uid || null).catch(() => {});
  }, [currentUser?.uid]);

  useEffect(() => {
    notificationService.setLearningSessionBusy(
      Boolean(matchState || isMatchmaking || showDueRevisionModal || showTourModal)
    );
  }, [matchState, isMatchmaking, showDueRevisionModal, showTourModal]);

  useEffect(() => {
    notificationService.setAuthHydrated(isProfileReady);
  }, [isProfileReady]);

  useEffect(() => {
    return notificationService.onNotificationRoute(handleNotificationRoute);
  }, [handleNotificationRoute]);
  // --- END PHASE A NOTIFICATION ENGINE ---

  const isCurrentUserAdmin = isUserAdmin(currentUser?.email);
  const canAccessArticles = canAccessArticlesSection(currentUser?.email);

  useEffect(() => {
    if (isAuthResolving) return;
    if (!canAccessArticles && (isViewingArticlesIndex || activeArticleSlug || showAdminArticles)) {
      setIsViewingArticlesIndex(false);
      setActiveArticleSlug(null);
      setShowAdminArticles(false);
      if (typeof window !== 'undefined' && window.location.pathname.toLowerCase().includes('/articles')) {
        window.history.replaceState(null, '', '/');
      }
    }
  }, [isAuthResolving, canAccessArticles, isViewingArticlesIndex, activeArticleSlug, showAdminArticles]);

  // 1. Render Admin Article Studio (/admin/articles)
  if (showAdminArticles && isCurrentUserAdmin) {
    if (adminArticleMode === 'editor') {
      return (
        <ArticleEditor
          initialArticle={editingArticle}
          onBack={() => {
            setAdminArticleMode('dashboard');
            setEditingArticle(null);
          }}
          onSaved={() => {
            setAdminArticleMode('dashboard');
            setEditingArticle(null);
          }}
        />
      );
    }
    return (
      <ArticlesDashboard
        onNewArticle={() => {
          setEditingArticle(null);
          setAdminArticleMode('editor');
        }}
          onEditArticle={(art) => {
            setEditingArticle(art);
            setAdminArticleMode('editor');
          }}
          onPreviewArticle={(art) => {
            setShowAdminArticles(false);
            setActiveArticleSlug(art.slug);
            if (typeof window !== 'undefined') {
              window.history.pushState(null, '', `/articles/${art.slug}`);
            }
          }}
          onBackToApp={() => {
            setShowAdminArticles(false);
            if (typeof window !== 'undefined') {
              window.history.pushState(null, '', '/');
            }
          }}
          currentUserEmail={currentUser?.email || null}
        />
      );
  }

  // 2. Render Public Crawlable Article Detail Page (/articles/:slug)
  if (activeArticleSlug && canAccessArticles) {
    return (
      <PublicArticleDetail
        articleSlug={activeArticleSlug}
        onNavigateHome={() => {
          setActiveArticleSlug(null);
          if (typeof window !== 'undefined') {
            window.history.pushState(null, '', '/');
          }
          setCurrentTab('arena');
        }}
        onNavigateToArticles={() => {
          setActiveArticleSlug(null);
          setIsViewingArticlesIndex(true);
          if (typeof window !== 'undefined') {
            window.history.pushState(null, '', '/articles');
          }
        }}
        onNavigateToSlug={(slug) => {
          setActiveArticleSlug(slug);
          if (typeof window !== 'undefined') {
            window.history.pushState(null, '', `/articles/${slug}`);
          }
        }}
        onStartPractice={(route) => {
          setActiveArticleSlug(null);
          handleStartPracticeFromArticle(route);
        }}
      />
    );
  }

  // 3. Render Public Articles Index Listing (/articles)
  if (isViewingArticlesIndex && canAccessArticles) {
    return (
      <PublicArticlesIndex
        onSelectArticle={(slug) => {
          setIsViewingArticlesIndex(false);
          setActiveArticleSlug(slug);
          if (typeof window !== 'undefined') {
            window.history.pushState(null, '', `/articles/${slug}`);
          }
        }}
        onNavigateHome={() => {
          setIsViewingArticlesIndex(false);
          if (typeof window !== 'undefined') {
            window.history.pushState(null, '', '/');
          }
          setCurrentTab('arena');
        }}
        onStartPractice={(route) => {
          setIsViewingArticlesIndex(false);
          handleStartPracticeFromArticle(route);
        }}
        isAdmin={isUserAdmin(currentUser?.email)}
        onNavigateToAdmin={() => {
          setIsViewingArticlesIndex(false);
          setShowAdminArticles(true);
          setAdminArticleMode('dashboard');
          if (typeof window !== 'undefined') {
            window.history.pushState(null, '', '/admin/articles');
          }
        }}
      />
    );
  }

  // 4. Render Public Crawlable SEO Page when URL matches any of the 8 SEO topic hubs
  if (activeSeoPage) {
    return (
      <SeoPublicPage
        pageData={activeSeoPage}
          onNavigateHome={() => {
            if (typeof window !== 'undefined') {
              window.history.pushState(null, '', '/');
            }
            setActiveSeoSlug(null);
            setCurrentTab('arena');
          }}
          onStartBattle={() => {
            if (typeof window !== 'undefined') {
              window.history.pushState(null, '', '/');
            }
            setActiveSeoSlug(null);
            setCurrentTab('arena');
            setShowPlayModeModal(true);
          }}
          onStartPractice={() => {
            if (typeof window !== 'undefined') {
              window.history.pushState(null, '', '/');
            }
            setActiveSeoSlug(null);
            setCurrentTab('practice');
          }}
          onNavigateToSlug={(slug) => {
            if (typeof window !== 'undefined') {
              window.history.pushState(null, '', slug);
            }
            setActiveSeoSlug(slug);
          }}
        />
      );
  }

  const isProfileLoading = (!isProfileReady || isAuthResolving) && (!player.name || player.name === 'Govt Aspirant');

  return (
    <AndroidDeviceShell isStartupReady={isProfileReady || !isAuthResolving}>
      {/* Desktop Navigation Sidebar (Visible only on md+ screens when not in live match) */}
      {!matchState && (
        <DesktopSidebar
          currentTab={currentTab}
          onSelectTab={handleNavigateTab}
          player={player}
          subscription={subscription}
          subscriptionHydrated={subscriptionHydrated}
          dailyStreak={streak}
          currentUser={currentUser}
          mistakeCount={activeMistakeCount}
          isLoadingProfile={isProfileLoading}
          onOpenProfile={() => {
            soundManager.playTap();
            setShowProfileModal(true);
          }}
          onOpenPremium={() => {
            soundManager.playTap();
            openPremiumModal('desktop_sidebar');
          }}
          onOpenStreak={() => {
            soundManager.playTap();
            setShowStreakModal(true);
          }}
          onOpenStats={() => {
            soundManager.playTap();
            setShowStatsModal(true);
          }}
          onOpenAppGuide={() => {
            soundManager.playTap();
            setShowAppGuideModal(true);
          }}
          onOpenTour={() => {
            soundManager.playTap();
            setShowTourModal(true);
          }}
          onOpenArticles={canAccessArticles ? () => {
            soundManager.playTap();
            setIsViewingArticlesIndex(true);
            if (typeof window !== 'undefined') {
              window.history.pushState(null, '', '/articles');
            }
          } : undefined}
          isAdmin={isCurrentUserAdmin}
          onOpenAdminArticles={isCurrentUserAdmin ? () => {
            soundManager.playTap();
            setShowAdminArticles(true);
            setAdminArticleMode('dashboard');
            if (typeof window !== 'undefined') {
              window.history.pushState(null, '', '/admin/articles');
            }
          } : undefined}
          onOpenAdminImporter={() => {
            soundManager.playTap();
            setShowAdminImporter(true);
          }}
        />
      )}

      {/* Main App Content Viewport */}
      <div className="flex-1 flex flex-col h-full min-h-0 overflow-hidden relative w-full">
        {/* Top App Bar */}
        <TopBar
          player={player}
          subscription={subscription}
          dailyStreak={streak}
          soundEnabled={soundEnabled}
          isLoadingProfile={isProfileLoading}
          onToggleSound={handleToggleSound}
          onOpenProfile={() => {
            soundManager.playTap();
            setShowProfileModal(true);
          }}
          onOpenPremium={() => {
            soundManager.playTap();
            openPremiumModal('top_bar');
          }}
          onOpenStreak={() => {
            soundManager.playTap();
            setShowStreakModal(true);
          }}
          onOpenStats={() => {
            soundManager.playTap();
            setShowStatsModal(true);
          }}
          onOpenTour={() => {
            soundManager.playTap();
            setShowTourModal(true);
          }}
          isAdmin={isCurrentUserAdmin}
          onOpenBattleAnalytics={() => {
            soundManager.playTap();
            setShowBattleAnalytics(true);
            if (typeof window !== 'undefined') {
              window.history.pushState(null, '', '/admin/analytics');
            }
          }}
          onOpenAdminArticles={isCurrentUserAdmin ? () => {
            soundManager.playTap();
            setShowAdminArticles(true);
            setAdminArticleMode('dashboard');
            if (typeof window !== 'undefined') {
              window.history.pushState(null, '', '/admin/articles');
            }
          } : undefined}
          onOpenAdminImporter={() => {
            soundManager.playTap();
            setShowAdminImporter(true);
          }}
          onOpenAdminPush={
            currentUser?.emailVerified &&
            currentUser?.email?.toLowerCase() === 'nathchinmoy777@gmail.com'
              ? () => {
                  soundManager.playTap();
                  setShowAdminPushModal(true);
                }
              : undefined
          }
          onNotificationNavigate={handleNotificationRoute}
          currentUserUid={currentUser?.uid || null}
        />

        {/* Forfeit Penalty Notification Banner with Smooth Fade In & Fade Out */}
        <AnimatePresence>
          {forfeitNotice && (
            <motion.div
              initial={{ opacity: 0, y: -16 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -16 }}
              transition={{ duration: 0.35, ease: 'easeInOut' }}
              className="w-full bg-gradient-to-r from-rose-900/90 via-rose-800/90 to-rose-900/90 border-b border-rose-600/60 px-4 py-2 text-center text-xs font-black text-rose-100 flex items-center justify-center gap-2 shadow-lg backdrop-blur-md z-20 shrink-0"
            >
              <span>{forfeitNotice}</span>
            </motion.div>
          )}
        </AnimatePresence>

        {/* Main Dynamic View Content */}
        <main 
          id="app-main-content" 
          className="flex-1 min-h-0 relative overflow-y-auto flex flex-col custom-scrollbar"
        >
        {matchState ? (
          !isMatchCompleted ? (
            /* Live 1v1 Battle Arena Screen */
            <ErrorBoundary
              componentName="1v1 Battle Arena"
              onReset={() => {
                handleCompleteMatch();
              }}
            >
              <LiveDuelArena
                player={player}
                matchState={matchState}
                onAnswerQuestion={handleAnswerQuestion}
                onCompleteMatch={handleCompleteMatch}
                onSendEmote={handleSendEmote}
                onLeaveMatch={handleLeaveMatch}
              />
            </ErrorBoundary>
          ) : (
            /* Post-Match Summary & Detailed Question Review */
            <ErrorBoundary 
              componentName="1v1 Battle Result Summary"
              onReset={() => {
                removeNativeBanner().catch(() => {});
                setMatchState(null);
                setIsMatchCompleted(false);
                setCurrentTab('arena');
              }}
            >
              <MatchSummary
                player={player}
                matchState={matchState}
                onPlayAgain={() => {
                  removeNativeBanner().catch(() => {});
                  setMatchState(null);
                  setIsMatchCompleted(false);
                  handleStartMatchmaking(matchMode);
                }}
                onBackToLobby={() => {
                  removeNativeBanner().catch(() => {});
                  setMatchState(null);
                  setIsMatchCompleted(false);
                  setCurrentTab('arena');
                }}
                onBookmarkQuestion={handleBookmarkQuestion}
                onOpenAiDeepDive={handleOpenAiTutor}
                onNavigateToMistakes={() => {
                  removeNativeBanner().catch(() => {});
                  setMatchState(null);
                  setIsMatchCompleted(false);
                  setCurrentTab('mistakes');
                }}
                bookmarkedIds={bookmarkedIds}
                isPremium={subscription.isPremium}
                subscriptionHydrated={subscriptionHydrated}
                currentUser={currentUser}
                onUserChange={handleUserAuthChange}
                onOpenPremium={() => openPremiumModal('match_summary')}
              />
            </ErrorBoundary>
          )
        ) : activeChallengeToken ? (
          /* Shareable 5-Question Vocab Challenge Deep Link View (Guest-Instant, No Onboarding Gate) */
          <ErrorBoundary
            componentName="5-Question Vocab Challenge"
            onReset={() => closeShareableChallenge('arena')}
          >
            <ShareableChallengeView
              token={activeChallengeToken}
              utmParams={challengeUtmParams}
              isGuest={!currentUser || Boolean(currentUser.isAnonymous)}
              bookmarkedIds={bookmarkedIds}
              onBookmarkQuestion={handleBookmarkQuestion}
              onContinuePyqPractice={() => closeShareableChallenge('practice')}
              onOpenSignIn={() => setShowProfileModal(true)}
              onOpenFreshChallenge={(newToken) => openShareableChallenge(newToken)}
              onExitChallenge={() => closeShareableChallenge('arena')}
            />
          </ErrorBoundary>
        ) : isViewingTop100 ? (
          /* Standalone Top 100 High-Yield Vocabulary Page */
          <ErrorBoundary
            componentName="Top 100 Vocabulary"
            onReset={() => {
              setIsViewingTop100(false);
              setCurrentTab('arena');
            }}
          >
            <Top100Page
              player={player}
              selectedExam={selectedExam}
              currentUser={currentUser}
              bookmarkedIds={bookmarkedIds}
              onSaveMistakeToVault={handleRecordMistake}
              onToggleBookmarkQuestion={handleBookmarkQuestion}
              onBackToArena={() => {
                setIsViewingTop100(false);
                setCurrentTab('arena');
              }}
            />
          </ErrorBoundary>
        ) : (
          /* Regular Tab Views */
          <>
            {currentTab === 'arena' && (
              <ArenaHome
                player={player}
                subscription={subscription}
                subscriptionHydrated={subscriptionHydrated}
                dailyStreak={streak}
                savedWords={savedWords}
                selectedCategory={selectedCategory}
                selectedExam={selectedExam}
                currentUser={currentUser}
                isLoadingProfile={isProfileLoading}
                isAdmin={Boolean(
                  currentUser?.email === 'Nathchinmoy777@gmail.com' ||
                  (currentUser?.email && currentUser.email.toLowerCase().includes('admin'))
                )}
                onSelectCategory={setSelectedCategory}
                onSelectExam={handleSelectExam}
                onStartMatchmaking={handleStartMatchmaking}
                onOpenPlayModeSelector={() => setShowPlayModeModal(true)}
                onOpenFriendLobby={() => {
                  setFriendLobbyInitialCode('');
                  handleOpenFriendLobbyModal();
                }}
                onOpenMistakeQuiz={() => setShowMistakeQuizModal(true)}
                onOpenPremium={() => openPremiumModal('arena_home')}
                onOpenStreak={() => setShowStreakModal(true)}
                onOpenProfile={() => setShowProfileModal(true)}
                onOpenEditProfile={() => {
                  setEditProfileReturnToProfile(false);
                  setShowEditProfileModal(true);
                }}
                onOpenTour={() => setShowTourModal(true)}
                onOpenAppGuide={() => setShowAppGuideModal(true)}
                onNavigateTab={(tab) => handleNavigateTab(tab, { skipAdBreak: true })}
                onRewardLP={handleRewardLP}
                onTriggerTestAd={handleTriggerTestAd}
                onStartSscTop100Drill={handleStartSscTop100Drill}
                onOpenTop100={() => setIsViewingTop100(true)}
                onStartDueRevision={handleStartDueRevision}
                onSaveMistakeToVault={handleRecordMistake}
                onToggleBookmarkQuestion={handleBookmarkQuestion}
                onDailyChallengeCompleted={() => {
                  const uid = currentUser?.uid ?? null;
                  const floor = computeVerifiedTodaySolvedFloor(uid);
                  const { state: reconciledTarget } = reconcileDailyTargetFloor(floor, uid, { immediateSync: true });
                  if (uid) {
                    flushDailyTargetToCloud(uid, reconciledTarget).catch(() => {});
                  }
                }}
                onDailyChallengeLpUpdated={() => {
                  if (currentUser?.uid) {
                    fetchUserDataFromFirestore(currentUser.uid, 3000).then(fresh => {
                      if (fresh?.player?.rankPoints && fresh.player.rankPoints !== player.rankPoints) {
                        const newLp = Math.max(player.rankPoints, fresh.player.rankPoints);
                        const updated = { ...player, rankPoints: newLp };
                        setPlayer(updated);
                        rankStore.updatePlayer(updated);
                      }
                    }).catch(() => {});
                  }
                }}
                pyqFilterCategory={practiceFilters.category}
                pyqFilterExam={practiceFilters.exam}
                pyqFilterSubExams={practiceFilters.subExams}
                pyqFilterYear={practiceFilters.year ?? null}
                onContinuePyqYearDrill={({ category: cat, exam: ex, subExams: subs, year }) => {
                  handleUpdatePracticeFilter(cat, ex, subs, year);
                  handleNavigateTab('practice', { skipAdBreak: true });
                }}
              />
            )}

            <div
              id="practice-tab-container"
              className={currentTab === 'practice' ? 'block' : 'hidden'}
            >
              <PracticeMode
                isActive={currentTab === 'practice'}
                analyticsVisitActive={!showTourModal && !isAuthResolving}
                pyqScore={player.pyqScore || 0}
                category={practiceFilters.category}
                exam={practiceFilters.exam}
                subExams={practiceFilters.subExams}
                year={practiceFilters.year ?? null}
                onFilterChange={handleUpdatePracticeFilter}
                onUpdatePyqScore={handleUpdatePyqScore}
                onBookmarkQuestion={handleBookmarkQuestion}
                onOpenAiTutor={handleOpenAiTutor}
                onOpenStats={() => {
                  soundManager.playTap();
                  setShowStatsModal(true);
                }}
                onSolveQuestion={handleRecordQuestionSolved}
                onRecordMistake={handleRecordMistake}
                bookmarkedIds={bookmarkedIds}
                onStartYearMistakesDrill={(questions, title) => {
                  setActiveSscTop100Category(null);
                  setPracticeCustomBadge('YEAR MISTAKES');
                  setPracticeModeBannerTitle(title);
                  setPracticeCustomQueue(questions);
                }}
                isPremium={subscription.isPremium}
                isAdmin={isUserAdmin(currentUser?.email)}
                currentUser={currentUser}
                onUserChange={handleUserAuthChange}
                customTargetQueue={practiceCustomQueue}
                customSessionTitle={practiceModeBannerTitle}
                customInitialIndex={activeSscTop100Category ? sscTop100InitialIndex : 0}
                customInitialCorrectCount={activeSscTop100Category ? sscTop100InitialCorrect : 0}
                customBadge={activeSscTop100Category ? 'SSC TOP 100' : (practiceCustomBadge || (practiceCustomQueue ? 'WEAK AREAS DRILL' : null))}
                attemptSource={activeSscTop100Category ? 'ssc_top100' : (practiceCustomQueue ? 'weak_areas' : 'practice')}
                onCustomQueueQuestionAnswered={(q, isCorrect, index) => {
                  if (activeSscTop100Category) {
                    recordSscTop100Answer(
                      currentUser?.uid || player.id,
                      activeSscTop100Category,
                      q.id,
                      isCorrect,
                      index
                    );
                  }
                }}
                onCustomDrillCompleted={(results) => {
                  if (activeSscTop100Category) {
                    const cat = activeSscTop100Category;
                    const effectiveCorrect = Math.min(100, (sscTop100InitialCorrect || 0) + results.filter(r => r.isCorrect).length);
                    const mistakeCount = Math.max(0, 100 - effectiveCorrect);
                    const accuracy = Math.round((effectiveCorrect / 100) * 100);
                    const score = (effectiveCorrect * 10) - (mistakeCount * 2);

                    // GA4: top100_complete and practice_complete for SSC Top 100
                    trackTop100Complete(cat, effectiveCorrect, accuracy);
                    trackPracticeComplete({
                      practice_type: 'ssc_top100',
                      questions_answered: 100,
                      correct_count: effectiveCorrect,
                      accuracy,
                    });

                    markSscTop100CategoryCompleted(currentUser?.uid || player.id, cat);

                    setSscTop100SummaryData({
                      category: cat,
                      score,
                      accuracy,
                      mistakeCount,
                      totalSolved: 100,
                    });
                    setShowSscTop100CompletionModal(true);
                  }
                }}
                onRestartCustomDrill={async () => {
                  if (activeSscTop100Category) {
                    const cat = activeSscTop100Category;
                    const uid = currentUser?.uid || player.id;
                    await sscTop100Service.resetUserProgress(uid, cat);
                    handleStartSscTop100Drill(cat, 0, 0);
                  } else if (practiceCustomQueue) {
                    saveStoredActiveDrill(null);
                    const exam = (player.targetExam as ExamType) || 'SSC_CGL';
                    const freshAnalytics = calculateMentorAnalytics('week', player, streak, savedWords);
                    const drillQuestions = buildWeakAreasDrillQuestions(freshAnalytics, exam, 10);
                    const weakName = freshAnalytics.weakestCategory
                      ? freshAnalytics.categoryStats[freshAnalytics.weakestCategory]?.name
                      : 'Priority Vocab';
                    setPracticeCustomBadge('WEAK AREAS DRILL');
                    setPracticeCustomQueue(drillQuestions);
                    setPracticeModeBannerTitle(`Weak Areas Drill · ${weakName}`);
                  }
                }}
                onReviewMistakes={() => {
                  setPracticeCustomQueue(null);
                  setPracticeModeBannerTitle(null);
                  setPracticeCustomBadge(null);
                  saveStoredActiveDrill(null);
                  setActiveSscTop100Category(null);
                  setSscTop100InitialIndex(0);
                  setSscTop100InitialCorrect(0);
                  setCurrentTab('mistakes');
                }}
                onExitCustomQueue={() => {
                  setPracticeCustomQueue(null);
                  setPracticeModeBannerTitle(null);
                  setPracticeCustomBadge(null);
                  saveStoredActiveDrill(null);
                  const wasTop100 = activeSscTop100Category !== null;
                  setActiveSscTop100Category(null);
                  setSscTop100InitialIndex(0);
                  setSscTop100InitialCorrect(0);
                  setCurrentTab(wasTop100 ? 'arena' : 'ai_coach');
                }}
                showFilterGuidance={shouldShowPyqFilterGuidance}
                onFilterGuidanceDismissed={() => {
                  setShouldShowPyqFilterGuidance(false);
                  try {
                    localStorage.setItem('vocabclash_filter_guided_completed_v1', 'true');
                  } catch {}
                }}
              />
            </div>

            {currentTab === 'leaderboard' && (
              <LeaderboardView
                player={player}
                isPremium={subscription.isPremium}
                savedWords={savedWords}
                onSaveMistakeToVault={handleRecordMistake}
                onToggleBookmarkQuestion={handleBookmarkQuestion}
                onStartDueRevision={handleStartDueRevision}
                onChallengeCompleted={() => {
                  const uid = currentUser?.uid ?? null;
                  const floor = computeVerifiedTodaySolvedFloor(uid);
                  const { state: reconciledTarget } = reconcileDailyTargetFloor(floor, uid, { immediateSync: true });
                  if (uid) {
                    flushDailyTargetToCloud(uid, reconciledTarget).catch(() => {});
                  }
                }}
                onLpUpdated={() => {
                  if (currentUser?.uid) {
                    fetchUserDataFromFirestore(currentUser.uid, 3000).then(fresh => {
                      if (fresh?.player?.rankPoints && fresh.player.rankPoints !== player.rankPoints) {
                        const newLp = Math.max(player.rankPoints, fresh.player.rankPoints);
                        const updated = { ...player, rankPoints: newLp };
                        setPlayer(updated);
                        rankStore.updatePlayer(updated);
                      }
                    }).catch(() => {});
                  }
                }}
              />
            )}

            {currentTab === 'mistakes' && (
              <MistakeVault
                savedWords={savedWords}
                userId={currentUser?.uid || player.id}
                onRemoveWord={handleRemoveSavedWord}
                onToggleUserSaved={handleToggleUserSaved}
                onOpenAiTutor={handleOpenAiTutor}
                onGoToArena={() => handleNavigateTab('arena', { skipAdBreak: true })}
                onGoToPractice={() => handleNavigateTab('practice', { skipAdBreak: true })}
              />
            )}

            {currentTab === 'ai_coach' && (
              <AiTutorTab
                player={player}
                streak={streak}
                savedWords={savedWords}
                subscription={subscription}
                onStartTargetedPractice={(drillQuestions, title) => {
                  setActiveSscTop100Category(null);
                  setSscTop100InitialIndex(0);
                  setSscTop100InitialCorrect(0);
                  setPracticeCustomBadge('WEAK AREAS DRILL');
                  saveStoredActiveDrill(null);
                  setPracticeCustomQueue(drillQuestions);
                  setPracticeModeBannerTitle(title);
                  setCurrentTab('practice');
                }}
                onOpenUpgradeModal={() => openPremiumModal('ai_coach')}
                onBookmarkQuestion={handleBookmarkQuestion}
              />
            )}
          </>
        )}
      </main>

      {/* Play Mode Selection Modal (Online Ranked vs Play with Friend) */}
      {showPlayModeModal && (
        <PlayModeSelectorModal
          player={player}
          selectedCategory={selectedCategory}
          selectedExam={selectedExam}
          currentUser={currentUser}
          onSelectPlayOnline={() => {
            setShowPlayModeModal(false);
            handleStartMatchmaking(player.matchesPlayed === 0 ? 'quick_duel' : '1v1_ranked');
          }}
          onSelectPlayWithFriend={() => {
            setShowPlayModeModal(false);
            setFriendLobbyInitialCode('');
            setShowFriendLobbyModal(true);
          }}
          onClose={() => setShowPlayModeModal(false)}
        />
      )}

      {/* Custom 6-Digit Friend Lobby Modal */}
      {showFriendLobbyModal && (
        <FriendLobbyModal
          player={player}
          currentUser={currentUser}
          initialCategory={selectedCategory}
          initialExam={selectedExam}
          initialCode={friendLobbyInitialCode}
          onUserChange={handleUserAuthChange}
          onSelectPlayOnline={() => {
            setShowFriendLobbyModal(false);
            setFriendLobbyInitialCode('');
            handleStartMatchmaking(player.matchesPlayed === 0 ? 'quick_duel' : '1v1_ranked');
          }}
          onClose={() => {
            setShowFriendLobbyModal(false);
            setFriendLobbyInitialCode('');
          }}
          onStartMatch={(opponent, questions, roomId) => {
            setShowFriendLobbyModal(false);
            setFriendLobbyInitialCode('');
            setMatchMode('1v1_ranked');
            handleReadyToFight(opponent, true, questions, roomId);
          }}
        />
      )}

      {/* Matchmaking Radar Modal */}
      {isMatchmaking && (
        <MatchmakingModal
          player={player}
          initialBotOpponent={matchedOpponent || generateMatchedOpponent(player.rankPoints, selectedExam, {
            accuracyRate: player.accuracyRate,
            matchesPlayed: player.matchesPlayed,
            pyqScore: player.pyqScore,
          })}
          mode={matchMode}
          category={selectedCategory}
          exam={selectedExam}
          onCancel={() => setIsMatchmaking(false)}
          onReadyToFight={handleReadyToFight}
          onPlayOffline={() => {
            setIsMatchmaking(false);
            setCurrentTab('practice');
          }}
        />
      )}

      {/* 1v1 Offline Warning Modal */}
      {showOfflineWarningModal && (
        <OfflineWarningModal
          onClose={() => setShowOfflineWarningModal(false)}
          onPlayOfflineDrill={() => {
            setShowOfflineWarningModal(false);
            setCurrentTab('practice');
          }}
          onOpenMistakeVault={() => {
            setShowOfflineWarningModal(false);
            setCurrentTab('mistakes');
          }}
          onConnectionRestored={() => {
            setShowOfflineWarningModal(false);
          }}
        />
      )}

      {/* AI Tutor Deep Dive Modal */}
      {showAiModal && (
        <AiTutorModal
          question={activeAiQuestion}
          onClose={() => setShowAiModal(false)}
          isPremium={subscription.isPremium}
        />
      )}

      {/* Aspirant Profile Modal with Google Auth & Cloud Sync */}
      {showProfileModal && (
        <ProfileModal
          player={player}
          subscription={subscription}
          dailyStreak={streak}
          currentUser={currentUser}
          isSyncing={isSyncing}
          onClose={() => {
            setShowProfileModal(false);
            if (resumeOnboardingAfterProfileCloseRef.current && !currentUser) {
              resumeOnboardingAfterProfileCloseRef.current = false;
              setShowTourModal(true);
            }
          }}
          onUpdatePlayer={handleUpdatePlayerProfile}
          onResetStats={handleResetStats}
          onOpenPremium={() => {
            setShowProfileModal(false);
            openPremiumModal('profile_modal');
          }}
          onOpenStreak={() => {
            setShowProfileModal(false);
            setShowStreakModal(true);
          }}
          onOpenStats={() => {
            setShowProfileModal(false);
            setShowStatsModal(true);
          }}
          onOpenTour={() => {
            setShowProfileModal(false);
            setOnboardingEntryPoint('manual');
            setShowTourModal(true);
          }}
          onOpenAppGuide={() => {
            setShowProfileModal(false);
            setShowAppGuideModal(true);
          }}
          onOpenBattleAnalytics={() => {
            setShowProfileModal(false);
            setShowBattleAnalytics(true);
            if (typeof window !== 'undefined') {
              window.history.pushState(null, '', '/admin/analytics');
            }
          }}
          onOpenEditProfile={() => {
            setShowProfileModal(false);
            setEditProfileReturnToProfile(true);
            setShowEditProfileModal(true);
          }}
          onUserChange={handleUserAuthChange}
          onManualSync={handleManualSync}
          onSignOut={handleSignOutUser}
        />
      )}

      {/* 🎯 Direct Edit Profile & Target Exam Modal (linked to CadreRankCard and ProfileModal) */}
      {showEditProfileModal && (
        <EditProfileModal
          player={player}
          currentUser={currentUser}
          onClose={() => {
            setShowEditProfileModal(false);
            if (editProfileReturnToProfile) {
              setEditProfileReturnToProfile(false);
              setShowProfileModal(true);
            }
          }}
          onUpdatePlayer={handleUpdatePlayerProfile}
        />
      )}

      {/* 🔥 SSC TOP 100 100-Question Completion Modal */}
      {showSscTop100CompletionModal && sscTop100SummaryData && (
        <SscTop100CompletionModal
          category={sscTop100SummaryData.category}
          score={sscTop100SummaryData.score}
          accuracy={sscTop100SummaryData.accuracy}
          mistakeCount={sscTop100SummaryData.mistakeCount}
          totalSolved={sscTop100SummaryData.totalSolved}
          onClose={() => setShowSscTop100CompletionModal(false)}
          onReviewMistakes={() => {
            setShowSscTop100CompletionModal(false);
            setPracticeCustomQueue(null);
            setPracticeModeBannerTitle(null);
            setActiveSscTop100Category(null);
            setSscTop100InitialIndex(0);
            setCurrentTab('mistakes');
          }}
          onReturnToArena={() => {
            setShowSscTop100CompletionModal(false);
            setPracticeCustomQueue(null);
            setPracticeModeBannerTitle(null);
            setActiveSscTop100Category(null);
            setSscTop100InitialIndex(0);
            setCurrentTab('arena');
          }}
          onRestartCategory={async () => {
            setShowSscTop100CompletionModal(false);
            const cat = sscTop100SummaryData.category;
            const uid = currentUser?.uid || player.id;
            await sscTop100Service.resetUserProgress(uid, cat);
            handleStartSscTop100Drill(cat, 0, 0);
          }}
        />
      )}

      {/* Performance & Daily Accuracy Analytics Dashboard Modal */}
      {showStatsModal && (
        <UserStatsModal
          isOpen={showStatsModal}
          onClose={() => setShowStatsModal(false)}
          player={player}
          dailyStreak={streak}
          subscription={subscription}
          onOpenAuth={() => {
            setShowStatsModal(false);
            setShowProfileModal(true);
          }}
          onNavigateToPractice={() => {
            setShowStatsModal(false);
            handleNavigateTab('practice', { skipAdBreak: true });
          }}
          onNavigateToMistakes={() => {
            setShowStatsModal(false);
            handleNavigateTab('mistakes', { skipAdBreak: true });
          }}
        />
      )}

      {/* Personalized First-Time User Onboarding & 5-Question Intro Quiz */}
      <PersonalizedOnboardingFlow
        isOpen={showTourModal}
        isSignedIn={Boolean(currentUser && !currentUser.isAnonymous)}
        entryPoint={onboardingEntryPoint}
        initialSelectedExams={player.preferredExams}
        initialDailyGoal={getDailyTargetState(currentUser?.uid).targetQuestions}
        backHandlerRef={onboardingBackHandlerRef}
        onOpenSignIn={() => {
          resumeOnboardingAfterProfileCloseRef.current = true;
          setShowTourModal(false);
          setShowProfileModal(true);
        }}
        onSavePreferences={async (payload: OnboardingSavePayload): Promise<OnboardingSaveResult> => {
          const nextNormalized = normalizeSubExamSelection(
            payload.practiceFilterExam,
            deriveSubExamsFromExamType(payload.practiceFilterExam)
          );
          const nextFilters = {
            category: (practiceFilters.category || 'mixed') as QuestionCategory | 'mixed',
            exam: nextNormalized.canonicalExam,
            subExams: nextNormalized.subExams,
          };

          // 1. Update player targetExam, preferredExams & practiceFilters without altering LP/rank/tier/level
          let updatedPlayerSnapshot: PlayerProfile | null = null;
          setPlayer((prev) => {
            const next: PlayerProfile = {
              ...prev,
              targetExam: payload.targetExam,
              preferredExams: payload.selectedExams,
              practiceFilters: nextFilters,
            };
            updatedPlayerSnapshot = next;
            rankStore.updatePlayer(next);
            return next;
          });

          // 2. Sync PYQ Drill, Arena & Top 100 exam filter preferences
          setSelectedExam(payload.practiceFilterExam);
          setPracticeFilters(nextFilters);
          saveStoredPyqFilterPreferences(nextFilters);
          if (typeof window !== 'undefined') {
            try {
              localStorage.setItem('vocabclash_user_chosen_target_exam', payload.targetExam);
              localStorage.setItem('vocabclash_pyq_filter_pref', JSON.stringify(nextFilters));
            } catch {}
          }

          // 3. Apply Daily Target goal via existing dailyTargetManager (preserves solved progress & rewards)
          saveDailyTargetConfig({ targetQuestions: payload.dailyGoal }, currentUser?.uid);

          // 4. Persist onboarding completion locally
          saveStoredOnboardingState(payload.onboardingState, currentUser?.uid);

          // 5. Targeted Firestore merge write for authenticated users (never overwrites LP/streak/vault)
          if (currentUser?.uid && !currentUser.isAnonymous) {
            try {
              await saveOnboardingPreferencesToFirestore(currentUser.uid, {
                targetExam: payload.targetExam,
                preferredExams: payload.selectedExams,
                practiceFilters: nextFilters,
                onboarding: payload.onboardingState,
              });
              if (updatedPlayerSnapshot) {
                syncUserToLeaderboard(updatedPlayerSnapshot, currentUser.uid).catch(() => {});
              }
            } catch (err: any) {
              return {
                cloudSyncFailed: true,
                errorMessage:
                  err?.message ||
                  'Saved locally, but cloud sync could not connect right now. Tap Retry to sync.',
              };
            }
          }

          return { cloudSyncFailed: false };
        }}
        onSkipOnboarding={async (_step: OnboardingStep) => {
          const currentTargetGoal = getDailyTargetState(currentUser?.uid).targetQuestions;
          const skippedState = {
            version: ONBOARDING_VERSION,
            completed: false,
            skipped: true,
            completedAt: null,
            skippedAt: Date.now(),
            selectedExams: (player.preferredExams?.length ? player.preferredExams : ['ALL']) as ExamType[],
            primaryExam: (player.preferredExams?.[0] || 'ALL') as ExamType,
            dailyGoal: currentTargetGoal,
            introQuizCompleted: false,
          };
          saveStoredOnboardingState(skippedState, currentUser?.uid);
          setShowTourModal(false);

          if (currentUser?.uid && !currentUser.isAnonymous) {
            saveOnboardingPreferencesToFirestore(currentUser.uid, {
              targetExam: player.targetExam,
              preferredExams: player.preferredExams,
              practiceFilters,
              onboarding: skippedState,
            }).catch(() => {});
          }
        }}
        onIntroQuizAnswer={(question, isCorrect) => {
          // Record into existing stats, streak, daily target, PYQ score, and Mistake Vault ONLY on actual answers
          recordQuestionAttempt({
            isCorrect,
            category: question.category,
            pyqPoints: isCorrect ? 10 : -2,
            questionId: question.id,
            conceptKey: question.conceptKey || question.wordOrPhrase,
            source: 'practice',
          });
          triggerGlobalQuestionSolved();
          handleUpdatePyqScore(isCorrect ? 10 : -2);
          if (!isCorrect) {
            handleRecordMistake(question);
          }
        }}
        onIntroQuizCompleted={(summary) => {
          const existing = getStoredOnboardingState(currentUser?.uid);
          const resolved = resolveOnboardingExamPreferences(summary.selectedExams);
          const updatedState = {
            version: ONBOARDING_VERSION,
            completed: true,
            skipped: false,
            completedAt: existing?.completedAt || Date.now(),
            skippedAt: null,
            selectedExams: resolved.selectedExams,
            primaryExam: resolved.primaryExam,
            dailyGoal: summary.dailyGoal,
            introQuizCompleted: true,
            introQuizScore: summary.score,
            introQuizTotal: summary.total,
          };
          saveStoredOnboardingState(updatedState, currentUser?.uid);
          if (currentUser?.uid && !currentUser.isAnonymous) {
            saveOnboardingPreferencesToFirestore(currentUser.uid, {
              targetExam: resolved.targetExam,
              preferredExams: resolved.selectedExams,
              practiceFilters: {
                category: (practiceFilters.category || 'mixed') as QuestionCategory | 'mixed',
                exam: resolved.practiceFilterExam,
                subExams: deriveSubExamsFromExamType(resolved.practiceFilterExam),
              },
              onboarding: updatedState,
            }).catch(() => {});
          }
          // Enable existing non-intrusive contextual notification opt-in after completing first practice
          notificationService.markMeaningfulPracticeCompleted();
        }}
        onFinishToDashboard={() => {
          setShowTourModal(false);
          if (isViewingTop100) setIsViewingTop100(false);
          setCurrentTab('arena');
        }}
        onFinishToPyqDrill={() => {
          setShowTourModal(false);
          if (isViewingTop100) setIsViewingTop100(false);
          setCurrentTab('practice');
        }}
      />

      {/* Official App Guide & Rules Modal */}
      <AppGuideModal
        isOpen={showAppGuideModal}
        onClose={() => setShowAppGuideModal(false)}
        onNavigate={(tab) => {
          setShowAppGuideModal(false);
          handleNavigateTab(tab, { skipAdBreak: true });
        }}
        onStart1v1={() => {
          setShowAppGuideModal(false);
          handleStartMatchmaking('1v1_ranked');
        }}
        onStartFriendLobby={() => {
          setShowAppGuideModal(false);
          setFriendLobbyInitialCode('');
          handleOpenFriendLobbyModal();
        }}
        onStartDailyChallenge={() => {
          setShowAppGuideModal(false);
          handleStartMatchmaking('daily_challenge');
        }}
        onStartSpeedBlitz={() => {
          setShowAppGuideModal(false);
          handleStartMatchmaking('quick_duel');
        }}
      />

      {/* VIP Premium Subscription Modal */}
      {showPremiumModal && (
        <PremiumModal
          subscription={subscription}
          player={player}
          currentUser={currentUser}
          currentUserEmail={currentUser?.email || undefined}
          entryPoint={premiumEntryPoint}
          onClose={() => setShowPremiumModal(false)}
          onUpdateSubscription={updated => {
            clearSubscriptionTimeoutRelease();
            const effective = resolveEffectiveSubscription(updated);
            const nextStatus: SubscriptionEntitlementStatus = effective.isPremium ? 'confirmed_vip' : 'confirmed_free';
            setSubscription(effective);
            subscriptionStatusRef.current = nextStatus;
            setSubscriptionStatus(nextStatus);
            subscriptionHydratedRef.current = true;
            setSubscriptionHydrated(true);
            if (effective.isPremium) {
              markStudyBreakClosed();
              setShowHouseAdModal(false);
            }
          }}
          onOpenProfile={() => {
            setShowPremiumModal(false);
            setShowProfileModal(true);
          }}
          onUserChange={handleUserAuthChange}
        />
      )}

      {/* Daily Streak Tracker Modal with Automated Question-Based Logic */}
      {showStreakModal && (
        <StreakModal
          streak={streak}
          uid={currentUser?.uid}
          onClose={() => setShowStreakModal(false)}
          onUpdateStreak={updated => {
            setStreak(updated);
            if (currentUser?.uid) {
              if (streakHydratedUidRef.current === currentUser.uid) {
                saveStreakState(updated, currentUser.uid);
              }
            } else {
              saveStreakState(updated, null);
            }
          }}
          onAddLP={handleAddLP}
          onGoToPractice={() => {
            setShowStreakModal(false);
            setCurrentTab('practice');
          }}
        />
      )}

      {/* VocabClash House Interstitial (Web Primary & Android Fallback) */}
      {showHouseAdModal && subscriptionHydrated && !subscription.isPremium && (
        <HouseInterstitialModal
          onClose={() => {
            markStudyBreakClosed();
            setShowHouseAdModal(false);
          }}
          onOpenPremium={() => {
            markStudyBreakClosed();
            setShowHouseAdModal(false);
            openPremiumModal('house_interstitial');
          }}
          isPremium={subscription.isPremium}
        />
      )}

      {/* 10-Minute Interstitial AdSense Modal (Fallback when USE_HOUSE_INTERSTITIAL is false on Web) */}
      {!USE_HOUSE_INTERSTITIAL && ADS_ENABLED && showAdModal && subscriptionHydrated && !subscription.isPremium && (
        <InterstitialAdModal
          onClose={() => setShowAdModal(false)}
          onOpenPremium={() => {
            setShowAdModal(false);
            openPremiumModal('interstitial_ad');
          }}
        />
      )}

      {/* 5-Day Mobile App Google Play Store Rating Prompt */}
      <PlayStoreReviewModal
        isOpen={showPlayStoreReviewModal && !matchState}
        activeDaysCount={playStoreReviewActiveDays || getPlayStoreReviewState().activeDates.length}
        onRateNow={async () => {
          setShowPlayStoreReviewModal(false);
          await acceptPlayStoreReviewAndOpenStore();
        }}
        onLater={() => {
          snoozePlayStoreReview();
          setShowPlayStoreReviewModal(false);
        }}
        onNo={() => {
          declinePlayStoreReview();
          setShowPlayStoreReviewModal(false);
        }}
        onDismissBackdrop={() => {
          snoozePlayStoreReview();
          setShowPlayStoreReviewModal(false);
        }}
      />

      {/* Private Admin PDF PYQ Importer Portal */}
      {showAdminImporter && (
        <AdminPyqImporter
          userEmail={currentUser?.email || null}
          onClose={() => {
            setShowAdminImporter(false);
            if (typeof window !== 'undefined' && window.location.hash.includes('admin-pyq')) {
              window.location.hash = '';
            }
          }}
          onOpenArticles={() => {
            setShowAdminImporter(false);
            setShowAdminArticles(true);
            setAdminArticleMode('dashboard');
            if (typeof window !== 'undefined') {
              window.history.pushState(null, '', '/admin/articles');
            }
          }}
          onOpenAnalytics={() => {
            setShowAdminImporter(false);
            setShowBattleAnalytics(true);
            if (typeof window !== 'undefined') {
              window.history.pushState(null, '', '/admin/analytics');
            }
          }}
          onOpenShareableChallenge={openShareableChallenge}
        />
      )}

      {/* Phase A Foreground Notification Banner (Single Coordinated Display) */}
      <ForegroundNotificationToast banner={notifSnapshot.foregroundBanner} />

      {/* Phase A Contextual Delayed Permission Prompt (Never interrupts active sessions) */}
      <NotificationPermissionPrompt visible={notifSnapshot.shouldShowPermissionPrompt} />

      {/* Phase A Secure Admin Push Test Console Modal (Strict Verified Admin Only) */}
      {showAdminPushModal &&
        currentUser?.emailVerified &&
        currentUser?.email?.toLowerCase() === 'nathchinmoy777@gmail.com' && (
          <AdminNotificationSender
            isModal
            onClose={() => setShowAdminPushModal(false)}
          />
        )}

      {/* 1v1 Battle Analytics & Funnel Dashboard Modal */}
      {showBattleAnalytics && (
        <div className="fixed inset-0 z-50 bg-slate-950/90 backdrop-blur-md overflow-y-auto flex items-start justify-center p-2 sm:p-6 animate-in fade-in duration-200">
          <div className="w-full max-w-6xl bg-slate-900 border border-slate-800 rounded-3xl overflow-hidden shadow-2xl my-4">
            <BattleAnalyticsDashboard 
              onClose={() => {
                setShowBattleAnalytics(false);
                if (typeof window !== 'undefined' && (window.location.pathname.includes('/admin/analytics') || window.location.hash.includes('admin-analytics'))) {
                  window.history.pushState(null, '', '/');
                }
              }}
            />
          </div>
        </div>
      )}

      {/* Due Mistake Revision Session Modal */}
      {showDueRevisionModal && (
        <DueRevisionSessionModal
          isOpen={showDueRevisionModal}
          dueWords={dueRevisionWords}
          onClose={() => setShowDueRevisionModal(false)}
          onSessionFinished={() => {
            if (typeof window !== 'undefined') {
              window.dispatchEvent(new CustomEvent('user-stats-updated'));
            }
          }}
        />
      )}

      {/* Option-Based Mistake Redemption Quiz Modal */}
      {showMistakeQuizModal && (
        <MistakeQuizModal
          isOpen={showMistakeQuizModal}
          savedWords={savedWords}
          onClose={() => setShowMistakeQuizModal(false)}
          onRewardLP={handleRewardLP}
          onRemoveWord={handleRemoveSavedWord}
          onRecordMistake={handleRecordMistake}
          onNavigateTab={(tab) => handleNavigateTab(tab, { skipAdBreak: true })}
          onStartMatchmaking={handleStartMatchmaking}
          onSessionFinished={() => {
            if (typeof window !== 'undefined') {
              window.dispatchEvent(new CustomEvent('user-stats-updated'));
            }
          }}
        />
      )}

      {/* Android Bottom Navigation Bar (Hidden during active match and on desktop screens) */}
      {!matchState && (
        <BottomNavBar
          currentTab={currentTab}
          onSelectTab={handleNavigateTab}
          mistakeCount={activeMistakeCount}
        />
      )}
      </div>
    </AndroidDeviceShell>
  );
}
