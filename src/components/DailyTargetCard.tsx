import React, { useState, useEffect, useRef, useMemo } from 'react';
import {
  Target,
  CheckCircle2,
  Settings2,
  ArrowRight,
  Gift,
  X,
  Sliders,
  Zap,
  Sparkles,
} from 'lucide-react';
import {
  getDailyTargetState,
  saveDailyTargetConfig,
  claimDailyTargetReward,
  getTimeUntilMidnight,
  getDailyTargetTodayDateString,
  computeDailyTargetRewardLP,
  MIN_DAILY_TARGET,
  MAX_DAILY_TARGET,
  DailyTargetState,
  DailyTargetUpdatedEventDetail,
} from '../utils/dailyTargetManager';
import {
  JOURNEY_PATH_D,
  JOURNEY_TOTAL_LENGTH,
  computeMilestoneProgress,
} from '../utils/dailyMilestoneUtils';
import { soundManager } from '../utils/audio';
import { useTheme } from '../contexts/ThemeContext';

interface DailyTargetCardProps {
  userId?: string | null;
  onStartMatchmaking?: (mode: '1v1_ranked' | 'quick_duel' | 'daily_challenge') => void;
  onNavigateTab?: (tab: 'arena' | 'practice' | 'leaderboard' | 'mistakes' | 'ai_coach') => void;
  onRewardLP: (lpDelta: number, reason: string) => void;
}

function formatCompactCountdown(): string {
  const { hours, minutes, seconds } = getTimeUntilMidnight();
  if (hours > 0) {
    return `${hours}h ${String(minutes).padStart(2, '0')}m`;
  }
  return `${minutes}m ${String(seconds).padStart(2, '0')}s`;
}

