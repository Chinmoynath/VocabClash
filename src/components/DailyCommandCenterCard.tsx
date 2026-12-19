import React, { useState, useEffect } from 'react';
import { 
  ChevronRight, 
  CheckCircle2, 
} from 'lucide-react';
import { User as FirebaseUser } from 'firebase/auth';
import { PlayerProfile, DailyStreakState, SavedWord, QuestionCategory } from '../types';
import { 
  getDailyStudySummary, 
  DailyStudySummary, 
} from '../services/dailyCommandCenterService';
import { trackNextBestActionView, trackNextBestActionClick } from '../services/analyticsService';
import { soundManager } from '../utils/audio';
import { SscTop100Category } from '../data/sscTop100';

interface DailyCommandCenterCardProps {
  player: PlayerProfile;
  dailyStreak: DailyStreakState;
  savedWords: SavedWord[];
  currentUser?: FirebaseUser | null;
  isLoadingProfile?: boolean;
  onStartDueRevision: (dueWords: SavedWord[]) => void;
  onNavigateTab?: (tab: 'arena' | 'practice' | 'leaderboard' | 'mistakes' | 'ai_coach') => void;
  onStartMatchmaking?: (mode: '1v1_ranked' | 'quick_duel' | 'daily_challenge') => void;
  onSelectCategory?: (category: QuestionCategory | 'mixed') => void;
  onStartSscTop100Drill?: (category: SscTop100Category, resumeIndex?: number) => void;
}

