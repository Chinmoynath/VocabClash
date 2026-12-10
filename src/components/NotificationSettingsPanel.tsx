import React, { useEffect, useState } from 'react';
import {
  BellOff,
  CheckCircle2,
  Clock,
  Globe,
  RefreshCw,
  ShieldAlert,
  SlidersHorizontal,
  Smartphone,
} from 'lucide-react';
import {
  notificationService,
  type NotificationSnapshot,
} from '../services/notificationService';
import type {
  NotificationPreferences,
  PushCapabilityDiagnostics,
  UserRegisteredDevice,
} from '../types/notifications';
import { soundManager } from '../utils/audio';

interface NotificationSettingsPanelProps {
  currentUserUid?: string | null;
  compact?: boolean;
}

const CATEGORY_CONTROLS: Array<{
  key: keyof NotificationPreferences['categories'];
  label: string;
  description: string;
}> = [
  {
    key: 'dailyPractice',
    label: 'Daily Challenge',
    description: 'When today’s Daily Challenge set is live',
  },
  {
    key: 'streakReminders',
    label: 'Vocabulary Practice',
    description: 'Short practice drills and weekly study check-ins',
  },
  {
    key: 'mistakeVaultRevision',
    label: 'Mistake Vault Revision',
    description: 'Reminders to revise saved mistakes and due words',
  },
  {
    key: 'newPyqExamAlerts',
    label: 'Exam-Specific Notifications',
    description: 'SSC, Banking, Defence & DSSSB PYQ additions',
  },
  {
    key: 'duelsChallenges',
    label: 'Competitions',
    description: '1v1 Vocab Duel Arena & leaderboard notices',
  },
  {
    key: 'productUpdates',
    label: 'Important Updates',
    description: 'Essential app stability and study tool notices',
  },
  {
    key: 'offersPromotions',
    label: 'Promotional Announcements',
    description: 'Optional special offers (off by default)',
  },
];

function formatHour(hour: number): string {
  const h = ((hour % 24) + 24) % 24;
  if (h === 0) return '12 AM';
  if (h === 12) return '12 PM';
  return h > 12 ? `${h - 12} PM` : `${h} AM`;
}

