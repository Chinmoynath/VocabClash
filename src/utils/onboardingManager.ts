import { ExamType, OnboardingPreferencesState, PlayerProfile, Question, QuestionCategory, DailyStreakState } from '../types';
import { DailyTargetState, DEFAULT_DAILY_TARGET, MAX_DAILY_TARGET, MIN_DAILY_TARGET, clampDailyTargetQuestions } from './dailyTargetManager';
import { matchesExamFamilyFilter } from './examFamilyUtils';
import { getDailyStatsMap, getPersistentTotals } from './userStatsManager';

export const ONBOARDING_VERSION = 2;
export const LEGACY_ONBOARDING_SEEN_KEY = 'vocabclash_onboarding_seen_v1';
export const ONBOARDING_STATE_KEY_PREFIX = 'vocabclash_onboarding_state_v2_';
export const ONBOARDING_DRAFT_KEY = 'vocabclash_onboarding_draft_v2';

export type OnboardingStep = 1 | 2 | 3 | 4 | 'quiz';

export interface OnboardingExamOption {
  id: ExamType;
  label: string;
  shortLabel: string;
  subtitle: string;
  family: 'SSC' | 'DEFENCE' | 'BANKING' | 'OTHER' | 'ALL';
  canonicalTargetExam: string;
}

export interface OnboardingExamSection {
  id: 'SSC' | 'DEFENCE' | 'BANKING' | 'OTHER' | 'ALL';
  title: string;
  options: OnboardingExamOption[];
}

/**
 * Examination catalog strictly backed by the existing ExamType taxonomy,
 * questionBankEngine exam filters, Top 100 groups, and CadreRankCard mappings.
 */
export const ONBOARDING_EXAM_SECTIONS: OnboardingExamSection[] = [
  {
    id: 'SSC',
    title: 'SSC',
    options: [
      {
        id: 'SSC_CGL',
        label: 'SSC CGL',
        shortLabel: 'SSC CGL',
        subtitle: 'Combined Graduate Level',
        family: 'SSC',
        canonicalTargetExam: 'SSC CGL - Assistant Section Officer (ASO - CSS / MEA / IB / 4600 GP)',
      },
      {
        id: 'SSC_CHSL',
        label: 'SSC CHSL',
        shortLabel: 'SSC CHSL',
        subtitle: '10+2 LDC / DEO / PA',
        family: 'SSC',
        canonicalTargetExam: 'SSC CHSL - Postal Assistant / DEO / LDC (10+2)',
      },
      {
        id: 'SSC_CPO',
        label: 'SSC CPO',
        shortLabel: 'SSC CPO',
        subtitle: 'SI Delhi Police & CAPF',
        family: 'SSC',
        canonicalTargetExam: 'SSC CPO - Sub-Inspector (Delhi Police / CAPF)',
      },
      {
        id: 'SSC_MTS',
        label: 'SSC MTS',
        shortLabel: 'SSC MTS',
        subtitle: 'Multi-Tasking & Havaldar',
        family: 'SSC',
        canonicalTargetExam: 'SSC MTS & Havaldar (CBIC/CBN)',
      },
      {
        id: 'SSC_STENO',
        label: 'SSC Stenographer',
        shortLabel: 'SSC Steno',
        subtitle: 'Grade C & D',
        family: 'SSC',
        canonicalTargetExam: 'SSC Stenographer (Grade C & D)',
      },
    ],
  },
  {
    id: 'DEFENCE',
    title: 'Defence',
    options: [
      {
        id: 'DEF_CDS',
        label: 'CDS',
        shortLabel: 'CDS',
        subtitle: 'Combined Defence Services',
        family: 'DEFENCE',
        canonicalTargetExam: 'CDS & NDA Officer Entry (IMA / INA / AFA)',
      },
      {
        id: 'DEF_NDA',
        label: 'NDA',
        shortLabel: 'NDA',
        subtitle: 'National Defence Academy',
        family: 'DEFENCE',
        canonicalTargetExam: 'NDA & NA Officer Entry (Army / Navy / Air Force)',
      },
      {
        id: 'DEF_AFCAT',
        label: 'AFCAT',
        shortLabel: 'AFCAT',
        subtitle: 'Air Force Common Admission',
        family: 'DEFENCE',
        canonicalTargetExam: 'AFCAT Flying & Ground Duty Officer',
      },
      {
        id: 'DEF_CAPF',
        label: 'CAPF',
        shortLabel: 'CAPF',
        subtitle: 'UPSC Assistant Commandant',
        family: 'DEFENCE',
        canonicalTargetExam: 'UPSC CAPF (Assistant Commandant)',
      },
    ],
  },
  {
    id: 'BANKING',
    title: 'Banking',
    options: [
      {
        id: 'BANK_SBI_PO',
        label: 'Bank PO',
        shortLabel: 'Bank PO',
        subtitle: 'SBI & IBPS PO',
        family: 'BANKING',
        canonicalTargetExam: 'Bank PO (SBI / IBPS Probationary Officer)',
      },
      {
        id: 'BANK_SBI_CLERK',
        label: 'Bank Clerk',
        shortLabel: 'Bank Clerk',
        subtitle: 'SBI & IBPS Clerk',
        family: 'BANKING',
        canonicalTargetExam: 'Bank Clerk (SBI / IBPS Junior Associate)',
      },
      {
        id: 'BANK_RRB_RBI',
        label: 'RBI & RRB',
        shortLabel: 'RBI / RRB',
        subtitle: 'RBI Grade B / Asst & RRB',
        family: 'BANKING',
        canonicalTargetExam: 'RBI Grade B Officer / RBI Assistant',
      },
    ],
  },
  {
    id: 'OTHER',
    title: 'Other Exams',
    options: [
      {
        id: 'DSSSB',
        label: 'DSSSB',
        shortLabel: 'DSSSB',
        subtitle: 'Delhi Govt ASO / JSA / DASS',
        family: 'OTHER',
        canonicalTargetExam: 'DSSSB - Assistant Section Officer (ASO / 4600 GP)',
      },
      {
        id: 'RRB_NTPC',
        label: 'Railways (RRB)',
        shortLabel: 'RRB NTPC',
        subtitle: 'NTPC & Group D',
        family: 'OTHER',
        canonicalTargetExam: 'RRB NTPC - Station Master / Traffic Assistant',
      },
    ],
  },
  {
    id: 'ALL',
    title: 'General Preparation',
    options: [
      {
        id: 'ALL',
        label: 'All Exams / General Preparation',
        shortLabel: 'All Exams',
        subtitle: 'Practice vocabulary across SSC, Defence, Banking & more',
        family: 'ALL',
        canonicalTargetExam: 'All Govt Exams - General Preparation',
      },
    ],
  },
];

