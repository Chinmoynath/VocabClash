import React, { useState, useEffect, useRef, useMemo } from 'react';
import { 
  X, 
  Clock, 
  Zap, 
  CheckCircle2, 
  XCircle, 
  Award, 
  TrendingUp, 
  ChevronRight, 
  Timer, 
  Sparkles,
  HelpCircle
} from 'lucide-react';
import { Question, PlayerProfile, QuestionCategory } from '../types';
import { questionBankEngine } from '../services/questionBankEngine';
import { 
  DailyChallengeAttempt, 
  saveDailyChallengeAttempt, 
  getTodayDateString, 
  formatDuration 
} from '../services/dailyChallengeService';
import { buildDailyChallengeReviewRecord } from '../utils/dailyChallengeReviewUtils';
import { soundManager } from '../utils/audio';
import { triggerGlobalQuestionSolved } from '../utils/streakManager';

interface DailyChallengeQuizModalProps {
  isOpen: boolean;
  onClose: () => void;
  player: PlayerProfile;
  onChallengeComplete: (attempt: DailyChallengeAttempt) => void;
  onOpenReport: () => void;
  onOpenSolutionReview?: (attempt: DailyChallengeAttempt) => void;
}

const TOTAL_TIME_SECONDS = 120; // 2 minutes
const TOTAL_QUESTIONS_COUNT = 20; // 20 questions

