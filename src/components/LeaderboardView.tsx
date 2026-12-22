import React, { useState, useEffect, useMemo } from 'react';
import { PlayerProfile, LeaderboardUser, Question, SavedWord } from '../types';
import { soundManager } from '../utils/audio';
import { 
  Trophy, 
  Shield, 
  TrendingUp,
  Sparkles,
  CheckCircle2,
  Lock,
  ChevronRight,
  Target,
  RefreshCw,
  Award,
  Mail,
  ArrowRight
} from 'lucide-react';
import { AdSenseUnit } from './AdSenseUnit';
import { ADSENSE_BANNER_SLOT, ADS_ENABLED } from '../services/adSenseService';
import { 
  CATEGORY_CADRE_CONFIGS, 
  resolveExamCategoryKey, 
  ExamCategoryKey,
  CategoryCadreConfig 
} from '../utils/cadreCategoryService';
import { UserAvatar } from './UserAvatar';
import { DailyChallengeCard } from './DailyChallengeCard';
import { useRankStore, rankStore } from '../services/rankStore';

interface LeaderboardViewProps {
  player: PlayerProfile;
  isPremium?: boolean;
  savedWords?: SavedWord[];
  onLpUpdated?: () => void;
  onChallengeCompleted?: () => void;
  onSaveMistakeToVault?: (question: Question) => void;
  onToggleBookmarkQuestion?: (question: Question) => void;
  onStartDueRevision?: (words: SavedWord[]) => void;
  needsVerification?: boolean;
  onOpenVerificationModal?: (reason?: string) => void;
}

const LeaderboardSkeleton: React.FC<{
  player: PlayerProfile;
  savedWords?: SavedWord[];
  onLpUpdated?: () => void;
  onChallengeCompleted?: () => void;
  onSaveMistakeToVault?: (question: Question) => void;
  onToggleBookmarkQuestion?: (question: Question) => void;
  onStartDueRevision?: (words: SavedWord[]) => void;
}> = ({
  player,
  savedWords,
  onLpUpdated,
  onChallengeCompleted,
  onSaveMistakeToVault,
  onToggleBookmarkQuestion,
  onStartDueRevision,
}) => (
  <div className="p-3.5 sm:p-5 lg:p-6 space-y-4 pb-8 max-w-5xl mx-auto w-full animate-pulse">
    {/* Daily Challenge Card */}
    <DailyChallengeCard
      player={player}
      savedWords={savedWords}
      compactDark
      onLpUpdated={onLpUpdated}
      onChallengeCompleted={onChallengeCompleted}
      onSaveMistakeToVault={onSaveMistakeToVault}
      onToggleBookmarkQuestion={onToggleBookmarkQuestion}
      onStartDueRevision={onStartDueRevision}
    />

    {/* Top Standings Banner Skeleton */}
    <div className="bg-white dark:bg-[#111318] border border-[#E5E0D8] dark:border-[#272B36] rounded-2xl p-4 space-y-3">
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-3">
          <div className="w-11 h-11 rounded-full bg-[#F3EFE9] dark:bg-[#181B22] border border-[#E5E0D8] dark:border-[#272B36]" />
          <div className="space-y-1.5">
            <div className="h-4 w-28 bg-[#F3EFE9] dark:bg-[#181B22] rounded" />
            <div className="h-3 w-36 bg-[#FAF8F5] dark:bg-[#181B22]/70 rounded" />
          </div>
        </div>
        <div className="text-right space-y-1.5">
          <div className="h-2.5 w-14 bg-[#F3EFE9] dark:bg-[#181B22] rounded ml-auto" />
          <div className="h-6 w-12 bg-[#F3EFE9] dark:bg-[#181B22] rounded ml-auto" />
          <div className="h-2.5 w-20 bg-[#FAF8F5] dark:bg-[#181B22]/70 rounded ml-auto" />
        </div>
      </div>
      <div className="grid grid-cols-3 gap-2">
        <div className="bg-[#FAF8F5] dark:bg-[#181B22] rounded-xl p-2.5 border border-[#F3EFE9] dark:border-[#272B36] h-12" />
        <div className="bg-[#FAF8F5] dark:bg-[#181B22] rounded-xl p-2.5 border border-[#F3EFE9] dark:border-[#272B36] h-12" />
        <div className="bg-[#FAF8F5] dark:bg-[#181B22] rounded-xl p-2.5 border border-[#F3EFE9] dark:border-[#272B36] h-12" />
      </div>
    </div>

    {/* Tabs Skeleton */}
    <div className="flex bg-[#F3EFE9] dark:bg-[#111318] p-1 rounded-xl border border-[#E5E0D8] dark:border-[#272B36] h-11" />

    {/* Podium Skeleton */}
    <div className="grid grid-cols-3 gap-2.5 items-end">
      <div className="bg-white dark:bg-[#111318] border border-[#E5E0D8] dark:border-[#272B36] rounded-2xl p-4 h-32 flex flex-col items-center justify-center space-y-2" />
      <div className="bg-white dark:bg-[#111318] border border-[#FDE68A] dark:border-[#8A4423] rounded-2xl p-4 h-36 flex flex-col items-center justify-center space-y-2" />
      <div className="bg-white dark:bg-[#111318] border border-[#E5E0D8] dark:border-[#272B36] rounded-2xl p-4 h-32 flex flex-col items-center justify-center space-y-2" />
    </div>

    {/* Ranking List Skeleton */}
    <div className="space-y-2">
      <div className="h-4 w-28 bg-[#E5E0D8] dark:bg-[#181B22] rounded px-1" />
      {[1, 2, 3, 4, 5].map((i) => (
        <div key={i} className="p-3.5 rounded-2xl border border-[#E5E0D8] dark:border-[#272B36] bg-white dark:bg-[#111318] h-16 flex items-center justify-between" />
      ))}
    </div>
  </div>
);

