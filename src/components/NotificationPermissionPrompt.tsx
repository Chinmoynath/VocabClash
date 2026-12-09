import React, { useState } from 'react';
import { Bell, X, ShieldCheck } from 'lucide-react';
import { notificationService } from '../services/notificationService';
import { soundManager } from '../utils/audio';

interface NotificationPermissionPromptProps {
  visible: boolean;
}

export const NotificationPermissionPrompt: React.FC<NotificationPermissionPromptProps> = ({
  visible,
}) => {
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
      className="fixed bottom-20 md:bottom-6 right-3 left-3 sm:left-auto sm:right-6 sm:w-[390px] z-40 bg-slate-900/95 backdrop-blur-xl border border-amber-500/35 rounded-2xl p-4 shadow-2xl shadow-black/60"
    >
      <div className="flex items-start gap-3">
        <div className="w-10 h-10 rounded-xl bg-amber-500/15 border border-amber-500/35 flex items-center justify-center text-amber-400 shrink-0 mt-0.5">
          <Bell className="w-5 h-5" />
        </div>
        <div className="flex-1 min-w-0">
          <div className="flex items-start justify-between gap-2">
            <h3 className="text-sm font-black text-white leading-snug">
              Stay consistent with study reminders?
            </h3>
            <button
              type="button"
              onClick={handleLater}
              aria-label="Dismiss reminder prompt"
              className="text-slate-400 hover:text-slate-200 p-1 rounded-lg transition cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
          <p className="text-xs text-slate-300 mt-1 leading-relaxed">
            Get gentle reminders for Daily Challenges, Mistake Vault revisions, and important exam PYQs. Automatic quiet hours apply from 10 PM to 7 AM.
          </p>

          {feedback && (
            <p className="text-[11px] text-amber-300 bg-amber-500/10 border border-amber-500/25 rounded-lg px-2.5 py-1.5 mt-2">
              {feedback}
            </p>
          )}

          <div className="flex items-center gap-2 mt-3">
            <button
              type="button"
              disabled={isRequesting}
              onClick={handleEnable}
              className="flex-1 py-2 px-3 rounded-xl bg-amber-500 hover:bg-amber-400 disabled:opacity-60 text-slate-950 font-black text-xs transition cursor-pointer"
            >
              {isRequesting ? 'Enabling...' : 'Enable Reminders'}
            </button>
            <button
              type="button"
              disabled={isRequesting}
              onClick={handleLater}
              className="py-2 px-3 rounded-xl bg-slate-800 hover:bg-slate-700 border border-slate-700 text-slate-200 font-bold text-xs transition cursor-pointer"
            >
              Maybe Later
            </button>
          </div>

          <div className="flex items-center gap-1.5 mt-2 text-[10px] text-slate-400">
            <ShieldCheck className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
            <span>You can pause or customize reminders anytime.</span>
          </div>
        </div>
      </div>
    </div>
  );
};
