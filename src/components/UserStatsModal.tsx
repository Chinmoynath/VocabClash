import React, { useState, useEffect, useMemo } from 'react';
import { 
  BarChart3, 
  X, 
  TrendingUp, 
  TrendingDown, 
  Target, 
  CheckCircle2, 
  XCircle, 
  Flame, 
  Zap, 
  Award, 
  BookOpen, 
  Bookmark,
  ChevronRight, 
  Calendar, 
  Shield, 
  Sparkles,
  Info,
  Layers,
  Clock,
  Lock,
  ArrowRight,
  LogIn,
  RefreshCw,
  Lightbulb
} from 'lucide-react';
import { PlayerProfile, UserSubscription, DailyStreakState, QuestionCategory } from '../types';
import { getUserStatsSummary, getDailyStatsMap, saveDailyStatsMap } from '../utils/userStatsManager';
import { auth, db } from '../services/firebaseService';
import { doc, onSnapshot } from 'firebase/firestore';
import { soundManager } from '../utils/audio';
import { useTheme } from '../contexts/ThemeContext';
import { isAppBackgrounded, subscribeAppLifecycle } from '../utils/appLifecycleManager';

interface UserStatsModalProps {
  isOpen?: boolean;
  player: PlayerProfile;
  subscription: UserSubscription;
  dailyStreak: DailyStreakState;
  onClose: () => void;
  onNavigateToPractice?: () => void;
  onNavigateToMistakes?: () => void;
  onOpenAuth?: () => void;
}

