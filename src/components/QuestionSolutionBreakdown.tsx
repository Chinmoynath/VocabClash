import React from 'react';
import { QuestionMeaningsBreakdown, isPlaceholderDefinitionText } from '../utils/questionEducationResolver';
import { CheckCircle2, HelpCircle } from 'lucide-react';

interface QuestionSolutionBreakdownProps {
  breakdown?: QuestionMeaningsBreakdown;
  meaning?: string;
  hindiMeaning?: string;
  rootWordInfo?: string;
  category?: string;
  compact?: boolean;
  variant?: 'default' | 'warm';
}

/**
 * Renders an educational breakdown for questions (OWS, Idioms, Synonyms, Antonyms, Vocab).
 * Strictly guarantees that the target prompt/word and the correct answer are displayed on
 * distinct, clearly differentiated cards with their own English meanings and Hindi translations.
 */
export const QuestionSolutionBreakdown: React.FC<QuestionSolutionBreakdownProps> = ({
  breakdown,
  meaning,
  hindiMeaning,
  rootWordInfo,
  category,
  compact = false,
  variant = 'default',
}) => {
  const isWarm = variant === 'warm';
  const cleanField = (val?: string) => {
    const t = (val || '').trim();
    if (!t || isPlaceholderDefinitionText(t)) return '';
    return t;
  };

  const targetWord = breakdown?.targetWord || '';
  const targetMeaning = cleanField(breakdown?.targetMeaning);
  const targetHindi = cleanField(breakdown?.targetHindi);
  const targetLabel = breakdown?.targetLabel || (category === 'ows' ? 'Question Term' : category === 'idioms' ? 'Idiom / Phrase' : 'Given Word');

  const correctOption = breakdown?.correctOption || '';
  const correctMeaning = cleanField(breakdown?.correctMeaning);
  const correctHindi = cleanField(breakdown?.correctHindi);
  const categoryLabel = breakdown?.categoryLabel || (category === 'ows' ? 'One Word Substitution' : category === 'idioms' ? 'Correct Meaning' : 'Correct Answer');

  const cleanFallbackMeaning = cleanField(meaning);
  const cleanFallbackHindi = cleanField(hindiMeaning);
  const cleanRoot = cleanField(rootWordInfo);

  const hasDistinctOption = Boolean(
    correctOption &&
    correctOption.trim().toLowerCase() !== targetWord.trim().toLowerCase()
  );

  if (isWarm) {
    return (
      <div className="space-y-3">
        {(targetWord || targetMeaning || targetHindi) ? (
          <div
            id="solution-target-breakdown-card"
            className="p-3.5 rounded-xl bg-[#F3EFE9] border border-[#E5E0D8] dark:bg-[#181B22] dark:border-[#272B36] space-y-1.5"
          >
            <div className="flex items-center gap-2 flex-wrap">
              <span className="text-[11px] font-semibold uppercase tracking-wider px-2.5 py-0.5 rounded-full bg-[#FFF7ED] border border-[#FDBA74] text-[#9A3412] dark:rounded-md dark:bg-[#3A190A] dark:border-[#8A4423] dark:text-[#FB923C]">
                {targetLabel}
              </span>
              {targetWord && (
                <span className="text-base font-daybreak-serif font-semibold text-[#111318] dark:text-white capitalize">
                  {targetWord}
                </span>
              )}
            </div>

            {targetMeaning ? (
              <div className="text-sm text-[#374151] dark:text-[#D1D5DB] leading-relaxed">
                <span className="font-semibold text-[#9A3412] dark:text-[#FB923C]">Meaning: </span>
                <span>{targetMeaning}</span>
              </div>
            ) : !targetHindi && category !== 'ows' ? (
              <div className="text-xs text-[#6B7280] dark:text-[#9CA3AF] italic">
                Meaning unavailable
              </div>
            ) : null}

            {targetHindi && (
              <div className="text-sm text-[#9A3412] dark:text-[#FB923C] leading-relaxed">
                <span>हिन्दी भावार्थ: {targetHindi}</span>
              </div>
            )}
          </div>
        ) : cleanFallbackMeaning ? (
          <div className="p-3.5 rounded-xl bg-[#F3EFE9] border border-[#E5E0D8] dark:bg-[#181B22] dark:border-[#272B36] space-y-1.5">
            <div className="text-sm text-[#374151] dark:text-[#D1D5DB] whitespace-pre-line leading-relaxed">
              <span className="font-semibold text-[#9A3412] dark:text-[#FB923C]">Meaning: </span>
              <span>{cleanFallbackMeaning}</span>
            </div>
            {cleanFallbackHindi && (
              <div className="text-sm text-[#9A3412] dark:text-[#FB923C] whitespace-pre-line leading-relaxed">
                <span>हिन्दी भावार्थ: {cleanFallbackHindi}</span>
              </div>
            )}
          </div>
        ) : null}

        {hasDistinctOption && (
          <div
            id="solution-answer-breakdown-card"
            className="p-3.5 rounded-xl bg-[#F0FDFA] border border-[#5EEAD4] dark:bg-[#0D2C28] dark:border-[#14B8A6] space-y-1.5 animate-fadeIn"
          >
            <div className="flex items-center gap-2 flex-wrap">
              <span className="text-[11px] font-semibold uppercase tracking-wider px-2.5 py-0.5 rounded-full bg-[#0F766E] text-white dark:rounded-md dark:bg-[#0F766E] dark:text-white inline-flex items-center gap-1">
                <CheckCircle2 className="w-3 h-3" />
                {categoryLabel}
              </span>
              <span className="text-base font-daybreak-serif font-semibold text-[#0F766E] dark:text-[#2DD4BF] capitalize">
                {correctOption}
              </span>
            </div>

            {correctMeaning ? (
              <div className="text-sm text-[#374151] dark:text-[#D1D5DB] leading-relaxed">
                <span className="font-semibold text-[#0F766E] dark:text-[#2DD4BF]">Meaning: </span>
                <span>{correctMeaning}</span>
              </div>
            ) : !correctHindi && category !== 'idioms' ? (
              <div className="text-xs text-[#0F766E]/75 dark:text-[#2DD4BF]/70 italic">
                Meaning unavailable
              </div>
            ) : null}

            {correctHindi && (
              <div className="text-sm text-[#9A3412] dark:text-[#FB923C] leading-relaxed">
                <span>हिन्दी भावार्थ: {correctHindi}</span>
              </div>
            )}
          </div>
        )}

        {cleanRoot && (
          <div
            id="solution-root-diagnostic"
            className="text-sm text-[#374151] bg-[#F3EFE9] border border-[#E5E0D8] dark:text-[#D1D5DB] dark:bg-[#181B22] dark:border-[#272B36] rounded-xl p-3.5 leading-relaxed"
          >
            <span className="font-semibold text-[#0F766E] dark:text-[#2DD4BF]">Root Origin: </span>
            <span>{cleanRoot}</span>
          </div>
        )}
      </div>
    );
  }

  return (
    <div className="space-y-2.5">
      {/* 1. SEPARATE LINE/SECTION FOR TARGET WORD / PROMPT */}
      {(targetWord || targetMeaning || targetHindi) ? (
        <div
          id="solution-target-breakdown-card"
          className="p-3 dark:p-3.5 rounded-xl bg-[#FAF8F5] border border-[#E5E0D8] dark:bg-[#181B22] dark:border-[#272B36] space-y-1.5 dark:space-y-2 shadow-2xs dark:shadow-none"
        >
          <div className="flex items-center gap-2 flex-wrap">
            <span className="text-[10px] dark:text-[11px] font-bold dark:font-semibold uppercase tracking-wider px-2 py-0.5 rounded-md bg-white border border-[#E5E0D8] text-[#374151] dark:bg-[#3A190A] dark:border-[#8A4423] dark:text-[#FB923C] flex items-center gap-1">
              <HelpCircle className="w-2.5 h-2.5 text-[#6B7280] dark:hidden" />
              {targetLabel}
            </span>
            {targetWord && (
              <span className="text-sm sm:text-base font-daybreak-serif font-bold text-[#111318] dark:font-sans dark:text-sm sm:dark:text-base dark:font-bold dark:text-white capitalize tracking-wide">
                {targetWord}
              </span>
            )}
          </div>

          {targetMeaning ? (
            <div className="text-xs dark:text-[13px] text-[#374151] dark:text-[#D1D5DB] font-medium dark:font-normal leading-relaxed pl-0.5">
              <span className="text-[#111318] dark:text-[#FB923C] font-bold dark:font-semibold">Meaning: </span>
              <span className="text-[#374151] dark:text-[#D1D5DB]">{targetMeaning}</span>
            </div>
          ) : !targetHindi && category !== 'ows' ? (
            <div className="text-[11px] text-[#6B7280] dark:text-[#9CA3AF] italic pl-0.5">
              Meaning unavailable
            </div>
          ) : null}

          {targetHindi && (
            <div className="text-xs dark:text-[13px] text-[#C2410C] dark:text-[#FBBF24] font-medium leading-relaxed pt-1 dark:pt-0 border-t border-[#E5E0D8] dark:border-t-0 pl-0.5">
              <span className="text-[#C2410C] dark:text-[#FBBF24] font-bold dark:font-medium">हिन्दी भावार्थ: </span>
              <span className="text-[#C2410C] dark:text-[#FBBF24]">{targetHindi}</span>
            </div>
          )}
        </div>
      ) : cleanFallbackMeaning ? (
        <div className="p-3 dark:p-3.5 rounded-xl bg-[#FAF8F5] border border-[#E5E0D8] dark:bg-[#181B22] dark:border-[#272B36] space-y-1.5">
          <div className="text-xs dark:text-[13px] text-[#374151] dark:text-[#D1D5DB] font-medium dark:font-normal whitespace-pre-line leading-relaxed">
            <span className="font-bold dark:font-semibold text-[#111318] dark:text-[#FB923C]">Meaning: </span>
            <span>{cleanFallbackMeaning}</span>
          </div>
          {cleanFallbackHindi && (
            <div className="text-xs dark:text-[13px] text-[#C2410C] dark:text-[#FBBF24] font-medium whitespace-pre-line leading-relaxed pt-1 dark:pt-0 border-t border-[#E5E0D8] dark:border-t-0">
              <span className="font-bold dark:font-medium text-[#C2410C] dark:text-[#FBBF24]">हिन्दी भावार्थ: </span>
              <span>{cleanFallbackHindi}</span>
            </div>
          )}
        </div>
      ) : null}

      {/* 2. SEPARATE LINE/SECTION FOR CORRECT ANSWER */}
      {hasDistinctOption && (
        <div
          id="solution-answer-breakdown-card"
          className="p-3 dark:p-3.5 rounded-xl bg-[#F0FDFA] border border-[#5EEAD4] dark:bg-[#0D2C28] dark:border-[#14B8A6] space-y-1.5 dark:space-y-2 shadow-2xs dark:shadow-none animate-fadeIn"
        >
          <div className="flex items-center gap-2 flex-wrap">
            <span className="text-[10px] dark:text-[11px] font-bold dark:font-semibold uppercase tracking-wider px-2 py-0.5 rounded-md bg-[#0F766E] border border-[#0F766E] text-white dark:bg-[#111318] dark:border-[#14B8A6] dark:text-[#2DD4BF] flex items-center gap-1">
              <CheckCircle2 className="w-2.5 h-2.5 dark:w-3 dark:h-3" />
              {categoryLabel}
            </span>
            <span className="text-sm sm:text-base font-daybreak-serif font-bold text-[#003733] dark:font-sans dark:text-sm sm:dark:text-base dark:font-bold dark:text-[#2DD4BF] capitalize tracking-wide">
              {correctOption}
            </span>
          </div>

          {correctMeaning ? (
            <div className="text-xs dark:text-[13px] text-[#003733] dark:text-[#D1D5DB] font-medium dark:font-normal leading-relaxed pl-0.5">
              <span className="text-[#0F766E] dark:text-[#2DD4BF] font-bold dark:font-semibold">Meaning: </span>
              <span className="text-[#003733] dark:text-[#D1D5DB]">{correctMeaning}</span>
            </div>
          ) : !correctHindi && category !== 'idioms' ? (
            <div className="text-[11px] text-[#0F766E]/70 dark:text-[#2DD4BF]/60 italic pl-0.5">
              Meaning unavailable
            </div>
          ) : null}

          {correctHindi && (
            <div className="text-xs dark:text-[13px] text-[#0F766E] dark:text-[#FBBF24] font-medium leading-relaxed pt-1 dark:pt-0 border-t border-[#5EEAD4] dark:border-t-0 pl-0.5">
              <span className="text-[#0F766E] dark:text-[#FBBF24] font-bold dark:font-medium">हिन्दी भावार्थ: </span>
              <span className="text-[#0F766E] dark:text-[#FBBF24]">{correctHindi}</span>
            </div>
          )}
        </div>
      )}

      {/* 3. Root Word / Etymology Info */}
      {cleanRoot && (
        <div
          id="solution-root-diagnostic"
          className="text-[11px] dark:text-xs text-[#374151] bg-[#FAF8F5] border border-[#E5E0D8] dark:text-[#D1D5DB] dark:bg-[#181B22] dark:border-[#272B36] rounded-xl p-2.5 dark:p-3 leading-relaxed"
        >
          <span className="font-bold dark:font-semibold text-[#0F766E] dark:text-[#2DD4BF]">Root Origin: </span>
          <span className="text-[#374151] dark:text-[#D1D5DB]">{cleanRoot}</span>
        </div>
      )}
    </div>
  );
};