export const ALL_ONBOARDING_EXAM_OPTIONS: OnboardingExamOption[] = ONBOARDING_EXAM_SECTIONS.flatMap(
  (section) => section.options
);

const EXAM_OPTION_BY_ID = new Map<ExamType, OnboardingExamOption>(
  ALL_ONBOARDING_EXAM_OPTIONS.map((opt) => [opt.id, opt])
);

export interface OnboardingGoalOption {
  questions: number;
  label: string;
  tagline: string;
  recommended?: boolean;
}

/**
 * Daily Practice Goal presets aligned strictly with dailyTargetManager.ts limits:
 * MIN_DAILY_TARGET = 20, MAX_DAILY_TARGET = 500, DEFAULT_DAILY_TARGET = 30.
 */
export const ONBOARDING_DAILY_GOALS: OnboardingGoalOption[] = [
  {
    questions: Math.max(MIN_DAILY_TARGET, 20),
    label: 'Casual',
    tagline: 'Steady daily warm-up (~4 min/day)',
  },
  {
    questions: DEFAULT_DAILY_TARGET,
    label: 'Regular',
    tagline: 'Balanced exam-ready pace (~7 min/day)',
    recommended: true,
  },
  {
    questions: 50,
    label: 'Serious',
    tagline: 'Focused PYQ mastery (~12 min/day)',
  },
  {
    questions: Math.min(MAX_DAILY_TARGET, 100),
    label: 'Intensive',
    tagline: 'High-volume rapid revision (~22 min/day)',
  },
];

export interface OnboardingDraft {
  step: OnboardingStep;
  selectedExams: ExamType[];
  dailyGoal: number;
  updatedAt: number;
}

export interface ResolvedOnboardingExamPreferences {
  selectedExams: ExamType[];
  primaryExam: ExamType;
  targetExam: string;
  practiceFilterExam: ExamType;
  summaryLabel: string;
}

export function getOnboardingStorageKey(uid?: string | null): string {
  return `${ONBOARDING_STATE_KEY_PREFIX}${uid && uid !== 'default_user' ? uid : 'guest'}`;
}