export const NotificationSettingsPanel: React.FC<NotificationSettingsPanelProps> = ({
  currentUserUid,
  compact = false,
}) => {
  const [snapshot, setSnapshot] = useState<NotificationSnapshot>(() =>
    notificationService.getSnapshot()
  );
  const [diagnostics, setDiagnostics] = useState<PushCapabilityDiagnostics | null>(null);
  const [devices, setDevices] = useState<UserRegisteredDevice[]>([]);
  const [devicesLoading, setDevicesLoading] = useState(false);
  const [togglingDeviceId, setTogglingDeviceId] = useState<string | null>(null);
  const [isBusy, setIsBusy] = useState(false);
  const [feedback, setFeedback] = useState<{ ok: boolean; text: string } | null>(null);

  useEffect(() => {
    return notificationService.subscribe(setSnapshot);
  }, []);

  const refreshState = async () => {
    const diag = await notificationService.getDiagnostics();
    setDiagnostics(diag);
    if (currentUserUid) {
      setDevicesLoading(true);
      try {
        const list = await notificationService.fetchMyDevices();
        setDevices(list);
      } finally {
        setDevicesLoading(false);
      }
    } else {
      setDevices([]);
    }
  };

  useEffect(() => {
    refreshState().catch(() => {});
  }, [currentUserUid]);

  const currentServerDevice = diagnostics
    ? devices.find((d) => d.installationId === diagnostics.installationId) || null
    : null;

  const isDisabledOnServer = Boolean(
    currentServerDevice &&
      !currentServerDevice.isActive &&
      currentServerDevice.invalidatedReason === 'user_disabled_device'
  );

  const isConfirmedRegistered = Boolean(
    diagnostics &&
      diagnostics.permissionStatus === 'granted' &&
      !isDisabledOnServer &&
      (diagnostics.deviceRegistered || currentServerDevice?.isActive)
  );

  // Explicit 5-state classification so permission granted is never confused with backend registration
  const statusBadge = (() => {
    if (!diagnostics) {
      return {
        label: 'Checking…',
        tone: 'bg-slate-800 text-slate-300 border-slate-700',
        detail: 'Checking browser/device notification capability.',
      };
    }
    if (diagnostics.webUnsupportedReason || diagnostics.permissionStatus === 'unsupported') {
      return {
        label: 'Browser Unsupported',
        tone: 'bg-slate-800 text-slate-300 border-slate-700',
        detail:
          diagnostics.webUnsupportedReason ||
          'Push is not supported here, but your in-app Notification Inbox still works.',
      };
    }
    if (diagnostics.permissionStatus === 'denied') {
      return {
        label: 'Blocked in Settings',
        tone: 'bg-rose-500/15 text-rose-300 border-rose-500/35',
        detail: diagnostics.isNativeAndroid
          ? 'Notifications are blocked in Android App Settings -> VocabClash -> Notifications.'
          : 'Notifications are blocked in browser site settings. Click the lock icon beside the address bar to allow.',
      };
    }
    if (isDisabledOnServer) {
      return {
        label: 'Disabled on This Device',
        tone: 'bg-slate-800 text-amber-300 border-amber-500/30',
        detail:
          'You disabled push notifications on this specific device. Other devices on your account remain unaffected.',
      };
    }
    if (isConfirmedRegistered) {
      return {
        label: 'Permission Granted & Registered',
        tone: 'bg-emerald-500/15 text-emerald-300 border-emerald-500/35',
        detail: `Confirmed active registration (${diagnostics.tokenFingerprint || currentServerDevice?.tokenFingerprint || 'linked'}).`,
      };
    }
    if (diagnostics.permissionStatus === 'granted') {
      return {
        label: 'Permission Granted — Registration Pending',
        tone: 'bg-amber-500/15 text-amber-300 border-amber-500/35',
        detail:
          diagnostics.lastRegistrationError ||
          'Permission is granted, but this device is not yet registered with VocabClash. Click below to finish registration.',
      };
    }
    return {
      label: 'Not Enabled Yet',
      tone: 'bg-slate-800 text-slate-300 border-slate-700',
      detail: 'Enable push notifications on this device to receive reminders even when VocabClash is closed.',
    };
  })();

  const handleEnableOrRetryPush = async () => {
    soundManager.playTap();
    setIsBusy(true);
    setFeedback(null);
    try {
      if (isDisabledOnServer && diagnostics) {
        const reEnabled = await notificationService.setMyDeviceEnabled(
          diagnostics.installationId,
          true
        );
        if (reEnabled.success) {
          setFeedback({ ok: true, text: 'Push notifications re-enabled on this device.' });
          await refreshState();
          return;
        }
      }
      const res = await notificationService.requestPermissionAndRegister();
      setFeedback({ ok: res.success, text: res.message });
      await refreshState();
    } finally {
      setIsBusy(false);
    }
  };

  const handleToggleDevice = async (device: UserRegisteredDevice) => {
    soundManager.playTap();
    setTogglingDeviceId(device.installationId);
    setFeedback(null);
    try {
      const nextEnabled = !device.isActive;
      const res = await notificationService.setMyDeviceEnabled(
        device.installationId,
        nextEnabled
      );
      if (res.success) {
        setDevices((prev) =>
          prev.map((d) =>
            d.installationId === device.installationId
              ? { ...d, isActive: nextEnabled, invalidatedReason: nextEnabled ? null : 'user_disabled_device' }
              : d
          )
        );
        setFeedback({
          ok: true,
          text: nextEnabled
            ? `Enabled push alerts on ${device.deviceLabel}.`
            : `Disabled push alerts on ${device.deviceLabel}. Other devices remain unchanged.`,
        });
        await refreshState();
      } else {
        setFeedback({ ok: false, text: res.error || 'Could not update device state.' });
      }
    } finally {
      setTogglingDeviceId(null);
    }
  };

  const handleToggleMaster = async () => {
    soundManager.playTap();
    const next = !snapshot.preferences.masterEnabled;
    await notificationService.updatePreferences({ masterEnabled: next });
    setFeedback({
      ok: true,
      text: next
        ? 'Notification preferences enabled for your account.'
        : 'All non-essential push notifications paused for your account.',
    });
  };

  const handleToggleCategory = async (key: keyof NotificationPreferences['categories']) => {
    soundManager.playTap();
    await notificationService.updatePreferences({
      categories: {
        ...snapshot.preferences.categories,
        [key]: !snapshot.preferences.categories[key],
      },
    });
  };

  const handleFrequencyChange = async (freq: NotificationPreferences['frequency']) => {
    soundManager.playTap();
    await notificationService.updatePreferences({ frequency: freq });
  };

  const handleQuietHoursChange = async (field: 'quietHoursStart' | 'quietHoursEnd', val: number) => {
    await notificationService.updatePreferences({ [field]: val });
  };

  return (
    <div className="space-y-3">
      {/* This Device Registration Status */}
      <div className="bg-slate-950/75 border border-slate-800 rounded-2xl p-3.5 space-y-2.5">
        <div className="flex items-start justify-between gap-2">
          <div className="flex items-center gap-2 text-xs font-bold text-slate-100">
            {diagnostics?.isNativeAndroid ? (
              <Smartphone className="w-4 h-4 text-emerald-400 shrink-0" />
            ) : (
              <Globe className="w-4 h-4 text-sky-400 shrink-0" />
            )}
            <div>
              <div>{diagnostics?.isNativeAndroid ? 'Android Device Push' : 'This Device Push Status'}</div>
              {diagnostics?.browserLabel && (
                <div className="text-[10px] font-normal text-slate-400">
                  {diagnostics.browserLabel}
                </div>
              )}
            </div>
          </div>
          <span className={`text-[10px] font-bold px-2 py-0.5 rounded-md border shrink-0 ${statusBadge.tone}`}>
            {statusBadge.label}
          </span>
        </div>

        <p className="text-[11px] text-slate-300 leading-relaxed">{statusBadge.detail}</p>

        {!currentUserUid && (
          <p className="text-[11px] text-amber-300 bg-amber-500/10 border border-amber-500/25 rounded-xl px-2.5 py-2">
            Sign in with your VocabClash account to register devices and sync your notification inbox across devices.
          </p>
        )}

        {currentUserUid &&
          !diagnostics?.webUnsupportedReason &&
          diagnostics?.permissionStatus !== 'denied' &&
          diagnostics?.permissionStatus !== 'unsupported' &&
          !isConfirmedRegistered && (
            <button
              type="button"
              disabled={isBusy}
              onClick={handleEnableOrRetryPush}
              className="w-full py-2 px-3 rounded-xl bg-amber-500 hover:bg-amber-400 disabled:opacity-60 text-slate-950 font-black text-xs transition cursor-pointer"
            >
              {isBusy
                ? 'Registering Device…'
                : isDisabledOnServer
                ? 'Re-enable Notifications on This Device'
                : diagnostics?.permissionStatus === 'granted'
                ? 'Complete Device Registration'
                : 'Enable Notifications on This Device'}
            </button>
          )}

        {feedback && (
          <p
            className={`text-[11px] rounded-xl px-2.5 py-2 border ${
              feedback.ok
                ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-300'
                : 'bg-amber-500/10 border-amber-500/30 text-amber-300'
            }`}
          >
            {feedback.text}
          </p>
        )}
      </div>

      {/* Multi-Device List */}
      {currentUserUid && (
        <div className="bg-slate-950/75 border border-slate-800 rounded-2xl p-3.5 space-y-2.5">
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-bold uppercase tracking-wider text-slate-300">
              Your Registered Devices ({devices.filter((d) => d.isActive).length} active)
            </span>
            <button
              type="button"
              onClick={() => refreshState()}
              disabled={devicesLoading}
              className="text-[10px] text-slate-400 hover:text-amber-300 flex items-center gap-1 cursor-pointer"
            >
              <RefreshCw className={`w-3 h-3 ${devicesLoading ? 'animate-spin' : ''}`} />
              <span>Refresh</span>
            </button>
          </div>

          {devices.length === 0 ? (
            <p className="text-[11px] text-slate-400">
              No devices registered yet. Enable notifications above on your phone or computer — each device registers independently.
            </p>
          ) : (
            <div className="space-y-1.5">
              {devices.map((dev) => {
                const isThisDevice = diagnostics?.installationId === dev.installationId;
                return (
                  <div
                    key={dev.installationId}
                    className="flex items-center justify-between gap-2 bg-slate-900/80 border border-slate-800 rounded-xl px-2.5 py-2"
                  >
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5">
                        <span className="text-[11px] font-bold text-slate-100 truncate">
                          {dev.deviceLabel}
                        </span>
                        {isThisDevice && (
                          <span className="text-[9px] font-bold px-1.5 py-0.5 rounded bg-sky-500/15 text-sky-300 border border-sky-500/30 shrink-0">
                            This Device
                          </span>
                        )}
                      </div>
                      <div className="text-[10px] text-slate-400 font-mono">
                        {dev.platform === 'android_native' ? 'Android App' : 'Web Push'} • {dev.tokenFingerprint}
                      </div>
                    </div>
                    <button
                      type="button"
                      disabled={togglingDeviceId === dev.installationId}
                      onClick={() => handleToggleDevice(dev)}
                      className={`px-2.5 py-1 rounded-lg text-[10px] font-bold border transition cursor-pointer shrink-0 ${
                        dev.isActive
                          ? 'bg-emerald-500/15 text-emerald-300 border-emerald-500/35 hover:bg-rose-500/15 hover:text-rose-300 hover:border-rose-500/35'
                          : 'bg-slate-800 text-slate-400 border-slate-700 hover:bg-emerald-500/15 hover:text-emerald-300'
                      }`}
                    >
                      {togglingDeviceId === dev.installationId
                        ? '…'
                        : dev.isActive
                        ? 'Active'
                        : 'Paused'}
                    </button>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* Account Preferences & Anti-Spam */}
      <div className="bg-slate-950/75 border border-slate-800 rounded-2xl p-3.5 space-y-3">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <SlidersHorizontal className="w-3.5 h-3.5 text-amber-400" />
            <div>
              <div className="text-xs font-bold text-slate-100">Notification Preferences</div>
              <div className="text-[10px] text-slate-400">Synced across all your devices</div>
            </div>
          </div>
          <button
            type="button"
            onClick={handleToggleMaster}
            className={`px-2.5 py-1 rounded-xl text-[11px] font-bold border transition cursor-pointer flex items-center gap-1 ${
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

        {/* 7 Category Toggles */}
        <div className={`space-y-1.5 ${!snapshot.preferences.masterEnabled ? 'opacity-50 pointer-events-none' : ''}`}>
          {CATEGORY_CONTROLS.map((cat) => {
            const enabled = snapshot.preferences.categories[cat.key];
            return (
              <button
                key={cat.key}
                type="button"
                onClick={() => handleToggleCategory(cat.key)}
                className="w-full flex items-center justify-between gap-2 bg-slate-900/70 hover:bg-slate-900 border border-slate-800/90 rounded-xl px-2.5 py-2 text-left transition cursor-pointer"
              >
                <div className="min-w-0">
                  <div className="text-[11px] font-bold text-slate-100">{cat.label}</div>
                  {!compact && (
                    <div className="text-[10px] text-slate-400 truncate">{cat.description}</div>
                  )}
                </div>
                <span
                  className={`text-[10px] font-bold px-2 py-0.5 rounded-md border shrink-0 ${
                    enabled
                      ? 'bg-emerald-500/15 text-emerald-300 border-emerald-500/35'
                      : 'bg-slate-800 text-slate-500 border-slate-700'
                  }`}
                >
                  {enabled ? 'On' : 'Off'}
                </span>
              </button>
            );
          })}
        </div>

        {/* Frequency Cap Selector */}
        <div className="pt-2 border-t border-slate-800/80 space-y-1.5">
          <div className="flex items-center gap-1.5 text-[11px] font-bold text-slate-200">
            <ShieldAlert className="w-3.5 h-3.5 text-amber-400" />
            <span>Anti-Spam Frequency Limit</span>
          </div>
          <div className="grid grid-cols-3 gap-1.5">
            {(
              [
                { value: '3_per_week', label: 'Balanced', sub: 'Max 1/d • 3/wk' },
                { value: 'daily', label: 'Daily', sub: 'Max 1/day' },
                { value: 'important_only', label: 'Essential', sub: 'Important only' },
              ] as const
            ).map((opt) => {
              const active = snapshot.preferences.frequency === opt.value;
              return (
                <button
                  key={opt.value}
                  type="button"
                  onClick={() => handleFrequencyChange(opt.value)}
                  className={`p-2 rounded-xl border text-center transition cursor-pointer ${
                    active
                      ? 'bg-amber-500/15 border-amber-500/45 text-amber-200'
                      : 'bg-slate-900/70 border-slate-800 text-slate-400 hover:border-slate-700'
                  }`}
                >
                  <div className="text-[11px] font-bold">{opt.label}</div>
                  <div className="text-[9px] opacity-80">{opt.sub}</div>
                </button>
              );
            })}
          </div>
        </div>

        {/* Quiet Hours Selector */}
        <div className="pt-2 border-t border-slate-800/80 space-y-1.5">
          <div className="flex items-center justify-between text-[11px]">
            <span className="font-bold text-slate-200 flex items-center gap-1.5">
              <Clock className="w-3.5 h-3.5 text-sky-400" />
              <span>Quiet Hours ({snapshot.preferences.timezone})</span>
            </span>
            <span className="text-[10px] text-slate-400 font-mono">
              {formatHour(snapshot.preferences.quietHoursStart)} – {formatHour(snapshot.preferences.quietHoursEnd)}
            </span>
          </div>
          <div className="grid grid-cols-2 gap-2">
            <label className="text-[10px] text-slate-400 space-y-1">
              <span>Start</span>
              <select
                value={snapshot.preferences.quietHoursStart}
                onChange={(e) => handleQuietHoursChange('quietHoursStart', Number(e.target.value))}
                className="w-full bg-slate-900 border border-slate-700 rounded-lg px-2 py-1 text-[11px] text-slate-100"
              >
                {Array.from({ length: 24 }, (_, h) => (
                  <option key={h} value={h}>
                    {formatHour(h)}
                  </option>
                ))}
              </select>
            </label>
            <label className="text-[10px] text-slate-400 space-y-1">
              <span>End</span>
              <select
                value={snapshot.preferences.quietHoursEnd}
                onChange={(e) => handleQuietHoursChange('quietHoursEnd', Number(e.target.value))}
                className="w-full bg-slate-900 border border-slate-700 rounded-lg px-2 py-1 text-[11px] text-slate-100"
              >
                {Array.from({ length: 24 }, (_, h) => (
                  <option key={h} value={h}>
                    {formatHour(h)}
                  </option>
                ))}
              </select>
            </label>
          </div>
        </div>
      </div>
    </div>
  );
};
