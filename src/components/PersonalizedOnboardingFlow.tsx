import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import {
  AlertCircle,
  ArrowLeft,
  ArrowRight,
  BookOpen,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Flame,
  Layers,
  Loader2,
  RotateCcw,
  Swords,
  Target,
  Trophy,
  XCircle,
} from 'lucide-react';
import { ExamType, OnboardingPreferencesState, Question, QuestionCategory } from '../types';
import { VocabClashLogo } from './VocabClashLogo';
import { useTheme } from '../contexts/ThemeContext';
import {
  ONBOARDING_DAILY_GOALS,
  ONBOARDING_EXAM_SECTIONS,
  ONBOARDING_VERSION,
  OnboardingStep,
  clearOnboardingDraft,
  getOnboardingDraft,
  resolveOnboardingExamPreferences,
  saveOnboardingDraft,
  selectIntroQuizQuestions,
  toggleOnboardingExamSelection,
} from '../utils/onboardingManager';
import { DEFAULT_DAILY_TARGET } from '../utils/dailyTargetManager';
import { questionBankEngine } from '../services/questionBankEngine';
import { resolveQuestionOptionDetails } from '../utils/optionExplanations';
import {
  normalizeAnalyticsExamFamily,
  trackFirstQuizCompleted,
  trackFirstQuizStarted,
  trackOnboardingCompleted,
  trackOnboardingExamSelected,
  trackOnboardingGoalSelected,
  trackOnboardingSkipped,
  trackOnboardingStarted,
} from '../services/analyticsService';
import { soundManager } from '../utils/audio';
import { getAdaptiveQuestionTextClass } from '../utils/questionTypography';

export interface OnboardingSavePayload {
  selectedExams: ExamType[];
  primaryExam: ExamType;
  targetExam: string;
  practiceFilterExam: ExamType;
  dailyGoal: number;
  onboardingState: OnboardingPreferencesState;
}

export interface OnboardingSaveResult {
  cloudSyncFailed?: boolean;
  errorMessage?: string;
}

export interface PersonalizedOnboardingFlowProps {
  isOpen: boolean;
  isSignedIn: boolean;
  entryPoint?: 'first_launch' | 'manual';
  initialSelectedExams?: ExamType[];
  initialDailyGoal?: number;
  backHandlerRef?: React.MutableRefObject<(() => boolean) | null>;
  onOpenSignIn: () => void;
  onSavePreferences: (payload: OnboardingSavePayload) => Promise<OnboardingSaveResult>;
  onSkipOnboarding: (step: OnboardingStep) => Promise<void> | void;
  onIntroQuizAnswer: (question: Question, isCorrect: boolean) => void;
  onIntroQuizCompleted: (summary: {
    score: number;
    total: number;
    accuracy: number;
    selectedExams: ExamType[];
    dailyGoal: number;
  }) => void;
  onFinishToDashboard: () => void;
  onFinishToPyqDrill: () => void;
}

const CATEGORY_LABELS: Record<QuestionCategory, string> = {
  synonyms: 'Synonyms',
  antonyms: 'Antonyms',
  ows: 'One Word Substitution',
  idioms: 'Idioms & Phrases',
};

function getCategoryBadgeClasses(category: QuestionCategory, isDark: boolean): string {
  if (category === 'ows') {
    return isDark
      ? 'bg-[#0D2C28] text-[#2DD4BF] border-[#14B8A6]'
      : 'bg-[#F0FDFA] text-[#0F766E] border-[#5EEAD4]';
  }
  if (category === 'antonyms') {
    return isDark
      ? 'bg-[#2A1B0A] text-[#FBBF24] border-[#8A4423]'
      : 'bg-[#FFFBEB] text-[#B45309] border-[#FCD34D]';
  }
  return isDark
    ? 'bg-[#3A190A] text-[#FB923C] border-[#8A4423]'
    : 'bg-[#FFF7ED] text-[#9A3412] border-[#FDBA74]';
}

const OPTION_LETTERS = ['A', 'B', 'C', 'D'];