export function toggleOnboardingExamSelection(current: ExamType[], clicked: ExamType): ExamType[] {
  if (clicked === 'ALL') {
    return ['ALL'];
  }
  const withoutAll = current.filter((id) => id !== 'ALL');
  if (withoutAll.includes(clicked)) {
    const next = withoutAll.filter((id) => id !== clicked);
    return next.length > 0 ? next : ['ALL'];
  }
  return [...withoutAll, clicked];
}

/**
 * Resolves one or more selected onboarding exams into backward-compatible fields
 * used across Profile, CadreRankCard, PYQ Drill, and Top 100.
 */
export function resolveOnboardingExamPreferences(selectedIds: ExamType[]): ResolvedOnboardingExamPreferences {
  const validUnique = Array.from(
    new Set(
      (Array.isArray(selectedIds) ? selectedIds : []).filter((id) => EXAM_OPTION_BY_ID.has(id))
    )
  );

  if (validUnique.length === 0 || validUnique.includes('ALL')) {
    const allOpt = EXAM_OPTION_BY_ID.get('ALL')!;
    return {
      selectedExams: ['ALL'],
      primaryExam: 'ALL',
      targetExam: allOpt.canonicalTargetExam,
      practiceFilterExam: 'ALL',
      summaryLabel: 'All Exams (General Preparation)',
    };
  }

  const primaryExam = validUnique[0];
  const primaryOption = EXAM_OPTION_BY_ID.get(primaryExam)!;

  let practiceFilterExam: ExamType = primaryExam;
  if (validUnique.length > 1) {
    const families = new Set(validUnique.map((id) => EXAM_OPTION_BY_ID.get(id)?.family));
    if (families.size === 1) {
      const onlyFamily = Array.from(families)[0];
      if (onlyFamily === 'SSC') practiceFilterExam = 'SSC';
      else if (onlyFamily === 'DEFENCE') practiceFilterExam = 'DEFENCE';
      else if (onlyFamily === 'BANKING') practiceFilterExam = 'BANKING';
      else practiceFilterExam = 'ALL';
    } else {
      practiceFilterExam = 'ALL';
    }
  }

  const labels = validUnique.map((id) => EXAM_OPTION_BY_ID.get(id)?.shortLabel || id);
  const summaryLabel =
    labels.length <= 2
      ? labels.join(' + ')
      : `${labels.slice(0, 2).join(', ')} +${labels.length - 2} more`;

  return {
    selectedExams: validUnique,
    primaryExam,
    targetExam: primaryOption.canonicalTargetExam,
    practiceFilterExam,
    summaryLabel,
  };
}

export function getStoredOnboardingState(uid?: string | null): OnboardingPreferencesState | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = localStorage.getItem(getOnboardingStorageKey(uid));
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object') return null;
    const selectedExams = Array.isArray(parsed.selectedExams)
      ? (parsed.selectedExams.filter((id: unknown) => typeof id === 'string') as ExamType[])
      : ['ALL'];
    return {
      version: typeof parsed.version === 'number' ? parsed.version : ONBOARDING_VERSION,
      completed: Boolean(parsed.completed),
      skipped: Boolean(parsed.skipped),
      completedAt: typeof parsed.completedAt === 'number' ? parsed.completedAt : null,
      skippedAt: typeof parsed.skippedAt === 'number' ? parsed.skippedAt : null,
      selectedExams: (selectedExams.length > 0 ? selectedExams : ['ALL']) as ExamType[],
      primaryExam: (typeof parsed.primaryExam === 'string' ? parsed.primaryExam : selectedExams[0] || 'ALL') as ExamType,
      dailyGoal: clampDailyTargetQuestions(typeof parsed.dailyGoal === 'number' ? parsed.dailyGoal : DEFAULT_DAILY_TARGET),
      introQuizCompleted: Boolean(parsed.introQuizCompleted),
      introQuizScore: typeof parsed.introQuizScore === 'number' ? parsed.introQuizScore : undefined,
      introQuizTotal: typeof parsed.introQuizTotal === 'number' ? parsed.introQuizTotal : undefined,
    };
  } catch {
    return null;
  }
}

export function saveStoredOnboardingState(
  state: OnboardingPreferencesState,
  uid?: string | null
): void {
  if (typeof window === 'undefined') return;
  try {
    localStorage.setItem(getOnboardingStorageKey(uid), JSON.stringify(state));
    if (state.completed || state.skipped) {
      localStorage.setItem(LEGACY_ONBOARDING_SEEN_KEY, 'true');
      localStorage.removeItem(ONBOARDING_DRAFT_KEY);
    }
  } catch {
    // ignore quota errors
  }
}

