import React, { useEffect, useState } from 'react';
import {
  ShieldAlert,
  Smartphone,
  Globe,
  Send,
  RefreshCw,
  CheckCircle2,
  AlertCircle,
  X,
  Lock,
  Activity,
  ExternalLink,
} from 'lucide-react';
import { notificationService } from '../services/notificationService';
import type {
  AdminNotificationStatusResponse,
  AdminTestSendResponse,
  PushCapabilityDiagnostics,
} from '../types/notifications';
import { soundManager } from '../utils/audio';

interface AdminNotificationSenderProps {
  isModal?: boolean;
  onClose?: () => void;
}

const DEFAULT_DESTINATIONS = [
  { key: 'daily_challenge', label: 'Daily Challenge', path: '/?mode=daily', defaultChannel: 'daily_practice' },
  { key: 'pyq_drill', label: 'PYQ Drill / Practice', path: '/pyq-drill', defaultChannel: 'daily_practice' },
  { key: 'mistake_vault', label: 'Mistake Vault', path: '/mistake-vault', defaultChannel: 'revision_reminders' },
  { key: 'due_revision', label: 'Vocabulary Due Revision', path: '/mistake-vault?mode=due-revision', defaultChannel: 'revision_reminders' },
  { key: 'arena', label: '1v1 Vocab Duel Arena', path: '/1v1', defaultChannel: 'challenges_rankings' },
  { key: 'leaderboard', label: 'All-India Leaderboard', path: '/leaderboard', defaultChannel: 'challenges_rankings' },
  { key: 'ai_coach', label: 'AI Vocab Coach', path: '/ai-coach', defaultChannel: 'daily_practice' },
  { key: 'articles', label: 'Exam Study Articles', path: '/articles', defaultChannel: 'important_updates' },
  { key: 'premium', label: 'VocabClash VIP Pass', path: '/?modal=premium', defaultChannel: 'offers_announcements' },
];

function formatTs(ts: unknown): string {
  const num = Number(ts);
  if (!Number.isFinite(num) || num <= 0) return '—';
  return new Date(num).toLocaleString([], {
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
    second: '2-digit',
  });
}

