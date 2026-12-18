import React, { useState, useEffect } from 'react';
import { User as FirebaseUser } from 'firebase/auth';
import { 
  X, 
  Target, 
  Swords, 
  CheckCircle2, 
  XCircle, 
  Loader2, 
  AlertCircle,
  ExternalLink,
  Mail,
  Lock,
  Eye,
  EyeOff,
  User as UserIcon,
  ArrowLeft
} from 'lucide-react';
import { 
  signInWithGoogle, 
  signInWithGoogleRedirect,
  signInWithEmailPassword,
  registerWithEmailPassword,
  sendPasswordReset,
  getFriendlyAuthErrorMessage 
} from '../services/firebaseService';
import { soundManager } from '../utils/audio';
import { validateProperEmail, validateAspirantName, COMMON_AUTOCOMPLETE_DOMAINS } from '../utils/emailValidator';
import { 
  recordBattleSignupPromptView, 
  recordBattleSignupCompleted 
} from '../services/battleAnalyticsService';
import { useTheme } from '../contexts/ThemeContext';

export interface GuestConversionModalProps {
  isOpen: boolean;
  variant: 'pyq_10' | 'battle_review';
  stats?: {
    correctCount?: number;
    mistakeCount?: number;
    accuracy?: number;
    score?: number;
  };
  onClose: () => void;
  onSuccess: (user: FirebaseUser) => void;
  onGoogleClick?: () => void;
}

type EmailAuthMode = 'signin' | 'signup' | 'forgot';

