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
          className="w-full max-w-md bg-white border border-[#E5E0D8] rounded-3xl p-5 shadow-2xl flex flex-col gap-5 relative max-h-[92vh] overflow-y-auto no-scrollbar text-[#111318]"
          onClick={(e) => e.stopPropagation()}
        >
          {/* Top Header Bar */}
          <header className="flex items-center justify-between gap-2">
            <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-[#FEF3C7] text-[#B45309] border border-[#E5E0D8] font-mono text-[11px] font-semibold tracking-wide">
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
              className="w-9 h-9 rounded-full bg-white hover:bg-[#FAF8F5] text-[#374151] hover:text-[#111318] flex items-center justify-center border border-[#E5E0D8] transition-colors cursor-pointer shrink-0"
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
            <div className="bg-[#FEF2F2] border border-[#FCA5A5] text-[#93000A] p-3.5 rounded-2xl text-xs space-y-1 animate-fadeIn">
              <div className="flex items-center gap-1.5 font-semibold text-[#B91C1C]">
                <AlertTriangle className="w-4 h-4 text-[#B91C1C] shrink-0" />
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
                  : 'bg-[#F3EFE9] border-[#E5E0D8] text-[#6B7280]'
              }`}
            >
              <Flame
                className={`w-8 h-8 ${
                  activeStreak.currentStreak > 0
                    ? 'fill-[#B45309] text-[#B45309]'
                    : 'text-[#6B7280]'
                }`}
              />
            </div>

            <div className="flex items-baseline justify-center gap-2">
              <span className="font-mono text-[32px] font-bold text-[#111318] tabular-nums leading-none">
                {activeStreak.currentStreak}
              </span>
              <h2 className="text-[15px] font-bold text-[#B45309] uppercase tracking-wide">
                {activeStreak.currentStreak === 1 ? 'Day Streak' : 'Days Streak'}
              </h2>
            </div>

            {isSolvedToday ? (
              <span className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-full bg-[#F0FDFA] text-[#0F766E] border border-[#0F766E] text-xs font-semibold">
                <CheckCircle2 className="w-4 h-4 text-[#0F766E] shrink-0" />
                <span>Today&apos;s Practice Completed</span>
                <Flame className="w-3.5 h-3.5 fill-[#B45309] text-[#B45309] shrink-0" />
              </span>
            ) : (
              <span className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-full bg-[#FEF3C7] text-[#B45309] border border-[#B45309]/50 text-xs font-semibold">
                <Clock className="w-4 h-4 text-[#B45309] shrink-0" />
                <span>Solve 1 question today to continue streak</span>
              </span>
            )}

            <p className="text-[13px] text-[#374151] leading-relaxed max-w-xs mx-auto">
              Solve at least 1 question daily in Live Duels, PYQ Drill, Top 100, or Daily Challenge. Missing a day resets your current streak to 0, while your past active days stay recorded.
            </p>
          </section>

          {/* Last 7 Days Calendar Strip */}
          <section
            aria-label="Last 7 days activity"
            className="bg-[#FAF8F5] border border-[#E5E0D8] rounded-2xl p-3.5 space-y-3"
          >
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-1.5">
                <Calendar className="w-4 h-4 text-[#B45309] shrink-0" />
                <span className="text-xs font-semibold text-[#111318] tabular-nums">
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
                      : 'border border-[#E5E0D8]'
                  }`}
                >
                  <span
                    className={`text-[10px] font-semibold uppercase ${
                      day.isToday ? 'text-[#B45309]' : 'text-[#374151]'
                    }`}
                  >
                    {day.dayName}
                  </span>

                  <div className="flex items-center justify-center h-4">
                    {day.isActive ? (
                      <Flame className="w-4 h-4 fill-[#B45309] text-[#B45309]" />
                    ) : (
                      <span
                        className="w-4 h-4 rounded-full bg-[#F3EFE9] border border-[#E5E0D8]"
                        aria-hidden="true"
                      />
                    )}
                  </div>

                  <span
                    className={`font-mono text-[11px] font-semibold tabular-nums ${
                      day.isActive ? 'text-[#111318]' : 'text-[#374151]'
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
              <h3 className="text-[16px] font-semibold text-[#111318]">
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
                        ? 'bg-[#F0FDFA] border-[#0F766E] cursor-default'
                        : canClaim
                        ? 'bg-[#FEF3C7] hover:bg-[#FDE68A]/70 border-[#B45309] cursor-pointer active:scale-[0.99]'
                        : 'bg-[#FAF8F5] border-[#E5E0D8] cursor-default'
                    }`}
                  >
                    <div className="flex flex-col gap-0.5 min-w-0">
                      <span
                        className={`text-xs font-semibold truncate ${
                          m.claimed ? 'text-[#003733]' : 'text-[#111318]'
                        }`}
                      >
                        {m.title}
                      </span>
                      <span className="font-mono text-[11px] font-semibold text-[#B45309] tabular-nums">
                        {m.reward}
                      </span>
                    </div>

                    {m.claimed ? (
                      <CheckCircle2 className="w-4.5 h-4.5 text-[#0F766E] shrink-0" />
                    ) : canClaim ? (
                      <span className="inline-flex items-center gap-0.5 px-2 py-0.5 rounded-md bg-[#C2410C] text-white text-[10px] font-semibold shrink-0">
                        <Gift className="w-3 h-3" />
                        Claim
                      </span>
                    ) : (
                      <span className="font-mono text-[11px] font-semibold text-[#374151] shrink-0 tabular-nums">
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
            className="pt-3 border-t border-[#E5E0D8] flex flex-col items-center gap-2"
          >
            <button
              type="button"
              onClick={handleClaimDailyBonus}
              disabled={isBonusClaimed || !isSolvedToday}
              className={`w-full py-3 px-4 rounded-xl font-semibold text-sm flex items-center justify-center gap-2 transition-all tabular-nums ${
                isBonusClaimed
                  ? 'bg-[#F0FDFA] border border-[#0F766E] text-[#0F766E] cursor-default'
                  : isSolvedToday
                  ? 'bg-[#C2410C] hover:bg-[#9A3412] active:scale-[0.99] text-white cursor-pointer'
                  : 'bg-[#F3EFE9] border border-[#E5E0D8] text-[#6B7280] cursor-not-allowed'
              }`}
            >
              {isBonusClaimed ? (
                <>
                  <CheckCircle2 className="w-4.5 h-4.5 text-[#0F766E] shrink-0" />
                  <span>Today&apos;s Daily Bonus Claimed (+25 LP)</span>
                </>
              ) : isSolvedToday ? (
                <>
                  <Sparkles className="w-4 h-4 text-[#FEF3C7] shrink-0" />
                  <span>Claim Today&apos;s Streak Bonus (+25 LP)</span>
                </>
              ) : (
                <>
                  <Target className="w-4 h-4 text-[#6B7280] shrink-0" />
                  <span>Solve 1 Question to Unlock Bonus (+25 LP)</span>
                </>
              )}
            </button>

            {isBonusClaimed && (
              <p className="text-[11px] text-center text-[#0F766E] font-semibold inline-flex items-center justify-center gap-1.5">
                <CheckCircle2 className="w-3.5 h-3.5 text-[#0F766E] shrink-0" />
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
                className="w-full py-3 px-4 bg-[#C2410C] hover:bg-[#9A3412] active:scale-[0.99] text-white font-semibold rounded-xl text-sm flex items-center justify-center gap-2 transition-all cursor-pointer"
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
    <div
      className="fixed inset-0 z-50 bg-[#0A0B0E]/85 backdrop-blur-md flex items-center justify-center p-3 sm:p-4 animate-fadeIn"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-label="Daily Streak Tracker"
    >
      <div
        className="w-full max-w-md bg-[#111318] border border-[#8A4423] rounded-2xl p-4 sm:p-5 shadow-2xl flex flex-col gap-4 relative max-h-[92vh] overflow-y-auto no-scrollbar text-white"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Top Header Bar */}
        <header className="flex items-center justify-between gap-2">
          <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-[#3A190A] text-[#FB923C] border border-[#8A4423]">
            <Flame className="w-3.5 h-3.5 fill-[#FB923C] text-[#FB923C] shrink-0" />
            <span className="font-daybreak-mono text-[11px] font-semibold tracking-wider">
              DAILY STREAK TRACKER
            </span>
          </span>

          <button
            type="button"
            onClick={() => {
              soundManager.playTap();
              onClose();
            }}
            aria-label="Close daily streak tracker"
            className="w-9 h-9 rounded-full bg-[#181B22] hover:bg-[#222630] text-[#D1D5DB] hover:text-white flex items-center justify-center border border-[#272B36] transition-colors cursor-pointer shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </header>

        {/* Toast Alert */}
        {toastMessage && (
          <div className="bg-[#3A190A] border border-[#8A4423] text-[#FB923C] px-3.5 py-2.5 rounded-xl text-xs font-semibold flex items-center gap-2 animate-fadeIn">
            <Sparkles className="w-4 h-4 text-[#FB923C] shrink-0" />
            <span>{toastMessage}</span>
          </div>
        )}

        {/* Streak Broken Notice */}
        {activeStreak.streakBrokenNotice && activeStreak.currentStreak === 0 && (
          <div className="bg-[#331517] border border-[#DC2626]/70 text-[#FCA5A5] p-3.5 rounded-xl text-xs space-y-1 animate-fadeIn">
            <div className="flex items-center gap-1.5 font-semibold text-[#F87171]">
              <AlertTriangle className="w-4 h-4 text-[#F87171] shrink-0" />
              <span>Streak Reset Notice</span>
            </div>
            <p className="text-[12px] text-[#FCA5A5]/90 leading-relaxed">
              You missed a day of practice, so your current streak reset to 0. Your past active days are still saved — solve 1 question today to start a new streak!
            </p>
          </div>
        )}

        {/* Hero Streak Count & Status */}
        <section className="flex flex-col items-center text-center gap-3">
          <div
            className={`w-16 h-16 rounded-xl flex items-center justify-center border transition-colors ${
              activeStreak.currentStreak > 0
                ? 'bg-[#C2410C] border-[#FB923C] text-white'
                : 'bg-[#181B22] border-[#272B36] text-[#9CA3AF]'
            }`}
          >
            <Flame
              className={`w-7 h-7 ${
                activeStreak.currentStreak > 0
                  ? 'fill-white text-white'
                  : 'text-[#9CA3AF]'
              }`}
            />
          </div>

          <div className="flex items-baseline justify-center gap-2">
            <span className="font-daybreak-mono text-[28px] font-bold text-white tabular-nums leading-none">
              {activeStreak.currentStreak}
            </span>
            <h2 className="text-base font-semibold text-[#FB923C] uppercase tracking-wide">
              {activeStreak.currentStreak === 1 ? 'Day Streak' : 'Days Streak'}
            </h2>
          </div>

          {isSolvedToday ? (
            <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-[#0D2C28] text-[#2DD4BF] border border-[#14B8A6] text-xs font-semibold">
              <CheckCircle2 className="w-3.5 h-3.5 text-[#2DD4BF] shrink-0" />
              <span>Today&apos;s Practice Completed</span>
              <Flame className="w-3.5 h-3.5 fill-[#FB923C] text-[#FB923C] shrink-0" />
            </span>
          ) : (
            <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-[#3A190A] text-[#FB923C] border border-[#8A4423] text-xs font-semibold">
              <Clock className="w-3.5 h-3.5 text-[#FB923C] shrink-0" />
              <span>Solve 1 question today to continue streak</span>
            </span>
          )}

          <p className="text-[13px] sm:text-sm text-[#D1D5DB] leading-relaxed text-pretty max-w-sm mx-auto">
            Solve at least 1 question daily in Live Duels, PYQ Drill, Top 100, or Daily Challenge. Missing a day resets your current streak to 0, while your past active days stay recorded.
          </p>
        </section>

        {/* Last 7 Days Calendar Strip */}
        <section
          aria-label="Last 7 days activity"
          className="bg-[#181B22] border border-[#272B36] rounded-xl p-3 flex flex-col gap-3"
        >
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-1.5">
              <Calendar className="w-3.5 h-3.5 text-[#FB923C] shrink-0" />
              <span className="text-xs font-semibold text-white tabular-nums">
                Last 7 Days ({activeDaysInWindow}/7)
              </span>
            </div>
            <span className="font-daybreak-mono text-[11px] font-semibold text-[#FB923C] tabular-nums">
              Longest: {activeStreak.longestStreak}d
            </span>
          </div>

          <div className="grid grid-cols-7 gap-1">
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
                className={`rounded-lg py-2 flex flex-col items-center justify-between gap-1 transition-colors ${
                  day.isActive
                    ? 'bg-[#3A190A]'
                    : 'bg-[#111318]'
                } ${
                  day.isToday
                    ? 'border-2 border-[#FB923C]'
                    : day.isActive
                    ? 'border border-[#8A4423]'
                    : 'border border-[#272B36]'
                }`}
              >
                <span
                  className={`text-[11px] font-semibold uppercase ${
                    day.isToday
                      ? 'text-[#FB923C]'
                      : day.isActive
                      ? 'text-[#D1D5DB]'
                      : 'text-[#9CA3AF]'
                  }`}
                >
                  {day.dayName}
                </span>

                <div className="flex items-center justify-center h-4">
                  {day.isActive ? (
                    <Flame className="w-4 h-4 fill-[#FB923C] text-[#FB923C]" />
                  ) : (
                    <span
                      className="w-4 h-4 rounded-full bg-[#181B22] border border-[#3E4454]"
                      aria-hidden="true"
                    />
                  )}
                </div>

                <span
                  className={`font-daybreak-mono text-[11px] font-semibold tabular-nums ${
                    day.isActive ? 'text-white' : 'text-[#9CA3AF]'
                  }`}
                >
                  {day.dayNum}
                </span>
              </div>
            ))}
          </div>
        </section>

        {/* Milestone Rewards */}
        <section aria-label="Milestone rewards" className="flex flex-col gap-2">
          <div className="flex items-center justify-between gap-2">
            <h3 className="text-base font-semibold text-white">
              Milestone Rewards
            </h3>
            <span className="text-[11px] font-semibold text-[#FB923C]">
              Bonus Rank Points
            </span>
          </div>

          <div className="grid grid-cols-2 gap-2 items-stretch">
            {milestones.map((m) => {
              const canClaim = m.unlocked && !m.claimed;
              return (
                <button
                  key={m.days}
                  type="button"
                  onClick={() => handleClaimMilestone(m.days, m.lp, m.title)}
                  disabled={!canClaim}
                  className={`h-full rounded-xl p-3 border flex items-center justify-between gap-1.5 text-left transition-colors ${
                    m.claimed
                      ? 'bg-[#0D2C28] border-[#14B8A6] cursor-default'
                      : canClaim
                      ? 'bg-[#3A190A] hover:bg-[#4A200D] border-[#FB923C] cursor-pointer active:scale-[0.99]'
                      : 'bg-[#181B22] border-[#272B36] cursor-default'
                  }`}
                >
                  <div className="flex flex-col gap-1 min-w-0">
                    <span className="text-xs font-semibold text-white truncate">
                      {m.title}
                    </span>
                    <span className="font-daybreak-mono text-[11px] font-semibold text-[#FB923C] tabular-nums">
                      {m.reward}
                    </span>
                  </div>

                  {m.claimed ? (
                    <CheckCircle2 className="w-4 h-4 text-[#2DD4BF] shrink-0" />
                  ) : canClaim ? (
                    <span className="inline-flex items-center gap-0.5 px-2 py-0.5 rounded-md bg-[#C2410C] text-white text-[10px] font-semibold shrink-0">
                      <Gift className="w-3 h-3" />
                      Claim
                    </span>
                  ) : (
                    <span className="font-daybreak-mono text-[11px] font-semibold text-[#9CA3AF] shrink-0 tabular-nums">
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
          className="pt-3 border-t border-[#272B36] flex flex-col items-center gap-2"
        >
          <button
            type="button"
            onClick={handleClaimDailyBonus}
            disabled={isBonusClaimed || !isSolvedToday}
            className={`w-full py-3 px-4 rounded-xl font-semibold text-sm flex items-center justify-center gap-2 transition-all tabular-nums ${
              isBonusClaimed
                ? 'bg-[#0D2C28] border border-[#14B8A6] text-[#2DD4BF] cursor-default'
                : isSolvedToday
                ? 'bg-[#C2410C] hover:bg-[#D94E14] active:scale-[0.99] text-white border border-transparent cursor-pointer'
                : 'bg-[#181B22] border border-[#272B36] text-[#9CA3AF] cursor-not-allowed'
            }`}
          >
            {isBonusClaimed ? (
              <>
                <CheckCircle2 className="w-4 h-4 text-[#2DD4BF] shrink-0" />
                <span>Today&apos;s Daily Bonus Claimed (+25 LP)</span>
              </>
            ) : isSolvedToday ? (
              <>
                <Sparkles className="w-4 h-4 text-[#FDE68A] shrink-0" />
                <span>Claim Today&apos;s Streak Bonus (+25 LP)</span>
              </>
            ) : (
              <>
                <Target className="w-4 h-4 text-[#9CA3AF] shrink-0" />
                <span>Solve 1 Question to Unlock Bonus (+25 LP)</span>
              </>
            )}
          </button>

          {isBonusClaimed && (
            <p className="text-[11px] text-center text-[#2DD4BF] font-semibold inline-flex items-center justify-center gap-1">
              <CheckCircle2 className="w-3.5 h-3.5 text-[#2DD4BF] shrink-0" />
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
              className="w-full py-3 px-4 bg-[#C2410C] hover:bg-[#D94E14] active:scale-[0.99] text-white font-semibold rounded-xl text-sm flex items-center justify-center gap-2 transition-all cursor-pointer"
            >
              <Zap className="w-4 h-4 text-[#FDE68A] shrink-0" />
              <span>Practice Now to Build Streak</span>
            </button>
          )}
        </section>
      </div>
    </div>
  );
};
