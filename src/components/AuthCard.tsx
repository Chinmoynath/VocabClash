import React, { useState } from 'react';
import { User as FirebaseUser } from 'firebase/auth';
import { 
  signInWithGoogle, 
  signInWithGoogleRedirect,
  logOut, 
  signInWithEmailPassword, 
  registerWithEmailPassword, 
  sendPasswordReset,
  getFriendlyAuthErrorMessage,
  isExpectedAuthError
} from '../services/firebaseService';
import { soundManager } from '../utils/audio';
import { extractCleanUserName } from '../utils/nameHelper';
import { validateProperEmail, validateAspirantName, COMMON_AUTOCOMPLETE_DOMAINS } from '../utils/emailValidator';
import { needsEmailVerification } from '../services/emailVerificationService';
import { safeGetSessionStorage } from '../utils/safeStorage';
import { 
  Cloud, 
  CheckCircle2, 
  LogOut, 
  Loader2,
  RefreshCw,
  Mail,
  Lock,
  Eye,
  EyeOff,
  User as UserIcon,
  KeyRound,
  ShieldCheck,
  AlertCircle,
  ExternalLink,
  UserPlus
} from 'lucide-react';

interface AuthCardProps {
  currentUser: FirebaseUser | null;
  isSyncing?: boolean;
  onUserChange?: (user: FirebaseUser | null) => void;
  onUpdatePlayer?: (updated: { name?: string }) => void;
  onManualSync?: () => void;
  onSignOut?: () => Promise<void>;
  onSuccessClose?: () => void;
  onRequireVerification?: (user: FirebaseUser, reason?: string) => void;
}

type AuthMode = 'signin' | 'signup' | 'forgot_password';

