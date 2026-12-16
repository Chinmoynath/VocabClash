import React, { useState, useEffect } from 'react';
import { motion, AnimatePresence } from 'motion/react';
import { SavedWord, Question } from '../types';
import { questionReviewScheduler } from '../services/questionReviewScheduler';
import { recordAttemptEvent } from '../services/attemptTrackingService';
import { trackDueRevisionStart, trackDueRevisionComplete } from '../services/analyticsService';
import { soundManager } from '../utils/audio';
import { triggerGlobalQuestionSolved } from '../utils/streakManager';
import { resolveRevisionCard, NormalizedMistakeVaultItem } from '../utils/mistakeVaultCardResolver';
import { questionBankEngine } from '../services/questionBankEngine';
import { 
  Brain, 
  X, 
  CheckCircle2, 
  RotateCw, 
  ChevronRight, 
  Sparkles, 
  Star, 
  Flame, 
  Trophy,
  ArrowRight,
  Eye,
  Check,
  AlertCircle
} from 'lucide-react';

interface DueRevisionSessionModalProps {
  isOpen: boolean;
  dueWords: SavedWord[];
  onClose: () => void;
  onSessionFinished?: () => void;
}

const BATCH_SIZE = 10;

export const DueRevisionSessionModal: React.FC<DueRevisionSessionModalProps> = ({
  isOpen,
  dueWords,
  onClose,
  onSessionFinished,
}) => {
  const [batchStartIndex, setBatchStartIndex] = useState<number>(0);
  const [currentIndex, setCurrentIndex] = useState<number>(0);
  const [isRevealed, setIsRevealed] = useState<boolean>(false);
  const [sessionResults, setSessionResults] = useState<{
    reviewed: number;
    strengthened: number;
    stillWeak: number;
  }>({
    reviewed: 0,
    strengthened: 0,
    stillWeak: 0,
  });
  const [isCompleted, setIsCompleted] = useState<boolean>(false);
  const [cardStartTime, setCardStartTime] = useState<number>(Date.now());
  const [, setBankRevision] = useState<number>(0);

  useEffect(() => {
    return questionBankEngine.subscribeToQuestionUpdates(() => {
      setBankRevision(prev => prev + 1);
    });
  }, []);

  useEffect(() => {
    if (isOpen) {
      setBatchStartIndex(0);
      setCurrentIndex(0);
      setIsRevealed(false);
      setIsCompleted(false);
      setSessionResults({ reviewed: 0, strengthened: 0, stillWeak: 0 });
      setCardStartTime(Date.now());
      if (dueWords.length > 0) {
        trackDueRevisionStart(Math.min(BATCH_SIZE, dueWords.length));
      }
    }
  }, [isOpen, dueWords.length]);

  if (!isOpen || dueWords.length === 0) return null;

  const currentBatch = dueWords.slice(batchStartIndex, batchStartIndex + BATCH_SIZE);
  const totalInBatch = currentBatch.length;
  const currentItem = currentBatch[currentIndex];
  const remainingDueCount = Math.max(0, dueWords.length - (batchStartIndex + currentBatch.length));

  const handleRateCard = (grade: 'again' | 'good' | 'easy') => {
    if (!currentItem) return;

    const responseTimeMs = Date.now() - cardStartTime;
    const isCorrect = grade !== 'again';
    const isStrengthened = grade === 'good' || grade === 'easy';

    if (isStrengthened) {
      soundManager.playCorrect();
    } else {
      soundManager.playWrong();
    }

    // 1. Authoritative Spaced Repetition Record
    questionReviewScheduler.recordAttempt(currentItem.question, isCorrect, responseTimeMs);

    // Broadcast question solved to daily streak & targets
    triggerGlobalQuestionSolved();

    // 2. Authoritative Attempt Log
    recordAttemptEvent({
      questionId: currentItem.question.id,
      conceptKey: currentItem.question.memoryKey || currentItem.question.wordOrPhrase,
      category: currentItem.question.category,
      correct: isCorrect,
      source: 'mistake_review',
      responseTimeMs,
    });

    const nextReviewed = sessionResults.reviewed + 1;
    const nextStrengthened = sessionResults.strengthened + (isStrengthened ? 1 : 0);
    const nextStillWeak = sessionResults.stillWeak + (!isStrengthened ? 1 : 0);

    setSessionResults({
      reviewed: nextReviewed,
      strengthened: nextStrengthened,
      stillWeak: nextStillWeak,
    });

    if (currentIndex + 1 < totalInBatch) {
      setCurrentIndex(prev => prev + 1);
      setIsRevealed(false);
      setCardStartTime(Date.now());
    } else {
      // Batch Completed!
      setIsCompleted(true);
      soundManager.playVictory();
      const accuracy = Math.round((nextStrengthened / totalInBatch) * 100);
      trackDueRevisionComplete({
        count: totalInBatch,
        strengthenedCount: nextStrengthened,
        accuracy,
      });
      if (onSessionFinished) {
        onSessionFinished();
      }
      questionReviewScheduler.flushCloudSync().catch(() => {});
    }
  };

  const cardData: NormalizedMistakeVaultItem | null = currentItem 
    ? resolveRevisionCard(currentItem.question, currentItem) 
    : null;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 bg-slate-900/50 dark:bg-[#0A0B0E]/90 backdrop-blur-md animate-fadeIn">
      <div 
        className="bg-[#F8FAFC] border border-[#E2E8F0] dark:bg-[#111318] dark:border-[#272B36] rounded-2xl sm:rounded-3xl dark:rounded-xl shadow-2xl max-w-xl w-full max-h-[90vh] flex flex-col overflow-hidden text-[#0F172A] dark:text-white"
        onClick={e => e.stopPropagation()}
      >
        {/* Header Bar */}
        <div className="px-4 sm:px-6 py-4 border-b border-[#E2E8F0] bg-white dark:border-[#272B36] dark:bg-[#111318] flex items-center justify-between shrink-0">
          <div className="flex items-center gap-2.5 sm:gap-3">
            <div className="w-9 h-9 dark:w-10 dark:h-10 rounded-xl dark:rounded-lg bg-[#E6F7F5] border border-[#B2E3DD] text-[#006A63] dark:bg-[#3A190A] dark:border-[#8A4423] dark:text-[#FB923C] flex items-center justify-center font-bold shrink-0">
              <Brain className="w-5 h-5 text-[#006A63] dark:text-[#FB923C]" />
            </div>
            <div>
              <h2 className="text-sm sm:text-base font-daybreak-serif dark:font-sans font-bold dark:font-semibold text-[#0F172A] dark:text-white dark:uppercase tracking-tight dark:tracking-wide">
                Due Mistake Revision
              </h2>
              <p className="text-[11px] dark:text-xs text-[#475569] dark:text-[#9CA3AF] dark:tabular-nums">
                {dueWords.length > BATCH_SIZE ? `Micro-Session (${totalInBatch} of ${dueWords.length} due)` : 'Spaced Repetition Flashcards'}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-3 shrink-0">
            {!isCompleted && (
              <span className="text-xs font-daybreak-mono dark:font-mono font-bold dark:font-semibold px-2.5 py-1 rounded-lg bg-[#F1F5F9] border border-[#E2E8F0] text-[#006A63] dark:bg-[#181B22] dark:border-[#272B36] dark:text-[#D1D5DB] tabular-nums">
                {currentIndex + 1} / {totalInBatch}
              </span>
            )}
            <button
              onClick={() => {
                soundManager.playTap();
                onClose();
              }}
              className="w-8 h-8 rounded-full dark:rounded-lg bg-white border border-[#E2E8F0] text-[#475569] hover:text-[#0F172A] hover:bg-[#F1F5F9] dark:bg-transparent dark:border-transparent dark:text-[#9CA3AF] dark:hover:text-white dark:hover:bg-[#222630] flex items-center justify-center transition-colors cursor-pointer"
              aria-label="Close revision session"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Modal Body */}
        <div className="flex-1 overflow-y-auto p-4 sm:p-6 space-y-4">
          {!isCompleted && cardData ? (
            <div className="space-y-4">
              {/* Progress Bar */}
              <div className="w-full bg-[#E2E8F0] dark:bg-[#181B22] h-1.5 rounded-full overflow-hidden">
                <div 
                  className="bg-[#006A63] dark:bg-[#FB923C] h-full transition-all duration-300 rounded-full"
                  style={{ width: `${((currentIndex + 1) / totalInBatch) * 100}%` }}
                />
              </div>

              {/* Revision Flashcard */}
              <div className="bg-white border border-[#E2E8F0] shadow-[0_1px_2px_rgba(15,23,42,0.03)] dark:bg-[#181B22] dark:border-[#272B36] dark:shadow-none rounded-2xl dark:rounded-xl p-4 sm:p-5 space-y-4">
                {/* Word & Category */}
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <span className="text-[11px] dark:text-xs font-bold dark:font-semibold text-[#0051AF] dark:text-[#2DD4BF] uppercase tracking-wider">
                      {cardData.categoryDisplay}
                    </span>
                    <h3 className="text-2xl font-daybreak-serif font-bold text-[#0F172A] dark:text-white uppercase tracking-wide mt-0.5 dark:mt-1.5">
                      {cardData.target}
                    </h3>
                  </div>

                  <span className="text-[11px] font-semibold px-2.5 py-0.5 rounded-full bg-[#FEF2F2] text-[#BA1A1A] border border-[#FECACA] dark:bg-[#331517] dark:text-[#F87171] dark:border-[#DC2626] tabular-nums shrink-0">
                    {cardData.mistakeCount}× Missed
                  </span>
                </div>

                {/* Target Hindi / Meaning Clue if available */}
                {(cardData.targetMeaning || cardData.targetHindiMeaning) && (
                  <div className="bg-[#F8FAFC] border border-[#E2E8F0] dark:bg-[#111318] dark:border-[#272B36] rounded-xl dark:rounded-lg p-3 text-xs sm:text-sm text-[#475569] dark:text-[#D1D5DB] space-y-1">
                    {cardData.targetMeaning && (
                      <p className="leading-relaxed text-[#0F172A] dark:text-[#D1D5DB]">{cardData.targetMeaning}</p>
                    )}
                    {cardData.targetHindiMeaning && (
                      <p className="text-[#9B2F00] dark:text-[#FB923C] font-medium">{cardData.targetHindiMeaning}</p>
                    )}
                  </div>
                )}

                {/* Reveal Answer Trigger / Answer Details */}
                {!isRevealed ? (
                  <button
                    onClick={() => {
                      soundManager.playTap();
                      setIsRevealed(true);
                    }}
                    className="w-full py-4 dark:py-3 rounded-xl dark:rounded-lg border border-dashed border-[#CBD5E1] hover:border-[#006A63] bg-[#F8FAFC] hover:bg-[#E6F7F5]/60 text-[#006A63] dark:border-[#3E4454] dark:hover:border-[#8A4423] dark:bg-[#111318] dark:hover:bg-[#222630] dark:text-white flex items-center justify-center gap-2 font-bold dark:font-semibold text-sm transition-all cursor-pointer group active:scale-99"
                  >
                    <Eye className="w-4 h-4 dark:text-[#FB923C] group-hover:scale-110 transition-transform" />
                    <span>Tap to Reveal Meaning &amp; Answer</span>
                  </button>
                ) : (
                  <motion.div
                    initial={{ opacity: 0, y: 8 }}
                    animate={{ opacity: 1, y: 0 }}
                    className="space-y-3"
                  >
                    {/* Answer & Meaning */}
                    <div className="bg-[#E6F7F5] border border-[#B2E3DD] dark:bg-[#0D2C28] dark:border-[#14B8A6] rounded-xl dark:rounded-lg p-3.5 space-y-1.5">
                      <div className="text-[10px] dark:text-[11px] font-bold uppercase tracking-wider text-[#006A63] dark:text-[#2DD4BF]">
                        {cardData.relation}
                      </div>
                      <div className="text-base sm:text-lg font-daybreak-serif dark:font-sans font-bold text-[#003733] dark:text-white tracking-wide uppercase flex items-center gap-2">
                        <span>{cardData.answer}</span>
                        <CheckCircle2 className="w-4 h-4 text-[#006A63] dark:text-[#2DD4BF] shrink-0" />
                      </div>
                      {cardData.answerMeaning && (
                        <p className="text-xs sm:text-sm text-[#003733] dark:text-[#D1D5DB] leading-relaxed">
                          {cardData.answerMeaning}
                        </p>
                      )}
                      {cardData.answerHindiMeaning && (
                        <p className="text-xs text-[#006A63] dark:text-[#FB923C] font-medium">
                          {cardData.answerHindiMeaning}
                        </p>
                      )}
                    </div>

                    {/* Memory Hook */}
                    {cardData.mnemonic && (
                      <div className="bg-[#FEF3C7] border border-[#FDE68A] dark:bg-[#2E2008] dark:border-[#92400E] rounded-xl dark:rounded-lg p-3 text-xs">
                        <span className="font-bold text-[#B45309] dark:text-[#FBBF24] flex items-center gap-1.5">
                          💡 Memory Hook
                        </span>
                        <p className="text-[#0F172A] dark:text-[#D1D5DB] mt-1 leading-relaxed">
                          {cardData.mnemonic}
                        </p>
                      </div>
                    )}
                  </motion.div>
                )}
              </div>

              {/* Rating Actions (Shown when revealed) */}
              {isRevealed && (
                <motion.div 
                  initial={{ opacity: 0, y: 10 }}
                  animate={{ opacity: 1, y: 0 }}
                  className="space-y-2 pt-1"
                >
                  <p className="text-center text-[11px] font-bold text-[#475569] dark:text-[#9CA3AF] uppercase tracking-wider">
                    How well did you recall this word?
                  </p>
                  <div className="grid grid-cols-3 gap-2">
                    <button
                      onClick={() => handleRateCard('again')}
                      className="p-3 rounded-xl dark:rounded-lg bg-[#FEF2F2] hover:bg-[#FEE2E2] border border-[#FECACA] hover:border-[#BA1A1A] text-[#93000A] dark:bg-[#331517] dark:hover:bg-[#451A1D] dark:border-[#DC2626] dark:text-white flex flex-col items-center justify-center gap-1 transition-all active:scale-97 cursor-pointer"
                    >
                      <span className="text-sm font-bold">❌ Forgot</span>
                      <span className="text-[10px] text-[#BA1A1A] dark:text-[#F87171] font-mono">Repeat soon</span>
                    </button>

                    <button
                      onClick={() => handleRateCard('good')}
                      className="p-3 rounded-xl dark:rounded-lg bg-[#EFF6FF] hover:bg-[#DBEAFE] border border-[#BFDBFE] hover:border-[#0051AF] text-[#002E69] dark:bg-[#3A190A] dark:hover:bg-[#4A210D] dark:border-[#8A4423] dark:hover:border-[#FB923C] dark:text-white flex flex-col items-center justify-center gap-1 transition-all active:scale-97 cursor-pointer"
                    >
                      <span className="text-sm font-bold">👍 Recalled</span>
                      <span className="text-[10px] text-[#0051AF] dark:text-[#FB923C] font-mono">+3-7 Days</span>
                    </button>

                    <button
                      onClick={() => handleRateCard('easy')}
                      className="p-3 rounded-xl dark:rounded-lg bg-[#E6F7F5] hover:bg-[#CCF0EB] border border-[#B2E3DD] hover:border-[#006A63] text-[#003733] dark:bg-[#0D2C28] dark:hover:bg-[#123B36] dark:border-[#14B8A6] dark:text-white flex flex-col items-center justify-center gap-1 transition-all active:scale-97 cursor-pointer"
                    >
                      <span className="text-sm font-bold">⭐ Mastered</span>
                      <span className="text-[10px] text-[#006A63] dark:text-[#2DD4BF] font-mono">+14-30 Days</span>
                    </button>
                  </div>
                </motion.div>
              )}
            </div>
          ) : isCompleted ? (
            /* Session Completed Screen */
            <div className="text-center py-6 space-y-5 animate-fadeIn">
              <div className="w-16 h-16 rounded-2xl dark:rounded-xl bg-[#FEF3C7] border border-[#FDE68A] dark:bg-[#3A190A] dark:border-[#8A4423] text-slate-950 dark:text-[#FB923C] mx-auto flex items-center justify-center text-3xl shadow-sm dark:shadow-none animate-bounce">
                🏆
              </div>

              <div className="space-y-1">
                <h3 className="text-xl sm:text-2xl font-daybreak-serif dark:font-sans font-bold text-[#0F172A] dark:text-white dark:uppercase tracking-tight dark:tracking-wide">
                  {remainingDueCount > 0 ? 'Batch Completed!' : 'Revision Completed!'}
                </h3>
                <p className="text-xs sm:text-sm text-[#475569] dark:text-[#9CA3AF]">
                  {remainingDueCount > 0 
                    ? `Great focus! ${remainingDueCount} more due in queue.`
                    : 'Your spaced repetition schedule has been updated.'}
                </p>
              </div>

              {/* Outcome Metrics */}
              <div className="grid grid-cols-3 gap-2.5 max-w-sm mx-auto">
                <div className="bg-white border border-[#E2E8F0] dark:bg-[#181B22] dark:border-[#272B36] rounded-xl dark:rounded-lg p-3 text-center">
                  <div className="text-lg font-daybreak-mono dark:font-mono font-bold text-[#0F172A] dark:text-white tabular-nums">{sessionResults.reviewed}</div>
                  <div className="text-[10px] text-[#475569] dark:text-[#9CA3AF] uppercase font-bold">Reviewed</div>
                </div>

                <div className="bg-[#E6F7F5] border border-[#B2E3DD] dark:bg-[#0D2C28] dark:border-[#14B8A6] rounded-xl dark:rounded-lg p-3 text-center">
                  <div className="text-lg font-daybreak-mono dark:font-mono font-bold text-[#006A63] dark:text-[#2DD4BF] tabular-nums">{sessionResults.strengthened}</div>
                  <div className="text-[10px] text-[#006A63] dark:text-[#D1D5DB] uppercase font-bold">Strengthened</div>
                </div>

                <div className="bg-[#FEF2F2] border border-[#FECACA] dark:bg-[#331517] dark:border-[#DC2626] rounded-xl dark:rounded-lg p-3 text-center">
                  <div className="text-lg font-daybreak-mono dark:font-mono font-bold text-[#BA1A1A] dark:text-[#F87171] tabular-nums">{sessionResults.stillWeak}</div>
                  <div className="text-[10px] text-[#BA1A1A] dark:text-[#D1D5DB] uppercase font-bold">Still Weak</div>
                </div>
              </div>

              {remainingDueCount > 0 ? (
                <div className="space-y-2.5 max-w-sm mx-auto">
                  <button
                    onClick={() => {
                      soundManager.playTap();
                      setBatchStartIndex(prev => prev + BATCH_SIZE);
                      setCurrentIndex(0);
                      setIsRevealed(false);
                      setIsCompleted(false);
                      setSessionResults({ reviewed: 0, strengthened: 0, stillWeak: 0 });
                      setCardStartTime(Date.now());
                    }}
                    className="w-full py-3.5 px-6 rounded-xl dark:rounded-lg bg-[#006A63] hover:bg-[#00554F] dark:bg-[#C2410C] dark:hover:bg-[#D94E14] text-white font-bold text-sm uppercase tracking-wide shadow-sm dark:shadow-none cursor-pointer transition-all flex items-center justify-center gap-2"
                  >
                    <span>Review {Math.min(10, remainingDueCount)} More</span>
                    <ChevronRight className="w-4 h-4 text-white/90 dark:text-white" />
                  </button>

                  <button
                    onClick={() => {
                      soundManager.playTap();
                      onClose();
                    }}
                    className="w-full py-2.5 px-4 rounded-xl dark:rounded-lg bg-white hover:bg-[#F1F5F9] border border-[#E2E8F0] text-[#475569] hover:text-[#0F172A] dark:border-[#272B36] dark:bg-[#181B22] dark:hover:bg-[#222630] dark:text-[#D1D5DB] dark:hover:text-white font-bold text-xs uppercase tracking-wider cursor-pointer transition-colors"
                  >
                    Back to Home
                  </button>
                </div>
              ) : (
                <button
                  onClick={() => {
                    soundManager.playTap();
                    onClose();
                  }}
                  className="w-full max-w-sm mx-auto py-3.5 px-6 rounded-xl dark:rounded-lg bg-[#006A63] hover:bg-[#00554F] dark:bg-[#C2410C] dark:hover:bg-[#D94E14] text-white font-bold text-sm uppercase tracking-wide shadow-sm dark:shadow-none cursor-pointer transition-all flex items-center justify-center gap-2"
                >
                  <span>Return to Arena</span>
                  <ChevronRight className="w-4 h-4 text-white/90 dark:text-white" />
                </button>
              )}
            </div>
          ) : null}
        </div>
      </div>
    </div>
  );
};
