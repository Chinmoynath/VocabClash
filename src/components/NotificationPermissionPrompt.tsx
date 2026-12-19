import React, { useState } from 'react';
import { Bell, X, ShieldCheck } from 'lucide-react';
import { notificationService } from '../services/notificationService';
import { soundManager } from '../utils/audio';
import { useTheme } from '../contexts/ThemeContext';

interface NotificationPermissionPromptProps {
  visible: boolean;
}

export const NotificationPermissionPrompt: React.FC<NotificationPermissionPromptProps> = ({
  visible,
}) => {
  const { isDark } = useTheme();
  const [isRequesting, setIsRequesting] = useState(false);
  const [feedback, setFeedback] = useState<string | null>(null);

  if (!visible) return null;

  const handleEnable = async () => {
    soundManager.playTap();
    setIsRequesting(true);
    setFeedback(null);
    try {
      const result = await notificationService.requestPermissionAndRegister();
      if (!result.success) {
        setFeedback(result.message);
      }
    } finally {
      setIsRequesting(false);
    }
  };

  const handleLater = () => {
    soundManager.playTap();
    notificationService.dismissContextualPrompt();
  };

  return (
    <div
      role="dialog"
      aria-label="Enable study reminders"
      className={`fixed bottom-20 md:bottom-6 right-3 left-3 sm:left-auto sm:right-6 sm:w-[376px] z-40 backdrop-blur-xl rounded-2xl p-4 transition-colors ${
        isDark
          ? 'bg-[#12151C]/95 border border-[#272B36] shadow-[0_20px_40px_rgba(0,0,0,0.65)] text-[#F8FAFC]'
          : 'bg-white/95 border border-[#E5E0D8] shadow-[0_14px_34px_rgba(15,23,42,0.12)] text-[#111318]'
      }`}
    >
      <div className="flex items-start gap-3">
        <div
          className={`w-10 h-10 rounded-xl border flex items-center justify-center shrink-0 ${
            isDark
              ? 'bg-[#2A1B0A] border-[#854D0E]/70 text-[#FBBF24]'
              : 'bg-[#FEF3C7] border-[#FDE68A] text-[#B45309]'
          }`}
        >
          <Bell className="w-5 h-5" />
        </div>
        <div className="flex-1 min-w-0">
          <div className="flex items-start justify-between gap-2">
            <h3
              className={`text-sm font-bold leading-snug ${
                isDark ? 'text-[#F8FAFC]' : 'text-[#111318]'
              }`}
            >
              Stay consistent with study reminders?
            </h3>
            <button
              type="button"
              onClick={handleLater}
              aria-label="Dismiss reminder prompt"
              className={`p-1 rounded-lg transition cursor-pointer shrink-0 ${
                isDark
                  ? 'text-[#94A3B8] hover:text-[#F8FAFC] hover:bg-[#1E2430]'
                  : 'text-[#6B7280] hover:text-[#111318] hover:bg-[#F3EFE9]'
              }`}
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          {feedback && (
            <p
              className={`text-[11px] rounded-lg px-2.5 py-1.5 mt-2 border ${
                isDark
                  ? 'text-[#FDBA74] bg-[#2B160C] border-[#8A4423]'
                  : 'text-[#C2410C] bg-[#FFF7ED] border-[#FDBA74]'
              }`}
            >
              {feedback}
            </p>
          )}

          <div className="flex items-center gap-2 mt-3">
            <button
              type="button"
              disabled={isRequesting}
              onClick={handleEnable}
              className={`flex-1 py-2 px-3 rounded-xl disabled:opacity-60 text-white font-bold text-xs transition cursor-pointer whitespace-nowrap ${
                isDark
                  ? 'bg-[#C8430D] hover:bg-[#D94E14]'
                  : 'bg-[#C2410C] hover:bg-[#9A3412]'
              }`}
            >
              {isRequesting ? 'Enabling...' : 'Enable Reminders'}
            </button>
            <button
              type="button"
              disabled={isRequesting}
              onClick={handleLater}
              className={`py-2 px-3 rounded-xl border font-semibold text-xs transition cursor-pointer whitespace-nowrap ${
                isDark
                  ? 'bg-[#171B24] hover:bg-[#1E2430] border-[#2B3242] text-[#CBD5E1] hover:text-[#F8FAFC]'
                  : 'bg-[#FAF8F5] hover:bg-[#F3EFE9] border-[#E5E0D8] text-[#374151] hover:text-[#111318]'
              }`}
            >
              Maybe Later
            </button>
          </div>

          <div
            className={`flex items-center gap-1.5 mt-2 text-[10px] ${
              isDark ? 'text-[#94A3B8]' : 'text-[#6B7280]'
            }`}
          >
            <ShieldCheck
              className={`w-3.5 h-3.5 shrink-0 ${
                isDark ? 'text-[#2DD4BF]' : 'text-[#0F766E]'
              }`}
            />
            <span>You can pause or customize reminders anytime.</span>
          </div>
        </div>
      </div>
    </div>
  );
};
