import React, { useMemo, useState, useRef, useEffect } from 'react';
import {
  Zap,
  Filter,
  ChevronDown,
  Check,
  X,
  Calendar,
  ArrowRight,
} from 'lucide-react';
import { PlayerProfile, ExamType } from '../types';
import { battleHistoryService } from '../services/battleHistoryService';
import { soundManager } from '../utils/audio';
import {
  EXAM_FAMILY_PILLS,
  EXAM_FAMILY_SUB_TAGS,
  normalizeFilterToFamily,
} from '../utils/examFamilyUtils';

interface OneVsOneArenaCardProps {
  player: PlayerProfile;
  selectedExam: ExamType;
  onSelectExam: (exam: ExamType) => void;
  onStartMatchmaking: (mode: '1v1_ranked' | 'quick_duel' | 'daily_challenge') => void;
}

export const OneVsOneArenaCard: React.FC<OneVsOneArenaCardProps> = ({
  player,
  selectedExam,
  onSelectExam,
  onStartMatchmaking,
}) => {
  const [isFilterOpen, setIsFilterOpen] = useState(false);
  const filterPopoverRef = useRef<HTMLDivElement>(null);

  const activeFamily = normalizeFilterToFamily(selectedExam);
  const stats = useMemo(() => {
    return battleHistoryService.get30DayStats(player);
  }, [player?.matchesPlayed, player?.matchesWon, player?.accuracyRate, player?.level, player?.rankPoints]);

  // Close dropdown when clicking outside or pressing Escape
  useEffect(() => {
    if (!isFilterOpen) return;
    const handleClickOutside = (e: MouseEvent) => {
      if (filterPopoverRef.current && !filterPopoverRef.current.contains(e.target as Node)) {
        setIsFilterOpen(false);
      }
    };
    const handleEscape = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setIsFilterOpen(false);
    };
    document.addEventListener('mousedown', handleClickOutside);
    document.addEventListener('keydown', handleEscape);
    return () => {
      document.removeEventListener('mousedown', handleClickOutside);
      document.removeEventListener('keydown', handleEscape);
    };
  }, [isFilterOpen]);

  // Resolve concise display label for the header filter pill
  const filterPillLabel = useMemo(() => {
    if (activeFamily === 'all') return 'All Exams';
    const familyPill = EXAM_FAMILY_PILLS.find((p) => p.family === activeFamily);
    return familyPill?.label || String(selectedExam);
  }, [activeFamily, selectedExam]);

  const handleStartClick = () => {
    soundManager.playTap();
    const mode = player.matchesPlayed === 0 ? 'quick_duel' : '1v1_ranked';
    onStartMatchmaking(mode);
  };

  const handleLiveClick = () => {
    soundManager.playTap();
    onStartMatchmaking(player.matchesPlayed === 0 ? 'quick_duel' : '1v1_ranked');
  };

  return (
    <div
      id="one-vs-one-arena-hero-card"
      className="relative overflow-visible rounded-2xl bg-white dark:bg-gradient-to-br dark:from-[#171213] dark:via-[#12151C] dark:to-[#0E1117] border border-[#E5E0D8] dark:border-[#9A3412]/70 p-5 sm:p-6 shadow-[0_1px_3px_rgba(15,23,42,0.05)] dark:shadow-[0_12px_32px_-12px_rgba(0,0,0,0.65)] transition-all"
    >
      {/* Clipped Decorative Layer (Glow + Background Vocab Graphics — keeps outer card overflow-visible for dropdown) */}
      <div className="absolute inset-0 overflow-hidden rounded-2xl pointer-events-none">
        {/* Subtle Background Glow Accents (Dark Mode only) */}
        <div className="hidden dark:block absolute top-0 right-0 w-72 h-72 bg-[#C8430D]/10 rounded-full blur-3xl -mr-20 -mt-20" />
        <div className="hidden dark:block absolute bottom-0 left-0 w-64 h-64 bg-[#14B8A6]/6 rounded-full blur-3xl -ml-20 -mb-20" />

        {/* Left Side Faded Vocabulary Background Graphics (Dark Mode only) */}
        <div className="hidden dark:flex absolute left-2 sm:left-4 top-1/2 -translate-y-1/2 flex-col items-start gap-3 select-none opacity-[0.13] sm:opacity-[0.17] transition-opacity">
          <div className="transform -rotate-12 translate-x-1">
            <span className="font-serif italic font-extrabold text-lg sm:text-2xl tracking-widest text-[#FDBA74]">
              UBIQUITOUS
            </span>
            <span className="block text-[8px] font-mono tracking-tighter text-[#FB923C]/70 uppercase">
              adj. present everywhere
            </span>
          </div>
          <div className="transform rotate-6 translate-x-3 hidden xs:block">
            <span className="font-sans font-black text-sm sm:text-lg tracking-wider text-[#2DD4BF]">
              SAGACIOUS
            </span>
          </div>
          <div className="transform -rotate-6 -translate-x-1">
            <span className="font-mono font-bold text-xs sm:text-sm tracking-widest text-[#FDE68A]">
              ALACRITY ⚡
            </span>
          </div>
        </div>

        {/* Right Side Faded Vocabulary Background Graphics (Dark Mode only) */}
        <div className="hidden dark:flex absolute right-2 sm:right-4 top-1/2 -translate-y-1/2 flex-col items-end gap-3 select-none opacity-[0.13] sm:opacity-[0.17] transition-opacity">
          <div className="transform rotate-12 -translate-x-1 text-right">
            <span className="font-serif italic font-extrabold text-lg sm:text-2xl tracking-widest text-[#FB923C]">
              EPHEMERAL
            </span>
            <span className="block text-[8px] font-mono tracking-tighter text-[#FDBA74]/70 uppercase">
              adj. lasting short time
            </span>
          </div>
          <div className="transform -rotate-6 -translate-x-3 hidden xs:block text-right">
            <span className="font-sans font-black text-sm sm:text-lg tracking-wider text-[#FBBF24]">
              TENACIOUS
            </span>
          </div>
          <div className="transform rotate-6 translate-x-1 text-right">
            <span className="font-mono font-bold text-xs sm:text-sm tracking-widest text-[#D1C7B8]">
              METICULOUS ⚔️
            </span>
          </div>
        </div>
      </div>

      {/* Top Header Pills Bar */}
      <div className="relative z-20 flex items-center justify-between gap-2 flex-wrap mb-4">
        {/* Left Badge: 1V1 ARENA */}
        <div className="inline-flex items-center gap-1.5 bg-[#FFF7ED] border border-[#FED7CC] text-[#5D1800] dark:bg-[#2B160C] dark:border-[#9A3412]/70 dark:text-[#FB923C] font-bold text-[11px] tracking-wider uppercase px-3 py-1 rounded-full shadow-xs shrink-0">
          <span>1V1 ARENA</span>
        </div>

        {/* Right Controls: Live + Exam Filter Dropdown */}
        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={handleLiveClick}
            className="bg-[#FEF2F2] hover:bg-[#FEE2E2] text-[#93000A] border border-[#FCA5A5] dark:bg-[#2A1317] dark:hover:bg-[#3A191F] dark:text-[#FCA5A5] dark:border-[#7F1D1D]/60 active:scale-95 px-3 py-1 rounded-full text-xs font-bold flex items-center gap-1.5 transition-all shadow-xs cursor-pointer whitespace-nowrap"
            title="Instant Live Matchmaking"
          >
            <Zap className="w-3.5 h-3.5 fill-[#B91C1C] text-[#B91C1C] dark:fill-[#F87171] dark:text-[#F87171]" />
            <span>Live</span>
          </button>

          {/* Exam Filter Dropdown (Replaces Friends pill — syncs with onboarding & changes active duel/exam pool) */}
          <div className="relative" ref={filterPopoverRef}>
            <button
              type="button"
              id="arena-exam-filter-button"
              onClick={() => {
                soundManager.playTap();
                setIsFilterOpen((prev) => !prev);
              }}
              aria-expanded={isFilterOpen}
              aria-haspopup="true"
              title="Change target exam pool"
              className={`px-3 py-1 rounded-full text-xs font-bold flex items-center gap-1.5 transition-all shadow-xs cursor-pointer active:scale-95 border whitespace-nowrap max-w-[155px] sm:max-w-[200px] ${
                isFilterOpen || activeFamily !== 'all'
                  ? 'bg-[#FFF7ED] hover:bg-[#FDBA74]/60 text-[#C2410C] border-[#FED7CC] dark:bg-[#2B160C] dark:hover:bg-[#3A190A] dark:text-[#FB923C] dark:border-[#9A3412]/80'
                  : 'bg-[#FAF8F5] hover:bg-[#F3EFE9] text-[#111318] border-[#E5E0D8] dark:bg-[#171B24] dark:hover:bg-[#1F2430] dark:text-[#CBD5E1] dark:border-[#2B3242]'
              }`}
            >
              <Filter className="w-3 h-3 shrink-0 text-[#C2410C] dark:text-[#FB923C]" />
              <span className="truncate">{filterPillLabel}</span>
              <ChevronDown
                className={`w-3 h-3 shrink-0 transition-transform duration-150 ${
                  isFilterOpen ? 'rotate-180' : ''
                }`}
              />
            </button>

            {isFilterOpen && (
              <div
                id="arena-exam-filter-popover"
                className="absolute right-0 top-full mt-2 z-40 w-72 max-w-[calc(100vw-2.5rem)] bg-white dark:bg-[#111318] border border-[#E5E0D8] dark:border-[#272B36] rounded-2xl shadow-xl dark:shadow-2xl p-3 space-y-3 text-left animate-in fade-in zoom-in-95 duration-150"
              >
                {/* Header */}
                <div className="flex items-center justify-between border-b border-[#E5E0D8] dark:border-[#272B36] pb-2">
                  <span className="text-xs font-bold text-[#111318] dark:text-white flex items-center gap-1.5">
                    <Filter className="w-3.5 h-3.5 text-[#C2410C] dark:text-[#FB923C]" />
                    <span>Target Exam Pool</span>
                  </span>
                  <button
                    type="button"
                    onClick={() => {
                      soundManager.playTap();
                      setIsFilterOpen(false);
                    }}
                    aria-label="Close exam filter"
                    className="p-1 rounded-lg text-[#6B7280] hover:text-[#111318] hover:bg-[#F3EFE9] dark:text-[#9CA3AF] dark:hover:text-white dark:hover:bg-[#181B22] transition-colors cursor-pointer"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                </div>

                {/* Exam Board Selection */}
                <div className="grid grid-cols-2 gap-1.5">
                  {EXAM_FAMILY_PILLS.map((pill) => {
                    const isSelected =
                      (pill.id === 'ALL' && activeFamily === 'all') ||
                      (pill.family && activeFamily === pill.family);
                    return (
                      <button
                        key={pill.id}
                        id={`exam-family-pill-${pill.id.toLowerCase()}`}
                        type="button"
                        onClick={() => {
                          soundManager.playTap();
                          onSelectExam(pill.id);
                          if (pill.id === 'ALL') {
                            setIsFilterOpen(false);
                          }
                        }}
                        className={`px-2.5 py-2 rounded-xl border text-xs font-semibold transition-all cursor-pointer flex items-center justify-center gap-1.5 ${
                          pill.id === 'ALL' ? 'col-span-2' : ''
                        } ${
                          isSelected
                            ? 'bg-[#C2410C] border-[#C2410C] text-white dark:bg-[#C8430D] dark:border-[#C8430D] dark:text-white'
                            : 'bg-[#FAF8F5] border-[#E5E0D8] text-[#374151] hover:bg-[#F3EFE9] hover:text-[#111318] dark:bg-[#181B22] dark:border-[#272B36] dark:text-[#D1D5DB] dark:hover:bg-[#222630] dark:hover:text-white'
                        }`}
                      >
                        {isSelected && <Check className="w-3 h-3 stroke-[3] shrink-0" />}
                        <span>{pill.label}</span>
                      </button>
                    );
                  })}
                </div>

                {/* Non-clickable Included Sub-Exam Preview Tags (matches PYQ Drill) */}
                {activeFamily !== 'all' && EXAM_FAMILY_SUB_TAGS[activeFamily]?.length > 0 && (
                  <div className="bg-[#FAF8F5] dark:bg-[#181B22] border border-[#E5E0D8] dark:border-[#272B36] rounded-xl p-2.5 space-y-1.5">
                    <span className="text-[10px] uppercase font-bold tracking-wider text-[#6B7280] dark:text-[#9CA3AF] block">
                      Included In {activeFamily.toUpperCase()}:
                    </span>
                    <div className="flex flex-wrap gap-1.5">
                      {EXAM_FAMILY_SUB_TAGS[activeFamily].map((tag, idx) => (
                        <span
                          key={idx}
                          className="px-2 py-0.5 rounded-md bg-[#EFF6FF] border border-[#DBEAFE] text-[#0051AF] dark:bg-[#111318] dark:border-[#272B36] dark:text-[#D1D5DB] font-medium text-[10px] select-none"
                        >
                          {tag}
                        </span>
                      ))}
                    </div>
                  </div>
                )}

                {activeFamily !== 'all' && (
                  <button
                    type="button"
                    onClick={() => {
                      soundManager.playTap();
                      setIsFilterOpen(false);
                    }}
                    className="w-full py-2 rounded-xl bg-[#C2410C] hover:bg-[#9A3412] dark:bg-[#C8430D] dark:hover:bg-[#D94E14] text-white text-xs font-bold transition-colors cursor-pointer"
                  >
                    Done
                  </button>
                )}
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Main Content Area: Editorial Serif Headline in Both Day & Night Modes */}
      <div className="relative z-10 py-1 text-left space-y-1.5">
        <h2 className="text-2xl sm:text-[28px] font-daybreak-serif font-bold text-[#111318] dark:text-[#F8FAFC] tracking-tight leading-tight">
          Enter the Vocab Duel
        </h2>
        <p className="text-sm text-[#374151] dark:text-[#94A3B8] font-normal leading-relaxed max-w-lg">
          Think fast, choose right, and sharpen recall under real-time pressure.
        </p>
      </div>

      {/* 30-Day Period Header */}
      <div className="relative z-10 flex items-center gap-1.5 text-xs text-[#6B7280] dark:text-[#64748B] font-medium mt-4 mb-2.5">
        <Calendar className="w-3.5 h-3.5 text-[#6B7280] dark:text-[#64748B]" />
        <span>Based on last 30 days</span>
      </div>

      {/* Bottom Row: Stats Strip + Full-Width Burnt-Orange Start Duel CTA */}
      <div className="relative z-10 flex flex-col items-stretch gap-3">
        {/* 3-Column Stats Container */}
        <div className="flex-1 min-w-0 bg-[#FAF8F5] dark:bg-[#171B24]/90 border border-[#F3EFE9] dark:border-[#232936] rounded-xl px-4 py-3 flex items-center justify-between">
          {/* Wins */}
          <div className="pr-2 sm:pr-3 text-left flex-1 min-w-0">
            <div className="text-xl sm:text-2xl font-bold text-[#0F766E] dark:text-[#2DD4BF] font-daybreak-mono tracking-[-0.02em] leading-none whitespace-nowrap">
              {stats.wins}
            </div>
            <div className="text-[11px] sm:text-xs font-semibold text-[#374151] dark:text-[#94A3B8] mt-1 whitespace-nowrap">
              Wins
            </div>
          </div>

          {/* Battles */}
          <div className="px-2 sm:px-3 text-left flex-1 min-w-0">
            <div className="text-xl sm:text-2xl font-bold text-[#111318] dark:text-[#F8FAFC] font-daybreak-mono tracking-[-0.02em] leading-none whitespace-nowrap">
              {stats.battles}
            </div>
            <div className="text-[11px] sm:text-xs font-semibold text-[#374151] dark:text-[#94A3B8] mt-1 whitespace-nowrap">
              Battles
            </div>
          </div>

          {/* Win Rate */}
          <div className="pl-2 sm:pl-3 text-left flex-1 min-w-0">
            <div className="text-xl sm:text-2xl font-bold text-[#C2410C] dark:text-[#FB923C] font-daybreak-mono tracking-[-0.02em] leading-none whitespace-nowrap">
              {stats.winRateFormatted}
            </div>
            <div className="text-[11px] sm:text-xs font-semibold text-[#374151] dark:text-[#94A3B8] mt-1 whitespace-nowrap">
              Win Rate
            </div>
          </div>
        </div>

        {/* Start Duel CTA Button */}
        <button
          type="button"
          onClick={handleStartClick}
          className="w-full bg-[#C2410C] hover:bg-[#9A3412] dark:bg-[#C8430D] dark:hover:bg-[#D94E14] dark:active:bg-[#B03808] active:scale-[0.98] text-white font-bold px-5 py-3 rounded-xl flex items-center justify-center gap-2 shadow-sm dark:shadow-none text-sm sm:text-base transition-all group cursor-pointer shrink-0 border border-[#C2410C] dark:border-[#C8430D] whitespace-nowrap"
        >
          <span>Start Duel</span>
          <ArrowRight className="w-4 h-4 group-hover:translate-x-1 transition-transform" />
        </button>
      </div>
    </div>
  );
};
