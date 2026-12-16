import React, { useMemo, useState } from 'react';
import { DailyStreakState } from '../types';
import { soundManager } from '../utils/audio';
import {
  X,
  Flame,
  Sparkles,
  Calendar,
  AlertTriangle,
  CheckCircle2,
  Clock,
  Target,
  Zap,
  Gift,
} from 'lucide-react';
import {
  getTodayDateString,
  evaluateStreakIntegrity,
  getLast7DaysActivity,
  isDailyStreakBonusClaimed,
  isDailyQuestionSolvedToday,
  claimDailyStreakBonus,
  claimStreakMilestoneReward,
  sanitizeClaimedMilestones,
} from '../utils/streakManager';
import { useTheme } from '../contexts/ThemeContext';

interface StreakModalProps {
  streak: DailyStreakState;
  uid?: string | null;
  onClose: () => void;
  onUpdateStreak: (updated: DailyStreakState) => void;
  onAddLP?: (amount: number) => void;
  onGoToPractice?: () => void;
}

const STREAK_MILESTONES = [
  { days: 3, lp: 50, reward: '+50 LP', title: '3-Day Aspirant' },
  { days: 7, lp: 150, reward: '+150 LP', title: '7-Day Scholar' },
  { days: 14, lp: 350, reward: '+350 LP', title: '14-Day Warrior' },
  { days: 30, lp: 1000, reward: '+1000 LP', title: '30-Day Master' },
] as const;

