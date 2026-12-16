import React from 'react';
import { 
  MentorPeriod, 
  MentorAnalytics, 
  MentorAiReport, 
  PlayerProfile,
  QuestionCategory,
  SavedWord 
} from '../types';
import { 
  MIN_SAMPLE_THRESHOLD, 
  MIN_USER_QUESTIONS_FOR_FULL_REPORT 
} from '../services/mentorAnalyticsService';
import { 
  Target, 
  Sparkles, 
  RefreshCw, 
  AlertTriangle, 
  CheckCircle2, 
  TrendingUp, 
  TrendingDown, 
  Minus, 
  ArrowRight, 
  ShieldAlert, 
  Calendar, 
  Award,
  Search,
  Quote
} from 'lucide-react';
import { soundManager } from '../utils/audio';
import { RepeatedMistakesRow } from './RepeatedMistakesRow';

export interface MentorDiagnosticsViewProps {
  analytics: MentorAnalytics;
  selectedPeriod: MentorPeriod;
  onSelectPeriod: (period: MentorPeriod) => void;
  mentorReport: MentorAiReport | null;
  reportLoading: boolean;
  onRefreshReport: () => void;
  onLaunchDrill: () => void;
  isPreparingDrill: boolean;
  player: PlayerProfile;
  savedWords?: SavedWord[];
  onAnalyzeWord?: (word: string) => void;
}

