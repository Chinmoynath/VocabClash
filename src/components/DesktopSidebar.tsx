import React from 'react';
import { 
  Swords, 
  Target, 
  Trophy, 
  BookOpen, 
  Sparkles, 
  Flame, 
  Shield, 
  Crown, 
  User, 
  HelpCircle,
  Zap,
  LogIn,
  BarChart3
} from 'lucide-react';
import { TabType } from './BottomNavBar';
import { PlayerProfile, UserSubscription, DailyStreakState } from '../types';
import { soundManager } from '../utils/audio';
import { VocabClashLogo } from './VocabClashLogo';
import { ThemeSegmentedControl } from './ThemeToggleButton';
import { extractCleanUserName } from '../utils/nameHelper';
import { User as FirebaseUser } from 'firebase/auth';

interface DesktopSidebarProps {
  currentTab: TabType;
  onSelectTab: (tab: TabType) => void;
  player: PlayerProfile;
  subscription: UserSubscription;
  subscriptionHydrated?: boolean;
  dailyStreak: DailyStreakState;
  currentUser?: FirebaseUser | null;
  mistakeCount?: number;
  onOpenProfile: () => void;
  onOpenPremium: () => void;
  onOpenStreak: () => void;
  onOpenStats?: () => void;
  onOpenTour?: () => void;
  onOpenAppGuide?: () => void;
  onOpenArticles?: () => void;
  isAdmin?: boolean;
  onOpenAdminArticles?: () => void;
  onOpenAdminImporter?: () => void;
  onOpenBattleAnalytics?: () => void;
  isLoadingProfile?: boolean;
}

