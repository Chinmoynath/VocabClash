import React, { useState, useEffect, useMemo, useRef, useCallback } from 'react';
import {
  ArrowLeft,
  CheckCircle2,
  XCircle,
  MinusCircle,
  Bookmark,
  BookmarkCheck,
  BookOpen,
  ChevronDown,
  ChevronUp,
  RotateCcw,
  RefreshCw,
  Clock,
  Zap,
  ShieldAlert,
  Info,
  Lightbulb,
  Quote,
} from 'lucide-react';
import { Question, SavedWord } from '../types';
import {
  DailyChallengeAttempt,
  DailyChallengeReviewFetchResult,
  formatDuration,
  loadDailyChallengeReview,
} from '../services/dailyChallengeService';
import {
  DailyChallengeReviewFilter,
  ResolvedReviewQuestionItem,
  buildRevisionWordsForChallengeMistakes,
  computeReviewFilterCounts,
  filterReviewQuestions,
  formatFullDisplayDate,
  formatReviewCategoryLabel,
  resolveReviewQuestionWithLiveEducation,
} from '../utils/dailyChallengeReviewUtils';
import { questionBankEngine } from '../services/questionBankEngine';
import { QuestionSolutionBreakdown } from './QuestionSolutionBreakdown';
import { isItemMistake, isItemSaved } from '../utils/vaultManager';
import { soundManager } from '../utils/audio';

interface DailyChallengeReviewModalProps {
  isOpen: boolean;
  attempt: DailyChallengeAttempt | null;
  userId?: string | null;
  todayStr: string;
  savedWords?: SavedWord[];
  onClose: () => void;
  onSaveMistakeToVault?: (question: Question) => void;
  onToggleBookmarkQuestion?: (question: Question) => void;
  onReviseMistakes?: (words: SavedWord[]) => void;
}

const OPTION_LETTERS = ['A', 'B', 'C', 'D', 'E', 'F'];

