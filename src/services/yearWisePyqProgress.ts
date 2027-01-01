/**
 * Year-Wise PYQ Progress Service (Cache-Only, Zero Extra Firestore Calls)
 *
 * Computes real year pools and user progress strictly from cached canonical questions
 * and existing local progress records:
 * - Only genuine verified PYQs with valid numeric or exact 4-digit string year metadata are counted.
 * - Matches each appearance individually by exam family/sub-exam AND year so a multi-exam
 *   canonical question (e.g., SSC CGL 2023 + IBPS PO 2024) is counted in BOTH matching pools
 *   regardless of its primary exam.
 * - NEVER fabricates years, guesses ambiguous exams (e.g. plain "RRB"), or inflates totals.
 * - Counts each canonical question ID at most ONCE per (exam filter, year) pool so
 *   repeated shifts or repeated answers NEVER inflate progress.
 * - Keeps generated-practice questions strictly separate from verified PYQ counts.
 * - Automatically reflects corrected/hidden/deleted questions on recompute.
 */

import { ExamAppearance, ExamType, Question, QuestionCategory } from '../types';
import {
  matchesExamFilterSelection,
  normalizeFilterToFamily,
  normalizeSubExamSelection,
} from '../utils/examFamilyUtils';
import { NormalizedAttempt, getAuthoritativeAttempts } from './attemptTrackingService';
import { ReviewState, questionReviewScheduler } from './questionReviewScheduler';

export interface YearPoolStats {
  year: number;
  total: number;
  attempted: number;
  remaining: number;
  mistakesCount: number;
  progressPercent: number;
  questionIds: string[];
  mistakeQuestionIds: string[];
}

export interface YearWisePoolSummary {
  availableYears: number[];
  statsByYear: Record<number, YearPoolStats>;
  selectedYearStats: YearPoolStats | null;
  totalVerifiedInExamPool: number;
  questionsWithYearMetadata: number;
  questionsMissingYearMetadata: number;
  isYearDataAvailable: boolean;
}

/**
 * Year-wise PYQ Progress is currently enabled ONLY for SSC-only and Defence-only
 * exam selections (including their individual sub-exams like CGL, CHSL, MTS, CPO,
 * CDS, NDA, AFCAT, CAPF). All other families (Banking, Railways, DSSSB, etc.),
 * All Exams, and mixed cross-family selections return false.
 */
export function isYearWiseSupportedForExamSelection(
  exam: ExamType | string | undefined | null,
  subExams?: ExamType[] | null
): boolean {
  if (Array.isArray(subExams) && subExams.length > 0) {
    const subFamilies = new Set(subExams.map(s => normalizeFilterToFamily(s)));
    if (subFamilies.size !== 1) return false;
    const onlyFamily = Array.from(subFamilies)[0];
    if (onlyFamily !== 'ssc' && onlyFamily !== 'defence') return false;
  }
  const { family } = normalizeSubExamSelection(exam, subExams);
  return family === 'ssc' || family === 'defence';
}

/**
 * Parses a valid 4-digit exam year from a number or exact 4-digit string.
 * Rejects ranges, floats, ambiguous text, or out-of-range years (never guesses).
 */
export function parseValidExamYear(year: unknown): number | null {
  let numeric: number | null = null;
  if (typeof year === 'number') {
    if (Number.isFinite(year) && Number.isInteger(year)) {
      numeric = year;
    }
  } else if (typeof year === 'string') {
    const trimmed = year.trim();
    if (/^\d{4}$/.test(trimmed)) {
      numeric = Number.parseInt(trimmed, 10);
    }
  }
  if (numeric === null) return null;
  const maxYear = new Date().getFullYear() + 1;
  return numeric >= 1990 && numeric <= maxYear ? numeric : null;
}

export function isValidExamYear(year: unknown): year is number {
  if (typeof year !== 'number' || !Number.isFinite(year) || !Number.isInteger(year)) {
    return false;
  }
  const maxYear = new Date().getFullYear() + 1;
  return year >= 1990 && year <= maxYear;
}