export const GuestConversionModal: React.FC<GuestConversionModalProps> = ({
  isOpen,
  variant,
  stats,
  onClose,
  onSuccess,
  onGoogleClick,
}) => {
  const { isDark } = useTheme();
  const [loading, setLoading] = useState<boolean>(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [infoMessage, setInfoMessage] = useState<string | null>(null);

  // Email auth view states
  const [showEmailForm, setShowEmailForm] = useState<boolean>(false);
  const [emailAuthMode, setEmailAuthMode] = useState<EmailAuthMode>('signin');
  const [nameInput, setNameInput] = useState<string>('');
  const [emailInput, setEmailInput] = useState<string>('');
  const [passwordInput, setPasswordInput] = useState<string>('');
  const [showPassword, setShowPassword] = useState<boolean>(false);

  // Reset local state when modal visibility toggles
  useEffect(() => {
    if (isOpen) {
      setLoading(false);
      setErrorMessage(null);
      setInfoMessage(null);
      setShowEmailForm(false);
      setEmailAuthMode('signin');
      setNameInput('');
      setEmailInput('');
      setPasswordInput('');
      setShowPassword(false);
      if (variant === 'battle_review') {
        recordBattleSignupPromptView(undefined, 'guest_modal');
      }
    }
  }, [isOpen, variant]);

  if (!isOpen) return null;

  const handleDismiss = () => {
    soundManager.playTap();
    onClose();
  };

  const handleGoogleSignIn = async (forceRedirect = false) => {
    try {
      soundManager.playTap();
      if (onGoogleClick) onGoogleClick();
      setLoading(true);
      setErrorMessage(null);
      setInfoMessage(null);

      const user = await signInWithGoogle(forceRedirect);
      if (user) {
        soundManager.playVictory();
        recordBattleSignupCompleted(user.uid, 'google');
        onSuccess(user);
      } else if (typeof sessionStorage !== 'undefined' && sessionStorage.getItem('vclash_auth_redirect_pending') === '1') {
        setInfoMessage('Connecting to Google Sign-In...');
      }
    } catch (err: any) {
      console.warn('Guest Conversion Google Sign-In Error:', err);
      setErrorMessage(getFriendlyAuthErrorMessage(err));
    } finally {
      if (typeof sessionStorage === 'undefined' || sessionStorage.getItem('vclash_auth_redirect_pending') !== '1') {
        setLoading(false);
      }
    }
  };

  const handleEmailAuthSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanEmail = emailInput.trim().toLowerCase();

    if (emailAuthMode === 'forgot') {
      const emailValidation = validateProperEmail(cleanEmail);
      if (!emailValidation.isValid) {
        setErrorMessage(emailValidation.error || 'Please enter a valid email address.');
        return;
      }
      try {
        soundManager.playTap();
        setLoading(true);
        setErrorMessage(null);
        setInfoMessage(null);
        await sendPasswordReset(cleanEmail);
        soundManager.playCorrect();
        setInfoMessage(`Password reset link sent to ${cleanEmail}! Check your inbox.`);
        setEmailAuthMode('signin');
      } catch (err: any) {
        setErrorMessage(getFriendlyAuthErrorMessage(err));
      } finally {
        setLoading(false);
      }
      return;
    }

    if (emailAuthMode === 'signup') {
      const nameValidation = validateAspirantName(nameInput);
      if (!nameValidation.isValid) {
        setErrorMessage(nameValidation.error || 'Please enter a valid aspirant name.');
        return;
      }
    }

    const emailValidation = validateProperEmail(cleanEmail);
    if (!emailValidation.isValid) {
      setErrorMessage(emailValidation.error || 'Please enter a valid email address.');
      return;
    }

    if (!passwordInput || passwordInput.length < 6) {
      setErrorMessage('Password must be at least 6 characters long.');
      return;
    }

    try {
      soundManager.playTap();
      setLoading(true);
      setErrorMessage(null);
      setInfoMessage(null);

      let user: FirebaseUser;
      if (emailAuthMode === 'signin') {
        user = await signInWithEmailPassword(cleanEmail, passwordInput);
      } else {
        user = await registerWithEmailPassword(cleanEmail, passwordInput, nameInput.trim());
      }

      if (user) {
        soundManager.playVictory();
        recordBattleSignupCompleted(user.uid, 'email');
        onSuccess(user);
      }
    } catch (err: any) {
      console.warn('Guest Conversion Email Auth Error:', err);
      setErrorMessage(getFriendlyAuthErrorMessage(err));
    } finally {
      setLoading(false);
    }
  };

  const isPyq = variant === 'pyq_10';

  return (
    <div
      className={`fixed inset-0 z-50 flex items-center justify-center p-4 backdrop-blur-md animate-in fade-in duration-200 ${
        isDark ? 'bg-[#0A0B0E]/85' : 'bg-[#111318]/45'
      }`}
      role="dialog"
      aria-modal="true"
      aria-labelledby="guest-conversion-title"
    >
      <div
        className={`w-full max-w-md rounded-2xl p-6 flex flex-col gap-4 relative max-h-[92dvh] overflow-y-auto no-scrollbar animate-in zoom-in-95 duration-200 border ${
          isDark
            ? 'bg-[#111318] border-[#272B36] text-white shadow-[0_24px_60px_rgba(0,0,0,0.65)]'
            : 'bg-white border-[#E5E0D8] text-[#111318] shadow-[0_20px_50px_rgba(17,19,24,0.12)]'
        }`}
      >
        {/* Top Close Action */}
        <header className="flex items-center justify-end">
          <button
            type="button"
            onClick={handleDismiss}
            aria-label="Close sign-in prompt"
            id="guest-conversion-close-btn"
            className={`inline-flex items-center justify-center w-9 h-9 rounded-full border transition-colors cursor-pointer ${
              isDark
                ? 'bg-[#181B22] text-[#D1D5DB] border-[#272B36] hover:bg-[#222630] hover:text-white'
                : 'bg-[#F3EFE9] text-[#374151] border-[#E5E0D8] hover:bg-[#E5E0D8] hover:text-[#111318]'
            }`}
          >
            <X className="w-4 h-4" />
          </button>
        </header>

        {/* Hero Badge & Heading */}
        <section className="flex flex-col items-center text-center gap-2">
          <div
            className={`w-14 h-14 rounded-xl border flex items-center justify-center ${
              isDark
                ? 'bg-[#3A190A] border-[#8A4423] text-[#FB923C]'
                : 'bg-[#FFF7ED] border-[#FDBA74] text-[#C2410C]'
            }`}
          >
            {isPyq ? (
              <Target className="w-6 h-6" aria-hidden="true" />
            ) : (
              <Swords className="w-6 h-6" aria-hidden="true" />
            )}
          </div>

          <h3
            id="guest-conversion-title"
            className={`font-daybreak-serif text-[24px] leading-[30px] tracking-[-0.2px] font-bold text-balance pt-1 ${
              isDark ? 'text-white' : 'text-[#111318]'
            }`}
          >
            {isPyq ? 'Your progress is worth saving' : 'Save this battle'}
          </h3>

          <p
            className={`text-[14px] leading-[18px] tracking-[0.1px] font-semibold tabular-nums ${
              isDark ? 'text-[#FB923C]' : 'text-[#C2410C]'
            }`}
          >
            {isPyq
              ? "You've completed 10 PYQs"
              : stats?.score !== undefined
              ? `Score: ${stats.score} Pts • ${stats.accuracy ?? 0}% Accuracy`
              : 'Preserve your rank and answers'}
          </p>
        </section>

        {/* Session Stats Summary */}
        {stats && (
          <section
            aria-label="Session performance summary"
            className={`rounded-xl border grid grid-cols-3 divide-x py-3 ${
              isDark
                ? 'bg-[#181B22] border-[#272B36] divide-[#272B36]'
                : 'bg-[#F3EFE9] border-[#E5E0D8] divide-[#E5E0D8]'
            }`}
          >
            {isPyq ? (
              <>
                <div className="flex flex-col items-center justify-center gap-1 px-2">
                  <div className="inline-flex items-center gap-1">
                    <CheckCircle2
                      className={`w-3.5 h-3.5 shrink-0 ${
                        isDark ? 'text-[#2DD4BF]' : 'text-[#0F766E]'
                      }`}
                      aria-hidden="true"
                    />
                    <span
                      className={`text-[11px] leading-[14px] tracking-[0.4px] font-semibold uppercase ${
                        isDark ? 'text-[#D1D5DB]' : 'text-[#374151]'
                      }`}
                    >
                      CORRECT
                    </span>
                  </div>
                  <span
                    className={`font-daybreak-mono text-[18px] leading-[24px] tracking-[-0.1px] font-semibold tabular-nums ${
                      isDark ? 'text-[#2DD4BF]' : 'text-[#0F766E]'
                    }`}
                  >
                    {stats.correctCount ?? 0}
                  </span>
                </div>

                <div className="flex flex-col items-center justify-center gap-1 px-2">
                  <div className="inline-flex items-center gap-1">
                    <XCircle
                      className={`w-3.5 h-3.5 shrink-0 ${
                        isDark ? 'text-[#F87171]' : 'text-[#B91C1C]'
                      }`}
                      aria-hidden="true"
                    />
                    <span
                      className={`text-[11px] leading-[14px] tracking-[0.4px] font-semibold uppercase ${
                        isDark ? 'text-[#D1D5DB]' : 'text-[#374151]'
                      }`}
                    >
                      MISTAKES
                    </span>
                  </div>
                  <span
                    className={`font-daybreak-mono text-[18px] leading-[24px] tracking-[-0.1px] font-semibold tabular-nums ${
                      isDark ? 'text-[#F87171]' : 'text-[#B91C1C]'
                    }`}
                  >
                    {stats.mistakeCount ?? 0}
                  </span>
                </div>

                <div className="flex flex-col items-center justify-center gap-1 px-2">
                  <div className="inline-flex items-center gap-1">
                    <Target
                      className={`w-3.5 h-3.5 shrink-0 ${
                        isDark ? 'text-[#FB923C]' : 'text-[#C2410C]'
                      }`}
                      aria-hidden="true"
                    />
                    <span
                      className={`text-[11px] leading-[14px] tracking-[0.4px] font-semibold uppercase ${
                        isDark ? 'text-[#D1D5DB]' : 'text-[#374151]'
                      }`}
                    >
                      ACCURACY
                    </span>
                  </div>
                  <span
                    className={`font-daybreak-mono text-[18px] leading-[24px] tracking-[-0.1px] font-semibold tabular-nums ${
                      isDark ? 'text-[#FB923C]' : 'text-[#C2410C]'
                    }`}
                  >
                    {stats.accuracy ?? 0}%
                  </span>
                </div>
              </>
            ) : (
              <>
                <div className="flex flex-col items-center justify-center gap-1 px-2">
                  <div className="inline-flex items-center gap-1">
                    <CheckCircle2
                      className={`w-3.5 h-3.5 shrink-0 ${
                        isDark ? 'text-[#2DD4BF]' : 'text-[#0F766E]'
                      }`}
                      aria-hidden="true"
                    />
                    <span
                      className={`text-[11px] leading-[14px] tracking-[0.4px] font-semibold uppercase ${
                        isDark ? 'text-[#D1D5DB]' : 'text-[#374151]'
                      }`}
                    >
                      SCORE
                    </span>
                  </div>
                  <span
                    className={`font-daybreak-mono text-[18px] leading-[24px] tracking-[-0.1px] font-semibold tabular-nums ${
                      isDark ? 'text-[#2DD4BF]' : 'text-[#0F766E]'
                    }`}
                  >
                    {stats.score !== undefined ? `${stats.score > 0 ? '+' : ''}${stats.score}` : '0'}
                  </span>
                </div>

                <div className="flex flex-col items-center justify-center gap-1 px-2">
                  <div className="inline-flex items-center gap-1">
                    <XCircle
                      className={`w-3.5 h-3.5 shrink-0 ${
                        isDark ? 'text-[#F87171]' : 'text-[#B91C1C]'
                      }`}
                      aria-hidden="true"
                    />
                    <span
                      className={`text-[11px] leading-[14px] tracking-[0.4px] font-semibold uppercase ${
                        isDark ? 'text-[#D1D5DB]' : 'text-[#374151]'
                      }`}
                    >
                      MISTAKES
                    </span>
                  </div>
                  <span
                    className={`font-daybreak-mono text-[18px] leading-[24px] tracking-[-0.1px] font-semibold tabular-nums ${
                      isDark ? 'text-[#F87171]' : 'text-[#B91C1C]'
                    }`}
                  >
                    {stats.mistakeCount ?? 0}
                  </span>
                </div>

                <div className="flex flex-col items-center justify-center gap-1 px-2">
                  <div className="inline-flex items-center gap-1">
                    <Target
                      className={`w-3.5 h-3.5 shrink-0 ${
                        isDark ? 'text-[#FB923C]' : 'text-[#C2410C]'
                      }`}
                      aria-hidden="true"
                    />
                    <span
                      className={`text-[11px] leading-[14px] tracking-[0.4px] font-semibold uppercase ${
                        isDark ? 'text-[#D1D5DB]' : 'text-[#374151]'
                      }`}
                    >
                      ACCURACY
                    </span>
                  </div>
                  <span
                    className={`font-daybreak-mono text-[18px] leading-[24px] tracking-[-0.1px] font-semibold tabular-nums ${
                      isDark ? 'text-[#FB923C]' : 'text-[#C2410C]'
                    }`}
                  >
                    {stats.accuracy ?? 0}%
                  </span>
                </div>
              </>
            )}
          </section>
        )}

        {/* Value Prop Copy */}
        <p
          className={`text-[14px] leading-[20px] font-normal text-center text-pretty px-1 ${
            isDark ? 'text-[#D1D5DB]' : 'text-[#374151]'
          }`}
        >
          {isPyq
            ? 'Sign in to save your PYQ progress, mistakes, streaks and performance across devices.'
            : 'Sign in to save your score, mistakes, explanations and progress across devices.'}
        </p>

        {/* Info message banner (e.g., reset email sent) */}
        {infoMessage && (
          <div
            className={`text-xs p-3 rounded-xl border flex items-start gap-2 text-left animate-fadeIn ${
              isDark
                ? 'bg-[#0D2C28] border-[#14B8A6]/50 text-[#2DD4BF]'
                : 'bg-[#F0FDFA] border-[#5EEAD4] text-[#0F766E]'
            }`}
          >
            <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
            <p className="flex-1">{infoMessage}</p>
          </div>
        )}

        {/* Error message banner if sign-in fails */}
        {errorMessage && (
          <div
            className={`text-xs p-3 rounded-xl border flex items-start gap-2 text-left animate-fadeIn ${
              isDark
                ? 'bg-[#331517] border-[#DC2626]/50 text-[#F87171]'
                : 'bg-[#FEF2F2] border-[#FECACA] text-[#B91C1C]'
            }`}
          >
            <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
            <div className="flex-1 space-y-1">
              <p>{errorMessage}</p>
              {!showEmailForm && (
                <button
                  type="button"
                  onClick={() => handleGoogleSignIn(true)}
                  className={`text-[11px] underline flex items-center gap-1 cursor-pointer font-medium ${
                    isDark ? 'text-[#FCA5A5] hover:text-white' : 'text-[#B91C1C] hover:text-[#7F1D1D]'
                  }`}
                >
                  <span>Try Google redirect sign-in</span>
                  <ExternalLink className="w-3 h-3" />
                </button>
              )}
            </div>
          </div>
        )}

        {/* Sign-In Actions */}
        <section aria-label="Sign-in options" className="flex flex-col gap-3">
          {!showEmailForm ? (
            <>
              {/* Primary CTA: Google Sign-In */}
              <button
                type="button"
                onClick={() => handleGoogleSignIn(false)}
                disabled={loading}
                id="guest-conversion-google-btn"
                className={`w-full inline-flex items-center justify-center gap-2 px-4 py-3 rounded-xl text-[14px] leading-[18px] tracking-[0.1px] font-semibold transition-colors active:scale-[0.99] cursor-pointer disabled:opacity-75 ${
                  isDark
                    ? 'bg-white text-[#0A0B0E] hover:bg-[#D1D5DB]'
                    : 'bg-[#111318] text-white hover:bg-[#374151]'
                }`}
              >
                {loading ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin" />
                    <span>Signing in with Google...</span>
                  </>
                ) : (
                  <>
                    <svg className="w-5 h-5 shrink-0" viewBox="0 0 24 24" aria-hidden="true">
                      <path
                        fill="#4285F4"
                        d="M23.745 12.27c0-.7-.06-1.4-.19-2.07H12v4.51h6.6c-.29 1.52-1.14 2.82-2.4 3.68v3.05h3.88c2.27-2.09 3.665-5.17 3.665-9.17Z"
                      />
                      <path
                        fill="#34A853"
                        d="M12 24c3.24 0 5.95-1.08 7.93-2.91l-3.88-3.05c-1.08.72-2.45 1.16-4.05 1.16-3.12 0-5.77-2.11-6.72-4.96H1.29v3.14C3.26 21.3 7.31 24 12 24Z"
                      />
                      <path
                        fill="#FBBC05"
                        d="M5.28 14.24c-.24-.72-.38-1.49-.38-2.24s.14-1.52.38-2.24V6.62H1.29C.47 8.24 0 10.06 0 12s.47 3.76 1.29 5.38l3.99-3.14Z"
                      />
                      <path
                        fill="#EA4335"
                        d="M12 4.75c1.77 0 3.35.61 4.6 1.8l3.42-3.42C17.95 1.19 15.24 0 12 0 7.31 0 3.26 2.7 1.29 6.62l3.99 3.14c.95-2.85 3.6-4.96 6.72-4.96Z"
                      />
                    </svg>
                    <span>Continue with Google</span>
                  </>
                )}
              </button>

              {/* OR Divider */}
              <div className="flex items-center gap-3">
                <span
                  className={`h-px flex-1 ${
                    isDark ? 'bg-[#272B36]' : 'bg-[#E5E0D8]'
                  }`}
                />
                <span
                  className={`text-[11px] leading-[14px] tracking-[0.4px] font-semibold uppercase ${
                    isDark ? 'text-[#9CA3AF]' : 'text-[#6B7280]'
                  }`}
                >
                  OR
                </span>
                <span
                  className={`h-px flex-1 ${
                    isDark ? 'bg-[#272B36]' : 'bg-[#E5E0D8]'
                  }`}
                />
              </div>

              {/* Sign in with Email Trigger Button */}
              <button
                type="button"
                onClick={() => {
                  soundManager.playTap();
                  setShowEmailForm(true);
                  setErrorMessage(null);
                }}
                id="guest-conversion-email-open-btn"
                className={`w-full inline-flex items-center justify-center gap-2 px-4 py-3 rounded-xl border text-[14px] leading-[18px] tracking-[0.1px] font-semibold transition-colors cursor-pointer ${
                  isDark
                    ? 'bg-[#181B22] text-white border-[#3E4454] hover:bg-[#222630]'
                    : 'bg-[#F3EFE9] text-[#111318] border-[#D1C7B8] hover:bg-[#E5E0D8]'
                }`}
              >
                <Mail
                  className={`w-4 h-4 shrink-0 ${
                    isDark ? 'text-[#FB923C]' : 'text-[#C2410C]'
                  }`}
                  aria-hidden="true"
                />
                <span>Sign in with Email</span>
              </button>
            </>
          ) : (
            /* Email Sign In / Sign Up Form */
            <form onSubmit={handleEmailAuthSubmit} onKeyDown={e => e.stopPropagation()} className="space-y-3 text-left">
              {/* Mode Toggle: Sign In vs Create Account */}
              <div
                className={`flex p-1 rounded-xl border ${
                  isDark
                    ? 'bg-[#181B22] border-[#272B36]'
                    : 'bg-[#F3EFE9] border-[#E5E0D8]'
                }`}
              >
                <button
                  type="button"
                  onClick={() => {
                    soundManager.playTap();
                    setEmailAuthMode('signin');
                    setErrorMessage(null);
                  }}
                  id="guest-email-mode-signin"
                  className={`flex-1 py-1.5 text-xs font-semibold rounded-lg transition-all cursor-pointer ${
                    emailAuthMode === 'signin'
                      ? 'bg-[#C2410C] text-white shadow-sm'
                      : isDark
                      ? 'text-[#9CA3AF] hover:text-white'
                      : 'text-[#6B7280] hover:text-[#111318]'
                  }`}
                >
                  Sign In
                </button>
                <button
                  type="button"
                  onClick={() => {
                    soundManager.playTap();
                    setEmailAuthMode('signup');
                    setErrorMessage(null);
                  }}
                  id="guest-email-mode-signup"
                  className={`flex-1 py-1.5 text-xs font-semibold rounded-lg transition-all cursor-pointer ${
                    emailAuthMode === 'signup'
                      ? 'bg-[#C2410C] text-white shadow-sm'
                      : isDark
                      ? 'text-[#9CA3AF] hover:text-white'
                      : 'text-[#6B7280] hover:text-[#111318]'
                  }`}
                >
                  Create Account
                </button>
              </div>

              {emailAuthMode === 'forgot' && (
                <p
                  className={`text-xs ${
                    isDark ? 'text-[#FB923C]' : 'text-[#C2410C]'
                  }`}
                >
                  Enter your email address and we will send you a password reset link.
                </p>
              )}

              {/* Name field (Only for sign up) */}
              {emailAuthMode === 'signup' && (
                <div className="space-y-1">
                  <label
                    htmlFor="guest-email-name-input"
                    className={`text-xs font-semibold block ${
                      isDark ? 'text-[#D1D5DB]' : 'text-[#374151]'
                    }`}
                  >
                    Your Name
                  </label>
                  <div className="relative">
                    <UserIcon
                      className={`w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 ${
                        isDark ? 'text-[#9CA3AF]' : 'text-[#6B7280]'
                      }`}
                    />
                    <input
                      id="guest-email-name-input"
                      type="text"
                      value={nameInput}
                      onChange={(e) => setNameInput(e.target.value)}
                      placeholder="e.g. Rahul Sharma"
                      className={`w-full rounded-xl border pl-9 pr-3 py-2.5 text-xs focus:outline-none transition-colors ${
                        isDark
                          ? 'bg-[#181B22] border-[#272B36] text-white placeholder:text-[#6B7280] focus:border-[#FB923C]'
                          : 'bg-[#FAF8F5] border-[#E5E0D8] text-[#111318] placeholder:text-[#9CA3AF] focus:border-[#C2410C]'
                      }`}
                      required
                    />
                  </div>
                </div>
              )}

              {/* Email field */}
              <div className="space-y-1">
                <label
                  htmlFor="guest-email-address-input"
                  className={`text-xs font-semibold block ${
                    isDark ? 'text-[#D1D5DB]' : 'text-[#374151]'
                  }`}
                >
                  Email Address
                </label>
                <div className="relative">
                  <Mail
                    className={`w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 ${
                      isDark ? 'text-[#9CA3AF]' : 'text-[#6B7280]'
                    }`}
                  />
                  <input
                    id="guest-email-address-input"
                    type="email"
                    value={emailInput}
                    onChange={(e) => setEmailInput(e.target.value)}
                    placeholder="aspirant@gmail.com"
                    className={`w-full rounded-xl border pl-9 pr-3 py-2.5 text-xs focus:outline-none transition-colors font-daybreak-mono ${
                      isDark
                        ? 'bg-[#181B22] border-[#272B36] text-white placeholder:text-[#6B7280] focus:border-[#FB923C]'
                        : 'bg-[#FAF8F5] border-[#E5E0D8] text-[#111318] placeholder:text-[#9CA3AF] focus:border-[#C2410C]'
                    }`}
                    required
                  />
                </div>
                {emailInput && !emailInput.includes('@') && (
                  <div className="flex flex-wrap gap-1 pt-0.5">
                    {COMMON_AUTOCOMPLETE_DOMAINS.slice(0, 3).map(dom => (
                      <button
                        key={dom}
                        type="button"
                        onClick={() => setEmailInput(`${emailInput.trim()}@${dom}`)}
                        className={`px-2 py-0.5 rounded border text-[11px] font-daybreak-mono transition-colors cursor-pointer ${
                          isDark
                            ? 'bg-[#181B22] hover:bg-[#3A190A] border-[#272B36] text-[#FB923C]'
                            : 'bg-[#F3EFE9] hover:bg-[#FFF7ED] border-[#E5E0D8] text-[#C2410C]'
                        }`}
                      >
                        @{dom}
                      </button>
                    ))}
                  </div>
                )}
              </div>

              {/* Password field (Not in forgot mode) */}
              {emailAuthMode !== 'forgot' && (
                <div className="space-y-1">
                  <div className="flex items-center justify-between">
                    <label
                      htmlFor="guest-email-password-input"
                      className={`text-xs font-semibold block ${
                        isDark ? 'text-[#D1D5DB]' : 'text-[#374151]'
                      }`}
                    >
                      Password
                    </label>
                    {emailAuthMode === 'signin' && (
                      <button
                        type="button"
                        onClick={() => {
                          soundManager.playTap();
                          setEmailAuthMode('forgot');
                          setErrorMessage(null);
                        }}
                        id="guest-email-forgot-btn"
                        className={`text-[11px] font-semibold hover:underline cursor-pointer ${
                          isDark ? 'text-[#FB923C]' : 'text-[#C2410C]'
                        }`}
                      >
                        Forgot?
                      </button>
                    )}
                  </div>
                  <div className="relative">
                    <Lock
                      className={`w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 ${
                        isDark ? 'text-[#9CA3AF]' : 'text-[#6B7280]'
                      }`}
                    />
                    <input
                      id="guest-email-password-input"
                      type={showPassword ? 'text' : 'password'}
                      value={passwordInput}
                      onChange={(e) => setPasswordInput(e.target.value)}
                      placeholder={emailAuthMode === 'signup' ? 'Min 6 characters' : 'Enter password'}
                      className={`w-full rounded-xl border pl-9 pr-9 py-2.5 text-xs focus:outline-none transition-colors ${
                        isDark
                          ? 'bg-[#181B22] border-[#272B36] text-white placeholder:text-[#6B7280] focus:border-[#FB923C]'
                          : 'bg-[#FAF8F5] border-[#E5E0D8] text-[#111318] placeholder:text-[#9CA3AF] focus:border-[#C2410C]'
                      }`}
                      required
                    />
                    <button
                      type="button"
                      onClick={() => setShowPassword(!showPassword)}
                      className={`absolute right-2.5 top-1/2 -translate-y-1/2 cursor-pointer ${
                        isDark ? 'text-[#9CA3AF] hover:text-white' : 'text-[#6B7280] hover:text-[#111318]'
                      }`}
                      aria-label={showPassword ? 'Hide password' : 'Show password'}
                      id="guest-email-toggle-pw-btn"
                    >
                      {showPassword ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                    </button>
                  </div>
                </div>
              )}

              {/* Submit Button */}
              <button
                type="submit"
                disabled={loading}
                id="guest-email-submit-btn"
                className="w-full bg-[#C2410C] hover:bg-[#9A3412] text-white font-semibold py-3 px-4 rounded-xl text-[14px] leading-[18px] flex items-center justify-center gap-2 transition-colors cursor-pointer disabled:opacity-60"
              >
                {loading ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin" />
                    <span>Processing...</span>
                  </>
                ) : (
                  <span>
                    {emailAuthMode === 'signin' && 'Sign In with Email'}
                    {emailAuthMode === 'signup' && 'Create Account & Save'}
                    {emailAuthMode === 'forgot' && 'Send Reset Link'}
                  </span>
                )}
              </button>

              {/* Back to Google sign in */}
              <button
                type="button"
                onClick={() => {
                  soundManager.playTap();
                  setShowEmailForm(false);
                  setErrorMessage(null);
                  setInfoMessage(null);
                }}
                id="guest-email-back-to-google-btn"
                className={`w-full text-center text-xs flex items-center justify-center gap-1 pt-1 cursor-pointer transition-colors ${
                  isDark ? 'text-[#9CA3AF] hover:text-white' : 'text-[#6B7280] hover:text-[#111318]'
                }`}
              >
                <ArrowLeft className="w-3.5 h-3.5" />
                <span>Back to Google sign in</span>
              </button>
            </form>
          )}
        </section>

        {/* Guest Dismissal */}
        <footer className="flex justify-center pt-1">
          <button
            type="button"
            onClick={handleDismiss}
            disabled={loading}
            id="guest-conversion-secondary-btn"
            className={`px-3 py-1 rounded-lg text-[14px] leading-[20px] font-normal transition-colors cursor-pointer ${
              isDark ? 'text-[#9CA3AF] hover:text-white' : 'text-[#6B7280] hover:text-[#111318]'
            }`}
          >
            {isPyq ? 'Keep playing as guest' : 'Review without saving'}
          </button>
        </footer>
      </div>
    </div>
  );
};

