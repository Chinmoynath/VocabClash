import React, { useState, useEffect, useCallback } from 'react';
import { User as FirebaseUser } from 'firebase/auth';
import {
  Mail,
  CheckCircle2,
  RefreshCw,
  LogOut,
  Edit3,
  AlertCircle,
  Loader2,
  Lock,
  BookOpen,
  X,
} from 'lucide-react';
import { useTheme } from '../contexts/ThemeContext';
import { soundManager } from '../utils/audio';
import { VocabClashLogo } from './VocabClashLogo';
import {
  RESEND_COOLDOWN_SECONDS,
  changeUnverifiedUserEmail,
  getLastVerificationSendStatus,
  getPendingEmailUpdateTarget,
  getRemainingVerificationCooldownSec,
  hasPasswordProvider,
  reloadAndRefreshVerifiedUser,
  sendVerificationEmailToUser,
} from '../services/emailVerificationService';

interface EmailVerificationModalProps {
  isOpen: boolean;
  user: FirebaseUser | null;
  reason?: string | null;
  initialNotice?: { type: 'success' | 'error' | 'info'; text: string } | null;
  onVerified: (user: FirebaseUser) => void | Promise<void>;
  onContinueFreePractice: () => void;
  onSignOut: () => void | Promise<void>;
}

