/**
 * Google Analytics 4 (GA4) Central Tracking Service for VocabClash SPA
 * 
 * Measurement ID: G-GRSQYTY5W1
 * 
 * Guiding Principles:
 * 1. Safe & Resilient: Analytics failures NEVER throw or break the application.
 * 2. Clean & Non-invasive: No sensitive user data (PII, UID, email, full question text, codes) is ever sent.
 * 3. Strictly De-duplicated: No duplicate page views or spam events on re-renders, route hydration, or component mounts.
 * 4. Development-safe Debugging: Sends `debug_mode: true` when debugging so events stream into GA4 DebugView.
 */

import {
  AnalyticsUserType,
  AnalyticsAuthIdentity,
  isValidAnalyticsUserType,
  readCachedAnalyticsUserType,
  writeCachedAnalyticsUserType,
  resolveAnalyticsUserTypeFromUid,
  resolveAnalyticsUserType,
} from '../config/analyticsIdentityConfig';

export type { AnalyticsUserType, AnalyticsAuthIdentity };

declare global {
  interface Window {
    dataLayer?: any[];
    gtag?: (...args: any[]) => void;
  }
}

export const GA_MEASUREMENT_ID = 'G-GRSQYTY5W1';

export type PracticeType = 'pyq_drill' | 'ssc_top100' | 'daily_sprint' | '1v1';
export type CategoryType = 'synonyms' | 'antonyms' | 'ows' | 'idioms' | 'mixed';
export type ExamFamilyType = 'all' | 'ssc' | 'dsssb' | 'banking' | 'defence';

const LAST_ACTIVE_UID_STORAGE_KEY = 'vocabclash_last_active_user_uid';

let currentAnalyticsUserType: AnalyticsUserType | null = null;
let isAnalyticsUserTypeInitialized = false;

function dispatchGtagUserProperty(userType: AnalyticsUserType): void {
  if (typeof window === 'undefined') return;
  const userPropertiesPayload = { user_type: userType };

  if (typeof window.gtag === 'function') {
    window.gtag('set', 'user_properties', userPropertiesPayload);
    return;
  }

  if (Array.isArray(window.dataLayer)) {
    const enqueueGtagCommand = function (..._args: any[]) {
      // gtag.js expects native Arguments objects in window.dataLayer
      window.dataLayer!.push(arguments);
    };
    enqueueGtagCommand('set', 'user_properties', userPropertiesPayload);
  }
}

/**
 * Returns the currently active GA4 `user_type` classification.
 */
export function getCurrentAnalyticsUserType(): AnalyticsUserType {
  return currentAnalyticsUserType ?? readCachedAnalyticsUserType();
}

/**
 * Sets the GA4 `user_type` user property ('founder' | 'tester' | 'customer').
 * Updates user properties via gtag('set', 'user_properties', ...) without
 * re-calling gtag('config', ...) so no duplicate page views or sessions occur.
 */
export function setAnalyticsUserType(
  userType: AnalyticsUserType,
  options?: { force?: boolean }
): AnalyticsUserType {
  const safeUserType: AnalyticsUserType = isValidAnalyticsUserType(userType)
    ? userType
    : 'customer';

  writeCachedAnalyticsUserType(safeUserType);

  if (!options?.force && currentAnalyticsUserType === safeUserType) {
    return safeUserType;
  }

  currentAnalyticsUserType = safeUserType;

  try {
    if (typeof window === 'undefined') return safeUserType;

    dispatchGtagUserProperty(safeUserType);

    if (isAnalyticsDebugMode()) {
      console.log(
        `%c[GA4 UserProperty] %cuser_type = ${safeUserType}`,
        'background: #0891b2; color: white; padding: 2px 6px; border-radius: 4px; font-weight: bold;',
        'color: #06b6d4; font-weight: bold;'
      );
    }
  } catch (err) {
    console.warn('[Analytics] setAnalyticsUserType suppressed error:', err);
  }

  return safeUserType;
}

/**
 * Initializes `user_type` as early as possible during app boot (both Web & Capacitor Android),
 * before Firebase Auth finishes async restoration and before the first virtual page_view fires.
 */
