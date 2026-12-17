import React, { useState, useEffect, useMemo, useCallback, useRef } from 'react';
import { motion, AnimatePresence } from 'motion/react';
import {
  X,
  CheckCircle2,
  XCircle,
  RotateCcw,
  ChevronRight,
  Flame,
  Trophy,
  Sparkles,
  Lightbulb,
  BookOpen,
  Trash2,
  Check,
  Target,
  Swords,
  SlidersHorizontal,
  ArrowRight,
} from 'lucide-react';
import { SavedWord, Question, QuestionCategory } from '../types';
import { useTheme } from '../contexts/ThemeContext';
import { isItemMistake } from '../utils/vaultManager';
import { resolveRevisionCard, NormalizedMistakeVaultItem, RevisionPyqOption } from '../utils/mistakeVaultCardResolver';
import { questionReviewScheduler } from '../services/questionReviewScheduler';
import { questionBankEngine } from '../services/questionBankEngine';
import { recordAttemptEvent } from '../services/attemptTrackingService';
import { trackDueRevisionStart, trackDueRevisionComplete } from '../services/analyticsService';
import { triggerGlobalQuestionSolved } from '../utils/streakManager';
import { soundManager } from '../utils/audio';
import { getAdaptiveQuestionTextClass } from '../utils/questionTypography';

interface MistakeQuizModalProps {
  isOpen: boolean;
  savedWords: SavedWord[];
  onClose: () => void;
  onRewardLP?: (lpDelta: number, reason: string) => void;
  onRemoveWord?: (questionId: string) => void;
  onRecordMistake?: (question: Question) => void;
  onNavigateTab?: (tab: 'arena' | 'practice' | 'leaderboard' | 'mistakes' | 'ai_coach') => void;
  onStartMatchmaking?: (mode: '1v1_ranked' | 'quick_duel' | 'daily_challenge') => void;
  onSessionFinished?: () => void;
}

type CategoryFilter = 'all' | QuestionCategory;
type BatchSizeOption = 10 | 20 | 'all';

interface QuizOptionEntry {
  letter: 'A' | 'B' | 'C' | 'D';
  text: string;
  isCorrect: boolean;
  meaning?: string;
}

interface PreparedMistakeQuestion {
  savedWord: SavedWord;
  card: NormalizedMistakeVaultItem;
  options: QuizOptionEntry[];
  correctLetterIndex: number;
}

const OPTION_LETTERS: Array<'A' | 'B' | 'C' | 'D'> = ['A', 'B', 'C', 'D'];

const CATEGORY_LABELS: Record<CategoryFilter, string> = {
  all: 'All',
  synonyms: 'Synonyms',
  antonyms: 'Antonyms',
  idioms: 'Idioms',
  ows: 'One Word',
};

/**
 * Deterministic-safe shuffle so the user recalls the true word/meaning rather than option letter position.
 */
function shuffleArray<T>(items: T[]): T[] {
  const arr = [...items];
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
}

/**
 * Builds 4 clean shuffled options for a mistake item, pulling safe fallback distractors if legacy data is incomplete.
 */
function buildQuizOptions(card: NormalizedMistakeVaultItem, savedWord: SavedWord): {
  options: QuizOptionEntry[];
  correctLetterIndex: number;
} {
  const rawOptions: RevisionPyqOption[] =
    Array.isArray(card.originalOptions) && card.originalOptions.length >= 2
      ? card.originalOptions.filter((o) => o && typeof o.text === 'string' && o.text.trim().length > 0)
      : [];

  let baseOptions: Array<{ text: string; isCorrect: boolean; meaning?: string }> = [];

  if (rawOptions.length >= 2) {
    baseOptions = rawOptions.slice(0, 4).map((opt) => ({
      text: opt.text.trim(),
      isCorrect: Boolean(opt.isCorrect),
      meaning: opt.meaning,
    }));
  } else if (Array.isArray(savedWord.question.options) && savedWord.question.options.length >= 2) {
    baseOptions = savedWord.question.options.slice(0, 4).map((text, idx) => ({
      text: String(text || '').trim(),
      isCorrect: idx === savedWord.question.correctIndex,
    }));
  }

  // Ensure at least one option is marked correct
  if (baseOptions.length > 0 && !baseOptions.some((o) => o.isCorrect)) {
    const answerLower = (card.answer || '').trim().toLowerCase();
    const matchedIdx = baseOptions.findIndex((o) => o.text.toLowerCase() === answerLower);
    if (matchedIdx >= 0) {
      baseOptions[matchedIdx].isCorrect = true;
    } else {
      baseOptions[0].isCorrect = true;
    }
  }

  // If fewer than 4 options exist (rare legacy item), pull realistic same-category distractors
  if (baseOptions.length < 4 && card.answer) {
    const existingLower = new Set(baseOptions.map((o) => o.text.toLowerCase()));
    if (!baseOptions.some((o) => o.isCorrect)) {
      baseOptions.push({ text: card.answer, isCorrect: true, meaning: card.answerMeaning });
      existingLower.add(card.answer.toLowerCase());
    }
    try {
      const pool = questionBankEngine.getQuestions(savedWord.question.category || 'mixed', 'ALL', 30);
      for (const candidate of pool) {
        if (baseOptions.length >= 4) break;
        const text = candidate.options?.[candidate.correctIndex];
        if (text && !existingLower.has(text.trim().toLowerCase())) {
          existingLower.add(text.trim().toLowerCase());
          baseOptions.push({ text: text.trim(), isCorrect: false });
        }
      }
    } catch {
      // Safe fallback
    }
  }

  const shuffled = shuffleArray(baseOptions).slice(0, 4);
  const options: QuizOptionEntry[] = shuffled.map((opt, idx) => ({
    letter: OPTION_LETTERS[idx] || 'A',
    text: opt.text,
    isCorrect: opt.isCorrect,
    meaning: opt.meaning,
  }));
  const correctLetterIndex = Math.max(0, options.findIndex((o) => o.isCorrect));

  return { options, correctLetterIndex };
}

/**
 * Ranks mistakes by highest urgency: due in spaced repetition -> highest mistake count -> least recently reviewed.
 */
function prioritizeMistakes(items: SavedWord[]): SavedWord[] {
  const now = Date.now();
  return [...items].sort((a, b) => {
    const keyA = (a.question.memoryKey || a.question.wordOrPhrase || a.question.id).toLowerCase().trim();
    const keyB = (b.question.memoryKey || b.question.wordOrPhrase || b.question.id).toLowerCase().trim();
    const dueA = questionReviewScheduler.isConceptDue(keyA, now) ? 1 : 0;
    const dueB = questionReviewScheduler.isConceptDue(keyB, now) ? 1 : 0;
    if (dueA !== dueB) return dueB - dueA;

    const missA = a.mistakeCount || 1;
    const missB = b.mistakeCount || 1;
    if (missA !== missB) return missB - missA;

    const revA = a.lastReviewedAt || a.savedAt || 0;
    const revB = b.lastReviewedAt || b.savedAt || 0;
    return revA - revB;
  });
}