export const DailyTargetCard: React.FC<DailyTargetCardProps> = ({
  userId,
  onStartMatchmaking,
  onNavigateTab,
  onRewardLP,
}) => {
  const { isDark } = useTheme();
  const [state, setState] = useState<DailyTargetState>(() => getDailyTargetState(userId));
  const [timeLeft, setTimeLeft] = useState<string>(() => formatCompactCountdown());
  const [showSettings, setShowSettings] = useState<boolean>(false);
  const [customTargetInput, setCustomTargetInput] = useState<number>(() => state.targetQuestions);
  const [claimToast, setClaimToast] = useState<{ message: string; lp: number } | null>(null);
  const [showCelebrationBurst, setShowCelebrationBurst] = useState<boolean>(false);

  // Guard against double-claiming on rapid taps or re-renders
  const isClaimingRef = useRef<boolean>(false);
  // Track previous completion status to fire one-shot celebration animation only on transition
  const prevCompletedRef = useRef<boolean>(state.questionsSolvedToday >= state.targetQuestions);
  const celebratedDateRef = useRef<string | null>(null);
  // Track which milestone values were previously reached for crisp checkmark entrance animation
  const prevSolvedRef = useRef<number>(state.questionsSolvedToday);

  // Refresh immediately when active userId switches (guest -> signed-in UID or account switch)
  useEffect(() => {
    const fresh = getDailyTargetState(userId);
    setState(fresh);
    setCustomTargetInput(fresh.targetQuestions);
    prevCompletedRef.current = fresh.questionsSolvedToday >= fresh.targetQuestions;
    prevSolvedRef.current = fresh.questionsSolvedToday;
  }, [userId]);

  // Sync state on external updates (question solved, auth switch, cloud hydration)
  useEffect(() => {
    const handleUpdate = (e: Event) => {
      const customEvent = e as CustomEvent<DailyTargetUpdatedEventDetail>;
      const detail = customEvent.detail;
      if (detail && typeof detail.questionsSolvedToday === 'number') {
        if (detail.__uid && userId && detail.__uid !== userId && detail.__uid !== 'guest') {
          return;
        }
        setState(detail);
        setCustomTargetInput(detail.targetQuestions);
      } else {
        const fresh = getDailyTargetState(userId);
        setState(fresh);
        setCustomTargetInput(fresh.targetQuestions);
      }
    };

    window.addEventListener('daily-target-updated', handleUpdate);
    return () => window.removeEventListener('daily-target-updated', handleUpdate);
  }, [userId]);

  // Countdown timer to midnight & active midnight reset detector
  useEffect(() => {
    const interval = setInterval(() => {
      setTimeLeft(formatCompactCountdown());

      if (getDailyTargetTodayDateString() !== state.date) {
        const fresh = getDailyTargetState(userId);
        isClaimingRef.current = false;
        celebratedDateRef.current = null;
        setState(fresh);
        setCustomTargetInput(fresh.targetQuestions);
      }
    }, 1000);
    return () => clearInterval(interval);
  }, [state.date, userId]);

  const snapshot = useMemo(
    () => computeMilestoneProgress(state.questionsSolvedToday, state.targetQuestions),
    [state.questionsSolvedToday, state.targetQuestions]
  );

  const { solved, target, isCompleted, percentage, pathRatio, milestones, indicatorPoint, showBetweenIndicator } =
    snapshot;
  const isClaimed = state.isRewardClaimed;
  const potentialRewardLP = computeDailyTargetRewardLP(target);
  const clampedPathRatio = Math.max(0, Math.min(1, pathRatio));
  const strokeDashoffset = JOURNEY_TOTAL_LENGTH * (1 - clampedPathRatio);
  const prefersReducedMotion = useMemo(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
      return false;
    }
    return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  }, []);

  // Trigger a one-shot tasteful golden celebration when crossing into completed state
  useEffect(() => {
    if (isCompleted && !prevCompletedRef.current && celebratedDateRef.current !== state.date) {
      celebratedDateRef.current = state.date;
      setShowCelebrationBurst(true);
      const timer = setTimeout(() => setShowCelebrationBurst(false), 1100);
      prevCompletedRef.current = true;
      prevSolvedRef.current = solved;
      return () => clearTimeout(timer);
    }
    prevCompletedRef.current = isCompleted;
    prevSolvedRef.current = solved;
  }, [isCompleted, solved, state.date]);

  const handleClaim = () => {
    if (isClaimingRef.current || isClaimed || !isCompleted) return;
    isClaimingRef.current = true;
    soundManager.playTap();
    try {
      const result = claimDailyTargetReward(userId);
      if (result.success) {
        soundManager.playVictory();
        setState(result.state);
        setShowCelebrationBurst(true);
        setTimeout(() => setShowCelebrationBurst(false), 1100);
        onRewardLP(result.rewardLP, `Daily Target of ${target} Questions Completed`);
        setClaimToast({
          message: `Daily Target Completed! +${result.rewardLP} LP added`,
          lp: result.rewardLP,
        });
        setTimeout(() => setClaimToast(null), 3200);
      }
    } finally {
      isClaimingRef.current = false;
    }
  };

  const handleSaveSettings = (newVal?: number) => {
    soundManager.playTap();
    const valToSave = newVal !== undefined ? newVal : customTargetInput;
    const clamped = Math.max(MIN_DAILY_TARGET, Math.min(MAX_DAILY_TARGET, Math.round(valToSave)));
    saveDailyTargetConfig({ targetQuestions: clamped }, userId);
    setCustomTargetInput(clamped);
    setShowSettings(false);
  };

  const handleQuickAction = () => {
    soundManager.playTap();
    if (onNavigateTab) {
      onNavigateTab('practice');
    } else if (onStartMatchmaking) {
      onStartMatchmaking('1v1_ranked');
    }
  };

  const finalMilestone = milestones[milestones.length - 1];

  return (
    <div
      id="daily-target-journey-card"
      className={`relative overflow-hidden rounded-2xl p-4 sm:p-5 shadow-[0_1px_3px_rgba(15,23,42,0.04)] dark:shadow-none space-y-3 transition-colors border ${
        isCompleted
          ? 'bg-white border-[#FDE68A] dark:bg-[#12151C] dark:border-[#854D0E]/70'
          : 'bg-white border-[#E2E8F0] hover:border-[#CBD5E1] dark:bg-[#12151C] dark:border-[#1F2430] dark:hover:border-[#2B3242]'
      }`}
    >
      {/* Subtle ambient depth (Dark Mode only) */}
      <div
        aria-hidden="true"
        className="hidden dark:block pointer-events-none absolute -top-12 -left-12 h-28 w-28 rounded-full bg-[#14B8A6]/6 blur-2xl"
      />
      <div
        aria-hidden="true"
        className={`hidden dark:block pointer-events-none absolute -top-10 -right-10 h-28 w-28 rounded-full blur-2xl transition-opacity duration-500 ${
          isCompleted ? 'bg-[#F59E0B]/14 opacity-100' : 'bg-[#F59E0B]/6 opacity-75'
        }`}
      />

      {/* Floating Claim Confirmation Toast */}
      {claimToast && (
        <div
          role="status"
          aria-live="polite"
          className="fixed top-14 left-1/2 -translate-x-1/2 z-50 bg-[#006A63] text-white border-[#005751] dark:bg-[#0E7C71] dark:text-white font-bold px-4 py-2 rounded-full shadow-xl text-xs flex items-center gap-2 border dark:border-[#2DD4BF]/50 animate-fadeIn"
        >
          <Sparkles className="w-3.5 h-3.5 fill-white shrink-0" />
          <span>{claimToast.message}</span>
        </div>
      )}

      {/* 1. Compact Header Row: Target Icon + Heading + Reset Countdown | Customization Button */}
      <div className="flex items-center justify-between gap-2 relative z-10">
        <div className="flex items-center gap-2.5 min-w-0">
          <div
            className={`w-8 h-8 rounded-xl flex items-center justify-center shrink-0 border transition-colors ${
              isCompleted
                ? 'bg-[#FEF3C7] border-[#FDE68A] text-[#B45309] dark:bg-[#261D0B] dark:border-[#854D0E]/60 dark:text-[#FBBF24]'
                : 'bg-[#E6F7F5] border-[#CCF0EC] text-[#006A63] dark:bg-[#0B2524] dark:border-[#0F766E]/60 dark:text-[#2DD4BF]'
            }`}
          >
            <Target className="w-4 h-4" />
          </div>
          <div className="min-w-0">
            <h3 className="text-xs sm:text-[13px] font-bold uppercase tracking-wider text-[#0F172A] dark:text-[#F8FAFC] leading-tight truncate">
              Daily Target
            </h3>
            <p className="text-[11px] text-[#64748B] dark:text-[#94A3B8] font-medium tabular-nums leading-tight mt-0.5 truncate">
              Resets in {timeLeft}
            </p>
          </div>
        </div>

        <button
          type="button"
          onClick={() => {
            soundManager.playTap();
            setShowSettings((prev) => !prev);
          }}
          className={`px-3 py-1.5 rounded-full text-xs font-semibold flex items-center gap-1.5 transition-all shrink-0 active:scale-95 cursor-pointer whitespace-nowrap border ${
            showSettings
              ? 'bg-[#9B2F00] text-white border-[#9B2F00] dark:bg-[#C8430D] dark:text-white dark:border-[#C8430D]'
              : 'bg-[#F1F5F9] hover:bg-[#E2E8F0] text-[#0F172A] border-[#E2E8F0] dark:bg-[#171B24] dark:hover:bg-[#1E2430] dark:text-[#E2E8F0] dark:border-[#262C3A]'
          }`}
          title="Customize Daily Target (20 to 500 questions)"
          aria-expanded={showSettings}
        >
          <Sliders className="w-3.5 h-3.5 shrink-0" />
          <span className="font-daybreak-mono tabular-nums">{target} Qs</span>
        </button>
      </div>

      {/* Collapsible Target Customization Drawer (preserves exact existing controls & limits) */}
      {showSettings && (
        <div className="bg-[#F8FAFC] dark:bg-[#171B24] border border-[#E2E8F0] dark:border-[#262C3A] rounded-xl p-3 space-y-2.5 animate-fadeIn relative z-20 shadow-md dark:shadow-lg">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-bold text-[#0F172A] dark:text-[#F8FAFC] flex items-center gap-1.5">
              <Settings2 className="w-3.5 h-3.5 text-[#9B2F00] dark:text-[#FB923C]" />
              Customize Daily Target
            </span>
            <button
              type="button"
              onClick={() => setShowSettings(false)}
              className="text-[#64748B] hover:text-[#0F172A] dark:text-[#94A3B8] dark:hover:text-[#F8FAFC] p-1 rounded-lg cursor-pointer"
              aria-label="Close target settings"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>

          {/* Quick Preset Buttons */}
          <div className="flex items-center gap-1.5 overflow-x-auto pb-1 no-scrollbar text-xs">
            {[20, 30, 50, 100, 200, 300, 500].map((val) => (
              <button
                type="button"
                key={val}
                onClick={() => {
                  setCustomTargetInput(val);
                  handleSaveSettings(val);
                }}
                className={`px-2.5 py-1 rounded-lg border text-xs font-bold transition-all shrink-0 active:scale-95 cursor-pointer whitespace-nowrap tabular-nums ${
                  target === val
                    ? 'bg-[#9B2F00] text-white border-[#9B2F00] dark:bg-[#C8430D] dark:text-white dark:border-[#C8430D]'
                    : 'bg-white hover:bg-[#F1F5F9] text-[#475569] border-[#E2E8F0] dark:bg-[#12151C] dark:hover:bg-[#1E2430] dark:text-[#CBD5E1] dark:border-[#262C3A]'
                }`}
              >
                {val === 30 ? '30 (Default)' : val}
              </button>
            ))}
          </div>

          {/* Range Slider & Numeric Input */}
          <div className="flex items-center gap-2.5 pt-0.5">
            <input
              type="range"
              min={MIN_DAILY_TARGET}
              max={MAX_DAILY_TARGET}
              step={5}
              value={customTargetInput}
              onChange={(e) => setCustomTargetInput(Number(e.target.value))}
              className="flex-1 accent-[#9B2F00] dark:accent-[#C8430D] h-2 bg-[#E2E8F0] dark:bg-[#1E2430] rounded-lg cursor-pointer"
              aria-label="Daily question target slider"
            />
            <div className="flex items-center gap-1.5 shrink-0">
              <input
                type="number"
                min={MIN_DAILY_TARGET}
                max={MAX_DAILY_TARGET}
                value={customTargetInput}
                onChange={(e) => setCustomTargetInput(Number(e.target.value))}
                className="w-16 bg-white dark:bg-[#12151C] border border-[#CBD5E1] dark:border-[#262C3A] text-[#0F172A] dark:text-[#F8FAFC] font-bold text-xs p-1.5 rounded-lg text-center font-daybreak-mono tabular-nums"
                aria-label="Custom daily question target"
              />
              <button
                type="button"
                onClick={() => handleSaveSettings()}
                className="bg-[#9B2F00] hover:bg-[#832700] text-white dark:bg-[#C8430D] dark:hover:bg-[#D94E14] dark:text-white active:scale-95 font-bold text-xs px-3 py-1.5 rounded-lg transition-all cursor-pointer"
              >
                Save
              </button>
            </div>
          </div>
        </div>
      )}

      {/* 2. Compact Progress Summary Row: "2 / 30 questions" | "+65 LP reward" / percentage */}
      <div className="flex items-baseline justify-between gap-2 relative z-10 px-0.5">
        <div className="flex items-baseline gap-1.5 min-w-0">
          <span
            className={`text-2xl sm:text-[26px] font-bold font-daybreak-mono tabular-nums tracking-tight leading-none ${
              isCompleted ? 'text-[#B45309] dark:text-[#FBBF24]' : 'text-[#0F172A] dark:text-[#F8FAFC]'
            }`}
          >
            {solved}
          </span>
          <span className="text-xs sm:text-[13px] font-medium text-[#475569] dark:text-[#94A3B8] tabular-nums truncate">
            / {target} questions
          </span>
        </div>

        <span
          className={`text-xs sm:text-sm font-bold font-daybreak-mono tabular-nums shrink-0 ${
            isCompleted ? 'text-[#006A63] dark:text-[#2DD4BF]' : 'text-[#B45309] dark:text-[#FBBF24]'
          }`}
        >
          {percentage}%
        </span>
      </div>

      {/* 3. Responsive Curved Milestone Journey SVG */}
      <div className="relative z-10 w-full">
        <svg
          viewBox="0 0 400 126"
          preserveAspectRatio="xMidYMid meet"
          className="block w-full h-auto max-h-[124px] sm:max-h-[132px] overflow-visible select-none"
          role="img"
          aria-label={`Daily milestone journey: ${solved} of ${target} questions completed (${percentage}%)`}
        >
          <defs>
            <linearGradient id="journeyCompletedGrad" x1="0%" y1="0%" x2="100%" y2="0%">
              <stop offset="0%" stopColor={isDark ? '#0E7C71' : '#006A63'} />
              <stop offset="60%" stopColor={isDark ? '#14B8A6' : '#0D9488'} />
              <stop
                offset="100%"
                stopColor={isDark ? (isCompleted ? '#FBBF24' : '#2DD4BF') : (isCompleted ? '#B45309' : '#006A63')}
              />
            </linearGradient>

            <linearGradient id="journeyTrophyRingGrad" x1="0%" y1="0%" x2="100%" y2="100%">
              <stop offset="0%" stopColor={isDark ? '#FDE68A' : '#FDE68A'} />
              <stop offset="50%" stopColor={isDark ? '#F59E0B' : '#D97706'} />
              <stop offset="100%" stopColor={isDark ? '#D97706' : '#B45309'} />
            </linearGradient>

            <filter id="journeySoftGlow" x="-30%" y="-30%" width="160%" height="160%">
              <feGaussianBlur stdDeviation="2.8" result="blur" />
              <feComposite in="SourceGraphic" in2="blur" operator="over" />
            </filter>

            <filter id="journeyGoldGlow" x="-40%" y="-40%" width="180%" height="180%">
              <feGaussianBlur stdDeviation="3.4" result="blur" />
              <feComposite in="SourceGraphic" in2="blur" operator="over" />
            </filter>
          </defs>

          {/* Remaining Path Track */}
          <path
            d={JOURNEY_PATH_D}
            fill="none"
            stroke={isDark ? '#1E2430' : '#E2E8F0'}
            strokeWidth="8.5"
            strokeLinecap="round"
          />

          {/* Completed Path Fill */}
          <path
            d={JOURNEY_PATH_D}
            fill="none"
            stroke="url(#journeyCompletedGrad)"
            strokeWidth="8.5"
            strokeLinecap="round"
            strokeDasharray={JOURNEY_TOTAL_LENGTH}
            strokeDashoffset={strokeDashoffset}
            filter={isDark && pathRatio > 0 ? 'url(#journeySoftGlow)' : undefined}
            className="journey-path-transition transition-[stroke-dashoffset] duration-700 ease-out"
          />

          {/* Reward LP Callout positioned cleanly above the final golden trophy */}
          {finalMilestone && (
            <text
              x={finalMilestone.x}
              y={Math.max(18, finalMilestone.y - 29)}
              textAnchor="middle"
              fill={isDark ? (isCompleted ? '#FDE047' : '#FBBF24') : '#B45309'}
              fontSize="13.5"
              fontWeight="800"
              style={{ fontVariantNumeric: 'tabular-nums' }}
            >
              +{potentialRewardLP} LP
            </text>
          )}

          {/* Moving Current Progress Indicator when between milestones */}
          {showBetweenIndicator && (
            <g transform={`translate(${indicatorPoint.x}, ${indicatorPoint.y})`}>
              <circle
                cx="0"
                cy="0"
                r="10.5"
                fill={isDark ? '#2DD4BF' : '#006A63'}
                opacity={isDark ? '0.24' : '0.18'}
              >
                {!prefersReducedMotion && (
                  <>
                    <animate
                      attributeName="r"
                      values="9.5;14.5;9.5"
                      dur="2.4s"
                      repeatCount="indefinite"
                    />
                    <animate
                      attributeName="opacity"
                      values="0.42;0.1;0.42"
                      dur="2.4s"
                      repeatCount="indefinite"
                    />
                  </>
                )}
              </circle>
              <circle
                cx="0"
                cy="0"
                r="6"
                fill={isDark ? '#0E7C71' : '#006A63'}
                stroke={isDark ? '#99F6E4' : '#CCF0EC'}
                strokeWidth="2"
                filter={isDark ? 'url(#journeySoftGlow)' : undefined}
              />
              <circle cx="0" cy="0" r="2.2" fill="#ffffff" />
            </g>
          )}

          {/* Dynamic Milestone Checkpoints */}
          {milestones.map((m) => {
            const justReached = m.reached && (m.isStart ? prevSolvedRef.current === 0 : prevSolvedRef.current < m.value);

            if (m.isFinal) {
              return (
                <g key={`milestone-${m.value}`} data-milestone="final">
                  {/* Unified Final Trophy Group */}
                  <g transform={`translate(${m.x}, ${m.y})`}>
                    {/* Golden ambient glow halo centered at (0, 0) */}
                    {isCompleted && (
                      <circle
                        cx="0"
                        cy="0"
                        r="23"
                        fill="#f59e0b"
                        opacity={isDark ? '0.14' : '0.16'}
                      />
                    )}

                    {/* One-shot golden celebration burst */}
                    {isCompleted && showCelebrationBurst && !prefersReducedMotion && (
                      <circle
                        cx="0"
                        cy="0"
                        r="18"
                        fill="none"
                        stroke={isDark ? '#fde047' : '#D97706'}
                        strokeWidth="2"
                        strokeDasharray="4 6"
                        opacity="0"
                      >
                        <animate
                          attributeName="r"
                          values="16;26;35"
                          keyTimes="0;0.35;1"
                          dur="0.9s"
                          fill="freeze"
                        />
                        <animate
                          attributeName="opacity"
                          values="0;0.9;0"
                          keyTimes="0;0.35;1"
                          dur="0.9s"
                          fill="freeze"
                        />
                      </circle>
                    )}

                    {/* Trophy medallion + glyph + completion checkmark */}
                    <g>
                      {isCompleted && showCelebrationBurst && !prefersReducedMotion && (
                        <animateTransform
                          attributeName="transform"
                          type="scale"
                          values="0.9;1.08;1"
                          keyTimes="0;0.5;1"
                          dur="0.65s"
                          fill="remove"
                        />
                      )}

                      <circle
                        cx="0"
                        cy="0"
                        r="17.5"
                        fill={isDark ? (isCompleted ? '#451a03' : '#141923') : (isCompleted ? '#FEF3C7' : '#FFFFFF')}
                        stroke={isCompleted ? 'url(#journeyTrophyRingGrad)' : (isDark ? '#d97706' : '#D97706')}
                        strokeWidth={isCompleted ? '2.8' : '2.2'}
                        filter={isDark && isCompleted ? 'url(#journeyGoldGlow)' : undefined}
                      />

                      {/* Crisp Vector Trophy Glyph centered at (0, 0) */}
                      <g
                        fill="none"
                        stroke={isDark ? (isCompleted ? '#fde047' : '#f59e0b') : '#B45309'}
                        strokeWidth="1.9"
                        strokeLinecap="round"
                        strokeLinejoin="round"
                        transform="translate(-9.12, -9.12) scale(0.76)"
                      >
                        <path d="M6 9H4.5a2.5 2.5 0 0 1 0-5H6" />
                        <path d="M18 9h1.5a2.5 2.5 0 0 0 0-5H18" />
                        <path d="M4 22h16" />
                        <path d="M10 14.66V17c0 .55-.47.98-.97 1.21C7.85 18.75 7 20.24 7 22" />
                        <path d="M14 14.66V17c0 .55.47.98.97 1.21C16.15 18.75 17 20.24 17 22" />
                        <path
                          d="M18 2H6v7a6 6 0 0 0 12 0V2Z"
                          fill={isCompleted ? (isDark ? 'rgba(253, 224, 71, 0.22)' : 'rgba(180, 83, 9, 0.16)') : 'none'}
                        />
                      </g>

                      {/* Completion checkmark badge */}
                      {isCompleted && (
                        <g transform="translate(12, 12)">
                          <g>
                            {showCelebrationBurst && !prefersReducedMotion && (
                              <animateTransform
                                attributeName="transform"
                                type="scale"
                                values="0.72;1.12;1"
                                keyTimes="0;0.65;1"
                                dur="0.38s"
                                fill="remove"
                              />
                            )}
                            <circle
                              cx="0"
                              cy="0"
                              r="6.5"
                              fill={isDark ? '#10b981' : '#006A63'}
                              stroke={isDark ? '#0b1524' : '#FFFFFF'}
                              strokeWidth="1.8"
                            />
                            <path
                              d="M -2.6 0.2 L -0.7 2.2 L 2.8 -1.8"
                              fill="none"
                              stroke="#ffffff"
                              strokeWidth="1.8"
                              strokeLinecap="round"
                              strokeLinejoin="round"
                            />
                          </g>
                        </g>
                      )}
                    </g>
                  </g>

                  <text
                    x={m.x}
                    y={m.labelY}
                    textAnchor="middle"
                    fill={isDark ? (isCompleted ? '#fde68a' : '#94a3b8') : (isCompleted ? '#B45309' : '#475569')}
                    fontSize="11.5"
                    fontWeight="700"
                    style={{ fontVariantNumeric: 'tabular-nums' }}
                  >
                    {m.label}
                  </text>
                </g>
              );
            }

            // Standard Start / Intermediate Milestone Checkpoint
            return (
              <g key={`milestone-${m.value}`}>
                {/* Active outer glow halo when current checkpoint */}
                {m.isCurrentCheckpoint && (
                  <g transform={`translate(${m.x}, ${m.y})`}>
                    <circle
                      cx="0"
                      cy="0"
                      r="19"
                      fill={isDark ? '#2DD4BF' : '#006A63'}
                      opacity={isDark ? '0.16' : '0.14'}
                    >
                      {!prefersReducedMotion && (
                        <>
                          <animate
                            attributeName="r"
                            values="16;23;16"
                            dur="2.4s"
                            repeatCount="indefinite"
                          />
                          <animate
                            attributeName="opacity"
                            values="0.34;0.08;0.34"
                            dur="2.4s"
                            repeatCount="indefinite"
                          />
                        </>
                      )}
                    </circle>
                    <circle
                      cx="0"
                      cy="0"
                      r="15.5"
                      fill="none"
                      stroke={isDark ? '#5EEAD4' : '#006A63'}
                      strokeWidth="1.2"
                      opacity="0.38"
                    />
                  </g>
                )}

                {m.reached ? (
                  /* Completed Checkpoint */
                  <g transform={`translate(${m.x}, ${m.y})`}>
                    <g>
                      {justReached && !prefersReducedMotion && (
                        <animateTransform
                          attributeName="transform"
                          type="scale"
                          values="0.78;1.1;1"
                          keyTimes="0;0.65;1"
                          dur="0.38s"
                          fill="remove"
                        />
                      )}
                      <circle
                        cx="0"
                        cy="0"
                        r="12.5"
                        fill={isDark ? '#0E7C71' : '#006A63'}
                        stroke={isDark ? (m.isCurrentCheckpoint ? '#99F6E4' : '#2DD4BF') : (m.isCurrentCheckpoint ? '#CCF0EC' : '#006A63')}
                        strokeWidth={m.isCurrentCheckpoint ? '2.4' : '2'}
                        filter={isDark ? 'url(#journeySoftGlow)' : undefined}
                      />
                      <path
                        d="M -4.4 0.4 L -1.2 3.6 L 4.8 -3"
                        fill="none"
                        stroke="#ffffff"
                        strokeWidth="2.3"
                        strokeLinecap="round"
                        strokeLinejoin="round"
                      />
                    </g>
                  </g>
                ) : m.isStart && solved === 0 ? (
                  /* Starting Point at 0% (Active ready state) */
                  <g transform={`translate(${m.x}, ${m.y})`}>
                    <circle
                      r="12.5"
                      fill={isDark ? '#12151C' : '#FFFFFF'}
                      stroke={isDark ? '#14B8A6' : '#006A63'}
                      strokeWidth="2.2"
                    />
                    <circle r="4" fill={isDark ? '#2DD4BF' : '#006A63'} />
                  </g>
                ) : (
                  /* Incomplete Checkpoint */
                  <g transform={`translate(${m.x}, ${m.y})`}>
                    <circle
                      r="11.5"
                      fill={isDark ? '#12151C' : '#FFFFFF'}
                      stroke={isDark ? '#2B3242' : '#CBD5E1'}
                      strokeWidth="2"
                    />
                    <circle r="3" fill={isDark ? '#2B3242' : '#CBD5E1'} />
                  </g>
                )}

                <text
                  x={m.x}
                  y={m.labelY}
                  textAnchor="middle"
                  fill={
                    isDark
                      ? m.reached || m.isCurrentCheckpoint
                        ? '#cbd5e1'
                        : '#64748b'
                      : m.reached || m.isCurrentCheckpoint
                        ? '#0F172A'
                        : '#64748B'
                  }
                  fontSize="11.5"
                  fontWeight={m.reached || m.isCurrentCheckpoint ? '700' : '600'}
                  style={{ fontVariantNumeric: 'tabular-nums' }}
                >
                  {m.label}
                </text>
              </g>
            );
          })}
        </svg>
      </div>

      {/* 4. Motivational Status Line */}
      <div className="relative z-10 text-center px-1">
        {isCompleted ? (
          <div className="flex flex-wrap items-center justify-center gap-x-2 gap-y-0.5 text-xs">
            <span className="font-bold text-[#B45309] dark:text-[#FBBF24] inline-flex items-center gap-1">
              <CheckCircle2 className="w-3.5 h-3.5 text-[#006A63] dark:text-[#2DD4BF] shrink-0" />
              <span>Daily Target Completed!</span>
            </span>
            <span aria-hidden="true" className="text-[#CBD5E1] dark:text-[#334155]">·</span>
            <span className={`font-semibold tabular-nums ${isClaimed ? 'text-[#006A63] dark:text-[#2DD4BF]' : 'text-[#B45309] dark:text-[#FBBF24]'}`}>
              {isClaimed ? `+${potentialRewardLP} LP earned` : `+${potentialRewardLP} LP ready`}
            </span>
            {snapshot.exceededBy > 0 && (
              <>
                <span aria-hidden="true" className="text-[#CBD5E1] dark:text-[#334155]">·</span>
                <span className="text-[#006A63] dark:text-[#2DD4BF] font-medium tabular-nums">
                  +{snapshot.exceededBy} extra Qs
                </span>
              </>
            )}
          </div>
        ) : (
          <p className="text-xs font-semibold text-[#006A63] dark:text-[#2DD4BF] leading-snug">
            {snapshot.motivationalText}
          </p>
        )}
      </div>

      {/* 5. Clean Action Footer (Deep Teal #006A63 in Day Mode, #0E7C71 in Night Mode) */}
      <div className="relative z-10 pt-0.5">
        {isCompleted && !isClaimed ? (
          <div className="flex flex-col sm:flex-row items-stretch gap-2">
            <button
              type="button"
              onClick={handleClaim}
              id="claim-daily-target-reward-btn"
              className="flex-1 min-h-[42px] bg-[#B45309] hover:bg-[#92400E] text-white dark:bg-[#C8430D] dark:hover:bg-[#D94E14] dark:text-white active:scale-[0.99] font-bold text-xs sm:text-sm py-2.5 px-4 rounded-xl shadow-sm dark:shadow-none flex items-center justify-center gap-1.5 transition-all cursor-pointer whitespace-nowrap"
            >
              <Gift className="w-4 h-4 shrink-0" />
              <span>Claim +{potentialRewardLP} LP</span>
            </button>
            <button
              type="button"
              onClick={handleQuickAction}
              className="flex-1 min-h-[42px] bg-[#E6F7F5] hover:bg-[#D2F2EE] text-[#003733] border border-[#B2E6DF] dark:bg-[#0B2524] dark:hover:bg-[#0F3331] dark:text-[#2DD4BF] dark:border-[#0F766E]/60 active:scale-[0.99] font-bold text-xs sm:text-sm py-2.5 px-4 rounded-xl flex items-center justify-center gap-1.5 transition-all cursor-pointer whitespace-nowrap"
            >
              <Zap className="w-3.5 h-3.5 text-[#006A63] dark:text-[#2DD4BF] shrink-0" />
              <span>Keep Practising</span>
              <ArrowRight className="w-3.5 h-3.5 text-[#006A63] dark:text-[#2DD4BF] shrink-0" />
            </button>
          </div>
        ) : isCompleted ? (
          <button
            type="button"
            onClick={handleQuickAction}
            className="w-full min-h-[42px] bg-[#006A63] hover:bg-[#005751] text-white border border-[#006A63] dark:bg-[#0E7C71] dark:hover:bg-[#118C80] dark:border-[#0F766E]/70 active:scale-[0.99] font-bold text-xs sm:text-sm py-2.5 px-4 rounded-xl shadow-sm dark:shadow-none flex items-center justify-center gap-2 transition-all cursor-pointer whitespace-nowrap"
          >
            <Zap className="w-4 h-4 text-white shrink-0" />
            <span>Keep Practising</span>
            <ArrowRight className="w-4 h-4 shrink-0" />
          </button>
        ) : (
          <button
            type="button"
            onClick={handleQuickAction}
            className="w-full min-h-[42px] bg-[#006A63] hover:bg-[#005751] text-white dark:bg-[#0E7C71] dark:hover:bg-[#118C80] dark:text-white active:scale-[0.99] font-bold text-xs sm:text-sm py-2.5 px-4 rounded-xl shadow-sm dark:shadow-none flex items-center justify-center gap-2 transition-all cursor-pointer whitespace-nowrap"
          >
            <Zap className="w-4 h-4 shrink-0" />
            <span>Continue Practice</span>
            <ArrowRight className="w-4 h-4 shrink-0" />
          </button>
        )}
      </div>
    </div>
  );
};