export const DailyChallengeQuizModal: React.FC<DailyChallengeQuizModalProps> = ({
  isOpen,
  onClose,
  player,
  onChallengeComplete,
  onOpenReport,
  onOpenSolutionReview,
}) => {
  const [questions, setQuestions] = useState<Question[]>([]);
  const [currentIndex, setCurrentIndex] = useState<number>(0);
  const [selectedOption, setSelectedOption] = useState<number | null>(null);
  const [isAnswerRevealed, setIsAnswerRevealed] = useState<boolean>(false);
  const [answersLog, setAnswersLog] = useState<{ isCorrect: boolean; category: QuestionCategory }[]>([]);
  const answersLogRef = useRef<{ isCorrect: boolean; category: QuestionCategory }[]>([]);
  const selectionsByIndexRef = useRef<Map<number, number>>(new Map());
  const questionsRef = useRef<Question[]>([]);
  
  const [timeLeft, setTimeLeft] = useState<number>(TOTAL_TIME_SECONDS);
  const [isFinished, setIsFinished] = useState<boolean>(false);
  const [finalAttempt, setFinalAttempt] = useState<DailyChallengeAttempt | null>(null);
  const [rankPointsGained, setRankPointsGained] = useState<number>(0);

  const timerRef = useRef<NodeJS.Timeout | null>(null);
  const startTimeRef = useRef<number>(Date.now());
  const hasSavedRef = useRef<boolean>(false);

  // Initialize questions when modal opens
  useEffect(() => {
    if (!isOpen) return;

    // Reset state
    hasSavedRef.current = false;
    setCurrentIndex(0);
    setSelectedOption(null);
    setIsAnswerRevealed(false);
    setAnswersLog([]);
    answersLogRef.current = [];
    selectionsByIndexRef.current = new Map();
    setTimeLeft(TOTAL_TIME_SECONDS);
    setIsFinished(false);
    setFinalAttempt(null);
    setRankPointsGained(0);
    startTimeRef.current = Date.now();

    // Fetch 20 high-yield deterministic questions for today's daily challenge (universal set for all users)
    const todayStr = getTodayDateString();
    const pool = questionBankEngine.getDailyChallengeQuestions(
      todayStr,
      'ALL'
    );
    questionsRef.current = pool;
    setQuestions(pool);
  }, [isOpen]);

  // Handle countdown timer
  useEffect(() => {
    if (!isOpen || isFinished || questions.length === 0) return;

    timerRef.current = setInterval(() => {
      setTimeLeft((prev) => {
        if (prev <= 1) {
          if (timerRef.current) clearInterval(timerRef.current);
          handleFinishQuiz();
          return 0;
        }
        // Warning sound when time is running out (< 10s)
        if (prev === 10) {
          soundManager.playWarning();
        }
        return prev - 1;
      });
    }, 1000);

    return () => {
      if (timerRef.current) {
        clearInterval(timerRef.current);
      }
    };
  }, [isOpen, isFinished, questions.length]);

  // Finish quiz handler
  const handleFinishQuiz = () => {
    if (hasSavedRef.current) return;
    hasSavedRef.current = true;
    setIsFinished(true);

    if (timerRef.current) {
      clearInterval(timerRef.current);
    }

    const timeSpent = Math.min(
      TOTAL_TIME_SECONDS,
      Math.max(1, Math.round((Date.now() - startTimeRef.current) / 1000))
    );

    // Calculate score & accuracy from latest answers log ref
    const currentLog = answersLogRef.current.length > 0 ? answersLogRef.current : answersLog;
    const correctCount = currentLog.filter(a => a.isCorrect).length;
    const answeredCount = currentLog.length;
    const wrongCount = answeredCount - correctCount;
    const unansweredCount = Math.max(0, TOTAL_QUESTIONS_COUNT - answeredCount);
    const score = correctCount; // 1 mark per correct answer out of 20
    const maxMarks = TOTAL_QUESTIONS_COUNT;
    const percentage = Math.round((correctCount / TOTAL_QUESTIONS_COUNT) * 100 * 10) / 10;
    const todayStr = getTodayDateString();
    const finishedAt = Date.now();

    const attempt: DailyChallengeAttempt = {
      date: todayStr,
      challengeId: `dc_${todayStr}`,
      timestamp: finishedAt,
      totalQuestions: TOTAL_QUESTIONS_COUNT,
      answeredCount,
      correctCount,
      wrongCount,
      unansweredCount,
      score,
      maxMarks,
      percentage,
      timeTakenSeconds: timeSpent,
      hasQuestionReview: questionsRef.current.length > 0,
    };

    const sessionQuestions = questionsRef.current.length > 0 ? questionsRef.current : questions;
    const reviewRecord =
      sessionQuestions.length > 0
        ? buildDailyChallengeReviewRecord({
            uid: player?.id || 'guest',
            attempt,
            questions: sessionQuestions,
            selectionsByIndex: selectionsByIndexRef.current,
            nowMs: finishedAt,
          })
        : null;

    const { rankPointsGained: lp } = saveDailyChallengeAttempt(attempt, player, reviewRecord);
    const enrichedAttempt: DailyChallengeAttempt = {
      ...attempt,
      rankPointsAwarded: lp,
    };
    setFinalAttempt(enrichedAttempt);
    setRankPointsGained(lp);
    onChallengeComplete(enrichedAttempt);

    if (percentage >= 50) {
      soundManager.playVictory();
    } else {
      soundManager.playDefeat();
    }
  };

  // Option selection
  const handleSelectOption = (index: number) => {
    if (isAnswerRevealed || isFinished) return;

    const currentQ = questions[currentIndex];
    if (!currentQ) return;

    setSelectedOption(index);
    setIsAnswerRevealed(true);
    selectionsByIndexRef.current.set(currentIndex, index);

    // Broadcast solve so daily streak and targets update instantly across app & devices
    triggerGlobalQuestionSolved();

    const isCorrect = index === currentQ.correctIndex;
    if (isCorrect) {
      soundManager.playCorrect();
    } else {
      soundManager.playWrong();
    }

    const updatedLog = [
      ...answersLogRef.current,
      { isCorrect, category: currentQ.category },
    ];
    answersLogRef.current = updatedLog;
    setAnswersLog(updatedLog);

    // Auto-advance swiftly to next question after 450ms
    setTimeout(() => {
      if (currentIndex + 1 >= questions.length) {
        handleFinishQuiz();
      } else {
        setCurrentIndex(prev => prev + 1);
        setSelectedOption(null);
        setIsAnswerRevealed(false);
      }
    }, 450);
  };

  if (!isOpen) return null;

  const currentQuestion = questions[currentIndex];
  const timerPercentage = (timeLeft / TOTAL_TIME_SECONDS) * 100;
  const isTimerCritical = timeLeft <= 20;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 bg-slate-900/55 dark:bg-slate-950/85 backdrop-blur-md animate-fadeIn select-none">
      <div 
        className="relative w-full max-w-xl bg-[#F8FAFC] border border-[#E2E8F0] dark:bg-slate-900 dark:border-slate-800 rounded-3xl shadow-2xl overflow-hidden flex flex-col max-h-[92vh]"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Active Quiz Screen */}
        {!isFinished && currentQuestion ? (
          <>
            {/* Top Bar with Timer & Progress */}
            <div className="p-4 bg-white border-b border-[#E2E8F0] dark:bg-slate-850/90 dark:border-slate-800 flex items-center justify-between">
              <div className="flex items-center gap-2.5">
                <div className="w-8 h-8 rounded-xl bg-[#FEF3C7] border border-[#FDE68A] text-[#B45309] dark:bg-amber-500/10 dark:border-amber-500/30 dark:text-amber-400 flex items-center justify-center font-mono font-bold text-xs">
                  Q{currentIndex + 1}
                </div>
                <div>
                  <div className="text-xs font-bold dark:font-black text-[#0F172A] dark:text-slate-100 flex items-center gap-1.5">
                    <span>Daily Challenge</span>
                    <span className="text-[10px] text-[#64748B] dark:text-slate-400 font-mono">
                      ({currentIndex + 1}/{TOTAL_QUESTIONS_COUNT})
                    </span>
                  </div>
                  <div className="text-[10px] text-[#475569] dark:text-slate-400 uppercase font-semibold">
                    {currentQuestion.category} • {currentQuestion.exam || 'SSC / PYQ'}
                  </div>
                </div>
              </div>

              {/* 2-Min Countdown Timer */}
              <div className="flex items-center gap-2">
                <div className={`flex items-center gap-1.5 px-3 py-1 rounded-xl font-mono font-bold dark:font-black text-xs border transition-all ${
                  isTimerCritical 
                    ? 'bg-[#FEF2F2] text-[#BA1A1A] border-[#FECACA] dark:bg-rose-500/20 dark:text-rose-400 dark:border-rose-500/50 animate-pulse' 
                    : timeLeft <= 60 
                    ? 'bg-[#FEF3C7] text-[#B45309] border-[#FDE68A] dark:bg-amber-500/10 dark:text-amber-400 dark:border-amber-500/30' 
                    : 'bg-[#E6F7F5] text-[#006A63] border-[#B2E3DD] dark:bg-slate-800 dark:text-emerald-400 dark:border-slate-700'
                }`}>
                  <Timer className="w-3.5 h-3.5" />
                  <span>
                    {Math.floor(timeLeft / 60)}:{(timeLeft % 60).toString().padStart(2, '0')}
                  </span>
                </div>

                <button
                  onClick={() => {
                    if (window.confirm('Leave daily challenge? Your score will be calculated from answered questions.')) {
                      handleFinishQuiz();
                    }
                  }}
                  className="w-8 h-8 rounded-full bg-white border border-[#E2E8F0] hover:bg-[#F1F5F9] text-[#475569] hover:text-[#0F172A] dark:rounded-xl dark:border-transparent dark:bg-slate-800 dark:hover:bg-slate-700 dark:text-slate-400 dark:hover:text-slate-100 flex items-center justify-center transition-colors cursor-pointer"
                  aria-label="Exit"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>

            {/* Time Bar Progress Indicator */}
            <div className="w-full bg-[#E2E8F0] dark:bg-slate-950 h-1.5 overflow-hidden">
              <div 
                className={`h-full transition-all duration-1000 ${
                  isTimerCritical ? 'bg-[#BA1A1A] dark:bg-rose-500' : timeLeft <= 60 ? 'bg-[#B45309] dark:bg-amber-400' : 'bg-[#006A63] dark:bg-emerald-400'
                }`}
                style={{ width: `${timerPercentage}%` }}
              />
            </div>

            {/* Question Body */}
            <div className="p-4 sm:p-6 overflow-y-auto space-y-5">
              {/* Question Instruction & Word/Prompt */}
              <div className="bg-white border border-[#E2E8F0] shadow-[0_1px_2px_rgba(15,23,42,0.03)] dark:bg-slate-850/80 dark:border-slate-800/90 dark:shadow-none rounded-2xl p-4 sm:p-5 text-center space-y-2">
                <span className="text-[11px] font-bold text-[#9B2F00] dark:text-amber-400/90 uppercase tracking-wider block">
                  {currentQuestion.instruction || `Select the correct answer for the ${currentQuestion.category}:`}
                </span>
                
                <h3 className="text-xl sm:text-2xl font-daybreak-serif font-bold dark:font-black text-[#0F172A] dark:text-slate-100 tracking-wide dark:font-serif">
                  {currentQuestion.wordOrPhrase || currentQuestion.question}
                </h3>

                {currentQuestion.hindiMeaning && (
                  <p className="text-xs text-[#475569] dark:text-slate-400 font-medium">
                    ({currentQuestion.hindiMeaning})
                  </p>
                )}
              </div>

              {/* 4 Options */}
              <div className="space-y-2.5">
                {currentQuestion.options.map((option, idx) => {
                  const isSelected = selectedOption === idx;
                  const isCorrect = idx === currentQuestion.correctIndex;
                  
                  let btnStyle = 'bg-white border-[#E2E8F0] text-[#0F172A] hover:bg-[#F8FAFC] hover:border-[#CBD5E1] dark:bg-slate-850/70 dark:border-slate-800 dark:text-slate-200 dark:hover:bg-slate-800 dark:hover:border-slate-700';
                  let badgeStyle = 'bg-[#F1F5F9] border-[#E2E8F0] text-[#475569] dark:bg-slate-900/80 dark:border-slate-700/60 dark:text-slate-300';
                  
                  if (isAnswerRevealed) {
                    if (isCorrect) {
                      btnStyle = 'bg-[#E6F7F5] border-[#006A63] text-[#003733] font-bold shadow-2xs dark:bg-emerald-500/20 dark:border-emerald-500/80 dark:text-emerald-200 dark:shadow-md dark:shadow-emerald-500/10';
                      badgeStyle = 'bg-[#006A63] border-[#006A63] text-white dark:bg-emerald-600/40 dark:border-emerald-400/60 dark:text-emerald-100';
                    } else if (isSelected) {
                      btnStyle = 'bg-[#FEF2F2] border-[#BA1A1A] text-[#93000A] font-bold dark:bg-rose-500/20 dark:border-rose-500/80 dark:text-rose-200';
                      badgeStyle = 'bg-[#BA1A1A] border-[#BA1A1A] text-white dark:bg-rose-600/40 dark:border-rose-400/60 dark:text-rose-100';
                    } else {
                      btnStyle = 'bg-white/60 border-[#E2E8F0] text-[#94A3B8] opacity-65 dark:bg-slate-850/30 dark:border-slate-800/50 dark:text-slate-500 dark:opacity-60';
                    }
                  }

                  return (
                    <button
                      key={idx}
                      onClick={() => handleSelectOption(idx)}
                      disabled={isAnswerRevealed}
                      className={`w-full p-3 sm:p-3.5 rounded-2xl border text-left text-xs sm:text-sm font-medium transition-all flex items-center justify-between gap-3 cursor-pointer disabled:cursor-default ${btnStyle}`}
                    >
                      <div className="flex items-center gap-3 min-w-0">
                        <span className={`w-7 h-7 rounded-lg border flex items-center justify-center text-[11px] font-mono font-bold shrink-0 ${badgeStyle}`}>
                          {String.fromCharCode(65 + idx)}
                        </span>
                        <span className="truncate">{option}</span>
                      </div>

                      {isAnswerRevealed && (
                        <div className="shrink-0">
                          {isCorrect ? (
                            <CheckCircle2 className="w-4 h-4 text-[#006A63] dark:text-emerald-400" />
                          ) : isSelected ? (
                            <XCircle className="w-4 h-4 text-[#BA1A1A] dark:text-rose-400" />
                          ) : null}
                        </div>
                      )}
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Micro Live Tracker */}
            <div className="p-3 bg-white border-t border-[#E2E8F0] dark:bg-slate-850/80 dark:border-slate-800 flex items-center justify-between text-xs text-[#475569] dark:text-slate-400">
              <div className="flex items-center gap-1.5">
                <span className="text-[#006A63] dark:text-emerald-400 font-bold font-mono">
                  {answersLog.filter(a => a.isCorrect).length} Correct
                </span>
                <span className="text-[#CBD5E1] dark:text-slate-600">•</span>
                <span className="text-[#BA1A1A] dark:text-rose-400 font-bold font-mono">
                  {answersLog.filter(a => !a.isCorrect).length} Wrong
                </span>
              </div>
              <div className="text-[11px] text-[#64748B] dark:text-slate-400">
                Auto-advances on answer
              </div>
            </div>
          </>
        ) : (
          /* Finished / Completion Summary Screen */
          finalAttempt && (
            <div className="p-5 sm:p-7 space-y-5 text-center bg-[#F8FAFC] dark:bg-transparent">
              {/* Header Icon */}
              <div className="w-16 h-16 rounded-3xl bg-[#FEF3C7] border border-[#FDE68A] text-[#B45309] dark:bg-amber-500/10 dark:border-amber-500/30 dark:text-amber-400 flex items-center justify-center mx-auto shadow-sm dark:shadow-lg dark:shadow-amber-500/5 animate-bounce">
                <Award className="w-8 h-8" />
              </div>

              <div>
                <h2 className="text-xl sm:text-2xl font-daybreak-serif dark:font-sans font-bold dark:font-black text-[#0F172A] dark:text-slate-100">
                  Daily Challenge Completed!
                </h2>
                <p className="text-xs text-[#475569] dark:text-slate-400 mt-1">
                  Today&apos;s 2-minute drill recorded successfully
                </p>
              </div>

              {/* Marks & Percentage Cards as requested */}
              <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
                <div className="bg-white border border-[#E2E8F0] dark:bg-slate-850/90 dark:border-amber-500/40 rounded-2xl p-3 text-center">
                  <div className="text-[10px] text-[#475569] dark:text-slate-400 font-bold uppercase tracking-wider">
                    Score / Marks
                  </div>
                  <div className="text-2xl font-bold dark:font-black text-[#B45309] dark:text-amber-300 font-mono mt-0.5">
                    {finalAttempt.score} / {finalAttempt.maxMarks}
                  </div>
                  <div className="text-[10px] text-[#64748B] dark:text-amber-400/80 mt-0.5">
                    {finalAttempt.correctCount} of 20 correct
                  </div>
                </div>

                <div className="bg-white border border-[#E2E8F0] dark:bg-slate-850/90 dark:border-emerald-500/40 rounded-2xl p-3 text-center">
                  <div className="text-[10px] text-[#475569] dark:text-slate-400 font-bold uppercase tracking-wider">
                    Accuracy Rate
                  </div>
                  <div className="text-2xl font-bold dark:font-black text-[#006A63] dark:text-emerald-300 font-mono mt-0.5">
                    {finalAttempt.percentage}%
                  </div>
                  <div className="text-[10px] text-[#006A63] dark:text-emerald-400/80 mt-0.5">
                    {finalAttempt.percentage >= 70 ? '🌟 Excellent' : '👍 Good Effort'}
                  </div>
                </div>

                <div className="col-span-2 sm:col-span-1 bg-white border border-[#E2E8F0] dark:bg-slate-850/90 dark:border-sky-500/40 rounded-2xl p-3 text-center">
                  <div className="text-[10px] text-[#475569] dark:text-slate-400 font-bold uppercase tracking-wider">
                    Time Taken
                  </div>
                  <div className="text-2xl font-bold dark:font-black text-[#0051AF] dark:text-sky-300 font-mono mt-0.5">
                    {formatDuration(finalAttempt.timeTakenSeconds)}
                  </div>
                  <div className="text-[10px] text-[#64748B] dark:text-sky-400/80 mt-0.5">
                    of 2m 00s
                  </div>
                </div>
              </div>

              {/* Rank Points Boost Banner */}
              <div className="bg-[#FEF3C7] border border-[#FDE68A] dark:bg-gradient-to-r dark:from-amber-500/10 dark:via-amber-500/20 dark:to-amber-500/10 dark:border-amber-500/30 rounded-2xl p-3 flex items-center justify-between text-xs">
                <div className="flex items-center gap-2">
                  <Sparkles className="w-4 h-4 text-[#B45309] dark:text-amber-400 shrink-0" />
                  <span className="font-bold text-[#0F172A] dark:text-slate-200">Daily Rank Points Bonus:</span>
                </div>
                <span className="font-mono font-bold dark:font-black text-[#B45309] dark:text-amber-400 text-sm">
                  +{rankPointsGained} LP
                </span>
              </div>

              {/* Action Buttons */}
              <div className="space-y-2 pt-2">
                {onOpenSolutionReview && (
                  <button
                    onClick={() => {
                      soundManager.playTap();
                      onClose();
                      onOpenSolutionReview(finalAttempt);
                    }}
                    className="w-full py-3 px-4 rounded-2xl bg-[#006A63] hover:bg-[#00554F] text-white dark:bg-teal-500 dark:hover:bg-teal-400 dark:text-slate-950 font-bold dark:font-black text-xs sm:text-sm transition-all shadow-sm dark:shadow-lg dark:shadow-teal-500/20 flex items-center justify-center gap-2 cursor-pointer"
                  >
                    <CheckCircle2 className="w-4 h-4" />
                    <span>Review Solutions</span>
                  </button>
                )}

                <button
                  onClick={() => {
                    soundManager.playTap();
                    onClose();
                    onOpenReport();
                  }}
                  className="w-full py-3 px-4 rounded-2xl bg-[#9B2F00] hover:bg-[#832700] text-white dark:bg-gradient-to-r dark:from-amber-500 dark:to-amber-600 dark:hover:from-amber-400 dark:hover:to-amber-500 dark:text-slate-950 font-bold dark:font-black text-xs sm:text-sm transition-all shadow-sm dark:shadow-lg dark:shadow-amber-500/20 flex items-center justify-center gap-2 cursor-pointer"
                >
                  <TrendingUp className="w-4 h-4" />
                  <span>View Performance Report (Line Graph)</span>
                </button>

                <button
                  onClick={() => {
                    soundManager.playTap();
                    onClose();
                  }}
                  className="w-full py-2.5 px-4 rounded-2xl bg-white hover:bg-[#F1F5F9] border border-[#E2E8F0] text-[#475569] dark:border-transparent dark:bg-slate-800 dark:hover:bg-slate-700 dark:text-slate-300 font-bold text-xs transition-all cursor-pointer"
                >
                  Back to Ranks
                </button>
              </div>
            </div>
          )
        )}
      </div>
    </div>
  );
};
