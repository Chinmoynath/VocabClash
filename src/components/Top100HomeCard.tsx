import React, { useEffect, useMemo, useState } from 'react';
import { ChevronRight, Flame } from 'lucide-react';
import { ExamType, PlayerProfile } from '../types';
import {
  getSubExamLabel,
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
      examLabel: getSubExamLabel(defaultSelection.examGroup, defaultSelection.subExam),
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
      className="w-full text-left bg-zinc-950/95 hover:bg-zinc-900/95 active:scale-[0.99] border border-zinc-800 hover:border-cyan-400/50 rounded-2xl p-4 sm:p-5 transition-all shadow-lg group cursor-pointer"
      aria-label="Open Top 100 high-yield vocabulary"
    >
      <div className="flex items-start justify-between gap-3">
        <div className="flex items-start gap-3 min-w-0">
          <div className="w-10 h-10 rounded-xl bg-cyan-400/10 border border-cyan-400/25 flex items-center justify-center text-cyan-300 shrink-0 mt-0.5 group-hover:bg-cyan-400/15 transition-colors">
            <Flame className="w-5 h-5" />
          </div>
          <div className="min-w-0">
            <div className="flex items-center gap-2 flex-wrap">
              <h2 className="text-base sm:text-lg font-extrabold text-white tracking-tight">
                Top 100
              </h2>
              <span className="text-[11px] font-semibold text-cyan-300/90 tracking-wide">
                {overview.examLabel}
              </span>
            </div>
            <p className="text-xs sm:text-sm text-zinc-400 mt-0.5 leading-snug">
              Master the most important vocabulary for your exam.
            </p>
          </div>
        </div>

        <span className="w-8 h-8 rounded-lg bg-zinc-900 border border-zinc-800 group-hover:border-cyan-400/40 group-hover:text-cyan-300 text-zinc-400 flex items-center justify-center shrink-0 transition-colors">
          <ChevronRight className="w-4 h-4 group-hover:translate-x-0.5 transition-transform" />
        </span>
      </div>

      <div className="mt-4 pt-3 border-t border-zinc-800/80 flex items-center justify-between gap-4 flex-wrap">
        <div className="flex items-center gap-4 text-xs tabular-nums">
          <div>
            <span className="text-zinc-500">Practised </span>
            <span className="font-bold text-zinc-100">
              {overview.attempted}/{overview.totalAvailable}
            </span>
          </div>
          <div>
            <span className="text-zinc-500">Mastered </span>
            <span className="font-bold text-cyan-300">{overview.mastered}</span>
          </div>
        </div>

        <span className="text-xs font-semibold text-cyan-300 group-hover:text-cyan-200 transition-colors">
          {overview.attempted > 0 ? 'Continue Top 100' : 'Explore 4 Collections'}
        </span>
      </div>

      {overview.totalAvailable > 0 && (
        <div className="mt-2.5 h-1.5 w-full rounded-full bg-zinc-900 overflow-hidden">
          <div
            className="h-full rounded-full bg-cyan-400 transition-all duration-300"
            style={{ width: `${overview.progressPercent}%` }}
          />
        </div>
      )}
    </button>
  );
};
