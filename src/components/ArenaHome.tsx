import React, { useState, useEffect, useRef } from 'react';
import { 
  Swords, 
  Zap, 
  Flame, 
  Award, 
  Sparkles, 
  ChevronRight,
  Users, 
  TrendingUp, 
  Clock, 
  CheckCircle2,
  Filter,
  Crown,
  ShieldCheck,
  Play,
  Cloud,
  LogIn,
  BookOpen,
  RotateCcw
} from 'lucide-react';
import { PlayerProfile, Question, QuestionCategory, ExamType, UserSubscription, DailyStreakState } from '../types';
import { soundManager } from '../utils/audio';
import { ADS_ENABLED } from '../utils/adManager';
import { User as FirebaseUser } from 'firebase/auth';
import { AdSenseUnit } from './AdSenseUnit';
import { ADSENSE_BANNER_SLOT } from '../services/adSenseService';
import { DailyTargetCard } from './DailyTargetCard';
import { CadreRankCard } from './CadreRankCard';
import { DailyCommandCenterCard } from './DailyCommandCenterCard';
import { OneVsOneArenaCard } from './OneVsOneArenaCard';
import { DailyChallengeCard } from './DailyChallengeCard';
import { Top100HomeCard } from './Top100HomeCard';
import { SscTop100Category } from '../data/sscTop100';
import { 
  EXAM_FAMILY_PILLS, 
  EXAM_FAMILY_SUB_TAGS, 
  normalizeFilterToFamily, 
  getExamFilterDisplayName 
} from '../utils/examFamilyUtils';
import { SavedWord } from '../types';
import { isItemMistake } from '../utils/vaultManager';

interface ArenaHomeProps {
  player: PlayerProfile;
  subscription: UserSubscription;
  subscriptionHydrated?: boolean;
  dailyStreak: DailyStreakState;
  savedWords?: SavedWord[];
  selectedCategory: QuestionCategory | 'mixed';
  selectedExam: ExamType;
  currentUser?: FirebaseUser | null;
  isAdmin?: boolean;
  isLoadingProfile?: boolean;
  onSelectCategory: (cat: QuestionCategory | 'mixed') => void;
  onSelectExam: (exam: ExamType) => void;
  onStartMatchmaking: (mode: '1v1_ranked' | 'quick_duel' | 'daily_challenge') => void;
  onOpenPlayModeSelector: () => void;
  onOpenFriendLobby: () => void;
  onOpenMistakeQuiz?: () => void;
  onOpenPremium: () => void;
  onOpenStreak: () => void;
  onOpenProfile?: () => void;
  onOpenEditProfile?: () => void;
  onOpenTour?: () => void;
  onOpenAppGuide?: () => void;
  onNavigateTab?: (tab: 'arena' | 'practice' | 'leaderboard' | 'mistakes' | 'ai_coach') => void;
  onRewardLP: (lpDelta: number, reason: string) => void;
  onTriggerTestAd: () => void;
  onStartSscTop100Drill?: (category: SscTop100Category, resumeIndex?: number) => void;
  onOpenTop100?: () => void;
  onStartDueRevision?: (dueWords: SavedWord[]) => void;
  onSaveMistakeToVault?: (question: Question) => void;
  onToggleBookmarkQuestion?: (question: Question) => void;
  onDailyChallengeLpUpdated?: () => void;
  onDailyChallengeCompleted?: () => void;
}

