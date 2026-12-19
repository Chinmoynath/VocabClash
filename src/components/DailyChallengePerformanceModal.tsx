import React, { useState, useMemo, useEffect, useRef } from 'react';
import {
  X,
  CheckCircle2,
  ArrowUpRight,
  ArrowDownRight,
  Minus,
  ChevronDown,
  ChevronUp,
  ChevronRight,
} from 'lucide-react';
import { Question, SavedWord } from '../types';
import {
  DailyChallengeAttempt,
  formatDisplayDate,
  formatDuration,
  getTodayDateString,
  getLast30DaysChallengeAttempts,
  calculateDailyChallengeReportStats,
} from '../services/dailyChallengeService';
import { computeDailyChallengeChartLayout } from '../utils/dailyChallengeHistoryUtils';
import { DailyChallengeReviewModal } from './DailyChallengeReviewModal';
import { soundManager } from '../utils/audio';
import { useTheme } from '../contexts/ThemeContext';

interface DailyChallengePerformanceModalProps {
  isOpen: boolean;
  onClose: () => void;
  history: DailyChallengeAttempt[];
  todayAttempt: DailyChallengeAttempt | null;
  userId?: string | null;
  savedWords?: SavedWord[];
  onSaveMistakeToVault?: (question: Question) => void;
  onToggleBookmarkQuestion?: (question: Question) => void;
  onReviseMistakes?: (words: SavedWord[]) => void;
  initialReviewAttempt?: DailyChallengeAttempt | null;
  onInitialReviewConsumed?: () => void;
}

type ReportMetricTab = 'accuracy' | 'score';

const INITIAL_HISTORY_LIMIT = 5;

