import React, { useState, useEffect } from 'react';
import { 
  X, 
  Crown, 
  Sparkles, 
  ExternalLink, 
  Volume2, 
  VolumeX, 
  CheckCircle2, 
  ArrowRight,
  ShieldCheck,
  Zap,
  Radio
} from 'lucide-react';
import { soundManager } from '../utils/audio';
import { recordAdShown, ADS_ENABLED } from '../utils/adManager';
import { isNativeCapacitor } from '../utils/platform';
import { AdSenseUnit } from './AdSenseUnit';
import { ADSENSE_INTERSTITIAL_SLOT } from '../services/adSenseService';

interface InterstitialAdModalProps {
  onClose: () => void;
  onOpenPremium: () => void;
}

export const InterstitialAdModal: React.FC<InterstitialAdModalProps> = ({
  onClose,
  onOpenPremium,
}) => {
  // Completely dormant when ads are disabled or running inside native Capacitor
  if (!ADS_ENABLED || isNativeCapacitor()) {
    return null;
  }

  const [countdown, setCountdown] = useState<number>(5);
  const [canSkip, setCanSkip] = useState<boolean>(false);
  const [adMuted, setAdMuted] = useState<boolean>(false);

  useEffect(() => {
    if (countdown > 0) {
      const timer = setTimeout(() => {
        setCountdown(prev => prev - 1);
      }, 1000);
      return () => clearTimeout(timer);
    } else {
      setCanSkip(true);
    }
  }, [countdown]);

  const handleDismiss = () => {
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
    <div className="fixed inset-0 z-50 bg-slate-900/50 dark:bg-black/95 backdrop-blur-md dark:backdrop-blur-xl flex items-center justify-center p-3 sm:p-4 animate-fadeIn">
      <div className="w-full max-w-sm bg-white border border-[#E2E8F0] dark:bg-gradient-to-b dark:from-[#181726] dark:to-[#0f0e1a] dark:border-2 dark:border-slate-700/80 rounded-3xl dark:rounded-[32px] p-4 sm:p-5 shadow-[0_20px_50px_rgba(15,23,42,0.16)] dark:shadow-[0_0_60px_rgba(0,0,0,0.9)] flex flex-col justify-between relative max-h-[92vh] overflow-y-auto no-scrollbar">
        
        {/* Top Header Bar with Timer & Skip Button */}
        <div className="flex items-center justify-between pb-3 border-b border-[#E2E8F0] dark:border-slate-800">
          <div className="flex items-center gap-1.5 bg-[#F1F5F9] border border-[#E2E8F0] text-[#0F172A] dark:bg-slate-900/90 dark:border-slate-700/80 px-2.5 py-1 rounded-full text-[10px] dark:text-slate-300 font-bold">
            <span className="w-2 h-2 rounded-full bg-[#006A63] dark:bg-emerald-400 animate-ping" />
            <span>Google AdSense • Interstitial</span>
          </div>

          <div className="flex items-center gap-2">
            <button
              onClick={() => setAdMuted(!adMuted)}
              className="p-1.5 rounded-full bg-[#F1F5F9] text-[#475569] hover:text-[#0F172A] dark:bg-slate-800 dark:text-slate-400 dark:hover:text-slate-200 text-xs cursor-pointer"
              title="Toggle Audio"
            >
              {adMuted ? <VolumeX className="w-3.5 h-3.5" /> : <Volume2 className="w-3.5 h-3.5" />}
            </button>

            {canSkip ? (
              <button
                onClick={handleDismiss}
                className="bg-[#9B2F00] hover:bg-[#5D1800] text-white dark:bg-amber-500 dark:hover:bg-amber-400 dark:text-slate-950 px-3 py-1 rounded-full text-xs font-bold dark:font-black flex items-center gap-1 shadow-sm dark:shadow-md transition-transform active:scale-95 animate-bounce cursor-pointer"
              >
                <span>Skip Ad</span>
                <X className="w-3.5 h-3.5" />
              </button>
            ) : (
              <div className="bg-[#F1F5F9] text-[#475569] border border-[#E2E8F0] dark:bg-slate-800 dark:text-slate-300 px-2.5 py-1 rounded-full text-xs font-mono font-bold flex items-center gap-1 dark:border-slate-700">
                <span className="text-[#B45309] dark:text-amber-400">{countdown}s</span>
                <span className="text-[10px] text-[#64748B] dark:text-slate-400">Skip</span>
              </div>
            )}
          </div>
        </div>

        {/* Live AdSense Unit */}
        <div className="my-3 space-y-2.5">
          <AdSenseUnit 
            slotId={ADSENSE_INTERSTITIAL_SLOT}
            format="rectangle"
            onAdClick={handleDismiss}
          />

          <div className="text-center text-[10px] text-[#64748B] dark:text-slate-500">
            Powered by Google AdSense • 1 ad intermission every 10 min for free tier
          </div>
        </div>

        {/* Upgrade to Premium Ad-Free Card */}
        <div className="mt-1 bg-[#F8FAFC] border border-[#E2E8F0] dark:bg-[#1b152d] dark:border-purple-600/50 rounded-2xl p-3.5 space-y-2.5 dark:shadow-lg">
          <div className="flex items-center gap-2.5">
            <div className="w-9 h-9 rounded-xl bg-[#F3E8FF] border border-[#E2E8F0] text-[#6D28D9] dark:w-8 dark:h-8 dark:border-transparent dark:bg-purple-600 dark:text-white flex items-center justify-center dark:shadow-md shrink-0">
              <Crown className="w-4 h-4" />
            </div>
            <div>
              <div className="text-xs font-daybreak-serif dark:font-sans font-bold dark:font-black text-[#0F172A] dark:text-purple-200">
                Hate Ads? Get 100% Ad-Free
              </div>
              <div className="text-[10px] text-[#475569] dark:text-purple-300/80">
                Starting at just ₹19/month • Always Ad-Free
              </div>
            </div>
          </div>

          <button
            onClick={handleGoPremium}
            className="w-full bg-[#9B2F00] hover:bg-[#5D1800] dark:bg-gradient-to-r dark:from-purple-600 dark:via-indigo-600 dark:to-purple-600 dark:hover:from-purple-500 dark:hover:to-indigo-500 active:scale-98 text-white font-bold dark:font-extrabold py-2.5 px-3 rounded-xl text-xs flex items-center justify-center gap-1.5 dark:shadow-lg dark:shadow-purple-950 dark:border dark:border-purple-400/30 transition-all cursor-pointer"
          >
            <Sparkles className="w-3.5 h-3.5 text-white dark:text-amber-300" />
            <span>UPGRADE TO VIP</span>
            <ArrowRight className="w-3.5 h-3.5" />
          </button>
        </div>

      </div>
    </div>
  );
};

