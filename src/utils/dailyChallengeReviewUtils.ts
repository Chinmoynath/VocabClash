import { Question, QuestionCategory, SavedWord } from '../types';
import { DailyChallengeAttempt } from './dailyChallengeHistoryUtils';
import {
  CardEducation,
  isPlaceholderDefinitionText,
  resolveCardEducation,
} from './questionEducationResolver';
import { OptionDetail, resolveQuestionOptionDetails } from './optionExplanations';

export const DAILY_CHALLENGE_REVIEW_SCHEMA_VERSION = 1;
export const MAX_DAILY_CHALLENGE_REVIEW_QUESTIONS = 25;

export type DailyChallengeQuestionOutcome = 'correct' | 'incorrect' | 'unanswered';
export type DailyChallengeReviewFilter = 'all' | 'incorrect' | 'correct' | 'unanswered';

/**
 * Immutable attempt-time snapshot of a single Daily Challenge question.
 * Preserves exact question text, option order, selected answer, correct answer at submission time,
 * and outcome so historical reviews are never distorted by later question bank edits or daily rotations.
 */
export interface DailyChallengeQuestionSnapshot {
  questionNumber: number; // 1-based original sequence
  questionId: string; // Stable canonical question ID
  category: string; // synonyms | antonyms | ows | idioms | spelling
  wordOrPhrase: string;
  instruction?: string;
  questionText?: string;
  options: string[];
  selectedIndex: number | null;
  correctIndex: number;
  outcome: DailyChallengeQuestionOutcome;
  exam?: string;
  year?: number;
  tier?: string;
  // Optional lightweight fallback explanation snapshot captured at submission time
  meaning?: string;
  hindiMeaning?: string;
  correctAnswerMeaning?: string;
  correctAnswerHindi?: string;
  explanation?: string;
  exampleSentence?: string;
  mnemonic?: string;
  rootWordInfo?: string;
}

export interface DailyChallengeReviewRecord {
  reviewId: string;
  challengeId: string;
  date: string; // YYYY-MM-DD (IST)
  uid: string;
  completed: true;
  schemaVersion: number;
  createdAt: number;
  totalQuestions: number;
  answeredCount: number;
  correctCount: number;
  wrongCount: number;
  unansweredCount: number;
  score: number;
  maxMarks: number;
  percentage: number;
  timeTakenSeconds: number;
  rankPointsAwarded: number;
  questions: DailyChallengeQuestionSnapshot[];
}

export interface ResolvedReviewQuestionItem {
  snapshot: DailyChallengeQuestionSnapshot;
  /** Reconstructed Question suitable for Mistake Vault & existing educational helpers (keeps original options & correctIndex). */
  questionForVault: Question;
  /** Verified educational breakdown (never fabricated). */
  education: CardEducation;
  /** Per-option verified meanings when available. */
  optionDetails: OptionDetail[];
  /** Explicit verified rationale/explanation if available on the question (never fabricated). */
  verifiedExplanation: string;
  /** Whether any genuine educational explanation/meaning exists for this question. */
  hasVerifiedEducation: boolean;
  /** Whether live canonical explanation updates were safely merged without altering historical outcome. */
  usedLiveVerifiedCorrections: boolean;
}

function clampString(value: unknown, maxLen: number): string | undefined {
  if (typeof value !== 'string') return undefined;
  const trimmed = value.trim();
  if (!trimmed) return undefined;
  return trimmed.length > maxLen ? trimmed.slice(0, maxLen) : trimmed;
}

function normalizeComparableOption(text: unknown): string {
  if (typeof text !== 'string') return '';
  return text.trim().toLowerCase().replace(/\s+/g, ' ');
}

export function buildDailyChallengeId(date: string): string {
  return `dc_${date}`;
}

export function buildDailyChallengeReviewId(uid: string, date: string): string {
  return `${uid}_${date}`;
}

export function isValidChallengeDateString(date: unknown): date is string {
  return typeof date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(date.trim());
}

