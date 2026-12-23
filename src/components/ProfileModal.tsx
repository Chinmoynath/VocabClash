import React, { useState } from 'react';
import { PlayerProfile, ExamType, UserSubscription, DailyStreakState, SubscriptionPlanId } from '../types';
import { soundManager } from '../utils/audio';
import { User as FirebaseUser } from 'firebase/auth';
import { MANUAL_ENTITLEMENT_GRANTS, grantAdminUserSubscription } from '../services/subscriptionEntitlements';
import { GoogleAuthCard } from './GoogleAuthCard';
import { VocabClashLogo } from './VocabClashLogo';
import { extractCleanUserName, resolvePlayerName } from '../utils/nameHelper';
import { needsEmailVerification } from '../services/emailVerificationService';
import { 
  User, 
  X, 
  Award, 
  Shield, 
  Flame, 
  Target, 
  Check, 
  Edit3, 
  TrendingUp,
  Crown,
  Sparkles,
  ChevronRight,
  ShieldCheck,
  LifeBuoy,
  Mail,
  Scale,
  BarChart3,
  BookOpen,
  Pencil,
  Bell
} from 'lucide-react';
import { SupportModal } from './SupportModal';
import { LegalAccountModal } from './LegalAccountModal';
import { NotificationSettingsPanel } from './NotificationSettingsPanel';
import { parseTargetExam } from './CadreRankCard';
import { getCadreConfigForTarget, getCategoryTierTitle } from '../utils/cadreCategoryService';

export const TARGET_EXAM_GROUPS = [
  {
    group: '🏛️ SSC CGL 2026 - Specific Posts (Group B & C)',
    exams: [
      'SSC CGL - GST Inspector (Central Excise / 4600 GP)',
      'SSC CGL - Income Tax Inspector (CBDT / 4600 GP)',
      'SSC CGL - Assistant Section Officer (ASO - CSS / MEA / IB / 4600 GP)',
      'SSC CGL - Assistant Audit Officer (AAO - Gazetted 4800 GP)',
      'SSC CGL - Assistant Accounts Officer (AAO - Gazetted 4800 GP)',
      'SSC CGL - Preventive Officer (Customs / 4600 GP)',
      'SSC CGL - Examiner (Customs / 4600 GP)',
      'SSC CGL - Sub-Inspector (CBI / 4600 GP)',
      'SSC CGL - Enforcement Officer (ED / 4600 GP)',
      'SSC CGL - Sub-Inspector (NIA / 4200 GP)',
      'SSC CGL - Divisional Accountant (CAG / 4200 GP)',
      'SSC CGL - Statistical Investigator Gr-II (4200 GP)',
      'SSC CGL - Auditor / Accountant (CAG & CGDA / 2800 GP)',
      'SSC CGL - Tax Assistant (CBDT & CBIC / 2400 GP)',
      'SSC CGL - Upper Division Clerk / UDC (2400 GP)',
    ],
  },
  {
    group: '👮 SSC Other Examinations',
    exams: [
      'SSC CPO - Sub-Inspector (Delhi Police / CAPF)',
      'SSC CHSL - Postal Assistant / DEO / LDC (10+2)',
      'SSC MTS & Havaldar (CBIC/CBN)',
      'SSC Stenographer (Grade C & D)',
      'SSC Selection Post (Phase Exam)',
    ],
  },
  {
    group: '🏦 Banking & Insurance',
    exams: [
      'Bank PO (SBI / IBPS Probationary Officer)',
      'Bank Clerk (SBI / IBPS Junior Associate)',
      'RBI Grade B Officer / RBI Assistant',
      'NABARD / SEBI Grade A Officer',
      'LIC AAO & Specialist Officer',
    ],
  },
  {
    group: '🎖️ Defense & UPSC',
    exams: [
      'CDS & NDA Officer Entry (IMA / INA / AFA)',
      'NDA & NA Officer Entry (Army / Navy / Air Force)',
      'AFCAT Flying & Ground Duty Officer',
      'UPSC EPFO (EO / AO / APFC)',
      'UPSC CAPF (Assistant Commandant)',
    ],
  },
  {
    group: '🏢 DSSSB (Delhi Govt)',
    exams: [
      'DSSSB - Assistant Section Officer (ASO / 4600 GP)',
      'DSSSB - DASS Grade II / Head Clerk',
      'DSSSB - Statistical Assistant / Welfare Officer',
      'DSSSB - Junior Secretariat Assistant / LDC',
    ],
  },
  {
    group: '🚆 Railways & General Prep',
    exams: [
      'RRB NTPC - Station Master / Traffic Assistant',
      'All Govt Exams - General Preparation',
    ],
  },
];

export const ALL_TARGET_EXAMS = TARGET_EXAM_GROUPS.flatMap(g => g.exams);

interface ProfileModalProps {
  player: PlayerProfile;
  subscription: UserSubscription;
  dailyStreak: DailyStreakState;
  currentUser: FirebaseUser | null;
  isSyncing: boolean;
  initialEditing?: boolean;
  onClose: () => void;
  onUpdatePlayer: (updated: Partial<PlayerProfile>) => void | Promise<void>;
  onResetStats?: () => void;
  onOpenPremium: () => void;
  onOpenStreak: () => void;
  onOpenStats?: () => void;
  onOpenTour?: () => void;
  onOpenAppGuide?: () => void;
  onOpenEditProfile?: () => void;
  onOpenBattleAnalytics?: () => void;
  onUserChange?: (user: FirebaseUser | null) => void;
  onManualSync?: () => void;
  onSignOut?: () => Promise<void>;
  onRequireVerification?: (reason?: string) => void;
}

