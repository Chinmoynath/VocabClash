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
      <div className="w-full max-w-2xl mx-auto bg-zinc-950 border border-zinc-800 rounded-2xl p-8 text-center space-y-4">
        <p className="text-base font-bold text-white">
          {practiceModeIncorrectOnly
            ? 'No incorrect questions remaining in this collection.'
            : 'No practice questions available for this filter yet.'}
        </p>
        <div className="flex items-center justify-center gap-3 flex-wrap">
          {practiceModeIncorrectOnly && collection.items.length > 0 && (
            <button
              type="button"
              onClick={() => startStandardBatch(0)}
              className="px-4 py-2.5 rounded-xl bg-cyan-400 hover:bg-cyan-300 text-zinc-950 text-xs font-bold cursor-pointer"
            >
              Start Batch 1
            </button>
          )}
          <button
            type="button"
            onClick={onBackToHub}
            className="px-4 py-2.5 rounded-xl bg-zinc-900 hover:bg-zinc-800 border border-zinc-700 text-xs font-bold text-zinc-100 cursor-pointer"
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
      <div className="w-full max-w-2xl mx-auto space-y-4 pb-8">
        <div className="bg-zinc-950 border border-zinc-800 rounded-2xl p-6 sm:p-8 space-y-6 shadow-xl">
          <div className="space-y-1.5 text-center">
            <div className="text-xs font-semibold uppercase tracking-wider text-cyan-300">
              {practiceModeIncorrectOnly
                ? 'Incorrect Drill Complete'
                : `Batch ${batchIndex + 1} of ${totalBatches} Complete`}
            </div>
            <h2 className="text-2xl font-black text-white">
              {categoryMeta?.title} • {collection.examLabel}
            </h2>
            <p className="text-xs sm:text-sm text-zinc-400">
              {summary.attemptedCount} of {summary.totalAvailable} questions attempted across this
              collection.
            </p>
          </div>

          {/* Batch Metrics */}
          <div className="grid grid-cols-3 gap-3 text-center tabular-nums">
            <div className="p-3.5 rounded-xl bg-zinc-900/90 border border-zinc-800">
              <div className="text-[11px] font-semibold text-zinc-400">Accuracy</div>
              <div className="text-2xl font-black text-cyan-300 mt-1">{batchAccuracy}%</div>
            </div>
            <div className="p-3.5 rounded-xl bg-emerald-950/30 border border-emerald-500/30">
              <div className="text-[11px] font-semibold text-emerald-400">Correct</div>
              <div className="text-2xl font-black text-emerald-300 mt-1">{batchCorrect}</div>
            </div>
            <div className="p-3.5 rounded-xl bg-rose-950/30 border border-rose-500/30">
              <div className="text-[11px] font-semibold text-rose-400">Incorrect</div>
              <div className="text-2xl font-black text-rose-300 mt-1">{batchIncorrect}</div>
            </div>
          </div>

          {batchIncorrect > 0 && (
            <p className="text-xs text-zinc-400 text-center">
              All missed words have been saved automatically to your Mistake Vault.
            </p>
          )}

          {/* Actions */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
            {hasNextBatch && (
              <button
                type="button"
                onClick={() => {
                  soundManager.playTap();
                  startStandardBatch(batchIndex + 1);
                }}
                className="w-full inline-flex items-center justify-center gap-2 px-4 py-3 rounded-xl bg-cyan-400 hover:bg-cyan-300 text-zinc-950 text-sm font-bold transition-colors cursor-pointer sm:col-span-2"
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
                className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl bg-rose-500/15 hover:bg-rose-500/25 border border-rose-500/35 text-rose-200 text-xs sm:text-sm font-bold transition-colors cursor-pointer"
              >
                <Target className="w-4 h-4" />
                <span>Practise Incorrect ({summary.incorrectCount})</span>
              </button>
            )}

            <button
              type="button"
              onClick={() => {
                soundManager.playTap();
                onOpenRevision();
              }}
              className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl bg-zinc-900 hover:bg-zinc-800 border border-zinc-700 text-zinc-100 text-xs sm:text-sm font-bold transition-colors cursor-pointer"
            >
              <BookOpen className="w-4 h-4 text-cyan-300" />
              <span>Continue Revision</span>
            </button>

            {!confirmRestart ? (
              <button
                type="button"
                onClick={() => setConfirmRestart(true)}
                className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl bg-zinc-900 hover:bg-zinc-800 border border-zinc-800 text-zinc-300 text-xs sm:text-sm font-semibold transition-colors cursor-pointer"
              >
                <RotateCcw className="w-4 h-4" />
                <span>Restart Practice</span>
              </button>
            ) : (
              <button
                type="button"
                onClick={handleRestartPractice}
                className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl bg-amber-500/20 hover:bg-amber-500/30 border border-amber-500/40 text-amber-200 text-xs sm:text-sm font-bold transition-colors cursor-pointer"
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
              className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl bg-zinc-900 hover:bg-zinc-800 border border-zinc-800 text-zinc-300 text-xs sm:text-sm font-semibold transition-colors cursor-pointer"
            >
              <ArrowLeft className="w-4 h-4" />
              <span>Back to Top 100</span>
            </button>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="w-full max-w-3xl mx-auto space-y-4 pb-8">
      {/* Header Bar */}
      <div className="flex items-center justify-between gap-3 flex-wrap">
        <button
          type="button"
          onClick={() => {
            soundManager.playTap();
            onBackToHub();
          }}
          className="inline-flex items-center gap-2 px-3 py-2 rounded-xl bg-zinc-900 hover:bg-zinc-800 border border-zinc-800 text-xs sm:text-sm font-semibold text-zinc-200 transition-colors cursor-pointer"
        >
          <ArrowLeft className="w-4 h-4" />
          <span>Top 100</span>
        </button>

        <div className="text-center flex-1 min-w-[160px]">
          <div className="text-xs font-semibold text-cyan-300 uppercase tracking-wider tabular-nums">
            {practiceModeIncorrectOnly
              ? `Incorrect Questions • Q ${questionIdx + 1}/${sessionItems.length}`
              : `Batch ${batchIndex + 1}/${totalBatches} • Q ${questionIdx + 1}/${sessionItems.length}`}
          </div>
          <h1 className="text-sm sm:text-base font-extrabold text-white truncate">
            {categoryMeta?.shortTitle} • {collection.examLabel}
          </h1>
        </div>

        <button
          type="button"
          onClick={() => {
            soundManager.playTap();
            onOpenRevision();
          }}
          className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-zinc-900 hover:bg-zinc-800 border border-zinc-800 text-xs sm:text-sm font-semibold text-zinc-200 transition-colors cursor-pointer"
        >
          <BookOpen className="w-3.5 h-3.5 text-cyan-300" />
          <span>Revise</span>
        </button>
      </div>

      {/* Batch Progress Bar */}
      <div className="space-y-1.5">
        <div className="h-1.5 w-full rounded-full bg-zinc-900 overflow-hidden">
          <div
            className="h-full rounded-full bg-cyan-400 transition-all duration-300"
            style={{
              width: `${Math.round(((questionIdx + (isAnswered ? 1 : 0)) / sessionItems.length) * 100)}%`,
            }}
          />
        </div>
        <div className="flex items-center justify-between text-[11px] text-zinc-400 tabular-nums">
          <span>Rank #{currentItem.rank} of {collection.items.length}</span>
          <span>
            Batch: <strong className="text-emerald-400">{batchCorrect}</strong> right •{' '}
            <strong className="text-rose-400">{batchIncorrect}</strong> wrong
          </span>
        </div>
      </div>

      {/* Question Card */}
      <div className="bg-zinc-950/95 border border-zinc-800 rounded-2xl p-5 sm:p-6 space-y-5 shadow-xl">
        <div className="flex items-center justify-between gap-2 flex-wrap">
          <span className="text-xs font-semibold text-zinc-400">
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
                className={`p-2 rounded-lg border transition-colors cursor-pointer ${
                  isBookmarked
                    ? 'bg-cyan-400/15 border-cyan-400/40 text-cyan-300'
                    : 'bg-zinc-900 border-zinc-800 text-zinc-400 hover:text-zinc-200'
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
              className="inline-flex items-center gap-1 px-2.5 py-2 rounded-lg bg-zinc-900 hover:bg-zinc-800 disabled:opacity-35 disabled:cursor-not-allowed border border-zinc-800 text-xs font-semibold text-zinc-200 transition-colors cursor-pointer"
              aria-label="Previous question"
              title="Previous question"
            >
              <ChevronLeft className="w-4 h-4" />
              <span className="hidden sm:inline">Prev</span>
            </button>

            <button
              type="button"
              onClick={handleNextQuestion}
              className={`inline-flex items-center gap-1 px-3 py-2 rounded-lg border text-xs font-bold transition-colors cursor-pointer ${
                isAnswered
                  ? 'bg-cyan-400 hover:bg-cyan-300 border-cyan-300 text-zinc-950'
                  : 'bg-zinc-900 hover:bg-zinc-800 border-zinc-700 text-zinc-100'
              }`}
              aria-label={questionIdx < sessionItems.length - 1 ? 'Next question' : 'Finish batch'}
              title={questionIdx < sessionItems.length - 1 ? 'Next question' : 'View Batch Summary'}
            >
              <span>{questionIdx < sessionItems.length - 1 ? 'Next' : 'Finish'}</span>
              <ChevronRight className="w-4 h-4" />
            </button>
          </div>
        </div>

        <div className="text-center py-2 space-y-3">
          <h2 className="text-2xl sm:text-3xl font-black text-white tracking-tight break-words">
            {currentQuestion.wordOrPhrase}
          </h2>

          {(currentItem.verifiedAppearances.length > 0 || currentQuestion.exam) && (
            <div className="flex justify-center">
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
              />
            </div>
          )}
        </div>

        {/* 4 MCQ Options */}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
          {currentQuestion.options.map((opt, idx) => {
            const isSelected = selectedOption === idx;
            const isCorrectOpt = idx === currentQuestion.correctIndex;

            let btnStyle =
              'bg-zinc-900/90 hover:bg-zinc-800/90 border-zinc-800 hover:border-cyan-400/45 text-zinc-100';
            if (isAnswered) {
              if (isCorrectOpt) {
                btnStyle = 'bg-emerald-950/50 border-emerald-500/60 text-emerald-200';
              } else if (isSelected && !isCorrectOpt) {
                btnStyle = 'bg-rose-950/50 border-rose-500/60 text-rose-200';
              } else {
                btnStyle = 'bg-zinc-950/60 border-zinc-800/60 text-zinc-500';
              }
            }

            return (
              <button
                key={`${currentQuestion.id}_opt_${idx}`}
                type="button"
                disabled={isAnswered}
                onClick={() => handleSelectOption(idx)}
                className={`w-full text-left p-3.5 rounded-xl border transition-all flex items-center justify-between gap-3 ${btnStyle} ${
                  isAnswered ? 'cursor-default' : 'cursor-pointer active:scale-[0.99]'
                }`}
              >
                <div className="flex items-center gap-3 min-w-0">
                  <span className="w-7 h-7 rounded-lg bg-zinc-950/80 border border-zinc-700/80 text-xs font-mono font-bold flex items-center justify-center shrink-0">
                    {OPTION_LETTERS[idx] || idx + 1}
                  </span>
                  <span className="text-sm font-semibold break-words">{opt}</span>
                </div>

                {isAnswered && isCorrectOpt && (
                  <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
                )}
                {isAnswered && isSelected && !isCorrectOpt && (
                  <XCircle className="w-4 h-4 text-rose-400 shrink-0" />
                )}
              </button>
            );
          })}
        </div>

        {/* Instant Feedback & Detailed Explanation */}
        {isAnswered && (
          <div className="pt-4 border-t border-zinc-800 space-y-4">
            <div className="flex items-center justify-between gap-2 flex-wrap">
              <div
                className={`text-xs sm:text-sm font-bold flex items-center gap-1.5 ${
                  isCorrectAnswer ? 'text-emerald-300' : 'text-rose-300'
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
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border text-xs font-semibold transition-colors cursor-pointer ${
                  isMastered
                    ? 'bg-emerald-500/15 border-emerald-500/40 text-emerald-300'
                    : 'bg-zinc-900 border-zinc-800 text-zinc-300 hover:border-zinc-700'
                }`}
              >
                <CheckCircle2 className="w-3.5 h-3.5" />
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
              />
            )}

            {cleanMnemonic && (
              <div className="p-3 rounded-xl bg-zinc-900/90 border border-zinc-800 space-y-1">
                <div className="flex items-center gap-1.5 text-xs font-bold text-cyan-300">
                  <Lightbulb className="w-3.5 h-3.5" />
                  <span>Memory Hook</span>
                </div>
                <p className="text-xs text-zinc-200 leading-relaxed">{cleanMnemonic}</p>
              </div>
            )}

            <div className="flex justify-end">
              <button
                type="button"
                onClick={handleNextQuestion}
                className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-cyan-400 hover:bg-cyan-300 text-zinc-950 text-sm font-bold transition-colors cursor-pointer"
              >
                <span>
                  {questionIdx < sessionItems.length - 1 ? 'Next Question' : 'View Batch Summary'}
                </span>
                <ChevronRight className="w-4 h-4" />
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