/**
 * Formats YYYY-MM-DD as full human-readable date (e.g., "December 11, 2026").
 */
export function formatFullDisplayDate(dateStr: string): string {
  if (!isValidChallengeDateString(dateStr)) return dateStr || '';
  try {
    const [year, month, day] = dateStr.split('-').map(Number);
    const d = new Date(year, month - 1, day);
    return d.toLocaleDateString('en-US', {
      month: 'long',
      day: 'numeric',
      year: 'numeric',
    });
  } catch {
    return dateStr;
  }
}

/**
 * Human-readable category label for review headers.
 */
export function formatReviewCategoryLabel(category: string): string {
  const norm = (category || '').trim().toLowerCase();
  if (norm === 'synonyms' || norm === 'synonym') return 'Synonym';
  if (norm === 'antonyms' || norm === 'antonym') return 'Antonym';
  if (norm === 'ows' || norm === 'one_word' || norm === 'one word substitution') {
    return 'One Word Substitution';
  }
  if (norm === 'idioms' || norm === 'idiom' || norm === 'idioms & phrases') return 'Idiom';
  if (norm === 'spelling' || norm === 'spellings') return 'Spelling';
  return norm ? norm.charAt(0).toUpperCase() + norm.slice(1) : 'Vocabulary';
}

/**
 * Builds an immutable DailyChallengeReviewRecord at the moment a user submits a Daily Challenge.
 * Preserves ALL questions in exact original order (including unanswered ones if timer ran out).
 */
