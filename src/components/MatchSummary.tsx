import React, { useEffect, useState, useMemo, useRef } from 'react';
import { 
  Trophy, 
  Award, 
  Flame, 
  ArrowRight, 
  ArrowLeft,
  Bookmark, 
  BookmarkCheck,
  Sparkles, 
  RotateCcw, 
  Check, 
  X, 
  Shield, 
  HelpCircle, 
  Flag,
  Target,
  Zap,
  Filter,
  CheckCircle2,
  XCircle,
  Layers,
  ChevronDown,
  ChevronUp,
  BookOpen,
  Eye,
  Share2,
  Info,
  Lightbulb,
  Crown
} from 'lucide-react';
import { MatchState, PlayerProfile, Question } from '../types';
import { useTheme } from '../contexts/ThemeContext';
import { soundManager } from '../utils/audio';
import { AdSenseUnit } from './AdSenseUnit';
import { ADSENSE_BANNER_SLOT, ADS_ENABLED } from '../services/adSenseService';
import { isAndroidCapacitor } from '../utils/platform';
import { ADMOB_BANNER_ENABLED } from '../utils/adManager';
import {
  showMatchResultBanner,
  removeNativeBanner,
  subscribeBannerHeight,
} from '../services/adMobService';
import { ReportQuestionModal } from './ReportQuestionModal';
import { ShareBattleResultModal } from './ShareBattleResultModal';
import { BattleShareData } from '../utils/shareCardGenerator';
import { resolveQuestionOptionDetails, OptionDetail } from '../utils/optionExplanations';
import { UserAvatar } from './UserAvatar';
import { resolveCardEducation } from '../utils/questionEducationResolver';
import { questionBankEngine } from '../services/questionBankEngine';
import { QuestionSolutionBreakdown } from './QuestionSolutionBreakdown';
import { ExamAppearancesBadge } from './ExamAppearancesBadge';
import { formatExamTag } from '../services/jsonPyqParser';
import { formatRepeatCount } from '../utils/questionFingerprint';

import { User as FirebaseUser } from 'firebase/auth';
import { AuthCard } from './AuthCard';
import { GuestConversionModal } from './GuestConversionModal';
import { 
  trackGuestBattleComplete, 
  trackGuestReviewClick, 
  trackGuestReviewSignupPromptView, 
  trackGuestReviewSignupPromptClose, 
  trackGuestReviewSignupClick 
} from '../services/analyticsService';
import { 
  recordBattleSignupPromptView, 
  recordBattleSignupCompleted 
} from '../services/battleAnalyticsService';

interface MatchSummaryProps {
  player: PlayerProfile;
  matchState: MatchState;
  onPlayAgain: () => void;
  onBackToLobby: () => void;
  onBookmarkQuestion: (question: Question) => void;
  onOpenAiDeepDive: (question: Question) => void;
  onNavigateToMistakes?: () => void;
  bookmarkedIds: string[];
  isPremium?: boolean;
  subscriptionHydrated?: boolean;
  currentUser?: FirebaseUser | null;
  onUserChange?: (user: FirebaseUser | null) => void;
  onOpenPremium?: () => void;
}

interface MatchQuestionReviewCardProps {
  question: Question;
  originalIndex: number;
  isCorrect: boolean;
  selectedOptionIndex: number;
  isBookmarked: boolean;
  onBookmark: (q: Question) => void;
  onOpenAiDeepDive: (q: Question) => void;
  onReport: (q: Question) => void;
}

