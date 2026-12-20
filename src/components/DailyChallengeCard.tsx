import React, { useState, useEffect } from 'react';
import {
  Flame,
  Timer,
  TrendingUp,
  CheckCircle2,
  Play,
  ChevronRight,
  Zap,
  FileText
} from 'lucide-react';
import { PlayerProfile, Question, SavedWord } from '../types';
import { 
  DailyChallengeAttempt, 
  getDailyChallengeHistory, 
  getTodayChallengeAttempt, 
  formatDuration,
  getTimeUntilNextReset,
  syncDailyChallengeWithBackend
} from '../services/dailyChallengeService';
import { DailyChallengeQuizModal } from './DailyChallengeQuizModal';
import { DailyChallengePerformanceModal } from './DailyChallengePerformanceModal';
import { soundManager } from '../utils/audio';
import { useTheme } from '../contexts/ThemeContext';
import { setProtectedActivity } from '../utils/adManager';

interface DailyChallengeCardProps {
  player: PlayerProfile;
  savedWords?: SavedWord[];
  compactDark?: boolean;
  onLpUpdated?: () => void;
  onChallengeCompleted?: () => void;
  onSaveMistakeToVault?: (question: Question) => void;
  onToggleBookmarkQuestion?: (question: Question) => void;
  onStartDueRevision?: (words: SavedWord[]) => void;
}