export function buildDailyChallengeReviewRecord(params: {
  uid: string;
  attempt: DailyChallengeAttempt;
  questions: Question[];
  selectionsByIndex: Map<number, number> | Record<number, number>;
  rankPointsAwarded?: number;
  nowMs?: number;
}): DailyChallengeReviewRecord {
  const { uid, attempt, questions, selectionsByIndex } = params;
  const nowMs = params.nowMs ?? attempt.timestamp ?? Date.now();
  const safeUid = (uid || 'guest').trim();
  const date = attempt.date;

  const getSelection = (idx: number): number | null => {
    const raw =
      selectionsByIndex instanceof Map
        ? selectionsByIndex.get(idx)
        : selectionsByIndex[idx];
    if (typeof raw === 'number' && Number.isInteger(raw) && raw >= 0) {
      return raw;
    }
    return null;
  };

  const boundedQuestions = (Array.isArray(questions) ? questions : []).slice(
    0,
    MAX_DAILY_CHALLENGE_REVIEW_QUESTIONS
  );

  const snapshots: DailyChallengeQuestionSnapshot[] = boundedQuestions.map((q, idx) => {
    const options = Array.isArray(q.options)
      ? q.options.slice(0, 6).map((opt) => clampString(String(opt ?? ''), 240) || '')
      : [];
    const safeCorrectIndex =
      typeof q.correctIndex === 'number' &&
      Number.isInteger(q.correctIndex) &&
      q.correctIndex >= 0 &&
      q.correctIndex < Math.max(1, options.length)
        ? q.correctIndex
        : 0;

    const rawSelected = getSelection(idx);
    const selectedIndex =
      rawSelected !== null && rawSelected >= 0 && rawSelected < options.length
        ? rawSelected
        : null;

    const outcome: DailyChallengeQuestionOutcome =
      selectedIndex === null
        ? 'unanswered'
        : selectedIndex === safeCorrectIndex
        ? 'correct'
        : 'incorrect';

    const snap: DailyChallengeQuestionSnapshot = {
      questionNumber: idx + 1,
      questionId: clampString(q.id || q.canonicalQuestionId || `dc_${date}_q${idx + 1}`, 180) || `dc_${date}_q${idx + 1}`,
      category: clampString(q.category || 'synonyms', 40) || 'synonyms',
      wordOrPhrase: clampString(q.wordOrPhrase || q.question || '', 500) || '',
      options,
      selectedIndex,
      correctIndex: safeCorrectIndex,
      outcome,
    };

    const instruction = clampString(q.instruction, 280);
    if (instruction) snap.instruction = instruction;

    const questionText = clampString(q.question, 600);
    if (questionText && questionText !== snap.wordOrPhrase) snap.questionText = questionText;

    const exam = clampString(q.exam, 80);
    if (exam) snap.exam = exam;

    if (typeof q.year === 'number' && Number.isFinite(q.year) && q.year > 1900 && q.year < 2100) {
      snap.year = Math.round(q.year);
    }

    const tier = clampString(q.tier, 60);
    if (tier) snap.tier = tier;

    // Capture lightweight fallback educational fields only when genuine (not placeholder)
    const meaning = clampString(q.meaning, 400);
    if (meaning && !isPlaceholderDefinitionText(meaning)) snap.meaning = meaning;

    const hindiMeaning = clampString(q.hindiMeaning, 400);
    if (hindiMeaning && !isPlaceholderDefinitionText(hindiMeaning)) snap.hindiMeaning = hindiMeaning;

    const correctAnswerMeaning = clampString(q.correctAnswerMeaning, 400);
    if (correctAnswerMeaning && !isPlaceholderDefinitionText(correctAnswerMeaning)) {
      snap.correctAnswerMeaning = correctAnswerMeaning;
    }

    const correctAnswerHindi = clampString(q.correctAnswerHindi, 400);
    if (correctAnswerHindi && !isPlaceholderDefinitionText(correctAnswerHindi)) {
      snap.correctAnswerHindi = correctAnswerHindi;
    }

    const explanation = clampString(q.explanation, 500);
    if (explanation && !isPlaceholderDefinitionText(explanation)) snap.explanation = explanation;

    const exampleSentence = clampString(q.exampleSentence, 400);
    if (exampleSentence && exampleSentence !== '""' && !isPlaceholderDefinitionText(exampleSentence)) {
      snap.exampleSentence = exampleSentence;
    }

    const mnemonic = clampString(q.mnemonic, 350);
    if (mnemonic && !isPlaceholderDefinitionText(mnemonic)) snap.mnemonic = mnemonic;

    const rootWordInfo = clampString(q.rootWordInfo, 300);
    if (rootWordInfo && !isPlaceholderDefinitionText(rootWordInfo)) snap.rootWordInfo = rootWordInfo;

    return snap;
  });

  const totalQuestions = attempt.totalQuestions || snapshots.length || 20;
  const correctCount = attempt.correctCount ?? snapshots.filter((s) => s.outcome === 'correct').length;
  const wrongCount = attempt.wrongCount ?? snapshots.filter((s) => s.outcome === 'incorrect').length;
  const answeredCount = attempt.answeredCount ?? (correctCount + wrongCount);
  const unansweredCount = Math.max(0, totalQuestions - answeredCount);

  return {
    reviewId: buildDailyChallengeReviewId(safeUid, date),
    challengeId: buildDailyChallengeId(date),
    date,
    uid: safeUid,
    completed: true,
    schemaVersion: DAILY_CHALLENGE_REVIEW_SCHEMA_VERSION,
    createdAt: nowMs,
    totalQuestions,
    answeredCount,
    correctCount,
    wrongCount,
    unansweredCount,
    score: attempt.score ?? correctCount,
    maxMarks: attempt.maxMarks ?? totalQuestions,
    percentage: attempt.percentage ?? 0,
    timeTakenSeconds: attempt.timeTakenSeconds ?? 0,
    rankPointsAwarded: params.rankPointsAwarded ?? attempt.rankPointsAwarded ?? 0,
    questions: snapshots,
  };
}

/**
 * Builds the exact Firestore-rules-compliant payload for `/daily_challenge_reviews/{uid}_{YYYY-MM-DD}`.
 */