export function initializeAnalyticsUserType(
  initialUser?: AnalyticsAuthIdentity | null
): AnalyticsUserType {
  if (typeof window === 'undefined') {
    return 'customer';
  }

  if (initialUser) {
    isAnalyticsUserTypeInitialized = true;
    return setAnalyticsUserType(resolveAnalyticsUserType(initialUser));
  }

  if (isAnalyticsUserTypeInitialized && currentAnalyticsUserType) {
    return currentAnalyticsUserType;
  }

  let initialType: AnalyticsUserType = 'customer';
  try {
    const lastActiveUid = window.localStorage.getItem(LAST_ACTIVE_UID_STORAGE_KEY);
    if (lastActiveUid && lastActiveUid.trim().length > 0) {
      initialType = resolveAnalyticsUserTypeFromUid(lastActiveUid);
    } else {
      initialType = 'customer';
    }
  } catch {
    initialType = readCachedAnalyticsUserType();
  }

  isAnalyticsUserTypeInitialized = true;
  return setAnalyticsUserType(initialType, { force: true });
}

/**
 * Updates GA4 `user_type` whenever Firebase Authentication state changes,
 * an account switch occurs, or the user logs out.
 * Never transmits email addresses, names, or raw Firebase UIDs to GA4.
 */
export function syncAnalyticsUserTypeFromAuth(
  user?: AnalyticsAuthIdentity | null
): AnalyticsUserType {
  isAnalyticsUserTypeInitialized = true;
  const resolvedType = resolveAnalyticsUserType(user);
  return setAnalyticsUserType(resolvedType);
}

/**
 * Checks if debug mode is active for GA4 DebugView.
 * Requires explicit opt-in via URL query params or localStorage so localhost/preview traffic stays clean.
 */
export function isAnalyticsDebugMode(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    const search = window.location.search || '';
    return (
      search.includes('debug_mode=true') ||
      search.includes('analytics_debug=1') ||
      search.includes('ga_debug=true') ||
      search.includes('ga_debug=1') ||
      localStorage.getItem('vocabclash_analytics_debug') === 'true' ||
      localStorage.getItem('vocabclash_ga_debug') === '1'
    );
  } catch {
    return false;
  }
}

/**
 * Strips PII, authentication credentials, and excessive question text from event params.
 */
const SENSITIVE_KEY_PATTERNS = [
  'email',
  'useremail',
  'user_email',
  'phone',
  'fullname',
  'name',
  'displayname',
  'uid',
  'userid',
  'user_id',
  'firebaseuid',
  'roomcode',
  'room_code',
  'friendcode',
  'friend_code',
  'code',
  'password',
  'token',
  'orderid',
  'order_id',
  'paymentid',
  'payment_id',
  'purchasetoken',
  'purchase_token',
  'signature',
  'receipt',
  'contact',
  'rawerror',
  'raw_error',
  'errormessage',
  'error_message',
  'question_text',
  'questiontext',
  'question_content',
  'search_query',
  'searchtext',
];

const SAFE_NON_PII_KEYS = new Set(['exam_name', 'examname']);

function sanitizeParams(params?: Record<string, any>): Record<string, any> {
  if (!params) return {};
  const cleaned: Record<string, any> = {};

  for (const [key, val] of Object.entries(params)) {
    const normalizedKey = key.toLowerCase().replace(/[-_]/g, '');
    const isExplicitlySafe = SAFE_NON_PII_KEYS.has(key.toLowerCase()) || SAFE_NON_PII_KEYS.has(normalizedKey);
    const isSensitive = !isExplicitlySafe && SENSITIVE_KEY_PATTERNS.some(p => normalizedKey.includes(p.replace(/[-_]/g, '')));

    if (isSensitive) {
      continue;
    }

    if (typeof val === 'string') {
      // Guard against accidental emails
      if (val.includes('@') && val.includes('.')) {
        continue;
      }
      cleaned[key] = val.slice(0, 100); // Cap string length
    } else if (typeof val === 'number' || typeof val === 'boolean') {
      cleaned[key] = val;
    }
  }

  return cleaned;
}

/**
 * Generic safe event dispatcher
 */