export const DailyChallengeCard: React.FC<DailyChallengeCardProps> = ({
  player,
  savedWords = [],
  compactDark = false,
  onLpUpdated,
  onChallengeCompleted,
  onSaveMistakeToVault,
  onToggleBookmarkQuestion,
  onStartDueRevision,
}) => {
  const { isDark } = useTheme();
  const [history, setHistory] = useState<DailyChallengeAttempt[]>([]);
  const [todayAttempt, setTodayAttempt] = useState<DailyChallengeAttempt | null>(null);
  const [isQuizOpen, setIsQuizOpen] = useState<boolean>(false);
  const [isReportOpen, setIsReportOpen] = useState<boolean>(false);
  const [pendingReviewAttempt, setPendingReviewAttempt] = useState<DailyChallengeAttempt | null>(null);
  const [resetCountdown, setResetCountdown] = useState<string>('');

  const refreshChallengeState = () => {
    const hist = getDailyChallengeHistory(player?.id);
    const today = getTodayChallengeAttempt(player?.id);
    setHistory(hist);
    setTodayAttempt(today);
  };

  useEffect(() => {
    refreshChallengeState();

    // Sync genuine history with backend and sanitize any cross-account leaks
    syncDailyChallengeWithBackend(player?.id, player?.email).then(() => {
      refreshChallengeState();
    });

    const handleChallengeUpdate = () => {
      refreshChallengeState();
    };

    const handleOnlineReconnect = () => {
      syncDailyChallengeWithBackend(player?.id, player?.email).then(() => {
        refreshChallengeState();
      });
    };

    window.addEventListener('daily-challenge-updated', handleChallengeUpdate);
    window.addEventListener('online', handleOnlineReconnect);

    const interval = setInterval(() => {
      const { hours, minutes } = getTimeUntilNextReset();
      setResetCountdown(`${hours}h ${minutes}m`);
    }, 1000);

    return () => {
      window.removeEventListener('daily-challenge-updated', handleChallengeUpdate);
      window.removeEventListener('online', handleOnlineReconnect);
      clearInterval(interval);
    };
  }, [player?.id, player?.email]);

  useEffect(() => {
    setProtectedActivity('daily_challenge_quiz', isQuizOpen || isReportOpen);
    return () => {
      setProtectedActivity('daily_challenge_quiz', false);
    };
  }, [isQuizOpen, isReportOpen]);

  const handleChallengeComplete = (attempt: DailyChallengeAttempt) => {
    refreshChallengeState();
    if (onLpUpdated) {
      onLpUpdated();
    }
  };

  const isCompleted = todayAttempt !== null;

  // Derived visual progress values from real attempt data
  const score = todayAttempt?.score ?? 0;
  const maxMarks = todayAttempt?.maxMarks ?? 20;
  const scoreRatio = maxMarks > 0 ? Math.max(0, Math.min(1, score / maxMarks)) : 0;
  const accuracyPct = Math.max(0, Math.min(100, todayAttempt?.percentage ?? 0));
  const ringRadius = 32;
  const ringCircumference = 2 * Math.PI * ringRadius;
  const ringDashOffset = ringCircumference * (1 - scoreRatio);

  const handleOpenReport = () => {
    soundManager.playTap();
    refreshChallengeState();
    setIsReportOpen(true);
  };

  const handleStartChallenge = () => {
    soundManager.playTap();
    setIsQuizOpen(true);
  };

  return (
    <>
      {!isCompleted ? (
        compactDark && isDark ? (
          /* Unattempted Compact State — Charcoal Ranks Dark Mode */
          <section className="bg-[#111318] border border-[#272B36] rounded-2xl p-3.5 sm:p-4 flex flex-col gap-3 transition-colors">
            <div className="flex items-start justify-between gap-2.5">
              <div className="flex items-center gap-3 min-w-0">
                <div className="w-10 h-10 rounded-full bg-[#3A190A] border border-[#8A4423] text-[#FB923C] flex items-center justify-center shrink-0">
                  <Flame className="w-5 h-5" aria-hidden="true" />
                </div>
                <div className="flex flex-col gap-1 min-w-0">
                  <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                    <span className="font-bold text-[13px] sm:text-sm text-white uppercase tracking-tight">
                      Daily Challenge
                    </span>
                    <span className="text-xs text-[#9CA3AF] tabular-nums">
                      20 Qs · 2 min
                    </span>
                    {resetCountdown && (
                      <span className="inline-flex items-center gap-1 text-[11px] font-semibold px-2 py-0.5 rounded-full bg-[#2E2008] border border-[#92400E]/70 text-[#FBBF24] tabular-nums">
                        {resetCountdown}
                      </span>
                    )}
                  </div>
                  <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5 text-xs text-[#9CA3AF]">
                    <span className="inline-flex items-center gap-1 text-[#FBBF24] font-semibold">
                      <Zap className="w-3.5 h-3.5 shrink-0" />
                      <span>Earn Bonus LP</span>
                    </span>
                    <span aria-hidden="true">·</span>
                    <span>Today&apos;s PYQ Sprint</span>
                  </div>
                </div>
              </div>
            </div>

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={handleStartChallenge}
                className="flex-1 py-2.5 px-4 rounded-xl bg-[#C2410C] hover:bg-[#D94E14] text-white font-semibold text-sm flex items-center justify-center gap-2 transition-colors cursor-pointer"
              >
                <Play className="w-3.5 h-3.5 fill-white shrink-0" />
                <span>Start Daily Challenge</span>
              </button>
              <button
                type="button"
                onClick={handleOpenReport}
                className="py-2.5 px-3.5 rounded-xl bg-[#181B22] hover:bg-[#222630] border border-[#272B36] text-[#D1D5DB] hover:text-white font-semibold text-xs sm:text-sm flex items-center justify-center gap-1.5 transition-colors cursor-pointer shrink-0"
                title="View performance report and line graph"
              >
                <TrendingUp className="w-4 h-4 text-[#2DD4BF] shrink-0" />
                <span>Report</span>
              </button>
            </div>
          </section>
        ) : (
        /* Unattempted State — Daybreak Editorial Card / Nightbreak Obsidian Mission */
        <div className="relative overflow-hidden rounded-2xl border border-[#E5E0D8] hover:border-[#FDE68A] bg-white shadow-[0_1px_3px_rgba(15,23,42,0.04)] dark:border-[#1F2430] dark:bg-[#12151C] dark:hover:border-[#9A3412]/70 dark:shadow-none p-4 sm:p-5 transition-colors">
          {/* Subtle ambient warm glow behind flame (Dark Mode only) */}
          <div
            aria-hidden="true"
            className="hidden dark:block pointer-events-none absolute -top-10 -right-10 h-36 w-36 rounded-full bg-[#C8430D]/10 blur-2xl"
          />

          <div className="relative flex flex-col gap-3.5">
            {/* Top Row: Mission Kicker + Heading on left, Flame emblem on right */}
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0">
                <div className="flex items-center gap-2 text-[11px] font-semibold tracking-wide text-[#B45309] dark:text-[#FB923C]">
                  <span>Today&apos;s Mission</span>
                  {resetCountdown && (
                    <>
                      <span aria-hidden="true" className="text-[#D1C7B8] dark:text-[#334155]">·</span>
                      <span className="font-normal text-[#6B7280] dark:text-[#94A3B8] tabular-nums">
                        Resets in {resetCountdown}
                      </span>
                    </>
                  )}
                </div>
                <h2 className="mt-1 text-lg sm:text-xl font-daybreak-serif font-bold tracking-tight text-[#111318] dark:text-[#F8FAFC] leading-snug">
                  Daily Challenge
                </h2>
              </div>

              {/* Flame icon */}
              <div className="relative shrink-0 flex items-center justify-center w-11 h-11 rounded-2xl bg-[#FEF3C7] border border-[#FDE68A] dark:bg-[#2B160C] dark:border-[#7C2D12]/60">
                <Flame className="relative w-5 h-5 text-[#B45309] fill-[#F59E0B]/20 dark:text-[#FB923C] dark:fill-[#FB923C]/20" />
              </div>
            </div>

            {/* Clean Horizontal Metadata Row: 20 questions · 2 minutes · Earn LP */}
            <div className="flex flex-wrap items-center gap-x-3.5 gap-y-1.5 text-xs text-[#374151] dark:text-[#CBD5E1]">
              <span className="inline-flex items-center gap-1.5 font-medium">
                <FileText className="w-3.5 h-3.5 text-[#B45309] dark:text-[#FB923C] shrink-0" />
                <span>20 questions</span>
              </span>
              <span aria-hidden="true" className="text-[#D1C7B8] dark:text-[#334155]">·</span>
              <span className="inline-flex items-center gap-1.5 font-medium">
                <Timer className="w-3.5 h-3.5 text-[#B45309] dark:text-[#FB923C] shrink-0" />
                <span>2 minutes</span>
              </span>
              <span aria-hidden="true" className="text-[#D1C7B8] dark:text-[#334155]">·</span>
              <span className="inline-flex items-center gap-1.5 font-semibold text-[#B45309] dark:text-[#FBBF24]">
                <Zap className="w-3.5 h-3.5 text-[#B45309] dark:text-[#FBBF24] shrink-0" />
                <span>Earn LP</span>
              </span>
            </div>

            {/* Action Row: Prominent Start CTA + Quiet Past Report Link */}
            <div className="flex flex-col sm:flex-row sm:items-center gap-2.5 pt-0.5">
              <button
                type="button"
                onClick={handleStartChallenge}
                className="w-full sm:w-auto sm:min-w-[220px] min-h-[44px] px-5 py-2.5 rounded-xl bg-[#C2410C] hover:bg-[#9A3412] text-white dark:bg-[#C8430D] dark:hover:bg-[#D94E14] dark:text-white font-bold text-sm tracking-tight transition-all shadow-sm dark:shadow-none active:scale-[0.99] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#C2410C] dark:focus-visible:ring-[#FB923C] focus-visible:ring-offset-2 focus-visible:ring-offset-white dark:focus-visible:ring-offset-[#0A0D13] flex items-center justify-center gap-2 cursor-pointer"
              >
                <Play className="w-3.5 h-3.5 fill-white shrink-0" />
                <span>Start Daily Challenge</span>
              </button>

              <button
                type="button"
                onClick={handleOpenReport}
                className="w-full sm:w-auto min-h-[40px] px-3.5 py-2 rounded-xl text-xs font-semibold text-[#374151] hover:text-[#C2410C] hover:bg-[#FAF8F5] dark:text-[#CBD5E1] dark:hover:text-[#FB923C] dark:hover:bg-[#171B24] transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#C2410C]/50 dark:focus-visible:ring-[#FB923C]/70 flex items-center justify-center gap-1.5 sm:ml-auto cursor-pointer"
                title="View performance report and line graph"
              >
                <TrendingUp className="w-3.5 h-3.5 text-[#C2410C] dark:text-[#FB923C] shrink-0" />
                <span>Past reports</span>
              </button>
            </div>
          </div>
        </div>
        )
      ) : !isDark ? (
        /* Completed State — VocabPYQ Daybreak Stitch Summary Card (Light Mode) */
        <section className="rounded-2xl border border-[#E5E0D8] bg-white shadow-[0_1px_2px_rgba(15,23,42,0.03)] p-4 sm:p-5 flex flex-col gap-3.5 transition-colors">
          {/* Header Row: Title + Completed Pill + Countdown */}
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 min-w-0">
              <h2 className="text-base font-bold tracking-tight text-[#111318] truncate">
                Daily Challenge
              </h2>
              <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-[#F0FDFA] text-[#0F766E] text-[11px] font-semibold shrink-0">
                <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                <span>Completed</span>
              </span>
            </div>
            {resetCountdown && (
              <span className="text-[11px] font-semibold text-[#374151] tabular-nums shrink-0">
                Next in {resetCountdown}
              </span>
            )}
          </div>

          {/* 3-Column Metrics Strip: Marks, Accuracy, Speed */}
          {todayAttempt && (
            <div className="grid grid-cols-3 gap-2 bg-[#FAF8F5] border border-[#F3EFE9] rounded-xl p-3.5">
              <div className="flex flex-col">
                <span className="text-lg font-bold font-daybreak-mono text-[#111318] tabular-nums leading-tight">
                  {score}/{maxMarks}
                </span>
                <span className="text-[11px] font-semibold text-[#374151] mt-0.5">
                  Marks
                </span>
              </div>

              <div className="flex flex-col">
                <span className="text-lg font-bold font-daybreak-mono text-[#0F766E] tabular-nums leading-tight">
                  {accuracyPct}%
                </span>
                <span className="text-[11px] font-semibold text-[#374151] mt-0.5">
                  Accuracy
                </span>
              </div>

              <div className="flex flex-col">
                <span className="text-lg font-bold font-daybreak-mono text-[#111318] tabular-nums leading-tight">
                  {formatDuration(todayAttempt.timeTakenSeconds)}
                </span>
                <span className="text-[11px] font-semibold text-[#374151] mt-0.5">
                  Speed
                </span>
              </div>
            </div>
          )}

          {/* Crisp Outlined Report Button */}
          <button
            type="button"
            onClick={handleOpenReport}
            className="w-full min-h-[42px] px-4 py-2.5 rounded-xl bg-white hover:bg-[#FAF8F5] active:bg-[#F3EFE9] text-[#111318] border border-[#E5E0D8] font-semibold text-xs sm:text-sm transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#0F766E]/50 flex items-center justify-center gap-2 cursor-pointer"
            title="View performance report and line graph"
          >
            <TrendingUp className="w-4 h-4 text-[#0F766E] shrink-0" />
            <span>View Performance Report</span>
          </button>
        </section>
      ) : compactDark ? (
        /* Completed Compact State — Charcoal Ranks Dark Mode */
        <section className="bg-[#111318] border border-[#272B36] rounded-2xl p-3.5 sm:p-4 flex flex-col gap-3 transition-colors">
          <div className="flex items-start justify-between gap-2">
            <div className="flex items-center gap-3 min-w-0 flex-1">
              <div className="w-10 h-10 rounded-full bg-[#0D2C28] border border-[#14B8A6] text-[#2DD4BF] flex items-center justify-center shrink-0">
                <Flame className="w-5 h-5" aria-hidden="true" />
              </div>
              <div className="flex flex-col gap-1 min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                  <span className="font-bold text-[13px] sm:text-sm text-white uppercase tracking-tight">
                    Daily Challenge
                  </span>
                  <span className="text-xs text-[#9CA3AF] tabular-nums">
                    20 Qs · 2 min
                  </span>
                  <span className="inline-flex items-center gap-1 text-[11px] font-semibold px-2 py-0.5 rounded-full bg-[#0D2C28] border border-[#14B8A6] text-[#2DD4BF] shrink-0">
                    <CheckCircle2 className="w-3 h-3 shrink-0" />
                    <span>Done</span>
                  </span>
                </div>
                {todayAttempt && (
                  <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5 text-xs">
                    <span className="text-[#9CA3AF]">
                      Marks:{' '}
                      <span className="font-daybreak-mono font-semibold text-[#FBBF24] tabular-nums">
                        {score}/{maxMarks}
                      </span>
                    </span>
                    <span className="text-[#9CA3AF]">
                      Accuracy:{' '}
                      <span className="font-daybreak-mono font-semibold text-[#2DD4BF] tabular-nums">
                        {accuracyPct}%
                      </span>
                    </span>
                    <span className="text-[#9CA3AF]">
                      Speed:{' '}
                      <span className="font-daybreak-mono font-semibold text-[#FB923C] tabular-nums">
                        {formatDuration(todayAttempt.timeTakenSeconds)}
                      </span>
                    </span>
                  </div>
                )}
              </div>
            </div>
          </div>

          <button
            type="button"
            onClick={handleOpenReport}
            className="w-full py-2.5 px-4 rounded-xl bg-[#181B22] hover:bg-[#222630] border border-[#272B36] text-white font-semibold text-sm flex items-center justify-center gap-2 transition-colors cursor-pointer"
            title="View performance report and line graph"
          >
            <TrendingUp className="w-4 h-4 text-[#2DD4BF] shrink-0" />
            <span>Report</span>
          </button>
        </section>
      ) : (
        /* Completed State — Nightbreak Obsidian Summary */
        <div className="relative overflow-hidden rounded-2xl border border-[#1F2430] bg-[#12151C] hover:border-[#0F766E]/60 p-4 sm:p-5 transition-colors">
          <div className="relative flex flex-col gap-4">
            {/* Header Row: Heading + Compact Completed Indicator */}
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 min-w-0">
                <h2 className="text-base sm:text-lg font-daybreak-serif font-bold tracking-tight text-[#F8FAFC] truncate">
                  Daily Challenge
                </h2>
                <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-[#0B2524] border border-[#0F766E]/60 text-[11px] font-semibold text-[#2DD4BF] shrink-0">
                  <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                  <span>Completed</span>
                </span>
              </div>
              {resetCountdown && (
                <span className="text-[11px] text-[#94A3B8] tabular-nums shrink-0">
                  Next in {resetCountdown}
                </span>
              )}
            </div>

            {/* Body Row: Circular Score Ring + Accuracy Bar & Speed */}
            {todayAttempt && (
              <div className="flex items-center gap-4 sm:gap-5 bg-[#171B24] border border-[#232936] rounded-xl p-3.5">
                {/* Circular Progress Ring with Marks Centered */}
                <div className="relative w-[78px] h-[78px] sm:w-[84px] sm:h-[84px] shrink-0 flex items-center justify-center">
                  <svg
                    viewBox="0 0 80 80"
                    className="w-full h-full -rotate-90"
                    role="img"
                    aria-label={`Score ${score} out of ${maxMarks}`}
                  >
                    <circle
                      cx="40"
                      cy="40"
                      r={ringRadius}
                      fill="none"
                      stroke="#1E2430"
                      strokeWidth="5.5"
                    />
                    <circle
                      cx="40"
                      cy="40"
                      r={ringRadius}
                      fill="none"
                      stroke="#14B8A6"
                      strokeWidth="5.5"
                      strokeLinecap="round"
                      strokeDasharray={ringCircumference}
                      strokeDashoffset={ringDashOffset}
                      className="transition-[stroke-dashoffset] duration-500 ease-out"
                    />
                  </svg>
                  <div className="absolute inset-0 flex flex-col items-center justify-center text-center">
                    <span className="text-lg sm:text-xl font-bold font-daybreak-mono text-[#F8FAFC] tabular-nums leading-none">
                      {score}
                    </span>
                    <span className="text-[11px] font-medium text-[#94A3B8] tabular-nums mt-0.5 leading-none">
                      / {maxMarks}
                    </span>
                  </div>
                </div>

                {/* Right Metrics Stack: Accuracy Bar + Speed */}
                <div className="flex-1 min-w-0 space-y-3">
                  {/* Accuracy with thin progress bar */}
                  <div className="space-y-1.5">
                    <div className="flex items-baseline justify-between gap-2">
                      <span className="text-xs font-medium text-[#94A3B8]">Accuracy</span>
                      <span className="text-sm font-bold font-daybreak-mono text-[#2DD4BF] tabular-nums">
                        {accuracyPct}%
                      </span>
                    </div>
                    <div className="h-1.5 w-full rounded-full bg-[#1E2430] overflow-hidden">
                      <div
                        className="h-full rounded-full bg-[#14B8A6] transition-[width] duration-500 ease-out"
                        style={{ width: `${accuracyPct}%` }}
                      />
                    </div>
                  </div>

                  {/* Speed with timer icon */}
                  <div className="flex items-center justify-between gap-2 pt-0.5 border-t border-[#232936]">
                    <span className="inline-flex items-center gap-1.5 text-xs font-medium text-[#94A3B8]">
                      <Timer className="w-3.5 h-3.5 text-[#2DD4BF] shrink-0" />
                      <span>Speed</span>
                    </span>
                    <span className="text-sm font-semibold font-daybreak-mono text-[#F8FAFC] tabular-nums">
                      {formatDuration(todayAttempt.timeTakenSeconds)}
                    </span>
                  </div>
                </div>
              </div>
            )}

            {/* Report Button */}
            <button
              type="button"
              onClick={handleOpenReport}
              className="w-full min-h-[42px] px-4 py-2 rounded-xl bg-[#171B24] hover:bg-[#1E2430] text-[#E2E8F0] border border-[#262C3A] hover:border-[#0F766E]/70 font-semibold text-xs sm:text-sm transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#14B8A6]/70 flex items-center justify-center gap-2 cursor-pointer"
              title="View performance report and line graph"
            >
              <TrendingUp className="w-4 h-4 text-[#2DD4BF] shrink-0" />
              <span>View performance report</span>
              <ChevronRight className="w-4 h-4 text-[#94A3B8] shrink-0" />
            </button>
          </div>
        </div>
      )}

      {/* Quiz Modal */}
      <DailyChallengeQuizModal
        isOpen={isQuizOpen}
        onClose={() => {
          setIsQuizOpen(false);
          if (todayAttempt || getTodayChallengeAttempt(player?.id)) {
            onChallengeCompleted?.();
          }
        }}
        player={player}
        onChallengeComplete={(attempt) => {
          handleChallengeComplete(attempt);
        }}
        onOpenReport={() => {
          refreshChallengeState();
          setPendingReviewAttempt(null);
          setIsQuizOpen(false);
          setIsReportOpen(true);
        }}
        onOpenSolutionReview={(attempt) => {
          refreshChallengeState();
          setPendingReviewAttempt(attempt);
          setIsQuizOpen(false);
          setIsReportOpen(true);
        }}
      />

      {/* Performance Report Line Graph & Solution Review Modal */}
      <DailyChallengePerformanceModal
        isOpen={isReportOpen}
        onClose={() => {
          setIsReportOpen(false);
          setPendingReviewAttempt(null);
          if (todayAttempt || getTodayChallengeAttempt(player?.id)) {
            onChallengeCompleted?.();
          }
        }}
        history={history}
        todayAttempt={todayAttempt}
        userId={player?.id}
        savedWords={savedWords}
        onSaveMistakeToVault={onSaveMistakeToVault}
        onToggleBookmarkQuestion={onToggleBookmarkQuestion}
        onReviseMistakes={
          onStartDueRevision
            ? (words) => {
                setIsReportOpen(false);
                setPendingReviewAttempt(null);
                onStartDueRevision(words);
              }
            : undefined
        }
        initialReviewAttempt={pendingReviewAttempt}
        onInitialReviewConsumed={() => setPendingReviewAttempt(null)}
      />
    </>
  );
};