export const AuthCard: React.FC<AuthCardProps> = ({
  currentUser,
  isSyncing = false,
  onUserChange,
  onUpdatePlayer,
  onManualSync,
  onSignOut,
  onSuccessClose,
  onRequireVerification,
}) => {
  // Mode: Sign In (Email+Password) vs Sign Up (Email+Password) vs Forgot Password
  const [authMode, setAuthMode] = useState<AuthMode>('signin');

  // Form Fields
  const [name, setName] = useState<string>('');
  const [email, setEmail] = useState<string>('');
  const [password, setPassword] = useState<string>('');
  const [showPassword, setShowPassword] = useState<boolean>(false);

  // State flags & feedback
  const [loading, setLoading] = useState<boolean>(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);

  // Handle Google 1-Tap Sign In
  const handleGoogleSignIn = async (forceRedirect = false) => {
    if (loading) return;
    try {
      soundManager.playTap();
      setLoading(true);
      setErrorMsg(null);
      setSuccessMsg(null);
      const user = await signInWithGoogle(forceRedirect);
      if (user) {
        if (onUserChange) {
          onUserChange(user);
        }
        soundManager.playCorrect();
        setSuccessMsg('Signed in with Google successfully!');
        if (onSuccessClose) {
          setTimeout(onSuccessClose, 1000);
        }
      } else if (safeGetSessionStorage('vclash_auth_redirect_pending') === '1') {
        setSuccessMsg('Connecting to Google Sign-In...');
      }
    } catch (err: any) {
      console.warn('Google Sign-In notice:', err);
      setErrorMsg(getFriendlyAuthErrorMessage(err));
    } finally {
      if (safeGetSessionStorage('vclash_auth_redirect_pending') !== '1') {
        setLoading(false);
      }
    }
  };

  // Handle Sign In with Email & Password (for returning users)
  const handleEmailSignIn = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!email.trim() || !password) {
      setErrorMsg('Please enter both your email address and password.');
      return;
    }

    try {
      soundManager.playTap();
      setLoading(true);
      setErrorMsg(null);
      setSuccessMsg(null);
      
      const user = await signInWithEmailPassword(email.trim().toLowerCase(), password);
      if (onUserChange) {
        onUserChange(user);
      }
      soundManager.playCorrect();
      setSuccessMsg('Welcome back! Signed in successfully.');
      if (onSuccessClose) {
        setTimeout(onSuccessClose, 1000);
      }
    } catch (err: any) {
      if (!isExpectedAuthError(err)) {
        console.error('Email Sign-In Error:', { code: err?.code || 'unknown', message: err?.message || String(err) });
      }
      setErrorMsg(getFriendlyAuthErrorMessage(err));
    } finally {
      setLoading(false);
    }
  };

  // Direct Sign Up with Email & Password (no OTP required)
  const handleDirectSignUp = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanEmail = email.trim().toLowerCase();
    
    const nameValidation = validateAspirantName(name);
    if (!nameValidation.isValid) {
      setErrorMsg(nameValidation.error || 'Please enter a valid aspirant name.');
      return;
    }
    const emailValidation = validateProperEmail(cleanEmail);
    if (!emailValidation.isValid) {
      setErrorMsg(emailValidation.error || 'Please enter a valid email address.');
      return;
    }
    if (password.length < 6) {
      setErrorMsg('Password must be at least 6 characters long.');
      return;
    }

    try {
      soundManager.playTap();
      setLoading(true);
      setErrorMsg(null);
      setSuccessMsg(null);

      // Create Firebase user directly
      const user = await registerWithEmailPassword(cleanEmail, password, name.trim());
      if (onUpdatePlayer) {
        onUpdatePlayer({ name: name.trim() });
      }
      if (onUserChange) {
        onUserChange(user);
      }

      soundManager.playCorrect();
      if (needsEmailVerification(user)) {
        setSuccessMsg(
          `Account created! We sent a verification link to ${cleanEmail}. Please check your inbox or Spam folder.`
        );
        if (onRequireVerification) {
          setTimeout(() => {
            onRequireVerification(user);
          }, 400);
        } else if (onSuccessClose) {
          setTimeout(onSuccessClose, 1200);
        }
      } else {
        setSuccessMsg(`Welcome to VocabClash, ${name.trim()}! Account created successfully.`);
        if (onSuccessClose) {
          setTimeout(onSuccessClose, 1200);
        }
      }
    } catch (err: any) {
      if (!isExpectedAuthError(err)) {
        console.error('Email Sign Up Error:', { code: err?.code || 'unknown', message: err?.message || String(err) });
      }
      setErrorMsg(getFriendlyAuthErrorMessage(err));
    } finally {
      setLoading(false);
    }
  };

  // Handle Forgot Password Reset Email
  const handlePasswordReset = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanEmail = email.trim().toLowerCase();
    const emailValidation = validateProperEmail(cleanEmail);
    if (!emailValidation.isValid) {
      setErrorMsg(emailValidation.error || 'Please enter a valid email address to receive the password reset link.');
      return;
    }

    try {
      soundManager.playTap();
      setLoading(true);
      setErrorMsg(null);
      await sendPasswordReset(cleanEmail);
      soundManager.playCorrect();
      setSuccessMsg(`Password reset link sent to ${cleanEmail}! Please check your Inbox and Spam/Junk folder, then click the link to reset your password.`);
    } catch (err: any) {
      if (!isExpectedAuthError(err)) {
        console.error('Password reset error:', { code: err?.code || 'unknown', message: err?.message || String(err) });
      }
      setErrorMsg(getFriendlyAuthErrorMessage(err));
    } finally {
      setLoading(false);
    }
  };

  // Sign out
  const handleSignOut = async () => {
    try {
      soundManager.playTap();
      setLoading(true);
      if (onSignOut) {
        await Promise.race([
          onSignOut(),
          new Promise(r => setTimeout(r, 1200))
        ]);
      } else {
        await logOut();
        if (onUserChange) {
          onUserChange(null);
        }
      }
    } catch (err: any) {
      console.error('Sign Out Error:', err);
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="bg-white border border-[#E5E0D8] shadow-[0_1px_3px_rgba(15,23,42,0.04)] dark:bg-[#181B22] dark:border-[#272B36] rounded-2xl dark:rounded-xl p-3.5 sm:p-4 space-y-3 dark:shadow-none">
      {/* Top Header info */}
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-2.5">
          <div className="w-10 h-10 rounded-lg dark:rounded-lg bg-[#EFF6FF] border border-[#BFDBFE] text-[#0051AF] dark:bg-[#3A190A] dark:border-[#8A4423] dark:text-[#FB923C] flex items-center justify-center shrink-0">
            <Cloud className="w-5 h-5" />
          </div>
          <div>
            <div className="flex items-center gap-1.5 flex-wrap">
              <span className="text-[15px] dark:text-sm font-semibold text-[#111318] dark:text-white">Aspirant Cloud Sync</span>
              {currentUser ? (
                needsEmailVerification(currentUser) ? (
                  <span className="text-[10px] bg-[#FEF3C7] text-[#B45309] border border-[#FDE68A] rounded-full dark:bg-[#3A190A] dark:text-[#FBBF24] dark:border-[#8A4423] px-2 py-0.5 font-semibold flex items-center gap-1">
                    <AlertCircle className="w-2.5 h-2.5" />
                    Unverified
                  </span>
                ) : (
                  <span className="text-[10px] bg-[#F0FDFA] text-[#0F766E] border border-[#99F6E4] rounded-full dark:bg-[#111318] dark:text-white dark:border-[#3E4454] px-2 py-0.5 font-semibold flex items-center gap-1">
                    <ShieldCheck className="w-2.5 h-2.5 hidden dark:inline-block dark:text-[#FB923C]" />
                    Synced
                  </span>
                )
              ) : (
                <span className="text-[10px] bg-[#FEF3C7] text-[#B45309] border border-[#FDE68A] rounded-full dark:bg-[#3A190A] dark:text-[#FB923C] dark:border-[#8A4423] px-2 py-0.5 font-semibold">
                  Guest Mode
                </span>
              )}
            </div>
            <p className="text-xs dark:text-[11px] text-[#374151] dark:text-[#9CA3AF] mt-0.5">
              {currentUser
                ? `Logged in as ${extractCleanUserName(currentUser.displayName, currentUser.email)}`
                : 'Sign in or register directly to protect your rank & streak.'}
            </p>
          </div>
        </div>
      </div>

      {/* Alert Banners */}
      {errorMsg && (
        <div className="bg-[#FEF2F2] border border-[#FCA5A5] text-[#93000A] dark:bg-[#331517] dark:border-[#DC2626] dark:text-[#FECACA] text-[11px] p-2.5 rounded-xl animate-fadeIn space-y-2">
          <div className="flex items-start gap-1.5">
            <AlertCircle className="w-3.5 h-3.5 text-[#B91C1C] dark:text-[#F87171] shrink-0 mt-0.5" />
            <span className="leading-tight">{errorMsg}</span>
          </div>
          {(errorMsg.toLowerCase().includes('popup') || errorMsg.toLowerCase().includes('domain') || errorMsg.toLowerCase().includes('browser') || errorMsg.toLowerCase().includes('dismissed') || errorMsg.toLowerCase().includes('storage')) && (
            <div className="pt-1.5 border-t border-[#FCA5A5] dark:border-[#DC2626]/50 flex flex-wrap items-center justify-between gap-1.5">
              <button
                type="button"
                onClick={() => handleGoogleSignIn(true)}
                className="text-[10px] bg-[#C2410C] hover:bg-[#9A3412] dark:bg-[#C2410C] dark:hover:bg-[#D94E14] text-white font-bold px-2.5 py-1 rounded-lg flex items-center gap-1 transition-all active:scale-95 cursor-pointer"
              >
                <span>Try Google Full Redirect</span>
              </button>
              <a
                href={window.location.href}
                target="_blank"
                rel="noreferrer"
                className="text-[10px] bg-[#B91C1C] hover:bg-[#93000A] dark:bg-[#991B1B] dark:hover:bg-[#7F1D1D] text-white font-bold px-2.5 py-1 rounded-lg flex items-center gap-1 transition-all"
              >
                <span>Open in Tab</span>
                <ExternalLink className="w-2.5 h-2.5" />
              </a>
            </div>
          )}
        </div>
      )}

      {successMsg && (
        <div className="bg-[#F0FDFA] border border-[#99F6E4] text-[#003733] dark:bg-[#0D2C28] dark:border-[#14B8A6] dark:text-[#CCFBF1] text-[11px] p-2.5 rounded-xl animate-fadeIn flex items-center gap-1.5">
          <CheckCircle2 className="w-3.5 h-3.5 text-[#0F766E] dark:text-[#2DD4BF] shrink-0" />
          <span className="leading-tight">{successMsg}</span>
        </div>
      )}

      {/* Authenticated View */}
      {currentUser ? (
        <div className="space-y-2 pt-0.5">
          <div className="flex items-center justify-between gap-2 text-xs bg-[#FAF8F5] dark:bg-[#111318] p-2.5 dark:p-3 rounded-xl dark:rounded-lg border border-[#F3EFE9] dark:border-[#272B36]">
            <div className="flex items-center gap-2.5 overflow-hidden min-w-0">
              {currentUser.photoURL ? (
                <img
                  src={currentUser.photoURL}
                  alt="avatar"
                  className="w-9 h-9 rounded-full border border-[#C2410C]/40 dark:border-[#8A4423] shrink-0 object-cover"
                  referrerPolicy="no-referrer"
                />
              ) : (
                <div className="w-9 h-9 rounded-full bg-[#C2410C] dark:bg-[#C2410C] dark:border dark:border-[#8A4423] text-white flex items-center justify-center text-xs font-bold shrink-0 shadow-xs dark:shadow-none">
                  {extractCleanUserName(currentUser.displayName, currentUser.email).charAt(0).toUpperCase()}
                </div>
              )}
              <div className="truncate min-w-0">
                <div className="text-xs dark:text-[13px] text-[#111318] dark:text-white font-semibold truncate flex items-center gap-1">
                  <span className="truncate">{extractCleanUserName(currentUser.displayName, currentUser.email)}</span>
                  {currentUser.emailVerified && (
                    <span title="Email Verified" className="shrink-0">
                      <ShieldCheck className="w-3.5 h-3.5 text-[#0F766E] dark:text-[#FB923C]" />
                    </span>
                  )}
                </div>
                <div className="text-[10px] dark:text-[11px] text-[#374151] dark:text-[#9CA3AF] font-mono truncate">
                  {currentUser.email || 'Cloud Account Active'}
                </div>
                {needsEmailVerification(currentUser) && onRequireVerification && (
                  <button
                    type="button"
                    onClick={() => {
                      soundManager.playTap();
                      onRequireVerification(currentUser);
                    }}
                    className="mt-1 inline-flex items-center gap-1 text-[10px] font-bold text-[#B45309] hover:text-[#92400E] dark:text-[#FB923C] dark:hover:text-[#FDBA74] underline cursor-pointer"
                  >
                    <Mail className="w-2.5 h-2.5" />
                    <span>Verify Email Address</span>
                  </button>
                )}
              </div>
            </div>

            <div className="flex items-center gap-1.5 shrink-0">
              {onManualSync && (
                <button
                  onClick={() => {
                    soundManager.playTap();
                    onManualSync();
                  }}
                  disabled={isSyncing}
                  className="w-8 h-8 dark:w-9 dark:h-9 p-1.5 rounded-lg bg-white hover:bg-[#F3EFE9] text-[#374151] border border-[#E5E0D8] dark:bg-[#181B22] dark:hover:bg-[#222630] dark:text-[#D1D5DB] dark:hover:text-white dark:border-[#272B36] text-[10px] font-medium flex items-center justify-center gap-1 active:scale-95 transition-all cursor-pointer"
                  title="Force Cloud Sync"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${isSyncing ? 'animate-spin text-[#C2410C] dark:text-[#FB923C]' : ''}`} />
                </button>
              )}
              <button
                onClick={handleSignOut}
                disabled={loading}
                className="px-2.5 dark:px-3 py-1.5 dark:py-2 rounded-lg bg-[#FEF2F2] hover:bg-[#FEE2E2] border border-[#FCA5A5] text-[#B91C1C] dark:bg-[#3A190A] dark:hover:bg-[#4D220E] dark:border-[#8A4423] dark:text-white text-[11px] font-semibold flex items-center gap-1.5 active:scale-95 transition-all cursor-pointer"
              >
                <LogOut className="w-3 h-3 dark:text-[#FB923C]" />
                <span>Sign Out</span>
              </button>
            </div>
          </div>
        </div>
      ) : (
        /* Unauthenticated View: Direct Tabbed Email Auth */
        <div className="space-y-3 pt-1">
          {/* Mode Switcher Tabs */}
          <div className="grid grid-cols-2 bg-[#F3EFE9] dark:bg-[#111318] p-0.5 rounded-xl border border-[#E5E0D8] dark:border-[#272B36] text-xs">
            <button
              type="button"
              onClick={() => {
                soundManager.playTap();
                setAuthMode('signin');
                setErrorMsg(null);
                setSuccessMsg(null);
              }}
              className={`py-1.5 text-xs font-bold rounded-lg transition-all cursor-pointer border ${
                authMode === 'signin'
                  ? 'bg-white text-[#C2410C] border-[#E5E0D8] shadow-xs dark:bg-[#C2410C] dark:text-white dark:border-transparent dark:shadow-none'
                  : 'border-transparent text-[#374151] hover:text-[#111318] dark:text-[#9CA3AF] dark:hover:text-white'
              }`}
            >
              Sign In
            </button>
            <button
              type="button"
              onClick={() => {
                soundManager.playTap();
                setAuthMode('signup');
                setErrorMsg(null);
                setSuccessMsg(null);
              }}
              className={`py-1.5 text-xs font-bold rounded-lg transition-all flex items-center justify-center gap-1 cursor-pointer border ${
                authMode === 'signup'
                  ? 'bg-white text-[#C2410C] border-[#E5E0D8] shadow-xs dark:bg-[#C2410C] dark:text-white dark:border-transparent dark:shadow-none'
                  : 'border-transparent text-[#374151] hover:text-[#111318] dark:text-[#9CA3AF] dark:hover:text-white'
              }`}
            >
              <span>Sign Up</span>
            </button>
          </div>

          {/* TAB 1: SIGN IN (Email & Password for existing accounts) */}
          {authMode === 'signin' && (
            <form onSubmit={handleEmailSignIn} onKeyDown={e => e.stopPropagation()} className="space-y-2.5">
              <div className="space-y-2">
                {/* Email input */}
                <div className="relative">
                  <div className="absolute inset-y-0 left-0 pl-2.5 flex items-center pointer-events-none text-[#6B7280] dark:text-[#9CA3AF]">
                    <Mail className="w-3.5 h-3.5" />
                  </div>
                  <input
                    type="email"
                    required
                    value={email}
                    onChange={e => setEmail(e.target.value)}
                    placeholder="Email address"
                    className="w-full bg-white dark:bg-[#111318] border border-[#E5E0D8] dark:border-[#272B36] rounded-xl pl-8 pr-3 py-2 text-xs text-[#111318] dark:text-white placeholder-[#6B7280] dark:placeholder-[#9CA3AF] focus:outline-none focus:border-[#C2410C] focus:ring-1 focus:ring-[#C2410C]/20 dark:focus:border-[#8A4423] dark:focus:ring-[#FB923C]/20 transition-all font-mono"
                  />
                </div>

                {/* Password input */}
                <div className="relative">
                  <div className="absolute inset-y-0 left-0 pl-2.5 flex items-center pointer-events-none text-[#6B7280] dark:text-[#9CA3AF]">
                    <Lock className="w-3.5 h-3.5" />
                  </div>
                  <input
                    type={showPassword ? 'text' : 'password'}
                    required
                    value={password}
                    onChange={e => setPassword(e.target.value)}
                    placeholder="Password"
                    className="w-full bg-white dark:bg-[#111318] border border-[#E5E0D8] dark:border-[#272B36] rounded-xl pl-8 pr-8 py-2 text-xs text-[#111318] dark:text-white placeholder-[#6B7280] dark:placeholder-[#9CA3AF] focus:outline-none focus:border-[#C2410C] focus:ring-1 focus:ring-[#C2410C]/20 dark:focus:border-[#8A4423] dark:focus:ring-[#FB923C]/20 transition-all"
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword(!showPassword)}
                    className="absolute inset-y-0 right-0 pr-2.5 flex items-center text-[#6B7280] hover:text-[#111318] dark:text-[#9CA3AF] dark:hover:text-white cursor-pointer"
                  >
                    {showPassword ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                  </button>
                </div>
              </div>

              {/* Forgot password link */}
              <div className="flex justify-end">
                <button
                  type="button"
                  onClick={() => {
                    soundManager.playTap();
                    setAuthMode('forgot_password');
                    setErrorMsg(null);
                    setSuccessMsg(null);
                  }}
                  className="text-[10px] text-[#0051AF] hover:text-[#003D87] dark:text-[#FB923C] dark:hover:text-white font-semibold transition-colors cursor-pointer"
                >
                  Forgot password?
                </button>
              </div>

              {/* Submit Email Login */}
              <button
                type="submit"
                disabled={loading}
                className="w-full bg-[#C2410C] hover:bg-[#9A3412] dark:bg-[#C2410C] dark:hover:bg-[#D94E14] text-white font-bold py-2 px-3 rounded-xl text-xs flex items-center justify-center gap-1.5 shadow-sm dark:shadow-none active:scale-98 transition-all disabled:opacity-50 cursor-pointer"
              >
                {loading ? (
                  <Loader2 className="w-4 h-4 animate-spin text-white" />
                ) : (
                  <>
                    <KeyRound className="w-3.5 h-3.5" />
                    <span>Sign In with Email</span>
                  </>
                )}
              </button>
            </form>
          )}

          {/* TAB 2: SIGN UP (Direct registration with Name, Email & Password) */}
          {authMode === 'signup' && (
            <form onSubmit={handleDirectSignUp} onKeyDown={e => e.stopPropagation()} className="space-y-2.5 animate-fadeIn">
              <div className="space-y-2">
                {/* Name */}
                <div className="relative">
                  <div className="absolute inset-y-0 left-0 pl-2.5 flex items-center pointer-events-none text-[#6B7280] dark:text-[#9CA3AF]">
                    <UserIcon className="w-3.5 h-3.5" />
                  </div>
                  <input
                    type="text"
                    required
                    value={name}
                    onChange={e => setName(e.target.value)}
                    placeholder="Aspirant Full Name"
                    className="w-full bg-white dark:bg-[#111318] border border-[#E5E0D8] dark:border-[#272B36] rounded-xl pl-8 pr-3 py-2 text-xs text-[#111318] dark:text-white placeholder-[#6B7280] dark:placeholder-[#9CA3AF] focus:outline-none focus:border-[#C2410C] focus:ring-1 focus:ring-[#C2410C]/20 dark:focus:border-[#8A4423] dark:focus:ring-[#FB923C]/20 transition-all font-semibold"
                  />
                </div>

                {/* Email */}
                <div className="space-y-1">
                  <div className="relative">
                    <div className="absolute inset-y-0 left-0 pl-2.5 flex items-center pointer-events-none text-[#6B7280] dark:text-[#9CA3AF]">
                      <Mail className="w-3.5 h-3.5" />
                    </div>
                    <input
                      type="email"
                      required
                      value={email}
                      onChange={e => setEmail(e.target.value)}
                      placeholder="yourname@gmail.com"
                      className="w-full bg-white dark:bg-[#111318] border border-[#E5E0D8] dark:border-[#272B36] rounded-xl pl-8 pr-3 py-2 text-xs text-[#111318] dark:text-white placeholder-[#6B7280] dark:placeholder-[#9CA3AF] focus:outline-none focus:border-[#C2410C] focus:ring-1 focus:ring-[#C2410C]/20 dark:focus:border-[#8A4423] dark:focus:ring-[#FB923C]/20 transition-all font-mono"
                    />
                  </div>

                  {/* Domain Quick Chips if typing prefix */}
                  {email && !email.includes('@') && (
                    <div className="flex flex-wrap gap-1 pt-0.5">
                      {COMMON_AUTOCOMPLETE_DOMAINS.slice(0, 3).map(dom => (
                        <button
                          key={dom}
                          type="button"
                          onClick={() => setEmail(`${email.trim()}@${dom}`)}
                          className="px-1.5 py-0.5 rounded bg-[#EFF6FF] hover:bg-[#DBEAFE] border border-[#BFDBFE] text-[#0051AF] dark:bg-[#3A190A] dark:hover:bg-[#4A210D] dark:border-[#8A4423] text-[10px] dark:text-[#FB923C] font-mono transition-colors cursor-pointer"
                        >
                          @{dom}
                        </button>
                      ))}
                    </div>
                  )}
                </div>

                {/* Password */}
                <div className="relative">
                  <div className="absolute inset-y-0 left-0 pl-2.5 flex items-center pointer-events-none text-[#6B7280] dark:text-[#9CA3AF]">
                    <Lock className="w-3.5 h-3.5" />
                  </div>
                  <input
                    type={showPassword ? 'text' : 'password'}
                    required
                    minLength={6}
                    value={password}
                    onChange={e => setPassword(e.target.value)}
                    placeholder="Create Password (min 6 chars)"
                    className="w-full bg-white dark:bg-[#111318] border border-[#E5E0D8] dark:border-[#272B36] rounded-xl pl-8 pr-8 py-2 text-xs text-[#111318] dark:text-white placeholder-[#6B7280] dark:placeholder-[#9CA3AF] focus:outline-none focus:border-[#C2410C] focus:ring-1 focus:ring-[#C2410C]/20 dark:focus:border-[#8A4423] dark:focus:ring-[#FB923C]/20 transition-all"
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword(!showPassword)}
                    className="absolute inset-y-0 right-0 pr-2.5 flex items-center text-[#6B7280] hover:text-[#111318] dark:text-[#9CA3AF] dark:hover:text-white cursor-pointer"
                  >
                    {showPassword ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                  </button>
                </div>
              </div>

              {/* Direct Sign Up Action Button */}
              <button
                type="submit"
                disabled={loading}
                className="w-full bg-[#0F766E] hover:bg-[#005650] dark:bg-[#0F766E] dark:hover:bg-[#0D9488] text-white font-bold py-2.5 px-3 rounded-xl text-xs flex items-center justify-center gap-1.5 shadow-sm dark:shadow-none active:scale-98 transition-all disabled:opacity-50 cursor-pointer"
              >
                {loading ? (
                  <Loader2 className="w-4 h-4 animate-spin text-white" />
                ) : (
                  <>
                    <UserPlus className="w-4 h-4" />
                    <span>Create Account Instantly</span>
                  </>
                )}
              </button>
            </form>
          )}

          {/* TAB 3: FORGOT PASSWORD */}
          {authMode === 'forgot_password' && (
            <form onSubmit={handlePasswordReset} onKeyDown={e => e.stopPropagation()} className="space-y-2.5 animate-fadeIn">
              <div className="space-y-1 text-center">
                <div className="text-xs font-bold text-[#111318] dark:text-white">Reset Your Password</div>
                <div className="text-[10px] text-[#374151] dark:text-[#9CA3AF]">
                  Enter your registered email to receive a password reset link.
                </div>
              </div>

              <div className="relative">
                <div className="absolute inset-y-0 left-0 pl-2.5 flex items-center pointer-events-none text-[#6B7280] dark:text-[#9CA3AF]">
                  <Mail className="w-3.5 h-3.5" />
                </div>
                <input
                  type="email"
                  required
                  value={email}
                  onChange={e => setEmail(e.target.value)}
                  placeholder="Your registered email"
                  className="w-full bg-white dark:bg-[#111318] border border-[#E5E0D8] dark:border-[#272B36] rounded-xl pl-8 pr-3 py-2 text-xs text-[#111318] dark:text-white placeholder-[#6B7280] dark:placeholder-[#9CA3AF] focus:outline-none focus:border-[#C2410C] focus:ring-1 focus:ring-[#C2410C]/20 dark:focus:border-[#8A4423] dark:focus:ring-[#FB923C]/20 transition-all font-mono"
                />
              </div>

              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={() => setAuthMode('signin')}
                  className="flex-1 bg-[#F3EFE9] hover:bg-[#EAE3D8] text-[#111318] border border-[#E5E0D8] dark:bg-[#111318] dark:hover:bg-[#222630] dark:text-[#D1D5DB] dark:border-[#272B36] font-bold py-2 rounded-xl text-xs cursor-pointer"
                >
                  Back to Sign In
                </button>
                <button
                  type="submit"
                  disabled={loading}
                  className="flex-1 bg-[#C2410C] hover:bg-[#9A3412] dark:bg-[#C2410C] dark:hover:bg-[#D94E14] text-white font-bold py-2 rounded-xl text-xs flex items-center justify-center gap-1 cursor-pointer"
                >
                  {loading ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : 'Send Reset Link'}
                </button>
              </div>
            </form>
          )}

          {/* Social Divider */}
          <div className="relative py-1">
            <div className="absolute inset-0 flex items-center">
              <div className="w-full border-t border-[#E5E0D8] dark:border-[#272B36]"></div>
            </div>
            <div className="relative flex justify-center text-[10px] uppercase font-bold tracking-wider">
              <span className="bg-white dark:bg-[#181B22] px-2 text-[#6B7280] dark:text-[#9CA3AF]">Or continue with</span>
            </div>
          </div>

          {/* 1-Tap Google Sign In */}
          <div className="space-y-1.5">
            <button
              type="button"
              onClick={() => handleGoogleSignIn(false)}
              disabled={loading}
              className="w-full bg-white hover:bg-[#FAF8F5] border border-[#E5E0D8] text-[#111318] dark:border-transparent dark:bg-white dark:hover:bg-[#F3F4F6] dark:text-[#0A0B0E] font-bold py-2.5 px-3 rounded-xl text-xs flex items-center justify-center gap-2 shadow-xs dark:shadow-none transition-all active:scale-98 cursor-pointer"
            >
              {loading ? (
                <Loader2 className="w-4 h-4 animate-spin text-slate-800" />
              ) : (
                <>
                  <svg className="w-4 h-4" viewBox="0 0 24 24">
                    <path
                      fill="#4285F4"
                      d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09z"
                    />
                    <path
                      fill="#34A853"
                      d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z"
                    />
                    <path
                      fill="#FBBC05"
                      d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.06H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.94l2.85-2.22.81-.63z"
                    />
                    <path
                      fill="#EA4335"
                      d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.06l3.66 2.84c.87-2.6 3.3-4.52 6.16-4.52z"
                    />
                  </svg>
                  <span>Continue with Google</span>
                </>
              )}
            </button>
          </div>
        </div>
      )}
    </div>
  );
};
