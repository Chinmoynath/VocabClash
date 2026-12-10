import React, { useEffect, useState } from 'react';
import {
  BellOff,
  BellRing,
  CheckCircle2,
  SlidersHorizontal,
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

export const NotificationSettingsPanel: React.FC<NotificationSettingsPanelProps> = ({
  currentUserUid,
  compact = false,
}) => {
  const [snapshot, setSnapshot] = useState<NotificationSnapshot>(() =>
    notificationService.getSnapshot()
  );
  const [diagnostics, setDiagnostics] = useState<PushCapabilityDiagnostics | null>(null);
  const [devices, setDevices] = useState<UserRegisteredDevice[]>([]);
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
      const list = await notificationService.fetchMyDevices();
      setDevices(list);
    } else {
      setDevices([]);
    }
  };

  useEffect(() => {
    refreshState().catch(() => {});
  }, [currentUserUid, snapshot.registeredTokenFingerprint]);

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

  const canEnableThisDevice = Boolean(
    currentUserUid &&
      diagnostics &&
      !diagnostics.webUnsupportedReason &&
      diagnostics.permissionStatus !== 'denied' &&
      diagnostics.permissionStatus !== 'unsupported' &&
      !isConfirmedRegistered
  );

  const handleEnableThisDevice = async () => {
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
          setFeedback({ ok: true, text: 'Push alerts enabled on this device.' });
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
              ? {
                  ...d,
                  isActive: nextEnabled,
                  invalidatedReason: nextEnabled ? null : 'user_disabled_device',
                }
              : d
          )
        );
        await refreshState();
      } else {
        setFeedback({ ok: false, text: res.error || 'Could not update device.' });
      }
    } finally {
      setTogglingDeviceId(null);
    }
  };

  const handleToggleMaster = async () => {
    soundManager.playTap();
    const next = !snapshot.preferences.masterEnabled;
    await notificationService.updatePreferences({ masterEnabled: next });
  };

  const handleToggleKeys = async (keys: Array<keyof NotificationPreferences['categories']>) => {
    soundManager.playTap();
    const allEnabled = keys.every((k) => snapshot.preferences.categories[k]);
    const nextVal = !allEnabled;
    const patch: Partial<NotificationPreferences['categories']> = {};
    keys.forEach((k) => {
      patch[k] = nextVal;
    });
    await notificationService.updatePreferences({
      categories: {
        ...snapshot.preferences.categories,
        ...patch,
      },
    });
  };

  const preferenceRows: Array<{
    id: string;
    label: string;
    keys: Array<keyof NotificationPreferences['categories']>;
  }> = [
    { id: 'daily', label: 'Daily Challenge', keys: ['dailyPractice'] },
    { id: 'practice', label: 'Vocab Practice & Revision', keys: ['streakReminders', 'mistakeVaultRevision'] },
    { id: 'exams', label: 'Exam Alerts', keys: ['newPyqExamAlerts'] },
    { id: 'competitions', label: 'Competitions', keys: ['duelsChallenges'] },
    { id: 'updates', label: 'Important Updates', keys: ['productUpdates'] },
  ];

  return (
    <div className="space-y-3">
      {canEnableThisDevice && (
        <div className="bg-slate-950/75 border border-slate-800 rounded-2xl px-3.5 py-2.5 flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <BellRing className="w-4 h-4 text-amber-400 shrink-0" />
            <span className="text-xs font-semibold text-slate-200 truncate">
              Push alerts on this device
            </span>
          </div>
          <button
            type="button"
            disabled={isBusy}
            onClick={handleEnableThisDevice}
            className="px-3 py-1.5 rounded-xl bg-amber-500 hover:bg-amber-400 disabled:opacity-60 text-slate-950 font-black text-[11px] transition cursor-pointer shrink-0"
          >
            {isBusy ? 'Enabling…' : 'Enable'}
          </button>
        </div>
      )}

      {currentUserUid && diagnostics?.permissionStatus === 'denied' && (
        <p className="text-[11px] text-slate-400 px-1">
          {diagnostics.isNativeAndroid
            ? 'Push alerts are blocked in Android App Settings -> VocabClash -> Notifications.'
            : 'Push alerts are blocked in browser site settings.'}
        </p>
      )}

      {feedback && (
        <p
          className={`text-[11px] rounded-xl px-3 py-2 border ${
            feedback.ok
              ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-300'
              : 'bg-amber-500/10 border-amber-500/30 text-amber-300'
          }`}
        >
          {feedback.text}
        </p>
      )}

      <div className={`bg-slate-950/75 border border-slate-800 rounded-2xl ${compact ? 'p-3' : 'p-3.5'} space-y-2.5`}>
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <SlidersHorizontal className="w-3.5 h-3.5 text-amber-400" />
            <span className="text-xs font-bold text-slate-100">Notification Preferences</span>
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

        <div
          className={`space-y-1.5 ${
            !snapshot.preferences.masterEnabled ? 'opacity-50 pointer-events-none' : ''
          }`}
        >
          {preferenceRows.map((row) => {
            const enabled = row.keys.some((k) => snapshot.preferences.categories[k]);
            return (
              <button
                key={row.id}
                type="button"
                onClick={() => handleToggleKeys(row.keys)}
                className="w-full flex items-center justify-between gap-2 bg-slate-900/70 hover:bg-slate-900 border border-slate-800/90 rounded-xl px-2.5 py-2 text-left transition cursor-pointer"
              >
                <span className="text-[11px] font-semibold text-slate-100 truncate">
                  {row.label}
                </span>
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
      </div>

      {currentUserUid && devices.length > 0 && (
        <div className={`bg-slate-950/75 border border-slate-800 rounded-2xl ${compact ? 'p-3' : 'p-3.5'} space-y-2`}>
          <span className="text-[11px] font-bold uppercase tracking-wider text-slate-400 block">
            Registered Devices
          </span>
          <div className="space-y-1.5">
            {devices.map((dev) => {
              const isThisDevice = diagnostics?.installationId === dev.installationId;
              return (
                <div
                  key={dev.installationId}
                  className="flex items-center justify-between gap-2 bg-slate-900/80 border border-slate-800 rounded-xl px-2.5 py-2"
                >
                  <div className="min-w-0 flex items-center gap-1.5">
                    <span className="text-[11px] font-semibold text-slate-100 truncate">
                      {dev.deviceLabel}
                    </span>
                    {isThisDevice && (
                      <span className="text-[9px] font-bold px-1.5 py-0.5 rounded bg-sky-500/15 text-sky-300 border border-sky-500/30 shrink-0">
                        This Device
                      </span>
                    )}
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
        </div>
      )}
    </div>
  );
};
