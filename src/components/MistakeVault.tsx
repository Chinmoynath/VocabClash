import React, { useState, useEffect, useRef, useMemo } from 'react';
import { motion, AnimatePresence, PanInfo } from 'motion/react';
import { SavedWord, Question } from '../types';
import { soundManager } from '../utils/audio';
import { isItemSaved, isItemMistake } from '../utils/vaultManager';
import { 
  BookOpen, 
  Trash2, 
  RotateCw, 
  Bookmark, 
  BookmarkCheck,
  Search,
  Star,
  Flame,
  Layers,
  AlertCircle,
  Flag,
  Swords,
  Target,
  ArrowRight,
  Brain,
  ChevronLeft,
  ChevronRight,
  ChevronsLeft,
  ChevronsRight,
  CheckCircle2,
  Loader2
} from 'lucide-react';
import { ReportQuestionModal } from './ReportQuestionModal';
import { formatExamTag } from '../services/jsonPyqParser';
import { ExamAppearancesBadge } from './ExamAppearancesBadge';
import { resolveCardEducation } from '../utils/questionEducationResolver';
import { QuestionSolutionBreakdown } from './QuestionSolutionBreakdown';
import { MistakeVaultRevisionCard } from './MistakeVaultRevisionCard';
import { resolveRevisionCard } from '../utils/mistakeVaultCardResolver';
import { questionBankEngine } from '../services/questionBankEngine';
import { getAdaptiveQuestionTextClass } from '../utils/questionTypography';

const PAGE_SIZE = 20;

interface MistakeVaultProps {
  savedWords: SavedWord[];
  userId?: string;
  onRemoveWord: (questionId: string, scope?: 'all' | 'saved_by_me' | 'mistakes') => void;
  onToggleUserSaved?: (questionId: string, question?: Question) => void;
  onOpenAiTutor?: (question: Question) => void;
  onGoToArena?: () => void;
  onGoToPractice?: () => void;
}