export function buildDailyChallengeReviewFirestorePayload(
  uid: string,
  record: DailyChallengeReviewRecord,
  rankPointsAwarded: number,
  nowMs: number
): Record<string, any> {
  return {
    reviewId: buildDailyChallengeReviewId(uid, record.date),
    challengeId: record.challengeId || buildDailyChallengeId(record.date),
    date: record.date,
    uid,
    completed: true,
    schemaVersion: DAILY_CHALLENGE_REVIEW_SCHEMA_VERSION,
    createdAt: record.createdAt || nowMs,
    totalQuestions: record.totalQuestions,
    answeredCount: record.answeredCount,
    correctCount: record.correctCount,
    wrongCount: record.wrongCount,
    unansweredCount: Math.max(0, record.totalQuestions - record.answeredCount),
    score: record.score,
    maxMarks: record.maxMarks,
    percentage: record.percentage,
    timeTakenSeconds: record.timeTakenSeconds,
    rankPointsAwarded,
    questions: record.questions.slice(0, MAX_DAILY_CHALLENGE_REVIEW_QUESTIONS),
  };
}

/**
 * Safely validates and normalizes a loaded DailyChallengeReviewRecord from Firestore or local cache.
 * Returns null if question-level data is missing or malformed (never fabricates questions).
 */
