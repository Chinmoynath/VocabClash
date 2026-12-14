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
} from 'lucide-react';
import { SavedWord, Question, QuestionCategory } from '../types';
import { isItemMistake } from '../utils/vaultManager';
import { resolveRevisionCard, NormalizedMistakeVaultItem, RevisionPyqOption } from '../utils/mistakeVaultCardResolver';
import { questionReviewScheduler } from '../services/questionReviewScheduler';
import { questionBankEngine } from '../services/questionBankEngine';
import { recordAttemptEvent } from '../services/attemptTrackingService';
import { trackDueRevisionStart, trackDueRevisionComplete } from '../services/analyticsService';
import { triggerGlobalQuestionSolved } from '../utils/streakManager';
import { soundManager } from '../utils/audio';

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
  const ringCircumference = 2 * Math.PI * 42;
  const ringOffset = ringCircumference * (1 - redemptionRate / 100);

  return (
    <div
      className="fixed inset-0 z-50 flex items-stretch sm:items-center justify-center sm:p-4 bg-[#070a10] sm:bg-black/85 sm:backdrop-blur-md animate-fadeIn"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-labelledby="mistake-quiz-modal-title"
    >
      <div
        className="bg-[#070a10] sm:border sm:border-zinc-800/90 rounded-none sm:rounded-3xl shadow-2xl max-w-2xl w-full h-[100dvh] sm:h-[min(86dvh,760px)] sm:max-h-[90dvh] flex flex-col overflow-hidden text-white"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Top Modal Header */}
        <div className="px-4 sm:px-6 pt-[calc(0.875rem+env(safe-area-inset-top,0px))] pb-3.5 sm:py-4 border-b border-zinc-800/80 flex items-center justify-between gap-3 bg-[#090d14] shrink-0">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-9 h-9 rounded-xl bg-cyan-400/10 border border-cyan-400/25 flex items-center justify-center text-cyan-300 shrink-0">
              <RotateCcw className="w-4.5 h-4.5" />
            </div>
            <div className="min-w-0">
              <h2
                id="mistake-quiz-modal-title"
                className="text-sm sm:text-base font-bold text-white tracking-tight truncate"
              >
                {isRetryRound ? 'Retry Still Tricky Mistakes' : 'Mistake Redemption Quiz'}
              </h2>
              <div className="flex items-center gap-1.5 text-[11px] text-zinc-400 tabular-nums truncate">
                <span>{allMistakes.length} in vault</span>
                {!isRoundComplete && totalInRound > 0 && (
                  <>
                    <span aria-hidden="true">·</span>
                    <span className="text-zinc-200 font-medium">
                      Q{currentIndex + 1} of {totalInRound}
                    </span>
                  </>
                )}
                {comboStreak >= 2 && !isRoundComplete && (
                  <>
                    <span aria-hidden="true">·</span>
                    <span className="text-cyan-300 font-semibold inline-flex items-center gap-0.5">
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
                className={`min-h-[40px] px-2.5 py-1.5 rounded-xl text-xs font-semibold flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap border ${
                  showFilters
                    ? 'bg-cyan-400/15 text-cyan-300 border-cyan-400/40'
                    : 'bg-zinc-900/90 text-zinc-300 hover:text-white border-zinc-800 hover:border-zinc-700'
                }`}
                aria-expanded={showFilters}
                title="Filter mistakes by category or round size"
              >
                <SlidersHorizontal className="w-3.5 h-3.5 shrink-0" />
                <span className="hidden sm:inline">Filter</span>
              </button>
            )}

            <button
              type="button"
              onClick={() => {
                soundManager.playTap();
                onClose();
              }}
              className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-xl text-zinc-400 hover:text-white hover:bg-zinc-900 transition-colors cursor-pointer"
              aria-label="Close Mistake Redemption Quiz"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        {/* Collapsible Filter & Round Size Bar */}
        {showFilters && allMistakes.length > 0 && !isRoundComplete && (
          <div className="px-4 sm:px-6 py-3 border-b border-zinc-800/80 bg-black/60 space-y-2.5 shrink-0">
            {availableCategories.length > 1 && (
              <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar">
                <button
                  type="button"
                  onClick={() => handleApplyCategoryFilter('all')}
                  className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                    categoryFilter === 'all'
                      ? 'bg-cyan-400 text-zinc-950'
                      : 'bg-zinc-900 text-zinc-300 hover:bg-zinc-800 hover:text-white'
                  }`}
                >
                  All ({allMistakes.length})
                </button>
                {availableCategories.map((cat) => (
                  <button
                    type="button"
                    key={cat}
                    onClick={() => handleApplyCategoryFilter(cat)}
                    className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer tabular-nums ${
                      categoryFilter === cat
                        ? 'bg-cyan-400 text-zinc-950'
                        : 'bg-zinc-900 text-zinc-300 hover:bg-zinc-800 hover:text-white'
                    }`}
                  >
                    {CATEGORY_LABELS[cat]} ({categoryCounts[cat]})
                  </button>
                ))}
              </div>
            )}

            <div className="flex items-center justify-between gap-2 text-xs">
              <span className="text-zinc-400 font-medium">Round length</span>
              <div className="flex items-center gap-1 p-0.5 bg-zinc-900 rounded-lg border border-zinc-800">
                {([10, 20, 'all'] as BatchSizeOption[]).map((opt) => (
                  <button
                    type="button"
                    key={String(opt)}
                    onClick={() => handleApplyBatchSize(opt)}
                    className={`px-2.5 py-1 rounded-md text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap tabular-nums ${
                      batchSize === opt
                        ? 'bg-white text-zinc-950'
                        : 'text-zinc-400 hover:text-white'
                    }`}
                  >
                    {opt === 'all' ? `All (${filteredMistakes.length})` : `${opt} Qs`}
                  </button>
                ))}
              </div>
            </div>
          </div>
        )}

        {/* Clean Single-Color Cyan Progress Track */}
        {!isRoundComplete && totalInRound > 0 && (
          <div className="w-full h-1 bg-zinc-900 shrink-0">
            <div
              className="h-full bg-cyan-400 transition-all duration-300"
              style={{ width: `${progressPct}%` }}
            />
          </div>
        )}

        {/* Main Scrollable Body */}
        <div
          ref={bodyScrollRef}
          className="flex-1 overflow-y-auto overscroll-contain p-4 sm:p-6 space-y-4"
        >
          {allMistakes.length === 0 ? (
            /* Empty Vault State — Encouraging & Actionable */
            <div className="py-10 px-4 text-center space-y-5 max-w-md mx-auto">
              <div className="w-16 h-16 rounded-2xl bg-cyan-400/10 border border-cyan-400/25 text-cyan-300 mx-auto flex items-center justify-center">
                <CheckCircle2 className="w-8 h-8" />
              </div>
              <div className="space-y-1.5">
                <h3 className="text-lg sm:text-xl font-bold text-white">
                  Your Mistake Vault is Clear
                </h3>
                <p className="text-sm text-zinc-400 leading-relaxed">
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
                    className="flex-1 min-h-[44px] px-4 py-2.5 rounded-xl bg-cyan-400 hover:bg-cyan-300 text-zinc-950 font-bold text-sm flex items-center justify-center gap-2 transition-colors cursor-pointer whitespace-nowrap"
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
                    className="flex-1 min-h-[44px] px-4 py-2.5 rounded-xl bg-zinc-900 hover:bg-zinc-800 text-white font-semibold text-sm flex items-center justify-center gap-2 transition-colors cursor-pointer whitespace-nowrap border border-zinc-800"
                  >
                    <Swords className="w-4 h-4 shrink-0 text-cyan-300" />
                    <span>Play 1v1 Duel</span>
                  </button>
                )}
              </div>
            </div>
          ) : isRoundComplete ? (
            /* Round Summary & Retry Loop */
            <div className="py-4 sm:py-6 space-y-6 max-w-md mx-auto text-center">
              {/* Circular SVG Redemption Ring (Monochrome Track + Cyan Stroke) */}
              <div className="relative w-28 h-28 mx-auto flex items-center justify-center">
                <svg viewBox="0 0 100 100" className="w-full h-full -rotate-90">
                  <circle
                    cx="50"
                    cy="50"
                    r="42"
                    fill="none"
                    stroke="#18181b"
                    strokeWidth="8"
                  />
                  <circle
                    cx="50"
                    cy="50"
                    r="42"
                    fill="none"
                    stroke="#22d3ee"
                    strokeWidth="8"
                    strokeLinecap="round"
                    strokeDasharray={ringCircumference}
                    strokeDashoffset={ringOffset}
                    className="transition-all duration-700 ease-out"
                  />
                </svg>
                <div className="absolute inset-0 flex flex-col items-center justify-center">
                  <span className="text-2xl font-extrabold text-white tabular-nums leading-none">
                    {redemptionRate}%
                  </span>
                  <span className="text-[11px] font-medium text-zinc-400 mt-1">
                    Redeemed
                  </span>
                </div>
              </div>

              <div className="space-y-1.5">
                <h3 className="text-xl font-bold text-white">
                  {redemptionRate === 100
                    ? 'Flawless Redemption!'
                    : redemptionRate >= 70
                    ? 'Strong Mistake Recovery'
                    : 'Keep Drilling Weak Words'}
                </h3>
                <p className="text-sm text-zinc-400">
                  {stillTrickyItems.length > 0
                    ? `You redeemed ${redeemedIds.length} of ${totalInRound} mistakes. Retry the ${stillTrickyItems.length} tricky one${stillTrickyItems.length > 1 ? 's' : ''} right now to lock them in.`
                    : `You nailed all ${totalInRound} mistakes in this round. Spaced repetition schedule updated.`}
                </p>
              </div>

              {/* Clean Black & White Metric Strip */}
              <div className="grid grid-cols-3 gap-2.5">
                <div className="bg-zinc-950 border border-zinc-800 rounded-2xl p-3">
                  <div className="text-xl font-extrabold text-cyan-300 tabular-nums">
                    {redeemedIds.length}
                  </div>
                  <div className="text-[11px] text-zinc-400 font-medium mt-0.5">
                    Redeemed
                  </div>
                </div>
                <div className="bg-zinc-950 border border-zinc-800 rounded-2xl p-3">
                  <div className="text-xl font-extrabold text-white tabular-nums">
                    {stillTrickyItems.length}
                  </div>
                  <div className="text-[11px] text-zinc-400 font-medium mt-0.5">
                    Still Tricky
                  </div>
                </div>
                <div className="bg-zinc-950 border border-zinc-800 rounded-2xl p-3">
                  <div className="text-xl font-extrabold text-white tabular-nums">
                    {bestStreak}
                  </div>
                  <div className="text-[11px] text-zinc-400 font-medium mt-0.5">
                    Best Streak
                  </div>
                </div>
              </div>

              {roundLpAwarded > 0 && (
                <div className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-cyan-400/10 border border-cyan-400/25 text-cyan-300 text-xs font-bold tabular-nums">
                  <Trophy className="w-4 h-4 shrink-0" />
                  <span>+{roundLpAwarded} Mastery LP added to your rank</span>
                </div>
              )}

              {/* Primary Next Actions */}
              <div className="space-y-2.5 pt-1">
                {stillTrickyItems.length > 0 && (
                  <button
                    type="button"
                    onClick={() => {
                      soundManager.playTap();
                      startRoundFromPool(stillTrickyItems, 0, 'all', true);
                    }}
                    className="w-full min-h-[46px] px-5 py-3 rounded-xl bg-cyan-400 hover:bg-cyan-300 text-zinc-950 font-bold text-sm flex items-center justify-center gap-2 transition-all active:scale-[0.99] cursor-pointer"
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
                    className={`w-full min-h-[46px] px-5 py-3 rounded-xl font-bold text-sm flex items-center justify-center gap-2 transition-all active:scale-[0.99] cursor-pointer ${
                      stillTrickyItems.length > 0
                        ? 'bg-zinc-900 hover:bg-zinc-800 text-white border border-zinc-800'
                        : 'bg-cyan-400 hover:bg-cyan-300 text-zinc-950'
                    }`}
                  >
                    <span>
                      Next {Math.min(batchSize === 'all' ? remainingInVault : batchSize, remainingInVault)} Mistakes
                    </span>
                    <ChevronRight className="w-4 h-4 shrink-0" />
                  </button>
                )}

                <div className="flex items-center gap-2.5">
                  {onNavigateTab && (
                    <button
                      type="button"
                      onClick={() => {
                        soundManager.playTap();
                        onClose();
                        onNavigateTab('mistakes');
                      }}
                      className="flex-1 min-h-[42px] px-4 py-2.5 rounded-xl bg-zinc-950 hover:bg-zinc-900 border border-zinc-800 text-zinc-300 hover:text-white text-xs font-semibold flex items-center justify-center gap-1.5 transition-colors cursor-pointer"
                    >
                      <BookOpen className="w-3.5 h-3.5 shrink-0" />
                      <span>Open Vault</span>
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => {
                      soundManager.playTap();
                      onClose();
                    }}
                    className="flex-1 min-h-[42px] px-4 py-2.5 rounded-xl bg-zinc-950 hover:bg-zinc-900 border border-zinc-800 text-zinc-300 hover:text-white text-xs font-semibold flex items-center justify-center gap-1.5 transition-colors cursor-pointer"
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
                className="space-y-4"
              >
                {/* Clean Unboxed Metadata Line */}
                <div className="flex items-center justify-between gap-2 text-xs text-zinc-400">
                  <div className="flex items-center gap-1.5 min-w-0 truncate">
                    <span className="font-semibold text-cyan-300 shrink-0">
                      {currentQuestion.card.categoryDisplay}
                    </span>
                    {currentQuestion.card.source && (
                      <>
                        <span aria-hidden="true">·</span>
                        <span className="truncate">{currentQuestion.card.source}</span>
                      </>
                    )}
                  </div>
                  <span className="text-zinc-400 font-medium tabular-nums shrink-0">
                    Missed {currentQuestion.card.mistakeCount}×
                  </span>
                </div>

                {/* Question Prompt Card */}
                <div className="bg-zinc-950/90 border border-zinc-800/90 rounded-2xl p-4 sm:p-5 space-y-2.5">
                  <p className="text-sm sm:text-base font-semibold text-white leading-relaxed">
                    {currentQuestion.card.originalQuestion || currentQuestion.savedWord.question.question}
                  </p>
                  {currentQuestion.card.target &&
                    !(currentQuestion.card.originalQuestion || '')
                      .toLowerCase()
                      .includes(currentQuestion.card.target.toLowerCase()) && (
                      <div className="text-lg sm:text-xl font-extrabold text-cyan-300 tracking-wide">
                        {currentQuestion.card.target}
                      </div>
                    )}
                </div>

                {/* 4 Clickable MCQ Options (Black, White & Cyan System) */}
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  {currentQuestion.options.map((opt, idx) => {
                    const isPicked = selectedOptionIdx === idx;
                    const isRight = idx === currentQuestion.correctLetterIndex;

                    let cardStyle =
                      'bg-zinc-950/90 hover:bg-zinc-900 border-zinc-800 hover:border-cyan-400/55 text-white cursor-pointer active:scale-[0.99]';
                    let badgeStyle = 'bg-zinc-900 text-zinc-300 border-zinc-700/90';

                    if (isAnswered) {
                      if (isRight) {
                        cardStyle = 'bg-emerald-950/30 border-emerald-500/60 text-white';
                        badgeStyle = 'bg-emerald-500/90 text-zinc-950 border-emerald-400/80';
                      } else if (isPicked) {
                        cardStyle = 'bg-red-950/30 border-red-500/60 text-white';
                        badgeStyle = 'bg-red-500/90 text-white border-red-400/80';
                      } else {
                        cardStyle = 'bg-zinc-950/50 border-zinc-900 text-zinc-500 opacity-65';
                        badgeStyle = 'bg-zinc-900/70 text-zinc-600 border-zinc-800';
                      }
                    }

                    return (
                      <button
                        key={`${opt.letter}-${idx}`}
                        type="button"
                        disabled={isAnswered}
                        onClick={() => handleSelectOption(idx)}
                        className={`min-h-[54px] p-3.5 rounded-2xl border text-left transition-all flex items-start gap-3 ${cardStyle}`}
                      >
                        <span
                          className={`w-7 h-7 rounded-lg border text-xs font-bold flex items-center justify-center shrink-0 mt-0.5 tabular-nums ${badgeStyle}`}
                        >
                          {isAnswered && isRight ? (
                            <Check className="w-4 h-4" />
                          ) : isAnswered && isPicked ? (
                            <X className="w-4 h-4" />
                          ) : (
                            opt.letter
                          )}
                        </span>

                        <div className="min-w-0 flex-1 space-y-1">
                          <div className="flex items-center justify-between gap-2">
                            <span className="text-sm font-bold leading-snug break-words">
                              {opt.text}
                            </span>
                            {isAnswered && isRight && (
                              <span className="text-[11px] font-semibold text-emerald-400 shrink-0 whitespace-nowrap">
                                Correct
                              </span>
                            )}
                            {isAnswered && isPicked && !isRight && (
                              <span className="text-[11px] font-semibold text-red-400 shrink-0 whitespace-nowrap">
                                Your pick
                              </span>
                            )}
                          </div>

                          {/* Reveal concise option meaning right inside option after answering */}
                          {isAnswered && opt.meaning && (
                            <p className="text-[11px] text-zinc-400 leading-snug">
                              {opt.meaning}
                            </p>
                          )}
                        </div>
                      </button>
                    );
                  })}
                </div>

                {/* Instant Feedback + Explanation & Memory Hook Drawer */}
                {isAnswered && (
                  <motion.div
                    initial={{ opacity: 0, y: 6 }}
                    animate={{ opacity: 1, y: 0 }}
                    className="rounded-2xl border border-zinc-800 bg-zinc-950/90 p-4 space-y-3"
                  >
                    <div className="flex items-center justify-between gap-2 flex-wrap">
                      <div className="flex items-center gap-2">
                        {isSelectedCorrect ? (
                          <>
                            <CheckCircle2 className="w-4 h-4 text-cyan-300 shrink-0" />
                            <span className="text-xs sm:text-sm font-bold text-cyan-300">
                              Mistake Redeemed!
                            </span>
                          </>
                        ) : (
                          <>
                            <XCircle className="w-4 h-4 text-zinc-300 shrink-0" />
                            <span className="text-xs sm:text-sm font-bold text-white">
                              Still tricky — queued for retry at end of round
                            </span>
                          </>
                        )}
                      </div>

                      {/* Optional: let confident user clear mastered word from vault */}
                      {isSelectedCorrect && onRemoveWord && (
                        <button
                          type="button"
                          disabled={clearedIds.has(currentQuestion.savedWord.question.id)}
                          onClick={() => handleMarkCleared(currentQuestion.savedWord.question.id)}
                          className={`px-2.5 py-1 rounded-lg text-[11px] font-semibold flex items-center gap-1 transition-colors whitespace-nowrap border ${
                            clearedIds.has(currentQuestion.savedWord.question.id)
                              ? 'bg-cyan-400/10 border-cyan-400/25 text-cyan-300 cursor-default'
                              : 'bg-zinc-900 hover:bg-zinc-800 border-zinc-800 text-zinc-300 hover:text-white cursor-pointer'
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
                    <div className="space-y-1 text-xs sm:text-sm text-zinc-300">
                      <p className="leading-relaxed">
                        <span className="font-bold text-cyan-300">{currentQuestion.card.answer}</span>
                        {currentQuestion.card.answerMeaning ? ` — ${currentQuestion.card.answerMeaning}` : ''}
                      </p>
                      {currentQuestion.card.targetMeaning && (
                        <p className="text-xs text-zinc-400 leading-relaxed">
                          <span className="font-semibold text-zinc-200">{currentQuestion.card.target}:</span>{' '}
                          {currentQuestion.card.targetMeaning}
                        </p>
                      )}
                      {(currentQuestion.card.answerHindiMeaning || currentQuestion.card.targetHindiMeaning) && (
                        <p className="text-xs text-zinc-300 font-medium">
                          {currentQuestion.card.answerHindiMeaning || currentQuestion.card.targetHindiMeaning}
                        </p>
                      )}
                    </div>

                    {/* Memory Hook */}
                    {currentQuestion.card.mnemonic && (
                      <div className="pt-2 border-t border-zinc-800/80 flex items-start gap-2 text-xs text-zinc-300">
                        <Lightbulb className="w-3.5 h-3.5 text-cyan-300 shrink-0 mt-0.5" />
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
          <div className="px-4 sm:px-6 pt-3.5 pb-[calc(0.875rem+env(safe-area-inset-bottom,0px))] sm:py-3.5 border-t border-zinc-800/80 bg-[#090d14] flex items-center justify-between gap-3 shrink-0">
            <div className="text-xs text-zinc-400 tabular-nums flex items-center gap-2">
              <span className="text-cyan-300 font-semibold">{redeemedIds.length} redeemed</span>
              <span aria-hidden="true">·</span>
              <span className="text-zinc-300 font-semibold">{stillTrickyItems.length} tricky</span>
            </div>

            {isAnswered ? (
              <button
                type="button"
                onClick={handleAdvance}
                className="min-h-[44px] px-5 py-2.5 rounded-xl bg-cyan-400 hover:bg-cyan-300 active:scale-[0.98] text-zinc-950 font-bold text-sm flex items-center gap-1.5 transition-all cursor-pointer whitespace-nowrap"
              >
                <span>{currentIndex + 1 < totalInRound ? 'Next Question' : 'View Summary'}</span>
                <ChevronRight className="w-4 h-4 shrink-0" />
              </button>
            ) : (
              <span className="text-xs text-zinc-500 hidden sm:inline">
                Pick an option (or press A–D)
              </span>
            )}
          </div>
        )}
      </div>
    </div>
  );
};
