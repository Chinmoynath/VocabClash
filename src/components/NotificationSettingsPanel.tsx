import React, { useEffect, useState } from 'react';
import {
  BellOff,
  BellRing,
  CheckCircle2,
  SlidersHorizontal,
  Volume2,
  VolumeX,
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
  soundEnabled?: boolean;
  onToggleSound?: () => void;
}

export const NotificationSettingsPanel: React.FC<NotificationSettingsPanelProps> = ({
  currentUserUid,
  compact = false,
  soundEnabled: soundEnabledProp,
  onToggleSound,
}) => {
  const [snapshot, setSnapshot] = useState<NotificationSnapshot>(() =>
    notificationService.getSnapshot()
  );
  const [localSoundEnabled, setLocalSoundEnabled] = useState<boolean>(() =>
    soundManager.isSoundEnabled()
  );
  const [diagnostics, setDiagnostics] = useState<PushCapabilityDiagnostics | null>(null);
  const [devices, setDevices] = useState<UserRegisteredDevice[]>([]);
  const [togglingDeviceId, setTogglingDeviceId] = useState<string | null>(null);
  const [isBusy, setIsBusy] = useState(false);
  const [feedback, setFeedback] = useState<{ ok: boolean; text: string } | null>(null);

  const effectiveSoundEnabled =
    typeof soundEnabledProp === 'boolean' ? soundEnabledProp : localSoundEnabled;

  useEffect(() => {
    return notificationService.subscribe(setSnapshot);
  }, []);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const onSoundChanged = (event: Event) => {
      const next = (event as CustomEvent<boolean>).detail;
      if (typeof next === 'boolean') {
        setLocalSoundEnabled(next);
      } else {
        setLocalSoundEnabled(soundManager.isSoundEnabled());
      }
    };
    window.addEventListener('vocabclash:sound-changed', onSoundChanged);
    return () => window.removeEventListener('vocabclash:sound-changed', onSoundChanged);
  }, []);

  const handleToggleAppSound = () => {
    if (onToggleSound) {
      onToggleSound();
      return;
    }
    const nextVal = !soundManager.isSoundEnabled();
    soundManager.setSoundEnabled(nextVal);
    setLocalSoundEnabled(nextVal);
    if (nextVal) {
      soundManager.playTap();
    }
  };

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
        <div className="bg-white dark:bg-[#111318] border border-[#E2E8F0] dark:border-[#272B36] rounded-2xl dark:rounded-xl px-3.5 py-2.5 flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <BellRing className="w-4 h-4 text-[#B45309] dark:text-[#FB923C] shrink-0" />
            <span className="text-xs font-semibold text-[#0F172A] dark:text-white truncate">
              Push alerts on this device
            </span>
          </div>
          <button
            type="button"
            disabled={isBusy}
            onClick={handleEnableThisDevice}
            className="px-3 py-1.5 rounded-xl bg-[#9B2F00] hover:bg-[#832700] text-white dark:bg-[#C2410C] dark:hover:bg-[#D94E14] dark:text-white disabled:opacity-60 font-bold text-[11px] transition cursor-pointer shrink-0"
          >
            {isBusy ? 'Enabling…' : 'Enable'}
          </button>
        </div>
      )}

      {currentUserUid && diagnostics?.permissionStatus === 'denied' && (
        <p className="text-[11px] text-[#475569] dark:text-[#9CA3AF] px-1">
          {diagnostics.isNativeAndroid
            ? 'Push alerts are blocked in Android App Settings -> VocabClash -> Notifications.'
            : 'Push alerts are blocked in browser site settings.'}
        </p>
      )}

      {feedback && (
        <p
          className={`text-[11px] rounded-xl px-3 py-2 border ${
            feedback.ok
              ? 'bg-[#E6F7F5] border-[#CCF0EC] text-[#003733] dark:bg-[#0D2C28] dark:border-[#14B8A6] dark:text-[#CCFBF1]'
              : 'bg-[#FEF3C7] border-[#FDE68A] text-[#B45309] dark:bg-[#3A190A] dark:border-[#8A4423] dark:text-[#FB923C]'
          }`}
        >
          {feedback.text}
        </p>
      )}

      {/* Sound & System Audio Toggle */}
      <button
        type="button"
        id="notification-settings-sound-toggle"
        onClick={handleToggleAppSound}
        className={`w-full bg-white hover:bg-[#F8FAFC] dark:bg-[#111318] dark:hover:bg-[#181B22] border border-[#E2E8F0] dark:border-[#272B36] rounded-2xl dark:rounded-xl ${
          compact ? 'px-3 py-2.5' : 'px-3.5 py-2.5'
        } flex items-center justify-between gap-2 text-left transition cursor-pointer`}
      >
        <div className="flex items-center gap-2.5 min-w-0">
          <div
            className={`w-7 h-7 rounded-lg flex items-center justify-center shrink-0 border ${
              effectiveSoundEnabled
                ? 'bg-[#E6F7F5] border-[#CCF0EC] text-[#006A63] dark:bg-[#0D2C28] dark:border-[#14B8A6]/60 dark:text-[#2DD4BF]'
                : 'bg-[#F1F5F9] border-[#E2E8F0] text-[#64748B] dark:bg-[#181B22] dark:border-[#272B36] dark:text-[#94A3B8]'
            }`}
          >
            {effectiveSoundEnabled ? (
              <Volume2 className="w-3.5 h-3.5" />
            ) : (
              <VolumeX className="w-3.5 h-3.5" />
            )}
          </div>
          <div className="min-w-0">
            <div className="text-xs font-bold text-[#0F172A] dark:text-white truncate">
              App Sound Effects
            </div>
            <div className="text-[10px] text-[#64748B] dark:text-[#94A3B8] truncate">
              Quiz, tap &amp; duel audio feedback
            </div>
          </div>
        </div>
        <span
          className={`text-[10px] font-bold px-2.5 py-0.5 rounded-full dark:rounded-md border shrink-0 ${
            effectiveSoundEnabled
              ? 'bg-[#E6F7F5] text-[#006A63] border-[#CCF0EC] dark:bg-[#0D2C28] dark:text-[#2DD4BF] dark:border-[#14B8A6]/60'
              : 'bg-[#F1F5F9] text-[#64748B] border-[#E2E8F0] dark:bg-[#181B22] dark:text-[#9CA3AF] dark:border-[#272B36]'
          }`}
        >
          {effectiveSoundEnabled ? 'On' : 'Off'}
        </span>
      </button>

      <div className={`bg-white dark:bg-[#111318] border border-[#E2E8F0] dark:border-[#272B36] rounded-2xl dark:rounded-xl ${compact ? 'p-3' : 'p-3.5'} space-y-2.5`}>
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <SlidersHorizontal className="w-3.5 h-3.5 text-[#B45309] dark:text-[#FB923C]" />
            <span className="text-xs font-bold text-[#0F172A] dark:text-white">Notification Preferences</span>
          </div>
          <button
            type="button"
            onClick={handleToggleMaster}
            className={`px-2.5 py-1 rounded-xl text-[11px] font-bold border transition cursor-pointer flex items-center gap-1 ${
              snapshot.preferences.masterEnabled
                ? 'bg-[#E6F7F5] text-[#006A63] border-[#CCF0EC] dark:bg-[#0D2C28] dark:text-[#2DD4BF] dark:border-[#14B8A6]/60'
                : 'bg-[#F1F5F9] text-[#475569] border-[#E2E8F0] dark:bg-[#181B22] dark:text-[#9CA3AF] dark:border-[#272B36]'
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
                className="w-full flex items-center justify-between gap-2 bg-[#F8FAFC] hover:bg-[#F1F5F9] border border-[#E2E8F0] dark:bg-[#181B22] dark:hover:bg-[#222630] dark:border-[#272B36] rounded-xl px-2.5 py-2 text-left transition cursor-pointer"
              >
                <span className="text-[11px] font-semibold text-[#0F172A] dark:text-white truncate">
                  {row.label}
                </span>
                <span
                  className={`text-[10px] font-bold px-2 py-0.5 rounded-full dark:rounded-md border shrink-0 ${
                    enabled
                      ? 'bg-[#E6F7F5] text-[#006A63] border-[#CCF0EC] dark:bg-[#0D2C28] dark:text-[#2DD4BF] dark:border-[#14B8A6]/60'
                      : 'bg-white text-[#64748B] border-[#E2E8F0] dark:bg-[#111318] dark:text-[#9CA3AF] dark:border-[#272B36]'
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
        <div className={`bg-white dark:bg-[#111318] border border-[#E2E8F0] dark:border-[#272B36] rounded-2xl dark:rounded-xl ${compact ? 'p-3' : 'p-3.5'} space-y-2`}>
          <span className="text-[11px] font-bold uppercase tracking-wider text-[#64748B] dark:text-[#9CA3AF] block">
            Registered Devices
          </span>
          <div className="space-y-1.5">
            {devices.map((dev) => {
              const isThisDevice = diagnostics?.installationId === dev.installationId;
              return (
                <div
                  key={dev.installationId}
                  className="flex items-center justify-between gap-2 bg-[#F8FAFC] dark:bg-[#181B22] border border-[#E2E8F0] dark:border-[#272B36] rounded-xl px-2.5 py-2"
                >
                  <div className="min-w-0 flex items-center gap-1.5">
                    <span className="text-[11px] font-semibold text-[#0F172A] dark:text-white truncate">
                      {dev.deviceLabel}
                    </span>
                    {isThisDevice && (
                      <span className="text-[9px] font-bold px-1.5 py-0.5 rounded-full bg-[#EFF6FF] text-[#0051AF] border border-[#BFDBFE] dark:bg-[#3A190A] dark:text-[#FB923C] dark:border-[#8A4423] shrink-0">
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
                        ? 'bg-[#E6F7F5] text-[#006A63] border-[#CCF0EC] hover:bg-[#FEF2F2] hover:text-[#BA1A1A] hover:border-[#FECACA] dark:bg-[#0D2C28] dark:text-[#2DD4BF] dark:border-[#14B8A6]/60 dark:hover:bg-[#331517] dark:hover:text-[#F87171] dark:hover:border-[#DC2626]'
                        : 'bg-white text-[#475569] border-[#E2E8F0] hover:bg-[#E6F7F5] hover:text-[#006A63] dark:bg-[#111318] dark:text-[#9CA3AF] dark:border-[#272B36] dark:hover:bg-[#0D2C28] dark:hover:text-[#2DD4BF]'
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
