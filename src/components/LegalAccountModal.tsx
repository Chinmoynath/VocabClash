import React, { useState } from 'react';
import {
  X,
  Shield,
  FileText,
  Info,
  Mail,
  Trash2,
  LogOut,
  ChevronRight,
  ArrowLeft,
  AlertTriangle,
  Loader2,
  ExternalLink,
  CheckCircle2,
} from 'lucide-react';
import { User as FirebaseUser } from 'firebase/auth';
import { deleteUserAccountAndData } from '../services/firebaseService';
import { soundManager } from '../utils/audio';
import { useTheme } from '../contexts/ThemeContext';

interface LegalAccountModalProps {
  currentUser: FirebaseUser | null;
  onClose: () => void;
  onSignOut: () => void;
  onAccountDeleted: () => void;
  initialTab?: 'menu' | 'privacy' | 'terms' | 'about' | 'contact' | 'delete';
}

export const LegalAccountModal: React.FC<LegalAccountModalProps> = ({
  currentUser,
  onClose,
  onSignOut,
  onAccountDeleted,
  initialTab = 'menu',
}) => {
  const { isDark } = useTheme();
  const [currentView, setCurrentView] = useState<'menu' | 'privacy' | 'terms' | 'about' | 'contact' | 'delete'>(initialTab);

  // Delete account state
  const [deleteStep, setDeleteStep] = useState<'warn' | 'confirm' | 'password' | 'deleting' | 'success'>('warn');
  const [password, setPassword] = useState('');
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const [isDeleting, setIsDeleting] = useState(false);

  const handleExecuteDelete = async () => {
    if (!currentUser) return;
    setIsDeleting(true);
    setDeleteError(null);
    try {
      const res = await deleteUserAccountAndData(currentUser, password || undefined);
      if (res.success) {
        setDeleteStep('success');
        soundManager.playCorrect();
        setTimeout(() => {
          onAccountDeleted();
        }, 1800);
      } else if (res.requiresReauth) {
        setDeleteStep('password');
        setDeleteError(res.error || 'Recent login required. Enter password to confirm.');
      } else {
        setDeleteError(res.error || 'Failed to delete account. Please try again.');
      }
    } catch (e: any) {
      setDeleteError(e?.message || 'Error occurred while deleting account.');
    } finally {
      setIsDeleting(false);
    }
  };

  const headingText = isDark ? 'text-[#F8FAFC]' : 'text-[#111318]';
  const bodyText = isDark ? 'text-[#94A3B8]' : 'text-[#374151]';
  const subCardClass = isDark
    ? 'bg-[#171B24] border-[#262C3A]'
    : 'bg-[#FAF8F5] border-[#E5E0D8]';
  const linkClass = isDark ? 'text-[#38BDF8]' : 'text-[#0051AF]';
  const emailAccent = isDark ? 'text-amber-400' : 'text-[#B45309]';

  return (
    <div
      className={`fixed inset-0 z-[60] flex items-center justify-center p-3 sm:p-4 backdrop-blur-md animate-fadeIn ${
        isDark ? 'bg-black/75' : 'bg-slate-900/50'
      }`}
      onClick={onClose}
    >
      <div
        className={`rounded-3xl w-full max-w-md overflow-hidden flex flex-col max-h-[90vh] transition-colors ${
          isDark
            ? 'bg-[#12151C] border border-[#1F2430] text-[#F8FAFC] shadow-[0_20px_48px_rgba(0,0,0,0.65)]'
            : 'bg-white border border-[#E5E0D8] text-[#111318] shadow-[0_14px_34px_rgba(15,23,42,0.12)]'
        }`}
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div
          className={`px-5 py-4 border-b flex items-center justify-between shrink-0 ${
            isDark
              ? 'border-[#1F2430] bg-[#12151C]'
              : 'border-[#E5E0D8] bg-white'
          }`}
        >
          <div className="flex items-center gap-2">
            {currentView !== 'menu' && (
              <button
                type="button"
                onClick={() => {
                  soundManager.playTap();
                  setCurrentView('menu');
                  setDeleteStep('warn');
                  setDeleteError(null);
                }}
                className={`w-7 h-7 rounded-lg border flex items-center justify-center mr-1 cursor-pointer transition-colors ${
                  isDark
                    ? 'bg-[#171B24] hover:bg-[#1E2430] text-[#CBD5E1] border-[#262C3A]'
                    : 'bg-[#FAF8F5] hover:bg-[#F3EFE9] text-[#374151] border-[#E5E0D8]'
                }`}
                title="Back"
              >
                <ArrowLeft className="w-4 h-4" />
              </button>
            )}
            <div
              className={`w-8 h-8 rounded-xl border flex items-center justify-center ${
                isDark
                  ? 'bg-amber-500/15 border-amber-400/40 text-amber-400'
                  : 'bg-[#FEF3C7] border-[#FDE68A] text-[#B45309]'
              }`}
            >
              <Shield className="w-4 h-4" />
            </div>
            <div>
              <h2 className={`text-base font-black leading-tight ${headingText}`}>
                {currentView === 'menu' && 'Legal & Account'}
                {currentView === 'privacy' && 'Privacy Policy'}
                {currentView === 'terms' && 'Terms of Service'}
                {currentView === 'about' && 'About VocabClash'}
                {currentView === 'contact' && 'Contact & Support'}
                {currentView === 'delete' && 'Delete Account'}
              </h2>
              <p className={`text-[11px] ${isDark ? 'text-[#94A3B8]' : 'text-[#6B7280]'}`}>
                VocabClash • Independent Educational Platform
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={() => {
              soundManager.playTap();
              onClose();
            }}
            aria-label="Close legal and account modal"
            className={`w-8 h-8 rounded-full border flex items-center justify-center transition-colors cursor-pointer ${
              isDark
                ? 'bg-[#171B24] hover:bg-[#1E2430] text-[#94A3B8] hover:text-white border-[#262C3A]'
                : 'bg-[#FAF8F5] hover:bg-[#F3EFE9] text-[#374151] hover:text-[#111318] border-[#E5E0D8]'
            }`}
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Modal Body */}
        <div className="p-4 sm:p-5 overflow-y-auto space-y-3 flex-1">
          {/* MENU VIEW */}
          {currentView === 'menu' && (
            <div className="space-y-4">
              <div className="space-y-2">
                <button
                  type="button"
                  onClick={() => {
                    soundManager.playTap();
                    setCurrentView('privacy');
                  }}
                  className={`w-full border rounded-2xl p-3.5 flex items-center justify-between text-left transition-all active:scale-[0.99] cursor-pointer ${
                    isDark
                      ? 'bg-[#171B24] hover:bg-[#1E2430] border-[#262C3A]'
                      : 'bg-[#FAF8F5] hover:bg-[#EFF6FF]/60 border-[#E5E0D8]'
                  }`}
                >
                  <div className="flex items-center gap-3">
                    <div
                      className={`w-8 h-8 rounded-xl border flex items-center justify-center ${
                        isDark
                          ? 'bg-sky-500/10 border-sky-500/30 text-sky-400'
                          : 'bg-[#EFF6FF] border-[#BFDBFE] text-[#0051AF]'
                      }`}
                    >
                      <Shield className="w-4 h-4" />
                    </div>
                    <div>
                      <div className={`text-xs font-bold ${headingText}`}>Privacy Policy</div>
                      <div className={`text-[11px] ${isDark ? 'text-[#94A3B8]' : 'text-[#6B7280]'}`}>
                        Data usage, analytics &amp; advertising disclosure
                      </div>
                    </div>
                  </div>
                  <ChevronRight className={`w-4 h-4 ${isDark ? 'text-[#64748B]' : 'text-[#94A3B8]'}`} />
                </button>

                <button
                  type="button"
                  onClick={() => {
                    soundManager.playTap();
                    setCurrentView('terms');
                  }}
                  className={`w-full border rounded-2xl p-3.5 flex items-center justify-between text-left transition-all active:scale-[0.99] cursor-pointer ${
                    isDark
                      ? 'bg-[#171B24] hover:bg-[#1E2430] border-[#262C3A]'
                      : 'bg-[#FAF8F5] hover:bg-[#EFF6FF]/60 border-[#E5E0D8]'
                  }`}
                >
                  <div className="flex items-center gap-3">
                    <div
                      className={`w-8 h-8 rounded-xl border flex items-center justify-center ${
                        isDark
                          ? 'bg-amber-500/10 border-amber-500/30 text-amber-400'
                          : 'bg-[#FEF3C7] border-[#FDE68A] text-[#B45309]'
                      }`}
                    >
                      <FileText className="w-4 h-4" />
                    </div>
                    <div>
                      <div className={`text-xs font-bold ${headingText}`}>Terms of Service</div>
                      <div className={`text-[11px] ${isDark ? 'text-[#94A3B8]' : 'text-[#6B7280]'}`}>
                        Fair play rules &amp; educational guidelines
                      </div>
                    </div>
                  </div>
                  <ChevronRight className={`w-4 h-4 ${isDark ? 'text-[#64748B]' : 'text-[#94A3B8]'}`} />
                </button>

                <button
                  type="button"
                  onClick={() => {
                    soundManager.playTap();
                    setCurrentView('about');
                  }}
                  className={`w-full border rounded-2xl p-3.5 flex items-center justify-between text-left transition-all active:scale-[0.99] cursor-pointer ${
                    isDark
                      ? 'bg-[#171B24] hover:bg-[#1E2430] border-[#262C3A]'
                      : 'bg-[#FAF8F5] hover:bg-[#EFF6FF]/60 border-[#E5E0D8]'
                  }`}
                >
                  <div className="flex items-center gap-3">
                    <div
                      className={`w-8 h-8 rounded-xl border flex items-center justify-center ${
                        isDark
                          ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-400'
                          : 'bg-[#F0FDFA] border-[#99E2DB] text-[#0F766E]'
                      }`}
                    >
                      <Info className="w-4 h-4" />
                    </div>
                    <div>
                      <div className={`text-xs font-bold ${headingText}`}>About VocabClash</div>
                      <div className={`text-[11px] ${isDark ? 'text-[#94A3B8]' : 'text-[#6B7280]'}`}>
                        Platform mission &amp; exam coverage
                      </div>
                    </div>
                  </div>
                  <ChevronRight className={`w-4 h-4 ${isDark ? 'text-[#64748B]' : 'text-[#94A3B8]'}`} />
                </button>

                <button
                  type="button"
                  onClick={() => {
                    soundManager.playTap();
                    setCurrentView('contact');
                  }}
                  className={`w-full border rounded-2xl p-3.5 flex items-center justify-between text-left transition-all active:scale-[0.99] cursor-pointer ${
                    isDark
                      ? 'bg-[#171B24] hover:bg-[#1E2430] border-[#262C3A]'
                      : 'bg-[#FAF8F5] hover:bg-[#EFF6FF]/60 border-[#E5E0D8]'
                  }`}
                >
                  <div className="flex items-center gap-3">
                    <div
                      className={`w-8 h-8 rounded-xl border flex items-center justify-center ${
                        isDark
                          ? 'bg-purple-500/10 border-purple-500/30 text-purple-400'
                          : 'bg-[#F3E8FF] border-[#DDD6FE] text-[#6D28D9]'
                      }`}
                    >
                      <Mail className="w-4 h-4" />
                    </div>
                    <div>
                      <div className={`text-xs font-bold ${headingText}`}>Contact &amp; Support</div>
                      <div className={`text-[11px] ${isDark ? 'text-[#94A3B8]' : 'text-[#6B7280]'}`}>
                        support@vocabclash.in
                      </div>
                    </div>
                  </div>
                  <ChevronRight className={`w-4 h-4 ${isDark ? 'text-[#64748B]' : 'text-[#94A3B8]'}`} />
                </button>
              </div>

              {/* Account Section for Authenticated Users */}
              {currentUser && (
                <div className={`pt-2 border-t space-y-2 ${isDark ? 'border-[#1F2430]' : 'border-[#E5E0D8]'}`}>
                  <div className="text-[10px] font-bold uppercase tracking-wider px-1 text-[#6B7280]">
                    Account Actions ({currentUser.email || 'Logged In'})
                  </div>

                  <button
                    type="button"
                    onClick={() => {
                      soundManager.playTap();
                      onSignOut();
                      onClose();
                    }}
                    className={`w-full border rounded-2xl p-3 flex items-center justify-between text-left text-xs font-bold transition-colors cursor-pointer ${
                      isDark
                        ? 'bg-[#171B24] hover:bg-[#1E2430] border-[#262C3A] text-[#CBD5E1]'
                        : 'bg-[#FAF8F5] hover:bg-[#F3EFE9] border-[#E5E0D8] text-[#374151]'
                    }`}
                  >
                    <div className="flex items-center gap-2.5">
                      <LogOut className={`w-4 h-4 ${isDark ? 'text-[#94A3B8]' : 'text-[#6B7280]'}`} />
                      <span>Sign Out</span>
                    </div>
                    <ChevronRight className={`w-4 h-4 ${isDark ? 'text-[#64748B]' : 'text-[#94A3B8]'}`} />
                  </button>

                  <button
                    type="button"
                    onClick={() => {
                      soundManager.playTap();
                      setCurrentView('delete');
                      setDeleteStep('warn');
                    }}
                    className={`w-full border rounded-2xl p-3 flex items-center justify-between text-left text-xs font-bold transition-colors cursor-pointer ${
                      isDark
                        ? 'bg-rose-950/25 hover:bg-rose-950/45 border-rose-900/50 text-rose-400'
                        : 'bg-[#FEF2F2] hover:bg-[#FEE2E2] border-[#FCA5A5] text-[#B91C1C]'
                    }`}
                  >
                    <div className="flex items-center gap-2.5">
                      <Trash2 className="w-4 h-4" />
                      <span>Delete Account</span>
                    </div>
                    <ChevronRight className={`w-4 h-4 ${isDark ? 'text-rose-500/60' : 'text-[#DC2626]/60'}`} />
                  </button>
                </div>
              )}
            </div>
          )}

          {/* PRIVACY POLICY VIEW */}
          {currentView === 'privacy' && (
            <div className={`space-y-3.5 text-xs leading-relaxed pr-1 ${isDark ? 'text-[#CBD5E1]' : 'text-[#374151]'}`}>
              <div className={`flex items-center justify-between p-2.5 rounded-xl border shrink-0 ${subCardClass}`}>
                <span className={`text-[11px] ${bodyText}`}>Last updated: August 2026</span>
                <a
                  href="/privacy.html"
                  target="_blank"
                  rel="noreferrer"
                  className={`${linkClass} text-[11px] hover:underline flex items-center gap-1 font-semibold`}
                >
                  Web Page <ExternalLink className="w-3 h-3" />
                </a>
              </div>

              <div
                className={`border p-3 rounded-xl text-[11px] leading-normal ${
                  isDark
                    ? 'bg-[#0B2239]/70 border-[#1E3A5F] text-sky-200'
                    : 'bg-[#EFF6FF] border-[#BFDBFE] text-[#1E3A8A]'
                }`}
              >
                <strong className={`block mb-0.5 font-bold ${isDark ? 'text-[#7DD3FC]' : 'text-[#0051AF]'}`}>
                  Privacy Commitment
                </strong>
                VocabClash is committed to transparent data stewardship. We only collect the minimal account and gameplay data necessary to maintain your competitive ranking, study statistics, and cloud synchronization.
              </div>

              <div>
                <h4 className={`font-bold mb-0.5 text-xs ${headingText}`}>1. Information We Collect</h4>
                <p className={bodyText}>
                  When you register or sign in, we process basic profile credentials such as your email address, display name, profile avatar, and chosen target exam category. During gameplay, we store match history, League Points (LP), win streaks, accuracy metrics, and vocabulary items saved to your Mistake Vault.
                </p>
              </div>

              <div>
                <h4 className={`font-bold mb-0.5 text-xs ${headingText}`}>2. How We Use Your Data</h4>
                <p className={bodyText}>
                  Your data is used strictly to power core gameplay: calculating leaderboard rankings, synchronizing progress across devices, matching opponents with similar skill ratings, providing personalized root-word review via AI Tutor, and maintaining account security.
                </p>
              </div>

              <div>
                <h4 className={`font-bold mb-0.5 text-xs ${headingText}`}>3. Third-Party Services &amp; Integrations</h4>
                <p className={bodyText}>
                  We partner with industry-standard cloud providers:
                </p>
                <ul className={`${bodyText} text-[11px] list-disc list-inside space-y-1 mt-1 pl-1`}>
                  <li><strong>Google Firebase:</strong> Secure authentication and real-time Firestore database storage.</li>
                  <li><strong>Google AdSense &amp; AdMob:</strong> Serving contextual, non-intrusive advertisements to support free access.</li>
                  <li><strong>Google AI / Gemini:</strong> Generating contextual root-word explanations and Hindi mnemonics for study assistance.</li>
                  <li><strong>Razorpay:</strong> Encrypted payment gateway processing for optional VIP upgrades. No payment card details are stored by VocabClash.</li>
                </ul>
              </div>

              <div>
                <h4 className={`font-bold mb-0.5 text-xs ${headingText}`}>4. Data Retention &amp; Security</h4>
                <p className={bodyText}>
                  All communications between the app and backend services are encrypted via SSL/TLS. Your data is stored securely in Firebase Cloud Infrastructure and retained only as long as your account remains active.
                </p>
              </div>

              <div>
                <h4 className={`font-bold mb-0.5 text-xs ${headingText}`}>5. Account &amp; Data Deletion Rights</h4>
                <p className={bodyText}>
                  Under Google Play Data Safety guidelines, you have the full right to delete your account and all associated Firestore records. You can initiate this at any time in the app via{' '}
                  <button
                    type="button"
                    onClick={() => {
                      soundManager.playTap();
                      setCurrentView('delete');
                    }}
                    className={`${isDark ? 'text-rose-400' : 'text-[#B91C1C]'} hover:underline font-bold inline-flex items-center cursor-pointer`}
                  >
                    Delete Account
                  </button>{' '}
                  or by visiting{' '}
                  <a href="/delete-account.html" target="_blank" rel="noreferrer" className={`${linkClass} hover:underline font-medium`}>
                    /delete-account
                  </a>.
                </p>
              </div>

              <div className={`border p-3 rounded-xl space-y-1 mt-2 ${subCardClass}`}>
                <h4 className={`font-bold text-xs ${headingText}`}>6. Contact Data Privacy Officer</h4>
                <p className={`${bodyText} text-[11px]`}>
                  For any questions or requests regarding your personal data, contact us at{' '}
                  <a href="mailto:support@vocabclash.in" className={`${emailAccent} hover:underline font-mono font-bold`}>
                    support@vocabclash.in
                  </a>.
                </p>
              </div>
            </div>
          )}

          {/* TERMS VIEW */}
          {currentView === 'terms' && (
            <div className={`space-y-3.5 text-xs leading-relaxed pr-1 ${isDark ? 'text-[#CBD5E1]' : 'text-[#374151]'}`}>
              <div className={`flex items-center justify-between p-2.5 rounded-xl border shrink-0 ${subCardClass}`}>
                <span className={`text-[11px] ${bodyText}`}>Last updated: August 2026</span>
                <a
                  href="/terms.html"
                  target="_blank"
                  rel="noreferrer"
                  className={`${linkClass} text-[11px] hover:underline flex items-center gap-1 font-semibold`}
                >
                  Web Page <ExternalLink className="w-3 h-3" />
                </a>
              </div>

              <div
                className={`border p-3 rounded-xl text-[11px] leading-normal ${
                  isDark
                    ? 'bg-amber-500/10 border-amber-500/30 text-amber-200'
                    : 'bg-[#FEF3C7] border-[#FDE68A] text-[#78350F]'
                }`}
              >
                <strong className={`block mb-0.5 font-bold ${isDark ? 'text-amber-300' : 'text-[#92400E]'}`}>
                  Official Platform Disclaimer
                </strong>
                VocabClash is an independent educational platform and is not affiliated with, endorsed by, or connected to SSC, IBPS, Banking boards, Defence recruitment authorities (CDS, AFCAT), DSSSB, or any government examination authority.
              </div>

              <div className="pt-1">
                <h4 className={`font-bold mb-0.5 text-xs ${headingText}`}>1. Acceptance of Terms</h4>
                <p className={bodyText}>
                  By accessing, creating an account on, or using VocabClash, you agree to be bound by these Terms of Service and our Privacy Policy. If you do not agree with any part of these Terms, you should discontinue using the platform.
                </p>
              </div>

              <div>
                <h4 className={`font-bold mb-0.5 text-xs ${headingText}`}>2. Educational Purpose &amp; No Guarantees</h4>
                <p className={bodyText}>
                  VocabClash is an independent educational and exam-preparation platform providing vocabulary practice, PYQ drills, learning tools, competitive gameplay, revision tools, and AI-assisted features. VocabClash does not guarantee examination success, marks, rank, selection, interview qualification, government employment, or any particular examination outcome. Users should verify official examination information through the relevant official authorities.
                </p>
              </div>

              <div>
                <h4 className={`font-bold mb-0.5 text-xs ${headingText}`}>3. User Accounts</h4>
                <p className={bodyText}>
                  Users may use certain functionality in Guest Mode and may create a VocabClash account to access account-based functionality and cloud synchronization. Users are responsible for maintaining access to and security of their account. Users must not impersonate another person, abuse authentication systems, or intentionally provide information for fraudulent purposes.
                </p>
              </div>

              <div>
                <h4 className={`font-bold mb-0.5 text-xs ${headingText}`}>4. 1v1 Arena &amp; Fair Play</h4>
                <p className={bodyText}>
                  To maintain fair play, users must not use automated scripts/bots to gain an unfair advantage, exploit bugs, manipulate scores or LP, manipulate matchmaking, intentionally interfere with another user&apos;s gameplay, abuse room systems, or deliberately circumvent gameplay restrictions. Existing gameplay penalties, such as LP penalties for quitting active matches (-15 LP), apply according to current game rules. VocabClash may invalidate suspicious results or restrict accounts involved in deliberate manipulation or abuse.
                </p>
              </div>

              <div>
                <h4 className={`font-bold mb-0.5 text-xs ${headingText}`}>5. PYQs &amp; Educational Content</h4>
                <p className={bodyText}>
                  VocabClash provides educational material and previous-year-question-based practice for exam preparation. Reasonable efforts are made to maintain accuracy, but errors, formatting differences, or outdated information may occasionally occur. Users should rely on official examination notifications, answer keys, syllabi, and authorities when official information is required.
                </p>
              </div>

              <div>
                <h4 className={`font-bold mb-0.5 text-xs ${headingText}`}>6. AI-Powered Features</h4>
                <p className={bodyText}>
                  Some VocabClash features use Google AI / Gemini or other AI-assisted functionality. AI-generated explanations, mnemonics, translations, hints, or educational responses may occasionally contain inaccuracies. Users should treat AI output as a learning aid rather than official examination information.
                </p>
              </div>

              <div>
                <h4 className={`font-bold mb-0.5 text-xs ${headingText}`}>7. VocabClash VIP</h4>
                <p className={bodyText}>
                  VocabClash offers optional paid VIP features such as an ad-free experience, unlimited AI Tutor root-word analyses, and full arena access. Core gameplay remains accessible for free users. VIP features may evolve as the product develops.
                </p>
              </div>

              <div>
                <h4 className={`font-bold mb-0.5 text-xs ${headingText}`}>8. Payments</h4>
                <p className={bodyText}>
                  Payment processing for VIP passes is handled securely through third-party payment providers such as Razorpay. VocabClash does not store complete card numbers, CVVs, or sensitive banking credentials. Users are subject to the payment provider&apos;s applicable terms and policies.
                </p>
              </div>

              <div>
                <h4 className={`font-bold mb-0.5 text-xs ${headingText}`}>9. Cancellations &amp; Refunds</h4>
                <p className={bodyText}>
                  Purchases, cancellations, and refund eligibility are handled according to applicable purchase terms, payment platform requirements, and applicable law. Where purchases are made through an app store, applicable app-store billing/refund policies may also apply. For billing assistance, users may contact{' '}
                  <span className={`${emailAccent} font-mono font-semibold`}>support@vocabclash.in</span>.
                </p>
              </div>

              <div>
                <h4 className={`font-bold mb-0.5 text-xs ${headingText}`}>10. Advertising</h4>
                <p className={bodyText}>
                  Free versions and features of VocabClash may display advertising. VocabClash currently uses advertising services including Google AdSense and/or Google AdMob where applicable. Advertising and data practices are further explained in the{' '}
                  <button
                    type="button"
                    onClick={() => {
                      soundManager.playTap();
                      setCurrentView('privacy');
                    }}
                    className={`${linkClass} hover:underline font-bold inline-flex items-center cursor-pointer`}
                  >
                    Privacy Policy (/privacy)
                  </button>.
                </p>
              </div>

              <div>
                <h4 className={`font-bold mb-0.5 text-xs ${headingText}`}>11. Acceptable Use</h4>
                <p className={bodyText}>
                  Users must not use VocabClash to attack or disrupt the service, attempt unauthorized access, scrape the platform using abusive automated methods, distribute malicious software, exploit vulnerabilities, harass other users, manipulate competitive systems, or interfere with normal operation.
                </p>
              </div>

              <div>
                <h4 className={`font-bold mb-0.5 text-xs ${headingText}`}>12. Intellectual Property</h4>
                <p className={bodyText}>
                  VocabClash&apos;s original branding, interface, software, graphics, audio synthesizer, and original platform materials are protected by applicable intellectual-property laws. Past exam public questions are referenced solely for educational mock practice under fair use.
                </p>
              </div>

              <div>
                <h4 className={`font-bold mb-0.5 text-xs ${headingText}`}>13. Third-Party Services</h4>
                <p className={bodyText}>
                  VocabClash relies on third-party technology and services including Google / Firebase (Auth &amp; Database), Google Analytics, Google AdSense, Google AdMob, Razorpay, and Google AI / Gemini. Third-party services operate under their respective terms and privacy policies.
                </p>
              </div>

              <div>
                <h4 className={`font-bold mb-0.5 text-xs ${headingText}`}>14. Service Availability</h4>
                <p className={bodyText}>
                  VocabClash aims to keep the service available but does not guarantee uninterrupted availability. Temporary interruptions may occur because of maintenance, updates, internet/network issues, third-party service outages, or technical problems. Features may also evolve over time.
                </p>
              </div>

              <div>
                <h4 className={`font-bold mb-0.5 text-xs ${headingText}`}>15. Suspension &amp; Termination</h4>
                <p className={bodyText}>
                  VocabClash may restrict or suspend access where reasonably necessary for cheating, abuse, fraud, security threats, deliberate exploitation, or serious/repeated violations of these Terms.
                </p>
              </div>

              <div>
                <h4 className={`font-bold mb-0.5 text-xs ${headingText}`}>16. Account &amp; Data Deletion</h4>
                <p className={bodyText}>
                  Registered users may request deletion of their VocabClash account and associated personal data directly within the app via{' '}
                  <button
                    type="button"
                    onClick={() => {
                      soundManager.playTap();
                      setCurrentView('delete');
                    }}
                    className={`${isDark ? 'text-rose-400' : 'text-[#B91C1C]'} hover:underline font-bold inline-flex items-center cursor-pointer`}
                  >
                    Delete Account (→ /delete-account)
                  </button>{' '}
                  or by navigating to Aspirant Profile → Legal &amp; Account → Delete Account. For assistance:{' '}
                  <span className={`${emailAccent} font-mono font-semibold`}>support@vocabclash.in</span>.
                </p>
              </div>

              <div>
                <h4 className={`font-bold mb-0.5 text-xs ${headingText}`}>17. Privacy</h4>
                <p className={bodyText}>
                  Information about how VocabClash collects, uses, and protects information is available in our{' '}
                  <button
                    type="button"
                    onClick={() => {
                      soundManager.playTap();
                      setCurrentView('privacy');
                    }}
                    className={`${linkClass} hover:underline font-bold inline-flex items-center cursor-pointer`}
                  >
                    Privacy Policy (→ /privacy)
                  </button>.
                </p>
              </div>

              <div>
                <h4 className={`font-bold mb-0.5 text-xs ${headingText}`}>18. Disclaimer</h4>
                <p className={bodyText}>
                  VocabClash is provided as an educational preparation service. While reasonable efforts are made to provide accurate and useful material, VocabClash cannot guarantee that every question, explanation, AI response, answer, ranking, or piece of educational information will always be error-free. Users should verify important examination information with official sources.
                </p>
              </div>

              <div>
                <h4 className={`font-bold mb-0.5 text-xs ${headingText}`}>19. Limitation of Liability</h4>
                <p className={bodyText}>
                  To the extent permitted by applicable law, VocabClash is not responsible for losses arising solely from reliance on educational content, AI-generated content, rankings, temporary service interruptions, or unofficial exam-preparation information.
                </p>
              </div>

              <div>
                <h4 className={`font-bold mb-0.5 text-xs ${headingText}`}>20. Changes to the Service</h4>
                <p className={bodyText}>
                  VocabClash may add, remove, improve, or modify features as the platform develops. Where appropriate, significant changes affecting users may be communicated through the service.
                </p>
              </div>

              <div>
                <h4 className={`font-bold mb-0.5 text-xs ${headingText}`}>21. Changes to These Terms</h4>
                <p className={bodyText}>
                  These Terms may be updated periodically. Continued use of VocabClash after changes take effect indicates acceptance. Last updated: August 2026.
                </p>
              </div>

              <div className={`border p-3 rounded-xl space-y-1 mt-2 ${subCardClass}`}>
                <h4 className={`font-bold text-xs ${headingText}`}>22. Contact &amp; Support</h4>
                <p className={`${bodyText} text-[11px]`}>
                  For questions about these Terms or VocabClash, email{' '}
                  <a href="mailto:support@vocabclash.in" className={`${emailAccent} hover:underline font-mono font-bold`}>
                    support@vocabclash.in
                  </a>{' '}
                  or visit{' '}
                  <button
                    type="button"
                    onClick={() => {
                      soundManager.playTap();
                      setCurrentView('contact');
                    }}
                    className={`${linkClass} hover:underline font-bold inline-flex items-center cursor-pointer`}
                  >
                    Contact &amp; Support (→ /contact)
                  </button>.
                </p>
              </div>
            </div>
          )}

          {/* ABOUT VIEW */}
          {currentView === 'about' && (
            <div className={`space-y-3 text-xs leading-relaxed ${isDark ? 'text-[#CBD5E1]' : 'text-[#374151]'}`}>
              <p className={`font-semibold ${headingText}`}>
                &quot;Government exam English doesn&apos;t have to feel like memorising an endless word list.&quot;
              </p>
              <p className={bodyText}>
                VocabClash turns vocabulary preparation into interactive 1v1 practice with authentic Previous Years&apos; Questions (PYQs), Mistake Vault revision, LP rankings, and AI-assisted root-word insights for SSC CGL, CHSL, CPO, Banking (IBPS, SBI), CDS, AFCAT, and Defence exams.
              </p>
              <div className={`p-2.5 border rounded-xl text-[11px] ${subCardClass} ${bodyText}`}>
                VocabClash is an independent educational platform and is not affiliated with or endorsed by SSC, IBPS, Defence boards, DSSSB, or any government examination authority.
              </div>
            </div>
          )}

          {/* CONTACT VIEW */}
          {currentView === 'contact' && (
            <div className={`space-y-3 text-xs leading-relaxed ${isDark ? 'text-[#CBD5E1]' : 'text-[#374151]'}`}>
              <div className={`border rounded-2xl p-4 space-y-3 ${subCardClass}`}>
                <div className="flex items-center gap-3">
                  <div
                    className={`w-9 h-9 rounded-xl border flex items-center justify-center ${
                      isDark
                        ? 'bg-[#0B2239] border-[#1E3A5F] text-[#38BDF8]'
                        : 'bg-[#EFF6FF] border-[#BFDBFE] text-[#0051AF]'
                    }`}
                  >
                    <Mail className="w-4 h-4" />
                  </div>
                  <div>
                    <h4 className={`text-xs font-bold ${headingText}`}>Support &amp; Inquiries</h4>
                    <p className={`text-[11px] ${bodyText}`}>Official assistance channel</p>
                  </div>
                </div>

                <div
                  className={`p-2.5 border rounded-xl flex items-center justify-between ${
                    isDark ? 'bg-[#12151C] border-[#262C3A]' : 'bg-white border-[#E5E0D8]'
                  }`}
                >
                  <span className={`font-mono font-bold ${emailAccent}`}>support@vocabclash.in</span>
                  <a
                    href="mailto:support@vocabclash.in?subject=VocabClash%20Support%20Request"
                    className={`text-[11px] font-bold px-2.5 py-1 rounded-lg transition-colors ${
                      isDark
                        ? 'bg-amber-500 hover:bg-amber-400 text-slate-950'
                        : 'bg-[#0051AF] hover:bg-[#003F8A] text-white'
                    }`}
                  >
                    Email Us
                  </a>
                </div>

                <div className={`text-[11px] space-y-1 ${isDark ? 'text-[#94A3B8]' : 'text-[#6B7280]'}`}>
                  <p>• Account &amp; Login Issues</p>
                  <p>• Question Correction Suggestions</p>
                  <p>• Account Deletion &amp; Privacy Requests</p>
                </div>
              </div>
            </div>
          )}

          {/* DELETE ACCOUNT FLOW */}
          {currentView === 'delete' && (
            <div className="space-y-4">
              {deleteStep === 'warn' && (
                <div className={`space-y-3 text-xs ${isDark ? 'text-[#CBD5E1]' : 'text-[#374151]'}`}>
                  <div
                    className={`w-12 h-12 rounded-2xl border flex items-center justify-center mx-auto ${
                      isDark
                        ? 'bg-[#2A1215] border-[#7F1D1D] text-rose-400'
                        : 'bg-[#FEF2F2] border-[#FCA5A5] text-[#B91C1C]'
                    }`}
                  >
                    <AlertTriangle className="w-6 h-6" />
                  </div>

                  <div className="text-center space-y-1">
                    <h3 className={`text-sm font-black ${headingText}`}>Delete your VocabClash account?</h3>
                    <p className={`${bodyText} text-[11px] leading-relaxed`}>
                      This action is permanent. Deleting your account will remove your profile, LP rank, win streak, Mistake Vault saved words, and personalized study records.
                    </p>
                  </div>

                  <div className={`border rounded-xl p-3 text-[11px] space-y-1 ${subCardClass} ${bodyText}`}>
                    <p>
                      • Account email:{' '}
                      <strong className={headingText}>{currentUser?.email}</strong>
                    </p>
                    <p>
                      • Progress &amp; Vault:{' '}
                      <strong className={isDark ? 'text-rose-400' : 'text-[#B91C1C]'}>Permanently Erased</strong>
                    </p>
                  </div>

                  <div className="flex gap-2 pt-2">
                    <button
                      type="button"
                      onClick={() => setCurrentView('menu')}
                      className={`flex-1 font-bold py-2.5 rounded-xl text-xs border cursor-pointer transition-colors ${
                        isDark
                          ? 'bg-[#171B24] hover:bg-[#1E2430] text-[#F8FAFC] border-[#262C3A]'
                          : 'bg-[#FAF8F5] hover:bg-[#F3EFE9] text-[#111318] border-[#D1C7B8]'
                      }`}
                    >
                      Cancel
                    </button>
                    <button
                      type="button"
                      onClick={() => setDeleteStep('confirm')}
                      className={`flex-1 text-white font-black py-2.5 rounded-xl text-xs cursor-pointer transition-colors ${
                        isDark
                          ? 'bg-rose-600 hover:bg-rose-500 shadow-lg shadow-black/40'
                          : 'bg-[#B91C1C] hover:bg-[#991B1B] shadow-md shadow-[#BA1A1A]/20'
                      }`}
                    >
                      Continue
                    </button>
                  </div>
                </div>
              )}

              {deleteStep === 'confirm' && (
                <div className={`space-y-3 text-xs ${isDark ? 'text-[#CBD5E1]' : 'text-[#374151]'}`}>
                  <div className="text-center space-y-1">
                    <h3 className={`text-sm font-black ${isDark ? 'text-rose-400' : 'text-[#B91C1C]'}`}>
                      Final Confirmation
                    </h3>
                    <p className={`${bodyText} text-[11px]`}>
                      Are you sure you want to permanently delete your account? You cannot undo this.
                    </p>
                  </div>

                  {deleteError && (
                    <div
                      className={`p-2.5 border rounded-xl text-[11px] ${
                        isDark
                          ? 'bg-rose-950/60 border-rose-800 text-rose-300'
                          : 'bg-[#FEF2F2] border-[#FCA5A5] text-[#991B1B]'
                      }`}
                    >
                      {deleteError}
                    </div>
                  )}

                  <div className="flex flex-col gap-2 pt-2">
                    <button
                      type="button"
                      disabled={isDeleting}
                      onClick={handleExecuteDelete}
                      className={`w-full active:scale-[0.98] text-white font-black py-2.5 rounded-xl text-xs flex items-center justify-center gap-2 cursor-pointer disabled:opacity-50 transition-colors ${
                        isDark
                          ? 'bg-rose-600 hover:bg-rose-500 shadow-lg shadow-black/40'
                          : 'bg-[#B91C1C] hover:bg-[#991B1B] shadow-md shadow-[#BA1A1A]/20'
                      }`}
                    >
                      {isDeleting ? (
                        <>
                          <Loader2 className="w-4 h-4 animate-spin" />
                          <span>Deleting Account &amp; Data...</span>
                        </>
                      ) : (
                        <>
                          <Trash2 className="w-4 h-4" />
                          <span>Delete My Account</span>
                        </>
                      )}
                    </button>

                    <button
                      type="button"
                      disabled={isDeleting}
                      onClick={() => setCurrentView('menu')}
                      className={`w-full font-bold py-2.5 rounded-xl text-xs border cursor-pointer transition-colors ${
                        isDark
                          ? 'bg-[#171B24] hover:bg-[#1E2430] text-[#CBD5E1] border-[#262C3A]'
                          : 'bg-[#FAF8F5] hover:bg-[#F3EFE9] text-[#111318] border-[#D1C7B8]'
                      }`}
                    >
                      Cancel &amp; Keep Account
                    </button>
                  </div>
                </div>
              )}

              {deleteStep === 'password' && (
                <div className={`space-y-3 text-xs ${isDark ? 'text-[#CBD5E1]' : 'text-[#374151]'}`}>
                  <div className="text-center space-y-1">
                    <h3 className={`text-sm font-black ${headingText}`}>Confirm Password</h3>
                    <p className={`${bodyText} text-[11px]`}>
                      For security, enter your account password to confirm deletion.
                    </p>
                  </div>

                  {deleteError && (
                    <div
                      className={`p-2.5 border rounded-xl text-[11px] ${
                        isDark
                          ? 'bg-rose-950/60 border-rose-800 text-rose-300'
                          : 'bg-[#FEF2F2] border-[#FCA5A5] text-[#991B1B]'
                      }`}
                    >
                      {deleteError}
                    </div>
                  )}

                  <input
                    type="password"
                    placeholder="Account Password"
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    className={`w-full border rounded-xl px-3 py-2.5 text-xs focus:outline-none transition-colors ${
                      isDark
                        ? 'bg-[#171B24] border-[#262C3A] text-white placeholder-[#64748B] focus:border-rose-500'
                        : 'bg-[#FAF8F5] border-[#D1C7B8] text-[#111318] placeholder-[#94A3B8] focus:border-[#B91C1C]'
                    }`}
                  />

                  <div className="flex gap-2 pt-1">
                    <button
                      type="button"
                      onClick={() => setCurrentView('menu')}
                      className={`flex-1 font-bold py-2 rounded-xl text-xs border cursor-pointer transition-colors ${
                        isDark
                          ? 'bg-[#171B24] hover:bg-[#1E2430] text-white border-[#262C3A]'
                          : 'bg-[#FAF8F5] hover:bg-[#F3EFE9] text-[#111318] border-[#D1C7B8]'
                      }`}
                    >
                      Cancel
                    </button>
                    <button
                      type="button"
                      disabled={!password || isDeleting}
                      onClick={handleExecuteDelete}
                      className={`flex-1 text-white font-black py-2 rounded-xl text-xs disabled:opacity-50 cursor-pointer transition-colors ${
                        isDark
                          ? 'bg-rose-600 hover:bg-rose-500'
                          : 'bg-[#B91C1C] hover:bg-[#991B1B]'
                      }`}
                    >
                      {isDeleting ? 'Deleting...' : 'Confirm Deletion'}
                    </button>
                  </div>
                </div>
              )}

              {deleteStep === 'success' && (
                <div className="text-center space-y-2 py-4">
                  <CheckCircle2
                    className={`w-10 h-10 mx-auto ${isDark ? 'text-[#2DD4BF]' : 'text-[#0F766E]'}`}
                  />
                  <h3 className={`text-sm font-black ${headingText}`}>Account Successfully Deleted</h3>
                  <p className={`text-[11px] ${bodyText}`}>Returning you to guest mode...</p>
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
