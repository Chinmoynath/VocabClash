import React from 'react';
import { Flame, Volume2, VolumeX, Shield, Crown } from 'lucide-react';
import { PlayerProfile, UserSubscription, DailyStreakState } from '../types';
import { NotificationActionRoute } from '../types/notifications';
import { soundManager } from '../utils/audio';
import { extractCleanUserName } from '../utils/nameHelper';
import { NotificationBell } from './NotificationBell';
import { ThemeToggleButton } from './ThemeToggleButton';

interface TopBarProps {
  player: PlayerProfile;
  subscription: UserSubscription;
  dailyStreak: DailyStreakState;
  soundEnabled: boolean;
  onToggleSound: () => void;
  onOpenProfile: () => void;
  onOpenPremium: () => void;
  onOpenStreak: () => void;
  onOpenStats?: () => void;
  onOpenTour?: () => void;
  onOpenBattleAnalytics?: () => void;
  onOpenAdminImporter?: () => void;
  onOpenAdminArticles?: () => void;
  onOpenAdminPush?: () => void;
  onNotificationNavigate?: (route: NotificationActionRoute) => void;
  currentUserUid?: string | null;
  isAdmin?: boolean;
  isLoadingProfile?: boolean;
}

export const TopBar: React.FC<TopBarProps> = ({
  player,
  subscription,
  dailyStreak,
  soundEnabled,
  onToggleSound,
  onOpenProfile,
  onOpenPremium,
  onOpenStreak,
  onOpenStats,
  onOpenBattleAnalytics,
  onOpenAdminImporter,
  onOpenAdminArticles,
  onOpenAdminPush,
  onNotificationNavigate,
  currentUserUid = null,
  isAdmin = false,
  isLoadingProfile = false,
}) => {
  // Preload and track photo URL load state to avoid generic avatar flash
  const [photoLoaded, setPhotoLoaded] = React.useState<boolean>(false);

  React.useEffect(() => {
    if (!player.photoURL) {
      setPhotoLoaded(false);
      return;
    }

    let isSubscribed = true;
    const img = new Image();
    img.src = player.photoURL;

    if (img.complete) {
      setPhotoLoaded(true);
    } else {
      setPhotoLoaded(false);
      img.onload = () => {
        if (isSubscribed) setPhotoLoaded(true);
      };
      img.onerror = () => {
        if (isSubscribed) setPhotoLoaded(false);
      };
    }

    return () => {
      isSubscribed = false;
    };
  }, [player.photoURL]);

  return (
    <header className="w-full bg-white/95 dark:bg-[#0E1118]/95 backdrop-blur-xl px-3 sm:px-4 py-2.5 sm:py-3.5 pt-[max(0.65rem,env(safe-area-inset-top,0px))] border-b border-[#E2E8F0] dark:border-[#1F2430] flex items-center justify-between z-30 shrink-0 shadow-[0_1px_2px_rgba(15,23,42,0.04)] dark:shadow-none min-h-[3.75rem] sm:min-h-[4.25rem] transition-colors duration-200">
      {/* User Rank & Avatar */}
      {isLoadingProfile ? (
        <div
          id="topbar-profile-skeleton"
          className="flex items-center gap-2.5 sm:gap-3 text-left min-w-0 flex-1 max-w-[46%] sm:max-w-[280px] md:max-w-none mr-1.5 animate-pulse select-none"
          aria-busy="true"
          aria-label="Loading profile..."
        >
          <div className="relative shrink-0 flex items-center justify-center">
            <div className="w-10 h-10 sm:w-11 sm:h-11 rounded-full bg-[#E2E8F0] dark:bg-[#1A1F2B] border border-[#CBD5E1] dark:border-[#262C3A] shadow-xs" />
            <div className="absolute -bottom-0.5 -right-1 bg-[#CBD5E1] dark:bg-[#262C3A] border border-white dark:border-[#0E1118] w-7 sm:w-8 h-3.5 rounded-full" />
          </div>

          <div className="min-w-0 flex-1 flex flex-col justify-center space-y-1.5">
            <div className="flex items-center gap-1.5 min-w-0">
              <div className="h-3.5 sm:h-4 w-24 sm:w-28 bg-[#E2E8F0] dark:bg-[#1A1F2B] rounded-md" />
            </div>
            <div className="flex items-center gap-1 mt-0.5">
              <div className="h-3 w-16 bg-[#F1F5F9] dark:bg-[#171B24] rounded-md" />
            </div>
          </div>
        </div>
      ) : (
        <button
          onClick={onOpenProfile}
          id="topbar-profile-button"
          className="flex items-center gap-2.5 sm:gap-3 text-left group hover:opacity-95 transition-all min-w-0 flex-1 max-w-[46%] sm:max-w-[280px] md:max-w-none mr-1.5 cursor-pointer"
        >
          <div className="relative shrink-0 flex items-center justify-center">
            {player.photoURL ? (
              <>
                <img
                  src={player.photoURL}
                  alt={player.name}
                  className={`w-10 h-10 sm:w-11 sm:h-11 rounded-full object-cover shadow-xs dark:shadow-sm border-2 border-[#9B2F00]/25 dark:border-[#C8430D]/70 ring-1 ring-[#9B2F00]/10 dark:ring-[#C8430D]/25 transition-opacity duration-200 ${
                    photoLoaded ? 'opacity-100' : 'opacity-0'
                  }`}
                  referrerPolicy="no-referrer"
                />
                {!photoLoaded && (
                  <div className="absolute inset-0 w-10 h-10 sm:w-11 sm:h-11 rounded-full bg-[#E2E8F0] dark:bg-[#1A1F2B] border border-[#CBD5E1] dark:border-[#262C3A] animate-pulse" />
                )}
              </>
            ) : (
              <div className="w-10 h-10 sm:w-11 sm:h-11 rounded-full bg-[#9B2F00] text-white dark:bg-[#C8430D] flex items-center justify-center text-xl shadow-xs dark:shadow-sm border-2 border-[#FFEDE8] dark:border-[#2B160C]">
                {player.avatar}
              </div>
            )}
            <div className="absolute -bottom-0.5 -right-1 bg-[#0F172A] dark:bg-[#F8FAFC] text-[9px] sm:text-[10px] font-black px-1.5 py-0.5 rounded-full border border-white dark:border-[#0E1118] shadow-xs leading-none text-white dark:text-[#0A0D13] tracking-tight z-10">
              Lv.{player.level}
            </div>
          </div>

          <div className="min-w-0 flex-1 flex flex-col justify-center">
            <div className="flex items-center gap-1.5 min-w-0">
              <span className="font-bold text-xs sm:text-sm text-[#0F172A] dark:text-[#F8FAFC] group-hover:text-[#9B2F00] dark:group-hover:text-[#FB923C] transition-colors truncate block leading-tight">
                {extractCleanUserName(player.name, player.email)}
              </span>
              <span className="text-[9px] sm:text-[10px] bg-[#F1F5F9] dark:bg-[#171B24] text-[#475569] dark:text-[#94A3B8] px-1 py-0.5 rounded font-mono hidden xs:inline shrink-0 border border-[#E2E8F0] dark:border-[#262C3A]">
                🇮🇳 IN
              </span>
            </div>
            <div className="flex items-center gap-1 text-[11px] sm:text-xs text-[#475569] dark:text-[#CBD5E1] font-medium leading-tight mt-0.5">
              <Shield className="w-3.5 h-3.5 text-[#9B2F00] dark:text-[#F59E0B] shrink-0" />
              <span className="font-bold text-[#0F172A] dark:text-[#E2E8F0] font-daybreak-mono">{player.rankPoints} LP</span>
            </div>
          </div>
        </button>
      )}

      {/* Center/Right Stats, Streak, Premium Button, Theme Toggle & Sound Controls */}
      <div className="flex items-center gap-1 sm:gap-2 shrink-0">
        {/* Daily Streak Indicator */}
        <button
          onClick={() => {
            soundManager.playTap();
            onOpenStreak();
          }}
          className={`flex items-center gap-1 px-2 sm:px-2.5 py-1.5 rounded-full text-xs font-bold transition-all shadow-xs border cursor-pointer ${
            dailyStreak.currentStreak > 0
              ? 'bg-[#FEF3C7] border-[#FDE68A] text-[#B45309] hover:bg-[#FDE68A]/75 dark:bg-[#2A1B0A] dark:border-[#854D0E]/70 dark:text-[#FBBF24] dark:hover:border-[#F59E0B]/80 dark:hover:bg-[#36220B]'
              : 'bg-[#F1F5F9] border-[#E2E8F0] text-[#64748B] hover:bg-[#E2E8F0]/75 dark:bg-[#171B24] dark:border-[#262C3A] dark:text-[#94A3B8] dark:hover:bg-[#1E2430]'
          }`}
          title={`Daily Streak: ${dailyStreak.currentStreak} Days (Resets to 0 if 1 day missed)`}
        >
          <Flame className={`w-3.5 h-3.5 sm:w-4 sm:h-4 shrink-0 ${
            dailyStreak.currentStreak > 0 
              ? 'fill-[#D97706] text-[#B45309] dark:fill-[#F59E0B] dark:text-[#FBBF24] animate-bounce' 
              : 'text-[#94A3B8] dark:text-[#64748B]'
          }`} />
          <span className="font-daybreak-mono text-xs font-bold">{dailyStreak.currentStreak}d</span>
        </button>

        {/* Premium Badge / Button */}
        <button
          onClick={() => {
            soundManager.playTap();
            onOpenPremium();
          }}
          className={`flex items-center gap-1 px-2 sm:px-3 py-1.5 rounded-full text-xs font-bold transition-all shadow-xs cursor-pointer ${
            subscription.isPremium
              ? 'bg-[#FEF3C7] border border-[#FDE68A] text-[#B45309] hover:bg-[#FDE68A]/70 dark:bg-[#231738] dark:border-[#5B21B6]/70 dark:text-[#C4B5FD] dark:hover:bg-[#2D1D47]'
              : 'bg-[#B45309] hover:bg-[#92400E] text-white shadow-sm active:scale-95'
          }`}
          title={subscription.isPremium ? 'View Premium Benefits' : 'Upgrade to Premium'}
        >
          <Crown className={`w-3.5 h-3.5 shrink-0 ${subscription.isPremium ? 'text-[#B45309] fill-[#B45309]/20 dark:text-[#C4B5FD] dark:fill-[#C4B5FD]/25' : 'text-[#FEF3C7] fill-[#FDE68A]/45'}`} />
          <span className="text-[11px] sm:text-xs tracking-tight font-black">
            {subscription.isPremium ? 'VIP' : 'PRO'}
          </span>
        </button>

        {/* Admin Quick Portal Access Icons */}
        {isAdmin && (
          <div className="flex items-center gap-1 sm:gap-1.5">
            {onOpenAdminArticles && (
              <button
                onClick={() => {
                  soundManager.playTap();
                  onOpenAdminArticles();
                }}
                className="flex items-center gap-1 px-2 sm:px-2.5 py-1.5 rounded-full text-xs font-black bg-purple-600 hover:bg-purple-500 text-white shadow-sm transition-all cursor-pointer"
                title="Open Articles Editorial Studio (/admin/articles)"
              >
                <span>✍️</span>
                <span className="text-[10px] uppercase tracking-wider font-extrabold hidden md:inline">Articles</span>
              </button>
            )}
            {onOpenAdminImporter && (
              <button
                onClick={() => {
                  soundManager.playTap();
                  onOpenAdminImporter();
                }}
                className="flex items-center gap-1 px-2 sm:px-2.5 py-1.5 rounded-full text-xs font-black bg-amber-500 hover:bg-amber-400 text-slate-950 shadow-sm transition-all cursor-pointer"
                title="Open Admin PYQ PDF Importer"
              >
                <span>📁</span>
                <span className="text-[10px] uppercase tracking-wider font-extrabold hidden md:inline">PYQ Import</span>
              </button>
            )}
          </div>
        )}

        {/* Day / Night Theme Switcher */}
        <ThemeToggleButton id="topbar-theme-toggle" />

        {/* Notification Bell with Unread Red Dot */}
        <NotificationBell
          currentUserUid={currentUserUid}
          isAdmin={isAdmin}
          onNavigateRoute={onNotificationNavigate}
          onOpenAdminPushComposer={onOpenAdminPush}
        />

        {/* Audio Toggle */}
        <button
          onClick={() => {
            soundManager.playTap();
            onToggleSound();
          }}
          className="w-8 h-8 sm:w-9 sm:h-9 rounded-full bg-white hover:bg-[#F1F5F9] text-[#475569] border border-[#E2E8F0] dark:bg-[#171B24] dark:hover:bg-[#1F2430] dark:text-[#CBD5E1] dark:border-[#262C3A] flex items-center justify-center transition-all shrink-0 active:scale-95 shadow-xs cursor-pointer"
          title={soundEnabled ? 'Mute Sound Effects' : 'Enable Sound Effects'}
          aria-label={soundEnabled ? 'Mute Sound Effects' : 'Enable Sound Effects'}
        >
          {soundEnabled ? (
            <Volume2 className="w-4 h-4 text-[#006A63] dark:text-[#CBD5E1]" />
          ) : (
            <VolumeX className="w-4 h-4 text-[#94A3B8] dark:text-[#64748B]" />
          )}
        </button>
      </div>
    </header>
  );
};