const MatchQuestionReviewCard: React.FC<MatchQuestionReviewCardProps> = ({
  question: rawQ,
  originalIndex: idx,
  isCorrect,
  selectedOptionIndex,
  isBookmarked,
  onBookmark,
  onOpenAiDeepDive,
  onReport,
}) => {
  const { isDark } = useTheme();
  const [showMoreDetails, setShowMoreDetails] = useState<boolean>(false);

  // Resolve latest canonical question if edited after match ended (never mutates active match mid-duel)
  const q = useMemo(() => {
    const live = rawQ?.id ? questionBankEngine.getCanonicalQuestionById(rawQ.id) : null;
    return live ? { ...rawQ, ...live } : rawQ;
  }, [rawQ]);

  // Compute detailed breakdowns for all 4 options using option-keyed canonical resolver
  const optionDetails: OptionDetail[] = useMemo(() => {
    return resolveQuestionOptionDetails(q);
  }, [q]);

  // Guaranteed educational fields resolution with disambiguated word & option meanings
  const eduDetails = useMemo(() => {
    return resolveCardEducation(q);
  }, [q]);

  const examTagText = (() => {
    if (q.exam || q.year || q.tier) {
      return formatExamTag(q.exam, q.year, q.tier);
    }
    return (q.examHistory && q.examHistory.length > 0)
      ? q.examHistory.slice(0, 2).join(' • ')
      : 'Govt Exam PYQ';
  })();

  return (
    <div
      className={`${isDark ? 'rounded-xl' : 'rounded-2xl'} border p-4 sm:p-5 space-y-3.5 transition-all ${
        isDark
          ? isCorrect
            ? 'bg-[#111318] border-[#14B8A6]'
            : 'bg-[#111318] border-[#DC2626]'
          : isCorrect
            ? 'bg-white border-[#0F766E]'
            : 'bg-white border-[#B91C1C]'
      }`}
    >
      {/* Header row */}
      <div className="flex items-center justify-between gap-2 flex-wrap">
        <div className="flex items-center gap-2 flex-wrap">
          {/* Outcome badge */}
          <div
            className={`flex items-center gap-1.5 px-3 py-1 text-xs ${
              isDark
                ? `rounded-full font-semibold border ${
                    isCorrect
                      ? 'bg-[#0D2C28] text-[#2DD4BF] border-[#14B8A6]'
                      : 'bg-[#331517] text-[#F87171] border-[#DC2626]'
                  }`
                : `rounded-xl font-mono font-semibold ${
                    isCorrect
                      ? 'bg-[#F0FDFA] text-[#0F766E]'
                      : 'bg-[#FEF2F2] text-[#B91C1C]'
                  }`
            }`}
          >
            {isCorrect ? (
              <>
                <Check className={`w-3.5 h-3.5 ${isDark ? 'text-[#2DD4BF]' : 'text-[#0F766E]'}`} />
                <span>Q{idx + 1} · Correct</span>
              </>
            ) : (
              <>
                <X className={`w-3.5 h-3.5 ${isDark ? 'text-[#F87171]' : 'text-[#B91C1C]'}`} />
                <span>Q{idx + 1} · Missed</span>
              </>
            )}
          </div>

          {/* Category Badge */}
          <span
            className={
              isDark
                ? 'text-[11px] font-mono uppercase bg-[#181B22] text-[#FB923C] px-2.5 py-0.5 rounded-md border border-[#272B36] font-semibold'
                : 'text-[11px] font-mono uppercase bg-[#F3EFE9] text-[#111318] px-2.5 py-1 rounded-lg font-semibold'
            }
          >
            {q.category}
          </span>

          {/* Repeat Frequency */}
          <span
            title={q.repeatCount > 5 ? `Repeated ${q.repeatCount} times in SSC exams` : undefined}
            className={
              isDark
                ? 'inline-flex items-center gap-1 text-[11px] font-semibold bg-[#3A190A] text-[#FB923C] border border-[#8A4423] px-2.5 py-0.5 rounded-md tabular-nums'
                : 'inline-flex items-center gap-1 text-[11px] font-mono font-semibold bg-[#FEF3C7] text-[#B45309] px-2.5 py-1 rounded-xl'
            }
          >
            <Sparkles className={`w-3 h-3 shrink-0 ${isDark ? 'text-[#FB923C]' : 'text-[#B45309]'}`} />
            <span>{formatRepeatCount(q.repeatCount)} in SSC</span>
          </span>
        </div>

        {/* Action Buttons: Star/Save, Report */}
        <div className="flex items-center gap-1.5">
          {/* Bookmark/Star to Vault */}
          <button
            onClick={() => {
              if (isBookmarked) {
                soundManager.playUnsave();
              } else {
                soundManager.playWhoosh();
              }
              onBookmark(q);
            }}
            className={
              isDark
                ? `w-8 h-8 sm:w-auto sm:h-8 sm:px-2.5 rounded-full border text-xs font-semibold flex items-center justify-center gap-1.5 transition-colors cursor-pointer ${
                    isBookmarked
                      ? 'bg-[#3A190A] border-[#8A4423] text-[#FB923C]'
                      : 'bg-[#181B22] hover:bg-[#222630] border-[#272B36] text-[#9CA3AF] hover:text-white'
                  }`
                : `w-9 h-9 sm:w-auto sm:h-9 sm:px-3 rounded-full border text-xs font-semibold flex items-center justify-center gap-1.5 transition-colors cursor-pointer ${
                    isBookmarked
                      ? 'bg-[#FEF3C7] border-[#B45309]/40 text-[#B45309]'
                      : 'bg-[#F3EFE9] hover:bg-[#EAE3D8] border-transparent text-[#374151]'
                  }`
            }
            title={isBookmarked ? 'Saved in Vault' : 'Save to Mistake Vault'}
          >
            {isBookmarked ? (
              <BookmarkCheck className={`w-4 h-4 sm:w-3.5 sm:h-3.5 ${isDark ? 'text-[#FB923C]' : 'text-[#B45309]'}`} />
            ) : (
              <Bookmark className={`w-4 h-4 sm:w-3.5 sm:h-3.5 ${isDark ? 'text-[#9CA3AF]' : 'text-[#374151]'}`} />
            )}
            <span className="hidden sm:inline text-[11px]">
              {isBookmarked ? 'Saved' : 'Save'}
            </span>
          </button>

          {/* Report Question */}
          <button
            onClick={() => {
              soundManager.playTap();
              onReport(q);
            }}
            className={
              isDark
                ? 'w-8 h-8 rounded-full border border-[#272B36] bg-[#181B22] hover:bg-[#331517] hover:border-[#DC2626] text-[#9CA3AF] hover:text-[#F87171] flex items-center justify-center transition-colors cursor-pointer'
                : 'w-9 h-9 rounded-full bg-[#F3EFE9] hover:bg-[#FEF2F2] text-[#374151] hover:text-[#B91C1C] flex items-center justify-center transition-colors cursor-pointer'
            }
            title="Report discrepancy in question"
          >
            <Flag className="w-4 h-4 sm:w-3.5 sm:h-3.5" />
          </button>
        </div>
      </div>

      {/* Question Statement Box */}
      <div
        className={
          isDark
            ? 'bg-[#181B22] border border-[#272B36] rounded-xl p-3.5 sm:p-4 space-y-1.5'
            : 'bg-[#FAF8F5] border border-[#E5E0D8] rounded-2xl p-4 space-y-2'
        }
      >
        <div
          className={
            isDark
              ? 'text-[11px] font-semibold text-[#D1D5DB] uppercase tracking-wide leading-snug'
              : 'text-[11px] font-semibold text-[#374151] uppercase tracking-wide leading-snug'
          }
        >
          {q.instruction || 'Select the most appropriate option:'}
        </div>
        <h3
          className={
            isDark
              ? "font-['Domine',serif] text-lg sm:text-xl font-bold text-[#FB923C] leading-snug"
              : "font-['Domine',serif] text-lg sm:text-xl font-bold text-[#C2410C] leading-snug"
          }
        >
          "{q.wordOrPhrase}"
        </h3>
        <div className="pt-0.5">
          <ExamAppearancesBadge
            appearances={q.appearances}
            exam={q.exam}
            year={q.year}
            tier={q.tier}
            examHistory={q.examHistory}
            repeatCount={q.repeatCount}
            showRepeatCount={false}
            size="xs"
            align="left"
          />
        </div>
      </div>

      {/* 4 Options Grid (Clearly shows what was picked vs correct) */}
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
        {q.options.map((opt, optIdx) => {
          const isCorrectOpt = optIdx === q.correctIndex;
          const isUserChoice = optIdx === selectedOptionIndex;

          let optClass = isDark
            ? 'bg-[#181B22] border-[#272B36] text-white'
            : 'bg-white border-[#E5E0D8] text-[#374151]';
          let badgeIcon = (
            <span
              className={
                isDark
                  ? 'w-7 h-7 rounded-lg bg-[#111318] border border-[#272B36] text-xs font-mono font-semibold text-[#9CA3AF] flex items-center justify-center shrink-0'
                  : 'w-8 h-8 rounded-xl bg-[#F3EFE9] text-xs font-mono font-semibold text-[#374151] flex items-center justify-center shrink-0'
              }
            >
              {String.fromCharCode(65 + optIdx)}
            </span>
          );

          if (isCorrectOpt) {
            optClass = isDark
              ? 'bg-[#0D2C28] border-[#14B8A6] text-white font-semibold'
              : 'bg-[#F0FDFA] border-[#0F766E] text-[#003733] font-semibold';
            badgeIcon = (
              <span
                className={
                  isDark
                    ? 'w-7 h-7 rounded-lg bg-[#0F766E] text-white flex items-center justify-center shrink-0'
                    : 'w-8 h-8 rounded-xl bg-[#0F766E] text-white flex items-center justify-center shrink-0'
                }
              >
                <Check className="w-3.5 h-3.5 stroke-[2.75]" />
              </span>
            );
          } else if (isUserChoice && !isCorrectOpt) {
            optClass = isDark
              ? 'bg-[#331517] border-[#DC2626] text-[#FECACA] font-semibold'
              : 'bg-[#FEF2F2] border-[#B91C1C] text-[#93000A] font-semibold';
            badgeIcon = (
              <span
                className={
                  isDark
                    ? 'w-7 h-7 rounded-lg bg-[#DC2626] text-white flex items-center justify-center shrink-0'
                    : 'w-8 h-8 rounded-xl bg-[#B91C1C] text-white flex items-center justify-center shrink-0'
                }
              >
                <X className="w-3.5 h-3.5 stroke-[2.75]" />
              </span>
            );
          }

          return (
            <div
              key={optIdx}
              className={`p-3 ${isDark ? 'rounded-xl text-sm' : 'rounded-2xl text-sm'} border flex items-center justify-between gap-2.5 ${optClass}`}
            >
              <div className="flex items-center gap-2.5 min-w-0 flex-1">
                {badgeIcon}
                <span className="font-semibold break-words leading-snug flex-1">{opt}</span>
              </div>
              {isCorrectOpt && (
                <span
                  className={
                    isDark
                      ? 'text-[11px] font-semibold text-[#2DD4BF] uppercase tracking-wider shrink-0'
                      : 'text-[11px] font-mono font-semibold text-[#0F766E] uppercase tracking-wide shrink-0'
                  }
                >
                  Correct
                </span>
              )}
              {isUserChoice && !isCorrectOpt && (
                <span
                  className={
                    isDark
                      ? 'text-[11px] font-semibold text-[#F87171] uppercase tracking-wider shrink-0'
                      : 'text-[11px] font-mono font-semibold text-[#B91C1C] uppercase tracking-wide shrink-0'
                  }
                >
                  {isDark ? 'Your Choice' : 'Your Pick'}
                </span>
              )}
            </div>
          );
        })}
      </div>

      {/* Educational Explanations: Word Meaning & Morphological Insight */}
      <div
        className={
          isDark
            ? 'bg-[#181B22] rounded-xl p-3.5 border border-[#272B36] text-xs space-y-2.5'
            : 'bg-[#FAF8F5] rounded-2xl p-3.5 border border-[#E5E0D8] text-xs space-y-2.5'
        }
      >
        <QuestionSolutionBreakdown
          breakdown={eduDetails.meaningsBreakdown}
          meaning={eduDetails.meaning}
          hindiMeaning={eduDetails.hindiMeaning}
          category={q.category}
        />

        {eduDetails.exampleSentence && (
          <div
            className={`text-[11px] italic pt-1.5 border-t ${
              isDark ? 'text-[#D1D5DB] border-[#272B36]' : 'text-[#374151] border-[#E5E0D8]'
            }`}
          >
            <span className={`font-semibold not-italic ${isDark ? 'text-white' : 'text-[#111318]'}`}>Example: </span>
            "{eduDetails.exampleSentence}"
          </div>
        )}

        {/* Morphological Insight */}
        {eduDetails.rootWordInfo && (
          <div
            className={`text-[11px] p-2.5 rounded-xl flex items-start gap-2 border ${
              isDark
                ? 'text-[#D1D5DB] bg-[#0D2C28] border-[#14B8A6]/60'
                : 'text-[#003733] bg-[#F0FDFA] border-[#5EEAD4]'
            }`}
          >
            <span className={`font-semibold shrink-0 ${isDark ? 'text-[#2DD4BF]' : 'text-[#0F766E]'}`}>Morphological Insight:</span>
            <span className="leading-relaxed">{eduDetails.rootWordInfo}</span>
          </div>
        )}

        {/* Memory Hook */}
        {(q.mnemonic || eduDetails.mnemonic) && (
          <div
            className={`text-[11px] p-2.5 rounded-xl flex items-start gap-2 border ${
              isDark
                ? 'text-[#D1D5DB] bg-[#3A190A] border-[#8A4423]'
                : 'text-[#5D1800] bg-[#FEF3C7]/70 border-[#FDE68A]'
            }`}
          >
            <span className={`font-semibold shrink-0 ${isDark ? 'text-[#FB923C]' : 'text-[#B45309]'}`}>💡 Memory Hook:</span>
            <span className="leading-relaxed">{q.mnemonic || eduDetails.mnemonic}</span>
          </div>
        )}

        {/* Exam Occurrences */}
        <div className={`flex items-center gap-1.5 flex-wrap pt-0.5 text-[10px] ${isDark ? 'text-[#9CA3AF]' : 'text-[#374151]'}`}>
          <span className={`font-semibold ${isDark ? 'text-[#9CA3AF]' : 'text-[#374151]'}`}>Past SSC Papers:</span>
          {q.examHistory && q.examHistory.length > 0 ? (
            q.examHistory.map((ex, i) => (
              <span
                key={i}
                className={
                  isDark
                    ? 'bg-[#111318] border border-[#272B36] px-2 py-0.5 rounded-md text-[#D1D5DB] font-medium'
                    : 'bg-white border border-[#E5E0D8] px-2 py-0.5 rounded-md text-[#0051AF] font-semibold'
                }
              >
                🏛️ {ex}
              </span>
            ))
          ) : (
            <span
              className={
                isDark
                  ? 'bg-[#111318] border border-[#272B36] px-2 py-0.5 rounded-md text-[#D1D5DB] font-medium'
                  : 'bg-white border border-[#E5E0D8] px-2 py-0.5 rounded-md text-[#0051AF] font-semibold'
              }
            >
              🏛️ {examTagText}
            </span>
          )}
        </div>

        {/* Interactive "More" Toggle Button for 4 Options Meaning */}
        <button
          onClick={() => {
            soundManager.playTap();
            setShowMoreDetails(prev => !prev);
          }}
          className={`w-full mt-2 pt-2 border-t flex items-center justify-between text-xs transition-colors group cursor-pointer ${
            isDark
              ? `border-[#272B36] ${showMoreDetails ? 'text-[#FB923C]' : 'text-[#9CA3AF] hover:text-white'}`
              : `border-[#E5E0D8] ${showMoreDetails ? 'text-[#0051AF]' : 'text-[#374151] hover:text-[#111318]'}`
          }`}
          aria-expanded={showMoreDetails}
        >
          <div className="flex items-center gap-1.5 font-semibold text-[11px]">
            <Layers
              className={`w-3.5 h-3.5 ${
                isDark
                  ? 'text-[#FB923C]'
                  : showMoreDetails
                    ? 'text-[#0051AF]'
                    : 'text-[#B45309]'
              }`}
            />
            <span>
              {showMoreDetails
                ? 'Hide 4 Options Meaning'
                : 'Meaning of Four Options'}
            </span>
          </div>
          <div className="flex items-center gap-1 text-[10px] font-semibold">
            <span className="hidden sm:inline">{showMoreDetails ? 'Less' : 'View Deep Details'}</span>
            {showMoreDetails ? (
              <ChevronUp className={`w-3.5 h-3.5 group-hover:-translate-y-0.5 transition-transform ${isDark ? 'text-[#FB923C]' : 'text-[#0051AF]'}`} />
            ) : (
              <ChevronDown className="w-3.5 h-3.5 group-hover:translate-y-0.5 transition-transform" />
            )}
          </div>
        </button>
      </div>

      {/* Expandable: ONLY the Meaning of the 4 Options */}
      {showMoreDetails && (
        <div className="pt-1 animate-fadeIn">
          {/* Option explanations */}
          <div
            className={
              isDark
                ? 'bg-[#111318] border border-[#272B36] rounded-xl p-3 space-y-2'
                : 'bg-[#FAF8F5] border border-[#E5E0D8] rounded-2xl p-3 space-y-2'
            }
          >
            <div className={`flex items-center gap-1.5 border-b pb-1.5 min-w-0 ${isDark ? 'border-[#272B36]' : 'border-[#E5E0D8]'}`}>
              <Layers className={`w-4 h-4 shrink-0 ${isDark ? 'text-[#FB923C]' : 'text-[#B45309]'}`} aria-hidden="true" />
              <h4 className={`text-[13px] sm:text-sm font-semibold tracking-tight truncate ${isDark ? 'text-white' : 'text-[#111318]'}`}>
                Option explanations
              </h4>
            </div>

            <div className="space-y-1.5 sm:space-y-2">
              {optionDetails.map((detail, optIdx) => {
                const letter = String.fromCharCode(65 + optIdx);
                const isCorrectOptDetail = detail.isCorrect;
                const isUserChoice = selectedOptionIndex === optIdx;
                const isSelectedIncorrect = isUserChoice && !isCorrectOptDetail;

                return (
                  <div
                    key={optIdx}
                    className={`px-2.5 py-2 sm:p-2.5 rounded-xl border transition-all ${
                      isDark
                        ? isCorrectOptDetail
                          ? 'bg-[#0D2C28] border-[#14B8A6] text-white'
                          : isSelectedIncorrect
                          ? 'bg-[#331517] border-[#DC2626] text-[#FECACA]'
                          : 'bg-[#181B22] border-[#272B36] text-[#D1D5DB]'
                        : isCorrectOptDetail
                          ? 'bg-[#F0FDFA] border-[#0F766E] text-[#003733]'
                          : isSelectedIncorrect
                          ? 'bg-[#FEF2F2] border-[#B91C1C] text-[#93000A]'
                          : 'bg-white border-[#E5E0D8] text-[#374151]'
                    }`}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="flex items-start gap-2 min-w-0 flex-1">
                        <span
                          className={`mt-0.5 w-5 h-5 rounded-md font-mono text-[11px] font-semibold flex items-center justify-center border shrink-0 ${
                            isDark
                              ? isCorrectOptDetail
                                ? 'bg-[#0F766E] border-[#14B8A6] text-white'
                                : isSelectedIncorrect
                                ? 'bg-[#DC2626] border-[#DC2626] text-white'
                                : 'bg-[#111318] border-[#272B36] text-[#9CA3AF]'
                              : isCorrectOptDetail
                                ? 'bg-[#0F766E] border-[#0F766E] text-white'
                                : isSelectedIncorrect
                                ? 'bg-[#B91C1C] border-[#B91C1C] text-white'
                                : 'bg-[#F3EFE9] border-[#E5E0D8] text-[#374151]'
                          }`}
                        >
                          {letter}
                        </span>
                        <span className={`font-semibold text-[13px] sm:text-sm leading-snug break-words min-w-0 ${isDark ? 'text-white' : 'text-[#111318]'}`}>
                          {detail.option}
                        </span>
                      </div>

                      {isCorrectOptDetail ? (
                        <span
                          className={`shrink-0 mt-0.5 ${isDark ? 'text-[#2DD4BF]' : 'text-[#0F766E]'}`}
                          role="img"
                          aria-label="Correct option"
                          title="Correct option"
                        >
                          <Check className="w-4 h-4 stroke-[2.75]" aria-hidden="true" />
                        </span>
                      ) : isSelectedIncorrect ? (
                        <span
                          className={`shrink-0 mt-0.5 ${isDark ? 'text-[#F87171]' : 'text-[#B91C1C]'}`}
                          role="img"
                          aria-label="Selected incorrect option"
                          title="Selected incorrect option"
                        >
                          <X className="w-4 h-4 stroke-[2.75]" aria-hidden="true" />
                        </span>
                      ) : null}
                    </div>

                    {(detail.hindiMeaning || detail.englishMeaning || detail.mnemonicHook) && (
                      <div className="pl-7 mt-1 space-y-0.5">
                        {detail.hindiMeaning && (
                          <div className={`font-semibold text-xs leading-snug break-words ${isDark ? 'text-[#FB923C]' : 'text-[#C2410C]'}`}>
                            {detail.hindiMeaning}
                          </div>
                        )}
                        {detail.englishMeaning && (
                          <div className={`text-xs leading-snug break-words ${isDark ? 'text-[#D1D5DB]' : 'text-[#374151]'}`}>
                            {detail.englishMeaning}
                          </div>
                        )}
                        {detail.mnemonicHook && (
                          <div className={`text-[11px] flex items-start gap-1 pt-0.5 leading-snug ${isDark ? 'text-[#2DD4BF]' : 'text-[#0051AF]'}`}>
                            <Lightbulb className={`w-3 h-3 shrink-0 mt-0.5 ${isDark ? 'text-[#2DD4BF]' : 'text-[#0051AF]'}`} aria-hidden="true" />
                            <span className="break-words"><b>Hook:</b> {detail.mnemonicHook}</span>
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

export const MatchSummary: React.FC<MatchSummaryProps> = ({
  player,
  matchState,
  onPlayAgain,
  onBackToLobby,
  onBookmarkQuestion,
  onOpenAiDeepDive,
  onNavigateToMistakes,
  bookmarkedIds = [],
  isPremium = false,
  subscriptionHydrated = false,
  currentUser = null,
  onUserChange,
  onOpenPremium,
}) => {
  const { isDark } = useTheme();
  const [reportingQuestion, setReportingQuestion] = useState<Question | null>(null);
  const [showGuestReviewModal, setShowGuestReviewModal] = useState<boolean>(false);
  const [showShareModal, setShowShareModal] = useState<boolean>(false);
  const [activeTab, setActiveTab] = useState<'summary' | 'solutions'>('summary');
  const [filterType, setFilterType] = useState<'all' | 'mistakes' | 'correct'>('all');
  const [nativeBannerHeight, setNativeBannerHeight] = useState<number>(0);
  const containerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    return subscribeBannerHeight(setNativeBannerHeight);
  }, []);

  const hasActiveMatchState = Boolean(matchState);
  const matchesCompletedCount = player?.matchesPlayed || 0;
  const shouldShowNativeBanner =
    ADMOB_BANNER_ENABLED &&
    isAndroidCapacitor() &&
    subscriptionHydrated &&
    !isPremium &&
    matchesCompletedCount > 1 &&
    hasActiveMatchState &&
    activeTab === 'summary' &&
    !reportingQuestion &&
    !showShareModal &&
    !showGuestReviewModal;

  useEffect(() => {
    if (shouldShowNativeBanner) {
      showMatchResultBanner(isPremium, matchesCompletedCount, subscriptionHydrated).catch(() => {});
    } else {
      removeNativeBanner().catch(() => {});
    }

    return () => {
      removeNativeBanner().catch(() => {});
    };
  }, [shouldShowNativeBanner, isPremium, matchesCompletedCount, subscriptionHydrated]);

  if (!matchState) {
    return (
      <div className={`flex-1 min-h-0 w-full flex items-center justify-center p-4 ${isDark ? 'bg-[#0A0B0E] text-white' : 'bg-[#FAF8F5] text-[#111318]'}`}>
        <div className={`rounded-xl p-6 text-center max-w-sm w-full space-y-4 border ${isDark ? 'bg-[#111318] border-[#272B36] shadow-xl' : 'bg-white border-[#E5E0D8] shadow-sm rounded-3xl'}`}>
          <div className={`w-12 h-12 rounded-xl flex items-center justify-center mx-auto ${isDark ? 'bg-[#0D2C28] border border-[#14B8A6] text-[#2DD4BF]' : 'bg-[#F0FDFA] border border-[#E5E0D8] text-[#0F766E]'}`}>
            <Trophy className="w-6 h-6" />
          </div>
          <div className="space-y-1">
            <h2 className={`font-['Domine',serif] text-lg font-bold ${isDark ? 'text-white' : 'text-[#111318]'}`}>Match Completed</h2>
            <p className={`text-xs ${isDark ? 'text-[#9CA3AF]' : 'text-[#374151]'}`}>Your score and leaderboard LP have been safely saved.</p>
          </div>
          <button
            type="button"
            onClick={onBackToLobby}
            className={`w-full py-3 px-4 rounded-xl font-semibold text-xs active:scale-95 transition-colors cursor-pointer ${
              isDark
                ? 'bg-[#C2410C] hover:bg-[#9A3412] text-white'
                : 'bg-[#C2410C] hover:bg-[#9A3412] text-white'
            }`}
          >
            Return to Arena Lobby
          </button>
        </div>
      </div>
    );
  }

  const playerScore = typeof matchState.playerScore === 'number' ? matchState.playerScore : 0;
  const opponentScore = typeof matchState.opponentScore === 'number' ? matchState.opponentScore : 0;
  const opponent = matchState.opponent || { name: 'Opponent', avatar: '🎯', rankPoints: 1000, accuracyRate: 50 };
  const questions = Array.isArray(matchState.questions) ? matchState.questions : [];
  const playerAnswers = Array.isArray(matchState.playerAnswers) ? matchState.playerAnswers : [];

  const isWinner = playerScore > opponentScore || (matchState.finalResult?.winnerId === player?.id && playerScore >= opponentScore);
  const isDraw = !isWinner && playerScore === opponentScore;

  // Authoritative LP calculation
  const playerLpChange = isWinner ? 30 : isDraw ? 5 : -15;
  const opponentLpChange = isWinner ? -15 : isDraw ? 5 : 30;

  // Match statistics calculations
  const totalQuestions = questions.length;
  let correctCount = 0;
  let mistakeCount = 0;
  let maxCombo = 0;
  let currentCombo = 0;

  questions.forEach((_, idx) => {
    const pAns = playerAnswers[idx];
    if (pAns?.isCorrect) {
      correctCount++;
      currentCombo++;
      if (currentCombo > maxCombo) maxCombo = currentCombo;
    } else {
      mistakeCount++;
      currentCombo = 0;
    }
  });

  const accuracyPct = totalQuestions > 0 ? Math.round((correctCount / totalQuestions) * 100) : 0;

  // Track guest battle completion event for non-authenticated players
  useEffect(() => {
    try {
      if (!currentUser) {
        trackGuestBattleComplete({
          score: playerScore,
          accuracy: accuracyPct,
          result: isWinner ? 'win' : isDraw ? 'draw' : 'defeat',
        });
      }
    } catch (err) {
      console.warn('Analytics trackGuestBattleComplete notice:', err);
    }
  }, []);

  const handleReviewSolutionsClick = () => {
    try {
      soundManager.playTap();
    } catch {}
    removeNativeBanner().catch(() => {});
    if (currentUser) {
      setActiveTab('solutions');
      return;
    }

    // Guest conversion flow: Optional prompt, doesn't block review
    try {
      trackGuestReviewClick({ mistakesCount: mistakeCount });
    } catch {}
    setShowGuestReviewModal(true);
    try {
      trackGuestReviewSignupPromptView();
      recordBattleSignupPromptView(matchState.matchId, 'match_summary');
    } catch {}
  };

  const handleGuestReviewModalClose = () => {
    try {
      trackGuestReviewSignupPromptClose();
    } catch {}
    setShowGuestReviewModal(false);
    // User pressed X or dismiss: Immediately open the Solutions / Answer Review page anyway
    setActiveTab('solutions');
  };

  const handleGuestReviewModalSuccess = (user: FirebaseUser) => {
    try {
      recordBattleSignupCompleted(user.uid, user.providerData?.[0]?.providerId || 'google');
    } catch {}
    if (onUserChange) {
      onUserChange(user);
    }
    setShowGuestReviewModal(false);
    // User signed in: Preserve the battle completed and immediately open Solutions page
    setActiveTab('solutions');
  };

  // Authoritative share data package
  const shareData: BattleShareData = {
    playerName: player?.name || 'Govt Aspirant',
    playerAvatar: player?.avatar || '🎓',
    playerScore: playerScore,
    playerLpChange,
    opponentName: opponent.name || 'Opponent',
    opponentAvatar: opponent.avatar || '🎯',
    opponentScore: opponentScore,
    isWinner,
    isDraw,
    exam: matchState.examFilter || 'ALL',
    category: matchState.categoryFilter || 'mixed',
    accuracyPct,
    totalQuestions,
  };

  useEffect(() => {
    try {
      if (isWinner) {
        soundManager.playVictory();
      } else {
        soundManager.playWrong();
      }
    } catch (err) {
      console.warn('Sound play notice in MatchSummary:', err);
    }
  }, [isWinner]);

  useEffect(() => {
    const resetScroll = () => {
      if (containerRef.current) {
        containerRef.current.scrollTop = 0;
      }
      const mainEl = document.getElementById('app-main-content');
      if (mainEl) {
        mainEl.scrollTop = 0;
      }
      window.scrollTo(0, 0);
    };
    resetScroll();
    const frameId = window.requestAnimationFrame(resetScroll);
    return () => window.cancelAnimationFrame(frameId);
  }, [activeTab, filterType]);

  // Filter questions based on user selection
  const filteredQuestions = questions.map((q, idx) => {
    const pAns = playerAnswers[idx];
    return {
      question: q,
      originalIndex: idx,
      playerAnswer: pAns,
      isCorrect: pAns?.isCorrect ?? false,
      selectedOptionIndex: pAns?.selectedIndex ?? -1,
    };
  }).filter(item => {
    if (!item.question) return false;
    if (filterType === 'mistakes') return !item.isCorrect;
    if (filterType === 'correct') return item.isCorrect;
    return true;
  });

  return (
    <div
      ref={containerRef}
      className={`flex-1 min-h-0 w-full overflow-y-auto ${
        isDark ? 'bg-[#0A0B0E]' : 'bg-[#FAF8F5]'
      } ${activeTab === 'solutions' ? 'p-0' : 'px-3 sm:px-6 py-2.5 sm:py-4'}`}
    >
      {activeTab === 'summary' ? (
        <div className="max-w-2xl lg:max-w-3xl mx-auto space-y-2.5 sm:space-y-3 pb-3">
          {/* HERO RESULT CARD */}
          <div
            className={
              isDark
                ? `bg-[#111318] rounded-xl border p-3 sm:p-5 relative overflow-hidden text-center flex flex-col items-center gap-2.5 sm:gap-3.5 ${
                    isWinner
                      ? 'border-[#14B8A6]'
                      : isDraw
                      ? 'border-[#3E4454]'
                      : 'border-[#DC2626]'
                  }`
                : 'bg-white border border-[#E5E0D8] rounded-2xl p-3 sm:p-5 relative overflow-hidden text-center flex flex-col items-center gap-2.5 sm:gap-3.5'
            }
          >
            {/* Outcome Emblem & Title */}
            <div className="relative z-10 flex flex-col items-center space-y-1">
              {isDark ? (
                <div
                  className={`w-9 h-9 sm:w-11 sm:h-11 rounded-xl border flex items-center justify-center ${
                    isWinner
                      ? 'bg-[#0D2C28] border-[#14B8A6] text-[#2DD4BF]'
                      : isDraw
                      ? 'bg-[#3A190A] border-[#8A4423] text-[#FB923C]'
                      : 'bg-[#331517] border-[#DC2626] text-[#F87171]'
                  }`}
                >
                  {isWinner ? (
                    <Trophy className="w-5 h-5 sm:w-5.5 sm:h-5.5" />
                  ) : isDraw ? (
                    <Award className="w-5 h-5 sm:w-5.5 sm:h-5.5" />
                  ) : (
                    <svg
                      viewBox="0 0 24 24"
                      className="w-5 h-5 sm:w-5.5 sm:h-5.5"
                      fill="none"
                      aria-hidden="true"
                    >
                      <path
                        d="M12 21.35l-1.45-1.32C5.4 15.36 2 12.28 2 8.5 2 5.42 4.42 3 7.5 3c1.74 0 3.41.81 4.5 2.09C13.09 3.81 14.76 3 16.5 3 19.58 3 22 5.42 22 8.5c0 3.78-3.4 6.86-8.55 11.54L12 21.35z"
                        fill="currentColor"
                      />
                      <path
                        d="M12 4.5L10.2 9.5L13.8 11.5L10.8 16.5"
                        stroke="#331517"
                        strokeWidth="2.2"
                        strokeLinecap="round"
                        strokeLinejoin="round"
                      />
                    </svg>
                  )}
                </div>
              ) : (
                <div
                  className={`w-9 h-9 sm:w-11 sm:h-11 rounded-xl border border-[#E5E0D8] flex items-center justify-center ${
                    isWinner
                      ? 'bg-[#F0FDFA] text-[#0F766E]'
                      : isDraw
                      ? 'bg-[#FEF3C7] text-[#B45309]'
                      : 'bg-[#FEF2F2] text-[#B91C1C]'
                  }`}
                >
                  {isWinner ? (
                    <Trophy className="w-5 h-5 sm:w-5.5 sm:h-5.5" />
                  ) : isDraw ? (
                    <Award className="w-5 h-5 sm:w-5.5 sm:h-5.5" />
                  ) : (
                    <svg
                      viewBox="0 0 24 24"
                      className="w-5 h-5 sm:w-5.5 sm:h-5.5"
                      fill="none"
                      aria-hidden="true"
                    >
                      <path
                        d="M12 21.35l-1.45-1.32C5.4 15.36 2 12.28 2 8.5 2 5.42 4.42 3 7.5 3c1.74 0 3.41.81 4.5 2.09C13.09 3.81 14.76 3 16.5 3 19.58 3 22 5.42 22 8.5c0 3.78-3.4 6.86-8.55 11.54L12 21.35z"
                        fill="currentColor"
                      />
                      <path
                        d="M12 4.5L10.2 9.5L13.8 11.5L10.8 16.5"
                        stroke="#FEF2F2"
                        strokeWidth="2.1"
                        strokeLinecap="round"
                        strokeLinejoin="round"
                      />
                    </svg>
                  )}
                </div>
              )}

              <h1
                className={
                  isDark
                    ? `font-['Domine',serif] text-xl sm:text-2xl font-bold uppercase tracking-wider leading-none ${
                        isWinner
                          ? 'text-[#2DD4BF]'
                          : isDraw
                          ? 'text-white'
                          : 'text-[#F87171]'
                      }`
                    : `font-['Domine',serif] text-xl sm:text-2xl font-bold uppercase tracking-tight leading-none ${
                        isWinner
                          ? 'text-[#0F766E]'
                          : isDraw
                          ? 'text-[#B45309]'
                          : 'text-[#B91C1C]'
                      }`
                }
              >
                {isWinner ? 'VICTORY!' : isDraw ? 'DRAW MATCH' : 'DEFEAT'}
              </h1>

              <p
                className={
                  isDark
                    ? 'text-xs sm:text-sm text-[#D1D5DB] max-w-md mx-auto leading-snug'
                    : 'text-xs sm:text-sm text-[#374151] max-w-md mx-auto leading-snug'
                }
              >
                {isWinner
                  ? 'Splendid match! Promoted on the leaderboard.'
                  : isDraw
                  ? 'Well fought! Both aspirants scored evenly.'
                  : 'Close fight! Tap Solutions below to review PYQs.'}
              </p>
            </div>

            {/* HEAD-TO-HEAD DUEL BOX */}
            <div className="relative z-10 w-full grid grid-cols-2 gap-2.5 sm:gap-3.5 max-w-xl mx-auto items-stretch pt-2">
              {/* Player Box */}
              <div
                className={
                  isDark
                    ? 'bg-[#181B22] border border-[#8A4423] rounded-xl p-2.5 pt-4 sm:p-3.5 sm:pt-4.5 flex flex-col items-center justify-between gap-1.5 sm:gap-2 text-center relative'
                    : 'bg-[#FAF8F5] border border-[#B45309] rounded-2xl p-2.5 pt-4 sm:p-3.5 sm:pt-4.5 flex flex-col items-center justify-between gap-1.5 sm:gap-2 text-center relative'
                }
              >
                <div
                  className={
                    isDark
                      ? 'absolute -top-2.5 left-1/2 -translate-x-1/2 bg-[#C2410C] text-white text-[10px] font-semibold uppercase tracking-wider px-2.5 py-0.5 rounded-full whitespace-nowrap'
                      : 'absolute -top-2.5 left-1/2 -translate-x-1/2 bg-[#FEF3C7] border border-[#F59E0B]/40 text-[#B45309] font-mono text-[10px] font-semibold uppercase px-2.5 py-0.5 rounded-full whitespace-nowrap'
                  }
                >
                  YOU
                </div>
                <UserAvatar
                  photoURL={player?.photoURL}
                  avatar={player?.avatar || '🎓'}
                  name={player?.name || 'You'}
                  className={
                    isDark
                      ? 'w-9 h-9 sm:w-11 sm:h-11 rounded-xl bg-[#111318] border border-[#8A4423] text-white font-semibold flex items-center justify-center text-base sm:text-lg shrink-0 overflow-hidden'
                      : 'w-9 h-9 sm:w-11 sm:h-11 rounded-xl bg-[#FFF7ED] text-[#C2410C] border border-[#C2410C] flex items-center justify-center text-lg sm:text-xl shrink-0 overflow-hidden'
                  }
                />
                <div className="min-w-0 w-full">
                  <div className={isDark ? 'font-semibold text-xs sm:text-sm text-white truncate' : 'font-semibold text-xs sm:text-sm text-[#111318] truncate'}>
                    {player?.name || 'You'}
                  </div>
                </div>
                <div
                  className={
                    isDark
                      ? 'w-full bg-[#111318] border border-[#272B36] rounded-xl py-1.5 px-2 sm:py-2 sm:px-3 flex items-center justify-between gap-1 relative group/score'
                      : 'w-full bg-white border border-[#E5E0D8] rounded-xl py-1.5 px-2 sm:py-2 sm:px-3 flex items-center justify-between gap-1 relative group/score'
                  }
                >
                  <div className="w-7 sm:w-8 shrink-0" />
                  <div className="flex flex-col items-center min-w-0">
                    <div
                      className={
                        isDark
                          ? 'text-xl sm:text-2xl font-bold text-white font-mono tabular-nums tracking-tight leading-tight'
                          : 'text-xl sm:text-2xl font-bold text-[#B45309] font-mono tabular-nums tracking-tight leading-tight'
                      }
                    >
                      {playerScore}
                    </div>
                    <div
                      className={`text-[11px] font-mono tabular-nums font-semibold ${
                        isDark
                          ? playerLpChange >= 0 ? 'text-[#2DD4BF]' : 'text-[#F87171]'
                          : playerLpChange >= 0 ? 'text-[#0F766E]' : 'text-[#B91C1C]'
                      }`}
                    >
                      {playerLpChange >= 0 ? `+${playerLpChange} LP` : `${playerLpChange} LP`}
                    </div>
                  </div>

                  {/* Share2 icon button */}
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      try {
                        soundManager.playTap();
                      } catch {}
                      setShowShareModal(true);
                    }}
                    aria-label="Share result"
                    title="Share result"
                    className={
                      isDark
                        ? 'w-7 h-7 sm:w-8 sm:h-8 shrink-0 flex items-center justify-center rounded-lg bg-[#181B22] hover:bg-[#222630] border border-[#272B36] text-[#9CA3AF] hover:text-white transition-colors active:scale-90 cursor-pointer group/btn'
                        : 'w-7 h-7 sm:w-8 sm:h-8 shrink-0 flex items-center justify-center rounded-lg bg-[#F3EFE9] hover:bg-[#EAE3D8] text-[#374151] hover:text-[#111318] transition-colors active:scale-90 cursor-pointer group/btn'
                    }
                  >
                    <Share2 className="w-3.5 h-3.5 group-hover/btn:scale-110 transition-transform" />
                  </button>
                </div>
              </div>

              {/* Opponent Box */}
              <div
                className={
                  isDark
                    ? 'bg-[#181B22] border border-[#272B36] rounded-xl p-2.5 pt-4 sm:p-3.5 sm:pt-4.5 flex flex-col items-center justify-between gap-1.5 sm:gap-2 text-center relative'
                    : 'bg-[#FAF8F5] border border-[#E5E0D8] rounded-2xl p-2.5 pt-4 sm:p-3.5 sm:pt-4.5 flex flex-col items-center justify-between gap-1.5 sm:gap-2 text-center relative'
                }
              >
                <div
                  className={
                    isDark
                      ? 'absolute -top-2.5 left-1/2 -translate-x-1/2 bg-[#111318] border border-[#3E4454] text-[#D1D5DB] text-[10px] font-semibold uppercase tracking-wider px-2.5 py-0.5 rounded-full whitespace-nowrap'
                      : 'absolute -top-2.5 left-1/2 -translate-x-1/2 bg-[#F3EFE9] border border-[#E5E0D8] text-[#374151] font-mono text-[10px] font-semibold uppercase px-2.5 py-0.5 rounded-full whitespace-nowrap'
                  }
                >
                  OPPONENT
                </div>
                <UserAvatar
                  photoURL={'photoURL' in opponent ? opponent.photoURL : undefined}
                  avatar={opponent.avatar || '🎯'}
                  name={opponent.name || 'Opponent'}
                  className={
                    isDark
                      ? 'w-9 h-9 sm:w-11 sm:h-11 rounded-xl bg-[#3A190A] border border-[#8A4423] text-[#FB923C] font-semibold flex items-center justify-center text-base sm:text-lg shrink-0 overflow-hidden'
                      : 'w-9 h-9 sm:w-11 sm:h-11 rounded-xl bg-[#FEF3C7] text-[#B45309] border border-[#B45309] flex items-center justify-center text-lg sm:text-xl shrink-0 overflow-hidden'
                  }
                />
                <div className="min-w-0 w-full">
                  <div className={isDark ? 'font-semibold text-xs sm:text-sm text-white truncate' : 'font-semibold text-xs sm:text-sm text-[#111318] truncate'}>
                    {opponent.name || 'Opponent'}
                  </div>
                </div>
                <div
                  className={
                    isDark
                      ? 'w-full bg-[#111318] border border-[#272B36] rounded-xl py-1.5 px-2 sm:py-2 sm:px-3 flex flex-col items-center'
                      : 'w-full bg-white border border-[#E5E0D8] rounded-xl py-1.5 px-2 sm:py-2 sm:px-3 flex flex-col items-center'
                  }
                >
                  <div
                    className={
                      isDark
                        ? 'text-xl sm:text-2xl font-bold text-[#FB923C] font-mono tabular-nums tracking-tight leading-tight'
                        : 'text-xl sm:text-2xl font-bold text-[#B45309] font-mono tabular-nums tracking-tight leading-tight'
                    }
                  >
                    {opponentScore}
                  </div>
                  <div
                    className={`text-[11px] font-mono tabular-nums font-semibold ${
                      isDark
                        ? opponentLpChange >= 0 ? 'text-[#2DD4BF]' : 'text-[#F87171]'
                        : opponentLpChange >= 0 ? 'text-[#0F766E]' : 'text-[#B91C1C]'
                    }`}
                  >
                    {opponentLpChange >= 0 ? `+${opponentLpChange} LP` : `${opponentLpChange} LP`}
                  </div>
                </div>
              </div>
            </div>

            {/* MATCH METRICS 3-COLUMN GRID */}
            <div className="relative z-10 w-full grid grid-cols-3 gap-2 sm:gap-2.5 max-w-xl mx-auto items-stretch">
              <div
                className={
                  isDark
                    ? 'h-full bg-[#181B22] border border-[#272B36] rounded-xl p-2 sm:p-2.5 flex flex-col items-center justify-center gap-0.5 text-center min-w-0'
                    : 'bg-[#FAF8F5] border border-[#E5E0D8] rounded-2xl p-2 sm:p-2.5 flex flex-col items-center justify-center gap-0.5 text-center min-w-0'
                }
              >
                <div
                  className={
                    isDark
                      ? 'text-[10px] sm:text-[11px] font-semibold text-[#9CA3AF] uppercase tracking-wider flex items-center justify-center gap-1'
                      : 'text-[10px] sm:text-[11px] font-semibold text-[#374151] uppercase tracking-wider'
                  }
                >
                  {isDark && <Target className="w-3 h-3 text-[#FB923C] shrink-0 hidden sm:inline" />}
                  <span>Accuracy</span>
                </div>
                <div
                  className={
                    isDark
                      ? 'text-base sm:text-lg font-bold text-white font-mono tabular-nums'
                      : 'text-base sm:text-lg font-bold text-[#0051AF] font-mono tabular-nums'
                  }
                >
                  {accuracyPct}%
                </div>
                <div className={isDark ? 'text-[10px] sm:text-[11px] text-[#9CA3AF] tabular-nums' : 'text-[10px] sm:text-[11px] font-medium text-[#374151] tabular-nums'}>
                  {correctCount}/{totalQuestions} Correct
                </div>
              </div>

              <div
                className={
                  isDark
                    ? 'h-full bg-[#181B22] border border-[#272B36] rounded-xl p-2 sm:p-2.5 flex flex-col items-center justify-center gap-0.5 text-center min-w-0'
                    : 'bg-[#FAF8F5] border border-[#E5E0D8] rounded-2xl p-2 sm:p-2.5 flex flex-col items-center justify-center gap-0.5 text-center min-w-0'
                }
              >
                <div
                  className={
                    isDark
                      ? 'text-[10px] sm:text-[11px] font-semibold text-[#9CA3AF] uppercase tracking-wider flex items-center justify-center gap-1'
                      : 'text-[10px] sm:text-[11px] font-semibold text-[#374151] uppercase tracking-wider'
                  }
                >
                  {isDark && <Zap className="w-3 h-3 text-[#FB923C] shrink-0 hidden sm:inline" />}
                  <span>Max Streak</span>
                </div>
                <div
                  className={
                    isDark
                      ? 'text-base sm:text-lg font-bold text-[#FB923C] font-mono tabular-nums'
                      : 'text-base sm:text-lg font-bold text-[#B45309] font-mono tabular-nums'
                  }
                >
                  {maxCombo}x
                </div>
                <div className={isDark ? 'text-[10px] sm:text-[11px] text-[#9CA3AF]' : 'text-[10px] sm:text-[11px] font-medium text-[#374151]'}>
                  Combo
                </div>
              </div>

              {/* Solution Launcher Tile (Sleek Black) */}
              <button
                type="button"
                onClick={handleReviewSolutionsClick}
                id="match-summary-solution-tile"
                className={
                  isDark
                    ? 'h-full bg-[#050608] hover:bg-[#10131A] border border-[#3E4454] rounded-xl p-2 sm:p-2.5 flex flex-col items-center justify-center gap-0.5 text-center transition-colors active:scale-95 group cursor-pointer min-w-0'
                    : 'h-full bg-[#0B0D12] hover:bg-[#171B24] border border-[#0B0D12] rounded-2xl p-2 sm:p-2.5 flex flex-col items-center justify-center gap-0.5 text-center transition-colors active:scale-95 group cursor-pointer min-w-0'
                }
              >
                <div className="text-[10px] sm:text-[11px] font-semibold text-[#D1C7B8] uppercase tracking-wider flex items-center justify-center gap-1">
                  <span>Solutions</span>
                  <ArrowRight className="w-3 h-3 text-[#FB923C] group-hover:translate-x-0.5 transition-transform shrink-0" />
                </div>
                <div className="text-base sm:text-lg font-bold text-white font-mono tabular-nums flex items-center justify-center gap-0.5">
                  <span>{totalQuestions} PYQs</span>
                </div>
                <div
                  className={`text-[10px] sm:text-[11px] font-semibold tabular-nums ${
                    mistakeCount > 0 ? 'text-[#FB923C]' : 'text-[#2DD4BF]'
                  }`}
                >
                  {mistakeCount > 0 ? `${mistakeCount} Mistakes` : '100% Correct'}
                </div>
              </button>
            </div>
          </div>

          {/* PRIMARY ACTION BUTTONS (Play Next Match & Lobby) */}
          <div className="grid grid-cols-2 gap-2.5 sm:gap-3 max-w-xl mx-auto">
            <button
              type="button"
              onClick={() => {
                soundManager.playTap();
                removeNativeBanner().catch(() => {});
                onPlayAgain();
              }}
              className={
                isDark
                  ? 'bg-white hover:bg-[#E5E7EB] text-[#0A0B0E] font-semibold py-2.5 sm:py-3.5 px-3 sm:px-4 rounded-xl flex items-center justify-center gap-1.5 sm:gap-2 text-xs sm:text-sm transition-colors active:scale-[0.98] cursor-pointer whitespace-nowrap'
                  : 'bg-[#C2410C] hover:bg-[#9A3412] text-white font-semibold py-2.5 sm:py-3.5 px-3 sm:px-4 rounded-xl flex items-center justify-center gap-1.5 sm:gap-2 text-xs sm:text-sm transition-colors active:scale-[0.98] cursor-pointer whitespace-nowrap'
              }
            >
              <RotateCcw className="w-3.5 h-3.5 sm:w-4 sm:h-4 shrink-0" />
              <span>PLAY NEXT MATCH</span>
            </button>

            <button
              type="button"
              onClick={() => {
                soundManager.playTap();
                removeNativeBanner().catch(() => {});
                onBackToLobby();
              }}
              className={
                isDark
                  ? 'bg-[#111318] hover:bg-[#181B22] text-white font-semibold py-2.5 sm:py-3.5 px-3 sm:px-4 rounded-xl border border-[#272B36] flex items-center justify-center gap-1.5 sm:gap-2 text-xs sm:text-sm transition-colors active:scale-[0.98] cursor-pointer whitespace-nowrap'
                  : 'bg-white hover:bg-[#F3EFE9] text-[#111318] font-semibold py-2.5 sm:py-3.5 px-3 sm:px-4 rounded-xl border border-[#E5E0D8] flex items-center justify-center gap-1.5 sm:gap-2 text-xs sm:text-sm transition-colors active:scale-[0.98] cursor-pointer whitespace-nowrap'
              }
            >
              <span>RETURN TO LOBBY</span>
              <ArrowRight className="w-3.5 h-3.5 sm:w-4 sm:h-4 shrink-0" />
            </button>
          </div>

          {/* AdSense Unit (Omitted after first duel for clean onboarding & retention, gated by ADS_ENABLED) */}
          {ADS_ENABLED && !isPremium && player.matchesPlayed > 1 && (
            <div className="pt-1 max-w-xl mx-auto">
              <AdSenseUnit slotId={ADSENSE_BANNER_SLOT} format="horizontal" isPremium={isPremium} />
            </div>
          )}

          {/* Reserved layout space for native Android AdMob adaptive banner (collapses to 0 when unavailable/hidden) */}
          {shouldShowNativeBanner && nativeBannerHeight > 0 && (
            <div
              id="admob-match-result-spacer"
              aria-hidden="true"
              className="w-full shrink-0"
              style={{ height: `${nativeBannerHeight + 16}px` }}
            />
          )}
        </div>
      ) : (
        /* ========================================================
           VIEW 2: DEDICATED SOLUTION & MNEMONICS PAGE
           ======================================================== */
        <div className="min-h-full flex flex-col animate-fadeIn">
          {/* Top Navigation & Fast Action Header */}
          <div
            className={
              isDark
                ? 'sticky top-0 z-30 w-full bg-[#111318] border-b border-[#272B36]'
                : 'sticky top-0 z-30 w-full bg-[#FAF8F5]/95 border-b border-[#E5E0D8] backdrop-blur-md'
            }
          >
            <div className="max-w-3xl lg:max-w-4xl mx-auto px-3 sm:px-6 py-2 sm:py-2.5 space-y-2">
              <div className="flex items-center justify-between gap-2">
                <button
                  type="button"
                  onClick={() => {
                    soundManager.playTap();
                    setActiveTab('summary');
                  }}
                  className={
                    isDark
                      ? 'px-2.5 py-1.5 rounded-full bg-[#181B22] hover:bg-[#222630] text-[#D1D5DB] hover:text-white border border-[#272B36] text-xs font-semibold inline-flex items-center gap-1 transition-colors cursor-pointer active:scale-95 shrink-0'
                      : 'px-3 py-1.5 rounded-full bg-white hover:bg-[#F3EFE9] text-[#111318] border border-[#E5E0D8] text-xs font-semibold inline-flex items-center gap-1 transition-colors cursor-pointer active:scale-95 shrink-0'
                  }
                >
                  <ArrowLeft className="w-3.5 h-3.5" />
                  <span>Back to Result</span>
                </button>

                <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
                  <button
                    type="button"
                    onClick={() => {
                      soundManager.playTap();
                      onPlayAgain();
                    }}
                    className={
                      isDark
                        ? 'bg-white hover:bg-[#E5E7EB] text-[#0A0B0E] font-semibold px-3 sm:px-3.5 py-1.5 rounded-xl text-xs flex items-center justify-center gap-1 active:scale-95 cursor-pointer transition-colors'
                        : 'bg-[#C2410C] hover:bg-[#9A3412] text-white font-semibold px-3 sm:px-3.5 py-1.5 rounded-full text-xs flex items-center justify-center gap-1 active:scale-95 cursor-pointer transition-colors'
                    }
                  >
                    <RotateCcw className="w-3 h-3 sm:w-3.5 sm:h-3.5" />
                    <span>Play Next</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => {
                      soundManager.playTap();
                      onBackToLobby();
                    }}
                    className={
                      isDark
                        ? 'bg-[#181B22] hover:bg-[#222630] text-white border border-[#272B36] font-semibold px-3 sm:px-3.5 py-1.5 rounded-xl text-xs flex items-center justify-center gap-1 active:scale-95 cursor-pointer transition-colors'
                        : 'bg-white hover:bg-[#F3EFE9] text-[#111318] border border-[#E5E0D8] font-semibold px-3 sm:px-3.5 py-1.5 rounded-full text-xs flex items-center justify-center gap-1 active:scale-95 cursor-pointer transition-colors'
                    }
                  >
                    <span>Lobby</span>
                    <ArrowRight className="w-3 h-3 sm:w-3.5 sm:h-3.5" />
                  </button>
                </div>
              </div>

              {/* Compact Title + Score */}
              <div className="flex items-center justify-between gap-2">
                <h2
                  className={
                    isDark
                      ? "font-['Domine',serif] text-base sm:text-lg font-bold text-white leading-tight"
                      : "font-['Domine',serif] text-base sm:text-lg font-bold text-[#111318] leading-tight"
                  }
                >
                  Match Solutions
                </h2>

                <div
                  className={
                    isDark
                      ? 'inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-[#181B22] border border-[#272B36] font-mono text-xs tabular-nums shrink-0'
                      : 'inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-white border border-[#E5E0D8] font-mono text-xs tabular-nums shrink-0'
                  }
                >
                  <span className={isDark ? 'text-white font-semibold' : 'text-[#111318] font-semibold'}>
                    {matchState.playerScore}
                  </span>
                  <span className={isDark ? 'text-[#9CA3AF]' : 'text-[#6B7280]'}>vs</span>
                  <span className={isDark ? 'text-[#FB923C] font-semibold' : 'text-[#C2410C] font-semibold'}>
                    {matchState.opponentScore}
                  </span>
                </div>
              </div>

              {/* Filter Tabs Bar */}
              <div
                className={
                  isDark
                    ? 'grid grid-cols-3 gap-1 bg-[#181B22] p-1 rounded-xl border border-[#272B36]'
                    : 'grid grid-cols-3 gap-1 bg-[#F3EFE9] p-1 rounded-2xl border border-[#E5E0D8]'
                }
              >
                <button
                  type="button"
                  onClick={() => {
                    soundManager.playTap();
                    setFilterType('all');
                  }}
                  className={
                    isDark
                      ? `px-2 py-1.5 rounded-lg text-xs font-semibold transition-colors flex items-center justify-center gap-1.5 cursor-pointer tabular-nums ${
                          filterType === 'all'
                            ? 'bg-[#3A190A] text-white border border-[#8A4423]'
                            : 'text-[#D1D5DB] hover:text-white border border-transparent'
                        }`
                      : `px-2 py-1.5 rounded-xl text-xs font-semibold transition-all flex items-center justify-center gap-1.5 cursor-pointer ${
                          filterType === 'all'
                            ? 'bg-white text-[#111318] border border-[#E5E0D8] shadow-xs'
                            : 'text-[#374151] hover:text-[#111318] border border-transparent'
                        }`
                  }
                >
                  <span>All ({totalQuestions})</span>
                </button>

                <button
                  type="button"
                  onClick={() => {
                    soundManager.playTap();
                    setFilterType('mistakes');
                  }}
                  className={
                    isDark
                      ? `px-2 py-1.5 rounded-lg text-xs font-semibold transition-colors flex items-center justify-center gap-1.5 cursor-pointer tabular-nums ${
                          filterType === 'mistakes'
                            ? 'bg-[#3A190A] text-white border border-[#8A4423]'
                            : 'text-[#D1D5DB] hover:text-white border border-transparent'
                        }`
                      : `px-2 py-1.5 rounded-xl text-xs font-semibold transition-all flex items-center justify-center gap-1.5 cursor-pointer ${
                          filterType === 'mistakes'
                            ? 'bg-white text-[#111318] border border-[#E5E0D8] shadow-xs'
                            : 'text-[#374151] hover:text-[#111318] border border-transparent'
                        }`
                  }
                >
                  <XCircle className={`w-3.5 h-3.5 shrink-0 ${isDark ? 'text-[#F87171]' : 'text-[#B91C1C]'}`} />
                  <span>Mistakes ({mistakeCount})</span>
                </button>

                <button
                  type="button"
                  onClick={() => {
                    soundManager.playTap();
                    setFilterType('correct');
                  }}
                  className={
                    isDark
                      ? `px-2 py-1.5 rounded-lg text-xs font-semibold transition-colors flex items-center justify-center gap-1.5 cursor-pointer tabular-nums ${
                          filterType === 'correct'
                            ? 'bg-[#3A190A] text-white border border-[#8A4423]'
                            : 'text-[#D1D5DB] hover:text-white border border-transparent'
                        }`
                      : `px-2 py-1.5 rounded-xl text-xs font-semibold transition-all flex items-center justify-center gap-1.5 cursor-pointer ${
                          filterType === 'correct'
                            ? 'bg-white text-[#111318] border border-[#E5E0D8] shadow-xs'
                            : 'text-[#374151] hover:text-[#111318] border border-transparent'
                        }`
                  }
                >
                  <CheckCircle2 className={`w-3.5 h-3.5 shrink-0 ${isDark ? 'text-[#2DD4BF]' : 'text-[#0F766E]'}`} />
                  <span>Correct ({correctCount})</span>
                </button>
              </div>
            </div>
          </div>

          {/* Questions List: Centered Cards with rich visual breakdown */}
          <div className="flex-1 max-w-3xl lg:max-w-4xl w-full mx-auto px-3 sm:px-6 py-3 sm:py-4 space-y-3.5 pb-12">
            {filteredQuestions.length === 0 ? (
              <div
                className={
                  isDark
                    ? 'bg-[#111318] border border-[#272B36] rounded-xl p-10 text-center space-y-3'
                    : 'bg-white border border-[#E5E0D8] rounded-2xl p-10 text-center space-y-3'
                }
              >
                <div
                  className={
                    isDark
                      ? 'w-14 h-14 rounded-xl bg-[#0D2C28] border border-[#14B8A6] flex items-center justify-center mx-auto text-2xl'
                      : 'w-14 h-14 rounded-2xl bg-[#F0FDFA] border border-[#0F766E]/30 flex items-center justify-center mx-auto text-2xl'
                  }
                >
                  🎉
                </div>
                <div className={isDark ? "font-['Domine',serif] font-bold text-lg text-white" : "font-['Domine',serif] font-bold text-lg text-[#111318]"}>
                  No questions match this filter
                </div>
                <p className={`text-xs max-w-sm mx-auto ${isDark ? 'text-[#9CA3AF]' : 'text-[#374151]'}`}>
                  {filterType === 'mistakes'
                    ? 'Great job! You had zero mistakes in this category.'
                    : 'Switch filters to inspect the other questions from this match.'}
                </p>
                <button
                  onClick={() => setFilterType('all')}
                  className={
                    isDark
                      ? 'bg-[#C2410C] hover:bg-[#9A3412] text-white px-4 py-2 rounded-xl text-xs font-semibold cursor-pointer transition-colors'
                      : 'bg-[#C2410C] hover:bg-[#9A3412] text-white px-4 py-2 rounded-xl text-xs font-semibold cursor-pointer transition-colors'
                  }
                >
                  View All Questions
                </button>
              </div>
            ) : (
              filteredQuestions.map(({ question: q, originalIndex: idx, isCorrect, selectedOptionIndex }) => (
                <MatchQuestionReviewCard
                  key={q.id || `match-q-${idx}`}
                  question={q}
                  originalIndex={idx}
                  isCorrect={isCorrect}
                  selectedOptionIndex={selectedOptionIndex}
                  isBookmarked={bookmarkedIds.includes(q.id)}
                  onBookmark={onBookmarkQuestion}
                  onOpenAiDeepDive={onOpenAiDeepDive}
                  onReport={(questionToReport) => setReportingQuestion(questionToReport)}
                />
              ))
            )}

            {/* Bottom Action Bar in Solution view */}
            <div className="pt-4 flex flex-col sm:flex-row items-center justify-center gap-3">
              <button
                onClick={() => {
                  soundManager.playTap();
                  onPlayAgain();
                }}
                className={
                  isDark
                    ? 'w-full sm:w-auto bg-white hover:bg-[#E5E7EB] text-[#0A0B0E] font-semibold px-6 py-3.5 rounded-xl flex items-center justify-center gap-2 text-sm transition-colors active:scale-95 cursor-pointer'
                    : 'w-full sm:w-auto bg-[#C2410C] hover:bg-[#9A3412] text-white font-semibold px-6 py-3.5 rounded-xl flex items-center justify-center gap-2 text-sm transition-colors active:scale-95 cursor-pointer'
                }
              >
                <RotateCcw className="w-4 h-4" />
                <span>PLAY NEXT MATCH</span>
              </button>

              {mistakeCount > 0 && onNavigateToMistakes && (
                <button
                  onClick={() => {
                    soundManager.playTap();
                    onNavigateToMistakes();
                  }}
                  className={
                    isDark
                      ? 'w-full sm:w-auto bg-[#331517] hover:bg-[#451A1D] text-[#F87171] font-semibold px-6 py-3.5 rounded-xl border border-[#DC2626] flex items-center justify-center gap-2 text-sm transition-colors active:scale-95 cursor-pointer'
                      : 'w-full sm:w-auto bg-[#FEF2F2] hover:bg-[#FEE2E2] text-[#B91C1C] font-semibold px-6 py-3.5 rounded-xl border border-[#B91C1C]/40 flex items-center justify-center gap-2 text-sm transition-colors active:scale-95 cursor-pointer'
                  }
                >
                  <BookOpen className={`w-4 h-4 ${isDark ? 'text-[#F87171]' : 'text-[#B91C1C]'}`} />
                  <span>MISTAKE VAULT ({mistakeCount})</span>
                </button>
              )}

              <button
                onClick={() => {
                  soundManager.playTap();
                  onBackToLobby();
                }}
                className={
                  isDark
                    ? 'w-full sm:w-auto bg-[#111318] hover:bg-[#181B22] text-white font-semibold px-6 py-3.5 rounded-xl border border-[#272B36] flex items-center justify-center gap-2 text-sm transition-colors active:scale-95 cursor-pointer'
                    : 'w-full sm:w-auto bg-white hover:bg-[#F3EFE9] text-[#111318] font-semibold px-6 py-3.5 rounded-xl border border-[#E5E0D8] flex items-center justify-center gap-2 text-sm transition-colors active:scale-95 cursor-pointer'
                }
              >
                <span>RETURN TO LOBBY</span>
                <ArrowRight className="w-4 h-4" />
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Report Question Modal */}
      {reportingQuestion && (
        <ReportQuestionModal
          question={reportingQuestion}
          userName={player.name}
          onClose={() => setReportingQuestion(null)}
        />
      )}

      {/* Share Battle Result Modal */}
      {showShareModal && (
        <ShareBattleResultModal
          data={shareData}
          onClose={() => setShowShareModal(false)}
        />
      )}

      {/* Guest-to-Sign-In Optional Conversion Modal on Review Answers */}
      <GuestConversionModal
        isOpen={showGuestReviewModal}
        variant="battle_review"
        stats={{
          score: matchState.playerScore,
          mistakeCount,
          accuracy: accuracyPct,
        }}
        onClose={handleGuestReviewModalClose}
        onSuccess={handleGuestReviewModalSuccess}
        onGoogleClick={trackGuestReviewSignupClick}
      />
    </div>
  );
};