export function normalizeDailyChallengeReviewRecord(raw: any): DailyChallengeReviewRecord | null {
  if (!raw || typeof raw !== 'object') return null;
  if (!isValidChallengeDateString(raw.date)) return null;
  if (!Array.isArray(raw.questions) || raw.questions.length === 0) return null;

  const normalizedQuestions: DailyChallengeQuestionSnapshot[] = [];

  for (let i = 0; i < raw.questions.length && i < MAX_DAILY_CHALLENGE_REVIEW_QUESTIONS; i++) {
    const q = raw.questions[i];
    if (!q || typeof q !== 'object') continue;
    if (!Array.isArray(q.options) || q.options.length === 0) continue;

    const options = q.options.map((o: any) => String(o ?? ''));
    const correctIndex =
      typeof q.correctIndex === 'number' &&
      Number.isInteger(q.correctIndex) &&
      q.correctIndex >= 0 &&
      q.correctIndex < options.length
        ? q.correctIndex
        : 0;

    const selectedIndex =
      typeof q.selectedIndex === 'number' &&
      Number.isInteger(q.selectedIndex) &&
      q.selectedIndex >= 0 &&
      q.selectedIndex < options.length
        ? q.selectedIndex
        : null;

    let outcome: DailyChallengeQuestionOutcome;
    if (q.outcome === 'correct' || q.outcome === 'incorrect' || q.outcome === 'unanswered') {
      outcome = q.outcome;
    } else if (selectedIndex === null) {
      outcome = 'unanswered';
    } else {
      outcome = selectedIndex === correctIndex ? 'correct' : 'incorrect';
    }

    const questionNumber =
      typeof q.questionNumber === 'number' && Number.isInteger(q.questionNumber) && q.questionNumber > 0
        ? q.questionNumber
        : i + 1;

    normalizedQuestions.push({
      questionNumber,
      questionId: String(q.questionId || `dc_${raw.date}_q${questionNumber}`),
      category: String(q.category || 'synonyms'),
      wordOrPhrase: String(q.wordOrPhrase || q.questionText || ''),
      instruction: typeof q.instruction === 'string' ? q.instruction : undefined,
      questionText: typeof q.questionText === 'string' ? q.questionText : undefined,
      options,
      selectedIndex,
      correctIndex,
      outcome,
      exam: typeof q.exam === 'string' ? q.exam : undefined,
      year: typeof q.year === 'number' && Number.isFinite(q.year) ? q.year : undefined,
      tier: typeof q.tier === 'string' ? q.tier : undefined,
      meaning: typeof q.meaning === 'string' ? q.meaning : undefined,
      hindiMeaning: typeof q.hindiMeaning === 'string' ? q.hindiMeaning : undefined,
      correctAnswerMeaning: typeof q.correctAnswerMeaning === 'string' ? q.correctAnswerMeaning : undefined,
      correctAnswerHindi: typeof q.correctAnswerHindi === 'string' ? q.correctAnswerHindi : undefined,
      explanation: typeof q.explanation === 'string' ? q.explanation : undefined,
      exampleSentence: typeof q.exampleSentence === 'string' ? q.exampleSentence : undefined,
      mnemonic: typeof q.mnemonic === 'string' ? q.mnemonic : undefined,
      rootWordInfo: typeof q.rootWordInfo === 'string' ? q.rootWordInfo : undefined,
    });
  }

  if (normalizedQuestions.length === 0) return null;

  // Always preserve original attempt order by questionNumber
  normalizedQuestions.sort((a, b) => a.questionNumber - b.questionNumber);

  const totalQuestions =
    typeof raw.totalQuestions === 'number' && raw.totalQuestions > 0
      ? raw.totalQuestions
      : normalizedQuestions.length;
  const correctCount =
    typeof raw.correctCount === 'number' && Number.isFinite(raw.correctCount)
      ? raw.correctCount
      : normalizedQuestions.filter((q) => q.outcome === 'correct').length;
  const wrongCount =
    typeof raw.wrongCount === 'number' && Number.isFinite(raw.wrongCount)
      ? raw.wrongCount
      : normalizedQuestions.filter((q) => q.outcome === 'incorrect').length;
  const answeredCount =
    typeof raw.answeredCount === 'number' && Number.isFinite(raw.answeredCount)
      ? raw.answeredCount
      : correctCount + wrongCount;
  const unansweredCount =
    typeof raw.unansweredCount === 'number' && Number.isFinite(raw.unansweredCount)
      ? Math.max(0, raw.unansweredCount)
      : Math.max(0, totalQuestions - answeredCount);

  return {
    reviewId: String(raw.reviewId || buildDailyChallengeReviewId(String(raw.uid || 'guest'), raw.date)),
    challengeId: String(raw.challengeId || buildDailyChallengeId(raw.date)),
    date: raw.date,
    uid: String(raw.uid || 'guest'),
    completed: true,
    schemaVersion: typeof raw.schemaVersion === 'number' ? raw.schemaVersion : DAILY_CHALLENGE_REVIEW_SCHEMA_VERSION,
    createdAt: typeof raw.createdAt === 'number' ? raw.createdAt : Date.now(),
    totalQuestions,
    answeredCount,
    correctCount,
    wrongCount,
    unansweredCount,
    score: typeof raw.score === 'number' ? raw.score : correctCount,
    maxMarks: typeof raw.maxMarks === 'number' ? raw.maxMarks : totalQuestions,
    percentage: typeof raw.percentage === 'number' ? raw.percentage : 0,
    timeTakenSeconds: typeof raw.timeTakenSeconds === 'number' ? raw.timeTakenSeconds : 0,
    rankPointsAwarded: typeof raw.rankPointsAwarded === 'number' ? raw.rankPointsAwarded : 0,
    questions: normalizedQuestions,
  };
}

/**
 * Filters review questions while strictly preserving original questionNumber order.
 */
export function filterReviewQuestions(
  questions: DailyChallengeQuestionSnapshot[],
  filter: DailyChallengeReviewFilter
): DailyChallengeQuestionSnapshot[] {
  if (!Array.isArray(questions)) return [];
  const ordered = [...questions].sort((a, b) => a.questionNumber - b.questionNumber);
  if (filter === 'all') return ordered;
  return ordered.filter((q) => q.outcome === filter);
}

/**
 * Computes dynamic counts for the review filter tabs from the selected challenge's actual results.
 */
