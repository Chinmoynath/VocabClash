import React, { useState } from 'react';
import { PlayerProfile, ExamType, UserSubscription, DailyStreakState, SubscriptionPlanId } from '../types';
import { soundManager } from '../utils/audio';
import { User as FirebaseUser } from 'firebase/auth';
import { MANUAL_ENTITLEMENT_GRANTS, grantAdminUserSubscription } from '../services/subscriptionEntitlements';
import { GoogleAuthCard } from './GoogleAuthCard';
import { VocabClashLogo } from './VocabClashLogo';
import { extractCleanUserName, resolvePlayerName } from '../utils/nameHelper';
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
    <div className="fixed inset-0 z-50 bg-slate-950/90 backdrop-blur-md flex items-center justify-center p-3 sm:p-4 md:p-6 animate-fadeIn">
      <div className="w-full max-w-sm md:max-w-3xl lg:max-w-4xl xl:max-w-5xl bg-slate-900 border border-slate-700/90 rounded-3xl p-4 sm:p-5 md:p-6 shadow-2xl relative max-h-[92vh] md:max-h-[88vh] overflow-y-auto space-y-3.5 md:space-y-5 no-scrollbar md:custom-scrollbar">
        {/* Header */}
        <div className="flex items-center justify-between md:pb-3.5 md:border-b md:border-slate-800/80">
          <div>
            <h3 className="font-extrabold text-sm md:text-base text-slate-100 flex items-center gap-1.5 md:gap-2">
              <User className="w-4 h-4 md:w-5 md:h-5 text-amber-400" />
              Aspirant Profile & Cadre
            </h3>
            <p className="hidden md:block text-[11px] text-slate-400 mt-0.5 pl-7">
              Cadre rank, target track, career stats &amp; cloud sync
            </p>
          </div>
          <button
            onClick={() => {
              soundManager.playTap();
              onClose();
            }}
            aria-label="Close profile modal"
            className="w-8 h-8 md:w-9 md:h-9 rounded-full bg-slate-800 hover:bg-slate-700 text-slate-400 hover:text-slate-200 flex items-center justify-center border border-slate-700 transition-colors cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Responsive Layout Body: Original vertical sequence on mobile (< md), balanced 2-column grid on laptop/desktop (md+) */}
        <div className="flex flex-col gap-3.5 md:grid md:grid-cols-12 md:gap-5 md:items-start">
          {/* LEFT COLUMN ON DESKTOP: Identity, Career Stats, Honors & Primary Profile Action */}
          <div className="contents md:flex md:flex-col md:col-span-6 md:gap-3.5">
            {/* Profile Card */}
            <div className="order-4 md:order-none bg-gradient-to-b from-slate-800 to-slate-900/95 border border-slate-700 rounded-2xl p-4 md:p-5 text-center space-y-2 md:space-y-3 shadow-lg">
              <div className="relative w-16 h-16 md:w-20 md:h-20 mx-auto">
                {player.photoURL && !isEditing ? (
                  <img
                    src={player.photoURL}
                    alt={player.name}
                    className="w-16 h-16 md:w-20 md:h-20 rounded-full object-cover shadow-lg border-2 border-amber-300 mx-auto"
                    referrerPolicy="no-referrer"
                  />
                ) : (
                  <div className="w-16 h-16 md:w-20 md:h-20 rounded-full bg-gradient-to-tr from-amber-600 to-amber-400 flex items-center justify-center text-3xl md:text-4xl shadow-lg border-2 border-amber-300 mx-auto">
                    {avatar}
                  </div>
                )}
                {isEditing && (
                  <div className="absolute -bottom-1 -right-1 bg-amber-500 text-slate-950 p-1 rounded-full text-xs">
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
                      className="px-2 py-1 rounded-xl bg-indigo-950 text-indigo-300 border border-indigo-500 text-[10px] font-bold flex items-center gap-1"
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
                      className={`w-8 h-8 rounded-full text-lg flex items-center justify-center border ${
                        avatar === av ? 'border-amber-400 bg-amber-950/60 scale-110' : 'border-slate-700 bg-slate-800'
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
                    className="bg-slate-900 border border-slate-700 rounded-xl px-3 py-1.5 text-center text-sm font-bold text-slate-100 w-full focus:outline-none focus:border-amber-400"
                  />
                  {currentUser && extractCleanUserName(currentUser.displayName, currentUser.email) !== name && (
                    <button
                      type="button"
                      onClick={() => setName(extractCleanUserName(currentUser.displayName, currentUser.email))}
                      className="text-[10px] text-sky-400 hover:underline font-medium block mx-auto mt-1"
                    >
                      Use Account Name: {extractCleanUserName(currentUser.displayName, currentUser.email)}
                    </button>
                  )}
                </div>
              ) : (
                <div>
                  <h2 className="text-base md:text-lg font-extrabold text-slate-100">
                    {resolvePlayerName({
                      cloudName: player.name,
                      authDisplayName: currentUser?.displayName,
                      email: currentUser?.email || player.email
                    })}
                  </h2>
                  {currentUser?.email && (
                    <div className="text-[10px] md:text-xs text-slate-400 font-mono mt-0.5 break-all">{currentUser.email}</div>
                  )}
                </div>
              )}

              <div className="text-xs md:text-[13px] font-semibold text-amber-400 flex items-center justify-center gap-1.5 max-w-full px-2">
                <Shield className="w-3.5 h-3.5 shrink-0" />
                <span className="truncate">{player.tierTitle || getCategoryTierTitle(player.tier, player.targetExam)}</span>
              </div>

              {isEditing ? (
                <div className="space-y-1 text-left">
                  <label className="text-[10px] font-bold text-cyan-400 uppercase tracking-wider block text-center flex items-center justify-center gap-1">
                    <Target className="w-3.5 h-3.5 text-cyan-400" />
                    <span>Select Your Target Post / Exam:</span>
                  </label>
                  <select
                    value={targetExam}
                    onChange={e => setTargetExam(e.target.value)}
                    className="bg-slate-900 border border-cyan-500/40 rounded-xl px-2.5 py-1.5 text-xs text-cyan-300 w-full font-semibold focus:outline-none focus:border-cyan-400 shadow-inner"
                  >
                    {TARGET_EXAM_GROUPS.map((groupObj, gIdx) => (
                      <optgroup
                        key={gIdx}
                        label={groupObj.group}
                        className="bg-slate-950 font-bold text-cyan-300 py-1"
                      >
                        {groupObj.exams.map(ex => (
                          <option
                            key={ex}
                            value={ex}
                            className="bg-slate-900 text-slate-200 font-medium py-1"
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
                      className="w-full max-w-full relative overflow-hidden bg-gradient-to-r from-cyan-950/40 via-slate-900/90 to-sky-950/30 hover:from-cyan-950/60 hover:to-sky-950/50 border border-cyan-500/30 hover:border-cyan-400/60 p-3.5 md:p-4 rounded-2xl text-xs transition-all duration-200 cursor-pointer group shadow-[0_2px_12px_rgba(6,182,212,0.08)] hover:shadow-[0_4px_20px_rgba(6,182,212,0.18)] text-left space-y-2"
                      title="Click to edit target exam & aspirant profile"
                    >
                      {/* Subtle decorative glow */}
                      <div className="absolute top-0 right-0 w-24 h-24 bg-cyan-500/10 rounded-full blur-2xl pointer-events-none -mr-8 -mt-8 group-hover:bg-cyan-400/15 transition-all" />

                      {/* Top Header Row: Target Label, Badge & Edit Button */}
                      <div className="flex items-center justify-between gap-2 relative z-10">
                        <div className="flex items-center gap-1.5 flex-wrap min-w-0">
                          <span className="text-[10px] font-extrabold uppercase tracking-wider text-cyan-400 flex items-center gap-1">
                            <Target className="w-3.5 h-3.5 text-cyan-400 group-hover:scale-110 transition-transform" />
                            <span>Target Track:</span>
                          </span>
                          <span className="px-2 py-0.5 rounded-md bg-cyan-500/15 border border-cyan-400/30 text-cyan-300 text-[10px] font-extrabold tracking-wide uppercase shadow-sm">
                            {cadreConfig.icon} {parsed.tag}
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
                          className="flex items-center gap-1 text-[11px] px-2.5 py-1 rounded-lg bg-cyan-500/10 hover:bg-cyan-500/25 text-cyan-300 hover:text-cyan-100 border border-cyan-500/30 hover:border-cyan-400/70 transition-all shrink-0 font-bold cursor-pointer shadow-sm group/btn"
                        >
                          <Pencil className="w-3 h-3 text-cyan-400 group-hover/btn:scale-110 transition-transform" />
                          <span>Change</span>
                        </button>
                      </div>

                      {/* Detail Row: Cadre Post Title */}
                      <div className="relative z-10 text-xs font-semibold text-cyan-100/90 group-hover:text-cyan-50 leading-relaxed break-words pl-0.5">
                        {parsed.detail}
                      </div>

                      {/* Category Cadre & Active Perk preview */}
                      <div className="relative z-10 pt-1.5 border-t border-cyan-500/20 flex flex-col gap-0.5">
                        <div className="text-[10px] text-cyan-400 font-bold flex items-center gap-1">
                          <Sparkles className="w-3 h-3 text-cyan-400" />
                          <span>{currentCadre.title}</span>
                        </div>
                        <div className="text-[10.5px] text-cyan-200/80 line-clamp-1 pl-4 font-medium">
                          Perks: {currentCadre.perks.slice(0, 2).join(' • ')}
                        </div>
                      </div>
                    </div>
                  );
                })()
              )}
            </div>

            {/* Stats Grid */}
            <div className="order-5 md:order-none grid grid-cols-4 gap-1.5 md:gap-2.5 text-center text-xs">
              <div className="bg-slate-800/80 p-2 md:p-2.5 rounded-xl border border-slate-700">
                <div className="text-[9px] md:text-[10px] text-slate-400">Total LP</div>
                <div className="font-mono font-extrabold tabular-nums text-amber-400 text-xs md:text-sm mt-0.5">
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
                className="bg-slate-800/80 hover:bg-slate-800 p-2 md:p-2.5 rounded-xl border border-amber-500/30 hover:border-amber-400/80 transition-all text-left group cursor-pointer"
                title="Click to view full accuracy & performance analytics"
              >
                <div className="text-[9px] md:text-[10px] text-slate-400 flex items-center justify-between">
                  <span>PYQ Score</span>
                  <BarChart3 className="w-2.5 h-2.5 text-amber-400 group-hover:scale-110 transition-transform" />
                </div>
                <div className="font-mono font-extrabold tabular-nums text-sky-400 text-xs md:text-sm mt-0.5 text-center">
                  {player.pyqScore || 0}
                </div>
              </button>

              <div className="bg-slate-800/80 p-2 md:p-2.5 rounded-xl border border-slate-700">
                <div className="text-[9px] md:text-[10px] text-slate-400">Matches</div>
                <div className="font-mono font-extrabold tabular-nums text-slate-200 text-xs md:text-sm mt-0.5">
                  {player.matchesPlayed}
                </div>
              </div>

              <button
                onClick={() => {
                  soundManager.playTap();
                  onClose();
                  onOpenStreak();
                }}
                className="bg-orange-950/60 hover:bg-orange-950/80 p-2 md:p-2.5 rounded-xl border border-orange-600/60 hover:border-orange-400 transition-colors cursor-pointer"
              >
                <div className="text-[9px] md:text-[10px] text-orange-300">Streak 🔥</div>
                <div className="font-mono font-extrabold tabular-nums text-orange-400 text-xs md:text-sm mt-0.5">
                  {dailyStreak.currentStreak}d
                </div>
              </button>
            </div>

            {/* Badges Earned */}
            <div className="order-7 md:order-none space-y-1.5 md:bg-slate-800/40 md:border md:border-slate-800/90 md:rounded-2xl md:p-3.5">
              <div className="text-xs font-bold text-slate-300">Honors &amp; Badges:</div>
              <div className="flex flex-wrap gap-1.5">
                {player.badges && player.badges.length > 0 ? (
                  player.badges.map((badge, idx) => (
                    <span
                      key={idx}
                      className="bg-slate-800 border border-slate-700 text-slate-300 px-2.5 py-1 rounded-xl text-[11px] font-medium"
                    >
                      {badge}
                    </span>
                  ))
                ) : (
                  <span className="bg-slate-800 border border-slate-700 text-slate-400 px-2.5 py-1 rounded-xl text-[11px]">
                    🏛️ SSC Aspirant
                  </span>
                )}
                {player.matchesPlayed >= 10 && (
                  <span className="bg-indigo-950/80 border border-indigo-700/60 text-indigo-300 px-2.5 py-1 rounded-xl text-[11px] font-medium">
                    ⚔️ 10+ Duels Veteran
                  </span>
                )}
                {player.winStreak >= 3 && (
                  <span className="bg-orange-950/80 border border-orange-700/60 text-orange-300 px-2.5 py-1 rounded-xl text-[11px] font-medium">
                    🔥 {player.winStreak}-Streak Hot
                  </span>
                )}
                {dailyStreak.currentStreak >= 7 && (
                  <span className="bg-amber-950/80 border border-amber-700/60 text-amber-300 px-2.5 py-1 rounded-xl text-[11px] font-medium">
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
                  className="w-full bg-emerald-600 hover:bg-emerald-500 text-white font-bold p-2.5 md:p-3 rounded-xl text-xs flex items-center justify-center gap-1.5 shadow-md cursor-pointer disabled:opacity-60"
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
                  className="w-full bg-slate-800 hover:bg-slate-700 border border-slate-700 text-slate-200 font-bold p-2.5 md:p-3 rounded-xl text-xs flex items-center justify-center gap-1.5 cursor-pointer transition-colors"
                >
                  <Edit3 className="w-4 h-4" />
                  <span>EDIT PROFILE & TARGET EXAM</span>
                </button>
              )}
            </div>

            {/* Reset Stats */}
            {onResetStats && !isEditing && (
              <div className="order-[14] md:order-none">
                {showResetConfirm ? (
                  <div className="bg-rose-950/80 border border-rose-600/80 p-2.5 rounded-xl text-center space-y-2 animate-fadeIn">
                    <div className="text-[11px] text-rose-200 font-medium">
                      Reset career stats to 0 LP, 0 matches, and Level 1?
                    </div>
                    <div className="flex gap-2">
                      <button
                        onClick={() => {
                          soundManager.playTap();
                          onResetStats();
                          setShowResetConfirm(false);
                        }}
                        className="flex-1 bg-rose-600 hover:bg-rose-500 text-white font-bold py-1 px-2 rounded-lg text-[10px]"
                      >
                        Confirm Reset
                      </button>
                      <button
                        onClick={() => setShowResetConfirm(false)}
                        className="flex-1 bg-slate-800 hover:bg-slate-700 text-slate-300 font-bold py-1 px-2 rounded-lg text-[10px]"
                      >
                        Cancel
                      </button>
                    </div>
                  </div>
                ) : (
                  <button
                    type="button"
                    onClick={() => setShowResetConfirm(true)}
                    className="w-full text-center text-[10px] text-slate-500 hover:text-slate-400 py-1 transition-colors cursor-pointer"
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
                className="order-2 md:order-none w-full py-2.5 px-3.5 bg-gradient-to-r from-amber-950/90 to-amber-900/90 hover:from-amber-900 hover:to-amber-800 border-2 border-amber-500/80 rounded-2xl text-amber-200 text-xs font-black flex items-center justify-between transition shadow-lg shadow-amber-950/50 cursor-pointer animate-pulse"
              >
                <div className="flex items-center gap-2.5">
                  <div className="w-7 h-7 rounded-xl bg-amber-500/20 text-amber-400 border border-amber-500/50 flex items-center justify-center text-sm shrink-0">
                    📁
                  </div>
                  <div className="text-left">
                    <div className="text-amber-300 font-extrabold flex items-center gap-1.5">
                      <span>PYQ PDF Importer</span>
                      <span className="text-[9px] bg-amber-500 text-slate-950 px-1.5 py-0.2 rounded font-black tracking-wider uppercase">
                        Admin
                      </span>
                    </div>
                    <div className="text-[10px] text-amber-400/80 font-normal">Extract &amp; Review Govt Exam Questions</div>
                  </div>
                </div>
                <span className="text-xs text-amber-400 font-bold bg-amber-500/20 px-2 py-1 rounded-xl border border-amber-500/40 shrink-0">
                  Open →
                </span>
              </button>
            )}

            {/* VIP Membership Banner in Profile */}
            <div 
              onClick={() => {
                soundManager.playTap();
                onOpenPremium();
              }}
              className="order-3 md:order-none bg-gradient-to-r from-purple-950/90 via-indigo-950/80 to-purple-900/90 border border-purple-600/60 rounded-2xl p-3 md:p-3.5 flex items-center justify-between cursor-pointer hover:border-purple-400 transition-all shadow-lg shadow-purple-950/40"
            >
              <div className="flex items-center gap-2.5">
                <VocabClashLogo size="md" className="rounded-xl ring-2 ring-purple-400/50 shadow-md shrink-0" />
                <div>
                  <div className="flex items-center gap-1.5">
                    <span className="text-xs font-black text-white">
                      {subscription.isPremium ? 'VIP Active' : 'VocabClash VIP'}
                    </span>
                    <span className="text-[9px] bg-purple-900 text-purple-200 border border-purple-500/50 px-1.5 py-0.2 rounded font-bold uppercase">
                      {subscription.isPremium ? (subscription.planName || 'Active') : 'Ad-Free'}
                    </span>
                  </div>
                  <div className="text-[10px] text-purple-300">
                    {subscription.isPremium
                      ? (subscription.renewalDate || 'Premium Member')
                      : 'Always Ad-Free • 1v1 Arena Pass'}
                  </div>
                </div>
              </div>

              <div className="text-purple-300 text-xs font-bold flex items-center gap-0.5 shrink-0">
                <span>{subscription.isPremium ? 'Manage' : 'View'}</span>
                <ChevronRight className="w-4 h-4" />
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
                className="order-6 md:order-none w-full bg-slate-800/60 hover:bg-slate-800 border border-amber-500/30 hover:border-amber-400/60 p-2.5 md:p-3 rounded-2xl flex items-center justify-between text-left transition-all group shadow-sm cursor-pointer"
              >
                <div className="flex items-center gap-2.5">
                  <div className="w-7 h-7 rounded-xl bg-amber-500/15 text-amber-400 flex items-center justify-center border border-amber-500/30 group-hover:scale-105 transition-transform shrink-0">
                    <BarChart3 className="w-4 h-4" />
                  </div>
                  <div>
                    <div className="text-xs font-black text-slate-100 group-hover:text-amber-300">
                      Performance &amp; Daily Accuracy Graph
                    </div>
                    <div className="text-[10px] text-slate-400">
                      Total Solved, Right/Wrong counts &amp; monthly trend
                    </div>
                  </div>
                </div>
                <ChevronRight className="w-4 h-4 text-slate-500 group-hover:text-amber-400 group-hover:translate-x-0.5 transition-all shrink-0" />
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
                className="order-8 md:order-none w-full bg-slate-900/90 hover:bg-slate-800/90 border border-slate-800 text-slate-200 font-bold p-3 rounded-xl text-xs flex items-center justify-between shadow-sm transition-all cursor-pointer"
              >
                <div className="flex items-center gap-2.5">
                  <BookOpen className="w-4 h-4 text-sky-400 shrink-0" />
                  <div className="text-left">
                    <div className="text-slate-100 font-bold">App Guide &amp; Rules</div>
                    <div className="text-[10px] text-slate-400 font-normal">How 1v1 duels, LP &amp; Mistake Vault work</div>
                  </div>
                </div>
                <ChevronRight className="w-4 h-4 text-slate-400 shrink-0" />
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
                  className="w-full bg-slate-900/90 hover:bg-slate-800/90 border border-slate-800 text-slate-200 font-bold p-3 rounded-xl text-xs flex items-center justify-between shadow-sm transition-all cursor-pointer"
                >
                  <div className="flex items-center gap-2.5">
                    <div className="w-7 h-7 rounded-lg bg-amber-500/15 text-amber-400 border border-amber-500/30 flex items-center justify-center shrink-0">
                      <Bell className="w-4 h-4" />
                    </div>
                    <div className="text-left">
                      <div className="text-slate-100 font-bold">Notification Settings</div>
                      <div className="text-[10px] text-slate-400 font-normal">
                        Alert preferences &amp; devices
                      </div>
                    </div>
                  </div>
                  <ChevronRight
                    className={`w-4 h-4 text-slate-400 transition-transform shrink-0 ${
                      showNotificationSettings ? 'rotate-90 text-amber-400' : ''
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
                className="order-10 md:order-none w-full bg-gradient-to-r from-slate-900 to-slate-800 hover:from-slate-800 hover:to-slate-700 border border-slate-700/90 text-slate-200 font-bold p-2.5 md:p-3 rounded-xl text-xs flex items-center justify-between shadow-sm transition-all cursor-pointer"
              >
                <div className="flex items-center gap-2.5">
                  <div className="w-7 h-7 rounded-lg bg-sky-500/20 text-sky-400 border border-sky-500/30 flex items-center justify-center shrink-0">
                    <LifeBuoy className="w-4 h-4" />
                  </div>
                  <div className="text-left">
                    <div className="text-slate-100 font-bold flex items-center gap-1.5">
                      <span>Help &amp; Aspirant Support</span>
                      <span className="text-[9px] bg-sky-950 text-sky-300 border border-sky-800/80 px-1.5 py-0.2 rounded font-mono font-normal">
                        24/7
                      </span>
                    </div>
                    <div className="text-[10px] text-sky-400 font-mono">support@vocabclash.in</div>
                  </div>
                </div>
                <ChevronRight className="w-4 h-4 text-slate-400 shrink-0" />
              </button>
            )}

            {/* Legal & Account Button */}
            {!isEditing && (
              <button
                onClick={() => {
                  soundManager.playTap();
                  setShowLegalModal(true);
                }}
                className="order-11 md:order-none w-full bg-gradient-to-r from-slate-900 to-slate-800 hover:from-slate-800 hover:to-slate-700 border border-slate-700/90 text-slate-200 font-bold p-2.5 md:p-3 rounded-xl text-xs flex items-center justify-between shadow-sm transition-all cursor-pointer"
              >
                <div className="flex items-center gap-2.5">
                  <div className="w-7 h-7 rounded-lg bg-amber-500/20 text-amber-400 border border-amber-500/30 flex items-center justify-center shrink-0">
                    <Scale className="w-4 h-4" />
                  </div>
                  <div className="text-left">
                    <div className="text-slate-100 font-bold">
                      ⚖ Legal &amp; Account
                    </div>
                    <div className="text-[10px] text-slate-400">Privacy, Terms &amp; Account Settings</div>
                  </div>
                </div>
                <ChevronRight className="w-4 h-4 text-slate-400 shrink-0" />
              </button>
            )}

            {/* Admin Tools (Admin UID/Email Only) */}
            {isAdmin && (
              <div className="order-[13] md:order-none space-y-1.5 pt-1">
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
                  className="w-full py-2.5 px-3 bg-emerald-500/10 hover:bg-emerald-500/20 border border-emerald-500/40 rounded-xl text-emerald-300 text-xs font-bold flex items-center justify-between transition shadow-sm cursor-pointer"
                >
                  <div className="flex items-center gap-2">
                    <span>📊</span>
                    <span>1v1 Battle Analytics &amp; Funnel</span>
                  </div>
                  <span className="text-[10px] bg-emerald-500/20 px-2 py-0.5 rounded font-mono shrink-0">Open Metrics →</span>
                </button>

                <button
                  onClick={() => {
                    soundManager.playTap();
                    if (typeof window !== 'undefined') {
                      window.location.hash = 'admin-pyq';
                    }
                    onClose();
                  }}
                  className="w-full py-2.5 px-3 bg-amber-500/10 hover:bg-amber-500/20 border border-amber-500/40 rounded-xl text-amber-300 text-xs font-bold flex items-center justify-between transition shadow-sm cursor-pointer"
                >
                  <div className="flex items-center gap-2">
                    <span>📁</span>
                    <span>Admin PYQ PDF Importer</span>
                  </div>
                  <span className="text-[10px] bg-amber-500/20 px-2 py-0.5 rounded font-mono shrink-0">Open Portal →</span>
                </button>

                <button
                  onClick={() => {
                    soundManager.playTap();
                    setShowAdminVipModal(!showAdminVipModal);
                  }}
                  className="w-full py-2.5 px-3 bg-purple-500/10 hover:bg-purple-500/20 border border-purple-500/40 rounded-xl text-purple-300 text-xs font-bold flex items-center justify-between transition shadow-sm cursor-pointer"
                >
                  <div className="flex items-center gap-2">
                    <span>👑</span>
                    <span>Admin VIP &amp; Premium Grant Portal</span>
                  </div>
                  <span className="text-[10px] bg-purple-500/20 px-2 py-0.5 rounded font-mono shrink-0">
                    {showAdminVipModal ? 'Close ▲' : 'Manage Grants →'}
                  </span>
                </button>

                {showAdminVipModal && (
                  <div className="bg-slate-900 border border-purple-500/40 rounded-xl p-3 space-y-3 animate-fadeIn text-left">
                    <div className="flex items-center justify-between">
                      <span className="text-xs font-bold text-purple-300 flex items-center gap-1.5">
                        <Crown className="w-3.5 h-3.5 text-purple-400" />
                        Grant User VIP Entitlement
                      </span>
                      <span className="text-[9px] bg-purple-500/20 text-purple-300 px-1.5 py-0.5 rounded font-bold">Admin Only</span>
                    </div>

                    {/* Active Grants List */}
                    <div className="bg-slate-950 p-2 rounded-lg border border-slate-800 space-y-1.5">
                      <div className="text-[10px] font-bold text-slate-400 uppercase tracking-wider">
                        Active Configured Grants
                      </div>
                      {MANUAL_ENTITLEMENT_GRANTS.map(grant => (
                        <div key={grant.uid} className="flex items-center justify-between text-[11px] bg-slate-900/80 p-2 rounded border border-slate-800">
                          <div className="truncate mr-2">
                            <div className="font-semibold text-slate-200 truncate">{grant.email}</div>
                            <div className="text-[10px] text-purple-400 font-mono truncate">{grant.uid}</div>
                            <div className="text-[10px] text-emerald-400 font-medium">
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
                            className="shrink-0 px-2 py-1 bg-purple-600 hover:bg-purple-500 text-white rounded text-[10px] font-bold transition cursor-pointer disabled:opacity-50"
                          >
                            {grantLoading ? 'Syncing...' : 'Sync Cloud'}
                          </button>
                        </div>
                      ))}
                    </div>

                    {/* Manual Input Form */}
                    <div className="space-y-2">
                      <div>
                        <label className="text-[10px] text-slate-400 block mb-0.5 font-semibold">User Firebase UID</label>
                        <input
                          type="text"
                          value={targetUidInput}
                          onChange={e => setTargetUidInput(e.target.value)}
                          placeholder="Target Firebase UID"
                          className="w-full bg-slate-950 border border-slate-800 rounded-lg px-2.5 py-1.5 text-xs text-white font-mono focus:outline-none focus:border-purple-500"
                        />
                      </div>
                      <div>
                        <label className="text-[10px] text-slate-400 block mb-0.5 font-semibold">User Email (Optional)</label>
                        <input
                          type="text"
                          value={targetEmailInput}
                          onChange={e => setTargetEmailInput(e.target.value)}
                          placeholder="aspirant@gmail.com"
                          className="w-full bg-slate-950 border border-slate-800 rounded-lg px-2.5 py-1.5 text-xs text-white font-mono focus:outline-none focus:border-purple-500"
                        />
                      </div>
                      <div>
                        <label className="text-[10px] text-slate-400 block mb-0.5 font-semibold">Plan</label>
                        <select
                          value={targetPlanId}
                          onChange={e => setTargetPlanId(e.target.value as SubscriptionPlanId)}
                          className="w-full bg-slate-950 border border-slate-800 rounded-lg px-2.5 py-1.5 text-xs text-white focus:outline-none focus:border-purple-500"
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
                            ? 'bg-emerald-950/80 border border-emerald-500 text-emerald-300'
                            : 'bg-rose-950/80 border border-rose-500 text-rose-300'
                        }`}>
                          {grantMessage.text}
                        </div>
                      )}

                      <button
                        type="button"
                        disabled={grantLoading}
                        onClick={() => handleGrantVip()}
                        className="w-full py-2 bg-gradient-to-r from-purple-600 to-indigo-600 hover:from-purple-500 hover:to-indigo-500 text-white rounded-lg text-xs font-black shadow-md transition cursor-pointer disabled:opacity-50"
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
