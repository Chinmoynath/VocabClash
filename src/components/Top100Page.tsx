import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  BookOpen,
  CheckCircle2,
  Flame,
  Loader2,
  Play,
  RotateCcw,
  Target,
} from 'lucide-react';
import { ExamType, PlayerProfile, Question, QuestionCategory } from '../types';
import { User as FirebaseUser } from 'firebase/auth';
import {
  getExamGroupConfig,
  getSubExamLabel,
  resolveDefaultTop100ExamSelection,
  TOP100_CATEGORIES,
  Top100ExamGroupId,
  top100Service,
} from '../services/top100Service';
import {
  computeTop100ProgressSummary,
  Top100CollectionProgress,
  top100ProgressService,
} from '../services/top100ProgressService';
import { questionBankEngine } from '../services/questionBankEngine';
import {
  trackTop100CategorySelected,
  trackTop100ExamSelected,
  trackTop100View,
} from '../services/analyticsService';
import { soundManager } from '../utils/audio';
import { Top100RevisionView } from './Top100RevisionView';
import { Top100PracticeView } from './Top100PracticeView';

interface Top100PageProps {
  player: PlayerProfile;
  selectedExam: ExamType;
  currentUser?: FirebaseUser | null;
  bookmarkedIds: string[] | Set<string>;
  onSaveMistakeToVault?: (question: Question) => void;
  onToggleBookmarkQuestion?: (question: Question) => void;
  onBackToArena: () => void;
}

type ActiveSubView =
  | { mode: 'hub' }
  | { mode: 'revision'; category: QuestionCategory }
  | { mode: 'practice'; category: QuestionCategory; incorrectOnly: boolean };