export const DesktopSidebar: React.FC<DesktopSidebarProps> = ({
  currentTab,
  onSelectTab,
  player,
  subscription,
  subscriptionHydrated = true,
  dailyStreak,
  currentUser,
  mistakeCount = 0,
  onOpenProfile,
  onOpenPremium,
  onOpenStreak,
  onOpenStats,
  onOpenTour,
  onOpenAppGuide,
  onOpenArticles,
  isAdmin = false,
  onOpenAdminArticles,
  onOpenAdminImporter,
  onOpenBattleAnalytics,
  isLoadingProfile = false,
}) => {
  const navItems = [
    {
      id: 'arena' as TabType,
      label: '1v1 Arena',
      sublabel: 'Live Ranked Duels',
      icon: Swords,
      darkColor: 'dark:text-[#FB923C]',
      darkActiveBg: 'dark:bg-[#2B160C] dark:border-[#9A3412]/70 dark:text-[#FB923C]',
    },
    {
      id: 'practice' as TabType,
      label: 'PYQ Drill',
      sublabel: '24,000+ Exam Pool',
      icon: Target,
      darkColor: 'dark:text-[#FB923C]',
      darkActiveBg: 'dark:bg-[#2B160C] dark:border-[#9A3412]/70 dark:text-[#FB923C]',
    },
    {
      id: 'leaderboard' as TabType,
      label: 'Leaderboard',
      sublabel: 'Ranks & Cadres',
      icon: Trophy,
      darkColor: 'dark:text-[#FB923C]',
      darkActiveBg: 'dark:bg-[#2B160C] dark:border-[#9A3412]/70 dark:text-[#FB923C]',
    },
    {
      id: 'mistakes' as TabType,
      label: 'Mistake Vault',
      sublabel: 'Spaced Repetition',
      icon: BookOpen,
      darkColor: 'dark:text-[#FB923C]',
      darkActiveBg: 'dark:bg-[#2B160C] dark:border-[#9A3412]/70 dark:text-[#FB923C]',
      badge: mistakeCount,
    },
    {
      id: 'ai_coach' as TabType,
      label: 'AI Vocab Mentor',
      sublabel: 'Performance Diagnostics',
      icon: Sparkles,
      darkColor: 'dark:text-[#FB923C]',
      darkActiveBg: 'dark:bg-[#2B160C] dark:border-[#9A3412]/70 dark:text-[#FB923C]',
    },
  ];

  return (
    <aside 
      id="vocabclash-desktop-sidebar"
      aria-label="Main Navigation Sidebar"
      className="hidden md:flex flex-col w-64 lg:w-72 bg-white dark:bg-[#0E1118] border-r border-[#E2E8F0] dark:border-[#1F2430] shrink-0 h-full max-h-screen overflow-y-auto overscroll-contain select-none z-20 custom-scrollbar transition-colors duration-200"
    >
      <div className="flex flex-col min-h-full justify-between p-3.5 lg:p-4 gap-4 pb-6">
        {/* Top: Brand & Logo & Navigation */}
        <div className="space-y-5">
          <div className="flex items-center justify-between px-1">
            <div className="flex items-center gap-2.5">
              <VocabClashLogo size="md" className="rounded-xl shadow-xs dark:shadow-md ring-1 ring-[#E2E8F0] dark:ring-amber-400/30" />
              <div>
                <div className="flex items-center gap-1.5">
                  <span className="font-black text-base text-[#0F172A] dark:text-white tracking-tight">VocabClash</span>
                  <span className="text-[9px] bg-[#FEF3C7] text-[#B45309] border border-[#FDE68A] dark:bg-amber-500/20 dark:text-amber-300 dark:border-amber-500/30 px-1 py-0.2 rounded font-bold uppercase tracking-wider">
                    Govt PYQs
                  </span>
                </div>
                <p className="text-[11px] text-[#64748B] dark:text-slate-400 flex items-center gap-1.5 mt-0.5">
                  <span className="w-1.5 h-1.5 rounded-full bg-[#006A63] dark:bg-emerald-500 animate-pulse" />
                  <span>Live Arena Active</span>
                </p>
              </div>
            </div>
          </div>

          {/* Navigation Items */}
          <nav className="space-y-1.5">
            {navItems.map(item => {
              const isActive = currentTab === item.id;
              const Icon = item.icon;

              return (
                <button
                  key={item.id}
                  onClick={() => {
                    soundManager.playTap();
                    onSelectTab(item.id);
                  }}
                  className={`w-full flex items-center justify-between px-3.5 py-2.5 rounded-xl border text-left transition-all group cursor-pointer ${
                    isActive
                      ? `bg-[#FFEDE8] border-[#FFD6C9] text-[#9B2F00] font-bold shadow-xs ${item.darkActiveBg}`
                      : 'bg-transparent border-transparent hover:bg-[#F1F5F9] hover:border-[#E2E8F0] text-[#475569] hover:text-[#0F172A] dark:hover:bg-[#171B24] dark:hover:border-[#262C3A] dark:text-[#94A3B8] dark:hover:text-[#F8FAFC]'
                  }`}
                >
                  <div className="flex items-center gap-3 min-w-0">
                    <div className={`p-1.5 rounded-lg ${isActive ? 'bg-white/90 dark:bg-[#1C120E]' : 'bg-[#F1F5F9] group-hover:bg-white dark:bg-[#171B24] dark:group-hover:bg-[#1E2430]'}`}>
                      <Icon className={`w-4 h-4 ${isActive ? `text-[#9B2F00] ${item.darkColor}` : 'text-[#64748B] group-hover:text-[#0F172A] dark:text-[#94A3B8] dark:group-hover:text-[#F8FAFC]'}`} />
                    </div>
                    <div className="min-w-0 truncate">
                      <div className={`text-xs font-semibold truncate ${isActive ? 'text-[#9B2F00] dark:text-[#F8FAFC] font-bold' : 'text-[#0F172A] dark:text-[#CBD5E1]'}`}>
                        {item.label}
                      </div>
                      <div className={`text-[10px] truncate ${isActive ? 'text-[#5D1800]/80 dark:text-[#FDBA74]/80' : 'text-[#64748B] dark:text-[#64748B]'}`}>
                        {item.sublabel}
                      </div>
                    </div>
                  </div>

                  {item.badge && item.badge > 0 ? (
                    <span className="bg-[#BA1A1A] dark:bg-[#EF4444] text-white text-[10px] font-extrabold px-1.5 py-0.5 rounded-full border border-white dark:border-[#0E1118] shadow-xs shrink-0">
                      {item.badge}
                    </span>
                  ) : null}
                </button>
              );
            })}
          </nav>
        </div>

        {/* Bottom: Theme Switcher, Quick Stats, Admin Tools & User Profile Box */}
        <div className="space-y-3 pt-3 border-t border-[#E2E8F0] dark:border-[#1F2430] mt-auto">
          {/* Day / Night / Auto Segmented Switcher */}
          <ThemeSegmentedControl compact />

          {/* Quick Utility Strip: Streak and Articles side by side */}
          <div className="grid grid-cols-2 gap-2">
            <button
              onClick={() => {
                soundManager.playTap();
                onOpenStreak();
              }}
              className={`flex items-center gap-1.5 p-2 rounded-xl border text-xs font-bold transition-all cursor-pointer ${
                dailyStreak.currentStreak > 0
                  ? 'bg-[#FEF3C7] border-[#FDE68A] text-[#B45309] hover:bg-[#FDE68A]/70 dark:bg-[#2A1B0A] dark:border-[#854D0E]/70 dark:text-[#FBBF24] dark:hover:border-[#F59E0B]/80'
                  : 'bg-[#F8FAFC] border-[#E2E8F0] text-[#64748B] hover:text-[#0F172A] dark:bg-[#171B24] dark:border-[#262C3A] dark:text-[#94A3B8] dark:hover:text-[#F8FAFC]'
              }`}
              title="View Daily Streak Challenge"
            >
              <Flame className={`w-4 h-4 shrink-0 ${dailyStreak.currentStreak > 0 ? 'text-[#B45309] fill-[#D97706] dark:text-[#FBBF24] dark:fill-[#F59E0B] animate-bounce' : 'text-[#94A3B8] dark:text-[#64748B]'}`} />
              <div className="text-left leading-tight truncate">
                <span className="font-daybreak-mono">{dailyStreak.currentStreak}d</span> Streak
              </div>
            </button>

            {onOpenArticles ? (
              <button
                onClick={() => {
                  soundManager.playTap();
                  onOpenArticles();
                }}
                className="flex items-center gap-1.5 p-2 rounded-xl bg-[#F8FAFC] hover:bg-[#F1F5F9] border border-[#E2E8F0] hover:border-[#CBD5E1] dark:bg-[#171B24] dark:hover:bg-[#1E2430] dark:border-[#262C3A] dark:hover:border-[#7C2D12]/70 text-xs font-bold text-[#0F172A] dark:text-[#E2E8F0] transition-all text-left group cursor-pointer"
                title="SSC Vocabulary Articles, PYQ Trends & Exam Strategies (/articles)"
              >
                <BookOpen className="w-4 h-4 text-[#9B2F00] dark:text-[#FB923C] shrink-0 group-hover:scale-110 transition-transform" />
                <div className="text-left leading-tight truncate">
                  <span className="text-[#9B2F00] dark:text-[#FB923C] font-bold">Articles</span>
                </div>
              </button>
            ) : onOpenStats ? (
              <button
                onClick={() => {
                  soundManager.playTap();
                  onOpenStats();
                }}
                className="flex items-center gap-1.5 p-2 rounded-xl bg-[#F8FAFC] hover:bg-[#F1F5F9] border border-[#E2E8F0] hover:border-[#CBD5E1] dark:bg-[#171B24] dark:hover:bg-[#1E2430] dark:border-[#262C3A] dark:hover:border-[#7C2D12]/70 text-xs font-bold text-[#0F172A] dark:text-[#E2E8F0] transition-all text-left cursor-pointer"
                title="View Daily Solved Questions, Accuracy & Graph"
              >
                <BarChart3 className="w-4 h-4 text-[#9B2F00] dark:text-[#FB923C] shrink-0" />
                <div className="text-left leading-tight truncate">
                  <span className="text-[#9B2F00] dark:text-[#FB923C] font-daybreak-mono font-black">{player.pyqScore || 0}</span> Stats
                </div>
              </button>
            ) : (onOpenAppGuide || onOpenTour) ? (
              <button
                onClick={() => {
                  soundManager.playTap();
                  if (onOpenAppGuide) {
                    onOpenAppGuide();
                  } else if (onOpenTour) {
                    onOpenTour();
                  }
                }}
                className="flex items-center gap-1.5 p-2 rounded-xl bg-[#F8FAFC] hover:bg-[#F1F5F9] border border-[#E2E8F0] hover:border-[#CBD5E1] dark:bg-[#171B24] dark:hover:bg-[#1E2430] dark:border-[#262C3A] dark:hover:border-[#363E52] text-xs font-bold text-[#475569] dark:text-[#CBD5E1] transition-all text-left cursor-pointer"
                title="Official Rules & App Guide"
              >
                <BookOpen className="w-4 h-4 text-[#0051AF] dark:text-[#2DD4BF] shrink-0" />
                <span className="truncate">Rules & Guide</span>
              </button>
            ) : null}
          </div>

          {/* Admin Quick Access Trigger (Visible only for admin users) */}
          {isAdmin && (
            <div className="p-2.5 rounded-xl bg-[#F3E8FF] border border-[#E9D5FF] dark:bg-purple-950/40 dark:border-purple-500/30 space-y-1.5">
              <div className="flex items-center justify-between text-[10px] font-black uppercase tracking-wider text-[#6D28D9] dark:text-purple-300">
                <span>Admin Studio</span>
                <span className="w-1.5 h-1.5 rounded-full bg-[#6D28D9] dark:bg-purple-400 animate-pulse" />
              </div>
              <div className="grid grid-cols-3 gap-1 pt-0.5">
                {onOpenBattleAnalytics && (
                  <button
                    onClick={() => {
                      soundManager.playTap();
                      onOpenBattleAnalytics();
                    }}
                    className="px-1.5 py-1.5 rounded-lg bg-white hover:bg-[#E6F7F5] text-[#006A63] border border-[#CBD5E1] dark:bg-emerald-900/50 dark:hover:bg-emerald-800 dark:text-emerald-200 dark:border-emerald-500/40 text-[10px] font-bold transition flex flex-col items-center justify-center gap-0.5 cursor-pointer"
                    title="Open 1v1 Battle Analytics & Funnels"
                  >
                    <span>📊</span>
                    <span className="truncate">1v1 Stats</span>
                  </button>
                )}
                {onOpenAdminArticles && (
                  <button
                    onClick={() => {
                      soundManager.playTap();
                      onOpenAdminArticles();
                    }}
                    className="px-1.5 py-1.5 rounded-lg bg-white hover:bg-[#F3E8FF] text-[#6D28D9] border border-[#E9D5FF] dark:bg-purple-900/60 dark:hover:bg-purple-800 dark:text-purple-200 dark:border-purple-500/40 text-[10px] font-bold transition flex flex-col items-center justify-center gap-0.5 cursor-pointer"
                    title="Open Article Publishing Studio"
                  >
                    <span>✍️</span>
                    <span className="truncate">Articles</span>
                  </button>
                )}
                {onOpenAdminImporter && (
                  <button
                    onClick={() => {
                      soundManager.playTap();
                      onOpenAdminImporter();
                    }}
                    className="px-1.5 py-1.5 rounded-lg bg-white hover:bg-[#FEF3C7] text-[#B45309] border border-[#FDE68A] dark:bg-amber-900/40 dark:hover:bg-amber-800/60 dark:text-amber-300 dark:border-amber-500/40 text-[10px] font-bold transition flex flex-col items-center justify-center gap-0.5 cursor-pointer"
                    title="Open PYQ Importer"
                  >
                    <span>📁</span>
                    <span className="truncate">PYQ PDF</span>
                  </button>
                )}
              </div>
            </div>
          )}

          {/* Premium VIP Banner if not VIP (suppressed while entitlement is hydrating) */}
          {subscriptionHydrated && !subscription.isPremium ? (
            <button
              onClick={() => {
                soundManager.playTap();
                onOpenPremium();
              }}
              className="w-full bg-[#FEF3C7] hover:bg-[#FDE68A]/70 border border-[#FDE68A] dark:bg-gradient-to-r dark:from-purple-950/80 dark:to-indigo-950/80 dark:border-purple-500/40 dark:hover:border-purple-400/80 p-2.5 rounded-xl flex items-center justify-between text-left transition-all group shadow-xs cursor-pointer"
            >
              <div className="flex items-center gap-2">
                <div className="w-7 h-7 rounded-lg bg-[#B45309] text-white dark:bg-purple-600/30 dark:text-purple-300 flex items-center justify-center shrink-0 border border-[#B45309]/20 dark:border-purple-500/40">
                  <Crown className="w-3.5 h-3.5 text-[#FEF3C7] fill-[#FDE68A]/45 dark:text-amber-300 dark:fill-amber-300/40" />
                </div>
                <div>
                  <div className="text-xs font-black text-[#78350F] dark:text-white dark:group-hover:text-purple-200">
                    Upgrade to VIP
                  </div>
                  <div className="text-[10px] text-[#B45309] dark:text-purple-300/80">
                    ₹19/mo • Ad-Free + Unlimited
                  </div>
                </div>
              </div>
            </button>
          ) : (
            <div className="bg-[#FEF3C7] border border-[#FDE68A] text-[#B45309] dark:bg-purple-950/50 dark:border-purple-500/40 p-2 rounded-xl flex items-center justify-between text-xs dark:text-purple-300">
              <span className="flex items-center gap-1.5 font-bold">
                <Crown className="w-3.5 h-3.5 text-[#B45309] dark:text-amber-400 fill-[#B45309]/20 dark:fill-amber-400/40" />
                VIP Member Active
              </span>
              <span className="text-[10px] font-daybreak-mono bg-white dark:bg-purple-900/60 px-1.5 py-0.2 rounded border border-[#FDE68A] dark:border-purple-500/30 font-bold">PRO</span>
            </div>
          )}

          {/* User Card */}
          {isLoadingProfile ? (
            <div
              id="desktop-sidebar-profile-skeleton"
              className="bg-[#F8FAFC] dark:bg-[#12151C] border border-[#E2E8F0] dark:border-[#1F2430] p-2.5 rounded-2xl flex items-center justify-between animate-pulse select-none"
              aria-busy="true"
              aria-label="Loading profile..."
            >
              <div className="flex items-center gap-2.5 min-w-0 flex-1">
                <div className="relative shrink-0">
                  <div className="w-8 h-8 rounded-full bg-[#E2E8F0] dark:bg-[#1A1F2B] border border-[#CBD5E1] dark:border-[#262C3A]" />
                  <div className="absolute -bottom-1 -right-1 bg-[#CBD5E1] dark:bg-[#262C3A] border border-white dark:border-[#12151C] w-6 h-3 rounded-full" />
                </div>
                <div className="min-w-0 flex-1 space-y-1.5">
                  <div className="h-3 w-20 bg-[#E2E8F0] dark:bg-[#1A1F2B] rounded" />
                  <div className="h-2.5 w-14 bg-[#F1F5F9] dark:bg-[#171B24] rounded" />
                </div>
              </div>
              <div className="w-3.5 h-3.5 rounded bg-[#E2E8F0] dark:bg-[#1A1F2B] shrink-0" />
            </div>
          ) : (
            <div
              onClick={() => {
                soundManager.playTap();
                onOpenProfile();
              }}
              className="bg-[#F8FAFC] hover:bg-[#F1F5F9] border border-[#E2E8F0] hover:border-[#CBD5E1] dark:bg-[#12151C] dark:hover:bg-[#171B24] dark:border-[#1F2430] dark:hover:border-[#2B3242] p-2.5 rounded-2xl flex items-center justify-between cursor-pointer transition-all group"
            >
              <div className="flex items-center gap-2.5 min-w-0">
                <div className="relative shrink-0">
                  {player.photoURL ? (
                    <img
                      src={player.photoURL}
                      alt={player.name}
                      className="w-8 h-8 rounded-full object-cover shadow-xs border border-[#9B2F00]/25 dark:border-[#C8430D]/60"
                      referrerPolicy="no-referrer"
                    />
                  ) : (
                    <div className="w-8 h-8 rounded-full bg-[#9B2F00] text-white dark:bg-[#C8430D] flex items-center justify-center text-sm shadow-xs border border-[#FFEDE8] dark:border-[#2B160C]">
                      {player.avatar}
                    </div>
                  )}
                  <div className="absolute -bottom-1 -right-1 bg-[#0F172A] text-white dark:bg-[#F8FAFC] dark:text-[#0A0D13] text-[8px] font-bold px-1 rounded-full border border-white dark:border-[#12151C]">
                    Lv.{player.level}
                  </div>
                </div>

                <div className="min-w-0 flex-1">
                  <div className="text-xs font-bold text-[#0F172A] dark:text-[#F8FAFC] group-hover:text-[#9B2F00] dark:group-hover:text-[#FB923C] transition-colors truncate">
                    {extractCleanUserName(player.name, player.email)}
                  </div>
                  <div className="text-[10px] text-[#475569] dark:text-[#CBD5E1] font-daybreak-mono flex items-center gap-1">
                    <Shield className="w-3 h-3 text-[#9B2F00] dark:text-[#F59E0B] shrink-0" />
                    <span className="font-bold text-[#0F172A] dark:text-[#FBBF24]">{player.rankPoints} LP</span>
                    <span className="text-[#CBD5E1] dark:text-[#475569]">•</span>
                    <span className="text-[#64748B] dark:text-[#94A3B8] truncate font-sans">{player.tierTitle.replace(/[^\w\s]/gi, '')}</span>
                  </div>
                </div>
              </div>

              <div className="text-[10px] text-[#64748B] group-hover:text-[#0F172A] dark:text-[#94A3B8] dark:group-hover:text-[#F8FAFC] transition-colors">
                {currentUser ? '⚙️' : <LogIn className="w-3.5 h-3.5 text-[#9B2F00] dark:text-[#FB923C]" />}
              </div>
            </div>
          )}

        </div>
      </div>
    </aside>
  );
};