export const UserStatsModal: React.FC<UserStatsModalProps> = ({
  isOpen = true,
  player,
  subscription,
  dailyStreak,
  onClose,
  onNavigateToPractice,
  onNavigateToMistakes,
  onOpenAuth,
}) => {
  const { isDark } = useTheme();
  const [timeRange, setTimeRange] = useState<7 | 14 | 30>(14);
  const [hoveredDayIndex, setHoveredDayIndex] = useState<number | null>(null);
  const [updateTick, setUpdateTick] = useState<number>(0);

  // Check if current user is logged in / signed up (has permanent account)
  const currentUser = auth.currentUser;
  const isSignedUp = Boolean(currentUser && !currentUser.isAnonymous && currentUser.email);

  // Reset selected day when time range changes
  useEffect(() => {
    setHoveredDayIndex(null);
  }, [timeRange, isOpen]);

  // Real-time listener for local attempts and cloud stats updates
  useEffect(() => {
    if (!isOpen) return;

    const handleStatsUpdated = () => {
      setUpdateTick(prev => prev + 1);
    };

    window.addEventListener('user-stats-updated', handleStatsUpdated);
    window.addEventListener('storage', handleStatsUpdated);

    let unsubscribeFirestore: (() => void) | undefined;
    let disposed = false;

    const attachStatsListener = () => {
      if (disposed || unsubscribeFirestore || isAppBackgrounded() || !currentUser?.uid) return;
      try {
        const statsDocRef = doc(db, 'users', currentUser.uid, 'stats_summary', 'main');
        unsubscribeFirestore = onSnapshot(statsDocRef, (snap) => {
          if (snap.exists()) {
            const data = snap.data();
            if (Array.isArray(data?.recentDays) && data.recentDays.length > 0) {
              const localDailyMap = getDailyStatsMap();
              let updated = false;
              for (const r of data.recentDays) {
                if (r?.date && (!localDailyMap[r.date] || r.solved > localDailyMap[r.date].solved)) {
                  localDailyMap[r.date] = r;
                  updated = true;
                }
              }
              if (updated) {
                saveDailyStatsMap(localDailyMap);
                setUpdateTick(prev => prev + 1);
              }
            }
          }
        }, (err) => {
          console.warn('Live stats subscription note:', err);
        });
      } catch {}
    };

    const detachStatsListener = () => {
      if (unsubscribeFirestore) {
        try {
          unsubscribeFirestore();
        } catch {}
        unsubscribeFirestore = undefined;
      }
    };

    attachStatsListener();
    const unsubLifecycle = subscribeAppLifecycle(({ isForeground }) => {
      if (isForeground) {
        attachStatsListener();
      } else {
        detachStatsListener();
      }
    });

    return () => {
      disposed = true;
      unsubLifecycle();
      window.removeEventListener('user-stats-updated', handleStatsUpdated);
      window.removeEventListener('storage', handleStatsUpdated);
      detachStatsListener();
    };
  }, [isOpen, currentUser?.uid]);

  // Load latest stats summary reactively
  const stats = useMemo(() => {
    return getUserStatsSummary(player, dailyStreak, timeRange);
  }, [player, dailyStreak, timeRange, updateTick]);

  const history = stats.dailyHistory;

  // Compute graph bounds & coordinates
  const graphData = useMemo(() => {
    const maxSolvedInPeriod = Math.max(1, ...history.map(h => h.solved));
    const avgAcc = stats.overallAccuracy || 75;

    return history.map((item, idx) => {
      const xPercent = history.length > 1 ? (idx / (history.length - 1)) * 100 : 50;
      const accuracyVal = item.solved > 0 ? item.accuracy : avgAcc;
      const accuracyY = 100 - Math.min(100, Math.max(5, accuracyVal));
      const volumeHeight = item.solved > 0 ? Math.max(12, Math.min(85, (item.solved / maxSolvedInPeriod) * 85)) : 4;
      return {
        ...item,
        xPercent,
        accuracyY,
        volumeHeight,
        displayAccuracy: item.solved > 0 ? item.accuracy : avgAcc,
      };
    });
  }, [history, stats.overallAccuracy]);

  // Construct SVG path for smooth accuracy line (Dark Mode chart)
  const accuracyPathD = useMemo(() => {
    if (graphData.length === 0) return '';
    const points = graphData.map(p => ({ x: p.xPercent, y: p.accuracyY }));

    let path = `M ${points[0].x},${points[0].y}`;
    for (let i = 1; i < points.length; i++) {
      const prev = points[i - 1];
      const curr = points[i];
      const cp1x = prev.x + (curr.x - prev.x) / 2;
      const cp1y = prev.y;
      const cp2x = prev.x + (curr.x - prev.x) / 2;
      const cp2y = curr.y;
      path += ` C ${cp1x},${cp1y} ${cp2x},${cp2y} ${curr.x},${curr.y}`;
    }
    return path;
  }, [graphData]);

  // Filled area path for chart depth (Dark Mode chart)
  const accuracyAreaD = useMemo(() => {
    if (graphData.length === 0) return '';
    let path = `M ${graphData[0].xPercent},100 L ${graphData[0].xPercent},${graphData[0].accuracyY}`;
    for (let i = 1; i < graphData.length; i++) {
      const prev = graphData[i - 1];
      const curr = graphData[i];
      const cp1x = prev.xPercent + (curr.xPercent - prev.xPercent) / 2;
      const cp1y = prev.accuracyY;
      const cp2x = prev.xPercent + (curr.xPercent - prev.xPercent) / 2;
      const cp2y = curr.accuracyY;
      path += ` C ${cp1x},${cp1y} ${cp2x},${cp2y} ${curr.xPercent},${curr.accuracyY}`;
    }
    path += ` L ${graphData[graphData.length - 1].xPercent},100 Z`;
    return path;
  }, [graphData]);

  // Crisp non-distorted SVG coordinate geometry for Daybreak Light Mode (viewBox 0 0 320 156)
  const lightChartPoints = useMemo(() => {
    if (graphData.length === 0) return [];
    const plotLeft = 36;
    const plotRight = 306;
    const plotTop = 16;
    const plotBottom = 136;
    const plotHeight = plotBottom - plotTop; // 120px (0% -> 136, 50% -> 76, 80% -> 40, 100% -> 16)
    const maxSolvedInPeriod = Math.max(1, ...graphData.map(h => h.solved));
    const count = graphData.length;
    const stepX = count > 1 ? (plotRight - plotLeft) / (count - 1) : 0;
    const barW = Math.max(4, Math.min(14, count > 1 ? stepX * 0.58 : 14));

    return graphData.map((item, idx) => {
      const cx = count > 1 ? plotLeft + idx * stepX : (plotLeft + plotRight) / 2;
      const clampedAcc = Math.min(100, Math.max(0, item.displayAccuracy));
      const cy = plotBottom - (clampedAcc / 100) * plotHeight;
      const barH = item.solved > 0 ? Math.max(6, (item.solved / maxSolvedInPeriod) * 46) : 3;
      const barY = plotBottom - barH;
      return {
        ...item,
        cx,
        cy,
        barX: cx - barW / 2,
        barW,
        barY,
        barH,
      };
    });
  }, [graphData]);

  // Crisp SVG coordinate geometry & smooth curves for Charcoal Dark Mode (viewBox 0 0 320 124)
  const darkChartData = useMemo(() => {
    if (graphData.length === 0) {
      return { points: [], lineD: '', areaD: '', maxSolved: 1 };
    }
    const plotLeft = 32;
    const plotRight = 310;
    const plotTop = 14;
    const plotBottom = 114;
    const plotHeight = plotBottom - plotTop; // 100px: 100%->14, 80%->34, 50%->64, 0%->114
    const maxSolved = Math.max(1, ...graphData.map(h => h.solved));
    const count = graphData.length;
    const stepX = count > 1 ? (plotRight - plotLeft) / (count - 1) : 0;
    const barW = Math.max(4, Math.min(12, count > 1 ? stepX * 0.56 : 12));

    const points = graphData.map((item, idx) => {
      const cx = count > 1 ? plotLeft + idx * stepX : (plotLeft + plotRight) / 2;
      const clampedAcc = Math.min(100, Math.max(0, item.displayAccuracy));
      const cy = plotBottom - (clampedAcc / 100) * plotHeight;
      const barH = item.solved > 0 ? Math.max(8, (item.solved / maxSolved) * 86) : 5;
      const barY = plotBottom - barH;
      return {
        ...item,
        cx,
        cy,
        barX: cx - barW / 2,
        barW,
        barY,
        barH,
        isHighVolume: item.solved > 0 && item.solved >= maxSolved * 0.55,
      };
    });

    let lineD = `M ${points[0].cx.toFixed(1)},${points[0].cy.toFixed(1)}`;
    for (let i = 1; i < points.length; i++) {
      const prev = points[i - 1];
      const curr = points[i];
      const cp1x = prev.cx + (curr.cx - prev.cx) / 2;
      const cp2x = cp1x;
      lineD += ` C ${cp1x.toFixed(1)},${prev.cy.toFixed(1)} ${cp2x.toFixed(1)},${curr.cy.toFixed(1)} ${curr.cx.toFixed(1)},${curr.cy.toFixed(1)}`;
    }
    const areaD = `${lineD} L ${points[points.length - 1].cx.toFixed(1)},${plotBottom} L ${points[0].cx.toFixed(1)},${plotBottom} Z`;

    return { points, lineD, areaD, maxSolved };
  }, [graphData]);

  if (!isOpen) return null;

  // Format short date
  const formatShortDate = (dateStr: string) => {
    const parts = dateStr.split('-');
    if (parts.length === 3) {
      const monthNames = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
      const mIdx = parseInt(parts[1], 10) - 1;
      return `${parseInt(parts[2], 10)} ${monthNames[mIdx] || parts[1]}`;
    }
    return dateStr;
  };

  const getCategoryLabel = (cat: QuestionCategory): {
    name: string;
    icon: string;
    color: string;
    lightAccColor: string;
    lightBarColor: string;
  } => {
    switch (cat) {
      case 'synonyms':
        return {
          name: 'Synonyms',
          icon: '📖',
          color: 'text-sky-400 bg-sky-500/10 border-sky-500/30',
          lightAccColor: 'text-[#C2410C]',
          lightBarColor: 'bg-[#C2410C]',
        };
      case 'antonyms':
        return {
          name: 'Antonyms',
          icon: '🔄',
          color: 'text-amber-400 bg-amber-500/10 border-amber-500/30',
          lightAccColor: 'text-[#B45309]',
          lightBarColor: 'bg-[#B45309]',
        };
      case 'ows':
        return {
          name: 'One Word Sub',
          icon: '🎯',
          color: 'text-emerald-400 bg-emerald-500/10 border-emerald-500/30',
          lightAccColor: 'text-[#0051AF]',
          lightBarColor: 'bg-[#0051AF]',
        };
      case 'idioms':
        return {
          name: 'Idioms & Phrases',
          icon: '💡',
          color: 'text-purple-400 bg-purple-500/10 border-purple-500/30',
          lightAccColor: 'text-[#0F766E]',
          lightBarColor: 'bg-[#0F766E]',
        };
      default:
        return {
          name: 'Vocabulary',
          icon: '✨',
          color: 'text-slate-400 bg-slate-500/10 border-slate-500/30',
          lightAccColor: 'text-[#374151]',
          lightBarColor: 'bg-[#374151]',
        };
    }
  };

  const hoveredItem = hoveredDayIndex !== null ? graphData[hoveredDayIndex] : null;
  const activeDayIdx =
    hoveredDayIndex !== null && lightChartPoints[hoveredDayIndex]
      ? hoveredDayIndex
      : lightChartPoints.length > 0
      ? lightChartPoints.length - 1
      : null;
  const activeDayPoint = activeDayIdx !== null ? lightChartPoints[activeDayIdx] : null;
  const isActiveDayToday = activeDayIdx !== null && activeDayIdx === lightChartPoints.length - 1;

  const bestCategoryLabel =
    stats.bestCategory === 'ows'
      ? 'OWS'
      : stats.bestCategory === 'idioms'
      ? 'Idioms'
      : stats.bestCategory;

  // =========================================================================
  // DAYBREAK LIGHT MODE (Stitch Reference: Sign-In Gate + Performance Analytics)
  // =========================================================================
  if (!isDark) {
    const polylinePoints = lightChartPoints
      .map(pt => `${pt.cx.toFixed(1)},${pt.cy.toFixed(1)}`)
      .join(' ');

    return (
      <div
        className="fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-md flex items-end sm:items-center justify-center sm:p-4 animate-fadeIn"
        onClick={(e) => {
          if (e.target === e.currentTarget) {
            soundManager.playTap();
            onClose();
          }
        }}
        role="dialog"
        aria-modal="true"
        aria-labelledby="user-stats-modal-title"
      >
        <div className="w-full sm:max-w-lg bg-[#FAF8F5] sm:border sm:border-[#E5E0D8] rounded-t-3xl sm:rounded-3xl shadow-2xl relative max-h-[92dvh] sm:max-h-[90vh] flex flex-col overflow-hidden">
          {/* Guest / Unauthenticated Sign-In Gate Overlay (Stitch Daybreak Card) */}
          {!isSignedUp && (
            <div className="absolute inset-0 z-40 bg-[#FAF8F5]/85 backdrop-blur-md flex flex-col items-center justify-center p-5 sm:p-6 animate-fadeIn">
              <div className="w-full max-w-sm bg-white border border-[#E5E0D8] rounded-2xl p-6 sm:p-7 shadow-[0_12px_32px_rgba(15,23,42,0.08)] flex flex-col items-center text-center gap-5">
                {/* Top Lock Icon Badge */}
                <div className="w-16 h-16 rounded-full bg-[#FEF3C7] border border-[#E5E0D8] flex items-center justify-center text-[#B45309]">
                  <Lock className="w-7 h-7" />
                </div>

                {/* Headline & Value Proposition */}
                <div className="space-y-2">
                  <h3 className="font-daybreak-serif text-2xl font-bold text-[#111318] leading-tight text-balance">
                    Sign In to View Full Accuracy &amp; Daily Graph
                  </h3>
                  <p className="text-sm text-[#374151] leading-relaxed text-pretty">
                    Track your solved questions, accuracy graph, mistake recovery curves &amp; exam readiness score without ever losing your progress.
                  </p>
                </div>

                {/* Primary & Secondary Actions */}
                <div className="w-full space-y-2">
                  <button
                    type="button"
                    onClick={() => {
                      soundManager.playTap();
                      onClose();
                      if (onOpenAuth) {
                        onOpenAuth();
                      }
                    }}
                    className="w-full min-h-[46px] py-3 px-4 rounded-xl bg-[#C2410C] hover:bg-[#5D1800] text-white font-semibold text-sm flex items-center justify-center gap-2 transition-colors active:scale-[0.99] cursor-pointer"
                  >
                    <LogIn className="w-4 h-4 shrink-0" />
                    <span>Sign Up / Sign In with Google</span>
                    <ArrowRight className="w-4 h-4 shrink-0" />
                  </button>

                  <button
                    type="button"
                    onClick={() => {
                      soundManager.playTap();
                      onClose();
                    }}
                    className="w-full py-2 rounded-lg text-xs font-semibold text-[#374151] hover:text-[#111318] hover:bg-[#FAF8F5] transition-colors cursor-pointer"
                  >
                    Maybe Later
                  </button>
                </div>

                {/* Bottom Trust Signals */}
                <div className="w-full pt-4 border-t border-[#E5E0D8] flex items-center justify-center gap-5 flex-wrap">
                  <span className="inline-flex items-center gap-1.5 text-[11px] font-semibold text-[#374151]">
                    <CheckCircle2 className="w-3.5 h-3.5 text-[#0F766E] shrink-0" />
                    <span>Auto Cloud Backup</span>
                  </span>
                  <span className="inline-flex items-center gap-1.5 text-[11px] font-semibold text-[#374151]">
                    <CheckCircle2 className="w-3.5 h-3.5 text-[#0F766E] shrink-0" />
                    <span>Daily History Saved</span>
                  </span>
                </div>
              </div>
            </div>
          )}

          {/* Inner Sheet Content (Blurred behind gate if not signed up) */}
          <div className={`flex flex-col flex-1 min-h-0 ${!isSignedUp ? 'filter blur-[4px] select-none opacity-45 pointer-events-none' : ''}`}>
            {/* Sticky Sheet Header */}
            <header className="sticky top-0 z-20 bg-white border-b border-[#E5E0D8] px-4 sm:px-5 py-3.5 flex items-center justify-between gap-3 shrink-0">
              <div className="flex items-center gap-2.5 min-w-0">
                <div className="w-9 h-9 rounded-lg bg-[#F0FDFA] text-[#0F766E] flex items-center justify-center shrink-0">
                  <BarChart3 className="w-4 h-4" />
                </div>
                <div className="min-w-0">
                  <h2
                    id="user-stats-modal-title"
                    className="font-daybreak-serif text-base sm:text-lg font-bold text-[#111318] leading-tight truncate"
                  >
                    Performance &amp; Daily Analytics
                  </h2>
                  <p className="text-[11px] font-medium text-[#374151] mt-0.5 truncate">
                    Detailed accuracy trends, solved counts &amp; monthly progress
                  </p>
                </div>
              </div>

              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  soundManager.playTap();
                  onClose();
                }}
                aria-label="Close Analytics Modal"
                className="w-9 h-9 rounded-full bg-white border border-[#E5E0D8] text-[#374151] hover:bg-[#FAF8F5] hover:text-[#111318] flex items-center justify-center transition-colors shrink-0 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </header>

            {/* Scrollable Body */}
            <div className="flex-1 overflow-y-auto px-4 sm:px-5 py-4 pb-[max(1.5rem,env(safe-area-inset-bottom))] space-y-4 no-scrollbar">
              {/* Time Window Filter Row */}
              <section aria-label="Time window filter" className="flex items-center justify-between gap-2">
                <span className="text-xs font-semibold text-[#374151]">Time Window:</span>
                <div className="bg-[#F3EFE9] rounded-xl p-1 flex items-center gap-1 border border-[#E5E0D8]">
                  {([7, 14, 30] as const).map(range => (
                    <button
                      key={range}
                      type="button"
                      onClick={() => {
                        soundManager.playTap();
                        setTimeRange(range);
                      }}
                      className={`px-3 py-1.5 rounded-lg text-[11px] font-semibold transition-colors cursor-pointer ${
                        timeRange === range
                          ? 'bg-white text-[#C2410C] border border-[#E5E0D8] shadow-2xs'
                          : 'text-[#374151] hover:text-[#111318] border border-transparent'
                      }`}
                    >
                      Last {range}d
                    </button>
                  ))}
                </div>
              </section>

              {/* 2x2 Summary Metrics Grid */}
              <section aria-label="Overall performance metrics" className="grid grid-cols-2 gap-2.5 items-stretch">
                {/* 1. Total Solved */}
                <div className="h-full bg-white border border-[#E5E0D8] rounded-2xl p-3.5 shadow-[0_1px_2px_rgba(15,23,42,0.03)] flex flex-col justify-between gap-1">
                  <span className="text-[11px] font-semibold uppercase tracking-wide text-[#374151]">
                    TOTAL SOLVED
                  </span>
                  <span className="font-daybreak-mono text-2xl font-bold text-[#111318] tabular-nums leading-tight">
                    {stats.totalSolved.toLocaleString()}
                  </span>
                  <span className="font-daybreak-mono text-[11px] font-semibold text-[#0F766E] tabular-nums">
                    {(player.pyqScore || 0).toLocaleString()} PYQ pts
                  </span>
                </div>

                {/* 2. Accuracy */}
                <div className="h-full bg-white border border-[#E5E0D8] rounded-2xl p-3.5 shadow-[0_1px_2px_rgba(15,23,42,0.03)] flex flex-col justify-between gap-1">
                  <span className="text-[11px] font-semibold uppercase tracking-wide text-[#374151]">
                    ACCURACY
                  </span>
                  <span
                    className={`font-daybreak-mono text-2xl font-bold tabular-nums leading-tight ${
                      stats.overallAccuracy >= 80 ? 'text-[#0F766E]' : 'text-[#B45309]'
                    }`}
                  >
                    {stats.overallAccuracy}%
                  </span>
                  <span className="text-[11px] font-semibold text-[#374151]">
                    {stats.overallAccuracy >= 80 ? 'Cutoff Cleared' : 'Target: 80%+'}
                  </span>
                </div>

                {/* 3. Right / Wrong */}
                <div className="h-full bg-white border border-[#E5E0D8] rounded-2xl p-3.5 shadow-[0_1px_2px_rgba(15,23,42,0.03)] flex flex-col justify-between gap-1.5">
                  <span className="text-[11px] font-semibold uppercase tracking-wide text-[#374151]">
                    RIGHT / WRONG
                  </span>
                  <div className="font-daybreak-mono text-lg font-bold tabular-nums flex items-baseline gap-1 leading-tight">
                    <span className="text-[#0F766E]">{stats.totalCorrect.toLocaleString()}</span>
                    <span className="text-[#374151] text-sm font-normal">/</span>
                    <span className="text-[#B91C1C]">{stats.totalWrong.toLocaleString()}</span>
                  </div>
                  <div className="w-full h-1.5 rounded-full bg-[#FEF2F2] overflow-hidden">
                    <div
                      className="h-full rounded-full bg-[#0F766E] transition-all duration-500"
                      style={{ width: `${Math.min(100, Math.max(0, stats.overallAccuracy))}%` }}
                    />
                  </div>
                </div>

                {/* 4. Last Month % */}
                <div className="h-full bg-white border border-[#E5E0D8] rounded-2xl p-3.5 shadow-[0_1px_2px_rgba(15,23,42,0.03)] flex flex-col justify-between gap-1">
                  <span className="text-[11px] font-semibold uppercase tracking-wide text-[#374151]">
                    LAST MONTH %
                  </span>
                  <span className="font-daybreak-mono text-2xl font-bold text-[#0051AF] tabular-nums leading-tight">
                    {stats.lastMonthAccuracy}%
                  </span>
                  <span className="font-daybreak-mono text-[11px] font-semibold text-[#374151] tabular-nums">
                    {stats.monthOverMonthAccuracyDelta >= 0
                      ? `+${stats.monthOverMonthAccuracyDelta}% vs last mo`
                      : `${stats.monthOverMonthAccuracyDelta}% vs last mo`}
                  </span>
                </div>
              </section>

              {/* Daily Accuracy & Volume Graph Card */}
              <section className="bg-white border border-[#E5E0D8] rounded-2xl p-4 shadow-[0_1px_2px_rgba(15,23,42,0.03)] space-y-3">
                <div className="flex items-start gap-2">
                  <TrendingUp className="w-4 h-4 text-[#0F766E] shrink-0 mt-0.5" />
                  <h3 className="text-sm sm:text-base font-bold text-[#111318] leading-snug">
                    Daily Accuracy &amp; Volume Graph (Last {timeRange} Days)
                  </h3>
                </div>

                {/* Legend & Benchmark Pill */}
                <div className="flex items-center justify-between gap-2 flex-wrap">
                  <div className="flex items-center gap-3">
                    <span className="inline-flex items-center gap-1.5 text-[11px] font-semibold text-[#374151]">
                      <span className="w-2.5 h-2.5 rounded-full bg-[#0F766E]" />
                      <span>Accuracy %</span>
                    </span>
                    <span className="inline-flex items-center gap-1.5 text-[11px] font-semibold text-[#374151]">
                      <span className="w-2.5 h-2.5 rounded-xs bg-[#EFF6FF] border border-[#0051AF]" />
                      <span>Questions</span>
                    </span>
                  </div>
                  <span className="inline-flex items-center px-2.5 py-1 rounded-full bg-[#F3EFE9] text-[#374151] border border-[#E5E0D8] text-[11px] font-semibold">
                    Cutoff Benchmark: 80%
                  </span>
                </div>

                {/* Inner Chart Surface + Selected Day Callout */}
                <div className="bg-[#FAF8F5] border border-[#E5E0D8] rounded-xl p-3 space-y-3 select-none">
                  <div className="w-full overflow-hidden">
                    <svg
                      viewBox="0 0 320 156"
                      className="w-full h-auto block"
                      role="img"
                      aria-label={`Daily accuracy and solved questions chart over the last ${timeRange} days`}
                    >
                      {/* Horizontal Grid Lines & Y-Axis Labels */}
                      <line x1="28" y1="16" x2="312" y2="16" stroke="#E2E8F0" strokeWidth="1" />
                      <text x="0" y="20" fill="#64748B" fontFamily="JetBrains Mono, monospace" fontSize="9">
                        100%
                      </text>

                      {/* 80% Cutoff Benchmark */}
                      <line
                        x1="28"
                        y1="40"
                        x2="312"
                        y2="40"
                        stroke="#B45309"
                        strokeWidth="1"
                        strokeDasharray="4 3"
                      />
                      <text
                        x="310"
                        y="35"
                        fill="#B45309"
                        fontFamily="Outfit, sans-serif"
                        fontSize="9"
                        fontWeight="600"
                        textAnchor="end"
                      >
                        Cutoff Benchmark (80%)
                      </text>

                      <line x1="28" y1="76" x2="312" y2="76" stroke="#E2E8F0" strokeWidth="1" />
                      <text x="6" y="80" fill="#64748B" fontFamily="JetBrains Mono, monospace" fontSize="9">
                        50%
                      </text>

                      <line x1="28" y1="136" x2="312" y2="136" stroke="#CBD5E1" strokeWidth="1" />
                      <text x="12" y="139" fill="#64748B" fontFamily="JetBrains Mono, monospace" fontSize="9">
                        0%
                      </text>

                      {/* Volume Bars */}
                      {lightChartPoints.map((pt, idx) => {
                        const isSelected = activeDayIdx === idx;
                        return (
                          <rect
                            key={`lbar-${pt.date}-${idx}`}
                            x={pt.barX}
                            y={pt.barY}
                            width={pt.barW}
                            height={pt.barH}
                            rx="2"
                            fill={isSelected ? '#93C5FD' : '#DBEAFE'}
                            stroke={isSelected ? '#0051AF' : 'none'}
                            strokeWidth={isSelected ? '1' : '0'}
                          />
                        );
                      })}

                      {/* Crisp Accuracy Line */}
                      {polylinePoints && (
                        <polyline
                          fill="none"
                          stroke="#006A63"
                          strokeWidth="2"
                          strokeLinecap="round"
                          strokeLinejoin="round"
                          points={polylinePoints}
                        />
                      )}

                      {/* Data Points & Touch/Hover Hit Targets */}
                      {lightChartPoints.map((pt, idx) => {
                        const isSelected = activeDayIdx === idx;
                        const hitW = lightChartPoints.length > 1 ? 276 / lightChartPoints.length : 276;
                        const showDot =
                          isSelected ||
                          lightChartPoints.length <= 14 ||
                          idx % 2 === 0 ||
                          idx === lightChartPoints.length - 1;

                        return (
                          <g key={`lpt-${pt.date}-${idx}`}>
                            {showDot && (
                              <circle
                                cx={pt.cx}
                                cy={pt.cy}
                                r={isSelected ? 4 : 2.6}
                                fill={isSelected ? '#9B2F00' : '#FFFFFF'}
                                stroke={isSelected ? '#FFFFFF' : '#006A63'}
                                strokeWidth="1.5"
                                pointerEvents="none"
                              />
                            )}
                            <rect
                              x={pt.cx - hitW / 2}
                              y={8}
                              width={hitW}
                              height={132}
                              fill="transparent"
                              className="cursor-pointer"
                              onMouseEnter={() => setHoveredDayIndex(idx)}
                              onClick={() => {
                                soundManager.playTap();
                                setHoveredDayIndex(idx);
                              }}
                              onTouchStart={() => setHoveredDayIndex(idx)}
                            />
                          </g>
                        );
                      })}

                      {/* X-Axis Date Labels */}
                      {lightChartPoints.length > 0 && (
                        <>
                          <text x="30" y="152" fill="#64748B" fontFamily="Outfit, sans-serif" fontSize="9">
                            {formatShortDate(lightChartPoints[0].date)}
                          </text>
                          <text
                            x="171"
                            y="152"
                            fill="#64748B"
                            fontFamily="Outfit, sans-serif"
                            fontSize="9"
                            textAnchor="middle"
                          >
                            {formatShortDate(lightChartPoints[Math.floor(lightChartPoints.length / 2)].date)}
                          </text>
                          <text
                            x="312"
                            y="152"
                            fill="#0F172A"
                            fontFamily="Outfit, sans-serif"
                            fontSize="9"
                            fontWeight="600"
                            textAnchor="end"
                          >
                            Today ({formatShortDate(lightChartPoints[lightChartPoints.length - 1].date)})
                          </text>
                        </>
                      )}
                    </svg>
                  </div>

                  {/* Selected Day Callout Summary Card */}
                  {activeDayPoint && (
                    <div className="bg-white border border-[#E5E0D8] rounded-xl p-3 space-y-2">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-xs font-semibold text-[#111318]">
                          {formatShortDate(activeDayPoint.date)}
                          {isActiveDayToday ? ' · Today' : ''}
                        </span>
                        <span
                          className={`font-daybreak-mono text-xs font-semibold tabular-nums ${
                            activeDayPoint.solved > 0 && activeDayPoint.accuracy >= 80
                              ? 'text-[#0F766E]'
                              : 'text-[#C2410C]'
                          }`}
                        >
                          {activeDayPoint.solved > 0 ? `${activeDayPoint.accuracy}%` : '0%'} Accuracy
                        </span>
                      </div>

                      <div className="grid grid-cols-4 gap-2 pt-2 border-t border-[#E5E0D8]">
                        <div className="flex flex-col">
                          <span className="text-[11px] font-medium text-[#374151]">Solved</span>
                          <span className="font-daybreak-mono text-xs font-bold text-[#111318] tabular-nums">
                            {activeDayPoint.solved} Qs
                          </span>
                        </div>
                        <div className="flex flex-col">
                          <span className="text-[11px] font-medium text-[#374151]">Correct</span>
                          <span className="font-daybreak-mono text-xs font-bold text-[#0F766E] tabular-nums">
                            {activeDayPoint.correct}
                          </span>
                        </div>
                        <div className="flex flex-col">
                          <span className="text-[11px] font-medium text-[#374151]">Wrong</span>
                          <span className="font-daybreak-mono text-xs font-bold text-[#B91C1C] tabular-nums">
                            {activeDayPoint.wrong}
                          </span>
                        </div>
                        <div className="flex flex-col">
                          <span className="text-[11px] font-medium text-[#374151]">Speed</span>
                          <span className="font-daybreak-mono text-xs font-bold text-[#111318] tabular-nums">
                            {activeDayPoint.avgResponseMs
                              ? `${(activeDayPoint.avgResponseMs / 1000).toFixed(1)}s`
                              : '—'}
                          </span>
                        </div>
                      </div>
                    </div>
                  )}
                </div>
              </section>

              {/* Exam Readiness Score & Pacing Cards */}
              <section aria-label="Readiness and discipline" className="space-y-2.5">
                <div className="bg-white border border-[#E5E0D8] rounded-2xl p-3.5 shadow-[0_1px_2px_rgba(15,23,42,0.03)] flex items-center justify-between gap-3">
                  <div className="flex items-center gap-3 min-w-0">
                    <div className="w-10 h-10 rounded-xl bg-[#FFF7ED] text-[#C2410C] flex items-center justify-center shrink-0">
                      <Target className="w-5 h-5" />
                    </div>
                    <div className="min-w-0">
                      <h3 className="text-sm font-bold text-[#111318] leading-snug">
                        Exam Readiness Score
                      </h3>
                      <p className="text-[11px] font-medium text-[#374151] leading-snug mt-0.5">
                        {stats.examReadinessScore >= 80
                          ? 'Projected 46+/50 in SSC English Tier-1'
                          : 'Target 80+ score for assured Tier-1 cutoff'}
                      </p>
                    </div>
                  </div>
                  <div className="shrink-0 px-3 py-1.5 rounded-xl bg-[#F3EFE9] border border-[#E5E0D8] flex items-baseline gap-1">
                    <span className="font-daybreak-mono text-lg font-bold text-[#B45309] tabular-nums leading-none">
                      {stats.examReadinessScore}
                    </span>
                    <span className="font-daybreak-mono text-[11px] font-semibold text-[#374151] tabular-nums">
                      / 100
                    </span>
                  </div>
                </div>

                <div className="bg-white border border-[#E5E0D8] rounded-2xl p-3.5 shadow-[0_1px_2px_rgba(15,23,42,0.03)] flex items-center justify-between gap-3">
                  <div className="flex items-center gap-3 min-w-0">
                    <div className="w-10 h-10 rounded-xl bg-[#EFF6FF] text-[#0051AF] flex items-center justify-center shrink-0">
                      <Clock className="w-5 h-5" />
                    </div>
                    <div className="min-w-0">
                      <h3 className="text-sm font-bold text-[#111318] leading-snug">
                        Pacing &amp; Discipline
                      </h3>
                      <p className="text-[11px] font-medium text-[#374151] leading-snug mt-0.5">
                        Avg Response: {(stats.averageResponseTimeMs / 1000).toFixed(1)}s per Q
                      </p>
                    </div>
                  </div>
                  <span className="shrink-0 inline-flex items-center gap-1 px-2.5 py-1.5 rounded-full bg-[#FEF3C7] text-[#B45309] font-daybreak-mono text-[11px] font-bold tabular-nums">
                    <Flame className="w-3.5 h-3.5 fill-[#B45309]/20 shrink-0" />
                    <span>STREAK {stats.currentStreak}d</span>
                  </span>
                </div>
              </section>

              {/* Category-Wise Mastery Breakdown */}
              <section className="bg-white border border-[#E5E0D8] rounded-2xl p-4 shadow-[0_1px_2px_rgba(15,23,42,0.03)] space-y-3.5">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2 min-w-0">
                    <Layers className="w-4 h-4 text-[#C2410C] shrink-0" />
                    <h3 className="text-sm sm:text-base font-bold text-[#111318] leading-snug">
                      Category-Wise Mastery Breakdown
                    </h3>
                  </div>
                  <span className="shrink-0 px-2.5 py-1 rounded-full bg-[#F0FDFA] text-[#0F766E] text-[11px] font-semibold capitalize">
                    Best: {bestCategoryLabel}
                  </span>
                </div>

                <div className="divide-y divide-[#E5E0D8]">
                  {(['synonyms', 'antonyms', 'ows', 'idioms'] as QuestionCategory[]).map((cat, idx) => {
                    const catData = stats.categoryBreakdown[cat];
                    const meta = getCategoryLabel(cat);
                    const acc = catData.solved > 0 ? catData.accuracy : 75;

                    return (
                      <div key={cat} className={`${idx === 0 ? 'pb-3' : idx === 3 ? 'pt-3' : 'py-3'} space-y-1.5`}>
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-sm font-medium text-[#111318]">{meta.name}</span>
                          <span className={`font-daybreak-mono text-xs font-semibold tabular-nums ${meta.lightAccColor}`}>
                            {acc}% Acc
                          </span>
                        </div>
                        <div className="w-full h-2 rounded-full bg-[#F3EFE9] overflow-hidden">
                          <div
                            className={`h-full rounded-full transition-all duration-500 ${meta.lightBarColor}`}
                            style={{ width: `${Math.min(100, Math.max(0, acc))}%` }}
                          />
                        </div>
                        <div className="flex items-center justify-between gap-2 text-[11px] font-daybreak-mono tabular-nums">
                          <span className="text-[#374151]">
                            {catData.solved.toLocaleString()} attempted
                          </span>
                          <span
                            className={`font-semibold ${
                              catData.masteredCount > 0 ? 'text-[#0F766E]' : 'text-[#374151]'
                            }`}
                          >
                            {catData.masteredCount} Mastered
                          </span>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </section>

              {/* Bottom Action Row */}
              {(onNavigateToPractice || onNavigateToMistakes) && (
                <section aria-label="Next actions" className="grid grid-cols-2 gap-2.5 pt-0.5 pb-1">
                  {onNavigateToPractice && (
                    <button
                      type="button"
                      onClick={() => {
                        soundManager.playTap();
                        onClose();
                        onNavigateToPractice();
                      }}
                      className={`${
                        onNavigateToMistakes ? '' : 'col-span-2'
                      } min-h-[44px] py-3 px-4 rounded-xl bg-[#C2410C] hover:bg-[#5D1800] text-white font-semibold text-xs sm:text-sm flex items-center justify-center gap-1.5 transition-colors active:scale-[0.99] cursor-pointer`}
                    >
                      <Zap className="w-4 h-4 shrink-0" />
                      <span>Drill Next PYQs</span>
                    </button>
                  )}

                  {onNavigateToMistakes && (
                    <button
                      type="button"
                      onClick={() => {
                        soundManager.playTap();
                        onClose();
                        onNavigateToMistakes();
                      }}
                      className={`${
                        onNavigateToPractice ? '' : 'col-span-2'
                      } min-h-[44px] py-3 px-4 rounded-xl bg-white hover:bg-[#FAF8F5] text-[#111318] border border-[#E5E0D8] font-semibold text-xs sm:text-sm flex items-center justify-center gap-1.5 transition-colors active:scale-[0.99] cursor-pointer`}
                    >
                      <Bookmark className="w-4 h-4 shrink-0 text-[#111318]" />
                      <span>Mistake Vault</span>
                    </button>
                  )}
                </section>
              )}
            </div>
          </div>
        </div>
      </div>
    );
  }

  // =========================================================================
  // DARK MODE (Charcoal, White & Terracotta — Sign-In Gate + Analytics)
  // =========================================================================
  const darkActiveIdx =
    hoveredDayIndex !== null && darkChartData.points[hoveredDayIndex]
      ? hoveredDayIndex
      : darkChartData.points.length > 0
      ? darkChartData.points.length - 1
      : null;
  const darkActivePoint = darkActiveIdx !== null ? darkChartData.points[darkActiveIdx] : null;

  return (
    <div
      className="fixed inset-0 z-50 bg-[#0A0B0E]/90 backdrop-blur-md flex items-end sm:items-center justify-center sm:p-4 animate-fadeIn"
      onClick={(e) => {
        if (e.target === e.currentTarget) {
          soundManager.playTap();
          onClose();
        }
      }}
      role="dialog"
      aria-modal="true"
      aria-labelledby="user-stats-dark-title"
    >
      <div className="w-full sm:max-w-lg bg-[#111318] border border-[#272B36] rounded-t-2xl sm:rounded-2xl shadow-2xl relative max-h-[92dvh] sm:max-h-[90vh] flex flex-col overflow-hidden">
        {/* Guest / Unauthenticated Sign-In Gate (Charcoal & Terracotta) */}
        {!isSignedUp ? (
          <div className="w-full min-h-[540px] bg-[#111318] p-6 sm:p-8 flex flex-col items-center justify-center text-center gap-6 relative animate-fadeIn">
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                soundManager.playTap();
                onClose();
              }}
              aria-label="Close Sign-In Gate"
              className="absolute top-4 right-4 w-9 h-9 rounded-full bg-[#181B22] border border-[#272B36] text-[#D1D5DB] hover:text-white hover:bg-[#222630] flex items-center justify-center transition-colors cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>

            {/* Top Lock Icon Badge */}
            <div className="w-16 h-16 rounded-xl bg-[#3A190A] border border-[#8A4423] text-[#FB923C] flex items-center justify-center">
              <Lock className="w-7 h-7" />
            </div>

            {/* Heading & Description */}
            <div className="space-y-3 max-w-xs">
              <h3 className="font-['Domine',serif] text-2xl font-bold text-white leading-tight text-balance">
                Sign In to View Full Accuracy &amp; Daily Graph
              </h3>
              <p className="text-sm text-[#D1D5DB] leading-relaxed text-pretty">
                Track your solved questions, accuracy graph, mistake recovery curves &amp; exam readiness score without ever losing your progress.
              </p>
            </div>

            {/* Primary & Secondary Actions */}
            <div className="w-full max-w-xs flex flex-col items-center gap-3">
              <button
                type="button"
                onClick={() => {
                  soundManager.playTap();
                  onClose();
                  if (onOpenAuth) {
                    onOpenAuth();
                  }
                }}
                className="w-full py-3 px-4 rounded-full bg-[#C2410C] hover:bg-[#9A3412] text-white font-semibold text-sm flex items-center justify-center gap-2 transition-colors active:scale-[0.99] cursor-pointer"
              >
                <LogIn className="w-4 h-4 shrink-0" />
                <span>Sign Up / Sign In with Google</span>
                <ArrowRight className="w-4 h-4 shrink-0" />
              </button>

              <button
                type="button"
                onClick={() => {
                  soundManager.playTap();
                  onClose();
                }}
                className="py-1.5 px-3 text-sm font-semibold text-white hover:text-[#FB923C] transition-colors cursor-pointer"
              >
                Maybe Later
              </button>
            </div>

            {/* Bottom Trust Signals */}
            <div className="flex flex-wrap items-center justify-center gap-5 pt-2">
              <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#D1D5DB]">
                <CheckCircle2 className="w-3.5 h-3.5 text-[#2DD4BF] shrink-0" />
                <span>Auto Cloud Backup</span>
              </span>
              <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#D1D5DB]">
                <CheckCircle2 className="w-3.5 h-3.5 text-[#2DD4BF] shrink-0" />
                <span>Daily History Saved</span>
              </span>
            </div>
          </div>
        ) : (
        <div className="flex flex-col flex-1 min-h-0">
          {/* Modal Header */}
          <header className="px-4 sm:px-5 pt-4 pb-2 bg-[#111318] flex items-start justify-between gap-3 shrink-0">
            <div className="flex items-start gap-3 min-w-0">
              <div className="w-11 h-11 rounded-xl bg-[#3A190A] border border-[#8A4423] text-[#FB923C] flex items-center justify-center shrink-0">
                <BarChart3 className="w-5 h-5" />
              </div>
              <div className="min-w-0">
                <h2
                  id="user-stats-dark-title"
                  className="font-['Domine',serif] text-lg font-bold text-white leading-tight text-balance"
                >
                  Performance &amp; Daily Analytics
                </h2>
                <p className="text-xs text-[#9CA3AF] mt-0.5 leading-snug text-pretty">
                  Detailed accuracy trends, solved counts &amp; monthly progress
                </p>
              </div>
            </div>

            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                soundManager.playTap();
                onClose();
              }}
              aria-label="Close Analytics Modal"
              className="w-9 h-9 rounded-full bg-[#181B22] border border-[#272B36] text-[#D1D5DB] hover:text-white hover:bg-[#222630] flex items-center justify-center transition-colors shrink-0 cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </header>

          {/* Scrollable Body */}
          <div className="flex-1 overflow-y-auto px-4 sm:px-5 pt-2 pb-[max(1.5rem,env(safe-area-inset-bottom))] space-y-4 no-scrollbar">
            {/* Time Window Selector */}
            <section className="bg-[#181B22] border border-[#272B36] rounded-xl p-2 flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 pl-1.5 min-w-0">
                <Calendar className="w-4 h-4 text-[#FB923C] shrink-0" />
                <span className="text-xs font-semibold text-[#D1D5DB] truncate">Time Window:</span>
              </div>
              <div className="flex items-center gap-1 shrink-0">
                {([7, 14, 30] as const).map(range => (
                  <button
                    key={range}
                    type="button"
                    onClick={() => {
                      soundManager.playTap();
                      setTimeRange(range);
                    }}
                    className={`px-2.5 sm:px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap ${
                      timeRange === range
                        ? 'bg-[#C2410C] text-white'
                        : 'text-[#D1D5DB] hover:text-white hover:bg-[#222630]'
                    }`}
                  >
                    Last {range}d
                  </button>
                ))}
              </div>
            </section>

            {/* 2x2 KPI Summary Grid */}
            <section className="grid grid-cols-2 gap-2.5 items-stretch">
              {/* 1. Total Solved */}
              <article className="bg-[#181B22] border border-[#272B36] rounded-xl p-3 flex flex-col justify-between gap-1.5">
                <div className="flex items-center justify-between gap-1">
                  <span className="text-[11px] font-semibold uppercase tracking-wider text-[#9CA3AF]">
                    Total Solved
                  </span>
                  <Target className="w-4 h-4 text-[#FB923C] shrink-0" />
                </div>
                <span className="font-['Domine',serif] text-2xl font-bold text-white tabular-nums leading-tight">
                  {stats.totalSolved.toLocaleString()}
                </span>
                <span className="font-mono text-xs font-semibold text-[#FB923C] tabular-nums">
                  {(player.pyqScore || 0).toLocaleString()} PYQ pts
                </span>
              </article>

              {/* 2. Accuracy */}
              <article className="bg-[#181B22] border border-[#272B36] rounded-xl p-3 flex flex-col justify-between gap-1.5">
                <div className="flex items-center justify-between gap-1">
                  <span className="text-[11px] font-semibold uppercase tracking-wider text-[#9CA3AF]">
                    Accuracy
                  </span>
                  <Award className="w-4 h-4 text-[#2DD4BF] shrink-0" />
                </div>
                <span className="font-['Domine',serif] text-2xl font-bold text-[#2DD4BF] tabular-nums leading-tight">
                  {stats.overallAccuracy}%
                </span>
                <div className="flex items-center gap-1 text-xs font-semibold text-[#D1D5DB]">
                  <TrendingUp className="w-3.5 h-3.5 text-[#FB923C] shrink-0" />
                  <span className="tabular-nums truncate">
                    {stats.overallAccuracy >= 80 ? 'Cutoff Cleared' : 'Target: 80%+'}
                  </span>
                </div>
              </article>

              {/* 3. Right / Wrong */}
              <article className="bg-[#181B22] border border-[#272B36] rounded-xl p-3 flex flex-col justify-between gap-1.5">
                <div className="flex items-center justify-between gap-1">
                  <span className="text-[11px] font-semibold uppercase tracking-wider text-[#9CA3AF]">
                    Right / Wrong
                  </span>
                  <CheckCircle2 className="w-4 h-4 text-[#FB923C] shrink-0" />
                </div>
                <div className="font-['Domine',serif] text-lg font-bold tabular-nums leading-tight flex items-baseline gap-1">
                  <span className="text-[#2DD4BF]">{stats.totalCorrect.toLocaleString()}</span>
                  <span className="text-[#9CA3AF] font-normal">/</span>
                  <span className="text-[#F87171]">{stats.totalWrong.toLocaleString()}</span>
                </div>
                <div className="w-full h-1.5 rounded-full bg-[#331517] overflow-hidden">
                  <div
                    className="h-full bg-[#2DD4BF] rounded-full transition-all duration-500"
                    style={{ width: `${Math.min(100, Math.max(0, stats.overallAccuracy))}%` }}
                  />
                </div>
              </article>

              {/* 4. Last Month % */}
              <article className="bg-[#181B22] border border-[#272B36] rounded-xl p-3 flex flex-col justify-between gap-1.5">
                <div className="flex items-center justify-between gap-1">
                  <span className="text-[11px] font-semibold uppercase tracking-wider text-[#9CA3AF]">
                    Last Month %
                  </span>
                  {stats.monthOverMonthAccuracyDelta >= 0 ? (
                    <TrendingUp className="w-4 h-4 text-[#2DD4BF] shrink-0" />
                  ) : (
                    <TrendingDown className="w-4 h-4 text-[#F87171] shrink-0" />
                  )}
                </div>
                <span className="font-['Domine',serif] text-2xl font-bold text-white tabular-nums leading-tight">
                  {stats.lastMonthAccuracy}%
                </span>
                <span
                  className={`text-xs font-semibold tabular-nums ${
                    stats.monthOverMonthAccuracyDelta >= 0 ? 'text-[#2DD4BF]' : 'text-[#F87171]'
                  }`}
                >
                  {stats.monthOverMonthAccuracyDelta >= 0
                    ? `+${stats.monthOverMonthAccuracyDelta}% vs last mo`
                    : `${stats.monthOverMonthAccuracyDelta}% vs last mo`}
                </span>
              </article>
            </section>

            {/* Daily Accuracy & Volume Graph */}
            <section className="bg-[#181B22] border border-[#272B36] rounded-xl p-3.5 space-y-3">
              <div className="flex items-start justify-between gap-2 flex-wrap">
                <div className="flex items-start gap-2 min-w-0">
                  <TrendingUp className="w-4 h-4 text-[#FB923C] shrink-0 mt-0.5" />
                  <div className="flex flex-col min-w-0">
                    <h3 className="text-sm font-semibold text-white leading-snug">
                      Daily Accuracy &amp; Volume Graph
                    </h3>
                    <span className="text-[11px] font-semibold text-[#9CA3AF]">
                      (Last {timeRange} Days)
                    </span>
                  </div>
                </div>
                <div className="flex items-center gap-3 shrink-0 pt-0.5">
                  <div className="inline-flex items-center gap-1.5">
                    <span className="w-2.5 h-1 rounded-full bg-[#FB923C]" />
                    <span className="text-[11px] font-semibold text-[#FB923C]">Accuracy %</span>
                  </div>
                  <div className="inline-flex items-center gap-1.5">
                    <span className="w-2 h-2 rounded-full border border-[#D1D5DB]" />
                    <span className="text-[11px] font-semibold text-[#D1D5DB]">Questions</span>
                  </div>
                </div>
              </div>

              {/* Inner Chart Surface */}
              <div className="bg-[#0A0B0E] border border-[#272B36] rounded-xl p-3 space-y-2.5 select-none">
                {/* Benchmark Pill & 80% */}
                <div className="flex items-center justify-between gap-2">
                  <span className="inline-flex items-center gap-1 px-2 py-1 rounded-md bg-[#3A190A] border border-[#8A4423] text-[#FB923C] text-[11px] font-semibold">
                    <Target className="w-3 h-3 shrink-0" />
                    <span>Cutoff Benchmark (80%)</span>
                  </span>
                  <span className="font-mono text-[11px] font-semibold text-[#FB923C] tabular-nums">
                    80%
                  </span>
                </div>

                {/* Selected / Hovered Day Breakdown Card */}
                {darkActivePoint && (
                  <div className="flex justify-end">
                    <div className="w-48 bg-[#111318] border border-[#8A4423] rounded-lg p-2.5 space-y-1">
                      <div className="flex items-center justify-between border-b border-[#272B36] pb-1">
                        <div className="flex items-center gap-1.5">
                          <Calendar className="w-3 h-3 text-[#FB923C] shrink-0" />
                          <span className="text-xs font-semibold text-white">
                            {formatShortDate(darkActivePoint.date)}
                          </span>
                        </div>
                        <span className="font-mono text-xs font-semibold text-[#FB923C] tabular-nums">
                          {darkActivePoint.solved > 0 ? `${darkActivePoint.accuracy}%` : '0%'}
                        </span>
                      </div>
                      <div className="flex items-center justify-between text-[11px] font-semibold">
                        <span className="text-[#9CA3AF]">Solved:</span>
                        <span className="text-white tabular-nums">{darkActivePoint.solved} questions</span>
                      </div>
                      <div className="flex items-center justify-between text-[11px] font-semibold">
                        <span className="text-[#2DD4BF]">Correct:</span>
                        <span className="font-mono text-[#2DD4BF] tabular-nums">{darkActivePoint.correct}</span>
                      </div>
                      <div className="flex items-center justify-between text-[11px] font-semibold">
                        <span className="text-[#F87171]">Wrong:</span>
                        <span className="font-mono text-[#F87171] tabular-nums">{darkActivePoint.wrong}</span>
                      </div>
                      {darkActivePoint.avgResponseMs ? (
                        <div className="flex items-center justify-between border-t border-[#272B36] pt-1 text-[11px] font-semibold">
                          <span className="text-[#9CA3AF]">Avg Speed:</span>
                          <span className="font-mono text-[#FB923C] tabular-nums">
                            {(darkActivePoint.avgResponseMs / 1000).toFixed(1)}s
                          </span>
                        </div>
                      ) : null}
                    </div>
                  </div>
                )}

                {/* SVG Volume Bars + Accuracy Curve */}
                <div className="w-full overflow-hidden">
                  <svg
                    viewBox="0 0 320 124"
                    className="w-full h-auto block overflow-visible"
                    role="img"
                    aria-label={`${timeRange}-day daily accuracy and question volume chart`}
                  >
                    <defs>
                      <linearGradient id="charcoalAccArea" x1="0" y1="0" x2="0" y2="1">
                        <stop offset="0%" stopColor="#FB923C" stopOpacity="0.28" />
                        <stop offset="100%" stopColor="#FB923C" stopOpacity="0" />
                      </linearGradient>
                    </defs>

                    {/* Horizontal Grid Lines */}
                    <line x1="0" y1="14" x2="320" y2="14" stroke="#272B36" strokeWidth="1" />
                    <line x1="0" y1="34" x2="320" y2="34" stroke="#8A4423" strokeWidth="1" strokeDasharray="4 4" />
                    <line x1="0" y1="64" x2="320" y2="64" stroke="#272B36" strokeWidth="1" />
                    <line x1="0" y1="114" x2="320" y2="114" stroke="#272B36" strokeWidth="1" />

                    {/* Y-Axis Labels */}
                    <text x="2" y="11" fill="#9CA3AF" fontSize="9" fontFamily="JetBrains Mono, monospace">
                      100%
                    </text>
                    <text x="2" y="61" fill="#9CA3AF" fontSize="9" fontFamily="JetBrains Mono, monospace">
                      50%
                    </text>
                    <text x="2" y="111" fill="#9CA3AF" fontSize="9" fontFamily="JetBrains Mono, monospace">
                      0%
                    </text>

                    {/* Volume Bars */}
                    {darkChartData.points.map((pt, idx) => {
                      const isSelected = darkActiveIdx === idx;
                      return (
                        <rect
                          key={`dbar-${pt.date}-${idx}`}
                          x={pt.barX}
                          y={pt.barY}
                          width={pt.barW}
                          height={pt.barH}
                          rx="3"
                          fill={isSelected || pt.isHighVolume ? '#3A190A' : '#181B22'}
                          stroke={
                            isSelected || pt.isHighVolume
                              ? '#C2410C'
                              : pt.solved > 0
                              ? '#8A4423'
                              : '#3E4454'
                          }
                          strokeWidth={isSelected || pt.isHighVolume ? '1.4' : '1.1'}
                        />
                      );
                    })}

                    {/* Accuracy Area & Smooth Curve */}
                    {darkChartData.areaD && (
                      <path d={darkChartData.areaD} fill="url(#charcoalAccArea)" />
                    )}
                    {darkChartData.lineD && (
                      <path
                        d={darkChartData.lineD}
                        fill="none"
                        stroke="#FB923C"
                        strokeWidth="2.8"
                        strokeLinecap="round"
                        strokeLinejoin="round"
                      />
                    )}

                    {/* Data Dots & Interactive Hit Targets */}
                    {darkChartData.points.map((pt, idx) => {
                      const isSelected = darkActiveIdx === idx;
                      const hitW = darkChartData.points.length > 1 ? 286 / darkChartData.points.length : 286;
                      const showDot =
                        isSelected ||
                        darkChartData.points.length <= 14 ||
                        idx % 2 === 0 ||
                        idx === darkChartData.points.length - 1;

                      return (
                        <g key={`dpt-${pt.date}-${idx}`}>
                          {showDot && (
                            <circle
                              cx={pt.cx}
                              cy={pt.cy}
                              r={isSelected ? 4.2 : 2.8}
                              fill={isSelected ? '#FB923C' : '#0A0B0E'}
                              stroke={isSelected ? '#FFFFFF' : '#FB923C'}
                              strokeWidth={isSelected ? '1.5' : '1.8'}
                              pointerEvents="none"
                            />
                          )}
                          <rect
                            x={pt.cx - hitW / 2}
                            y={6}
                            width={hitW}
                            height={114}
                            fill="transparent"
                            className="cursor-pointer"
                            onMouseEnter={() => setHoveredDayIndex(idx)}
                            onClick={() => {
                              soundManager.playTap();
                              setHoveredDayIndex(idx);
                            }}
                            onTouchStart={() => setHoveredDayIndex(idx)}
                          />
                        </g>
                      );
                    })}
                  </svg>
                </div>

                {/* X-Axis Dates */}
                {darkChartData.points.length > 0 && (
                  <div className="flex items-center justify-between font-mono text-[11px] font-semibold">
                    <span className="text-[#9CA3AF]">
                      {formatShortDate(darkChartData.points[0].date)}
                    </span>
                    <span className="text-[#9CA3AF]">
                      {formatShortDate(darkChartData.points[Math.floor(darkChartData.points.length / 2)].date)}
                    </span>
                    <span className="text-[#FB923C]">
                      Today ({formatShortDate(darkChartData.points[darkChartData.points.length - 1].date)})
                    </span>
                  </div>
                )}
              </div>
            </section>

            {/* Exam Readiness Score */}
            <section className="bg-[#181B22] border border-[#8A4423] rounded-xl p-3.5 flex items-center justify-between gap-3">
              <div className="space-y-1 min-w-0">
                <div className="flex items-center gap-2">
                  <Shield className="w-4 h-4 text-[#FB923C] shrink-0" />
                  <h3 className="text-base font-semibold text-white leading-snug">
                    Exam Readiness Score
                  </h3>
                </div>
                <p className="text-xs text-[#D1D5DB] leading-snug">
                  {stats.examReadinessScore >= 80
                    ? 'Projected 46+/50 in SSC English Tier-1'
                    : 'Target 80+ score for assured Tier-1 cutoff'}
                </p>
              </div>
              <div className="w-16 h-16 rounded-xl bg-[#3A190A] border border-[#8A4423] flex flex-col items-center justify-center shrink-0">
                <span className="font-['Domine',serif] text-lg font-bold text-[#FB923C] tabular-nums leading-none">
                  {stats.examReadinessScore}
                </span>
                <span className="font-mono text-[11px] font-semibold text-[#D1D5DB] tabular-nums mt-0.5">
                  /100
                </span>
              </div>
            </section>

            {/* Pacing & Discipline */}
            <section className="bg-[#181B22] border border-[#272B36] rounded-xl p-3.5 flex items-center justify-between gap-3">
              <div className="space-y-1 min-w-0">
                <div className="flex items-center gap-2">
                  <Zap className="w-4 h-4 text-[#FB923C] shrink-0" />
                  <h3 className="text-base font-semibold text-white leading-snug">
                    Pacing &amp; Discipline
                  </h3>
                </div>
                <p className="text-xs text-[#D1D5DB] tabular-nums">
                  Avg Response:{' '}
                  <span className="font-mono font-semibold text-white">
                    {(stats.averageResponseTimeMs / 1000).toFixed(1)}s
                  </span>{' '}
                  per Q
                </p>
              </div>
              <div className="px-3 py-1.5 rounded-xl bg-[#3A190A] border border-[#8A4423] flex flex-col items-center shrink-0">
                <span className="text-[10px] font-semibold text-[#FB923C] uppercase tracking-wider">
                  Streak
                </span>
                <div className="flex items-center gap-1">
                  <span className="font-['Domine',serif] text-base font-bold text-white tabular-nums">
                    {stats.currentStreak}d
                  </span>
                  <Flame className="w-4 h-4 text-[#FB923C] fill-[#FB923C] shrink-0" />
                </div>
              </div>
            </section>

            {/* Category-Wise Mastery Breakdown */}
            <section className="bg-[#181B22] border border-[#272B36] rounded-xl p-3.5 space-y-3">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2 min-w-0">
                  <BookOpen className="w-4 h-4 text-[#FB923C] shrink-0" />
                  <h3 className="text-sm font-semibold text-white leading-snug">
                    Category-Wise Mastery Breakdown
                  </h3>
                </div>
                <span className="text-xs font-semibold text-[#FB923C] capitalize shrink-0">
                  Best: {bestCategoryLabel}
                </span>
              </div>

              <div className="space-y-2.5">
                {(['synonyms', 'antonyms', 'ows', 'idioms'] as QuestionCategory[]).map(cat => {
                  const catData = stats.categoryBreakdown[cat];
                  const meta = getCategoryLabel(cat);
                  const acc = catData.solved > 0 ? catData.accuracy : 75;
                  const CatIcon =
                    cat === 'synonyms'
                      ? BookOpen
                      : cat === 'antonyms'
                      ? RefreshCw
                      : cat === 'ows'
                      ? Target
                      : Lightbulb;

                  return (
                    <article
                      key={cat}
                      className="bg-[#111318] border border-[#272B36] rounded-xl p-3 space-y-2"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex items-center gap-2 min-w-0">
                          <CatIcon className="w-4 h-4 text-[#FB923C] shrink-0" />
                          <span className="text-sm sm:text-base font-semibold text-white truncate">
                            {meta.name}
                          </span>
                        </div>
                        <span className="font-mono text-xs font-semibold text-[#FB923C] tabular-nums shrink-0">
                          {acc}% Acc
                        </span>
                      </div>

                      <div className="w-full h-1.5 rounded-full bg-[#181B22] overflow-hidden">
                        <div
                          className={`h-full rounded-full transition-all duration-500 ${
                            acc >= 80
                              ? 'bg-[#2DD4BF]'
                              : acc >= 60
                              ? 'bg-[#FB923C]'
                              : 'bg-[#F87171]'
                          }`}
                          style={{ width: `${Math.min(100, Math.max(0, acc))}%` }}
                        />
                      </div>

                      <div className="flex items-center justify-between text-[11px] font-semibold tabular-nums">
                        <span className="text-[#9CA3AF]">
                          {catData.solved.toLocaleString()} attempted
                        </span>
                        <span className="text-[#FB923C]">
                          {catData.masteredCount} Mastered
                        </span>
                      </div>
                    </article>
                  );
                })}
              </div>
            </section>

            {/* Bottom Action Buttons */}
            {(onNavigateToPractice || onNavigateToMistakes) && (
              <footer className="grid grid-cols-2 gap-2.5 pt-0.5">
                {onNavigateToPractice && (
                  <button
                    type="button"
                    onClick={() => {
                      soundManager.playTap();
                      onClose();
                      onNavigateToPractice();
                    }}
                    className={`${
                      onNavigateToMistakes ? '' : 'col-span-2'
                    } py-3 px-3 rounded-xl bg-[#C2410C] hover:bg-[#9A3412] text-white font-semibold text-xs sm:text-sm flex items-center justify-center gap-1.5 transition-colors active:scale-[0.99] cursor-pointer`}
                  >
                    <Target className="w-4 h-4 shrink-0" />
                    <span>Drill Next PYQs</span>
                    <ArrowRight className="w-4 h-4 shrink-0" />
                  </button>
                )}

                {onNavigateToMistakes && (
                  <button
                    type="button"
                    onClick={() => {
                      soundManager.playTap();
                      onClose();
                      onNavigateToMistakes();
                    }}
                    className={`${
                      onNavigateToPractice ? '' : 'col-span-2'
                    } py-3 px-3 rounded-xl bg-[#181B22] border border-[#DC2626] text-[#F87171] hover:bg-[#331517] font-semibold text-xs sm:text-sm flex items-center justify-center gap-1.5 transition-colors active:scale-[0.99] cursor-pointer`}
                  >
                    <Bookmark className="w-4 h-4 shrink-0" />
                    <span>Mistake Vault</span>
                  </button>
                )}
              </footer>
            )}
          </div>
        </div>
        )}
      </div>
    </div>
  );
};
