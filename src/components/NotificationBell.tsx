import React, { useEffect, useState } from 'react';
import {
  Bell,
  X,
  Megaphone,
  Trophy,
  Sparkles,
  AlertTriangle,
  CheckCheck,
  Send,
  ArrowRight,
  BellRing,
  ShieldCheck,
  SlidersHorizontal,
  Inbox,
  RefreshCw,
} from 'lucide-react';
import {
  notificationService,
  type NotificationSnapshot,
} from '../services/notificationService';
import type {
  AppNotification,
  NotificationActionRoute,
} from '../types/notifications';
import { NotificationSettingsPanel } from './NotificationSettingsPanel';
import { soundManager } from '../utils/audio';

interface NotificationBellProps {
  currentUserUid?: string | null;
  isAdmin?: boolean;
  onNavigateRoute?: (route: NotificationActionRoute) => void;
  onOpenAdminPushComposer?: () => void;
  soundEnabled?: boolean;
  onToggleSound?: () => void;
}

function formatNotificationTime(ts: number): string {
  const diffMs = Date.now() - ts;
  if (diffMs < 60 * 1000) return 'Just now';
  if (diffMs < 60 * 60 * 1000) return `${Math.max(1, Math.floor(diffMs / 60000))}m ago`;
  if (diffMs < 24 * 60 * 60 * 1000) {
    return new Date(ts).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
  }
  return new Date(ts).toLocaleDateString([], {
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  });
}

function getRouteButtonLabel(route?: NotificationActionRoute): string | null {
  switch (route) {
    case 'daily_challenge':
      return 'Open Daily Challenge';
    case 'pyq_drill':
    case 'practice':
      return 'Start PYQ Drill';
    case 'arena':
    case 'battle':
      return 'Open 1v1 Arena';
    case 'mistake_vault':
    case 'mistakes':
      return 'Review Mistake Vault';
    case 'due_revision':
      return 'Start Due Revision';
    case 'leaderboard':
      return 'View Leaderboard';
    case 'ai_coach':
      return 'Open AI Coach';
    case 'articles':
      return 'Read Exam Guides';
    case 'premium':
      return 'View VIP Pass';
    default:
      return null;
  }
}

function getCategoryVisual(notification: AppNotification) {
  switch (notification.category) {
    case 'daily_challenge':
    case 'daily_practice':
      return {
        icon: Trophy,
        badge: 'Daily Challenge',
        iconBg: 'bg-emerald-500/15 border-emerald-500/35 text-emerald-400',
        badgeClass: 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30',
      };
    case 'vocab_practice':
      return {
        icon: Sparkles,
        badge: 'Vocab Practice',
        iconBg: 'bg-cyan-500/15 border-cyan-500/35 text-cyan-300',
        badgeClass: 'bg-cyan-500/15 text-cyan-300 border-cyan-500/30',
      };
    case 'mistake_vault':
    case 'revision_reminders':
      return {
        icon: Sparkles,
        badge: 'Mistake Vault',
        iconBg: 'bg-indigo-500/15 border-indigo-500/35 text-indigo-300',
        badgeClass: 'bg-indigo-500/15 text-indigo-300 border-indigo-500/30',
      };
    case 'exam_alerts':
    case 'exam_alert':
    case 'pyq_drop':
      return {
        icon: Sparkles,
        badge: 'Exam Alert',
        iconBg: 'bg-sky-500/15 border-sky-500/35 text-sky-400',
        badgeClass: 'bg-sky-500/15 text-sky-300 border-sky-500/30',
      };
    case 'competitions':
    case 'challenges_rankings':
      return {
        icon: Trophy,
        badge: 'Competitions',
        iconBg: 'bg-purple-500/15 border-purple-500/35 text-purple-300',
        badgeClass: 'bg-purple-500/15 text-purple-300 border-purple-500/30',
      };
    case 'important_updates':
    case 'update':
      return {
        icon: AlertTriangle,
        badge: 'Important Update',
        iconBg: 'bg-rose-500/15 border-rose-500/35 text-rose-400',
        badgeClass: 'bg-rose-500/15 text-rose-300 border-rose-500/30',
      };
    case 'promotions':
    case 'offers_announcements':
      return {
        icon: Megaphone,
        badge: 'Announcement',
        iconBg: 'bg-amber-500/15 border-amber-500/35 text-amber-300',
        badgeClass: 'bg-amber-500/15 text-amber-300 border-amber-500/30',
      };
    default:
      return {
        icon: BellRing,
        badge:
          notification.source === 'test_push' || notification.source === 'test_campaign'
            ? 'Test Notice'
            : 'Update',
        iconBg: 'bg-amber-500/15 border-amber-500/35 text-amber-300',
        badgeClass: 'bg-amber-500/15 text-amber-300 border-amber-500/30',
      };
  }
}