export function isGenuineVerifiedPyq(q?: Question | null): q is Question {
  if (!q || !q.id || q.isHidden) return false;
  if (q.sourceType === 'generated_practice') return false;
  return q.sourceType === 'verified_pyq' || q.verified === true || q.isPYQ === true;
}

function getCanonicalId(q: Question): string {
  return q.canonicalQuestionId || q.id;
}

function buildAppearanceCandidate(app: ExamAppearance, question: Question) {
  // Only fall back to question.examFamily when the appearance itself lacks both exam and examFamily.
  // Never let a primary SSC family override an appearance whose exam is "IBPS PO" (or vice versa).
  const hasOwnIdentity = Boolean(
    (app.examFamily && String(app.examFamily).trim()) ||
    (app.exam && String(app.exam).trim())
  );
  return {
    examFamily: app.examFamily || (hasOwnIdentity ? undefined : question.examFamily),
    exam: app.exam,
    tier: app.tier,
    appearances: [app],
    examHistory: [],
  };
}

/**
 * Checks whether a question belongs to the selected exam filter via ANY individual
 * appearance (for multi-exam questions) or via legacy top-level fields when no appearances exist,
 * and returns ONLY real, validated exam years belonging to matching appearances.
 *
 * Example: a question with appearances [{ exam: 'SSC CGL', year: 2023 }, { exam: 'IBPS PO', year: '2024' }]
 * returns:
 *   - SSC / CGL -> { matchesExam: true, years: [2023] }
 *   - Banking / All -> { matchesExam: true, years: [2024] }
 *   - Banking / IBPS PO -> { matchesExam: true, years: [2024] }
 *   - All Exams -> { matchesExam: true, years: [2024, 2023] }
 */
export function inspectQuestionExamYearMatch(
  question: Question,
  exam: ExamType,
  subExams?: ExamType[]
): { matchesExam: boolean; years: number[] } {
  const years = new Set<number>();
  const hasAppearances = Array.isArray(question.appearances) && question.appearances.length > 0;

  if (hasAppearances) {
    let matchesExam = false;
    for (const app of question.appearances as ExamAppearance[]) {
      if (!app) continue;
      const appCandidate = buildAppearanceCandidate(app, question);
      if (!matchesExamFilterSelection(appCandidate, exam, subExams)) {
        continue;
      }
      matchesExam = true;
      const parsedYear = parseValidExamYear(app.year);
      if (parsedYear !== null) {
        years.add(parsedYear);
      }
    }
    return {
      matchesExam,
      years: Array.from(years).sort((a, b) => b - a),
    };
  }

  // Legacy single-appearance PYQ without `appearances[]`
  const matchesExam = matchesExamFilterSelection(question, exam, subExams);
  if (matchesExam) {
    const parsedYear = parseValidExamYear(question.year);
    if (parsedYear !== null) {
      years.add(parsedYear);
    }
  }
  return {
    matchesExam,
    years: Array.from(years).sort((a, b) => b - a),
  };
}

/**
 * Extracts ONLY real, validated exam years for this question that match the active exam filter.
 */
export function getMatchingExamYearsForQuestion(
  question: Question,
  exam: ExamType,
  subExams?: ExamType[]
): number[] {
  return inspectQuestionExamYearMatch(question, exam, subExams).years;
}

interface QuestionProgressLookup {
  attemptedIds: Set<string>;
  mistakeIds: Set<string>;
}

/**
 * Builds canonical-ID-keyed attempt & mistake sets from existing local progress history.
 * Deduplicates repeated attempts so answering a question 5 times counts as 1 attempted.
 */