export const StreakModal: React.FC<StreakModalProps> = ({
  streak,
  uid,
  onClose,
  onUpdateStreak,
  onAddLP,
  onGoToPractice,
}) => {
  const { isDark } = useTheme();
  const todayStr = getTodayDateString();
  const activeStreak = useMemo(
    () => evaluateStreakIntegrity(streak, todayStr, uid),
    [streak, todayStr, uid]
  );

  const isSolvedToday = isDailyQuestionSolvedToday(activeStreak, todayStr);
  const isBonusAlreadyClaimed = isDailyStreakBonusClaimed(activeStreak, todayStr, uid);

  const [claimedBonus, setClaimedBonus] = useState<boolean>(() => isBonusAlreadyClaimed);
  const [toastMessage, setToastMessage] = useState<string | null>(null);

  const isBonusClaimed = claimedBonus || isBonusAlreadyClaimed;

  // Real 7-day rolling calendar backed by persisted streak.history
  // (missing a single day resets currentStreak, but earlier practiced days keep their flame!)
  const last7Days = useMemo(
    () => getLast7DaysActivity(activeStreak, todayStr),
    [activeStreak, todayStr]
  );

  const activeDaysInWindow = useMemo(
    () => last7Days.filter((day) => day.isActive).length,
    [last7Days]
  );

  const claimedMilestones = useMemo(
    () => new Set(sanitizeClaimedMilestones(activeStreak.claimedMilestones)),
    [activeStreak.claimedMilestones]
  );

  const bestAchievedStreak = Math.max(activeStreak.currentStreak || 0, activeStreak.longestStreak || 0);

  const milestones = STREAK_MILESTONES.map((m) => ({
    ...m,
    unlocked: bestAchievedStreak >= m.days,
    claimed: claimedMilestones.has(m.days),
  }));

  const showToast = (msg: string, durationMs: number = 2800) => {
    setToastMessage(msg);
    setTimeout(() => setToastMessage((prev) => (prev === msg ? null : prev)), durationMs);
  };

  const handleClaimDailyBonus = () => {
    // 1. Strict guard: Bonus can only be claimed ONCE per calendar day
    if (isBonusClaimed) {
      showToast('⚠️ You have already claimed today’s streak bonus (+25 LP). Come back tomorrow!', 3000);
      return;
    }

    // 2. Strict guard: Must have solved at least 1 question today
    if (!isSolvedToday) {
      showToast('⚠️ Solve at least 1 question today to unlock the daily streak bonus!', 3000);
      return;
    }

    // 3. Atomically claim bonus with verification
    const result = claimDailyStreakBonus(activeStreak, todayStr, uid);
    if (!result.success) {
      if (result.error === 'ALREADY_CLAIMED') {
        setClaimedBonus(true);
        showToast('⚠️ You have already claimed today’s streak bonus (+25 LP). Come back tomorrow!', 3000);
      } else {
        showToast('⚠️ Solve at least 1 question today to unlock the daily streak bonus!', 3000);
      }
      return;
    }

    soundManager.playCorrect();
    setClaimedBonus(true);
    onUpdateStreak(result.updatedStreak);

    if (onAddLP) {
      onAddLP(result.rewardLP);
    }
    showToast('🔥 +25 LP Daily Streak Bonus Claimed! (Available once per day)', 2500);
  };

  const handleClaimMilestone = (days: number, lp: number, title: string) => {
    const result = claimStreakMilestoneReward(activeStreak, days, lp, uid);
    if (!result.success) {
      if (result.error === 'ALREADY_CLAIMED') {
        showToast(`✅ ${title} reward (+${lp} LP) already claimed!`, 2500);
      } else {
        showToast(`Reach a ${days}-day streak to unlock ${title} (+${lp} LP)!`, 2500);
      }
      return;
    }

    soundManager.playCorrect();
    onUpdateStreak(result.updatedStreak);
    if (onAddLP) {
      onAddLP(result.rewardLP);
    }
    showToast(`🏆 ${title} unlocked! +${lp} LP added to your rank.`, 3000);
  };

  if (!isDark) {
    return (
      <div
        className="fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-md flex items-center justify-center p-3 sm:p-4 animate-fadeIn"
        onClick={onClose}
        role="dialog"
        aria-modal="true"
        aria-label="Daily Streak Tracker"
      >
        <div
          className="w-full max-w-md bg-white border border-[#E2E8F0] rounded-3xl p-5 shadow-2xl flex flex-col gap-5 relative max-h-[92vh] overflow-y-auto no-scrollbar text-[#0F172A]"
          onClick={(e) => e.stopPropagation()}
        >
          {/* Top Header Bar */}
          <header className="flex items-center justify-between gap-2">
            <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-[#FEF3C7] text-[#B45309] border border-[#E2E8F0] font-mono text-[11px] font-semibold tracking-wide">
              <Flame className="w-3.5 h-3.5 fill-[#B45309] text-[#B45309] shrink-0" />
              <span>DAILY STREAK TRACKER</span>
            </span>

            <button
              type="button"
              onClick={() => {
                soundManager.playTap();
                onClose();
              }}
              aria-label="Close daily streak tracker"
              className="w-9 h-9 rounded-full bg-white hover:bg-[#F8FAFC] text-[#475569] hover:text-[#0F172A] flex items-center justify-center border border-[#E2E8F0] transition-colors cursor-pointer shrink-0"
            >
              <X className="w-4 h-4" />
            </button>
          </header>

          {/* Toast Alert */}
          {toastMessage && (
            <div className="bg-[#FEF3C7] border border-[#FDE68A] text-[#78350F] px-3.5 py-2.5 rounded-xl text-xs font-semibold flex items-center gap-2 animate-fadeIn">
              <Sparkles className="w-4 h-4 text-[#B45309] shrink-0" />
              <span>{toastMessage}</span>
            </div>
          )}

          {/* Streak Broken Notice */}
          {activeStreak.streakBrokenNotice && activeStreak.currentStreak === 0 && (
            <div className="bg-[#FEF2F2] border border-[#FECACA] text-[#93000A] p-3.5 rounded-2xl text-xs space-y-1 animate-fadeIn">
              <div className="flex items-center gap-1.5 font-semibold text-[#BA1A1A]">
                <AlertTriangle className="w-4 h-4 text-[#BA1A1A] shrink-0" />
                <span>Streak Reset Notice</span>
              </div>
              <p className="text-[12px] text-[#93000A]/90 leading-relaxed">
                You missed a day of practice, so your current streak reset to 0. Your past active days are still saved — solve 1 question today to start a new streak!
              </p>
            </div>
          )}

          {/* Hero Streak Count & Status */}
          <section className="flex flex-col items-center text-center gap-3">
            <div
              className={`w-16 h-16 rounded-2xl flex items-center justify-center border transition-colors ${
                activeStreak.currentStreak > 0
                  ? 'bg-[#FEF3C7] border-[#B45309] text-[#B45309]'
                  : 'bg-[#F1F5F9] border-[#E2E8F0] text-[#64748B]'
              }`}
            >
              <Flame
                className={`w-8 h-8 ${
                  activeStreak.currentStreak > 0
                    ? 'fill-[#B45309] text-[#B45309]'
                    : 'text-[#64748B]'
                }`}
              />
            </div>

            <div className="flex items-baseline justify-center gap-2">
              <span className="font-mono text-[32px] font-bold text-[#0F172A] tabular-nums leading-none">
                {activeStreak.currentStreak}
              </span>
              <h2 className="text-[15px] font-bold text-[#B45309] uppercase tracking-wide">
                {activeStreak.currentStreak === 1 ? 'Day Streak' : 'Days Streak'}
              </h2>
            </div>

            {isSolvedToday ? (
              <span className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-full bg-[#E6F7F5] text-[#006A63] border border-[#006A63] text-xs font-semibold">
                <CheckCircle2 className="w-4 h-4 text-[#006A63] shrink-0" />
                <span>Today&apos;s Practice Completed</span>
                <Flame className="w-3.5 h-3.5 fill-[#B45309] text-[#B45309] shrink-0" />
              </span>
            ) : (
              <span className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-full bg-[#FEF3C7] text-[#B45309] border border-[#B45309]/50 text-xs font-semibold">
                <Clock className="w-4 h-4 text-[#B45309] shrink-0" />
                <span>Solve 1 question today to continue streak</span>
              </span>
            )}

            <p className="text-[13px] text-[#475569] leading-relaxed max-w-xs mx-auto">
              Solve at least 1 question daily in Live Duels, PYQ Drill, Top 100, or Daily Challenge. Missing a day resets your current streak to 0, while your past active days stay recorded.
            </p>
          </section>

          {/* Last 7 Days Calendar Strip */}
          <section
            aria-label="Last 7 days activity"
            className="bg-[#F8FAFC] border border-[#E2E8F0] rounded-2xl p-3.5 space-y-3"
          >
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-1.5">
                <Calendar className="w-4 h-4 text-[#B45309] shrink-0" />
                <span className="text-xs font-semibold text-[#0F172A] tabular-nums">
                  Last 7 Days ({activeDaysInWindow}/7)
                </span>
              </div>
              <span className="font-mono text-[11px] font-semibold text-[#B45309] tabular-nums">
                Longest: {activeStreak.longestStreak}d
              </span>
            </div>

            <div className="grid grid-cols-7 gap-1.5">
              {last7Days.map((day) => (
                <div
                  key={day.dateStr}
                  title={
                    day.isToday
                      ? day.isActive
                        ? `${day.dayName} ${day.dayNum} • Today (Completed)`
                        : `${day.dayName} ${day.dayNum} • Today (Not yet solved)`
                      : day.isActive
                      ? `${day.dayName} ${day.dayNum} • Practiced`
                      : `${day.dayName} ${day.dayNum} • Missed`
                  }
                  className={`rounded-xl py-2 px-1 flex flex-col items-center justify-between gap-1.5 transition-colors ${
                    day.isActive ? 'bg-[#FEF3C7]' : 'bg-white'
                  } ${
                    day.isToday
                      ? 'border-2 border-[#B45309]'
                      : 'border border-[#E2E8F0]'
                  }`}
                >
                  <span
                    className={`text-[10px] font-semibold uppercase ${
                      day.isToday ? 'text-[#B45309]' : 'text-[#475569]'
                    }`}
                  >
                    {day.dayName}
                  </span>

                  <div className="flex items-center justify-center h-4">
                    {day.isActive ? (
                      <Flame className="w-4 h-4 fill-[#B45309] text-[#B45309]" />
                    ) : (
                      <span
                        className="w-4 h-4 rounded-full bg-[#F1F5F9] border border-[#E2E8F0]"
                        aria-hidden="true"
                      />
                    )}
                  </div>

                  <span
                    className={`font-mono text-[11px] font-semibold tabular-nums ${
                      day.isActive ? 'text-[#0F172A]' : 'text-[#475569]'
                    }`}
                  >
                    {day.dayNum}
                  </span>
                </div>
              ))}
            </div>
          </section>

          {/* Milestone Rewards */}
          <section aria-label="Milestone rewards" className="space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <h3 className="text-[16px] font-semibold text-[#0F172A]">
                Milestone Rewards
              </h3>
              <span className="text-[11px] font-semibold text-[#B45309]">
                Bonus Rank Points
              </span>
            </div>

            <div className="grid grid-cols-2 gap-2.5 items-stretch">
              {milestones.map((m) => {
                const canClaim = m.unlocked && !m.claimed;
                return (
                  <button
                    key={m.days}
                    type="button"
                    onClick={() => handleClaimMilestone(m.days, m.lp, m.title)}
                    disabled={!canClaim}
                    className={`h-full p-3 rounded-xl border flex items-center justify-between gap-1.5 text-left transition-colors ${
                      m.claimed
                        ? 'bg-[#E6F7F5] border-[#006A63] cursor-default'
                        : canClaim
                        ? 'bg-[#FEF3C7] hover:bg-[#FDE68A]/70 border-[#B45309] cursor-pointer active:scale-[0.99]'
                        : 'bg-[#F8FAFC] border-[#E2E8F0] cursor-default'
                    }`}
                  >
                    <div className="flex flex-col gap-0.5 min-w-0">
                      <span
                        className={`text-xs font-semibold truncate ${
                          m.claimed ? 'text-[#003733]' : 'text-[#0F172A]'
                        }`}
                      >
                        {m.title}
                      </span>
                      <span className="font-mono text-[11px] font-semibold text-[#B45309] tabular-nums">
                        {m.reward}
                      </span>
                    </div>

                    {m.claimed ? (
                      <CheckCircle2 className="w-4.5 h-4.5 text-[#006A63] shrink-0" />
                    ) : canClaim ? (
                      <span className="inline-flex items-center gap-0.5 px-2 py-0.5 rounded-md bg-[#9B2F00] text-white text-[10px] font-semibold shrink-0">
                        <Gift className="w-3 h-3" />
                        Claim
                      </span>
                    ) : (
                      <span className="font-mono text-[11px] font-semibold text-[#475569] shrink-0 tabular-nums">
                        {m.days}d
                      </span>
                    )}
                  </button>
                );
              })}
            </div>
          </section>

          {/* Daily Bonus Claim & Action Banner */}
          <section
            aria-label="Daily bonus status"
            className="pt-3 border-t border-[#E2E8F0] flex flex-col items-center gap-2"
          >
            <button
              type="button"
              onClick={handleClaimDailyBonus}
              disabled={isBonusClaimed || !isSolvedToday}
              className={`w-full py-3 px-4 rounded-xl font-semibold text-sm flex items-center justify-center gap-2 transition-all tabular-nums ${
                isBonusClaimed
                  ? 'bg-[#E6F7F5] border border-[#006A63] text-[#006A63] cursor-default'
                  : isSolvedToday
                  ? 'bg-[#9B2F00] hover:bg-[#7A2400] active:scale-[0.99] text-white cursor-pointer'
                  : 'bg-[#F1F5F9] border border-[#E2E8F0] text-[#64748B] cursor-not-allowed'
              }`}
            >
              {isBonusClaimed ? (
                <>
                  <CheckCircle2 className="w-4.5 h-4.5 text-[#006A63] shrink-0" />
                  <span>Today&apos;s Daily Bonus Claimed (+25 LP)</span>
                </>
              ) : isSolvedToday ? (
                <>
                  <Sparkles className="w-4 h-4 text-[#FEF3C7] shrink-0" />
                  <span>Claim Today&apos;s Streak Bonus (+25 LP)</span>
                </>
              ) : (
                <>
                  <Target className="w-4 h-4 text-[#64748B] shrink-0" />
                  <span>Solve 1 Question to Unlock Bonus (+25 LP)</span>
                </>
              )}
            </button>

            {isBonusClaimed && (
              <p className="text-[11px] text-center text-[#006A63] font-semibold inline-flex items-center justify-center gap-1.5">
                <CheckCircle2 className="w-3.5 h-3.5 text-[#006A63] shrink-0" />
                <span>Claimed for today! Next bonus unlocks after midnight.</span>
              </p>
            )}

            {!isSolvedToday && onGoToPractice && (
              <button
                type="button"
                onClick={() => {
                  soundManager.playTap();
                  onClose();
                  onGoToPractice();
                }}
                className="w-full py-3 px-4 bg-[#9B2F00] hover:bg-[#7A2400] active:scale-[0.99] text-white font-semibold rounded-xl text-sm flex items-center justify-center gap-2 transition-all cursor-pointer"
              >
                <Zap className="w-4 h-4 text-[#FEF3C7] shrink-0" />
                <span>Practice Now to Build Streak</span>
              </button>
            )}
          </section>
        </div>
      </div>
    );
  }

  return (
    <div className="fixed inset-0 z-50 bg-black/90 backdrop-blur-md flex items-center justify-center p-3 sm:p-4 animate-fadeIn">
      <div className="w-full max-w-sm bg-gradient-to-b from-[#191428] via-[#120f1e] to-[#0c0a14] border-2 border-orange-500/50 rounded-[32px] p-5 shadow-[0_0_50px_rgba(249,115,22,0.25)] flex flex-col justify-between relative max-h-[92vh] overflow-y-auto no-scrollbar">

        {/* Top Header Controls */}
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-1.5 bg-orange-950/80 border border-orange-600/60 px-3 py-1 rounded-full text-xs text-orange-300 font-extrabold shadow-inner">
            <Flame className="w-3.5 h-3.5 fill-orange-400 text-orange-400 animate-pulse" />
            <span>DAILY STREAK TRACKER</span>
          </div>

          <button
            type="button"
            onClick={() => {
              soundManager.playTap();
              onClose();
            }}
            aria-label="Close daily streak tracker"
            className="w-8 h-8 rounded-full bg-slate-900/80 hover:bg-slate-800 text-slate-400 hover:text-white flex items-center justify-center border border-slate-800 transition-colors cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Toast alert */}
        {toastMessage && (
          <div className="my-2 bg-amber-950/90 border border-amber-500 text-amber-200 px-3 py-2 rounded-xl text-xs font-bold flex items-center gap-2 animate-fadeIn">
            <Sparkles className="w-4 h-4 text-amber-400 shrink-0" />
            <span>{toastMessage}</span>
          </div>
        )}

        {/* Streak Broken Warning if flagged */}
        {activeStreak.streakBrokenNotice && activeStreak.currentStreak === 0 && (
          <div className="my-2 bg-rose-950/90 border border-rose-600/80 text-rose-200 p-3 rounded-2xl text-xs space-y-1 animate-fadeIn">
            <div className="flex items-center gap-1.5 font-bold text-rose-300">
              <AlertTriangle className="w-4 h-4 text-rose-400 shrink-0" />
              <span>Streak Reset Notice</span>
            </div>
            <p className="text-[11px] text-rose-300/90 leading-relaxed">
              You missed a day of practice, so your current streak reset to 0. Your past active days are still saved — solve 1 question today to start a new streak!
            </p>
          </div>
        )}

        {/* Flame Hero Counter */}
        <div className="text-center my-3 space-y-2">
          <div className="relative w-20 h-20 mx-auto flex items-center justify-center">
            {/* Outer flame glow */}
            <div
              className={`absolute inset-0 rounded-full blur-2xl animate-pulse ${
                activeStreak.currentStreak > 0 ? 'bg-orange-600/40' : 'bg-slate-700/30'
              }`}
            />

            <div
              className={`w-16 h-16 rounded-3xl flex items-center justify-center shadow-xl border relative transition-all ${
                activeStreak.currentStreak > 0
                  ? 'bg-gradient-to-tr from-amber-600 via-orange-600 to-rose-600 border-amber-400 text-white shadow-orange-900/50'
                  : 'bg-slate-800 border-slate-700 text-slate-500'
              }`}
            >
              <Flame
                className={`w-9 h-9 ${
                  activeStreak.currentStreak > 0
                    ? 'fill-amber-200 text-amber-100 animate-bounce'
                    : 'text-slate-500'
                }`}
              />
            </div>
          </div>

          <div>
            <div className="text-3xl font-black text-white font-mono tracking-tight flex items-center justify-center gap-1.5">
              <span>{activeStreak.currentStreak}</span>
              <span className="text-sm font-bold text-orange-400 uppercase tracking-widest font-sans">
                {activeStreak.currentStreak === 1 ? 'Day Streak' : 'Days Streak'}
              </span>
            </div>

            {/* Today's practice status indicator (single clean badge, no double border) */}
            <div className="mt-2 flex justify-center">
              {isSolvedToday ? (
                <div className="inline-flex items-center gap-1.5 text-emerald-300 bg-emerald-950/70 border border-emerald-500/50 px-3 py-1 rounded-full text-[11px] font-bold">
                  <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                  <span>Today's Practice Completed 🔥</span>
                </div>
              ) : (
                <div className="inline-flex items-center gap-1.5 text-amber-300 bg-amber-950/70 border border-amber-500/50 px-3 py-1 rounded-full text-[11px] font-bold">
                  <Clock className="w-3.5 h-3.5 text-amber-400 shrink-0" />
                  <span>Solve 1 question today to continue streak</span>
                </div>
              )}
            </div>

            <p className="text-[11px] text-slate-400 max-w-xs mx-auto mt-2 leading-relaxed">
              Solve at least 1 question daily in Live Duels, PYQ Drill, Top 100, or Daily Challenge. Missing a day resets your current streak to 0, while your past active days stay recorded.
            </p>
          </div>
        </div>

        {/* 7-Day Recent Calendar Tracker */}
        <div className="bg-[#12101e] border border-slate-800/90 rounded-2xl p-3 space-y-2">
          <div className="flex items-center justify-between text-xs text-slate-400 font-bold px-1">
            <span className="flex items-center gap-1.5">
              <Calendar className="w-3.5 h-3.5 text-orange-400" />
              <span>Last 7 Days</span>
              <span className="text-[10px] font-mono text-slate-500">({activeDaysInWindow}/7)</span>
            </span>
            <span className="text-[11px] text-orange-300">
              Longest: <strong className="text-white font-mono">{activeStreak.longestStreak}d</strong>
            </span>
          </div>

          <div className="grid grid-cols-7 gap-1 text-center">
            {last7Days.map((day) => (
              <div
                key={day.dateStr}
                title={
                  day.isToday
                    ? day.isActive
                      ? `${day.dayName} ${day.dayNum} • Today (Completed)`
                      : `${day.dayName} ${day.dayNum} • Today (Not yet solved)`
                    : day.isActive
                    ? `${day.dayName} ${day.dayNum} • Practiced`
                    : `${day.dayName} ${day.dayNum} • Missed`
                }
                className={`flex flex-col items-center py-2 px-1 rounded-xl border transition-all ${
                  day.isActive
                    ? day.isInCurrentStreak
                      ? 'bg-orange-950/80 border-orange-500/80 text-orange-200'
                      : 'bg-orange-950/45 border-orange-500/45 text-orange-200/90'
                    : 'bg-slate-900/60 border-slate-800/80 text-slate-500'
                } ${day.isToday ? 'ring-2 ring-amber-400' : ''}`}
              >
                <span className="text-[10px] uppercase font-bold text-slate-400">
                  {day.dayName}
                </span>

                <div className="my-1">
                  {day.isActive ? (
                    <Flame
                      className={`w-4 h-4 ${
                        day.isInCurrentStreak
                          ? 'text-orange-400 fill-orange-400'
                          : 'text-orange-400/85 fill-orange-500/75'
                      }`}
                    />
                  ) : (
                    <div className="w-4 h-4 rounded-full border border-slate-700 bg-slate-800" />
                  )}
                </div>

                <span className="text-[10px] font-mono font-bold">
                  {day.dayNum}
                </span>
              </div>
            ))}
          </div>
        </div>

        {/* Streak Milestones */}
        <div className="mt-3 space-y-1.5">
          <div className="text-xs font-bold text-slate-300 px-1 flex items-center justify-between">
            <span>Milestone Rewards</span>
            <span className="text-[10px] text-amber-400 font-mono">Bonus Rank Points</span>
          </div>

          <div className="grid grid-cols-2 gap-1.5">
            {milestones.map((m) => {
              const canClaim = m.unlocked && !m.claimed;
              return (
                <button
                  key={m.days}
                  type="button"
                  onClick={() => handleClaimMilestone(m.days, m.lp, m.title)}
                  disabled={!canClaim}
                  className={`p-2.5 rounded-xl border flex items-center justify-between text-left transition-all ${
                    m.claimed
                      ? 'bg-emerald-950/30 border-emerald-500/40 text-emerald-200 cursor-default'
                      : canClaim
                      ? 'bg-amber-950/50 hover:bg-amber-900/50 border-amber-400/70 text-amber-100 cursor-pointer active:scale-[0.98]'
                      : 'bg-slate-900/50 border-slate-800 text-slate-400 cursor-default'
                  }`}
                >
                  <div>
                    <div className="text-xs font-bold text-slate-200">{m.title}</div>
                    <div className="text-[10px] text-amber-400 font-mono font-bold">{m.reward}</div>
                  </div>
                  {m.claimed ? (
                    <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
                  ) : canClaim ? (
                    <span className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded-md bg-amber-500/20 border border-amber-400/50 text-[10px] font-extrabold text-amber-300 shrink-0">
                      <Gift className="w-3 h-3" />
                      Claim
                    </span>
                  ) : (
                    <span className="text-[10px] font-mono text-slate-500 shrink-0">{m.days}d</span>
                  )}
                </button>
              );
            })}
          </div>
        </div>

        {/* Daily Bonus Claim & Action button */}
        <div className="mt-4 space-y-2 pt-2 border-t border-slate-800">
          <button
            type="button"
            onClick={handleClaimDailyBonus}
            disabled={isBonusClaimed || !isSolvedToday}
            className={`w-full py-3 px-4 rounded-full font-black text-xs flex items-center justify-center gap-2 shadow-lg transition-all ${
              isBonusClaimed
                ? 'bg-emerald-950/80 border border-emerald-600/70 text-emerald-300 cursor-default shadow-emerald-950/30'
                : isSolvedToday
                ? 'bg-gradient-to-r from-orange-600 via-amber-600 to-orange-600 hover:from-orange-500 hover:to-amber-500 text-white shadow-orange-950 active:scale-98 cursor-pointer'
                : 'bg-slate-800 border border-slate-700 text-slate-400 cursor-not-allowed opacity-80'
            }`}
          >
            {isBonusClaimed ? (
              <>
                <CheckCircle2 className="w-4 h-4 text-emerald-400" />
                <span>Today's Daily Bonus Claimed (+25 LP)</span>
              </>
            ) : isSolvedToday ? (
              <>
                <Sparkles className="w-4 h-4 text-amber-300 animate-spin" />
                <span>Claim Today's Streak Bonus (+25 LP)</span>
              </>
            ) : (
              <>
                <Target className="w-4 h-4 text-slate-400" />
                <span>Solve 1 Question to Unlock Bonus (+25 LP)</span>
              </>
            )}
          </button>

          {isBonusClaimed && (
            <p className="text-[11px] text-center text-emerald-400/90 font-semibold flex items-center justify-center gap-1.5 py-0.5">
              <CheckCircle2 className="w-3 h-3 text-emerald-400" />
              <span>Claimed for today! Next bonus unlocks after midnight.</span>
            </p>
          )}

          {!isSolvedToday && onGoToPractice && (
            <button
              type="button"
              onClick={() => {
                soundManager.playTap();
                onClose();
                onGoToPractice();
              }}
              className="w-full py-2.5 bg-gradient-to-r from-indigo-600 to-purple-600 hover:from-indigo-500 hover:to-purple-500 text-white font-bold rounded-2xl text-xs flex items-center justify-center gap-1.5 transition-all shadow-md cursor-pointer"
            >
              <Zap className="w-3.5 h-3.5 text-amber-300" />
              <span>Practice Now to Build Streak</span>
            </button>
          )}
        </div>

      </div>
    </div>
  );
};
