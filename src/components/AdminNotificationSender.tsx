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
  FileText,
  Users,
  PauseCircle,
  PlayCircle,
  Search,
  UserPlus,
  Trash2,
  Bookmark,
  Sparkles,
  Wrench,
  Eye,
  ChevronDown,
  ChevronUp,
  AlertTriangle,
} from 'lucide-react';
import { notificationService } from '../services/notificationService';
import type {
  AdminCampaignStudioData,
  AdminNotificationStatusResponse,
  AdminTestSendResponse,
  AudiencePreviewResult,
  AudienceType,
  CampaignCategoryKey,
  LookupUserResult,
  NotificationCampaignItem,
  PlatformFilter,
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
  });
}

function generateIdempotencyKey(): string {
  const rand = Math.random().toString(36).slice(2, 10);
  return `idem_${Date.now().toString(36)}_${rand}`;
}

const EXCLUSION_REASON_LABELS: Record<string, string> = {
  master_disabled: 'Master notifications disabled',
  category_opted_out: 'Opted out of category',
  quiet_hours: 'Quiet hours (10 PM–7 AM IST)',
  daily_cap_reached: 'Daily push cap reached',
  weekly_cap_reached: 'Weekly push cap reached',
  frequency_important_only: 'Frequency set to Important Only',
  no_active_registered_device: 'No active registered push device',
  segment_mismatch: 'Outside audience segment',
  platform_filter_mismatch: 'Filtered out by platform',
  user_disabled_device: 'Device paused by user',
  invalidated_or_unregistered: 'Token invalidated / unregistered',
  logged_out_or_inactive: 'Logged out / inactive registration',
  duplicate_token_deduped: 'Duplicate token deduplicated',
  selected_device_inactive_or_unowned: 'Selected device inactive or unowned',
};

function formatReasonLabel(key: string): string {
  return EXCLUSION_REASON_LABELS[key] || key.replace(/_/g, ' ');
}

const CampaignDiagnosticDetails: React.FC<{ campaign: NotificationCampaignItem }> = ({ campaign }) => {
  const diag = campaign.diagnostics;
  const fcmAttempted = diag?.fcmAttempted ?? campaign.metrics.fcmAccepted + campaign.metrics.fcmRejected;
  const excludedUsers = Object.entries(diag?.excludedUsersByReason || {}).filter(([, v]) => v > 0);
  const excludedDevices = Object.entries(diag?.excludedDevicesByReason || {}).filter(([, v]) => v > 0);
  const zeroReason =
    diag?.zeroSendReason ||
    (campaign.metrics.fcmAccepted === 0
      ? '0 push requests were accepted by Google FCM. Inspect exclusions and per-device responses below.'
      : null);

  return (
    <div className="bg-slate-950/90 border border-slate-800 rounded-xl p-3 space-y-2.5 text-[11px]">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-800 pb-2">
        <div className="font-black text-slate-200 uppercase tracking-wider text-[10px]">
          Sanitized Production Diagnostic Report
        </div>
        <span className="font-mono text-[10px] text-slate-400">
          ID: {campaign.id}
        </span>
      </div>

      {zeroReason && (
        <div className="bg-amber-500/15 border border-amber-500/45 rounded-lg px-2.5 py-2 text-amber-200 flex items-start gap-2">
          <AlertTriangle className="w-3.5 h-3.5 text-amber-400 shrink-0 mt-0.5" />
          <span>
            <strong>Why 0 Pushes Were Accepted:</strong> {zeroReason}
          </span>
        </div>
      )}

      <div className="grid grid-cols-2 sm:grid-cols-4 gap-1.5 font-mono text-[10px]">
        <div className="bg-slate-900 rounded px-2 py-1.5">
          <div className="text-slate-500">Requested Audience</div>
          <div className="text-slate-100 font-bold">{campaign.audienceType} ({campaign.platformFilter})</div>
        </div>
        <div className="bg-slate-900 rounded px-2 py-1.5">
          <div className="text-slate-500">Known Users / Regs</div>
          <div className="text-slate-100 font-bold">
            {diag ? `${diag.totalKnownRegisteredUsers} users / ${diag.totalKnownRegistrations} regs` : 'Legacy record'}
          </div>
        </div>
        <div className="bg-slate-900 rounded px-2 py-1.5">
          <div className="text-slate-500">Eligible Users / Devices</div>
          <div className="text-slate-100 font-bold">
            {campaign.metrics.eligibleUsers} u / {campaign.metrics.eligibleDevices} d ({campaign.metrics.pushEligibleDevices} push)
          </div>
        </div>
        <div className="bg-slate-900 rounded px-2 py-1.5">
          <div className="text-slate-500">Platform Breakdown</div>
          <div className="text-slate-100 font-bold">
            {diag
              ? `Android: ${diag.platformBreakdown.android} · Web: ${diag.platformBreakdown.web}`
              : campaign.platformFilter}
          </div>
        </div>
        <div className="bg-slate-900 rounded px-2 py-1.5">
          <div className="text-slate-500">FCM Attempted</div>
          <div className="text-white font-bold">{fcmAttempted}</div>
        </div>
        <div className="bg-slate-900 rounded px-2 py-1.5">
          <div className="text-slate-500">FCM Accepted (Queued)</div>
          <div className={campaign.metrics.fcmAccepted > 0 ? 'text-emerald-300 font-bold' : 'text-amber-300 font-bold'}>
            {campaign.metrics.fcmAccepted}
          </div>
        </div>
        <div className="bg-slate-900 rounded px-2 py-1.5">
          <div className="text-slate-500">FCM Rejected / Invalid</div>
          <div className="text-rose-300 font-bold">
            {campaign.metrics.fcmRejected} / {campaign.metrics.invalidRegistrations} cleaned
          </div>
        </div>
        <div className="bg-slate-900 rounded px-2 py-1.5">
          <div className="text-slate-500">Inbox Created / Opens</div>
          <div className="text-sky-300 font-bold">
            {campaign.metrics.inboxEntriesCreated} / {campaign.metrics.openEvents} opens
          </div>
        </div>
      </div>

      {(excludedUsers.length > 0 || excludedDevices.length > 0) && (
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-[10px]">
          <div className="bg-slate-900/80 border border-slate-800 rounded-lg p-2 space-y-1">
            <div className="font-bold text-slate-300 uppercase">Excluded Users by Reason</div>
            {excludedUsers.length === 0 ? (
              <div className="text-slate-500">None</div>
            ) : (
              excludedUsers.map(([reason, count]) => (
                <div key={reason} className="flex justify-between font-mono text-slate-300">
                  <span>{formatReasonLabel(reason)}</span>
                  <span className="text-amber-300 font-bold">{count}</span>
                </div>
              ))
            )}
          </div>
          <div className="bg-slate-900/80 border border-slate-800 rounded-lg p-2 space-y-1">
            <div className="font-bold text-slate-300 uppercase">Excluded Devices by Reason</div>
            {excludedDevices.length === 0 ? (
              <div className="text-slate-500">None</div>
            ) : (
              excludedDevices.map(([reason, count]) => (
                <div key={reason} className="flex justify-between font-mono text-slate-300">
                  <span>{formatReasonLabel(reason)}</span>
                  <span className="text-amber-300 font-bold">{count}</span>
                </div>
              ))
            )}
          </div>
        </div>
      )}

      {diag?.deviceDispatches && diag.deviceDispatches.length > 0 && (
        <div className="bg-slate-900/80 border border-slate-800 rounded-lg p-2 space-y-1.5 font-mono text-[10px]">
          <div className="font-bold text-slate-300 uppercase">
            Per-Device FCM Dispatch Results (Sanitized — No Raw Tokens)
          </div>
          {diag.deviceDispatches.map((d, idx) => (
            <div key={idx} className="border-t border-slate-800/70 pt-1.5 space-y-1">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-slate-200">
                  {d.deviceLabel} [{d.platform}] ({d.tokenFingerprint})
                </span>
                <span className={d.status === 'fcm_accepted' ? 'text-emerald-300 font-bold' : 'text-rose-300 font-bold'}>
                  {d.status === 'fcm_accepted'
                    ? `FCM Accepted (HTTP ${d.httpStatus}${d.fallbackPayloadUsed ? ` via ${d.fallbackPayloadUsed} fallback` : ''})`
                    : `FCM Rejected (HTTP ${d.httpStatus} ${d.classification}${d.fcmErrorCode && d.fcmErrorCode !== d.classification ? `/${d.fcmErrorCode}` : ''}${d.errorMessage ? `: ${d.errorMessage}` : ''})`}
                </span>
              </div>
              {d.fieldViolations && d.fieldViolations.length > 0 && (
                <div className="text-rose-200/90 pl-2">
                  Fields: {d.fieldViolations.map((v) => `${v.field} (${v.description})`).join('; ')}
                </div>
              )}
              {d.status === 'fcm_rejected' && d.isolationDiagnosis && (
                <div className="text-amber-200/90 pl-2 font-sans">
                  {d.isolationDiagnosis}
                  {d.minimalTokenValid === false && (
                    <span className="text-amber-100 font-semibold">
                      {' '}
                      Action: Open VocabClash on this device and click Register This Device (or toggle Reminders off &amp; back on) to issue a fresh FCM token.
                    </span>
                  )}
                </div>
              )}
            </div>
          ))}
        </div>
      )}

      <div className="text-[10px] text-slate-500">
        Note: FCM Accepted confirms Google queued the push request — it is NOT confirmed physical device display. Confirm display on target devices and via Open Events.
      </div>
    </div>
  );
};

