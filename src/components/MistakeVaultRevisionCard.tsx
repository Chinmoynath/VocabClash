import React, { useState } from 'react';
import { Question, SavedWord } from '../types';
import { buildMistakeVaultRevisionItem, NormalizedMistakeVaultItem } from '../utils/mistakeVaultCardResolver';
import { formatRepeatCount } from '../utils/questionFingerprint';
import { Star, Bookmark, Trash2, Flag, ChevronDown, ChevronUp, CheckCircle2, Lightbulb } from 'lucide-react';

interface MistakeVaultRevisionCardProps {
  item: SavedWord;
  onToggleBookmark: (questionId: string) => void;
  onDelete: (questionId: string) => void;
  onReport?: (question: Question) => void;
}

export const MistakeVaultRevisionCard: React.FC<MistakeVaultRevisionCardProps> = ({
  item,
  onToggleBookmark,
  onDelete,
  onReport,
}) => {
  const [isOriginalQuestionOpen, setIsOriginalQuestionOpen] = useState(false);
  const card: NormalizedMistakeVaultItem = buildMistakeVaultRevisionItem(item.question, item);

  return (
    <div
      id={`vault-card-${card.id}`}
      className="bg-white border border-[#E2E8F0] hover:border-[#CBD5E1] shadow-[0_1px_3px_rgba(15,23,42,0.04)] dark:bg-[#111318] dark:border-[#272B36] dark:hover:border-[#3E4454] rounded-2xl dark:rounded-xl p-4 sm:p-5 flex flex-col justify-between transition-all duration-200 dark:shadow-none"
    >
      <div className="space-y-3 sm:space-y-3.5">
        {/* TOP ROW: Word / Category / Status Badges */}
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0 flex-1">
            <h3 className="font-daybreak-serif font-bold text-[22px] sm:text-2xl dark:text-[18px] dark:sm:text-xl text-[#0F172A] dark:text-white tracking-tight uppercase break-words leading-tight">
              {card.target}
            </h3>
            <div className="flex items-center gap-2 mt-1 flex-wrap">
              <span className="inline-block text-xs font-semibold text-[#0051AF] dark:text-[#2DD4BF] capitalize">
                {card.categoryDisplay}
              </span>
              {card.targetSublabel && (
                <span className="text-[10px] font-semibold px-2 py-0.5 rounded-full dark:rounded-md bg-[#F1F5F9] text-[#475569] border border-[#E2E8F0] dark:bg-[#181B22] dark:text-[#9CA3AF] dark:border-[#272B36]">
                  {card.targetSublabel}
                </span>
              )}
            </div>
          </div>

          <div className="flex items-center gap-1.5 flex-wrap justify-end shrink-0">
            {card.isSaved && (
              <span className="px-2.5 py-0.5 rounded-full text-[11px] font-semibold bg-[#FEF3C7] text-[#B45309] border border-[#FDE68A] dark:bg-[#2E2008] dark:text-[#FBBF24] dark:border-[#92400E] flex items-center gap-1 whitespace-nowrap">
                <Star className="w-2.5 h-2.5 fill-[#FBBF24] text-[#FBBF24] hidden dark:inline-block" />
                Saved
              </span>
            )}
            {card.isMistake && (
              <span className="px-2.5 py-0.5 rounded-full text-[11px] font-semibold bg-[#FEF2F2] text-[#93000A] border border-[#FECACA] dark:bg-[#331517] dark:text-[#F87171] dark:border-[#DC2626] whitespace-nowrap tabular-nums">
                {card.mistakeCount}× Mistake{card.mistakeCount > 1 ? 's' : ''}
              </span>
            )}
          </div>
        </div>

        {/* TARGET MEANING SECTION (Shown when target has a separate definition or scenario) */}
        {(card.targetMeaning || card.targetHindiMeaning) && (
          <div className="bg-[#F8FAFC] dark:bg-[#181B22] rounded-xl dark:rounded-lg p-3 border border-[#F1F5F9] dark:border-[#272B36] space-y-1">
            {card.isSituationBased && (
              <div className="text-[11px] font-bold text-[#B45309] dark:text-[#FB923C] uppercase tracking-wider">
                Situation:
              </div>
            )}
            {card.targetMeaning && (
              <div className="text-[13px] sm:text-sm text-[#0F172A] dark:text-[#D1D5DB] leading-relaxed">
                {card.targetMeaning}
              </div>
            )}
            {card.targetHindiMeaning && (
              <div className="text-[13px] text-[#9B2F00] dark:text-[#FBBF24] font-medium pt-0.5">
                {card.targetHindiMeaning}
              </div>
            )}
          </div>
        )}

        {/* RELATIONSHIP & CORRECT ANSWER SECTION */}
        <div className="bg-[#E6F7F5] dark:bg-[#181B22] rounded-xl dark:rounded-lg p-3 border border-[#CCF0EC] dark:border-[#272B36] space-y-1.5">
          <div className="flex flex-wrap items-center gap-2 dark:flex-col dark:items-start dark:gap-1">
            <span className="inline-flex items-center px-2.5 py-0.5 rounded-full bg-[#006A63] text-white text-[10px] font-bold uppercase tracking-wider dark:bg-transparent dark:p-0 dark:rounded-none dark:text-[11px] dark:font-semibold dark:text-[#FB923C]">
              {card.relation}
            </span>
            <div className="font-daybreak-serif dark:font-sans text-[15px] sm:text-base font-bold dark:font-semibold text-[#003733] dark:text-[#2DD4BF] tracking-wide uppercase flex items-center gap-1.5">
              <span>{card.answer}</span>
              <CheckCircle2 className="w-4 h-4 text-[#006A63] dark:text-[#2DD4BF] shrink-0 hidden dark:inline-block" />
            </div>
          </div>
          {card.answerMeaning && (
            <div className="text-[13px] sm:text-sm text-[#003733] dark:text-[#D1D5DB] leading-relaxed">
              {card.answerMeaning}
            </div>
          )}
          {card.answerHindiMeaning && (
            <div className="text-[13px] text-[#006A63] dark:text-[#FBBF24] font-medium pt-0.5">
              {card.answerHindiMeaning}
            </div>
          )}
        </div>

        {/* MEMORY HOOK (One consistent label throughout Mistake Vault) */}
        {card.mnemonic && (
          <div className="bg-[#F8FAFC] dark:bg-[#181B22] rounded-xl dark:rounded-lg p-3 border border-[#F1F5F9] dark:border-[#272B36] text-xs">
            <div className="font-semibold text-[#B45309] dark:text-[#FBBF24] flex items-center gap-1.5">
              <Lightbulb className="w-3.5 h-3.5 text-[#B45309] dark:text-[#FBBF24] shrink-0" />
              <span>Memory Hook</span>
            </div>
            <p className="text-[#475569] dark:text-[#D1D5DB] text-[13px] leading-relaxed mt-1">
              {card.mnemonic}
            </p>
          </div>
        )}

        {/* COLLAPSIBLE ORIGINAL PYQ (Collapsed by default) */}
        {isOriginalQuestionOpen && (
          <div className="bg-[#F8FAFC] dark:bg-[#181B22] rounded-xl dark:rounded-lg p-3.5 border border-[#E2E8F0] dark:border-[#272B36] space-y-2.5 text-left animate-fadeIn">
            <div className="text-[11px] font-bold text-[#64748B] dark:text-[#9CA3AF] uppercase tracking-wider">
              Original PYQ
            </div>
            <p className="text-xs sm:text-sm text-[#0F172A] dark:text-white font-medium leading-snug">
              {card.originalQuestion}
            </p>
            <div className="grid grid-cols-1 gap-1.5 pt-1">
              {card.originalOptions.map((opt) => (
                <div
                  key={opt.label}
                  className={`p-2 rounded-lg border text-xs flex flex-col transition-colors ${
                    opt.isCorrect
                      ? 'bg-[#E6F7F5] border-[#006A63]/40 text-[#003733] dark:bg-[#0D2C28] dark:border-[#14B8A6] dark:text-white font-semibold'
                      : 'bg-white border-[#E2E8F0] text-[#334155] dark:bg-[#111318] dark:border-[#272B36] dark:text-[#D1D5DB]'
                  }`}
                >
                  <div className="flex items-center justify-between">
                    <span>
                      <span className={`font-bold mr-1.5 ${opt.isCorrect ? 'text-[#006A63] dark:text-[#2DD4BF]' : 'text-[#64748B] dark:text-[#9CA3AF]'}`}>
                        {opt.label}.
                      </span>
                      {opt.text}
                    </span>
                    {opt.isCorrect && (
                      <span className="text-[#006A63] dark:text-[#2DD4BF] text-xs font-bold shrink-0 ml-2">✓</span>
                    )}
                  </div>
                  {opt.meaning && (
                    <div className="text-[11px] text-[#475569] dark:text-[#9CA3AF] mt-1 pl-4 font-normal">
                      {opt.meaning}
                    </div>
                  )}
                </div>
              ))}
            </div>
          </div>
        )}
      </div>

      {/* FOOTER SECTION: Source, Repeat Count, View PYQ Toggle, Actions */}
      <div className="mt-4 pt-3 border-t border-[#E2E8F0] dark:border-[#272B36]/80 flex items-center justify-between gap-2.5 flex-wrap">
        <div className="flex items-center gap-2.5 flex-wrap text-xs">
          <span className="px-2.5 py-1 dark:py-1 rounded-full dark:rounded-md text-[11px] font-semibold dark:font-medium bg-[#F1F5F9] dark:bg-[#181B22] text-[#475569] dark:text-[#9CA3AF] border border-[#E2E8F0] dark:border-[#272B36] whitespace-nowrap">
            {card.source}
          </span>
          {card.shouldShowRepeat && (
            <span 
              title={card.repeatCount > 5 ? `Repeated ${card.repeatCount} times across exam papers` : undefined}
              className="px-2 py-0.5 rounded-full dark:rounded-md text-[10px] font-bold bg-[#FEF3C7] dark:bg-[#2E2008] text-[#B45309] dark:text-[#FBBF24] border border-[#FDE68A] dark:border-[#92400E] whitespace-nowrap"
            >
              Repeated {formatRepeatCount(card.repeatCount)}
            </span>
          )}

          <button
            onClick={() => setIsOriginalQuestionOpen((prev) => !prev)}
            className="text-[11px] dark:text-xs font-semibold text-[#0051AF] hover:text-[#003D87] dark:text-[#FB923C] dark:hover:text-[#FDBA74] inline-flex items-center gap-0.5 dark:gap-1 transition-colors py-1 cursor-pointer"
          >
            {isOriginalQuestionOpen ? (
              <>
                Hide Original PYQ <ChevronUp className="w-3.5 h-3.5" />
              </>
            ) : (
              <>
                <span className="dark:hidden">Original PYQ</span>
                <span className="hidden dark:inline">View Original PYQ</span>
                <ChevronDown className="w-3.5 h-3.5" />
              </>
            )}
          </button>
        </div>

        <div className="flex items-center justify-end gap-1.5 dark:gap-2 shrink-0 ml-auto">
          <button
            onClick={() => onToggleBookmark(card.id)}
            title={card.isSaved ? 'Remove from Saved' : 'Save Word'}
            aria-label={card.isSaved ? 'Remove from Saved' : 'Save Word'}
            className={`w-8 h-8 dark:w-9 dark:h-9 rounded-lg border flex items-center justify-center transition-colors cursor-pointer ${
              card.isSaved
                ? 'bg-[#FEF3C7] border-[#FDE68A] text-[#B45309] hover:bg-[#FDE68A]/70 dark:bg-[#2E2008] dark:border-[#92400E] dark:text-[#FBBF24] dark:hover:bg-[#3A280A]'
                : 'bg-white border-[#E2E8F0] text-[#475569] hover:bg-[#F8FAFC] hover:text-[#B45309] dark:bg-[#181B22] dark:border-[#272B36] dark:text-[#9CA3AF] dark:hover:bg-[#222630] dark:hover:text-[#FBBF24]'
            }`}
          >
            <Bookmark className={`w-3.5 h-3.5 dark:hidden ${card.isSaved ? 'fill-[#B45309]' : ''}`} />
            <Star className={`w-3.5 h-3.5 hidden dark:block ${card.isSaved ? 'fill-[#FBBF24]' : ''}`} />
          </button>

          {onReport && (
            <button
              onClick={() => onReport(item.question)}
              title="Report Question"
              aria-label="Report Question"
              className="w-8 h-8 dark:w-9 dark:h-9 rounded-lg border bg-white border-[#E2E8F0] text-[#475569] hover:bg-[#F8FAFC] hover:text-[#BA1A1A] dark:bg-[#181B22] dark:border-[#272B36] dark:text-[#9CA3AF] dark:hover:bg-[#222630] dark:hover:text-white flex items-center justify-center transition-colors cursor-pointer"
            >
              <Flag className="w-3.5 h-3.5" />
            </button>
          )}

          <button
            onClick={() => onDelete(card.id)}
            title="Delete from Vault"
            aria-label="Delete from Vault"
            className="w-8 h-8 dark:w-9 dark:h-9 rounded-lg border bg-white border-[#E2E8F0] text-[#475569] hover:bg-[#FEF2F2] hover:text-[#BA1A1A] hover:border-[#FECACA] dark:bg-[#181B22] dark:border-[#272B36] dark:text-[#9CA3AF] dark:hover:bg-[#331517] dark:hover:text-[#F87171] dark:hover:border-[#DC2626]/60 flex items-center justify-center transition-colors cursor-pointer"
          >
            <Trash2 className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>
    </div>
  );
};
