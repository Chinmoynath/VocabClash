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

interface DailyChallengeCardProps {
  player: PlayerProfile;
  savedWords?: SavedWord[];
  onLpUpdated?: () => void;
  onChallengeCompleted?: () => void;
  onSaveMistakeToVault?: (question: Question) => void;
  onToggleBookmarkQuestion?: (question: Question) => void;
  onStartDueRevision?: (words: SavedWord[]) => void;
}

export const DailyChallengeCard: React.FC<DailyChallengeCardProps> = ({
  player,
  savedWords = [],
  onLpUpdated,
  onChallengeCompleted,
  onSaveMistakeToVault,
  onToggleBookmarkQuestion,
  onStartDueRevision,
}) => {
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
        /* Unattempted State — Premium Dark Amber Daily Mission */
        <div className="relative overflow-hidden rounded-2xl border border-amber-500/20 bg-gradient-to-br from-[#23170e] via-[#151822] to-[#0f172a] p-4 sm:p-5 transition-colors hover:border-amber-500/35">
          {/* Subtle ambient warm glow behind flame */}
          <div
            aria-hidden="true"
            className="pointer-events-none absolute -top-10 -right-10 h-36 w-36 rounded-full bg-amber-500/12 blur-2xl"
          />

          <div className="relative flex flex-col gap-3.5">
            {/* Top Row: Mission Kicker + Heading on left, glowing Flame emblem on right */}
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0">
                <div className="flex items-center gap-2 text-[11px] font-semibold tracking-wide text-amber-400/90">
                  <span>Today&apos;s Mission</span>
                  {resetCountdown && (
                    <>
                      <span aria-hidden="true" className="text-slate-600">·</span>
                      <span className="font-normal text-slate-400 tabular-nums">
                        Resets in {resetCountdown}
                      </span>
                    </>
                  )}
                </div>
                <h2 className="mt-1 text-lg sm:text-xl font-extrabold tracking-tight text-slate-50 leading-snug">
                  Daily Challenge
                </h2>
              </div>

              {/* Subtle glowing flame icon */}
              <div className="relative shrink-0 flex items-center justify-center w-11 h-11 rounded-2xl bg-gradient-to-br from-amber-500/20 to-orange-600/10 border border-amber-400/25">
                <div
                  aria-hidden="true"
                  className="pointer-events-none absolute inset-0 rounded-2xl bg-amber-500/15 blur-md"
                />
                <Flame className="relative w-5 h-5 text-amber-400 fill-amber-500/25" />
              </div>
            </div>

            {/* Clean Horizontal Metadata Row: 20 questions · 2 minutes · Earn LP */}
            <div className="flex flex-wrap items-center gap-x-3.5 gap-y-1.5 text-xs text-slate-300">
              <span className="inline-flex items-center gap-1.5 font-medium">
                <FileText className="w-3.5 h-3.5 text-amber-400/80 shrink-0" />
                <span>20 questions</span>
              </span>
              <span aria-hidden="true" className="text-slate-600">·</span>
              <span className="inline-flex items-center gap-1.5 font-medium">
                <Timer className="w-3.5 h-3.5 text-amber-400/80 shrink-0" />
                <span>2 minutes</span>
              </span>
              <span aria-hidden="true" className="text-slate-600">·</span>
              <span className="inline-flex items-center gap-1.5 font-medium text-amber-300">
                <Zap className="w-3.5 h-3.5 text-amber-400 shrink-0" />
                <span>Earn LP</span>
              </span>
            </div>

            {/* Action Row: Prominent Start CTA + Quiet Past Report Link */}
            <div className="flex flex-col sm:flex-row sm:items-center gap-2.5 pt-0.5">
              <button
                type="button"
                onClick={handleStartChallenge}
                className="w-full sm:w-auto sm:min-w-[220px] min-h-[44px] px-5 py-2.5 rounded-xl bg-gradient-to-r from-amber-500 to-orange-500 hover:from-amber-400 hover:to-orange-400 text-slate-950 font-bold text-sm tracking-tight transition-all shadow-sm shadow-orange-500/20 active:scale-[0.99] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-400 focus-visible:ring-offset-2 focus-visible:ring-offset-slate-950 flex items-center justify-center gap-2"
              >
                <Play className="w-3.5 h-3.5 fill-slate-950 shrink-0" />
                <span>Start Daily Challenge</span>
              </button>

              <button
                type="button"
                onClick={handleOpenReport}
                className="w-full sm:w-auto min-h-[40px] px-3.5 py-2 rounded-xl text-xs font-semibold text-slate-300 hover:text-amber-200 hover:bg-slate-800/60 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-400/70 flex items-center justify-center gap-1.5 sm:ml-auto"
                title="View performance report and line graph"
              >
                <TrendingUp className="w-3.5 h-3.5 text-amber-400/80 shrink-0" />
                <span>Past reports</span>
              </button>
            </div>
          </div>
        </div>
      ) : (
        /* Completed State — Refined Emerald-Tinted Dark Summary */
        <div className="relative overflow-hidden rounded-2xl border border-emerald-500/25 bg-gradient-to-br from-[#0d1f1c] via-[#111b26] to-[#0f172a] p-4 sm:p-5 transition-colors hover:border-emerald-500/35">
          {/* Subtle ambient emerald highlight */}
          <div
            aria-hidden="true"
            className="pointer-events-none absolute -top-12 -left-10 h-32 w-32 rounded-full bg-emerald-500/10 blur-2xl"
          />

          <div className="relative flex flex-col gap-4">
            {/* Header Row: Heading + Compact Completed Indicator */}
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 min-w-0">
                <h2 className="text-base sm:text-lg font-extrabold tracking-tight text-slate-50 truncate">
                  Daily Challenge
                </h2>
                <span className="inline-flex items-center gap-1 text-xs font-semibold text-emerald-400 shrink-0">
                  <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                  <span>Completed</span>
                </span>
              </div>
              {resetCountdown && (
                <span className="text-[11px] text-slate-400 tabular-nums shrink-0">
                  Next in {resetCountdown}
                </span>
              )}
            </div>

            {/* Body Row: Circular Score Ring + Accuracy Bar & Speed */}
            {todayAttempt && (
              <div className="flex items-center gap-4 sm:gap-5">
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
                      stroke="rgba(16, 185, 129, 0.14)"
                      strokeWidth="5.5"
                    />
                    <circle
                      cx="40"
                      cy="40"
                      r={ringRadius}
                      fill="none"
                      stroke="#10b981"
                      strokeWidth="5.5"
                      strokeLinecap="round"
                      strokeDasharray={ringCircumference}
                      strokeDashoffset={ringDashOffset}
                      className="transition-[stroke-dashoffset] duration-500 ease-out"
                    />
                  </svg>
                  <div className="absolute inset-0 flex flex-col items-center justify-center text-center">
                    <span className="text-lg sm:text-xl font-extrabold text-slate-50 tabular-nums leading-none">
                      {score}
                    </span>
                    <span className="text-[11px] font-medium text-slate-400 tabular-nums mt-0.5 leading-none">
                      / {maxMarks}
                    </span>
                  </div>
                </div>

                {/* Right Metrics Stack: Accuracy Bar + Speed */}
                <div className="flex-1 min-w-0 space-y-3">
                  {/* Accuracy with thin progress bar */}
                  <div className="space-y-1.5">
                    <div className="flex items-baseline justify-between gap-2">
                      <span className="text-xs font-medium text-slate-400">Accuracy</span>
                      <span className="text-sm font-bold text-emerald-300 tabular-nums">
                        {accuracyPct}%
                      </span>
                    </div>
                    <div className="h-1.5 w-full rounded-full bg-slate-800/90 overflow-hidden">
                      <div
                        className="h-full rounded-full bg-gradient-to-r from-emerald-500 to-teal-400 transition-[width] duration-500 ease-out"
                        style={{ width: `${accuracyPct}%` }}
                      />
                    </div>
                  </div>

                  {/* Speed with timer icon */}
                  <div className="flex items-center justify-between gap-2 pt-0.5 border-t border-slate-800/80">
                    <span className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-400">
                      <Timer className="w-3.5 h-3.5 text-emerald-400/85 shrink-0" />
                      <span>Speed</span>
                    </span>
                    <span className="text-sm font-semibold text-slate-100 tabular-nums">
                      {formatDuration(todayAttempt.timeTakenSeconds)}
                    </span>
                  </div>
                </div>
              </div>
            )}

            {/* Emerald-Tinted Report Button */}
            <button
              type="button"
              onClick={handleOpenReport}
              className="w-full min-h-[42px] px-4 py-2 rounded-xl bg-emerald-500/12 hover:bg-emerald-500/20 text-emerald-300 border border-emerald-500/30 hover:border-emerald-400/45 font-semibold text-xs sm:text-sm transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400/70 flex items-center justify-center gap-2"
              title="View performance report and line graph"
            >
              <TrendingUp className="w-4 h-4 text-emerald-400 shrink-0" />
              <span>View performance report</span>
              <ChevronRight className="w-4 h-4 text-emerald-400/80 shrink-0" />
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
