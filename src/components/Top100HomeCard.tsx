import React, { useEffect, useMemo, useState } from 'react';
import { ChevronRight, Flame } from 'lucide-react';
import { ExamType, PlayerProfile } from '../types';
import {
  resolveDefaultTop100ExamSelection,
  TOP100_CATEGORIES,
  top100Service,
} from '../services/top100Service';
import {
  computeTop100ProgressSummary,
  top100ProgressService,
} from '../services/top100ProgressService';
import { questionBankEngine } from '../services/questionBankEngine';
import { soundManager } from '../utils/audio';

interface Top100HomeCardProps {
  player: PlayerProfile;
  selectedExam: ExamType;
  userId?: string | null;
  onOpenTop100: () => void;
}

export const Top100HomeCard: React.FC<Top100HomeCardProps> = ({
  player,
  selectedExam,
  userId,
  onOpenTop100,
}) => {
  const [refreshTick, setRefreshTick] = useState(0);

  useEffect(() => {
    const unsub = questionBankEngine.subscribeToQuestionUpdates(() => {
      top100Service.invalidateCache();
      setRefreshTick((t) => t + 1);
    });
    return unsub;
  }, []);

  useEffect(() => {
    if (!userId) return;
    let active = true;
    top100ProgressService.hydrateUserProgress(userId).then(() => {
      if (active) setRefreshTick((t) => t + 1);
    });
    return () => {
      active = false;
    };
  }, [userId]);

  const defaultSelection = useMemo(
    () => resolveDefaultTop100ExamSelection(player.targetExam, selectedExam),
    [player.targetExam, selectedExam]
  );

  const overview = useMemo(() => {
    const collections = top100Service.getExamCollections(
      defaultSelection.examGroup,
      defaultSelection.subExam
    );
    let totalAvailable = 0;
    let attempted = 0;
    let mastered = 0;

    for (const cat of TOP100_CATEGORIES) {
      const col = collections[cat.id];
      const prog = top100ProgressService.getProgressSync(
        userId,
        defaultSelection.examGroup,
        defaultSelection.subExam,
        cat.id
      );
      const summary = computeTop100ProgressSummary(prog, col.questionIds);
      totalAvailable += summary.totalAvailable;
      attempted += summary.attemptedCount;
      mastered += summary.masteredCount;
    }

    return {
      totalAvailable,
      attempted,
      mastered,
      progressPercent:
        totalAvailable > 0 ? Math.min(100, Math.round((attempted / totalAvailable) * 100)) : 0,
    };
  }, [defaultSelection, userId, refreshTick]);

  return (
    <button
      type="button"
      onClick={() => {
        soundManager.playTap();
        onOpenTop100();
      }}
      className="w-full text-left bg-white hover:bg-[#FAF8F5] border border-[#E5E0D8] hover:border-[#C2410C]/40 shadow-[0_1px_3px_rgba(15,23,42,0.04)] dark:bg-[#12151C] dark:hover:bg-[#171B24] dark:border-[#1F2430] dark:hover:border-[#9A3412]/70 dark:shadow-none active:scale-[0.99] rounded-2xl p-4 sm:p-5 transition-all group cursor-pointer"
      aria-label="Open Top 100 high-yield vocabulary"
    >
      <div className="flex items-center justify-between gap-3">
        <div className="flex items-center gap-3 min-w-0">
          <div className="w-10 h-10 rounded-xl bg-[#FFF7ED] border border-[#FED7CC] text-[#C2410C] group-hover:bg-[#FFE2D9] dark:bg-[#2B160C] dark:border-[#7C2D12]/60 dark:text-[#FB923C] dark:group-hover:bg-[#381C0E] flex items-center justify-center shrink-0 transition-colors">
            <Flame className="w-5 h-5" />
          </div>
          <h2 className="text-base sm:text-lg font-daybreak-serif font-bold text-[#111318] dark:text-[#F8FAFC] tracking-tight truncate">
            Top 100 Vocab
          </h2>
        </div>

        <span className="w-8 h-8 rounded-lg bg-[#FAF8F5] border border-[#E5E0D8] text-[#374151] group-hover:border-[#C2410C]/35 group-hover:text-[#C2410C] dark:bg-[#171B24] dark:border-[#262C3A] dark:group-hover:border-[#9A3412]/70 dark:group-hover:text-[#FB923C] dark:text-[#94A3B8] flex items-center justify-center shrink-0 transition-colors">
          <ChevronRight className="w-4 h-4 group-hover:translate-x-0.5 transition-transform" />
        </span>
      </div>

      <div className="mt-3.5 pt-3 border-t border-[#E5E0D8] dark:border-[#1F2430] flex items-center justify-between gap-4 flex-wrap">
        <div className="flex items-center gap-4 text-xs tabular-nums">
          <div>
            <span className="text-[#6B7280] dark:text-[#94A3B8]">Practised </span>
            <span className="font-bold font-daybreak-mono text-[#111318] dark:text-[#F8FAFC]">
              {overview.attempted}/{overview.totalAvailable}
            </span>
          </div>
          <div>
            <span className="text-[#6B7280] dark:text-[#94A3B8]">Mastered </span>
            <span className="font-bold font-daybreak-mono text-[#0F766E] dark:text-[#2DD4BF]">{overview.mastered}</span>
          </div>
        </div>

        <span className="text-xs font-semibold text-[#C2410C] group-hover:text-[#9A3412] dark:text-[#FB923C] dark:group-hover:text-[#FDBA74] transition-colors">
          {overview.attempted > 0 ? 'Continue Top 100' : 'Explore 4 Collections'}
        </span>
      </div>

      {overview.totalAvailable > 0 && (
        <div className="mt-2.5 h-1.5 w-full rounded-full bg-[#F3EFE9] dark:bg-[#1E2430] overflow-hidden">
          <div
            className="h-full rounded-full bg-[#C2410C] dark:bg-[#C8430D] transition-all duration-300"
            style={{ width: `${overview.progressPercent}%` }}
          />
        </div>
      )}
    </button>
  );
};