export const AdminNotificationSender: React.FC<AdminNotificationSenderProps> = ({
  isModal = false,
  onClose,
}) => {
  const [activeTab, setActiveTab] = useState<'compose' | 'history' | 'diagnostic'>('compose');
  const [studio, setStudio] = useState<AdminCampaignStudioData | null>(null);
  const [status, setStatus] = useState<AdminNotificationStatusResponse | null>(null);
  const [localDiag, setLocalDiag] = useState<PushCapabilityDiagnostics | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);

  // ---- Studio Composer State ----
  const [editingDraftId, setEditingDraftId] = useState<string | null>(null);
  const [campTitle, setCampTitle] = useState("Today's Daily Challenge is live");
  const [campBody, setCampBody] = useState(
    'Attempt today’s fresh vocabulary set on VocabClash to build steady exam readiness.'
  );
  const [campCategory, setCampCategory] = useState<CampaignCategoryKey>('important_updates');
  const [campDestination, setCampDestination] = useState('daily_challenge');
  const [campAudience, setCampAudience] = useState<AudienceType>('all_opted_in');
  const [campPlatform, setCampPlatform] = useState<PlatformFilter>('both');
  const [campTargetInstallationId, setCampTargetInstallationId] = useState('');
  const [campTargetUid, setCampTargetUid] = useState('');
  const [bypassForAdminTest, setBypassForAdminTest] = useState(true);

  const [audiencePreview, setAudiencePreview] = useState<AudiencePreviewResult | null>(null);
  const [previewLoading, setPreviewLoading] = useState(false);
  const [previewError, setPreviewError] = useState<string | null>(null);

  const [pendingIdempotencyKey, setPendingIdempotencyKey] = useState<string>(() =>
    generateIdempotencyKey()
  );
  const [showConfirmModal, setShowConfirmModal] = useState(false);
  const [campBusy, setCampBusy] = useState(false);
  const [draftSaving, setDraftSaving] = useState(false);
  const [studioFeedback, setStudioFeedback] = useState<{
    ok: boolean;
    warning?: boolean;
    title: string;
    detail: string;
    campaign?: NotificationCampaignItem;
  } | null>(null);
  const [expandedDiagCampaignId, setExpandedDiagCampaignId] = useState<string | null>(null);

  // ---- Global Pause Toggle State ----
  const [showResumeConfirm, setShowResumeConfirm] = useState(false);
  const [pauseBusy, setPauseBusy] = useState(false);

  // ---- Test Allowlist User Lookup State ----
  const [userSearchQuery, setUserSearchQuery] = useState('');
  const [userSearchLoading, setUserSearchLoading] = useState(false);
  const [userSearchResults, setUserSearchResults] = useState<LookupUserResult[]>([]);
  const [allowlistNote, setAllowlistNote] = useState('');
  const [allowlistBusyUid, setAllowlistBusyUid] = useState<string | null>(null);

  // ---- Phase A Diagnostic Console State ----
  const [selectedInstallationId, setSelectedInstallationId] = useState('');
  const [diagTitle, setDiagTitle] = useState('VocabClash Diagnostic Push Test');
  const [diagBody, setDiagBody] = useState(
    'Tap to verify deep-link routing and observable open-event tracking.'
  );
  const [diagDestination, setDiagDestination] = useState('daily_challenge');
  const [payloadMode, setPayloadMode] = useState<'full' | 'minimal'>('full');
  const [isRegisteringSelf, setIsRegisteringSelf] = useState(false);
  const [registerFeedback, setRegisterFeedback] = useState<{ ok: boolean; text: string } | null>(
    null
  );
  const [isSendingDiag, setIsSendingDiag] = useState(false);
  const [isValidatingDiag, setIsValidatingDiag] = useState(false);
  const [diagResult, setDiagResult] = useState<AdminTestSendResponse | null>(null);

  const loadAll = async () => {
    setLoading(true);
    setLoadError(null);
    try {
      const [diag, serverStatus, studioData] = await Promise.all([
        notificationService.getDiagnostics(),
        notificationService.fetchAdminStatus(),
        notificationService.fetchAdminCampaignStudio(),
      ]);
      setLocalDiag(diag);
      setStatus(serverStatus);
      setStudio(studioData);

      const devices = studioData.myTestDevices || serverStatus.myTestDevices || [];
      if (devices.length > 0) {
        setSelectedInstallationId((prev) =>
          devices.some((d) => d.installationId === prev) ? prev : devices[0].installationId
        );
        setCampTargetInstallationId((prev) =>
          devices.some((d) => d.installationId === prev) ? prev : devices[0].installationId
        );
      }
    } catch (err: any) {
      setLoadError(err?.message || 'Unable to load Admin Notification Studio.');
      const diag = await notificationService.getDiagnostics().catch(() => null);
      if (diag) setLocalDiag(diag);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadAll();
  }, []);

  const refreshAudiencePreview = async () => {
    if (!studio) return;
    setPreviewLoading(true);
    setPreviewError(null);
    try {
      const res = await notificationService.previewAdminAudience({
        audienceType: campAudience,
        category: campCategory,
        platformFilter: campPlatform,
        targetInstallationId:
          campAudience === 'my_test_device' ? campTargetInstallationId : undefined,
        targetUid: campAudience === 'specific_user' ? campTargetUid : undefined,
        bypassQuietAndCapsForAdminTest:
          isTestScopeAudience(campAudience) ? bypassForAdminTest : false,
      });
      if (res.success && res.preview) {
        setAudiencePreview(res.preview);
      } else {
        setPreviewError(res.error || 'Could not estimate audience.');
        setAudiencePreview(null);
      }
    } catch (err: any) {
      setPreviewError(err?.message || 'Audience preview failed.');
      setAudiencePreview(null);
    } finally {
      setPreviewLoading(false);
    }
  };

  useEffect(() => {
    if (!studio) return;
    if (campAudience === 'specific_user' && !campTargetUid.trim()) {
      setAudiencePreview(null);
      return;
    }
    const timer = setTimeout(() => {
      refreshAudiencePreview().catch(() => {});
    }, 250);
    return () => clearTimeout(timer);
  }, [
    studio,
    campAudience,
    campCategory,
    campPlatform,
    campTargetInstallationId,
    campTargetUid,
    bypassForAdminTest,
  ]);

  const isTestScopeAudience = (aud: AudienceType) =>
    aud === 'my_test_device' ||
    aud === 'all_admin_devices' ||
    aud === 'allowlisted_test_users' ||
    aud === 'specific_user';

  const selectedAudienceSpec = studio?.audiences?.find((a) => a.key === campAudience) || null;
  const effectivePlatform: PlatformFilter =
    selectedAudienceSpec?.forcedPlatformFilter || campPlatform;

  const isGlobalPaused =
    studio?.globalOutboundPaused !== undefined
      ? studio.globalOutboundPaused
      : status?.globalOutboundPaused !== false;

  const applyTemplate = (tplId: string) => {
    const tpl = studio?.templates?.find((t) => t.id === tplId);
    if (!tpl) return;
    soundManager.playTap();
    setCampTitle(tpl.title);
    setCampBody(tpl.body);
    setCampCategory(tpl.category);
    setCampDestination(tpl.destination);
    setEditingDraftId(null);
    setPendingIdempotencyKey(generateIdempotencyKey());
  };

  const handleSaveDraft = async () => {
    soundManager.playTap();
    setDraftSaving(true);
    setStudioFeedback(null);
    try {
      const res = await notificationService.saveAdminDraft({
        draftId: editingDraftId,
        title: campTitle.trim(),
        body: campBody.trim(),
        category: campCategory,
        destination: campDestination,
        audienceType: campAudience,
        platformFilter: effectivePlatform,
        targetInstallationId:
          campAudience === 'my_test_device' ? campTargetInstallationId : undefined,
        targetUid: campAudience === 'specific_user' ? campTargetUid : undefined,
      });
      if (res.success && res.draft) {
        setEditingDraftId(res.draft.id);
        setStudioFeedback({
          ok: true,
          title: 'Draft Saved',
          detail: `Saved draft "${res.draft.title}" (${res.draft.id}).`,
        });
        await loadAll();
      } else {
        setStudioFeedback({
          ok: false,
          title: 'Save Draft Failed',
          detail: res.error || 'Could not save draft.',
        });
      }
    } finally {
      setDraftSaving(false);
    }
  };

  const handleLoadDraft = (draft: NotificationCampaignItem) => {
    soundManager.playTap();
    setEditingDraftId(draft.id);
    setCampTitle(draft.title);
    setCampBody(draft.body);
    setCampCategory(draft.category as CampaignCategoryKey);
    setCampDestination(draft.destination);
    setCampAudience(draft.audienceType as AudienceType);
    setCampPlatform(draft.platformFilter || 'both');
    if (draft.targetInstallationId) setCampTargetInstallationId(draft.targetInstallationId);
    if (draft.targetUid) setCampTargetUid(draft.targetUid);
    setPendingIdempotencyKey(generateIdempotencyKey());
    setActiveTab('compose');
  };

  const handleCancelDraft = async (draftId: string) => {
    soundManager.playTap();
    const res = await notificationService.cancelAdminDraft(draftId);
    if (res.success) {
      if (editingDraftId === draftId) setEditingDraftId(null);
      await loadAll();
    }
  };

  const openConfirmSend = () => {
    soundManager.playTap();
    setStudioFeedback(null);
    if (!campTitle.trim() || !campBody.trim()) {
      setStudioFeedback({
        ok: false,
        title: 'Missing Content',
        detail: 'Enter both a notification title and message body.',
      });
      return;
    }
    setPendingIdempotencyKey(generateIdempotencyKey());
    setShowConfirmModal(true);
  };

  const executeConfirmedSend = async () => {
    soundManager.playTap();
    setCampBusy(true);
    setStudioFeedback(null);
    const shouldAutoEnableGlobal = isGlobalPaused && !isTestScopeAudience(campAudience);
    try {
      const res = await notificationService.sendAdminCampaign({
        draftId: editingDraftId,
        idempotencyKey: pendingIdempotencyKey,
        title: campTitle.trim(),
        body: campBody.trim(),
        category: campCategory,
        destination: campDestination,
        audienceType: campAudience,
        platformFilter: effectivePlatform,
        targetInstallationId:
          campAudience === 'my_test_device' ? campTargetInstallationId : undefined,
        targetUid: campAudience === 'specific_user' ? campTargetUid : undefined,
        bypassQuietAndCapsForAdminTest:
          isTestScopeAudience(campAudience) ? bypassForAdminTest : false,
        confirmed: true,
        enableGlobalBroadcasts: shouldAutoEnableGlobal,
      });

      setShowConfirmModal(false);
      if (res.success && res.campaign) {
        setEditingDraftId(null);
        setPendingIdempotencyKey(generateIdempotencyKey());
        const zeroAccepted = !res.deduplicated && res.campaign.metrics.fcmAccepted === 0;
        setStudioFeedback({
          ok: !zeroAccepted,
          warning: zeroAccepted,
          title: res.deduplicated
            ? 'Duplicate Prevented (Already Sent)'
            : zeroAccepted
            ? '0 Push Notifications Accepted by FCM'
            : res.campaign.scope === 'test'
            ? 'Test Campaign Dispatched (FCM Accepted)'
            : 'Broadcast Campaign Dispatched (FCM Accepted)',
          detail:
            res.deliveryNote ||
            `FCM accepted ${res.campaign.metrics.fcmAccepted} request(s); created ${res.campaign.metrics.inboxEntriesCreated} inbox item(s).`,
          campaign: res.campaign,
        });
        await loadAll();
      } else {
        setStudioFeedback({
          ok: false,
          title: res.code === 'GLOBAL_OUTBOUND_PAUSED' ? 'Blocked by Global Pause' : 'Dispatch Failed',
          detail: res.error || 'Could not dispatch campaign.',
        });
      }
    } finally {
      setCampBusy(false);
    }
  };

  const handleToggleGlobalPause = async (targetPaused: boolean) => {
    soundManager.playTap();
    setPauseBusy(true);
    try {
      const res = await notificationService.setGlobalOutboundPaused(targetPaused, !targetPaused);
      setShowResumeConfirm(false);
      if (res.success) {
        await loadAll();
      } else {
        setStudioFeedback({
          ok: false,
          title: 'Global Pause Update Failed',
          detail: res.error || 'Unable to update global broadcast pause state.',
        });
      }
    } finally {
      setPauseBusy(false);
    }
  };

  const handleLookupUsers = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    if (userSearchQuery.trim().length < 2) return;
    soundManager.playTap();
    setUserSearchLoading(true);
    try {
      const res = await notificationService.lookupAdminUsers(userSearchQuery.trim());
      if (res.success && Array.isArray(res.users)) {
        setUserSearchResults(res.users);
      }
    } finally {
      setUserSearchLoading(false);
    }
  };

  const handleAddAllowlist = async (user: LookupUserResult) => {
    soundManager.playTap();
    setAllowlistBusyUid(user.uid);
    try {
      const res = await notificationService.addTestAllowlistAccount({
        uid: user.uid,
        email: user.email,
        displayName: user.displayName,
        note: allowlistNote.trim() || 'Authorized test receiver',
      });
      if (res.success) {
        setAllowlistNote('');
        await loadAll();
        setUserSearchResults((prev) =>
          prev.map((u) => (u.uid === user.uid ? { ...u, isAllowlisted: true } : u))
        );
      }
    } finally {
      setAllowlistBusyUid(null);
    }
  };

  const handleRemoveAllowlist = async (uid: string) => {
    soundManager.playTap();
    setAllowlistBusyUid(uid);
    try {
      const res = await notificationService.removeTestAllowlistAccount(uid);
      if (res.success) {
        await loadAll();
        setUserSearchResults((prev) =>
          prev.map((u) => (u.uid === uid ? { ...u, isAllowlisted: false } : u))
        );
      }
    } finally {
      setAllowlistBusyUid(null);
    }
  };

  // ---- Phase A Diagnostic Console Handlers ----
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

  const dispatchDiagnosticTest = async (validateOnly: boolean) => {
    soundManager.playTap();
    setDiagResult(null);
    if (!selectedInstallationId) {
      setDiagResult({ success: false, error: 'Select one of your registered test devices first.' });
      return;
    }
    if (!diagTitle.trim() || !diagBody.trim()) {
      setDiagResult({ success: false, error: 'Enter both a title and a message body.' });
      return;
    }
    if (validateOnly) setIsValidatingDiag(true);
    else setIsSendingDiag(true);
    try {
      const res = await notificationService.sendAdminTestNotification({
        targetInstallationId: selectedInstallationId,
        title: diagTitle.trim(),
        body: diagBody.trim(),
        destination: diagDestination,
        payloadMode,
        validateOnly,
      });
      setDiagResult(res);
      await loadAll();
    } finally {
      setIsSendingDiag(false);
      setIsValidatingDiag(false);
    }
  };

  const destinations =
    studio?.destinations && studio.destinations.length > 0
      ? studio.destinations
      : status?.destinations && status.destinations.length > 0
      ? status.destinations
      : DEFAULT_DESTINATIONS;

  const selectedDestinationObj =
    destinations.find((d) => d.key === campDestination) || destinations[0];
  const selectedCategoryObj = studio?.categories?.find((c) => c.key === campCategory);

  const canSendCurrentCampaign = Boolean(
    campTitle.trim() &&
      campBody.trim() &&
      (audiencePreview ? audiencePreview.eligibleUsers > 0 || audiencePreview.pushEligibleDevices > 0 : true)
  );

  const content = (
    <div className="space-y-4">
      {/* Studio Header */}
      <div className="bg-slate-900 border border-slate-700/80 rounded-2xl p-4 sm:p-5 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <div className="w-11 h-11 rounded-2xl bg-amber-500/15 border border-amber-500/40 flex items-center justify-center text-amber-400 shrink-0">
            <Lock className="w-5 h-5" />
          </div>
          <div>
            <h2 className="text-base sm:text-lg font-black text-white flex items-center gap-2 flex-wrap">
              <span>Admin Notification Studio</span>
              <span className="text-[10px] font-black uppercase px-2 py-0.5 rounded-md bg-amber-500/15 text-amber-300 border border-amber-500/35">
                Admin Only
              </span>
            </h2>
            <p className="text-xs text-slate-300">
              Verified sender: <span className="font-mono text-amber-300">{studio?.adminEmail || status?.adminEmail || 'Administrator'}</span> · Server-enforced targeting &amp; inbox sync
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
              aria-label="Close Admin Notification Studio"
              className="w-9 h-9 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-300 flex items-center justify-center transition cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          )}
        </div>
      </div>

      {/* Global Broadcast Pause Safety Control */}
      <div
        className={`rounded-2xl p-3.5 border flex flex-wrap items-center justify-between gap-3 ${
          isGlobalPaused
            ? 'bg-amber-500/10 border-amber-500/35'
            : 'bg-emerald-500/10 border-emerald-500/35'
        }`}
      >
        <div className="flex items-start gap-2.5 flex-1 min-w-[240px]">
          <ShieldAlert
            className={`w-5 h-5 shrink-0 mt-0.5 ${
              isGlobalPaused ? 'text-amber-400' : 'text-emerald-400'
            }`}
          />
          <div className="text-xs leading-relaxed">
            <div className={`font-black ${isGlobalPaused ? 'text-amber-300' : 'text-emerald-300'}`}>
              Global Production Broadcasts: {isGlobalPaused ? 'PAUSED (Safe Default)' : 'ACTIVE'}
            </div>
            <p className="text-slate-200/90 mt-0.5">
              {isGlobalPaused
                ? 'Production broadcasts to general users are blocked server-side. Safe testing to your admin devices and explicitly allowlisted test accounts remains available.'
                : 'General production broadcasts are enabled. Every broadcast still requires final confirmation and enforces user opt-outs, quiet hours, and frequency caps.'}
            </p>
          </div>
        </div>
        <div className="shrink-0">
          {isGlobalPaused ? (
            <button
              type="button"
              disabled={pauseBusy}
              onClick={() => setShowResumeConfirm(true)}
              className="px-3 py-2 rounded-xl bg-slate-900 hover:bg-slate-800 border border-amber-500/40 text-amber-200 text-xs font-bold flex items-center gap-1.5 transition cursor-pointer"
            >
              <PlayCircle className="w-4 h-4 text-amber-400" />
              <span>Enable Broadcasts…</span>
            </button>
          ) : (
            <button
              type="button"
              disabled={pauseBusy}
              onClick={() => handleToggleGlobalPause(true)}
              className="px-3 py-2 rounded-xl bg-amber-500 hover:bg-amber-400 text-slate-950 text-xs font-black flex items-center gap-1.5 transition cursor-pointer"
            >
              <PauseCircle className="w-4 h-4" />
              <span>{pauseBusy ? 'Pausing…' : 'Pause Broadcasts Now'}</span>
            </button>
          )}
        </div>
      </div>

      {/* Confirm Unpause Dialog */}
      {showResumeConfirm && (
        <div className="bg-rose-950/80 border border-rose-500/50 rounded-2xl p-4 space-y-3">
          <div className="text-xs font-black text-rose-200">
            Confirm: Enable General Production Broadcasts?
          </div>
          <p className="text-[11px] text-rose-100/90 leading-relaxed">
            Only enable this when you have finished multi-device &amp; allowlist testing and are ready to send broadcasts to opted-in VocabClash learners. You can pause again at any time.
          </p>
          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={pauseBusy}
              onClick={() => handleToggleGlobalPause(false)}
              className="px-3.5 py-2 rounded-xl bg-rose-600 hover:bg-rose-500 text-white text-xs font-bold cursor-pointer"
            >
              {pauseBusy ? 'Updating…' : 'Yes, Enable Broadcasts'}
            </button>
            <button
              type="button"
              onClick={() => setShowResumeConfirm(false)}
              className="px-3.5 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs font-bold cursor-pointer"
            >
              Keep Paused
            </button>
          </div>
        </div>
      )}

      {loadError && (
        <div className="bg-rose-500/10 border border-rose-500/35 rounded-2xl p-3.5 text-xs text-rose-200 flex items-start gap-2.5">
          <AlertCircle className="w-4 h-4 text-rose-400 shrink-0 mt-0.5" />
          <span>{loadError}</span>
        </div>
      )}

      {/* Live Production Registry Diagnostic Summary */}
      {studio?.registrySummary && (
        <div className="bg-slate-900/90 border border-slate-800 rounded-2xl p-3.5 space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="text-[11px] font-black text-slate-200 uppercase tracking-wider flex items-center gap-1.5">
              <Activity className="w-3.5 h-3.5 text-sky-400" />
              <span>Live Firestore Device Registry (Sanitized Production Counts)</span>
            </div>
            <span className="text-[10px] font-mono text-slate-400">
              Allowlisted Test Accounts: <strong className="text-emerald-300">{studio.registrySummary.allowlistedTestAccounts}</strong>
              {studio.registrySummary.legacyPushTokensCount !== null
                ? ` · Legacy push_tokens (read-only, unused): ${studio.registrySummary.legacyPushTokensCount}`
                : ''}
            </span>
          </div>
          <div className="grid grid-cols-2 sm:grid-cols-5 gap-2 font-mono text-[10px]">
            <div className="bg-slate-950/80 border border-slate-800 rounded-xl px-2.5 py-2">
              <div className="text-slate-400">Active Reg Users</div>
              <div className="text-sm font-black text-white">
                {studio.registrySummary.totalKnownRegisteredUsers}
              </div>
            </div>
            <div className="bg-slate-950/80 border border-slate-800 rounded-xl px-2.5 py-2">
              <div className="text-slate-400">Active Devices</div>
              <div className="text-sm font-black text-emerald-400">
                {studio.registrySummary.activeRegistrations.total}
              </div>
            </div>
            <div className="bg-slate-950/80 border border-slate-800 rounded-xl px-2.5 py-2">
              <div className="text-slate-400">Android / Web</div>
              <div className="text-sm font-black text-sky-300">
                {studio.registrySummary.activeRegistrations.android} / {studio.registrySummary.activeRegistrations.web}
              </div>
            </div>
            <div className="bg-slate-950/80 border border-slate-800 rounded-xl px-2.5 py-2">
              <div className="text-slate-400">Inactive Regs</div>
              <div className="text-sm font-black text-amber-300">
                {studio.registrySummary.inactiveRegistrations.total}
              </div>
            </div>
            <div className="bg-slate-950/80 border border-slate-800 rounded-xl px-2.5 py-2">
              <div className="text-slate-400">Disabled / Invalid</div>
              <div className="text-xs font-bold text-slate-200 mt-0.5">
                {studio.registrySummary.inactiveRegistrations.userDisabled} paused · {studio.registrySummary.inactiveRegistrations.invalidated} invalid
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Navigation Tabs */}
      <div className="grid grid-cols-3 gap-2">
        <button
          type="button"
          onClick={() => {
            soundManager.playTap();
            setActiveTab('compose');
          }}
          className={`py-2.5 px-3 rounded-xl text-xs font-bold border flex items-center justify-center gap-1.5 transition cursor-pointer ${
            activeTab === 'compose'
              ? 'bg-amber-500/15 text-amber-300 border-amber-500/45'
              : 'bg-slate-900 text-slate-400 border-slate-800 hover:text-slate-200'
          }`}
        >
          <Send className="w-3.5 h-3.5" />
          <span>Compose &amp; Send</span>
        </button>
        <button
          type="button"
          onClick={() => {
            soundManager.playTap();
            setActiveTab('history');
          }}
          className={`py-2.5 px-3 rounded-xl text-xs font-bold border flex items-center justify-center gap-1.5 transition cursor-pointer ${
            activeTab === 'history'
              ? 'bg-amber-500/15 text-amber-300 border-amber-500/45'
              : 'bg-slate-900 text-slate-400 border-slate-800 hover:text-slate-200'
          }`}
        >
          <FileText className="w-3.5 h-3.5" />
          <span>
            History &amp; Allowlist ({(studio?.campaigns?.length || 0) + (studio?.drafts?.length || 0)})
          </span>
        </button>
        <button
          type="button"
          onClick={() => {
            soundManager.playTap();
            setActiveTab('diagnostic');
          }}
          className={`py-2.5 px-3 rounded-xl text-xs font-bold border flex items-center justify-center gap-1.5 transition cursor-pointer ${
            activeTab === 'diagnostic'
              ? 'bg-amber-500/15 text-amber-300 border-amber-500/45'
              : 'bg-slate-900 text-slate-400 border-slate-800 hover:text-slate-200'
          }`}
        >
          <Wrench className="w-3.5 h-3.5" />
          <span>Diagnostic Console</span>
        </button>
      </div>

      {/* ============================================================
          TAB 1: COMPOSE & SEND (ADMIN NOTIFICATION STUDIO)
      ============================================================ */}
      {activeTab === 'compose' && (
        <div className="space-y-4">
          {/* 7 Reusable VocabClash Templates */}
          {studio?.templates && studio.templates.length > 0 && (
            <div className="bg-slate-900/90 border border-slate-800 rounded-2xl p-4 space-y-2.5">
              <div className="flex items-center gap-2 text-xs font-black text-white uppercase tracking-wider">
                <Sparkles className="w-4 h-4 text-amber-400" />
                <span>Reusable VocabClash Templates</span>
              </div>
              <div className="flex flex-wrap gap-1.5">
                {studio.templates.map((tpl) => (
                  <button
                    key={tpl.id}
                    type="button"
                    onClick={() => applyTemplate(tpl.id)}
                    className="px-2.5 py-1.5 rounded-xl bg-slate-950 hover:bg-amber-500/15 border border-slate-700 hover:border-amber-500/45 text-[11px] font-semibold text-slate-200 hover:text-amber-200 transition cursor-pointer"
                  >
                    {tpl.name}
                  </button>
                ))}
              </div>
            </div>
          )}

          <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
            {/* Left: Composer & Targeting */}
            <div className="lg:col-span-7 bg-slate-900/90 border border-slate-800 rounded-2xl p-4 space-y-3.5">
              <div className="flex items-center justify-between">
                <h3 className="text-xs font-black text-white uppercase tracking-wider">
                  {editingDraftId ? `Editing Draft (${editingDraftId.slice(0, 14)}…)` : 'Campaign Composer'}
                </h3>
                {editingDraftId && (
                  <button
                    type="button"
                    onClick={() => setEditingDraftId(null)}
                    className="text-[11px] text-slate-400 hover:text-amber-300 cursor-pointer"
                  >
                    New Campaign
                  </button>
                )}
              </div>

              <div>
                <div className="flex items-center justify-between mb-1">
                  <label className="text-[11px] font-bold text-slate-300">Notification Title</label>
                  <span className="text-[10px] font-mono text-slate-500">{campTitle.length}/100</span>
                </div>
                <input
                  type="text"
                  maxLength={100}
                  value={campTitle}
                  onChange={(e) => setCampTitle(e.target.value)}
                  className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-700 text-xs text-white focus:outline-none focus:border-amber-400"
                  placeholder="Enter clear, factual notification title…"
                />
              </div>

              <div>
                <div className="flex items-center justify-between mb-1">
                  <label className="text-[11px] font-bold text-slate-300">Message Body</label>
                  <span className="text-[10px] font-mono text-slate-500">{campBody.length}/300</span>
                </div>
                <textarea
                  rows={3}
                  maxLength={300}
                  value={campBody}
                  onChange={(e) => setCampBody(e.target.value)}
                  className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-700 text-xs text-white focus:outline-none focus:border-amber-400"
                  placeholder="Enter helpful, honest study message (no fabricated urgency)…"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-[11px] font-bold text-slate-300 mb-1">
                    Category (Preference-Matched)
                  </label>
                  <select
                    value={campCategory}
                    onChange={(e) => setCampCategory(e.target.value as CampaignCategoryKey)}
                    className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-700 text-xs text-white focus:outline-none focus:border-amber-400"
                  >
                    {(studio?.categories || []).map((c) => (
                      <option key={c.key} value={c.key}>
                        {c.label} {c.isEssential ? '(Essential)' : ''}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block text-[11px] font-bold text-slate-300 mb-1">
                    Destination Screen
                  </label>
                  <select
                    value={campDestination}
                    onChange={(e) => setCampDestination(e.target.value)}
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

              {/* Target Quick-Switch */}
              <div className="pt-1 border-t border-slate-800 space-y-2">
                <div className="flex items-center justify-between">
                  <label className="text-[11px] font-bold text-slate-300">
                    Quick Target Scope
                  </label>
                  <span className="text-[10px] font-mono text-slate-400">
                    {isTestScopeAudience(campAudience) ? 'Test Only' : 'Global Broadcast'}
                  </span>
                </div>
                <div className="grid grid-cols-3 gap-1.5">
                  <button
                    type="button"
                    onClick={() => {
                      soundManager.playTap();
                      setCampAudience('all_opted_in');
                    }}
                    className={`py-2 px-2 rounded-xl text-[11px] font-bold border transition cursor-pointer ${
                      campAudience === 'all_opted_in'
                        ? 'bg-emerald-500/15 text-emerald-200 border-emerald-500/50'
                        : 'bg-slate-950 text-slate-300 border-slate-800 hover:border-slate-600'
                    }`}
                  >
                    Everyone Globally
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      soundManager.playTap();
                      setCampAudience('all_admin_devices');
                    }}
                    className={`py-2 px-2 rounded-xl text-[11px] font-bold border transition cursor-pointer ${
                      campAudience === 'all_admin_devices' || campAudience === 'my_test_device'
                        ? 'bg-sky-500/15 text-sky-200 border-sky-500/50'
                        : 'bg-slate-950 text-slate-300 border-slate-800 hover:border-slate-600'
                    }`}
                  >
                    Admin Devices Only
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      soundManager.playTap();
                      setCampAudience('allowlisted_test_users');
                    }}
                    className={`py-2 px-2 rounded-xl text-[11px] font-bold border transition cursor-pointer ${
                      campAudience === 'allowlisted_test_users' || campAudience === 'specific_user'
                        ? 'bg-amber-500/15 text-amber-200 border-amber-500/50'
                        : 'bg-slate-950 text-slate-300 border-slate-800 hover:border-slate-600'
                    }`}
                  >
                    Allowlisted Testers
                  </button>
                </div>
              </div>

              {/* Audience & Platform Selection */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1 border-t border-slate-800">
                <div>
                  <label className="block text-[11px] font-bold text-slate-300 mb-1">
                    Target Audience (Server-Resolved)
                  </label>
                  <select
                    value={campAudience}
                    onChange={(e) => {
                      const next = e.target.value as AudienceType;
                      setCampAudience(next);
                      const spec = studio?.audiences?.find((a) => a.key === next);
                      if (spec?.forcedPlatformFilter) {
                        setCampPlatform(spec.forcedPlatformFilter);
                      }
                    }}
                    className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-700 text-xs text-white focus:outline-none focus:border-amber-400"
                  >
                    <optgroup label="Safe Test Scopes (Work While Paused)">
                      {(studio?.audiences || [])
                        .filter((a) => a.scope === 'test')
                        .map((a) => (
                          <option key={a.key} value={a.key}>
                            {a.label}
                          </option>
                        ))}
                    </optgroup>
                    <optgroup label="Production Broadcasts (Require Active Broadcasts)">
                      {(studio?.audiences || [])
                        .filter((a) => a.scope === 'broadcast')
                        .map((a) => (
                          <option key={a.key} value={a.key}>
                            {a.label}
                          </option>
                        ))}
                    </optgroup>
                  </select>
                </div>

                <div>
                  <label className="block text-[11px] font-bold text-slate-300 mb-1">
                    Platform Filter
                  </label>
                  <select
                    value={effectivePlatform}
                    disabled={Boolean(selectedAudienceSpec?.forcedPlatformFilter)}
                    onChange={(e) => setCampPlatform(e.target.value as PlatformFilter)}
                    className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-700 text-xs text-white focus:outline-none focus:border-amber-400 disabled:opacity-60"
                  >
                    <option value="both">Both (Android App + Website)</option>
                    <option value="android">Android App Only</option>
                    <option value="web">Website / PWA Only</option>
                  </select>
                </div>
              </div>

              {selectedAudienceSpec && (
                <p className="text-[11px] text-slate-400">{selectedAudienceSpec.description}</p>
              )}

              {(campAudience === 'all_admin_devices' || campAudience === 'my_test_device') && (
                <div className="bg-sky-500/10 border border-sky-500/35 rounded-xl px-3 py-2 text-[11px] text-sky-100 leading-relaxed space-y-1">
                  <div>
                    <strong className="text-sky-300">Admin-only scope active:</strong> This only sends to active devices signed into your admin account (
                    <span className="font-mono font-bold">{studio?.myTestDevices?.length ?? 0}</span> registered admin device(s) right now) — other users&apos; devices are excluded.
                  </div>
                  <div className="text-sky-200/90">
                    To reach other registered devices: switch Target Audience to{' '}
                    <button
                      type="button"
                      onClick={() => setCampAudience('allowlisted_test_users')}
                      className="underline font-bold text-amber-300 hover:text-amber-200 cursor-pointer"
                    >
                      All Allowlisted Test Accounts
                    </button>{' '}
                    (works while paused), or click <strong className="text-white">Enable Broadcasts…</strong> above and select{' '}
                    <button
                      type="button"
                      onClick={() => setCampAudience('all_opted_in')}
                      className="underline font-bold text-emerald-300 hover:text-emerald-200 cursor-pointer"
                    >
                      All Eligible Opted-In Users
                    </button>
                    .
                  </div>
                </div>
              )}

              {/* Conditional Specific Device Selector */}
              {campAudience === 'my_test_device' && (
                <div>
                  <label className="block text-[11px] font-bold text-slate-300 mb-1">
                    Select Admin Device
                  </label>
                  <select
                    value={campTargetInstallationId}
                    onChange={(e) => setCampTargetInstallationId(e.target.value)}
                    className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-700 text-xs text-white"
                  >
                    {(studio?.myTestDevices || []).length === 0 ? (
                      <option value="">No registered admin devices found</option>
                    ) : (
                      (studio?.myTestDevices || []).map((d) => (
                        <option key={d.installationId} value={d.installationId}>
                          {d.deviceLabel} [{d.platform}] ({d.tokenFingerprint})
                        </option>
                      ))
                    )}
                  </select>
                </div>
              )}

              {/* Conditional Specific User Selector */}
              {campAudience === 'specific_user' && (
                <div className="space-y-2 bg-slate-950/70 border border-slate-800 rounded-xl p-3">
                  <label className="block text-[11px] font-bold text-slate-300">
                    Target User UID (Select from Test Allowlist or Paste UID)
                  </label>
                  {studio?.allowlist && studio.allowlist.length > 0 && (
                    <div className="flex flex-wrap gap-1.5">
                      {studio.allowlist.map((acc) => (
                        <button
                          key={acc.uid}
                          type="button"
                          onClick={() => setCampTargetUid(acc.uid)}
                          className={`px-2.5 py-1 rounded-lg text-[11px] font-semibold border transition cursor-pointer ${
                            campTargetUid === acc.uid
                              ? 'bg-emerald-500/15 border-emerald-500/45 text-emerald-200'
                              : 'bg-slate-900 border-slate-700 text-slate-300 hover:border-slate-500'
                          }`}
                        >
                          {acc.displayName} ({acc.activeDeviceCount ?? 0} dev)
                        </button>
                      ))}
                    </div>
                  )}
                  <input
                    type="text"
                    value={campTargetUid}
                    onChange={(e) => setCampTargetUid(e.target.value)}
                    placeholder="Enter target Firebase UID (manage allowlist in History & Allowlist tab)…"
                    className="w-full px-3 py-2 rounded-xl bg-slate-900 border border-slate-700 text-xs text-white font-mono focus:outline-none focus:border-amber-400"
                  />
                </div>
              )}

              {/* Test-Only Quiet Hours / Frequency Override */}
              {isTestScopeAudience(campAudience) && (
                <label className="flex items-start gap-2 text-[11px] text-slate-300 cursor-pointer pt-1">
                  <input
                    type="checkbox"
                    checked={bypassForAdminTest}
                    onChange={(e) => setBypassForAdminTest(e.target.checked)}
                    className="mt-0.5 accent-amber-500"
                  />
                  <span>
                    Bypass quiet hours &amp; frequency cap for this audited test send (never applies to general production broadcasts; user category opt-outs are always respected).
                  </span>
                </label>
              )}

              {isGlobalPaused && !isTestScopeAudience(campAudience) && (
                <div className="bg-amber-500/15 border border-amber-500/45 rounded-xl px-3 py-2.5 text-[11px] text-amber-100 flex flex-wrap items-center justify-between gap-2">
                  <span>
                    <strong>1-Send Global Activation:</strong> Global broadcasts are paused right now. Clicking{' '}
                    <strong className="text-white">Review &amp; Send Broadcast</strong> below will automatically enable broadcasts and deliver to{' '}
                    <span className="font-mono">{selectedAudienceSpec?.label || campAudience}</span> in one step.
                  </span>
                </div>
              )}

              {!isTestScopeAudience(campAudience) &&
                audiencePreview &&
                audiencePreview.suppressedQuietOrCap > 0 && (
                  <div className="bg-amber-500/15 border border-amber-500/45 rounded-xl px-3 py-2.5 text-[11px] text-amber-100 flex flex-wrap items-center justify-between gap-2">
                    <span>
                      <strong>{audiencePreview.suppressedQuietOrCap} user(s) held by Quiet Hours / Frequency Cap:</strong>{' '}
                      Category <span className="font-mono">{campCategory}</span> pauses pushes between 10 PM–7 AM or after 1 push/day.
                    </span>
                    <button
                      type="button"
                      onClick={() => {
                        soundManager.playTap();
                        setCampCategory('important_updates');
                      }}
                      className="px-2.5 py-1 rounded-lg bg-amber-500 hover:bg-amber-400 text-slate-950 font-black text-[11px] cursor-pointer shrink-0"
                    >
                      Switch to Important Updates (Send Push Now)
                    </button>
                  </div>
                )}

              {/* Composer Actions */}
              <div className="flex flex-wrap items-center gap-2 pt-2">
                <button
                  type="button"
                  disabled={draftSaving || !campTitle.trim() || !campBody.trim()}
                  onClick={handleSaveDraft}
                  className="px-4 py-2.5 rounded-xl bg-slate-800 hover:bg-slate-700 disabled:opacity-50 border border-slate-700 text-slate-100 font-bold text-xs flex items-center gap-1.5 transition cursor-pointer"
                >
                  <Bookmark className="w-3.5 h-3.5 text-sky-400" />
                  <span>{draftSaving ? 'Saving…' : editingDraftId ? 'Update Draft' : 'Save Draft'}</span>
                </button>

                <button
                  type="button"
                  disabled={campBusy || !canSendCurrentCampaign}
                  onClick={openConfirmSend}
                  className="flex-1 py-2.5 px-4 rounded-xl bg-amber-500 hover:bg-amber-400 disabled:opacity-50 text-slate-950 font-black text-xs flex items-center justify-center gap-2 transition cursor-pointer"
                >
                  <Send className="w-4 h-4" />
                  <span>
                    {audiencePreview?.scope === 'test' || isTestScopeAudience(campAudience)
                      ? 'Review & Send Test'
                      : isGlobalPaused
                      ? 'Review & Send Globally (Enable + Send)'
                      : 'Review & Send Broadcast'}
                  </span>
                </button>
              </div>
            </div>

            {/* Right: Live Preview + Server Audience Estimate */}
            <div className="lg:col-span-5 space-y-4">
              {/* Live Notification Preview */}
              <div className="bg-slate-900/90 border border-slate-800 rounded-2xl p-4 space-y-3">
                <div className="flex items-center gap-2 text-xs font-black text-white uppercase tracking-wider">
                  <Eye className="w-4 h-4 text-sky-400" />
                  <span>Live Notification Preview</span>
                </div>

                {/* System Push Preview */}
                <div className="bg-slate-950 border border-slate-700/80 rounded-2xl p-3 space-y-1.5">
                  <div className="flex items-center justify-between text-[10px] text-slate-400">
                    <span className="font-bold text-amber-300">VocabClash • {selectedCategoryObj?.label || campCategory}</span>
                    <span>now</span>
                  </div>
                  <div className="text-xs font-bold text-white leading-snug">
                    {campTitle || 'Notification Title'}
                  </div>
                  <div className="text-[11px] text-slate-300 leading-relaxed">
                    {campBody || 'Notification message preview will appear here.'}
                  </div>
                  <div className="pt-1 text-[10px] font-semibold text-amber-400">
                    Tap opens: {selectedDestinationObj?.label} ({selectedDestinationObj?.path})
                  </div>
                </div>
              </div>

              {/* Live Server Audience Estimate */}
              <div className="bg-slate-900/90 border border-slate-800 rounded-2xl p-4 space-y-3">
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-2 text-xs font-black text-white uppercase tracking-wider">
                    <Users className="w-4 h-4 text-emerald-400" />
                    <span>Live Audience Estimate</span>
                  </div>
                  <button
                    type="button"
                    disabled={previewLoading}
                    onClick={() => refreshAudiencePreview()}
                    className="text-[10px] text-slate-400 hover:text-amber-300 flex items-center gap-1 cursor-pointer"
                  >
                    <RefreshCw className={`w-3 h-3 ${previewLoading ? 'animate-spin' : ''}`} />
                    <span>Recalculate</span>
                  </button>
                </div>

                {previewError && (
                  <p className="text-[11px] text-rose-300 bg-rose-500/10 border border-rose-500/30 rounded-xl px-2.5 py-2">
                    {previewError}
                  </p>
                )}

                {audiencePreview ? (
                  <div className="space-y-2.5">
                    <div className="grid grid-cols-2 gap-2">
                      <div className="bg-slate-950/80 border border-slate-800 rounded-xl p-2.5">
                        <div className="text-[10px] text-slate-400">Eligible Users (Inbox)</div>
                        <div className="text-lg font-black text-white font-mono">
                          {audiencePreview.eligibleUsers}
                        </div>
                      </div>
                      <div className="bg-slate-950/80 border border-slate-800 rounded-xl p-2.5">
                        <div className="text-[10px] text-slate-400">Push-Eligible Devices</div>
                        <div className="text-lg font-black text-emerald-400 font-mono">
                          {audiencePreview.pushEligibleDevices}
                        </div>
                      </div>
                    </div>

                    <div className="text-[11px] font-mono text-slate-300 bg-slate-950/60 border border-slate-800 rounded-xl px-3 py-2 space-y-1">
                      <div>
                        Total Matching Devices: {audiencePreview.eligibleDevices} (Android:{' '}
                        {audiencePreview.platformBreakdown.android} · Web:{' '}
                        {audiencePreview.platformBreakdown.web})
                      </div>
                      {typeof audiencePreview.totalKnownRegisteredUsers === 'number' && (
                        <div>
                          Registry Totals: {audiencePreview.totalKnownRegisteredUsers} active user(s) ·{' '}
                          {audiencePreview.totalKnownRegistrations ?? 0} total registration(s)
                        </div>
                      )}
                      <div>Suppressed (Opt-Out): {audiencePreview.suppressedOptOut}</div>
                      <div>Suppressed (Quiet Hours / Cap): {audiencePreview.suppressedQuietOrCap}</div>
                      <div>
                        Scope:{' '}
                        <span className="text-amber-300 uppercase font-bold">
                          {audiencePreview.scope}
                        </span>
                        {audiencePreview.diagnosticMode ? ' (diagnostic test mode)' : ''}
                      </div>
                    </div>

                    {audiencePreview.zeroSendReason && (
                      <div className="text-[11px] text-rose-200 bg-rose-500/15 border border-rose-500/40 rounded-xl px-3 py-2 leading-relaxed flex items-start gap-2">
                        <AlertTriangle className="w-4 h-4 text-rose-400 shrink-0 mt-0.5" />
                        <span>{audiencePreview.zeroSendReason}</span>
                      </div>
                    )}

                    {(Object.keys(audiencePreview.excludedUsersByReason || {}).length > 0 ||
                      Object.keys(audiencePreview.excludedDevicesByReason || {}).length > 0) && (
                      <div className="bg-slate-950/70 border border-slate-800 rounded-xl px-3 py-2 space-y-1 text-[10px] font-mono text-slate-300">
                        <div className="font-bold text-slate-400 uppercase">Exclusion Breakdown</div>
                        {Object.entries(audiencePreview.excludedUsersByReason || {}).map(([k, v]) => (
                          <div key={`u-${k}`} className="flex justify-between">
                            <span>User: {formatReasonLabel(k)}</span>
                            <span className="text-amber-300 font-bold">{v}</span>
                          </div>
                        ))}
                        {Object.entries(audiencePreview.excludedDevicesByReason || {}).map(([k, v]) => (
                          <div key={`d-${k}`} className="flex justify-between">
                            <span>Device: {formatReasonLabel(k)}</span>
                            <span className="text-amber-300 font-bold">{v}</span>
                          </div>
                        ))}
                      </div>
                    )}

                    {audiencePreview.blockedReason && !audiencePreview.zeroSendReason && (
                      <div className="text-[11px] text-amber-200 bg-amber-500/10 border border-amber-500/35 rounded-xl px-3 py-2 leading-relaxed">
                        {audiencePreview.blockedReason}
                      </div>
                    )}
                  </div>
                ) : (
                  <p className="text-[11px] text-slate-400">
                    {previewLoading
                      ? 'Resolving real user profiles, preferences & registered devices…'
                      : 'Select an audience (or enter a specific user UID) to compute live eligible counts.'}
                  </p>
                )}
              </div>
            </div>
          </div>

          {/* Dispatch Outcome Banner + Full Production Diagnostic Panel */}
          {studioFeedback && (
            <div
              className={`rounded-2xl p-4 border space-y-3 text-xs ${
                studioFeedback.warning
                  ? 'bg-amber-500/15 border-amber-500/45 text-amber-100'
                  : studioFeedback.ok
                  ? 'bg-emerald-500/10 border-emerald-500/35 text-emerald-100'
                  : 'bg-rose-500/10 border-rose-500/35 text-rose-100'
              }`}
            >
              <div className="flex items-center gap-2 font-black">
                {studioFeedback.warning ? (
                  <AlertTriangle className="w-4 h-4 text-amber-400 shrink-0" />
                ) : studioFeedback.ok ? (
                  <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
                ) : (
                  <AlertCircle className="w-4 h-4 text-rose-400 shrink-0" />
                )}
                <span>{studioFeedback.title}</span>
              </div>
              <p className="text-[11px] leading-relaxed">{studioFeedback.detail}</p>
              {studioFeedback.campaign && (
                <CampaignDiagnosticDetails campaign={studioFeedback.campaign} />
              )}
            </div>
          )}
        </div>
      )}

      {/* ============================================================
          TAB 2: CAMPAIGN HISTORY, DRAFTS & TEST ACCOUNT ALLOWLIST
      ============================================================ */}
      {activeTab === 'history' && (
        <div className="space-y-4">
          {/* Test Account Allowlist */}
          <div className="bg-slate-900/90 border border-slate-800 rounded-2xl p-4 space-y-3">
            <div>
              <h3 className="text-xs font-black text-white uppercase tracking-wider">
                Authorized Test Account Allowlist (Cross-Account Safe Testing)
              </h3>
              <p className="text-[11px] text-slate-400 mt-0.5">
                Allowlisted normal accounts can receive audited test notifications while Global Production Broadcasts stay PAUSED. They NEVER gain sending privileges.
              </p>
            </div>

            <form onSubmit={handleLookupUsers} className="flex flex-wrap gap-2">
              <div className="flex-1 min-w-[200px] relative">
                <Search className="w-3.5 h-3.5 text-slate-500 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={userSearchQuery}
                  onChange={(e) => setUserSearchQuery(e.target.value)}
                  placeholder="Search user by email, name, or Firebase UID…"
                  className="w-full pl-8 pr-3 py-2 rounded-xl bg-slate-950 border border-slate-700 text-xs text-white focus:outline-none focus:border-amber-400"
                />
              </div>
              <input
                type="text"
                value={allowlistNote}
                onChange={(e) => setAllowlistNote(e.target.value)}
                placeholder="Optional note (e.g. Test Phone)"
                className="w-44 px-3 py-2 rounded-xl bg-slate-950 border border-slate-700 text-xs text-white"
              />
              <button
                type="submit"
                disabled={userSearchLoading || userSearchQuery.trim().length < 2}
                className="px-3.5 py-2 rounded-xl bg-amber-500 hover:bg-amber-400 disabled:opacity-50 text-slate-950 font-black text-xs cursor-pointer"
              >
                {userSearchLoading ? 'Searching…' : 'Find User'}
              </button>
            </form>

            {userSearchResults.length > 0 && (
              <div className="space-y-1.5">
                {userSearchResults.map((u) => (
                  <div
                    key={u.uid}
                    className="flex flex-wrap items-center justify-between gap-2 bg-slate-950/80 border border-slate-800 rounded-xl px-3 py-2 text-xs"
                  >
                    <div className="min-w-0">
                      <div className="font-bold text-slate-100 truncate">
                        {u.displayName}{' '}
                        {u.email && <span className="font-normal text-slate-400">({u.email})</span>}
                      </div>
                      <div className="text-[10px] font-mono text-slate-400">
                        UID: {u.uid} · Active Devices: {u.activeDeviceCount} (And: {u.androidDeviceCount}, Web: {u.webDeviceCount})
                        {u.targetExam ? ` · Exam: ${u.targetExam.slice(0, 32)}` : ''}
                      </div>
                    </div>
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => {
                          setCampAudience('specific_user');
                          setCampTargetUid(u.uid);
                          setActiveTab('compose');
                        }}
                        className="px-2.5 py-1 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 text-[10px] font-bold cursor-pointer"
                      >
                        Target
                      </button>
                      {!u.isAllowlisted ? (
                        <button
                          type="button"
                          disabled={allowlistBusyUid === u.uid}
                          onClick={() => handleAddAllowlist(u)}
                          className="px-2.5 py-1 rounded-lg bg-emerald-500/15 hover:bg-emerald-500/25 border border-emerald-500/35 text-emerald-300 text-[10px] font-bold flex items-center gap-1 cursor-pointer"
                        >
                          <UserPlus className="w-3 h-3" />
                          <span>Allowlist</span>
                        </button>
                      ) : (
                        <span className="text-[10px] font-bold px-2 py-0.5 rounded bg-emerald-500/15 text-emerald-300 border border-emerald-500/30">
                          Allowlisted
                        </span>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            )}

            {/* Current Allowlist */}
            <div className="space-y-1.5 pt-2 border-t border-slate-800">
              <div className="text-[11px] font-bold text-slate-300">
                Current Allowlisted Test Receivers ({studio?.allowlist?.length || 0})
              </div>
              {!studio?.allowlist || studio.allowlist.length === 0 ? (
                <p className="text-[11px] text-slate-500">
                  No external test accounts allowlisted yet. Search by email or UID above to add a second test account safely.
                </p>
              ) : (
                studio.allowlist.map((acc) => (
                  <div
                    key={acc.uid}
                    className="flex flex-wrap items-center justify-between gap-2 bg-slate-950/70 border border-slate-800 rounded-xl px-3 py-2 text-xs"
                  >
                    <div className="min-w-0">
                      <div className="font-bold text-slate-100">
                        {acc.displayName}{' '}
                        {acc.email && <span className="font-normal text-slate-400">({acc.email})</span>}
                      </div>
                      <div className="text-[10px] font-mono text-slate-400">
                        UID: {acc.uid} · Devices: {acc.activeDeviceCount ?? 0} (And: {acc.androidDeviceCount ?? 0}, Web: {acc.webDeviceCount ?? 0})
                        {acc.note ? ` · ${acc.note}` : ''}
                      </div>
                    </div>
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => {
                          setCampAudience('specific_user');
                          setCampTargetUid(acc.uid);
                          setActiveTab('compose');
                        }}
                        className="px-2.5 py-1 rounded-lg bg-amber-500/15 hover:bg-amber-500/25 border border-amber-500/35 text-amber-200 text-[10px] font-bold cursor-pointer"
                      >
                        Send Test
                      </button>
                      <button
                        type="button"
                        disabled={allowlistBusyUid === acc.uid}
                        onClick={() => handleRemoveAllowlist(acc.uid)}
                        className="p-1.5 rounded-lg bg-rose-500/10 hover:bg-rose-500/20 border border-rose-500/30 text-rose-300 cursor-pointer"
                        title="Remove from allowlist"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                ))
              )}
            </div>
          </div>

          {/* Saved Drafts */}
          <div className="bg-slate-900/90 border border-slate-800 rounded-2xl p-4 space-y-2.5">
            <h3 className="text-xs font-black text-white uppercase tracking-wider">
              Saved Drafts ({studio?.drafts?.length || 0})
            </h3>
            {!studio?.drafts || studio.drafts.length === 0 ? (
              <p className="text-[11px] text-slate-500">No saved drafts.</p>
            ) : (
              <div className="space-y-2">
                {studio.drafts.map((d) => (
                  <div
                    key={d.id}
                    className="flex flex-wrap items-center justify-between gap-2 bg-slate-950/70 border border-slate-800 rounded-xl p-3 text-xs"
                  >
                    <div className="min-w-0 flex-1">
                      <div className="font-bold text-white truncate">{d.title}</div>
                      <div className="text-[11px] text-slate-400 truncate">{d.body}</div>
                      <div className="text-[10px] font-mono text-slate-500 mt-1">
                        {d.category} · {d.audienceType} · {d.platformFilter} · updated {formatTs(d.updatedAt)}
                      </div>
                    </div>
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => handleLoadDraft(d)}
                        className="px-2.5 py-1.5 rounded-lg bg-amber-500/15 border border-amber-500/35 text-amber-200 text-[11px] font-bold cursor-pointer"
                      >
                        Load
                      </button>
                      <button
                        type="button"
                        onClick={() => handleCancelDraft(d.id)}
                        className="px-2.5 py-1.5 rounded-lg bg-slate-800 hover:bg-rose-500/20 text-slate-300 hover:text-rose-300 text-[11px] font-bold cursor-pointer"
                      >
                        Cancel
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Campaign History */}
          <div className="bg-slate-900/90 border border-slate-800 rounded-2xl p-4 space-y-2.5">
            <h3 className="text-xs font-black text-white uppercase tracking-wider">
              Campaign Delivery History ({studio?.campaigns?.length || 0})
            </h3>
            <p className="text-[11px] text-slate-400">
              FCM Accepted means Google FCM accepted the push request — physical device rendering is verified via real-device receipt and Open Events.
            </p>
            {!studio?.campaigns || studio.campaigns.length === 0 ? (
              <p className="text-[11px] text-slate-500">No campaigns dispatched yet.</p>
            ) : (
              <div className="space-y-2 max-h-[34rem] overflow-y-auto pr-1">
                {studio.campaigns.map((c) => {
                  const isExpanded = expandedDiagCampaignId === c.id;
                  const zeroPushes = c.status === 'completed' && c.metrics.fcmAccepted === 0;
                  return (
                    <div
                      key={c.id}
                      className={`bg-slate-950/75 border rounded-xl p-3 space-y-2 text-xs ${
                        zeroPushes ? 'border-amber-500/40' : 'border-slate-800'
                      }`}
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="font-bold text-slate-100">{c.title}</div>
                        <div className="flex items-center gap-1.5 text-[10px] font-bold">
                          <span
                            className={`px-1.5 py-0.5 rounded border uppercase ${
                              c.scope === 'test'
                                ? 'bg-sky-500/15 text-sky-300 border-sky-500/35'
                                : 'bg-amber-500/15 text-amber-300 border-amber-500/35'
                            }`}
                          >
                            {c.scope}
                          </span>
                          <span
                            className={`px-1.5 py-0.5 rounded border uppercase ${
                              zeroPushes
                                ? 'bg-amber-500/15 text-amber-300 border-amber-500/40'
                                : c.status === 'completed'
                                ? 'bg-emerald-500/15 text-emerald-300 border-emerald-500/35'
                                : 'bg-slate-800 text-slate-400 border-slate-700'
                            }`}
                          >
                            {zeroPushes ? '0 pushes accepted' : c.status}
                          </span>
                          <button
                            type="button"
                            onClick={() => setExpandedDiagCampaignId(isExpanded ? null : c.id)}
                            className="px-2 py-0.5 rounded bg-slate-900 hover:bg-slate-800 border border-slate-700 text-slate-300 flex items-center gap-1 cursor-pointer"
                          >
                            <span>Diagnostics</span>
                            {isExpanded ? <ChevronUp className="w-3 h-3" /> : <ChevronDown className="w-3 h-3" />}
                          </button>
                        </div>
                      </div>
                      <div className="text-[11px] text-slate-400">{c.body}</div>
                      <div className="text-[10px] font-mono text-slate-400">
                        {c.audienceType} · {c.platformFilter} · {c.category} -&gt; {c.destinationPath} · {formatTs(c.sentAt || c.createdAt)}
                      </div>
                      <div className="grid grid-cols-3 sm:grid-cols-6 gap-1.5 font-mono text-[10px]">
                        <div className="bg-slate-900 rounded px-2 py-1">Users: {c.metrics.eligibleUsers}</div>
                        <div className="bg-slate-900 rounded px-2 py-1">Devices: {c.metrics.eligibleDevices}</div>
                        <div
                          className={`bg-slate-900 rounded px-2 py-1 ${
                            c.metrics.fcmAccepted > 0 ? 'text-emerald-300' : 'text-amber-300'
                          }`}
                        >
                          FCM OK: {c.metrics.fcmAccepted}
                        </div>
                        <div className="bg-slate-900 rounded px-2 py-1 text-rose-300">
                          Rejected: {c.metrics.fcmRejected}
                        </div>
                        <div className="bg-slate-900 rounded px-2 py-1 text-sky-300">
                          Inbox: {c.metrics.inboxEntriesCreated}
                        </div>
                        <div className="bg-slate-900 rounded px-2 py-1 text-amber-300">
                          Opens: {c.metrics.openEvents}
                        </div>
                      </div>
                      {isExpanded && <CampaignDiagnosticDetails campaign={c} />}
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      )}

      {/* ============================================================
          TAB 3: DIAGNOSTIC PUSH CONSOLE (PHASE A PRESERVED)
      ============================================================ */}
      {activeTab === 'diagnostic' && (
        <div className="space-y-4">
          {/* Readiness Grid */}
          {(() => {
            const androidConfigured = Boolean(status?.backend?.fcmReady);
            const androidRegistered = (status?.android?.registeredAdminTestDevices || 0) > 0;
            const androidAccepted = Boolean(
              status?.recentTestSends?.some(
                (s: any) => s.targetPlatform === 'android_native' && s.fcmAccepted
              )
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
              status?.recentTestSends?.some(
                (s: any) => s.targetPlatform !== 'android_native' && s.fcmAccepted
              )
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
                    <div>Browser: {localDiag?.browserLabel || 'Unknown'} [{localDiag?.platform || 'unknown'}]</div>
                    <div>VAPID: {localDiag?.vapidKeyConfigured ? localDiag.vapidSource : 'Missing'}</div>
                    <div>Canonical SW (/sw.js): {localDiag?.serviceWorkerActive ? 'Active' : 'Inactive / Native'}</div>
                    <div>
                      Live PushSubscription:{' '}
                      {localDiag?.hasLivePushSubscription
                        ? `Active (${localDiag.pushEndpointHost || 'push service'})`
                        : 'Not active in this browser session'}
                    </div>
                    <div>My Stored Web Devices: {status?.web?.registeredAdminTestDevices ?? 0}</div>
                  </div>
                </div>
              </div>
            );
          })()}

          {/* Register This Device & Single-Device Selector */}
          <div className="bg-slate-900/90 border border-slate-800 rounded-2xl p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-xs font-black text-white uppercase tracking-wider">
                My Registered Admin Devices
              </h3>
              <button
                type="button"
                disabled={isRegisteringSelf}
                onClick={handleRegisterThisDevice}
                className="px-3 py-1.5 rounded-xl bg-amber-500 hover:bg-amber-400 disabled:opacity-60 text-slate-950 font-black text-xs transition cursor-pointer"
              >
                {isRegisteringSelf ? 'Registering…' : 'Register This Device'}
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
            <div className="space-y-2">
              {(status?.myTestDevices || []).map((dev) => (
                <label
                  key={dev.installationId}
                  className={`flex items-center gap-3 p-3 rounded-xl border cursor-pointer ${
                    dev.installationId === selectedInstallationId
                      ? 'bg-amber-500/10 border-amber-400/50'
                      : 'bg-slate-950/60 border-slate-800'
                  }`}
                >
                  <input
                    type="radio"
                    name="diagDevice"
                    checked={dev.installationId === selectedInstallationId}
                    onChange={() => setSelectedInstallationId(dev.installationId)}
                    className="accent-amber-500"
                  />
                  <div className="min-w-0">
                    <div className="text-xs font-bold text-slate-100">
                      {dev.deviceLabel}{' '}
                      <span className="font-mono text-[10px] text-amber-300">[{dev.platform}]</span>
                    </div>
                    <div className="text-[10px] text-slate-400 font-mono">
                      Token: {dev.tokenFingerprint} · Seen: {formatTs(dev.lastSeenAt)}
                    </div>
                  </div>
                </label>
              ))}
            </div>
          </div>

          {/* Single-Device Diagnostic Payload Isolation Form */}
          <form
            onSubmit={(e) => {
              e.preventDefault();
              dispatchDiagnosticTest(false);
            }}
            className="bg-slate-900/90 border border-slate-800 rounded-2xl p-4 space-y-3"
          >
            <h3 className="text-xs font-black text-white uppercase tracking-wider">
              Single-Device Diagnostic Probe (Full / Minimal / Validate-Only)
            </h3>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <input
                type="text"
                maxLength={100}
                value={diagTitle}
                onChange={(e) => setDiagTitle(e.target.value)}
                className="px-3 py-2 rounded-xl bg-slate-950 border border-slate-700 text-xs text-white"
                placeholder="Diagnostic title…"
              />
              <select
                value={diagDestination}
                onChange={(e) => setDiagDestination(e.target.value)}
                className="px-3 py-2 rounded-xl bg-slate-950 border border-slate-700 text-xs text-white"
              >
                {destinations.map((d) => (
                  <option key={d.key} value={d.key}>
                    {d.label} ({d.path})
                  </option>
                ))}
              </select>
            </div>
            <textarea
              rows={2}
              maxLength={300}
              value={diagBody}
              onChange={(e) => setDiagBody(e.target.value)}
              className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-700 text-xs text-white"
            />
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
              <select
                value={payloadMode}
                onChange={(e) => setPayloadMode(e.target.value === 'minimal' ? 'minimal' : 'full')}
                className="px-3 py-2 rounded-xl bg-slate-950 border border-slate-700 text-xs text-white"
              >
                <option value="full">Full Platform Payload</option>
                <option value="minimal">Minimal Payload</option>
              </select>
              <button
                type="button"
                disabled={isValidatingDiag || isSendingDiag || !selectedInstallationId}
                onClick={() => dispatchDiagnosticTest(true)}
                className="py-2 px-3 rounded-xl bg-slate-800 hover:bg-slate-700 border border-slate-600 text-slate-100 font-bold text-xs cursor-pointer disabled:opacity-50"
              >
                {isValidatingDiag ? 'Validating…' : 'Validate Only (Dry Run)'}
              </button>
              <button
                type="submit"
                disabled={isSendingDiag || isValidatingDiag || !selectedInstallationId}
                className="py-2 px-3 rounded-xl bg-amber-500 hover:bg-amber-400 text-slate-950 font-black text-xs cursor-pointer disabled:opacity-50"
              >
                {isSendingDiag ? 'Sending…' : 'Send Diagnostic Test'}
              </button>
            </div>

            {diagResult && (
              <div
                className={`rounded-xl p-3 border text-xs space-y-1.5 ${
                  diagResult.fcmAccepted
                    ? 'bg-emerald-500/10 border-emerald-500/35 text-emerald-200'
                    : 'bg-rose-500/10 border-rose-500/35 text-rose-200'
                }`}
              >
                <div className="font-bold">
                  {diagResult.fcmAccepted
                    ? diagResult.validateOnly
                      ? 'FCM Validate-Only Passed'
                      : 'FCM HTTP v1 Accepted'
                    : `FCM Rejected (${diagResult.classification || diagResult.fcmErrorCode || 'error'})`}
                </div>
                {diagResult.error && <div className="text-[11px]">{diagResult.error}</div>}
                {diagResult.deliveryNote && <div className="text-[11px]">{diagResult.deliveryNote}</div>}
                {diagResult.fieldViolations && diagResult.fieldViolations.length > 0 && (
                  <div className="font-mono text-[10px] bg-slate-950/80 rounded p-2">
                    {diagResult.fieldViolations.map((v, i) => (
                      <div key={i}>
                        {v.field}: {v.description}
                      </div>
                    ))}
                  </div>
                )}
                {diagResult.isolationDiagnostic && (
                  <div className="text-[10px] bg-slate-950/80 rounded p-2 text-amber-200">
                    Probe: {diagResult.isolationDiagnostic.diagnosis}
                  </div>
                )}
              </div>
            )}
          </form>

          {/* Recent Test Sends & Open Events */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-3.5">
            <div className="bg-slate-900/90 border border-slate-800 rounded-2xl p-4 space-y-2">
              <div className="flex items-center gap-2 text-xs font-black text-white uppercase">
                <Activity className="w-4 h-4 text-amber-400" />
                <span>Recent Diagnostic Sends</span>
              </div>
              <div className="space-y-1.5 max-h-56 overflow-y-auto">
                {(status?.recentTestSends || []).map((log: any) => (
                  <div key={log.id} className="bg-slate-950/70 border border-slate-800 rounded-xl p-2 text-[11px]">
                    <div className="flex justify-between gap-2">
                      <span className="font-bold text-slate-100 truncate">{log.title}</span>
                      <span className={log.fcmAccepted ? 'text-emerald-300' : 'text-rose-300'}>
                        {log.fcmAccepted ? 'Accepted' : log.classification || 'Rejected'}
                      </span>
                    </div>
                    <div className="text-[10px] font-mono text-slate-400">
                      {log.targetPlatform} ({log.targetTokenFingerprint}) · {formatTs(log.createdAt)}
                    </div>
                  </div>
                ))}
              </div>
            </div>

            <div className="bg-slate-900/90 border border-slate-800 rounded-2xl p-4 space-y-2">
              <div className="flex items-center gap-2 text-xs font-black text-white uppercase">
                <ExternalLink className="w-4 h-4 text-emerald-400" />
                <span>Observable Open Events</span>
              </div>
              <div className="space-y-1.5 max-h-56 overflow-y-auto">
                {(status?.recentOpenEvents || []).map((ev: any) => (
                  <div key={ev.id} className="bg-slate-950/70 border border-emerald-500/25 rounded-xl p-2 text-[11px]">
                    <div className="flex justify-between gap-2">
                      <span className="font-bold text-emerald-300">Opened ({ev.launchMode})</span>
                      <span className="text-[10px] font-mono text-slate-400">{formatTs(ev.openedAt)}</span>
                    </div>
                    <div className="text-[10px] font-mono text-slate-300">
                      {ev.platform} · dest: {ev.destination}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Final Broadcast / Test Send Confirmation Modal */}
      {showConfirmModal && (
        <div
          className="fixed inset-0 z-[60] bg-slate-950/85 backdrop-blur-sm flex items-center justify-center p-4"
          onClick={() => !campBusy && setShowConfirmModal(false)}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-md bg-slate-900 border border-amber-500/50 rounded-3xl p-5 shadow-2xl space-y-4"
          >
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-black text-white flex items-center gap-2">
                <ShieldAlert className="w-4 h-4 text-amber-400" />
                <span>
                  Confirm {audiencePreview?.scope === 'broadcast' ? 'Production Broadcast' : 'Audited Test Send'}
                </span>
              </h3>
              <button
                type="button"
                disabled={campBusy}
                onClick={() => setShowConfirmModal(false)}
                className="w-7 h-7 rounded-lg bg-slate-800 text-slate-300 flex items-center justify-center cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="bg-slate-950 border border-slate-800 rounded-2xl p-3.5 space-y-1.5 text-xs">
              <div className="font-bold text-white">{campTitle}</div>
              <div className="text-slate-300">{campBody}</div>
              <div className="pt-2 border-t border-slate-800 font-mono text-[10px] text-slate-400 space-y-1">
                <div>Category: {selectedCategoryObj?.label || campCategory}</div>
                <div>Destination: {selectedDestinationObj?.label} ({selectedDestinationObj?.path})</div>
                <div>Audience: {selectedAudienceSpec?.label || campAudience} ({effectivePlatform})</div>
                <div>
                  Estimate: <strong className="text-white">{audiencePreview?.eligibleUsers ?? '—'} users</strong> ·{' '}
                  <strong className="text-emerald-300">{audiencePreview?.pushEligibleDevices ?? '—'} push devices</strong>
                </div>
                <div>Idempotency Key: {pendingIdempotencyKey}</div>
              </div>
            </div>

            {isGlobalPaused && !isTestScopeAudience(campAudience) && (
              <div className="bg-amber-500/15 border border-amber-500/40 rounded-xl px-3 py-2 text-[11px] text-amber-100 leading-relaxed">
                Confirming will activate Global Production Broadcasts and immediately deliver this notification to all eligible opted-in devices.
              </div>
            )}

            <p className="text-[11px] text-slate-400 leading-relaxed">
              Each eligible user receives strictly one persistent in-app inbox notification, and push is sent to their active eligible devices.
            </p>

            <div className="flex items-center gap-2">
              <button
                type="button"
                disabled={campBusy}
                onClick={() => setShowConfirmModal(false)}
                className="flex-1 py-2.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs font-bold cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={campBusy}
                onClick={executeConfirmedSend}
                className="flex-1 py-2.5 rounded-xl bg-amber-500 hover:bg-amber-400 disabled:opacity-60 text-slate-950 text-xs font-black cursor-pointer"
              >
                {campBusy ? 'Dispatching…' : 'Confirm & Send Now'}
              </button>
            </div>
          </div>
        </div>
      )}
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
          className="w-full max-w-5xl bg-slate-950 border border-slate-800 rounded-3xl p-4 sm:p-6 shadow-2xl my-4"
        >
          {content}
        </div>
      </div>
    );
  }

  return content;
};
