import React from 'react';
import { Mail, ArrowRight, X } from 'lucide-react';
import { soundManager } from '../utils/audio';

interface VerificationBannerProps {
  email: string | null | undefined;
  onVerifyNow: () => void;
  onDismiss: () => void;
}

export const VerificationBanner: React.FC<VerificationBannerProps> = ({
  email,
  onVerifyNow,
  onDismiss,
}) => {
  return (
    <div className="w-full bg-[#FFFBEB] dark:bg-[#1A1410] border-b border-[#FDE68A] dark:border-[#7C2D12] px-3 sm:px-5 py-2.5 shrink-0 z-20">
      <div className="max-w-5xl mx-auto flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
        <div className="flex items-start sm:items-center gap-2.5 min-w-0">
          <div className="w-7 h-7 rounded-lg bg-[#FEF3C7] dark:bg-[#2A1810] border border-[#FCD34D] dark:border-[#8A4423] text-[#B45309] dark:text-[#FB923C] flex items-center justify-center shrink-0">
            <Mail className="w-3.5 h-3.5" />
          </div>
          <p className="text-xs font-medium text-[#111318] dark:text-[#F8FAFC] leading-snug">
            Please verify{' '}
            <span className="font-semibold">{email || 'your email'}</span>{' '}
            to unlock Leaderboard sync, Friend Lobbies, 1v1 Ranked, and VIP purchases. Free solo practice remains unlocked.
          </p>
        </div>

        <div className="flex items-center gap-2 shrink-0 self-end sm:self-center">
          <button
            type="button"
            onClick={() => {
              soundManager.playTap();
              onVerifyNow();
            }}
            className="px-3 py-1.5 rounded-lg bg-[#C2410C] hover:bg-[#9A3412] dark:bg-[#C8430D] dark:hover:bg-[#D94E14] text-white text-xs font-semibold flex items-center gap-1 transition-colors cursor-pointer whitespace-nowrap"
          >
            <span>Verify Email</span>
            <ArrowRight className="w-3.5 h-3.5" />
          </button>

          <button
            type="button"
            onClick={() => {
              soundManager.playTap();
              onDismiss();
            }}
            aria-label="Dismiss verification reminder"
            className="w-7 h-7 rounded-lg bg-white/80 dark:bg-[#171B24] hover:bg-white dark:hover:bg-[#222630] border border-[#E5E0D8] dark:border-[#2B3242] text-[#6B7280] dark:text-[#94A3B8] flex items-center justify-center transition-colors cursor-pointer"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>
    </div>
  );
};
