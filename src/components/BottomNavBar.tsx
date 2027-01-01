import React from 'react';
import { Swords, Target, Trophy, BookOpen, Sparkles } from 'lucide-react';
import { soundManager } from '../utils/audio';

export type TabType = 'arena' | 'practice' | 'leaderboard' | 'mistakes' | 'ai_coach';

interface BottomNavBarProps {
  currentTab: TabType;
  onSelectTab: (tab: TabType) => void;
  mistakeCount?: number;
}

export const BottomNavBar: React.FC<BottomNavBarProps> = ({
  currentTab,
  onSelectTab,
  mistakeCount = 0,
}) => {
  const tabs = [
    { id: 'arena' as TabType, label: '1v1 Arena', icon: Swords },
    { id: 'practice' as TabType, label: 'PYQ Drill', icon: Target },
    { id: 'leaderboard' as TabType, label: 'Ranks', icon: Trophy },
    { id: 'mistakes' as TabType, label: 'Vault', icon: BookOpen, badge: mistakeCount },
    { id: 'ai_coach' as TabType, label: 'AI Mentor', icon: Sparkles },
  ];

  return (
    <nav className="w-full md:hidden bg-white dark:bg-[#0E1118] border-t border-[#E5E0D8] dark:border-[#1F2430] px-2 pt-2 pb-[max(0.6rem,env(safe-area-inset-bottom))] flex items-center justify-around z-30 shrink-0 shadow-[0_-2px_10px_rgba(15,23,42,0.04)] dark:shadow-none mt-auto transition-colors duration-200">
      {tabs.map(tab => {
        const isActive = currentTab === tab.id;
        const Icon = tab.icon;

        return (
          <button
            key={tab.id}
            onClick={() => {
              soundManager.playTap();
              onSelectTab(tab.id);
            }}
            className={`flex flex-col items-center justify-center py-1.5 px-2.5 rounded-xl transition-colors duration-75 active:scale-95 relative cursor-pointer touch-manipulation ${
              isActive
                ? 'bg-[#FFF7ED] text-[#C2410C] font-bold border border-transparent dark:bg-[#2B160C] dark:text-[#FB923C] dark:border-[#9A3412]/70'
                : 'text-[#374151] hover:text-[#111318] dark:text-[#64748B] dark:hover:text-[#CBD5E1] font-medium'
            }`}
          >
            <div className="relative">
              <Icon className={`w-5 h-5 ${isActive ? 'text-[#C2410C] dark:text-[#FB923C]' : 'text-[#374151] dark:text-[#64748B]'}`} />
              {tab.badge && tab.badge > 0 ? (
                <span className="absolute -top-1.5 -right-2.5 bg-[#B91C1C] dark:bg-[#EF4444] text-white text-[9px] font-extrabold px-1 min-w-4 h-4 rounded-full flex items-center justify-center border border-white dark:border-[#0E1118] shadow-xs leading-none">
                  {tab.badge >= 10 ? '10+' : tab.badge}
                </span>
              ) : null}
            </div>
            <span className={`text-[10px] mt-1 tracking-tight ${isActive ? 'text-[#C2410C] dark:text-[#FB923C] font-bold' : 'text-[#374151] dark:text-[#64748B]'}`}>
              {tab.label}
            </span>
          </button>
        );
      })}
    </nav>
  );
};
