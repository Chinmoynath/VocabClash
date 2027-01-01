import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  Bookmark,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  ChevronUp,
  Copy,
  Lightbulb,
  LogIn,
  RotateCcw,
  Share2,
  Sparkles,
  Target,
  Trophy,
  X,
  XCircle,
  AlertTriangle,
} from 'lucide-react';
import { Question } from '../types';
import { questionBankEngine } from '../services/questionBankEngine';
import {
  SHAREABLE_CHALLENGE_COUNT,
  SafeUtmParams,
  buildChallengeShareUrl,
  clearStoredChallengeProgress,
  isEligibleVerifiedChallengeQuestion,
  loadStoredChallengeProgress,
  resolveShareableChallenge,
  saveStoredChallengeProgress,
  trackChallengeEvent,
} from '../services/shareableChallengeService';
import { resolveCardEducation } from '../utils/questionEducationResolver';
import { resolveQuestionOptionDetails } from '../utils/optionExplanations';
import { getAdaptiveQuestionTextClass } from '../utils/questionTypography';
import { soundManager } from '../utils/audio';
import { ExamAppearancesBadge } from './ExamAppearancesBadge';
import { QuestionSolutionBreakdown } from './QuestionSolutionBreakdown';
import { recordQuestionAttempt } from '../utils/userStatsManager';

interface ChallengeAnswerRecord {
  questionId: string;
  selectedOption: number;
  isCorrect: boolean;
}

interface ShareableChallengeViewProps {
  token: string;
  utmParams?: SafeUtmParams;
  isGuest: boolean;
  bookmarkedIds?: string[];
  onBookmarkQuestion?: (q: Question) => void;
  onContinuePyqPractice: () => void;
  onOpenSignIn: () => void;
  onOpenFreshChallenge: (newToken: string) => void;
  onExitChallenge: () => void;
}

async function copyTextWithFallback(text: string): Promise<'copy_link' | 'fallback_copy' | null> {
  try {
    if (typeof navigator !== 'undefined' && navigator.clipboard && navigator.clipboard.writeText) {
      await navigator.clipboard.writeText(text);
      return 'copy_link';
    }
  } catch {
    // fall through to textarea fallback
  }

  try {
    const el = document.createElement('textarea');
    el.value = text;
    el.setAttribute('readonly', 'true');
    el.style.position = 'fixed';
    el.style.opacity = '0';
    document.body.appendChild(el);
    el.select();
    const ok = document.execCommand('copy');
    document.body.removeChild(el);
    return ok ? 'fallback_copy' : null;
  } catch {
    return null;
  }
}

