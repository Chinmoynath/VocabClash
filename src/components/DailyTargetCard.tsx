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
      className={`relative overflow-hidden rounded-2xl p-3.5 sm:p-4 shadow-lg space-y-2.5 transition-colors border ${
        isCompleted
          ? 'bg-gradient-to-b from-[#0b1524] via-[#0e1a2b] to-[#0a121f] border-amber-500/35'
          : 'bg-gradient-to-b from-[#0b1322] via-[#0e1729] to-[#0a101e] border-slate-800/90 hover:border-cyan-500/30'
      }`}
    >
      {/* Subtle ambient depth without visual clutter */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute -top-12 -left-12 h-28 w-28 rounded-full bg-cyan-500/8 blur-2xl"
      />
      <div
        aria-hidden="true"
        className={`pointer-events-none absolute -top-10 -right-10 h-28 w-28 rounded-full blur-2xl transition-opacity duration-500 ${
          isCompleted ? 'bg-amber-400/16 opacity-100' : 'bg-amber-500/8 opacity-75'
        }`}
      />

      {/* Floating Claim Confirmation Toast */}
      {claimToast && (
        <div
          role="status"
          aria-live="polite"
          className="fixed top-14 left-1/2 -translate-x-1/2 z-50 bg-gradient-to-r from-cyan-400 via-amber-400 to-amber-500 text-slate-950 font-bold px-4 py-2 rounded-full shadow-xl text-xs flex items-center gap-2 border border-amber-200 animate-fadeIn"
        >
          <Sparkles className="w-3.5 h-3.5 fill-slate-950 shrink-0" />
          <span>{claimToast.message}</span>
        </div>
      )}

      {/* 1. Compact Header Row: Target Icon + Heading + Reset Countdown | Customization Button */}
      <div className="flex items-center justify-between gap-2 relative z-10">
        <div className="flex items-center gap-2.5 min-w-0">
          <div
            className={`w-8 h-8 rounded-xl flex items-center justify-center shrink-0 border transition-colors ${
              isCompleted
                ? 'bg-amber-500/12 border-amber-400/35 text-amber-400'
                : 'bg-cyan-500/12 border-cyan-500/25 text-cyan-400'
            }`}
          >
            <Target className="w-4 h-4" />
          </div>
          <div className="min-w-0">
            <h3 className="text-xs sm:text-[13px] font-bold uppercase tracking-wider text-slate-100 leading-tight truncate">
              Daily Target
            </h3>
            <p className="text-[11px] text-slate-400 font-medium tabular-nums leading-tight mt-0.5 truncate">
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
          className={`px-2.5 py-1.5 rounded-xl text-xs font-bold flex items-center gap-1.5 transition-all shrink-0 active:scale-95 cursor-pointer whitespace-nowrap border ${
            showSettings
              ? 'bg-cyan-500 text-slate-950 border-cyan-300'
              : 'bg-cyan-500/12 hover:bg-cyan-500/20 text-cyan-300 border-cyan-500/30'
          }`}
          title="Customize Daily Target (20 to 500 questions)"
          aria-expanded={showSettings}
        >
          <Sliders className="w-3.5 h-3.5 shrink-0" />
          <span className="tabular-nums">{target} Qs</span>
        </button>
      </div>

      {/* Collapsible Target Customization Drawer (preserves exact existing controls & limits) */}
      {showSettings && (
        <div className="bg-slate-950/90 border border-cyan-500/35 rounded-xl p-3 space-y-2.5 animate-fadeIn relative z-20 shadow-lg">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-bold text-slate-200 flex items-center gap-1.5">
              <Settings2 className="w-3.5 h-3.5 text-cyan-400" />
              Customize Daily Target
            </span>
            <button
              type="button"
              onClick={() => setShowSettings(false)}
              className="text-slate-400 hover:text-slate-200 p-1 rounded-lg cursor-pointer"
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
                    ? 'bg-cyan-500 text-slate-950 border-cyan-300'
                    : 'bg-slate-900 hover:bg-slate-800 text-slate-300 border-slate-700'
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
              className="flex-1 accent-cyan-400 h-2 bg-slate-800 rounded-lg cursor-pointer"
              aria-label="Daily question target slider"
            />
            <div className="flex items-center gap-1.5 shrink-0">
              <input
                type="number"
                min={MIN_DAILY_TARGET}
                max={MAX_DAILY_TARGET}
                value={customTargetInput}
                onChange={(e) => setCustomTargetInput(Number(e.target.value))}
                className="w-16 bg-slate-900 border border-slate-700 text-cyan-300 font-bold text-xs p-1.5 rounded-lg text-center font-mono tabular-nums"
                aria-label="Custom daily question target"
              />
              <button
                type="button"
                onClick={() => handleSaveSettings()}
                className="bg-cyan-500 hover:bg-cyan-400 active:scale-95 text-slate-950 font-bold text-xs px-3 py-1.5 rounded-lg transition-all cursor-pointer"
              >
                Save
              </button>
            </div>
          </div>
        </div>
      )}

      {/* 2. Compact Progress Summary Row: "20 / 30 questions" | "67%" */}
      <div className="flex items-baseline justify-between gap-2 relative z-10 px-0.5">
        <div className="flex items-baseline gap-1.5 min-w-0">
          <span
            className={`text-2xl sm:text-[26px] font-extrabold tabular-nums tracking-tight leading-none ${
              isCompleted ? 'text-amber-300' : 'text-cyan-400'
            }`}
          >
            {solved}
          </span>
          <span className="text-xs sm:text-[13px] font-medium text-slate-400 tabular-nums truncate">
            / {target} questions
          </span>
        </div>

        <span
          className={`text-xs sm:text-sm font-bold tabular-nums shrink-0 ${
            isCompleted ? 'text-emerald-400' : 'text-amber-400'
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
              <stop offset="0%" stopColor="#0891b2" />
              <stop offset="60%" stopColor="#06b6d4" />
              <stop offset="100%" stopColor={isCompleted ? '#fbbf24' : '#22d3ee'} />
            </linearGradient>

            <linearGradient id="journeyTrophyRingGrad" x1="0%" y1="0%" x2="100%" y2="100%">
              <stop offset="0%" stopColor="#fde68a" />
              <stop offset="50%" stopColor="#f59e0b" />
              <stop offset="100%" stopColor="#d97706" />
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

          {/* Remaining Path Track (Muted Dark Slate) */}
          <path
            d={JOURNEY_PATH_D}
            fill="none"
            stroke="#1e293b"
            strokeWidth="8.5"
            strokeLinecap="round"
          />

          {/* Completed Path Fill (Vibrant Cyan/Teal, smoothly animated along curve) */}
          <path
            d={JOURNEY_PATH_D}
            fill="none"
            stroke="url(#journeyCompletedGrad)"
            strokeWidth="8.5"
            strokeLinecap="round"
            strokeDasharray={JOURNEY_TOTAL_LENGTH}
            strokeDashoffset={strokeDashoffset}
            filter={pathRatio > 0 ? 'url(#journeySoftGlow)' : undefined}
            className="journey-path-transition transition-[stroke-dashoffset] duration-700 ease-out"
          />

          {/* Reward LP Callout positioned cleanly above the final golden trophy */}
          {finalMilestone && (
            <text
              x={finalMilestone.x}
              y={Math.max(18, finalMilestone.y - 29)}
              textAnchor="middle"
              fill={isCompleted ? '#fde047' : '#fbbf24'}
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
                fill="#22d3ee"
                opacity="0.24"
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
                fill="#0891b2"
                stroke="#cffafe"
                strokeWidth="2"
                filter="url(#journeySoftGlow)"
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
                  {/* Unified Final Trophy Group: glow, burst, circular medallion, trophy glyph, and completion checkmark anchored together at the exact SVG path endpoint (m.x, m.y) */}
                  <g transform={`translate(${m.x}, ${m.y})`}>
                    {/* Golden ambient glow halo centered at (0, 0) */}
                    {isCompleted && (
                      <circle
                        cx="0"
                        cy="0"
                        r="23"
                        fill="#f59e0b"
                        opacity="0.14"
                      />
                    )}

                    {/* One-shot golden celebration burst originating strictly from the final milestone center (0, 0) */}
                    {isCompleted && showCelebrationBurst && !prefersReducedMotion && (
                      <circle
                        cx="0"
                        cy="0"
                        r="18"
                        fill="none"
                        stroke="#fde047"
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

                    {/* Trophy medallion + glyph + completion checkmark — pure SVG coordinates, zero CSS transform override */}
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
                        fill={isCompleted ? '#451a03' : '#141923'}
                        stroke={isCompleted ? 'url(#journeyTrophyRingGrad)' : '#d97706'}
                        strokeWidth={isCompleted ? '2.8' : '2.2'}
                        filter={isCompleted ? 'url(#journeyGoldGlow)' : undefined}
                      />

                      {/* Crisp Vector Trophy Glyph centered at (0, 0) */}
                      <g
                        fill="none"
                        stroke={isCompleted ? '#fde047' : '#f59e0b'}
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
                          fill={isCompleted ? 'rgba(253, 224, 71, 0.22)' : 'none'}
                        />
                      </g>

                      {/* Completion checkmark badge anchored cleanly to bottom-right of trophy medallion */}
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
                            <circle cx="0" cy="0" r="6.5" fill="#10b981" stroke="#0b1524" strokeWidth="1.8" />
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
                    fill={isCompleted ? '#fde68a' : '#94a3b8'}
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
                      fill="#22d3ee"
                      opacity="0.16"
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
                      stroke="#67e8f9"
                      strokeWidth="1.2"
                      opacity="0.45"
                    />
                  </g>
                )}

                {m.reached ? (
                  /* Completed Checkpoint: Glowing Cyan Circle with Checkmark */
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
                        fill="#0891b2"
                        stroke={m.isCurrentCheckpoint ? '#a5f3fc' : '#22d3ee'}
                        strokeWidth={m.isCurrentCheckpoint ? '2.4' : '2'}
                        filter="url(#journeySoftGlow)"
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
                  /* Starting Point at 0% (Active ready state — NOT falsely marked complete) */
                  <g transform={`translate(${m.x}, ${m.y})`}>
                    <circle
                      r="12.5"
                      fill="#0f172a"
                      stroke="#22d3ee"
                      strokeWidth="2.2"
                    />
                    <circle r="4" fill="#22d3ee" />
                  </g>
                ) : (
                  /* Incomplete Checkpoint: Subtle Muted Outlined Circle */
                  <g transform={`translate(${m.x}, ${m.y})`}>
                    <circle
                      r="11.5"
                      fill="#0f172a"
                      stroke="#334155"
                      strokeWidth="2"
                    />
                    <circle r="3" fill="#334155" />
                  </g>
                )}

                <text
                  x={m.x}
                  y={m.labelY}
                  textAnchor="middle"
                  fill={m.reached || m.isCurrentCheckpoint ? '#cbd5e1' : '#64748b'}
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
            <span className="font-bold text-amber-300 inline-flex items-center gap-1">
              <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
              <span>Daily Target Completed!</span>
            </span>
            <span aria-hidden="true" className="text-slate-600">·</span>
            <span className={`font-semibold tabular-nums ${isClaimed ? 'text-emerald-400' : 'text-amber-400'}`}>
              {isClaimed ? `+${potentialRewardLP} LP earned` : `+${potentialRewardLP} LP ready`}
            </span>
            {snapshot.exceededBy > 0 && (
              <>
                <span aria-hidden="true" className="text-slate-600">·</span>
                <span className="text-cyan-300 font-medium tabular-nums">
                  +{snapshot.exceededBy} extra Qs
                </span>
              </>
            )}
          </div>
        ) : (
          <p className="text-xs font-semibold text-cyan-300/95 leading-snug">
            {snapshot.motivationalText}
          </p>
        )}
      </div>

      {/* 5. Clean Action Footer */}
      <div className="relative z-10 pt-0.5">
        {isCompleted && !isClaimed ? (
          <div className="flex flex-col sm:flex-row items-stretch gap-2">
            <button
              type="button"
              onClick={handleClaim}
              id="claim-daily-target-reward-btn"
              className="flex-1 min-h-[42px] bg-gradient-to-r from-amber-400 to-amber-500 hover:from-amber-300 hover:to-amber-400 active:scale-[0.99] text-slate-950 font-bold text-xs sm:text-sm py-2.5 px-4 rounded-xl shadow-sm shadow-amber-500/20 flex items-center justify-center gap-1.5 transition-all cursor-pointer whitespace-nowrap"
            >
              <Gift className="w-4 h-4 shrink-0" />
              <span>Claim +{potentialRewardLP} LP</span>
            </button>
            <button
              type="button"
              onClick={handleQuickAction}
              className="flex-1 min-h-[42px] bg-cyan-500/14 hover:bg-cyan-500/22 active:scale-[0.99] text-cyan-200 border border-cyan-500/35 font-bold text-xs sm:text-sm py-2.5 px-4 rounded-xl flex items-center justify-center gap-1.5 transition-all cursor-pointer whitespace-nowrap"
            >
              <Zap className="w-3.5 h-3.5 text-cyan-400 shrink-0" />
              <span>Keep Practising</span>
              <ArrowRight className="w-3.5 h-3.5 text-cyan-400 shrink-0" />
            </button>
          </div>
        ) : isCompleted ? (
          <button
            type="button"
            onClick={handleQuickAction}
            className="w-full min-h-[42px] bg-gradient-to-r from-cyan-600/90 to-teal-600/90 hover:from-cyan-500 hover:to-teal-500 active:scale-[0.99] text-white font-bold text-xs sm:text-sm py-2.5 px-4 rounded-xl shadow-sm shadow-cyan-950/40 border border-cyan-400/25 flex items-center justify-center gap-2 transition-all cursor-pointer whitespace-nowrap"
          >
            <Zap className="w-4 h-4 text-cyan-200 shrink-0" />
            <span>Keep Practising</span>
            <ArrowRight className="w-4 h-4 shrink-0" />
          </button>
        ) : (
          <button
            type="button"
            onClick={handleQuickAction}
            className="w-full min-h-[42px] bg-gradient-to-r from-cyan-500 to-teal-500 hover:from-cyan-400 hover:to-teal-400 active:scale-[0.99] text-slate-950 font-bold text-xs sm:text-sm py-2.5 px-4 rounded-xl shadow-sm shadow-cyan-500/20 flex items-center justify-center gap-2 transition-all cursor-pointer whitespace-nowrap"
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