export const DailyCommandCenterCard: React.FC<DailyCommandCenterCardProps> = ({
  player,
  dailyStreak,
  savedWords,
  currentUser,
  isLoadingProfile = false,
  onStartDueRevision,
  onNavigateTab,
  onStartMatchmaking,
  onSelectCategory,
  onStartSscTop100Drill,
}) => {
  const resolvedUid = currentUser?.uid ?? null;
  const [summary, setSummary] = useState<DailyStudySummary>(() => 
    getDailyStudySummary(player, dailyStreak, savedWords, !!currentUser, resolvedUid)
  );

  // Sync on prop changes or custom system events
  useEffect(() => {
    const refresh = () => {
      setSummary(getDailyStudySummary(player, dailyStreak, savedWords, !!currentUser, resolvedUid));
    };

    refresh();
    window.addEventListener('user-stats-updated', refresh);
    window.addEventListener('daily-target-updated', refresh);
    window.addEventListener('daily-challenge-updated', refresh);
    return () => {
      window.removeEventListener('user-stats-updated', refresh);
      window.removeEventListener('daily-target-updated', refresh);
      window.removeEventListener('daily-challenge-updated', refresh);
    };
  }, [player, dailyStreak, savedWords, currentUser, resolvedUid]);

  // Track Next Best Action View in GA4 once per session / action type
  useEffect(() => {
    if (summary.nextBestAction) {
      trackNextBestActionView(summary.nextBestAction.type, summary.nextBestAction.priority);
    }
  }, [summary.nextBestAction.type]);

  const action = summary.nextBestAction;

  const handleActionClick = () => {
    soundManager.playTap();
    trackNextBestActionClick(action.type, action.priority);

    if (action.type === 'due_mistakes') {
      if (summary.dueSavedWords && summary.dueSavedWords.length > 0) {
        onStartDueRevision(summary.dueSavedWords);
      } else {
        if (onNavigateTab) onNavigateTab('practice');
      }
    } else if (action.type === 'resume_top100') {
      if (action.data?.top100Category && onStartSscTop100Drill) {
        onStartSscTop100Drill(action.data.top100Category, (action.data.top100Progress || 1) - 1);
      } else if (onNavigateTab) {
        onNavigateTab('practice');
      }
    } else if (action.type === 'daily_goal') {
      if (onNavigateTab) onNavigateTab('practice');
    } else if (action.type === 'weakest_area') {
      if (action.data?.category && onSelectCategory) {
        onSelectCategory(action.data.category);
      }
      if (onNavigateTab) onNavigateTab('practice');
    } else {
      if (onNavigateTab) onNavigateTab('practice');
    }
  };

  const target = summary.dailyTarget;

  return (
    <div 
      id="daily-command-center"
      className="bg-white dark:bg-[#12151C] border border-[#E5E0D8] dark:border-[#1F2430] rounded-2xl p-4 sm:p-4 shadow-[0_1px_3px_rgba(15,23,42,0.04)] dark:shadow-none relative overflow-hidden transition-all"
    >
      <div className="flex flex-col gap-3">
        {/* Row 1: Greeting & Next Step Badge */}
        <div className="flex items-center justify-between gap-2">
          {isLoadingProfile ? (
            <div className="h-5 w-36 sm:w-44 bg-[#F3EFE9] dark:bg-[#1A1F2B] rounded-md animate-pulse" />
          ) : (
            <h2 className="text-[17px] sm:text-lg font-bold text-[#111318] dark:text-[#F8FAFC] tracking-tight truncate">
              {summary.greeting}, <span className="text-[#111318] dark:text-[#F8FAFC] font-bold">{summary.userName}</span>
            </h2>
          )}
          <span className="text-[10px] font-bold uppercase tracking-wider text-[#003733] bg-[#F0FDFA] border border-[#99F6E4] px-2.5 py-0.5 rounded-full dark:text-[#2DD4BF] dark:bg-[#0B2524] dark:border-[#0F766E]/60 shrink-0">
            {action.badge || 'NEXT BEST ACTION'}
          </span>
        </div>

        {/* Row 2: Action Details & Main Action CTA (Side-by-Side on phone and desktop) */}
        <div className="flex flex-row items-center justify-between gap-2.5 sm:gap-3 bg-[#FAF8F5] dark:bg-[#171B24] border border-[#F3EFE9] dark:border-[#232936] rounded-xl p-3">
          {/* Action Details */}
          <div className="flex items-center gap-2.5 sm:gap-3 min-w-0 flex-1">
            <div className="w-10 h-10 rounded-xl bg-[#FFF7ED] border border-[#FED7CC] text-[#C2410C] dark:bg-[#2B160C] dark:border-[#7C2D12]/60 dark:text-[#FB923C] flex items-center justify-center text-lg sm:text-xl shrink-0 shadow-xs">
              {action.icon}
            </div>
            <div className="min-w-0 flex-1">
              <h3 className="font-bold text-sm text-[#111318] dark:text-[#F8FAFC] tracking-tight leading-snug truncate">
                {action.title}
              </h3>
              <p className="text-xs text-[#374151] dark:text-[#94A3B8] tabular-nums truncate mt-0.5">
                {action.subtitle}
              </p>
            </div>
          </div>

          {/* Primary CTA Button */}
          <button
            onClick={handleActionClick}
            className="shrink-0 bg-[#C2410C] hover:bg-[#9A3412] active:bg-[#702100] text-white border border-[#C2410C] shadow-xs dark:bg-[#C8430D] dark:hover:bg-[#D94E14] dark:active:bg-[#B03808] dark:text-white dark:border-[#C8430D] dark:shadow-none px-4 sm:px-5 py-2 sm:py-2.5 rounded-xl dark:rounded-full font-bold text-xs sm:text-sm tracking-wide active:scale-[0.98] transition-all cursor-pointer group flex items-center justify-center gap-1 sm:gap-1.5 whitespace-nowrap"
          >
            <span>Start</span>
            <ChevronRight className="w-3.5 h-3.5 sm:w-4 sm:h-4 text-white shrink-0 transition-transform animate-arrow-nudge group-hover:translate-x-1" />
          </button>
        </div>

        {/* Row 3: Strongest & Weakest Category Strip */}
        <div className="flex flex-wrap items-center justify-between sm:justify-start gap-x-3 gap-y-1 pt-2.5 border-t border-[#E5E0D8] dark:border-[#1F2430] text-xs">
          {/* Strongest Area */}
          {summary.strongestCategory && summary.strongestCategoryLabel && (
            <button
              onClick={() => {
                if (summary.strongestCategory && onSelectCategory) {
                  onSelectCategory(summary.strongestCategory);
                }
                if (onNavigateTab) onNavigateTab('practice');
              }}
              className="inline-flex items-center gap-1 text-[#374151] hover:text-[#111318] dark:text-[#94A3B8] dark:hover:text-[#F8FAFC] transition-colors cursor-pointer"
              title="Practice strongest category"
            >
              <span className="text-[#374151] dark:text-[#94A3B8] font-medium">Strongest:</span>
              <span className="font-semibold text-[#0F766E] dark:text-[#2DD4BF]">{summary.strongestCategoryLabel}</span>
              {typeof summary.strongestAccuracy === 'number' && summary.strongestAccuracy > 0 && (
                <span className="text-[#0F766E] dark:text-[#2DD4BF] font-semibold font-daybreak-mono text-[11px]">({summary.strongestAccuracy}%)</span>
              )}
            </button>
          )}

          {/* Divider */}
          {summary.strongestCategory && summary.weakestCategory && (
            <span className="text-[#D1C7B8] dark:text-[#334155] select-none hidden sm:inline">•</span>
          )}

          {/* Weakest Area */}
          {summary.weakestCategory && summary.weakestCategoryLabel && (
            <button
              onClick={() => {
                if (summary.weakestCategory && onSelectCategory) {
                  onSelectCategory(summary.weakestCategory);
                }
                if (onNavigateTab) onNavigateTab('practice');
              }}
              className="inline-flex items-center gap-1 text-[#374151] hover:text-[#111318] dark:text-[#94A3B8] dark:hover:text-[#F8FAFC] transition-colors cursor-pointer"
              title="Train weakest category"
            >
              <span className="text-[#374151] dark:text-[#94A3B8] font-medium">Weakest:</span>
              <span className="font-semibold text-[#B91C1C] dark:text-[#F87171]">{summary.weakestCategoryLabel}</span>
              {typeof summary.weakestAccuracy === 'number' && summary.weakestAccuracy > 0 && (
                <span className="text-[#B91C1C] dark:text-[#F87171] font-semibold font-daybreak-mono text-[11px]">({summary.weakestAccuracy}%)</span>
              )}
            </button>
          )}

          {/* Spaced repetition mastery queue (compact) */}
          {summary.masteryStats.total > 0 && (
            <>
              <span className="text-[#D1C7B8] dark:text-[#334155] select-none hidden sm:inline">•</span>
              <button
                onClick={() => onNavigateTab && onNavigateTab('mistakes')}
                className="hidden sm:inline-flex items-center gap-1 text-[#6B7280] hover:text-[#111318] dark:text-[#94A3B8] dark:hover:text-[#F8FAFC] transition-colors cursor-pointer"
                title="View Mistake Vault"
              >
                <span>{summary.masteryStats.learning} learning</span>
                {summary.masteryStats.mastered > 0 && (
                  <span className="text-[#0F766E] dark:text-[#2DD4BF] font-daybreak-mono">· {summary.masteryStats.mastered} mastered</span>
                )}
              </button>
            </>
          )}
        </div>
      </div>
    </div>
  );
};