export const ProfileModal: React.FC<ProfileModalProps> = ({
  player,
  subscription,
  dailyStreak,
  currentUser,
  isSyncing,
  initialEditing = false,
  onClose,
  onUpdatePlayer,
  onResetStats,
  onOpenPremium,
  onOpenStreak,
  onOpenStats,
  onOpenTour,
  onOpenAppGuide,
  onOpenEditProfile,
  onOpenBattleAnalytics,
  onUserChange,
  onManualSync,
  onSignOut,
  onRequireVerification,
}) => {
  const [isEditing, setIsEditing] = useState<boolean>(Boolean(initialEditing));
  const [isSaving, setIsSaving] = useState<boolean>(false);
  const [showResetConfirm, setShowResetConfirm] = useState<boolean>(false);
  const [showSupportModal, setShowSupportModal] = useState<boolean>(false);
  const [showLegalModal, setShowLegalModal] = useState<boolean>(false);
  const [showNotificationSettings, setShowNotificationSettings] = useState<boolean>(false);
  const cleanInitialName = resolvePlayerName({
    cloudName: player.name,
    authDisplayName: currentUser?.displayName,
    email: currentUser?.email || player.email,
  });
  const [name, setName] = useState<string>(cleanInitialName !== 'Govt Aspirant' ? cleanInitialName : player.name);
  const [avatar, setAvatar] = useState<string>(player.avatar);
  const [targetExam, setTargetExam] = useState<string>(player.targetExam);

  // Admin VIP Grant Portal state
  const [showAdminVipModal, setShowAdminVipModal] = useState<boolean>(false);
  const [targetUidInput, setTargetUidInput] = useState<string>('8jqRHAFvZGhXuXMvVI82Iu1t58F3');
  const [targetEmailInput, setTargetEmailInput] = useState<string>('technicalrishu737@gmail.com');
  const [targetPlanId, setTargetPlanId] = useState<SubscriptionPlanId>('monthly');
  const [grantLoading, setGrantLoading] = useState<boolean>(false);
  const [grantMessage, setGrantMessage] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  const handleGrantVip = async (customUid?: string, customEmail?: string) => {
    const uidToGrant = (customUid || targetUidInput).trim();
    const emailToGrant = (customEmail || targetEmailInput).trim();
    if (!uidToGrant) {
      setGrantMessage({ type: 'error', text: 'Target user UID is required.' });
      return;
    }
    setGrantLoading(true);
    setGrantMessage(null);
    try {
      const res = await grantAdminUserSubscription(
        uidToGrant,
        emailToGrant,
        targetPlanId,
        targetPlanId === 'monthly' ? 30 : targetPlanId === 'annual' ? 365 : 3650
      );
      if (res.success) {
        soundManager.playCorrect();
        setGrantMessage({
          type: 'success',
          text: `Successfully granted ${res.subscription.planName} to UID: ${uidToGrant.slice(0, 12)}... in Firestore!`,
        });
      } else {
        soundManager.playWrong();
        setGrantMessage({ type: 'error', text: res.error || 'Failed to grant VIP subscription.' });
      }
    } catch (e: any) {
      soundManager.playWrong();
      setGrantMessage({ type: 'error', text: e?.message || 'Error granting VIP subscription.' });
    } finally {
      setGrantLoading(false);
    }
  };

  const avatars = ['👨‍💼', '👩‍🎓', '👮‍♂️', '👨‍🏫', '👩‍⚖️', '🧑‍💻', '👨‍✈️', '👩‍🔬'];

  const handleSave = async () => {
    soundManager.playTap();
    setIsSaving(true);
    try {
      await onUpdatePlayer({
        name: name.trim() || player.name,
        avatar,
        targetExam,
      });
      if (initialEditing) {
        onClose();
      } else {
        setIsEditing(false);
      }
    } finally {
      setIsSaving(false);
    }
  };

  const isAdmin =
    currentUser?.email?.toLowerCase() === 'nathchinmoy777@gmail.com' ||
    Boolean(currentUser?.email && currentUser.email.toLowerCase().includes('admin'));

  return (
    <div className="fixed inset-0 z-50 bg-slate-900/50 dark:bg-[#0A0B0E]/90 backdrop-blur-md flex items-center justify-center p-3 sm:p-4 md:p-6 animate-fadeIn">
      <div className="w-full max-w-sm md:max-w-3xl lg:max-w-4xl xl:max-w-5xl bg-[#FAF8F5] dark:bg-[#111318] border border-[#E5E0D8] dark:border-[#272B36] rounded-2xl dark:rounded-xl p-4 sm:p-5 md:p-6 shadow-2xl relative max-h-[92vh] md:max-h-[88vh] overflow-y-auto space-y-3.5 md:space-y-5 no-scrollbar md:custom-scrollbar">
        {/* Header */}
        <div className="flex items-center justify-between pb-3 border-b border-[#E5E0D8] dark:border-[#272B36] md:pb-3.5">
          <div>
            <h3 className="font-semibold text-[15px] md:text-base text-[#111318] dark:text-white flex items-center gap-2">
              <User className="w-4 h-4 md:w-5 md:h-5 text-[#C2410C] dark:text-[#FB923C]" />
              Aspirant Profile & Cadre
            </h3>
            <p className="hidden md:block text-[11px] text-[#374151] dark:text-[#9CA3AF] mt-0.5 pl-7">
              Cadre rank, target track, career stats &amp; cloud sync
            </p>
          </div>
          <button
            onClick={() => {
              soundManager.playTap();
              onClose();
            }}
            aria-label="Close profile modal"
            className="w-9 h-9 rounded-full bg-white hover:bg-[#F3EFE9] text-[#374151] hover:text-[#111318] border border-[#E5E0D8] dark:bg-[#181B22] dark:hover:bg-[#222630] dark:text-[#D1D5DB] dark:hover:text-white dark:border-[#272B36] flex items-center justify-center transition-colors cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Responsive Layout Body: Original vertical sequence on mobile (< md), balanced 2-column grid on laptop/desktop (md+) */}
        <div className="flex flex-col gap-3.5 md:grid md:grid-cols-12 md:gap-5 md:items-start">
          {/* LEFT COLUMN ON DESKTOP: Identity, Career Stats, Honors & Primary Profile Action */}
          <div className="contents md:flex md:flex-col md:col-span-6 md:gap-3.5">
            {/* Profile Card */}
            <div className="order-4 md:order-none bg-white border border-[#E5E0D8] shadow-[0_1px_3px_rgba(15,23,42,0.04)] dark:bg-[#181B22] dark:border-[#272B36] rounded-2xl dark:rounded-xl p-4 md:p-5 text-center space-y-2.5 md:space-y-3 dark:shadow-none">
              <div className="relative w-16 h-16 md:w-20 md:h-20 mx-auto">
                {player.photoURL && !isEditing ? (
                  <img
                    src={player.photoURL}
                    alt={player.name}
                    className="w-16 h-16 md:w-20 md:h-20 rounded-full object-cover shadow-xs dark:shadow-none border-2 border-[#B45309] dark:border-white mx-auto"
                    referrerPolicy="no-referrer"
                  />
                ) : (
                  <div className="w-16 h-16 md:w-20 md:h-20 rounded-full bg-[#FEF3C7] text-[#B45309] border-2 border-[#B45309] dark:bg-[#C2410C] dark:border-white dark:text-white flex items-center justify-center text-3xl md:text-4xl shadow-xs dark:shadow-none mx-auto">
                    {avatar}
                  </div>
                )}
                {isEditing && (
                  <div className="absolute -bottom-1 -right-1 bg-[#C2410C] text-white dark:bg-[#C2410C] dark:text-white p-1 rounded-full text-xs">
                    <Edit3 className="w-3 h-3" />
                  </div>
                )}
              </div>

              {/* Avatar picker when editing */}
              {isEditing && (
                <div className="flex justify-center gap-1.5 flex-wrap pt-1">
                  {currentUser?.photoURL && (
                    <button
                      onClick={() => {
                        onUpdatePlayer({ photoURL: currentUser.photoURL || undefined });
                      }}
                      className="px-2 py-1 rounded-xl bg-[#EFF6FF] text-[#0051AF] border border-[#BFDBFE] dark:bg-[#3A190A] dark:text-[#FB923C] dark:border-[#8A4423] text-[10px] font-bold flex items-center gap-1 cursor-pointer"
                    >
                      <img
                        src={currentUser.photoURL}
                        alt="google avatar"
                        className="w-4 h-4 rounded-full"
                        referrerPolicy="no-referrer"
                      />
                      <span>Google Photo</span>
                    </button>
                  )}
                  {avatars.map(av => (
                    <button
                      key={av}
                      onClick={() => {
                        setAvatar(av);
                        onUpdatePlayer({ avatar: av, photoURL: null });
                      }}
                      className={`w-8 h-8 rounded-full text-lg flex items-center justify-center border cursor-pointer ${
                        avatar === av
                          ? 'border-[#C2410C] bg-[#FFF7ED] dark:border-[#FB923C] dark:bg-[#3A190A] scale-110'
                          : 'border-[#E5E0D8] bg-[#FAF8F5] dark:border-[#272B36] dark:bg-[#111318]'
                      }`}
                    >
                      {av}
                    </button>
                  ))}
                </div>
              )}

              {isEditing ? (
                <div className="space-y-1">
                  <input
                    type="text"
                    value={name}
                    onChange={e => setName(e.target.value)}
                    placeholder="Enter Aspirant Name"
                    className="bg-white dark:bg-[#111318] border border-[#E5E0D8] dark:border-[#272B36] rounded-xl px-3 py-1.5 text-center text-sm font-bold text-[#111318] dark:text-white w-full focus:outline-none focus:border-[#C2410C] dark:focus:border-[#8A4423]"
                  />
                  {currentUser && extractCleanUserName(currentUser.displayName, currentUser.email) !== name && (
                    <button
                      type="button"
                      onClick={() => setName(extractCleanUserName(currentUser.displayName, currentUser.email))}
                      className="text-[10px] text-[#0051AF] dark:text-[#FB923C] hover:underline font-medium block mx-auto mt-1 cursor-pointer"
                    >
                      Use Account Name: {extractCleanUserName(currentUser.displayName, currentUser.email)}
                    </button>
                  )}
                </div>
              ) : (
                <div>
                  <h2 className="font-daybreak-serif dark:font-sans text-[22px] md:text-2xl dark:text-lg dark:md:text-xl font-bold text-[#111318] dark:text-white leading-tight">
                    {resolvePlayerName({
                      cloudName: player.name,
                      authDisplayName: currentUser?.displayName,
                      email: currentUser?.email || player.email
                    })}
                  </h2>
                  {currentUser?.email && (
                    <div className="text-xs text-[#374151] dark:text-[#9CA3AF] font-mono mt-1 break-all">{currentUser.email}</div>
                  )}
                </div>
              )}

              <div className="text-xs md:text-[13px] font-semibold text-[#B45309] dark:text-[#FB923C] flex items-center justify-center gap-1.5 max-w-full px-2">
                <Shield className="w-3.5 h-3.5 shrink-0" />
                <span className="truncate">{player.tierTitle || getCategoryTierTitle(player.tier, player.targetExam)}</span>
              </div>

              {isEditing ? (
                <div className="space-y-1 text-left">
                  <label className="text-[10px] font-bold text-[#0051AF] dark:text-[#FB923C] uppercase tracking-wider text-center flex items-center justify-center gap-1">
                    <Target className="w-3.5 h-3.5 text-[#0051AF] dark:text-[#FB923C]" />
                    <span>Select Your Target Post / Exam:</span>
                  </label>
                  <select
                    value={targetExam}
                    onChange={e => setTargetExam(e.target.value)}
                    className="bg-white dark:bg-[#111318] border border-[#BFDBFE] dark:border-[#8A4423] rounded-xl px-2.5 py-1.5 text-xs text-[#002E69] dark:text-white w-full font-semibold focus:outline-none focus:border-[#0051AF] dark:focus:border-[#FB923C] shadow-xs dark:shadow-none"
                  >
                    {TARGET_EXAM_GROUPS.map((groupObj, gIdx) => (
                      <optgroup
                        key={gIdx}
                        label={groupObj.group}
                        className="bg-white dark:bg-[#111318] font-bold text-[#0051AF] dark:text-[#FB923C] py-1"
                      >
                        {groupObj.exams.map(ex => (
                          <option
                            key={ex}
                            value={ex}
                            className="bg-white dark:bg-[#181B22] text-[#111318] dark:text-white font-medium py-1"
                          >
                            {ex}
                          </option>
                        ))}
                      </optgroup>
                    ))}
                  </select>
                </div>
              ) : (
                (() => {
                  const parsed = parseTargetExam(player.targetExam || 'SSC CGL - Assistant Section Officer (ASO - CSS / MEA / IB / 4600 GP)');
                  const cadreConfig = getCadreConfigForTarget(player.targetExam);
                  const currentCadre = cadreConfig.cadres.find(c => player.rankPoints >= c.minLP && (c.maxLP >= 99999 ? true : player.rankPoints <= c.maxLP)) || cadreConfig.cadres[cadreConfig.cadres.length - 1];

                  return (
                    <div 
                      onClick={() => {
                        soundManager.playTap();
                        if (onOpenEditProfile) {
                          onClose();
                          onOpenEditProfile();
                        } else {
                          setIsEditing(true);
                        }
                      }}
                      className="w-full max-w-full relative overflow-hidden bg-[#EFF6FF] hover:bg-[#DBEAFE]/70 border border-[#BFDBFE] dark:bg-[#111318] dark:hover:bg-[#161920] dark:border-[#8A4423] dark:hover:border-[#FB923C]/70 p-3.5 md:p-4 rounded-xl text-xs transition-all duration-200 cursor-pointer group dark:shadow-none text-left space-y-2"
                      title="Click to edit target exam & aspirant profile"
                    >
                      {/* Top Header Row: Target Label, Badge & Edit Button */}
                      <div className="flex items-center justify-between gap-2 relative z-10">
                        <div className="flex items-center gap-1.5 flex-wrap min-w-0">
                          <span className="text-[10px] font-bold uppercase tracking-wider text-[#0051AF] dark:text-[#FB923C] flex items-center gap-1">
                            <Target className="w-3.5 h-3.5 text-[#0051AF] dark:text-[#FB923C] group-hover:scale-110 transition-transform hidden dark:inline-block" />
                            <span>Target Track</span>
                          </span>
                          <span className="px-2 py-0.5 rounded-full bg-white border border-[#E5E0D8] text-[#002E69] dark:bg-[#3A190A] dark:border-[#8A4423] dark:text-white text-[10px] font-bold tracking-wide uppercase">
                            <span className="hidden dark:inline">{cadreConfig.icon} </span>{parsed.tag}
                          </span>
                        </div>

                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            soundManager.playTap();
                            if (onOpenEditProfile) {
                              onClose();
                              onOpenEditProfile();
                            } else {
                              setIsEditing(true);
                            }
                          }}
                          className="flex items-center gap-1 text-[11px] px-2.5 py-1 rounded-lg bg-white hover:bg-[#FAF8F5] text-[#0051AF] border border-[#E5E0D8] dark:bg-[#181B22] dark:hover:bg-[#222630] dark:text-white dark:border-[#3E4454] transition-all shrink-0 font-semibold cursor-pointer group/btn"
                        >
                          <Pencil className="w-3 h-3 text-[#0051AF] dark:text-[#FB923C] group-hover/btn:scale-110 transition-transform" />
                          <span>Change</span>
                        </button>
                      </div>

                      {/* Detail Row: Cadre Post Title */}
                      <div className="relative z-10 text-[14px] sm:text-[15px] dark:text-sm font-semibold text-[#002E69] dark:text-white leading-snug break-words pl-0.5">
                        {parsed.detail}
                      </div>

                      {/* Category Cadre & Active Perk preview */}
                      <div className="relative z-10 pt-1.5 border-t border-[#BFDBFE]/80 dark:border-[#272B36] flex flex-col gap-0.5">
                        <div className="text-[10px] dark:text-[11px] text-[#0051AF] dark:text-white font-bold dark:font-semibold flex items-center gap-1">
                          <Sparkles className="w-3 h-3 text-[#0051AF] dark:text-[#FB923C]" />
                          <span>{currentCadre.title}</span>
                        </div>
                        <div className="text-[11px] text-[#0051AF] dark:text-[#9CA3AF] line-clamp-2 pl-0.5 dark:pl-4 font-medium">
                          Perks: {currentCadre.perks.slice(0, 2).join(' · ')}
                        </div>
                      </div>
                    </div>
                  );
                })()
              )}
            </div>

            {/* Stats Grid */}
            <div className="order-5 md:order-none grid grid-cols-4 gap-2 md:gap-2.5 text-center text-xs">
              <div className="bg-white dark:bg-[#181B22] p-2.5 rounded-xl dark:rounded-lg border border-[#E5E0D8] dark:border-[#272B36] shadow-[0_1px_2px_rgba(15,23,42,0.03)] dark:shadow-none">
                <div className="text-[10px] font-medium text-[#374151] dark:text-[#9CA3AF]">Total LP</div>
                <div className="font-mono font-bold tabular-nums text-[#B45309] dark:text-white text-sm mt-0.5">
                  {player.rankPoints}
                </div>
              </div>

              <button
                onClick={() => {
                  if (onOpenStats) {
                    soundManager.playTap();
                    onClose();
                    onOpenStats();
                  }
                }}
                className="bg-white hover:bg-[#FAF8F5] dark:bg-[#181B22] dark:hover:bg-[#222630] p-2.5 rounded-xl dark:rounded-lg border border-[#E5E0D8] hover:border-[#0051AF]/40 dark:border-[#272B36] dark:hover:border-[#8A4423] transition-all text-center group cursor-pointer shadow-[0_1px_2px_rgba(15,23,42,0.03)] dark:shadow-none"
                title="Click to view full accuracy & performance analytics"
              >
                <div className="text-[10px] font-medium text-[#374151] dark:text-[#9CA3AF] flex items-center justify-center gap-1">
                  <span>PYQ Score</span>
                </div>
                <div className="font-mono font-bold tabular-nums text-[#0051AF] dark:text-[#FB923C] text-sm mt-0.5 text-center">
                  {player.pyqScore || 0}
                </div>
              </button>

              <div className="bg-white dark:bg-[#181B22] p-2.5 rounded-xl dark:rounded-lg border border-[#E5E0D8] dark:border-[#272B36] shadow-[0_1px_2px_rgba(15,23,42,0.03)] dark:shadow-none">
                <div className="text-[10px] font-medium text-[#374151] dark:text-[#9CA3AF]">Matches</div>
                <div className="font-mono font-bold tabular-nums text-[#111318] dark:text-white text-sm mt-0.5">
                  {player.matchesPlayed}
                </div>
              </div>

              <button
                onClick={() => {
                  soundManager.playTap();
                  onClose();
                  onOpenStreak();
                }}
                className="bg-[#FFF7ED] hover:bg-[#FEDFD6] dark:bg-[#3A190A] dark:hover:bg-[#4A210D] p-2.5 rounded-xl dark:rounded-lg border border-[#C2410C] dark:border-[#8A4423] dark:hover:border-[#FB923C]/70 transition-colors cursor-pointer"
              >
                <div className="text-[10px] font-semibold dark:font-medium text-[#5D1800] dark:text-[#D1D5DB]">Streak</div>
                <div className="font-mono font-bold tabular-nums text-[#C2410C] dark:text-white text-sm mt-0.5">
                  {dailyStreak.currentStreak}d
                </div>
              </button>
            </div>

            {/* Badges Earned */}
            <div className="order-7 md:order-none space-y-2 md:bg-white md:border md:border-[#E5E0D8] dark:md:bg-[#181B22]/60 dark:md:border-[#272B36] md:rounded-2xl dark:md:rounded-xl md:p-3.5">
              <div className="text-[11px] uppercase tracking-wider font-semibold dark:normal-case dark:tracking-normal dark:text-xs text-[#374151] dark:text-[#D1D5DB]">Honors &amp; Badges</div>
              <div className="flex flex-wrap gap-2">
                {player.badges && player.badges.length > 0 ? (
                  player.badges.map((badge, idx) => (
                    <span
                      key={idx}
                      className="bg-white border border-[#E5E0D8] text-[#111318] dark:bg-[#181B22] dark:border-[#272B36] dark:text-white px-3 py-1 rounded-full text-xs font-semibold dark:font-medium"
                    >
                      {badge}
                    </span>
                  ))
                ) : (
                  <span className="bg-white border border-[#E5E0D8] text-[#111318] dark:bg-[#181B22] dark:border-[#272B36] dark:text-white px-3 py-1 rounded-full text-xs font-semibold dark:font-medium">
                    🏛️ SSC Aspirant
                  </span>
                )}
                {player.matchesPlayed >= 10 && (
                  <span className="bg-[#F3E8FF] border border-[#E9D5FF] text-[#6D28D9] dark:bg-[#3A190A] dark:border-[#8A4423] dark:text-white px-3 py-1 rounded-full text-xs font-semibold dark:font-medium">
                    ⚔️ 10+ Duels Veteran
                  </span>
                )}
                {player.winStreak >= 3 && (
                  <span className="bg-[#FFF7ED] border border-[#FED7CB] text-[#C2410C] dark:bg-[#3A190A] dark:border-[#8A4423] dark:text-[#FB923C] px-3 py-1 rounded-full text-xs font-semibold dark:font-medium">
                    🔥 {player.winStreak}-Streak Hot
                  </span>
                )}
                {dailyStreak.currentStreak >= 7 && (
                  <span className="bg-[#FEF3C7] border border-[#FDE68A] text-[#B45309] dark:bg-[#3A190A] dark:border-[#8A4423] dark:text-[#FB923C] px-3 py-1 rounded-full text-xs font-semibold dark:font-medium">
                    🏆 7-Day Discipline
                  </span>
                )}
              </div>
            </div>

            {/* Edit / Save Action */}
            <div className="order-12 md:order-none">
              {isEditing ? (
                <button
                  onClick={handleSave}
                  disabled={isSaving}
                  className="w-full bg-[#0F766E] hover:bg-[#005650] dark:bg-[#0F766E] dark:hover:bg-[#0D9488] text-white font-bold p-2.5 md:p-3 rounded-xl text-xs flex items-center justify-center gap-1.5 shadow-sm dark:shadow-none cursor-pointer disabled:opacity-60"
                >
                  <Check className="w-4 h-4" />
                  <span>{isSaving ? 'SAVING...' : 'SAVE CHANGES'}</span>
                </button>
              ) : (
                <button
                  onClick={() => {
                    soundManager.playTap();
                    if (onOpenEditProfile) {
                      onClose();
                      onOpenEditProfile();
                    } else {
                      setIsEditing(true);
                    }
                  }}
                  className="w-full bg-white hover:bg-[#FAF8F5] border border-[#E5E0D8] text-[#111318] shadow-[0_1px_2px_rgba(15,23,42,0.03)] dark:bg-white dark:hover:bg-[#F3F4F6] dark:border-transparent dark:text-[#0A0B0E] dark:shadow-none font-semibold dark:font-bold p-3 rounded-xl text-[13px] dark:text-xs dark:uppercase dark:tracking-wide flex items-center justify-center gap-2 cursor-pointer transition-colors"
                >
                  <Edit3 className="w-4 h-4 text-[#374151] dark:text-[#0A0B0E]" />
                  <span>Edit Profile &amp; Target Exam</span>
                </button>
              )}
            </div>

            {/* Reset Stats */}
            {onResetStats && !isEditing && (
              <div className="order-[14] md:order-none">
                {showResetConfirm ? (
                  <div className="bg-[#FEF2F2] border border-[#FCA5A5] dark:bg-[#331517] dark:border-[#DC2626] p-3 rounded-xl text-center space-y-2 animate-fadeIn">
                    <div className="text-[11px] text-[#93000A] dark:text-white font-medium">
                      Reset career stats to 0 LP, 0 matches, and Level 1?
                    </div>
                    <div className="flex gap-2">
                      <button
                        onClick={() => {
                          soundManager.playTap();
                          if (currentUser && needsEmailVerification(currentUser)) {
                            setShowResetConfirm(false);
                            onRequireVerification?.(
                              'Please verify your email address before resetting your career stats.'
                            );
                            return;
                          }
                          onResetStats();
                          setShowResetConfirm(false);
                        }}
                        className="flex-1 bg-[#B91C1C] hover:bg-[#93000A] dark:bg-[#DC2626] dark:hover:bg-[#B91C1C] text-white font-bold py-1.5 px-2 rounded-lg text-[11px] cursor-pointer"
                      >
                        Confirm Reset
                      </button>
                      <button
                        onClick={() => setShowResetConfirm(false)}
                        className="flex-1 bg-white hover:bg-[#F3EFE9] text-[#374151] border border-[#E5E0D8] dark:bg-[#181B22] dark:hover:bg-[#222630] dark:text-[#D1D5DB] dark:border-[#272B36] font-bold py-1.5 px-2 rounded-lg text-[11px] cursor-pointer"
                      >
                        Cancel
                      </button>
                    </div>
                  </div>
                ) : (
                  <button
                    type="button"
                    onClick={() => {
                      if (currentUser && needsEmailVerification(currentUser)) {
                        soundManager.playTap();
                        onRequireVerification?.(
                          'Please verify your email address before resetting your career stats.'
                        );
                        return;
                      }
                      setShowResetConfirm(true);
                    }}
                    className="w-full text-center text-xs font-medium text-[#374151] hover:text-[#B91C1C] dark:text-[#9CA3AF] dark:hover:text-white py-1.5 transition-colors cursor-pointer"
                  >
                    Calibrate / Reset Stats to 0 LP (Fresh Start)
                  </button>
                )}
              </div>
            )}
          </div>

          {/* RIGHT COLUMN ON DESKTOP: Cloud Sync, VIP, Analytics, Guides, Settings & Admin */}
          <div className="contents md:flex md:flex-col md:col-span-6 md:gap-3">
            {/* Google Authentication & Cloud Sync Card */}
            <div className="order-1 md:order-none">
              <GoogleAuthCard
                currentUser={currentUser}
                isSyncing={isSyncing}
                onUserChange={onUserChange}
                onUpdatePlayer={onUpdatePlayer}
                onManualSync={onManualSync}
                onSignOut={onSignOut}
                onRequireVerification={(_user, reason) => onRequireVerification?.(reason)}
              />
            </div>

            {/* Admin PYQ Ingestion Pipeline Button (Prominent for Admin) */}
            {isAdmin && (
              <button
                onClick={() => {
                  soundManager.playTap();
                  if (typeof window !== 'undefined') {
                    window.location.hash = 'admin-pyq';
                  }
                  onClose();
                }}
                className="order-2 md:order-none w-full py-3 px-3.5 bg-[#FEF3C7] hover:bg-[#FDE68A]/80 border border-[#FDE68A] dark:bg-[#3A190A] dark:hover:bg-[#4A210D] dark:border-[#8A4423] rounded-2xl dark:rounded-xl text-[#111318] dark:text-white text-xs font-bold flex items-center justify-between transition dark:shadow-none cursor-pointer"
              >
                <div className="flex items-center gap-2.5 min-w-0">
                  <div className="w-9 h-9 rounded-lg bg-white text-[#B45309] border border-[#FDE68A] dark:bg-[#111318] dark:text-[#FB923C] dark:border-[#8A4423] flex items-center justify-center text-sm shrink-0">
                    📁
                  </div>
                  <div className="text-left min-w-0">
                    <div className="text-[#111318] dark:text-white font-semibold flex items-center gap-1.5 flex-wrap">
                      <span>PYQ PDF Importer</span>
                      <span className="text-[10px] bg-white text-[#B45309] border border-[#FDE68A] rounded-full dark:rounded-sm dark:bg-white dark:text-[#0A0B0E] dark:border-transparent px-2 dark:px-1.5 py-0.5 font-bold tracking-wider uppercase">
                        Admin
                      </span>
                    </div>
                    <div className="text-[11px] text-[#374151] dark:text-[#D1D5DB] font-normal truncate">Extract &amp; review govt exam questions</div>
                  </div>
                </div>
                <span className="text-xs text-[#B45309] bg-white border border-[#E5E0D8] dark:text-white font-semibold dark:bg-[#111318] px-2.5 py-1 rounded-lg dark:border-[#8A4423] shrink-0 ml-2">
                  Open →
                </span>
              </button>
            )}

            {/* VIP Membership Banner in Profile (VocabClashLogo preserved untouched) */}
            <div 
              onClick={() => {
                soundManager.playTap();
                onOpenPremium();
              }}
              className="order-3 md:order-none bg-[#FFF7ED] hover:bg-[#FFEDD5]/80 border border-[#FED7AA] dark:bg-[#181B22] dark:border-[#8A4423] dark:hover:border-[#FB923C]/70 rounded-2xl dark:rounded-xl p-3 md:p-3.5 flex items-center justify-between cursor-pointer transition-all dark:shadow-none"
            >
              <div className="flex items-center gap-2.5 min-w-0">
                <VocabClashLogo size="md" className="rounded-xl ring-1 ring-[#FDBA74]/80 dark:ring-1 dark:ring-[#8A4423] shadow-xs dark:shadow-none shrink-0" />
                <div className="min-w-0">
                  <div className="flex items-center gap-1.5 flex-wrap">
                    <span className="text-[13px] font-semibold text-[#111318] dark:text-white">
                      {subscription.isPremium ? 'VIP Active' : 'VocabClash VIP'}
                    </span>
                    <span className="text-[10px] bg-white text-[#C2410C] border border-[#FED7AA] rounded-full dark:rounded-sm dark:bg-[#C2410C] dark:text-white dark:border-transparent px-2 dark:px-1.5 py-0.5 font-bold uppercase">
                      {subscription.isPremium ? (subscription.planName || 'Active') : 'Ad-Free'}
                    </span>
                  </div>
                  <div className="text-[11px] text-[#374151] dark:text-[#FB923C] truncate">
                    {subscription.isPremium
                      ? (subscription.renewalDate || 'Premium Member')
                      : 'Always ad-free · 1v1 Arena pass'}
                  </div>
                </div>
              </div>

              <div className="px-2.5 py-1 rounded-lg bg-white border border-[#FED7AA] text-[#C2410C] dark:bg-transparent dark:border-transparent dark:p-0 dark:text-white text-xs font-semibold flex items-center gap-0.5 shrink-0 ml-2">
                <span>{subscription.isPremium ? 'Manage' : 'View'}</span>
                <ChevronRight className="w-3.5 h-3.5 dark:w-4 dark:h-4 dark:text-[#FB923C]" />
              </div>
            </div>

            {/* Detailed Performance Analytics Shortcut */}
            {onOpenStats && (
              <button
                onClick={() => {
                  soundManager.playTap();
                  onClose();
                  onOpenStats();
                }}
                className="order-6 md:order-none w-full bg-white hover:bg-[#FAF8F5] border border-[#E5E0D8] shadow-[0_1px_2px_rgba(15,23,42,0.03)] dark:bg-[#181B22] dark:hover:bg-[#222630] dark:border-[#8A4423] dark:hover:border-[#FB923C]/70 p-3 rounded-2xl dark:rounded-xl flex items-center justify-between text-left transition-all group dark:shadow-none cursor-pointer"
              >
                <div className="flex items-center gap-3 min-w-0">
                  <div className="w-10 h-10 rounded-lg dark:rounded-full bg-[#FEF3C7] text-[#B45309] border border-[#FDE68A] dark:bg-[#3A190A] dark:text-[#FB923C] dark:border-[#8A4423] flex items-center justify-center group-hover:scale-105 transition-transform shrink-0">
                    <BarChart3 className="w-4 h-4" />
                  </div>
                  <div className="min-w-0">
                    <div className="text-[13px] font-semibold text-[#111318] dark:text-white group-hover:text-[#C2410C] dark:group-hover:text-[#FB923C] truncate">
                      Performance &amp; Daily Accuracy Graph
                    </div>
                    <div className="text-[11px] text-[#374151] dark:text-[#9CA3AF] truncate">
                      Total solved, right/wrong counts &amp; monthly trend
                    </div>
                  </div>
                </div>
                <ChevronRight className="w-4 h-4 text-[#6B7280] dark:text-[#D1D5DB] group-hover:text-[#111318] dark:group-hover:text-white group-hover:translate-x-0.5 transition-all shrink-0 ml-2" />
              </button>
            )}

            {/* How VocabClash Works Guide Button */}
            {(onOpenAppGuide || onOpenTour) && !isEditing && (
              <button
                onClick={() => {
                  soundManager.playTap();
                  if (onOpenAppGuide) {
                    onOpenAppGuide();
                  } else if (onOpenTour) {
                    onOpenTour();
                  }
                }}
                className="order-8 md:order-none w-full bg-white hover:bg-[#FAF8F5] border border-[#E5E0D8] shadow-[0_1px_2px_rgba(15,23,42,0.03)] dark:bg-[#181B22] dark:hover:bg-[#222630] dark:border-[#272B36] text-[#111318] dark:text-white font-semibold p-3 rounded-xl text-xs flex items-center justify-between dark:shadow-none transition-all cursor-pointer"
              >
                <div className="flex items-center gap-3 min-w-0">
                  <div className="w-9 h-9 dark:w-10 dark:h-10 rounded-lg bg-[#EFF6FF] text-[#0051AF] border border-[#BFDBFE] dark:bg-[#3A190A] dark:border-[#8A4423] dark:text-[#FB923C] flex items-center justify-center shrink-0">
                    <BookOpen className="w-4 h-4 shrink-0" />
                  </div>
                  <div className="text-left min-w-0">
                    <div className="text-[13px] text-[#111318] dark:text-white font-semibold">App Guide &amp; Rules</div>
                    <div className="text-[11px] text-[#374151] dark:text-[#9CA3AF] font-normal truncate">How 1v1 duels, LP &amp; Mistake Vault work</div>
                  </div>
                </div>
                <ChevronRight className="w-4 h-4 text-[#6B7280] dark:text-[#9CA3AF] shrink-0 ml-2" />
              </button>
            )}

            {/* Notifications & Devices Settings */}
            {!isEditing && (
              <div className="order-9 md:order-none space-y-2">
                <button
                  type="button"
                  onClick={() => {
                    soundManager.playTap();
                    setShowNotificationSettings((prev) => !prev);
                  }}
                  className="w-full bg-white hover:bg-[#FAF8F5] border border-[#E5E0D8] shadow-[0_1px_2px_rgba(15,23,42,0.03)] dark:bg-[#181B22] dark:hover:bg-[#222630] dark:border-[#272B36] text-[#111318] dark:text-white font-semibold p-3 rounded-xl text-xs flex items-center justify-between dark:shadow-none transition-all cursor-pointer"
                >
                  <div className="flex items-center gap-3 min-w-0">
                    <div className="w-9 h-9 dark:w-10 dark:h-10 rounded-lg bg-[#FEF3C7] text-[#B45309] border border-[#FDE68A] dark:bg-[#3A190A] dark:text-[#FB923C] dark:border-[#8A4423] flex items-center justify-center shrink-0">
                      <Bell className="w-4 h-4" />
                    </div>
                    <div className="text-left min-w-0">
                      <div className="text-[13px] text-[#111318] dark:text-white font-semibold">Notification Settings</div>
                      <div className="text-[11px] text-[#374151] dark:text-[#9CA3AF] font-normal truncate">
                        Alert preferences &amp; devices
                      </div>
                    </div>
                  </div>
                  <ChevronRight
                    className={`w-4 h-4 text-[#6B7280] dark:text-[#9CA3AF] transition-transform shrink-0 ml-2 ${
                      showNotificationSettings ? 'rotate-90 text-[#B45309] dark:text-[#FB923C]' : ''
                    }`}
                  />
                </button>
                {showNotificationSettings && (
                  <div className="pt-1">
                    <NotificationSettingsPanel currentUserUid={currentUser?.uid} compact />
                  </div>
                )}
              </div>
            )}

            {/* 24/7 Help & Support Button */}
            {!isEditing && (
              <button
                onClick={() => {
                  soundManager.playTap();
                  setShowSupportModal(true);
                }}
                className="order-10 md:order-none w-full bg-white hover:bg-[#FAF8F5] border border-[#E5E0D8] shadow-[0_1px_2px_rgba(15,23,42,0.03)] dark:bg-[#181B22] dark:hover:bg-[#222630] dark:border-[#272B36] text-[#111318] dark:text-white font-semibold p-3 rounded-xl text-xs flex items-center justify-between dark:shadow-none transition-all cursor-pointer"
              >
                <div className="flex items-center gap-3 min-w-0">
                  <div className="w-9 h-9 dark:w-10 dark:h-10 rounded-lg bg-[#F0FDFA] text-[#0F766E] border border-[#99F6E4] dark:bg-[#3A190A] dark:text-[#FB923C] dark:border-[#8A4423] flex items-center justify-center shrink-0">
                    <LifeBuoy className="w-4 h-4" />
                  </div>
                  <div className="text-left min-w-0">
                    <div className="text-[13px] text-[#111318] dark:text-white font-semibold flex items-center gap-1.5 flex-wrap">
                      <span>Help &amp; Aspirant Support</span>
                      <span className="text-[10px] bg-[#EFF6FF] text-[#0051AF] border border-[#BFDBFE] dark:bg-[#111318] dark:text-white dark:border-[#3E4454] px-1.5 py-0.2 rounded font-mono font-semibold tabular-nums">
                        24/7
                      </span>
                    </div>
                    <div className="text-[11px] text-[#0051AF] dark:text-[#FB923C] font-mono truncate">support@vocabclash.in</div>
                  </div>
                </div>
                <ChevronRight className="w-4 h-4 text-[#6B7280] dark:text-[#9CA3AF] shrink-0 ml-2" />
              </button>
            )}

            {/* Legal & Account Button */}
            {!isEditing && (
              <button
                onClick={() => {
                  soundManager.playTap();
                  setShowLegalModal(true);
                }}
                className="order-11 md:order-none w-full bg-white hover:bg-[#FAF8F5] border border-[#E5E0D8] shadow-[0_1px_2px_rgba(15,23,42,0.03)] dark:bg-[#181B22] dark:hover:bg-[#222630] dark:border-[#272B36] text-[#111318] dark:text-white font-semibold p-3 rounded-xl text-xs flex items-center justify-between dark:shadow-none transition-all cursor-pointer"
              >
                <div className="flex items-center gap-3 min-w-0">
                  <div className="w-9 h-9 dark:w-10 dark:h-10 rounded-lg bg-[#F3EFE9] text-[#374151] border border-[#E5E0D8] dark:bg-[#3A190A] dark:text-[#FB923C] dark:border-[#8A4423] flex items-center justify-center shrink-0">
                    <Scale className="w-4 h-4" />
                  </div>
                  <div className="text-left min-w-0">
                    <div className="text-[13px] text-[#111318] dark:text-white font-semibold">
                      Legal &amp; Account
                    </div>
                    <div className="text-[11px] text-[#374151] dark:text-[#9CA3AF] font-normal truncate">Privacy, terms &amp; account settings</div>
                  </div>
                </div>
                <ChevronRight className="w-4 h-4 text-[#6B7280] dark:text-[#9CA3AF] shrink-0 ml-2" />
              </button>
            )}

            {/* Admin Tools (Admin UID/Email Only) */}
            {isAdmin && (
              <div className="order-[13] md:order-none space-y-2 pt-1">
                <button
                  onClick={() => {
                    soundManager.playTap();
                    if (onOpenBattleAnalytics) {
                      onOpenBattleAnalytics();
                    } else if (typeof window !== 'undefined') {
                      window.location.hash = 'admin-analytics';
                    }
                    onClose();
                  }}
                  className="w-full py-2.5 px-3.5 bg-[#F0FDFA] hover:bg-[#D5F2EE] border border-[#0F766E] text-[#003733] dark:bg-[#181B22] dark:hover:bg-[#222630] dark:border-[#3E4454] dark:text-white rounded-xl text-xs font-semibold flex items-center justify-between transition dark:shadow-none cursor-pointer"
                >
                  <div className="flex items-center gap-2 min-w-0">
                    <BarChart3 className="w-4 h-4 text-[#0F766E] dark:text-[#FB923C] shrink-0" />
                    <span className="truncate">1v1 Battle Analytics &amp; Funnel</span>
                  </div>
                  <span className="text-[11px] bg-[#0F766E] text-white dark:bg-[#111318] dark:border dark:border-[#3E4454] dark:text-white px-2.5 py-1 rounded-lg font-semibold shrink-0 ml-2">Open Metrics →</span>
                </button>

                <button
                  onClick={() => {
                    soundManager.playTap();
                    if (typeof window !== 'undefined') {
                      window.location.hash = 'admin-pyq';
                    }
                    onClose();
                  }}
                  className="w-full py-2.5 px-3.5 bg-[#FEF3C7] hover:bg-[#FDE68A]/70 border border-[#FDE68A] text-[#111318] dark:bg-[#3A190A] dark:hover:bg-[#4A210D] dark:border-[#8A4423] dark:text-white rounded-xl text-xs font-semibold flex items-center justify-between transition dark:shadow-none cursor-pointer"
                >
                  <div className="flex items-center gap-2 min-w-0">
                    <span>📁</span>
                    <span className="truncate">Admin PYQ PDF Importer</span>
                  </div>
                  <span className="text-[11px] bg-white text-[#B45309] border border-[#E5E0D8] dark:bg-[#111318] dark:text-white dark:border-[#8A4423] px-2.5 py-1 rounded-lg font-semibold shrink-0 ml-2">Open Portal →</span>
                </button>

                <button
                  onClick={() => {
                    soundManager.playTap();
                    setShowAdminVipModal(!showAdminVipModal);
                  }}
                  className="w-full py-2.5 px-3.5 bg-[#F3E8FF] hover:bg-[#E9D5FF]/70 border border-[#E9D5FF] text-[#111318] dark:bg-[#C2410C] dark:hover:bg-[#D94E14] dark:border-[#FB923C] dark:text-white rounded-xl text-xs font-semibold flex items-center justify-between transition dark:shadow-none cursor-pointer"
                >
                  <div className="flex items-center gap-2 min-w-0">
                    <Crown className="w-4 h-4 text-[#6D28D9] dark:text-white shrink-0" />
                    <span className="truncate">Admin VIP &amp; Grant Portal</span>
                  </div>
                  <span className="text-[11px] bg-white text-[#6D28D9] border border-[#E5E0D8] dark:bg-white dark:text-[#0A0B0E] dark:border-transparent px-2.5 py-1 rounded-lg font-semibold shrink-0 ml-2">
                    {showAdminVipModal ? 'Close ▲' : 'Manage Grants →'}
                  </span>
                </button>

                {showAdminVipModal && (
                  <div className="bg-white border border-[#E9D5FF] dark:bg-[#181B22] dark:border-[#8A4423] rounded-xl p-3 space-y-3 animate-fadeIn text-left shadow-sm dark:shadow-none">
                    <div className="flex items-center justify-between">
                      <span className="text-xs font-bold text-[#6D28D9] dark:text-white flex items-center gap-1.5">
                        <Crown className="w-3.5 h-3.5 text-[#6D28D9] dark:text-[#FB923C]" />
                        Grant User VIP Entitlement
                      </span>
                      <span className="text-[9px] bg-[#F3E8FF] text-[#6D28D9] dark:bg-[#3A190A] dark:text-[#FB923C] dark:border dark:border-[#8A4423] px-2 py-0.5 rounded-full font-bold">Admin Only</span>
                    </div>

                    {/* Active Grants List */}
                    <div className="bg-[#FAF8F5] dark:bg-[#111318] p-2 rounded-lg border border-[#E5E0D8] dark:border-[#272B36] space-y-1.5">
                      <div className="text-[10px] font-bold text-[#6B7280] dark:text-[#9CA3AF] uppercase tracking-wider">
                        Active Configured Grants
                      </div>
                      {MANUAL_ENTITLEMENT_GRANTS.map(grant => (
                        <div key={grant.uid} className="flex items-center justify-between text-[11px] bg-white dark:bg-[#181B22] p-2 rounded border border-[#E5E0D8] dark:border-[#272B36]">
                          <div className="truncate mr-2">
                            <div className="font-semibold text-[#111318] dark:text-white truncate">{grant.email}</div>
                            <div className="text-[10px] text-[#6D28D9] dark:text-[#9CA3AF] font-mono truncate">{grant.uid}</div>
                            <div className="text-[10px] text-[#0F766E] dark:text-[#2DD4BF] font-medium">
                              {grant.subscription.planName} • Active 1 Month (Nov 5, 2026)
                            </div>
                          </div>
                          <button
                            type="button"
                            disabled={grantLoading}
                            onClick={() => {
                              setTargetUidInput(grant.uid);
                              setTargetEmailInput(grant.email);
                              handleGrantVip(grant.uid, grant.email);
                            }}
                            className="shrink-0 px-2.5 py-1 bg-[#6D28D9] hover:bg-[#5B21B6] dark:bg-[#C2410C] dark:hover:bg-[#D94E14] text-white rounded text-[10px] font-bold transition cursor-pointer disabled:opacity-50"
                          >
                            {grantLoading ? 'Syncing...' : 'Sync Cloud'}
                          </button>
                        </div>
                      ))}
                    </div>

                    {/* Manual Input Form */}
                    <div className="space-y-2">
                      <div>
                        <label className="text-[10px] text-[#374151] dark:text-[#9CA3AF] block mb-0.5 font-semibold">User Firebase UID</label>
                        <input
                          type="text"
                          value={targetUidInput}
                          onChange={e => setTargetUidInput(e.target.value)}
                          placeholder="Target Firebase UID"
                          className="w-full bg-white dark:bg-[#111318] border border-[#E5E0D8] dark:border-[#272B36] rounded-lg px-2.5 py-1.5 text-xs text-[#111318] dark:text-white font-mono focus:outline-none focus:border-[#6D28D9] dark:focus:border-[#8A4423]"
                        />
                      </div>
                      <div>
                        <label className="text-[10px] text-[#374151] dark:text-[#9CA3AF] block mb-0.5 font-semibold">User Email (Optional)</label>
                        <input
                          type="text"
                          value={targetEmailInput}
                          onChange={e => setTargetEmailInput(e.target.value)}
                          placeholder="aspirant@gmail.com"
                          className="w-full bg-white dark:bg-[#111318] border border-[#E5E0D8] dark:border-[#272B36] rounded-lg px-2.5 py-1.5 text-xs text-[#111318] dark:text-white font-mono focus:outline-none focus:border-[#6D28D9] dark:focus:border-[#8A4423]"
                        />
                      </div>
                      <div>
                        <label className="text-[10px] text-[#374151] dark:text-[#9CA3AF] block mb-0.5 font-semibold">Plan</label>
                        <select
                          value={targetPlanId}
                          onChange={e => setTargetPlanId(e.target.value as SubscriptionPlanId)}
                          className="w-full bg-white dark:bg-[#111318] border border-[#E5E0D8] dark:border-[#272B36] rounded-lg px-2.5 py-1.5 text-xs text-[#111318] dark:text-white focus:outline-none focus:border-[#6D28D9] dark:focus:border-[#8A4423]"
                        >
                          <option value="monthly">Monthly VIP (₹19) - 1 Month</option>
                          <option value="quarterly">Quarterly VIP - 3 Months</option>
                          <option value="annual">Annual VIP - 1 Year</option>
                          <option value="lifetime">Lifetime VIP - Permanent</option>
                        </select>
                      </div>

                      {grantMessage && (
                        <div className={`p-2 rounded text-[11px] font-medium ${
                          grantMessage.type === 'success'
                            ? 'bg-[#F0FDFA] border border-[#99F6E4] text-[#003733] dark:bg-[#0D2C28] dark:border-[#14B8A6] dark:text-[#CCFBF1]'
                            : 'bg-[#FEF2F2] border border-[#FCA5A5] text-[#93000A] dark:bg-[#331517] dark:border-[#DC2626] dark:text-[#FECACA]'
                        }`}>
                          {grantMessage.text}
                        </div>
                      )}

                      <button
                        type="button"
                        disabled={grantLoading}
                        onClick={() => handleGrantVip()}
                        className="w-full py-2 bg-[#6D28D9] hover:bg-[#5B21B6] dark:bg-[#C2410C] dark:hover:bg-[#D94E14] text-white rounded-lg text-xs font-bold shadow-sm dark:shadow-none transition cursor-pointer disabled:opacity-50"
                      >
                        {grantLoading ? 'Writing to Firestore...' : 'Grant VIP in Cloud Firestore'}
                      </button>
                    </div>
                  </div>
                )}
              </div>
            )}
          </div>
        </div>

        {/* Support & Help Modal */}
        {showSupportModal && (
          <SupportModal
            onClose={() => setShowSupportModal(false)}
            player={player}
            subscription={subscription}
          />
        )}

        {/* ⚖️ Legal & Account Modal */}
        {showLegalModal && (
          <LegalAccountModal
            currentUser={currentUser}
            onClose={() => setShowLegalModal(false)}
            onSignOut={async () => {
              setShowLegalModal(false);
              if (onSignOut) {
                await onSignOut();
              }
            }}
            onAccountDeleted={() => {
              setShowLegalModal(false);
              onClose();
              if (onUserChange) onUserChange(null);
            }}
          />
        )}
      </div>
    </div>
  );
};