export function trackEvent(eventName: string, params?: Record<string, any>): void {
  try {
    if (typeof window === 'undefined') return;
    if (typeof navigator !== 'undefined' && navigator.onLine === false) return;

    const safeParams = sanitizeParams(params);
    const isDebug = isAnalyticsDebugMode();

    if (isDebug) {
      safeParams.debug_mode = true;
      console.log(
        `%c[GA4 Event] %c${eventName}`,
        'background: #3b82f6; color: white; padding: 2px 6px; border-radius: 4px; font-weight: bold;',
        'color: #0284c7; font-weight: bold;',
        safeParams
      );
    }

    if (typeof window.gtag === 'function') {
      window.gtag('event', eventName, safeParams);
    } else if (Array.isArray(window.dataLayer)) {
      window.dataLayer.push({
        event: eventName,
        ...safeParams,
      });
    }
  } catch (err) {
    // Analytics failure must never break user experience
    console.warn('[Analytics] trackEvent suppressed error:', err);
  }
}

/**
 * Tracks virtual SPA page_view without sending duplicate events for the same path.
 */
let lastTrackedPath: string | null = null;

export function trackPageView(pagePath: string, pageTitle: string, pageLocation?: string): void {
  try {
    if (typeof window === 'undefined') return;
    if (typeof navigator !== 'undefined' && navigator.onLine === false) return;

    const normalizedPath = pagePath.startsWith('/') ? pagePath : `/${pagePath}`;

    // Prevent duplicate page_view events for the same route
    if (lastTrackedPath === normalizedPath) {
      return;
    }
    lastTrackedPath = normalizedPath;

    const location = pageLocation || (window.location.origin + normalizedPath);
    const isDebug = isAnalyticsDebugMode();

    const payload: Record<string, any> = {
      page_path: normalizedPath,
      page_title: pageTitle,
      page_location: location,
    };

    if (isDebug) {
      payload.debug_mode = true;
      console.log(
        `%c[GA4 PageView] %c${normalizedPath} (${pageTitle})`,
        'background: #10b981; color: white; padding: 2px 6px; border-radius: 4px; font-weight: bold;',
        'color: #059669; font-weight: bold;',
        payload
      );
    }

    if (typeof window.gtag === 'function') {
      window.gtag('event', 'page_view', payload);
    } else if (Array.isArray(window.dataLayer)) {
      window.dataLayer.push({
        event: 'page_view',
        ...payload,
      });
    }
  } catch (err) {
    console.warn('[Analytics] trackPageView suppressed error:', err);
  }
}

/**
 * Normalizes question category to GA4 standard parameters:
 * "synonyms" | "antonyms" | "ows" | "idioms" | "mixed"
 */
export function normalizeAnalyticsCategory(cat?: string | null): CategoryType {
  if (!cat) return 'mixed';
  const c = cat.toLowerCase();
  if (c.includes('syn')) return 'synonyms';
  if (c.includes('ant')) return 'antonyms';
  if (c.includes('ows') || c.includes('one_word') || c.includes('oneword') || c.includes('substitution')) return 'ows';
  if (c.includes('idiom') || c.includes('phrase')) return 'idioms';
  return 'mixed';
}

/**
 * Normalizes exam type to GA4 exam family:
 * "all" | "ssc" | "dsssb" | "banking" | "defence"
 */
export function normalizeAnalyticsExamFamily(exam?: string | null): ExamFamilyType {
  if (!exam) return 'ssc';
  const e = exam.toLowerCase();
  if (e === 'all' || e === 'mixed') return 'all';
  if (e.includes('dsssb') || e.includes('dass')) return 'dsssb';
  if (e.includes('bank') || e.includes('ibps') || e.includes('sbi') || e.includes('rbi')) return 'banking';
  if (e.includes('def') || e.includes('nda') || e.includes('cds') || e.includes('afcat')) return 'defence';
  return 'ssc';
}

// ----------------------------------------------------
// Specialized Core Event Trackers
// ----------------------------------------------------

/**
 * A. practice_start
 * Fired when a user genuinely starts a practice session.
 */