export const MentorDiagnosticsView: React.FC<MentorDiagnosticsViewProps> = ({
  analytics,
  selectedPeriod,
  onSelectPeriod,
  mentorReport,
  reportLoading,
  onRefreshReport,
  onLaunchDrill,
  isPreparingDrill,
  player,
  savedWords = [],
  onAnalyzeWord,
}) => {
  const weakCatStat = analytics.weakestCategory ? analytics.categoryStats[analytics.weakestCategory] : null;
  const strongCatStat = analytics.strongestCategory ? analytics.categoryStats[analytics.strongestCategory] : null;
  const qualifiedCategoriesCount = (['antonyms', 'synonyms', 'ows', 'idioms'] as QuestionCategory[])
    .filter(c => analytics.categoryStats[c]?.hasEnoughData).length;

  return (
    <div className="space-y-4">
      {/* 1. Time Period Selector */}
      <div className="flex items-center justify-between gap-2 bg-[#F1F5F9] dark:bg-[#111318] border border-[#E2E8F0] dark:border-[#272B36] rounded-xl p-1 sm:p-1.5">
        <div className="grid grid-cols-3 sm:flex items-center gap-1 sm:gap-1.5 w-full sm:w-auto">
          {(['week', 'month', 'all_time'] as MentorPeriod[]).map(period => {
            const isSelected = selectedPeriod === period;
            const labels: Record<MentorPeriod, string> = {
              week: 'This Week',
              month: 'This Month',
              all_time: 'All Time',
            };

            return (
              <button
                key={period}
                onClick={() => {
                  soundManager.playTap();
                  onSelectPeriod(period);
                }}
                className={`flex-1 sm:flex-initial px-3 sm:px-4 py-2 rounded-lg text-xs sm:text-sm font-semibold transition-all cursor-pointer border whitespace-nowrap ${
                  isSelected
                    ? 'bg-white text-[#9B2F00] border-[#E2E8F0] shadow-xs dark:bg-[#C2410C] dark:text-white dark:border-transparent dark:shadow-none'
                    : 'border-transparent text-[#475569] hover:text-[#0F172A] hover:bg-white/60 dark:text-[#9CA3AF] dark:hover:text-white dark:hover:bg-[#181B22]'
                }`}
              >
                {labels[period]}
              </button>
            );
          })}
        </div>

        <div className="hidden sm:flex items-center gap-1.5 text-[11px] font-medium text-[#475569] dark:text-[#9CA3AF] pr-2">
          <Calendar className="w-3.5 h-3.5 text-[#6D28D9] dark:text-[#FB923C]" />
          <span>{analytics.periodLabel}</span>
        </div>
      </div>

      {/* 2. Low-Data State Banner (< 20 questions) */}
      {!analytics.hasEnoughUserData && (
        <div className="bg-white border border-[#E9D5FF] shadow-[0_1px_3px_rgba(15,23,42,0.04)] dark:bg-[#111318] dark:border-[#272B36] dark:shadow-none rounded-2xl p-4 sm:p-5 flex flex-col md:flex-row md:items-center justify-between gap-4">
          <div className="space-y-1">
            <div className="flex items-center gap-2">
              <Sparkles className="w-4 h-4 text-[#6D28D9] dark:text-[#FB923C] shrink-0" />
              <h2 className="text-sm sm:text-base font-bold dark:font-semibold text-[#0F172A] dark:text-white">
                Your Mentor is getting to know your learning profile.
              </h2>
            </div>
            <p className="text-xs text-[#475569] dark:text-[#D1D5DB] max-w-xl leading-relaxed">
              Attempt at least 20 vocabulary questions across practice, 1v1 battles, or drills to unlock full accuracy diagnostics and coaching trends.
            </p>
            <div className="flex items-center gap-3 pt-1">
              <div className="w-36 h-2 bg-[#F1F5F9] dark:bg-[#181B22] rounded-full overflow-hidden">
                <div 
                  className="h-full bg-[#9B2F00] dark:bg-[#C2410C] rounded-full transition-all"
                  style={{ width: `${Math.min(100, (analytics.totalAttempted / MIN_USER_QUESTIONS_FOR_FULL_REPORT) * 100)}%` }}
                />
              </div>
              <span className="text-[11px] font-mono tabular-nums text-[#9B2F00] dark:text-[#FB923C] font-bold">
                {analytics.totalAttempted} / {MIN_USER_QUESTIONS_FOR_FULL_REPORT} questions
              </span>
            </div>
          </div>

          <button
            onClick={onLaunchDrill}
            disabled={isPreparingDrill}
            className="px-5 py-2.5 rounded-xl bg-[#9B2F00] hover:bg-[#832700] dark:bg-[#C2410C] dark:hover:bg-[#D94E14] active:scale-98 text-white font-bold text-xs sm:text-sm flex items-center justify-center gap-2 shadow-sm dark:shadow-none transition-all shrink-0 cursor-pointer"
          >
            <span>Start Practice (10 Questions)</span>
            <ArrowRight className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* 3. Performance Overview Banner */}
      <div className="bg-white border border-[#E2E8F0] shadow-[0_1px_3px_rgba(15,23,42,0.04)] dark:bg-[#111318] dark:border-[#272B36] dark:shadow-none rounded-2xl p-4 sm:p-5 space-y-3.5">
        <div className="flex items-center justify-between gap-2">
          <h2 className="text-[15px] sm:text-base font-semibold text-[#0F172A] dark:text-white">
            Performance Diagnostics
          </h2>
          <span className="px-2.5 py-0.5 rounded-full dark:rounded-md bg-[#F3E8FF] border border-[#E9D5FF] text-[#6D28D9] dark:bg-[#3A190A] dark:border-[#8A4423] dark:text-[#FB923C] text-[10px] font-bold dark:font-mono uppercase tracking-wider shrink-0">
            {selectedPeriod === 'week' ? 'THIS WEEK' : selectedPeriod === 'month' ? 'THIS MONTH' : 'ALL TIME'}
          </span>
        </div>

        {/* 4-Column Stat Strip */}
        <div className="grid grid-cols-4 gap-2 bg-[#F8FAFC] dark:bg-[#181B22] border border-[#F1F5F9] dark:border-[#272B36] rounded-xl p-3 text-center">
          <div className="flex flex-col">
            <span className="font-mono font-bold text-base sm:text-lg text-[#0F172A] dark:text-white tabular-nums leading-tight">
              {analytics.totalAttempted}
            </span>
            <span className="text-[11px] font-medium text-[#475569] dark:text-[#9CA3AF] mt-0.5">
              Qs
            </span>
          </div>
          <div className="flex flex-col">
            <span className="font-mono font-bold text-base sm:text-lg text-[#006A63] dark:text-[#2DD4BF] tabular-nums leading-tight">
              {analytics.totalCorrect}
            </span>
            <span className="text-[11px] font-medium text-[#475569] dark:text-[#9CA3AF] mt-0.5">
              Correct
            </span>
          </div>
          <div className="flex flex-col">
            <span className="font-mono font-bold text-base sm:text-lg text-[#BA1A1A] dark:text-[#F87171] tabular-nums leading-tight">
              {analytics.totalWrong}
            </span>
            <span className="text-[11px] font-medium text-[#475569] dark:text-[#9CA3AF] mt-0.5">
              Wrong
            </span>
          </div>
          <div className="flex flex-col">
            <span className="font-mono font-bold text-base sm:text-lg text-[#0051AF] dark:text-[#FBBF24] tabular-nums leading-tight">
              {analytics.overallAccuracy}%
            </span>
            <span className="text-[11px] font-medium text-[#475569] dark:text-[#9CA3AF] mt-0.5">
              Accuracy
            </span>
          </div>
        </div>

        {/* Comparison with Previous Equivalent Period */}
        {analytics.accuracyDeltaPp !== null ? (
          <div className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-[#F8FAFC] border border-[#E2E8F0] dark:bg-[#181B22] dark:border-[#272B36] text-xs">
            {analytics.accuracyDeltaPp > 0 ? (
              <>
                <TrendingUp className="w-4 h-4 text-[#006A63] dark:text-[#2DD4BF]" />
                <span className="font-bold text-[#006A63] dark:text-[#2DD4BF] tabular-nums">
                  +{analytics.accuracyDeltaPp} percentage points
                </span>
              </>
            ) : analytics.accuracyDeltaPp < 0 ? (
              <>
                <TrendingDown className="w-4 h-4 text-[#BA1A1A] dark:text-[#F87171]" />
                <span className="font-bold text-[#BA1A1A] dark:text-[#F87171] tabular-nums">
                  {analytics.accuracyDeltaPp} percentage points
                </span>
              </>
            ) : (
              <>
                <Minus className="w-4 h-4 text-[#64748B] dark:text-[#9CA3AF]" />
                <span className="font-bold text-[#475569] dark:text-[#D1D5DB]">Stable accuracy</span>
              </>
            )}
            <span className="text-[#64748B] dark:text-[#9CA3AF] font-medium">
              {analytics.previousPeriodLabel}
            </span>
          </div>
        ) : selectedPeriod !== 'all_time' && analytics.totalAttempted === 0 ? (
          <div className="text-[11px] text-[#64748B] dark:text-[#9CA3AF]">
            No activity recorded yet in this period
          </div>
        ) : null}

        {/* Strongest & Weakest Callout Bars */}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
          {strongCatStat && strongCatStat.accuracy !== null && strongCatStat.hasEnoughData ? (
            <div className="flex items-center justify-between gap-2 px-3.5 py-2.5 rounded-xl bg-[#E6F7F5] border border-[#CCF0EC] dark:bg-[#0D2C28] dark:border-[#14B8A6]/60 text-xs">
              <span className="font-semibold text-[#003733] dark:text-[#2DD4BF] truncate">
                Strongest: {strongCatStat.name}
              </span>
              <span className="font-mono font-bold text-xs text-[#006A63] dark:px-1.5 dark:py-0.5 dark:rounded dark:bg-[#111318]/60 dark:text-[11px] dark:text-[#2DD4BF] tabular-nums shrink-0">
                {strongCatStat.accuracy}%
              </span>
            </div>
          ) : (
            <div className="flex items-center justify-between gap-2 px-3.5 py-2.5 rounded-xl bg-[#F8FAFC] border border-[#E2E8F0] dark:bg-[#181B22] dark:border-[#272B36] text-xs text-[#475569] dark:text-[#9CA3AF]">
              <span className="font-semibold">Strongest</span>
              <span className="text-[11px] text-[#64748B] dark:text-[#9CA3AF]">Need ≥5 attempts in a category</span>
            </div>
          )}

          {weakCatStat && weakCatStat.accuracy !== null && weakCatStat.hasEnoughData ? (
            <div className="flex items-center justify-between gap-2 px-3.5 py-2.5 rounded-xl bg-[#FEF2F2] border border-[#FECACA] dark:bg-[#331517] dark:border-[#DC2626]/60 text-xs">
              <span className="font-semibold text-[#93000A] dark:text-[#F87171] truncate">
                Needs Focus: {weakCatStat.name}
              </span>
              <span className="font-mono font-bold text-xs text-[#BA1A1A] dark:px-1.5 dark:py-0.5 dark:rounded dark:bg-[#111318]/60 dark:text-[11px] dark:text-[#F87171] tabular-nums shrink-0">
                {weakCatStat.accuracy}%
              </span>
            </div>
          ) : (
            <div className="flex items-center justify-between gap-2 px-3.5 py-2.5 rounded-xl bg-[#F8FAFC] border border-[#E2E8F0] dark:bg-[#181B22] dark:border-[#272B36] text-xs text-[#475569] dark:text-[#9CA3AF]">
              <span className="font-semibold">Needs Focus</span>
              <span className="text-[11px] text-[#64748B] dark:text-[#9CA3AF] truncate">
                {qualifiedCategoriesCount < 2
                  ? 'Need ≥5 attempts in 2+ categories'
                  : 'Consistent accuracy'}
              </span>
            </div>
          )}
        </div>
      </div>

      {/* 4. Vocab Mentor Coaching Report */}
      <div className="bg-white border border-[#E2E8F0] shadow-[0_1px_3px_rgba(15,23,42,0.04)] dark:bg-[#111318] dark:border-[#272B36] rounded-2xl p-4 sm:p-5 space-y-3.5 dark:shadow-none">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-3">
            <div className="hidden dark:flex w-10 h-10 rounded-lg bg-[#3A190A] text-[#FB923C] border border-[#8A4423] items-center justify-center shrink-0">
              <Sparkles className="w-4 h-4" />
            </div>
            <div>
              <h3 className="text-[15px] sm:text-base font-semibold text-[#0F172A] dark:text-white leading-snug">
                <span className="dark:hidden">Coaching Report</span>
                <span className="hidden dark:inline">Vocab Mentor Coaching Report</span>
              </h3>
              <p className="text-[11px] dark:text-xs font-medium dark:font-normal text-[#475569] dark:text-[#9CA3AF]">
                Grounded evaluation for {selectedPeriod === 'week' ? 'this week' : selectedPeriod === 'month' ? 'this month' : 'all time'}
              </p>
            </div>
          </div>

          <button
            onClick={onRefreshReport}
            disabled={reportLoading}
            className="flex items-center gap-1.5 text-xs font-semibold px-3 py-1.5 dark:py-2 rounded-lg bg-white hover:bg-[#F8FAFC] text-[#0F172A] border border-[#E2E8F0] dark:bg-[#181B22] dark:hover:bg-[#222630] dark:text-[#D1D5DB] dark:border-[#272B36] transition-colors cursor-pointer shrink-0"
            title="Refresh coaching report with current data"
          >
            <RefreshCw className={`w-3.5 h-3.5 text-[#475569] dark:text-[#D1D5DB] ${reportLoading ? 'animate-spin text-[#6D28D9] dark:text-[#FB923C]' : ''}`} />
            <span className="dark:hidden">Refresh</span>
            <span className="hidden dark:inline">Refresh Report</span>
          </button>
        </div>

        {reportLoading && !mentorReport ? (
          <div className="py-8 text-center text-xs text-[#475569] dark:text-[#9CA3AF] flex items-center justify-center gap-2">
            <RefreshCw className="w-4 h-4 animate-spin text-[#6D28D9] dark:text-[#FB923C]" />
            <span>Analyzing real performance metrics and structuring report...</span>
          </div>
        ) : mentorReport ? (
          <div className="space-y-3">
            {/* Section 1: Diagnosis */}
            <div className="bg-[#F8FAFC] border border-[#F1F5F9] dark:bg-[#181B22] dark:border-[#272B36] p-3.5 rounded-xl space-y-1.5">
              <div className="text-[11px] dark:text-xs font-bold dark:font-semibold text-[#B45309] dark:text-[#FBBF24] uppercase tracking-wider flex items-center gap-1.5">
                <AlertTriangle className="w-3.5 h-3.5 text-[#B45309] dark:text-[#FBBF24] shrink-0" />
                <span className="dark:hidden">Diagnosis</span>
                <span className="hidden dark:inline">1. Diagnosis</span>
              </div>
              <p className="text-[13px] dark:text-sm text-[#0F172A] dark:text-[#D1D5DB] leading-relaxed">
                {mentorReport.diagnosis}
              </p>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              {/* Section 2: What Improved */}
              <div className="bg-[#F8FAFC] border border-[#F1F5F9] dark:bg-[#181B22] dark:border-[#272B36] p-3.5 rounded-xl space-y-1.5">
                <div className="text-[11px] dark:text-xs font-bold dark:font-semibold text-[#006A63] dark:text-[#2DD4BF] uppercase tracking-wider flex items-center gap-1.5">
                  <TrendingUp className="w-3.5 h-3.5 text-[#006A63] dark:text-[#2DD4BF] shrink-0" />
                  <span className="dark:hidden">What Improved</span>
                  <span className="hidden dark:inline">2. What Improved</span>
                </div>
                <p className="text-[13px] dark:text-sm text-[#0F172A] dark:text-[#D1D5DB] leading-relaxed">
                  {mentorReport.whatImproved}
                </p>
              </div>

              {/* Section 3: Main Weakness */}
              <div className="bg-[#F8FAFC] border border-[#F1F5F9] dark:bg-[#181B22] dark:border-[#272B36] p-3.5 rounded-xl space-y-1.5">
                <div className="text-[11px] dark:text-xs font-bold dark:font-semibold text-[#BA1A1A] dark:text-[#F87171] uppercase tracking-wider flex items-center gap-1.5">
                  <ShieldAlert className="w-3.5 h-3.5 text-[#BA1A1A] dark:text-[#F87171] shrink-0" />
                  <span className="dark:hidden">Main Weakness</span>
                  <span className="hidden dark:inline">3. Main Weakness</span>
                </div>
                <p className="text-[13px] dark:text-sm text-[#0F172A] dark:text-[#D1D5DB] leading-relaxed">
                  {mentorReport.mainWeakness}
                </p>
              </div>
            </div>

            {/* Section 4: What to Do Next */}
            <div className="bg-[#F8FAFC] border border-[#F1F5F9] dark:bg-[#181B22] dark:border-[#272B36] p-3.5 rounded-xl space-y-2.5">
              <div className="text-[11px] dark:text-xs font-bold dark:font-semibold text-[#0051AF] dark:text-[#FB923C] uppercase tracking-wider flex items-center gap-1.5">
                <Target className="w-3.5 h-3.5 text-[#0051AF] dark:text-[#FB923C] shrink-0" />
                <span className="dark:hidden">What To Do Next</span>
                <span className="hidden dark:inline">4. What To Do Next</span>
              </div>
              <div className="space-y-2">
                {mentorReport.whatToDoNext.map((step, idx) => (
                  <div
                    key={idx}
                    className="text-[13px] dark:text-sm p-2.5 dark:p-3 rounded-lg bg-white border border-[#E2E8F0] text-[#0F172A] dark:bg-[#111318] dark:border-[#272B36] dark:text-[#D1D5DB] flex items-start gap-2.5 dark:gap-3"
                  >
                    <span className="w-5 h-5 dark:w-6 dark:h-6 rounded-full bg-[#EFF6FF] text-[#0051AF] dark:bg-[#3A190A] dark:border dark:border-[#8A4423] dark:text-[#FB923C] font-mono font-bold text-[10px] dark:text-xs flex items-center justify-center shrink-0 mt-0.5 tabular-nums">
                      {idx + 1}
                    </span>
                    <span className="font-normal leading-relaxed">{step}</span>
                  </div>
                ))}
              </div>
            </div>

            {/* Section 5: Short Encouragement */}
            <div className="bg-[#F3E8FF] border border-[#E9D5FF] dark:bg-[#3A190A] dark:border-[#8A4423] p-3.5 rounded-xl flex items-start sm:items-center gap-2.5">
              <Quote className="w-4 h-4 text-[#6D28D9] shrink-0 mt-0.5 sm:mt-0 dark:hidden" />
              <p className="text-[13px] dark:text-sm text-[#6D28D9] dark:text-[#FB923C] font-medium dark:font-normal italic leading-relaxed">
                “{mentorReport.encouragement}”
              </p>
            </div>

            <div className="text-[10px] text-[#64748B] dark:text-[#9CA3AF] flex items-center justify-between pt-1">
              <span>Grounded strictly in computed analytics · Zero fabricated numbers</span>
              <span>{mentorReport.isFallback ? 'Deterministic report' : 'AI Mentor Coach'}</span>
            </div>
          </div>
        ) : null}
      </div>

      {/* 5. Category Diagnosis */}
      <div className="bg-white border border-[#E2E8F0] shadow-[0_1px_3px_rgba(15,23,42,0.04)] dark:bg-[#111318] dark:border-[#272B36] dark:shadow-none rounded-2xl p-4 sm:p-5 space-y-3.5">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-1.5">
          <div>
            <h3 className="text-[15px] sm:text-base font-semibold text-[#0F172A] dark:text-white flex items-center gap-1.5">
              <Target className="w-4 h-4 text-[#0051AF] dark:text-[#FB923C] hidden dark:inline-block" />
              <span>Category Breakdown & Accuracy</span>
            </h3>
            <p className="text-[11px] font-medium dark:font-normal text-[#475569] dark:text-[#9CA3AF]">
              Min {MIN_SAMPLE_THRESHOLD} questions required for strength assessment
            </p>
          </div>
          <div className="text-[11px] text-[#64748B] dark:text-[#9CA3AF] font-medium hidden sm:block">
            {analytics.periodLabel}
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 sm:gap-3 pt-0.5">
          {(['antonyms', 'synonyms', 'ows', 'idioms'] as QuestionCategory[]).map(catKey => {
            const cat = analytics.categoryStats[catKey];
            if (!cat) return null;

            const isUnattempted = cat.attempted === 0;
            const isLimitedData = cat.attempted > 0 && !cat.hasEnoughData;
            const isWeak = analytics.weakestCategory === catKey && cat.hasEnoughData;
            const isStrong = analytics.strongestCategory === catKey && cat.hasEnoughData;

            return (
              <div
                key={catKey}
                className={`p-3.5 rounded-xl border transition-all ${
                  isUnattempted
                    ? 'bg-[#F8FAFC] border-[#E2E8F0] text-[#475569] dark:bg-[#181B22]/70 dark:border-[#272B36] dark:text-[#9CA3AF]'
                    : isWeak
                    ? 'bg-[#FEF2F2] border-[#FECACA] text-[#93000A] dark:bg-[#331517]/50 dark:border-[#DC2626]/50 dark:text-[#F87171]'
                    : isStrong
                    ? 'bg-[#E6F7F5] border-[#CCF0EC] text-[#003733] dark:bg-[#0D2C28]/60 dark:border-[#14B8A6]/50 dark:text-[#2DD4BF]'
                    : 'bg-[#F8FAFC] border-[#F1F5F9] text-[#0F172A] dark:bg-[#181B22] dark:border-[#272B36] dark:text-[#D1D5DB]'
                }`}
              >
                <div className="flex items-center justify-between gap-2 text-xs mb-2">
                  <div className="font-semibold flex items-center gap-1.5 flex-wrap min-w-0">
                    <span className="truncate dark:text-white">{cat.name}</span>
                    <span className={`text-[11px] dark:text-[10px] font-normal ${
                      isStrong
                        ? 'text-[#003733]/80 dark:text-[#9CA3AF]'
                        : isWeak
                        ? 'text-[#93000A]/80 dark:text-[#9CA3AF]'
                        : 'text-[#475569] dark:text-[#9CA3AF]'
                    }`}>({cat.hindiName})</span>
                    
                    {isUnattempted && (
                      <span className="px-1.5 py-0.5 rounded bg-[#E2E8F0] text-[#475569] dark:bg-[#111318] dark:text-[#9CA3AF] dark:border dark:border-[#272B36] text-[9px] font-bold uppercase">
                        Not attempted
                      </span>
                    )}
                    {isLimitedData && (
                      <span className="px-1.5 py-0.5 rounded bg-[#FEF3C7] text-[#B45309] dark:bg-[#2E2008] dark:border dark:border-[#92400E] dark:text-[#FBBF24] text-[9px] font-bold">
                        Limited ({cat.attempted}/{MIN_SAMPLE_THRESHOLD})
                      </span>
                    )}
                  </div>

                  <span className={`font-mono font-bold text-xs tabular-nums shrink-0 ${
                    isUnattempted
                      ? 'text-[#64748B] dark:text-[#9CA3AF]'
                      : isWeak
                      ? 'text-[#BA1A1A] dark:text-[#F87171]'
                      : isStrong
                      ? 'text-[#006A63] dark:text-[#2DD4BF]'
                      : isLimitedData
                      ? 'text-[#B45309] dark:text-[#FBBF24]'
                      : 'text-[#0051AF] dark:text-[#FB923C]'
                  }`}>
                    {cat.accuracy !== null ? `${cat.accuracy}%` : '—'}
                  </span>
                </div>

                {/* Progress Bar */}
                <div className={`w-full h-2 rounded-full overflow-hidden ${
                  isStrong || isWeak
                    ? 'bg-white dark:bg-[#111318]'
                    : 'bg-[#E2E8F0] dark:bg-[#111318]'
                }`}>
                  <div
                    className={`h-full rounded-full transition-all ${
                      isUnattempted
                        ? 'bg-transparent'
                        : isWeak
                        ? 'bg-[#BA1A1A] dark:bg-[#DC2626]'
                        : isStrong
                        ? 'bg-[#006A63] dark:bg-[#14B8A6]'
                        : isLimitedData
                        ? 'bg-[#B45309] dark:bg-[#FBBF24]'
                        : 'bg-[#0051AF] dark:bg-[#FB923C]'
                    }`}
                    style={{ width: cat.accuracy !== null ? `${cat.accuracy}%` : '0%' }}
                  />
                </div>

                <div className={`flex items-center justify-between text-[11px] dark:text-[10px] mt-2 font-medium dark:font-normal ${
                  isStrong
                    ? 'text-[#003733]/85 dark:text-[#D1D5DB]'
                    : isWeak
                    ? 'text-[#93000A]/85 dark:text-[#D1D5DB]'
                    : 'text-[#475569] dark:text-[#9CA3AF]'
                }`}>
                  <span className="tabular-nums">
                    {isUnattempted
                      ? 'No attempts in this period'
                      : `${cat.attempted} attempted · ${cat.correct} correct · ${cat.wrong} wrong`}
                  </span>
                  <span className="shrink-0">
                    {isUnattempted ? (
                      <span className="text-[#64748B] dark:text-[#9CA3AF]">Practice to unlock</span>
                    ) : isLimitedData ? (
                      <span className="text-[#B45309] dark:text-[#FBBF24] font-semibold dark:font-medium">Need {MIN_SAMPLE_THRESHOLD - cat.attempted} more</span>
                    ) : isWeak ? (
                      <span className="text-[#BA1A1A] dark:text-[#F87171] font-semibold">Needs Focus</span>
                    ) : isStrong ? (
                      <span className="text-[#006A63] dark:text-[#2DD4BF] font-semibold">Strongest</span>
                    ) : (
                      <span className="text-[#475569] dark:text-[#9CA3AF] font-medium">Stable</span>
                    )}
                  </span>
                </div>
              </div>
            );
          })}
        </div>
      </div>

      {/* 6. Words You're Repeatedly Missing */}
      <RepeatedMistakesRow
        items={analytics.repeatedMistakes}
        fallbackSavedWords={savedWords}
        onAnalyzeWord={(word, cat) => {
          if (onAnalyzeWord) {
            onAnalyzeWord(word);
          }
        }}
      />
    </div>
  );
};