export function getOnboardingDraft(): OnboardingDraft | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = localStorage.getItem(ONBOARDING_DRAFT_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object') return null;
    const validStep: OnboardingStep =
      parsed.step === 1 || parsed.step === 2 || parsed.step === 3 || parsed.step === 4
        ? parsed.step
        : 1;
    const selectedExams = Array.isArray(parsed.selectedExams)
      ? (parsed.selectedExams.filter((id: unknown) => EXAM_OPTION_BY_ID.has(id as ExamType)) as ExamType[])
      : ['SSC_CGL'];
    return {
      step: validStep,
      selectedExams: (selectedExams.length > 0 ? selectedExams : ['SSC_CGL']) as ExamType[],
      dailyGoal: clampDailyTargetQuestions(
        typeof parsed.dailyGoal === 'number' ? parsed.dailyGoal : DEFAULT_DAILY_TARGET
      ),
      updatedAt: typeof parsed.updatedAt === 'number' ? parsed.updatedAt : Date.now(),
    };
  } catch {
    return null;
  }
}

export function saveOnboardingDraft(draft: OnboardingDraft): void {
  if (typeof window === 'undefined') return;
  try {
    localStorage.setItem(ONBOARDING_DRAFT_KEY, JSON.stringify(draft));
  } catch {
    // ignore storage errors
  }
}

export function clearOnboardingDraft(): void {
  if (typeof window === 'undefined') return;
  try {
    localStorage.removeItem(ONBOARDING_DRAFT_KEY);
  } catch {
    // ignore
  }
}

export function isRouteBypassingOnboarding(
  pathname: string,
  hash: string,
  search: string
): boolean {
  const rawPath = (pathname || '').toLowerCase();
  const rawHash = (hash || '').toLowerCase();
  const rawSearch = (search || '').toLowerCase();

  return (
    rawPath.startsWith('/admin') ||
    rawPath.startsWith('/articles') ||
    rawHash.includes('admin-') ||
    rawPath.includes('/pyq-drill') ||
    rawPath.includes('/mistake-vault') ||
    rawPath.includes('/ranks') ||
    rawPath.includes('/ai-coach') ||
    rawSearch.includes('admin=') ||
    rawSearch.includes('lobby=') ||
    rawSearch.includes('join=') ||
    rawSearch.includes('room=')
  );
}

export interface OnboardingBypassCheckInput {
  uid?: string | null;
  cloudProfileStatus?: 'FOUND' | 'NOT_FOUND' | 'ERROR_OR_TIMEOUT' | 'GUEST';
  cloudOnboarding?: OnboardingPreferencesState | null;
  localOnboarding?: OnboardingPreferencesState | null;
  legacySeenFlag?: boolean;
  player?: Partial<PlayerProfile> | null;
  streak?: Partial<DailyStreakState> | null;
  dailyTarget?: Partial<DailyTargetState> | null;
  savedWordsCount?: number;
  dailyChallengeCount?: number;
  totalQuestionsSolved?: number;
  dailyStatsDaysCount?: number;
  routePathname?: string;
  routeHash?: string;
  routeSearch?: string;
}

/**
 * Pure deterministic eligibility check.
 * Guarantees existing/returning users with any profile, streak, progress, or saved state
 * are NEVER forced through first-time onboarding, while brand-new users see onboarding cleanly.
 */