export const MistakeQuizModal: React.FC<MistakeQuizModalProps> = ({
  isOpen,
  savedWords,
  onClose,
  onRewardLP,
  onRemoveWord,
  onRecordMistake,
  onNavigateTab,
  onStartMatchmaking,
  onSessionFinished,
}) => {
  const { isDark } = useTheme();
  const [categoryFilter, setCategoryFilter] = useState<CategoryFilter>('all');
  const [batchSize, setBatchSize] = useState<BatchSizeOption>(10);
  const [showFilters, setShowFilters] = useState<boolean>(false);

  // Active round state (snapshot of prepared questions so live vault edits mid-round never shift indices)
  const [roundQuestions, setRoundQuestions] = useState<PreparedMistakeQuestion[]>([]);
  const [batchOffset, setBatchOffset] = useState<number>(0);
  const [currentIndex, setCurrentIndex] = useState<number>(0);
  const [selectedOptionIdx, setSelectedOptionIdx] = useState<number | null>(null);
  const [redeemedIds, setRedeemedIds] = useState<string[]>([]);
  const [stillTrickyItems, setStillTrickyItems] = useState<SavedWord[]>([]);
  const [clearedIds, setClearedIds] = useState<Set<string>>(() => new Set());
  const [comboStreak, setComboStreak] = useState<number>(0);
  const [bestStreak, setBestStreak] = useState<number>(0);
  const [isRoundComplete, setIsRoundComplete] = useState<boolean>(false);
  const [roundLpAwarded, setRoundLpAwarded] = useState<number>(0);
  const [questionStartTime, setQuestionStartTime] = useState<number>(Date.now());
  const [isRetryRound, setIsRetryRound] = useState<boolean>(false);

  const hasAwardedCurrentRoundRef = useRef<boolean>(false);

  // Extract and prioritize all mistake items from vault
  const allMistakes = useMemo(() => {
    return prioritizeMistakes(savedWords.filter(isItemMistake));
  }, [savedWords]);

  // Available categories present in the user's mistakes (only show filters that have items)
  const categoryCounts = useMemo(() => {
    const counts: Partial<Record<QuestionCategory, number>> = {};
    for (const item of allMistakes) {
      const cat = item.question.category;
      counts[cat] = (counts[cat] || 0) + 1;
    }
    return counts;
  }, [allMistakes]);

  const availableCategories = useMemo(() => {
    const order: QuestionCategory[] = ['synonyms', 'antonyms', 'idioms', 'ows'];
    return order.filter((cat) => (categoryCounts[cat] || 0) > 0);
  }, [categoryCounts]);

  const filteredMistakes = useMemo(() => {
    if (categoryFilter === 'all') return allMistakes;
    return allMistakes.filter((item) => item.question.category === categoryFilter);
  }, [allMistakes, categoryFilter]);

  const startRoundFromPool = useCallback(
    (pool: SavedWord[], offset: number, size: BatchSizeOption, retryMode: boolean = false) => {
      const sliced = size === 'all' ? pool : pool.slice(offset, offset + size);
      const prepared: PreparedMistakeQuestion[] = sliced.map((sw) => {
        const card = resolveRevisionCard(sw.question, sw);
        const { options, correctLetterIndex } = buildQuizOptions(card, sw);
        return {
          savedWord: sw,
          card,
          options,
          correctLetterIndex,
        };
      });

      setRoundQuestions(prepared);
      setBatchOffset(offset);
      setCurrentIndex(0);
      setSelectedOptionIdx(null);
      setRedeemedIds([]);
      setStillTrickyItems([]);
      setComboStreak(0);
      setBestStreak(0);
      setIsRoundComplete(false);
      setRoundLpAwarded(0);
      setIsRetryRound(retryMode);
      setQuestionStartTime(Date.now());
      hasAwardedCurrentRoundRef.current = false;

      if (prepared.length > 0) {
        trackDueRevisionStart(prepared.length);
      }
    },
    []
  );

  // Initialize fresh round when modal opens
  useEffect(() => {
    if (isOpen) {
      setCategoryFilter('all');
      setBatchSize(10);
      setShowFilters(false);
      setClearedIds(new Set());
      startRoundFromPool(allMistakes, 0, 10, false);
    }
    // Intentionally trigger only when modal opens so mid-round vault mutations don't reset current question
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isOpen]);

  const currentQuestion = roundQuestions[currentIndex] || null;
  const totalInRound = roundQuestions.length;
  const isAnswered = selectedOptionIdx !== null;
  const isSelectedCorrect =
    isAnswered && currentQuestion !== null && selectedOptionIdx === currentQuestion.correctLetterIndex;

  const remainingInVault = useMemo(() => {
    if (isRetryRound || batchSize === 'all') return 0;
    return Math.max(0, filteredMistakes.length - (batchOffset + totalInRound));
  }, [filteredMistakes.length, batchOffset, totalInRound, isRetryRound, batchSize]);

  const handleSelectOption = useCallback(
    (optionIdx: number) => {
      if (!currentQuestion || selectedOptionIdx !== null) return;

      const responseTimeMs = Math.max(250, Date.now() - questionStartTime);
      const isCorrect = optionIdx === currentQuestion.correctLetterIndex;

      setSelectedOptionIdx(optionIdx);

      if (isCorrect) {
        soundManager.playCorrect();
        setRedeemedIds((prev) => [...prev, currentQuestion.savedWord.question.id]);
        setComboStreak((prev) => {
          const next = prev + 1;
          setBestStreak((best) => Math.max(best, next));
          return next;
        });
      } else {
        soundManager.playWrong();
        setComboStreak(0);
        setStillTrickyItems((prev) => {
          if (prev.some((i) => i.question.id === currentQuestion.savedWord.question.id)) return prev;
          return [...prev, currentQuestion.savedWord];
        });
        if (onRecordMistake) {
          onRecordMistake(currentQuestion.savedWord.question);
        }
      }

      // Sync spaced repetition, attempt analytics, daily target & daily streak
      questionReviewScheduler.recordAttempt(currentQuestion.savedWord.question, isCorrect, responseTimeMs);
      recordAttemptEvent({
        questionId: currentQuestion.savedWord.question.id,
        conceptKey:
          currentQuestion.savedWord.question.memoryKey || currentQuestion.savedWord.question.wordOrPhrase,
        category: currentQuestion.savedWord.question.category,
        correct: isCorrect,
        source: 'mistake_review',
        responseTimeMs,
      });
      triggerGlobalQuestionSolved();
    },
    [currentQuestion, selectedOptionIdx, questionStartTime, onRecordMistake]
  );

  const handleAdvance = useCallback(() => {
    if (!isAnswered) return;
    soundManager.playTap();

    if (currentIndex + 1 < totalInRound) {
      setCurrentIndex((prev) => prev + 1);
      setSelectedOptionIdx(null);
      setQuestionStartTime(Date.now());
      return;
    }

    // Complete round
    setIsRoundComplete(true);
    soundManager.playVictory();
    const redeemedCount = redeemedIds.length;
    const accuracy = totalInRound > 0 ? Math.round((redeemedCount / totalInRound) * 100) : 0;

    trackDueRevisionComplete({
      count: totalInRound,
      strengthenedCount: redeemedCount,
      accuracy,
    });

    // Reward mastery LP once per qualifying round (prevents LP farming on tiny 1-2 Q retries)
    if (!hasAwardedCurrentRoundRef.current && redeemedCount >= 3 && onRewardLP) {
      hasAwardedCurrentRoundRef.current = true;
      const earnedLP = accuracy >= 80 && totalInRound >= 5 ? 15 : accuracy >= 60 ? 10 : 5;
      setRoundLpAwarded(earnedLP);
      onRewardLP(earnedLP, `Mistake Redemption Drill (${redeemedCount}/${totalInRound} Redeemed)`);
    }

    if (onSessionFinished) {
      onSessionFinished();
    }
    questionReviewScheduler.flushCloudSync().catch(() => {});
  }, [isAnswered, currentIndex, totalInRound, redeemedIds.length, onRewardLP, onSessionFinished]);

  const handleMarkCleared = (questionId: string) => {
    if (!onRemoveWord || clearedIds.has(questionId)) return;
    soundManager.playTap();
    onRemoveWord(questionId);
    setClearedIds((prev) => {
      const next = new Set(prev);
      next.add(questionId);
      return next;
    });
  };

  // Keyboard shortcuts for desktop speed (1-4 / A-D to pick, Enter/Space for next, Esc to close)
  useEffect(() => {
    if (!isOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        onClose();
        return;
      }
      if (isRoundComplete || !currentQuestion) return;

      if (!isAnswered) {
        const keyLower = e.key.toLowerCase();
        const keyMap: Record<string, number> = {
          '1': 0,
          '2': 1,
          '3': 2,
          '4': 3,
          a: 0,
          b: 1,
          c: 2,
          d: 3,
        };
        if (keyLower in keyMap && keyMap[keyLower] < currentQuestion.options.length) {
          e.preventDefault();
          handleSelectOption(keyMap[keyLower]);
        }
      } else if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        handleAdvance();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isOpen, isRoundComplete, currentQuestion, isAnswered, handleSelectOption, handleAdvance, onClose]);

  const handleApplyCategoryFilter = (cat: CategoryFilter) => {
    soundManager.playTap();
    setCategoryFilter(cat);
    const nextPool = cat === 'all' ? allMistakes : allMistakes.filter((item) => item.question.category === cat);
    startRoundFromPool(nextPool, 0, batchSize, false);
  };

  const handleApplyBatchSize = (nextSize: BatchSizeOption) => {
    soundManager.playTap();
    setBatchSize(nextSize);
    startRoundFromPool(filteredMistakes, 0, nextSize, false);
  };

  const bodyScrollRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (bodyScrollRef.current) {
      bodyScrollRef.current.scrollTop = 0;
    }
  }, [currentIndex, isRoundComplete, isOpen]);

  if (!isOpen) return null;

  const progressPct =
    totalInRound > 0 ? Math.round(((currentIndex + (isAnswered ? 1 : 0)) / totalInRound) * 100) : 0;
  const redemptionRate =
    totalInRound > 0 ? Math.round((redeemedIds.length / totalInRound) * 100) : 0;
  const dayRingCircumference = 2 * Math.PI * 50;
  const dayRingOffset = dayRingCircumference * (1 - redemptionRate / 100);

  if (!isDark) {
    return (
      <div
        className="fixed inset-0 z-50 flex items-stretch sm:items-center justify-center sm:p-4 bg-[#F8FAFC] sm:bg-slate-900/50 sm:backdrop-blur-md animate-fadeIn"
        onClick={onClose}
        role="dialog"
        aria-modal="true"
        aria-labelledby="mistake-quiz-modal-title"
      >
        <div
          className="bg-[#F8FAFC] sm:border sm:border-[#E2E8F0] rounded-none sm:rounded-3xl shadow-2xl max-w-2xl w-full h-[100dvh] sm:h-[min(88dvh,780px)] sm:max-h-[92dvh] flex flex-col overflow-hidden text-[#0F172A]"
          onClick={(e) => e.stopPropagation()}
        >
          {/* Sticky Quiz Header */}
          <header className="px-4 sm:px-6 pt-[calc(0.875rem+env(safe-area-inset-top,0px))] pb-3.5 sm:py-4 border-b border-[#E2E8F0] flex items-center justify-between gap-3 bg-white shrink-0">
            <div className="flex items-center gap-3 min-w-0">
              <div className="w-10 h-10 rounded-xl bg-[#E6F7F5] border border-[#E2E8F0] flex items-center justify-center text-[#006A63] shrink-0">
                <RotateCcw className="w-4.5 h-4.5" />
              </div>
              <div className="min-w-0">
                <h2
                  id="mistake-quiz-modal-title"
                  className="font-['Domine',serif] text-[17px] sm:text-[19px] font-bold text-[#0F172A] tracking-tight truncate"
                >
                  {isRetryRound ? 'Retry Still Tricky Mistakes' : 'Mistake Redemption Quiz'}
                </h2>
                <div className="flex items-center gap-1.5 font-mono text-[11px] font-semibold text-[#475569] tabular-nums truncate">
                  <span>{allMistakes.length} in vault</span>
                  {!isRoundComplete && totalInRound > 0 && (
                    <>
                      <span aria-hidden="true">·</span>
                      <span className="text-[#0F172A]">
                        Q{currentIndex + 1} of {totalInRound}
                      </span>
                    </>
                  )}
                  {comboStreak >= 2 && !isRoundComplete && (
                    <>
                      <span aria-hidden="true">·</span>
                      <span className="text-[#B45309] inline-flex items-center gap-0.5">
                        <Flame className="w-3 h-3" />
                        {comboStreak} streak
                      </span>
                    </>
                  )}
                </div>
              </div>
            </div>

            <div className="flex items-center gap-1.5 shrink-0">
              {allMistakes.length > 0 && !isRoundComplete && (
                <button
                  type="button"
                  onClick={() => {
                    soundManager.playTap();
                    setShowFilters((prev) => !prev);
                  }}
                  className={`w-9 h-9 sm:w-auto sm:px-3 rounded-full text-xs font-semibold inline-flex items-center justify-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap border ${
                    showFilters
                      ? 'bg-[#E6F7F5] text-[#006A63] border-[#006A63]/40'
                      : 'bg-white text-[#475569] hover:text-[#0F172A] border-[#E2E8F0] hover:bg-[#F8FAFC]'
                  }`}
                  aria-expanded={showFilters}
                  aria-label="Filter mistakes by category or round size"
                  title="Filter mistakes by category or round size"
                >
                  <SlidersHorizontal className="w-4 h-4 shrink-0" />
                  <span className="hidden sm:inline">Filter</span>
                </button>
              )}

              <button
                type="button"
                onClick={() => {
                  soundManager.playTap();
                  onClose();
                }}
                className="w-9 h-9 rounded-full bg-white border border-[#E2E8F0] flex items-center justify-center text-[#475569] hover:text-[#0F172A] hover:bg-[#F8FAFC] transition-colors cursor-pointer"
                aria-label="Close Mistake Redemption Quiz"
              >
                <X className="w-4.5 h-4.5" />
              </button>
            </div>
          </header>

          {/* Collapsible Filter & Round Size Bar */}
          {showFilters && allMistakes.length > 0 && !isRoundComplete && (
            <div className="px-4 sm:px-6 py-3 border-b border-[#E2E8F0] bg-white space-y-2.5 shrink-0">
              {availableCategories.length > 1 && (
                <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar">
                  <button
                    type="button"
                    onClick={() => handleApplyCategoryFilter('all')}
                    className={`px-3 py-1.5 rounded-full text-xs font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer border ${
                      categoryFilter === 'all'
                        ? 'bg-[#9B2F00] text-white border-[#9B2F00]'
                        : 'bg-[#F8FAFC] text-[#475569] border-[#E2E8F0] hover:bg-[#F1F5F9] hover:text-[#0F172A]'
                    }`}
                  >
                    All ({allMistakes.length})
                  </button>
                  {availableCategories.map((cat) => (
                    <button
                      type="button"
                      key={cat}
                      onClick={() => handleApplyCategoryFilter(cat)}
                      className={`px-3 py-1.5 rounded-full text-xs font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer tabular-nums border ${
                        categoryFilter === cat
                          ? 'bg-[#9B2F00] text-white border-[#9B2F00]'
                          : 'bg-[#F8FAFC] text-[#475569] border-[#E2E8F0] hover:bg-[#F1F5F9] hover:text-[#0F172A]'
                      }`}
                    >
                      {CATEGORY_LABELS[cat]} ({categoryCounts[cat]})
                    </button>
                  ))}
                </div>
              )}

              <div className="flex items-center justify-between gap-2 text-xs">
                <span className="text-[#475569] font-semibold">Round length</span>
                <div className="flex items-center gap-1 p-0.5 bg-[#F1F5F9] rounded-lg border border-[#E2E8F0]">
                  {([10, 20, 'all'] as BatchSizeOption[]).map((opt) => (
                    <button
                      type="button"
                      key={String(opt)}
                      onClick={() => handleApplyBatchSize(opt)}
                      className={`px-2.5 py-1 rounded-md text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap tabular-nums ${
                        batchSize === opt
                          ? 'bg-white text-[#9B2F00] shadow-xs'
                          : 'text-[#475569] hover:text-[#0F172A]'
                      }`}
                    >
                      {opt === 'all' ? `All (${filteredMistakes.length})` : `${opt} Qs`}
                    </button>
                  ))}
                </div>
              </div>
            </div>
          )}

          {/* Editorial Teal Progress Strip */}
          {totalInRound > 0 && (
            <div className="w-full h-1 bg-[#F1F5F9] shrink-0">
              <div
                className="h-full bg-[#006A63] transition-all duration-300"
                style={{ width: `${isRoundComplete ? 100 : Math.max(progressPct, 4)}%` }}
              />
            </div>
          )}

          {/* Main Scrollable Body */}
          <div
            ref={bodyScrollRef}
            className="flex-1 overflow-y-auto overscroll-contain p-4 sm:p-6 space-y-4"
          >
            {allMistakes.length === 0 ? (
              /* Empty Vault State */
              <div className="py-10 px-4 text-center space-y-5 max-w-md mx-auto">
                <div className="w-16 h-16 rounded-2xl bg-[#E6F7F5] border border-[#E2E8F0] text-[#006A63] mx-auto flex items-center justify-center">
                  <CheckCircle2 className="w-8 h-8" />
                </div>
                <div className="space-y-1.5">
                  <h3 className="font-['Domine',serif] text-xl font-bold text-[#0F172A]">
                    Your Mistake Vault is Clear
                  </h3>
                  <p className="text-sm text-[#475569] leading-relaxed">
                    Every wrong answer from 1v1 Duels, Daily Challenge, and PYQ Practice lands here automatically so you can turn weak words into strengths.
                  </p>
                </div>
                <div className="flex flex-col sm:flex-row items-stretch sm:items-center justify-center gap-2.5 pt-1">
                  {onNavigateTab && (
                    <button
                      type="button"
                      onClick={() => {
                        soundManager.playTap();
                        onClose();
                        onNavigateTab('practice');
                      }}
                      className="flex-1 min-h-[46px] px-4 py-2.5 rounded-xl bg-[#9B2F00] hover:bg-[#7A2400] text-white font-semibold text-sm flex items-center justify-center gap-2 transition-colors cursor-pointer whitespace-nowrap"
                    >
                      <Target className="w-4 h-4 shrink-0" />
                      <span>Start PYQ Practice</span>
                    </button>
                  )}
                  {onStartMatchmaking && (
                    <button
                      type="button"
                      onClick={() => {
                        soundManager.playTap();
                        onClose();
                        onStartMatchmaking('1v1_ranked');
                      }}
                      className="flex-1 min-h-[46px] px-4 py-2.5 rounded-xl bg-white hover:bg-[#F1F5F9] text-[#0F172A] font-semibold text-sm flex items-center justify-center gap-2 transition-colors cursor-pointer whitespace-nowrap border border-[#E2E8F0]"
                    >
                      <Swords className="w-4 h-4 shrink-0 text-[#006A63]" />
                      <span>Play 1v1 Duel</span>
                    </button>
                  )}
                </div>
              </div>
            ) : isRoundComplete ? (
              /* Round Summary / Results View */
              <div className="py-4 sm:py-6 flex flex-col items-center gap-5 max-w-md mx-auto text-center">
                {/* Circular Progress Ring */}
                <div className="relative w-32 h-32 mx-auto flex items-center justify-center">
                  <svg
                    viewBox="0 0 120 120"
                    className="w-full h-full -rotate-90"
                    role="img"
                    aria-label={`${redemptionRate}% redeemed`}
                  >
                    <circle
                      cx="60"
                      cy="60"
                      r="50"
                      fill="none"
                      stroke="#E2E8F0"
                      strokeWidth="10"
                    />
                    <circle
                      cx="60"
                      cy="60"
                      r="50"
                      fill="none"
                      stroke="#006A63"
                      strokeWidth="10"
                      strokeLinecap="round"
                      strokeDasharray={dayRingCircumference}
                      strokeDashoffset={dayRingOffset}
                      className="transition-all duration-700 ease-out"
                    />
                  </svg>
                  <div className="absolute inset-0 flex flex-col items-center justify-center">
                    <span className="font-mono text-2xl font-bold text-[#0F172A] tabular-nums leading-none">
                      {redemptionRate}%
                    </span>
                    <span className="text-[11px] font-semibold text-[#475569] mt-1">
                      Redeemed
                    </span>
                  </div>
                </div>

                {/* Headline & Description */}
                <div className="space-y-1.5">
                  <h3 className="font-['Domine',serif] text-[22px] sm:text-2xl font-bold text-[#0F172A] text-balance">
                    {redemptionRate === 100
                      ? 'Flawless Redemption!'
                      : redemptionRate >= 70
                      ? 'Strong Mistake Recovery'
                      : 'Keep Drilling Weak Words'}
                  </h3>
                  <p className="text-sm text-[#475569] leading-relaxed max-w-xs mx-auto">
                    {stillTrickyItems.length > 0
                      ? `You redeemed ${redeemedIds.length} of ${totalInRound} mistakes. Retry the ${stillTrickyItems.length} tricky one${stillTrickyItems.length > 1 ? 's' : ''} right now to lock them in.`
                      : `You nailed all ${totalInRound} mistakes in this round. Spaced repetition schedule updated.`}
                  </p>
                </div>

                {/* 3-Column Metrics Grid */}
                <div className="w-full grid grid-cols-3 gap-2.5 items-stretch">
                  <div className="bg-white border border-[#E2E8F0] rounded-2xl p-3.5 flex flex-col items-center justify-center gap-1">
                    <div className="font-mono text-2xl font-bold text-[#006A63] tabular-nums leading-tight">
                      {redeemedIds.length}
                    </div>
                    <div className="text-[11px] text-[#475569] font-semibold">
                      Redeemed
                    </div>
                  </div>
                  <div className="bg-white border border-[#E2E8F0] rounded-2xl p-3.5 flex flex-col items-center justify-center gap-1">
                    <div
                      className={`font-mono text-2xl font-bold tabular-nums leading-tight ${
                        stillTrickyItems.length > 0 ? 'text-[#BA1A1A]' : 'text-[#0F172A]'
                      }`}
                    >
                      {stillTrickyItems.length}
                    </div>
                    <div className="text-[11px] text-[#475569] font-semibold">
                      Still Tricky
                    </div>
                  </div>
                  <div className="bg-white border border-[#E2E8F0] rounded-2xl p-3.5 flex flex-col items-center justify-center gap-1">
                    <div className="font-mono text-2xl font-bold text-[#B45309] tabular-nums leading-tight">
                      {bestStreak}
                    </div>
                    <div className="text-[11px] text-[#475569] font-semibold">
                      Best Streak
                    </div>
                  </div>
                </div>

                {/* Mastery LP Reward Pill */}
                {roundLpAwarded > 0 && (
                  <div className="inline-flex items-center gap-2 px-4 py-2 rounded-full bg-[#E6F7F5] border border-[#E2E8F0] text-[#006A63] text-xs font-semibold tabular-nums">
                    <Trophy className="w-4 h-4 shrink-0" />
                    <span>+{roundLpAwarded} Mastery LP added to your rank</span>
                  </div>
                )}

                {/* Action Stack */}
                <div className="w-full flex flex-col gap-2.5 pt-1">
                  {stillTrickyItems.length > 0 && (
                    <button
                      type="button"
                      onClick={() => {
                        soundManager.playTap();
                        startRoundFromPool(stillTrickyItems, 0, 'all', true);
                      }}
                      className="w-full min-h-[48px] px-5 py-3 rounded-xl bg-[#9B2F00] hover:bg-[#7A2400] text-white font-semibold text-sm flex items-center justify-center gap-2 transition-all active:scale-[0.99] cursor-pointer"
                    >
                      <RotateCcw className="w-4 h-4 shrink-0" />
                      <span>
                        Retry {stillTrickyItems.length} Still Tricky{' '}
                        {stillTrickyItems.length === 1 ? 'Mistake' : 'Mistakes'}
                      </span>
                    </button>
                  )}

                  {remainingInVault > 0 && (
                    <button
                      type="button"
                      onClick={() => {
                        soundManager.playTap();
                        const nextSize = batchSize === 'all' ? 10 : batchSize;
                        startRoundFromPool(filteredMistakes, batchOffset + totalInRound, nextSize, false);
                      }}
                      className={`w-full min-h-[46px] px-5 py-3 rounded-xl font-semibold text-sm flex items-center justify-center gap-2 transition-all active:scale-[0.99] cursor-pointer ${
                        stillTrickyItems.length > 0
                          ? 'bg-white hover:bg-[#F1F5F9] text-[#0F172A] border border-[#E2E8F0]'
                          : 'bg-[#9B2F00] hover:bg-[#7A2400] text-white'
                      }`}
                    >
                      <span>
                        Next {Math.min(batchSize === 'all' ? remainingInVault : batchSize, remainingInVault)} Mistakes
                      </span>
                      <ChevronRight className="w-4 h-4 shrink-0" />
                    </button>
                  )}

                  <div className={`grid gap-2.5 pt-0.5 ${onNavigateTab ? 'grid-cols-2' : 'grid-cols-1'}`}>
                    {onNavigateTab && (
                      <button
                        type="button"
                        onClick={() => {
                          soundManager.playTap();
                          onClose();
                          onNavigateTab('mistakes');
                        }}
                        className="min-h-[44px] px-4 py-2.5 rounded-xl bg-white hover:bg-[#F1F5F9] border border-[#E2E8F0] text-[#0F172A] text-xs font-semibold flex items-center justify-center gap-1.5 transition-colors cursor-pointer"
                      >
                        <BookOpen className="w-4 h-4 shrink-0 text-[#475569]" />
                        <span>Open Vault</span>
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => {
                        soundManager.playTap();
                        onClose();
                      }}
                      className="min-h-[44px] px-4 py-2.5 rounded-xl bg-white hover:bg-[#F1F5F9] border border-[#E2E8F0] text-[#0F172A] text-xs font-semibold flex items-center justify-center gap-1.5 transition-colors cursor-pointer"
                    >
                      <span>Back to Arena</span>
                    </button>
                  </div>
                </div>
              </div>
            ) : currentQuestion ? (
              /* Active MCQ Question View */
              <AnimatePresence mode="wait">
                <motion.div
                  key={`${currentQuestion.savedWord.question.id}-${currentIndex}`}
                  initial={{ opacity: 0 }}
                  animate={{ opacity: 1 }}
                  exit={{ opacity: 0 }}
                  transition={{ duration: 0.14 }}
                  className="space-y-3.5"
                >
                  {/* Metadata Row */}
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-1.5 min-w-0 truncate">
                      <span className="font-semibold text-xs text-[#006A63] shrink-0">
                        {currentQuestion.card.categoryDisplay}
                      </span>
                      {currentQuestion.card.source && (
                        <>
                          <span className="text-[#64748B]" aria-hidden="true">·</span>
                          <span className="text-[11px] font-semibold text-[#475569] truncate">
                            {currentQuestion.card.source}
                          </span>
                        </>
                      )}
                    </div>
                    <span className="shrink-0 px-2.5 py-1 rounded-full bg-[#FEF2F2] text-[#BA1A1A] border border-[#E2E8F0] font-mono text-[11px] font-semibold tabular-nums">
                      Missed {currentQuestion.card.mistakeCount}×
                    </span>
                  </div>

                  {/* Prompt Card */}
                  <div className="bg-white border border-[#E2E8F0] rounded-2xl p-3.5 sm:p-5 space-y-1.5 sm:space-y-2.5">
                    <p className={`${getAdaptiveQuestionTextClass(currentQuestion.card.originalQuestion || currentQuestion.savedWord.question.question, 'compact')} font-medium text-[#0F172A]`}>
                      {currentQuestion.card.originalQuestion || currentQuestion.savedWord.question.question}
                    </p>
                    {currentQuestion.card.target &&
                      !(currentQuestion.card.originalQuestion || '')
                        .toLowerCase()
                        .includes(currentQuestion.card.target.toLowerCase()) && (
                        <div className={`pt-0.5 font-['Domine',serif] ${getAdaptiveQuestionTextClass(currentQuestion.card.target, 'compact')} font-bold text-[#006A63] tracking-wide break-words`}>
                          {currentQuestion.card.target}
                        </div>
                      )}
                  </div>

                  {/* 4 Clickable MCQ Options */}
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 sm:gap-2.5">
                    {currentQuestion.options.map((opt, idx) => {
                      const isPicked = selectedOptionIdx === idx;
                      const isRight = idx === currentQuestion.correctLetterIndex;

                      let cardStyle =
                        'bg-white hover:bg-[#F8FAFC] border-[#E2E8F0] hover:border-[#006A63]/50 text-[#0F172A] cursor-pointer active:scale-[0.99]';
                      let badgeStyle = 'bg-[#F1F5F9] text-[#475569] border-[#E2E8F0]';
                      let meaningStyle = 'text-[#475569]';

                      if (isAnswered) {
                        if (isRight) {
                          cardStyle = 'bg-[#E6F7F5] border-[#006A63] text-[#003733]';
                          badgeStyle = 'bg-[#006A63] text-white border-[#006A63]';
                          meaningStyle = 'text-[#003733]';
                        } else if (isPicked) {
                          cardStyle = 'bg-[#FEF2F2] border-[#BA1A1A] text-[#93000A]';
                          badgeStyle = 'bg-[#BA1A1A] text-white border-[#BA1A1A]';
                          meaningStyle = 'text-[#93000A]';
                        } else {
                          cardStyle = 'bg-[#F8FAFC] border-[#E2E8F0] text-[#475569]';
                          badgeStyle = 'bg-[#F1F5F9] text-[#475569] border-[#E2E8F0]';
                          meaningStyle = 'text-[#475569]';
                        }
                      }

                      return (
                        <button
                          key={`${opt.letter}-${idx}`}
                          type="button"
                          disabled={isAnswered}
                          onClick={() => handleSelectOption(idx)}
                          className={`min-h-[48px] sm:min-h-[58px] py-2.5 px-3 sm:p-3.5 rounded-2xl border text-left transition-all flex items-start gap-3 ${cardStyle}`}
                        >
                          <span
                            className={`w-9 h-9 rounded-lg border font-mono text-xs font-semibold flex items-center justify-center shrink-0 tabular-nums ${badgeStyle}`}
                          >
                            {isAnswered && isRight ? (
                              <Check className="w-4 h-4" />
                            ) : isAnswered && isPicked ? (
                              <X className="w-4 h-4" />
                            ) : (
                              opt.letter
                            )}
                          </span>

                          <div className="min-w-0 flex-1 space-y-0.5 pt-0.5">
                            <div className="flex items-start justify-between gap-2">
                              <span className="text-[15px] font-semibold leading-snug break-words">
                                {opt.text}
                              </span>
                              {isAnswered && isRight && (
                                <span className="text-[11px] font-semibold text-[#006A63] shrink-0 whitespace-nowrap pt-0.5">
                                  Correct
                                </span>
                              )}
                              {isAnswered && isPicked && !isRight && (
                                <span className="text-[11px] font-semibold text-[#BA1A1A] shrink-0 whitespace-nowrap pt-0.5">
                                  Your pick
                                </span>
                              )}
                            </div>

                            {isAnswered && opt.meaning && (
                              <p className={`text-[13px] leading-snug ${meaningStyle}`}>
                                {opt.meaning}
                              </p>
                            )}
                          </div>
                        </button>
                      );
                    })}
                  </div>

                  {/* Explanation & Mnemonic Card */}
                  {isAnswered && (
                    <motion.div
                      initial={{ opacity: 0, y: 6 }}
                      animate={{ opacity: 1, y: 0 }}
                      className="rounded-2xl border border-[#E2E8F0] bg-white p-4 sm:p-5 space-y-3"
                    >
                      <div className="flex items-center justify-between gap-2 flex-wrap">
                        <div className="flex items-center gap-2">
                          {isSelectedCorrect ? (
                            <>
                              <CheckCircle2 className="w-4.5 h-4.5 text-[#006A63] shrink-0" />
                              <span className="text-[14px] sm:text-[15px] font-semibold text-[#003733]">
                                Mistake Redeemed!
                              </span>
                            </>
                          ) : (
                            <>
                              <XCircle className="w-4.5 h-4.5 text-[#BA1A1A] shrink-0" />
                              <span className="text-[14px] sm:text-[15px] font-semibold text-[#0F172A]">
                                Still tricky — queued for retry at end of round
                              </span>
                            </>
                          )}
                        </div>

                        {isSelectedCorrect && onRemoveWord && (
                          <button
                            type="button"
                            disabled={clearedIds.has(currentQuestion.savedWord.question.id)}
                            onClick={() => handleMarkCleared(currentQuestion.savedWord.question.id)}
                            className={`px-2.5 py-1 rounded-lg text-[11px] font-semibold flex items-center gap-1 transition-colors whitespace-nowrap border ${
                              clearedIds.has(currentQuestion.savedWord.question.id)
                                ? 'bg-[#E6F7F5] border-[#006A63]/30 text-[#006A63] cursor-default'
                                : 'bg-[#F8FAFC] hover:bg-[#F1F5F9] border-[#E2E8F0] text-[#475569] hover:text-[#0F172A] cursor-pointer'
                            }`}
                          >
                            {clearedIds.has(currentQuestion.savedWord.question.id) ? (
                              <>
                                <Sparkles className="w-3 h-3" />
                                <span>Cleared from Mistakes</span>
                              </>
                            ) : (
                              <>
                                <Trash2 className="w-3 h-3" />
                                <span>Mark Mastered</span>
                              </>
                            )}
                          </button>
                        )}
                      </div>

                      {/* Bite-sized Meaning & Hindi */}
                      <div className="space-y-1 text-[13px] sm:text-sm">
                        <p className="leading-relaxed text-[#0F172A]">
                          <span className="font-semibold text-[#006A63]">{currentQuestion.card.answer}</span>
                          {currentQuestion.card.answerMeaning ? ` — ${currentQuestion.card.answerMeaning}` : ''}
                        </p>
                        {currentQuestion.card.targetMeaning && (
                          <p className="text-[13px] text-[#475569] leading-relaxed">
                            <span className="font-semibold text-[#0F172A]">{currentQuestion.card.target}:</span>{' '}
                            {currentQuestion.card.targetMeaning}
                          </p>
                        )}
                        {(currentQuestion.card.answerHindiMeaning || currentQuestion.card.targetHindiMeaning) && (
                          <p className="text-[13px] text-[#475569] font-medium">
                            {currentQuestion.card.answerHindiMeaning || currentQuestion.card.targetHindiMeaning}
                          </p>
                        )}
                      </div>

                      {/* Memory Hook */}
                      {currentQuestion.card.mnemonic && (
                        <div className="pt-2.5 border-t border-[#E2E8F0] flex items-start gap-2 text-[13px] text-[#475569]">
                          <Lightbulb className="w-4 h-4 text-[#B45309] shrink-0 mt-0.5" />
                          <p className="leading-relaxed">{currentQuestion.card.mnemonic}</p>
                        </div>
                      )}
                    </motion.div>
                  )}
                </motion.div>
              </AnimatePresence>
            ) : null}
          </div>

          {/* Sticky Bottom Action Bar during active MCQ */}
          {!isRoundComplete && totalInRound > 0 && currentQuestion && (
            <div className="px-4 sm:px-6 pt-3 pb-[calc(0.875rem+env(safe-area-inset-bottom,0px))] sm:py-3.5 border-t border-[#E2E8F0] bg-white flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2.5 shrink-0">
              <div className="text-xs text-[#475569] tabular-nums flex items-center justify-between sm:justify-start gap-2">
                <div className="flex items-center gap-2 font-mono font-semibold">
                  <span className="text-[#006A63]">{redeemedIds.length} redeemed</span>
                  <span className="text-[#CBD5E1]" aria-hidden="true">·</span>
                  <span className={stillTrickyItems.length > 0 ? 'text-[#BA1A1A]' : 'text-[#475569]'}>
                    {stillTrickyItems.length} tricky
                  </span>
                </div>
                {!isAnswered && (
                  <span className="text-[11px] text-[#64748B] sm:hidden">
                    Tap an option to answer
                  </span>
                )}
              </div>

              {isAnswered ? (
                <button
                  type="button"
                  onClick={handleAdvance}
                  className="w-full sm:w-auto min-h-[46px] px-6 py-2.5 rounded-xl bg-[#9B2F00] hover:bg-[#7A2400] active:scale-[0.99] text-white font-semibold text-sm inline-flex items-center justify-center gap-2 transition-all cursor-pointer whitespace-nowrap"
                >
                  <span>{currentIndex + 1 < totalInRound ? 'Next Question' : 'View Round Summary'}</span>
                  <ArrowRight className="w-4 h-4 shrink-0" />
                </button>
              ) : (
                <span className="text-xs text-[#64748B] hidden sm:inline">
                  Pick an option (or press A–D)
                </span>
              )}
            </div>
          )}
        </div>
      </div>
    );
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-stretch sm:items-center justify-center sm:p-4 bg-[#0A0B0E]/95 sm:backdrop-blur-md animate-fadeIn"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-labelledby="mistake-quiz-modal-title"
    >
      <div
        className="bg-[#0A0B0E] sm:border sm:border-[#272B36] rounded-none sm:rounded-3xl shadow-2xl max-w-2xl w-full h-[100dvh] sm:h-[min(88dvh,780px)] sm:max-h-[92dvh] flex flex-col overflow-hidden text-white"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Top Modal Header */}
        <header className="px-4 sm:px-6 pt-[calc(0.875rem+env(safe-area-inset-top,0px))] pb-3.5 sm:py-4 border-b border-[#272B36] flex items-center justify-between gap-3 bg-[#111318] shrink-0">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-10 h-10 rounded-xl bg-[#3A190A] border border-[#8A4423] flex items-center justify-center text-[#FB923C] shrink-0">
              <RotateCcw className="w-4.5 h-4.5" />
            </div>
            <div className="min-w-0">
              <h2
                id="mistake-quiz-modal-title"
                className="text-base font-semibold text-white tracking-tight truncate"
              >
                {isRetryRound ? 'Retry Still Tricky Mistakes' : 'Mistake Redemption Quiz'}
              </h2>
              <div className="flex items-center gap-1.5 text-xs text-[#9CA3AF] tabular-nums truncate">
                <span>{allMistakes.length} in vault</span>
                {!isRoundComplete && totalInRound > 0 && (
                  <>
                    <span aria-hidden="true">·</span>
                    <span className="text-white font-semibold">
                      Q{currentIndex + 1} of {totalInRound}
                    </span>
                  </>
                )}
                {comboStreak >= 2 && !isRoundComplete && (
                  <>
                    <span aria-hidden="true">·</span>
                    <span className="text-[#FB923C] font-semibold inline-flex items-center gap-0.5">
                      <Flame className="w-3 h-3" />
                      {comboStreak} streak
                    </span>
                  </>
                )}
              </div>
            </div>
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            {allMistakes.length > 0 && !isRoundComplete && (
              <button
                type="button"
                onClick={() => {
                  soundManager.playTap();
                  setShowFilters((prev) => !prev);
                }}
                className={`w-9 h-9 sm:w-auto sm:px-3 rounded-xl text-xs font-semibold flex items-center justify-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap border ${
                  showFilters
                    ? 'bg-[#3A190A] text-[#FB923C] border-[#8A4423]'
                    : 'bg-[#181B22] text-[#D1D5DB] hover:text-white border-[#272B36] hover:bg-[#222630]'
                }`}
                aria-expanded={showFilters}
                aria-label="Filter mistakes by category or round size"
                title="Filter mistakes by category or round size"
              >
                <SlidersHorizontal className="w-4 h-4 shrink-0" />
                <span className="hidden sm:inline">Filter</span>
              </button>
            )}

            <button
              type="button"
              onClick={() => {
                soundManager.playTap();
                onClose();
              }}
              className="w-9 h-9 rounded-xl bg-[#181B22] border border-[#272B36] flex items-center justify-center text-[#D1D5DB] hover:text-white hover:bg-[#222630] transition-colors cursor-pointer"
              aria-label="Close Mistake Redemption Quiz"
            >
              <X className="w-4.5 h-4.5" />
            </button>
          </div>
        </header>

        {/* Collapsible Filter & Round Size Bar */}
        {showFilters && allMistakes.length > 0 && !isRoundComplete && (
          <div className="px-4 sm:px-6 py-3 border-b border-[#272B36] bg-[#111318] space-y-2.5 shrink-0">
            {availableCategories.length > 1 && (
              <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar">
                <button
                  type="button"
                  onClick={() => handleApplyCategoryFilter('all')}
                  className={`px-3 py-1.5 rounded-full text-xs font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer border ${
                    categoryFilter === 'all'
                      ? 'bg-[#C2410C] text-white border-[#C2410C]'
                      : 'bg-[#181B22] text-[#D1D5DB] border-[#272B36] hover:bg-[#222630] hover:text-white'
                  }`}
                >
                  All ({allMistakes.length})
                </button>
                {availableCategories.map((cat) => (
                  <button
                    type="button"
                    key={cat}
                    onClick={() => handleApplyCategoryFilter(cat)}
                    className={`px-3 py-1.5 rounded-full text-xs font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer tabular-nums border ${
                      categoryFilter === cat
                        ? 'bg-[#C2410C] text-white border-[#C2410C]'
                        : 'bg-[#181B22] text-[#D1D5DB] border-[#272B36] hover:bg-[#222630] hover:text-white'
                    }`}
                  >
                    {CATEGORY_LABELS[cat]} ({categoryCounts[cat]})
                  </button>
                ))}
              </div>
            )}

            <div className="flex items-center justify-between gap-2 text-xs">
              <span className="text-[#9CA3AF] font-semibold">Round length</span>
              <div className="flex items-center gap-1 p-0.5 bg-[#0A0B0E] rounded-lg border border-[#272B36]">
                {([10, 20, 'all'] as BatchSizeOption[]).map((opt) => (
                  <button
                    type="button"
                    key={String(opt)}
                    onClick={() => handleApplyBatchSize(opt)}
                    className={`px-2.5 py-1 rounded-md text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap tabular-nums ${
                      batchSize === opt
                        ? 'bg-[#C2410C] text-white'
                        : 'text-[#9CA3AF] hover:text-white'
                    }`}
                  >
                    {opt === 'all' ? `All (${filteredMistakes.length})` : `${opt} Qs`}
                  </button>
                ))}
              </div>
            </div>
          </div>
        )}

        {/* Warm Terracotta Progress Track */}
        {totalInRound > 0 && (
          <div className="w-full h-1 bg-[#181B22] shrink-0">
            <div
              className="h-full bg-[#FB923C] transition-all duration-300"
              style={{ width: `${isRoundComplete ? 100 : Math.max(progressPct, 4)}%` }}
            />
          </div>
        )}

        {/* Main Scrollable Body */}
        <div
          ref={bodyScrollRef}
          className="flex-1 overflow-y-auto overscroll-contain p-4 sm:p-6 space-y-4"
        >
          {allMistakes.length === 0 ? (
            /* Empty Vault State */
            <div className="py-10 px-4 text-center space-y-5 max-w-md mx-auto">
              <div className="w-16 h-16 rounded-2xl bg-[#3A190A] border border-[#8A4423] text-[#FB923C] mx-auto flex items-center justify-center">
                <CheckCircle2 className="w-8 h-8" />
              </div>
              <div className="space-y-1.5">
                <h3 className="font-daybreak-serif text-xl font-bold text-white">
                  Your Mistake Vault is Clear
                </h3>
                <p className="text-sm text-[#9CA3AF] leading-relaxed">
                  Every wrong answer from 1v1 Duels, Daily Challenge, and PYQ Practice lands here automatically so you can turn weak words into strengths.
                </p>
              </div>
              <div className="flex flex-col sm:flex-row items-stretch sm:items-center justify-center gap-2.5 pt-1">
                {onNavigateTab && (
                  <button
                    type="button"
                    onClick={() => {
                      soundManager.playTap();
                      onClose();
                      onNavigateTab('practice');
                    }}
                    className="flex-1 min-h-[46px] px-4 py-2.5 rounded-xl bg-[#C2410C] hover:bg-[#9A3412] text-white font-semibold text-sm flex items-center justify-center gap-2 transition-colors cursor-pointer whitespace-nowrap"
                  >
                    <Target className="w-4 h-4 shrink-0" />
                    <span>Start PYQ Practice</span>
                  </button>
                )}
                {onStartMatchmaking && (
                  <button
                    type="button"
                    onClick={() => {
                      soundManager.playTap();
                      onClose();
                      onStartMatchmaking('1v1_ranked');
                    }}
                    className="flex-1 min-h-[46px] px-4 py-2.5 rounded-xl bg-[#181B22] hover:bg-[#222630] text-white font-semibold text-sm flex items-center justify-center gap-2 transition-colors cursor-pointer whitespace-nowrap border border-[#272B36]"
                  >
                    <Swords className="w-4 h-4 shrink-0 text-[#FB923C]" />
                    <span>Play 1v1 Duel</span>
                  </button>
                )}
              </div>
            </div>
          ) : isRoundComplete ? (
            /* Round Summary Card */
            <div className="py-2 sm:py-4 max-w-md mx-auto">
              <section className="w-full bg-[#111318] border border-[#272B36] rounded-2xl p-6 flex flex-col items-center text-center gap-5">
                {/* Circular Progress Ring */}
                <div className="relative w-32 h-32 flex items-center justify-center">
                  <svg
                    viewBox="0 0 120 120"
                    className="w-full h-full -rotate-90"
                    role="img"
                    aria-label={`${redemptionRate}% redeemed progress ring`}
                  >
                    <circle
                      cx="60"
                      cy="60"
                      r="50"
                      fill="none"
                      stroke="#181B22"
                      strokeWidth="10"
                    />
                    <circle
                      cx="60"
                      cy="60"
                      r="50"
                      fill="none"
                      stroke="#FB923C"
                      strokeWidth="10"
                      strokeLinecap="round"
                      strokeDasharray={dayRingCircumference}
                      strokeDashoffset={dayRingOffset}
                      className="transition-all duration-700 ease-out"
                    />
                  </svg>
                  <div className="absolute inset-0 flex flex-col items-center justify-center">
                    <span className="font-daybreak-serif text-2xl font-bold text-white tabular-nums leading-none">
                      {redemptionRate}%
                    </span>
                    <span className="text-xs font-semibold text-[#9CA3AF] mt-1">
                      Redeemed
                    </span>
                  </div>
                </div>

                {/* Heading & Subtitle */}
                <div className="space-y-1.5">
                  <h3 className="font-daybreak-serif text-2xl font-bold text-white text-balance">
                    {redemptionRate === 100
                      ? 'Flawless Redemption!'
                      : redemptionRate >= 70
                      ? 'Strong Mistake Recovery'
                      : 'Keep Drilling Weak Words'}
                  </h3>
                  <p className="text-sm text-[#D1D5DB] leading-relaxed text-pretty max-w-xs mx-auto">
                    {stillTrickyItems.length > 0
                      ? `You redeemed ${redeemedIds.length} of ${totalInRound} mistakes. Retry the ${stillTrickyItems.length} tricky one${stillTrickyItems.length > 1 ? 's' : ''} right now to lock them in.`
                      : `You nailed all ${totalInRound} mistakes in this round. Spaced repetition schedule updated.`}
                  </p>
                </div>

                {/* 3-Column Stats */}
                <div className="w-full grid grid-cols-3 gap-2.5">
                  <div className="bg-[#181B22] border border-[#272B36] rounded-xl p-3 flex flex-col items-center justify-center gap-1 min-w-0">
                    <span className="font-daybreak-serif text-lg font-semibold text-[#FB923C] tabular-nums leading-tight">
                      {redeemedIds.length}
                    </span>
                    <span className="text-xs font-semibold text-[#9CA3AF]">
                      Redeemed
                    </span>
                  </div>
                  <div className="bg-[#181B22] border border-[#272B36] rounded-xl p-3 flex flex-col items-center justify-center gap-1 min-w-0">
                    <span className="font-daybreak-serif text-lg font-semibold text-white tabular-nums leading-tight">
                      {stillTrickyItems.length}
                    </span>
                    <span className="text-xs font-semibold text-[#9CA3AF]">
                      Still Tricky
                    </span>
                  </div>
                  <div className="bg-[#181B22] border border-[#272B36] rounded-xl p-3 flex flex-col items-center justify-center gap-1 min-w-0">
                    <span className="font-daybreak-serif text-lg font-semibold text-white tabular-nums leading-tight">
                      {bestStreak}
                    </span>
                    <span className="text-xs font-semibold text-[#9CA3AF]">
                      Best Streak
                    </span>
                  </div>
                </div>

                {/* Mastery LP Pill */}
                {roundLpAwarded > 0 && (
                  <div className="inline-flex items-center gap-2 px-4 py-2 rounded-full bg-[#3A190A] border border-[#8A4423] text-[#FB923C] text-xs font-semibold tabular-nums">
                    <Trophy className="w-4 h-4 shrink-0" />
                    <span>+{roundLpAwarded} Mastery LP added to your rank</span>
                  </div>
                )}

                {/* Action Stack */}
                <div className="w-full flex flex-col gap-2.5 pt-1">
                  {stillTrickyItems.length > 0 && (
                    <button
                      type="button"
                      onClick={() => {
                        soundManager.playTap();
                        startRoundFromPool(stillTrickyItems, 0, 'all', true);
                      }}
                      className="w-full min-h-[48px] px-4 py-3 rounded-xl bg-[#C2410C] hover:bg-[#9A3412] active:scale-[0.99] text-white font-semibold text-sm flex items-center justify-center gap-2 transition-colors cursor-pointer tabular-nums"
                    >
                      <RotateCcw className="w-4 h-4 shrink-0" />
                      <span>
                        Retry {stillTrickyItems.length} Still Tricky{' '}
                        {stillTrickyItems.length === 1 ? 'Mistake' : 'Mistakes'}
                      </span>
                    </button>
                  )}

                  {remainingInVault > 0 && (
                    <button
                      type="button"
                      onClick={() => {
                        soundManager.playTap();
                        const nextSize = batchSize === 'all' ? 10 : batchSize;
                        startRoundFromPool(filteredMistakes, batchOffset + totalInRound, nextSize, false);
                      }}
                      className={`w-full min-h-[46px] px-4 py-3 rounded-xl font-semibold text-sm flex items-center justify-center gap-2 transition-colors active:scale-[0.99] cursor-pointer tabular-nums ${
                        stillTrickyItems.length > 0
                          ? 'bg-[#181B22] hover:bg-[#222630] text-white border border-[#272B36]'
                          : 'bg-[#C2410C] hover:bg-[#9A3412] text-white'
                      }`}
                    >
                      <span>
                        Next {Math.min(batchSize === 'all' ? remainingInVault : batchSize, remainingInVault)} Mistakes
                      </span>
                      <ChevronRight className="w-4 h-4 shrink-0" />
                    </button>
                  )}

                  <div className={`grid gap-2.5 ${onNavigateTab ? 'grid-cols-2' : 'grid-cols-1'}`}>
                    {onNavigateTab && (
                      <button
                        type="button"
                        onClick={() => {
                          soundManager.playTap();
                          onClose();
                          onNavigateTab('mistakes');
                        }}
                        className="min-h-[44px] px-3 py-2.5 rounded-xl bg-[#181B22] hover:bg-[#222630] border border-[#272B36] text-[#D1D5DB] hover:text-white text-xs font-semibold flex items-center justify-center gap-1.5 transition-colors cursor-pointer"
                      >
                        <BookOpen className="w-4 h-4 shrink-0 text-[#FB923C]" />
                        <span>Open Vault</span>
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => {
                        soundManager.playTap();
                        onClose();
                      }}
                      className="min-h-[44px] px-3 py-2.5 rounded-xl bg-[#181B22] hover:bg-[#222630] border border-[#272B36] text-[#D1D5DB] hover:text-white text-xs font-semibold flex items-center justify-center transition-colors cursor-pointer"
                    >
                      <span>Back to Arena</span>
                    </button>
                  </div>
                </div>
              </section>
            </div>
          ) : currentQuestion ? (
            /* Active MCQ Question View */
            <AnimatePresence mode="wait">
              <motion.div
                key={`${currentQuestion.savedWord.question.id}-${currentIndex}`}
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                exit={{ opacity: 0 }}
                transition={{ duration: 0.14 }}
                className="space-y-3.5"
              >
                {/* Metadata Row */}
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-1.5 min-w-0 truncate">
                    <span className="font-semibold text-xs text-[#FB923C] shrink-0">
                      {currentQuestion.card.categoryDisplay}
                    </span>
                    {currentQuestion.card.source && (
                      <>
                        <span className="text-[#9CA3AF]" aria-hidden="true">·</span>
                        <span className="text-xs font-medium text-[#9CA3AF] truncate">
                          {currentQuestion.card.source}
                        </span>
                      </>
                    )}
                  </div>
                  <span className="shrink-0 px-2.5 py-0.5 rounded-full bg-[#331517] text-[#F87171] border border-[#DC2626]/60 font-daybreak-mono text-[11px] font-semibold tabular-nums">
                    Missed {currentQuestion.card.mistakeCount}×
                  </span>
                </div>

                {/* Question Prompt Card */}
                <div className="bg-[#111318] border border-[#272B36] rounded-xl p-3.5 sm:p-5 space-y-1.5 sm:space-y-2.5">
                  <p className={`${getAdaptiveQuestionTextClass(currentQuestion.card.originalQuestion || currentQuestion.savedWord.question.question, 'compact')} font-medium text-[#D1D5DB]`}>
                    {currentQuestion.card.originalQuestion || currentQuestion.savedWord.question.question}
                  </p>
                  {currentQuestion.card.target &&
                    !(currentQuestion.card.originalQuestion || '')
                      .toLowerCase()
                      .includes(currentQuestion.card.target.toLowerCase()) && (
                      <div className={`pt-0.5 font-daybreak-serif ${getAdaptiveQuestionTextClass(currentQuestion.card.target, 'compact')} font-bold text-[#FB923C] tracking-wide break-words`}>
                        {currentQuestion.card.target}
                      </div>
                    )}
                </div>

                {/* 4 Clickable MCQ Options */}
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 sm:gap-3">
                  {currentQuestion.options.map((opt, idx) => {
                    const isPicked = selectedOptionIdx === idx;
                    const isRight = idx === currentQuestion.correctLetterIndex;

                    let cardStyle =
                      'bg-[#111318] hover:bg-[#181B22] border-[#272B36] hover:border-[#8A4423] text-white cursor-pointer active:scale-[0.99]';
                    let badgeStyle = 'bg-[#181B22] text-[#9CA3AF] border-[#272B36]';
                    let titleStyle = 'text-white';
                    let meaningStyle = 'text-[#9CA3AF]';

                    if (isAnswered) {
                      if (isRight) {
                        cardStyle = 'bg-[#0D2C28] border-[#14B8A6] text-white';
                        badgeStyle = 'bg-[#0F766E] text-white border-[#14B8A6]/40';
                        titleStyle = 'text-white';
                        meaningStyle = 'text-[#D1D5DB]';
                      } else if (isPicked) {
                        cardStyle = 'bg-[#331517] border-[#DC2626] text-white';
                        badgeStyle = 'bg-[#DC2626] text-white border-[#F87171]/40';
                        titleStyle = 'text-white';
                        meaningStyle = 'text-[#D1D5DB]';
                      } else {
                        cardStyle = 'bg-[#111318] border-[#272B36] text-[#D1D5DB]';
                        badgeStyle = 'bg-[#181B22] text-[#9CA3AF] border-[#272B36]';
                        titleStyle = 'text-[#D1D5DB]';
                        meaningStyle = 'text-[#9CA3AF]';
                      }
                    }

                    return (
                      <button
                        key={`${opt.letter}-${idx}`}
                        type="button"
                        disabled={isAnswered}
                        onClick={() => handleSelectOption(idx)}
                        className={`min-h-[48px] sm:min-h-[58px] py-2.5 px-3 sm:p-3.5 rounded-xl border text-left transition-all flex items-start gap-3 ${cardStyle}`}
                      >
                        <span
                          className={`w-9 h-9 rounded-lg border font-daybreak-mono text-[13px] font-semibold flex items-center justify-center shrink-0 tabular-nums ${badgeStyle}`}
                        >
                          {isAnswered && isRight ? (
                            <Check className="w-4 h-4" />
                          ) : isAnswered && isPicked ? (
                            <X className="w-4 h-4" />
                          ) : (
                            opt.letter
                          )}
                        </span>

                        <div className="min-w-0 flex-1 space-y-1 pt-0.5">
                          <div className="flex items-start justify-between gap-2">
                            <span className={`text-base font-semibold leading-snug break-words ${titleStyle}`}>
                              {opt.text}
                            </span>
                            {isAnswered && isRight && (
                              <span className="text-xs font-semibold text-[#2DD4BF] shrink-0 whitespace-nowrap pt-0.5">
                                Correct
                              </span>
                            )}
                            {isAnswered && isPicked && !isRight && (
                              <span className="text-xs font-semibold text-[#F87171] shrink-0 whitespace-nowrap pt-0.5">
                                Your pick
                              </span>
                            )}
                          </div>

                          {isAnswered && opt.meaning && (
                            <p className={`text-sm leading-snug ${meaningStyle}`}>
                              {opt.meaning}
                            </p>
                          )}
                        </div>
                      </button>
                    );
                  })}
                </div>

                {/* Explanation & Memory Hook Card */}
                {isAnswered && (
                  <motion.div
                    initial={{ opacity: 0, y: 6 }}
                    animate={{ opacity: 1, y: 0 }}
                    className="rounded-xl border border-[#272B36] bg-[#111318] p-4 sm:p-5 space-y-3"
                  >
                    <div className="flex items-center justify-between gap-2 flex-wrap">
                      <div className="flex items-center gap-2">
                        {isSelectedCorrect ? (
                          <>
                            <CheckCircle2 className="w-4.5 h-4.5 text-[#2DD4BF] shrink-0" />
                            <span className="text-sm font-semibold text-[#2DD4BF]">
                              Mistake Redeemed!
                            </span>
                          </>
                        ) : (
                          <>
                            <XCircle className="w-4.5 h-4.5 text-[#F87171] shrink-0" />
                            <span className="text-sm font-semibold text-white">
                              Still tricky — queued for retry at end of round
                            </span>
                          </>
                        )}
                      </div>

                      {isSelectedCorrect && onRemoveWord && (
                        <button
                          type="button"
                          disabled={clearedIds.has(currentQuestion.savedWord.question.id)}
                          onClick={() => handleMarkCleared(currentQuestion.savedWord.question.id)}
                          className={`px-2.5 py-1 rounded-lg text-[11px] font-semibold flex items-center gap-1 transition-colors whitespace-nowrap border ${
                            clearedIds.has(currentQuestion.savedWord.question.id)
                              ? 'bg-[#0D2C28] border-[#14B8A6]/40 text-[#2DD4BF] cursor-default'
                              : 'bg-[#181B22] hover:bg-[#222630] border-[#272B36] text-[#D1D5DB] hover:text-white cursor-pointer'
                          }`}
                        >
                          {clearedIds.has(currentQuestion.savedWord.question.id) ? (
                            <>
                              <Sparkles className="w-3 h-3" />
                              <span>Cleared from Mistakes</span>
                            </>
                          ) : (
                            <>
                              <Trash2 className="w-3 h-3" />
                              <span>Mark Mastered</span>
                            </>
                          )}
                        </button>
                      )}
                    </div>

                    {/* Bite-sized Meaning & Hindi */}
                    <div className="space-y-1.5 text-sm">
                      <p className="leading-relaxed text-[#D1D5DB]">
                        <span className="font-semibold text-[#FB923C]">{currentQuestion.card.answer}</span>
                        {currentQuestion.card.answerMeaning ? ` — ${currentQuestion.card.answerMeaning}` : ''}
                      </p>
                      {currentQuestion.card.targetMeaning && (
                        <p className="text-sm text-[#D1D5DB] leading-relaxed">
                          <span className="font-semibold text-white uppercase">{currentQuestion.card.target}:</span>{' '}
                          {currentQuestion.card.targetMeaning}
                        </p>
                      )}
                      {(currentQuestion.card.answerHindiMeaning || currentQuestion.card.targetHindiMeaning) && (
                        <p className="text-sm text-[#FB923C] font-semibold">
                          {currentQuestion.card.answerHindiMeaning || currentQuestion.card.targetHindiMeaning}
                        </p>
                      )}
                    </div>

                    {/* Memory Hook */}
                    {currentQuestion.card.mnemonic && (
                      <div className="pt-3 border-t border-[#272B36] flex items-start gap-2 text-sm text-[#D1D5DB]">
                        <Lightbulb className="w-4 h-4 text-[#FB923C] shrink-0 mt-0.5" />
                        <p className="leading-relaxed">{currentQuestion.card.mnemonic}</p>
                      </div>
                    )}
                  </motion.div>
                )}
              </motion.div>
            </AnimatePresence>
          ) : null}
        </div>

        {/* Sticky Bottom Action Bar during active MCQ */}
        {!isRoundComplete && totalInRound > 0 && currentQuestion && (
          <div className="px-4 sm:px-6 pt-3 pb-[calc(0.875rem+env(safe-area-inset-bottom,0px))] sm:py-3.5 border-t border-[#272B36] bg-[#111318] flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2.5 shrink-0">
            <div className="text-xs text-[#9CA3AF] tabular-nums flex items-center justify-between sm:justify-start gap-2">
              <div className="flex items-center gap-2 font-daybreak-mono font-semibold">
                <span className="text-[#2DD4BF]">{redeemedIds.length} redeemed</span>
                <span className="text-[#3E4454]" aria-hidden="true">·</span>
                <span className={stillTrickyItems.length > 0 ? 'text-[#F87171]' : 'text-[#9CA3AF]'}>
                  {stillTrickyItems.length} tricky
                </span>
              </div>
              {!isAnswered && (
                <span className="text-[11px] text-[#9CA3AF] sm:hidden">
                  Tap an option to answer
                </span>
              )}
            </div>

            {isAnswered ? (
              <button
                type="button"
                onClick={handleAdvance}
                className="w-full sm:w-auto min-h-[46px] px-6 py-2.5 rounded-xl bg-[#C2410C] hover:bg-[#9A3412] active:scale-[0.99] text-white font-semibold text-sm inline-flex items-center justify-center gap-2 transition-colors cursor-pointer whitespace-nowrap tabular-nums"
              >
                <span>
                  {currentIndex + 1 < totalInRound
                    ? `Next Word (${currentIndex + 2} / ${totalInRound})`
                    : 'View Round Summary'}
                </span>
                <ArrowRight className="w-4 h-4 shrink-0" />
              </button>
            ) : (
              <span className="text-xs text-[#9CA3AF] hidden sm:inline">
                Pick an option (or press A–D)
              </span>
            )}
          </div>
        )}
      </div>
    </div>
  );
};