export const LeaderboardView: React.FC<LeaderboardViewProps> = ({
  player,
  isPremium = false,
  savedWords = [],
  onLpUpdated,
  onChallengeCompleted,
  onSaveMistakeToVault,
  onToggleBookmarkQuestion,
  onStartDueRevision,
  needsVerification = false,
  onOpenVerificationModal,
}) => {
  const [activeTab, setActiveTab] = useState<'leaderboard' | 'tiers'>('leaderboard');

  // Read instant in-memory data from global rankStore
  const {
    userStats,
    leaderboard,
    userRank,
    exactPercentile,
    top10List,
    bracketSlice,
    nextTargetInfo,
    isLoading,
    isRefreshing,
  } = useRankStore();

  const mergedLeaderboard = leaderboard.mergedLeaderboard;
  const totalAspirantsCount = leaderboard.totalAspirants;
  const isInTop10 = userRank <= 10;

  // Start scoped leaderboard listener on mount (when stale/needed) and cleanup immediately on unmount
  useEffect(() => {
    rankStore.updatePlayer(player);
    rankStore.mountRanksView();
    return () => {
      rankStore.unmountRanksView();
    };
  }, []);

  // Synchronize player stats if updated during active viewing
  useEffect(() => {
    rankStore.updatePlayer(player);
  }, [player]);

  // Category determination
  const userCategoryKey = useMemo<ExamCategoryKey>(() => {
    return resolveExamCategoryKey(player.targetExam);
  }, [player.targetExam]);

  const [selectedCategoryKey, setSelectedCategoryKey] = useState<ExamCategoryKey>(userCategoryKey);

  // Synchronize if user targetExam updates
  useEffect(() => {
    setSelectedCategoryKey(userCategoryKey);
  }, [userCategoryKey]);

  const activeCategoryConfig: CategoryCadreConfig = useMemo(() => {
    return CATEGORY_CADRE_CONFIGS[selectedCategoryKey] || CATEGORY_CADRE_CONFIGS['SSC'];
  }, [selectedCategoryKey]);

  // Show loading skeleton strictly on true cold first load before any data/cache exists
  if (isLoading) {
    return (
      <LeaderboardSkeleton
        player={player}
        savedWords={savedWords}
        onLpUpdated={onLpUpdated}
        onChallengeCompleted={onChallengeCompleted}
        onSaveMistakeToVault={onSaveMistakeToVault}
        onToggleBookmarkQuestion={onToggleBookmarkQuestion}
        onStartDueRevision={onStartDueRevision}
      />
    );
  }

  return (
    <div className="p-3.5 sm:p-5 lg:p-6 space-y-4 pb-8 max-w-5xl mx-auto w-full">
      {/* Daily Challenge Card at top of ranks */}
      <DailyChallengeCard
        player={player}
        savedWords={savedWords}
        compactDark
        onLpUpdated={onLpUpdated}
        onChallengeCompleted={onChallengeCompleted}
        onSaveMistakeToVault={onSaveMistakeToVault}
        onToggleBookmarkQuestion={onToggleBookmarkQuestion}
        onStartDueRevision={onStartDueRevision}
      />

      {/* Verification Notice for Competitive Leaderboard Standings */}
      {needsVerification && (
        <div className="bg-[#FFFBEB] dark:bg-[#1D1612] border border-[#FDE68A] dark:border-[#7C2D12] rounded-2xl p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-start sm:items-center gap-2.5">
            <div className="w-8 h-8 rounded-lg bg-[#FEF3C7] dark:bg-[#2A1810] border border-[#FCD34D] dark:border-[#8A4423] text-[#B45309] dark:text-[#FB923C] flex items-center justify-center shrink-0">
              <Mail className="w-4 h-4" />
            </div>
            <div>
              <p className="text-xs font-bold text-[#111318] dark:text-white">
                Verify your email to sync your rank to the All-India Leaderboard
              </p>
              <p className="text-[11px] text-[#6B7280] dark:text-[#94A3B8] mt-0.5">
                You can keep reviewing standings and practicing Daily Challenges while verification is pending.
              </p>
            </div>
          </div>
          {onOpenVerificationModal && (
            <button
              type="button"
              onClick={() => {
                soundManager.playTap();
                onOpenVerificationModal(
                  'Verify your email address to publish your LP and compete on the All-India Leaderboard.'
                );
              }}
              className="px-3 py-1.5 rounded-lg bg-[#B45309] hover:bg-[#92400E] dark:bg-[#C2410C] dark:hover:bg-[#EA580C] text-white text-xs font-bold flex items-center gap-1 shrink-0 self-end sm:self-center cursor-pointer"
            >
              <span>Verify Email</span>
              <ArrowRight className="w-3.5 h-3.5" />
            </button>
          )}
        </div>
      )}

      {/* Top Standings Banner (User Rank Card) */}
      <div className="bg-white dark:bg-[#111318] border border-[#E5E0D8] dark:border-[#272B36] rounded-2xl p-4 shadow-[0_1px_3px_rgba(15,23,42,0.04)] dark:shadow-none space-y-3">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-3 min-w-0">
            <UserAvatar
              photoURL={player.photoURL}
              avatar={player.avatar}
              className="w-11 h-11 rounded-full bg-[#C2410C] text-white border border-[#C2410C]/20 dark:bg-[#C2410C] dark:border-[#C2410C]/40 dark:text-white shadow-sm dark:shadow-none flex items-center justify-center text-xl shrink-0"
            />
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <span className="font-bold text-[15px] sm:text-base text-[#111318] dark:text-white truncate">
                  {player.name}
                </span>
                <span className="text-[10px] dark:text-[11px] bg-[#F3EFE9] text-[#374151] border border-[#E5E0D8] dark:bg-[#181B22] dark:text-[#D1D5DB] dark:border-[#272B36] px-2 py-0.5 rounded-full dark:rounded-md font-semibold shrink-0">
                  <span className="dark:hidden">🇮🇳 </span>IN
                </span>
              </div>
              <div className="text-xs text-[#374151] dark:text-[#9CA3AF] mt-0.5 flex items-center gap-1.5">
                <span className="text-[#374151] dark:text-[#FBBF24] font-semibold font-daybreak-mono tabular-nums">
                  {player.rankPoints} LP
                </span>
                <span className="text-[#94A3B8] dark:text-[#9CA3AF]">·</span>
                <span className="truncate max-w-[160px] sm:max-w-[220px]">{player.tierTitle}</span>
              </div>
            </div>
          </div>

          <div className="text-right shrink-0">
            <div className="text-[10px] text-[#374151] dark:text-[#9CA3AF] font-bold dark:font-semibold uppercase tracking-wider">Rank</div>
            <div className="text-2xl font-bold text-[#C2410C] dark:text-[#FBBF24] font-daybreak-mono tabular-nums leading-none mt-0.5">
              #{userRank.toLocaleString()}
            </div>
            <div className="text-[10px] dark:text-[11px] text-[#6B7280] dark:text-[#9CA3AF] font-daybreak-mono tabular-nums mt-0.5">
              of {totalAspirantsCount.toLocaleString()} {totalAspirantsCount === 1 ? 'aspirant' : 'aspirants'}
            </div>
          </div>
        </div>

        {/* Micro Stats Row */}
        <div className="grid grid-cols-3 gap-2 text-center text-xs">
          <div className="bg-[#FAF8F5] dark:bg-[#181B22] rounded-xl p-2 dark:py-2.5 dark:px-2 border border-[#F3EFE9] dark:border-[#272B36]">
            <div className="text-[11px] text-[#374151] dark:text-[#9CA3AF] font-medium">Percentile</div>
            <div className="font-daybreak-mono font-bold text-[#B45309] dark:text-[#FBBF24] text-xs dark:text-[13px] mt-0.5 tabular-nums">
              {totalAspirantsCount <= 1 ? 'Top 1%ile' : `${exactPercentile.toFixed(1)}%ile`}
            </div>
          </div>
          <div className="bg-[#FAF8F5] dark:bg-[#181B22] rounded-xl p-2 dark:py-2.5 dark:px-2 border border-[#F3EFE9] dark:border-[#272B36]">
            <div className="text-[11px] text-[#374151] dark:text-[#9CA3AF] font-medium">Standing</div>
            <div className="font-daybreak-mono font-bold text-[#111318] dark:text-white text-xs dark:text-[13px] mt-0.5 tabular-nums">
              {userRank === 1 ? 'Rank #1' : `Rank #${userRank}`}
            </div>
          </div>
          <div className="bg-[#FAF8F5] dark:bg-[#181B22] rounded-xl p-2 dark:py-2.5 dark:px-2 border border-[#F3EFE9] dark:border-[#272B36]">
            <div className="text-[11px] text-[#374151] dark:text-[#9CA3AF] font-medium">Win Rate</div>
            <div className="font-daybreak-mono font-bold text-[#0F766E] dark:text-[#2DD4BF] text-xs dark:text-[13px] mt-0.5 tabular-nums">
              {player.accuracyRate}%
            </div>
          </div>
        </div>
      </div>

      {/* Leaderboard / Cadres Segmented Switch */}
      <div className="flex bg-[#F3EFE9] dark:bg-[#111318] p-1 rounded-xl border border-[#E5E0D8] dark:border-[#272B36] text-xs dark:text-[13px] font-semibold shadow-xs dark:shadow-none gap-1">
        <button
          onClick={() => {
            soundManager.playTap();
            setActiveTab('leaderboard');
          }}
          className={`flex-1 py-2 rounded-lg transition-all flex items-center justify-center gap-1.5 cursor-pointer ${
            activeTab === 'leaderboard'
              ? 'bg-white text-[#C2410C] border border-[#E5E0D8] shadow-xs dark:bg-[#C2410C] dark:text-white dark:border-transparent dark:shadow-none'
              : 'text-[#374151] hover:text-[#111318] border border-transparent dark:text-[#9CA3AF] dark:hover:text-white'
          }`}
        >
          <Trophy className="w-3.5 h-3.5" />
          <span>Leaderboard</span>
        </button>

        <button
          onClick={() => {
            soundManager.playTap();
            setActiveTab('tiers');
          }}
          className={`flex-1 py-2 rounded-lg transition-all flex items-center justify-center gap-1.5 cursor-pointer ${
            activeTab === 'tiers'
              ? 'bg-white text-[#C2410C] border border-[#E5E0D8] shadow-xs dark:bg-[#C2410C] dark:text-white dark:border-transparent dark:shadow-none'
              : 'text-[#374151] hover:text-[#111318] border border-transparent dark:text-[#9CA3AF] dark:hover:text-white'
          }`}
        >
          <Shield className="w-3.5 h-3.5" />
          <span>Cadres & Perks</span>
        </button>
      </div>

      {activeTab === 'leaderboard' ? (
        <div className="space-y-4">
          {/* TOP 3 PODIUM */}
          {mergedLeaderboard.length > 0 && (
            <div className={`grid gap-2.5 items-end ${
              mergedLeaderboard.length >= 3 
                ? 'grid-cols-3' 
                : mergedLeaderboard.length === 2 
                ? 'grid-cols-2 max-w-md mx-auto w-full' 
                : 'grid-cols-1 max-w-xs mx-auto w-full'
            }`}>
              {/* Rank 2 (Silver) - Shown on left in 3-column mode */}
              {mergedLeaderboard.length >= 3 && mergedLeaderboard[1] && (
                <div className="bg-white dark:bg-[#111318] border border-[#E5E0D8] dark:border-[#272B36] rounded-2xl p-3 dark:py-3.5 shadow-[0_1px_2px_rgba(15,23,42,0.04)] dark:shadow-none flex flex-col items-center justify-center text-center">
                  <div className="text-xs font-daybreak-mono font-semibold text-[#374151] dark:text-[#9CA3AF] mb-2">#2</div>
                  <UserAvatar
                    photoURL={mergedLeaderboard[1].photoURL}
                    avatar={mergedLeaderboard[1].avatar}
                    className="w-10 h-10 dark:w-11 dark:h-11 rounded-full bg-[#F3EFE9] text-[#111318] border border-[#E5E0D8] dark:bg-[#181B22] dark:border-[#3E4454] dark:text-white flex items-center justify-center text-xl mb-2 shadow-xs dark:shadow-none"
                  />
                  <div className="font-semibold text-xs dark:text-[13px] text-[#111318] dark:text-white truncate w-full">
                    {mergedLeaderboard[1].name}
                  </div>
                  <div className="text-xs text-[#374151] dark:text-[#FBBF24] font-daybreak-mono font-semibold tabular-nums mt-0.5">
                    {mergedLeaderboard[1].rankPoints} LP
                  </div>
                </div>
              )}

              {/* Rank 1 (Gold / Terracotta Highlighted) */}
              {mergedLeaderboard[0] && (
                <div className="bg-white dark:bg-[#111318] border border-[#B45309] dark:border-[#8A4423] rounded-2xl p-3.5 dark:py-4 flex flex-col items-center justify-center text-center relative shadow-[0_2px_8px_rgba(180,83,9,0.08)] dark:shadow-none">
                  <div className="text-[10px] dark:text-[11px] font-bold dark:font-daybreak-mono dark:font-semibold text-[#B45309] dark:text-[#FBBF24] mb-2 uppercase tracking-wide inline-flex items-center justify-center gap-1">
                    <span className="dark:hidden">👑</span>
                    <Award className="hidden dark:inline-block w-3.5 h-3.5 text-[#FBBF24] shrink-0" />
                    <span>#1 RANK</span>
                  </div>
                  <UserAvatar
                    photoURL={mergedLeaderboard[0].photoURL}
                    avatar={mergedLeaderboard[0].avatar}
                    className="w-12 h-12 rounded-full bg-[#FEF3C7] text-[#B45309] border border-[#FDE68A] dark:bg-[#3A190A] dark:border-[#8A4423] dark:text-[#FB923C] flex items-center justify-center text-2xl mb-2 shadow-xs dark:shadow-none"
                  />
                  <div className="font-bold dark:font-semibold text-[13px] text-[#111318] dark:text-white truncate w-full">
                    {mergedLeaderboard[0].name}
                  </div>
                  <div className="text-xs text-[#B45309] dark:text-[#FBBF24] font-daybreak-mono font-bold dark:font-semibold tabular-nums mt-0.5">
                    {mergedLeaderboard[0].rankPoints} LP
                  </div>
                </div>
              )}

              {/* Rank 2 - Shown on right in 2-column mode */}
              {mergedLeaderboard.length === 2 && mergedLeaderboard[1] && (
                <div className="bg-white dark:bg-[#111318] border border-[#E5E0D8] dark:border-[#272B36] rounded-2xl p-3 dark:py-3.5 shadow-[0_1px_2px_rgba(15,23,42,0.04)] dark:shadow-none flex flex-col items-center justify-center text-center">
                  <div className="text-xs font-daybreak-mono font-semibold text-[#374151] dark:text-[#9CA3AF] mb-2">#2</div>
                  <UserAvatar
                    photoURL={mergedLeaderboard[1].photoURL}
                    avatar={mergedLeaderboard[1].avatar}
                    className="w-10 h-10 dark:w-11 dark:h-11 rounded-full bg-[#F3EFE9] text-[#111318] border border-[#E5E0D8] dark:bg-[#181B22] dark:border-[#3E4454] dark:text-white flex items-center justify-center text-xl mb-2 shadow-xs dark:shadow-none"
                  />
                  <div className="font-semibold text-xs dark:text-[13px] text-[#111318] dark:text-white truncate w-full">
                    {mergedLeaderboard[1].name}
                  </div>
                  <div className="text-xs text-[#374151] dark:text-[#FBBF24] font-daybreak-mono font-semibold tabular-nums mt-0.5">
                    {mergedLeaderboard[1].rankPoints} LP
                  </div>
                </div>
              )}

              {/* Rank 3 (Teal / Bronze) */}
              {mergedLeaderboard.length >= 3 && mergedLeaderboard[2] && (
                <div className="bg-white dark:bg-[#111318] border border-[#E5E0D8] dark:border-[#272B36] rounded-2xl p-3 dark:py-3.5 shadow-[0_1px_2px_rgba(15,23,42,0.04)] dark:shadow-none flex flex-col items-center justify-center text-center">
                  <div className="text-xs font-daybreak-mono font-semibold text-[#374151] dark:text-[#9CA3AF] mb-2">#3</div>
                  <UserAvatar
                    photoURL={mergedLeaderboard[2].photoURL}
                    avatar={mergedLeaderboard[2].avatar}
                    className="w-10 h-10 dark:w-11 dark:h-11 rounded-full bg-[#F0FDFA] text-[#0F766E] border border-[#99F6E4] dark:bg-[#0F766E] dark:border-[#14B8A6]/40 dark:text-white flex items-center justify-center text-xl mb-2 shadow-xs dark:shadow-none"
                  />
                  <div className="font-semibold text-xs dark:text-[13px] text-[#111318] dark:text-white truncate w-full">
                    {mergedLeaderboard[2].name}
                  </div>
                  <div className="text-xs text-[#374151] dark:text-[#FBBF24] font-daybreak-mono font-semibold tabular-nums mt-0.5">
                    {mergedLeaderboard[2].rankPoints} LP
                  </div>
                </div>
              )}
            </div>
          )}

          {/* Empty state when only 1 player */}
          {mergedLeaderboard.length === 1 && (
            <div className="text-center py-2.5 px-3 bg-white dark:bg-[#111318] border border-[#E5E0D8] dark:border-[#272B36] rounded-xl text-[11px] text-[#374151] dark:text-[#9CA3AF]">
              You hold the #1 spot on the real players leaderboard! As new aspirants play matches, their ranks will update here live.
            </div>
          )}

          {/* TOP 10 RANKED LIST ITEMS */}
          <div className="space-y-2">
            <div className="flex items-center justify-between px-1">
              <span className="text-[11px] dark:text-xs font-bold dark:font-semibold text-[#374151] dark:text-[#D1D5DB] uppercase tracking-wider">
                Top 10 Rankings
              </span>
              <div className="flex items-center gap-2">
                <span className="text-[11px] text-[#6B7280] dark:text-[#9CA3AF] font-medium tabular-nums">
                  Showing {top10List.length} of {totalAspirantsCount}
                </span>
                <button
                  type="button"
                  onClick={() => {
                    rankStore.refreshLeaderboard({ force: true, reason: 'manual' });
                  }}
                  className="p-1 rounded-lg hover:bg-[#F3EFE9] text-[#6B7280] hover:text-[#C2410C] dark:hover:bg-[#181B22] dark:text-[#9CA3AF] dark:hover:text-white transition-colors cursor-pointer"
                  title="Refresh Leaderboard"
                  aria-label="Refresh Leaderboard"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${isLoading || isRefreshing ? 'animate-spin text-[#C2410C] dark:text-[#FB923C]' : ''}`} />
                </button>
              </div>
            </div>

            {top10List.map((user) => {
              const isMe = user.isCurrentUser || user.id === player.id;
              const avatarDayTone = isMe
                ? 'bg-[#C2410C] text-white border-[#C2410C]'
                : user.rank === 1
                ? 'bg-[#FEF3C7] text-[#B45309] border-[#FDE68A]'
                : user.rank === 2
                ? 'bg-[#F3EFE9] text-[#111318] border-[#E5E0D8]'
                : user.rank === 3
                ? 'bg-[#F0FDFA] text-[#0F766E] border-[#99F6E4]'
                : 'bg-[#EFF6FF] text-[#0051AF] border-[#DBEAFE]';

              const avatarDarkTone =
                user.rank === 1
                  ? 'dark:bg-[#3A190A] dark:border-[#8A4423] dark:text-[#FB923C]'
                  : user.rank === 3
                  ? 'dark:bg-[#0F766E] dark:border-[#14B8A6]/40 dark:text-white'
                  : isMe
                  ? 'dark:bg-[#C2410C] dark:border-[#C2410C]/50 dark:text-white'
                  : 'dark:bg-[#181B22] dark:border-[#272B36] dark:text-white';

              return (
                <div
                  key={user.id}
                  className={`px-3.5 py-3 rounded-2xl border flex items-center justify-between text-xs transition-all ${
                    isMe
                      ? 'bg-[#FFF7ED] border-[#C2410C] text-[#5D1800] shadow-xs dark:bg-[#181514] dark:border-[#8A4423] dark:text-white dark:shadow-none'
                      : 'bg-white border-[#E5E0D8] text-[#111318] shadow-[0_1px_2px_rgba(15,23,42,0.03)] dark:bg-[#111318] dark:border-[#272B36] dark:hover:border-[#3E4454] dark:text-white dark:shadow-none'
                  }`}
                >
                  <div className="flex items-center gap-3 min-w-0">
                    <span
                      className={`w-6 font-daybreak-mono font-bold dark:font-semibold text-left text-xs dark:text-[13px] tabular-nums shrink-0 ${
                        isMe
                          ? 'text-[#C2410C] dark:text-[#FB923C]'
                          : user.rank === 1
                          ? 'text-[#B45309] dark:text-[#9CA3AF]'
                          : 'text-[#374151] dark:text-[#9CA3AF]'
                      }`}
                    >
                      #{user.rank}
                    </span>
                    <UserAvatar
                      photoURL={user.photoURL}
                      avatar={user.avatar}
                      className={`w-9 h-9 rounded-full border flex items-center justify-center text-lg shrink-0 ${avatarDayTone} ${avatarDarkTone}`}
                    />
                    <div className="min-w-0">
                      <div
                        className={`font-semibold truncate flex items-center gap-1.5 text-[13px] ${
                          isMe ? 'text-[#5D1800] dark:text-white' : 'text-[#111318] dark:text-white'
                        }`}
                      >
                        <span className="truncate">
                          {user.name}
                          {isMe ? ' (You)' : ''}
                        </span>
                        <span
                          className={`text-[10px] dark:text-[11px] font-semibold dark:font-medium uppercase shrink-0 ${
                            isMe ? 'text-[#5D1800]/75 dark:text-[#9CA3AF]' : 'text-[#6B7280] dark:text-[#9CA3AF]'
                          }`}
                        >
                          {user.countryCode}
                        </span>
                      </div>
                      <div
                        className={`text-[11px] dark:text-xs truncate max-w-[175px] sm:max-w-xs ${
                          isMe ? 'text-[#5D1800]/80 dark:text-[#9CA3AF]' : 'text-[#374151] dark:text-[#9CA3AF]'
                        }`}
                      >
                        {user.targetExam}
                      </div>
                    </div>
                  </div>

                  <div className="text-right shrink-0 ml-2">
                    <div
                      className={`font-daybreak-mono font-bold dark:font-semibold text-xs dark:text-[13px] tabular-nums ${
                        isMe ? 'text-[#C2410C] dark:text-[#FBBF24]' : 'text-[#111318] dark:text-[#FBBF24]'
                      }`}
                    >
                      {user.rankPoints} LP
                    </div>
                    <div
                      className={`text-[11px] font-semibold mt-0.5 tabular-nums ${
                        isMe ? 'text-[#5D1800] dark:text-[#2DD4BF]' : 'text-[#0F766E] dark:text-[#2DD4BF]'
                      }`}
                    >
                      {user.winRate}% Win
                    </div>
                  </div>
                </div>
              );
            })}
          </div>

          {/* LIVE NEIGHBORHOOD BRACKET (Players near your rank) */}
          {bracketSlice.length > 0 && (
            <div className="pt-2 space-y-2">
              <div className="flex items-center justify-between px-1">
                <div className="text-xs font-bold dark:font-semibold text-[#111318] dark:text-[#D1D5DB] flex items-center gap-1.5">
                  <TrendingUp className="w-3.5 h-3.5 text-[#0051AF] dark:text-[#2DD4BF]" />
                  <span>
                    {userRank === 1 
                      ? 'Your Standing & Nearest Rivals' 
                      : isInTop10 
                      ? 'Your Live Rank Bracket' 
                      : 'Your Live Rank Bracket (Below Top 10)'}
                  </span>
                </div>
                {nextTargetInfo ? (
                  <span className="text-[11px] text-[#B45309] dark:text-[#FBBF24] font-semibold dark:font-medium tabular-nums">
                    +{nextTargetInfo.lpNeeded} LP to reach #{nextTargetInfo.targetRank}
                  </span>
                ) : userRank === 1 && mergedLeaderboard[1] ? (
                  <span className="text-[11px] text-[#0F766E] dark:text-[#2DD4BF] font-semibold dark:font-medium tabular-nums">
                    +{Math.max(0, player.rankPoints - mergedLeaderboard[1].rankPoints)} LP lead over #2
                  </span>
                ) : null}
              </div>

              <div className="bg-[#FAF8F5] dark:bg-[#111318] rounded-2xl border border-[#E5E0D8] dark:border-[#272B36] p-2 space-y-1.5">
                {bracketSlice.map((neighbor) => {
                  const isMe = neighbor.isCurrentUser || neighbor.id === player.id;
                  if (isMe) {
                    return (
                      <div 
                        key={neighbor.id}
                        className="p-2.5 rounded-xl bg-[#FFF7ED] border border-[#C2410C] text-[#5D1800] dark:bg-[#181514] dark:border-[#8A4423] dark:text-white flex items-center justify-between text-xs shadow-xs dark:shadow-none"
                      >
                        <div className="flex items-center gap-2.5 min-w-0">
                          <span className="font-daybreak-mono font-bold text-[#C2410C] dark:text-[#FB923C] w-12 text-left tabular-nums">
                            #{neighbor.rank.toLocaleString()}
                          </span>
                          <UserAvatar
                            photoURL={player.photoURL}
                            avatar={player.avatar}
                            className="w-6 h-6 rounded-full bg-[#C2410C] text-white border border-[#C2410C] dark:bg-[#C2410C] dark:border-[#C2410C]/50 dark:text-white flex items-center justify-center text-xs shrink-0"
                          />
                          <span className="font-bold dark:font-semibold text-[#5D1800] dark:text-white truncate">
                            {player.name} (You)
                          </span>
                        </div>
                        <div className="text-right shrink-0 ml-2">
                          <span className="font-daybreak-mono font-bold dark:font-semibold text-[#C2410C] dark:text-[#FBBF24] tabular-nums">
                            {neighbor.rankPoints} LP
                          </span>
                        </div>
                      </div>
                    );
                  }

                  return (
                    <div 
                      key={neighbor.id}
                      className="p-2 rounded-xl bg-white border border-[#E5E0D8] text-[#111318] dark:bg-[#181B22] dark:border-[#272B36] dark:text-[#D1D5DB] flex items-center justify-between text-xs"
                    >
                      <div className="flex items-center gap-2.5 min-w-0">
                        <span className="font-daybreak-mono font-semibold text-[#6B7280] dark:text-[#9CA3AF] w-12 text-left tabular-nums">
                          #{neighbor.rank.toLocaleString()}
                        </span>
                        <UserAvatar
                          photoURL={neighbor.photoURL}
                          avatar={neighbor.avatar}
                          className="w-6 h-6 rounded-full bg-[#F3EFE9] text-[#111318] border border-[#E5E0D8] dark:bg-[#111318] dark:border-[#272B36] dark:text-white flex items-center justify-center text-xs shrink-0"
                        />
                        <span className="font-medium text-[#111318] dark:text-white truncate">
                          {neighbor.name}
                        </span>
                      </div>
                      <span className="font-daybreak-mono font-semibold text-[#374151] dark:text-[#FBBF24] tabular-nums shrink-0 ml-2">
                        {neighbor.rankPoints} LP
                      </span>
                    </div>
                  );
                })}
              </div>
            </div>
          )}
        </div>
      ) : (
        /* Cadres / Promotion Tiers Guide Dynamic By 4 Exam Categories */
        <div className="space-y-3.5">
          {/* 4 Category Selector Tabs */}
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
            {(['ssc', 'banking', 'defence', 'dsssb'] as ExamCategoryKey[]).map((catKey) => {
              const isSelected = selectedCategoryKey === catKey;
              const isUserGoal = userCategoryKey === catKey;
              const cat = CATEGORY_CADRE_CONFIGS[catKey];
              return (
                <button
                  key={catKey}
                  type="button"
                  onClick={() => {
                    soundManager.playTap();
                    setSelectedCategoryKey(catKey);
                  }}
                  className={`py-2.5 px-3 rounded-2xl text-xs font-semibold transition-all flex items-center justify-between border cursor-pointer ${
                    isSelected
                      ? 'bg-[#C2410C] text-white border-[#C2410C] shadow-xs dark:bg-[#C2410C] dark:text-white dark:border-[#C2410C] dark:shadow-none'
                      : 'bg-white text-[#374151] hover:text-[#111318] border-[#E5E0D8] hover:border-[#D1C7B8] dark:bg-[#111318] dark:text-[#D1D5DB] dark:hover:text-white dark:border-[#272B36] dark:hover:border-[#3E4454]'
                  }`}
                >
                  <span className="flex items-center gap-1.5 truncate">
                    <span>{cat.icon}</span>
                    <span>{cat.shortName}</span>
                  </span>
                  {isUserGoal && (
                    <span className={`text-[9px] px-1.5 py-0.5 rounded-full font-bold uppercase tracking-wider shrink-0 ${
                      isSelected
                        ? 'bg-white/20 text-white dark:bg-white/20 dark:text-white'
                        : 'bg-[#FFF7ED] text-[#C2410C] border border-[#FED7CC] dark:bg-[#3A190A] dark:text-[#FB923C] dark:border-[#8A4423]'
                    }`}>
                      Goal
                    </span>
                  )}
                </button>
              );
            })}
          </div>

          {/* Promotion Cadres Hierarchy Grid */}
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
            {activeCategoryConfig.cadres.map((cadre, i) => {
              const isCurrentTier = 
                player.rankPoints >= cadre.minLP && 
                player.rankPoints <= cadre.maxLP &&
                selectedCategoryKey === userCategoryKey;

              return (
                <div
                  key={i}
                  className={`rounded-2xl p-4 space-y-2.5 flex flex-col justify-between transition-all relative ${
                    isCurrentTier
                      ? 'bg-[#FFFBEB] border-2 border-[#B45309] shadow-sm dark:bg-[#161314] dark:border-[#8A4423] dark:shadow-none'
                      : 'bg-white border border-[#E5E0D8] shadow-[0_1px_2px_rgba(15,23,42,0.03)] dark:bg-[#111318] dark:border-[#272B36] dark:shadow-none'
                  }`}
                >
                  {isCurrentTier && (
                    <div className="absolute -top-2.5 left-4 bg-[#B45309] text-white dark:bg-[#C2410C] dark:text-white text-[10px] font-bold uppercase px-2.5 py-0.5 rounded-full shadow-sm dark:shadow-none flex items-center gap-1">
                      <span>📍 Your Cadre</span>
                    </div>
                  )}

                  <div className="space-y-2 pt-0.5">
                    <div className="flex items-start justify-between gap-2">
                      <div className="font-bold text-xs sm:text-sm text-[#111318] dark:text-white leading-tight">
                        {cadre.title}
                      </div>
                      <span className="text-[11px] font-daybreak-mono bg-[#FEF3C7] text-[#B45309] border-[#FDE68A] dark:bg-[#2E2008] dark:text-[#FBBF24] px-2.5 py-0.5 rounded-full border dark:border-[#92400E]/70 font-bold dark:font-semibold tabular-nums shrink-0">
                        {cadre.lpRange}
                      </span>
                    </div>

                    {cadre.perks && cadre.perks.length > 0 && (
                      <div className="space-y-1.5 pt-1">
                        {cadre.perks.map((cp, cpIdx) => (
                          <div key={cpIdx} className="flex items-start gap-1.5 text-xs text-[#374151] dark:text-[#D1D5DB]">
                            <span className="text-[#B45309] dark:text-[#FBBF24] text-[11px] leading-tight shrink-0 mt-0.5">✦</span>
                            <span className="leading-snug">{cp}</span>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* AdSense / AdMob Banner Slot (Free users only, gated by ADS_ENABLED) */}
      {ADS_ENABLED && !isPremium && (
        <div className="pt-2">
          <AdSenseUnit slotId={ADSENSE_BANNER_SLOT} format="horizontal" isPremium={isPremium} />
        </div>
      )}
    </div>
  );
};
