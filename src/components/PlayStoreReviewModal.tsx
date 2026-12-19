import React, { useEffect } from 'react';
import { Star, Clock, ExternalLink } from 'lucide-react';
import { useTheme } from '../contexts/ThemeContext';
import { VocabClashLogo } from './VocabClashLogo';
import { soundManager } from '../utils/audio';

interface PlayStoreReviewModalProps {
  isOpen: boolean;
  activeDaysCount?: number;
  onRateNow: () => void | Promise<void>;
  onLater: () => void;
  onNo: () => void;
  onDismissBackdrop?: () => void;
}

export const PlayStoreReviewModal: React.FC<PlayStoreReviewModalProps> = ({
  isOpen,
  activeDaysCount = 5,
  onRateNow,
  onLater,
  onNo,
  onDismissBackdrop,
}) => {
  const { isDark } = useTheme();

  useEffect(() => {
    if (!isOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        soundManager.playTap();
        if (onDismissBackdrop) {
          onDismissBackdrop();
        } else {
          onLater();
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isOpen, onLater, onDismissBackdrop]);

  if (!isOpen) return null;

  const displayDays = Math.max(5, activeDaysCount);

  return (
    <div
      className={`fixed inset-0 z-50 flex items-end sm:items-center justify-center p-3 sm:p-4 animate-fadeIn ${
        isDark ? 'bg-[#0A0B0E]/85 backdrop-blur-md' : 'bg-slate-900/50 backdrop-blur-md'
      }`}
      onClick={() => {
        soundManager.playTap();
        if (onDismissBackdrop) {
          onDismissBackdrop();
        } else {
          onLater();
        }
      }}
      role="dialog"
      aria-modal="true"
      aria-labelledby="playstore-review-title"
      aria-describedby="playstore-review-description"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className={`w-full max-w-md rounded-3xl p-5 sm:p-6 shadow-2xl flex flex-col gap-5 relative overflow-hidden transition-colors ${
          isDark
            ? 'bg-[#12151C] border border-[#272B36] text-[#F8FAFC]'
            : 'bg-white border border-[#E5E0D8] text-[#111318]'
        }`}
      >
        {/* Brand + 5-Star Visual Header */}
        <div className="flex flex-col items-center text-center gap-3.5 pt-1">
          <div className="relative flex items-center justify-center">
            <div
              className={`w-16 h-16 rounded-2xl flex items-center justify-center border ${
                isDark
                  ? 'bg-[#171B24] border-[#2B3242]'
                  : 'bg-[#FAF8F5] border-[#E5E0D8]'
              }`}
            >
              <VocabClashLogo size="md" alt="VocabClash" />
            </div>
          </div>

          {/* 5 Crisp Rating Stars */}
          <div
            className="flex items-center justify-center gap-1.5"
            aria-label="5 out of 5 stars"
          >
            {[0, 1, 2, 3, 4].map((idx) => (
              <Star
                key={idx}
                className={`w-5 h-5 ${
                  isDark
                    ? 'fill-[#F59E0B] text-[#F59E0B]'
                    : 'fill-[#D97706] text-[#D97706]'
                }`}
              />
            ))}
          </div>

          {/* Quiet Unboxed Metadata */}
          <div
            className={`flex items-center justify-center gap-2 text-xs font-medium tabular-nums ${
              isDark ? 'text-[#94A3B8]' : 'text-[#6B7280]'
            }`}
          >
            <span>{displayDays} days of study</span>
            <span aria-hidden="true">·</span>
            <span>Google Play</span>
          </div>

          <h2
            id="playstore-review-title"
            className={`text-xl sm:text-2xl font-bold tracking-tight text-balance ${
              isDark ? 'text-[#F8FAFC]' : 'text-[#111318]'
            }`}
          >
            Enjoying VocabClash?
          </h2>

          <p
            id="playstore-review-description"
            className={`text-sm leading-relaxed max-w-sm ${
              isDark ? 'text-[#CBD5E1]' : 'text-[#374151]'
            }`}
          >
            If VocabClash is helping sharpen your SSC &amp; Banking vocabulary, a quick Play Store rating helps more aspirants discover us.
          </p>
        </div>

        {/* Hairline Divider */}
        <div
          className={`h-px w-full ${
            isDark ? 'bg-[#1F2430]' : 'bg-[#E5E0D8]'
          }`}
        />

        {/* 3 Clear Thumb-Friendly Actions: Let's Go, Later, No */}
        <div className="flex flex-col gap-2.5">
          <button
            type="button"
            onClick={() => {
              soundManager.playCorrect();
              onRateNow();
            }}
            className={`w-full min-h-[48px] px-5 py-3 rounded-xl font-semibold text-sm text-white flex items-center justify-center gap-2 transition-all active:scale-[0.98] cursor-pointer whitespace-nowrap shadow-md ${
              isDark
                ? 'bg-[#C8430D] hover:bg-[#D94E14] shadow-black/30'
                : 'bg-[#C2410C] hover:bg-[#9A3412] shadow-[#9B2F00]/20'
            }`}
          >
            <Star className="w-4 h-4 fill-current shrink-0" />
            <span>Let&apos;s Go! Rate on Play Store</span>
            <ExternalLink className="w-3.5 h-3.5 opacity-90 shrink-0" />
          </button>

          <div className="grid grid-cols-2 gap-2.5">
            <button
              type="button"
              onClick={() => {
                soundManager.playTap();
                onLater();
              }}
              className={`w-full min-h-[44px] px-4 py-2.5 rounded-xl font-semibold text-sm flex items-center justify-center gap-1.5 border transition-colors active:scale-[0.98] cursor-pointer whitespace-nowrap ${
                isDark
                  ? 'bg-[#171B24] hover:bg-[#1E2430] border-[#2B3242] text-[#F8FAFC]'
                  : 'bg-[#FAF8F5] hover:bg-[#F3EFE9] border-[#E5E0D8] text-[#111318]'
              }`}
            >
              <Clock
                className={`w-3.5 h-3.5 shrink-0 ${
                  isDark ? 'text-[#94A3B8]' : 'text-[#6B7280]'
                }`}
              />
              <span>Later</span>
            </button>

            <button
              type="button"
              onClick={() => {
                soundManager.playTap();
                onNo();
              }}
              className={`w-full min-h-[44px] px-4 py-2.5 rounded-xl font-medium text-sm flex items-center justify-center border transition-colors active:scale-[0.98] cursor-pointer whitespace-nowrap ${
                isDark
                  ? 'bg-transparent hover:bg-[#171B24] border-[#1F2430] text-[#94A3B8] hover:text-[#CBD5E1]'
                  : 'bg-transparent hover:bg-[#FAF8F5] border-[#E5E0D8] text-[#6B7280] hover:text-[#111318]'
              }`}
            >
              <span>No, Thanks</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