export const AdminNotificationSender: React.FC<AdminNotificationSenderProps> = ({
  isModal = false,
  onClose,
}) => {
  const [status, setStatus] = useState<AdminNotificationStatusResponse | null>(null);
  const [localDiag, setLocalDiag] = useState<PushCapabilityDiagnostics | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);

  const [selectedInstallationId, setSelectedInstallationId] = useState('');
  const [title, setTitle] = useState('VocabClash Phase A Push Test');
  const [body, setBody] = useState('Tap to verify deep-link routing and observable open-event tracking.');
  const [destination, setDestination] = useState('daily_challenge');
  const [payloadMode, setPayloadMode] = useState<'full' | 'minimal'>('full');

  const [isRegisteringSelf, setIsRegisteringSelf] = useState(false);
  const [registerFeedback, setRegisterFeedback] = useState<{ ok: boolean; text: string } | null>(null);

  const [isSending, setIsSending] = useState(false);
  const [isValidating, setIsValidating] = useState(false);
  const [sendResult, setSendResult] = useState<AdminTestSendResponse | null>(null);

  const loadAll = async () => {
    setLoading(true);
    setLoadError(null);
    try {
      const [diag, serverStatus] = await Promise.all([
        notificationService.getDiagnostics(),
        notificationService.fetchAdminStatus(),
      ]);
      setLocalDiag(diag);
      setStatus(serverStatus);

      if (serverStatus.myTestDevices?.length > 0) {
        setSelectedInstallationId((prev) =>
          serverStatus.myTestDevices.some((d) => d.installationId === prev)
            ? prev
            : serverStatus.myTestDevices[0].installationId
        );
      }
    } catch (err: any) {
      setLoadError(err?.message || 'Unable to load admin notification status.');
      const diag = await notificationService.getDiagnostics().catch(() => null);
      if (diag) setLocalDiag(diag);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadAll();
  }, []);

  const handleRegisterThisDevice = async () => {
    soundManager.playTap();
    setIsRegisteringSelf(true);
    setRegisterFeedback(null);
    try {
      const res = await notificationService.requestPermissionAndRegister();
      setRegisterFeedback({ ok: res.success, text: res.message });
      setTimeout(() => {
        loadAll();
      }, 1200);
    } finally {
      setIsRegisteringSelf(false);
    }
  };

  const dispatchAdminTest = async (validateOnly: boolean) => {
    soundManager.playTap();
    setSendResult(null);

    if (!selectedInstallationId) {
      setSendResult({
        success: false,
        error: 'Select one of your registered test devices first.',
      });
      return;
    }
    if (!title.trim() || !body.trim()) {
      setSendResult({
        success: false,
        error: 'Enter both a title and a message body.',
      });
      return;
    }

    if (validateOnly) {
      setIsValidating(true);
    } else {
      setIsSending(true);
    }
    try {
      const res = await notificationService.sendAdminTestNotification({
        targetInstallationId: selectedInstallationId,
        title: title.trim(),
        body: body.trim(),
        destination,
        payloadMode,
        validateOnly,
      });
      setSendResult(res);
      await loadAll();
    } finally {
      setIsSending(false);
      setIsValidating(false);
    }
  };

  const handleSendTest = async (e: React.FormEvent) => {
    e.preventDefault();
    await dispatchAdminTest(false);
  };

  const destinations =
    status?.destinations && status.destinations.length > 0
      ? status.destinations
      : DEFAULT_DESTINATIONS;

  const content = (
    <div className="space-y-5">
      {/* Header */}
      <div className="bg-slate-900 border border-slate-700/80 rounded-2xl p-4 sm:p-5 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <div className="w-11 h-11 rounded-2xl bg-amber-500/15 border border-amber-500/40 flex items-center justify-center text-amber-400 shrink-0">
            <Lock className="w-5 h-5" />
          </div>
          <div>
            <h2 className="text-base sm:text-lg font-black text-white">
              Admin Push Test Console (Phase A)
            </h2>
            <p className="text-xs text-slate-300">
              Audited single-device test sends restricted strictly to your own authenticated admin devices.
            </p>
          </div>
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => {
              soundManager.playTap();
              loadAll();
            }}
            disabled={loading}
            className="px-3 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 border border-slate-700 text-slate-200 text-xs font-bold flex items-center gap-1.5 transition cursor-pointer"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            <span>Refresh</span>
          </button>
          {isModal && onClose && (
            <button
              type="button"
              onClick={onClose}
              aria-label="Close admin test console"
              className="w-9 h-9 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-300 flex items-center justify-center transition cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          )}
        </div>
      </div>

      {/* Global Outbound Pause Lock Banner */}
      <div className="bg-amber-500/10 border border-amber-500/35 rounded-2xl p-3.5 flex items-start gap-3">
        <ShieldAlert className="w-5 h-5 text-amber-400 shrink-0 mt-0.5" />
        <div className="text-xs text-amber-100 leading-relaxed">
          <span className="font-black text-amber-300">
            Global Outbound Broadcasts: {status?.globalOutboundPaused !== false ? 'PAUSED' : 'ACTIVE'}
          </span>{' '}
          — Production broadcasts and automated recurring schedules are disabled in Phase A. Only audited test sends to your own verified administrator devices are permitted.
        </div>
      </div>

      {loadError && (
        <div className="bg-rose-500/10 border border-rose-500/35 rounded-2xl p-3.5 text-xs text-rose-200 flex items-start gap-2.5">
          <AlertCircle className="w-4 h-4 text-rose-400 shrink-0 mt-0.5" />
          <span>{loadError}</span>
        </div>
      )}

      {/* Configuration Readiness Grid (Explicit 5-Stage Pipeline: Configured -> Registered -> FCM Accepted -> Opened -> Verification Pending) */}
      {(() => {
        const androidConfigured = Boolean(status?.backend?.fcmReady);
        const androidRegistered = (status?.android?.registeredAdminTestDevices || 0) > 0;
        const androidAccepted = Boolean(
          status?.recentTestSends?.some((s: any) => s.targetPlatform === 'android_native' && s.fcmAccepted)
        );
        const androidOpened = Boolean(
          status?.recentOpenEvents?.some((e: any) => e.platform === 'android_native')
        );

        const webConfigured = Boolean(
          status?.backend?.fcmReady &&
            localDiag?.vapidKeyConfigured &&
            !localDiag?.vapidConflict
        );
        const webRegistered = (status?.web?.registeredAdminTestDevices || 0) > 0;
        const webAccepted = Boolean(
          status?.recentTestSends?.some((s: any) => s.targetPlatform !== 'android_native' && s.fcmAccepted)
        );
        const webOpened = Boolean(
          status?.recentOpenEvents?.some((e: any) => e.platform !== 'android_native')
        );

        const StagePill = ({ label, active }: { label: string; active: boolean }) => (
          <span
            className={`text-[10px] font-bold px-2 py-0.5 rounded border ${
              active
                ? 'bg-emerald-500/15 text-emerald-300 border-emerald-500/35'
                : 'bg-slate-800/80 text-slate-400 border-slate-700'
            }`}
          >
            {active ? '✓ ' : '○ '}
            {label}
          </span>
        );

        return (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
            <div className="bg-slate-900/90 border border-slate-800 rounded-2xl p-4 space-y-2.5">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2 text-xs font-black text-white">
                  <Smartphone className="w-4 h-4 text-emerald-400" />
                  <span>Android Native Push</span>
                </div>
                <span
                  className={`text-[10px] font-bold px-2 py-0.5 rounded border ${
                    androidOpened
                      ? 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30'
                      : 'bg-amber-500/15 text-amber-300 border-amber-500/30'
                  }`}
                >
                  {androidOpened ? 'Real-Device Verified' : 'Real-Device Verification Pending'}
                </span>
              </div>

              <div className="flex flex-wrap gap-1.5">
                <StagePill label="Configured" active={androidConfigured} />
                <StagePill label="Registered" active={androidRegistered} />
                <StagePill label="FCM Accepted" active={androidAccepted} />
                <StagePill label="Notification Opened" active={androidOpened} />
              </div>

              <div className="text-[11px] text-slate-300 space-y-1 font-mono">
                <div>App ID: {status?.android?.applicationId || 'in.vocabclash.twa'}</div>
                <div>Channels: {status?.android?.channels?.length || 5} semantic channels</div>
                <div>FCM Auth: {status?.backend?.authMode || 'unconfigured'}</div>
                <div>My Android Devices: {status?.android?.registeredAdminTestDevices ?? 0}</div>
              </div>
              {status?.backend?.error && (
                <p className="text-[11px] text-amber-300 pt-1">{status.backend.error}</p>
              )}
            </div>

            <div className="bg-slate-900/90 border border-slate-800 rounded-2xl p-4 space-y-2.5">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2 text-xs font-black text-white">
                  <Globe className="w-4 h-4 text-sky-400" />
                  <span>Web / PWA Push</span>
                </div>
                <span
                  className={`text-[10px] font-bold px-2 py-0.5 rounded border ${
                    localDiag?.vapidConflict
                      ? 'bg-rose-500/15 text-rose-300 border-rose-500/35'
                      : webOpened
                      ? 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30'
                      : 'bg-amber-500/15 text-amber-300 border-amber-500/30'
                  }`}
                >
                  {localDiag?.vapidConflict
                    ? 'VAPID Conflict Warning'
                    : webOpened
                    ? 'Real-Device Verified'
                    : 'Real-Device Verification Pending'}
                </span>
              </div>

              <div className="flex flex-wrap gap-1.5">
                <StagePill label="Configured" active={webConfigured} />
                <StagePill label="Registered" active={webRegistered} />
                <StagePill label="FCM Accepted" active={webAccepted} />
                <StagePill label="Notification Opened" active={webOpened} />
              </div>

              <div className="text-[11px] text-slate-300 space-y-1 font-mono">
                <div>Current Browser: {localDiag?.browserLabel || 'Unknown'} [{localDiag?.platform || 'unknown'}]</div>
                <div>
                  VAPID Source:{' '}
                  {localDiag?.vapidKeyConfigured
                    ? `Resolved (${localDiag.vapidSource})`
                    : localDiag?.vapidConflict
                    ? 'CONFLICT (both vars differ)'
                    : 'Missing (VITE_FCM_VAPID_KEY / VITE_FIREBASE_VAPID_KEY)'}
                </div>
                <div>Canonical SW (/sw.js): {localDiag?.serviceWorkerActive ? 'Active' : 'Inactive / Native'}</div>
                <div>Browser Permission: {localDiag?.permissionStatus || 'unknown'}</div>
                <div>
                  Live PushSubscription:{' '}
                  {localDiag?.hasLivePushSubscription
                    ? `Active (${localDiag.pushEndpointHost || 'browser push service'})`
                    : 'Not active in this browser session'}
                </div>
                <div>My Stored Web Devices: {status?.web?.registeredAdminTestDevices ?? 0}</div>
              </div>
              {localDiag?.isSafariDesktop && !localDiag?.hasLivePushSubscription && (
                <p className="text-[11px] text-sky-200 bg-sky-500/10 border border-sky-500/25 rounded-lg px-2.5 py-1.5">
                  Safari Desktop does not currently hold a live APNs PushSubscription in this window. A previously stored Firestore device entry does not guarantee Safari Web Push is active — verify non-Private mode and Safari Settings -&gt; Websites -&gt; Notifications -&gt; Allow, then click Register This Device.
                </p>
              )}
              {localDiag?.lastRegistrationError && (
                <p className="text-[11px] text-rose-200 bg-rose-500/10 border border-rose-500/25 rounded-lg px-2.5 py-1.5">
                  Last browser registration error: {localDiag.lastRegistrationError}
                </p>
              )}
              {localDiag?.vapidWarning && (
                <p className="text-[11px] text-amber-300 bg-amber-500/10 border border-amber-500/25 rounded-lg px-2.5 py-1.5">
                  {localDiag.vapidWarning}
                </p>
              )}
            </div>
          </div>
        );
      })()}

      {/* My Registered Test Devices */}
      <div className="bg-slate-900/90 border border-slate-800 rounded-2xl p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="text-xs font-black text-white uppercase tracking-wider">
              My Registered Test Devices
            </h3>
            <p className="text-[11px] text-slate-400">
              Only devices registered to your verified admin UID appear here. Raw FCM tokens are never exposed.
            </p>
          </div>
          <button
            type="button"
            disabled={isRegisteringSelf}
            onClick={handleRegisterThisDevice}
            className="px-3 py-1.5 rounded-xl bg-amber-500 hover:bg-amber-400 disabled:opacity-60 text-slate-950 font-black text-xs transition cursor-pointer"
          >
            {isRegisteringSelf ? 'Registering...' : 'Register This Device'}
          </button>
        </div>

        {registerFeedback && (
          <p
            className={`text-[11px] rounded-xl px-3 py-2 border ${
              registerFeedback.ok
                ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-300'
                : 'bg-amber-500/10 border-amber-500/30 text-amber-300'
            }`}
          >
            {registerFeedback.text}
          </p>
        )}

        {!status?.myTestDevices || status.myTestDevices.length === 0 ? (
          <div className="bg-slate-950/70 border border-slate-800 rounded-xl p-4 text-xs text-slate-400">
            No active test devices registered yet for your account. Click <strong>Register This Device</strong> on your browser or Android APK build first.
          </div>
        ) : (
          <div className="space-y-2">
            {status.myTestDevices.map((dev) => {
              const selected = dev.installationId === selectedInstallationId;
              return (
                <label
                  key={dev.installationId}
                  className={`flex items-center justify-between gap-3 p-3 rounded-xl border cursor-pointer transition ${
                    selected
                      ? 'bg-amber-500/10 border-amber-400/50'
                      : 'bg-slate-950/60 border-slate-800 hover:border-slate-700'
                  }`}
                >
                  <div className="flex items-center gap-3 min-w-0">
                    <input
                      type="radio"
                      name="adminTestDevice"
                      checked={selected}
                      onChange={() => setSelectedInstallationId(dev.installationId)}
                      className="accent-amber-500"
                    />
                    <div className="min-w-0">
                      <div className="text-xs font-bold text-slate-100 truncate">
                        {dev.deviceLabel}{' '}
                        <span className="font-mono text-[10px] text-amber-300">
                          [{dev.platform}]
                        </span>
                      </div>
                      <div className="text-[10px] text-slate-400 font-mono truncate">
                        ID: {dev.installationId.slice(0, 16)}… · Token: {dev.tokenFingerprint} · Seen: {formatTs(dev.lastSeenAt)}
                      </div>
                    </div>
                  </div>
                </label>
              );
            })}
          </div>
        )}
      </div>

      {/* Test Send Form */}
      <form
        onSubmit={handleSendTest}
        className="bg-slate-900/90 border border-slate-800 rounded-2xl p-4 space-y-3.5"
      >
        <h3 className="text-xs font-black text-white uppercase tracking-wider">
          Send Audited Test Notification
        </h3>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div>
            <label className="block text-[11px] font-bold text-slate-300 mb-1">
              Notification Title (max 100 chars)
            </label>
            <input
              type="text"
              maxLength={100}
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-700 text-xs text-white focus:outline-none focus:border-amber-400"
              placeholder="Enter test title..."
            />
          </div>

          <div>
            <label className="block text-[11px] font-bold text-slate-300 mb-1">
              Validated Destination
            </label>
            <select
              value={destination}
              onChange={(e) => setDestination(e.target.value)}
              className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-700 text-xs text-white focus:outline-none focus:border-amber-400"
            >
              {destinations.map((d) => (
                <option key={d.key} value={d.key}>
                  {d.label} ({d.path})
                </option>
              ))}
            </select>
          </div>
        </div>

        <div>
          <label className="block text-[11px] font-bold text-slate-300 mb-1">
            Message Body (max 300 chars)
          </label>
          <textarea
            rows={2}
            maxLength={300}
            value={body}
            onChange={(e) => setBody(e.target.value)}
            className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-700 text-xs text-white focus:outline-none focus:border-amber-400"
            placeholder="Enter generic privacy-safe test message..."
          />
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 items-end">
          <div>
            <label className="block text-[11px] font-bold text-slate-300 mb-1">
              Payload Mode (Diagnostic Isolation)
            </label>
            <select
              value={payloadMode}
              onChange={(e) => setPayloadMode(e.target.value === 'minimal' ? 'minimal' : 'full')}
              className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-700 text-xs text-white focus:outline-none focus:border-amber-400"
            >
              <option value="full">Full Platform Payload (Android / Web Push + Deep Link)</option>
              <option value="minimal">Minimal Payload (Token + Title + Body Only)</option>
            </select>
          </div>
          <div className="text-[11px] text-slate-400 leading-snug">
            Use <strong>Validate Only</strong> (FCM <code className="text-slate-200">validate_only: true</code>) or <strong>Minimal Payload</strong> to isolate token vs. platform payload errors without delivering a push.
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
          <button
            type="button"
            disabled={isValidating || isSending || !selectedInstallationId}
            onClick={() => dispatchAdminTest(true)}
            className="w-full py-2.5 px-4 rounded-xl bg-slate-800 hover:bg-slate-700 disabled:opacity-50 border border-slate-600 text-slate-100 font-bold text-xs flex items-center justify-center gap-2 transition cursor-pointer"
          >
            <CheckCircle2 className="w-4 h-4 text-sky-400" />
            <span>{isValidating ? 'Validating with FCM...' : 'Validate Only (Dry Run)'}</span>
          </button>

          <button
            type="submit"
            disabled={isSending || isValidating || !selectedInstallationId}
            className="w-full py-2.5 px-4 rounded-xl bg-amber-500 hover:bg-amber-400 disabled:opacity-50 text-slate-950 font-black text-xs flex items-center justify-center gap-2 transition cursor-pointer"
          >
            <Send className="w-4 h-4" />
            <span>{isSending ? 'Sending via FCM HTTP v1...' : 'Send Test to Selected Device'}</span>
          </button>
        </div>

        {sendResult && (
          <div
            className={`rounded-xl p-3.5 border text-xs space-y-2 ${
              sendResult.fcmAccepted
                ? 'bg-emerald-500/10 border-emerald-500/35 text-emerald-200'
                : 'bg-rose-500/10 border-rose-500/35 text-rose-200'
            }`}
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2 font-bold">
                {sendResult.fcmAccepted ? (
                  <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
                ) : (
                  <AlertCircle className="w-4 h-4 text-rose-400 shrink-0" />
                )}
                <span>
                  {sendResult.fcmAccepted
                    ? sendResult.validateOnly
                      ? 'FCM HTTP v1 Validate-Only Passed'
                      : 'FCM HTTP v1 Accepted'
                    : `FCM Rejected (${sendResult.classification || sendResult.fcmErrorCode || 'error'})`}
                </span>
              </div>
              <div className="flex flex-wrap items-center gap-1.5 font-mono text-[10px]">
                {typeof sendResult.httpStatus === 'number' && sendResult.httpStatus > 0 && (
                  <span className="px-1.5 py-0.5 rounded bg-slate-950/70 border border-slate-700">
                    HTTP {sendResult.httpStatus}
                  </span>
                )}
                {sendResult.fcmStatus && (
                  <span className="px-1.5 py-0.5 rounded bg-slate-950/70 border border-slate-700">
                    status: {sendResult.fcmStatus}
                  </span>
                )}
                {sendResult.fcmErrorCode && (
                  <span className="px-1.5 py-0.5 rounded bg-slate-950/70 border border-slate-700">
                    code: {sendResult.fcmErrorCode}
                  </span>
                )}
                {sendResult.payloadMode && (
                  <span className="px-1.5 py-0.5 rounded bg-slate-950/70 border border-slate-700">
                    payload: {sendResult.payloadMode}
                  </span>
                )}
                {sendResult.validateOnly && (
                  <span className="px-1.5 py-0.5 rounded bg-sky-500/20 border border-sky-500/40 text-sky-200">
                    validate_only
                  </span>
                )}
              </div>
            </div>

            {sendResult.fcmMessageId && (
              <div className="font-mono text-[10px] opacity-90 break-all">
                Message ID: {sendResult.fcmMessageId}
              </div>
            )}
            {sendResult.error && <div className="text-[11px] font-medium">{sendResult.error}</div>}
            {sendResult.deliveryNote && (
              <div className="text-[11px] opacity-90">{sendResult.deliveryNote}</div>
            )}

            {Array.isArray(sendResult.fieldViolations) && sendResult.fieldViolations.length > 0 && (
              <div className="bg-slate-950/80 border border-rose-500/30 rounded-lg p-2.5 space-y-1">
                <div className="text-[10px] font-black uppercase tracking-wider text-rose-300">
                  FCM BadRequest Field Violations
                </div>
                {sendResult.fieldViolations.map((fv, idx) => (
                  <div key={`${fv.field}-${idx}`} className="font-mono text-[11px] text-rose-100 break-words">
                    <span className="text-amber-300">{fv.field}</span>: {fv.description}
                  </div>
                ))}
              </div>
            )}

            {Array.isArray(sendResult.sanitizedDetails) && sendResult.sanitizedDetails.length > 0 && (
              <div className="bg-slate-950/70 border border-slate-700/80 rounded-lg p-2.5 space-y-1">
                <div className="text-[10px] font-black uppercase tracking-wider text-slate-300">
                  Sanitized FCM Error Details
                </div>
                {sendResult.sanitizedDetails.map((d, idx) => (
                  <div key={`${d.type}-${idx}`} className="font-mono text-[10px] text-slate-300 break-words">
                    {d.type}
                    {d.errorCode ? ` · errorCode=${d.errorCode}` : ''}
                    {d.reason ? ` · reason=${d.reason}` : ''}
                    {d.detail ? ` · ${d.detail}` : ''}
                  </div>
                ))}
              </div>
            )}

            {sendResult.isolationDiagnostic && (
              <div className="bg-slate-950/80 border border-amber-500/35 rounded-lg p-2.5 space-y-1 text-amber-100">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-[10px] font-black uppercase tracking-wider text-amber-300">
                    Automatic Minimal validate_only=true Isolation Probe
                  </span>
                  <span
                    className={`font-mono text-[10px] px-1.5 py-0.5 rounded ${
                      sendResult.isolationDiagnostic.minimalAccepted
                        ? 'bg-emerald-500/20 text-emerald-300'
                        : 'bg-rose-500/20 text-rose-300'
                    }`}
                  >
                    {sendResult.isolationDiagnostic.minimalAccepted
                      ? `MINIMAL PASSED (HTTP ${sendResult.isolationDiagnostic.httpStatus})`
                      : `MINIMAL FAILED (HTTP ${sendResult.isolationDiagnostic.httpStatus} ${sendResult.isolationDiagnostic.fcmErrorCode || sendResult.isolationDiagnostic.fcmStatus || ''})`}
                  </span>
                </div>
                <div className="text-[11px]">{sendResult.isolationDiagnostic.diagnosis}</div>
                {sendResult.isolationDiagnostic.errorMessage && (
                  <div className="font-mono text-[10px] text-rose-200 break-words">
                    Minimal error: {sendResult.isolationDiagnostic.errorMessage}
                  </div>
                )}
                {sendResult.isolationDiagnostic.fieldViolations?.length > 0 && (
                  <div className="space-y-0.5 pt-1">
                    {sendResult.isolationDiagnostic.fieldViolations.map((fv, idx) => (
                      <div key={`iso-${fv.field}-${idx}`} className="font-mono text-[10px] text-amber-200">
                        {fv.field}: {fv.description}
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}
          </div>
        )}
      </form>

      {/* Observable Results: Recent Test Sends & Open Events */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-3.5">
        <div className="bg-slate-900/90 border border-slate-800 rounded-2xl p-4 space-y-2.5">
          <div className="flex items-center gap-2 text-xs font-black text-white uppercase tracking-wider">
            <Activity className="w-4 h-4 text-amber-400" />
            <span>Recent Admin Test Sends</span>
          </div>
          {!status?.recentTestSends || status.recentTestSends.length === 0 ? (
            <p className="text-[11px] text-slate-400">No Phase A test sends recorded yet.</p>
          ) : (
            <div className="space-y-2 max-h-60 overflow-y-auto pr-1">
              {status.recentTestSends.map((log: any) => (
                <div
                  key={log.id}
                  className="bg-slate-950/70 border border-slate-800 rounded-xl p-2.5 text-[11px] space-y-1"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-bold text-slate-100 truncate">{log.title}</span>
                    <span
                      className={`text-[10px] font-bold px-1.5 py-0.5 rounded shrink-0 ${
                        log.fcmAccepted
                          ? 'bg-emerald-500/15 text-emerald-300'
                          : 'bg-rose-500/15 text-rose-300'
                      }`}
                    >
                      {log.validateOnly
                        ? log.fcmAccepted
                          ? 'Validate-Only OK'
                          : 'Validate-Only Rejected'
                        : log.fcmAccepted
                        ? 'FCM Accepted'
                        : log.classification || 'Rejected'}
                    </span>
                  </div>
                  <div className="text-[10px] text-slate-400 font-mono">
                    {log.targetPlatform} ({log.targetTokenFingerprint}) · dest: {log.destination}
                    {log.payloadMode ? ` · ${log.payloadMode}` : ''}
                    {log.httpStatus ? ` · HTTP ${log.httpStatus}` : ''} · {formatTs(log.createdAt)}
                  </div>
                  {!log.fcmAccepted && log.errorMessage && (
                    <div className="text-[10px] text-rose-300 font-mono break-words">
                      {log.fcmErrorCode || log.fcmStatus || 'ERROR'}: {log.errorMessage}
                    </div>
                  )}
                  {Array.isArray(log.fieldViolations) && log.fieldViolations.length > 0 && (
                    <div className="text-[10px] text-amber-300 font-mono break-words">
                      Violations:{' '}
                      {log.fieldViolations
                        .map((v: any) => `${v.field}: ${v.description}`)
                        .join('; ')}
                    </div>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>

        <div className="bg-slate-900/90 border border-slate-800 rounded-2xl p-4 space-y-2.5">
          <div className="flex items-center gap-2 text-xs font-black text-white uppercase tracking-wider">
            <ExternalLink className="w-4 h-4 text-emerald-400" />
            <span>Observable Notification-Open Events</span>
          </div>
          {!status?.recentOpenEvents || status.recentOpenEvents.length === 0 ? (
            <p className="text-[11px] text-slate-400">
              Tap a delivered test notification on your phone or browser, then click Refresh to observe the open event here.
            </p>
          ) : (
            <div className="space-y-2 max-h-60 overflow-y-auto pr-1">
              {status.recentOpenEvents.map((ev: any) => (
                <div
                  key={ev.id}
                  className="bg-slate-950/70 border border-emerald-500/25 rounded-xl p-2.5 text-[11px]"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-bold text-emerald-300">
                      Opened ({ev.launchMode})
                    </span>
                    <span className="text-[10px] text-slate-400 font-mono">
                      {formatTs(ev.openedAt)}
                    </span>
                  </div>
                  <div className="text-[10px] text-slate-300 font-mono mt-1">
                    {ev.platform} · dest: {ev.destination} · id: {String(ev.testSendId || ev.notificationId).slice(0, 18)}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );

  if (isModal) {
    return (
      <div
        className="fixed inset-0 z-50 bg-slate-950/90 backdrop-blur-md overflow-y-auto flex items-start justify-center p-2 sm:p-6"
        onClick={onClose}
      >
        <div
          onClick={(e) => e.stopPropagation()}
          className="w-full max-w-4xl bg-slate-950 border border-slate-800 rounded-3xl p-4 sm:p-6 shadow-2xl my-4"
        >
          {content}
        </div>
      </div>
    );
  }

  return content;
};