export function computeReviewFilterCounts(
  questions: DailyChallengeQuestionSnapshot[] | null | undefined,
  fallbackAttempt?: DailyChallengeAttempt | null
): { all: number; correct: number; incorrect: number; unanswered: number } {
  if (Array.isArray(questions) && questions.length > 0) {
    let correct = 0;
    let incorrect = 0;
    let unanswered = 0;
    for (const q of questions) {
      if (q.outcome === 'correct') correct++;
      else if (q.outcome === 'incorrect') incorrect++;
      else unanswered++;
    }
    return {
      all: questions.length,
      correct,
      incorrect,
      unanswered,
    };
  }

  const total = fallbackAttempt?.totalQuestions ?? 20;
  const correct = fallbackAttempt?.correctCount ?? 0;
  const incorrect = fallbackAttempt?.wrongCount ?? 0;
  const answered = fallbackAttempt?.answeredCount ?? (correct + incorrect);
  const unanswered = Math.max(0, total - answered);
  return {
    all: total,
    correct,
    incorrect,
    unanswered,
  };
}

/**
 * Resolves a historical question snapshot for display on the Daily Challenge Review page.
 * - Strictly preserves immutable historical options, selectedIndex, correctIndex, and outcome.
 * - Safely merges live verified explanation corrections from `question_bank` ONLY when the
 *   live canonical question's correct answer still matches the historical correct option.
 * - Never fabricates missing explanations, meanings, or examples.
 */
