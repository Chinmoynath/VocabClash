import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  Bookmark,
  BookOpen,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Lightbulb,
  RotateCcw,
  Target,
  XCircle,
} from 'lucide-react';
import { Question } from '../types';
import {
  TOP100_BATCH_SIZE,
  TOP100_CATEGORIES,
  Top100Collection,
  Top100RankedItem,
} from '../services/top100Service';
import {
  computeTop100ProgressSummary,
  Top100CollectionProgress,
  top100ProgressService,
} from '../services/top100ProgressService';
import {
  isPlaceholderDefinitionText,
  resolveCardEducation,
} from '../utils/questionEducationResolver';
import { QuestionSolutionBreakdown } from './QuestionSolutionBreakdown';
import { ExamAppearancesBadge } from './ExamAppearancesBadge';
import { getAdaptiveQuestionTextClass } from '../utils/questionTypography';
import { resolveQuestionOptionDetails, OptionDetail } from '../utils/optionExplanations';
import {
  trackTop100BatchCompleted,
  trackTop100CollectionCompleted,
  trackTop100PracticeStart,
  trackTop100QuestionAnswered,
} from '../services/analyticsService';
import { soundManager } from '../utils/audio';
import { triggerGlobalQuestionSolved } from '../utils/streakManager';

interface Top100PracticeViewProps {
  collection: Top100Collection;
  progress: Top100CollectionProgress;
  userId?: string | null;
  incorrectOnly?: boolean;
  bookmarkedIds: Set<string>;
  onProgressChange: (next: Top100CollectionProgress) => void;
  onSaveMistakeToVault?: (question: Question) => void;
  onToggleBookmarkQuestion?: (question: Question) => void;
  onOpenRevision: () => void;
  onBackToHub: () => void;
}

const OPTION_LETTERS = ['A', 'B', 'C', 'D'] as const;

const CATEGORY_PROMPT_PREFIX: Record<string, string> = {
  synonyms: 'Select the most appropriate synonym of:',
  antonyms: 'Select the most appropriate antonym of:',
  ows: 'Select the one word substitution for:',
  idioms: 'Select the most appropriate meaning of the idiom:',
};