export const ShareableChallengeView: React.FC<ShareableChallengeViewProps> = ({
  token,
  utmParams,
  isGuest,
  bookmarkedIds = [],
  onBookmarkQuestion,
  onContinuePyqPractice,
  onOpenSignIn,
  onOpenFreshChallenge,
  onExitChallenge,
}) => {
  const [bankRevision, setBankRevision] = useState(0);
  const [copiedBanner, setCopiedBanner] = useState<string | null>(null);
  const [showDetailedExplanations, setShowDetailedExplanations] = useState(false);
  const [expandedReviewIndex, setExpandedReviewIndex] = useState<number | null>(0);
  const [syncSettled, setSyncSettled] = useState<boolean>(() => {
    try {
      return Boolean(questionBankEngine.getCacheSyncDebugState().cacheHydrated);
    } catch {
      return false;
    }
  });
  const viewedTokenRef = useRef<string | null>(null);
  const completedTokenRef = useRef<string | null>(null);

  // Subscribe to targeted canonical edits / hides / syncs (zero extra Firestore reads)
  useEffect(() => {
    return questionBankEngine.subscribeToQuestionUpdates(() => {
      setBankRevision((prev) => prev + 1);
      if (questionBankEngine.getCacheSyncDebugState().cacheHydrated) {
        setSyncSettled(true);
      }
    });
  }, []);

  // Resolve challenge strictly from cached canonical bank (never substitutes missing/hidden IDs)
  const resolved = useMemo(() => {
    return resolveShareableChallenge(
      token,
      (id) => questionBankEngine.getCanonicalQuestionById(id),
      () => questionBankEngine.getPlayablePool('mixed').filter(isEligibleVerifiedChallengeQuestion)
    );
  }, [token, bankRevision]);

  // For fresh guests with a cold cache, wait on the engine's existing hydration/sync
  // (reuses hydrationPromise, 10m TTL, in-flight lock, and offline guard — zero extra full-bank fetches).
  useEffect(() => {
    if (resolved.status === 'ready' || resolved.status === 'invalid') {
      setSyncSettled(true);
      return;
    }
    const cacheState = questionBankEngine.getCacheSyncDebugState();
    if (cacheState.cacheHydrated || (typeof navigator !== 'undefined' && navigator.onLine === false)) {
      setSyncSettled(true);
      return;
    }

    let cancelled = false;
    const timeoutId = setTimeout(() => {
      if (!cancelled) setSyncSettled(true);
    }, 8000);

    questionBankEngine
      .refreshFromFirestore(false)
      .catch(() => {
        // Offline or network failure — fall through honestly to unavailable/partial state
      })
      .finally(() => {
        clearTimeout(timeoutId);
        if (!cancelled) {
          setBankRevision((prev) => prev + 1);
          setSyncSettled(true);
        }
      });

    return () => {
      cancelled = true;
      clearTimeout(timeoutId);
    };
  }, [token, resolved.status]);

  const isHydratingChallenge =
    !syncSettled &&
    resolved.status !== 'ready' &&
    resolved.status !== 'invalid';

  const initialStored = useMemo(() => loadStoredChallengeProgress(token), [token]);

  const [phase, setPhase] = useState<'intro' | 'playing' | 'summary'>(() => {
    if (initialStored && initialStored.phase) {
      return initialStored.phase;
    }
    return 'intro';
  });

  const [currentIndex, setCurrentIndex] = useState<number>(() => {
    if (initialStored && typeof initialStored.currentIndex === 'number') {
      return Math.max(0, initialStored.currentIndex);
    }
    return 0;
  });

  const [answers, setAnswers] = useState<ChallengeAnswerRecord[]>(() => {
    return initialStored?.answers || [];
  });

  const [selectedOption, setSelectedOption] = useState<number | null>(null);
  const [isAnswered, setIsAnswered] = useState<boolean>(false);

  // Reset cleanly when token changes
  const lastTokenRef = useRef<string>(token);
  useEffect(() => {
    if (lastTokenRef.current === token) return;
    lastTokenRef.current = token;
    const stored = loadStoredChallengeProgress(token);
    setPhase(stored?.phase || 'intro');
    setCurrentIndex(stored?.currentIndex || 0);
    setAnswers(stored?.answers || []);
    setSelectedOption(null);
    setIsAnswered(false);
    setShowDetailedExplanations(false);
    setExpandedReviewIndex(0);
    setCopiedBanner(null);
  }, [token]);

  // Restore answered state for current index after refresh
  useEffect(() => {
    if (phase !== 'playing' || resolved.questions.length === 0) return;
    const safeIdx = Math.min(currentIndex, resolved.questions.length - 1);
    const activeQ = resolved.questions[safeIdx];
    if (!activeQ) return;
    const existing = answers.find((a) => a.questionId === activeQ.id);
    if (existing) {
      setSelectedOption(existing.selectedOption);
      setIsAnswered(true);
    } else {
      setSelectedOption(null);
      setIsAnswered(false);
    }
    setShowDetailedExplanations(false);
  }, [phase, currentIndex, resolved.questions]);

  // Persist progress per token in sessionStorage
  useEffect(() => {
    if (!token || resolved.status === 'invalid') return;
    saveStoredChallengeProgress({
      token,
      phase,
      currentIndex,
      answers,
      updatedAt: Date.now(),
    });
  }, [token, phase, currentIndex, answers, resolved.status]);

  // Fire challenge_view once per token after cold-cache hydration settles (or immediately if ready/invalid)
  useEffect(() => {
    if (!token || isHydratingChallenge || viewedTokenRef.current === token) return;
    viewedTokenRef.current = token;
    trackChallengeEvent('challenge_view', {
      tokenType: resolved.tokenType,
      status: resolved.status,
      questionCount: resolved.expectedCount,
      availableCount: resolved.questions.length,
      missingCount: resolved.missingIds.length,
      isGuest,
      utm: utmParams,
    });
  }, [token, isHydratingChallenge, resolved.tokenType, resolved.status, resolved.questions.length, resolved.missingIds.length, isGuest, utmParams]);

  const safeCurrentIndex = resolved.questions.length > 0
    ? Math.min(currentIndex, resolved.questions.length - 1)
    : 0;
  const currentQ = resolved.questions[safeCurrentIndex] || null;

  const optionDetails = useMemo(() => {
    if (!currentQ) return [];
    return resolveQuestionOptionDetails(currentQ);
  }, [currentQ]);

  const eduDetails = useMemo(() => {
    if (!currentQ) return null;
    return resolveCardEducation(currentQ);
  }, [currentQ]);

  const score = useMemo(
    () => answers.filter((a) => a.isCorrect).length,
    [answers]
  );
  const totalPlayable = resolved.questions.length;
  const accuracy = totalPlayable > 0 ? Math.round((score / totalPlayable) * 100) : 0;
  const isCurrentBookmarked = currentQ ? bookmarkedIds.includes(currentQ.id) : false;

  const handleStart = () => {
    if (resolved.questions.length === 0) return;
    soundManager.playTap();
    setPhase('playing');
    setCurrentIndex(0);
    trackChallengeEvent('challenge_start', {
      tokenType: resolved.tokenType,
      status: resolved.status,
      questionCount: resolved.expectedCount,
      availableCount: resolved.questions.length,
      missingCount: resolved.missingIds.length,
      isGuest,
      utm: utmParams,
    });
  };

  const handleSelectOption = (idx: number) => {
    if (isAnswered || !currentQ) return;
    const isCorrect = idx === currentQ.correctIndex;
    setSelectedOption(idx);
    setIsAnswered(true);

    if (isCorrect) {
      soundManager.playCorrect();
    } else {
      soundManager.playWrong();
    }

    // Update local attempt record only (zero extra Firestore writes)
    try {
      recordQuestionAttempt({
        isCorrect,
        category: currentQ.category,
        pyqPoints: isCorrect ? 10 : -2,
        questionId: currentQ.id,
        conceptKey: currentQ.wordOrPhrase || currentQ.memoryKey || currentQ.conceptKey,
        source: 'practice',
      });
    } catch {
      // safe non-blocking local stats write
    }

    setAnswers((prev) => {
      const filtered = prev.filter((a) => a.questionId !== currentQ.id);
      return [
        ...filtered,
        { questionId: currentQ.id, selectedOption: idx, isCorrect },
      ];
    });
  };

  const handleNext = () => {
    soundManager.playTap();
    if (safeCurrentIndex + 1 >= totalPlayable) {
      setPhase('summary');
      const finalScore = answers.filter((a) => a.isCorrect).length;
      const finalAccuracy = totalPlayable > 0 ? Math.round((finalScore / totalPlayable) * 100) : 0;
      if (completedTokenRef.current !== token) {
        completedTokenRef.current = token;
        trackChallengeEvent('challenge_complete', {
          tokenType: resolved.tokenType,
          status: resolved.status,
          questionCount: resolved.expectedCount,
          availableCount: totalPlayable,
          missingCount: resolved.missingIds.length,
          score: finalScore,
          accuracy: finalAccuracy,
          isGuest,
          utm: utmParams,
        });
      }
      return;
    }
    setCurrentIndex(safeCurrentIndex + 1);
  };

  const handleRetrySameChallenge = () => {
    soundManager.playTap();
    clearStoredChallengeProgress(token);
    setAnswers([]);
    setCurrentIndex(0);
    setSelectedOption(null);
    setIsAnswered(false);
    setShowDetailedExplanations(false);
    completedTokenRef.current = null;
    setPhase('playing');
  };

  const handleShare = async (shareType: 'challenge' | 'score') => {
    soundManager.playTap();
    const url = buildChallengeShareUrl(token, utmParams);
    const title = 'VocabClash 5-Question PYQ Challenge';
    const text =
      shareType === 'score'
        ? `I scored ${score}/${totalPlayable} on this VocabClash 5-Question PYQ Challenge! Can you beat my score on the exact same 5 verified questions?`
        : 'Take this 5-question verified govt exam vocabulary challenge on VocabClash — same 5 questions, instant score!';

    if (typeof navigator !== 'undefined' && typeof navigator.share === 'function') {
      try {
        await navigator.share({ title, text, url });
        trackChallengeEvent('challenge_share', {
          tokenType: resolved.tokenType,
          questionCount: resolved.expectedCount,
          availableCount: totalPlayable,
          score: shareType === 'score' ? score : undefined,
          accuracy: shareType === 'score' ? accuracy : undefined,
          shareMethod: 'native',
          shareType,
          isGuest,
          utm: utmParams,
        });
        setCopiedBanner('Shared successfully!');
        setTimeout(() => setCopiedBanner(null), 2600);
        return;
      } catch (err: any) {
        if (err?.name === 'AbortError') return;
        // Fall through to copy link fallback
      }
    }

    const method = await copyTextWithFallback(url);
    if (method) {
      trackChallengeEvent('challenge_share', {
        tokenType: resolved.tokenType,
        questionCount: resolved.expectedCount,
        availableCount: totalPlayable,
        score: shareType === 'score' ? score : undefined,
        accuracy: shareType === 'score' ? accuracy : undefined,
        shareMethod: method,
        shareType,
        isGuest,
        utm: utmParams,
      });
      setCopiedBanner('Challenge link copied!');
      setTimeout(() => setCopiedBanner(null), 2600);
    } else {
      setCopiedBanner('Copy failed — please copy the URL from your browser bar.');
      setTimeout(() => setCopiedBanner(null), 3500);
    }
  };

  // Top Header shared across all challenge states
  const renderHeader = () => (
    <div className="flex items-center justify-between gap-2 pb-1">
      <button
        type="button"
        onClick={() => {
          soundManager.playTap();
          onExitChallenge();
        }}
        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-white dark:bg-[#111318] border border-[#E5E0D8] dark:border-[#272B36] text-xs font-bold text-[#374151] dark:text-[#D1D5DB] hover:bg-[#F3EFE9] dark:hover:bg-[#181B22] transition-colors cursor-pointer"
      >
        <ArrowLeft className="w-3.5 h-3.5" />
        <span>Home</span>
      </button>

      <div className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-[#FFF7ED] dark:bg-[#3A190A] border border-[#FDBA74] dark:border-[#8A4423] text-[10px] font-extrabold uppercase tracking-wider text-[#9A3412] dark:text-[#FB923C]">
        <Target className="w-3 h-3" />
        <span>5-Q PYQ Challenge</span>
      </div>

      {resolved.status === 'ready' || resolved.status === 'partial' ? (
        <button
          type="button"
          onClick={() => handleShare(phase === 'summary' ? 'score' : 'challenge')}
          className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl bg-white dark:bg-[#111318] border border-[#E5E0D8] dark:border-[#272B36] text-xs font-bold text-[#C2410C] dark:text-[#FB923C] hover:bg-[#FFF7ED] dark:hover:bg-[#3A190A] transition-colors cursor-pointer"
          aria-label="Share challenge link"
        >
          <Share2 className="w-3.5 h-3.5" />
          <span className="hidden xs:inline">Share</span>
        </button>
      ) : (
        <div className="w-12" />
      )}
    </div>
  );

  // Loading state while cold guest cache/cloud sync settles (uses existing engine hydration)
  if (isHydratingChallenge) {
    return (
      <div className="max-w-xl mx-auto space-y-4 py-2 px-1">
        {renderHeader()}
        <div
          className="bg-white dark:bg-[#111318] border border-[#E5E0D8] dark:border-[#272B36] rounded-3xl p-8 text-center space-y-3 shadow-[0_1px_3px_rgba(15,23,42,0.04)] dark:shadow-none"
          role="status"
          aria-live="polite"
        >
          <div className="w-10 h-10 rounded-full border-2 border-[#C2410C]/25 border-t-[#C2410C] dark:border-[#FB923C]/25 dark:border-t-[#FB923C] animate-spin mx-auto" />
          <div className="space-y-1">
            <h1 className="text-base font-extrabold text-[#111318] dark:text-white">
              Loading 5-Question Challenge...
            </h1>
            <p className="text-xs text-[#6B7280] dark:text-[#9CA3AF]">
              Fetching the exact verified PYQs for this shared link.
            </p>
          </div>
        </div>
      </div>
    );
  }

  // Invalid / Unavailable challenge states (NEVER silently substitutes different questions)
  if (resolved.status === 'invalid' || resolved.status === 'unavailable') {
    const isInvalid = resolved.status === 'invalid';
    return (
      <div className="max-w-xl mx-auto space-y-4 py-2 px-1">
        {renderHeader()}
        <div className="bg-white dark:bg-[#111318] border border-[#E5E0D8] dark:border-[#272B36] rounded-3xl p-6 text-center space-y-4 shadow-[0_1px_3px_rgba(15,23,42,0.04)] dark:shadow-none">
          <div className="w-12 h-12 rounded-2xl bg-[#FEF2F2] dark:bg-[#331517] border border-[#FCA5A5] dark:border-[#DC2626] flex items-center justify-center mx-auto text-[#B91C1C] dark:text-[#F87171]">
            <AlertTriangle className="w-6 h-6" />
          </div>
          <div className="space-y-1.5">
            <h1 className="text-lg font-extrabold text-[#111318] dark:text-white">
              {isInvalid ? 'Invalid Challenge Link' : 'Challenge Unavailable'}
            </h1>
            <p className="text-sm text-[#374151] dark:text-[#9CA3AF] leading-relaxed">
              {isInvalid
                ? 'This shared challenge link is malformed or incomplete. No questions were substituted.'
                : 'Some or all questions in this shared challenge were removed, hidden, or are not available offline yet. We do not silently replace shared challenge questions.'}
            </p>
          </div>
          <div className="flex flex-col sm:flex-row gap-2.5 justify-center pt-1">
            <button
              type="button"
              onClick={onContinuePyqPractice}
              className="px-5 py-2.5 rounded-xl bg-[#C2410C] hover:bg-[#9A3412] text-white text-sm font-bold transition-all cursor-pointer flex items-center justify-center gap-1.5"
            >
              <span>Continue PYQ Practice</span>
              <ChevronRight className="w-4 h-4" />
            </button>
            <button
              type="button"
              onClick={onExitChallenge}
              className="px-5 py-2.5 rounded-xl bg-[#FAF8F5] dark:bg-[#181B22] border border-[#E5E0D8] dark:border-[#272B36] text-[#111318] dark:text-[#D1D5DB] text-sm font-bold hover:bg-[#F3EFE9] dark:hover:bg-[#222630] transition-all cursor-pointer flex items-center justify-center gap-1.5"
            >
              <span>Back to Home</span>
            </button>
          </div>
        </div>
      </div>
    );
  }

  // Intro screen (instant guest start, zero login/onboarding gate)
  if (phase === 'intro') {
    return (
      <div className="max-w-xl mx-auto space-y-4 py-2 px-1">
        {renderHeader()}

        {copiedBanner && (
          <div className="bg-[#F0FDFA] dark:bg-[#0D2C28] border border-[#5EEAD4] dark:border-[#14B8A6] text-[#0F766E] dark:text-[#2DD4BF] px-3.5 py-2 rounded-xl text-xs font-bold text-center">
            {copiedBanner}
          </div>
        )}

        <div className="bg-white dark:bg-[#111318] border border-[#E5E0D8] dark:border-[#272B36] rounded-3xl p-5 sm:p-7 space-y-5 shadow-[0_1px_3px_rgba(15,23,42,0.04)] dark:shadow-none">
          <div className="text-center space-y-2.5">
            <div className="w-14 h-14 rounded-2xl bg-[#FFF7ED] dark:bg-[#3A190A] border border-[#FDBA74] dark:border-[#8A4423] flex items-center justify-center mx-auto text-[#C2410C] dark:text-[#FB923C]">
              <Trophy className="w-7 h-7" />
            </div>
            <h1 className="text-xl sm:text-2xl font-black text-[#111318] dark:text-white tracking-tight">
              {totalPlayable}-Question PYQ Vocab Challenge
            </h1>
            <p className="text-xs sm:text-sm text-[#374151] dark:text-[#9CA3AF] leading-relaxed max-w-md mx-auto">
              Every visitor to this link answers the exact same verified previous-year questions in the same order. Play instantly — no login needed.
            </p>
          </div>

          {resolved.status === 'partial' && (
            <div className="rounded-xl bg-[#FEF3C7] dark:bg-[#2E2008] border border-[#FDE68A] dark:border-[#92400E] p-3 text-xs text-[#92400E] dark:text-[#FBBF24] flex items-start gap-2">
              <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
              <span>
                {resolved.missingIds.length} of {SHAREABLE_CHALLENGE_COUNT} original questions are unavailable or hidden and were not replaced. You can play the remaining {totalPlayable} verified questions or start a fresh 5-question challenge.
              </span>
            </div>
          )}

          <div className="grid grid-cols-3 gap-2 text-center">
            <div className="rounded-2xl bg-[#FAF8F5] dark:bg-[#181B22] border border-[#E5E0D8] dark:border-[#272B36] p-3">
              <div className="text-lg font-daybreak-mono font-black text-[#C2410C] dark:text-[#FB923C]">
                {totalPlayable}
              </div>
              <div className="text-[10px] font-bold uppercase tracking-wider text-[#6B7280] dark:text-[#9CA3AF]">
                Verified PYQs
              </div>
            </div>
            <div className="rounded-2xl bg-[#FAF8F5] dark:bg-[#181B22] border border-[#E5E0D8] dark:border-[#272B36] p-3">
              <div className="text-lg font-daybreak-mono font-black text-[#0F766E] dark:text-[#2DD4BF]">
                Same
              </div>
              <div className="text-[10px] font-bold uppercase tracking-wider text-[#6B7280] dark:text-[#9CA3AF]">
                Exact Order
              </div>
            </div>
            <div className="rounded-2xl bg-[#FAF8F5] dark:bg-[#181B22] border border-[#E5E0D8] dark:border-[#272B36] p-3">
              <div className="text-lg font-daybreak-mono font-black text-[#111318] dark:text-[#FBBF24]">
                ~2 min
              </div>
              <div className="text-[10px] font-bold uppercase tracking-wider text-[#6B7280] dark:text-[#9CA3AF]">
                Quick Play
              </div>
            </div>
          </div>

          <div className="space-y-2.5 pt-1">
            <button
              type="button"
              id="start-shareable-challenge-button"
              onClick={handleStart}
              className="w-full py-3.5 px-5 rounded-2xl bg-[#C2410C] hover:bg-[#9A3412] active:scale-[0.99] text-white font-bold text-sm shadow-sm transition-all cursor-pointer flex items-center justify-center gap-2"
            >
              <span>Start Challenge ({totalPlayable} Questions)</span>
              <ChevronRight className="w-4 h-4" />
            </button>

            <div className="flex flex-col sm:flex-row gap-2">
              <button
                type="button"
                onClick={onContinuePyqPractice}
                className="flex-1 py-2.5 px-4 rounded-xl bg-[#FAF8F5] dark:bg-[#181B22] border border-[#E5E0D8] dark:border-[#272B36] text-[#374151] dark:text-[#D1D5DB] font-bold text-xs hover:bg-[#F3EFE9] dark:hover:bg-[#222630] transition-colors cursor-pointer"
              >
                Explore PYQ Drill Instead
              </button>
            </div>
          </div>
        </div>
      </div>
    );
  }

  // Summary / Score screen
  if (phase === 'summary') {
    const wrongCount = Math.max(0, totalPlayable - score);
    const points = score * 10 - wrongCount * 2;

    return (
      <div className="max-w-2xl mx-auto space-y-4 py-2 px-1 pb-10">
        {renderHeader()}

        {copiedBanner && (
          <div className="bg-[#F0FDFA] dark:bg-[#0D2C28] border border-[#5EEAD4] dark:border-[#14B8A6] text-[#0F766E] dark:text-[#2DD4BF] px-3.5 py-2 rounded-xl text-xs font-bold text-center">
            {copiedBanner}
          </div>
        )}

        <div className="bg-white dark:bg-[#111318] border border-[#E5E0D8] dark:border-[#272B36] rounded-3xl p-5 sm:p-6 text-center space-y-4 shadow-[0_1px_3px_rgba(15,23,42,0.04)] dark:shadow-none">
          <div className="w-14 h-14 rounded-2xl bg-[#FFF7ED] dark:bg-[#3A190A] border border-[#FDBA74] dark:border-[#8A4423] flex items-center justify-center mx-auto text-[#C2410C] dark:text-[#FB923C]">
            <Trophy className="w-7 h-7" />
          </div>

          <div className="space-y-1">
            <div className="text-[11px] font-extrabold uppercase tracking-wider text-[#C2410C] dark:text-[#FB923C]">
              Challenge Complete
            </div>
            <h1 className="text-3xl sm:text-4xl font-daybreak-mono font-black text-[#111318] dark:text-white tabular-nums">
              {score} / {totalPlayable}
            </h1>
            <p className="text-xs sm:text-sm text-[#374151] dark:text-[#9CA3AF]">
              {accuracy}% accuracy • {points >= 0 ? `+${points}` : points} pts
            </p>
          </div>

          <div className="grid grid-cols-2 gap-2.5 max-w-xs mx-auto">
            <div className="rounded-2xl bg-[#F0FDFA] dark:bg-[#0D2C28] border border-[#5EEAD4] dark:border-[#14B8A6] p-3">
              <div className="text-lg font-daybreak-mono font-black text-[#0F766E] dark:text-[#2DD4BF] tabular-nums">
                {score}
              </div>
              <div className="text-[10px] font-bold uppercase text-[#0F766E] dark:text-[#2DD4BF] flex items-center justify-center gap-1">
                <CheckCircle2 className="w-3 h-3" /> Correct
              </div>
            </div>
            <div className="rounded-2xl bg-[#FEF2F2] dark:bg-[#331517] border border-[#FCA5A5] dark:border-[#DC2626] p-3">
              <div className="text-lg font-daybreak-mono font-black text-[#B91C1C] dark:text-[#F87171] tabular-nums">
                {wrongCount}
              </div>
              <div className="text-[10px] font-bold uppercase text-[#B91C1C] dark:text-[#F87171] flex items-center justify-center gap-1">
                <XCircle className="w-3 h-3" /> Mistakes
              </div>
            </div>
          </div>

          <div className="flex flex-col sm:flex-row gap-2.5 pt-1">
            <button
              type="button"
              id="share-challenge-score-button"
              onClick={() => handleShare('score')}
              className="flex-1 py-3 px-4 rounded-2xl bg-[#C2410C] hover:bg-[#9A3412] text-white font-bold text-xs sm:text-sm cursor-pointer flex items-center justify-center gap-1.5 transition-all"
            >
              <Share2 className="w-4 h-4" />
              <span>Share Score &amp; Challenge</span>
            </button>
            <button
              type="button"
              onClick={() => handleShare('challenge')}
              className="sm:w-auto py-3 px-4 rounded-2xl bg-[#FFF7ED] dark:bg-[#3A190A] border border-[#FDBA74] dark:border-[#8A4423] text-[#9A3412] dark:text-[#FB923C] font-bold text-xs sm:text-sm cursor-pointer flex items-center justify-center gap-1.5 transition-all"
            >
              <Copy className="w-3.5 h-3.5" />
              <span>Copy Link</span>
            </button>
          </div>

          <div className="flex flex-col sm:flex-row gap-2 pt-1">
            <button
              type="button"
              onClick={onContinuePyqPractice}
              className="flex-1 py-2.5 px-4 rounded-xl bg-[#0F766E] hover:bg-[#0D625B] text-white font-bold text-xs cursor-pointer flex items-center justify-center gap-1.5"
            >
              <span>Continue PYQ Practice</span>
              <ChevronRight className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onClick={handleRetrySameChallenge}
              className="py-2.5 px-4 rounded-xl bg-[#FAF8F5] dark:bg-[#181B22] border border-[#E5E0D8] dark:border-[#272B36] text-[#374151] dark:text-[#D1D5DB] font-bold text-xs cursor-pointer flex items-center justify-center gap-1.5"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              <span>Retry</span>
            </button>
          </div>

          {isGuest && (
            <button
              type="button"
              onClick={() => {
                soundManager.playTap();
                onOpenSignIn();
              }}
              className="w-full py-2.5 px-4 rounded-xl bg-[#FAF8F5] dark:bg-[#181B22] border border-dashed border-[#C2410C]/50 dark:border-[#8A4423] text-[#9A3412] dark:text-[#FB923C] font-bold text-xs hover:bg-[#FFF7ED] dark:hover:bg-[#3A190A] transition-colors cursor-pointer flex items-center justify-center gap-1.5"
            >
              <LogIn className="w-3.5 h-3.5" />
              <span>Sign in (optional) to save progress &amp; sync across devices</span>
            </button>
          )}
        </div>

        {/* Corrections & Explanations Review */}
        <div className="space-y-2.5">
          <h2 className="text-xs font-extrabold uppercase tracking-wider text-[#6B7280] dark:text-[#9CA3AF] px-1">
            Review &amp; Explanations
          </h2>
          {resolved.questions.map((q, idx) => {
            const ans = answers.find((a) => a.questionId === q.id);
            const isCorrect = Boolean(ans?.isCorrect);
            const edu = resolveCardEducation(q);
            const isExpanded = expandedReviewIndex === idx;
            return (
              <div
                key={q.id}
                className="bg-white dark:bg-[#111318] border border-[#E5E0D8] dark:border-[#272B36] rounded-2xl overflow-hidden"
              >
                <button
                  type="button"
                  onClick={() => setExpandedReviewIndex(isExpanded ? null : idx)}
                  className="w-full px-3.5 py-3 flex items-center justify-between gap-2 text-left cursor-pointer hover:bg-[#FAF8F5] dark:hover:bg-[#181B22] transition-colors"
                >
                  <div className="flex items-center gap-2.5 min-w-0">
                    <span
                      className={`w-6 h-6 rounded-lg flex items-center justify-center text-xs font-bold shrink-0 ${
                        isCorrect
                          ? 'bg-[#0F766E] text-white'
                          : 'bg-[#B91C1C] text-white'
                      }`}
                    >
                      {isCorrect ? <Check className="w-3.5 h-3.5 stroke-[3]" /> : <X className="w-3.5 h-3.5 stroke-[3]" />}
                    </span>
                    <div className="min-w-0">
                      <div className="text-sm font-daybreak-serif font-bold text-[#111318] dark:text-white truncate">
                        Q{idx + 1}. {q.wordOrPhrase}
                      </div>
                      <div className="text-[11px] text-[#6B7280] dark:text-[#9CA3AF] truncate">
                        Answer: <span className="font-semibold text-[#0F766E] dark:text-[#2DD4BF]">{q.options[q.correctIndex]}</span>
                        {ans && !isCorrect && (
                          <> · Yours: <span className="font-semibold text-[#B91C1C] dark:text-[#F87171]">{q.options[ans.selectedOption]}</span></>
                        )}
                      </div>
                    </div>
                  </div>
                  {isExpanded ? (
                    <ChevronUp className="w-4 h-4 text-[#6B7280] shrink-0" />
                  ) : (
                    <ChevronDown className="w-4 h-4 text-[#6B7280] shrink-0" />
                  )}
                </button>
                {isExpanded && (
                  <div className="px-3.5 pb-3.5 pt-1 space-y-2.5 border-t border-[#E5E0D8] dark:border-[#272B36]">
                    <QuestionSolutionBreakdown
                      breakdown={edu.meaningsBreakdown}
                      meaning={edu.meaning}
                      hindiMeaning={edu.hindiMeaning}
                      rootWordInfo={edu.rootWordInfo}
                      category={q.category}
                      variant="warm"
                    />
                    {edu.mnemonic && (
                      <div className="text-xs text-[#374151] dark:text-[#D1D5DB] bg-[#FAF8F5] dark:bg-[#181B22] border border-[#E5E0D8] dark:border-[#272B36] rounded-xl p-2.5 flex items-start gap-1.5">
                        <Lightbulb className="w-3.5 h-3.5 text-[#D97706] shrink-0 mt-0.5" />
                        <span><b className="text-[#111318] dark:text-[#FB923C]">Hook:</b> {edu.mnemonic}</span>
                      </div>
                    )}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </div>
    );
  }

  // Playing screen (reuses existing VocabClash PYQ card, options, and explanation components)
  if (!currentQ) return null;
  const progressPct = totalPlayable > 0 ? Math.round(((safeCurrentIndex + (isAnswered ? 1 : 0)) / totalPlayable) * 100) : 0;

  return (
    <div className="max-w-2xl mx-auto space-y-3 py-2 px-1 pb-24">
      {renderHeader()}

      {copiedBanner && (
        <div className="bg-[#F0FDFA] dark:bg-[#0D2C28] border border-[#5EEAD4] dark:border-[#14B8A6] text-[#0F766E] dark:text-[#2DD4BF] px-3 py-1.5 rounded-xl text-xs font-bold text-center">
          {copiedBanner}
        </div>
      )}

      {/* Progress Bar */}
      <div className="bg-white dark:bg-[#111318] border border-[#E5E0D8] dark:border-[#272B36] rounded-xl px-3 py-2 space-y-1.5">
        <div className="flex items-center justify-between text-xs font-bold">
          <span className="text-[#C2410C] dark:text-[#FB923C]">
            Question {safeCurrentIndex + 1} of {totalPlayable}
          </span>
          <span className="text-[#0F766E] dark:text-[#2DD4BF] font-daybreak-mono tabular-nums">
            Score: {score}/{totalPlayable}
          </span>
        </div>
        <div className="w-full h-1.5 bg-[#E5E0D8] dark:bg-[#272B36] rounded-full overflow-hidden">
          <div
            className="h-full bg-[#C2410C] dark:bg-[#FB923C] rounded-full transition-all duration-300"
            style={{ width: `${progressPct}%` }}
          />
        </div>
      </div>

      {/* Question Card */}
      <div className="bg-white dark:bg-[#111318] border border-[#E5E0D8] dark:border-[#272B36] rounded-2xl p-4 sm:p-5 text-center space-y-2 shadow-[0_1px_2px_rgba(15,23,42,0.04)] dark:shadow-none">
        <p className={`${getAdaptiveQuestionTextClass(currentQ.instruction || 'Select the correct option:', 'compact')} font-medium text-[#374151] dark:text-[#D1D5DB]`}>
          {currentQ.instruction || 'Select the correct option:'}
        </p>
        <h2 className={`${getAdaptiveQuestionTextClass(currentQ.wordOrPhrase)} font-daybreak-serif font-bold text-[#111318] dark:text-[#FBBF24] break-words`}>
          “{currentQ.wordOrPhrase}”
        </h2>
        <div className="pt-0.5 flex items-center justify-center">
          <ExamAppearancesBadge
            appearances={currentQ.appearances}
            exam={currentQ.exam}
            year={currentQ.year}
            tier={currentQ.tier}
            examHistory={currentQ.examHistory}
            repeatCount={currentQ.repeatCount}
            showRepeatCount={true}
            size="xs"
          />
        </div>
      </div>

      {/* 4 Options (no meanings shown before answering) */}
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
        {currentQ.options.map((option, idx) => {
          const isSelected = selectedOption === idx;
          const isCorrect = idx === currentQ.correctIndex;
          const inlineMeaning = isAnswered ? (optionDetails[idx]?.englishMeaning || '').trim() : '';

          let style =
            'bg-white border-[#E5E0D8] text-[#111318] hover:border-[#D1C7B8] hover:bg-[#FAF8F5] dark:bg-[#111318] dark:border-[#272B36] dark:text-white dark:hover:bg-[#181B22] cursor-pointer';
          let badgeStyle =
            'bg-[#F3EFE9] border-[#E5E0D8] text-[#374151] dark:bg-[#181B22] dark:border-[#272B36] dark:text-[#9CA3AF]';

          if (isAnswered) {
            if (isCorrect) {
              style = 'bg-[#F0FDFA] border-[#0F766E] text-[#003733] font-bold dark:bg-[#0D2C28] dark:border-[#14B8A6] dark:text-white';
              badgeStyle = 'bg-[#0F766E] border-[#0F766E] text-white dark:bg-[#111318] dark:border-[#14B8A6] dark:text-[#2DD4BF]';
            } else if (isSelected) {
              style = 'bg-[#FEF2F2] border-[#B91C1C] text-[#93000A] font-bold dark:bg-[#331517] dark:border-[#DC2626] dark:text-white';
              badgeStyle = 'bg-[#B91C1C] border-[#B91C1C] text-white dark:bg-[#111318] dark:border-[#DC2626] dark:text-[#F87171]';
            } else {
              style = 'bg-white border-[#E5E0D8] text-[#374151] dark:bg-[#111318] dark:border-[#272B36] dark:text-white';
            }
          }

          return (
            <button
              key={idx}
              type="button"
              disabled={isAnswered}
              onClick={() => handleSelectOption(idx)}
              className={`w-full min-h-[50px] py-2.5 px-3 rounded-2xl border text-left flex ${isAnswered ? 'items-start' : 'items-center'} justify-between gap-2 transition-all ${style}`}
            >
              <div className="flex items-start gap-2.5 min-w-0 flex-1">
                <span className={`w-8 h-8 rounded-lg border text-xs font-daybreak-mono flex items-center justify-center font-semibold shrink-0 mt-0.5 ${badgeStyle}`}>
                  {String.fromCharCode(65 + idx)}
                </span>
                <div className="min-w-0 flex-1">
                  <span className="block text-[15px] font-semibold break-words leading-snug">{option}</span>
                  {inlineMeaning && (
                    <span className="block mt-1 text-xs font-normal leading-snug opacity-85 break-words">
                      {inlineMeaning}
                    </span>
                  )}
                </div>
              </div>
              {isAnswered && isCorrect && (
                <Check className="w-4 h-4 text-[#0F766E] dark:text-[#2DD4BF] shrink-0 mt-1 stroke-[2.75]" />
              )}
              {isAnswered && isSelected && !isCorrect && (
                <X className="w-4 h-4 text-[#B91C1C] dark:text-[#F87171] shrink-0 mt-1 stroke-[2.75]" />
              )}
            </button>
          );
        })}
      </div>

      {/* Post-Answer Insight Card + Collapsed Detailed Explanations */}
      {isAnswered && eduDetails && (
        <div className="space-y-2.5">
          <div className="bg-white dark:bg-[#111318] border border-[#E5E0D8] dark:border-[#272B36] rounded-2xl p-3.5 space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-bold text-[#111318] dark:text-[#FBBF24]">
                Learning Insight
              </span>
              {onBookmarkQuestion && (
                <button
                  type="button"
                  onClick={() => onBookmarkQuestion(currentQ)}
                  className={`px-2.5 py-1 rounded-lg border text-[11px] font-bold flex items-center gap-1 cursor-pointer ${
                    isCurrentBookmarked
                      ? 'bg-[#FFF7ED] border-[#C2410C]/40 text-[#C2410C] dark:bg-[#3A190A] dark:border-[#8A4423] dark:text-[#FB923C]'
                      : 'bg-white border-[#E5E0D8] text-[#374151] dark:bg-[#181B22] dark:border-[#272B36] dark:text-[#D1D5DB]'
                  }`}
                >
                  <Bookmark className={`w-3 h-3 ${isCurrentBookmarked ? 'fill-current' : ''}`} />
                  <span>{isCurrentBookmarked ? 'Saved' : 'Save'}</span>
                </button>
              )}
            </div>
            <QuestionSolutionBreakdown
              breakdown={eduDetails.meaningsBreakdown}
              meaning={eduDetails.meaning}
              hindiMeaning={eduDetails.hindiMeaning}
              rootWordInfo={eduDetails.rootWordInfo}
              category={currentQ.category}
              variant="warm"
            />
            {eduDetails.mnemonic && (
              <div className="text-xs text-[#374151] dark:text-[#D1D5DB] pt-1.5 border-t border-[#E5E0D8] dark:border-[#272B36] flex items-start gap-1.5">
                <Lightbulb className="w-3.5 h-3.5 text-[#D97706] shrink-0 mt-0.5" />
                <span><b className="text-[#111318] dark:text-[#FB923C]">Hook:</b> {eduDetails.mnemonic}</span>
              </div>
            )}
          </div>

          <div className="bg-white dark:bg-[#111318] border border-[#E5E0D8] dark:border-[#272B36] rounded-2xl overflow-hidden">
            <button
              type="button"
              onClick={() => setShowDetailedExplanations((prev) => !prev)}
              className="w-full px-3.5 py-2.5 flex items-center justify-between text-xs font-bold text-[#111318] dark:text-white cursor-pointer"
              aria-expanded={showDetailedExplanations}
            >
              <span>Detailed Explanations</span>
              {showDetailedExplanations ? (
                <ChevronUp className="w-4 h-4 text-[#6B7280]" />
              ) : (
                <ChevronDown className="w-4 h-4 text-[#6B7280]" />
              )}
            </button>
            {showDetailedExplanations && (
              <div className="px-3.5 pb-3.5 space-y-2 border-t border-[#E5E0D8] dark:border-[#272B36] pt-2.5 text-xs">
                {eduDetails.exampleSentence && (
                  <p className="italic text-[#374151] dark:text-[#9CA3AF]">
                    <span className="font-semibold not-italic text-[#6B7280]">Example: </span>“{eduDetails.exampleSentence}”
                  </p>
                )}
                {optionDetails.map((d, i) => (
                  <div key={i} className="p-2 rounded-xl bg-[#FAF8F5] dark:bg-[#181B22] border border-[#E5E0D8] dark:border-[#272B36]">
                    <div className="font-bold text-[#111318] dark:text-white">
                      {String.fromCharCode(65 + i)}. {d.option}
                      {d.isCorrect && <span className="ml-1.5 text-[#0F766E] dark:text-[#2DD4BF]">(Correct)</span>}
                    </div>
                    {d.hindiMeaning && <div className="text-[#C2410C] dark:text-[#FBBF24]">{d.hindiMeaning}</div>}
                    {d.englishMeaning && <div className="text-[#374151] dark:text-[#D1D5DB]">{d.englishMeaning}</div>}
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Sticky Next Question CTA on mobile */}
          <div className="sticky bottom-3 z-20 pt-1">
            <button
              type="button"
              id="challenge-next-button"
              onClick={handleNext}
              className="w-full py-3.5 px-4 rounded-2xl bg-[#C2410C] hover:bg-[#9A3412] text-white font-bold text-sm shadow-lg flex items-center justify-center gap-2 cursor-pointer transition-all"
            >
              <span>
                {safeCurrentIndex + 1 >= totalPlayable ? 'See Final Score' : 'Next Question'}
              </span>
              <ChevronRight className="w-4 h-4" />
            </button>
          </div>
        </div>
      )}
    </div>
  );
};