export const NotificationBell: React.FC<NotificationBellProps> = ({
  currentUserUid,
  isAdmin = false,
  onNavigateRoute,
  onOpenAdminPushComposer,
  soundEnabled,
  onToggleSound,
}) => {
  const [snapshot, setSnapshot] = useState<NotificationSnapshot>(() =>
    notificationService.getSnapshot()
  );
  const [isOpen, setIsOpen] = useState(false);
  const [activeTab, setActiveTab] = useState<'inbox' | 'settings'>('inbox');

  useEffect(() => {
    return notificationService.subscribe(setSnapshot);
  }, []);

  const handleOpenDrawer = () => {
    soundManager.playTap();
    if (!isOpen) {
      setIsOpen(true);
      if (currentUserUid) {
        notificationService.loadInbox(true).catch(() => {});
      }
    } else {
      setIsOpen(false);
    }
  };

  const handleClickItem = (item: AppNotification) => {
    soundManager.playTap();
    notificationService.markOneAsRead(item.id, currentUserUid);
    if (item.actionRoute && item.actionRoute !== 'none' && onNavigateRoute) {
      setIsOpen(false);
      onNavigateRoute(item.actionRoute);
    }
  };

  const handleMarkAllRead = () => {
    soundManager.playTap();
    notificationService.markAllAsRead(currentUserUid);
  };

  return (
    <div className="relative">
      {/* TopBar Bell Button with live Unread Badge */}
      <button
        type="button"
        onClick={handleOpenDrawer}
        id="topbar-notification-bell"
        aria-label={
          snapshot.hasUnread
            ? `Notifications (${snapshot.unreadCount} unread)`
            : 'Notifications'
        }
        title="Notifications"
        className="relative w-8 h-8 sm:w-9 sm:h-9 rounded-full flex items-center justify-center bg-white hover:bg-[#F3EFE9] border border-[#E5E0D8] text-[#374151] hover:text-[#C2410C] dark:bg-[#171B24] dark:hover:bg-[#1F2533] dark:border-[#262C3A] dark:text-[#CBD5E1] dark:hover:text-[#FBBF24] transition-all shadow-xs cursor-pointer"
      >
        <Bell className="w-4 h-4" />
        {snapshot.hasUnread && (
          <span
            aria-hidden="true"
            className="absolute -top-0.5 -right-0.5 min-w-[16px] h-4 px-1 rounded-full bg-[#B91C1C] dark:bg-[#EF4444] text-[9px] font-black text-white flex items-center justify-center ring-2 ring-white dark:ring-[#0E1118]"
          >
            {snapshot.unreadCount > 9 ? '9+' : snapshot.unreadCount}
          </span>
        )}
      </button>

      {isOpen && (
        <div
          className="fixed inset-0 z-50 bg-slate-900/40 dark:bg-slate-950/75 backdrop-blur-sm flex items-start justify-end p-2 sm:p-4"
          onClick={() => setIsOpen(false)}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-md max-h-[88vh] bg-white dark:bg-slate-900 border border-[#E5E0D8] dark:border-slate-700/80 rounded-3xl shadow-2xl overflow-hidden flex flex-col mt-12 sm:mt-14"
          >
            {/* Header */}
            <div className="px-4 py-3.5 bg-[#FAF8F5] dark:bg-slate-950/90 border-b border-[#E5E0D8] dark:border-slate-800 flex items-center justify-between gap-2">
              <div className="flex items-center gap-2.5">
                <div className="w-9 h-9 rounded-xl bg-[#FFF7ED] dark:bg-amber-500/15 border border-[#FDBA74] dark:border-amber-500/35 flex items-center justify-center text-[#C2410C] dark:text-amber-400">
                  <Bell className="w-4 h-4" />
                </div>
                <div>
                  <h2 className="text-sm font-black text-[#111318] dark:text-white flex items-center gap-1.5">
                    <span>Notifications</span>
                    {snapshot.unreadCount > 0 && (
                      <span className="text-[10px] font-black px-1.5 py-0.5 rounded bg-[#FEF2F2] dark:bg-rose-500/20 text-[#B91C1C] dark:text-rose-300 border border-[#FCA5A5] dark:border-rose-500/35">
                        {snapshot.unreadCount} unread
                      </span>
                    )}
                  </h2>
                  <p className="text-[11px] text-[#6B7280] dark:text-slate-400">
                    Inbox synced across your devices
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setIsOpen(false)}
                aria-label="Close notifications"
                className="w-8 h-8 rounded-xl bg-[#F3EFE9] hover:bg-[#EAE3D8] text-[#374151] dark:bg-slate-800 dark:hover:bg-slate-700 dark:text-slate-300 flex items-center justify-center transition cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {/* Tabs */}
            <div className="px-3.5 pt-2.5 pb-2 bg-[#FAF8F5] dark:bg-slate-950/50 border-b border-[#E5E0D8] dark:border-slate-800/80 flex items-center gap-2">
              <button
                type="button"
                onClick={() => {
                  soundManager.playTap();
                  setActiveTab('inbox');
                }}
                className={`flex-1 py-1.5 px-3 rounded-xl text-xs font-bold flex items-center justify-center gap-1.5 border transition cursor-pointer ${
                  activeTab === 'inbox'
                    ? 'bg-[#FFF7ED] text-[#C2410C] border-[#FDBA74] dark:bg-amber-500/15 dark:text-amber-300 dark:border-amber-500/40'
                    : 'bg-white text-[#374151] border-[#E5E0D8] hover:text-[#111318] dark:bg-slate-900 dark:text-slate-400 dark:border-slate-800 dark:hover:text-slate-200'
                }`}
              >
                <Inbox className="w-3.5 h-3.5" />
                <span>Inbox</span>
                {snapshot.unreadCount > 0 && (
                  <span className="text-[10px] font-black text-[#B91C1C] dark:text-rose-300">
                    ({snapshot.unreadCount})
                  </span>
                )}
              </button>
              <button
                type="button"
                onClick={() => {
                  soundManager.playTap();
                  setActiveTab('settings');
                }}
                className={`flex-1 py-1.5 px-3 rounded-xl text-xs font-bold flex items-center justify-center gap-1.5 border transition cursor-pointer ${
                  activeTab === 'settings'
                    ? 'bg-[#FFF7ED] text-[#C2410C] border-[#FDBA74] dark:bg-amber-500/15 dark:text-amber-300 dark:border-amber-500/40'
                    : 'bg-white text-[#374151] border-[#E5E0D8] hover:text-[#111318] dark:bg-slate-900 dark:text-slate-400 dark:border-slate-800 dark:hover:text-slate-200'
                }`}
              >
                <SlidersHorizontal className="w-3.5 h-3.5" />
                <span>Settings</span>
              </button>
            </div>

            {/* Body */}
            <div className="flex-1 overflow-y-auto p-3.5 space-y-3 bg-white dark:bg-slate-900">
              {/* Admin Notification Studio Shortcut (Strictly Admin Only) */}
              {isAdmin && onOpenAdminPushComposer && (
                <button
                  type="button"
                  onClick={() => {
                    soundManager.playTap();
                    setIsOpen(false);
                    onOpenAdminPushComposer();
                  }}
                  className="w-full py-2.5 px-3.5 rounded-2xl bg-[#EFF6FF] hover:bg-[#DBEAFE] border border-[#BFDBFE] text-[#0051AF] dark:bg-indigo-500/15 dark:hover:bg-indigo-500/25 dark:border-indigo-400/40 dark:text-indigo-200 text-xs font-bold flex items-center justify-between transition cursor-pointer"
                >
                  <div className="flex items-center gap-2">
                    <ShieldCheck className="w-4 h-4 text-[#0051AF] dark:text-indigo-300" />
                    <span>Admin Notification Studio</span>
                  </div>
                  <Send className="w-3.5 h-3.5 text-[#0051AF] dark:text-indigo-300" />
                </button>
              )}

              {activeTab === 'inbox' ? (
                <div className="space-y-2.5">
                  <div className="flex items-center justify-between px-1">
                    <span className="text-[11px] font-bold uppercase tracking-wider text-[#6B7280] dark:text-slate-400">
                      Notification History
                    </span>
                    <div className="flex items-center gap-2">
                      {currentUserUid && (
                        <button
                          type="button"
                          onClick={() => notificationService.loadInbox(true, true)}
                          disabled={snapshot.inboxLoading}
                          className="text-[11px] text-[#6B7280] hover:text-[#C2410C] dark:text-slate-400 dark:hover:text-amber-300 flex items-center gap-1 cursor-pointer"
                        >
                          <RefreshCw
                            className={`w-3 h-3 ${snapshot.inboxLoading ? 'animate-spin' : ''}`}
                          />
                          <span>Refresh</span>
                        </button>
                      )}
                      {snapshot.unreadCount > 0 && (
                        <button
                          type="button"
                          onClick={handleMarkAllRead}
                          className="text-[11px] font-bold text-[#C2410C] hover:text-[#9A3412] dark:text-amber-400 dark:hover:text-amber-300 flex items-center gap-1 cursor-pointer"
                        >
                          <CheckCheck className="w-3.5 h-3.5" />
                          <span>Mark all read</span>
                        </button>
                      )}
                    </div>
                  </div>

                  {snapshot.notifications.length === 0 ? (
                    <div className="bg-[#FAF8F5] dark:bg-slate-950/50 border border-[#E5E0D8] dark:border-slate-800/80 rounded-2xl p-6 text-center space-y-2">
                      <Bell className="w-7 h-7 text-[#94A3B8] dark:text-slate-600 mx-auto" />
                      <p className="text-xs font-semibold text-[#111318] dark:text-slate-300">All caught up</p>
                      <p className="text-[11px] text-[#6B7280] dark:text-slate-500 leading-relaxed">
                        Daily Challenges, Mistake Vault reminders, and verified exam updates will appear here even if push notifications are turned off.
                      </p>
                      <button
                        type="button"
                        onClick={() => setActiveTab('settings')}
                        className="mt-1 inline-flex items-center gap-1.5 text-[11px] font-bold text-[#C2410C] hover:text-[#9A3412] dark:text-amber-400 dark:hover:text-amber-300 cursor-pointer"
                      >
                        <SlidersHorizontal className="w-3 h-3" />
                        <span>Notification settings</span>
                      </button>
                    </div>
                  ) : (
                    <>
                      {snapshot.notifications.map((item) => {
                        const visual = getCategoryVisual(item);
                        const Icon = visual.icon;
                        const ctaLabel = getRouteButtonLabel(item.actionRoute);

                        return (
                          <div
                            key={item.id}
                            onClick={() => handleClickItem(item)}
                            className={`rounded-2xl p-3 border transition cursor-pointer ${
                              !item.isRead
                                ? 'bg-[#FFF7ED] border-[#FED7AA] hover:border-[#FDBA74] dark:bg-amber-500/8 dark:border-amber-500/40 dark:hover:border-amber-400/70'
                                : 'bg-[#FAF8F5] border-[#E5E0D8] hover:border-[#D1C7B8] dark:bg-slate-950/60 dark:border-slate-800/90 dark:hover:border-slate-700'
                            }`}
                          >
                            <div className="flex items-start gap-2.5">
                              <div
                                className={`w-8 h-8 rounded-xl border flex items-center justify-center shrink-0 ${visual.iconBg}`}
                              >
                                <Icon className="w-4 h-4" />
                              </div>
                              <div className="flex-1 min-w-0">
                                <div className="flex items-center justify-between gap-2">
                                  <div className="flex items-center gap-1.5 min-w-0">
                                    {!item.isRead && (
                                      <span
                                        className="w-2 h-2 rounded-full bg-[#C2410C] dark:bg-amber-400 shrink-0"
                                        title="Unread"
                                      />
                                    )}
                                    <span
                                      className={`text-[10px] font-bold px-1.5 py-0.5 rounded border truncate ${visual.badgeClass}`}
                                    >
                                      {visual.badge}
                                    </span>
                                  </div>
                                  <div className="flex items-center gap-1.5 shrink-0">
                                    <span className="text-[10px] text-[#6B7280] dark:text-slate-500">
                                      {formatNotificationTime(item.createdAt)}
                                    </span>
                                    <button
                                      type="button"
                                      onClick={(e) => {
                                        e.stopPropagation();
                                        soundManager.playTap();
                                        notificationService.deleteNotification(item);
                                      }}
                                      aria-label="Delete notification"
                                      title="Delete notification"
                                      className="w-5 h-5 rounded-md text-[#6B7280] hover:text-[#B91C1C] hover:bg-[#F3EFE9] dark:text-slate-500 dark:hover:text-rose-300 dark:hover:bg-slate-800/90 flex items-center justify-center transition cursor-pointer"
                                    >
                                      <X className="w-3.5 h-3.5" />
                                    </button>
                                  </div>
                                </div>
                                <h4 className="text-xs font-bold text-[#111318] dark:text-slate-100 mt-1.5 leading-snug">
                                  {item.title}
                                </h4>
                                <p className="text-[11px] text-[#374151] dark:text-slate-300 mt-1 leading-relaxed">
                                  {item.body}
                                </p>
                                <div className="flex items-center justify-between mt-2">
                                  {ctaLabel ? (
                                    <div className="inline-flex items-center gap-1 text-[11px] font-bold text-[#C2410C] dark:text-amber-400">
                                      <span>{ctaLabel}</span>
                                      <ArrowRight className="w-3 h-3" />
                                    </div>
                                  ) : (
                                    <span />
                                  )}
                                  {!item.isRead && (
                                    <button
                                      type="button"
                                      onClick={(e) => {
                                        e.stopPropagation();
                                        notificationService.markOneAsRead(item.id, currentUserUid);
                                      }}
                                      className="text-[10px] text-[#6B7280] hover:text-[#0F766E] dark:text-slate-400 dark:hover:text-emerald-300 font-semibold cursor-pointer"
                                    >
                                      Mark read
                                    </button>
                                  )}
                                </div>
                              </div>
                            </div>
                          </div>
                        );
                      })}

                      {snapshot.inboxHasMore && (
                        <button
                          type="button"
                          disabled={snapshot.inboxLoading}
                          onClick={() => notificationService.loadInbox(false)}
                          className="w-full py-2 rounded-xl bg-[#F3EFE9] hover:bg-[#EAE3D8] text-[#111318] dark:bg-slate-800 dark:hover:bg-slate-700 dark:text-slate-200 text-xs font-bold transition cursor-pointer disabled:opacity-50"
                        >
                          {snapshot.inboxLoading ? 'Loading…' : 'Load older notifications'}
                        </button>
                      )}
                    </>
                  )}
                </div>
              ) : (
                <NotificationSettingsPanel
                  currentUserUid={currentUserUid}
                  soundEnabled={soundEnabled}
                  onToggleSound={onToggleSound}
                />
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