export const Top100PracticeView: React.FC<Top100PracticeViewProps> = ({
  collection,
  progress,
  userId,
  incorrectOnly = false,
  bookmarkedIds,
  onProgressChange,
  onSaveMistakeToVault,
  onToggleBookmarkQuestion,
  onOpenRevision,
  onBackToHub,
}) => {
  const [practiceModeIncorrectOnly, setPracticeModeIncorrectOnly] = useState(incorrectOnly);
  const totalBatches = Math.max(1, Math.ceil(collection.items.length / TOP100_BATCH_SIZE));

  const computeStartBatchIndex = (prog: Top100CollectionProgress): number => {
    if (collection.items.length === 0) return 0;
    const rawCursor = Math.max(0, prog.practiceCursorIndex || 0);
    if (rawCursor >= collection.items.length) {
      // Find first unattempted item if any, else start at last batch
      const attemptedSet = new Set(prog.attemptedIds);
      const firstUnattempted = collection.items.findIndex(
        (item) => !attemptedSet.has(item.question.id)
      );
      if (firstUnattempted >= 0) {
        return Math.floor(firstUnattempted / TOP100_BATCH_SIZE);
      }
      return 0;
    }
    return Math.min(totalBatches - 1, Math.floor(rawCursor / TOP100_BATCH_SIZE));
  };

  const [batchIndex, setBatchIndex] = useState<number>(() => computeStartBatchIndex(progress));
  const [sessionItems, setSessionItems] = useState<Top100RankedItem[]>(() => {
    if (incorrectOnly) {
      const incSet = new Set(progress.incorrectIds);
      return collection.items.filter((item) => incSet.has(item.question.id)).slice(0, TOP100_BATCH_SIZE);
    }
    const startBatch = computeStartBatchIndex(progress);
    const start = startBatch * TOP100_BATCH_SIZE;
    return collection.items.slice(start, start + TOP100_BATCH_SIZE);
  });

  const [questionIdx, setQuestionIdx] = useState<number>(() => {
    if (incorrectOnly || collection.items.length === 0) return 0;
    const rawCursor = Math.max(0, progress.practiceCursorIndex || 0);
    if (rawCursor >= collection.items.length) return 0;
    const offset = rawCursor % TOP100_BATCH_SIZE;
    const startBatch = computeStartBatchIndex(progress);
    const batchLen = Math.min(
      TOP100_BATCH_SIZE,
      Math.max(0, collection.items.length - startBatch * TOP100_BATCH_SIZE)
    );
    return Math.min(offset, Math.max(0, batchLen - 1));
  });
  const [answersByIndex, setAnswersByIndex] = useState<Record<number, number>>({});
  const [batchCorrect, setBatchCorrect] = useState<number>(0);
  const [batchIncorrect, setBatchIncorrect] = useState<number>(0);
  const [isBatchComplete, setIsBatchComplete] = useState<boolean>(false);
  const [confirmRestart, setConfirmRestart] = useState<boolean>(false);
  const trackedSessionKeyRef = useRef<string>('');

  const categoryMeta = useMemo(
    () => TOP100_CATEGORIES.find((c) => c.id === collection.category),
    [collection.category]
  );

  // Track top100_practice_start once per batch start
  useEffect(() => {
    if (sessionItems.length === 0) return;
    const sessionKey = `${collection.collectionKey}_${practiceModeIncorrectOnly ? 'inc' : 'std'}_${batchIndex}_${sessionItems[0]?.question.id}`;
    if (trackedSessionKeyRef.current === sessionKey) return;
    trackedSessionKeyRef.current = sessionKey;

    trackTop100PracticeStart({
      exam_group: collection.examGroup,
      exam_name: collection.examLabel,
      vocabulary_category: collection.category,
      question_count: sessionItems.length,
      batch_number: batchIndex + 1,
      is_incorrect_only: practiceModeIncorrectOnly,
    });
  }, [collection, batchIndex, practiceModeIncorrectOnly, sessionItems]);

  const currentItem = sessionItems[questionIdx];
  const currentQuestion = currentItem?.question;
  const selectedOption = answersByIndex[questionIdx] ?? null;
  const isAnswered = selectedOption !== null;
  const isCorrectAnswer =
    isAnswered && currentQuestion ? selectedOption === currentQuestion.correctIndex : false;

  const education = useMemo(
    () => (currentQuestion ? resolveCardEducation(currentQuestion) : null),
    [currentQuestion]
  );

  const optionDetails: OptionDetail[] = useMemo(() => {
    if (!currentQuestion) return [];
    return resolveQuestionOptionDetails(currentQuestion);
  }, [currentQuestion]);

  const summary = useMemo(
    () => computeTop100ProgressSummary(progress, collection.questionIds),
    [progress, collection.questionIds]
  );

  const masteredSet = useMemo(() => new Set(progress.masteredIds), [progress.masteredIds]);
  const isMastered = currentQuestion ? masteredSet.has(currentQuestion.id) : false;
  const isBookmarked = currentQuestion ? bookmarkedIds.has(currentQuestion.id) : false;

  const startStandardBatch = (nextBatchIdx: number) => {
    const safeIdx = Math.max(0, Math.min(totalBatches - 1, nextBatchIdx));
    const start = safeIdx * TOP100_BATCH_SIZE;
    const slice = collection.items.slice(start, start + TOP100_BATCH_SIZE);
    setPracticeModeIncorrectOnly(false);
    setBatchIndex(safeIdx);
    setSessionItems(slice);
    setQuestionIdx(0);
    setAnswersByIndex({});
    setBatchCorrect(0);
    setBatchIncorrect(0);
    setIsBatchComplete(false);
    setConfirmRestart(false);
  };

  const startIncorrectDrill = (latestProgress: Top100CollectionProgress) => {
    const incSet = new Set(latestProgress.incorrectIds);
    const slice = collection.items
      .filter((item) => incSet.has(item.question.id))
      .slice(0, TOP100_BATCH_SIZE);
    if (slice.length === 0) return;
    setPracticeModeIncorrectOnly(true);
    setBatchIndex(0);
    setSessionItems(slice);
    setQuestionIdx(0);
    setAnswersByIndex({});
    setBatchCorrect(0);
    setBatchIncorrect(0);
    setIsBatchComplete(false);
    setConfirmRestart(false);
  };

  const handleSelectOption = async (optIdx: number) => {
    if (isAnswered || !currentQuestion || !currentItem) return;
    setAnswersByIndex((prev) => ({ ...prev, [questionIdx]: optIdx }));
    triggerGlobalQuestionSolved();

    const correct = optIdx === currentQuestion.correctIndex;
    if (correct) {
      soundManager.playCorrect();
      setBatchCorrect((c) => c + 1);
    } else {
      soundManager.playWrong();
      setBatchIncorrect((c) => c + 1);
      // Automatically save incorrect answers to existing Mistake Vault
      if (onSaveMistakeToVault) {
        onSaveMistakeToVault(currentQuestion);
      }
    }

    const learningMode = practiceModeIncorrectOnly ? 'incorrect_practice' : 'practice';
    trackTop100QuestionAnswered({
      exam_group: collection.examGroup,
      exam_name: collection.examLabel,
      vocabulary_category: collection.category,
      learning_mode: learningMode,
      question_count: sessionItems.length,
      is_correct: correct,
      batch_number: batchIndex + 1,
    });

    const nextCursor = practiceModeIncorrectOnly
      ? undefined
      : Math.min(collection.items.length, currentItem.rank);

    const { progress: saved, justCompletedCollection } =
      await top100ProgressService.recordPracticeAnswer({
        uid: userId,
        examGroup: collection.examGroup,
        subExam: collection.subExam,
        category: collection.category,
        questionId: currentQuestion.id,
        isCorrect: correct,
        nextPracticeIndex: nextCursor,
        curatedQuestionIds: collection.questionIds,
      });

    onProgressChange(saved);

    if (justCompletedCollection) {
      const finalSummary = computeTop100ProgressSummary(saved, collection.questionIds);
      trackTop100CollectionCompleted({
        exam_group: collection.examGroup,
        exam_name: collection.examLabel,
        vocabulary_category: collection.category,
        learning_mode: learningMode,
        question_count: collection.items.length,
        correct_count: finalSummary.correctCount,
        incorrect_count: finalSummary.incorrectCount,
        accuracy: finalSummary.accuracyPercent,
        mastered_count: finalSummary.masteredCount,
      });
    }
  };

  const handlePrevQuestion = () => {
    if (questionIdx <= 0) return;
    soundManager.playTap();
    setQuestionIdx((i) => Math.max(0, i - 1));
  };

  const handleNextQuestion = async () => {
    soundManager.playTap();
    if (questionIdx < sessionItems.length - 1) {
      setQuestionIdx((i) => i + 1);
      return;
    }

    // Batch completed
    const answeredCount = batchCorrect + batchIncorrect;
    const accuracy = answeredCount > 0 ? Math.round((batchCorrect / answeredCount) * 100) : 0;

    trackTop100BatchCompleted({
      exam_group: collection.examGroup,
      exam_name: collection.examLabel,
      vocabulary_category: collection.category,
      learning_mode: practiceModeIncorrectOnly ? 'incorrect_practice' : 'practice',
      question_count: sessionItems.length,
      batch_number: batchIndex + 1,
      correct_count: batchCorrect,
      incorrect_count: batchIncorrect,
      accuracy,
    });

    const updated = await top100ProgressService.recordBatchCompleted({
      uid: userId,
      examGroup: collection.examGroup,
      subExam: collection.subExam,
      category: collection.category,
    });
    onProgressChange(updated);
    setIsBatchComplete(true);
  };

  const handleRestartPractice = async () => {
    soundManager.playTap();
    const reset = await top100ProgressService.restartPractice({
      uid: userId,
      examGroup: collection.examGroup,
      subExam: collection.subExam,
      category: collection.category,
    });
    onProgressChange(reset);
    startStandardBatch(0);
  };

  const handleToggleMastered = async () => {
    if (!currentQuestion) return;
    soundManager.playTap();
    const updated = await top100ProgressService.toggleMastered({
      uid: userId,
      examGroup: collection.examGroup,
      subExam: collection.subExam,
      category: collection.category,
      questionId: currentQuestion.id,
    });
    onProgressChange(updated);
  };

  const cleanMnemonic =
    education?.mnemonic && !isPlaceholderDefinitionText(education.mnemonic)
      ? education.mnemonic.trim()
      : '';

  if (sessionItems.length === 0) {
    return (
      <div className="w-full max-w-md mx-auto bg-white dark:bg-[#111318] border border-[#E5E0D8] dark:border-[#272B36] rounded-2xl p-8 text-center space-y-4">
        <p className="font-daybreak-serif text-lg font-bold text-[#111318] dark:text-white">
          {practiceModeIncorrectOnly
            ? 'No incorrect questions remaining in this collection.'
            : 'No practice questions available for this filter yet.'}
        </p>
        <div className="flex items-center justify-center gap-3 flex-wrap">
          {practiceModeIncorrectOnly && collection.items.length > 0 && (
            <button
              type="button"
              onClick={() => startStandardBatch(0)}
              className="px-4 py-2.5 rounded-xl bg-[#C2410C] hover:bg-[#9A3412] text-white text-xs font-semibold cursor-pointer transition-colors"
            >
              Start Batch 1
            </button>
          )}
          <button
            type="button"
            onClick={onBackToHub}
            className="px-4 py-2.5 rounded-xl bg-[#F3EFE9] dark:bg-[#181B22] hover:bg-[#EAE3D8] dark:hover:bg-[#222630] border border-[#E5E0D8] dark:border-[#272B36] text-xs font-semibold text-[#111318] dark:text-white cursor-pointer transition-colors"
          >
            Back to Top 100
          </button>
        </div>
      </div>
    );
  }

  if (isBatchComplete) {
    const batchTotal = batchCorrect + batchIncorrect;
    const batchAccuracy = batchTotal > 0 ? Math.round((batchCorrect / batchTotal) * 100) : 0;
    const hasNextBatch = !practiceModeIncorrectOnly && batchIndex + 1 < totalBatches;

    return (
      <div className="w-full max-w-md mx-auto py-4">
        <section className="w-full bg-white dark:bg-[#111318] border border-[#E5E0D8] dark:border-[#272B36] rounded-2xl p-6 sm:p-7 flex flex-col items-center text-center gap-5">
          {/* Completion Header */}
          <header className="flex flex-col items-center gap-1.5">
            <span className="font-daybreak-mono text-xs font-semibold text-[#9A3412] dark:text-[#FB923C] uppercase tracking-wider">
              {practiceModeIncorrectOnly
                ? 'Incorrect Drill Complete'
                : `Batch ${batchIndex + 1} of ${totalBatches} Complete`}
            </span>
            <h2 className="font-daybreak-serif text-2xl font-bold text-[#111318] dark:text-white leading-snug">
              {categoryMeta?.title} · {collection.examLabel}
            </h2>
            <p className="text-sm text-[#6B7280] dark:text-[#9CA3AF] tabular-nums">
              {summary.attemptedCount} of {summary.totalAvailable} questions attempted across this collection.
            </p>
          </header>

          {/* 3-Column Result Stats */}
          <div className="grid grid-cols-3 gap-2.5 w-full tabular-nums">
            <article className="bg-[#F3EFE9] dark:bg-[#181B22] border border-[#E5E0D8] dark:border-[#272B36] rounded-xl p-3 flex flex-col items-center gap-1 min-w-0">
              <span className="text-xs font-semibold text-[#374151] dark:text-[#9CA3AF]">Accuracy</span>
              <span className="font-daybreak-serif text-2xl font-bold text-[#9A3412] dark:text-[#FB923C]">
                {batchAccuracy}%
              </span>
            </article>
            <article className="bg-[#F0FDFA] dark:bg-[#0D2C28] border border-[#5EEAD4] dark:border-[#14B8A6] rounded-xl p-3 flex flex-col items-center gap-1 min-w-0">
              <span className="text-xs font-semibold text-[#0F766E] dark:text-[#2DD4BF]">Correct</span>
              <span className="font-daybreak-serif text-2xl font-bold text-[#0F766E] dark:text-[#2DD4BF]">
                {batchCorrect}
              </span>
            </article>
            <article className="bg-[#FEF2F2] dark:bg-[#331517] border border-[#FCA5A5] dark:border-[#DC2626] rounded-xl p-3 flex flex-col items-center gap-1 min-w-0">
              <span className="text-xs font-semibold text-[#B91C1C] dark:text-[#F87171]">Incorrect</span>
              <span className="font-daybreak-serif text-2xl font-bold text-[#B91C1C] dark:text-[#F87171]">
                {batchIncorrect}
              </span>
            </article>
          </div>

          {batchIncorrect > 0 && (
            <p className="text-sm text-[#374151] dark:text-[#D1D5DB] max-w-xs leading-relaxed">
              All missed words have been saved automatically to your Mistake Vault.
            </p>
          )}

          {/* Vertical Action Stack */}
          <div className="w-full flex flex-col gap-2.5">
            {hasNextBatch && (
              <button
                type="button"
                onClick={() => {
                  soundManager.playTap();
                  startStandardBatch(batchIndex + 1);
                }}
                className="w-full py-3 px-4 rounded-xl bg-[#C2410C] hover:bg-[#9A3412] dark:hover:bg-[#D94E14] text-white text-sm font-semibold flex items-center justify-center gap-2 transition-colors cursor-pointer"
              >
                <span>Start Batch {batchIndex + 2}</span>
                <ChevronRight className="w-4 h-4" />
              </button>
            )}

            {summary.incorrectCount > 0 && (
              <button
                type="button"
                onClick={() => {
                  soundManager.playTap();
                  startIncorrectDrill(progress);
                }}
                className="w-full py-3 px-4 rounded-xl bg-[#FEF2F2] dark:bg-[#331517] border border-[#FCA5A5] dark:border-[#DC2626] text-[#B91C1C] dark:text-white hover:opacity-90 text-sm font-semibold flex items-center justify-center gap-2 transition-opacity cursor-pointer tabular-nums"
              >
                <Target className="w-4 h-4 text-[#B91C1C] dark:text-[#F87171]" />
                <span>Practise Incorrect ({summary.incorrectCount})</span>
              </button>
            )}

            <button
              type="button"
              onClick={() => {
                soundManager.playTap();
                onOpenRevision();
              }}
              className="w-full py-3 px-4 rounded-xl bg-[#F3EFE9] dark:bg-[#181B22] hover:bg-[#EAE3D8] dark:hover:bg-[#222630] border border-[#E5E0D8] dark:border-[#272B36] hover:border-[#D1C7B8] dark:hover:border-[#3E4454] text-[#111318] dark:text-white text-sm font-semibold flex items-center justify-center gap-2 transition-colors cursor-pointer"
            >
              <BookOpen className="w-4 h-4 text-[#9A3412] dark:text-[#FB923C]" />
              <span>Continue Revision</span>
            </button>

            {!confirmRestart ? (
              <button
                type="button"
                onClick={() => setConfirmRestart(true)}
                className="w-full py-3 px-4 rounded-xl bg-[#F3EFE9] dark:bg-[#181B22] hover:bg-[#EAE3D8] dark:hover:bg-[#222630] border border-[#E5E0D8] dark:border-[#272B36] hover:border-[#D1C7B8] dark:hover:border-[#3E4454] text-[#111318] dark:text-white text-sm font-semibold flex items-center justify-center gap-2 transition-colors cursor-pointer"
              >
                <RotateCcw className="w-4 h-4 text-[#374151] dark:text-[#D1D5DB]" />
                <span>Restart Practice</span>
              </button>
            ) : (
              <button
                type="button"
                onClick={handleRestartPractice}
                className="w-full py-3 px-4 rounded-xl bg-[#FFF7ED] dark:bg-[#3A190A] border border-[#FDBA74] dark:border-[#8A4423] text-[#9A3412] dark:text-[#FB923C] text-sm font-semibold flex items-center justify-center gap-2 transition-colors cursor-pointer"
              >
                <RotateCcw className="w-4 h-4" />
                <span>Confirm Reset to Batch 1</span>
              </button>
            )}

            <button
              type="button"
              onClick={() => {
                soundManager.playTap();
                onBackToHub();
              }}
              className="w-full py-3 px-4 rounded-xl bg-[#F3EFE9] dark:bg-[#181B22] hover:bg-[#EAE3D8] dark:hover:bg-[#222630] border border-[#E5E0D8] dark:border-[#272B36] hover:border-[#D1C7B8] dark:hover:border-[#3E4454] text-[#374151] dark:text-[#D1D5DB] hover:text-[#111318] dark:hover:text-white text-sm font-semibold flex items-center justify-center gap-2 transition-colors cursor-pointer"
            >
              <ArrowLeft className="w-4 h-4" />
              <span>Back to Top 100</span>
            </button>
          </div>
        </section>
      </div>
    );
  }

  return (
    <div className="w-full max-w-2xl mx-auto space-y-3.5 pb-8">
      {/* Top Navigation Bar */}
      <header className="flex items-start justify-between gap-3">
        <div className="flex flex-col gap-1.5">
          <button
            type="button"
            onClick={() => {
              soundManager.playTap();
              onBackToHub();
            }}
            className="px-3 py-1.5 rounded-full bg-white dark:bg-[#111318] border border-[#E5E0D8] dark:border-[#272B36] text-[#111318] dark:text-white hover:bg-[#F3EFE9] dark:hover:bg-[#222630] inline-flex items-center gap-1.5 w-fit text-xs font-semibold transition-colors cursor-pointer"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            <span>Top 100</span>
          </button>

          <button
            type="button"
            onClick={() => {
              soundManager.playTap();
              onOpenRevision();
            }}
            className="px-3 py-1.5 rounded-full bg-white dark:bg-[#111318] border border-[#E5E0D8] dark:border-[#272B36] text-[#374151] dark:text-[#D1D5DB] hover:text-[#111318] dark:hover:text-white hover:bg-[#F3EFE9] dark:hover:bg-[#222630] inline-flex items-center gap-1.5 w-fit text-xs font-semibold transition-colors cursor-pointer"
          >
            <BookOpen className="w-3.5 h-3.5 text-[#9A3412] dark:text-[#FB923C]" />
            <span>Revise</span>
          </button>
        </div>

        <div className="flex flex-col items-end text-right tabular-nums min-w-0">
          <span className="font-daybreak-mono text-xs font-semibold text-[#9A3412] dark:text-[#FB923C] uppercase tracking-wider">
            {practiceModeIncorrectOnly
              ? `Incorrect · Q ${questionIdx + 1}/${sessionItems.length}`
              : `Batch ${batchIndex + 1}/${totalBatches} · Q ${questionIdx + 1}/${sessionItems.length}`}
          </span>
          <h1 className="text-sm sm:text-base font-semibold text-[#111318] dark:text-white truncate max-w-[220px] sm:max-w-xs mt-0.5">
            {categoryMeta?.shortTitle} · {collection.examLabel}
          </h1>
        </div>
      </header>

      {/* Progress & Batch Status */}
      <div className="space-y-1.5">
        <div className="w-full h-1.5 rounded-full bg-[#F3EFE9] dark:bg-[#111318] overflow-hidden">
          <div
            className="h-full rounded-full bg-[#C2410C] dark:bg-[#FB923C] transition-all duration-300"
            style={{
              width: `${Math.round(((questionIdx + (isAnswered ? 1 : 0)) / sessionItems.length) * 100)}%`,
            }}
          />
        </div>
        <div className="flex items-center justify-between text-xs tabular-nums">
          <span className="text-[#6B7280] dark:text-[#9CA3AF]">
            Rank #{currentItem.rank} of {collection.items.length}
          </span>
          <span className="text-[#374151] dark:text-[#D1D5DB]">
            Batch:{' '}
            <strong className="font-daybreak-mono font-semibold text-[#0F766E] dark:text-[#2DD4BF]">
              {batchCorrect}
            </strong>{' '}
            right ·{' '}
            <strong className="font-daybreak-mono font-semibold text-[#B91C1C] dark:text-[#F87171]">
              {batchIncorrect}
            </strong>{' '}
            wrong
          </span>
        </div>
      </div>

      {/* Main Question Card */}
      <article className="bg-white dark:bg-[#111318] border border-[#E5E0D8] dark:border-[#272B36] rounded-2xl p-4 sm:p-6 space-y-5">
        {/* Prompt & Controls */}
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2.5">
          <span className="text-xs sm:text-sm font-semibold text-[#374151] dark:text-[#D1D5DB]">
            {CATEGORY_PROMPT_PREFIX[collection.category] || 'Select the correct option:'}
          </span>

          <div className="flex items-center gap-1.5">
            {onToggleBookmarkQuestion && (
              <button
                type="button"
                onClick={() => {
                  soundManager.playTap();
                  onToggleBookmarkQuestion(currentQuestion);
                }}
                className={`w-9 h-9 rounded-lg border flex items-center justify-center transition-colors cursor-pointer ${
                  isBookmarked
                    ? 'bg-[#FFF7ED] dark:bg-[#3A190A] border-[#FDBA74] dark:border-[#8A4423] text-[#9A3412] dark:text-[#FB923C]'
                    : 'bg-[#F3EFE9] dark:bg-[#181B22] border-[#E5E0D8] dark:border-[#272B36] text-[#374151] dark:text-[#D1D5DB] hover:text-[#111318] dark:hover:text-white'
                }`}
                aria-label={isBookmarked ? 'Remove bookmark' : 'Bookmark question'}
              >
                <Bookmark className={`w-4 h-4 ${isBookmarked ? 'fill-current' : ''}`} />
              </button>
            )}

            <button
              type="button"
              onClick={handlePrevQuestion}
              disabled={questionIdx === 0}
              className="w-9 h-9 rounded-lg bg-[#F3EFE9] dark:bg-[#181B22] hover:bg-[#EAE3D8] dark:hover:bg-[#222630] disabled:opacity-35 disabled:cursor-not-allowed border border-[#E5E0D8] dark:border-[#272B36] text-[#374151] dark:text-[#D1D5DB] hover:text-[#111318] dark:hover:text-white flex items-center justify-center transition-colors cursor-pointer"
              aria-label="Previous question"
              title="Previous question"
            >
              <ChevronLeft className="w-4 h-4" />
            </button>

            <button
              type="button"
              onClick={handleNextQuestion}
              className={`inline-flex items-center gap-1 px-3 h-9 rounded-lg border text-xs font-semibold transition-colors cursor-pointer ${
                isAnswered
                  ? 'bg-[#C2410C] hover:bg-[#9A3412] border-[#C2410C] text-white'
                  : 'bg-[#F3EFE9] dark:bg-[#181B22] hover:bg-[#EAE3D8] dark:hover:bg-[#222630] border-[#E5E0D8] dark:border-[#272B36] text-[#111318] dark:text-white'
              }`}
              aria-label={questionIdx < sessionItems.length - 1 ? 'Next question' : 'Finish batch'}
              title={questionIdx < sessionItems.length - 1 ? 'Next question' : 'View Batch Summary'}
            >
              <span>{questionIdx < sessionItems.length - 1 ? 'Next' : 'Finish'}</span>
              <ChevronRight className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Target Word + Exam Badges */}
        <div className="flex flex-col items-center text-center py-0.5 sm:py-1 space-y-2 sm:space-y-3">
          <h2 className={`font-daybreak-serif ${getAdaptiveQuestionTextClass(currentQuestion.wordOrPhrase)} font-bold text-[#111318] dark:text-white tracking-tight break-words`}>
            {currentQuestion.wordOrPhrase}
          </h2>

          {(currentItem.verifiedAppearances.length > 0 || currentQuestion.exam) && (
            <div className="flex justify-center w-full min-w-0">
              <ExamAppearancesBadge
                appearances={currentItem.verifiedAppearances}
                exam={currentQuestion.exam}
                year={currentQuestion.year}
                tier={currentQuestion.tier}
                examHistory={currentQuestion.examHistory}
                repeatCount={currentItem.verifiedRepeatCount}
                showRepeatCount={currentItem.verifiedRepeatCount > 1}
                align="center"
                size="xs"
                variant="warm"
              />
            </div>
          )}
        </div>

        {/* 4 MCQ Options */}
        <div className="flex flex-col gap-2 sm:gap-2.5">
          {currentQuestion.options.map((opt, idx) => {
            const isSelected = selectedOption === idx;
            const isCorrectOpt = idx === currentQuestion.correctIndex;
            const inlineEnglishMeaning = isAnswered ? (optionDetails[idx]?.englishMeaning || '').trim() : '';

            let rowStyle =
              'bg-[#F3EFE9] dark:bg-[#181B22] hover:bg-[#EAE3D8] dark:hover:bg-[#222630] border-[#E5E0D8] dark:border-[#272B36] hover:border-[#D1C7B8] dark:hover:border-[#8A4423] text-[#111318] dark:text-[#D1D5DB]';
            let badgeStyle =
              'bg-white dark:bg-[#111318] border border-[#E5E0D8] dark:border-[#272B36] text-[#6B7280] dark:text-[#9CA3AF]';

            if (isAnswered) {
              if (isCorrectOpt) {
                rowStyle =
                  'bg-[#F0FDFA] dark:bg-[#0D2C28] border-[#5EEAD4] dark:border-[#14B8A6] text-[#111318] dark:text-white';
                badgeStyle = 'bg-[#0F766E] border border-[#0F766E] text-white';
              } else if (isSelected && !isCorrectOpt) {
                rowStyle =
                  'bg-[#FEF2F2] dark:bg-[#331517] border-[#FCA5A5] dark:border-[#DC2626] text-[#111318] dark:text-white';
                badgeStyle =
                  'bg-[#B91C1C] dark:bg-[#DC2626] border border-[#B91C1C] dark:border-[#DC2626] text-white';
              } else {
                rowStyle =
                  'bg-[#F3EFE9]/75 dark:bg-[#181B22]/90 border-[#E5E0D8] dark:border-[#272B36] text-[#374151] dark:text-[#D1D5DB]';
              }
            }

            return (
              <button
                key={`${currentQuestion.id}_opt_${idx}`}
                type="button"
                disabled={isAnswered}
                onClick={() => handleSelectOption(idx)}
                className={`w-full text-left py-2.5 px-3 sm:p-3.5 rounded-xl border transition-all flex ${
                  isAnswered ? 'items-start' : 'items-center'
                } justify-between gap-3 ${rowStyle} ${
                  isAnswered ? 'cursor-default' : 'cursor-pointer active:scale-[0.99]'
                }`}
              >
                <div className={`flex ${isAnswered ? 'items-start' : 'items-center'} gap-3 min-w-0 flex-1`}>
                  <span
                    className={`w-8 h-8 rounded-lg font-daybreak-mono text-xs font-semibold flex items-center justify-center shrink-0 ${
                      isAnswered ? 'mt-0.5' : ''
                    } ${badgeStyle}`}
                  >
                    {OPTION_LETTERS[idx] || idx + 1}
                  </span>
                  <div className="min-w-0 flex-1">
                    <span className="block text-sm sm:text-base font-semibold break-words leading-snug">{opt}</span>
                    {inlineEnglishMeaning && (
                      <span
                        className={`block mt-1 text-[11px] sm:text-xs font-normal leading-snug break-words ${
                          isCorrectOpt
                            ? 'text-[#003733]/85 dark:text-[#D1D5DB]'
                            : isSelected
                            ? 'text-[#93000A]/85 dark:text-[#FCA5A5]'
                            : 'text-[#6B7280] dark:text-[#9CA3AF]'
                        }`}
                      >
                        {inlineEnglishMeaning}
                      </span>
                    )}
                  </div>
                </div>

                {isAnswered && isCorrectOpt && (
                  <CheckCircle2 className="w-5 h-5 text-[#0F766E] dark:text-[#2DD4BF] shrink-0 mt-1" />
                )}
                {isAnswered && isSelected && !isCorrectOpt && (
                  <XCircle className="w-5 h-5 text-[#B91C1C] dark:text-[#F87171] shrink-0 mt-1" />
                )}
              </button>
            );
          })}
        </div>

        {/* Instant Feedback & Detailed Explanation */}
        {isAnswered && (
          <div className="pt-4 border-t border-[#E5E0D8] dark:border-[#272B36] space-y-4">
            <div className="flex items-center justify-between gap-2 flex-wrap">
              <div
                className={`text-sm font-semibold flex items-center gap-1.5 ${
                  isCorrectAnswer
                    ? 'text-[#0F766E] dark:text-[#2DD4BF]'
                    : 'text-[#B91C1C] dark:text-[#F87171]'
                }`}
              >
                {isCorrectAnswer ? (
                  <>
                    <CheckCircle2 className="w-4 h-4" />
                    <span>Correct!</span>
                  </>
                ) : (
                  <>
                    <XCircle className="w-4 h-4" />
                    <span>Incorrect — added to Mistake Vault for revision</span>
                  </>
                )}
              </div>

              <button
                type="button"
                onClick={handleToggleMastered}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full border text-xs font-semibold transition-colors cursor-pointer ${
                  isMastered
                    ? 'bg-[#F0FDFA] dark:bg-[#0D2C28] border-[#5EEAD4] dark:border-[#14B8A6] text-[#0F766E] dark:text-[#2DD4BF]'
                    : 'bg-[#F3EFE9] dark:bg-[#181B22] border-[#E5E0D8] dark:border-[#272B36] hover:border-[#FDBA74] dark:hover:border-[#8A4423] text-[#111318] dark:text-white'
                }`}
              >
                <CheckCircle2
                  className={`w-3.5 h-3.5 ${
                    isMastered ? 'text-[#0F766E] dark:text-[#2DD4BF]' : 'text-[#9A3412] dark:text-[#FB923C]'
                  }`}
                />
                <span>{isMastered ? 'Mastered' : 'Mark as Mastered'}</span>
              </button>
            </div>

            {education && (
              <QuestionSolutionBreakdown
                breakdown={education.meaningsBreakdown}
                meaning={education.meaning}
                hindiMeaning={education.hindiMeaning}
                rootWordInfo={education.rootWordInfo}
                category={collection.category}
                variant="warm"
              />
            )}

            {cleanMnemonic && (
              <div className="p-3.5 rounded-xl bg-[#FFF7ED] dark:bg-[#3A190A] border border-[#FDBA74] dark:border-[#8A4423] space-y-1">
                <div className="flex items-center gap-1.5 text-xs font-semibold text-[#9A3412] dark:text-[#FB923C]">
                  <Lightbulb className="w-3.5 h-3.5" />
                  <span>Memory Hook</span>
                </div>
                <p className="text-sm text-[#111318] dark:text-white leading-relaxed">{cleanMnemonic}</p>
              </div>
            )}

            <div className="flex justify-end">
              <button
                type="button"
                onClick={handleNextQuestion}
                className="inline-flex items-center gap-2 px-6 py-3 rounded-full bg-[#C2410C] hover:bg-[#9A3412] dark:hover:bg-[#D94E14] text-white text-sm font-semibold transition-colors cursor-pointer"
              >
                <span>
                  {questionIdx < sessionItems.length - 1 ? 'Next Question' : 'View Batch Summary'}
                </span>
                <ChevronRight className="w-4 h-4" />
              </button>
            </div>
          </div>
        )}
      </article>
    </div>
  );
};