export function trackPracticeStart(params: {
  practice_type: PracticeType;
  category: CategoryType;
  exam_family: ExamFamilyType;
}): void {
  trackEvent('practice_start', {
    practice_type: params.practice_type,
    category: params.category,
    exam_family: params.exam_family,
  });
}

/**
 * B. question_answered
 * Fired when a user submits an answer.
 */
export function trackQuestionAnswered(params: {
  practice_type: PracticeType;
  category: CategoryType;
  exam_family: ExamFamilyType;
  correct: boolean;
}): void {
  trackEvent('question_answered', {
    practice_type: params.practice_type,
    category: params.category,
    exam_family: params.exam_family,
    correct: Boolean(params.correct),
  });
}

/**
 * C. practice_complete
 * Fired when the user completes a meaningful session.
 */
export function trackPracticeComplete(params: {
  practice_type: PracticeType;
  questions_answered: number;
  correct_count: number;
  accuracy: number;
}): void {
  trackEvent('practice_complete', {
    practice_type: params.practice_type,
    questions_answered: Math.max(0, Math.round(params.questions_answered)),
    correct_count: Math.max(0, Math.round(params.correct_count)),
    accuracy: Math.min(100, Math.max(0, Math.round(params.accuracy))),
  });
}

/**
 * D. signup
 * Fired only after account creation successfully completes.
 */
export function trackSignup(method: 'google' | 'email'): void {
  trackEvent('signup', {
    method,
  });
}

/**
 * E. daily_goal_complete
 * Fired ONCE when user crosses the daily target (e.g. 29 -> 30).
 * Immune to refreshes or subsequent questions (31/30, 32/30).
 */
const DAILY_GOAL_KEY_PREFIX = 'vocabclash_ga4_daily_goal_';

export function checkAndTrackDailyGoalComplete(targetQuestions: number): void {
  if (typeof window === 'undefined') return;
  try {
    const today = new Date().toISOString().slice(0, 10);
    const storageKey = `${DAILY_GOAL_KEY_PREFIX}${today}`;

    if (localStorage.getItem(storageKey)) {
      return; // Already recorded today
    }

    localStorage.setItem(storageKey, 'true');
    trackEvent('daily_goal_complete', {
      target_questions: targetQuestions,
    });
  } catch (err) {
    console.warn('[Analytics] checkAndTrackDailyGoalComplete error:', err);
  }
}

/**
 * F. top100_start
 * Fired when user starts or resumes one of the SSC Top 100 drills.
 */
export function trackTop100Start(category: string, resumeIndex: number): void {
  trackEvent('top100_start', {
    category: normalizeAnalyticsCategory(category),
    resume_index: Math.max(0, Math.round(resumeIndex)),
  });
}

/**
 * G. top100_complete
 * Fired once after completing 100/100 of an SSC Top 100 module.
 */
export function trackTop100Complete(category: string, correctCount: number, accuracy: number): void {
  trackEvent('top100_complete', {
    category: normalizeAnalyticsCategory(category),
    correct_count: Math.max(0, Math.round(correctCount)),
    accuracy: Math.min(100, Math.max(0, Math.round(accuracy))),
  });
}

/**
 * 4. question_10_completed
 * Fired once per user per day when someone reaches 10 legitimate answered questions.
 */
const Q10_KEY_PREFIX = 'vocabclash_ga4_q10_';

export function checkAndTrackQuestion10(totalQuestionsSolvedToday: number): void {
  if (typeof window === 'undefined') return;
  if (totalQuestionsSolvedToday < 10) return;

  try {
    const today = new Date().toISOString().slice(0, 10);
    const storageKey = `${Q10_KEY_PREFIX}${today}`;

    if (localStorage.getItem(storageKey)) {
      return; // Already fired today
    }

    localStorage.setItem(storageKey, 'true');
    trackEvent('question_10_completed');
  } catch (err) {
    console.warn('[Analytics] checkAndTrackQuestion10 error:', err);
  }
}

/**
 * 5. article_view
 * Fired when a user views an individual educational article
 */
export function trackArticleView(articleSlug: string, articleCategory: string): void {
  trackEvent('article_view', {
    article_slug: articleSlug,
    article_category: articleCategory,
  });
}

