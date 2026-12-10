import React from 'react';
import { BellRing, ArrowRight, X } from 'lucide-react';
import type { ForegroundNotificationBanner } from '../types/notifications';
import { notificationService } from '../services/notificationService';
import { soundManager } from '../utils/audio';

interface ForegroundNotificationToastProps {
  banner: ForegroundNotificationBanner | null;
}

export const ForegroundNotificationToast: React.FC<ForegroundNotificationToastProps> = ({
  banner,
}) => {
  if (!banner) return null;

  return (
    <div
      role="status"
      aria-live="polite"
      className="fixed top-4 left-3 right-3 sm:left-auto sm:right-5 sm:w-[380px] z-[90] bg-slate-900/95 backdrop-blur-xl border border-amber-400/45 rounded-2xl p-3.5 shadow-2xl shadow-black/70"
    >
      <div className="flex items-start gap-3">
        <div className="w-9 h-9 rounded-xl bg-amber-500/20 border border-amber-500/40 flex items-center justify-center text-amber-400 shrink-0">
          <BellRing className="w-4 h-4" />
        </div>
        <button
          type="button"
          onClick={() => {
            soundManager.playTap();
            notificationService.openForegroundBanner();
          }}
          className="flex-1 text-left min-w-0 cursor-pointer"
        >
          <div className="flex items-center gap-1.5 mb-0.5">
            <span className="text-[9px] font-black uppercase tracking-wider px-1.5 py-0.5 rounded bg-emerald-500/15 text-emerald-300 border border-emerald-500/35">
              Remote Push
            </span>
            <span className="text-[10px] font-mono text-slate-400 truncate">
              {banner.platform === 'android_native' ? 'Android FCM' : 'Web Push'}
            </span>
          </div>
          <p className="text-xs font-black text-white leading-snug truncate">{banner.title}</p>
          <p className="text-[11px] text-slate-300 mt-0.5 line-clamp-2 leading-relaxed">
            {banner.body}
          </p>
          <span className="inline-flex items-center gap-1 text-[10px] font-bold text-amber-400 mt-1.5">
            <span>Open now</span>
            <ArrowRight className="w-3 h-3" />
          </span>
        </button>
        <button
          type="button"
          onClick={() => {
            soundManager.playTap();
            notificationService.dismissForegroundBanner();
          }}
          aria-label="Dismiss notification"
          className="p-1 text-slate-400 hover:text-white rounded-lg transition cursor-pointer"
        >
          <X className="w-4 h-4" />
        </button>
      </div>
    </div>
  );
};
