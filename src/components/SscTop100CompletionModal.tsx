import React from 'react';
import {
  Trophy,
  Sparkles,
  CheckCircle2,
  RotateCcw,
  BookOpen,
  ArrowRight,
  Flame,
  Award,
  ShieldCheck
} from 'lucide-react';
import { SscTop100Category, SSC_TOP_100_CATEGORIES } from '../data/sscTop100';
import { soundManager } from '../utils/audio';

interface SscTop100CompletionModalProps {
  category: SscTop100Category;
  score?: number;
  accuracy?: number;
  mistakeCount?: number;
  totalSolved?: number;
  correctCount?: number;
  totalQuestions?: number;
  onRetake?: () => void;
  onRestartCategory?: () => void;
  onReviewMistakes?: () => void;
  onNavigateToMistakes?: () => void;
  onReturnToArena?: () => void;
  onClose: () => void;
}

export const SscTop100CompletionModal: React.FC<SscTop100CompletionModalProps> = ({
  category,
  score,
  accuracy: passedAccuracy,
  mistakeCount: passedMistakeCount,
  totalSolved,
  correctCount = 0,
  totalQuestions = 100,
  onRetake,
  onRestartCategory,
  onReviewMistakes,
  onNavigateToMistakes,
  onReturnToArena,
  onClose,
}) => {
  const catInfo = SSC_TOP_100_CATEGORIES.find(c => c.id === category);
  const total = totalSolved || totalQuestions;
  const effectiveMistakes = passedMistakeCount !== undefined ? passedMistakeCount : Math.max(0, total - correctCount);
  const effectiveAccuracy = passedAccuracy !== undefined ? passedAccuracy : (total > 0 ? Math.round(((total - effectiveMistakes) / total) * 100) : 0);
  const effectiveWrongAccuracy = 100 - effectiveAccuracy;
  const effectiveCorrect = total - effectiveMistakes;

  const handleRetake = () => {
    soundManager.playTap();
    if (onRestartCategory) {
      onRestartCategory();
    } else if (onRetake) {
      onRetake();
    }
  };

  const handleMistakes = () => {
    soundManager.playTap();
    if (onReviewMistakes) {
      onReviewMistakes();
    } else if (onNavigateToMistakes) {
      onNavigateToMistakes();
    }
  };

  const handleHome = () => {
    soundManager.playTap();
    if (onReturnToArena) {
      onReturnToArena();
    } else {
      onClose();
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 dark:bg-black/80 backdrop-blur-md animate-fade-in">
      <div className="relative w-full max-w-md bg-white dark:bg-[#111318] border border-[#E5E0D8] dark:border-[#272B36] rounded-2xl p-6 sm:p-7 shadow-2xl overflow-hidden text-center">
        {/* Trophy Icon */}
        <div className="relative mx-auto w-16 h-16 rounded-2xl bg-[#FFF7ED] dark:bg-[#3A190A] border border-[#FDBA74] dark:border-[#8A4423] flex items-center justify-center mb-4">
          <Trophy className="w-8 h-8 text-[#C2410C] dark:text-[#FB923C] stroke-[2.2]" />
        </div>

        {/* Badge */}
        <div className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-[11px] font-daybreak-mono font-semibold tracking-wider uppercase bg-[#FFF7ED] dark:bg-[#3A190A] border border-[#FDBA74] dark:border-[#8A4423] text-[#9A3412] dark:text-[#FB923C] mb-3">
          <Flame className="w-3.5 h-3.5 fill-current" />
          SSC TOP 100 MASTERED
        </div>

        {/* Heading */}
        <h2 className="font-daybreak-serif text-2xl font-bold text-[#111318] dark:text-white tracking-tight">
          Drill Completed!
        </h2>
        <p className="text-sm font-semibold text-[#9A3412] dark:text-[#FB923C] mt-1">
          {catInfo?.title} ({catInfo?.hindiTitle})
        </p>
        <p className="text-xs sm:text-sm text-[#6B7280] dark:text-[#9CA3AF] mt-2 max-w-sm mx-auto leading-relaxed">
          You conquered all 100 high-frequency PYQs asked across SSC CGL, CHSL, CPO &amp; MTS!
        </p>

        {/* Stats Grid with Clear Right/Wrong Percentages */}
        <div className="grid grid-cols-3 gap-2.5 my-5 tabular-nums">
          <div className="bg-[#F0FDFA] dark:bg-[#0D2C28] border border-[#5EEAD4] dark:border-[#14B8A6] rounded-xl p-3 text-center">
            <div className="text-[11px] font-semibold text-[#0F766E] dark:text-[#2DD4BF] uppercase tracking-wider flex items-center justify-center gap-1">
              <CheckCircle2 className="w-3.5 h-3.5" />
              Right %
            </div>
            <div className="font-daybreak-serif text-2xl font-bold text-[#0F766E] dark:text-[#2DD4BF] mt-1">
              {effectiveAccuracy}%
            </div>
            <div className="text-[11px] font-medium text-[#374151] dark:text-[#D1D5DB] mt-0.5">
              {effectiveCorrect} Correct
            </div>
          </div>

          <div className="bg-[#FEF2F2] dark:bg-[#331517] border border-[#FCA5A5] dark:border-[#DC2626] rounded-xl p-3 text-center">
            <div className="text-[11px] font-semibold text-[#B91C1C] dark:text-[#F87171] uppercase tracking-wider flex items-center justify-center gap-1">
              <RotateCcw className="w-3.5 h-3.5" />
              Wrong %
            </div>
            <div className="font-daybreak-serif text-2xl font-bold text-[#B91C1C] dark:text-[#F87171] mt-1">
              {effectiveWrongAccuracy}%
            </div>
            <div className="text-[11px] font-medium text-[#374151] dark:text-[#D1D5DB] mt-0.5">
              {effectiveMistakes} Wrong
            </div>
          </div>

          <div className="bg-[#F3EFE9] dark:bg-[#181B22] border border-[#E5E0D8] dark:border-[#272B36] rounded-xl p-3 text-center">
            <div className="text-[11px] font-semibold text-[#9A3412] dark:text-[#FB923C] uppercase tracking-wider flex items-center justify-center gap-1">
              <Award className="w-3.5 h-3.5" />
              Solved
            </div>
            <div className="font-daybreak-serif text-2xl font-bold text-[#9A3412] dark:text-[#FB923C] mt-1">
              {total}/{totalQuestions}
            </div>
            <div className="text-[11px] font-medium text-[#374151] dark:text-[#D1D5DB] mt-0.5">
              100% Complete
            </div>
          </div>
        </div>

        {/* Benefits Note */}
        <div className="flex items-center gap-2.5 p-3 rounded-xl bg-[#F3EFE9] dark:bg-[#181B22] border border-[#E5E0D8] dark:border-[#272B36] text-left text-xs text-[#374151] dark:text-[#D1D5DB] mb-5">
          <ShieldCheck className="w-5 h-5 text-[#0F766E] dark:text-[#2DD4BF] shrink-0" />
          <span>
            Every question has been tracked into your <strong className="text-[#111318] dark:text-white">Daily Target</strong>,{' '}
            <strong className="text-[#111318] dark:text-white">Mistake Vault</strong>, and <strong className="text-[#111318] dark:text-white">Vocab Mentor</strong> analytics.
          </span>
        </div>

        {/* Action Buttons */}
        <div className="space-y-2.5">
          {effectiveMistakes > 0 && (onReviewMistakes || onNavigateToMistakes) && (
            <button
              onClick={handleMistakes}
              className="w-full py-3 px-4 bg-[#FEF2F2] dark:bg-[#331517] hover:opacity-90 border border-[#FCA5A5] dark:border-[#DC2626] text-[#B91C1C] dark:text-white font-semibold rounded-xl text-sm flex items-center justify-center gap-2 transition-opacity cursor-pointer"
            >
              <BookOpen className="w-4 h-4 text-[#B91C1C] dark:text-[#F87171]" />
              Review {effectiveMistakes} Mistakes in Mistake Vault
            </button>
          )}

          <div className="grid grid-cols-2 gap-2.5">
            <button
              onClick={handleRetake}
              className="py-3 px-4 bg-[#F3EFE9] dark:bg-[#181B22] hover:bg-[#EAE3D8] dark:hover:bg-[#222630] border border-[#E5E0D8] dark:border-[#272B36] text-[#111318] dark:text-white font-semibold rounded-xl text-sm flex items-center justify-center gap-2 transition-colors cursor-pointer"
            >
              <RotateCcw className="w-4 h-4 text-[#9A3412] dark:text-[#FB923C]" />
              Start Again
            </button>

            <button
              onClick={handleHome}
              className="py-3 px-4 bg-[#C2410C] hover:bg-[#9A3412] dark:hover:bg-[#D94E14] text-white font-semibold rounded-xl text-sm flex items-center justify-center gap-1.5 transition-colors cursor-pointer"
            >
              Arena Home
              <ArrowRight className="w-4 h-4" />
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
