import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  Bookmark,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Flame,
  Lightbulb,
  Play,
  Sparkles,
} from 'lucide-react';
import { Question } from '../types';
import {
  TOP100_CATEGORIES,
  Top100Collection,
  Top100RankedItem,
} from '../services/top100Service';
import {
  Top100CollectionProgress,
  top100ProgressService,
} from '../services/top100ProgressService';
import {
  isPlaceholderDefinitionText,
  resolveCardEducation,
} from '../utils/questionEducationResolver';
import { QuestionSolutionBreakdown } from './QuestionSolutionBreakdown';
import { ExamAppearancesBadge } from './ExamAppearancesBadge';
import { trackTop100RevisionStart } from '../services/analyticsService';
import { soundManager } from '../utils/audio';
import { getAdaptiveQuestionTextClass } from '../utils/questionTypography';

type RevisionFilter = 'all' | 'unmastered' | 'mastered' | 'bookmarked';

interface Top100RevisionViewProps {
  collection: Top100Collection;
  progress: Top100CollectionProgress;
  userId?: string | null;
  bookmarkedIds: Set<string>;
  onProgressChange: (next: Top100CollectionProgress) => void;
  onToggleBookmarkQuestion?: (question: Question) => void;
  onStartPractice: () => void;
  onBackToHub: () => void;
}

const CATEGORY_PROMPT_LABELS: Record<string, string> = {
  synonyms: 'Synonym',
  antonyms: 'Antonym',
  ows: 'One Word Substitution',
  idioms: 'Idiom / Phrase',
};