export function shouldBypassOnboarding(input: OnboardingBypassCheckInput): boolean {
  if (
    isRouteBypassingOnboarding(
      input.routePathname || '',
      input.routeHash || '',
      input.routeSearch || ''
    )
  ) {
    return true;
  }

  // Explicit completion or skip in cloud or scoped local storage
  if (input.cloudOnboarding?.completed || input.cloudOnboarding?.skipped) {
    return true;
  }
  if (input.localOnboarding?.completed || input.localOnboarding?.skipped) {
    return true;
  }

  // Existing user already dismissed/completed previous onboarding version
  if (input.legacySeenFlag) {
    return true;
  }

  // Any existing learning activity or history proves this is an existing user
  const p = input.player;
  if (p) {
    if (
      (typeof p.rankPoints === 'number' && p.rankPoints > 0) ||
      (typeof p.pyqScore === 'number' && p.pyqScore > 0) ||
      (typeof p.matchesPlayed === 'number' && p.matchesPlayed > 0) ||
      (typeof p.matchesWon === 'number' && p.matchesWon > 0)
    ) {
      return true;
    }
  }

  const s = input.streak;
  if (s) {
    const historyDays = s.history
      ? Object.values(s.history).filter(Boolean).length
      : 0;
    if (
      (typeof s.currentStreak === 'number' && s.currentStreak > 0) ||
      (typeof s.longestStreak === 'number' && s.longestStreak > 0) ||
      (typeof s.totalDaysActive === 'number' && s.totalDaysActive > 0) ||
      historyDays > 0
    ) {
      return true;
    }
  }

  if (input.dailyTarget && typeof input.dailyTarget.questionsSolvedToday === 'number' && input.dailyTarget.questionsSolvedToday > 0) {
    return true;
  }

  if ((input.savedWordsCount || 0) > 0) return true;
  if ((input.dailyChallengeCount || 0) > 0) return true;
  if ((input.totalQuestionsSolved || 0) > 0) return true;
  if ((input.dailyStatsDaysCount || 0) > 0) return true;

  // If a signed-in user's cloud profile already exists in Firestore (status === 'FOUND')
  // AND it did NOT explicitly have onboarding.completed === false (i.e., pre-existing legacy account),
  // bypass onboarding automatically so returning users are never interrupted on reinstall/new device.
  if (
    input.cloudProfileStatus === 'FOUND' &&
    input.cloudOnboarding === undefined
  ) {
    return true;
  }

  // If cloud fetch timed out / errored for an authenticated user, do NOT flash first-time onboarding
  // over a potentially returning user whose profile failed to load.
  if (input.cloudProfileStatus === 'ERROR_OR_TIMEOUT') {
    return true;
  }

  return false;
}

/**
 * Synchronous lightweight check used by notificationService.ts on cold start
 * to avoid showing the native Android POST_NOTIFICATIONS dialog on top of Screen 1 of onboarding.
 */
export function isOnboardingPendingOnFreshLaunch(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    if (
      isRouteBypassingOnboarding(
        window.location.pathname,
        window.location.hash,
        window.location.search
      )
    ) {
      return false;
    }
    if (localStorage.getItem(LEGACY_ONBOARDING_SEEN_KEY) === 'true') {
      return false;
    }
    const lastUid = localStorage.getItem('vocabclash_last_active_user_uid');
    if (lastUid) {
      const uidState = getStoredOnboardingState(lastUid);
      if (uidState?.completed || uidState?.skipped) return false;
      // Returning signed-in user already known on this device
      return false;
    }
    const guestState = getStoredOnboardingState(null);
    if (guestState?.completed || guestState?.skipped) return false;

    const totals = getPersistentTotals(null);
    if (totals.totalSolved > 0) return false;
    const dailyMap = getDailyStatsMap(null);
    if (Object.keys(dailyMap).length > 0) return false;

    return true;
  } catch {
    return false;
  }
}

/**
 * Selects up to `count` high-quality, non-repeating introductory quiz questions
 * tailored to the user's chosen target exam(s), balanced across the 4 vocabulary categories.
 */