export function buildCanonicalProgressLookup(
  attempts: NormalizedAttempt[],
  reviewStates: ReviewState[],
  eligibleQuestionsById: Map<string, Question>
): QuestionProgressLookup {
  const attemptedIds = new Set<string>();
  const latestExplicitAttemptById = new Map<string, { answeredAt: number; correct: boolean }>();

  for (const att of attempts) {
    if (!att || !att.questionId) continue;
    const rawId = att.questionId;
    const resolvedQ = eligibleQuestionsById.get(rawId);
    const canonicalId = resolvedQ ? getCanonicalId(resolvedQ) : rawId;
    if (!eligibleQuestionsById.has(canonicalId)) continue;

    attemptedIds.add(canonicalId);
    const ts = typeof att.answeredAt === 'number' ? att.answeredAt : 0;
    const prev = latestExplicitAttemptById.get(canonicalId);
    if (!prev || ts >= prev.answeredAt) {
      latestExplicitAttemptById.set(canonicalId, {
        answeredAt: ts,
        correct: Boolean(att.correct),
      });
    }
  }

  // Also check spaced-repetition reviewStates strictly for exact recorded question IDs
  const reviewStateByQuestionId = new Map<string, ReviewState>();
  for (const state of reviewStates) {
    if (!state || state.seenCount <= 0 || !Array.isArray(state.recentQuestionIds)) continue;
    for (const qId of state.recentQuestionIds) {
      const resolvedQ = eligibleQuestionsById.get(qId);
      const canonicalId = resolvedQ ? getCanonicalId(resolvedQ) : qId;
      if (!eligibleQuestionsById.has(canonicalId)) continue;
      attemptedIds.add(canonicalId);
      const existingState = reviewStateByQuestionId.get(canonicalId);
      if (!existingState || (state.lastSeenAt || 0) >= (existingState.lastSeenAt || 0)) {
        reviewStateByQuestionId.set(canonicalId, state);
      }
    }
  }

  const mistakeIds = new Set<string>();
  for (const id of attemptedIds) {
    const explicitLatest = latestExplicitAttemptById.get(id);
    if (explicitLatest) {
      if (!explicitLatest.correct) {
        mistakeIds.add(id);
      }
      continue;
    }
    const revState = reviewStateByQuestionId.get(id);
    if (
      revState &&
      (revState.lastResult === 'again' ||
        (revState.wrongCount > 0 && revState.consecutiveCorrect < 2))
    ) {
      mistakeIds.add(id);
    }
  }

  return { attemptedIds, mistakeIds };
}

/**
 * Pure computation of Year-Wise PYQ pools & progress for any exam/category selection.
 */
export function computeYearWisePyqSummary(params: {
  playablePool: Question[];
  category: QuestionCategory | 'mixed';
  exam: ExamType;
  subExams?: ExamType[];
  selectedYear?: number | null;
  attempts?: NormalizedAttempt[];
  reviewStates?: ReviewState[];
}): YearWisePoolSummary {
  const {
    playablePool,
    category,
    exam,
    subExams,
    selectedYear = null,
    attempts,
    reviewStates,
  } = params;

  const canonicalById = new Map<string, Question>();
  const yearQuestionSets = new Map<number, Set<string>>();
  let totalVerifiedInExamPool = 0;
  let questionsWithYearMetadata = 0;
  let questionsMissingYearMetadata = 0;

  for (const q of playablePool) {
    if (!isGenuineVerifiedPyq(q)) continue;
    if (category !== 'mixed' && q.category !== category) continue;

    // Inspect each appearance individually instead of pre-filtering by the question's single primary family.
    const match = inspectQuestionExamYearMatch(q, exam, subExams);
    if (!match.matchesExam) continue;

    const cId = getCanonicalId(q);
    if (canonicalById.has(cId)) continue;
    canonicalById.set(cId, q);
    totalVerifiedInExamPool += 1;

    if (match.years.length === 0) {
      questionsMissingYearMetadata += 1;
      continue;
    }

    questionsWithYearMetadata += 1;
    for (const yr of match.years) {
      let set = yearQuestionSets.get(yr);
      if (!set) {
        set = new Set<string>();
        yearQuestionSets.set(yr, set);
      }
      set.add(cId);
    }
  }

  const effectiveAttempts = attempts ?? getAuthoritativeAttempts();
  const effectiveReviews = reviewStates ?? questionReviewScheduler.getAllReviewStates();
  const lookup = buildCanonicalProgressLookup(effectiveAttempts, effectiveReviews, canonicalById);

  const availableYears = Array.from(yearQuestionSets.keys()).sort((a, b) => b - a);
  const statsByYear: Record<number, YearPoolStats> = {};

  for (const yr of availableYears) {
    const idSet = yearQuestionSets.get(yr)!;
    const questionIds = Array.from(idSet);
    const total = questionIds.length;
    let attempted = 0;
    const mistakeQuestionIds: string[] = [];

    for (const id of questionIds) {
      if (lookup.attemptedIds.has(id)) {
        attempted += 1;
      }
      if (lookup.mistakeIds.has(id)) {
        mistakeQuestionIds.push(id);
      }
    }

    const safeAttempted = Math.min(total, attempted);
    const remaining = Math.max(0, total - safeAttempted);
    const progressPercent = total > 0 ? Math.round((safeAttempted / total) * 100) : 0;

    statsByYear[yr] = {
      year: yr,
      total,
      attempted: safeAttempted,
      remaining,
      mistakesCount: mistakeQuestionIds.length,
      progressPercent,
      questionIds,
      mistakeQuestionIds,
    };
  }

  const parsedSelected = parseValidExamYear(selectedYear);
  const selectedYearStats =
    parsedSelected !== null && statsByYear[parsedSelected]
      ? statsByYear[parsedSelected]
      : null;

  return {
    availableYears,
    statsByYear,
    selectedYearStats,
    totalVerifiedInExamPool,
    questionsWithYearMetadata,
    questionsMissingYearMetadata,
    isYearDataAvailable: availableYears.length > 0,
  };
}