export const Top100RevisionView: React.FC<Top100RevisionViewProps> = ({
  collection,
  progress,
  userId,
  bookmarkedIds,
  onProgressChange,
  onToggleBookmarkQuestion,
  onStartPractice,
  onBackToHub,
}) => {
  const [filter, setFilter] = useState<RevisionFilter>('all');
  const initialCursor = Math.min(
    Math.max(0, progress.revisionCursorIndex || 0),
    Math.max(0, collection.items.length - 1)
  );
  const [currentIndex, setCurrentIndex] = useState<number>(initialCursor);
  const trackedStartRef = useRef<string | null>(null);

  const categoryMeta = useMemo(
    () => TOP100_CATEGORIES.find((c) => c.id === collection.category),
    [collection.category]
  );

  const masteredSet = useMemo(() => new Set(progress.masteredIds), [progress.masteredIds]);

  const filteredItems: Top100RankedItem[] = useMemo(() => {
    if (filter === 'all') return collection.items;
    if (filter === 'mastered') {
      return collection.items.filter((item) => masteredSet.has(item.question.id));
    }
    if (filter === 'unmastered') {
      return collection.items.filter((item) => !masteredSet.has(item.question.id));
    }
    return collection.items.filter((item) => bookmarkedIds.has(item.question.id));
  }, [collection.items, filter, masteredSet, bookmarkedIds]);

  useEffect(() => {
    if (trackedStartRef.current === collection.collectionKey) return;
    trackedStartRef.current = collection.collectionKey;
    trackTop100RevisionStart({
      exam_group: collection.examGroup,
      exam_name: collection.examLabel,
      vocabulary_category: collection.category,
      learning_mode: 'revision',
      question_count: collection.items.length,
      resume_index: initialCursor,
    });
  }, [collection, initialCursor]);

  useEffect(() => {
    if (currentIndex >= filteredItems.length && filteredItems.length > 0) {
      setCurrentIndex(filteredItems.length - 1);
    }
  }, [filteredItems.length, currentIndex]);

  // Persist revision cursor when browsing the full collection (never marks mastered)
  useEffect(() => {
    if (filter !== 'all' || collection.items.length === 0) return;
    const bounded = Math.min(Math.max(0, currentIndex), collection.items.length - 1);
    top100ProgressService
      .updateRevisionCursor({
        uid: userId,
        examGroup: collection.examGroup,
        subExam: collection.subExam,
        category: collection.category,
        cursorIndex: bounded,
      })
      .then((updated) => {
        onProgressChange(updated);
      });
  }, [
    currentIndex,
    filter,
    userId,
    collection.examGroup,
    collection.subExam,
    collection.category,
    collection.items.length,
  ]);

  const currentItem = filteredItems[currentIndex];
  const currentQuestion = currentItem?.question;
  const education = useMemo(
    () => (currentQuestion ? resolveCardEducation(currentQuestion) : null),
    [currentQuestion]
  );

  const isMastered = currentQuestion ? masteredSet.has(currentQuestion.id) : false;
  const isBookmarked = currentQuestion ? bookmarkedIds.has(currentQuestion.id) : false;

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

  const handleToggleBookmark = () => {
    if (!currentQuestion || !onToggleBookmarkQuestion) return;
    soundManager.playTap();
    onToggleBookmarkQuestion(currentQuestion);
  };

  const handlePrev = () => {
    if (currentIndex <= 0) return;
    soundManager.playTap();
    setCurrentIndex((i) => Math.max(0, i - 1));
  };

  const handleNext = () => {
    if (currentIndex >= filteredItems.length - 1) return;
    soundManager.playTap();
    setCurrentIndex((i) => Math.min(filteredItems.length - 1, i + 1));
  };

  const cleanMnemonic =
    education?.mnemonic && !isPlaceholderDefinitionText(education.mnemonic)
      ? education.mnemonic.trim()
      : '';
  const cleanExample =
    education?.exampleSentence && !isPlaceholderDefinitionText(education.exampleSentence)
      ? education.exampleSentence.trim()
      : '';

  const correctAnswer =
    currentQuestion &&
    Array.isArray(currentQuestion.options) &&
    currentQuestion.options[currentQuestion.correctIndex]
      ? currentQuestion.options[currentQuestion.correctIndex]
      : '';

  const hasExamHistory =
    Boolean(currentItem && currentItem.verifiedAppearances.length > 0) ||
    Boolean(currentQuestion?.exam);

  return (
    <div className="w-full max-w-2xl mx-auto space-y-4 pb-8">
      {/* Top Bar */}
      <header className="flex items-start justify-between gap-3">
        <button
          type="button"
          onClick={() => {
            soundManager.playTap();
            onBackToHub();
          }}
          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-white dark:bg-[#111318] hover:bg-[#F3EFE9] dark:hover:bg-[#222630] border border-[#E5E0D8] dark:border-[#272B36] text-xs font-semibold text-[#111318] dark:text-white transition-colors cursor-pointer shrink-0"
        >
          <ArrowLeft className="w-3.5 h-3.5" />
          <span>Top 100</span>
        </button>

        <div className="text-center flex-1 min-w-[140px]">
          <div className="font-daybreak-mono text-[11px] font-semibold text-[#9A3412] dark:text-[#FB923C] uppercase tracking-wider">
            Revision Mode · {collection.examLabel}
          </div>
          <h1 className="font-daybreak-serif text-base sm:text-lg font-bold text-[#111318] dark:text-white truncate mt-0.5">
            {categoryMeta?.title || 'Top 100 Revision'}
          </h1>
        </div>

        <button
          type="button"
          onClick={() => {
            soundManager.playTap();
            onStartPractice();
          }}
          className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-full bg-[#C2410C] hover:bg-[#9A3412] dark:hover:bg-[#D94E14] text-white text-xs font-semibold transition-colors cursor-pointer shrink-0"
        >
          <Play className="w-3.5 h-3.5 fill-current" />
          <span>Practice</span>
        </button>
      </header>

      {/* Filter Bar */}
      {(() => {
        const masteredInCol = collection.items.filter((i) => masteredSet.has(i.question.id)).length;
        const bookmarkedInCol = collection.items.filter((i) => bookmarkedIds.has(i.question.id)).length;
        return (
          <div className="flex items-center justify-between gap-2 flex-wrap bg-white dark:bg-[#111318] border border-[#E5E0D8] dark:border-[#272B36] rounded-2xl p-2.5">
            <div className="flex items-center gap-1.5 flex-wrap">
              {(
                [
                  { id: 'all', label: `All (${collection.items.length})` },
                  {
                    id: 'unmastered',
                    label: `To Master (${Math.max(0, collection.items.length - masteredInCol)})`,
                  },
                  { id: 'mastered', label: `Mastered (${masteredInCol})` },
                  { id: 'bookmarked', label: `Bookmarked (${bookmarkedInCol})` },
                ] as const
              ).map((tab) => {
                const active = filter === tab.id;
                return (
                  <button
                    key={tab.id}
                    type="button"
                    onClick={() => {
                      soundManager.playTap();
                      setFilter(tab.id);
                      setCurrentIndex(0);
                    }}
                    className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors tabular-nums cursor-pointer border ${
                      active
                        ? 'bg-[#FFF7ED] dark:bg-[#3A190A] text-[#9A3412] dark:text-[#FB923C] border-[#FDBA74] dark:border-[#8A4423]'
                        : 'text-[#374151] dark:text-[#D1D5DB] hover:text-[#111318] dark:hover:text-white border-transparent hover:bg-[#F3EFE9] dark:hover:bg-[#181B22]'
                    }`}
                  >
                    {tab.label}
                  </button>
                );
              })}
            </div>

            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={handlePrev}
                disabled={currentIndex === 0 || filteredItems.length === 0}
                className="w-8 h-8 rounded-lg bg-[#F3EFE9] dark:bg-[#181B22] hover:bg-[#EAE3D8] dark:hover:bg-[#222630] disabled:opacity-35 disabled:cursor-not-allowed border border-[#E5E0D8] dark:border-[#272B36] text-[#374151] dark:text-[#D1D5DB] flex items-center justify-center transition-colors cursor-pointer"
                aria-label="Previous word"
                title="Previous word"
              >
                <ChevronLeft className="w-4 h-4" />
              </button>
              <span className="font-daybreak-mono text-xs text-[#6B7280] dark:text-[#9CA3AF] tabular-nums px-1 min-w-[48px] text-center">
                {filteredItems.length > 0 ? `${currentIndex + 1} / ${filteredItems.length}` : '0 / 0'}
              </span>
              <button
                type="button"
                onClick={handleNext}
                disabled={filteredItems.length === 0 || currentIndex >= filteredItems.length - 1}
                className="w-8 h-8 rounded-lg bg-[#FFF7ED] dark:bg-[#3A190A] hover:bg-[#FFEDD5] dark:hover:bg-[#4A200D] disabled:opacity-35 disabled:cursor-not-allowed border border-[#FDBA74] dark:border-[#8A4423] text-[#9A3412] dark:text-[#FB923C] flex items-center justify-center transition-colors cursor-pointer"
                aria-label="Next word"
                title="Next word"
              >
                <ChevronRight className="w-4 h-4" />
              </button>
            </div>
          </div>
        );
      })()}

      {/* Main Revision Card */}
      {!currentItem || !currentQuestion ? (
        <div className="bg-white dark:bg-[#111318] border border-[#E5E0D8] dark:border-[#272B36] rounded-2xl p-8 text-center space-y-3">
          <p className="font-daybreak-serif text-base font-semibold text-[#111318] dark:text-white">
            No words match the &ldquo;{filter}&rdquo; filter right now.
          </p>
          <p className="text-xs text-[#6B7280] dark:text-[#9CA3AF]">
            Switch back to All words or mark words as mastered / bookmarked while revising.
          </p>
          <button
            type="button"
            onClick={() => {
              setFilter('all');
              setCurrentIndex(0);
            }}
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-[#C2410C] hover:bg-[#9A3412] text-white text-xs font-semibold cursor-pointer transition-colors"
          >
            Show All Words
          </button>
        </div>
      ) : (
        <article className="bg-white dark:bg-[#111318] border border-[#E5E0D8] dark:border-[#272B36] rounded-2xl p-5 sm:p-6 space-y-5">
          {/* Card Header Metadata */}
          <div className="flex items-center justify-between gap-2 flex-wrap border-b border-[#E5E0D8] dark:border-[#272B36] pb-3.5">
            <div className="flex items-center gap-2 text-xs tabular-nums">
              <span className="font-daybreak-mono font-semibold text-[#9A3412] dark:text-[#FB923C]">
                #{currentItem.rank}
              </span>
              <span className="text-[#D1C7B8] dark:text-[#3E4454]">·</span>
              <span className="font-semibold text-[#374151] dark:text-[#D1D5DB]">
                {CATEGORY_PROMPT_LABELS[collection.category] || 'Vocabulary'}
              </span>
              {currentItem.verifiedRepeatCount > 1 && (
                <>
                  <span className="text-[#D1C7B8] dark:text-[#3E4454]">·</span>
                  <span className="inline-flex items-center gap-1 font-semibold text-[#9A3412] dark:text-[#FB923C]">
                    <Flame className="w-3.5 h-3.5" />
                    Asked {currentItem.verifiedRepeatCount}x
                  </span>
                </>
              )}
            </div>

            <div className="flex items-center gap-2">
              {onToggleBookmarkQuestion && (
                <button
                  type="button"
                  onClick={handleToggleBookmark}
                  className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full border text-xs font-semibold transition-colors cursor-pointer ${
                    isBookmarked
                      ? 'bg-[#FFF7ED] dark:bg-[#3A190A] border-[#FDBA74] dark:border-[#8A4423] text-[#9A3412] dark:text-[#FB923C]'
                      : 'bg-[#F3EFE9] dark:bg-[#181B22] border-[#E5E0D8] dark:border-[#272B36] text-[#374151] dark:text-[#D1D5DB] hover:border-[#D1C7B8] dark:hover:border-[#3E4454]'
                  }`}
                  aria-pressed={isBookmarked}
                >
                  <Bookmark className={`w-3.5 h-3.5 ${isBookmarked ? 'fill-current' : ''}`} />
                  <span>{isBookmarked ? 'Saved' : 'Bookmark'}</span>
                </button>
              )}

              <button
                type="button"
                onClick={handleToggleMastered}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full border text-xs font-semibold transition-colors cursor-pointer ${
                  isMastered
                    ? 'bg-[#F0FDFA] dark:bg-[#0D2C28] border-[#5EEAD4] dark:border-[#14B8A6] text-[#0F766E] dark:text-[#2DD4BF]'
                    : 'bg-[#F3EFE9] dark:bg-[#181B22] border-[#E5E0D8] dark:border-[#272B36] text-[#111318] dark:text-white hover:border-[#FDBA74] dark:hover:border-[#8A4423]'
                }`}
                aria-pressed={isMastered}
              >
                <CheckCircle2
                  className={`w-3.5 h-3.5 ${
                    isMastered ? 'text-[#0F766E] dark:text-[#2DD4BF]' : 'text-[#9A3412] dark:text-[#FB923C]'
                  }`}
                />
                <span>{isMastered ? 'Mastered' : 'Mark as Mastered'}</span>
              </button>
            </div>
          </div>

          {/* Word / Phrase & Correct Answer */}
          <div className="space-y-3">
            <div>
              <div className="text-[11px] font-semibold uppercase tracking-wider text-[#6B7280] dark:text-[#9CA3AF]">
                {collection.category === 'ows'
                  ? 'Definition / Phrase'
                  : collection.category === 'idioms'
                  ? 'Idiom / Phrase'
                  : 'Word'}
              </div>
              <h2 className={`font-daybreak-serif ${getAdaptiveQuestionTextClass(currentQuestion.wordOrPhrase)} font-bold text-[#111318] dark:text-white tracking-tight mt-1 break-words`}>
                {currentQuestion.wordOrPhrase}
              </h2>
            </div>

            {correctAnswer && (
              <div className="p-3.5 sm:p-4 rounded-xl bg-[#F0FDFA] dark:bg-[#0D2C28] border border-[#5EEAD4] dark:border-[#14B8A6] flex items-center justify-between gap-3 flex-wrap">
                <div>
                  <div className="text-[11px] font-semibold uppercase tracking-wider text-[#0F766E] dark:text-[#2DD4BF]">
                    Correct {CATEGORY_PROMPT_LABELS[collection.category] || 'Answer'}
                  </div>
                  <div className="font-daybreak-serif text-lg sm:text-xl font-bold text-[#111318] dark:text-white mt-0.5">
                    {correctAnswer}
                  </div>
                </div>
                {currentItem.isVerifiedPyq && (
                  <span className="px-2.5 py-0.5 rounded-full bg-[#0F766E] text-white text-[11px] font-semibold">
                    Verified PYQ
                  </span>
                )}
              </div>
            )}
          </div>

          {/* Exam Appearances & Repetition History */}
          {hasExamHistory && (
            <div className="space-y-1.5">
              <div className="text-[11px] font-semibold uppercase tracking-wider text-[#6B7280] dark:text-[#9CA3AF]">
                {currentItem.isVerifiedPyq ? 'Verified Exam History' : 'Exam Tag & Frequency'}
              </div>
              <ExamAppearancesBadge
                appearances={currentItem.verifiedAppearances}
                exam={currentQuestion.exam}
                year={currentQuestion.year}
                tier={currentQuestion.tier}
                examHistory={currentQuestion.examHistory}
                repeatCount={currentItem.verifiedRepeatCount}
                showRepeatCount={currentItem.verifiedRepeatCount > 1}
                align="left"
                size="xs"
                variant="warm"
              />
            </div>
          )}

          {/* English & Hindi Meanings Breakdown */}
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

          {/* Mnemonic / Memory Hook */}
          {cleanMnemonic && (
            <div className="p-3.5 rounded-xl bg-[#FFF7ED] dark:bg-[#3A190A] border border-[#FDBA74] dark:border-[#8A4423] space-y-1">
              <div className="flex items-center gap-1.5 text-xs font-semibold text-[#9A3412] dark:text-[#FB923C]">
                <Lightbulb className="w-3.5 h-3.5" />
                <span>Memory Hook</span>
              </div>
              <p className="text-sm text-[#111318] dark:text-white leading-relaxed">{cleanMnemonic}</p>
            </div>
          )}

          {/* Example Usage */}
          {cleanExample && (
            <div className="p-3.5 rounded-xl bg-[#F3EFE9] dark:bg-[#181B22] border border-[#E5E0D8] dark:border-[#272B36] space-y-1">
              <div className="flex items-center gap-1.5 text-xs font-semibold text-[#6B7280] dark:text-[#9CA3AF]">
                <Sparkles className="w-3.5 h-3.5 text-[#9A3412] dark:text-[#FB923C]" />
                <span>Usage Example</span>
              </div>
              <p className="text-sm text-[#374151] dark:text-[#D1D5DB] italic leading-relaxed">
                &ldquo;{cleanExample}&rdquo;
              </p>
            </div>
          )}

          {/* Navigation Controls */}
          <div className="pt-3 border-t border-[#E5E0D8] dark:border-[#272B36] flex items-center justify-between gap-3">
            <button
              type="button"
              onClick={handlePrev}
              disabled={currentIndex === 0}
              className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-full bg-[#F3EFE9] dark:bg-[#181B22] hover:bg-[#EAE3D8] dark:hover:bg-[#222630] disabled:opacity-40 disabled:cursor-not-allowed border border-[#E5E0D8] dark:border-[#272B36] text-xs sm:text-sm font-semibold text-[#111318] dark:text-white transition-colors cursor-pointer"
            >
              <ChevronLeft className="w-4 h-4" />
              <span>Previous</span>
            </button>

            <div className="hidden sm:flex items-center gap-2 text-xs text-[#6B7280] dark:text-[#9CA3AF]">
              <span>Viewing does not auto-master — tap Mark as Mastered when confident.</span>
            </div>

            {currentIndex < filteredItems.length - 1 ? (
              <button
                type="button"
                onClick={handleNext}
                className="inline-flex items-center gap-1.5 px-5 py-2.5 rounded-full bg-[#C2410C] hover:bg-[#9A3412] dark:hover:bg-[#D94E14] text-white text-xs sm:text-sm font-semibold transition-colors cursor-pointer"
              >
                <span>Next Word</span>
                <ChevronRight className="w-4 h-4" />
              </button>
            ) : (
              <button
                type="button"
                onClick={() => {
                  soundManager.playTap();
                  onStartPractice();
                }}
                className="inline-flex items-center gap-1.5 px-5 py-2.5 rounded-full bg-[#0F766E] hover:bg-[#0D9488] text-white text-xs sm:text-sm font-semibold transition-colors cursor-pointer"
              >
                <Play className="w-3.5 h-3.5 fill-current" />
                <span>Start Practice</span>
              </button>
            )}
          </div>
        </article>
      )}
    </div>
  );
};