export const DailyChallengePerformanceModal: React.FC<DailyChallengePerformanceModalProps> = ({
  isOpen,
  onClose,
  history,
  todayAttempt,
  userId,
  savedWords = [],
  onSaveMistakeToVault,
  onToggleBookmarkQuestion,
  onReviseMistakes,
  initialReviewAttempt = null,
  onInitialReviewConsumed,
}) => {
  const { isDark } = useTheme();
  const [activeTab, setActiveTab] = useState<ReportMetricTab>('accuracy');
  const [selectedPointIndex, setSelectedPointIndex] = useState<number | null>(null);
  const [showAllHistory, setShowAllHistory] = useState<boolean>(false);
  const [chartContainerWidth, setChartContainerWidth] = useState<number>(360);
  const [reviewingAttempt, setReviewingAttempt] = useState<DailyChallengeAttempt | null>(null);
  const chartContainerRef = useRef<HTMLDivElement | null>(null);
  const scrollContainerRef = useRef<HTMLDivElement | null>(null);
  const savedScrollTopRef = useRef<number>(0);

  // Evaluate today's IST date whenever modal opens so day rollovers stay accurate
  const todayStr = useMemo(() => getTodayDateString(), [isOpen]);

  // Single canonical source of truth: all valid completed attempts in the last 30 IST calendar days
  const thirtyDayAttempts = useMemo(() => {
    const combinedInput = [
      ...(Array.isArray(history) ? history : []),
      ...(todayAttempt ? [todayAttempt] : []),
    ];
    return getLast30DaysChallengeAttempts(combinedInput, todayStr);
  }, [history, todayAttempt, todayStr]);

  // Derive Today's attempt and the immediately preceding completed attempt from the same canonical source
  const canonicalTodayAttempt = useMemo(
    () => thirtyDayAttempts.find((att) => att.date === todayStr) || null,
    [thirtyDayAttempts, todayStr]
  );

  const previousAttemptBeforeToday = useMemo(() => {
    if (!canonicalTodayAttempt) return null;
    const prior = thirtyDayAttempts.filter((att) => att.date < todayStr);
    return prior.length > 0 ? prior[prior.length - 1] : null;
  }, [thirtyDayAttempts, canonicalTodayAttempt, todayStr]);

  // Aggregate summary statistics strictly derived from the same canonical 30-day list
  const stats = useMemo(
    () => calculateDailyChallengeReportStats(thirtyDayAttempts),
    [thirtyDayAttempts]
  );

  // History list ordered newest first
  const reversedHistory = useMemo(
    () => [...thirtyDayAttempts].reverse(),
    [thirtyDayAttempts]
  );

  const visibleHistory = showAllHistory
    ? reversedHistory
    : reversedHistory.slice(0, INITIAL_HISTORY_LIMIT);

  // Reset transient selection state when modal opens / closes
  useEffect(() => {
    if (isOpen) {
      setSelectedPointIndex(null);
      setShowAllHistory(false);
      if (initialReviewAttempt) {
        setReviewingAttempt(initialReviewAttempt);
        onInitialReviewConsumed?.();
      } else {
        setReviewingAttempt(null);
      }
    } else {
      setReviewingAttempt(null);
    }
  }, [isOpen, initialReviewAttempt]);

  const handleOpenAttemptReview = (att: DailyChallengeAttempt) => {
    soundManager.playTap();
    if (scrollContainerRef.current) {
      savedScrollTopRef.current = scrollContainerRef.current.scrollTop;
    }
    setReviewingAttempt(att);
  };

  const handleCloseAttemptReview = () => {
    setReviewingAttempt(null);
    requestAnimationFrame(() => {
      if (scrollContainerRef.current) {
        scrollContainerRef.current.scrollTop = savedScrollTopRef.current;
      }
    });
  };

  // Close cleanly on Escape key (only when review sub-page is not open)
  useEffect(() => {
    if (!isOpen || reviewingAttempt) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isOpen, reviewingAttempt, onClose]);

  // Measure actual chart container width dynamically for responsive SVG geometry
  useEffect(() => {
    if (!isOpen) return;
    const node = chartContainerRef.current;
    if (!node) return;

    const updateWidth = () => {
      const w = node.getBoundingClientRect().width;
      if (w > 0) {
        setChartContainerWidth(Math.round(w));
      }
    };

    updateWidth();

    if (typeof ResizeObserver !== 'undefined') {
      const observer = new ResizeObserver((entries) => {
        for (const entry of entries) {
          const w = entry.contentRect.width;
          if (w > 0) {
            setChartContainerWidth(Math.round(w));
          }
        }
      });
      observer.observe(node);
      return () => observer.disconnect();
    }

    window.addEventListener('resize', updateWidth);
    return () => window.removeEventListener('resize', updateWidth);
  }, [isOpen]);

  // Adaptive, collision-free SVG chart layout
  const chartLayout = useMemo(
    () =>
      computeDailyChallengeChartLayout(
        thirtyDayAttempts,
        activeTab,
        chartContainerWidth,
        todayStr
      ),
    [thirtyDayAttempts, activeTab, chartContainerWidth, todayStr]
  );

  if (!isOpen) return null;

  const isAccuracy = activeTab === 'accuracy';
  const accentStroke = isDark
    ? '#FB923C'
    : isAccuracy
    ? '#006A63'
    : '#B45309';
  const gradientId = isAccuracy
    ? isDark
      ? 'dc-area-accuracy-dark'
      : 'dc-area-accuracy-light'
    : isDark
    ? 'dc-area-score-dark'
    : 'dc-area-score-light';

  // Active point for the top detail readout (selected point or latest point by default)
  const effectiveSelectedIdx =
    selectedPointIndex !== null && chartLayout.points[selectedPointIndex]
      ? selectedPointIndex
      : chartLayout.points.length > 0
      ? chartLayout.points.length - 1
      : null;

  const inspectedPoint =
    effectiveSelectedIdx !== null ? chartLayout.points[effectiveSelectedIdx] : null;

  // Comparison delta vs previous completed attempt (only when real prior attempt exists)
  const accuracyDelta =
    canonicalTodayAttempt && previousAttemptBeforeToday
      ? Math.round((canonicalTodayAttempt.percentage - previousAttemptBeforeToday.percentage) * 10) / 10
      : null;

  // Compute safe interactive hit zone width per point
  const getHitZone = (idx: number) => {
    const pts = chartLayout.points;
    const pt = pts[idx];
    if (pts.length === 1) {
      return {
        x: chartLayout.padLeft,
        width: chartLayout.plotWidth,
      };
    }
    const leftEdge =
      idx === 0 ? chartLayout.padLeft : (pts[idx - 1].x + pt.x) / 2;
    const rightEdge =
      idx === pts.length - 1
        ? chartLayout.padLeft + chartLayout.plotWidth
        : (pt.x + pts[idx + 1].x) / 2;
    return {
      x: leftEdge,
      width: Math.max(12, rightEdge - leftEdge),
    };
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center sm:p-4 bg-slate-900/50 dark:bg-[#0A0B0E]/90 backdrop-blur-md animate-fadeIn"
      onClick={() => {
        soundManager.playTap();
        onClose();
      }}
      role="dialog"
      aria-modal="true"
      aria-labelledby="daily-performance-modal-title"
    >
      <div
        className="relative w-full sm:max-w-xl bg-[#FAF8F5] sm:border sm:border-[#E5E0D8] dark:bg-[#0A0B0E] sm:dark:border-[#272B36] rounded-t-3xl sm:rounded-3xl dark:rounded-t-3xl sm:dark:rounded-2xl shadow-2xl overflow-hidden flex flex-col max-h-[92dvh] sm:max-h-[88vh]"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Mobile drag handle indicator */}
        <div className="sm:hidden flex justify-center pt-2.5 pb-0.5 bg-white dark:bg-[#0A0B0E] shrink-0">
          <div className="w-9 h-1 rounded-full bg-[#D1C7B8] dark:bg-[#3E4454]" />
        </div>

        {/* Section 1: Clean Minimal Header */}
        <div className="px-5 sm:px-7 pt-3.5 sm:pt-5 pb-4 bg-white border-b border-[#E5E0D8] dark:bg-[#0A0B0E] dark:border-[#272B36] flex items-center justify-between gap-4 shrink-0">
          <div className="min-w-0">
            <h2
              id="daily-performance-modal-title"
              className="text-lg sm:text-xl font-daybreak-serif font-bold tracking-tight text-[#111318] dark:text-white"
            >
              Your Daily Performance
            </h2>
            <p className="text-xs sm:text-sm text-[#374151] dark:text-[#9CA3AF] mt-0.5 font-medium dark:font-normal">
              Daily Challenge · Last 30 days
            </p>
          </div>

          <button
            type="button"
            onClick={() => {
              soundManager.playTap();
              onClose();
            }}
            className="w-9 h-9 sm:w-10 sm:h-10 rounded-full bg-white border border-[#E5E0D8] text-[#374151] hover:bg-[#FAF8F5] hover:text-[#111318] dark:w-9 dark:h-9 dark:rounded-full dark:bg-[#111318] dark:border-[#272B36] dark:text-[#D1D5DB] dark:hover:text-white dark:hover:bg-[#222630] flex items-center justify-center transition-colors shrink-0 cursor-pointer"
            aria-label="Close performance report"
          >
            <X className="w-4 h-4 sm:w-5 sm:h-5" />
          </button>
        </div>

        {/* Scrollable Report Body */}
        <div
          ref={scrollContainerRef}
          className="px-4 sm:px-7 pt-5 pb-[max(2.25rem,env(safe-area-inset-bottom))] sm:pb-7 overflow-y-auto overflow-x-hidden space-y-5 sm:space-y-6"
        >
          {/* Section 2: Today's Challenge Hero */}
          <section aria-label="Today's Challenge">
            {canonicalTodayAttempt ? (
              <div className="rounded-2xl dark:rounded-xl bg-white border border-[#E5E0D8] shadow-[0_1px_2px_rgba(15,23,42,0.03)] dark:border-[#272B36] dark:shadow-none dark:bg-[#111318] px-4 py-4 sm:px-5 sm:py-5 space-y-3">
                <div className="flex items-center justify-between gap-3">
                  <span className="text-xs font-semibold dark:font-medium text-[#374151] dark:text-[#9CA3AF]">
                    Today&apos;s Challenge
                  </span>
                  <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-[#F0FDFA] text-[#0F766E] dark:px-2.5 dark:py-0.5 dark:rounded-full dark:bg-[#0D2C28] dark:border dark:border-[#14B8A6]/40 dark:text-[#2DD4BF] text-xs font-semibold">
                    <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                    <span>Completed</span>
                  </span>
                </div>

                <div className="flex items-baseline justify-between gap-3 flex-wrap">
                  <div className="flex items-baseline gap-1.5 tabular-nums">
                    <span className="text-3xl sm:text-4xl font-daybreak-mono font-bold tracking-tight text-[#111318] dark:text-white">
                      {canonicalTodayAttempt.score}
                    </span>
                    <span className="text-base sm:text-lg font-medium text-[#374151] dark:text-[#9CA3AF]">
                      / {canonicalTodayAttempt.maxMarks}
                    </span>
                  </div>

                  <div className="flex items-center gap-2 text-xs sm:text-sm font-daybreak-mono text-[#374151] dark:text-[#D1D5DB] tabular-nums flex-wrap">
                    <span className="font-semibold text-[#0F766E] dark:text-[#2DD4BF]">
                      {canonicalTodayAttempt.percentage}% accuracy
                    </span>
                    <span className="text-[#D1C7B8] dark:text-[#3E4454]" aria-hidden="true">·</span>
                    <span className="text-[#374151] dark:text-[#D1D5DB]">
                      {formatDuration(canonicalTodayAttempt.timeTakenSeconds)}
                    </span>
                    {typeof canonicalTodayAttempt.rankPointsAwarded === 'number' &&
                      canonicalTodayAttempt.rankPointsAwarded > 0 && (
                        <>
                          <span className="text-[#D1C7B8] dark:text-[#3E4454]" aria-hidden="true">·</span>
                          <span className="text-[#B45309] dark:text-[#FB923C] font-semibold">
                            +{canonicalTodayAttempt.rankPointsAwarded} LP
                          </span>
                        </>
                      )}
                  </div>
                </div>

                <div className="pt-2.5 border-t border-[#E5E0D8] dark:border-[#272B36] flex items-center justify-between gap-2 flex-wrap">
                  {accuracyDelta !== null && previousAttemptBeforeToday ? (
                    <div className="flex items-center gap-1.5 text-xs min-w-0">
                      {accuracyDelta > 0 ? (
                        <>
                          <ArrowUpRight className="w-3.5 h-3.5 text-[#0F766E] dark:text-[#2DD4BF] shrink-0" />
                          <span className="text-[#0F766E] dark:text-[#2DD4BF] font-semibold tabular-nums">
                            +{accuracyDelta} pts
                          </span>
                          <span className="text-[#374151] dark:text-[#9CA3AF] truncate">
                            vs {formatDisplayDate(previousAttemptBeforeToday.date)}
                          </span>
                        </>
                      ) : accuracyDelta < 0 ? (
                        <>
                          <ArrowDownRight className="w-3.5 h-3.5 text-[#B91C1C] dark:text-[#F87171] shrink-0" />
                          <span className="text-[#B91C1C] dark:text-[#F87171] font-semibold tabular-nums">
                            {accuracyDelta} pts
                          </span>
                          <span className="text-[#374151] dark:text-[#9CA3AF] truncate">
                            vs {formatDisplayDate(previousAttemptBeforeToday.date)}
                          </span>
                        </>
                      ) : (
                        <>
                          <Minus className="w-3.5 h-3.5 text-[#6B7280] dark:text-[#9CA3AF] shrink-0" />
                          <span className="text-[#374151] dark:text-[#D1D5DB] font-semibold">
                            Same accuracy
                          </span>
                          <span className="text-[#374151] dark:text-[#9CA3AF] truncate">
                            as {formatDisplayDate(previousAttemptBeforeToday.date)}
                          </span>
                        </>
                      )}
                    </div>
                  ) : (
                    <span className="text-xs text-[#374151] dark:text-[#9CA3AF]">
                      Tap to inspect answers &amp; explanations
                    </span>
                  )}

                  <button
                    type="button"
                    onClick={() => handleOpenAttemptReview(canonicalTodayAttempt)}
                    className="inline-flex items-center gap-1 text-xs font-semibold text-[#0F766E] hover:text-[#004D47] dark:text-[#FB923C] dark:hover:text-white transition-colors shrink-0 ml-auto cursor-pointer"
                  >
                    <span>Review solutions</span>
                    <ChevronRight className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            ) : (
              <div className="rounded-2xl dark:rounded-xl bg-white border border-[#E5E0D8] shadow-[0_1px_2px_rgba(15,23,42,0.03)] dark:border-[#272B36] dark:shadow-none dark:bg-[#111318] px-4 py-4 sm:px-5 sm:py-4 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                <div>
                  <div className="text-sm font-semibold text-[#111318] dark:text-white">
                    Today&apos;s Challenge is ready
                  </div>
                  <p className="text-xs text-[#374151] dark:text-[#9CA3AF] mt-0.5">
                    20 questions in 2 minutes · Complete today&apos;s drill to record your score.
                  </p>
                </div>
                <span className="inline-flex items-center self-start sm:self-center px-2.5 py-1 rounded-full bg-[#FEF3C7] text-[#B45309] dark:rounded-full dark:bg-[#3A190A] dark:border dark:border-[#8A4423] dark:text-[#FB923C] text-xs font-semibold shrink-0">
                  Not attempted yet
                </span>
              </div>
            )}
          </section>

          {/* Section 3: 2x2 Summary Metrics Grid (4 Cards in Light / Unified Strip in Dark) */}
          <section aria-label="30-day performance summary">
            <div className="dark:rounded-xl dark:bg-[#111318] dark:border dark:border-[#272B36] dark:overflow-hidden">
              <div className="grid grid-cols-2 sm:dark:grid-cols-4 gap-2.5 dark:gap-0">
                <div className="rounded-xl bg-white border border-[#E5E0D8] shadow-[0_1px_2px_rgba(15,23,42,0.03)] px-4 py-3.5 sm:py-4 dark:rounded-none dark:bg-transparent dark:shadow-none dark:border-0 dark:border-b sm:dark:border-b-0 dark:border-r dark:border-[#272B36]">
                  <div className="text-[11px] font-semibold dark:font-medium text-[#374151] dark:text-[#9CA3AF]">
                    Avg Accuracy
                  </div>
                  <div className="text-xl sm:text-2xl font-daybreak-mono font-bold text-[#111318] dark:text-white tabular-nums mt-1">
                    {stats.avgAccuracy !== null ? `${stats.avgAccuracy}%` : '—'}
                  </div>
                </div>

                <div className="rounded-xl bg-white border border-[#E5E0D8] shadow-[0_1px_2px_rgba(15,23,42,0.03)] px-4 py-3.5 sm:py-4 dark:rounded-none dark:bg-transparent dark:shadow-none dark:border-0 dark:border-b sm:dark:border-b-0 sm:dark:border-r dark:border-[#272B36]">
                  <div className="text-[11px] font-semibold dark:font-medium text-[#374151] dark:text-[#9CA3AF]">
                    Best Score
                  </div>
                  <div className="text-xl sm:text-2xl font-daybreak-mono font-bold text-[#111318] dark:text-white tabular-nums mt-1">
                    {stats.totalAttempts > 0 ? (
                      <>
                        {stats.bestScore}
                        <span className="text-xs font-sans font-medium text-[#374151] dark:text-[#9CA3AF] ml-1">/ 20</span>
                      </>
                    ) : (
                      '—'
                    )}
                  </div>
                </div>

                <div className="rounded-xl bg-white border border-[#E5E0D8] shadow-[0_1px_2px_rgba(15,23,42,0.03)] px-4 py-3.5 sm:py-4 dark:rounded-none dark:bg-transparent dark:shadow-none dark:border-0 dark:border-r dark:border-[#272B36]">
                  <div className="text-[11px] font-semibold dark:font-medium text-[#374151] dark:text-[#9CA3AF]">
                    Completed
                  </div>
                  <div className="text-xl sm:text-2xl font-daybreak-mono font-bold text-[#111318] dark:text-white tabular-nums mt-1">
                    {stats.completedDays}
                    <span className="text-xs font-sans font-medium text-[#374151] dark:text-[#9CA3AF] ml-1">/ 30</span>
                  </div>
                </div>

                <div className="rounded-xl bg-white border border-[#E5E0D8] shadow-[0_1px_2px_rgba(15,23,42,0.03)] px-4 py-3.5 sm:py-4 dark:rounded-none dark:bg-transparent dark:shadow-none dark:border-0">
                  <div className="text-[11px] font-semibold dark:font-medium text-[#374151] dark:text-[#9CA3AF]">
                    Avg Time
                  </div>
                  <div className="text-xl sm:text-2xl font-daybreak-mono font-bold text-[#111318] dark:text-white tabular-nums mt-1">
                    {stats.totalAttempts > 0 ? formatDuration(stats.avgTimeSeconds) : '—'}
                  </div>
                </div>
              </div>
            </div>
          </section>

          {/* Section 4: Adaptive, Collision-Free Performance Graph */}
          <section aria-label="Performance trend graph" className="space-y-3">
            <div className="flex items-center justify-between gap-3 flex-wrap">
              <div className="min-w-0">
                <h3 className="text-base dark:text-lg font-bold dark:font-semibold dark:font-daybreak-serif text-[#111318] dark:text-white">
                  Progress Trend
                </h3>
                <p className="text-xs text-[#374151] dark:text-[#9CA3AF] mt-0.5">
                  Completed attempts in last 30 days
                </p>
              </div>

              {/* Lightweight Segmented Control */}
              <div
                className="inline-flex items-center rounded-xl bg-[#F3EFE9] border border-[#E5E0D8] dark:bg-[#111318] p-1 dark:border-[#272B36]"
                role="tablist"
                aria-label="Chart metric"
              >
                <button
                  type="button"
                  role="tab"
                  aria-selected={isAccuracy}
                  onClick={() => {
                    soundManager.playTap();
                    setActiveTab('accuracy');
                  }}
                  className={`px-3.5 py-2 sm:py-1.5 rounded-lg text-xs font-semibold transition-colors min-h-[36px] sm:min-h-[32px] cursor-pointer ${
                    isAccuracy
                      ? 'bg-white text-[#0F766E] border border-[#E5E0D8] shadow-2xs dark:bg-[#C2410C] dark:text-white dark:border-transparent dark:shadow-sm'
                      : 'text-[#374151] hover:text-[#111318] border border-transparent dark:text-[#D1D5DB] dark:hover:text-white'
                  }`}
                >
                  Accuracy
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={!isAccuracy}
                  onClick={() => {
                    soundManager.playTap();
                    setActiveTab('score');
                  }}
                  className={`px-3.5 py-2 sm:py-1.5 rounded-lg text-xs font-semibold transition-colors min-h-[36px] sm:min-h-[32px] cursor-pointer ${
                    !isAccuracy
                      ? 'bg-white text-[#B45309] border border-[#E5E0D8] shadow-2xs dark:bg-[#C2410C] dark:text-white dark:border-transparent dark:shadow-sm'
                      : 'text-[#374151] hover:text-[#111318] border border-transparent dark:text-[#D1D5DB] dark:hover:text-white'
                  }`}
                >
                  Score
                </button>
              </div>
            </div>

            <div className="rounded-2xl dark:rounded-xl bg-white border border-[#E5E0D8] shadow-[0_1px_2px_rgba(15,23,42,0.03)] dark:border-[#272B36] dark:shadow-none dark:bg-[#111318] px-3.5 sm:px-4 pt-4 pb-3 space-y-2.5">
              {chartLayout.points.length === 0 ? (
                <div className="py-12 px-4 text-center space-y-1.5">
                  <p className="text-sm font-semibold dark:font-medium text-[#111318] dark:text-white">
                    No completed challenges yet
                  </p>
                  <p className="text-xs text-[#374151] dark:text-[#9CA3AF] max-w-xs mx-auto">
                    Complete your first 2-minute Daily Challenge to start tracking your accuracy and score over the last 30 days.
                  </p>
                </div>
              ) : (
                <>
                  {/* Clean Fixed-Height Interactive Detail Bar (Zero Tooltip Collision) */}
                  <div className="flex items-center justify-between gap-2 text-xs min-h-[24px] px-1">
                    {inspectedPoint ? (
                      <>
                        <div className="flex items-center gap-2 min-w-0">
                          <span className="font-bold dark:font-semibold text-sm dark:text-base text-[#111318] dark:text-white truncate">
                            {inspectedPoint.label}
                          </span>
                          {inspectedPoint.isToday && (
                            <span className="text-[11px] font-semibold px-2 py-0.5 rounded-full bg-[#F0FDFA] text-[#0F766E] dark:px-2 dark:py-0.5 dark:rounded-full dark:bg-[#3A190A] dark:border dark:border-[#8A4423] dark:text-[#FB923C]">
                              Today
                            </span>
                          )}
                        </div>
                        <div className="flex items-center gap-2 font-daybreak-mono tabular-nums shrink-0">
                          <span
                            className="font-bold dark:font-semibold"
                            style={{ color: accentStroke }}
                          >
                            {isAccuracy
                              ? `${inspectedPoint.attempt.percentage}%`
                              : `${inspectedPoint.attempt.score} / ${inspectedPoint.attempt.maxMarks}`}
                          </span>
                          <span className="text-[#374151] dark:text-[#D1D5DB]">
                            {isAccuracy
                              ? `${inspectedPoint.attempt.score}/${inspectedPoint.attempt.maxMarks}`
                              : `${inspectedPoint.attempt.percentage}%`}
                          </span>
                          <span className="text-[#94A3B8] dark:text-[#9CA3AF]">·</span>
                          <span className="text-[#374151] dark:text-[#D1D5DB]">
                            {formatDuration(inspectedPoint.attempt.timeTakenSeconds)}
                          </span>
                        </div>
                      </>
                    ) : null}
                  </div>

                  {/* Responsive SVG Chart Container */}
                  <div ref={chartContainerRef} className="w-full">
                    <svg
                      width="100%"
                      height={chartLayout.height}
                      viewBox={`0 0 ${chartLayout.width} ${chartLayout.height}`}
                      className="block w-full select-none overflow-visible"
                      role="img"
                      aria-label={`Daily Challenge ${isAccuracy ? 'accuracy percentage' : 'score out of 20'} trend across ${chartLayout.points.length} completed ${chartLayout.points.length === 1 ? 'attempt' : 'attempts'}`}
                    >
                      <defs>
                        <linearGradient id={gradientId} x1="0" y1="0" x2="0" y2="1">
                          <stop offset="0%" stopColor={isDark ? accentStroke : (isAccuracy ? '#006A63' : '#B45309')} stopOpacity={isDark ? '0.22' : '0.18'} />
                          <stop offset="100%" stopColor={isDark ? accentStroke : (isAccuracy ? '#E6F7F5' : '#FEF3C7')} stopOpacity={isDark ? '0' : '0.45'} />
                        </linearGradient>
                      </defs>

                      {/* 5 Subtle Horizontal Gridlines */}
                      {chartLayout.yTicks.map((tick) => {
                        const y =
                          chartLayout.padTop +
                          chartLayout.plotHeight -
                          (tick / chartLayout.maxY) * chartLayout.plotHeight;
                        const isBaseline = tick === 0;
                        return (
                          <g key={tick}>
                            <line
                              x1={chartLayout.padLeft}
                              y1={y}
                              x2={chartLayout.width - chartLayout.padRight}
                              y2={y}
                              stroke={
                                isDark
                                  ? '#272B36'
                                  : isBaseline
                                  ? '#CBD5E1'
                                  : '#E2E8F0'
                              }
                              strokeWidth="1"
                            />
                            <text
                              x={chartLayout.padLeft - 8}
                              y={y + 3.5}
                              fill={isDark ? '#9CA3AF' : '#64748b'}
                              fontSize="10"
                              fontFamily="JetBrains Mono, ui-monospace, SFMono-Regular, Menlo, monospace"
                              textAnchor="end"
                            >
                              {isAccuracy ? `${tick}%` : tick}
                            </text>
                          </g>
                        );
                      })}

                      {/* Single-Attempt Subtle Horizontal Reference Line */}
                      {chartLayout.points.length === 1 && (
                        <line
                          x1={chartLayout.padLeft}
                          y1={chartLayout.points[0].y}
                          x2={chartLayout.width - chartLayout.padRight}
                          y2={chartLayout.points[0].y}
                          stroke={accentStroke}
                          strokeOpacity={isDark ? '0.35' : '0.35'}
                          strokeDasharray="4 4"
                          strokeWidth="1.25"
                        />
                      )}

                      {/* Subtle Area Fill Under Trend Line */}
                      {chartLayout.areaPath && (
                        <path d={chartLayout.areaPath} fill={`url(#${gradientId})`} />
                      )}

                      {/* Crisp Straight-Segment Trend Line */}
                      {chartLayout.linePath && (
                        <path
                          d={chartLayout.linePath}
                          fill="none"
                          stroke={accentStroke}
                          strokeWidth="2.5"
                          strokeLinecap="round"
                          strokeLinejoin="round"
                        />
                      )}

                      {/* Subtle Vertical Guide for Inspected Point */}
                      {inspectedPoint && (
                        <line
                          x1={inspectedPoint.x}
                          y1={chartLayout.padTop}
                          x2={inspectedPoint.x}
                          y2={chartLayout.padTop + chartLayout.plotHeight}
                          stroke={isDark ? '#8A4423' : accentStroke}
                          strokeOpacity={isDark ? '1' : '0.65'}
                          strokeDasharray="3 3"
                          strokeWidth={isDark ? '1.2' : '1'}
                        />
                      )}

                      {/* Data Points, Interactive Hit Zones & Collision-Free X-Axis Labels */}
                      {chartLayout.points.map((pt, idx) => {
                        const isInspected = effectiveSelectedIdx === idx;
                        const hitZone = getHitZone(idx);

                        return (
                          <g key={pt.attempt.date}>
                            {/* Interactive Column Hit Target */}
                            <rect
                              x={hitZone.x}
                              y={0}
                              width={hitZone.width}
                              height={chartLayout.height}
                              fill="transparent"
                              className="cursor-pointer outline-none"
                              tabIndex={0}
                              role="button"
                              aria-label={`${pt.label}: ${pt.attempt.score} out of ${pt.attempt.maxMarks}, ${pt.attempt.percentage}% accuracy, ${formatDuration(pt.attempt.timeTakenSeconds)}`}
                              onMouseEnter={() => setSelectedPointIndex(idx)}
                              onFocus={() => setSelectedPointIndex(idx)}
                              onClick={() => {
                                soundManager.playTap();
                                setSelectedPointIndex(idx);
                              }}
                              onTouchStart={() => {
                                setSelectedPointIndex(idx);
                              }}
                            />

                            {/* Highlight Ring on Inspected / Latest Point */}
                            {(isInspected || (!isDark && pt.isLatest)) && (
                              <circle
                                cx={pt.x}
                                cy={pt.y}
                                r={isInspected ? 8 : 6.5}
                                fill={isDark && isInspected ? '#3A190A' : accentStroke}
                                fillOpacity={isDark && isInspected ? 1 : isInspected ? 0.14 : 0.1}
                                stroke={isDark && isInspected ? accentStroke : 'none'}
                                strokeWidth={isDark && isInspected ? 2 : 0}
                                pointerEvents="none"
                              />
                            )}

                            {/* Clean Point Marker */}
                            <circle
                              cx={pt.x}
                              cy={pt.y}
                              r={isInspected ? (isDark ? 3.5 : 6) : isDark ? 4 : pt.isLatest ? 3.8 : 3.5}
                              fill={isInspected ? '#FFFFFF' : accentStroke}
                              stroke={isDark ? 'none' : accentStroke}
                              strokeWidth={isDark ? 0 : isInspected ? 2.5 : 1.5}
                              pointerEvents="none"
                            />

                            {/* X-Axis Date Label (Guaranteed Non-Overlapping) */}
                            {pt.showXLabel && (
                              <text
                                x={pt.x}
                                y={chartLayout.padTop + chartLayout.plotHeight + 19}
                                fill={
                                  isInspected
                                    ? isDark
                                      ? '#FFFFFF'
                                      : '#0F172A'
                                    : isDark
                                    ? '#9CA3AF'
                                    : '#64748B'
                                }
                                fontSize="10.5"
                                fontFamily="JetBrains Mono, ui-monospace, monospace"
                                fontWeight={isInspected ? '600' : '500'}
                                textAnchor="middle"
                                pointerEvents="none"
                              >
                                {pt.label}
                              </text>
                            )}
                          </g>
                        );
                      })}
                    </svg>
                  </div>

                  {/* Quiet Footer Clarification */}
                  <div className="pt-2 border-t border-[#E5E0D8] dark:border-[#272B36] flex items-center justify-between gap-2 text-[11px] dark:text-xs text-[#374151] dark:text-[#9CA3AF]">
                    <span>
                      {chartLayout.hasDateGaps
                        ? 'Only completed days shown · Skipped days omitted'
                        : 'Tap any point to inspect details'}
                    </span>
                    <span className="font-daybreak-mono tabular-nums text-[#6B7280] dark:text-[#D1D5DB] shrink-0">
                      {chartLayout.points.length}{' '}
                      {chartLayout.points.length === 1 ? 'attempt' : 'attempts'}
                    </span>
                  </div>
                </>
              )}
            </div>
          </section>

          {/* Section 5: Lightweight Challenge History List */}
          <section aria-label="Challenge history" className="space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <h3 className="text-base dark:text-lg font-bold dark:font-semibold dark:font-daybreak-serif text-[#111318] dark:text-white">
                Challenge History
              </h3>
              {thirtyDayAttempts.length > 0 && (
                <span className="text-xs font-medium dark:font-semibold text-[#374151] dark:text-[#9CA3AF] tabular-nums">
                  {thirtyDayAttempts.length}{' '}
                  {thirtyDayAttempts.length === 1 ? 'completed day' : 'completed days'}
                </span>
              )}
            </div>

            {reversedHistory.length > 0 ? (
              <div className="rounded-2xl dark:rounded-xl bg-white border border-[#E5E0D8] shadow-[0_1px_2px_rgba(15,23,42,0.03)] dark:border-[#272B36] dark:shadow-none dark:bg-[#111318] overflow-hidden">
                <ul className="divide-y divide-[#E5E0D8] dark:divide-[#272B36]">
                  {visibleHistory.map((att) => {
                    const isToday = att.date === todayStr;
                    return (
                      <li key={att.date}>
                        <button
                          type="button"
                          onClick={() => handleOpenAttemptReview(att)}
                          className={`w-full text-left px-4 py-3.5 dark:py-4 flex items-center justify-between gap-3 transition-colors group cursor-pointer focus-visible:outline-none focus-visible:bg-[#FAF8F5] dark:focus-visible:bg-[#181B22] ${
                            isToday
                              ? 'bg-white hover:bg-[#FAF8F5] active:bg-[#F3EFE9] dark:bg-transparent dark:hover:bg-[#181B22] dark:active:bg-[#222630]'
                              : 'bg-white hover:bg-[#FAF8F5] active:bg-[#F3EFE9] dark:bg-transparent dark:hover:bg-[#181B22] dark:active:bg-[#222630]'
                          }`}
                          aria-label={`Review solutions for ${formatDisplayDate(att.date)}, score ${att.score} out of ${att.maxMarks}, ${att.percentage}% accuracy`}
                        >
                          <div className="min-w-0 space-y-1">
                            <div className="flex items-center gap-2">
                              <span className="text-sm dark:text-base font-bold dark:font-semibold text-[#111318] dark:text-white">
                                {formatDisplayDate(att.date)}
                              </span>
                              {isToday && (
                                <span className="text-[11px] font-semibold px-2 py-0.5 rounded-full bg-[#F0FDFA] text-[#0F766E] dark:px-2 dark:py-0.5 dark:rounded-full dark:bg-[#3A190A] dark:border dark:border-[#8A4423] dark:font-semibold dark:text-[#FB923C]">
                                  Today
                                </span>
                              )}
                            </div>
                            <div className="text-xs dark:text-sm text-[#374151] dark:text-[#D1D5DB] tabular-nums truncate">
                              {att.correctCount} correct · {att.wrongCount} wrong ·{' '}
                              {formatDuration(att.timeTakenSeconds)}
                            </div>
                            <div className="text-xs font-semibold text-[#0F766E] group-hover:text-[#004D47] dark:text-[#FB923C] dark:group-hover:underline transition-colors">
                              Review solutions
                            </div>
                          </div>

                          <div className="flex items-center gap-2.5 dark:gap-3 shrink-0">
                            <div className="text-right font-daybreak-mono tabular-nums space-y-0.5">
                              <div className="text-sm dark:text-base font-bold dark:font-semibold text-[#111318] dark:text-white leading-tight">
                                {att.score}/{att.maxMarks}
                              </div>
                              <div
                                className={`text-xs font-semibold leading-tight ${
                                  att.percentage >= 25
                                    ? 'text-[#0F766E] dark:text-[#2DD4BF]'
                                    : 'text-[#0F766E] dark:text-[#FB923C]'
                                }`}
                              >
                                {att.percentage}%
                              </div>
                              {typeof att.rankPointsAwarded === 'number' &&
                                att.rankPointsAwarded > 0 && (
                                  <div className="text-[11px] font-semibold dark:font-medium text-[#B45309] dark:text-[#9CA3AF] leading-tight">
                                    +{att.rankPointsAwarded} LP
                                  </div>
                                )}
                            </div>
                            <ChevronRight
                              className={`w-4 h-4 transition-all shrink-0 group-hover:translate-x-0.5 ${
                                isToday
                                  ? 'text-[#0F766E] dark:text-[#FB923C] dark:group-hover:text-white'
                                  : 'text-[#6B7280] group-hover:text-[#0F766E] dark:text-[#9CA3AF] dark:group-hover:text-white'
                              }`}
                              aria-hidden="true"
                            />
                          </div>
                        </button>
                      </li>
                    );
                  })}
                </ul>

                {reversedHistory.length > INITIAL_HISTORY_LIMIT && (
                  <div className="border-t border-[#E5E0D8] dark:border-[#272B36]">
                    <button
                      type="button"
                      onClick={() => {
                        soundManager.playTap();
                        setShowAllHistory((prev) => !prev);
                      }}
                      className="w-full min-h-[44px] px-4 py-2.5 text-xs font-semibold text-[#0F766E] hover:text-[#004D47] hover:bg-[#FAF8F5] dark:text-[#FB923C] dark:hover:text-white dark:hover:bg-[#181B22] transition-colors flex items-center justify-center gap-1.5 cursor-pointer"
                    >
                      {showAllHistory ? (
                        <>
                          <span>Show recent 5</span>
                          <ChevronUp className="w-4 h-4" />
                        </>
                      ) : (
                        <>
                          <span>View all {reversedHistory.length} attempts</span>
                          <ChevronDown className="w-4 h-4" />
                        </>
                      )}
                    </button>
                  </div>
                )}
              </div>
            ) : (
              <div className="rounded-2xl dark:rounded-xl bg-white border border-[#E5E0D8] dark:border-[#272B36] dark:bg-[#111318] px-4 py-6 text-center text-xs text-[#374151] dark:text-[#9CA3AF]">
                Your completed Daily Challenge attempts from the last 30 days will appear here.
              </div>
            )}
          </section>
        </div>
      </div>

      {/* Dedicated Daily Challenge Solution Review Page */}
      <DailyChallengeReviewModal
        isOpen={Boolean(reviewingAttempt)}
        attempt={reviewingAttempt}
        userId={userId}
        todayStr={todayStr}
        savedWords={savedWords}
        onClose={handleCloseAttemptReview}
        onSaveMistakeToVault={onSaveMistakeToVault}
        onToggleBookmarkQuestion={onToggleBookmarkQuestion}
        onReviseMistakes={onReviseMistakes}
      />
    </div>
  );
};
