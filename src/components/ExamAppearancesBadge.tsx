import React, { useState, useRef, useEffect } from 'react';
import { ExamAppearance } from '../types';
import { formatExamTag } from '../services/jsonPyqParser';
import { sortAppearances, formatRepeatCount } from '../utils/questionFingerprint';
import { Layers, ChevronDown, X, History, Sparkles } from 'lucide-react';

interface ExamAppearancesBadgeProps {
  appearances?: ExamAppearance[];
  exam?: string;
  year?: number;
  tier?: string;
  examHistory?: string[];
  repeatCount?: number;
  maxVisibleMobile?: number;
  maxVisibleDesktop?: number;
  className?: string;
  size?: 'xs' | 'sm' | 'md';
  align?: 'left' | 'center' | 'right';
  showRepeatCount?: boolean;
  variant?: 'default' | 'warm';
}

export const ExamAppearancesBadge: React.FC<ExamAppearancesBadgeProps> = ({
  appearances,
  exam,
  year,
  tier,
  examHistory,
  repeatCount,
  maxVisibleMobile = 1,
  maxVisibleDesktop = 3,
  className = '',
  size = 'sm',
  align = 'center',
  showRepeatCount = false,
  variant = 'default',
}) => {
  const isWarm = variant === 'warm';
  const [isOpen, setIsOpen] = useState(false);
  const popoverRef = useRef<HTMLDivElement>(null);

  // Close popover when clicking outside
  useEffect(() => {
    if (!isOpen) return;
    const handleClickOutside = (e: MouseEvent) => {
      if (popoverRef.current && !popoverRef.current.contains(e.target as Node)) {
        setIsOpen(false);
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, [isOpen]);

  // Build resolved appearances list
  const resolvedList: ExamAppearance[] = React.useMemo(() => {
    if (Array.isArray(appearances) && appearances.length > 0) {
      return sortAppearances(appearances.filter(a => Boolean(a && a.exam)));
    }

    if (exam || year || tier) {
      return [
        {
          exam: exam || 'Govt Exam',
          year: year || 2024,
          tier: tier || '',
        },
      ];
    }

    if (Array.isArray(examHistory) && examHistory.length > 0) {
      return examHistory.map(tag => ({
        exam: tag,
        year: 2024,
        tier: '',
      }));
    }

    return [
      {
        exam: 'Govt Exam PYQ',
        year: 2024,
        tier: '',
      },
    ];
  }, [appearances, exam, year, tier, examHistory]);

  const totalCount = resolvedList.length;
  const isMultiAppearance = totalCount > 1;
  // Strictly enforce at most 1 exam tag on mobile viewports so badges stay on 1 line
  const effectiveMaxMobile = Math.max(1, Math.min(maxVisibleMobile, 1));
  const hiddenMobileCount = Math.max(0, totalCount - effectiveMaxMobile);

  const sizeClasses = {
    xs: 'text-[10px] px-2 py-0.5',
    sm: 'text-xs px-2.5 py-1',
    md: 'text-sm px-3 py-1.5',
  }[size];

  const justifyClass = {
    left: 'justify-start',
    center: 'justify-center',
    right: 'justify-end',
  }[align];

  const tagClass = isWarm
    ? 'bg-[#F3EFE9] text-[#374151] border border-[#E5E0D8] dark:bg-[#181B22] dark:text-[#D1D5DB] dark:border-[#272B36] font-medium rounded-full'
    : 'font-semibold rounded-full bg-[#EFF6FF] text-[#0051AF] border border-[#DBEAFE] dark:rounded-full dark:font-medium dark:bg-[#181B22] dark:text-[#D1D5DB] dark:border-[#272B36]';

  const historyIconClass = isWarm
    ? 'w-3 h-3 text-[#C2410C] dark:text-[#FB923C] shrink-0'
    : 'w-3 h-3 text-[#0051AF] dark:text-[#FB923C] shrink-0';

  const warmAccentPillClass = isWarm
    ? 'bg-[#FFF7ED] hover:bg-[#FFEDD5] text-[#9A3412] border border-[#FDBA74] dark:bg-[#3A190A] dark:hover:bg-[#4A200D] dark:text-[#FB923C] dark:border-[#8A4423] rounded-full'
    : 'bg-[#FEF3C7] hover:bg-[#FDE68A] text-[#B45309] border border-[#FDE68A] dark:rounded-full dark:bg-[#2E2008] dark:hover:bg-[#3D2A0B] dark:text-[#FBBF24] dark:border-[#92400E]';

  const repeatPillClass = isWarm
    ? 'inline-flex items-center gap-0.5 text-[10px] font-bold font-daybreak-mono tabular-nums text-[#9A3412] bg-[#FFF7ED] border border-[#FDBA74] dark:text-[#FB923C] dark:bg-[#3A190A] dark:border-[#8A4423] px-2 py-0.5 rounded-full shrink-0 whitespace-nowrap'
    : 'inline-flex items-center gap-0.5 text-[10px] font-bold font-daybreak-mono tabular-nums text-[#B45309] bg-[#FEF3C7] border border-[#FDE68A] dark:text-[#FBBF24] dark:bg-[#2E2008] dark:border-[#92400E] px-2 py-0.5 rounded-full shrink-0 whitespace-nowrap';

  const popoverPositionClass =
    align === 'right'
      ? 'right-0'
      : align === 'left'
      ? 'left-0'
      : 'left-1/2 -translate-x-1/2';

  return (
    <div className={`relative flex flex-nowrap sm:flex-wrap items-center gap-1.5 max-w-full min-w-0 ${justifyClass} ${className}`}>
      {/* If single appearance */}
      {!isMultiAppearance ? (
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            setIsOpen(!isOpen);
          }}
          title={formatExamTag(resolvedList[0].exam, resolvedList[0].year, resolvedList[0].tier)}
          className={`inline-flex items-center gap-1 min-w-0 max-w-full cursor-pointer transition-opacity hover:opacity-90 ${tagClass} ${sizeClasses}`}
        >
          <History className={historyIconClass} />
          <span className="truncate">
            {formatExamTag(resolvedList[0].exam, resolvedList[0].year, resolvedList[0].tier)}
          </span>
        </button>
      ) : (
        /* Multiple appearances: strictly 1-line on mobile (1 truncated tag + +N chip), wraps gracefully on desktop */
        <div className="flex items-center gap-1.5 flex-nowrap sm:flex-wrap min-w-0 max-w-full">
          {resolvedList.slice(0, maxVisibleDesktop).map((app, idx) => {
            const fullTag = formatExamTag(app.exam, app.year, app.tier);
            const isPrimary = idx === 0;
            return (
              <button
                key={`${app.exam}_${app.year}_${app.tier}_${idx}`}
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  setIsOpen(!isOpen);
                }}
                title={fullTag}
                className={`items-center gap-1 min-w-0 max-w-full cursor-pointer transition-opacity hover:opacity-90 ${tagClass} ${sizeClasses} ${
                  idx >= effectiveMaxMobile ? 'hidden sm:inline-flex' : 'inline-flex'
                } ${isPrimary ? 'flex-initial' : 'shrink-0'}`}
              >
                <History className={historyIconClass} />
                <span className="truncate">{fullTag}</span>
              </button>
            );
          })}

          {/* Overflow badge (+N more) button */}
          {hiddenMobileCount > 0 && (
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                setIsOpen(!isOpen);
              }}
              className={`inline-flex items-center gap-1 font-bold transition-colors cursor-pointer shrink-0 whitespace-nowrap ${warmAccentPillClass} ${sizeClasses}`}
              title="View all exam appearances for this question"
              aria-expanded={isOpen}
            >
              <Layers className={`w-3 h-3 shrink-0 ${isWarm ? 'text-[#9A3412] dark:text-[#FB923C]' : 'text-[#B45309] dark:text-[#FBBF24]'}`} />
              <span className="sm:hidden">
                +{hiddenMobileCount} more
              </span>
              <span className="hidden sm:inline">
                {totalCount > maxVisibleDesktop ? `+${totalCount - maxVisibleDesktop} more` : 'All exams'}
              </span>
              <ChevronDown className={`w-3 h-3 shrink-0 transition-transform duration-200 ${isOpen ? 'rotate-180' : ''}`} />
            </button>
          )}
        </div>
      )}

      {/* Repeat count badge if requested */}
      {showRepeatCount && (repeatCount || totalCount) > 1 && (
        <span 
          title={(repeatCount || totalCount) > 5 ? `Repeated ${repeatCount || totalCount} times in exam papers` : undefined}
          className={repeatPillClass}
        >
          <Sparkles className={`w-2.5 h-2.5 shrink-0 ${isWarm ? 'text-[#9A3412] dark:text-[#FB923C]' : 'text-[#B45309] dark:text-[#FBBF24]'}`} />
          {formatRepeatCount(repeatCount || totalCount)}
        </span>
      )}

      {/* Floating Appearances Modal / Popover */}
      {isOpen && (
        <div
          ref={popoverRef}
          className={`absolute z-50 top-full mt-2 w-72 max-w-[calc(100vw-2.5rem)] sm:w-80 bg-white dark:bg-[#111318] backdrop-blur-md border border-[#E2E8F0] dark:border-[#272B36] shadow-xl dark:shadow-2xl rounded-2xl p-3.5 space-y-2.5 text-left text-xs animate-in fade-in zoom-in-95 duration-150 ${popoverPositionClass}`}
        >
          <div className="flex items-center justify-between border-b border-[#E2E8F0] dark:border-[#272B36] pb-2">
            <div className="flex items-center gap-1.5 text-[#9B2F00] dark:text-[#FBBF24] font-bold">
              <Layers className="w-4 h-4 text-[#9B2F00] dark:text-[#FBBF24]" />
              <span>All Exam Appearances ({totalCount})</span>
            </div>
            <button
              type="button"
              onClick={() => setIsOpen(false)}
              className="p-1 text-[#64748B] hover:text-[#0F172A] hover:bg-[#F1F5F9] dark:text-[#9CA3AF] dark:hover:text-white dark:hover:bg-[#181B22] rounded-lg transition cursor-pointer"
              aria-label="Close popover"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>

          <div className="max-h-56 overflow-y-auto space-y-1.5 pr-1 divide-y divide-[#E2E8F0] dark:divide-[#272B36]">
            {resolvedList.map((app, idx) => (
              <div
                key={`pop_${app.exam}_${app.year}_${app.tier}_${idx}`}
                className="pt-1.5 first:pt-0 flex items-center justify-between gap-2"
              >
                <div className="flex items-center gap-2 min-w-0">
                  <span className="w-5 h-5 rounded-full bg-[#EFF6FF] text-[#0051AF] dark:bg-[#3A190A] dark:text-[#FB923C] text-[10px] font-daybreak-mono font-bold flex items-center justify-center shrink-0">
                    {idx + 1}
                  </span>
                  <div className="min-w-0">
                    <div className="font-semibold text-[#0F172A] dark:text-white truncate">
                      {app.exam}
                    </div>
                    <div className="text-[10px] text-[#64748B] dark:text-[#9CA3AF] flex items-center gap-1.5">
                      <span className="font-daybreak-mono text-[#0051AF] dark:text-[#FBBF24]">{app.year}</span>
                      {app.tier && app.tier.trim() && app.tier !== 'Not Specified' && (
                        <>
                          <span>•</span>
                          <span className="text-[#475569] dark:text-[#D1D5DB]">{app.tier}</span>
                        </>
                      )}
                    </div>
                  </div>
                </div>

                <span className="text-[9px] uppercase px-1.5 py-0.5 rounded bg-[#F1F5F9] text-[#475569] dark:bg-[#181B22] dark:text-[#9CA3AF] dark:border dark:border-[#272B36] font-daybreak-mono font-bold shrink-0">
                  {app.examFamily || 'Govt'}
                </span>
              </div>
            ))}
          </div>

          <div className="text-[10px] text-[#64748B] dark:text-[#9CA3AF] bg-[#F8FAFC] dark:bg-[#181B22] p-2 rounded-xl border border-[#E2E8F0] dark:border-[#272B36]">
            {isMultiAppearance
              ? 'Canonical PYQ merged across multiple exams. Progress & mastery are unified as one question.'
              : 'Official verified previous year exam appearance.'}
          </div>
        </div>
      )}
    </div>
  );
};
