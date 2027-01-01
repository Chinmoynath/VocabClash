import React, { useEffect, useMemo, useState } from 'react';
import { Calendar, ChevronRight, X } from 'lucide-react';
import { ExamType, QuestionCategory } from '../types';
import { questionBankEngine } from '../services/questionBankEngine';
import {
  computeYearWisePyqSummary,
  findMostRecentlyPractisedYear,
  isYearWiseSupportedForExamSelection,
  parseValidExamYear,
} from '../services/yearWisePyqProgress';
import {
  formatPyqFilterButtonLabel,
  normalizeSubExamSelection,
} from '../utils/examFamilyUtils';
import { soundManager } from '../utils/audio';

interface PyqProgressHomeCardProps {
  category: QuestionCategory | 'mixed';
  exam: ExamType;
  subExams?: ExamType[];
  selectedYear?: number | null;
  onContinuePractice: (params: {
    category: QuestionCategory | 'mixed';
    exam: ExamType;
    subExams: ExamType[];
    year: number;
  }) => void;
}

export const PyqProgressHomeCard: React.FC<PyqProgressHomeCardProps> = ({
  category,
  exam,
  subExams,
  selectedYear,
  onContinuePractice,
}) => {
  const [revision, setRevision] = useState(0);
  const [isSheetOpen, setIsSheetOpen] = useState(false);

  useEffect(() => {
    const unsub = questionBankEngine.subscribeToQuestionUpdates(() => {
      setRevision((prev) => prev + 1);
    });
    const onStatsUpdated = () => {
      setRevision((prev) => prev + 1);
    };
    window.addEventListener('user-stats-updated', onStatsUpdated);
    return () => {
      unsub();
      window.removeEventListener('user-stats-updated', onStatsUpdated);
    };
  }, []);

  useEffect(() => {
    if (!isSheetOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setIsSheetOpen(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isSheetOpen]);

  const normalized = useMemo(
    () => normalizeSubExamSelection(exam, subExams),
    [exam, subExams]
  );

  const isSupported = useMemo(
    () => isYearWiseSupportedForExamSelection(normalized.canonicalExam, normalized.subExams),
    [normalized.canonicalExam, normalized.subExams]
  );

  const summary = useMemo(() => {
    if (!isSupported) return null;
    const pool = questionBankEngine.getPlayablePool(category);
    return computeYearWisePyqSummary({
      playablePool: pool,
      category,
      exam: normalized.canonicalExam,
      subExams: normalized.subExams,
    });
  }, [isSupported, category, normalized.canonicalExam, normalized.subExams, revision]);

  const activeYear = useMemo(() => {
    if (!summary || !summary.isYearDataAvailable) return null;

    const propYear = parseValidExamYear(selectedYear);
    if (propYear !== null && summary.availableYears.includes(propYear)) {
      return propYear;
    }

    const lastPractised = findMostRecentlyPractisedYear(summary);
    if (lastPractised !== null && summary.availableYears.includes(lastPractised)) {
      return lastPractised;
    }

    return summary.availableYears[0];
  }, [summary, selectedYear, revision]);

  if (!isSupported || !summary || !summary.isYearDataAvailable || activeYear === null) {
    return null;
  }

  const activeStats = summary.statsByYear[activeYear];
  if (!activeStats) return null;

  const examLabel = formatPyqFilterButtonLabel(normalized.canonicalExam, normalized.subExams);

  const handleSelectYearAndContinue = (yr: number) => {
    soundManager.playTap();
    setIsSheetOpen(false);
    onContinuePractice({
      category,
      exam: normalized.canonicalExam,
      subExams: normalized.subExams,
      year: yr,
    });
  };

  return (
    <>
      <section
        id="home-pyq-progress-card"
        className="w-full bg-white border border-[#E5E0D8] shadow-[0_1px_3px_rgba(15,23,42,0.04)] dark:bg-[#12151C] dark:border-[#1F2430] dark:shadow-none rounded-2xl p-3.5 sm:p-4 space-y-2.5"
        aria-label="PYQ Progress"
      >
        <div className="flex items-center justify-between gap-2 min-w-0">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-8 h-8 rounded-xl bg-[#FFF7ED] border border-[#FED7CC] text-[#C2410C] dark:bg-[#2B160C] dark:border-[#7C2D12]/60 dark:text-[#FB923C] flex items-center justify-center shrink-0">
              <Calendar className="w-4 h-4" />
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-1.5 min-w-0">
                <h2 className="text-sm sm:text-base font-daybreak-serif font-bold text-[#111318] dark:text-[#F8FAFC] tracking-tight truncate">
                  PYQ Progress
                </h2>
                <span className="text-[10px] font-semibold text-[#6B7280] dark:text-[#94A3B8] truncate">
                  · {examLabel}
                </span>
              </div>
            </div>
          </div>

          <button
            type="button"
            id="home-pyq-view-all-years-btn"
            onClick={() => {
              soundManager.playTap();
              setIsSheetOpen(true);
            }}
            className="text-[11px] font-semibold text-[#C2410C] hover:text-[#9A3412] dark:text-[#FB923C] dark:hover:text-[#FDBA74] whitespace-nowrap shrink-0 cursor-pointer transition-colors"
          >
            View all years
          </button>
        </div>

        <div className="flex items-center justify-between gap-3 pt-0.5">
          <div className="flex-1 min-w-0 space-y-1.5">
            <div className="flex items-baseline justify-between gap-2 text-xs tabular-nums">
              <span className="font-daybreak-mono font-bold text-[#111318] dark:text-[#F8FAFC] shrink-0">
                {activeStats.year}
              </span>
              <span className="text-[11px] text-[#374151] dark:text-[#94A3B8] truncate">
                <strong className="font-daybreak-mono font-bold text-[#111318] dark:text-[#F8FAFC]">
                  {activeStats.attempted}/{activeStats.total}
                </strong>{' '}
                completed
              </span>
            </div>
            <div className="h-1.5 w-full rounded-full bg-[#F3EFE9] dark:bg-[#1E2430] overflow-hidden">
              <div
                className="h-full rounded-full bg-[#C2410C] dark:bg-[#C8430D] transition-all duration-300"
                style={{ width: `${activeStats.progressPercent}%` }}
              />
            </div>
          </div>

          <button
            type="button"
            id="home-pyq-continue-btn"
            onClick={() => handleSelectYearAndContinue(activeStats.year)}
            className="inline-flex items-center gap-1 px-3 py-1.5 rounded-xl bg-[#C2410C] hover:bg-[#9A3412] dark:bg-[#C8430D] dark:hover:bg-[#D94E14] text-white text-xs font-bold shrink-0 cursor-pointer active:scale-95 transition-all"
          >
            <span>Continue</span>
            <ChevronRight className="w-3.5 h-3.5" />
          </button>
        </div>
      </section>

      {isSheetOpen && (
        <div
          className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/50 backdrop-blur-[2px] p-0 sm:p-4"
          onClick={() => setIsSheetOpen(false)}
          role="dialog"
          aria-modal="true"
          aria-label="Year-wise PYQ Progress"
        >
          <div
            className="w-full sm:max-w-md bg-[#FAF8F5] dark:bg-[#12151C] border-t sm:border border-[#E5E0D8] dark:border-[#1F2430] rounded-t-3xl sm:rounded-2xl shadow-2xl max-h-[80vh] flex flex-col overflow-hidden"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between gap-3 px-4 py-3.5 border-b border-[#E5E0D8] dark:border-[#1F2430] bg-white dark:bg-[#12151C]">
              <div className="min-w-0">
                <h3 className="text-base font-daybreak-serif font-bold text-[#111318] dark:text-[#F8FAFC] truncate">
                  {examLabel} · PYQ Progress
                </h3>
                <p className="text-[11px] text-[#6B7280] dark:text-[#94A3B8]">
                  Unique completed vs. available verified PYQs
                </p>
              </div>
              <button
                type="button"
                onClick={() => {
                  soundManager.playTap();
                  setIsSheetOpen(false);
                }}
                className="w-8 h-8 rounded-lg bg-[#FAF8F5] dark:bg-[#171B24] border border-[#E5E0D8] dark:border-[#262C3A] text-[#374151] dark:text-[#94A3B8] hover:text-[#111318] dark:hover:text-white flex items-center justify-center shrink-0 cursor-pointer"
                aria-label="Close year-wise progress"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="overflow-y-auto p-3.5 space-y-2 pb-6 sm:pb-4">
              {summary.availableYears.map((yr) => {
                const stats = summary.statsByYear[yr];
                const isSelected = yr === activeYear;
                return (
                  <button
                    key={yr}
                    type="button"
                    onClick={() => handleSelectYearAndContinue(yr)}
                    className={`w-full text-left p-3 rounded-xl border transition-all cursor-pointer active:scale-[0.99] space-y-1.5 ${
                      isSelected
                        ? 'bg-[#FFF7ED] border-[#C2410C]/60 dark:bg-[#2B160C] dark:border-[#C8430D]/70'
                        : 'bg-white border-[#E5E0D8] hover:border-[#D1C7B8] dark:bg-[#171B24] dark:border-[#262C3A] dark:hover:border-[#3A4254]'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2 text-xs tabular-nums">
                      <span className="font-daybreak-mono font-bold text-[#111318] dark:text-[#F8FAFC]">
                        {yr}
                      </span>
                      <span className="text-[11px] text-[#374151] dark:text-[#94A3B8]">
                        <strong className="font-daybreak-mono font-bold text-[#111318] dark:text-[#F8FAFC]">
                          {stats.attempted}/{stats.total}
                        </strong>{' '}
                        completed
                      </span>
                    </div>
                    <div className="h-1.5 w-full rounded-full bg-[#F3EFE9] dark:bg-[#1E2430] overflow-hidden">
                      <div
                        className="h-full rounded-full bg-[#C2410C] dark:bg-[#C8430D] transition-all duration-300"
                        style={{ width: `${stats.progressPercent}%` }}
                      />
                    </div>
                  </button>
                );
              })}
            </div>
          </div>
        </div>
      )}
    </>
  );
};