export const ArenaHome: React.FC<ArenaHomeProps> = ({
  player,
  subscription,
  subscriptionHydrated = true,
  dailyStreak,
  savedWords = [],
  selectedCategory,
  selectedExam,
  currentUser,
  isAdmin = false,
  isLoadingProfile = false,
  onSelectCategory,
  onSelectExam,
  onStartMatchmaking,
  onOpenPlayModeSelector,
  onOpenFriendLobby,
  onOpenMistakeQuiz,
  onOpenPremium,
  onOpenStreak,
  onOpenProfile,
  onOpenEditProfile,
  onOpenTour,
  onOpenAppGuide,
  onNavigateTab,
  onRewardLP,
  onTriggerTestAd,
  onStartSscTop100Drill,
  onOpenTop100,
  onStartDueRevision,
  onSaveMistakeToVault,
  onToggleBookmarkQuestion,
  onDailyChallengeLpUpdated,
  onDailyChallengeCompleted,
}) => {
  // Current selected exam family
  const activeFamily = normalizeFilterToFamily(selectedExam);
  const mistakeCount = savedWords.filter(isItemMistake).length;

  return (
    <div className="p-3.5 sm:p-5 lg:p-6 space-y-4 max-w-7xl mx-auto w-full pb-8">
      
      {/* Main Responsive Grid: 1-Column on Mobile, 2-Column Dashboard on Desktop/Laptop */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 lg:gap-6 items-start">
        
        {/* LEFT COLUMN: Daily Command Center, Duel Actions, Exam Selector, Categories, Quick Modes (7 Cols on Desktop) */}
        <div className="order-1 lg:col-span-7 xl:col-span-7 space-y-4">
          
          {/* Personal Daily Command Center (Today's Next Best Action) */}
          <DailyCommandCenterCard
            player={player}
            currentUser={currentUser}
            dailyStreak={dailyStreak}
            savedWords={savedWords}
            isLoadingProfile={isLoadingProfile}
            onStartDueRevision={(dueWords) => {
              if (onStartDueRevision) {
                onStartDueRevision(dueWords);
              } else if (onNavigateTab) {
                onNavigateTab('mistakes');
              }
            }}
            onNavigateTab={onNavigateTab}
            onStartMatchmaking={onStartMatchmaking}
            onSelectCategory={onSelectCategory}
            onStartSscTop100Drill={onStartSscTop100Drill}
          />

          {/* Target Govt Exam Filter Pills */}
          <div className="space-y-2 bg-white dark:bg-[#12151C] border border-[#E2E8F0] dark:border-[#1F2430] rounded-2xl p-3.5 shadow-[0_1px_3px_rgba(15,23,42,0.04)] dark:shadow-none">
            <div className="flex items-center justify-between text-xs text-[#475569] dark:text-[#E2E8F0] font-semibold px-0.5">
              <span className="flex items-center gap-1.5">
                <Filter className="w-3.5 h-3.5 text-[#9B2F00] dark:text-[#FB923C]" />
                Target Govt Exam
              </span>
              <span className="text-[11px] text-[#64748B] dark:text-[#94A3B8] font-medium">
                {activeFamily === 'all'
                  ? 'All Board PYQs'
                  : activeFamily === 'ssc'
                  ? 'All SSC Exams'
                  : activeFamily === 'dsssb'
                  ? 'All DSSSB Exams'
                  : activeFamily === 'banking'
                  ? 'All Banking Exams'
                  : 'All Defence Exams'}
              </span>
            </div>

            {/* Main Single-Row Slidable Pills (Phone Slidable, No 2 Rows) */}
            <div className="flex items-center gap-2 overflow-x-auto pb-1 no-scrollbar text-xs pt-0.5">
              {EXAM_FAMILY_PILLS.map(pill => {
                const isFamilyActive = (pill.id === 'ALL' && activeFamily === 'all') || (pill.family && activeFamily === pill.family);
                return (
                  <button
                    key={pill.id}
                    id={`exam-family-pill-${pill.id.toLowerCase()}`}
                    onClick={() => {
                      soundManager.playTap();
                      onSelectExam(pill.id);
                    }}
                    className={`px-3.5 py-1.5 rounded-full whitespace-nowrap transition-all border text-xs font-semibold cursor-pointer shrink-0 ${
                      isFamilyActive
                        ? 'bg-[#9B2F00] text-white border-[#9B2F00] shadow-xs dark:bg-[#C8430D] dark:text-white dark:border-[#C8430D] dark:shadow-none dark:font-bold'
                        : 'bg-[#F1F5F9] text-[#475569] hover:bg-[#E2E8F0] hover:text-[#0F172A] border-transparent dark:bg-[#171B24] dark:text-[#94A3B8] dark:hover:bg-[#1E2430] dark:hover:text-[#F8FAFC] dark:border-[#262C3A] dark:font-medium'
                    }`}
                  >
                    <span>{pill.label}</span>
                  </button>
                );
              })}
            </div>

            {/* Subtle non-touchable preview tags (Compact, no extra vertical bloat) */}
            {activeFamily !== 'all' && EXAM_FAMILY_SUB_TAGS[activeFamily]?.length > 0 && (
              <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar pt-0.5 text-[#64748B] dark:text-[#94A3B8] select-none pointer-events-none">
                <span className="text-[#64748B] dark:text-[#64748B] font-semibold shrink-0 text-[10px] uppercase tracking-wider">Includes:</span>
                <div className="flex items-center gap-1 overflow-x-auto no-scrollbar">
                  {EXAM_FAMILY_SUB_TAGS[activeFamily].map((tag, idx) => (
                    <span
                      key={idx}
                      className="px-2 py-0.5 rounded-md bg-[#F8FAFC] border border-[#E2E8F0] text-[#475569] dark:bg-[#171B24] dark:border-[#262C3A] dark:text-[#CBD5E1] font-medium text-[10px] whitespace-nowrap shrink-0"
                    >
                      {tag}
                    </span>
                  ))}
                </div>
              </div>
            )}
          </div>

          {/* Hero Action: 1v1 Live Arena Card with 30-Day Stats */}
          <div className="space-y-3 dark:space-y-2.5 pt-1">
            <OneVsOneArenaCard
              player={player}
              onStartMatchmaking={onStartMatchmaking}
              onOpenPlayModeSelector={onOpenPlayModeSelector}
              onOpenFriendLobby={onOpenFriendLobby}
            />

            {/* Secondary Quick Modes Grid: Speed Blitz, Play Friend, Review Mistakes */}
            <div className="grid grid-cols-3 gap-2.5 sm:gap-3">
              {/* Play Online Quick Blitz */}
              <button
                type="button"
                onClick={() => {
                  soundManager.playTap();
                  onStartMatchmaking('quick_duel');
                }}
                className="bg-white hover:bg-[#F8FAFC] border border-[#E2E8F0] shadow-[0_1px_2px_rgba(15,23,42,0.04)] dark:bg-[#12151C] dark:hover:bg-[#171B24] dark:border-[#1F2430] dark:hover:border-[#2B3242] dark:shadow-none active:scale-[0.97] p-3 rounded-2xl text-left transition-all flex flex-col justify-between cursor-pointer min-w-0"
              >
                <div className="flex items-center justify-between gap-1 w-full">
                  <span className="w-8 h-8 rounded-lg bg-[#FEF3C7] text-[#B45309] dark:bg-[#2B160C] dark:border dark:border-[#7C2D12]/60 dark:text-[#FB923C] flex items-center justify-center shrink-0">
                    <Zap className="w-4 h-4" />
                  </span>
                  <span className="text-[10px] bg-[#F1F5F9] text-[#475569] dark:bg-[#171B24] dark:text-[#94A3B8] dark:border dark:border-[#262C3A] font-daybreak-mono px-1.5 py-0.5 rounded font-semibold tabular-nums whitespace-nowrap">
                    10 Qs
                  </span>
                </div>
                <div className="mt-2.5 min-w-0">
                  <div className="font-semibold text-xs text-[#0F172A] dark:text-[#F8FAFC] truncate">Speed Blitz</div>
                  <div className="text-[10px] text-[#64748B] dark:text-[#94A3B8] truncate mt-0.5">Instant Queue</div>
                </div>
              </button>

              {/* Play with Friend (6-Digit Room) */}
              <button
                type="button"
                onClick={() => {
                  soundManager.playTap();
                  onOpenFriendLobby();
                }}
                className="bg-white hover:bg-[#F8FAFC] border border-[#E2E8F0] shadow-[0_1px_2px_rgba(15,23,42,0.04)] dark:bg-[#12151C] dark:hover:bg-[#171B24] dark:border-[#1F2430] dark:hover:border-[#2B3242] dark:shadow-none active:scale-[0.97] p-3 rounded-2xl text-left transition-all flex flex-col justify-between cursor-pointer group min-w-0"
              >
                <div className="flex items-center justify-between gap-1 w-full">
                  <span className="w-8 h-8 rounded-lg bg-[#EFF6FF] text-[#0051AF] dark:bg-[#2B160C] dark:border dark:border-[#7C2D12]/60 dark:text-[#FB923C] flex items-center justify-center shrink-0">
                    <Users className="w-4 h-4" />
                  </span>
                  <span className="text-[10px] bg-[#EFF6FF] text-[#0051AF] border-[#DBEAFE] dark:bg-[#171B24] dark:text-[#94A3B8] dark:border-[#262C3A] font-daybreak-mono px-1.5 py-0.5 rounded border font-semibold whitespace-nowrap">
                    6-Digit
                  </span>
                </div>
                <div className="mt-2.5 min-w-0">
                  <div className="font-semibold text-xs text-[#0F172A] dark:text-[#F8FAFC] truncate">Play Friend</div>
                  <div className="text-[10px] text-[#64748B] dark:text-[#94A3B8] truncate mt-0.5">6-Digit Code</div>
                </div>
              </button>

              {/* Review Mistakes (Interactive Option-Based Redemption Quiz) */}
              <button
                type="button"
                id="arena-review-mistakes-btn"
                onClick={() => {
                  soundManager.playTap();
                  if (onOpenMistakeQuiz) {
                    onOpenMistakeQuiz();
                  } else if (onNavigateTab) {
                    onNavigateTab('mistakes');
                  }
                }}
                className="bg-white hover:bg-[#F8FAFC] border border-[#E2E8F0] shadow-[0_1px_2px_rgba(15,23,42,0.04)] dark:bg-[#12151C] dark:hover:bg-[#171B24] dark:border-[#1F2430] dark:hover:border-[#2B3242] dark:shadow-none active:scale-[0.97] p-3 rounded-2xl text-left transition-all flex flex-col justify-between cursor-pointer group min-w-0"
              >
                <div className="flex items-center justify-between gap-1 w-full">
                  <span className="w-8 h-8 rounded-lg bg-[#E6F7F5] border border-[#CCF0EC] text-[#006A63] dark:bg-[#2B160C] dark:border-[#7C2D12]/60 dark:text-[#FB923C] flex items-center justify-center shrink-0">
                    <RotateCcw className="w-4 h-4 transition-transform duration-200 group-hover:-rotate-45" />
                  </span>
                  <span className="text-[10px] font-daybreak-mono px-1.5 py-0.5 rounded border font-semibold tabular-nums whitespace-nowrap bg-[#E6F7F5] text-[#006A63] border-[#CCF0EC] dark:bg-[#171B24] dark:text-[#94A3B8] dark:border-[#262C3A]">
                    {mistakeCount > 0 ? `${mistakeCount} Qs` : 'Clear'}
                  </span>
                </div>
                <div className="mt-2.5 min-w-0">
                  <div className="font-semibold text-xs text-[#0F172A] dark:text-[#F8FAFC] truncate">
                    Mistakes
                  </div>
                  <div className="text-[10px] text-[#64748B] dark:text-[#94A3B8] truncate mt-0.5">
                    {mistakeCount > 0 ? 'Option Quiz' : 'Vault Clear'}
                  </div>
                </div>
              </button>
            </div>

            {/* Daily Challenge Card (replaces Daily Sprint in 1v1 Arena, synced with Ranks page) */}
            <div className="pt-1">
              <DailyChallengeCard
                player={player}
                savedWords={savedWords}
                onLpUpdated={onDailyChallengeLpUpdated}
                onChallengeCompleted={onDailyChallengeCompleted}
                onSaveMistakeToVault={onSaveMistakeToVault}
                onToggleBookmarkQuestion={onToggleBookmarkQuestion}
                onStartDueRevision={onStartDueRevision}
              />
            </div>
          </div>

          {/* Top 100 High-Yield Vocabulary Entry Card */}
          {onOpenTop100 && (
            <div className="w-full pt-1">
              <Top100HomeCard
                player={player}
                selectedExam={selectedExam}
                userId={currentUser?.uid || null}
                onOpenTop100={onOpenTop100}
              />
            </div>
          )}
        </div>

        {/* RIGHT COLUMN: Cadre Rank Card, Daily Target Missions, VIP / Auth (5 Cols on Desktop) */}
        <div className="order-2 lg:col-span-5 xl:col-span-5 space-y-4">
          
          {/* Govt Service Cadre Rank & Promotion Progress Card */}
          <CadreRankCard 
            player={player} 
            onOpenProfile={onOpenProfile} 
            onOpenEditProfile={onOpenEditProfile}
          />

          {/* Daily Target Missions Card */}
          <DailyTargetCard
            userId={currentUser?.uid || player.id}
            onStartMatchmaking={onStartMatchmaking}
            onNavigateTab={onNavigateTab}
            onRewardLP={onRewardLP}
          />



          {/* Guest Sign-In Banner if not signed in */}
          {!currentUser && !isLoadingProfile && onOpenProfile ? (
            <div
              onClick={() => {
                soundManager.playTap();
                onOpenProfile();
              }}
              className="bg-white hover:border-[#0051AF]/50 border border-[#DBEAFE] shadow-[0_1px_3px_rgba(15,23,42,0.04)] dark:bg-[#12151C] dark:border-[#1F2430] dark:hover:border-[#9A3412]/70 dark:shadow-none rounded-2xl p-3.5 flex items-center justify-between cursor-pointer transition-all active:scale-99"
            >
              <div className="flex items-center gap-2.5">
                <div className="w-9 h-9 rounded-xl bg-[#EFF6FF] text-[#0051AF] dark:bg-[#2B160C] dark:border dark:border-[#7C2D12]/60 dark:text-[#FB923C] flex items-center justify-center shrink-0 shadow-xs">
                  <LogIn className="w-4 h-4" />
                </div>
                <div>
                  <div className="flex items-center gap-1.5">
                    <span className="text-xs font-bold text-[#0F172A] dark:text-[#F8FAFC]">Sign In to Save Progress</span>
                  </div>
                  <p className="text-[10px] text-[#475569] dark:text-[#94A3B8]">
                    Protect your LP, win streaks & mistake vault across devices
                  </p>
                </div>
              </div>

              <div className="bg-[#0051AF] hover:bg-[#00408C] dark:bg-[#C8430D] dark:hover:bg-[#D94E14] text-white text-[10px] font-bold px-3 py-1.5 rounded-lg shrink-0 flex items-center gap-1">
                <span>Sign In</span>
                <ChevronRight className="w-3 h-3" />
              </div>
            </div>
          ) : null}

          {/* AdSense Unit (Rendered only when ADS_ENABLED is true and subscription is hydrated as free) */}
          {ADS_ENABLED && subscriptionHydrated && !subscription.isPremium && (
            <div className="pt-1">
              <AdSenseUnit slotId={ADSENSE_BANNER_SLOT} format="horizontal" />
            </div>
          )}

        </div>

      </div>

    </div>
  );
};