/**
 * 6. related_practice_click
 * Fired when a reader clicks the related practice CTA in an article
 */
export function trackRelatedPracticeClick(articleSlug: string, practiceType: string, practiceRoute?: string): void {
  trackEvent('related_practice_click', {
    article_slug: articleSlug,
    practice_type: practiceType,
    practice_route: practiceRoute || ''
  });
}

/**
 * Guest-to-Sign-In Conversion Funnel Events
 */
export function trackGuestPyq10Completed(params?: { correctCount?: number; mistakeCount?: number; accuracy?: number }): void {
  trackEvent('guest_pyq_10_completed', params);
}

export function trackGuestPyqSignupPromptView(): void {
  trackEvent('guest_pyq_signup_prompt_view');
}

export function trackGuestPyqSignupPromptClose(): void {
  trackEvent('guest_pyq_signup_prompt_close');
}

export function trackGuestPyqSignupClick(): void {
  trackEvent('guest_pyq_signup_click');
}

export function trackGuestBattleComplete(params?: { score?: number; accuracy?: number; result?: string }): void {
  trackEvent('guest_battle_complete', params);
}

export function trackGuestReviewClick(params?: { mistakesCount?: number }): void {
  trackEvent('guest_review_click', params);
}

export function trackGuestReviewSignupPromptView(): void {
  trackEvent('guest_review_signup_prompt_view');
}

export function trackGuestReviewSignupPromptClose(): void {
  trackEvent('guest_review_signup_prompt_close');
}

export function trackGuestReviewSignupClick(): void {
  trackEvent('guest_review_signup_click');
}

export function trackGuestSignupComplete(source?: 'pyq' | 'battle_review' | 'battle_1v1'): void {
  trackEvent('guest_signup_complete', { source: source || 'unknown' });
}

/**
 * 1v1 Battle Arena Analytics & Funnel Tracking
 */
export function trackBattle1v1Start(params: {
  mode: string;
  is_guest: boolean;
  is_real_opponent: boolean;
  round_count: number;
  category?: string;
  exam?: string;
}): void {
  trackEvent('battle_1v1_start', {
    battle_mode: params.mode,
    is_guest: params.is_guest,
    is_real_opponent: params.is_real_opponent,
    round_count: params.round_count,
    category: params.category || 'mixed',
    exam_family: params.exam || 'all',
  });
}

export function trackBattle1v1Complete(params: {
  mode: string;
  is_guest: boolean;
  outcome: 'win' | 'loss' | 'draw';
  questions_answered: number;
  duration_sec: number;
  player_score: number;
  opponent_score: number;
}): void {
  trackEvent('battle_1v1_complete', {
    battle_mode: params.mode,
    is_guest: params.is_guest,
    outcome: params.outcome,
    questions_answered: params.questions_answered,
    duration_sec: params.duration_sec,
    player_score: params.player_score,
    opponent_score: params.opponent_score,
  });
}

export function trackBattle1v1Abandoned(params: {
  mode: string;
  is_guest: boolean;
  reason: string;
  dropoff_question_index: number;
  questions_answered: number;
}): void {
  trackEvent('battle_1v1_abandoned', {
    battle_mode: params.mode,
    is_guest: params.is_guest,
    abandon_reason: params.reason,
    dropoff_index: params.dropoff_question_index,
    questions_answered: params.questions_answered,
  });
}

export function trackBattle1v1PostMatchSignup(params: {
  time_after_match_sec?: number;
  auth_provider?: string;
  match_id?: string;
}): void {
  trackEvent('battle_1v1_post_match_signup', {
    time_after_match_sec: params.time_after_match_sec || 0,
    auth_provider: params.auth_provider || 'google',
  });
}

/**
 * Personal Daily Command Center & Due Revision Analytics
 */
export function trackNextBestActionView(actionType: string, priority: number): void {
  trackEvent('next_best_action_view', {
    action_type: actionType,
    priority,
  });
}

export function trackNextBestActionClick(actionType: string, priority: number): void {
  trackEvent('next_best_action_click', {
    action_type: actionType,
    priority,
  });
}

export function trackDueRevisionStart(count: number): void {
  trackEvent('due_revision_start', {
    due_count: Math.max(0, Math.round(count)),
  });
}

