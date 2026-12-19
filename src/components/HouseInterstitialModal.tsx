import React, { useState, useEffect } from 'react';
import {
  X,
  Check,
  ArrowRight
} from 'lucide-react';
import { soundManager } from '../utils/audio';
import { recordAdShown } from '../utils/adManager';
import { useTheme } from '../contexts/ThemeContext';
import { VocabClashLogo } from './VocabClashLogo';

interface HouseInterstitialModalProps {
  onClose: () => void;
  onOpenPremium: () => void;
  isPremium?: boolean;
}

const VIP_HIGHLIGHTS = [
  'Uninterrupted, ad-free practice',
  'Focused vocabulary revision',
  'Prepare for your target exam',
] as const;

export const HouseInterstitialModal: React.FC<HouseInterstitialModalProps> = ({
  onClose,
  onOpenPremium,
  isPremium,
}) => {
  const { isDark } = useTheme();
  const [countdown, setCountdown] = useState<number>(5);
  const [canDismiss, setCanDismiss] = useState<boolean>(false);

  // If user is VIP or becomes VIP via cloud hydration while modal is mounted, dismiss instantly
  useEffect(() => {
    if (isPremium) {
      onClose();
    }
  }, [isPremium, onClose]);

  useEffect(() => {
    const timer = setInterval(() => {
      setCountdown((prev) => {
        if (prev <= 1) {
          clearInterval(timer);
          setCanDismiss(true);
          return 0;
        }
        return prev - 1;
      });
    }, 1000);

    return () => clearInterval(timer);
  }, []);

  const handleDismiss = () => {
    if (!canDismiss) return;
    soundManager.playTap();
    recordAdShown();
    onClose();
  };

  const handleGoPremium = () => {
    soundManager.playTap();
    recordAdShown();
    onClose();
    onOpenPremium();
  };

  return (
    <div
      id="house-interstitial-overlay"
      className={`fixed inset-0 z-50 backdrop-blur-md flex items-center justify-center p-2.5 sm:p-4 animate-fadeIn select-none ${
        isDark ? 'bg-[#0A0B0E]/92' : 'bg-slate-900/50'
      }`}
      role="dialog"
      aria-modal="true"
      aria-label="VocabClash Study Break"
    >
      <div
        id="house-interstitial-card"
        className={`w-full max-w-md rounded-2xl sm:rounded-3xl p-3 sm:p-4 flex flex-col gap-2.5 sm:gap-3 relative max-h-[94dvh] overflow-y-auto no-scrollbar ${
          isDark
            ? 'bg-[#111318] border border-[#272B36] shadow-2xl'
            : 'bg-white border border-[#E5E0D8] shadow-[0_20px_50px_rgba(15,23,42,0.16)]'
        }`}
      >
        {/* Top Header Bar */}
        <header
          className={`shrink-0 flex items-center justify-between gap-2 pb-2 border-b ${
            isDark ? 'border-[#272B36]' : 'border-[#E5E0D8]'
          }`}
        >
          <span
            className={`inline-flex items-center gap-2 px-2.5 py-1 rounded-full border ${
              isDark
                ? 'bg-[#181B22] border-[#272B36]'
                : 'bg-[#F3EFE9] border-[#E5E0D8]'
            }`}
          >
            <span
              className={`w-2 h-2 rounded-full shrink-0 ${
                isDark ? 'bg-[#FB923C]' : 'bg-[#B45309]'
              }`}
              aria-hidden="true"
            />
            <span
              className={`text-[11px] font-bold tracking-wide ${
                isDark ? 'text-white' : 'text-[#111318]'
              }`}
            >
              VOCABCLASH STUDY BREAK
            </span>
          </span>

          <div className="flex items-center gap-2 shrink-0">
            {canDismiss ? (
              <button
                id="house-ad-close-circle-btn"
                type="button"
                onClick={handleDismiss}
                aria-label="Close study break"
                title="Close"
                className={`w-8 h-8 rounded-full border flex items-center justify-center transition-colors active:scale-95 cursor-pointer ${
                  isDark
                    ? 'bg-[#181B22] hover:bg-[#222630] border-[#272B36] text-white'
                    : 'bg-white hover:bg-[#FAF8F5] border-[#E5E0D8] text-[#374151] hover:text-[#111318]'
                }`}
              >
                <X className="w-4 h-4" />
              </button>
            ) : (
              <div
                id="house-ad-countdown-pill"
                className={`px-2.5 py-1 rounded-full text-xs font-daybreak-mono font-semibold flex items-center gap-1.5 border tabular-nums ${
                  isDark
                    ? 'bg-[#181B22] text-[#D1D5DB] border-[#272B36]'
                    : 'bg-[#F3EFE9] text-[#374151] border-[#E5E0D8]'
                }`}
              >
                <span>Continue in</span>
                <span className={isDark ? 'text-[#FB923C] font-bold' : 'text-[#B45309] font-bold'}>
                  {countdown}
                </span>
              </div>
            )}
          </div>
        </header>

        {/* Study Break Banner (Day / Night Theme Asset) */}
        <section
          id="house-interstitial-ad-area"
          aria-label="VocabClash study break message"
          className={`shrink-0 w-full rounded-xl overflow-hidden border ${
            isDark
              ? 'border-[#272B36] bg-[#0A0B0E]'
              : 'border-[#E5E0D8] bg-[#FAF8F5]'
          }`}
        >
          <img
            src={isDark ? '/assets/study-break-night-branded.png' : '/assets/study-break-day-branded.png'}
            onError={(e) => {
              const target = e.currentTarget;
              const fallbackAsset = isDark
                ? '/assets/aistudio/image_d26eea9f.png'
                : '/assets/aistudio/image_b0200bee.png';
              if (!target.src.endsWith(fallbackAsset) && !target.src.endsWith('/study-break-promo.png')) {
                target.src = fallbackAsset;
              } else if (target.src.endsWith(fallbackAsset)) {
                target.src = '/study-break-promo.png';
              }
            }}
            alt="Turn preparation into progress. With the right tools. VocabClash English for Govt Exams"
            className="w-full h-auto block scale-[1.03] origin-center select-none pointer-events-none"
            loading="eager"
            referrerPolicy="no-referrer"
          />
        </section>

        {/* Compact VocabClash VIP Card */}
        <section
          id="house-interstitial-vip-section"
          aria-label="VocabClash VIP membership"
          className={`shrink-0 rounded-xl sm:rounded-2xl p-3 sm:p-3.5 border flex flex-col gap-2.5 ${
            isDark
              ? 'bg-[#181B22] border-[#272B36]'
              : 'bg-[#FAF8F5] border-[#E5E0D8]'
          }`}
        >
          {/* Logo & Headline */}
          <div className="flex items-center gap-2.5">
            <VocabClashLogo
              size="sm"
              alt="VocabClash VIP"
              className={`w-10 h-10 rounded-xl border shadow-xs shrink-0 ${
                isDark ? 'border-[#272B36]' : 'border-[#E5E0D8]'
              }`}
            />
            <div className="min-w-0 text-left">
              <h2
                className={`font-daybreak-serif text-base sm:text-[17px] font-bold leading-tight ${
                  isDark ? 'text-[#F8FAFC]' : 'text-[#111318]'
                }`}
              >
                VocabClash VIP
              </h2>
              <p
                className={`text-xs leading-snug ${
                  isDark ? 'text-[#94A3B8]' : 'text-[#374151]'
                }`}
              >
                Make every practice session count.
              </p>
            </div>
          </div>

          {/* 3 Compact Feature Points */}
          <ul className="space-y-1.5 text-left">
            {VIP_HIGHLIGHTS.map((point) => (
              <li key={point} className="flex items-center gap-2">
                <span
                  className={`w-4 h-4 rounded-full flex items-center justify-center shrink-0 text-white ${
                    isDark ? 'bg-[#C8430D]' : 'bg-[#C2410C]'
                  }`}
                  aria-hidden="true"
                >
                  <Check className="w-2.5 h-2.5 stroke-[3]" />
                </span>
                <span
                  className={`text-xs font-medium leading-tight ${
                    isDark ? 'text-[#E2E8F0]' : 'text-[#111318]'
                  }`}
                >
                  {point}
                </span>
              </li>
            ))}
          </ul>

          {/* Hairline Divider & Compact Price + CTA */}
          <div
            className={`pt-2 border-t flex flex-col items-center gap-1.5 text-center ${
              isDark ? 'border-[#272B36]' : 'border-[#E5E0D8]'
            }`}
          >
            <span
              className={`text-base sm:text-lg font-extrabold tabular-nums leading-tight ${
                isDark ? 'text-[#F8FAFC]' : 'text-[#111318]'
              }`}
            >
              ₹19/month
            </span>

            <button
              id="house-ad-upgrade-vip-btn"
              type="button"
              onClick={handleGoPremium}
              className={`w-full min-h-[42px] py-2.5 px-4 rounded-xl active:scale-[0.99] text-white font-bold text-sm tracking-wide flex items-center justify-center gap-2 transition-colors cursor-pointer ${
                isDark
                  ? 'bg-[#C8430D] hover:bg-[#D94E14]'
                  : 'bg-[#C2410C] hover:bg-[#9A3412]'
              }`}
            >
              <span>UNLOCK VIP</span>
              <ArrowRight className="w-4 h-4 shrink-0" />
            </button>

            <span
              className={`text-[11px] ${
                isDark ? 'text-[#94A3B8]' : 'text-[#6B7280]'
              }`}
            >
              Instant activation · Cancel anytime
            </span>
          </div>
        </section>
      </div>
    </div>
  );
};