export const Top100Page: React.FC<Top100PageProps> = ({
  player,
  selectedExam,
  currentUser,
  bookmarkedIds,
  onSaveMistakeToVault,
  onToggleBookmarkQuestion,
  onBackToArena,
}) => {
  const userId = currentUser?.uid || null;
  const initialSelection = useMemo(
    () => resolveDefaultTop100ExamSelection(player.targetExam, selectedExam),
    [player.targetExam, selectedExam]
  );

  const [examGroup, setExamGroup] = useState<Top100ExamGroupId>(initialSelection.examGroup);
  const [subExam, setSubExam] = useState<string>(initialSelection.subExam);
  const [subView, setSubView] = useState<ActiveSubView>({ mode: 'hub' });
  const [isHydrating, setIsHydrating] = useState<boolean>(true);
  const [dataRevision, setDataRevision] = useState<number>(0);
  const [confirmRestartCategory, setConfirmRestartCategory] = useState<QuestionCategory | null>(null);
  const hasTrackedInitialViewRef = useRef<boolean>(false);

  const bookmarkedSet = useMemo(
    () => (bookmarkedIds instanceof Set ? bookmarkedIds : new Set(bookmarkedIds)),
    [bookmarkedIds]
  );

  // Hydrate cloud question bank (TTL-cached, zero redundant reads) & user Top 100 progress once
  useEffect(() => {
    let active = true;
    setIsHydrating(true);
    Promise.all([
      top100Service.ensureQuestionBankHydrated(),
      top100ProgressService.hydrateUserProgress(userId),
    ])
      .catch(() => {
        // Fallback seamlessly to local pool and local progress
      })
      .finally(() => {
        if (active) {
          setIsHydrating(false);
          setDataRevision((r) => r + 1);
        }
      });

    const unsub = questionBankEngine.subscribeToQuestionUpdates(() => {
      top100Service.invalidateCache();
      if (active) setDataRevision((r) => r + 1);
    });

    return () => {
      active = false;
      unsub();
    };
  }, [userId]);

  const availableGroups = useMemo(
    () => top100Service.getAvailableExamGroups(),
    [dataRevision]
  );

  const activeGroupConfig = useMemo(() => getExamGroupConfig(examGroup), [examGroup]);
  const activeExamLabel = useMemo(
    () => getSubExamLabel(examGroup, subExam),
    [examGroup, subExam]
  );

  const collections = useMemo(
    () => top100Service.getExamCollections(examGroup, subExam),
    [examGroup, subExam, dataRevision]
  );

  // Track initial top100_view once
  useEffect(() => {
    if (hasTrackedInitialViewRef.current) return;
    hasTrackedInitialViewRef.current = true;
    const totalCount = TOP100_CATEGORIES.reduce(
      (sum, cat) => sum + collections[cat.id].items.length,
      0
    );
    trackTop100View({
      exam_group: examGroup,
      exam_name: activeExamLabel,
      learning_mode: 'hub',
      question_count: totalCount,
    });
  }, [examGroup, activeExamLabel, collections]);

  const categoryProgressMap = useMemo(() => {
    const map: Record<QuestionCategory, Top100CollectionProgress> = {
      synonyms: top100ProgressService.getProgressSync(userId, examGroup, subExam, 'synonyms'),
      antonyms: top100ProgressService.getProgressSync(userId, examGroup, subExam, 'antonyms'),
      ows: top100ProgressService.getProgressSync(userId, examGroup, subExam, 'ows'),
      idioms: top100ProgressService.getProgressSync(userId, examGroup, subExam, 'idioms'),
    };
    return map;
  }, [userId, examGroup, subExam, dataRevision]);

  const aggregateStats = useMemo(() => {
    let totalAvailable = 0;
    let attempted = 0;
    let correct = 0;
    let incorrect = 0;
    let mastered = 0;

    for (const cat of TOP100_CATEGORIES) {
      const s = computeTop100ProgressSummary(
        categoryProgressMap[cat.id],
        collections[cat.id].questionIds
      );
      totalAvailable += s.totalAvailable;
      attempted += s.attemptedCount;
      correct += s.correctCount;
      incorrect += s.incorrectCount;
      mastered += s.masteredCount;
    }

    const answered = correct + incorrect;
    return {
      totalAvailable,
      attempted,
      correct,
      incorrect,
      mastered,
      remaining: Math.max(0, totalAvailable - attempted),
      accuracy: answered > 0 ? Math.round((correct / answered) * 100) : 0,
    };
  }, [categoryProgressMap, collections]);

  const handleSelectExamGroup = (nextGroup: Top100ExamGroupId) => {
    if (nextGroup === examGroup && subExam === 'ALL') return;
    soundManager.playTap();
    setExamGroup(nextGroup);
    setSubExam('ALL');
    setConfirmRestartCategory(null);

    const nextCols = top100Service.getExamCollections(nextGroup, 'ALL');
    const totalCount = TOP100_CATEGORIES.reduce(
      (sum, cat) => sum + nextCols[cat.id].items.length,
      0
    );
    trackTop100ExamSelected({
      exam_group: nextGroup,
      exam_name: getSubExamLabel(nextGroup, 'ALL'),
      learning_mode: 'hub',
      question_count: totalCount,
    });
  };

  const handleSelectSubExam = (nextSub: string) => {
    if (nextSub === subExam) return;
    soundManager.playTap();
    setSubExam(nextSub);
    setConfirmRestartCategory(null);

    const nextCols = top100Service.getExamCollections(examGroup, nextSub);
    const totalCount = TOP100_CATEGORIES.reduce(
      (sum, cat) => sum + nextCols[cat.id].items.length,
      0
    );
    trackTop100ExamSelected({
      exam_group: examGroup,
      exam_name: getSubExamLabel(examGroup, nextSub),
      learning_mode: 'hub',
      question_count: totalCount,
    });
  };

  const handleOpenCategory = (
    category: QuestionCategory,
    mode: 'revision' | 'practice',
    incorrectOnly = false
  ) => {
    const col = collections[category];
    if (col.items.length === 0) return;
    soundManager.playTap();
    trackTop100CategorySelected({
      exam_group: examGroup,
      exam_name: activeExamLabel,
      vocabulary_category: category,
      learning_mode: incorrectOnly ? 'incorrect_practice' : mode,
      question_count: col.items.length,
    });
    if (mode === 'revision') {
      setSubView({ mode: 'revision', category });
    } else {
      setSubView({ mode: 'practice', category, incorrectOnly });
    }
  };

  const handleRestartCategoryPractice = async (category: QuestionCategory) => {
    soundManager.playTap();
    await top100ProgressService.restartPractice({
      uid: userId,
      examGroup,
      subExam,
      category,
    });
    setConfirmRestartCategory(null);
    setDataRevision((r) => r + 1);
  };

  const handleProgressUpdated = () => {
    setDataRevision((r) => r + 1);
  };

  // Render dedicated Revision Mode view
  if (subView.mode === 'revision') {
    const col = collections[subView.category];
    const prog = categoryProgressMap[subView.category];
    return (
      <div className="min-h-full w-full bg-[#FAF8F5] dark:bg-[#0A0B0E] text-[#111318] dark:text-white">
        <div className="w-full max-w-4xl mx-auto px-4 pt-4 pb-12">
          <Top100RevisionView
            collection={col}
            progress={prog}
            userId={userId}
            bookmarkedIds={bookmarkedSet}
            onProgressChange={handleProgressUpdated}
            onToggleBookmarkQuestion={onToggleBookmarkQuestion}
            onStartPractice={() =>
              setSubView({ mode: 'practice', category: subView.category, incorrectOnly: false })
            }
            onBackToHub={() => setSubView({ mode: 'hub' })}
          />
        </div>
      </div>
    );
  }

  // Render dedicated Practice Mode view
  if (subView.mode === 'practice') {
    const col = collections[subView.category];
    const prog = categoryProgressMap[subView.category];
    return (
      <div className="min-h-full w-full bg-[#FAF8F5] dark:bg-[#0A0B0E] text-[#111318] dark:text-white">
        <div className="w-full max-w-4xl mx-auto px-4 pt-4 pb-12">
          <Top100PracticeView
            collection={col}
            progress={prog}
            userId={userId}
            incorrectOnly={subView.incorrectOnly}
            bookmarkedIds={bookmarkedSet}
            onProgressChange={handleProgressUpdated}
            onSaveMistakeToVault={onSaveMistakeToVault}
            onToggleBookmarkQuestion={onToggleBookmarkQuestion}
            onOpenRevision={() => setSubView({ mode: 'revision', category: subView.category })}
            onBackToHub={() => setSubView({ mode: 'hub' })}
          />
        </div>
      </div>
    );
  }

  // Main Standalone Top 100 Hub (Day & Night)
  return (
    <div className="min-h-full w-full bg-[#FAF8F5] dark:bg-[#0A0B0E] text-[#111318] dark:text-white">
      <div className="w-full max-w-4xl mx-auto px-4 pt-4 pb-12 space-y-4">
        {/* Header */}
        <header className="flex items-start justify-between gap-3 flex-wrap">
          <div className="flex items-start gap-3">
            <button
              type="button"
              onClick={() => {
                soundManager.playTap();
                onBackToArena();
              }}
              className="w-10 h-10 rounded-full bg-white dark:bg-[#111318] border border-[#E5E0D8] dark:border-[#272B36] hover:border-[#D1C7B8] dark:hover:border-[#3E4454] text-[#374151] dark:text-[#D1D5DB] hover:text-[#111318] dark:hover:text-white flex items-center justify-center shrink-0 transition-colors cursor-pointer"
              aria-label="Back to Arena"
            >
              <ArrowLeft className="w-4 h-4" />
            </button>
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <Flame className="w-5 h-5 text-[#C2410C] dark:text-[#FB923C] fill-[#C2410C] dark:fill-[#FB923C] shrink-0" />
                <h1 className="font-daybreak-serif text-2xl font-bold text-[#111318] dark:text-white tracking-tight">
                  Top 100
                </h1>
              </div>
              <p className="text-sm text-[#6B7280] dark:text-[#9CA3AF] mt-0.5">
                Master the most important vocabulary for your exam.
              </p>
            </div>
          </div>

          {isHydrating && (
            <div className="inline-flex items-center gap-1.5 text-xs font-medium text-[#6B7280] dark:text-[#9CA3AF] pt-2">
              <Loader2 className="w-3.5 h-3.5 animate-spin text-[#C2410C] dark:text-[#FB923C]" />
              <span>Syncing progress</span>
            </div>
          )}
        </header>

        {/* Examination Group & Sub-Exam Filters */}
        <section className="bg-white dark:bg-[#111318] border border-[#E5E0D8] dark:border-[#272B36] rounded-2xl p-4 space-y-3.5">
          <div className="space-y-2">
            <div className="text-[11px] font-semibold uppercase tracking-wider text-[#6B7280] dark:text-[#9CA3AF]">
              Examination Group
            </div>
            <div className="flex items-center gap-2 flex-wrap">
              {availableGroups.map((group) => {
                const active = group.id === examGroup;
                return (
                  <button
                    key={group.id}
                    type="button"
                    onClick={() => handleSelectExamGroup(group.id)}
                    className={`px-3.5 py-1.5 rounded-full text-xs font-semibold border transition-colors cursor-pointer ${
                      active
                        ? 'bg-[#C2410C] text-white border-[#C2410C]'
                        : 'bg-[#F3EFE9] dark:bg-[#181B22] border-[#E5E0D8] dark:border-[#272B36] hover:border-[#D1C7B8] dark:hover:border-[#3E4454] text-[#374151] dark:text-[#D1D5DB] hover:text-[#111318] dark:hover:text-white'
                    }`}
                  >
                    {group.label}
                  </button>
                );
              })}
            </div>
          </div>

          {/* Optional Sub-Exam Filters */}
          {activeGroupConfig.subExams.length > 1 && (
            <div className="space-y-2 pt-3 border-t border-[#E5E0D8] dark:border-[#272B36]">
              <div className="text-[11px] font-semibold uppercase tracking-wider text-[#6B7280] dark:text-[#9CA3AF]">
                Specific Exam (Optional)
              </div>
              <div className="flex items-center gap-2 flex-wrap">
                {activeGroupConfig.subExams.map((sub) => {
                  const active = sub.id === subExam;
                  return (
                    <button
                      key={sub.id}
                      type="button"
                      onClick={() => handleSelectSubExam(sub.id)}
                      className={`px-3 py-1 rounded-lg text-xs font-semibold border transition-colors cursor-pointer ${
                        active
                          ? 'bg-[#FFF7ED] dark:bg-[#3A190A] border-[#FDBA74] dark:border-[#8A4423] text-[#9A3412] dark:text-[#FB923C]'
                          : 'bg-[#F3EFE9] dark:bg-[#181B22] border-[#E5E0D8] dark:border-[#272B36] hover:border-[#D1C7B8] dark:hover:border-[#3E4454] text-[#374151] dark:text-[#D1D5DB] hover:text-[#111318] dark:hover:text-white'
                      }`}
                    >
                      {sub.shortLabel}
                    </button>
                  );
                })}
              </div>
            </div>
          )}
        </section>

        {/* Exam-Level Progress Summary Strip */}
        <section className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 tabular-nums">
          <article className="bg-white dark:bg-[#111318] border border-[#E5E0D8] dark:border-[#272B36] rounded-2xl p-3.5 flex flex-col gap-1">
            <span className="text-xs font-semibold text-[#6B7280] dark:text-[#9CA3AF]">Attempted</span>
            <div className="font-daybreak-serif text-2xl font-bold leading-tight">
              <span className="text-[#111318] dark:text-white">{aggregateStats.attempted}</span>
              <span className="text-base font-semibold text-[#6B7280] dark:text-[#9CA3AF]">
                /{aggregateStats.totalAvailable}
              </span>
            </div>
          </article>
          <article className="bg-white dark:bg-[#111318] border border-[#E5E0D8] dark:border-[#272B36] rounded-2xl p-3.5 flex flex-col gap-1">
            <span className="text-xs font-semibold text-[#6B7280] dark:text-[#9CA3AF]">Accuracy</span>
            <span className="font-daybreak-serif text-2xl font-bold leading-tight text-[#9A3412] dark:text-[#FB923C]">
              {aggregateStats.accuracy}%
            </span>
          </article>
          <article className="bg-white dark:bg-[#111318] border border-[#E5E0D8] dark:border-[#272B36] rounded-2xl p-3.5 flex flex-col gap-1">
            <span className="text-xs font-semibold text-[#6B7280] dark:text-[#9CA3AF]">Words Mastered</span>
            <span className="font-daybreak-serif text-2xl font-bold leading-tight text-[#0F766E] dark:text-[#2DD4BF]">
              {aggregateStats.mastered}
            </span>
          </article>
          <article className="bg-white dark:bg-[#111318] border border-[#E5E0D8] dark:border-[#272B36] rounded-2xl p-3.5 flex flex-col gap-1">
            <span className="text-xs font-semibold text-[#6B7280] dark:text-[#9CA3AF]">Remaining</span>
            <span className="font-daybreak-serif text-2xl font-bold leading-tight text-[#111318] dark:text-white">
              {aggregateStats.remaining}
            </span>
          </article>
        </section>

        {/* 4 Independent Vocabulary Category Collections */}
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
          {TOP100_CATEGORIES.map((cat) => {
            const col = collections[cat.id];
            const prog = categoryProgressMap[cat.id];
            const summary = computeTop100ProgressSummary(prog, col.questionIds);
            const availableCount = col.items.length;
            const isUnavailable = availableCount === 0;
            const hasStartedRevision = prog.revisionCursorIndex > 0;
            const hasStartedPractice = summary.attemptedCount > 0;

            return (
              <article
                key={`${col.collectionKey}`}
                className="bg-white dark:bg-[#111318] border border-[#E5E0D8] dark:border-[#272B36] rounded-2xl p-4 sm:p-5 flex flex-col justify-between gap-4"
              >
                <div className="space-y-3.5">
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <h2 className="font-daybreak-serif text-lg font-semibold text-[#111318] dark:text-white tracking-tight">
                        {cat.title}
                      </h2>
                      <p className="text-sm text-[#6B7280] dark:text-[#9CA3AF] mt-0.5 leading-snug">
                        {cat.description}
                      </p>
                    </div>
                    <div className="text-right shrink-0 tabular-nums">
                      <div className="text-sm font-semibold text-[#9A3412] dark:text-[#FB923C]">
                        {availableCount === 100
                          ? '100 Qs'
                          : availableCount > 0
                          ? `${availableCount} available`
                          : '0 available'}
                      </div>
                      {col.verifiedPyqCount > 0 && (
                        <div className="text-[11px] font-semibold text-[#0F766E] dark:text-[#2DD4BF] mt-0.5">
                          {col.verifiedPyqCount} verified PYQ
                        </div>
                      )}
                    </div>
                  </div>

                  {isUnavailable ? (
                    <div className="p-3 rounded-xl bg-[#F3EFE9] dark:bg-[#181B22] border border-[#E5E0D8] dark:border-[#272B36] text-xs text-[#6B7280] dark:text-[#9CA3AF]">
                      No reliable {cat.shortTitle.toLowerCase()} are available for{' '}
                      <span className="text-[#111318] dark:text-white font-semibold">{activeExamLabel}</span> yet. Try
                      selecting{' '}
                      <span className="text-[#9A3412] dark:text-[#FB923C] font-semibold">
                        All {activeGroupConfig.label}
                      </span>
                      .
                    </div>
                  ) : (
                    <>
                      {/* Progress Bar */}
                      <div className="w-full h-1.5 rounded-full bg-[#F3EFE9] dark:bg-[#181B22] overflow-hidden">
                        <div
                          className="h-full rounded-full bg-[#C2410C] dark:bg-[#FB923C] transition-all duration-300"
                          style={{ width: `${summary.completionPercent}%` }}
                        />
                      </div>

                      {/* 2x2 Sub-stats */}
                      <div className="grid grid-cols-2 gap-x-4 gap-y-2.5 text-xs tabular-nums">
                        <div className="flex flex-col gap-0.5">
                          <span className="text-[#6B7280] dark:text-[#9CA3AF]">Attempted</span>
                          <span className="font-daybreak-mono font-semibold text-[#111318] dark:text-white">
                            {summary.attemptedCount}/{summary.totalAvailable}
                          </span>
                        </div>
                        <div className="flex flex-col gap-0.5">
                          <span className="text-[#6B7280] dark:text-[#9CA3AF]">Right / Wrong</span>
                          <span className="font-daybreak-mono font-semibold">
                            <span className="text-[#0F766E] dark:text-[#2DD4BF]">{summary.correctCount}</span>
                            <span className="text-[#6B7280] dark:text-[#9CA3AF]"> / </span>
                            <span className="text-[#B91C1C] dark:text-[#F87171]">{summary.incorrectCount}</span>
                          </span>
                        </div>
                        <div className="flex flex-col gap-0.5">
                          <span className="text-[#6B7280] dark:text-[#9CA3AF]">Accuracy</span>
                          <span className="font-daybreak-mono font-semibold text-[#9A3412] dark:text-[#FB923C]">
                            {summary.accuracyPercent}%
                          </span>
                        </div>
                        <div className="flex flex-col gap-0.5">
                          <span className="text-[#6B7280] dark:text-[#9CA3AF]">Mastered</span>
                          <span className="font-daybreak-mono font-semibold text-[#0F766E] dark:text-[#2DD4BF] inline-flex items-center gap-1">
                            <CheckCircle2 className="w-3.5 h-3.5" />
                            {summary.masteredCount}
                          </span>
                        </div>
                      </div>
                    </>
                  )}
                </div>

                {/* Action Buttons */}
                {!isUnavailable && (
                  <div className="space-y-3">
                    <div className="grid grid-cols-2 gap-2.5">
                      <button
                        type="button"
                        onClick={() => handleOpenCategory(cat.id, 'revision')}
                        className="inline-flex items-center justify-center gap-1.5 px-3 py-2.5 rounded-xl bg-[#F3EFE9] dark:bg-[#181B22] hover:bg-[#EAE3D8] dark:hover:bg-[#222630] border border-[#E5E0D8] dark:border-[#272B36] hover:border-[#D1C7B8] dark:hover:border-[#3E4454] text-xs font-semibold text-[#111318] dark:text-white transition-colors cursor-pointer"
                      >
                        <BookOpen className="w-3.5 h-3.5 text-[#9A3412] dark:text-[#FB923C] shrink-0" />
                        <span className="truncate">
                          {hasStartedRevision ? 'Continue Revision' : 'Start Revision'}
                        </span>
                      </button>

                      <button
                        type="button"
                        onClick={() => handleOpenCategory(cat.id, 'practice', false)}
                        className="inline-flex items-center justify-center gap-1.5 px-3 py-2.5 rounded-xl bg-[#C2410C] hover:bg-[#9A3412] dark:hover:bg-[#D94E14] text-white text-xs font-semibold transition-colors cursor-pointer"
                      >
                        <Play className="w-3.5 h-3.5 fill-current shrink-0" />
                        <span className="truncate">
                          {hasStartedPractice && summary.remainingCount > 0
                            ? 'Continue Practice'
                            : 'Start Practice'}
                        </span>
                      </button>
                    </div>

                    {(summary.incorrectCount > 0 || hasStartedPractice) && (
                      <div className="flex items-center justify-between gap-2 flex-wrap pt-2.5 border-t border-[#E5E0D8] dark:border-[#272B36]">
                        {summary.incorrectCount > 0 ? (
                          <button
                            type="button"
                            onClick={() => handleOpenCategory(cat.id, 'practice', true)}
                            className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#B91C1C] dark:text-[#F87171] hover:opacity-80 transition-opacity cursor-pointer tabular-nums"
                          >
                            <Target className="w-3.5 h-3.5" />
                            <span>Practise Incorrect ({summary.incorrectCount})</span>
                          </button>
                        ) : (
                          <span className="text-[11px] font-medium text-[#6B7280] dark:text-[#9CA3AF] tabular-nums">
                            {summary.remainingCount} remaining
                          </span>
                        )}

                        {hasStartedPractice &&
                          (confirmRestartCategory === cat.id ? (
                            <div className="flex items-center gap-2">
                              <button
                                type="button"
                                onClick={() => handleRestartCategoryPractice(cat.id)}
                                className="text-xs font-semibold text-[#C2410C] dark:text-[#FB923C] hover:underline cursor-pointer"
                              >
                                Confirm Reset
                              </button>
                              <button
                                type="button"
                                onClick={() => setConfirmRestartCategory(null)}
                                className="text-xs font-medium text-[#6B7280] dark:text-[#9CA3AF] hover:text-[#111318] dark:hover:text-white cursor-pointer"
                              >
                                Cancel
                              </button>
                            </div>
                          ) : (
                            <button
                              type="button"
                              onClick={() => setConfirmRestartCategory(cat.id)}
                              className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#374151] dark:text-[#D1D5DB] hover:text-[#111318] dark:hover:text-white transition-colors cursor-pointer"
                            >
                              <RotateCcw className="w-3.5 h-3.5" />
                              <span>Restart Practice</span>
                            </button>
                          ))}
                      </div>
                    )}
                  </div>
                )}
              </article>
            );
          })}
        </div>
      </div>
    </div>
  );
};