export function trackDueRevisionComplete(params: {
  count: number;
  strengthenedCount: number;
  accuracy: number;
}): void {
  trackEvent('due_revision_complete', {
    count: Math.max(0, Math.round(params.count)),
    strengthened_count: Math.max(0, Math.round(params.strengthenedCount)),
    accuracy: Math.min(100, Math.max(0, Math.round(params.accuracy))),
  });
}

/**
 * Standalone "Top 100" High-Yield Vocabulary Feature Analytics
 * Preserves GA4 `user_type` classification and avoids duplicating general PYQ practice events.
 */
export interface Top100AnalyticsBaseParams {
  exam_group: string;
  exam_name: string;
  vocabulary_category?: string;
  learning_mode?: 'hub' | 'revision' | 'practice' | 'incorrect_practice';
  question_count?: number;
}

function buildTop100Params(
  base: Top100AnalyticsBaseParams,
  extra?: Record<string, string | number | boolean | undefined>
): Record<string, any> {
  const payload: Record<string, any> = {
    exam_group: base.exam_group.toLowerCase(),
    exam_name: base.exam_name,
  };
  if (base.vocabulary_category) {
    payload.vocabulary_category = normalizeAnalyticsCategory(base.vocabulary_category);
  }
  if (base.learning_mode) {
    payload.learning_mode = base.learning_mode;
  }
  if (typeof base.question_count === 'number' && Number.isFinite(base.question_count)) {
    payload.question_count = Math.max(0, Math.round(base.question_count));
  }
  if (extra) {
    for (const [k, v] of Object.entries(extra)) {
      if (v !== undefined) {
        payload[k] = v;
      }
    }
  }
  return payload;
}

export function trackTop100View(params: Top100AnalyticsBaseParams): void {
  trackEvent('top100_view', buildTop100Params({ ...params, learning_mode: params.learning_mode || 'hub' }));
}

export function trackTop100ExamSelected(params: Top100AnalyticsBaseParams): void {
  trackEvent('top100_exam_selected', buildTop100Params({ ...params, learning_mode: params.learning_mode || 'hub' }));
}

export function trackTop100CategorySelected(params: Top100AnalyticsBaseParams): void {
  trackEvent('top100_category_selected', buildTop100Params(params));
}

export function trackTop100RevisionStart(
  params: Top100AnalyticsBaseParams & { resume_index?: number }
): void {
  trackEvent(
    'top100_revision_start',
    buildTop100Params(
      { ...params, learning_mode: 'revision' },
      {
        resume_index: typeof params.resume_index === 'number' ? Math.max(0, Math.round(params.resume_index)) : 0,
      }
    )
  );
}

export function trackTop100PracticeStart(
  params: Top100AnalyticsBaseParams & { batch_number?: number; is_incorrect_only?: boolean }
): void {
  trackEvent(
    'top100_practice_start',
    buildTop100Params(
      {
        ...params,
        learning_mode: params.is_incorrect_only ? 'incorrect_practice' : 'practice',
      },
      {
        batch_number: typeof params.batch_number === 'number' ? Math.max(1, Math.round(params.batch_number)) : 1,
        is_incorrect_only: Boolean(params.is_incorrect_only),
      }
    )
  );
}

export function trackTop100QuestionAnswered(
  params: Top100AnalyticsBaseParams & { is_correct: boolean; batch_number?: number }
): void {
  trackEvent(
    'top100_question_answered',
    buildTop100Params(
      { ...params, learning_mode: params.learning_mode || 'practice' },
      {
        is_correct: Boolean(params.is_correct),
        batch_number: typeof params.batch_number === 'number' ? Math.max(1, Math.round(params.batch_number)) : undefined,
      }
    )
  );
}

export function trackTop100BatchCompleted(
  params: Top100AnalyticsBaseParams & {
    batch_number: number;
    correct_count: number;
    incorrect_count: number;
    accuracy: number;
  }
): void {
  trackEvent(
    'top100_batch_completed',
    buildTop100Params(
      { ...params, learning_mode: params.learning_mode || 'practice' },
      {
        batch_number: Math.max(1, Math.round(params.batch_number)),
        correct_count: Math.max(0, Math.round(params.correct_count)),
        incorrect_count: Math.max(0, Math.round(params.incorrect_count)),
        accuracy: Math.min(100, Math.max(0, Math.round(params.accuracy))),
      }
    )
  );
}