export const PersonalizedOnboardingFlow: React.FC<PersonalizedOnboardingFlowProps> = ({
  isOpen,
  isSignedIn,
  entryPoint = 'first_launch',
  initialSelectedExams,
  initialDailyGoal,
  backHandlerRef,
  onOpenSignIn,
  onSavePreferences,
  onSkipOnboarding,
  onIntroQuizAnswer,
  onIntroQuizCompleted,
  onFinishToDashboard,
  onFinishToPyqDrill,
}) => {
  const { isDark } = useTheme();
  const restoredDraft = useMemo(() => (isOpen ? getOnboardingDraft() : null), [isOpen]);

  const [step, setStep] = useState<OnboardingStep>(() => {
    if (restoredDraft && restoredDraft.step !== 'quiz') {
      return restoredDraft.step;
    }
    return 1;
  });

  const [selectedExams, setSelectedExams] = useState<ExamType[]>(() => {
    if (restoredDraft?.selectedExams?.length) return restoredDraft.selectedExams;
    if (initialSelectedExams?.length) return initialSelectedExams;
    return ['SSC_CGL'];
  });

  const [dailyGoal, setDailyGoal] = useState<number>(() => {
    if (restoredDraft?.dailyGoal) return restoredDraft.dailyGoal;
    if (typeof initialDailyGoal === 'number' && initialDailyGoal >= 20) return initialDailyGoal;
    return DEFAULT_DAILY_TARGET;
  });

  const [isSaving, setIsSaving] = useState<boolean>(false);
  const [syncError, setSyncError] = useState<string | null>(null);
  const [hasPersistedSetup, setHasPersistedSetup] = useState<boolean>(false);

  // Introductory 5-question quiz state
  const [quizQuestions, setQuizQuestions] = useState<Question[]>([]);
  const [quizIndex, setQuizIndex] = useState<number>(0);
  const [selectedOptionIdx, setSelectedOptionIdx] = useState<number | null>(null);
  const [showOptionExplanations, setShowOptionExplanations] = useState<boolean>(false);
  const [quizResults, setQuizResults] = useState<Array<{ question: Question; isCorrect: boolean }>>([]);
  const [quizCompleted, setQuizCompleted] = useState<boolean>(false);

  const isSubmittingRef = useRef<boolean>(false);
  const answeredQuizIndicesRef = useRef<Set<number>>(new Set());
  const quizCompletionReportedRef = useRef<boolean>(false);
  const scrollContainerRef = useRef<HTMLDivElement | null>(null);

  const resolvedExams = useMemo(
    () => resolveOnboardingExamPreferences(selectedExams),
    [selectedExams]
  );

  // Track onboarding_started once when opened
  useEffect(() => {
    if (!isOpen) return;
    trackOnboardingStarted(entryPoint);
  }, [isOpen, entryPoint]);

  // Persist draft across mid-flow page refreshes
  useEffect(() => {
    if (!isOpen || step === 'quiz') return;
    saveOnboardingDraft({
      step,
      selectedExams,
      dailyGoal,
      updatedAt: Date.now(),
    });
  }, [isOpen, step, selectedExams, dailyGoal]);

  // Scroll to top cleanly when switching screens
  useEffect(() => {
    if (scrollContainerRef.current) {
      scrollContainerRef.current.scrollTo({ top: 0, behavior: 'auto' });
    }
  }, [step, quizIndex, quizCompleted]);

  const buildSavePayload = useCallback(
    (overrides?: Partial<OnboardingPreferencesState>): OnboardingSavePayload => {
      const now = Date.now();
      return {
        selectedExams: resolvedExams.selectedExams,
        primaryExam: resolvedExams.primaryExam,
        targetExam: resolvedExams.targetExam,
        practiceFilterExam: resolvedExams.practiceFilterExam,
        dailyGoal,
        onboardingState: {
          version: ONBOARDING_VERSION,
          completed: true,
          skipped: false,
          completedAt: now,
          skippedAt: null,
          selectedExams: resolvedExams.selectedExams,
          primaryExam: resolvedExams.primaryExam,
          dailyGoal,
          introQuizCompleted: false,
          ...overrides,
        },
      };
    },
    [resolvedExams, dailyGoal]
  );

  const persistPreferencesOnce = useCallback(
    async (forceRetry: boolean = false): Promise<boolean> => {
      if (hasPersistedSetup && !forceRetry && !syncError) {
        return true;
      }
      if (isSubmittingRef.current) return false;
      isSubmittingRef.current = true;
      setIsSaving(true);
      setSyncError(null);
      try {
        const result = await onSavePreferences(buildSavePayload());
        setHasPersistedSetup(true);
        if (result?.cloudSyncFailed) {
          setSyncError(
            result.errorMessage ||
              'Saved locally, but cloud sync could not connect right now. Tap Retry to sync.'
          );
          return false;
        }
        clearOnboardingDraft();
        return true;
      } catch {
        setSyncError('Saved locally, but cloud sync could not connect right now. Tap Retry to sync.');
        return false;
      } finally {
        isSubmittingRef.current = false;
        setIsSaving(false);
      }
    },
    [hasPersistedSetup, syncError, onSavePreferences, buildSavePayload]
  );

  const handleSkip = useCallback(async () => {
    if (isSubmittingRef.current) return;
    soundManager.playTap();
    isSubmittingRef.current = true;
    setIsSaving(true);
    try {
      clearOnboardingDraft();
      trackOnboardingSkipped(step);
      await onSkipOnboarding(step);
    } finally {
      isSubmittingRef.current = false;
      setIsSaving(false);
    }
  }, [step, onSkipOnboarding]);

  const handleBack = useCallback(() => {
    soundManager.playTap();
    if (step === 2) {
      setStep(1);
    } else if (step === 3) {
      setStep(2);
    } else if (step === 4) {
      setStep(3);
    } else if (step === 'quiz') {
      onFinishToDashboard();
    }
  }, [step, onFinishToDashboard]);

  // Register Android hardware back button handler
  useEffect(() => {
    if (!backHandlerRef) return;
    if (!isOpen) {
      backHandlerRef.current = null;
      return;
    }
    backHandlerRef.current = () => {
      if (step === 2 || step === 3 || step === 4) {
        handleBack();
        return true;
      }
      if (step === 'quiz') {
        onFinishToDashboard();
        return true;
      }
      if (step === 1) {
        void handleSkip();
        return true;
      }
      return false;
    };
    return () => {
      if (backHandlerRef) {
        backHandlerRef.current = null;
      }
    };
  }, [isOpen, step, backHandlerRef, handleBack, handleSkip, onFinishToDashboard]);

  const handleContinueFromExams = () => {
    soundManager.playTap();
    trackOnboardingExamSelected({
      primary_exam: resolvedExams.primaryExam,
      exam_family: normalizeAnalyticsExamFamily(resolvedExams.practiceFilterExam),
      selected_count: resolvedExams.selectedExams.length,
    });
    setStep(3);
  };

  const handleSetGoalAndContinue = async () => {
    if (isSubmittingRef.current) return;
    soundManager.playTap();
    trackOnboardingGoalSelected(dailyGoal);
    setHasPersistedSetup(false);
    setStep(4);
    await persistPreferencesOnce(true);
  };

  const handleStartFirstQuiz = async () => {
    if (isSubmittingRef.current) return;
    soundManager.playTap();
    if (!hasPersistedSetup) {
      await persistPreferencesOnce(true);
    }

    trackOnboardingCompleted({
      primary_exam: resolvedExams.primaryExam,
      exam_family: normalizeAnalyticsExamFamily(resolvedExams.practiceFilterExam),
      selected_count: resolvedExams.selectedExams.length,
      daily_goal: dailyGoal,
      next_action: 'start_first_quiz',
    });

    // Ensure question bank is initialized and pick 5 real exam-aligned questions
    questionBankEngine.init();
    const pool = questionBankEngine.getPlayablePool('mixed');
    const selected = selectIntroQuizQuestions(pool, resolvedExams.selectedExams, 5);

    if (selected.length === 0) {
      onFinishToPyqDrill();
      return;
    }

    answeredQuizIndicesRef.current = new Set();
    quizCompletionReportedRef.current = false;
    setQuizQuestions(selected);
    setQuizIndex(0);
    setSelectedOptionIdx(null);
    setShowOptionExplanations(false);
    setQuizResults([]);
    setQuizCompleted(false);
    setStep('quiz');

    trackFirstQuizStarted({
      exam_family: normalizeAnalyticsExamFamily(resolvedExams.practiceFilterExam),
      question_count: selected.length,
    });
  };

  const handleExploreVocabClash = async () => {
    if (isSubmittingRef.current) return;
    soundManager.playTap();
    if (!hasPersistedSetup) {
      await persistPreferencesOnce(true);
    }
    trackOnboardingCompleted({
      primary_exam: resolvedExams.primaryExam,
      exam_family: normalizeAnalyticsExamFamily(resolvedExams.practiceFilterExam),
      selected_count: resolvedExams.selectedExams.length,
      daily_goal: dailyGoal,
      next_action: 'explore_app',
    });
    clearOnboardingDraft();
    onFinishToDashboard();
  };

  const handleSelectQuizOption = (optionIdx: number) => {
    const currentQ = quizQuestions[quizIndex];
    if (!currentQ) return;
    if (selectedOptionIdx !== null || answeredQuizIndicesRef.current.has(quizIndex)) {
      return;
    }

    answeredQuizIndicesRef.current.add(quizIndex);
    setSelectedOptionIdx(optionIdx);
    setShowOptionExplanations(false);

    const isCorrect = optionIdx === currentQ.correctIndex;
    if (isCorrect) {
      soundManager.playCorrect();
    } else {
      soundManager.playWrong();
    }

    setQuizResults((prev) => [...prev, { question: currentQ, isCorrect }]);
    onIntroQuizAnswer(currentQ, isCorrect);
  };

  const handleAdvanceQuiz = () => {
    soundManager.playTap();
    if (quizIndex + 1 < quizQuestions.length) {
      setQuizIndex((prev) => prev + 1);
      setSelectedOptionIdx(null);
      setShowOptionExplanations(false);
      return;
    }

    // Complete 5-question intro quiz
    setQuizCompleted(true);
    if (!quizCompletionReportedRef.current) {
      quizCompletionReportedRef.current = true;
      const total = quizQuestions.length;
      const score = quizResults.filter((r) => r.isCorrect).length;
      const accuracy = total > 0 ? Math.round((score / total) * 100) : 0;

      trackFirstQuizCompleted({
        exam_family: normalizeAnalyticsExamFamily(resolvedExams.practiceFilterExam),
        questions_answered: total,
        correct_count: score,
        accuracy,
      });

      onIntroQuizCompleted({
        score,
        total,
        accuracy,
        selectedExams: resolvedExams.selectedExams,
        dailyGoal,
      });
    }
  };

  const currentQuizQuestion = step === 'quiz' ? quizQuestions[quizIndex] || null : null;
  const currentOptionDetails = useMemo(
    () => (currentQuizQuestion ? resolveQuestionOptionDetails(currentQuizQuestion) : []),
    [currentQuizQuestion]
  );

  if (!isOpen) return null;

  const numericStep = step === 'quiz' ? 4 : step;
  const thirtyDayTotal = dailyGoal * 30;
  const quizCorrectCount = quizResults.filter((r) => r.isCorrect).length;
  const quizAccuracy =
    quizQuestions.length > 0 ? Math.round((quizCorrectCount / quizQuestions.length) * 100) : 0;

  // Shared design tokens (Day: Warm Cream / Terracotta / Teal; Night: Deep Charcoal / Terracotta / Teal)
  const canvasCls = isDark ? 'bg-[#0A0B0E] text-white' : 'bg-[#FAF8F5] text-[#111318]';
  const surfaceCardCls = isDark
    ? 'bg-[#111318] border-[#272B36]'
    : 'bg-white border-[#E5E0D8]';
  const unselectedCardHoverCls = isDark
    ? 'bg-[#111318] border-[#272B36] hover:bg-[#181B22]'
    : 'bg-white border-[#E5E0D8] hover:bg-[#F3EFE9]';
  const selectedCardCls = isDark
    ? 'bg-[#3A190A] border-2 border-[#FB923C]'
    : 'bg-[#FFF7ED] border-2 border-[#C2410C]';
  const secondaryTextCls = isDark ? 'text-[#D1D5DB]' : 'text-[#374151]';
  const mutedTextCls = isDark ? 'text-[#9CA3AF]' : 'text-[#6B7280]';
  const iconBadgeCls = isDark
    ? 'bg-[#3A190A] border border-[#8A4423] text-[#FB923C]'
    : 'bg-[#FFF7ED] border border-[#FDBA74] text-[#9A3412]';
  const primaryPillBtnCls =
    'w-full min-h-[48px] rounded-full bg-[#C2410C] hover:bg-[#9A3412] active:scale-[0.99] disabled:opacity-50 text-white font-semibold text-sm flex items-center justify-center gap-2 transition-all cursor-pointer';
  const secondaryPillBtnCls = isDark
    ? 'w-full min-h-[48px] rounded-full bg-[#111318] hover:bg-[#181B22] border border-[#272B36] text-white font-semibold text-sm flex items-center justify-center transition-colors cursor-pointer'
    : 'w-full min-h-[48px] rounded-full bg-white hover:bg-[#F3EFE9] border border-[#E5E0D8] text-[#111318] font-semibold text-sm flex items-center justify-center transition-colors cursor-pointer';

  return (
    <div
      className={`fixed inset-0 z-[70] flex flex-col pt-safe pb-safe overflow-hidden font-daybreak-sans transition-colors duration-200 ${canvasCls}`}
      role="dialog"
      aria-modal="true"
      aria-label="VocabClash Onboarding"
    >
      {/* Top Progress & Navigation Header */}
      <header className="shrink-0 w-full max-w-md sm:max-w-lg mx-auto px-4 pt-4 pb-2.5 grid grid-cols-3 items-center gap-2">
        <div className="flex items-center justify-start">
          {(step === 2 || step === 3 || step === 4) && (
            <button
              type="button"
              onClick={handleBack}
              disabled={isSaving}
              className={`inline-flex items-center gap-1 active:scale-95 transition-colors py-1.5 px-2 -ml-2 rounded-lg min-h-[38px] cursor-pointer ${
                isDark ? 'text-[#D1D5DB] hover:text-white' : 'text-[#374151] hover:text-[#111318]'
              }`}
              aria-label="Go back"
            >
              <ArrowLeft className="w-4 h-4" />
              <span className="text-sm font-semibold">Back</span>
            </button>
          )}
          {step === 'quiz' && !quizCompleted && (
            <span
              className={`font-daybreak-mono text-xs font-semibold tabular-nums ${
                isDark ? 'text-[#FB923C]' : 'text-[#9A3412]'
              }`}
            >
              {quizIndex + 1} / {quizQuestions.length}
            </span>
          )}
        </div>

        {/* Step progress bar */}
        {step !== 'quiz' ? (
          <div
            className="flex items-center justify-center gap-1"
            aria-label={`Step ${numericStep} of 4`}
          >
            {[1, 2, 3, 4].map((idx) => (
              <div
                key={idx}
                className={`w-7 h-1.5 rounded-full transition-colors duration-200 ${
                  idx <= numericStep
                    ? isDark
                      ? 'bg-[#FB923C]'
                      : 'bg-[#C2410C]'
                    : isDark
                    ? 'bg-[#3E4454]'
                    : 'bg-[#D1C7B8]'
                }`}
              />
            ))}
          </div>
        ) : (
          <div
            className="flex items-center justify-center gap-1"
            aria-label="Introductory Quiz Progress"
          >
            {quizQuestions.map((q, idx) => {
              const res = quizResults[idx];
              let barColor = isDark ? 'bg-[#3E4454]' : 'bg-[#D1C7B8]';
              if (res) {
                barColor = res.isCorrect
                  ? isDark
                    ? 'bg-[#2DD4BF]'
                    : 'bg-[#0F766E]'
                  : isDark
                  ? 'bg-rose-400'
                  : 'bg-rose-600';
              } else if (idx === quizIndex && !quizCompleted) {
                barColor = isDark ? 'bg-[#FB923C]' : 'bg-[#C2410C]';
              }
              return (
                <div
                  key={q.id}
                  className={`w-6 sm:w-7 h-1.5 rounded-full transition-colors ${barColor}`}
                />
              );
            })}
          </div>
        )}

        <div className="flex items-center justify-end">
          {(step === 1 || step === 2 || step === 3) && (
            <button
              type="button"
              onClick={handleSkip}
              disabled={isSaving}
              className={`text-sm font-semibold py-1.5 px-2 -mr-2 rounded-lg min-h-[38px] transition-colors cursor-pointer ${
                isDark ? 'text-[#D1D5DB] hover:text-white' : 'text-[#374151] hover:text-[#111318]'
              }`}
            >
              Skip
            </button>
          )}
          {step === 'quiz' && !quizCompleted && (
            <button
              type="button"
              onClick={() => {
                soundManager.playTap();
                onFinishToDashboard();
              }}
              className={`text-sm font-semibold py-1.5 px-2 -mr-2 rounded-lg min-h-[38px] transition-colors cursor-pointer ${
                isDark ? 'text-[#D1D5DB] hover:text-white' : 'text-[#374151] hover:text-[#111318]'
              }`}
            >
              Exit
            </button>
          )}
        </div>
      </header>

      {/* Main Scrollable Content Area */}
      <div
        ref={scrollContainerRef}
        className="flex-1 overflow-y-auto px-4 pb-6 overscroll-contain"
      >
        <div className="w-full max-w-md sm:max-w-lg mx-auto">
          <AnimatePresence initial={false} mode="wait">
            {/* SCREEN 1: WELCOME */}
            {step === 1 && (
              <motion.section
                key="step-1"
                initial={{ opacity: 0, y: 8 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -8 }}
                transition={{ duration: 0.18 }}
                className="pt-4 sm:pt-6 space-y-6"
              >
                <div className="flex flex-col items-center text-center space-y-3">
                  <VocabClashLogo
                    size="xl"
                    className={
                      isDark
                        ? '!bg-[#0C0D11] !border-[#272B36] !shadow-none'
                        : '!bg-[#0C0D11] !border-[#E5E0D8] !shadow-sm'
                    }
                  />

                  <div className="space-y-2 pt-1">
                    <h1
                      className={`font-daybreak-serif text-2xl sm:text-[28px] font-bold tracking-tight leading-tight ${
                        isDark ? 'text-white' : 'text-[#111318]'
                      }`}
                    >
                      Your vocabulary. Your future.
                    </h1>
                    <p className={`text-sm leading-relaxed max-w-xs mx-auto ${secondaryTextCls}`}>
                      Master English vocabulary for your next government exam.
                    </p>
                  </div>
                </div>

                {/* 3 Feature Highlight Cards */}
                <div className="space-y-3">
                  <div className={`rounded-2xl p-4 border flex items-start gap-3 ${surfaceCardCls}`}>
                    <div className={`w-10 h-10 rounded-lg flex items-center justify-center shrink-0 ${iconBadgeCls}`}>
                      <BookOpen className="w-5 h-5" />
                    </div>
                    <div className="min-w-0 space-y-0.5">
                      <h2 className={`text-base font-semibold leading-snug ${isDark ? 'text-white' : 'text-[#111318]'}`}>
                        24,000+ English Questions
                      </h2>
                      <p className={`text-sm leading-relaxed ${secondaryTextCls}`}>
                        Exam-focused synonyms, antonyms, one-word substitutions, and idioms with PYQ history.
                      </p>
                    </div>
                  </div>

                  <div className={`rounded-2xl p-4 border flex items-start gap-3 ${surfaceCardCls}`}>
                    <div className={`w-10 h-10 rounded-lg flex items-center justify-center shrink-0 ${iconBadgeCls}`}>
                      <Target className="w-5 h-5" />
                    </div>
                    <div className="min-w-0 space-y-0.5">
                      <h2 className={`text-base font-semibold leading-snug ${isDark ? 'text-white' : 'text-[#111318]'}`}>
                        Personalized Preparation
                      </h2>
                      <p className={`text-sm leading-relaxed ${secondaryTextCls}`}>
                        Tailored to your target exam, daily practice goal, and Mistake Vault revision.
                      </p>
                    </div>
                  </div>

                  <div className={`rounded-2xl p-4 border flex items-start gap-3 ${surfaceCardCls}`}>
                    <div className={`w-10 h-10 rounded-lg flex items-center justify-center shrink-0 ${iconBadgeCls}`}>
                      <Swords className="w-5 h-5" />
                    </div>
                    <div className="min-w-0 space-y-0.5">
                      <h2 className={`text-base font-semibold leading-snug ${isDark ? 'text-white' : 'text-[#111318]'}`}>
                        Learn, Practise &amp; Compete
                      </h2>
                      <p className={`text-sm leading-relaxed ${secondaryTextCls}`}>
                        Build daily streaks, master Top 100 sets, and test speed in live 1v1 vocabulary battles.
                      </p>
                    </div>
                  </div>
                </div>
              </motion.section>
            )}

            {/* SCREEN 2: TARGET EXAMINATION SELECTION */}
            {step === 2 && (
              <motion.section
                key="step-2"
                initial={{ opacity: 0, y: 8 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -8 }}
                transition={{ duration: 0.18 }}
                className="pt-2 space-y-4"
              >
                <div className="space-y-1">
                  <h1
                    className={`font-daybreak-serif text-2xl font-bold tracking-tight ${
                      isDark ? 'text-white' : 'text-[#111318]'
                    }`}
                  >
                    What&apos;s your target exam?
                  </h1>
                  <p className={`text-sm leading-relaxed ${secondaryTextCls}`}>
                    Select one or more exams to personalize PYQ drills, Top 100 sets, and your dashboard.
                  </p>
                </div>

                <div className="space-y-4">
                  {ONBOARDING_EXAM_SECTIONS.map((section) => {
                    const isSingleWide = section.id === 'ALL';
                    return (
                      <div key={section.id} className="space-y-2">
                        <h2
                          className={`font-daybreak-mono text-xs font-semibold uppercase tracking-wider px-0.5 ${mutedTextCls}`}
                        >
                          {section.title}
                        </h2>
                        <div
                          className={
                            isSingleWide
                              ? 'grid grid-cols-1 gap-2'
                              : 'grid grid-cols-2 gap-2 items-stretch'
                          }
                        >
                          {section.options.map((opt) => {
                            const isSelected = selectedExams.includes(opt.id);
                            return (
                              <button
                                key={opt.id}
                                type="button"
                                onClick={() => {
                                  soundManager.playTap();
                                  setSelectedExams((prev) => toggleOnboardingExamSelection(prev, opt.id));
                                }}
                                aria-pressed={isSelected}
                                className={`h-full relative text-left rounded-xl p-3 transition-colors min-h-[64px] cursor-pointer active:scale-[0.98] ${
                                  isSelected ? selectedCardCls : `border ${unselectedCardHoverCls}`
                                }`}
                              >
                                <div className="flex items-center justify-between gap-1.5">
                                  <div className="min-w-0 space-y-0.5">
                                    <div
                                      className={`text-sm font-semibold leading-snug ${
                                        isDark ? 'text-white' : 'text-[#111318]'
                                      }`}
                                    >
                                      {opt.label}
                                    </div>
                                    <div className={`text-[11px] leading-snug line-clamp-2 ${secondaryTextCls}`}>
                                      {opt.subtitle}
                                    </div>
                                  </div>
                                  <div
                                    className={`w-5 h-5 rounded-full flex items-center justify-center shrink-0 border transition-colors ${
                                      isSelected
                                        ? isDark
                                          ? 'bg-[#FB923C] border-[#FB923C] text-[#0A0B0E]'
                                          : 'bg-[#C2410C] border-[#C2410C] text-white'
                                        : isDark
                                        ? 'border-[#3E4454] bg-transparent'
                                        : 'border-[#D1C7B8] bg-transparent'
                                    }`}
                                  >
                                    {isSelected && <Check className="w-3 h-3 stroke-[3]" />}
                                  </div>
                                </div>
                              </button>
                            );
                          })}
                        </div>
                      </div>
                    );
                  })}
                </div>

                <p className={`text-xs text-center pt-1 ${mutedTextCls}`}>
                  You can change your target exam anytime in Settings.
                </p>
              </motion.section>
            )}

            {/* SCREEN 3: DAILY PRACTICE GOAL */}
            {step === 3 && (
              <motion.section
                key="step-3"
                initial={{ opacity: 0, y: 8 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -8 }}
                transition={{ duration: 0.18 }}
                className="pt-2 space-y-4"
              >
                <div className="space-y-1">
                  <h1
                    className={`font-daybreak-serif text-2xl font-bold tracking-tight ${
                      isDark ? 'text-white' : 'text-[#111318]'
                    }`}
                  >
                    Build a daily learning habit.
                  </h1>
                  <p className={`text-sm leading-relaxed ${secondaryTextCls}`}>
                    Choose a realistic daily question goal. Every question answered counts toward your target and streak.
                  </p>
                </div>

                {/* Live 30-day projection banner */}
                <div
                  className={`rounded-2xl border p-4 flex items-center gap-3 ${
                    isDark
                      ? 'bg-[#111318] border-[#8A4423]'
                      : 'bg-white border-[#FDBA74]'
                  }`}
                >
                  <div className={`w-10 h-10 rounded-lg flex items-center justify-center shrink-0 ${iconBadgeCls}`}>
                    <Flame className="w-5 h-5" />
                  </div>
                  <div className="min-w-0 space-y-0.5">
                    <div
                      className={`font-daybreak-mono text-[11px] font-semibold uppercase tracking-wider ${secondaryTextCls}`}
                    >
                      30-DAY MASTERY PACE
                    </div>
                    <div
                      className={`text-base font-semibold tabular-nums ${
                        isDark ? 'text-white' : 'text-[#111318]'
                      }`}
                    >
                      {thirtyDayTotal.toLocaleString()} Questions in 30 Days
                    </div>
                  </div>
                </div>

                {/* 4 Supported Daily Goal Cards */}
                <div className="space-y-3">
                  {ONBOARDING_DAILY_GOALS.map((goal) => {
                    const isSelected = dailyGoal === goal.questions;
                    return (
                      <button
                        key={goal.questions}
                        type="button"
                        onClick={() => {
                          soundManager.playTap();
                          setDailyGoal(goal.questions);
                        }}
                        aria-pressed={isSelected}
                        className={`w-full text-left rounded-2xl p-4 transition-colors min-h-[72px] cursor-pointer active:scale-[0.99] flex items-center justify-between gap-3 ${
                          isSelected ? selectedCardCls : `border ${unselectedCardHoverCls}`
                        }`}
                      >
                        <div className="min-w-0 space-y-0.5">
                          <div className="flex items-center gap-2 flex-wrap">
                            <span
                              className={`text-base font-semibold tabular-nums ${
                                isDark ? 'text-white' : 'text-[#111318]'
                              }`}
                            >
                              {goal.questions} Questions
                            </span>
                            <span className={`text-sm font-normal ${secondaryTextCls}`}>
                              — {goal.label}
                            </span>
                            {goal.recommended && (
                              <span className="text-[10px] font-semibold uppercase tracking-wider px-2 py-0.5 rounded-full bg-[#C2410C] text-white">
                                RECOMMENDED
                              </span>
                            )}
                          </div>
                          <p className={`text-sm tabular-nums ${secondaryTextCls}`}>{goal.tagline}</p>
                        </div>

                        <div
                          className={`w-6 h-6 rounded-full flex items-center justify-center shrink-0 border-2 transition-colors ${
                            isSelected
                              ? isDark
                                ? 'bg-[#FB923C] border-[#FB923C] text-[#0A0B0E]'
                                : 'bg-[#C2410C] border-[#C2410C] text-white'
                              : isDark
                              ? 'border-[#3E4454] bg-transparent'
                              : 'border-[#D1C7B8] bg-transparent'
                          }`}
                        >
                          {isSelected && <Check className="w-3.5 h-3.5 stroke-[3]" />}
                        </div>
                      </button>
                    );
                  })}
                </div>
              </motion.section>
            )}

            {/* SCREEN 4: PERSONALIZED SETUP COMPLETE */}
            {step === 4 && (
              <motion.section
                key="step-4"
                initial={{ opacity: 0, y: 8 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -8 }}
                transition={{ duration: 0.18 }}
                className="pt-4 sm:pt-6 space-y-6"
              >
                <div className="flex flex-col items-center text-center space-y-3">
                  <motion.div
                    initial={{ scale: 0.8, opacity: 0 }}
                    animate={{ scale: 1, opacity: 1 }}
                    transition={{ type: 'spring', stiffness: 280, damping: 20 }}
                    className={`w-16 h-16 rounded-xl border flex items-center justify-center ${
                      isDark
                        ? 'bg-[#0D2C28] border-[#14B8A6] text-[#2DD4BF]'
                        : 'bg-[#F0FDFA] border-[#5EEAD4] text-[#0F766E]'
                    }`}
                  >
                    <CheckCircle2 className="w-7 h-7" />
                  </motion.div>

                  <div className="space-y-1.5">
                    <h1
                      className={`font-daybreak-serif text-2xl font-bold tracking-tight ${
                        isDark ? 'text-white' : 'text-[#111318]'
                      }`}
                    >
                      You&apos;re all set!
                    </h1>
                    <p className={`text-sm ${secondaryTextCls}`}>
                      Your vocabulary preparation starts today.
                    </p>
                  </div>
                </div>

                {/* Personalized Summary Card */}
                <div
                  className={`rounded-2xl border divide-y overflow-hidden ${
                    isDark
                      ? 'bg-[#111318] border-[#272B36] divide-[#272B36]'
                      : 'bg-white border-[#E5E0D8] divide-[#E5E0D8]'
                  }`}
                >
                  <div className="p-4 flex items-center gap-3">
                    <div className={`w-10 h-10 rounded-lg flex items-center justify-center shrink-0 ${iconBadgeCls}`}>
                      <Target className="w-5 h-5" />
                    </div>
                    <div className="min-w-0 space-y-0.5">
                      <div
                        className={`font-daybreak-mono text-[11px] font-semibold uppercase tracking-wider ${mutedTextCls}`}
                      >
                        TARGET EXAM
                      </div>
                      <div className={`text-base font-semibold truncate ${isDark ? 'text-white' : 'text-[#111318]'}`}>
                        {resolvedExams.summaryLabel}
                      </div>
                    </div>
                  </div>

                  <div className="p-4 flex items-center gap-3">
                    <div className={`w-10 h-10 rounded-lg flex items-center justify-center shrink-0 ${iconBadgeCls}`}>
                      <Flame className="w-5 h-5" />
                    </div>
                    <div className="min-w-0 space-y-0.5">
                      <div
                        className={`font-daybreak-mono text-[11px] font-semibold uppercase tracking-wider ${mutedTextCls}`}
                      >
                        DAILY PRACTICE GOAL
                      </div>
                      <div className={`text-base font-semibold tabular-nums ${isDark ? 'text-white' : 'text-[#111318]'}`}>
                        {dailyGoal} questions / day{' '}
                        <span className={`font-normal ${secondaryTextCls}`}>
                          ({thirtyDayTotal.toLocaleString()} in 30 days)
                        </span>
                      </div>
                    </div>
                  </div>

                  <div className="p-4 space-y-3">
                    <div className="flex items-center gap-2">
                      <Layers
                        className={`w-4 h-4 shrink-0 ${
                          isDark ? 'text-[#FB923C]' : 'text-[#C2410C]'
                        }`}
                      />
                      <span
                        className={`font-daybreak-mono text-[11px] font-semibold uppercase tracking-wider ${mutedTextCls}`}
                      >
                        INCLUDED VOCABULARY MODULES
                      </span>
                    </div>
                    <div className="grid grid-cols-2 gap-2">
                      {(['synonyms', 'antonyms', 'ows', 'idioms'] as QuestionCategory[]).map((cat) => (
                        <div
                          key={cat}
                          className={`flex items-center gap-1.5 px-3 py-2 rounded-lg border text-xs font-semibold leading-tight min-w-0 ${
                            isDark
                              ? 'bg-[#181B22] border-[#272B36] text-white'
                              : 'bg-[#F3EFE9] border-[#E5E0D8] text-[#111318]'
                          }`}
                        >
                          <Check
                            className={`w-3.5 h-3.5 shrink-0 ${
                              isDark ? 'text-[#2DD4BF]' : 'text-[#0F766E]'
                            }`}
                          />
                          <span>{CATEGORY_LABELS[cat]}</span>
                        </div>
                      ))}
                    </div>
                  </div>
                </div>

                {/* Cloud sync error retry banner (non-blocking, preserves choices) */}
                {syncError && (
                  <div
                    className={`rounded-2xl border p-3.5 flex items-start justify-between gap-3 ${
                      isDark
                        ? 'bg-[#3A190A] border-[#8A4423]'
                        : 'bg-[#FFF7ED] border-[#FDBA74]'
                    }`}
                  >
                    <div className="flex items-start gap-2.5 min-w-0">
                      <AlertCircle
                        className={`w-4 h-4 shrink-0 mt-0.5 ${
                          isDark ? 'text-[#FB923C]' : 'text-[#C2410C]'
                        }`}
                      />
                      <p
                        className={`text-xs leading-relaxed ${
                          isDark ? 'text-[#D1D5DB]' : 'text-[#374151]'
                        }`}
                      >
                        {syncError}
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => void persistPreferencesOnce(true)}
                      disabled={isSaving}
                      className="shrink-0 inline-flex items-center gap-1 text-xs font-semibold px-3 py-1.5 rounded-full bg-[#C2410C] hover:bg-[#9A3412] text-white cursor-pointer"
                    >
                      <RotateCcw className="w-3.5 h-3.5" />
                      Retry
                    </button>
                  </div>
                )}
              </motion.section>
            )}

            {/* 5-QUESTION INTRODUCTORY QUIZ */}
            {step === 'quiz' && !quizCompleted && currentQuizQuestion && (
              <motion.section
                key={`quiz-${currentQuizQuestion.id}`}
                initial={{ opacity: 0, y: 8 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -8 }}
                transition={{ duration: 0.18 }}
                className="pt-2 space-y-4"
              >
                {/* Category & Exam Tag Row */}
                <div className="flex items-center justify-between gap-2 flex-wrap">
                  <span
                    className={`text-[11px] font-semibold px-2.5 py-1 rounded-full border ${getCategoryBadgeClasses(
                      currentQuizQuestion.category,
                      isDark
                    )}`}
                  >
                    {CATEGORY_LABELS[currentQuizQuestion.category]}
                  </span>
                  {currentQuizQuestion.examHistory?.[0] && (
                    <span
                      className={`font-daybreak-mono text-[11px] font-medium truncate max-w-[60%] ${mutedTextCls}`}
                    >
                      {currentQuizQuestion.examHistory[0]}
                    </span>
                  )}
                </div>

                {/* Question Prompt Card */}
                <div className={`rounded-2xl border p-3.5 sm:p-5 space-y-1.5 sm:space-y-2 ${surfaceCardCls}`}>
                  <p className={`text-[11px] sm:text-xs font-medium ${secondaryTextCls}`}>
                    {currentQuizQuestion.instruction ||
                      (currentQuizQuestion.category === 'synonyms'
                        ? 'Select the most appropriate SYNONYM of the given word:'
                        : currentQuizQuestion.category === 'antonyms'
                        ? 'Select the most appropriate ANTONYM of the given word:'
                        : currentQuizQuestion.category === 'ows'
                        ? 'Select the ONE WORD that best substitutes the given phrase:'
                        : 'Select the most appropriate meaning of the given IDIOM / PHRASE:')}
                  </p>
                  <div
                    className={`font-daybreak-serif ${getAdaptiveQuestionTextClass(currentQuizQuestion.wordOrPhrase, 'compact')} font-bold tracking-tight break-words ${
                      isDark ? 'text-white' : 'text-[#111318]'
                    }`}
                  >
                    {currentQuizQuestion.wordOrPhrase}
                  </div>
                </div>

                {/* 4 Options with Inline English Meaning After Answer */}
                <div className="space-y-2 sm:space-y-2.5">
                  {currentQuizQuestion.options.map((opt, idx) => {
                    const isAnswered = selectedOptionIdx !== null;
                    const isPicked = selectedOptionIdx === idx;
                    const isCorrectOpt = idx === currentQuizQuestion.correctIndex;
                    const optDetail = currentOptionDetails[idx];

                    let cardClasses = isDark
                      ? 'bg-[#111318] border-[#272B36] hover:bg-[#181B22] text-white'
                      : 'bg-white border-[#E5E0D8] hover:bg-[#F3EFE9] text-[#111318]';
                    let badgeClasses = isDark
                      ? 'bg-[#181B22] text-[#D1D5DB] border-[#3E4454]'
                      : 'bg-[#F3EFE9] text-[#374151] border-[#D1C7B8]';

                    if (isAnswered) {
                      if (isCorrectOpt) {
                        cardClasses = isDark
                          ? 'bg-[#0D2C28] border-[#14B8A6] text-white'
                          : 'bg-[#F0FDFA] border-[#0F766E] text-[#111318]';
                        badgeClasses = isDark
                          ? 'bg-[#14B8A6] text-[#0A0B0E] border-[#14B8A6]'
                          : 'bg-[#0F766E] text-white border-[#0F766E]';
                      } else if (isPicked) {
                        cardClasses = isDark
                          ? 'bg-[#2A1215] border-rose-500/70 text-rose-100'
                          : 'bg-rose-50 border-rose-400 text-rose-950';
                        badgeClasses = 'bg-rose-600 text-white border-rose-600';
                      } else {
                        cardClasses = isDark
                          ? 'bg-[#111318]/60 border-[#272B36]/70 text-[#9CA3AF]'
                          : 'bg-white/60 border-[#E5E0D8]/80 text-[#6B7280]';
                        badgeClasses = isDark
                          ? 'bg-[#181B22] text-[#6B7280] border-[#272B36]'
                          : 'bg-[#F3EFE9] text-[#6B7280] border-[#E5E0D8]';
                      }
                    }

                    return (
                      <button
                        key={idx}
                        type="button"
                        disabled={isAnswered}
                        onClick={() => handleSelectQuizOption(idx)}
                        className={`w-full text-left rounded-2xl py-2.5 px-3 sm:p-3.5 border transition-all min-h-[48px] sm:min-h-[56px] ${cardClasses} ${
                          isAnswered ? 'cursor-default' : 'cursor-pointer active:scale-[0.99]'
                        }`}
                      >
                        <div className="flex items-start gap-3">
                          <span
                            className={`w-7 h-7 rounded-lg border text-xs font-bold flex items-center justify-center shrink-0 mt-0.5 ${badgeClasses}`}
                          >
                            {isAnswered && isCorrectOpt ? (
                              <Check className="w-4 h-4 stroke-[3]" />
                            ) : isAnswered && isPicked && !isCorrectOpt ? (
                              <XCircle className="w-4 h-4" />
                            ) : (
                              OPTION_LETTERS[idx]
                            )}
                          </span>
                          <div className="flex-1 min-w-0">
                            <div className="flex items-center justify-between gap-2">
                              <span className="text-sm sm:text-base font-semibold leading-snug">
                                {opt}
                              </span>
                              {isAnswered && isCorrectOpt && (
                                <span
                                  className={`text-[11px] font-semibold shrink-0 ${
                                    isDark ? 'text-[#2DD4BF]' : 'text-[#0F766E]'
                                  }`}
                                >
                                  Correct
                                </span>
                              )}
                              {isAnswered && isPicked && !isCorrectOpt && (
                                <span
                                  className={`text-[11px] font-semibold shrink-0 ${
                                    isDark ? 'text-rose-400' : 'text-rose-600'
                                  }`}
                                >
                                  Your pick
                                </span>
                              )}
                            </div>
                            {/* Inline English meaning only after answering */}
                            {isAnswered && optDetail?.englishMeaning && (
                              <p
                                className={`text-xs mt-1 leading-relaxed ${
                                  isDark ? 'text-[#D1D5DB]' : 'text-[#374151]'
                                }`}
                              >
                                {optDetail.englishMeaning}
                              </p>
                            )}
                          </div>
                        </div>
                      </button>
                    );
                  })}
                </div>

                {/* Post-Answer Target Meaning & Collapsible Option Explanations */}
                {selectedOptionIdx !== null && (
                  <div className="space-y-3 pt-1">
                    <div className={`rounded-2xl border p-4 space-y-2 ${surfaceCardCls}`}>
                      <div
                        className={`font-daybreak-mono text-[11px] font-semibold uppercase tracking-wider ${
                          isDark ? 'text-[#FB923C]' : 'text-[#9A3412]'
                        }`}
                      >
                        Word Meaning
                      </div>
                      <p className={`text-sm leading-relaxed ${isDark ? 'text-white' : 'text-[#111318]'}`}>
                        {currentQuizQuestion.meaning}
                      </p>
                      {currentQuizQuestion.hindiMeaning && (
                        <p
                          className={`text-xs font-semibold ${
                            isDark ? 'text-[#FB923C]' : 'text-[#C2410C]'
                          }`}
                        >
                          {currentQuizQuestion.hindiMeaning}
                        </p>
                      )}
                      {currentQuizQuestion.mnemonic && (
                        <p
                          className={`text-xs pt-2 border-t ${
                            isDark
                              ? 'text-[#D1D5DB] border-[#272B36]'
                              : 'text-[#374151] border-[#E5E0D8]'
                          }`}
                        >
                          Memory Hook: {currentQuizQuestion.mnemonic}
                        </p>
                      )}
                    </div>

                    {currentOptionDetails.length > 0 && (
                      <div className={`rounded-2xl border overflow-hidden ${surfaceCardCls}`}>
                        <button
                          type="button"
                          onClick={() => {
                            soundManager.playTap();
                            setShowOptionExplanations((prev) => !prev);
                          }}
                          className={`w-full px-4 py-3 flex items-center justify-between text-xs font-semibold transition-colors cursor-pointer ${
                            isDark
                              ? 'text-white hover:bg-[#181B22]'
                              : 'text-[#111318] hover:bg-[#F3EFE9]'
                          }`}
                        >
                          <span>Option explanations</span>
                          <span className={`inline-flex items-center gap-1 ${mutedTextCls}`}>
                            {showOptionExplanations ? 'Hide' : 'Show'}
                            {showOptionExplanations ? (
                              <ChevronUp className="w-4 h-4" />
                            ) : (
                              <ChevronDown className="w-4 h-4" />
                            )}
                          </span>
                        </button>
                        {showOptionExplanations && (
                          <div
                            className={`px-4 pb-4 space-y-2.5 border-t pt-3 ${
                              isDark ? 'border-[#272B36]' : 'border-[#E5E0D8]'
                            }`}
                          >
                            {currentOptionDetails.map((detail, idx) => (
                              <div
                                key={idx}
                                className={`rounded-xl p-3 border text-xs space-y-1 ${
                                  idx === currentQuizQuestion.correctIndex
                                    ? isDark
                                      ? 'bg-[#0D2C28] border-[#14B8A6]'
                                      : 'bg-[#F0FDFA] border-[#5EEAD4]'
                                    : isDark
                                    ? 'bg-[#181B22] border-[#272B36]'
                                    : 'bg-[#F3EFE9] border-[#E5E0D8]'
                                }`}
                              >
                                <div className={`font-semibold ${isDark ? 'text-white' : 'text-[#111318]'}`}>
                                  {OPTION_LETTERS[idx]}. {detail.option}
                                </div>
                                {detail.hindiMeaning && (
                                  <div
                                    className={`font-semibold ${
                                      isDark ? 'text-[#FB923C]' : 'text-[#C2410C]'
                                    }`}
                                  >
                                    {detail.hindiMeaning}
                                  </div>
                                )}
                                {detail.englishMeaning && (
                                  <div className={secondaryTextCls}>{detail.englishMeaning}</div>
                                )}
                                {detail.mnemonicHook && (
                                  <div
                                    className={isDark ? 'text-[#2DD4BF]' : 'text-[#0F766E]'}
                                  >
                                    Hook: {detail.mnemonicHook}
                                  </div>
                                )}
                              </div>
                            ))}
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                )}
              </motion.section>
            )}

            {/* INTRO QUIZ COMPLETION SUMMARY */}
            {step === 'quiz' && quizCompleted && (
              <motion.section
                key="quiz-complete"
                initial={{ opacity: 0, y: 8 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ duration: 0.18 }}
                className="pt-4 space-y-5"
              >
                <div className="flex flex-col items-center text-center space-y-3">
                  <div
                    className={`w-16 h-16 rounded-xl border flex items-center justify-center ${
                      isDark
                        ? 'bg-[#0D2C28] border-[#14B8A6] text-[#2DD4BF]'
                        : 'bg-[#F0FDFA] border-[#5EEAD4] text-[#0F766E]'
                    }`}
                  >
                    <Trophy className="w-7 h-7" />
                  </div>
                  <div className="space-y-1">
                    <h1
                      className={`font-daybreak-serif text-2xl font-bold ${
                        isDark ? 'text-white' : 'text-[#111318]'
                      }`}
                    >
                      First Quiz Complete!
                    </h1>
                    <p className={`text-sm ${secondaryTextCls}`}>
                      Great start toward your {dailyGoal}-question daily goal.
                    </p>
                  </div>
                </div>

                {/* Score Grid */}
                <div className="grid grid-cols-2 gap-3">
                  <div className={`rounded-2xl border p-4 text-center ${surfaceCardCls}`}>
                    <div
                      className={`font-daybreak-mono text-[11px] font-semibold uppercase tracking-wider ${mutedTextCls}`}
                    >
                      Score
                    </div>
                    <div
                      className={`text-2xl font-bold mt-1 tabular-nums ${
                        isDark ? 'text-white' : 'text-[#111318]'
                      }`}
                    >
                      {quizCorrectCount} / {quizQuestions.length}
                    </div>
                  </div>
                  <div className={`rounded-2xl border p-4 text-center ${surfaceCardCls}`}>
                    <div
                      className={`font-daybreak-mono text-[11px] font-semibold uppercase tracking-wider ${mutedTextCls}`}
                    >
                      Accuracy
                    </div>
                    <div
                      className={`text-2xl font-bold mt-1 tabular-nums ${
                        isDark ? 'text-[#2DD4BF]' : 'text-[#0F766E]'
                      }`}
                    >
                      {quizAccuracy}%
                    </div>
                  </div>
                </div>

                {/* Words Reviewed Recap */}
                <div
                  className={`rounded-2xl border divide-y overflow-hidden ${
                    isDark
                      ? 'bg-[#111318] border-[#272B36] divide-[#272B36]'
                      : 'bg-white border-[#E5E0D8] divide-[#E5E0D8]'
                  }`}
                >
                  {quizResults.map((item, idx) => (
                    <div
                      key={`${item.question.id}-${idx}`}
                      className="px-4 py-3 flex items-center justify-between gap-3"
                    >
                      <div className="min-w-0">
                        <div
                          className={`text-sm font-semibold truncate ${
                            isDark ? 'text-white' : 'text-[#111318]'
                          }`}
                        >
                          {item.question.wordOrPhrase}
                        </div>
                        <div className={`text-xs truncate ${mutedTextCls}`}>
                          Answer: {item.question.options[item.question.correctIndex]}
                        </div>
                      </div>
                      <span
                        className={`text-xs font-semibold px-2.5 py-1 rounded-full shrink-0 border ${
                          item.isCorrect
                            ? isDark
                              ? 'bg-[#0D2C28] text-[#2DD4BF] border-[#14B8A6]'
                              : 'bg-[#F0FDFA] text-[#0F766E] border-[#5EEAD4]'
                            : isDark
                            ? 'bg-[#3A190A] text-[#FB923C] border-[#8A4423]'
                            : 'bg-[#FFF7ED] text-[#9A3412] border-[#FDBA74]'
                        }`}
                      >
                        {item.isCorrect ? 'Correct' : 'Saved to Vault'}
                      </span>
                    </div>
                  ))}
                </div>
              </motion.section>
            )}
          </AnimatePresence>
        </div>
      </div>

      {/* Bottom Action Bar */}
      <footer
        className={`shrink-0 w-full px-4 pt-2 pb-5 transition-colors duration-200 ${
          isDark ? 'bg-[#0A0B0E]' : 'bg-[#FAF8F5]'
        }`}
      >
        <div className="w-full max-w-md sm:max-w-lg mx-auto space-y-3">
          {step === 1 && (
            <>
              <button
                type="button"
                onClick={() => {
                  soundManager.playTap();
                  setStep(2);
                }}
                className={primaryPillBtnCls}
              >
                <span>Get Started</span>
                <ArrowRight className="w-4 h-4" />
              </button>
              {!isSignedIn && (
                <div className="flex items-center justify-center">
                  <button
                    type="button"
                    onClick={() => {
                      soundManager.playTap();
                      onOpenSignIn();
                    }}
                    className={`py-1.5 px-3 rounded-lg text-sm transition-colors cursor-pointer ${secondaryTextCls}`}
                  >
                    Already have an account?{' '}
                    <span
                      className={`font-semibold hover:underline ${
                        isDark ? 'text-[#FB923C]' : 'text-[#C2410C]'
                      }`}
                    >
                      Sign in
                    </span>
                  </button>
                </div>
              )}
            </>
          )}

          {step === 2 && (
            <button
              type="button"
              onClick={handleContinueFromExams}
              disabled={selectedExams.length === 0}
              className={primaryPillBtnCls}
            >
              <span>Continue</span>
              <ArrowRight className="w-4 h-4" />
            </button>
          )}

          {step === 3 && (
            <button
              type="button"
              onClick={() => void handleSetGoalAndContinue()}
              disabled={isSaving}
              className={primaryPillBtnCls}
            >
              {isSaving ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin" />
                  <span>Saving your plan...</span>
                </>
              ) : (
                <>
                  <span>Set My Goal</span>
                  <ArrowRight className="w-4 h-4" />
                </>
              )}
            </button>
          )}

          {step === 4 && (
            <>
              <button
                type="button"
                onClick={() => void handleStartFirstQuiz()}
                disabled={isSaving}
                className={primaryPillBtnCls}
              >
                <span>Start My First Quiz</span>
                <ArrowRight className="w-4 h-4" />
              </button>
              <button
                type="button"
                onClick={() => void handleExploreVocabClash()}
                disabled={isSaving}
                className={secondaryPillBtnCls}
              >
                Explore VocabClash
              </button>
            </>
          )}

          {step === 'quiz' && !quizCompleted && (
            <button
              type="button"
              onClick={handleAdvanceQuiz}
              disabled={selectedOptionIdx === null}
              className={`${primaryPillBtnCls} ${
                selectedOptionIdx === null
                  ? isDark
                    ? 'disabled:bg-[#181B22] disabled:text-[#6B7280] disabled:opacity-100'
                    : 'disabled:bg-[#E5E0D8] disabled:text-[#6B7280] disabled:opacity-100'
                  : ''
              }`}
            >
              <span>
                {quizIndex + 1 < quizQuestions.length ? 'Next Question' : 'View My Results'}
              </span>
              <ArrowRight className="w-4 h-4" />
            </button>
          )}

          {step === 'quiz' && quizCompleted && (
            <>
              <button
                type="button"
                onClick={() => {
                  soundManager.playTap();
                  onFinishToPyqDrill();
                }}
                className={primaryPillBtnCls}
              >
                <span>Continue to PYQ Drill</span>
                <ArrowRight className="w-4 h-4" />
              </button>
              <button
                type="button"
                onClick={() => {
                  soundManager.playTap();
                  onFinishToDashboard();
                }}
                className={secondaryPillBtnCls}
              >
                Go to Dashboard
              </button>
            </>
          )}
        </div>
      </footer>
    </div>
  );
};

