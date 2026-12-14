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
  Sparkles,
  Swords,
  Target,
  Trophy,
  XCircle,
} from 'lucide-react';
import { ExamType, OnboardingPreferencesState, Question, QuestionCategory } from '../types';
import { VocabClashLogo } from './VocabClashLogo';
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

const CATEGORY_BADGE_STYLES: Record<QuestionCategory, string> = {
  synonyms: 'text-cyan-300 bg-cyan-500/10 border-cyan-500/25',
  antonyms: 'text-amber-300 bg-amber-500/10 border-amber-500/25',
  ows: 'text-emerald-300 bg-emerald-500/10 border-emerald-500/25',
  idioms: 'text-sky-300 bg-sky-500/10 border-sky-500/25',
};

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

  return (
    <div
      className="fixed inset-0 z-50 flex flex-col bg-[#020617] text-slate-100 pt-safe pb-safe overflow-hidden"
      role="dialog"
      aria-modal="true"
      aria-label="VocabClash Onboarding"
    >
      {/* Top Progress & Navigation Header */}
      <header className="shrink-0 w-full max-w-xl mx-auto px-4 pt-3 pb-2.5 flex items-center justify-between gap-3">
        <div className="w-16 flex items-center justify-start">
          {(step === 2 || step === 3 || step === 4) && (
            <button
              type="button"
              onClick={handleBack}
              disabled={isSaving}
              className="inline-flex items-center gap-1 text-slate-400 hover:text-slate-100 active:scale-95 transition-colors py-2 px-2 -ml-2 rounded-xl min-h-[40px] cursor-pointer"
              aria-label="Go back"
            >
              <ArrowLeft className="w-4 h-4" />
              <span className="text-xs font-semibold">Back</span>
            </button>
          )}
          {step === 'quiz' && !quizCompleted && (
            <span className="text-xs font-bold text-cyan-400 tabular-nums">
              {quizIndex + 1} / {quizQuestions.length}
            </span>
          )}
        </div>

        {/* Step progress bar */}
        {step !== 'quiz' ? (
          <div className="flex-1 max-w-[200px] flex items-center gap-1.5" aria-label={`Step ${numericStep} of 4`}>
            {[1, 2, 3, 4].map((idx) => (
              <div
                key={idx}
                className={`h-1.5 flex-1 rounded-full transition-colors duration-200 ${
                  idx <= numericStep ? 'bg-cyan-400' : 'bg-slate-800'
                }`}
              />
            ))}
          </div>
        ) : (
          <div className="flex-1 max-w-[220px] flex items-center gap-1.5" aria-label="Introductory Quiz Progress">
            {quizQuestions.map((q, idx) => {
              const res = quizResults[idx];
              let barColor = 'bg-slate-800';
              if (res) {
                barColor = res.isCorrect ? 'bg-emerald-400' : 'bg-rose-400';
              } else if (idx === quizIndex && !quizCompleted) {
                barColor = 'bg-cyan-400';
              }
              return <div key={q.id} className={`h-1.5 flex-1 rounded-full transition-colors ${barColor}`} />;
            })}
          </div>
        )}

        <div className="w-16 flex items-center justify-end">
          {(step === 1 || step === 2 || step === 3) && (
            <button
              type="button"
              onClick={handleSkip}
              disabled={isSaving}
              className="text-xs font-semibold text-slate-400 hover:text-slate-200 py-2 px-2 -mr-2 rounded-xl min-h-[40px] transition-colors cursor-pointer"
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
              className="text-xs font-semibold text-slate-400 hover:text-slate-200 py-2 px-2 -mr-2 rounded-xl min-h-[40px] transition-colors cursor-pointer"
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
        <div className="w-full max-w-xl mx-auto">
          <AnimatePresence mode="wait">
            {/* SCREEN 1: WELCOME */}
            {step === 1 && (
              <motion.section
                key="step-1"
                initial={{ opacity: 0, y: 10 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -10 }}
                transition={{ duration: 0.2 }}
                className="pt-4 sm:pt-8 space-y-7"
              >
                <div className="flex flex-col items-center text-center space-y-4">
                  <div className="flex items-center gap-3">
                    <VocabClashLogo size="lg" />
                    <span className="text-xl font-black tracking-tight text-white">
                      Vocab<span className="text-[#00C4EE]">Clash</span>
                    </span>
                  </div>

                  <div className="space-y-2.5 max-w-md pt-1">
                    <h1 className="text-3xl sm:text-4xl font-extrabold tracking-tight text-white leading-[1.15]">
                      Your vocabulary. Your future.
                    </h1>
                    <p className="text-sm sm:text-base text-slate-400 leading-relaxed">
                      Master English vocabulary for your next government exam.
                    </p>
                  </div>
                </div>

                {/* 3 Compact Feature Rows */}
                <div className="space-y-3">
                  <div className="flex items-start gap-3.5 p-4 rounded-2xl bg-slate-900/90 border border-slate-800">
                    <div className="w-10 h-10 rounded-xl bg-cyan-500/10 border border-cyan-500/25 flex items-center justify-center text-[#00C4EE] shrink-0 mt-0.5">
                      <BookOpen className="w-5 h-5" />
                    </div>
                    <div className="min-w-0">
                      <h2 className="text-sm font-bold text-slate-100">
                        24,000+ English Questions
                      </h2>
                      <p className="text-xs text-slate-400 mt-0.5 leading-relaxed">
                        Exam-focused synonyms, antonyms, one-word substitutions, and idioms with PYQ history.
                      </p>
                    </div>
                  </div>

                  <div className="flex items-start gap-3.5 p-4 rounded-2xl bg-slate-900/90 border border-slate-800">
                    <div className="w-10 h-10 rounded-xl bg-amber-500/10 border border-amber-500/25 flex items-center justify-center text-amber-400 shrink-0 mt-0.5">
                      <Target className="w-5 h-5" />
                    </div>
                    <div className="min-w-0">
                      <h2 className="text-sm font-bold text-slate-100">
                        Personalized Preparation
                      </h2>
                      <p className="text-xs text-slate-400 mt-0.5 leading-relaxed">
                        Tailored to your target exam, daily practice goal, and Mistake Vault revision.
                      </p>
                    </div>
                  </div>

                  <div className="flex items-start gap-3.5 p-4 rounded-2xl bg-slate-900/90 border border-slate-800">
                    <div className="w-10 h-10 rounded-xl bg-sky-500/10 border border-sky-500/25 flex items-center justify-center text-sky-400 shrink-0 mt-0.5">
                      <Swords className="w-5 h-5" />
                    </div>
                    <div className="min-w-0">
                      <h2 className="text-sm font-bold text-slate-100">
                        Learn, Practise &amp; Compete
                      </h2>
                      <p className="text-xs text-slate-400 mt-0.5 leading-relaxed">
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
                initial={{ opacity: 0, y: 10 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -10 }}
                transition={{ duration: 0.2 }}
                className="pt-2 space-y-5"
              >
                <div className="space-y-1.5">
                  <h1 className="text-2xl sm:text-3xl font-extrabold tracking-tight text-white">
                    What&apos;s your target exam?
                  </h1>
                  <p className="text-sm text-slate-400">
                    Select one or more exams to personalize PYQ drills, Top 100 sets, and your dashboard.
                  </p>
                </div>

                <div className="space-y-4">
                  {ONBOARDING_EXAM_SECTIONS.map((section) => {
                    const isSingleWide = section.id === 'ALL';
                    return (
                      <div key={section.id} className="space-y-2">
                        <h2 className="text-xs font-bold uppercase tracking-wider text-slate-400 px-0.5">
                          {section.title}
                        </h2>
                        <div
                          className={
                            isSingleWide
                              ? 'grid grid-cols-1 gap-2'
                              : 'grid grid-cols-2 gap-2.5'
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
                                className={`relative text-left rounded-2xl p-3.5 border transition-all min-h-[64px] cursor-pointer active:scale-[0.98] ${
                                  isSelected
                                    ? 'bg-cyan-500/12 border-cyan-400 shadow-sm shadow-cyan-500/15'
                                    : 'bg-slate-900/90 border-slate-800 hover:border-slate-700'
                                }`}
                              >
                                <div className="flex items-start justify-between gap-2">
                                  <div className="min-w-0">
                                    <div
                                      className={`text-sm font-bold leading-snug ${
                                        isSelected ? 'text-white' : 'text-slate-100'
                                      }`}
                                    >
                                      {opt.label}
                                    </div>
                                    <div className="text-[11px] text-slate-400 mt-0.5 leading-snug line-clamp-2">
                                      {opt.subtitle}
                                    </div>
                                  </div>
                                  <div
                                    className={`w-5 h-5 rounded-full flex items-center justify-center shrink-0 mt-0.5 border transition-colors ${
                                      isSelected
                                        ? 'bg-cyan-400 border-cyan-400 text-slate-950'
                                        : 'border-slate-700 bg-slate-950/60'
                                    }`}
                                  >
                                    {isSelected && <Check className="w-3.5 h-3.5 stroke-[3]" />}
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

                <p className="text-xs text-slate-400 text-center pt-1">
                  You can change your target exam anytime in Settings.
                </p>
              </motion.section>
            )}

            {/* SCREEN 3: DAILY PRACTICE GOAL */}
            {step === 3 && (
              <motion.section
                key="step-3"
                initial={{ opacity: 0, y: 10 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -10 }}
                transition={{ duration: 0.2 }}
                className="pt-2 space-y-5"
              >
                <div className="space-y-1.5">
                  <h1 className="text-2xl sm:text-3xl font-extrabold tracking-tight text-white">
                    Build a daily learning habit.
                  </h1>
                  <p className="text-sm text-slate-400">
                    Choose a realistic daily question goal. Every question answered counts toward your target and streak.
                  </p>
                </div>

                {/* Live 30-day projection banner */}
                <div className="rounded-2xl bg-slate-900/90 border border-cyan-500/30 p-4 flex items-center justify-between gap-3">
                  <div className="flex items-center gap-3">
                    <div className="w-10 h-10 rounded-xl bg-cyan-500/15 border border-cyan-500/30 flex items-center justify-center text-cyan-300 shrink-0">
                      <Flame className="w-5 h-5" />
                    </div>
                    <div>
                      <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                        30-Day Mastery Pace
                      </div>
                      <div className="text-base sm:text-lg font-extrabold text-white tabular-nums">
                        {thirtyDayTotal.toLocaleString()} Questions in 30 Days
                      </div>
                    </div>
                  </div>
                </div>

                {/* 4 Supported Daily Goal Cards */}
                <div className="space-y-2.5">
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
                        className={`w-full text-left rounded-2xl p-4 border transition-all min-h-[72px] cursor-pointer active:scale-[0.99] flex items-center justify-between gap-3 ${
                          isSelected
                            ? 'bg-cyan-500/12 border-cyan-400 shadow-sm shadow-cyan-500/15'
                            : 'bg-slate-900/90 border-slate-800 hover:border-slate-700'
                        }`}
                      >
                        <div className="min-w-0">
                          <div className="flex items-center gap-2 flex-wrap">
                            <span className="text-base font-extrabold text-white tabular-nums">
                              {goal.questions} Questions
                            </span>
                            <span className="text-xs font-semibold text-slate-400">
                              — {goal.label}
                            </span>
                            {goal.recommended && (
                              <span className="text-[10px] font-bold uppercase tracking-wider px-2 py-0.5 rounded-md bg-amber-500/15 text-amber-300 border border-amber-500/30">
                                Recommended
                              </span>
                            )}
                          </div>
                          <p className="text-xs text-slate-400 mt-1">{goal.tagline}</p>
                        </div>

                        <div
                          className={`w-6 h-6 rounded-full flex items-center justify-center shrink-0 border transition-colors ${
                            isSelected
                              ? 'bg-cyan-400 border-cyan-400 text-slate-950'
                              : 'border-slate-700 bg-slate-950/60'
                          }`}
                        >
                          {isSelected && <Check className="w-3.5 h-3.5 stroke-[3]" />}
                        </div>
                      </button>
                    );
                  })}
                </div>

                <p className="text-xs text-slate-400 text-center">
                  You can adjust your daily target anytime from the Daily Target card.
                </p>
              </motion.section>
            )}

            {/* SCREEN 4: PERSONALIZED SETUP COMPLETE */}
            {step === 4 && (
              <motion.section
                key="step-4"
                initial={{ opacity: 0, y: 10 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -10 }}
                transition={{ duration: 0.2 }}
                className="pt-4 sm:pt-6 space-y-6"
              >
                <div className="flex flex-col items-center text-center space-y-3">
                  <motion.div
                    initial={{ scale: 0.7, opacity: 0 }}
                    animate={{ scale: 1, opacity: 1 }}
                    transition={{ type: 'spring', stiffness: 280, damping: 20 }}
                    className="w-16 h-16 rounded-2xl bg-emerald-500/15 border border-emerald-500/35 flex items-center justify-center text-emerald-400"
                  >
                    <CheckCircle2 className="w-9 h-9" />
                  </motion.div>

                  <div className="space-y-1.5">
                    <h1 className="text-2xl sm:text-3xl font-extrabold tracking-tight text-white">
                      You&apos;re all set!
                    </h1>
                    <p className="text-sm sm:text-base text-slate-400">
                      Your vocabulary preparation starts today.
                    </p>
                  </div>
                </div>

                {/* Personalized Summary Card */}
                <div className="rounded-2xl bg-slate-900/90 border border-slate-800 divide-y divide-slate-800/80 overflow-hidden">
                  <div className="p-4 flex items-center justify-between gap-3">
                    <div className="flex items-center gap-3 min-w-0">
                      <div className="w-9 h-9 rounded-xl bg-cyan-500/10 border border-cyan-500/25 flex items-center justify-center text-[#00C4EE] shrink-0">
                        <Target className="w-4 h-4" />
                      </div>
                      <div className="min-w-0">
                        <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                          Target Exam
                        </div>
                        <div className="text-sm font-bold text-white truncate">
                          {resolvedExams.summaryLabel}
                        </div>
                      </div>
                    </div>
                  </div>

                  <div className="p-4 flex items-center justify-between gap-3">
                    <div className="flex items-center gap-3 min-w-0">
                      <div className="w-9 h-9 rounded-xl bg-amber-500/10 border border-amber-500/25 flex items-center justify-center text-amber-400 shrink-0">
                        <Flame className="w-4 h-4" />
                      </div>
                      <div className="min-w-0">
                        <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                          Daily Practice Goal
                        </div>
                        <div className="text-sm font-bold text-white tabular-nums">
                          {dailyGoal} questions / day{' '}
                          <span className="text-slate-400 font-medium">
                            ({thirtyDayTotal.toLocaleString()} in 30 days)
                          </span>
                        </div>
                      </div>
                    </div>
                  </div>

                  <div className="p-4 space-y-2.5">
                    <div className="flex items-center gap-2 text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                      <Layers className="w-3.5 h-3.5 text-sky-400" />
                      <span>Included Vocabulary Modules</span>
                    </div>
                    <div className="grid grid-cols-2 gap-2">
                      {(['synonyms', 'antonyms', 'ows', 'idioms'] as QuestionCategory[]).map((cat) => (
                        <div
                          key={cat}
                          className="flex items-center gap-2 px-3 py-2 rounded-xl bg-slate-950/70 border border-slate-800/90 text-xs font-semibold text-slate-200"
                        >
                          <Check className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                          <span className="truncate">{CATEGORY_LABELS[cat]}</span>
                        </div>
                      ))}
                    </div>
                  </div>
                </div>

                {/* Cloud sync error retry banner (non-blocking, preserves choices) */}
                {syncError && (
                  <div className="rounded-2xl bg-amber-500/10 border border-amber-500/35 p-3.5 flex items-start justify-between gap-3">
                    <div className="flex items-start gap-2.5 min-w-0">
                      <AlertCircle className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />
                      <p className="text-xs text-amber-200 leading-relaxed">{syncError}</p>
                    </div>
                    <button
                      type="button"
                      onClick={() => void persistPreferencesOnce(true)}
                      disabled={isSaving}
                      className="shrink-0 inline-flex items-center gap-1 text-xs font-bold px-3 py-1.5 rounded-lg bg-amber-500/20 hover:bg-amber-500/30 text-amber-200 border border-amber-500/40 cursor-pointer"
                    >
                      <RotateCcw className="w-3.5 h-3.5" />
                      Retry
                    </button>
                  </div>
                )}

                <div className="rounded-2xl bg-slate-900/60 border border-slate-800/80 p-3.5 flex items-center gap-3">
                  <Sparkles className="w-4 h-4 text-cyan-400 shrink-0" />
                  <p className="text-xs text-slate-300 leading-relaxed">
                    Ready for a quick 5-question warm-up tailored to{' '}
                    <span className="font-semibold text-white">{resolvedExams.summaryLabel}</span>?
                    Every answer counts toward today&apos;s {dailyGoal}-question goal.
                  </p>
                </div>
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
                    className={`text-[11px] font-bold px-2.5 py-1 rounded-lg border ${
                      CATEGORY_BADGE_STYLES[currentQuizQuestion.category]
                    }`}
                  >
                    {CATEGORY_LABELS[currentQuizQuestion.category]}
                  </span>
                  {currentQuizQuestion.examHistory?.[0] && (
                    <span className="text-[11px] font-semibold text-slate-400 truncate max-w-[60%]">
                      {currentQuizQuestion.examHistory[0]}
                    </span>
                  )}
                </div>

                {/* Question Prompt Card */}
                <div className="rounded-2xl bg-slate-900/95 border border-slate-800 p-5 space-y-2">
                  <p className="text-xs font-medium text-slate-400">
                    {currentQuizQuestion.instruction ||
                      (currentQuizQuestion.category === 'synonyms'
                        ? 'Select the most appropriate SYNONYM of the given word:'
                        : currentQuizQuestion.category === 'antonyms'
                        ? 'Select the most appropriate ANTONYM of the given word:'
                        : currentQuizQuestion.category === 'ows'
                        ? 'Select the ONE WORD that best substitutes the given phrase:'
                        : 'Select the most appropriate meaning of the given IDIOM / PHRASE:')}
                  </p>
                  <div className="text-xl sm:text-2xl font-extrabold tracking-tight text-cyan-300 leading-snug">
                    {currentQuizQuestion.wordOrPhrase}
                  </div>
                </div>

                {/* 4 Options with Inline English Meaning After Answer */}
                <div className="space-y-2.5">
                  {currentQuizQuestion.options.map((opt, idx) => {
                    const isAnswered = selectedOptionIdx !== null;
                    const isPicked = selectedOptionIdx === idx;
                    const isCorrectOpt = idx === currentQuizQuestion.correctIndex;
                    const optDetail = currentOptionDetails[idx];

                    let cardClasses =
                      'bg-slate-900/90 border-slate-800 hover:border-slate-700 text-slate-100';
                    let badgeClasses = 'bg-slate-800 text-slate-300 border-slate-700';

                    if (isAnswered) {
                      if (isCorrectOpt) {
                        cardClasses =
                          'bg-emerald-500/12 border-emerald-500/70 text-emerald-100';
                        badgeClasses =
                          'bg-emerald-500 text-slate-950 border-emerald-400';
                      } else if (isPicked) {
                        cardClasses = 'bg-rose-500/12 border-rose-500/70 text-rose-100';
                        badgeClasses = 'bg-rose-500 text-white border-rose-400';
                      } else {
                        cardClasses =
                          'bg-slate-900/50 border-slate-800/70 text-slate-400';
                        badgeClasses =
                          'bg-slate-900 text-slate-500 border-slate-800';
                      }
                    }

                    return (
                      <button
                        key={idx}
                        type="button"
                        disabled={isAnswered}
                        onClick={() => handleSelectQuizOption(idx)}
                        className={`w-full text-left rounded-2xl p-3.5 border transition-all min-h-[56px] ${cardClasses} ${
                          isAnswered ? 'cursor-default' : 'cursor-pointer active:scale-[0.99]'
                        }`}
                      >
                        <div className="flex items-start gap-3">
                          <span
                            className={`w-7 h-7 rounded-lg border text-xs font-extrabold flex items-center justify-center shrink-0 mt-0.5 ${badgeClasses}`}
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
                              <span className="text-sm sm:text-base font-bold leading-snug">
                                {opt}
                              </span>
                              {isAnswered && isCorrectOpt && (
                                <span className="text-[11px] font-bold text-emerald-400 shrink-0">
                                  Correct
                                </span>
                              )}
                              {isAnswered && isPicked && !isCorrectOpt && (
                                <span className="text-[11px] font-bold text-rose-400 shrink-0">
                                  Your pick
                                </span>
                              )}
                            </div>
                            {/* Inline English meaning only after answering */}
                            {isAnswered && optDetail?.englishMeaning && (
                              <p className="text-xs text-slate-300/90 mt-1 leading-relaxed">
                                {optDetail.englishMeaning}
                              </p>
                            )}
                          </div>
                        </div>
                      </button>
                    );
                  })}
                </div>

                {/* Post-Answer Target Meaning & Collapsible Option Explanations (Hidden by Default) */}
                {selectedOptionIdx !== null && (
                  <div className="space-y-3 pt-1">
                    <div className="rounded-2xl bg-slate-900/90 border border-slate-800 p-4 space-y-2">
                      <div className="text-xs font-bold uppercase tracking-wider text-cyan-400">
                        Word Meaning
                      </div>
                      <p className="text-sm text-slate-100 leading-relaxed">
                        {currentQuizQuestion.meaning}
                      </p>
                      {currentQuizQuestion.hindiMeaning && (
                        <p className="text-xs font-semibold text-amber-300">
                          {currentQuizQuestion.hindiMeaning}
                        </p>
                      )}
                      {currentQuizQuestion.mnemonic && (
                        <p className="text-xs text-cyan-300/90 pt-1 border-t border-slate-800">
                          Memory Hook: {currentQuizQuestion.mnemonic}
                        </p>
                      )}
                    </div>

                    {currentOptionDetails.length > 0 && (
                      <div className="rounded-2xl bg-slate-900/80 border border-slate-800 overflow-hidden">
                        <button
                          type="button"
                          onClick={() => {
                            soundManager.playTap();
                            setShowOptionExplanations((prev) => !prev);
                          }}
                          className="w-full px-4 py-3 flex items-center justify-between text-xs font-bold text-slate-200 hover:bg-slate-800/60 transition-colors cursor-pointer"
                        >
                          <span>Option explanations</span>
                          <span className="inline-flex items-center gap-1 text-slate-400">
                            {showOptionExplanations ? 'Hide' : 'Show'}
                            {showOptionExplanations ? (
                              <ChevronUp className="w-4 h-4" />
                            ) : (
                              <ChevronDown className="w-4 h-4" />
                            )}
                          </span>
                        </button>
                        {showOptionExplanations && (
                          <div className="px-4 pb-4 space-y-2.5 border-t border-slate-800/80 pt-3">
                            {currentOptionDetails.map((detail, idx) => (
                              <div
                                key={idx}
                                className={`rounded-xl p-3 border text-xs space-y-1 ${
                                  idx === currentQuizQuestion.correctIndex
                                    ? 'bg-emerald-500/8 border-emerald-500/35'
                                    : 'bg-slate-950/60 border-slate-800'
                                }`}
                              >
                                <div className="font-bold text-slate-100">
                                  {OPTION_LETTERS[idx]}. {detail.option}
                                </div>
                                {detail.hindiMeaning && (
                                  <div className="font-semibold text-amber-300">
                                    {detail.hindiMeaning}
                                  </div>
                                )}
                                {detail.englishMeaning && (
                                  <div className="text-slate-300">{detail.englishMeaning}</div>
                                )}
                                {detail.mnemonicHook && (
                                  <div className="text-cyan-300/90">Hook: {detail.mnemonicHook}</div>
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
                initial={{ opacity: 0, y: 10 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ duration: 0.2 }}
                className="pt-4 space-y-5"
              >
                <div className="flex flex-col items-center text-center space-y-3">
                  <div className="w-16 h-16 rounded-2xl bg-cyan-500/15 border border-cyan-500/35 flex items-center justify-center text-[#00C4EE]">
                    <Trophy className="w-8 h-8" />
                  </div>
                  <div className="space-y-1">
                    <h1 className="text-2xl sm:text-3xl font-extrabold text-white">
                      First Quiz Complete!
                    </h1>
                    <p className="text-sm text-slate-400">
                      Great start toward your {dailyGoal}-question daily goal.
                    </p>
                  </div>
                </div>

                {/* Score Grid */}
                <div className="grid grid-cols-2 gap-3">
                  <div className="rounded-2xl bg-slate-900/90 border border-slate-800 p-4 text-center">
                    <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                      Score
                    </div>
                    <div className="text-2xl font-black text-white mt-1 tabular-nums">
                      {quizCorrectCount} / {quizQuestions.length}
                    </div>
                  </div>
                  <div className="rounded-2xl bg-slate-900/90 border border-slate-800 p-4 text-center">
                    <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                      Accuracy
                    </div>
                    <div className="text-2xl font-black text-cyan-300 mt-1 tabular-nums">
                      {quizAccuracy}%
                    </div>
                  </div>
                </div>

                {/* Words Reviewed Recap */}
                <div className="rounded-2xl bg-slate-900/90 border border-slate-800 divide-y divide-slate-800/80 overflow-hidden">
                  {quizResults.map((item, idx) => (
                    <div
                      key={`${item.question.id}-${idx}`}
                      className="px-4 py-3 flex items-center justify-between gap-3"
                    >
                      <div className="min-w-0">
                        <div className="text-sm font-bold text-slate-100 truncate">
                          {item.question.wordOrPhrase}
                        </div>
                        <div className="text-xs text-slate-400 truncate">
                          Answer: {item.question.options[item.question.correctIndex]}
                        </div>
                      </div>
                      <span
                        className={`text-xs font-bold px-2.5 py-1 rounded-lg shrink-0 ${
                          item.isCorrect
                            ? 'bg-emerald-500/15 text-emerald-300 border border-emerald-500/30'
                            : 'bg-rose-500/15 text-rose-300 border border-rose-500/30'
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

      {/* Sticky Bottom Action Bar */}
      <footer className="shrink-0 w-full border-t border-slate-800/90 bg-[#020617]/95 backdrop-blur-md px-4 pt-3 pb-4">
        <div className="w-full max-w-xl mx-auto space-y-2.5">
          {step === 1 && (
            <>
              <button
                type="button"
                onClick={() => {
                  soundManager.playTap();
                  setStep(2);
                }}
                className="w-full min-h-[52px] rounded-2xl bg-[#00C4EE] hover:bg-cyan-300 active:scale-[0.99] text-slate-950 font-extrabold text-base flex items-center justify-center gap-2 transition-all cursor-pointer shadow-lg shadow-cyan-500/15"
              >
                <span>Get Started</span>
                <ArrowRight className="w-4 h-4 stroke-[2.5]" />
              </button>
              {!isSignedIn && (
                <button
                  type="button"
                  onClick={() => {
                    soundManager.playTap();
                    onOpenSignIn();
                  }}
                  className="w-full min-h-[44px] rounded-xl text-sm font-semibold text-slate-300 hover:text-white hover:bg-slate-900 transition-colors cursor-pointer"
                >
                  Already have an account? <span className="text-cyan-400 font-bold">Sign in</span>
                </button>
              )}
            </>
          )}

          {step === 2 && (
            <button
              type="button"
              onClick={handleContinueFromExams}
              disabled={selectedExams.length === 0}
              className="w-full min-h-[52px] rounded-2xl bg-[#00C4EE] hover:bg-cyan-300 active:scale-[0.99] disabled:opacity-50 text-slate-950 font-extrabold text-base flex items-center justify-center gap-2 transition-all cursor-pointer shadow-lg shadow-cyan-500/15"
            >
              <span>Continue</span>
              <ArrowRight className="w-4 h-4 stroke-[2.5]" />
            </button>
          )}

          {step === 3 && (
            <button
              type="button"
              onClick={() => void handleSetGoalAndContinue()}
              disabled={isSaving}
              className="w-full min-h-[52px] rounded-2xl bg-[#00C4EE] hover:bg-cyan-300 active:scale-[0.99] disabled:opacity-60 text-slate-950 font-extrabold text-base flex items-center justify-center gap-2 transition-all cursor-pointer shadow-lg shadow-cyan-500/15"
            >
              {isSaving ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin" />
                  <span>Saving your plan...</span>
                </>
              ) : (
                <>
                  <span>Set My Goal</span>
                  <ArrowRight className="w-4 h-4 stroke-[2.5]" />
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
                className="w-full min-h-[52px] rounded-2xl bg-[#00C4EE] hover:bg-cyan-300 active:scale-[0.99] disabled:opacity-60 text-slate-950 font-extrabold text-base flex items-center justify-center gap-2 transition-all cursor-pointer shadow-lg shadow-cyan-500/15"
              >
                <span>Start My First Quiz</span>
                <ArrowRight className="w-4 h-4 stroke-[2.5]" />
              </button>
              <button
                type="button"
                onClick={() => void handleExploreVocabClash()}
                disabled={isSaving}
                className="w-full min-h-[46px] rounded-2xl bg-slate-900 hover:bg-slate-800 border border-slate-800 text-slate-200 font-bold text-sm transition-colors cursor-pointer"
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
              className="w-full min-h-[52px] rounded-2xl bg-[#00C4EE] hover:bg-cyan-300 active:scale-[0.99] disabled:bg-slate-800 disabled:text-slate-500 text-slate-950 font-extrabold text-base flex items-center justify-center gap-2 transition-all cursor-pointer"
            >
              <span>
                {quizIndex + 1 < quizQuestions.length ? 'Next Question' : 'View My Results'}
              </span>
              <ArrowRight className="w-4 h-4 stroke-[2.5]" />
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
                className="w-full min-h-[52px] rounded-2xl bg-[#00C4EE] hover:bg-cyan-300 active:scale-[0.99] text-slate-950 font-extrabold text-base flex items-center justify-center gap-2 transition-all cursor-pointer shadow-lg shadow-cyan-500/15"
              >
                <span>Continue to PYQ Drill</span>
                <ArrowRight className="w-4 h-4 stroke-[2.5]" />
              </button>
              <button
                type="button"
                onClick={() => {
                  soundManager.playTap();
                  onFinishToDashboard();
                }}
                className="w-full min-h-[46px] rounded-2xl bg-slate-900 hover:bg-slate-800 border border-slate-800 text-slate-200 font-bold text-sm transition-colors cursor-pointer"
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
