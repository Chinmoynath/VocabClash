import React from 'react';
import { Moon, Sun, Monitor } from 'lucide-react';
import { useTheme, ThemePreference } from '../contexts/ThemeContext';
import { soundManager } from '../utils/audio';

interface ThemeToggleButtonProps {
  id?: string;
  className?: string;
}

/**
 * Compact, recognizable Sun/Moon theme switcher button for TopBar and compact headers.
 * Switches immediately between Day Mode and Night Mode without resetting application state.
 */
export const ThemeToggleButton: React.FC<ThemeToggleButtonProps> = ({
  id = 'topbar-theme-toggle',
  className = '',
}) => {
  const { isDark, toggleTheme } = useTheme();

  return (
    <button
      type="button"
      id={id}
      onClick={() => {
        soundManager.playTap();
        toggleTheme();
      }}
      aria-label={isDark ? 'Switch to Day Mode' : 'Switch to Night Mode'}
      title={isDark ? 'Switch to Day Mode' : 'Switch to Night Mode'}
      className={`w-8 h-8 sm:w-9 sm:h-9 rounded-full flex items-center justify-center border transition-all shrink-0 active:scale-95 cursor-pointer shadow-xs bg-white hover:bg-[#F1F5F9] border-[#E2E8F0] text-[#475569] hover:text-[#9B2F00] dark:bg-[#171B24] dark:hover:bg-[#1F2533] dark:border-[#262C3A] dark:text-[#FBBF24] dark:hover:text-[#FDE68A] ${className}`}
    >
      {isDark ? (
        <Sun className="w-4 h-4" aria-hidden="true" />
      ) : (
        <Moon className="w-4 h-4" aria-hidden="true" />
      )}
    </button>
  );
};

interface ThemeSegmentedControlProps {
  className?: string;
  compact?: boolean;
}

/**
 * Explicit Day / Night / Auto segmented theme switcher for Desktop Sidebar and Settings.
 */
export const ThemeSegmentedControl: React.FC<ThemeSegmentedControlProps> = ({
  className = '',
  compact = false,
}) => {
  const { theme, setTheme } = useTheme();

  const options: { id: ThemePreference; label: string; icon: React.ComponentType<{ className?: string }> }[] = [
    { id: 'light', label: 'Day', icon: Sun },
    { id: 'dark', label: 'Night', icon: Moon },
    { id: 'system', label: 'Auto', icon: Monitor },
  ];

  return (
    <div
      role="group"
      aria-label="Theme preference"
      className={`grid grid-cols-3 gap-1 p-1 rounded-xl border bg-[#F1F5F9] border-[#E2E8F0] dark:bg-[#12151C] dark:border-[#1F2430] ${className}`}
    >
      {options.map((opt) => {
        const Icon = opt.icon;
        const isActive = theme === opt.id;
        return (
          <button
            key={opt.id}
            type="button"
            onClick={() => {
              soundManager.playTap();
              setTheme(opt.id);
            }}
            aria-pressed={isActive}
            className={`flex items-center justify-center gap-1 rounded-lg font-bold transition-all cursor-pointer ${
              compact ? 'py-1.5 px-1.5 text-[11px]' : 'py-2 px-2 text-xs'
            } ${
              isActive
                ? 'bg-[#9B2F00] text-white shadow-xs dark:bg-[#C8430D] dark:text-white dark:border dark:border-[#EA580C]/40'
                : 'text-[#475569] hover:text-[#0F172A] hover:bg-white/70 dark:text-[#94A3B8] dark:hover:text-[#F8FAFC] dark:hover:bg-[#171B24]'
            }`}
          >
            <Icon className="w-3.5 h-3.5 shrink-0" />
            <span>{opt.label}</span>
          </button>
        );
      })}
    </div>
  );
};