export const MistakeVault: React.FC<MistakeVaultProps> = ({
  savedWords,
  userId,
  onRemoveWord,
  onToggleUserSaved,
  onOpenAiTutor,
  onGoToArena,
  onGoToPractice,
}) => {
  const [activeView, setActiveView] = useState<'list' | 'flashcards'>('list');
  const [filterOrigin, setFilterOrigin] = useState<'all' | 'saved_by_me' | 'mistakes'>('all');
  const [filterCategory, setFilterCategory] = useState<string>('all');
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [debouncedSearchQuery, setDebouncedSearchQuery] = useState<string>('');
  const [visibleLimit, setVisibleLimit] = useState<number>(PAGE_SIZE);
  const [isLoadingMore, setIsLoadingMore] = useState<boolean>(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [currentFlashcardIndex, setCurrentFlashcardIndex] = useState<number>(0);
  const [isFlipped, setIsFlipped] = useState<boolean>(false);
  const [swipeDirection, setSwipeDirection] = useState<number>(1);
  const [reportingQuestion, setReportingQuestion] = useState<Question | null>(null);
  const [bankRevision, setBankRevision] = useState<number>(0);
  const isDraggingRef = useRef<boolean>(false);

  // Sync live canonical question edits immediately into Mistake Vault without losing saved/mistake history
  useEffect(() => {
    return questionBankEngine.subscribeToQuestionUpdates(() => {
      setBankRevision(prev => prev + 1);
    });
  }, []);

  // Debounce search query by 250ms to prevent expensive re-filters during rapid keystrokes
  useEffect(() => {
    const timer = setTimeout(() => {
      setDebouncedSearchQuery(searchQuery);
    }, 250);
    return () => clearTimeout(timer);
  }, [searchQuery]);

  // Reset pagination window whenever user switches filters, search terms, or account identity
  useEffect(() => {
    setVisibleLimit(PAGE_SIZE);
    setCurrentFlashcardIndex(0);
    setLoadError(null);
  }, [filterOrigin, filterCategory, debouncedSearchQuery, userId]);

  // Independent total counts for top tabs (always reflecting full dataset)
  const totalCount = savedWords.length;
  const userSavedCount = savedWords.filter(isItemSaved).length;
  const mistakesCount = savedWords.filter(isItemMistake).length;

  // Filtered dataset: strictly respects active tab filter, category filter, and search query
  const filteredWords = useMemo(() => {
    return savedWords.filter(item => {
      if (!item || !item.question) return false;
      const liveQ = questionBankEngine.getCanonicalQuestionById(item.question.id) || item.question;

      // 1. Origin Filter: Saved vs Mistakes vs All
      if (filterOrigin === 'saved_by_me' && !isItemSaved(item)) return false;
      if (filterOrigin === 'mistakes' && !isItemMistake(item)) return false;

      // 2. Category Filter
      if (filterCategory !== 'all' && liveQ.category !== filterCategory) return false;

      // 3. Search query: strictly filtered within the currently selected collection
      if (debouncedSearchQuery.trim()) {
        const q = debouncedSearchQuery.toLowerCase();
        const matchWord = liveQ.wordOrPhrase?.toLowerCase().includes(q) || false;
        const matchHindi = liveQ.hindiMeaning?.toLowerCase().includes(q) || false;
        const matchMeaning = liveQ.meaning?.toLowerCase().includes(q) || false;
        return matchWord || matchHindi || matchMeaning;
      }

      return true;
    });
  }, [savedWords, filterOrigin, filterCategory, debouncedSearchQuery, bankRevision]);

  // Deduplicate and window items for fast, incremental list rendering
  const paginatedWords = useMemo(() => {
    const seenIds = new Set<string>();
    const uniqueItems: SavedWord[] = [];
    for (const item of filteredWords) {
      if (item?.question?.id && !seenIds.has(item.question.id)) {
        seenIds.add(item.question.id);
        uniqueItems.push(item);
      }
    }
    return uniqueItems.slice(0, visibleLimit);
  }, [filteredWords, visibleLimit]);

  const hasMore = visibleLimit < filteredWords.length;

  const handleLoadMore = () => {
    if (isLoadingMore || !hasMore) return;
    setIsLoadingMore(true);
    setLoadError(null);

    // Controlled micro-tick to ensure responsive UI and smooth card rendering
    setTimeout(() => {
      try {
        setVisibleLimit(prev => Math.min(filteredWords.length, prev + PAGE_SIZE));
        setIsLoadingMore(false);
      } catch (err) {
        console.error('[Mistake Vault Pagination Error]', err);
        setLoadError('Failed to load next records. Please try again.');
        setIsLoadingMore(false);
      }
    }, 120);
  };

  // Calculate category count under current origin filter
  const getCategoryCount = (cat: string) => {
    return savedWords.filter(item => {
      if (filterOrigin === 'saved_by_me' && !isItemSaved(item)) return false;
      if (filterOrigin === 'mistakes' && !isItemMistake(item)) return false;
      if (cat === 'all') return true;
      return item.question.category === cat;
    }).length;
  };

  const currentCard = filteredWords[currentFlashcardIndex];

  const handleNextCard = () => {
    if (currentFlashcardIndex < filteredWords.length - 1) {
      soundManager.playTap();
      setSwipeDirection(1);
      setIsFlipped(false);
      setCurrentFlashcardIndex(prev => prev + 1);
    }
  };

  const handlePrevCard = () => {
    if (currentFlashcardIndex > 0) {
      soundManager.playTap();
      setSwipeDirection(-1);
      setIsFlipped(false);
      setCurrentFlashcardIndex(prev => prev - 1);
    }
  };

  const handleDragEnd = (_: any, info: PanInfo) => {
    const threshold = 45;
    const velocityThreshold = 250;

    if (info.offset.x < -threshold || info.velocity.x < -velocityThreshold) {
      if (currentFlashcardIndex < filteredWords.length - 1) {
        handleNextCard();
      }
    } else if (info.offset.x > threshold || info.velocity.x > velocityThreshold) {
      if (currentFlashcardIndex > 0) {
        handlePrevCard();
      }
    }

    setTimeout(() => {
      isDraggingRef.current = false;
    }, 80);
  };

  // Keyboard navigation for flashcards
  useEffect(() => {
    if (activeView !== 'flashcards') return;

    const handleKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (
        target instanceof HTMLInputElement ||
        target instanceof HTMLTextAreaElement ||
        target?.isContentEditable ||
        target?.tagName === 'INPUT' ||
        target?.tagName === 'TEXTAREA'
      ) {
        return;
      }

      if (e.key === 'ArrowRight') {
        e.preventDefault();
        handleNextCard();
      } else if (e.key === 'ArrowLeft') {
        e.preventDefault();
        handlePrevCard();
      } else if (e.key === ' ' || e.key === 'Enter') {
        e.preventDefault();
        soundManager.playTap();
        setIsFlipped(prev => !prev);
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [activeView, currentFlashcardIndex, filteredWords.length]);

  const cardVariants = {
    enter: (direction: number) => ({
      x: direction > 0 ? 100 : -100,
      opacity: 0,
      scale: 0.95,
    }),
    center: {
      x: 0,
      opacity: 1,
      scale: 1,
      transition: {
        x: { type: 'spring' as const, stiffness: 360, damping: 28 },
        opacity: { duration: 0.18 },
        scale: { duration: 0.18 },
      },
    },
    exit: (direction: number) => ({
      x: direction > 0 ? -100 : 100,
      opacity: 0,
      scale: 0.95,
      transition: {
        duration: 0.16,
      },
    }),
  };

  return (
    <div className="flex-1 min-h-0 flex flex-col p-3.5 sm:p-5 lg:p-6 space-y-3.5 sm:space-y-4 pb-4 sm:pb-6 max-w-4xl mx-auto w-full">
      {/* Header */}
      <div className="flex items-center justify-between gap-2 shrink-0">
        <div className="min-w-0">
          <h2 className="font-daybreak-serif dark:font-sans text-[18px] sm:text-xl font-bold dark:font-semibold text-[#0F172A] dark:text-white flex items-center gap-2 truncate leading-tight">
            <BookOpen className="w-5 h-5 text-[#9B2F00] dark:text-[#F87171] shrink-0 hidden dark:inline-block" />
            <span className="truncate">Mistake Vault & Revision</span>
          </h2>
          <p className="text-[11px] sm:text-xs font-semibold dark:font-normal text-[#475569] dark:text-[#9CA3AF] tabular-nums truncate mt-0.5">
            {savedWords.length} Total PYQs · {userSavedCount} Saved · {mistakesCount} Mistakes
          </p>
        </div>

        {/* View Toggle (List vs Flashcards) */}
        <div className="flex items-center bg-[#F1F5F9] dark:bg-[#111318] p-1 rounded-lg border border-[#E2E8F0] dark:border-[#272B36] text-xs shadow-none shrink-0 gap-1">
          <button
            onClick={() => {
              soundManager.playTap();
              setActiveView('list');
            }}
            className={`px-2.5 sm:px-3 py-1 rounded-md font-semibold transition-all text-xs border cursor-pointer ${
              activeView === 'list'
                ? 'bg-white text-[#9B2F00] border-[#E2E8F0] shadow-xs dark:bg-[#3A190A] dark:text-[#FB923C] dark:border-[#8A4423] dark:shadow-none'
                : 'border-transparent text-[#475569] hover:text-[#0F172A] dark:text-[#9CA3AF] dark:hover:text-white'
            }`}
          >
            List
          </button>
          <button
            onClick={() => {
              soundManager.playTap();
              setActiveView('flashcards');
              setIsFlipped(false);
              setCurrentFlashcardIndex(0);
            }}
            className={`px-2.5 sm:px-3 py-1 rounded-md font-semibold transition-all text-xs border cursor-pointer ${
              activeView === 'flashcards'
                ? 'bg-white text-[#9B2F00] border-[#E2E8F0] shadow-xs dark:bg-[#3A190A] dark:text-[#FB923C] dark:border-[#8A4423] dark:shadow-none'
                : 'border-transparent text-[#475569] hover:text-[#0F172A] dark:text-[#9CA3AF] dark:hover:text-white'
            }`}
          >
            Cards
          </button>
        </div>
      </div>

      {/* Primary Origin Segmented Filter (All vs Saved vs Mistakes) */}
      <div className="grid grid-cols-3 gap-1 p-1 bg-[#F1F5F9] dark:bg-[#111318] rounded-xl border border-[#E2E8F0] dark:border-[#272B36]">
        <button
          onClick={() => {
            soundManager.playTap();
            setFilterOrigin('all');
            setCurrentFlashcardIndex(0);
          }}
          className={`flex items-center justify-center gap-1.5 py-2 px-2 rounded-lg text-xs font-semibold transition-all whitespace-nowrap border cursor-pointer ${
            filterOrigin === 'all'
              ? 'bg-white text-[#0F172A] border-[#E2E8F0] shadow-xs dark:bg-[#181B22] dark:text-white dark:border-[#272B36] dark:shadow-none'
              : 'border-transparent text-[#475569] hover:text-[#0F172A] dark:text-[#9CA3AF] dark:hover:text-white'
          }`}
        >
          <Layers className="w-3.5 h-3.5 text-[#FB923C] shrink-0 hidden dark:inline-block" />
          <span>All</span>
          <span className="text-[11px] text-[#9B2F00] dark:bg-[#111318] dark:text-[#D1D5DB] dark:px-1.5 dark:py-0.5 dark:rounded-md font-mono font-semibold tabular-nums leading-none">
            {totalCount}
          </span>
        </button>

        <button
          onClick={() => {
            soundManager.playTap();
            setFilterOrigin('saved_by_me');
            setCurrentFlashcardIndex(0);
          }}
          className={`flex items-center justify-center gap-1.5 py-2 px-2 rounded-lg text-xs font-semibold transition-all whitespace-nowrap border cursor-pointer ${
            filterOrigin === 'saved_by_me'
              ? 'bg-white text-[#B45309] border-[#E2E8F0] shadow-xs dark:bg-[#2E2008] dark:text-[#FBBF24] dark:border-[#92400E] dark:shadow-none'
              : 'border-transparent text-[#475569] hover:text-[#0F172A] dark:text-[#9CA3AF] dark:hover:text-[#FBBF24]'
          }`}
        >
          <Star className="w-3.5 h-3.5 text-[#FBBF24] fill-[#FBBF24] shrink-0 hidden dark:inline-block" />
          <span>Saved</span>
          <span className={`text-[11px] dark:px-1.5 dark:py-0.5 dark:rounded-md font-mono font-semibold tabular-nums leading-none ${
            filterOrigin === 'saved_by_me'
              ? 'text-[#B45309] dark:bg-[#111318]/60 dark:text-[#FBBF24]'
              : 'text-[#64748B] dark:bg-[#181B22] dark:text-[#FBBF24]'
          }`}>
            {userSavedCount}
          </span>
        </button>

        <button
          onClick={() => {
            soundManager.playTap();
            setFilterOrigin('mistakes');
            setCurrentFlashcardIndex(0);
          }}
          className={`flex items-center justify-center gap-1.5 py-2 px-2 rounded-lg text-xs font-semibold transition-all whitespace-nowrap border cursor-pointer ${
            filterOrigin === 'mistakes'
              ? 'bg-white text-[#BA1A1A] border-[#E2E8F0] shadow-xs dark:bg-[#331517] dark:text-[#F87171] dark:border-[#DC2626] dark:shadow-none'
              : 'border-transparent text-[#475569] hover:text-[#0F172A] dark:text-[#9CA3AF] dark:hover:text-[#F87171]'
          }`}
        >
          <Flame className="w-3.5 h-3.5 text-[#F87171] shrink-0 hidden dark:inline-block" />
          <span>Mistakes</span>
          <span className={`text-[11px] dark:px-1.5 dark:py-0.5 dark:rounded-md font-mono font-semibold tabular-nums leading-none ${
            filterOrigin === 'mistakes'
              ? 'text-[#BA1A1A] dark:bg-[#111318]/60 dark:text-[#F87171]'
              : 'text-[#BA1A1A] dark:bg-[#181B22] dark:text-[#F87171]'
          }`}>
            {mistakesCount}
          </span>
        </button>
      </div>

      {/* Search & Category Filter Bar */}
      <div className="space-y-2.5 shrink-0">
        <div className="relative">
          <Search className="w-4 h-4 text-[#64748B] dark:text-[#9CA3AF] absolute left-3.5 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            placeholder={
              filterOrigin === 'saved_by_me'
                ? "Search within your Saved words..."
                : filterOrigin === 'mistakes'
                ? "Search within your Mistakes..."
                : "Search all vault words, meanings, or Hindi..."
            }
            value={searchQuery}
            onChange={e => {
              setSearchQuery(e.target.value);
              setCurrentFlashcardIndex(0);
            }}
            className="w-full bg-white dark:bg-[#111318] border border-[#E2E8F0] dark:border-[#272B36] rounded-xl pl-10 pr-3 py-2.5 text-[13px] dark:text-sm text-[#0F172A] dark:text-white placeholder-[#64748B] dark:placeholder-[#9CA3AF] focus:outline-none focus:border-[#9B2F00] dark:focus:border-[#8A4423] transition-colors"
          />
        </div>

        {/* Topic / Category Chips */}
        <div className="flex gap-2 overflow-x-auto pb-0.5 text-xs no-scrollbar">
          {[
            { id: 'all', label: 'All' },
            { id: 'synonyms', label: 'Synonyms' },
            { id: 'antonyms', label: 'Antonyms' },
            { id: 'ows', label: 'One Word' },
            { id: 'idioms', label: 'Idioms' },
          ].map(cat => {
            const count = getCategoryCount(cat.id);
            const isSelected = filterCategory === cat.id;
            return (
              <button
                key={cat.id}
                onClick={() => {
                  soundManager.playTap();
                  setFilterCategory(cat.id);
                  setCurrentFlashcardIndex(0);
                }}
                className={`px-3 py-1.5 rounded-full border whitespace-nowrap text-[11px] dark:text-xs font-semibold flex items-center gap-1.5 transition-all cursor-pointer ${
                  isSelected
                    ? 'bg-[#9B2F00] border-[#9B2F00] text-white dark:bg-[#C2410C] dark:border-[#C2410C] dark:text-white shadow-xs dark:shadow-none'
                    : 'bg-white border-[#E2E8F0] text-[#475569] hover:text-[#0F172A] hover:bg-[#F8FAFC] dark:bg-[#111318] dark:border-[#272B36] dark:text-[#D1D5DB] dark:hover:text-white dark:hover:bg-[#181B22]'
                }`}
              >
                <span>{cat.label}</span>
                <span className={`text-[11px] font-mono tabular-nums ${
                  isSelected
                    ? 'text-white/95 font-semibold'
                    : 'text-[#64748B] dark:text-[#D1D5DB]'
                }`}>
                  {count}
                </span>
              </button>
            );
          })}
        </div>
      </div>

      {/* FLASHCARD VIEW */}
      {activeView === 'flashcards' && currentCard ? (
        <div className="max-w-xl mx-auto space-y-3 pt-1 w-full flex-1 min-h-0 flex flex-col justify-between">
          {/* Card Counter & Badges & Progress */}
          <div className="space-y-1.5 shrink-0">
            <div className="flex items-center justify-between text-xs text-[#475569] dark:text-[#9CA3AF] font-medium">
              <div className="flex items-center gap-2">
                <span className="font-semibold text-[#0F172A] dark:text-white tabular-nums">Card {currentFlashcardIndex + 1} of {filteredWords.length}</span>
                <span className="text-[10px] text-[#64748B] dark:text-[#9CA3AF] font-mono tabular-nums">({Math.round(((currentFlashcardIndex + 1) / filteredWords.length) * 100)}%)</span>
              </div>
              <div className="flex items-center gap-1.5 flex-wrap">
                {isItemSaved(currentCard) && (
                  <span className="text-[10px] bg-[#FEF3C7] text-[#B45309] border border-[#FDE68A] dark:bg-[#2E2008] dark:text-[#FBBF24] dark:border-[#92400E] px-2 py-0.5 rounded-full font-bold flex items-center gap-1">
                    <Star className="w-2.5 h-2.5 fill-[#B45309] text-[#B45309] dark:fill-[#FBBF24] dark:text-[#FBBF24]" />
                    Saved
                  </span>
                )}
                {isItemMistake(currentCard) && (
                  <span className="text-[10px] bg-[#FEF2F2] text-[#93000A] border border-[#FECACA] dark:bg-[#331517] dark:text-[#F87171] dark:border-[#DC2626] px-2 py-0.5 rounded-full font-bold tabular-nums">
                    {currentCard.mistakeCount}× Mistake
                  </span>
                )}
                <span className="text-[#0051AF] bg-[#EFF6FF] border border-[#BFDBFE] dark:text-[#2DD4BF] dark:bg-[#0D2C28] dark:border-[#14B8A6]/60 uppercase font-mono text-[10px] px-2 py-0.5 rounded-full font-semibold">
                  {currentCard.question.category}
                </span>
              </div>
            </div>

            {/* Deck Progress Bar */}
            <div className="w-full h-1.5 bg-[#E2E8F0] dark:bg-[#181B22] rounded-full overflow-hidden">
              <div 
                className="h-full bg-[#9B2F00] dark:bg-[#C2410C] transition-all duration-300 rounded-full"
                style={{ width: `${((currentFlashcardIndex + 1) / filteredWords.length) * 100}%` }}
              />
            </div>
          </div>

          {/* Swipeable Flip Card Container */}
          <div className="relative w-full flex-1 min-h-[290px] flex items-center justify-center overflow-hidden py-1">
            {/* Desktop Side Quick Nav Arrows */}
            {currentFlashcardIndex > 0 && (
              <button
                onClick={handlePrevCard}
                className="hidden md:flex absolute left-1 top-1/2 -translate-y-1/2 z-20 w-8 h-8 rounded-full bg-white hover:bg-[#F8FAFC] border border-[#E2E8F0] text-[#475569] hover:text-[#0F172A] shadow-sm dark:bg-[#181B22] dark:hover:bg-[#222630] dark:border-[#272B36] dark:text-[#D1D5DB] dark:hover:text-white items-center justify-center transition-all hover:scale-105 cursor-pointer"
                title="Previous card (Left Arrow)"
              >
                <ChevronLeft className="w-4 h-4" />
              </button>
            )}
            {currentFlashcardIndex < filteredWords.length - 1 && (
              <button
                onClick={handleNextCard}
                className="hidden md:flex absolute right-1 top-1/2 -translate-y-1/2 z-20 w-8 h-8 rounded-full bg-white hover:bg-[#F8FAFC] border border-[#E2E8F0] text-[#475569] hover:text-[#0F172A] shadow-sm dark:bg-[#181B22] dark:hover:bg-[#222630] dark:border-[#272B36] dark:text-[#D1D5DB] dark:hover:text-white items-center justify-center transition-all hover:scale-105 cursor-pointer"
                title="Next card (Right Arrow)"
              >
                <ChevronRight className="w-4 h-4" />
              </button>
            )}

            <AnimatePresence mode="wait" custom={swipeDirection}>
              <motion.div
                key={currentCard.question.id || `card-${currentFlashcardIndex}`}
                custom={swipeDirection}
                variants={cardVariants}
                initial="enter"
                animate="center"
                exit="exit"
                drag="x"
                dragConstraints={{ left: 0, right: 0 }}
                dragElastic={0.65}
                onDragStart={() => {
                  isDraggingRef.current = true;
                }}
                onDragEnd={handleDragEnd}
                onTap={() => {
                  if (isDraggingRef.current) return;
                  soundManager.playTap();
                  setIsFlipped(!isFlipped);
                }}
                className="w-full h-full min-h-[280px] bg-white border border-[#E2E8F0] hover:border-[#9B2F00]/40 shadow-[0_6px_24px_rgba(15,23,42,0.06)] dark:bg-[#111318] dark:border-[#272B36] dark:hover:border-[#8A4423] dark:shadow-none rounded-2xl p-5 flex flex-col justify-between items-center text-center cursor-grab active:cursor-grabbing transition-colors relative overflow-hidden select-none touch-pan-y"
              >
                {(() => {
                  const card = resolveRevisionCard(currentCard.question, currentCard);
                  return !isFlipped ? (
                    /* Front of Card */
                    <div className="my-auto space-y-3 pointer-events-none w-full max-w-md">
                      <div className="flex items-center justify-center gap-2 flex-wrap">
                        <span className="text-[10px] bg-[#EFF6FF] text-[#0051AF] border border-[#BFDBFE] dark:bg-[#0D2C28] dark:text-[#2DD4BF] dark:border-[#14B8A6]/60 px-2.5 py-0.5 rounded-full font-bold uppercase tracking-wider">
                          {card.categoryDisplay}
                        </span>
                        {card.targetSublabel && (
                          <span className="text-[10px] bg-[#F1F5F9] text-[#475569] border border-[#E2E8F0] dark:bg-[#181B22] dark:text-[#9CA3AF] dark:border-[#272B36] px-2 py-0.5 rounded-full font-semibold">
                            {card.targetSublabel}
                          </span>
                        )}
                        <span className="text-[10px] bg-[#FFEDE8] text-[#9B2F00] border border-[#FED7CB] dark:bg-[#3A190A] dark:text-[#FB923C] dark:border-[#8A4423] px-2.5 py-0.5 rounded-full font-bold">
                          TAP TO FLIP
                        </span>
                      </div>
                      <h3 className={`font-daybreak-serif ${getAdaptiveQuestionTextClass(card.target)} font-bold text-[#0F172A] dark:text-[#FBBF24] break-words`}>
                        {card.target}
                      </h3>
                      <div className="text-xs text-[#475569] dark:text-[#D1D5DB] font-medium">
                        {card.prompt}
                      </div>
                      <div className="pt-1 flex items-center justify-center w-full min-w-0">
                        <ExamAppearancesBadge
                          appearances={currentCard.question.appearances}
                          exam={currentCard.question.exam}
                          year={currentCard.question.year}
                          tier={currentCard.question.tier}
                          examHistory={currentCard.question.examHistory}
                          repeatCount={currentCard.question.repeatCount}
                          showRepeatCount={true}
                          size="xs"
                        />
                      </div>
                    </div>
                  ) : (
                    /* Back of Card */
                    <div className="my-auto space-y-2.5 animate-fadeIn w-full text-left">
                      {/* Target Section */}
                      {(card.targetMeaning || card.targetHindiMeaning) && (
                        <div className="bg-[#F8FAFC] dark:bg-[#181B22] rounded-xl dark:rounded-lg p-2.5 border border-[#F1F5F9] dark:border-[#272B36] space-y-0.5">
                          {card.isSituationBased && (
                            <div className="text-[10px] font-bold text-[#B45309] dark:text-[#FB923C] uppercase tracking-wider">
                              Situation:
                            </div>
                          )}
                          {card.targetMeaning && (
                            <div className="text-xs text-[#0F172A] dark:text-[#D1D5DB] leading-relaxed">
                              {card.targetMeaning}
                            </div>
                          )}
                          {card.targetHindiMeaning && (
                            <div className="text-xs text-[#9B2F00] dark:text-[#FBBF24] font-medium">
                              {card.targetHindiMeaning}
                            </div>
                          )}
                        </div>
                      )}

                      {/* Answer & Relationship */}
                      <div className="bg-[#E6F7F5] dark:bg-[#181B22] rounded-xl dark:rounded-lg p-2.5 border border-[#CCF0EC] dark:border-[#272B36] space-y-1">
                        <div className="flex flex-wrap items-center gap-2 dark:flex-col dark:items-start dark:gap-1">
                          <span className="inline-flex items-center px-2 py-0.5 rounded-full bg-[#006A63] text-white text-[10px] font-bold uppercase tracking-wider dark:bg-transparent dark:p-0 dark:rounded-none dark:font-semibold dark:text-[#FB923C]">
                            {card.relation}
                          </span>
                          <div className="font-daybreak-serif dark:font-sans text-sm font-bold dark:font-semibold text-[#003733] dark:text-[#2DD4BF] tracking-wide uppercase flex items-center gap-1.5">
                            <span>{card.answer}</span>
                            <CheckCircle2 className="w-3.5 h-3.5 text-[#006A63] dark:text-[#2DD4BF] shrink-0 hidden dark:inline-block" />
                          </div>
                        </div>
                        {card.answerMeaning && (
                          <div className="text-xs text-[#003733] dark:text-[#D1D5DB] leading-relaxed">
                            {card.answerMeaning}
                          </div>
                        )}
                        {card.answerHindiMeaning && (
                          <div className="text-xs text-[#006A63] dark:text-[#FBBF24] font-medium">
                            {card.answerHindiMeaning}
                          </div>
                        )}
                      </div>

                      {/* Memory Hook */}
                      {card.mnemonic && (
                        <div className="bg-[#F8FAFC] dark:bg-[#181B22] rounded-xl dark:rounded-lg p-2.5 border border-[#F1F5F9] dark:border-[#272B36] text-xs">
                          <div className="font-bold text-[#B45309] dark:text-[#FBBF24] flex items-center gap-1">
                            <span>Memory Hook</span>
                          </div>
                          <p className="text-[#475569] dark:text-[#D1D5DB] leading-relaxed mt-0.5 text-[11px]">
                            {card.mnemonic}
                          </p>
                        </div>
                      )}
                    </div>
                  );
                })()}

                <div className="text-[10px] text-[#64748B] dark:text-[#9CA3AF] flex items-center justify-center gap-3 pt-2">
                  <span className="flex items-center gap-1 text-[#64748B] dark:text-[#9CA3AF]">
                    <RotateCw className="w-3 h-3 text-[#9B2F00] dark:text-[#FB923C]" />
                    Tap to flip
                  </span>
                  <span className="text-[#CBD5E1] dark:text-[#3E4454]">•</span>
                  <span className="flex items-center gap-1 text-[#64748B] dark:text-[#9CA3AF]">
                    <ChevronsLeft className="w-3 h-3 text-[#0051AF] dark:text-[#2DD4BF]" />
                    Swipe left/right to navigate
                    <ChevronsRight className="w-3 h-3 text-[#0051AF] dark:text-[#2DD4BF]" />
                  </span>
                </div>
              </motion.div>
            </AnimatePresence>
          </div>

          {/* Flashcard Navigation */}
          <div className="flex items-center justify-between gap-2 sm:gap-2.5 shrink-0">
            <button
              disabled={currentFlashcardIndex === 0}
              onClick={handlePrevCard}
              className="flex-1 bg-white hover:bg-[#F8FAFC] disabled:opacity-40 p-2.5 rounded-xl text-xs font-bold border border-[#E2E8F0] text-[#0F172A] dark:bg-[#181B22] dark:hover:bg-[#222630] dark:border-[#272B36] dark:text-[#D1D5DB] flex items-center justify-center gap-1.5 transition-colors cursor-pointer"
            >
              <ChevronLeft className="w-3.5 h-3.5" />
              <span>Previous</span>
            </button>

            {onToggleUserSaved && (
              <button
                onClick={() => {
                  onToggleUserSaved(currentCard.question.id, currentCard.question);
                }}
                className={`p-2.5 rounded-xl text-xs font-bold border flex items-center gap-1.5 transition-colors cursor-pointer ${
                  isItemSaved(currentCard)
                    ? 'bg-[#FEF3C7] border-[#FDE68A] text-[#B45309] dark:bg-[#2E2008] dark:border-[#92400E] dark:text-[#FBBF24]'
                    : 'bg-white border-[#E2E8F0] text-[#475569] hover:text-[#B45309] dark:bg-[#181B22] dark:border-[#272B36] dark:text-[#9CA3AF] dark:hover:text-[#FBBF24]'
                }`}
                title={isItemSaved(currentCard) ? "Remove from Saved" : "Save question"}
              >
                <Star className={`w-3.5 h-3.5 ${isItemSaved(currentCard) ? 'fill-[#B45309] dark:fill-[#FBBF24]' : ''}`} />
                <span>{isItemSaved(currentCard) ? 'Saved' : 'Save'}</span>
              </button>
            )}

            <button
              disabled={currentFlashcardIndex >= filteredWords.length - 1}
              onClick={handleNextCard}
              className="flex-1 bg-[#9B2F00] hover:bg-[#832700] disabled:opacity-40 text-white shadow-sm dark:bg-[#C2410C] dark:hover:bg-[#D94E14] dark:text-white p-2.5 rounded-xl text-xs font-bold dark:shadow-none flex items-center justify-center gap-1.5 transition-colors cursor-pointer"
            >
              <span>Next</span>
              <ChevronRight className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      ) : (
        /* LIST VIEW */
        <div className="flex-1 min-h-0 flex flex-col space-y-3">
          {filteredWords.length === 0 ? (
            <div className="flex-1 min-h-[300px] sm:min-h-[360px] bg-white border border-[#E2E8F0] shadow-[0_2px_12px_rgba(15,23,42,0.04)] dark:bg-[#111318] dark:border-[#272B36] rounded-2xl p-5 sm:p-8 text-center space-y-4 flex flex-col items-center justify-center dark:shadow-none my-1">
              <div className="relative">
                <div className="w-16 h-16 sm:w-20 sm:h-20 rounded-2xl bg-[#F8FAFC] border border-[#E2E8F0] ring-4 ring-[#F1F5F9] dark:bg-[#181B22] dark:border-[#272B36] dark:ring-[#181B22]/40 flex items-center justify-center mx-auto shadow-xs dark:shadow-none">
                  {filterOrigin === 'saved_by_me' ? (
                    <BookmarkCheck className="w-8 h-8 sm:w-10 sm:h-10 text-[#B45309] dark:text-[#FBBF24]" />
                  ) : filterOrigin === 'mistakes' ? (
                    <Flame className="w-8 h-8 sm:w-10 sm:h-10 text-[#BA1A1A] dark:text-[#F87171]" />
                  ) : (
                    <Layers className="w-8 h-8 sm:w-10 sm:h-10 text-[#0051AF] dark:text-[#FB923C]" />
                  )}
                </div>
                <div className="absolute -bottom-1 -right-1 bg-[#9B2F00] dark:bg-[#C2410C] rounded-full p-1 border-2 border-white dark:border-[#111318] shadow-sm">
                  <Brain className="w-3.5 h-3.5 text-white" />
                </div>
              </div>

              <div className="space-y-1.5 max-w-md mx-auto">
                <div className="font-daybreak-serif font-bold text-base sm:text-lg text-[#0F172A] dark:text-white tracking-tight">
                  {filterOrigin === 'saved_by_me'
                    ? searchQuery ? 'No Saved items match your search' : 'No Items Saved Yet'
                    : filterOrigin === 'mistakes'
                    ? searchQuery ? 'No Mistakes match your search' : 'Mistake Log is Clear!'
                    : searchQuery ? 'No PYQ items matched your filter' : 'Your Revision Vault is Ready'}
                </div>
                <p className="text-xs sm:text-sm text-[#475569] dark:text-[#9CA3AF] leading-relaxed max-w-sm mx-auto">
                  {filterOrigin === 'saved_by_me'
                    ? 'Tap the Bookmark icon during any 1v1 battle or practice session to save difficult words for instant revision.'
                    : filterOrigin === 'mistakes'
                    ? 'Questions answered incorrectly during live battles automatically sync here for smart spaced repetition drills.'
                    : 'Track your bookmarked questions and battle mistakes. Review them with flashcards, mnemonics, and detailed explanations.'}
                </p>
              </div>

              {/* Action Jump Buttons */}
              <div className="pt-2 flex flex-col sm:flex-row items-center justify-center gap-2.5 w-full max-w-xs sm:max-w-md">
                {onGoToArena && (
                  <button
                    onClick={() => {
                      soundManager.playTap();
                      onGoToArena();
                    }}
                    className="w-full sm:w-auto flex-1 bg-[#9B2F00] hover:bg-[#832700] text-white font-bold dark:bg-[#C2410C] dark:hover:bg-[#D94E14] dark:text-white px-4 py-2.5 rounded-xl text-xs flex items-center justify-center gap-2 shadow-sm dark:shadow-none active:scale-95 transition-all cursor-pointer"
                  >
                    <Swords className="w-4 h-4 shrink-0" />
                    <span>Play 1v1 Duel</span>
                    <ArrowRight className="w-3.5 h-3.5 shrink-0" />
                  </button>
                )}

                {onGoToPractice && (
                  <button
                    onClick={() => {
                      soundManager.playTap();
                      onGoToPractice();
                    }}
                    className="w-full sm:w-auto flex-1 bg-white hover:bg-[#F8FAFC] text-[#0051AF] border border-[#E2E8F0] shadow-xs dark:bg-[#181B22] dark:hover:bg-[#222630] dark:text-[#2DD4BF] dark:border-[#272B36] font-bold px-4 py-2.5 rounded-xl text-xs flex items-center justify-center gap-2 dark:shadow-none active:scale-95 transition-all cursor-pointer"
                  >
                    <Target className="w-4 h-4 shrink-0 text-[#0051AF] dark:text-[#2DD4BF]" />
                    <span>Practice PYQs</span>
                    <ArrowRight className="w-3.5 h-3.5 shrink-0" />
                  </button>
                )}
              </div>

              {/* Smart Spaced Repetition Indicator */}
              <div className="inline-flex items-center gap-2 text-[11px] text-[#B45309] bg-[#FEF3C7] border border-[#FDE68A] dark:text-[#FBBF24] dark:bg-[#2E2008] dark:border-[#92400E] px-3.5 py-1.5 rounded-full font-semibold mt-1">
                <span>Active Spaced Repetition Enabled · 24,000+ Exam Pool</span>
              </div>
            </div>
          ) : (
            <div className="space-y-4">
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5 sm:gap-4">
                {paginatedWords.map((item) => (
                  <MistakeVaultRevisionCard
                    key={item.question.id}
                    item={item}
                    onToggleBookmark={(id) => {
                      soundManager.playTap();
                      if (onToggleUserSaved) {
                        onToggleUserSaved(id, item.question);
                      }
                    }}
                    onDelete={(id) => {
                      soundManager.playTap();
                      onRemoveWord(id, filterOrigin);
                    }}
                    onReport={(q) => {
                      soundManager.playTap();
                      setReportingQuestion(q);
                    }}
                  />
                ))}
              </div>

              {/* Incremental Load More Trigger */}
              {hasMore && (
                <div className="pt-2 pb-2 flex flex-col items-center justify-center gap-2">
                  <button
                    onClick={() => {
                      soundManager.playTap();
                      handleLoadMore();
                    }}
                    disabled={isLoadingMore}
                    className="inline-flex items-center justify-center gap-2 px-6 py-2.5 rounded-xl bg-white hover:bg-[#F8FAFC] text-[#0F172A] border border-[#E2E8F0] shadow-xs dark:bg-[#111318] dark:hover:bg-[#181B22] dark:text-white dark:border-[#272B36] text-xs font-bold dark:shadow-none active:scale-95 disabled:opacity-60 transition-all cursor-pointer"
                  >
                    {isLoadingMore ? (
                      <>
                        <Loader2 className="w-4 h-4 animate-spin text-[#9B2F00] dark:text-[#FB923C]" />
                        <span>Loading next batch...</span>
                      </>
                    ) : (
                      <>
                        <span>Load more</span>
                        <span className="text-[10px] text-[#475569] bg-[#F1F5F9] border border-[#E2E8F0] dark:text-[#D1D5DB] font-mono tabular-nums dark:bg-[#181B22] px-2 py-0.5 rounded-full dark:rounded-md dark:border-[#272B36]">
                          {paginatedWords.length} of {filteredWords.length}
                        </span>
                      </>
                    )}
                  </button>

                  {loadError && (
                    <div className="flex items-center gap-2 text-xs text-[#93000A] bg-[#FEF2F2] border border-[#FECACA] dark:text-[#F87171] dark:bg-[#331517] dark:border-[#DC2626] px-3 py-1.5 rounded-lg">
                      <AlertCircle className="w-3.5 h-3.5 shrink-0" />
                      <span>{loadError}</span>
                      <button
                        onClick={handleLoadMore}
                        className="underline font-bold hover:text-[#BA1A1A] dark:hover:text-white ml-1 cursor-pointer"
                      >
                        Retry
                      </button>
                    </div>
                  )}
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {/* Report Question Modal */}
      {reportingQuestion && (
        <ReportQuestionModal
          question={reportingQuestion}
          onClose={() => setReportingQuestion(null)}
        />
      )}
    </div>
  );
};