/**
 * Selects the next question strictly from the specified (exam, category, year) verified pool,
 * prioritizing:
 *   1. Due spaced-repetition items in the year pool (~20%)
 *   2. Unattempted canonical questions (not recently shown)
 *   3. Mistakes needing revision
 *   4. Least-recently-seen fallback within the year pool
 * Returns null when the year pool is empty so callers handle it gracefully without fabricating.
 */
export function pickNextQuestionForYearPool(params: {
  playablePool: Question[];
  category: QuestionCategory | 'mixed';
  exam: ExamType;
  subExams?: ExamType[];
  year: number;
  recentQuestionIds?: string[];
  attempts?: NormalizedAttempt[];
  reviewStates?: ReviewState[];
}): Question | null {
  const {
    playablePool,
    category,
    exam,
    subExams,
    year,
    recentQuestionIds = [],
    attempts,
    reviewStates,
  } = params;

  const targetYear = parseValidExamYear(year);
  if (targetYear === null) return null;

  const eligible: Question[] = [];
  const seen = new Set<string>();
  for (const q of playablePool) {
    if (!isGenuineVerifiedPyq(q)) continue;
    if (category !== 'mixed' && q.category !== category) continue;
    const years = getMatchingExamYearsForQuestion(q, exam, subExams);
    if (!years.includes(targetYear)) continue;
    const cId = getCanonicalId(q);
    if (seen.has(cId)) continue;
    seen.add(cId);
    eligible.push(q);
  }

  if (eligible.length === 0) return null;

  const byId = new Map(eligible.map(q => [getCanonicalId(q), q]));
  const effectiveAttempts = attempts ?? getAuthoritativeAttempts();
  const effectiveReviews = reviewStates ?? questionReviewScheduler.getAllReviewStates();
  const lookup = buildCanonicalProgressLookup(effectiveAttempts, effectiveReviews, byId);
  const recentSet = new Set(recentQuestionIds.slice(-15));

  const notRecent = eligible.filter(q => !recentSet.has(getCanonicalId(q)));
  const pool = notRecent.length > 0 ? notRecent : eligible;

  const unattempted = pool.filter(q => !lookup.attemptedIds.has(getCanonicalId(q)));
  const due = pool.filter(q => {
    const key = q.memoryKey || q.conceptKey || q.wordOrPhrase;
    return key ? questionReviewScheduler.isConceptDue(key) : false;
  });
  const mistakes = pool.filter(q => lookup.mistakeIds.has(getCanonicalId(q)));

  const roll = Math.random();
  let chosenPool: Question[];
  let reason: Question['reviewReason'] = 'fresh';

  if (due.length > 0 && roll < 0.20) {
    chosenPool = due;
    reason = 'due_review';
  } else if (unattempted.length > 0) {
    chosenPool = unattempted;
    reason = 'fresh';
  } else if (mistakes.length > 0 && roll < 0.65) {
    chosenPool = mistakes;
    reason = 'mistake_review';
  } else {
    chosenPool = pool;
    reason = 'pool_exhausted_review';
  }

  const picked = chosenPool[Math.floor(Math.random() * chosenPool.length)];
  return { ...picked, reviewReason: reason };
}