export const DailyChallengeReviewModal: React.FC<DailyChallengeReviewModalProps> = ({
  isOpen,
  attempt,
  userId,
  todayStr,
  savedWords = [],
  onClose,
  onSaveMistakeToVault,
  onToggleBookmarkQuestion,
  onReviseMistakes,
}) => {
  const [loadState, setLoadState] = useState<'idle' | 'loading' | 'loaded'>('idle');
  const [loadResult, setLoadResult] = useState<DailyChallengeReviewFetchResult | null>(null);
  const [activeFilter, setActiveFilter] = useState<DailyChallengeReviewFilter>('all');
  const [expandedOptionsMap, setExpandedOptionsMap] = useState<Record<string, boolean>>({});
  const [questionBankVersion, setQuestionBankVersion] = useState<number>(0);
  const [reloadNonce, setReloadNonce] = useState<number>(0);
  const scrollBodyRef = useRef<HTMLDivElement | null>(null);

  // Subscribe to live verified question bank updates so admin explanation corrections appear automatically
  // without ever altering immutable historical options, answers, or outcomes.
  useEffect(() => {
    if (!isOpen) return;
    const unsubscribe = questionBankEngine.subscribeToQuestionUpdates(() => {
      setQuestionBankVersion((v) => v + 1);
    });
    return unsubscribe;
  }, [isOpen]);

  // Lazy-load detailed review record ONLY when user opens this review page for a specific attempt
  useEffect(() => {
    if (!isOpen || !attempt) {
      setLoadState('idle');
      setLoadResult(null);
      return;
    }

    let cancelled = false;
    setActiveFilter('all');
    setExpandedOptionsMap({});
    setLoadState('loading');

    if (scrollBodyRef.current) {
      scrollBodyRef.current.scrollTop = 0;
    }

    loadDailyChallengeReview(attempt.date, attempt, userId, {
      forceRefresh: reloadNonce > 0,
    })
      .then((res) => {
        if (cancelled) return;
        setLoadResult(res);
        setLoadState('loaded');
      })
      .catch((err) => {
        if (cancelled) return;
        setLoadResult({
          status: 'error',
          review: null,
          error: err?.message || 'Unable to load solutions right now.',
        });
        setLoadState('loaded');
      });

    return () => {
      cancelled = true;
    };
  }, [isOpen, attempt?.date, userId, reloadNonce]);

  // Escape key navigates back cleanly to Challenge History
  useEffect(() => {
    if (!isOpen) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown, true);
    return () => window.removeEventListener('keydown', handleKeyDown, true);
  }, [isOpen, onClose]);

  const reviewRecord = loadResult?.status === 'found' ? loadResult.review : null;

  // Resolve all historical question snapshots with live verified explanations (preserving immutable outcomes)
  const resolvedAllItems = useMemo<ResolvedReviewQuestionItem[]>(() => {
    if (!reviewRecord || !Array.isArray(reviewRecord.questions)) return [];
    const ordered = filterReviewQuestions(reviewRecord.questions, 'all');
    return ordered.map((snap) => {
      const liveQ = questionBankEngine.getCanonicalQuestionById(snap.questionId);
      return resolveReviewQuestionWithLiveEducation(snap, liveQ);
    });
  }, [reviewRecord, questionBankVersion]);

  const resolvedItemMap = useMemo(() => {
    const map = new Map<number, ResolvedReviewQuestionItem>();
    for (const item of resolvedAllItems) {
      map.set(item.snapshot.questionNumber, item);
    }
    return map;
  }, [resolvedAllItems]);

  const filterCounts = useMemo(
    () => computeReviewFilterCounts(reviewRecord?.questions, attempt),
    [reviewRecord, attempt]
  );

  const filteredItems = useMemo<ResolvedReviewQuestionItem[]>(() => {
    if (!reviewRecord) return [];
    const filteredSnaps = filterReviewQuestions(reviewRecord.questions, activeFilter);
    const list: ResolvedReviewQuestionItem[] = [];
    for (const snap of filteredSnaps) {
      const resolved = resolvedItemMap.get(snap.questionNumber);
      if (resolved) list.push(resolved);
    }
    return list;
  }, [reviewRecord, activeFilter, resolvedItemMap]);

  // Map existing Mistake Vault items by question ID for O(1) lookup without duplicates
  const vaultById = useMemo(() => {
    const map = new Map<string, SavedWord>();
    for (const item of savedWords || []) {
      if (item?.question?.id) {
        map.set(item.question.id, item);
      }
    }
    return map;
  }, [savedWords]);

  const mistakeRevisionWords = useMemo(
    () => buildRevisionWordsForChallengeMistakes(resolvedAllItems, savedWords),
    [resolvedAllItems, savedWords]
  );

  const toggleOptionMeanings = useCallback((key: string) => {
    soundManager.playTap();
    setExpandedOptionsMap((prev) => ({
      ...prev,
      [key]: !prev[key],
    }));
  }, []);

  if (!isOpen || !attempt) return null;

  // Strictly reuse authentic historical attempt statistics (never recalculate from potentially updated questions)
  const totalQuestions = attempt.totalQuestions || reviewRecord?.totalQuestions || 20;
  const correctCount = attempt.correctCount;
  const wrongCount = attempt.wrongCount;
  const answeredCount = attempt.answeredCount ?? correctCount + wrongCount;
  const unansweredCount =
    typeof attempt.unansweredCount === 'number'
      ? Math.max(0, attempt.unansweredCount)
      : Math.max(0, totalQuestions - answeredCount);
  const accuracyPct = attempt.percentage;
  const timeTakenSeconds = attempt.timeTakenSeconds;
  const lpEarned = attempt.rankPointsAwarded ?? 0;
  const isToday = attempt.date === todayStr;

  const showUnansweredStat = unansweredCount > 0 || filterCounts.unanswered > 0;

  return (
    <div
      className="fixed inset-0 z-[60] flex items-end sm:items-center justify-center sm:p-4 bg-slate-950/85 backdrop-blur-md animate-fadeIn"
      onClick={() => {
        soundManager.playTap();
        onClose();
      }}
      role="dialog"
      aria-modal="true"
      aria-labelledby="daily-challenge-review-title"
    >
      <div
        className="relative w-full sm:max-w-2xl bg-[#0b1120] sm:border sm:border-slate-800/80 rounded-t-3xl sm:rounded-3xl shadow-2xl overflow-hidden flex flex-col h-[95dvh] sm:h-[90vh]"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Top Navigation Header */}
        <header className="px-4 sm:px-6 pt-3.5 sm:pt-5 pb-3.5 border-b border-slate-800/70 bg-[#0b1120] shrink-0">
          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={() => {
                soundManager.playTap();
                onClose();
              }}
              className="w-10 h-10 -ml-1.5 rounded-xl text-slate-300 hover:text-white hover:bg-slate-800/75 active:bg-slate-800 flex items-center justify-center transition-colors shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-400"
              aria-label="Back to Challenge History"
            >
              <ArrowLeft className="w-5 h-5" />
            </button>

            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-2 flex-wrap">
                <h2
                  id="daily-challenge-review-title"
                  className="text-base sm:text-lg font-bold tracking-tight text-slate-50 truncate"
                >
                  Daily Challenge Review
                </h2>
              </div>
              <div className="flex items-center gap-2 text-xs text-slate-400 mt-0.5 flex-wrap">
                <span className="font-medium text-slate-300">
                  {formatFullDisplayDate(attempt.date)}
                </span>
                {isToday && (
                  <span className="text-[11px] font-semibold text-teal-300">
                    Today
                  </span>
                )}
                <span className="text-slate-600" aria-hidden="true">·</span>
                <span className="tabular-nums">{totalQuestions} questions</span>
                <span className="text-slate-600" aria-hidden="true">·</span>
                <span className="inline-flex items-center gap-1 tabular-nums">
                  <Clock className="w-3 h-3 text-slate-500" />
                  {formatDuration(timeTakenSeconds)}
                </span>
                {lpEarned > 0 && (
                  <>
                    <span className="text-slate-600" aria-hidden="true">·</span>
                    <span className="inline-flex items-center gap-0.5 font-semibold text-amber-300 tabular-nums">
                      <Zap className="w-3 h-3 text-amber-400" />
                      +{lpEarned} LP
                    </span>
                  </>
                )}
              </div>
            </div>
          </div>
        </header>

        {/* Scrollable Review Body */}
        <div
          ref={scrollBodyRef}
          className="flex-1 overflow-y-auto overflow-x-hidden pb-[max(2rem,env(safe-area-inset-bottom))]"
        >
          {/* Historical Attempt Summary Stat Grid */}
          <div className="px-4 sm:px-6 pt-4 pb-3 space-y-3">
            <div
              className={`grid gap-2.5 ${
                showUnansweredStat ? 'grid-cols-2 sm:grid-cols-4' : 'grid-cols-3'
              }`}
            >
              <div className="rounded-2xl bg-[#111a2c] border border-slate-800/75 px-3 py-3.5 text-center">
                <div className="text-2xl sm:text-3xl font-extrabold text-emerald-400 tabular-nums leading-none">
                  {correctCount}
                </div>
                <div className="text-[11px] sm:text-xs font-medium text-slate-400 mt-1.5">
                  Correct
                </div>
              </div>

              <div className="rounded-2xl bg-[#111a2c] border border-slate-800/75 px-3 py-3.5 text-center">
                <div className="text-2xl sm:text-3xl font-extrabold text-rose-400 tabular-nums leading-none">
                  {wrongCount}
                </div>
                <div className="text-[11px] sm:text-xs font-medium text-slate-400 mt-1.5">
                  Incorrect
                </div>
              </div>

              <div className="rounded-2xl bg-[#111a2c] border border-slate-800/75 px-3 py-3.5 text-center">
                <div className="text-2xl sm:text-3xl font-extrabold text-teal-400 tabular-nums leading-none">
                  {accuracyPct}%
                </div>
                <div className="text-[11px] sm:text-xs font-medium text-slate-400 mt-1.5">
                  Accuracy
                </div>
              </div>

              {showUnansweredStat && (
                <div className="rounded-2xl bg-[#111a2c] border border-slate-800/75 px-3 py-3.5 text-center">
                  <div className="text-2xl sm:text-3xl font-extrabold text-slate-300 tabular-nums leading-none">
                    {unansweredCount}
                  </div>
                  <div className="text-[11px] sm:text-xs font-medium text-slate-400 mt-1.5">
                    Unanswered
                  </div>
                </div>
              )}
            </div>

            {/* Optional Revise My Mistakes CTA (launches existing DueRevisionSessionModal) */}
            {loadState === 'loaded' &&
              reviewRecord &&
              mistakeRevisionWords.length > 0 &&
              onReviseMistakes && (
                <button
                  type="button"
                  onClick={() => {
                    soundManager.playTap();
                    onReviseMistakes(mistakeRevisionWords);
                  }}
                  className="w-full min-h-[44px] px-4 py-2.5 rounded-xl bg-teal-500/12 hover:bg-teal-500/20 border border-teal-500/35 hover:border-teal-400/50 text-teal-200 font-semibold text-xs sm:text-sm transition-colors flex items-center justify-center gap-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-400"
                >
                  <RotateCcw className="w-4 h-4 text-teal-300 shrink-0" />
                  <span>
                    Revise My Mistakes ({mistakeRevisionWords.length})
                  </span>
                </button>
              )}
          </div>

          {/* Sticky Compact Filter Bar (Shown once question review data is available) */}
          {loadState === 'loaded' && reviewRecord && (
            <div className="sticky top-0 z-20 px-4 sm:px-6 py-2.5 bg-[#0b1120]/95 backdrop-blur-md border-y border-slate-800/70">
              <div
                className={`grid gap-2 ${
                  filterCounts.unanswered > 0 ? 'grid-cols-4' : 'grid-cols-3'
                }`}
                role="tablist"
                aria-label="Filter review questions"
              >
                <button
                  type="button"
                  role="tab"
                  aria-selected={activeFilter === 'all'}
                  onClick={() => {
                    soundManager.playTap();
                    setActiveFilter('all');
                  }}
                  className={`min-h-[38px] px-2.5 py-2 rounded-xl text-xs font-semibold tabular-nums transition-colors border truncate ${
                    activeFilter === 'all'
                      ? 'bg-teal-700/85 border-teal-500/55 text-white shadow-sm'
                      : 'bg-[#111a2c] border-slate-800/80 text-slate-300 hover:text-white hover:bg-slate-800/70'
                  }`}
                >
                  All ({filterCounts.all})
                </button>

                <button
                  type="button"
                  role="tab"
                  aria-selected={activeFilter === 'incorrect'}
                  onClick={() => {
                    soundManager.playTap();
                    setActiveFilter('incorrect');
                  }}
                  className={`min-h-[38px] px-2.5 py-2 rounded-xl text-xs font-semibold tabular-nums transition-colors border truncate ${
                    activeFilter === 'incorrect'
                      ? 'bg-rose-600/80 border-rose-400/50 text-white shadow-sm'
                      : 'bg-[#111a2c] border-slate-800/80 text-slate-300 hover:text-white hover:bg-slate-800/70'
                  }`}
                >
                  Incorrect ({filterCounts.incorrect})
                </button>

                <button
                  type="button"
                  role="tab"
                  aria-selected={activeFilter === 'correct'}
                  onClick={() => {
                    soundManager.playTap();
                    setActiveFilter('correct');
                  }}
                  className={`min-h-[38px] px-2.5 py-2 rounded-xl text-xs font-semibold tabular-nums transition-colors border truncate ${
                    activeFilter === 'correct'
                      ? 'bg-emerald-600/80 border-emerald-400/50 text-white shadow-sm'
                      : 'bg-[#111a2c] border-slate-800/80 text-slate-300 hover:text-white hover:bg-slate-800/70'
                  }`}
                >
                  Correct ({filterCounts.correct})
                </button>

                {filterCounts.unanswered > 0 && (
                  <button
                    type="button"
                    role="tab"
                    aria-selected={activeFilter === 'unanswered'}
                    onClick={() => {
                      soundManager.playTap();
                      setActiveFilter('unanswered');
                    }}
                    className={`min-h-[38px] px-2 py-2 rounded-xl text-xs font-semibold tabular-nums transition-colors border truncate ${
                      activeFilter === 'unanswered'
                        ? 'bg-slate-700 border-slate-500 text-white shadow-sm'
                        : 'bg-[#111a2c] border-slate-800/80 text-slate-300 hover:text-white hover:bg-slate-800/70'
                    }`}
                  >
                    Skipped ({filterCounts.unanswered})
                  </button>
                )}
              </div>
            </div>
          )}

          {/* Main Review Content Area */}
          <div className="px-4 sm:px-6 pt-4 space-y-4">
            {/* Loading Skeleton */}
            {loadState === 'loading' && (
              <div className="space-y-4 animate-pulse" aria-busy="true" aria-label="Loading solutions">
                {[1, 2, 3].map((idx) => (
                  <div
                    key={idx}
                    className="rounded-2xl bg-[#111a2c]/80 border border-slate-800/70 p-4 sm:p-5 space-y-3"
                  >
                    <div className="flex items-center justify-between">
                      <div className="h-3 w-36 rounded bg-slate-800" />
                      <div className="h-3 w-16 rounded bg-slate-800" />
                    </div>
                    <div className="h-5 w-3/4 rounded bg-slate-800" />
                    <div className="space-y-2 pt-1">
                      <div className="h-11 rounded-xl bg-slate-800/70" />
                      <div className="h-11 rounded-xl bg-slate-800/70" />
                      <div className="h-11 rounded-xl bg-slate-800/70" />
                      <div className="h-11 rounded-xl bg-slate-800/70" />
                    </div>
                  </div>
                ))}
              </div>
            )}

            {/* Legacy / Aggregate-Only Historical Attempt Notice */}
            {loadState === 'loaded' && loadResult?.status === 'unavailable' && (
              <div className="rounded-2xl bg-[#111a2c] border border-slate-800/80 p-5 sm:p-6 space-y-3">
                <div className="flex items-start gap-3">
                  <div className="w-9 h-9 rounded-xl bg-slate-800/90 border border-slate-700/70 flex items-center justify-center shrink-0">
                    <Info className="w-4 h-4 text-teal-300" />
                  </div>
                  <div className="min-w-0 space-y-1.5">
                    <h3 className="text-sm font-semibold text-slate-100">
                      Question-level solutions unavailable for this earlier attempt
                    </h3>
                    <p className="text-xs sm:text-sm text-slate-400 leading-relaxed">
                      Your score ({attempt.score}/{attempt.maxMarks}), accuracy ({accuracyPct}%), and completion time ({formatDuration(timeTakenSeconds)}) were recorded, but individual question answers were not stored for challenges completed before Solution Review was enabled.
                    </p>
                    <p className="text-xs text-teal-300/90 pt-1">
                      Every new Daily Challenge you complete will automatically save all 20 questions and answers for full review.
                    </p>
                  </div>
                </div>
              </div>
            )}

            {/* Denied State (Uncompleted / Unauthorized Guard) */}
            {loadState === 'loaded' && loadResult?.status === 'denied' && (
              <div className="rounded-2xl bg-rose-950/25 border border-rose-500/35 p-5 sm:p-6 flex items-start gap-3">
                <ShieldAlert className="w-5 h-5 text-rose-400 shrink-0 mt-0.5" />
                <div className="space-y-1">
                  <h3 className="text-sm font-semibold text-rose-200">
                    Solutions locked
                  </h3>
                  <p className="text-xs sm:text-sm text-slate-300 leading-relaxed">
                    {loadResult.error ||
                      'Complete this Daily Challenge before viewing its solutions.'}
                  </p>
                </div>
              </div>
            )}

            {/* Network / Fetch Error State with Retry */}
            {loadState === 'loaded' && loadResult?.status === 'error' && (
              <div className="rounded-2xl bg-[#111a2c] border border-slate-800/80 p-5 sm:p-6 text-center space-y-3">
                <p className="text-sm font-medium text-slate-200">
                  Couldn&apos;t load solutions right now
                </p>
                <p className="text-xs text-slate-400 max-w-sm mx-auto">
                  {loadResult.error || 'Please check your connection and try again.'}
                </p>
                <button
                  type="button"
                  onClick={() => {
                    soundManager.playTap();
                    setReloadNonce((n) => n + 1);
                  }}
                  className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-teal-600/85 hover:bg-teal-500 text-white text-xs font-semibold transition-colors"
                >
                  <RefreshCw className="w-3.5 h-3.5" />
                  <span>Try again</span>
                </button>
              </div>
            )}

            {/* Filtered Empty State */}
            {loadState === 'loaded' && reviewRecord && filteredItems.length === 0 && (
              <div className="rounded-2xl bg-[#111a2c]/70 border border-slate-800/70 px-5 py-8 text-center space-y-1.5">
                <p className="text-sm font-semibold text-slate-200">
                  {activeFilter === 'incorrect'
                    ? 'Zero mistakes in this challenge'
                    : activeFilter === 'correct'
                    ? 'No correct answers recorded'
                    : activeFilter === 'unanswered'
                    ? 'No skipped questions'
                    : 'No questions to display'}
                </p>
                <p className="text-xs text-slate-400">
                  Switch tabs above to inspect the rest of your attempt.
                </p>
              </div>
            )}

            {/* Read-Only Question & Solution Cards */}
            {loadState === 'loaded' &&
              reviewRecord &&
              filteredItems.map((item) => {
                const { snapshot, education, optionDetails, verifiedExplanation, hasVerifiedEducation, questionForVault } = item;
                const categoryLabel = formatReviewCategoryLabel(snapshot.category);
                const cardKey = `${snapshot.questionNumber}_${snapshot.questionId}`;
                const isOptionsExpanded = Boolean(expandedOptionsMap[cardKey]);

                const vaultEntry = vaultById.get(questionForVault.id);
                const isInMistakeVault = Boolean(
                  vaultEntry && (isItemMistake(vaultEntry) || isItemSaved(vaultEntry))
                );
                const isBookmarkedInVault = Boolean(vaultEntry && isItemSaved(vaultEntry));

                const hasOptionMeanings = optionDetails.some(
                  (d) => Boolean(d.englishMeaning || d.hindiMeaning)
                );

                // Clean prompt formatting avoiding duplicate text
                const rawInstruction = (snapshot.instruction || '').trim();
                const rawQuestionText = (snapshot.questionText || '').trim();
                const rawWord = (snapshot.wordOrPhrase || '').trim();
                const showDistinctInstruction = Boolean(
                  rawInstruction &&
                    rawInstruction.toLowerCase() !== rawWord.toLowerCase() &&
                    rawInstruction.toLowerCase() !== rawQuestionText.toLowerCase()
                );

                // Avoid showing verifiedExplanation if it merely repeats targetMeaning verbatim
                const normalizedTargetMeaning = (education.meaningsBreakdown.targetMeaning || '')
                  .trim()
                  .toLowerCase();
                const showSeparateExplanation = Boolean(
                  verifiedExplanation &&
                    verifiedExplanation.trim().toLowerCase() !== normalizedTargetMeaning
                );

                return (
                  <article
                    key={cardKey}
                    className="rounded-2xl bg-[#101829] border border-slate-800/80 p-4 sm:p-5 space-y-3.5"
                  >
                    {/* Card Header: Question Number · Category | Outcome Status */}
                    <div className="flex items-center justify-between gap-2.5">
                      <div className="flex items-center gap-2 min-w-0 flex-wrap">
                        <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-400 tabular-nums">
                          QUESTION {snapshot.questionNumber} · {categoryLabel}
                        </span>
                        {snapshot.exam && (
                          <span className="text-[10px] font-medium text-slate-500 truncate">
                            {snapshot.exam}
                            {snapshot.year ? ` ${snapshot.year}` : ''}
                          </span>
                        )}
                      </div>

                      {snapshot.outcome === 'correct' ? (
                        <span className="inline-flex items-center gap-1 text-xs font-semibold text-emerald-400 shrink-0">
                          <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                          <span>Correct</span>
                        </span>
                      ) : snapshot.outcome === 'incorrect' ? (
                        <span className="inline-flex items-center gap-1 text-xs font-semibold text-rose-400 shrink-0">
                          <XCircle className="w-3.5 h-3.5 shrink-0" />
                          <span>Incorrect</span>
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-1 text-xs font-semibold text-slate-400 shrink-0">
                          <MinusCircle className="w-3.5 h-3.5 shrink-0" />
                          <span>Unanswered</span>
                        </span>
                      )}
                    </div>

                    {/* Question Stem / Target Word */}
                    <div className="space-y-1">
                      {showDistinctInstruction && (
                        <p className="text-xs text-slate-400 leading-relaxed">
                          {rawInstruction}
                        </p>
                      )}
                      {rawQuestionText ? (
                        <h3 className="text-sm sm:text-base font-bold text-slate-50 leading-snug">
                          {rawQuestionText}
                        </h3>
                      ) : (
                        <h3 className="text-base sm:text-lg font-bold text-slate-50 leading-snug">
                          {rawWord}
                        </h3>
                      )}
                      {rawQuestionText &&
                        rawWord &&
                        !rawQuestionText.toLowerCase().includes(rawWord.toLowerCase()) && (
                          <p className="text-sm sm:text-base font-extrabold text-teal-200 pt-0.5">
                            {rawWord}
                          </p>
                        )}
                    </div>

                    {/* Read-Only Answer Options in Exact Original Order */}
                    <div className="space-y-2" role="list" aria-label={`Options for question ${snapshot.questionNumber}`}>
                      {snapshot.options.map((optionText, optIdx) => {
                        const isCorrectOpt = optIdx === snapshot.correctIndex;
                        const isSelectedOpt =
                          snapshot.selectedIndex !== null && optIdx === snapshot.selectedIndex;
                        const isWrongSelected = isSelectedOpt && !isCorrectOpt;
                        const isRightSelected = isSelectedOpt && isCorrectOpt;

                        let containerClass =
                          'bg-[#141e33] border-slate-800/90 text-slate-300';
                        let letterClass = 'text-slate-400';

                        if (isCorrectOpt) {
                          containerClass =
                            'bg-emerald-950/50 border-emerald-500/60 text-emerald-100';
                          letterClass = 'text-emerald-300';
                        } else if (isWrongSelected) {
                          containerClass =
                            'bg-rose-950/50 border-rose-500/60 text-rose-100';
                          letterClass = 'text-rose-300';
                        }

                        return (
                          <div
                            key={optIdx}
                            role="listitem"
                            className={`rounded-xl border px-3.5 py-2.5 sm:py-3 flex items-center justify-between gap-3 ${containerClass}`}
                          >
                            <div className="flex items-baseline gap-2 min-w-0 text-xs sm:text-sm leading-snug">
                              <span className={`font-semibold shrink-0 ${letterClass}`}>
                                {OPTION_LETTERS[optIdx] || `${optIdx + 1}`}.
                              </span>
                              <span className="font-medium break-words">
                                {optionText}
                              </span>
                            </div>

                            {isRightSelected ? (
                              <span className="inline-flex items-center gap-1.5 text-[11px] sm:text-xs font-semibold text-emerald-300 shrink-0">
                                <span>Your answer</span>
                                <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
                              </span>
                            ) : isCorrectOpt ? (
                              <span className="inline-flex items-center gap-1.5 text-[11px] sm:text-xs font-semibold text-emerald-300 shrink-0">
                                <span>Correct answer</span>
                                <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
                              </span>
                            ) : isWrongSelected ? (
                              <span className="inline-flex items-center gap-1.5 text-[11px] sm:text-xs font-semibold text-rose-300 shrink-0">
                                <span>Your answer</span>
                                <XCircle className="w-4 h-4 text-rose-400 shrink-0" />
                              </span>
                            ) : null}
                          </div>
                        );
                      })}
                    </div>

                    {/* Vocabulary Explanation & Meanings Breakdown */}
                    <div className="pt-2 border-t border-slate-800/70 space-y-2.5">
                      {hasVerifiedEducation ? (
                        <>
                          <QuestionSolutionBreakdown
                            breakdown={education.meaningsBreakdown}
                            meaning={education.meaning}
                            hindiMeaning={education.hindiMeaning}
                            rootWordInfo={education.rootWordInfo}
                            category={questionForVault.category}
                            compact
                          />

                          {showSeparateExplanation && (
                            <div className="rounded-xl bg-slate-900/75 border border-slate-800/70 px-3 py-2.5 text-xs text-slate-200 leading-relaxed">
                              <span className="font-semibold text-teal-300">Explanation: </span>
                              <span>{verifiedExplanation}</span>
                            </div>
                          )}

                          {education.exampleSentence && (
                            <div className="rounded-xl bg-slate-900/60 border border-slate-800/60 px-3 py-2 text-xs text-slate-300 leading-relaxed flex items-start gap-2">
                              <Quote className="w-3.5 h-3.5 text-slate-500 shrink-0 mt-0.5" />
                              <span className="italic">{education.exampleSentence}</span>
                            </div>
                          )}

                          {education.mnemonic && (
                            <div className="rounded-xl bg-amber-950/25 border border-amber-500/25 px-3 py-2 text-xs text-amber-200/95 leading-relaxed flex items-start gap-2">
                              <Lightbulb className="w-3.5 h-3.5 text-amber-400 shrink-0 mt-0.5" />
                              <div>
                                <span className="font-semibold text-amber-300">Memory hook: </span>
                                <span>{education.mnemonic}</span>
                              </div>
                            </div>
                          )}

                          {/* Optional Expandable 4-Option Meanings Drawer */}
                          {hasOptionMeanings && (
                            <div>
                              <button
                                type="button"
                                onClick={() => toggleOptionMeanings(cardKey)}
                                className="inline-flex items-center gap-1.5 text-[11px] font-semibold text-slate-400 hover:text-teal-300 transition-colors py-1"
                                aria-expanded={isOptionsExpanded}
                              >
                                <BookOpen className="w-3.5 h-3.5" />
                                <span>
                                  {isOptionsExpanded ? 'Hide option meanings' : 'View option meanings'}
                                </span>
                                {isOptionsExpanded ? (
                                  <ChevronUp className="w-3.5 h-3.5" />
                                ) : (
                                  <ChevronDown className="w-3.5 h-3.5" />
                                )}
                              </button>

                              {isOptionsExpanded && (
                                <div className="mt-2 rounded-xl bg-slate-950/60 border border-slate-800/70 divide-y divide-slate-800/60 overflow-hidden">
                                  {optionDetails.map((detail, idx) => (
                                    <div key={idx} className="px-3 py-2 text-xs space-y-0.5">
                                      <div className="flex items-center gap-1.5">
                                        <span className="font-semibold text-slate-400">
                                          {OPTION_LETTERS[idx] || idx + 1}.
                                        </span>
                                        <span
                                          className={`font-semibold ${
                                            detail.isCorrect
                                              ? 'text-emerald-300'
                                              : 'text-slate-200'
                                          }`}
                                        >
                                          {detail.option}
                                        </span>
                                      </div>
                                      {detail.englishMeaning ? (
                                        <p className="text-slate-300 leading-relaxed pl-4">
                                          {detail.englishMeaning}
                                        </p>
                                      ) : null}
                                      {detail.hindiMeaning ? (
                                        <p className="text-amber-200/85 leading-relaxed pl-4">
                                          {detail.hindiMeaning}
                                        </p>
                                      ) : null}
                                      {!detail.englishMeaning && !detail.hindiMeaning && (
                                        <p className="text-slate-500 italic pl-4">
                                          Meaning not available
                                        </p>
                                      )}
                                    </div>
                                  ))}
                                </div>
                              )}
                            </div>
                          )}
                        </>
                      ) : (
                        <p className="text-xs text-slate-400 italic">
                          Detailed vocabulary explanation is not available for this question yet.
                        </p>
                      )}
                    </div>

                    {/* Mistake Vault Action Footer */}
                    {(onSaveMistakeToVault || onToggleBookmarkQuestion) && (
                      <div className="pt-2 border-t border-slate-800/60 flex items-center justify-end gap-2">
                        {snapshot.outcome === 'incorrect' && onSaveMistakeToVault ? (
                          isInMistakeVault ? (
                            <span className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-emerald-500/10 border border-emerald-500/25 text-xs font-semibold text-emerald-300">
                              <BookmarkCheck className="w-3.5 h-3.5 shrink-0" />
                              <span>Saved to Mistake Vault</span>
                            </span>
                          ) : (
                            <button
                              type="button"
                              onClick={() => {
                                soundManager.playTap();
                                onSaveMistakeToVault(questionForVault);
                              }}
                              className="inline-flex items-center gap-1.5 min-h-[36px] px-3 py-1.5 rounded-lg bg-slate-800/90 hover:bg-slate-700/90 border border-slate-700/80 text-xs font-semibold text-slate-200 hover:text-white transition-colors"
                            >
                              <Bookmark className="w-3.5 h-3.5 text-rose-400 shrink-0" />
                              <span>Save to Mistake Vault</span>
                            </button>
                          )
                        ) : onToggleBookmarkQuestion ? (
                          <button
                            type="button"
                            onClick={() => {
                              soundManager.playTap();
                              onToggleBookmarkQuestion(questionForVault);
                            }}
                            className={`inline-flex items-center gap-1.5 min-h-[36px] px-3 py-1.5 rounded-lg border text-xs font-semibold transition-colors ${
                              isBookmarkedInVault
                                ? 'bg-amber-500/12 border-amber-500/35 text-amber-300 hover:bg-amber-500/20'
                                : 'bg-slate-800/80 border-slate-700/70 text-slate-300 hover:text-white hover:bg-slate-700/80'
                            }`}
                          >
                            {isBookmarkedInVault ? (
                              <>
                                <BookmarkCheck className="w-3.5 h-3.5 shrink-0" />
                                <span>Saved in Vault</span>
                              </>
                            ) : (
                              <>
                                <Bookmark className="w-3.5 h-3.5 shrink-0" />
                                <span>Save to Vault</span>
                              </>
                            )}
                          </button>
                        ) : null}
                      </div>
                    )}
                  </article>
                );
              })}
          </div>
        </div>
      </div>
    </div>
  );
};