export function selectIntroQuizQuestions(
  pool: Question[],
  selectedExams: ExamType[],
  count: number = 5
): Question[] {
  const activePool = pool.filter(
    (q) =>
      q &&
      !q.isHidden &&
      Array.isArray(q.options) &&
      q.options.length === 4 &&
      typeof q.correctIndex === 'number' &&
      q.correctIndex >= 0 &&
      q.correctIndex < 4 &&
      Boolean(q.wordOrPhrase)
  );

  if (activePool.length === 0) return [];

  const resolved = resolveOnboardingExamPreferences(selectedExams);
  const specificExams = resolved.selectedExams.filter((id) => id !== 'ALL');

  // 1. Try exact/multi-exam match first
  let examMatched: Question[] = [];
  if (specificExams.length > 0) {
    examMatched = activePool.filter((q) =>
      specificExams.some((examId) => matchesExamFamilyFilter(q, examId))
    );
  }

  // 2. If narrow exam has fewer than `count` items, broaden to resolved family
  if (examMatched.length < count && resolved.practiceFilterExam !== 'ALL') {
    const familyMatched = activePool.filter((q) =>
      matchesExamFamilyFilter(q, resolved.practiceFilterExam)
    );
    const seen = new Set(examMatched.map((q) => q.id));
    for (const q of familyMatched) {
      if (!seen.has(q.id)) {
        examMatched.push(q);
        seen.add(q.id);
      }
    }
  }

  // 3. Fallback to full active pool if still short
  const candidatePool = examMatched.length >= count ? examMatched : activePool;

  // Rank candidates: prefer verified PYQs with rich meaning & optionDetails and medium/easy difficulty
  const scoreQuestion = (q: Question): number => {
    let score = 0;
    if (q.isPYQ) score += 40;
    if (q.verified || q.manuallyVerified) score += 25;
    if (Array.isArray(q.optionDetails) && q.optionDetails.length === 4) score += 20;
    if (q.meaning && q.meaning.length > 10) score += 10;
    if (q.hindiMeaning && q.hindiMeaning.length > 1) score += 8;
    if (q.difficulty === 'easy' || q.difficulty === 'medium') score += 12;
    if ((q.repeatCount || 0) >= 3) score += 10;
    return score;
  };

  // Group by category for balanced variety across Synonyms, Antonyms, OWS, Idioms
  const categories: QuestionCategory[] = ['synonyms', 'antonyms', 'ows', 'idioms'];
  const byCategory: Record<QuestionCategory, Question[]> = {
    synonyms: [],
    antonyms: [],
    ows: [],
    idioms: [],
  };

  for (const q of candidatePool) {
    if (byCategory[q.category]) {
      byCategory[q.category].push(q);
    }
  }

  // Sort each bucket by quality score (with subtle deterministic-friendly tie variety from top 30)
  for (const cat of categories) {
    byCategory[cat].sort((a, b) => scoreQuestion(b) - scoreQuestion(a));
    const topSlice = byCategory[cat].slice(0, 30);
    // Light Fisher-Yates shuffle on top 30 quality questions so each fresh user gets engaging high-quality PYQs
    for (let i = topSlice.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [topSlice[i], topSlice[j]] = [topSlice[j], topSlice[i]];
    }
    byCategory[cat] = [...topSlice, ...byCategory[cat].slice(30)];
  }

  const picked: Question[] = [];
  const usedIds = new Set<string>();
  const usedWords = new Set<string>();

  const tryPickFrom = (list: Question[]): boolean => {
    for (const q of list) {
      const wordKey = q.wordOrPhrase.trim().toLowerCase();
      if (!usedIds.has(q.id) && !usedWords.has(wordKey)) {
        picked.push(q);
        usedIds.add(q.id);
        usedWords.add(wordKey);
        return true;
      }
    }
    return false;
  };

  // Round-robin across all 4 categories first (1 of each + 1 extra)
  let round = 0;
  while (picked.length < count && round < count + 2) {
    let addedThisRound = false;
    for (const cat of categories) {
      if (picked.length >= count) break;
      if (tryPickFrom(byCategory[cat])) {
        addedThisRound = true;
      }
    }
    if (!addedThisRound) break;
    round++;
  }

  // Final fill from activePool if needed
  if (picked.length < count) {
    for (const q of activePool) {
      if (picked.length >= count) break;
      const wordKey = q.wordOrPhrase.trim().toLowerCase();
      if (!usedIds.has(q.id) && !usedWords.has(wordKey)) {
        picked.push(q);
        usedIds.add(q.id);
        usedWords.add(wordKey);
      }
    }
  }

  return picked.slice(0, count);
}

/**
 * Pure non-destructive guest-to-account onboarding transfer helper.
 * - For a brand-new account (`NOT_FOUND`), carries over guest onboarding preferences.
 * - For an existing account (`FOUND`), NEVER overwrites existing cloud preferences.
 */
export function resolveOnboardingTransferForAuth(params: {
  cloudProfileStatus: 'FOUND' | 'NOT_FOUND' | 'ERROR_OR_TIMEOUT';
  cloudOnboarding?: OnboardingPreferencesState | null;
  guestOnboarding?: OnboardingPreferencesState | null;
}): {
  shouldApplyGuestPreferences: boolean;
  resolvedOnboarding: OnboardingPreferencesState | null;
} {
  if (params.cloudProfileStatus === 'FOUND') {
    return {
      shouldApplyGuestPreferences: false,
      resolvedOnboarding: params.cloudOnboarding || null,
    };
  }

  if (params.cloudProfileStatus === 'NOT_FOUND' && params.guestOnboarding) {
    return {
      shouldApplyGuestPreferences: Boolean(
        params.guestOnboarding.completed || params.guestOnboarding.skipped
      ),
      resolvedOnboarding: params.guestOnboarding,
    };
  }

  return {
    shouldApplyGuestPreferences: false,
    resolvedOnboarding: null,
  };
}
