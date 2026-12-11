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
  const accentStroke = isAccuracy ? '#2dd4bf' : '#f59e0b';
  const gradientId = isAccuracy ? 'dc-area-accuracy' : 'dc-area-score';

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
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center sm:p-4 bg-slate-950/80 backdrop-blur-md animate-fadeIn"
      onClick={() => {
        soundManager.playTap();
        onClose();
      }}
      role="dialog"
      aria-modal="true"
      aria-labelledby="daily-performance-modal-title"
    >
      <div
        className="relative w-full sm:max-w-xl bg-[#0c1322] sm:border sm:border-slate-800/70 rounded-t-3xl sm:rounded-3xl shadow-2xl overflow-hidden flex flex-col max-h-[92dvh] sm:max-h-[88vh]"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Mobile drag handle indicator */}
        <div className="sm:hidden flex justify-center pt-2.5 pb-0.5 shrink-0">
          <div className="w-9 h-1 rounded-full bg-slate-700/70" />
        </div>

        {/* Section 1: Clean Minimal Header */}
        <div className="px-5 sm:px-7 pt-4 sm:pt-6 pb-4 border-b border-slate-800/60 flex items-start justify-between gap-4 shrink-0">
          <div className="min-w-0">
            <h2
              id="daily-performance-modal-title"
              className="text-lg sm:text-xl font-bold tracking-tight text-slate-50"
            >
              Your Daily Performance
            </h2>
            <p className="text-xs sm:text-sm text-slate-400 mt-0.5">
              Daily Challenge · Last 30 days
            </p>
          </div>

          <button
            type="button"
            onClick={() => {
              soundManager.playTap();
              onClose();
            }}
            className="w-11 h-11 sm:w-10 sm:h-10 -mr-1.5 -mt-1 rounded-xl text-slate-400 hover:text-slate-100 hover:bg-slate-800/70 active:bg-slate-800 flex items-center justify-center transition-colors shrink-0"
            aria-label="Close performance report"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Scrollable Report Body */}
        <div
          ref={scrollContainerRef}
          className="px-5 sm:px-7 pt-5 pb-[max(2.25rem,env(safe-area-inset-bottom))] sm:pb-7 overflow-y-auto overflow-x-hidden space-y-6 sm:space-y-7"
        >
          {/* Section 2: Today's Challenge Hero */}
          <section aria-label="Today's Challenge">
            {canonicalTodayAttempt ? (
              <div className="rounded-2xl bg-slate-900/75 px-4 py-4 sm:px-5 sm:py-5 space-y-3">
                <div className="flex items-center justify-between gap-3">
                  <span className="text-xs font-medium text-slate-400">
                    Today&apos;s Challenge
                  </span>
                  <span className="inline-flex items-center gap-1.5 text-xs font-medium text-teal-300">
                    <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                    <span>Completed</span>
                  </span>
                </div>

                <div className="flex items-baseline justify-between gap-3 flex-wrap">
                  <div className="flex items-baseline gap-1.5 tabular-nums">
                    <span className="text-3xl sm:text-4xl font-bold tracking-tight text-slate-50">
                      {canonicalTodayAttempt.score}
                    </span>
                    <span className="text-base sm:text-lg font-medium text-slate-400">
                      / {canonicalTodayAttempt.maxMarks}
                    </span>
                  </div>

                  <div className="flex items-center gap-2 text-xs sm:text-sm text-slate-300 tabular-nums flex-wrap">
                    <span className="font-semibold text-teal-300">
                      {canonicalTodayAttempt.percentage}% accuracy
                    </span>
                    <span className="text-slate-600" aria-hidden="true">·</span>
                    <span className="text-slate-300">
                      {formatDuration(canonicalTodayAttempt.timeTakenSeconds)}
                    </span>
                    {typeof canonicalTodayAttempt.rankPointsAwarded === 'number' &&
                      canonicalTodayAttempt.rankPointsAwarded > 0 && (
                        <>
                          <span className="text-slate-600" aria-hidden="true">·</span>
                          <span className="text-amber-300 font-medium">
                            +{canonicalTodayAttempt.rankPointsAwarded} LP
                          </span>
                        </>
                      )}
                  </div>
                </div>

                <div className="pt-2.5 border-t border-slate-800/60 flex items-center justify-between gap-2 flex-wrap">
                  {accuracyDelta !== null && previousAttemptBeforeToday ? (
                    <div className="flex items-center gap-1.5 text-xs min-w-0">
                      {accuracyDelta > 0 ? (
                        <>
                          <ArrowUpRight className="w-3.5 h-3.5 text-teal-300 shrink-0" />
                          <span className="text-teal-300 font-medium tabular-nums">
                            +{accuracyDelta} pts
                          </span>
                          <span className="text-slate-400 truncate">
                            vs {formatDisplayDate(previousAttemptBeforeToday.date)}
                          </span>
                        </>
                      ) : accuracyDelta < 0 ? (
                        <>
                          <ArrowDownRight className="w-3.5 h-3.5 text-rose-300 shrink-0" />
                          <span className="text-rose-300 font-medium tabular-nums">
                            {accuracyDelta} pts
                          </span>
                          <span className="text-slate-400 truncate">
                            vs {formatDisplayDate(previousAttemptBeforeToday.date)}
                          </span>
                        </>
                      ) : (
                        <>
                          <Minus className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                          <span className="text-slate-300 font-medium">
                            Same accuracy
                          </span>
                          <span className="text-slate-400 truncate">
                            as {formatDisplayDate(previousAttemptBeforeToday.date)}
                          </span>
                        </>
                      )}
                    </div>
                  ) : (
                    <span className="text-xs text-slate-400">
                      Tap to inspect answers &amp; explanations
                    </span>
                  )}

                  <button
                    type="button"
                    onClick={() => handleOpenAttemptReview(canonicalTodayAttempt)}
                    className="inline-flex items-center gap-1 text-xs font-semibold text-teal-300 hover:text-teal-200 transition-colors shrink-0 ml-auto"
                  >
                    <span>Review solutions</span>
                    <ChevronRight className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            ) : (
              <div className="rounded-2xl bg-slate-900/55 px-4 py-4 sm:px-5 sm:py-4 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                <div>
                  <div className="text-sm font-semibold text-slate-100">
                    Today&apos;s Challenge is ready
                  </div>
                  <p className="text-xs text-slate-400 mt-0.5">
                    20 questions in 2 minutes · Complete today&apos;s drill to record your score.
                  </p>
                </div>
                <span className="text-xs font-medium text-amber-300 shrink-0">
                  Not attempted yet
                </span>
              </div>
            )}
          </section>

          {/* Section 3: Unified Performance Summary Strip */}
          <section aria-label="30-day performance summary">
            <div className="rounded-2xl bg-slate-900/50 border border-slate-800/50 overflow-hidden">
              <div className="grid grid-cols-2 sm:grid-cols-4">
                <div className="px-4 py-3.5 sm:py-4 border-b sm:border-b-0 border-r border-slate-800/50">
                  <div className="text-[11px] font-medium text-slate-400">
                    Avg Accuracy
                  </div>
                  <div className="text-lg sm:text-xl font-bold text-slate-50 tabular-nums mt-1">
                    {stats.avgAccuracy !== null ? `${stats.avgAccuracy}%` : '—'}
                  </div>
                </div>

                <div className="px-4 py-3.5 sm:py-4 border-b sm:border-b-0 sm:border-r border-slate-800/50">
                  <div className="text-[11px] font-medium text-slate-400">
                    Best Score
                  </div>
                  <div className="text-lg sm:text-xl font-bold text-slate-50 tabular-nums mt-1">
                    {stats.totalAttempts > 0 ? (
                      <>
                        {stats.bestScore}
                        <span className="text-xs font-medium text-slate-400 ml-0.5">/ 20</span>
                      </>
                    ) : (
                      '—'
                    )}
                  </div>
                </div>

                <div className="px-4 py-3.5 sm:py-4 border-r border-slate-800/50">
                  <div className="text-[11px] font-medium text-slate-400">
                    Completed
                  </div>
                  <div className="text-lg sm:text-xl font-bold text-slate-50 tabular-nums mt-1">
                    {stats.completedDays}
                    <span className="text-xs font-medium text-slate-400 ml-0.5">/ 30</span>
                  </div>
                </div>

                <div className="px-4 py-3.5 sm:py-4">
                  <div className="text-[11px] font-medium text-slate-400">
                    Avg Time
                  </div>
                  <div className="text-lg sm:text-xl font-bold text-slate-50 tabular-nums mt-1">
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
                <h3 className="text-sm font-semibold text-slate-100">
                  Progress Trend
                </h3>
                <p className="text-xs text-slate-400 mt-0.5">
                  Completed attempts in last 30 days
                </p>
              </div>

              {/* Lightweight Segmented Control */}
              <div
                className="inline-flex items-center rounded-xl bg-slate-900/90 p-1 border border-slate-800/60"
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
                  className={`px-3.5 py-2 sm:py-1.5 rounded-lg text-xs font-semibold transition-colors min-h-[36px] sm:min-h-[32px] ${
                    isAccuracy
                      ? 'bg-slate-800 text-teal-300 shadow-sm'
                      : 'text-slate-400 hover:text-slate-200'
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
                  className={`px-3.5 py-2 sm:py-1.5 rounded-lg text-xs font-semibold transition-colors min-h-[36px] sm:min-h-[32px] ${
                    !isAccuracy
                      ? 'bg-slate-800 text-amber-300 shadow-sm'
                      : 'text-slate-400 hover:text-slate-200'
                  }`}
                >
                  Score
                </button>
              </div>
            </div>

            <div className="rounded-2xl bg-slate-900/45 px-3.5 sm:px-4 pt-3.5 pb-3 space-y-2">
              {chartLayout.points.length === 0 ? (
                <div className="py-12 px-4 text-center space-y-1.5">
                  <p className="text-sm font-medium text-slate-300">
                    No completed challenges yet
                  </p>
                  <p className="text-xs text-slate-400 max-w-xs mx-auto">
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
                          <span className="font-semibold text-slate-200 truncate">
                            {inspectedPoint.label}
                          </span>
                          {inspectedPoint.isToday && (
                            <span className="text-[11px] font-medium text-teal-300/90">
                              Today
                            </span>
                          )}
                        </div>
                        <div className="flex items-center gap-2.5 tabular-nums shrink-0">
                          <span
                            className="font-semibold"
                            style={{ color: accentStroke }}
                          >
                            {isAccuracy
                              ? `${inspectedPoint.attempt.percentage}%`
                              : `${inspectedPoint.attempt.score} / ${inspectedPoint.attempt.maxMarks}`}
                          </span>
                          <span className="text-slate-400">
                            {isAccuracy
                              ? `${inspectedPoint.attempt.score}/${inspectedPoint.attempt.maxMarks}`
                              : `${inspectedPoint.attempt.percentage}%`}
                          </span>
                          <span className="text-slate-500">·</span>
                          <span className="text-slate-400">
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
                          <stop offset="0%" stopColor={accentStroke} stopOpacity="0.18" />
                          <stop offset="100%" stopColor={accentStroke} stopOpacity="0" />
                        </linearGradient>
                      </defs>

                      {/* 5 Subtle Horizontal Gridlines */}
                      {chartLayout.yTicks.map((tick) => {
                        const y =
                          chartLayout.padTop +
                          chartLayout.plotHeight -
                          (tick / chartLayout.maxY) * chartLayout.plotHeight;
                        return (
                          <g key={tick}>
                            <line
                              x1={chartLayout.padLeft}
                              y1={y}
                              x2={chartLayout.width - chartLayout.padRight}
                              y2={y}
                              stroke="rgba(148, 163, 184, 0.12)"
                              strokeWidth="1"
                            />
                            <text
                              x={chartLayout.padLeft - 8}
                              y={y + 3.5}
                              fill="#64748b"
                              fontSize="10"
                              fontFamily="ui-monospace, SFMono-Regular, Menlo, monospace"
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
                          strokeOpacity="0.25"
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
                          strokeWidth="2.25"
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
                          stroke={accentStroke}
                          strokeOpacity="0.22"
                          strokeDasharray="3 3"
                          strokeWidth="1"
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

                            {/* Subtle Highlight Ring on Inspected / Latest Point */}
                            {(isInspected || pt.isLatest) && (
                              <circle
                                cx={pt.x}
                                cy={pt.y}
                                r={isInspected ? 8 : 6.5}
                                fill={accentStroke}
                                fillOpacity={isInspected ? 0.2 : 0.12}
                                pointerEvents="none"
                              />
                            )}

                            {/* Clean Point Marker */}
                            <circle
                              cx={pt.x}
                              cy={pt.y}
                              r={isInspected ? 4.5 : pt.isLatest ? 3.8 : 3}
                              fill={isInspected ? '#0c1322' : accentStroke}
                              stroke={accentStroke}
                              strokeWidth={isInspected ? 2.25 : 1.5}
                              pointerEvents="none"
                            />

                            {/* X-Axis Date Label (Guaranteed Non-Overlapping) */}
                            {pt.showXLabel && (
                              <text
                                x={pt.x}
                                y={chartLayout.padTop + chartLayout.plotHeight + 19}
                                fill={isInspected ? '#e2e8f0' : '#94a3b8'}
                                fontSize="10.5"
                                fontWeight={isInspected ? '600' : '400'}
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
                  <div className="pt-1.5 border-t border-slate-800/40 flex items-center justify-between gap-2 text-[11px] text-slate-400">
                    <span>
                      {chartLayout.hasDateGaps
                        ? 'Only completed days shown · Skipped days omitted'
                        : 'Tap any point to inspect details'}
                    </span>
                    <span className="tabular-nums text-slate-500 shrink-0">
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
              <h3 className="text-sm font-semibold text-slate-100">
                Challenge History
              </h3>
              {thirtyDayAttempts.length > 0 && (
                <span className="text-xs text-slate-400 tabular-nums">
                  {thirtyDayAttempts.length}{' '}
                  {thirtyDayAttempts.length === 1 ? 'completed day' : 'completed days'}
                </span>
              )}
            </div>

            {reversedHistory.length > 0 ? (
              <div className="rounded-2xl bg-slate-900/40 overflow-hidden">
                <ul className="divide-y divide-slate-800/60">
                  {visibleHistory.map((att) => {
                    const isToday = att.date === todayStr;
                    return (
                      <li key={att.date}>
                        <button
                          type="button"
                          onClick={() => handleOpenAttemptReview(att)}
                          className={`w-full text-left px-4 py-3 flex items-center justify-between gap-3 transition-colors group cursor-pointer focus-visible:outline-none focus-visible:bg-slate-800/70 ${
                            isToday
                              ? 'bg-slate-800/35 hover:bg-slate-800/55 active:bg-slate-800/70'
                              : 'hover:bg-slate-800/45 active:bg-slate-800/65'
                          }`}
                          aria-label={`Review solutions for ${formatDisplayDate(att.date)}, score ${att.score} out of ${att.maxMarks}, ${att.percentage}% accuracy`}
                        >
                          <div className="min-w-0 space-y-0.5">
                            <div className="flex items-center gap-2">
                              <span className="text-sm font-medium text-slate-100">
                                {formatDisplayDate(att.date)}
                              </span>
                              {isToday && (
                                <span className="text-[11px] font-medium text-teal-300">
                                  Today
                                </span>
                              )}
                            </div>
                            <div className="text-xs text-slate-400 tabular-nums truncate">
                              {att.correctCount} correct · {att.wrongCount} wrong ·{' '}
                              {formatDuration(att.timeTakenSeconds)}
                            </div>
                            <div className="text-[11px] font-medium text-teal-400/90 group-hover:text-teal-300 transition-colors">
                              Review solutions
                            </div>
                          </div>

                          <div className="flex items-center gap-2.5 shrink-0">
                            <div className="text-right tabular-nums space-y-0.5">
                              <div className="text-sm font-semibold text-slate-100 leading-tight">
                                {att.score}/{att.maxMarks}
                              </div>
                              <div className="text-xs font-medium text-teal-300 leading-tight">
                                {att.percentage}%
                              </div>
                              {typeof att.rankPointsAwarded === 'number' &&
                                att.rankPointsAwarded > 0 && (
                                  <div className="text-[11px] text-slate-400 leading-tight">
                                    +{att.rankPointsAwarded} LP
                                  </div>
                                )}
                            </div>
                            <ChevronRight
                              className="w-4 h-4 text-slate-500 group-hover:text-teal-300 group-hover:translate-x-0.5 transition-all shrink-0"
                              aria-hidden="true"
                            />
                          </div>
                        </button>
                      </li>
                    );
                  })}
                </ul>

                {reversedHistory.length > INITIAL_HISTORY_LIMIT && (
                  <div className="border-t border-slate-800/60">
                    <button
                      type="button"
                      onClick={() => {
                        soundManager.playTap();
                        setShowAllHistory((prev) => !prev);
                      }}
                      className="w-full min-h-[44px] px-4 py-2.5 text-xs font-semibold text-teal-300 hover:text-teal-200 hover:bg-slate-800/40 transition-colors flex items-center justify-center gap-1.5"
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
              <div className="rounded-2xl bg-slate-900/35 px-4 py-6 text-center text-xs text-slate-400">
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
