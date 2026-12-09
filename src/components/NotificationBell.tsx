import React, { useEffect, useState } from 'react';
import {
  Bell,
  X,
  Megaphone,
  Trophy,
  Sparkles,
  AlertTriangle,
  CheckCircle2,
  Send,
  Smartphone,
  ArrowRight,
  BellRing,
  BellOff,
  Globe,
  ShieldCheck,
} from 'lucide-react';
import {
  notificationService,
  type NotificationSnapshot,
} from '../services/notificationService';
import type {
  AppNotification,
  NotificationActionRoute,
  PushCapabilityDiagnostics,
} from '../types/notifications';
import { soundManager } from '../utils/audio';

interface NotificationBellProps {
  currentUserUid?: string | null;
  isAdmin?: boolean;
  onNavigateRoute?: (route: NotificationActionRoute) => void;
  onOpenAdminPushComposer?: () => void;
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
        badge: 'Daily Practice',
        iconBg: 'bg-emerald-500/15 border-emerald-500/35 text-emerald-400',
        badgeClass: 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30',
      };
    case 'revision_reminders':
      return {
        icon: Sparkles,
        badge: 'Revision',
        iconBg: 'bg-indigo-500/15 border-indigo-500/35 text-indigo-300',
        badgeClass: 'bg-indigo-500/15 text-indigo-300 border-indigo-500/30',
      };
    case 'exam_alert':
    case 'important_updates':
      return {
        icon: AlertTriangle,
        badge: 'Important',
        iconBg: 'bg-rose-500/15 border-rose-500/35 text-rose-400',
        badgeClass: 'bg-rose-500/15 text-rose-300 border-rose-500/30',
      };
    case 'pyq_drop':
      return {
        icon: Sparkles,
        badge: 'New PYQs',
        iconBg: 'bg-sky-500/15 border-sky-500/35 text-sky-400',
        badgeClass: 'bg-sky-500/15 text-sky-300 border-sky-500/30',
      };
    case 'update':
      return {
        icon: BellRing,
        badge: 'Update',
        iconBg: 'bg-purple-500/15 border-purple-500/35 text-purple-300',
        badgeClass: 'bg-purple-500/15 text-purple-300 border-purple-500/30',
      };
    default:
      return {
        icon: Megaphone,
        badge: notification.source === 'test_push' ? 'Test Push' : 'Announcement',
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
}) => {
  const [snapshot, setSnapshot] = useState<NotificationSnapshot>(() =>
    notificationService.getSnapshot()
  );
  const [isOpen, setIsOpen] = useState(false);
  const [newlyViewedIds, setNewlyViewedIds] = useState<Set<string>>(new Set());
  const [diagnostics, setDiagnostics] = useState<PushCapabilityDiagnostics | null>(null);
  const [statusFeedback, setStatusFeedback] = useState<{ ok: boolean; text: string } | null>(null);
  const [isBusy, setIsBusy] = useState(false);

  useEffect(() => {
    return notificationService.subscribe(setSnapshot);
  }, []);

  const refreshDiagnostics = async () => {
    const diag = await notificationService.getDiagnostics();
    setDiagnostics(diag);
  };

  const handleOpenDrawer = () => {
    soundManager.playTap();
    if (!isOpen) {
      const unreadIds = new Set(
        snapshot.notifications.filter((n) => !n.isRead).map((n) => n.id)
      );
      setNewlyViewedIds(unreadIds);
      setStatusFeedback(null);
      setIsOpen(true);

      if (snapshot.hasUnread) {
        notificationService.markAllAsRead(currentUserUid);
      }
      refreshDiagnostics().catch(() => {});
    } else {
      setIsOpen(false);
    }
  };

  const handleEnablePush = async () => {
    soundManager.playTap();
    setIsBusy(true);
    setStatusFeedback(null);
    try {
      const res = await notificationService.requestPermissionAndRegister();
      setStatusFeedback({ ok: res.success, text: res.message });
      await refreshDiagnostics();
    } finally {
      setIsBusy(false);
    }
  };

  const handleToggleMaster = async () => {
    soundManager.playTap();
    const next = !snapshot.preferences.masterEnabled;
    await notificationService.updatePreferences({ masterEnabled: next });
    setStatusFeedback({
      ok: true,
      text: next
        ? 'Study reminder preferences enabled.'
        : 'Study reminders paused for your account.',
    });
  };

  const handleClickItem = (item: AppNotification) => {
    soundManager.playTap();
    notificationService.markOneAsRead(item.id, currentUserUid);
    if (item.actionRoute && item.actionRoute !== 'none' && onNavigateRoute) {
      setIsOpen(false);
      onNavigateRoute(item.actionRoute);
    }
  };

  return (
    <div className="relative">
      {/* TopBar Bell Button with live Red Unread Dot */}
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
        className="relative p-1.5 sm:p-2 rounded-full bg-slate-900/90 hover:bg-slate-800 border border-slate-700/80 text-slate-200 hover:text-amber-300 transition-all shadow-sm cursor-pointer"
      >
        <Bell className="w-4 h-4 sm:w-[18px] sm:h-[18px]" />
        {snapshot.hasUnread && (
          <span
            aria-hidden="true"
            className="absolute top-0.5 right-0.5 flex h-2.5 w-2.5"
          >
            <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-rose-500 opacity-75" />
            <span className="relative inline-flex rounded-full h-2.5 w-2.5 bg-rose-500 ring-2 ring-slate-950" />
          </span>
        )}
      </button>

      {isOpen && (
        <div
          className="fixed inset-0 z-50 bg-slate-950/75 backdrop-blur-sm flex items-start justify-end p-2 sm:p-4"
          onClick={() => setIsOpen(false)}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-md max-h-[88vh] bg-slate-900 border border-slate-700/80 rounded-3xl shadow-2xl overflow-hidden flex flex-col mt-12 sm:mt-14"
          >
            {/* Header */}
            <div className="px-4 py-3.5 bg-slate-950/90 border-b border-slate-800 flex items-center justify-between gap-2">
              <div className="flex items-center gap-2.5">
                <div className="w-9 h-9 rounded-xl bg-amber-500/15 border border-amber-500/35 flex items-center justify-center text-amber-400">
                  <Bell className="w-4 h-4" />
                </div>
                <div>
                  <h2 className="text-sm font-black text-white">Notifications</h2>
                  <p className="text-[11px] text-slate-400">
                    Study reminders &amp; important alerts
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setIsOpen(false)}
                aria-label="Close notifications"
                className="w-8 h-8 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-300 flex items-center justify-center transition cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {/* Body */}
            <div className="flex-1 overflow-y-auto p-3.5 space-y-3.5">
              {/* Device Push Capability & Preference Card */}
              <div className="bg-slate-950/70 border border-slate-800 rounded-2xl p-3.5 space-y-2.5">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2 text-xs font-bold text-slate-100">
                    {diagnostics?.isNativeAndroid ? (
                      <Smartphone className="w-4 h-4 text-emerald-400" />
                    ) : (
                      <Globe className="w-4 h-4 text-sky-400" />
                    )}
                    <span>
                      {diagnostics?.isNativeAndroid ? 'Android Push Status' : 'Browser Push Status'}
                    </span>
                  </div>
                  <span
                    className={`text-[10px] font-bold px-2 py-0.5 rounded-md border ${
                      diagnostics?.permissionStatus === 'granted' && diagnostics?.deviceRegistered
                        ? 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30'
                        : diagnostics?.permissionStatus === 'denied'
                        ? 'bg-rose-500/15 text-rose-300 border-rose-500/30'
                        : 'bg-slate-800 text-slate-300 border-slate-700'
                    }`}
                  >
                    {diagnostics?.permissionStatus === 'granted' && diagnostics?.deviceRegistered
                      ? 'Active'
                      : diagnostics?.permissionStatus === 'granted'
                      ? 'Permitted'
                      : diagnostics?.permissionStatus === 'denied'
                      ? 'Blocked'
                      : diagnostics?.permissionStatus === 'unsupported'
                      ? 'Unsupported'
                      : 'Not Enabled'}
                  </span>
                </div>

                {/* Master Preference Toggle */}
                <div className="flex items-center justify-between gap-2 pt-1 border-t border-slate-800/80">
                  <div className="text-[11px] text-slate-300">
                    <span className="font-semibold text-slate-100 block">Study Reminders</span>
                    <span className="text-[10px] text-slate-400">
                      Quiet hours: 10 PM – 7 AM
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={handleToggleMaster}
                    className={`px-3 py-1.5 rounded-xl text-[11px] font-bold border transition cursor-pointer flex items-center gap-1.5 ${
                      snapshot.preferences.masterEnabled
                        ? 'bg-emerald-500/15 text-emerald-300 border-emerald-500/35'
                        : 'bg-slate-800 text-slate-400 border-slate-700'
                    }`}
                  >
                    {snapshot.preferences.masterEnabled ? (
                      <>
                        <CheckCircle2 className="w-3.5 h-3.5" />
                        <span>On</span>
                      </>
                    ) : (
                      <>
                        <BellOff className="w-3.5 h-3.5" />
                        <span>Paused</span>
                      </>
                    )}
                  </button>
                </div>

                {/* Unsupported or Denied Guidance */}
                {diagnostics?.webUnsupportedReason && (
                  <p className="text-[11px] text-amber-300 bg-amber-500/10 border border-amber-500/25 rounded-xl px-2.5 py-2 leading-relaxed">
                    {diagnostics.webUnsupportedReason}
                  </p>
                )}

                {diagnostics?.permissionStatus === 'denied' && (
                  <p className="text-[11px] text-rose-300 bg-rose-500/10 border border-rose-500/25 rounded-xl px-2.5 py-2 leading-relaxed">
                    {diagnostics.isNativeAndroid
                      ? 'Notifications are blocked in Android settings. Open Settings -> Apps -> VocabClash -> Notifications to allow.'
                      : 'Notifications are blocked in browser site settings. Click the lock/tune icon beside the address bar to allow.'}
                  </p>
                )}

                {!diagnostics?.webUnsupportedReason &&
                  diagnostics?.permissionStatus !== 'denied' &&
                  (!diagnostics?.deviceRegistered || diagnostics?.permissionStatus !== 'granted') && (
                    <button
                      type="button"
                      disabled={isBusy}
                      onClick={handleEnablePush}
                      className="w-full py-2 px-3 rounded-xl bg-amber-500 hover:bg-amber-400 disabled:opacity-60 text-slate-950 font-black text-xs transition cursor-pointer"
                    >
                      {isBusy ? 'Enabling...' : 'Enable Reminders on This Device'}
                    </button>
                  )}

                {statusFeedback && (
                  <p
                    className={`text-[11px] rounded-xl px-2.5 py-2 border ${
                      statusFeedback.ok
                        ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-300'
                        : 'bg-amber-500/10 border-amber-500/30 text-amber-300'
                    }`}
                  >
                    {statusFeedback.text}
                  </p>
                )}
              </div>

              {/* Admin Test-Send Console Shortcut (Admin Only) */}
              {isAdmin && onOpenAdminPushComposer && (
                <button
                  type="button"
                  onClick={() => {
                    soundManager.playTap();
                    setIsOpen(false);
                    onOpenAdminPushComposer();
                  }}
                  className="w-full py-2.5 px-3.5 rounded-2xl bg-indigo-500/15 hover:bg-indigo-500/25 border border-indigo-400/40 text-indigo-200 text-xs font-bold flex items-center justify-between transition cursor-pointer"
                >
                  <div className="flex items-center gap-2">
                    <ShieldCheck className="w-4 h-4 text-indigo-300" />
                    <span>Admin Push Test Console (Phase A)</span>
                  </div>
                  <Send className="w-3.5 h-3.5 text-indigo-300" />
                </button>
              )}

              {/* Recent Notifications List */}
              <div className="space-y-2">
                <p className="text-[11px] font-bold uppercase tracking-wider text-slate-400 px-1">
                  Recent Alerts
                </p>

                {snapshot.notifications.length === 0 ? (
                  <div className="bg-slate-950/50 border border-slate-800/80 rounded-2xl p-6 text-center">
                    <Bell className="w-7 h-7 text-slate-600 mx-auto mb-2" />
                    <p className="text-xs font-semibold text-slate-300">All caught up</p>
                    <p className="text-[11px] text-slate-500 mt-1">
                      Important exam updates and study alerts will appear here.
                    </p>
                  </div>
                ) : (
                  snapshot.notifications.map((item) => {
                    const visual = getCategoryVisual(item);
                    const Icon = visual.icon;
                    const ctaLabel = getRouteButtonLabel(item.actionRoute);
                    const isFresh = newlyViewedIds.has(item.id);

                    return (
                      <div
                        key={item.id}
                        onClick={() => handleClickItem(item)}
                        className={`rounded-2xl p-3 border transition cursor-pointer ${
                          isFresh
                            ? 'bg-amber-500/5 border-amber-500/35'
                            : 'bg-slate-950/60 border-slate-800/90 hover:border-slate-700'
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
                              <span
                                className={`text-[10px] font-bold px-1.5 py-0.5 rounded border ${visual.badgeClass}`}
                              >
                                {visual.badge}
                              </span>
                              <span className="text-[10px] text-slate-500 shrink-0">
                                {formatNotificationTime(item.createdAt)}
                              </span>
                            </div>
                            <h4 className="text-xs font-bold text-slate-100 mt-1.5 leading-snug">
                              {item.title}
                            </h4>
                            <p className="text-[11px] text-slate-300 mt-1 leading-relaxed">
                              {item.body}
                            </p>
                            {ctaLabel && (
                              <div className="inline-flex items-center gap-1 text-[11px] font-bold text-amber-400 mt-2">
                                <span>{ctaLabel}</span>
                                <ArrowRight className="w-3 h-3" />
                              </div>
                            )}
                          </div>
                        </div>
                      </div>
                    );
                  })
                )}
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