/**
 * Returns the canonical mistake questions in a specific (exam, category, year) pool
 * for launching the existing Revise Mistakes custom drill queue.
 */
export function getMistakeQuestionsForYearPool(params: {
  playablePool: Question[];
  summary: YearWisePoolSummary;
  year: number;
}): Question[] {
  const targetYear = parseValidExamYear(params.year);
  if (targetYear === null) return [];
  const stats = params.summary.statsByYear[targetYear];
  if (!stats || stats.mistakeQuestionIds.length === 0) return [];
  const mistakeSet = new Set(stats.mistakeQuestionIds);
  const result: Question[] = [];
  const seen = new Set<string>();
  for (const q of params.playablePool) {
    if (!isGenuineVerifiedPyq(q)) continue;
    const cId = getCanonicalId(q);
    if (!mistakeSet.has(cId) || seen.has(cId)) continue;
    seen.add(cId);
    result.push(q);
  }
  return result;
}

/**
 * Finds the most recently practised valid year from existing local attempts / review states
 * strictly within the provided year-wise summary (cache-only, zero extra Firestore reads).
 */
export function findMostRecentlyPractisedYear(
  summary: YearWisePoolSummary,
  attempts?: NormalizedAttempt[],
  reviewStates?: ReviewState[]
): number | null {
  if (!summary.isYearDataAvailable || summary.availableYears.length === 0) {
    return null;
  }

  const idToYears = new Map<string, number[]>();
  for (const yr of summary.availableYears) {
    const stats = summary.statsByYear[yr];
    if (!stats) continue;
    for (const qId of stats.questionIds) {
      const existing = idToYears.get(qId);
      if (existing) {
        existing.push(yr);
      } else {
        idToYears.set(qId, [yr]);
      }
    }
  }

  let bestTimestamp = -1;
  let bestYear: number | null = null;

  const consider = (questionId: string | undefined, timestamp: number) => {
    if (!questionId || timestamp < 0) return;
    const matchingYears = idToYears.get(questionId);
    if (!matchingYears || matchingYears.length === 0) return;
    const candidateYear = Math.max(...matchingYears);
    if (
      timestamp > bestTimestamp ||
      (timestamp === bestTimestamp && (bestYear === null || candidateYear > bestYear))
    ) {
      bestTimestamp = timestamp;
      bestYear = candidateYear;
    }
  };

  const effectiveAttempts = attempts ?? getAuthoritativeAttempts();
  for (const att of effectiveAttempts) {
    if (!att || !att.questionId) continue;
    const ts = typeof att.answeredAt === 'number' && Number.isFinite(att.answeredAt) ? att.answeredAt : 0;
    consider(att.questionId, ts);
  }

  if (bestYear === null) {
    const effectiveReviews = reviewStates ?? questionReviewScheduler.getAllReviewStates();
    for (const state of effectiveReviews) {
      if (!state || state.seenCount <= 0 || !Array.isArray(state.recentQuestionIds)) continue;
      const ts = typeof state.lastSeenAt === 'number' && Number.isFinite(state.lastSeenAt) ? state.lastSeenAt : 0;
      for (const qId of state.recentQuestionIds) {
        consider(qId, ts);
      }
    }
  }

  return bestYear;
}

