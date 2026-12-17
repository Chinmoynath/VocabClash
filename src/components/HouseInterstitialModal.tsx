import React, { useState, useEffect } from 'react';
import { 
  X, 
  Sparkles, 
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

  if (!isDark) {
    return (
      <div
        id="house-interstitial-overlay"
        className="fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-md flex items-center justify-center p-4 animate-fadeIn select-none"
        role="dialog"
        aria-modal="true"
        aria-label="VocabClash Study Break"
      >
        <div
          id="house-interstitial-card"
          className="w-full max-w-md bg-white border border-[#E2E8F0] rounded-2xl sm:rounded-3xl p-4 sm:p-5 shadow-[0_20px_50px_rgba(15,23,42,0.16)] flex flex-col gap-3.5 sm:gap-4 relative max-h-[94dvh] overflow-y-auto no-scrollbar"
        >
          {/* Top Header Bar */}
          <header className="shrink-0 flex items-center justify-between gap-2 pb-2.5 border-b border-[#E2E8F0]">
            <span className="inline-flex items-center gap-2 px-3 py-1.5 rounded-full bg-[#F1F5F9] border border-[#E2E8F0]">
              <span className="w-2 h-2 rounded-full bg-[#B45309] shrink-0" aria-hidden="true" />
              <span className="text-[11px] font-bold tracking-wide text-[#0F172A]">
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
                  className="w-9 h-9 rounded-full bg-white hover:bg-[#F8FAFC] border border-[#E2E8F0] text-[#475569] hover:text-[#0F172A] flex items-center justify-center transition-colors active:scale-95 cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              ) : (
                <div
                  id="house-ad-countdown-pill"
                  className="bg-[#F1F5F9] text-[#475569] px-3 py-1.5 rounded-full text-xs font-daybreak-mono font-semibold flex items-center gap-1.5 border border-[#E2E8F0] tabular-nums"
                >
                  <span>Continue in</span>
                  <span className="text-[#B45309] font-bold">{countdown}</span>
                </div>
              )}
            </div>
          </header>

          {/* Editorial Promo Banner (Day Mode Asset — complete uncropped view) */}
          <section
            id="house-interstitial-ad-area"
            aria-label="VocabClash study break message"
            className="shrink-0 w-full rounded-2xl overflow-hidden border border-[#E2E8F0] bg-[#FAF8F5]"
          >
            <img
              src="/assets/study-break-day-branded.png"
              onError={(e) => {
                const target = e.currentTarget;
                if (!target.src.endsWith('/assets/aistudio/image_b0200bee.png') && !target.src.endsWith('/study-break-promo.png')) {
                  target.src = '/assets/aistudio/image_b0200bee.png';
                } else if (target.src.endsWith('/assets/aistudio/image_b0200bee.png')) {
                  target.src = '/study-break-promo.png';
                }
              }}
              alt="Turn preparation into progress. With the right tools. VocabClash English for Govt Exams"
              className="w-full h-auto block scale-[1.03] origin-center select-none pointer-events-none"
              loading="eager"
              referrerPolicy="no-referrer"
            />
          </section>

          {/* VocabClash VIP Offer Card */}
          <section
            id="house-interstitial-vip-section"
            aria-label="VocabClash VIP membership"
            className="shrink-0 bg-[#F8FAFC] border border-[#E2E8F0] rounded-2xl p-4 flex flex-col gap-3"
          >
            <div className="flex items-start gap-3">
              <VocabClashLogo
                size="md"
                alt="VocabClash VIP"
                className="w-12 h-12 rounded-xl border border-[#E2E8F0] shadow-xs shrink-0"
              />
              <div className="min-w-0 flex flex-col gap-0.5 text-left">
                <h2 className="font-daybreak-serif text-lg font-bold text-[#0F172A] leading-tight">
                  VocabClash VIP
                </h2>
                <p className="text-sm text-[#475569] leading-snug text-pretty">
                  Practice without interruptions. Boost recall by 2.4x.
                </p>
              </div>
            </div>

            <div className="pt-3 border-t border-[#E2E8F0] flex flex-col gap-1 text-left">
              <span className="text-base font-bold text-[#0F172A] tabular-nums">
                Starting at ₹19/month
              </span>
              <span className="text-xs font-semibold text-[#6D28D9]">
                Instant Activation · Cancel Anytime
              </span>
            </div>

            <button
              id="house-ad-upgrade-vip-btn"
              type="button"
              onClick={handleGoPremium}
              className="w-full min-h-[46px] py-3 px-4 rounded-xl bg-[#9B2F00] hover:bg-[#5D1800] active:scale-[0.99] text-white font-bold text-sm tracking-wide flex items-center justify-center gap-2 transition-colors cursor-pointer"
            >
              <Sparkles className="w-4 h-4 text-white shrink-0" />
              <span>UPGRADE TO VIP</span>
              <ArrowRight className="w-4 h-4 shrink-0" />
            </button>
          </section>
        </div>
      </div>
    );
  }

  return (
    <div
      id="house-interstitial-overlay"
      className="fixed inset-0 z-50 bg-[#0A0B0E]/92 backdrop-blur-md flex items-center justify-center p-4 animate-fadeIn select-none"
      role="dialog"
      aria-modal="true"
      aria-label="VocabClash Study Break"
    >
      <div
        id="house-interstitial-card"
        className="w-full max-w-md bg-[#111318] border border-[#272B36] rounded-2xl p-4 sm:p-5 shadow-2xl flex flex-col gap-3.5 sm:gap-4 relative max-h-[94dvh] overflow-y-auto no-scrollbar"
      >
        {/* Top Header Bar with Study Break Indicator & 5-Second Countdown / Close Button */}
        <header className="shrink-0 flex items-center justify-between gap-2 pb-2.5 border-b border-[#272B36]">
          <span className="inline-flex items-center gap-2 px-3 py-1.5 rounded-full bg-[#181B22] border border-[#272B36]">
            <span className="w-2 h-2 rounded-full bg-[#FB923C] shrink-0" aria-hidden="true" />
            <span className="text-[11px] font-semibold tracking-wider text-white">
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
                className="w-9 h-9 rounded-full bg-[#181B22] hover:bg-[#222630] border border-[#272B36] text-white flex items-center justify-center transition-colors active:scale-95 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            ) : (
              <div
                id="house-ad-countdown-pill"
                className="bg-[#181B22] text-[#D1D5DB] px-3 py-1.5 rounded-full text-xs font-daybreak-mono font-semibold flex items-center gap-1.5 border border-[#272B36] tabular-nums"
              >
                <span>Continue in</span>
                <span className="text-[#FB923C] font-bold">{countdown}</span>
              </div>
            )}
          </div>
        </header>

        {/* Study Break Banner (Night Mode Asset — complete uncropped view) */}
        <section
          id="house-interstitial-ad-area"
          aria-label="VocabClash study break message"
          className="shrink-0 w-full rounded-xl overflow-hidden border border-[#272B36] bg-[#0A0B0E]"
        >
          <img
            src="/assets/study-break-night-branded.png"
            onError={(e) => {
              const target = e.currentTarget;
              if (!target.src.endsWith('/assets/aistudio/image_d26eea9f.png') && !target.src.endsWith('/study-break-promo.png')) {
                target.src = '/assets/aistudio/image_d26eea9f.png';
              } else if (target.src.endsWith('/assets/aistudio/image_d26eea9f.png')) {
                target.src = '/study-break-promo.png';
              }
            }}
            alt="Turn preparation into progress. With the right tools. VocabClash — English for Govt Exams"
            className="w-full h-auto block scale-[1.03] origin-center select-none pointer-events-none"
            loading="eager"
            referrerPolicy="no-referrer"
          />
        </section>

        {/* VocabClash VIP Offer Card */}
        <section
          id="house-interstitial-vip-section"
          aria-label="VocabClash VIP membership"
          className="shrink-0 bg-[#181B22] border border-[#272B36] rounded-xl p-4 flex flex-col gap-3"
        >
          <div className="flex items-start gap-3">
            <VocabClashLogo
              size="md"
              alt="VocabClash VIP"
              className="w-12 h-12 rounded-xl border border-[#272B36] shadow-xs shrink-0"
            />
            <div className="min-w-0 flex flex-col gap-1 text-left">
              <h2 className="font-daybreak-serif text-[18px] font-semibold text-white leading-tight">
                VocabClash VIP
              </h2>
              <p className="text-sm text-[#D1D5DB] leading-snug text-pretty">
                Practice without interruptions. Boost recall by 2.4x.
              </p>
            </div>
          </div>

          <div className="pt-3 border-t border-[#272B36] flex items-baseline justify-between gap-2 flex-wrap text-left">
            <span className="text-base font-semibold text-white tabular-nums">
              Starting at ₹19/month
            </span>
            <span className="text-[11px] font-semibold text-[#FB923C]">
              Instant Activation · Cancel Anytime
            </span>
          </div>

          <button
            id="house-ad-upgrade-vip-btn"
            type="button"
            onClick={handleGoPremium}
            className="w-full min-h-[46px] py-3 px-4 rounded-xl bg-[#C2410C] hover:bg-[#8A4423] active:scale-[0.99] text-white font-semibold text-sm tracking-wide flex items-center justify-center gap-2 transition-colors cursor-pointer"
          >
            <Sparkles className="w-4 h-4 text-white shrink-0" />
            <span>UPGRADE TO VIP</span>
            <ArrowRight className="w-4 h-4 shrink-0" />
          </button>
        </section>
      </div>
    </div>
  );
};