export const EmailVerificationModal: React.FC<EmailVerificationModalProps> = ({
  isOpen,
  user,
  reason,
  initialNotice,
  onVerified,
  onContinueFreePractice,
  onSignOut,
}) => {
  const { isDark } = useTheme();
  const [cooldownSec, setCooldownSec] = useState<number>(0);
  const [isChecking, setIsChecking] = useState<boolean>(false);
  const [isSending, setIsSending] = useState<boolean>(false);
  const [isSigningOut, setIsSigningOut] = useState<boolean>(false);
  const [showChangeEmail, setShowChangeEmail] = useState<boolean>(false);
  const [newEmailInput, setNewEmailInput] = useState<string>('');
  const [currentPasswordInput, setCurrentPasswordInput] = useState<string>('');
  const [isChangingEmail, setIsChangingEmail] = useState<boolean>(false);
  const [notice, setNotice] = useState<{ type: 'success' | 'error' | 'info'; text: string } | null>(
    initialNotice || null
  );

  const pendingEmailTarget = getPendingEmailUpdateTarget(user?.uid);
  const requiresPasswordReauth = hasPasswordProvider(user);

  useEffect(() => {
    if (!isOpen) return;
    if (initialNotice) {
      setNotice(initialNotice);
    } else if (user?.uid) {
      const last = getLastVerificationSendStatus(user.uid);
      if (last?.message && Date.now() - last.sentAt < 5 * 60 * 1000) {
        setNotice({ type: last.success ? 'info' : 'error', text: last.message });
      }
    }
    setCooldownSec(getRemainingVerificationCooldownSec(user?.uid));
  }, [isOpen, user?.uid, initialNotice]);

  useEffect(() => {
    if (!isOpen || !user?.uid) return;
    const interval = setInterval(() => {
      setCooldownSec(getRemainingVerificationCooldownSec(user.uid));
    }, 1000);
    return () => clearInterval(interval);
  }, [isOpen, user?.uid]);

  const handleCheckVerified = useCallback(
    async (silentIfPending: boolean = false) => {
      if (!user) return;
      setIsChecking(true);
      try {
        const res = await reloadAndRefreshVerifiedUser(user);
        if (res.verified && res.user) {
          soundManager.playCorrect();
          setNotice({
            type: 'success',
            text: 'Email verified! Refreshing your VocabClash session...',
          });
          await onVerified(res.user);
        } else if (res.errorKind === 'network_error') {
          setNotice({
            type: 'error',
            text: res.message || 'Network error while checking verification status.',
          });
        } else if (!silentIfPending) {
          setNotice({
            type: 'info',
            text: 'Not verified yet. Open the verification email in your inbox (or Spam folder), tap the link, then tap "I\'ve verified my email".',
          });
        }
      } finally {
        setIsChecking(false);
      }
    },
    [user, onVerified]
  );

  // Automatically re-check verification status when returning from external browser / mail app
  useEffect(() => {
    if (!isOpen || !user) return;
    const handleFocusOrVisible = () => {
      if (document.visibilityState === 'visible') {
        handleCheckVerified(true);
      }
    };
    window.addEventListener('focus', handleFocusOrVisible);
    document.addEventListener('visibilitychange', handleFocusOrVisible);
    return () => {
      window.removeEventListener('focus', handleFocusOrVisible);
      document.removeEventListener('visibilitychange', handleFocusOrVisible);
    };
  }, [isOpen, user, handleCheckVerified]);

  if (!isOpen || !user) return null;

  const handleResend = async () => {
    if (isSending || cooldownSec > 0) return;
    soundManager.playTap();
    setIsSending(true);
    try {
      const res = await sendVerificationEmailToUser(user);
      if (res.alreadyVerified) {
        await handleCheckVerified(false);
        return;
      }
      if (res.success) {
        soundManager.playCorrect();
        setCooldownSec(res.cooldownRemainingSec || RESEND_COOLDOWN_SECONDS);
        setNotice({
          type: 'success',
          text: res.message || 'Verification email sent!',
        });
      } else {
        if (res.cooldownRemainingSec && res.cooldownRemainingSec > 0) {
          setCooldownSec(res.cooldownRemainingSec);
        }
        setNotice({
          type: 'error',
          text: res.message || 'Failed to send verification email.',
        });
      }
    } finally {
      setIsSending(false);
    }
  };

  const handleSubmitEmailChange = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isChangingEmail) return;
    soundManager.playTap();
    setIsChangingEmail(true);
    try {
      const res = await changeUnverifiedUserEmail({
        newEmail: newEmailInput,
        currentPassword: currentPasswordInput,
        targetUser: user,
      });
      if (res.success) {
        soundManager.playCorrect();
        setCooldownSec(res.cooldownRemainingSec || RESEND_COOLDOWN_SECONDS);
        setShowChangeEmail(false);
        setNewEmailInput('');
        setCurrentPasswordInput('');
        setNotice({
          type: 'success',
          text: res.message || 'Verification link sent to your new email address.',
        });
      } else {
        setNotice({
          type: 'error',
          text: res.message || 'Could not update email address.',
        });
      }
    } finally {
      setIsChangingEmail(false);
    }
  };

  const handleSignOutClick = async () => {
    soundManager.playTap();
    setIsSigningOut(true);
    try {
      await onSignOut();
    } finally {
      setIsSigningOut(false);
    }
  };

  return (
    <div
      className={`fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 animate-fadeIn ${
        isDark ? 'bg-[#0A0B0E]/85 backdrop-blur-md' : 'bg-slate-900/50 backdrop-blur-md'
      }`}
      role="dialog"
      aria-modal="true"
      aria-labelledby="email-verification-title"
    >
      <div
        className={`w-full max-w-md rounded-3xl p-5 sm:p-6 shadow-2xl flex flex-col gap-4 relative max-h-[92vh] overflow-y-auto no-scrollbar ${
          isDark
            ? 'bg-[#12151C] border border-[#272B36] text-[#F8FAFC]'
            : 'bg-white border border-[#E2E8F0] text-[#0F172A]'
        }`}
      >
        {/* Top Row */}
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2.5">
            <VocabClashLogo size="sm" alt="VocabClash" />
            <span
              className={`text-xs font-semibold ${
                isDark ? 'text-[#FB923C]' : 'text-[#9B2F00]'
              }`}
            >
              Email Verification
            </span>
          </div>

          <button
            type="button"
            onClick={() => {
              soundManager.playTap();
              onContinueFreePractice();
            }}
            aria-label="Close and continue free practice"
            className={`w-9 h-9 rounded-full flex items-center justify-center border transition-colors cursor-pointer ${
              isDark
                ? 'bg-[#181B22] hover:bg-[#222630] border-[#272B36] text-[#94A3B8] hover:text-white'
                : 'bg-[#F8FAFC] hover:bg-[#F1F5F9] border-[#E2E8F0] text-[#64748B] hover:text-[#0F172A]'
            }`}
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Header */}
        <div className="flex flex-col items-center text-center gap-2.5 pt-1">
          <div
            className={`w-14 h-14 rounded-2xl flex items-center justify-center border ${
              isDark
                ? 'bg-[#2B160C] border-[#8A4423] text-[#FB923C]'
                : 'bg-[#FFEDE8] border-[#FDBA74] text-[#9B2F00]'
            }`}
          >
            <Mail className="w-7 h-7" />
          </div>

          <h2 id="email-verification-title" className="text-xl font-bold tracking-tight">
            Verify your email address
          </h2>

          <p
            className={`text-xs sm:text-sm leading-relaxed ${
              isDark ? 'text-[#CBD5E1]' : 'text-[#475569]'
            }`}
          >
            {reason ||
              'Confirm your email link to unlock competitive Leaderboards, Friend Lobbies, 1v1 Ranked duels, and VIP plans.'}
          </p>

          {/* Registered Email Box */}
          <div
            className={`w-full rounded-xl px-3.5 py-2.5 border text-left ${
              isDark
                ? 'bg-[#171B24] border-[#2B3242]'
                : 'bg-[#F8FAFC] border-[#E2E8F0]'
            }`}
          >
            <p
              className={`text-[11px] font-medium ${
                isDark ? 'text-[#94A3B8]' : 'text-[#64748B]'
              }`}
            >
              Registered email address
            </p>
            <p className="text-sm font-semibold truncate mt-0.5">
              {user.email || 'No email on file'}
            </p>
            {pendingEmailTarget && (
              <p
                className={`text-[11px] mt-1 font-medium ${
                  isDark ? 'text-[#FB923C]' : 'text-[#9B2F00]'
                }`}
              >
                Pending new email confirmation: {pendingEmailTarget}
              </p>
            )}
          </div>
        </div>

        {/* Status / Error Feedback */}
        {notice && (
          <div
            className={`rounded-xl px-3.5 py-2.5 border text-xs font-medium flex items-start gap-2 leading-relaxed ${
              notice.type === 'success'
                ? isDark
                  ? 'bg-[#0B2524] border-[#14B8A6] text-[#2DD4BF]'
                  : 'bg-[#E6F7F5] border-[#006A63]/40 text-[#003733]'
                : notice.type === 'error'
                ? isDark
                  ? 'bg-[#2A1215] border-[#F87171]/50 text-[#FCA5A5]'
                  : 'bg-[#FEF2F2] border-[#FECACA] text-[#93000A]'
                : isDark
                ? 'bg-[#171B24] border-[#2B3242] text-[#CBD5E1]'
                : 'bg-[#F8FAFC] border-[#E2E8F0] text-[#475569]'
            }`}
          >
            {notice.type === 'success' ? (
              <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
            ) : (
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
            )}
            <span>{notice.text}</span>
          </div>
        )}

        {/* Primary & Secondary Actions */}
        {!showChangeEmail ? (
          <div className="flex flex-col gap-2.5">
            <button
              type="button"
              onClick={() => handleCheckVerified(false)}
              disabled={isChecking}
              className={`w-full min-h-[46px] px-4 py-2.5 rounded-xl font-semibold text-sm text-white flex items-center justify-center gap-2 transition-all cursor-pointer disabled:opacity-60 ${
                isDark
                  ? 'bg-[#C8430D] hover:bg-[#D94E14]'
                  : 'bg-[#9B2F00] hover:bg-[#832700]'
              }`}
            >
              {isChecking ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin" />
                  <span>Checking status...</span>
                </>
              ) : (
                <>
                  <CheckCircle2 className="w-4 h-4" />
                  <span>I&apos;ve verified my email</span>
                </>
              )}
            </button>

            <button
              type="button"
              onClick={handleResend}
              disabled={isSending || cooldownSec > 0}
              className={`w-full min-h-[44px] px-4 py-2.5 rounded-xl font-semibold text-sm border flex items-center justify-center gap-2 transition-colors cursor-pointer disabled:opacity-60 disabled:cursor-not-allowed ${
                isDark
                  ? 'bg-[#171B24] hover:bg-[#1E2430] border-[#2B3242] text-[#F8FAFC]'
                  : 'bg-[#F8FAFC] hover:bg-[#F1F5F9] border-[#E2E8F0] text-[#0F172A]'
              }`}
            >
              {isSending ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin" />
                  <span>Sending email...</span>
                </>
              ) : cooldownSec > 0 ? (
                <>
                  <RefreshCw className="w-4 h-4 opacity-70" />
                  <span className="tabular-nums">Resend verification email ({cooldownSec}s)</span>
                </>
              ) : (
                <>
                  <RefreshCw className="w-4 h-4" />
                  <span>Resend verification email</span>
                </>
              )}
            </button>

            <div className="grid grid-cols-2 gap-2.5 pt-1">
              <button
                type="button"
                onClick={() => {
                  soundManager.playTap();
                  setShowChangeEmail(true);
                  setNotice(null);
                }}
                className={`min-h-[42px] px-3 py-2 rounded-xl text-xs font-semibold border flex items-center justify-center gap-1.5 transition-colors cursor-pointer ${
                  isDark
                    ? 'bg-transparent hover:bg-[#171B24] border-[#272B36] text-[#CBD5E1]'
                    : 'bg-white hover:bg-[#F8FAFC] border-[#E2E8F0] text-[#475569]'
                }`}
              >
                <Edit3 className="w-3.5 h-3.5" />
                <span>Change email</span>
              </button>

              <button
                type="button"
                onClick={handleSignOutClick}
                disabled={isSigningOut}
                className={`min-h-[42px] px-3 py-2 rounded-xl text-xs font-semibold border flex items-center justify-center gap-1.5 transition-colors cursor-pointer ${
                  isDark
                    ? 'bg-transparent hover:bg-[#2A1215] border-[#272B36] text-[#FCA5A5]'
                    : 'bg-white hover:bg-[#FEF2F2] border-[#E2E8F0] text-[#BA1A1A]'
                }`}
              >
                <LogOut className="w-3.5 h-3.5" />
                <span>{isSigningOut ? 'Signing out...' : 'Sign out'}</span>
              </button>
            </div>

            <button
              type="button"
              onClick={() => {
                soundManager.playTap();
                onContinueFreePractice();
              }}
              className={`w-full min-h-[42px] px-4 py-2 rounded-xl text-xs font-semibold flex items-center justify-center gap-1.5 transition-colors cursor-pointer ${
                isDark
                  ? 'text-[#94A3B8] hover:text-white hover:bg-[#171B24]'
                  : 'text-[#64748B] hover:text-[#0F172A] hover:bg-[#F8FAFC]'
              }`}
            >
              <BookOpen className="w-3.5 h-3.5" />
              <span>Continue Free Practice</span>
            </button>
          </div>
        ) : (
          /* Secure Change Email Reauth Form */
          <form onSubmit={handleSubmitEmailChange} className="flex flex-col gap-3">
            <div>
              <label className="block text-xs font-semibold mb-1">New email address</label>
              <div className="relative">
                <Mail className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 opacity-50" />
                <input
                  type="email"
                  required
                  value={newEmailInput}
                  onChange={(e) => setNewEmailInput(e.target.value)}
                  placeholder="your.email@gmail.com"
                  className={`w-full pl-9 pr-3 py-2.5 rounded-xl border text-sm outline-none ${
                    isDark
                      ? 'bg-[#171B24] border-[#2B3242] text-white focus:border-[#FB923C]'
                      : 'bg-[#F8FAFC] border-[#E2E8F0] text-[#0F172A] focus:border-[#9B2F00]'
                  }`}
                />
              </div>
            </div>

            {requiresPasswordReauth && (
              <div>
                <label className="block text-xs font-semibold mb-1">
                  Current password (required for security)
                </label>
                <div className="relative">
                  <Lock className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 opacity-50" />
                  <input
                    type="password"
                    required
                    value={currentPasswordInput}
                    onChange={(e) => setCurrentPasswordInput(e.target.value)}
                    placeholder="Enter current password"
                    className={`w-full pl-9 pr-3 py-2.5 rounded-xl border text-sm outline-none ${
                      isDark
                        ? 'bg-[#171B24] border-[#2B3242] text-white focus:border-[#FB923C]'
                        : 'bg-[#F8FAFC] border-[#E2E8F0] text-[#0F172A] focus:border-[#9B2F00]'
                    }`}
                  />
                </div>
              </div>
            )}

            <div className="flex gap-2 pt-1">
              <button
                type="button"
                onClick={() => {
                  soundManager.playTap();
                  setShowChangeEmail(false);
                }}
                className={`flex-1 min-h-[42px] px-3 py-2 rounded-xl text-xs font-semibold border cursor-pointer ${
                  isDark
                    ? 'bg-[#171B24] border-[#2B3242] text-[#CBD5E1]'
                    : 'bg-[#F8FAFC] border-[#E2E8F0] text-[#475569]'
                }`}
              >
                Cancel
              </button>

              <button
                type="submit"
                disabled={isChangingEmail}
                className={`flex-1 min-h-[42px] px-3 py-2 rounded-xl text-xs font-semibold text-white flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-60 ${
                  isDark
                    ? 'bg-[#C8430D] hover:bg-[#D94E14]'
                    : 'bg-[#9B2F00] hover:bg-[#832700]'
                }`}
              >
                {isChangingEmail ? (
                  <>
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    <span>Updating...</span>
                  </>
                ) : (
                  <span>Send Link to New Email</span>
                )}
              </button>
            </div>
          </form>
        )}
      </div>
    </div>
  );
};