export function resolveReviewQuestionWithLiveEducation(
  snapshot: DailyChallengeQuestionSnapshot,
  liveQuestion: Question | null
): ResolvedReviewQuestionItem {
  const historicalCorrectOption = snapshot.options[snapshot.correctIndex] || '';
  const liveCorrectOption =
    liveQuestion && Array.isArray(liveQuestion.options)
      ? liveQuestion.options[liveQuestion.correctIndex] || ''
      : '';

  const liveAnswerMatchesHistory = Boolean(
    liveQuestion &&
      historicalCorrectOption &&
      liveCorrectOption &&
      normalizeComparableOption(liveCorrectOption) === normalizeComparableOption(historicalCorrectOption)
  );

  const safeCategory: QuestionCategory =
    snapshot.category === 'antonyms' ||
    snapshot.category === 'ows' ||
    snapshot.category === 'idioms' ||
    snapshot.category === 'synonyms'
      ? snapshot.category
      : 'synonyms';

  // Reconstruct Question preserving historical option order & historical correctIndex
  const mergedQuestion: Question = {
    id: snapshot.questionId,
    category: safeCategory,
    wordOrPhrase: snapshot.wordOrPhrase,
    instruction: snapshot.instruction || (liveAnswerMatchesHistory ? liveQuestion?.instruction : undefined),
    question: snapshot.questionText || (liveAnswerMatchesHistory ? liveQuestion?.question : undefined),
    options: [...snapshot.options],
    correctIndex: snapshot.correctIndex,
    meaning:
      (liveAnswerMatchesHistory && liveQuestion?.meaning) || snapshot.meaning || '',
    hindiMeaning:
      (liveAnswerMatchesHistory && liveQuestion?.hindiMeaning) || snapshot.hindiMeaning || '',
    correctAnswerMeaning:
      (liveAnswerMatchesHistory && liveQuestion?.correctAnswerMeaning) ||
      snapshot.correctAnswerMeaning,
    correctAnswerHindi:
      (liveAnswerMatchesHistory && liveQuestion?.correctAnswerHindi) ||
      snapshot.correctAnswerHindi,
    exampleSentence:
      (liveAnswerMatchesHistory && liveQuestion?.exampleSentence) ||
      snapshot.exampleSentence ||
      '',
    mnemonic:
      (liveAnswerMatchesHistory && liveQuestion?.mnemonic) || snapshot.mnemonic || '',
    rootWordInfo:
      (liveAnswerMatchesHistory && liveQuestion?.rootWordInfo) || snapshot.rootWordInfo,
    explanation:
      (liveAnswerMatchesHistory && liveQuestion?.explanation) || snapshot.explanation,
    optionDetails:
      liveAnswerMatchesHistory && Array.isArray(liveQuestion?.optionDetails)
        ? liveQuestion.optionDetails
        : undefined,
    examHistory:
      (liveQuestion?.examHistory && liveQuestion.examHistory.length > 0
        ? liveQuestion.examHistory
        : snapshot.exam
        ? [`${snapshot.exam}${snapshot.year ? ` ${snapshot.year}` : ''}`]
        : []),
    appearances: liveQuestion?.appearances,
    repeatCount: liveQuestion?.repeatCount ?? 1,
    importanceLevel: liveQuestion?.importanceLevel ?? 'high',
    difficulty: liveQuestion?.difficulty ?? 'medium',
    exam: snapshot.exam || liveQuestion?.exam,
    year: snapshot.year || liveQuestion?.year,
    tier: snapshot.tier || liveQuestion?.tier,
    manuallyVerified: liveAnswerMatchesHistory ? liveQuestion?.manuallyVerified : undefined,
    manualOverride: liveAnswerMatchesHistory ? liveQuestion?.manualOverride : undefined,
    canonicalQuestionId: liveQuestion?.canonicalQuestionId || snapshot.questionId,
  };

  const education = resolveCardEducation(mergedQuestion);
  const rawOptionDetails = resolveQuestionOptionDetails(mergedQuestion);

  // Keep only option details that carry genuine non-placeholder meanings
  const optionDetails = rawOptionDetails.map((d) => ({
    ...d,
    englishMeaning:
      d.englishMeaning && !isPlaceholderDefinitionText(d.englishMeaning)
        ? d.englishMeaning
        : '',
    hindiMeaning:
      d.hindiMeaning && !isPlaceholderDefinitionText(d.hindiMeaning)
        ? d.hindiMeaning
        : '',
  }));

  const rawExpl = (mergedQuestion.explanation || '').trim();
  const verifiedExplanation =
    rawExpl && !isPlaceholderDefinitionText(rawExpl) ? rawExpl : '';

  const hasAnyOptionMeaning = optionDetails.some(
    (d) => Boolean(d.englishMeaning || d.hindiMeaning)
  );

  const hasVerifiedEducation = Boolean(
    education.meaningsBreakdown.targetMeaning ||
      education.meaningsBreakdown.targetHindi ||
      education.meaningsBreakdown.correctMeaning ||
      education.meaningsBreakdown.correctHindi ||
      education.meaning ||
      education.hindiMeaning ||
      verifiedExplanation ||
      education.exampleSentence ||
      education.mnemonic ||
      education.rootWordInfo ||
      hasAnyOptionMeaning
  );

  return {
    snapshot,
    questionForVault: mergedQuestion,
    education,
    optionDetails,
    verifiedExplanation,
    hasVerifiedEducation,
    usedLiveVerifiedCorrections: liveAnswerMatchesHistory,
  };
}

/**
 * Converts incorrect questions from a Daily Challenge review into SavedWord objects
 * for launching the existing DueRevisionSessionModal without duplicating Mistake Vault entries.
 */
export function buildRevisionWordsForChallengeMistakes(
  resolvedItems: ResolvedReviewQuestionItem[],
  existingVault: SavedWord[]
): SavedWord[] {
  const vaultById = new Map<string, SavedWord>();
  for (const item of existingVault || []) {
    if (item?.question?.id) {
      vaultById.set(item.question.id, item);
    }
  }

  const seen = new Set<string>();
  const result: SavedWord[] = [];

  for (const item of resolvedItems) {
    if (item.snapshot.outcome !== 'incorrect') continue;
    const qId = item.questionForVault.id;
    if (!qId || seen.has(qId)) continue;
    seen.add(qId);

    const existing = vaultById.get(qId);
    if (existing) {
      result.push(existing);
    } else {
      result.push({
        question: item.questionForVault,
        savedAt: Date.now(),
        mistakeCount: 1,
        correctCount: 0,
        isMistake: true,
        isSaved: false,
        isBookmarked: false,
        isUserSaved: false,
      });
    }
  }

  return result;
}