export function trackTop100CollectionCompleted(
  params: Top100AnalyticsBaseParams & {
    correct_count: number;
    incorrect_count: number;
    accuracy: number;
    mastered_count: number;
  }
): void {
  trackEvent(
    'top100_collection_completed',
    buildTop100Params(
      { ...params, learning_mode: params.learning_mode || 'practice' },
      {
        correct_count: Math.max(0, Math.round(params.correct_count)),
        incorrect_count: Math.max(0, Math.round(params.incorrect_count)),
        accuracy: Math.min(100, Math.max(0, Math.round(params.accuracy))),
        mastered_count: Math.max(0, Math.round(params.mastered_count)),
      }
    )
  );
}

// ----------------------------------------------------
// Personalized First-Time Onboarding Events (Zero PII)
// ----------------------------------------------------

const onboardingFiredSessionKeys = new Set<string>();

function trackOnboardingOncePerSession(
  dedupeKey: string,
  eventName: string,
  params: Record<string, string | number | boolean>
): void {
  if (onboardingFiredSessionKeys.has(dedupeKey)) return;
  onboardingFiredSessionKeys.add(dedupeKey);
  trackEvent(eventName, params);
}

export function trackOnboardingStarted(entryPoint: 'first_launch' | 'manual' = 'first_launch'): void {
  trackOnboardingOncePerSession(`started_${entryPoint}`, 'onboarding_started', {
    entry_point: entryPoint,
  });
}

export function trackOnboardingExamSelected(params: {
  primary_exam: string;
  exam_family: ExamFamilyType;
  selected_count: number;
}): void {
  trackEvent('onboarding_exam_selected', {
    primary_exam: params.primary_exam,
    exam_family: params.exam_family,
    selected_count: Math.max(1, Math.round(params.selected_count)),
  });
}

export function trackOnboardingGoalSelected(dailyGoal: number): void {
  trackEvent('onboarding_goal_selected', {
    daily_goal: Math.max(1, Math.round(dailyGoal)),
    thirty_day_target: Math.max(1, Math.round(dailyGoal * 30)),
  });
}

export function trackOnboardingCompleted(params: {
  primary_exam: string;
  exam_family: ExamFamilyType;
  selected_count: number;
  daily_goal: number;
  next_action: 'start_first_quiz' | 'explore_app';
}): void {
  trackOnboardingOncePerSession('completed', 'onboarding_completed', {
    primary_exam: params.primary_exam,
    exam_family: params.exam_family,
    selected_count: Math.max(1, Math.round(params.selected_count)),
    daily_goal: Math.max(1, Math.round(params.daily_goal)),
    next_action: params.next_action,
  });
}

export function trackOnboardingSkipped(step: string | number): void {
  trackOnboardingOncePerSession(`skipped_${step}`, 'onboarding_skipped', {
    step: String(step),
  });
}

export function trackFirstQuizStarted(params: {
  exam_family: ExamFamilyType;
  question_count: number;
}): void {
  trackOnboardingOncePerSession('first_quiz_started', 'first_quiz_started', {
    exam_family: params.exam_family,
    question_count: Math.max(1, Math.round(params.question_count)),
  });
}

export function trackFirstQuizCompleted(params: {
  exam_family: ExamFamilyType;
  questions_answered: number;
  correct_count: number;
  accuracy: number;
}): void {
  trackOnboardingOncePerSession('first_quiz_completed', 'first_quiz_completed', {
    exam_family: params.exam_family,
    questions_answered: Math.max(0, Math.round(params.questions_answered)),
    correct_count: Math.max(0, Math.round(params.correct_count)),
    accuracy: Math.min(100, Math.max(0, Math.round(params.accuracy))),
  });
}

// Initialize GA4 user_type immediately on module load (Web & Capacitor Android)
if (typeof window !== 'undefined') {
  initializeAnalyticsUserType();
}


