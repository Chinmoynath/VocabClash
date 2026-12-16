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
      className="fixed inset-0 z-[60] flex items-end sm:items-center justify-center sm:p-4 bg-slate-900/50 dark:bg-[#0A0B0E]/92 backdrop-blur-md animate-fadeIn"
      onClick={() => {
        soundManager.playTap();
        onClose();
      }}
      role="dialog"
      aria-modal="true"
      aria-labelledby="daily-challenge-review-title"
    >
      <div
        className="relative w-full sm:max-w-2xl bg-[#F8FAFC] sm:border sm:border-[#E2E8F0] dark:bg-[#0A0B0E] sm:dark:border-[#272B36] rounded-t-3xl sm:rounded-3xl dark:rounded-t-3xl sm:dark:rounded-2xl shadow-2xl overflow-hidden flex flex-col h-[95dvh] sm:h-[90vh]"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Top Navigation Header */}
        <header className="px-4 sm:px-6 pt-3.5 sm:pt-5 pb-3.5 border-b border-[#E2E8F0] bg-white dark:border-[#272B36] dark:bg-[#0A0B0E] shrink-0">
          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={() => {
                soundManager.playTap();
                onClose();
              }}
              className="w-9 h-9 sm:w-10 sm:h-10 rounded-full bg-white border border-[#E2E8F0] text-[#475569] hover:text-[#0F172A] hover:bg-[#F8FAFC] dark:w-9 dark:h-9 dark:rounded-full dark:bg-[#111318] dark:border-[#272B36] dark:text-[#D1D5DB] dark:hover:text-white dark:hover:bg-[#222630] flex items-center justify-center transition-colors shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#006A63] dark:focus-visible:ring-[#FB923C] cursor-pointer"
              aria-label="Back to Challenge History"
            >
              <ArrowLeft className="w-4 h-4 sm:w-5 sm:h-5" />
            </button>

            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-2 flex-wrap">
                <h2
                  id="daily-challenge-review-title"
                  className="text-base sm:text-lg font-daybreak-serif font-bold tracking-tight text-[#0F172A] dark:text-white truncate"
                >
                  Daily Challenge Review
                </h2>
              </div>
              <div className="flex items-center gap-1.5 sm:gap-2 text-xs text-[#475569] dark:text-[#D1D5DB] mt-0.5 flex-wrap">
                <span className="font-semibold dark:font-medium text-[#475569] dark:text-[#D1D5DB]">
                  {formatFullDisplayDate(attempt.date)}
                </span>
                {isToday && (
                  <span className="text-[11px] font-semibold text-[#006A63] dark:text-[#FB923C]">
                    Today
                  </span>
                )}
                <span className="text-[#CBD5E1] dark:text-[#9CA3AF]" aria-hidden="true">·</span>
                <span className="font-daybreak-mono dark:font-sans tabular-nums">{totalQuestions} questions</span>
                <span className="text-[#CBD5E1] dark:text-[#9CA3AF]" aria-hidden="true">·</span>
                <span className="inline-flex items-center gap-1 font-daybreak-mono dark:font-sans tabular-nums">
                  <Clock className="w-3 h-3 text-[#64748B] dark:text-[#9CA3AF]" />
                  {formatDuration(timeTakenSeconds)}
                </span>
                {lpEarned > 0 && (
                  <>
                    <span className="text-[#CBD5E1] dark:text-[#9CA3AF]" aria-hidden="true">·</span>
                    <span className="inline-flex items-center gap-0.5 font-daybreak-mono font-semibold text-[#B45309] dark:text-[#FB923C] tabular-nums">
                      <Zap className="w-3 h-3 text-[#B45309] dark:text-[#FB923C]" />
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
              <div className="rounded-2xl dark:rounded-xl bg-white border border-[#E2E8F0] shadow-[0_1px_2px_rgba(15,23,42,0.03)] dark:bg-[#111318] dark:border-[#272B36] dark:shadow-none px-3 py-3.5 text-center">
                <div className="text-2xl sm:text-3xl font-daybreak-mono dark:font-daybreak-serif font-bold text-[#006A63] dark:text-[#2DD4BF] tabular-nums leading-none">
                  {correctCount}
                </div>
                <div className="text-[11px] sm:text-xs font-semibold text-[#475569] dark:text-[#9CA3AF] mt-1.5">
                  Correct
                </div>
              </div>

              <div className="rounded-2xl dark:rounded-xl bg-white border border-[#E2E8F0] shadow-[0_1px_2px_rgba(15,23,42,0.03)] dark:bg-[#111318] dark:border-[#272B36] dark:shadow-none px-3 py-3.5 text-center">
                <div className="text-2xl sm:text-3xl font-daybreak-mono dark:font-daybreak-serif font-bold text-[#BA1A1A] dark:text-[#F87171] tabular-nums leading-none">
                  {wrongCount}
                </div>
                <div className="text-[11px] sm:text-xs font-semibold text-[#475569] dark:text-[#9CA3AF] mt-1.5">
                  Incorrect
                </div>
              </div>

              <div className="rounded-2xl dark:rounded-xl bg-white border border-[#E2E8F0] shadow-[0_1px_2px_rgba(15,23,42,0.03)] dark:bg-[#111318] dark:border-[#272B36] dark:shadow-none px-3 py-3.5 text-center">
                <div className="text-2xl sm:text-3xl font-daybreak-mono dark:font-daybreak-serif font-bold text-[#0051AF] dark:text-[#FB923C] tabular-nums leading-none">
                  {accuracyPct}%
                </div>
                <div className="text-[11px] sm:text-xs font-semibold text-[#475569] dark:text-[#9CA3AF] mt-1.5">
                  Accuracy
                </div>
              </div>

              {showUnansweredStat && (
                <div className="rounded-2xl dark:rounded-xl bg-white border border-[#E2E8F0] shadow-[0_1px_2px_rgba(15,23,42,0.03)] dark:bg-[#111318] dark:border-[#272B36] dark:shadow-none px-3 py-3.5 text-center">
                  <div className="text-2xl sm:text-3xl font-daybreak-mono dark:font-daybreak-serif font-bold text-[#475569] dark:text-[#D1D5DB] tabular-nums leading-none">
                    {unansweredCount}
                  </div>
                  <div className="text-[11px] sm:text-xs font-semibold text-[#475569] dark:text-[#9CA3AF] mt-1.5">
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
                  className="w-full min-h-[44px] px-4 py-2.5 rounded-xl bg-[#006A63] hover:bg-[#00554F] border border-[#006A63] text-white shadow-xs dark:bg-[#3A190A] dark:hover:bg-[#C2410C] dark:border-[#8A4423] dark:hover:border-[#C2410C] dark:text-[#FB923C] dark:hover:text-white dark:shadow-none font-semibold text-xs sm:text-sm transition-colors flex items-center justify-center gap-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#006A63] dark:focus-visible:ring-[#FB923C] cursor-pointer"
                >
                  <RotateCcw className="w-4 h-4 text-white dark:text-current shrink-0" />
                  <span className="tabular-nums">
                    Revise My Mistakes ({mistakeRevisionWords.length})
                  </span>
                </button>
              )}
          </div>

          {/* Sticky Compact Filter Bar (Shown once question review data is available) */}
          {loadState === 'loaded' && reviewRecord && (
            <div className="sticky top-0 z-20 px-4 sm:px-6 py-2.5 bg-[#F8FAFC]/95 dark:bg-[#0A0B0E]/95 backdrop-blur-md">
              <div
                className={`flex items-center gap-2 overflow-x-auto no-scrollbar dark:grid ${
                  filterCounts.unanswered > 0 ? 'dark:grid-cols-4' : 'dark:grid-cols-3'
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
                  className={`min-h-[34px] dark:min-h-[36px] px-3.5 dark:px-2.5 py-1.5 rounded-full dark:rounded-xl text-xs font-semibold tabular-nums transition-colors border shrink-0 dark:truncate cursor-pointer ${
                    activeFilter === 'all'
                      ? 'bg-[#006A63] border-[#006A63] text-white shadow-2xs dark:bg-[#C2410C] dark:border-[#C2410C] dark:shadow-none'
                      : 'bg-white border-[#E2E8F0] text-[#475569] hover:text-[#0F172A] hover:bg-[#F1F5F9] dark:bg-[#111318] dark:border-[#272B36] dark:text-[#D1D5DB] dark:hover:text-white dark:hover:bg-[#181B22]'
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
                  className={`min-h-[34px] dark:min-h-[36px] px-3.5 dark:px-2.5 py-1.5 rounded-full dark:rounded-xl text-xs font-semibold tabular-nums transition-colors border shrink-0 dark:truncate cursor-pointer ${
                    activeFilter === 'incorrect'
                      ? 'bg-[#BA1A1A] border-[#BA1A1A] text-white shadow-2xs dark:bg-[#C2410C] dark:border-[#C2410C] dark:shadow-none'
                      : 'bg-white border-[#E2E8F0] text-[#475569] hover:text-[#0F172A] hover:bg-[#F1F5F9] dark:bg-[#111318] dark:border-[#272B36] dark:text-[#D1D5DB] dark:hover:text-white dark:hover:bg-[#181B22]'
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
                  className={`min-h-[34px] dark:min-h-[36px] px-3.5 dark:px-2.5 py-1.5 rounded-full dark:rounded-xl text-xs font-semibold tabular-nums transition-colors border shrink-0 dark:truncate cursor-pointer ${
                    activeFilter === 'correct'
                      ? 'bg-[#006A63] border-[#006A63] text-white shadow-2xs dark:bg-[#C2410C] dark:border-[#C2410C] dark:shadow-none'
                      : 'bg-white border-[#E2E8F0] text-[#475569] hover:text-[#0F172A] hover:bg-[#F1F5F9] dark:bg-[#111318] dark:border-[#272B36] dark:text-[#D1D5DB] dark:hover:text-white dark:hover:bg-[#181B22]'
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
                    className={`min-h-[34px] dark:min-h-[36px] px-3.5 dark:px-2 py-1.5 rounded-full dark:rounded-xl text-xs font-semibold tabular-nums transition-colors border shrink-0 dark:truncate cursor-pointer ${
                      activeFilter === 'unanswered'
                        ? 'bg-[#475569] border-[#475569] text-white shadow-2xs dark:bg-[#C2410C] dark:border-[#C2410C] dark:shadow-none'
                        : 'bg-white border-[#E2E8F0] text-[#475569] hover:text-[#0F172A] hover:bg-[#F1F5F9] dark:bg-[#111318] dark:border-[#272B36] dark:text-[#D1D5DB] dark:hover:text-white dark:hover:bg-[#181B22]'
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
                    className="rounded-2xl dark:rounded-xl bg-white border border-[#E2E8F0] dark:bg-[#111318] dark:border-[#272B36] p-4 sm:p-5 space-y-3"
                  >
                    <div className="flex items-center justify-between">
                      <div className="h-3 w-36 rounded bg-[#E2E8F0] dark:bg-[#222630]" />
                      <div className="h-3 w-16 rounded bg-[#E2E8F0] dark:bg-[#222630]" />
                    </div>
                    <div className="h-5 w-3/4 rounded bg-[#E2E8F0] dark:bg-[#222630]" />
                    <div className="space-y-2 pt-1">
                      <div className="h-11 rounded-xl bg-[#F1F5F9] dark:bg-[#181B22]" />
                      <div className="h-11 rounded-xl bg-[#F1F5F9] dark:bg-[#181B22]" />
                      <div className="h-11 rounded-xl bg-[#F1F5F9] dark:bg-[#181B22]" />
                      <div className="h-11 rounded-xl bg-[#F1F5F9] dark:bg-[#181B22]" />
                    </div>
                  </div>
                ))}
              </div>
            )}

            {/* Legacy / Aggregate-Only Historical Attempt Notice */}
            {loadState === 'loaded' && loadResult?.status === 'unavailable' && (
              <div className="rounded-2xl dark:rounded-xl bg-white border border-[#E2E8F0] dark:bg-[#111318] dark:border-[#272B36] p-5 sm:p-6 space-y-3">
                <div className="flex items-start gap-3">
                  <div className="w-9 h-9 rounded-xl bg-[#E6F7F5] border border-[#B2E3DD] dark:bg-[#3A190A] dark:border-[#8A4423] flex items-center justify-center shrink-0">
                    <Info className="w-4 h-4 text-[#006A63] dark:text-[#FB923C]" />
                  </div>
                  <div className="min-w-0 space-y-1.5">
                    <h3 className="text-sm font-semibold text-[#0F172A] dark:text-white">
                      Question-level solutions unavailable for this earlier attempt
                    </h3>
                    <p className="text-xs sm:text-sm text-[#475569] dark:text-[#D1D5DB] leading-relaxed">
                      Your score ({attempt.score}/{attempt.maxMarks}), accuracy ({accuracyPct}%), and completion time ({formatDuration(timeTakenSeconds)}) were recorded, but individual question answers were not stored for challenges completed before Solution Review was enabled.
                    </p>
                    <p className="text-xs font-medium text-[#006A63] dark:text-[#2DD4BF] pt-1">
                      Every new Daily Challenge you complete will automatically save all 20 questions and answers for full review.
                    </p>
                  </div>
                </div>
              </div>
            )}

            {/* Denied State (Uncompleted / Unauthorized Guard) */}
            {loadState === 'loaded' && loadResult?.status === 'denied' && (
              <div className="rounded-2xl dark:rounded-xl bg-[#FEF2F2] border border-[#FECACA] dark:bg-[#331517] dark:border-[#DC2626] p-5 sm:p-6 flex items-start gap-3">
                <ShieldAlert className="w-5 h-5 text-[#BA1A1A] dark:text-[#F87171] shrink-0 mt-0.5" />
                <div className="space-y-1">
                  <h3 className="text-sm font-semibold text-[#93000A] dark:text-[#F87171]">
                    Solutions locked
                  </h3>
                  <p className="text-xs sm:text-sm text-[#475569] dark:text-[#D1D5DB] leading-relaxed">
                    {loadResult.error ||
                      'Complete this Daily Challenge before viewing its solutions.'}
                  </p>
                </div>
              </div>
            )}

            {/* Network / Fetch Error State with Retry */}
            {loadState === 'loaded' && loadResult?.status === 'error' && (
              <div className="rounded-2xl dark:rounded-xl bg-white border border-[#E2E8F0] dark:bg-[#111318] dark:border-[#272B36] p-5 sm:p-6 text-center space-y-3">
                <p className="text-sm font-semibold text-[#0F172A] dark:text-white">
                  Couldn&apos;t load solutions right now
                </p>
                <p className="text-xs text-[#475569] dark:text-[#9CA3AF] max-w-sm mx-auto">
                  {loadResult.error || 'Please check your connection and try again.'}
                </p>
                <button
                  type="button"
                  onClick={() => {
                    soundManager.playTap();
                    setReloadNonce((n) => n + 1);
                  }}
                  className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-[#006A63] hover:bg-[#00554F] dark:bg-[#C2410C] dark:hover:bg-[#9A3412] text-white text-xs font-semibold transition-colors cursor-pointer"
                >
                  <RefreshCw className="w-3.5 h-3.5" />
                  <span>Try again</span>
                </button>
              </div>
            )}

            {/* Filtered Empty State */}
            {loadState === 'loaded' && reviewRecord && filteredItems.length === 0 && (
              <div className="rounded-2xl dark:rounded-xl bg-white border border-[#E2E8F0] dark:bg-[#111318] dark:border-[#272B36] px-5 py-8 text-center space-y-1.5">
                <p className="text-sm font-semibold text-[#0F172A] dark:text-white">
                  {activeFilter === 'incorrect'
                    ? 'Zero mistakes in this challenge'
                    : activeFilter === 'correct'
                    ? 'No correct answers recorded'
                    : activeFilter === 'unanswered'
                    ? 'No skipped questions'
                    : 'No questions to display'}
                </p>
                <p className="text-xs text-[#475569] dark:text-[#9CA3AF]">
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

                const hasVaultActions = Boolean(onSaveMistakeToVault || onToggleBookmarkQuestion);
                const showFooterRow =
                  (hasVerifiedEducation && hasOptionMeanings) || hasVaultActions;

                return (
                  <article
                    key={cardKey}
                    className="rounded-2xl dark:rounded-xl bg-white border border-[#E2E8F0] shadow-[0_1px_2px_rgba(15,23,42,0.03)] dark:bg-[#111318] dark:border-[#272B36] dark:shadow-none p-4 sm:p-5 space-y-3.5"
                  >
                    {/* Card Header: Question Number · Category | Outcome Status */}
                    <div className="flex items-center justify-between gap-2.5">
                      <div className="flex items-center gap-2 min-w-0 flex-wrap">
                        <span className="text-[11px] font-bold dark:font-semibold uppercase tracking-wider text-[#475569] dark:text-[#D1D5DB] tabular-nums">
                          QUESTION {snapshot.questionNumber} · {categoryLabel}
                        </span>
                        {snapshot.exam && (
                          <span className="text-[10px] dark:text-[11px] font-semibold dark:font-medium px-2.5 py-0.5 rounded-full bg-[#EFF6FF] text-[#002E69] dark:px-0 dark:py-0 dark:rounded-none dark:bg-transparent dark:text-[#9CA3AF] truncate">
                            {snapshot.exam}
                            {snapshot.year ? ` ${snapshot.year}` : ''}
                          </span>
                        )}
                      </div>

                      {snapshot.outcome === 'correct' ? (
                        <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-[#E6F7F5] text-[#006A63] dark:px-0 dark:py-0 dark:rounded-none dark:bg-transparent text-xs font-semibold dark:text-[#2DD4BF] shrink-0">
                          <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                          <span>Correct</span>
                        </span>
                      ) : snapshot.outcome === 'incorrect' ? (
                        <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-[#FEF2F2] text-[#BA1A1A] dark:px-0 dark:py-0 dark:rounded-none dark:bg-transparent text-xs font-semibold dark:text-[#F87171] shrink-0">
                          <XCircle className="w-3.5 h-3.5 shrink-0" />
                          <span>Incorrect</span>
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-[#F1F5F9] text-[#475569] dark:px-0 dark:py-0 dark:rounded-none dark:bg-transparent text-xs font-semibold dark:text-[#9CA3AF] shrink-0">
                          <MinusCircle className="w-3.5 h-3.5 shrink-0" />
                          <span>Unanswered</span>
                        </span>
                      )}
                    </div>

                    {/* Question Stem / Target Word */}
                    <div className="space-y-1">
                      {showDistinctInstruction && (
                        <p className="text-sm text-[#475569] dark:text-[#D1D5DB] leading-relaxed">
                          {rawInstruction}
                        </p>
                      )}
                      {rawQuestionText ? (
                        <h3
                          className={
                            rawWord && !rawQuestionText.toLowerCase().includes(rawWord.toLowerCase())
                              ? 'text-sm text-[#475569] font-normal leading-relaxed dark:text-sm dark:text-[#D1D5DB]'
                              : 'text-base sm:text-lg font-daybreak-serif font-bold dark:font-semibold text-[#0F172A] dark:text-white leading-snug'
                          }
                        >
                          {rawQuestionText}
                        </h3>
                      ) : (
                        <h3 className="text-[26px] font-daybreak-serif dark:text-lg font-bold dark:font-semibold text-[#0F172A] dark:text-white leading-tight">
                          {rawWord}
                        </h3>
                      )}
                      {rawQuestionText &&
                        rawWord &&
                        !rawQuestionText.toLowerCase().includes(rawWord.toLowerCase()) && (
                          <p className="text-[26px] font-daybreak-serif dark:text-lg font-bold dark:font-semibold text-[#0F172A] dark:text-white leading-tight pt-0.5">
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
                          'bg-white border-[#E2E8F0] text-[#0F172A] dark:bg-[#181B22] dark:border-[#272B36] dark:text-[#D1D5DB]';
                        let letterBadgeClass =
                          'w-7 h-7 rounded-md bg-[#F1F5F9] text-[#475569] font-daybreak-mono text-xs font-bold flex items-center justify-center shrink-0 dark:w-auto dark:h-auto dark:rounded-none dark:bg-transparent dark:text-[#9CA3AF]';

                        if (isCorrectOpt) {
                          containerClass =
                            'bg-[#E6F7F5] border-[#006A63] text-[#003733] dark:bg-[#0D2C28] dark:border-[#14B8A6] dark:text-white';
                          letterBadgeClass =
                            'w-7 h-7 rounded-md bg-[#006A63] text-white font-daybreak-mono text-xs font-bold flex items-center justify-center shrink-0 dark:w-auto dark:h-auto dark:rounded-none dark:bg-transparent dark:text-white';
                        } else if (isWrongSelected) {
                          containerClass =
                            'bg-[#FEF2F2] border-[#BA1A1A] text-[#93000A] dark:bg-[#331517] dark:border-[#DC2626] dark:text-white';
                          letterBadgeClass =
                            'w-7 h-7 rounded-md bg-[#BA1A1A] text-white font-daybreak-mono text-xs font-bold flex items-center justify-center shrink-0 dark:w-auto dark:h-auto dark:rounded-none dark:bg-transparent dark:text-white';
                        }

                        return (
                          <div
                            key={optIdx}
                            role="listitem"
                            className={`rounded-xl border px-3.5 py-2.5 sm:py-3 flex items-center justify-between gap-3 ${containerClass}`}
                          >
                            <div className="flex items-center gap-2.5 sm:gap-2 min-w-0 text-xs sm:text-sm leading-snug">
                              <span className={letterBadgeClass}>
                                {OPTION_LETTERS[optIdx] || `${optIdx + 1}`}
                                <span className="hidden dark:inline">.</span>
                              </span>
                              <span className={`${isCorrectOpt ? 'font-semibold dark:font-normal' : 'font-medium dark:font-normal'} break-words`}>
                                {optionText}
                              </span>
                            </div>

                            {isRightSelected ? (
                              <span className="inline-flex items-center gap-1.5 text-[11px] sm:text-xs font-semibold text-[#006A63] dark:text-[#2DD4BF] shrink-0">
                                <span>Your answer</span>
                                <CheckCircle2 className="w-4 h-4 text-[#006A63] dark:text-[#2DD4BF] shrink-0" />
                              </span>
                            ) : isCorrectOpt ? (
                              <span className="inline-flex items-center gap-1.5 text-[11px] sm:text-xs font-semibold text-[#006A63] dark:text-[#2DD4BF] shrink-0">
                                <span className="dark:hidden">Correct</span>
                                <span className="hidden dark:inline">Correct answer</span>
                                <CheckCircle2 className="w-4 h-4 text-[#006A63] dark:text-[#2DD4BF] shrink-0" />
                              </span>
                            ) : isWrongSelected ? (
                              <span className="inline-flex items-center gap-1.5 text-[11px] sm:text-xs font-semibold text-[#BA1A1A] dark:text-[#F87171] shrink-0">
                                <span>Your answer</span>
                                <XCircle className="w-4 h-4 text-[#BA1A1A] dark:text-[#F87171] shrink-0" />
                              </span>
                            ) : null}
                          </div>
                        );
                      })}
                    </div>

                    {/* Vocabulary Explanation & Meanings Breakdown */}
                    <div className="pt-2.5 border-t border-[#E2E8F0] dark:border-[#272B36] space-y-2.5">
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
                            <div className="rounded-xl bg-[#F8FAFC] border border-[#E2E8F0] dark:bg-[#181B22] dark:border-[#272B36] px-3 dark:px-3.5 py-2.5 dark:py-3 text-xs dark:text-[13px] text-[#475569] dark:text-[#D1D5DB] leading-relaxed">
                              <span className="font-semibold text-[#0F172A] dark:text-[#FB923C]">Explanation: </span>
                              <span>{verifiedExplanation}</span>
                            </div>
                          )}

                          {education.exampleSentence && (
                            <div className="rounded-xl bg-[#F8FAFC] border border-[#E2E8F0] dark:bg-[#181B22] dark:border-[#272B36] px-3 dark:px-3.5 py-2 dark:py-3 text-xs dark:text-[13px] text-[#475569] dark:text-[#D1D5DB] leading-relaxed flex items-start gap-2">
                              <Quote className="w-3.5 h-3.5 text-[#64748B] dark:text-[#9CA3AF] shrink-0 mt-0.5" />
                              <span className="italic">{education.exampleSentence}</span>
                            </div>
                          )}

                          {education.mnemonic && (
                            <div className="rounded-xl bg-[#FEF3C7] border border-[#FDE68A] dark:bg-[#3A190A] dark:border-[#8A4423] px-3 dark:px-3.5 py-2.5 dark:py-3 text-xs dark:text-[13px] text-[#0F172A] dark:text-white leading-relaxed flex items-start gap-2">
                              <Lightbulb className="w-3.5 h-3.5 text-[#B45309] dark:text-[#FB923C] shrink-0 mt-0.5" />
                              <div>
                                <span className="font-semibold text-[#B45309] dark:text-[#FB923C] block mb-0.5 dark:inline dark:mb-0">
                                  <span className="dark:hidden">Memory Hook</span>
                                  <span className="hidden dark:inline">Memory hook: </span>
                                </span>
                                <span>{education.mnemonic}</span>
                              </div>
                            </div>
                          )}
                        </>
                      ) : (
                        <p className="text-xs text-[#64748B] dark:text-[#9CA3AF] italic">
                          Detailed vocabulary explanation is not available for this question yet.
                        </p>
                      )}
                    </div>

                    {/* Footer Action Row: Collapsible Option Meanings + Save to Mistake Vault */}
                    {showFooterRow && (
                      <div className="pt-2.5 border-t border-[#E2E8F0] dark:border-[#272B36] space-y-2.5">
                        <div className="flex items-center justify-between gap-2 flex-wrap">
                          {hasVerifiedEducation && hasOptionMeanings ? (
                            <button
                              type="button"
                              onClick={() => toggleOptionMeanings(cardKey)}
                              className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#475569] hover:text-[#0F172A] dark:text-[#D1D5DB] dark:hover:text-white transition-colors py-1 cursor-pointer"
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
                          ) : (
                            <span />
                          )}

                          {hasVaultActions && (
                            <div className="flex items-center gap-2 ml-auto">
                              {snapshot.outcome === 'incorrect' && onSaveMistakeToVault ? (
                                isInMistakeVault ? (
                                  <span className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg dark:rounded-xl bg-[#E6F7F5] border border-[#B2E3DD] text-xs font-semibold text-[#006A63] dark:bg-[#0D2C28] dark:border-[#14B8A6] dark:text-[#2DD4BF]">
                                    <BookmarkCheck className="w-3.5 h-3.5 shrink-0" />
                                    <span>Saved to Vault</span>
                                  </span>
                                ) : (
                                  <button
                                    type="button"
                                    onClick={() => {
                                      soundManager.playTap();
                                      onSaveMistakeToVault(questionForVault);
                                    }}
                                    className="inline-flex items-center gap-1.5 min-h-[36px] px-3 py-1.5 rounded-lg dark:rounded-xl bg-white hover:bg-[#F8FAFC] border border-[#E2E8F0] text-xs font-semibold text-[#0F172A] dark:bg-[#181B22] dark:hover:bg-[#222630] dark:border-[#272B36] dark:hover:border-[#8A4423] dark:text-white transition-colors cursor-pointer"
                                  >
                                    <Bookmark className="w-3.5 h-3.5 text-[#BA1A1A] dark:text-[#F87171] shrink-0" />
                                    <span className="dark:hidden">Save to Vault</span>
                                    <span className="hidden dark:inline">Save to Mistake Vault</span>
                                  </button>
                                )
                              ) : onToggleBookmarkQuestion ? (
                                <button
                                  type="button"
                                  onClick={() => {
                                    soundManager.playTap();
                                    onToggleBookmarkQuestion(questionForVault);
                                  }}
                                  className={`inline-flex items-center gap-1.5 min-h-[36px] px-3 py-1.5 rounded-lg dark:rounded-xl border text-xs font-semibold transition-colors cursor-pointer ${
                                    isBookmarkedInVault
                                      ? 'bg-[#FEF3C7] border-[#FDE68A] text-[#B45309] hover:bg-[#FDE68A]/70 dark:bg-[#3A190A] dark:border-[#8A4423] dark:text-[#FB923C] dark:hover:bg-[#C2410C]/20'
                                      : 'bg-white border-[#E2E8F0] text-[#0F172A] hover:bg-[#F8FAFC] dark:bg-[#181B22] dark:border-[#272B36] dark:text-white dark:hover:border-[#8A4423] dark:hover:bg-[#222630]'
                                  }`}
                                >
                                  {isBookmarkedInVault ? (
                                    <>
                                      <BookmarkCheck className="w-3.5 h-3.5 shrink-0" />
                                      <span>Saved in Vault</span>
                                    </>
                                  ) : (
                                    <>
                                      <Bookmark className="w-3.5 h-3.5 text-[#BA1A1A] dark:text-[#F87171] shrink-0" />
                                      <span className="dark:hidden">Save to Vault</span>
                                      <span className="hidden dark:inline">Save to Mistake Vault</span>
                                    </>
                                  )}
                                </button>
                              ) : null}
                            </div>
                          )}
                        </div>

                        {hasVerifiedEducation && hasOptionMeanings && isOptionsExpanded && (
                          <div className="rounded-xl bg-[#F8FAFC] border border-[#E2E8F0] divide-y divide-[#E2E8F0] dark:bg-[#181B22] dark:border-[#272B36] dark:divide-[#272B36] overflow-hidden">
                            {optionDetails.map((detail, idx) => (
                              <div key={idx} className="px-3 py-2 text-xs space-y-0.5">
                                <div className="flex items-center gap-1.5">
                                  <span className="font-semibold font-daybreak-mono text-[#0F172A] dark:text-[#9CA3AF]">
                                    {OPTION_LETTERS[idx] || idx + 1}.
                                  </span>
                                  <span
                                    className={`font-semibold ${
                                      detail.isCorrect
                                        ? 'text-[#006A63] dark:text-[#2DD4BF]'
                                        : 'text-[#0F172A] dark:text-white'
                                    }`}
                                  >
                                    {detail.option}
                                  </span>
                                </div>
                                {detail.englishMeaning ? (
                                  <p className="text-[#475569] dark:text-[#D1D5DB] leading-relaxed pl-4">
                                    {detail.englishMeaning}
                                  </p>
                                ) : null}
                                {detail.hindiMeaning ? (
                                  <p className="text-[#9B2F00] dark:text-[#FB923C] leading-relaxed pl-4">
                                    {detail.hindiMeaning}
                                  </p>
                                ) : null}
                                {!detail.englishMeaning && !detail.hindiMeaning && (
                                  <p className="text-[#64748B] dark:text-[#9CA3AF] italic pl-4">
                                    Meaning not available
                                  </p>
                                )}
                              </div>
                            ))}
                          </div>
                        )}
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
