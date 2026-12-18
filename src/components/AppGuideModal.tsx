import React, { useState } from 'react';
import {
  X,
  BookOpen,
  Swords,
  Award,
  Layers,
  Zap,
  Users,
  Calendar,
  Trophy,
  Target,
  CheckCircle2,
  AlertCircle,
  Clock,
  Flame,
  ArrowRight,
  Sparkles,
} from 'lucide-react';
import { soundManager } from '../utils/audio';
import { useTheme } from '../contexts/ThemeContext';

interface AppGuideModalProps {
  isOpen: boolean;
  onClose: () => void;
  onNavigate?: (tab: 'arena' | 'practice' | 'mistakes' | 'leaderboard') => void;
  onStart1v1?: () => void;
  onStartFriendLobby?: () => void;
  onStartDailyChallenge?: () => void;
  onStartSpeedBlitz?: () => void;
}

type GuideSection =
  | 'overview'
  | '1v1_arena'
  | 'ranks_lp'
  | 'mistake_vault'
  | 'pyq_drill'
  | 'daily_challenge'
  | 'speed_blitz'
  | 'play_friend'
  | 'leaderboard';

export const AppGuideModal: React.FC<AppGuideModalProps> = ({
  isOpen,
  onClose,
  onNavigate,
  onStart1v1,
  onStartFriendLobby,
  onStartDailyChallenge,
  onStartSpeedBlitz,
}) => {
  const { isDark } = useTheme();
  const [activeSection, setActiveSection] = useState<GuideSection>('overview');

  if (!isOpen) return null;

  const sections = [
    { id: 'overview' as GuideSection, label: 'Overview', icon: BookOpen },
    { id: '1v1_arena' as GuideSection, label: '1v1 Arena', icon: Swords },
    { id: 'ranks_lp' as GuideSection, label: 'Govt Ranks & LP', icon: Award },
    { id: 'mistake_vault' as GuideSection, label: 'Flashcards & Vault', icon: Layers },
    { id: 'pyq_drill' as GuideSection, label: 'PYQ Drill', icon: Target },
    { id: 'daily_challenge' as GuideSection, label: 'Daily Challenge', icon: Calendar },
    { id: 'speed_blitz' as GuideSection, label: 'Speed Blitz', icon: Zap },
    { id: 'play_friend' as GuideSection, label: 'Play a Friend', icon: Users },
    { id: 'leaderboard' as GuideSection, label: 'Leaderboard', icon: Trophy },
  ];

  const cardSurface = isDark
    ? 'bg-[#171B24] border border-[#262C3A]'
    : 'bg-[#F8FAFC] border border-[#E2E8F0]';

  const nestedSurface = isDark
    ? 'bg-[#12151C] border border-[#262C3A]'
    : 'bg-white border border-[#E2E8F0]';

  const headingText = isDark ? 'text-[#F8FAFC]' : 'text-[#0F172A]';
  const bodyText = isDark ? 'text-[#CBD5E1]' : 'text-[#334155]';
  const mutedText = isDark ? 'text-[#94A3B8]' : 'text-[#64748B]';
  const subTitleText = isDark ? 'text-[#E2E8F0]' : 'text-[#1E293B]';
  const accentIcon = isDark ? 'text-[#38BDF8]' : 'text-[#0051AF]';
  const accentText = isDark ? 'text-[#38BDF8]' : 'text-[#0051AF]';
  const primaryCta = isDark
    ? 'bg-[#0284C7] hover:bg-[#0EA5E9] text-white shadow-sm'
    : 'bg-[#0051AF] hover:bg-[#003F8A] text-white shadow-sm';

  return (
    <div
      id="app-guide-modal-backdrop"
      className={`fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 md:p-6 backdrop-blur-md animate-fadeIn ${
        isDark ? 'bg-black/75' : 'bg-slate-900/50'
      }`}
      onClick={onClose}
    >
      <div
        id="app-guide-modal-container"
        className={`w-full max-w-4xl rounded-2xl overflow-hidden flex flex-col max-h-[92vh] transition-colors ${
          isDark
            ? 'bg-[#12151C] border border-[#1F2430] text-[#F8FAFC] shadow-[0_20px_48px_rgba(0,0,0,0.65)]'
            : 'bg-white border border-[#E2E8F0] text-[#0F172A] shadow-[0_14px_34px_rgba(15,23,42,0.12)]'
        }`}
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div
          className={`p-4 sm:p-5 border-b flex items-center justify-between shrink-0 ${
            isDark
              ? 'border-[#1F2430] bg-[#12151C]'
              : 'border-[#E2E8F0] bg-white'
          }`}
        >
          <div className="flex items-center gap-3">
            <div
              className={`w-10 h-10 rounded-xl border flex items-center justify-center shrink-0 ${
                isDark
                  ? 'bg-[#0B2239] border-[#1E3A5F] text-[#38BDF8]'
                  : 'bg-[#EFF6FF] border-[#BFDBFE] text-[#0051AF]'
              }`}
            >
              <BookOpen className="w-5 h-5" />
            </div>
            <div>
              <h2 className={`text-base sm:text-lg font-bold flex items-center gap-2 ${headingText}`}>
                <span>App Guide &amp; Official Rules</span>
              </h2>
              <p className={`text-xs ${mutedText}`}>
                Complete rules for 1v1 battles, govt ranks, spaced repetition &amp; exam modes
              </p>
            </div>
          </div>
          <button
            id="close-app-guide-btn"
            type="button"
            onClick={() => {
              soundManager.playTap();
              onClose();
            }}
            className={`w-8 h-8 rounded-lg border flex items-center justify-center transition-colors cursor-pointer shrink-0 ${
              isDark
                ? 'bg-[#171B24] hover:bg-[#1E2430] text-[#CBD5E1] hover:text-white border-[#262C3A]'
                : 'bg-[#F8FAFC] hover:bg-[#F1F5F9] text-[#475569] hover:text-[#0F172A] border-[#E2E8F0]'
            }`}
            aria-label="Close Guide"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Section Navigation Tabs */}
        <div
          className={`border-b px-3 sm:px-4 py-2 flex items-center gap-1.5 overflow-x-auto no-scrollbar shrink-0 ${
            isDark
              ? 'border-[#1F2430] bg-[#0E1117]'
              : 'border-[#E2E8F0] bg-[#F8FAFC]'
          }`}
        >
          {sections.map((sec) => {
            const Icon = sec.icon;
            const isActive = activeSection === sec.id;
            return (
              <button
                key={sec.id}
                id={`guide-tab-${sec.id}`}
                type="button"
                onClick={() => {
                  soundManager.playTap();
                  setActiveSection(sec.id);
                }}
                className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium whitespace-nowrap transition-colors cursor-pointer ${
                  isActive
                    ? isDark
                      ? 'bg-[#171B24] text-[#7DD3FC] border border-[#262C3A] shadow-sm'
                      : 'bg-[#EFF6FF] text-[#0051AF] border border-[#BFDBFE] shadow-sm font-semibold'
                    : isDark
                      ? 'text-[#94A3B8] hover:text-[#E2E8F0] hover:bg-[#171B24]/70 border border-transparent'
                      : 'text-[#64748B] hover:text-[#0F172A] hover:bg-white border border-transparent'
                }`}
              >
                <Icon
                  className={`w-3.5 h-3.5 ${
                    isActive ? accentIcon : mutedText
                  }`}
                />
                <span>{sec.label}</span>
              </button>
            );
          })}
        </div>

        {/* Main Guide Content Body */}
        <div
          className={`flex-1 overflow-y-auto p-4 sm:p-6 space-y-6 text-sm leading-relaxed custom-scrollbar ${
            isDark ? 'bg-[#12151C]' : 'bg-white'
          }`}
        >
          {/* SECTION: OVERVIEW */}
          {activeSection === 'overview' && (
            <div className="space-y-6 animate-fadeIn">
              <div>
                <h3 className={`text-lg font-bold mb-2 ${headingText}`}>Welcome to VocabClash</h3>
                <p className={`text-sm ${bodyText}`}>
                  VocabClash is India&apos;s dedicated exam vocabulary platform for SSC (CGL, CHSL, CPO, MTS), Banking (IBPS, SBI), Defence (CDS, AFCAT, NDA), and DSSSB exams. We convert static textbook cramming into high-retention active recall through timed 1v1 duels, automated spaced repetition, and 24,000+ authentic PYQs.
                </p>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-3">
                {[
                  {
                    section: '1v1_arena' as GuideSection,
                    icon: Swords,
                    title: '1v1 Battle Arena',
                    desc: 'Head-to-head live battles, speed scoring, negative marking & combos.',
                  },
                  {
                    section: 'ranks_lp' as GuideSection,
                    icon: Award,
                    title: 'Govt Ranks, LP & Level',
                    desc: 'How Level (Lv.) and LP work, promotions from Aspirant to Apex Officer.',
                  },
                  {
                    section: 'mistake_vault' as GuideSection,
                    icon: Layers,
                    title: 'Flashcards & Vault',
                    desc: 'Leitner 5-box spaced repetition and automated error capture.',
                  },
                  {
                    section: 'pyq_drill' as GuideSection,
                    icon: Target,
                    title: 'PYQ Practice Drill',
                    desc: 'Untimed practice with exam filters, Hindi meanings & mnemonics.',
                  },
                  {
                    section: 'daily_challenge' as GuideSection,
                    icon: Calendar,
                    title: 'Daily Challenge',
                    desc: '20 synchronized daily questions to build your active streak.',
                  },
                  {
                    section: 'play_friend' as GuideSection,
                    icon: Users,
                    title: 'Play a Friend',
                    desc: 'Create private room codes to duel your batchmate in real-time.',
                  },
                ].map((item) => {
                  const CardIcon = item.icon;
                  return (
                    <button
                      key={item.section}
                      type="button"
                      onClick={() => {
                        soundManager.playTap();
                        setActiveSection(item.section);
                      }}
                      className={`p-3.5 rounded-xl border text-left transition cursor-pointer ${
                        isDark
                          ? 'bg-[#171B24] hover:bg-[#1E2430] border-[#262C3A] hover:border-[#334155]'
                          : 'bg-[#F8FAFC] hover:bg-[#EFF6FF]/70 border-[#E2E8F0] hover:border-[#BFDBFE]'
                      }`}
                    >
                      <div className="flex items-center gap-2 mb-1.5">
                        <CardIcon className={`w-4 h-4 ${accentIcon}`} />
                        <span className={`font-semibold text-xs ${headingText}`}>{item.title}</span>
                      </div>
                      <p className={`text-xs ${mutedText}`}>{item.desc}</p>
                    </button>
                  );
                })}
              </div>

              <div className={`p-4 rounded-xl space-y-2 ${cardSurface}`}>
                <h4 className={`font-bold text-xs uppercase tracking-wider flex items-center gap-1.5 ${headingText}`}>
                  <CheckCircle2 className={`w-4 h-4 ${accentIcon}`} />
                  <span>The 3-Step Vocab Mastery Loop</span>
                </h4>
                <div className={`grid grid-cols-1 md:grid-cols-3 gap-3 pt-1 text-xs ${bodyText}`}>
                  <div className={`p-2.5 rounded-lg ${nestedSurface}`}>
                    <div className={`font-bold mb-1 ${subTitleText}`}>1. Practice &amp; Test</div>
                    <div>Solve targeted PYQs or compete in 1v1 Arena under strict 15-second exam clock pressure.</div>
                  </div>
                  <div className={`p-2.5 rounded-lg ${nestedSurface}`}>
                    <div className={`font-bold mb-1 ${subTitleText}`}>2. Auto Mistake Vault</div>
                    <div>Every slip-up is captured automatically—no manual notebook notes or flashcard making required.</div>
                  </div>
                  <div className={`p-2.5 rounded-lg ${nestedSurface}`}>
                    <div className={`font-bold mb-1 ${subTitleText}`}>3. Spaced Repetition</div>
                    <div>Review due words on days 1, 3, 7, and 14 using flip flashcards until permanently retained.</div>
                  </div>
                </div>
              </div>
            </div>
          )}

          {/* SECTION: 1v1 BATTLE ARENA */}
          {activeSection === '1v1_arena' && (
            <div className="space-y-5 animate-fadeIn">
              <div>
                <h3 className={`text-lg font-bold flex items-center gap-2 ${headingText}`}>
                  <Swords className={`w-5 h-5 ${accentIcon}`} />
                  <span>1v1 Battle Arena Rules</span>
                </h3>
                <p className={`text-xs mt-1 ${bodyText}`}>
                  Real-time head-to-head vocabulary battles simulating real exam hall time constraints.
                </p>
              </div>

              <div className={`p-4 rounded-xl space-y-3 ${cardSurface}`}>
                <h4 className={`font-bold text-xs uppercase tracking-wider ${headingText}`}>
                  Round Time &amp; Speed Scoring
                </h4>
                <p className={`text-xs ${mutedText}`}>
                  Each round has a strict <strong>15-second countdown</strong>. Faster answers earn more points:
                </p>
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-xs">
                  <div className={`p-2.5 rounded-lg text-center ${nestedSurface}`}>
                    <div className={`font-bold text-base font-mono ${accentText}`}>+150 pts</div>
                    <div className={`font-medium ${subTitleText}`}>Lightning Fast</div>
                    <div className={`text-[10px] ${mutedText}`}>&gt; 75% time left (&lt; 3.7s)</div>
                  </div>
                  <div className={`p-2.5 rounded-lg text-center ${nestedSurface}`}>
                    <div className={`font-bold text-base font-mono ${accentText}`}>+125 pts</div>
                    <div className={`font-medium ${subTitleText}`}>Quick Recall</div>
                    <div className={`text-[10px] ${mutedText}`}>&gt; 50% time left (&lt; 7.5s)</div>
                  </div>
                  <div className={`p-2.5 rounded-lg text-center ${nestedSurface}`}>
                    <div className={`font-bold text-base font-mono ${subTitleText}`}>+100 pts</div>
                    <div className={`font-medium ${subTitleText}`}>Deliberate</div>
                    <div className={`text-[10px] ${mutedText}`}>&gt; 25% time left (&lt; 11.2s)</div>
                  </div>
                  <div className={`p-2.5 rounded-lg text-center ${nestedSurface}`}>
                    <div className={`font-bold text-base font-mono ${mutedText}`}>+75 pts</div>
                    <div className={`font-medium ${subTitleText}`}>Last Second</div>
                    <div className={`text-[10px] ${mutedText}`}>&lt; 25% time left</div>
                  </div>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
                <div className={`p-3.5 rounded-xl ${cardSurface}`}>
                  <div
                    className={`flex items-center gap-1.5 font-bold mb-1.5 ${
                      isDark ? 'text-rose-400' : 'text-[#BA1A1A]'
                    }`}
                  >
                    <AlertCircle className="w-4 h-4" />
                    <span>Negative Marking (-40 Points)</span>
                  </div>
                  <p className={bodyText}>
                    Just like in official SSC and government exams, wrong answers carry a <strong>-40 point penalty</strong>. Blind guessing hurts your rank score; eliminate distractors carefully.
                  </p>
                </div>

                <div className={`p-3.5 rounded-xl ${cardSurface}`}>
                  <div
                    className={`flex items-center gap-1.5 font-bold mb-1.5 ${
                      isDark ? 'text-amber-400' : 'text-[#B45309]'
                    }`}
                  >
                    <Flame className="w-4 h-4" />
                    <span>Combo Streak Multipliers</span>
                  </div>
                  <p className={bodyText}>
                    Consecutive correct answers build a combo streak. Each combo level adds <strong>+15% bonus points</strong> to your score (up to a maximum +50% bonus).
                  </p>
                </div>
              </div>

              <div className={`p-3.5 rounded-xl space-y-1.5 text-xs ${cardSurface}`}>
                <div className={`font-bold ${subTitleText}`}>How Matchmaking Works</div>
                <p className={bodyText}>
                  When you press <strong>Find Match</strong>, the system searches for a live human aspirant for <strong>5 seconds</strong>. If no live player is currently in the queue, you are instantly paired with a calibrated aspirant bot matching your exact LP range and cadre.
                </p>
                <p className={`text-[11px] ${mutedText}`}>
                  Bot opponents possess human-like reaction times (1.5s to 9s), varying accuracy levels based on question difficulty, and natural mistakes on tough questions.
                </p>
              </div>

              {onStart1v1 && (
                <div className="pt-2">
                  <button
                    type="button"
                    onClick={() => {
                      soundManager.playTap();
                      onClose();
                      onStart1v1();
                    }}
                    className={`w-full py-2.5 px-4 rounded-xl font-bold text-xs flex items-center justify-center gap-2 transition cursor-pointer ${primaryCta}`}
                  >
                    <span>Start 1v1 Battle Now</span>
                    <ArrowRight className="w-4 h-4" />
                  </button>
                </div>
              )}
            </div>
          )}

          {/* SECTION: GOVT SERVICE RANKS & LP */}
          {activeSection === 'ranks_lp' && (
            <div className="space-y-5 animate-fadeIn">
              <div>
                <h3 className={`text-lg font-bold flex items-center gap-2 ${headingText}`}>
                  <Award className={`w-5 h-5 ${accentIcon}`} />
                  <span>Govt Service Ranks, LP &amp; Player Level</span>
                </h3>
                <p className={`text-xs mt-1 ${bodyText}`}>
                  Understand how your Player Level (Lv.), League Points (LP), and competitive Government Cadre ranks work together.
                </p>
              </div>

              <div
                className={`p-4 rounded-xl border space-y-3 text-xs ${
                  isDark
                    ? 'bg-[#171B24] border-[#1E3A5F]'
                    : 'bg-[#EFF6FF]/60 border-[#BFDBFE]'
                }`}
              >
                <div className="flex items-center gap-2">
                  <div
                    className={`w-7 h-7 rounded-lg border flex items-center justify-center font-bold font-mono text-xs ${
                      isDark
                        ? 'bg-[#0B2239] border-[#1E3A5F] text-[#38BDF8]'
                        : 'bg-[#EFF6FF] border-[#93C5FD] text-[#0051AF]'
                    }`}
                  >
                    Lv.
                  </div>
                  <div>
                    <h4 className={`font-bold text-xs ${headingText}`}>How Player Level (Lv.) Works</h4>
                    <p className={`text-[11px] font-medium ${isDark ? 'text-[#7DD3FC]' : 'text-[#0051AF]'}`}>
                      Lifetime Dedication &amp; Experience Milestone
                    </p>
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
                  <div className={`p-3 rounded-lg space-y-1.5 ${nestedSurface}`}>
                    <div className={`font-bold flex items-center gap-1.5 ${accentText}`}>
                      <Sparkles className="w-3.5 h-3.5" />
                      <span>1. Level (Lv.) = Permanent XP</span>
                    </div>
                    <p className={`text-[11px] leading-relaxed ${bodyText}`}>
                      Your <strong>Player Level (e.g., Lv. 1, Lv. 12, Lv. 40+)</strong> measures total practice volume and cumulative consistency. Unlike LP, <strong>your Level never resets or drops</strong> on defeats.
                    </p>
                  </div>

                  <div className={`p-3 rounded-lg space-y-1.5 ${nestedSurface}`}>
                    <div
                      className={`font-bold flex items-center gap-1.5 ${
                        isDark ? 'text-amber-400' : 'text-[#B45309]'
                      }`}
                    >
                      <Flame className="w-3.5 h-3.5" />
                      <span>2. How to Level Up</span>
                    </div>
                    <p className={`text-[11px] leading-relaxed ${bodyText}`}>
                      Earn XP by battling in the <strong>1v1 Arena</strong>, practicing <strong>PYQ Drills</strong>, completing the <strong>Daily Challenge</strong>, and reviewing flashcards. Every <strong>~3 completed sessions</strong> advances your level milestone.
                    </p>
                  </div>
                </div>

                <div className={`p-3 rounded-lg text-[11px] space-y-2 ${nestedSurface}`}>
                  <div className={`font-bold ${subTitleText}`}>Level (Lv.) vs. League Points (LP) Comparison:</div>
                  <div className={`grid grid-cols-1 sm:grid-cols-2 gap-2 ${mutedText}`}>
                    <div className="flex items-start gap-1.5">
                      <CheckCircle2 className={`w-3.5 h-3.5 shrink-0 mt-0.5 ${accentIcon}`} />
                      <div>
                        <strong className={subTitleText}>Player Level (Lv.):</strong> Measures overall effort, volume &amp; veteran status. Always climbs upward.
                      </div>
                    </div>
                    <div className="flex items-start gap-1.5">
                      <CheckCircle2
                        className={`w-3.5 h-3.5 shrink-0 mt-0.5 ${
                          isDark ? 'text-amber-400' : 'text-[#B45309]'
                        }`}
                      />
                      <div>
                        <strong className={subTitleText}>League Points (LP):</strong> Measures current competitive win-rate &amp; dictates your Govt Cadre rank.
                      </div>
                    </div>
                  </div>
                </div>
              </div>

              <div className={`p-4 rounded-xl space-y-2 text-xs ${cardSurface}`}>
                <h4 className={`font-bold text-xs uppercase tracking-wider ${headingText}`}>
                  How League Points (LP) Are Calculated
                </h4>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 pt-1">
                  <div className={`p-2.5 rounded-lg ${nestedSurface}`}>
                    <div className={`font-bold font-mono ${isDark ? 'text-[#2DD4BF]' : 'text-[#006A63]'}`}>
                      +25 to +40 LP
                    </div>
                    <div className={`font-semibold mt-0.5 ${subTitleText}`}>Victory</div>
                    <div className={`text-[11px] ${mutedText}`}>
                      Earned by defeating an opponent in a ranked 1v1 battle.
                    </div>
                  </div>
                  <div className={`p-2.5 rounded-lg ${nestedSurface}`}>
                    <div className={`font-bold font-mono ${isDark ? 'text-rose-400' : 'text-[#BA1A1A]'}`}>
                      -15 to -25 LP
                    </div>
                    <div className={`font-semibold mt-0.5 ${subTitleText}`}>Defeat</div>
                    <div className={`text-[11px] ${mutedText}`}>
                      Deducted on match loss. Scaled to protect against steep drops.
                    </div>
                  </div>
                  <div className={`p-2.5 rounded-lg ${nestedSurface}`}>
                    <div className={`font-bold font-mono ${accentText}`}>+5 to +10 LP</div>
                    <div className={`font-semibold mt-0.5 ${subTitleText}`}>Draw / Tie</div>
                    <div className={`text-[11px] ${mutedText}`}>
                      Awarded when both competitors finish with identical scores.
                    </div>
                  </div>
                </div>
              </div>

              <div className="space-y-2">
                <h4 className={`font-bold text-xs uppercase tracking-wider ${headingText}`}>
                  The 6 Cadre Rank Tiers
                </h4>
                <div
                  className={`border rounded-xl overflow-hidden text-xs ${
                    isDark ? 'border-[#262C3A]' : 'border-[#E2E8F0]'
                  }`}
                >
                  <div
                    className={`grid grid-cols-12 p-2.5 font-bold border-b ${
                      isDark
                        ? 'bg-[#171B24] text-[#E2E8F0] border-[#262C3A]'
                        : 'bg-[#F8FAFC] text-[#334155] border-[#E2E8F0]'
                    }`}
                  >
                    <div className="col-span-3">Cadre Rank</div>
                    <div className="col-span-3">LP Required</div>
                    <div className="col-span-6">Description &amp; Standard Profile</div>
                  </div>

                  {[
                    {
                      rank: 'Aspirant',
                      lp: '0 – 599 LP',
                      desc: 'New entrant building foundational vocabulary and exam speed.',
                      rankColor: subTitleText,
                    },
                    {
                      rank: 'Clerk / Assistant',
                      lp: '600 – 1199 LP',
                      desc: 'Clearing basic cutoffs; solid grasp of high-frequency words.',
                      rankColor: subTitleText,
                    },
                    {
                      rank: 'Auditor / Accountant',
                      lp: '1200 – 1999 LP',
                      desc: 'Intermediate mastery; consistent recall on synonyms and antonyms.',
                      rankColor: subTitleText,
                    },
                    {
                      rank: 'GST / IT Inspector',
                      lp: '2000 – 2999 LP',
                      desc: 'Senior 4600 GP tier; high accuracy across OWS and tricky idioms.',
                      rankColor: accentText,
                    },
                    {
                      rank: 'Gazetted Officer',
                      lp: '3000 – 4499 LP',
                      desc: 'Elite ranker; long win streaks and master-level response times.',
                      rankColor: isDark ? 'text-amber-400' : 'text-[#B45309]',
                    },
                    {
                      rank: 'Apex Officer',
                      lp: '4500+ LP',
                      desc: 'Top 1% national rankers across India with near-flawless accuracy.',
                      rankColor: isDark ? 'text-[#C4B5FD]' : 'text-[#6D28D9]',
                      isBold: true,
                    },
                  ].map((row, index, arr) => {
                    const isEven = index % 2 === 1;
                    const rowBg = isDark
                      ? isEven
                        ? 'bg-[#171B24]/60'
                        : 'bg-[#12151C]'
                      : isEven
                        ? 'bg-[#F8FAFC]/80'
                        : 'bg-white';
                    const borderClass =
                      index < arr.length - 1
                        ? isDark
                          ? 'border-b border-[#1F2430]'
                          : 'border-b border-[#E2E8F0]'
                        : '';
                    return (
                      <div
                        key={row.rank}
                        className={`grid grid-cols-12 p-2.5 items-center ${rowBg} ${borderClass}`}
                      >
                        <div className={`col-span-3 ${row.isBold ? 'font-bold' : 'font-semibold'} ${row.rankColor}`}>
                          {row.rank}
                        </div>
                        <div className={`col-span-3 font-mono ${mutedText}`}>{row.lp}</div>
                        <div className={`col-span-6 ${mutedText}`}>{row.desc}</div>
                      </div>
                    );
                  })}
                </div>
              </div>

              <div className={`p-3.5 rounded-xl space-y-1.5 text-xs ${cardSurface}`}>
                <div className={`font-bold ${subTitleText}`}>Exam-Specific Cadre Adaptation</div>
                <p className={bodyText}>
                  Your Cadre Title dynamically reflects your chosen target exam:
                </p>
                <div className={`grid grid-cols-2 sm:grid-cols-4 gap-2 pt-1 text-[11px] ${mutedText}`}>
                  <div><strong className={subTitleText}>SSC:</strong> GST/IT Inspector, ASO, AAO</div>
                  <div><strong className={subTitleText}>Banking:</strong> PO, Specialist, Manager</div>
                  <div><strong className={subTitleText}>Defence:</strong> Officer Cadet, Flying Officer</div>
                  <div><strong className={subTitleText}>DSSSB:</strong> DASS Grade-II, ASO, Head Clerk</div>
                </div>
              </div>
            </div>
          )}

          {/* SECTION: FLASHCARDS & MISTAKE VAULT */}
          {activeSection === 'mistake_vault' && (
            <div className="space-y-5 animate-fadeIn">
              <div>
                <h3 className={`text-lg font-bold flex items-center gap-2 ${headingText}`}>
                  <Layers className={`w-5 h-5 ${accentIcon}`} />
                  <span>Flashcards &amp; Mistake Vault</span>
                </h3>
                <p className={`text-xs mt-1 ${bodyText}`}>
                  Automated error retention using the proven scientific Leitner 5-box spaced repetition engine.
                </p>
              </div>

              <div className={`p-3.5 rounded-xl text-xs space-y-1.5 ${cardSurface}`}>
                <div className={`font-bold ${headingText}`}>1. Automatic Error Capture</div>
                <p className={bodyText}>
                  Whenever you answer a question incorrectly in <strong>1v1 Battles</strong>, <strong>Daily Challenge</strong>, or <strong>Practice Mode</strong>, it is instantly captured into your <strong>Mistake Vault</strong>. You never need to pause or manually write vocabulary down.
                </p>
              </div>

              <div className="space-y-2">
                <h4 className={`font-bold text-xs uppercase tracking-wider ${headingText}`}>
                  2. The Leitner 5-Box Spaced Repetition Schedule
                </h4>
                <div className="grid grid-cols-1 sm:grid-cols-5 gap-2 text-xs">
                  {[
                    {
                      box: 'Box 1',
                      status: 'Due Today',
                      interval: 'Review Interval: 1 Day',
                      color: isDark ? 'text-rose-400' : 'text-[#BA1A1A]',
                    },
                    {
                      box: 'Box 2',
                      status: 'Learning',
                      interval: 'Review Interval: 3 Days',
                      color: isDark ? 'text-amber-400' : 'text-[#B45309]',
                    },
                    {
                      box: 'Box 3',
                      status: 'Reviewing',
                      interval: 'Review Interval: 7 Days',
                      color: accentText,
                    },
                    {
                      box: 'Box 4',
                      status: 'Retaining',
                      interval: 'Review Interval: 14 Days',
                      color: isDark ? 'text-indigo-400' : 'text-[#4338CA]',
                    },
                    {
                      box: 'Box 5',
                      status: 'Mastered',
                      interval: 'Permanent Memory',
                      color: isDark ? 'text-[#2DD4BF]' : 'text-[#006A63]',
                    },
                  ].map((item) => (
                    <div key={item.box} className={`p-2.5 rounded-lg text-center ${cardSurface}`}>
                      <div className={`font-bold ${subTitleText}`}>{item.box}</div>
                      <div className={`font-semibold text-[11px] ${item.color}`}>{item.status}</div>
                      <div className={`text-[10px] mt-1 ${mutedText}`}>{item.interval}</div>
                    </div>
                  ))}
                </div>
                <p className={`text-[11px] ${mutedText}`}>
                  When you successfully recall a card during revision, it advances to the next box. If you get it wrong, it resets to Box 1 for reinforcement.
                </p>
              </div>

              <div className={`p-3.5 rounded-xl space-y-1.5 text-xs ${cardSurface}`}>
                <div className={`font-bold ${headingText}`}>3. What Every Flashcard Contains</div>
                <div className={`grid grid-cols-1 sm:grid-cols-2 gap-2 text-[11px] pt-1 ${bodyText}`}>
                  <div>• <strong>Hindi Meaning:</strong> Clear vernacular translation</div>
                  <div>• <strong>Memory Mnemonic:</strong> Visual memory hook &amp; trick</div>
                  <div>• <strong>Root Word Etymology:</strong> Latin/Greek root origin</div>
                  <div>• <strong>Exam Appearance History:</strong> Exact exams &amp; years repeated</div>
                  <div>• <strong>Example Sentence:</strong> High-yield formal usage</div>
                  <div>• <strong>Audio Pronunciation:</strong> Clean native voice readout</div>
                </div>
              </div>

              {onNavigate && (
                <div className="pt-2">
                  <button
                    type="button"
                    onClick={() => {
                      soundManager.playTap();
                      onClose();
                      onNavigate('mistakes');
                    }}
                    className={`w-full py-2.5 px-4 rounded-xl font-bold text-xs flex items-center justify-center gap-2 border transition cursor-pointer ${
                      isDark
                        ? 'bg-[#171B24] hover:bg-[#1E2430] text-[#F8FAFC] border-[#262C3A]'
                        : 'bg-[#F8FAFC] hover:bg-[#EFF6FF] text-[#0F172A] border-[#CBD5E1]'
                    }`}
                  >
                    <span>Open Mistake Vault</span>
                    <ArrowRight className="w-4 h-4" />
                  </button>
                </div>
              )}
            </div>
          )}

          {/* SECTION: PYQ PRACTICE DRILL */}
          {activeSection === 'pyq_drill' && (
            <div className="space-y-5 animate-fadeIn">
              <div>
                <h3 className={`text-lg font-bold flex items-center gap-2 ${headingText}`}>
                  <Target className={`w-5 h-5 ${accentIcon}`} />
                  <span>PYQ Practice Drill</span>
                </h3>
                <p className={`text-xs mt-1 ${bodyText}`}>
                  Untimed, self-paced mastery of 24,000+ authentic government exam questions.
                </p>
              </div>

              <div className={`p-4 rounded-xl space-y-3 text-xs ${cardSurface}`}>
                <h4 className={`font-bold text-xs uppercase tracking-wider ${headingText}`}>
                  How Practice Drills Differ From 1v1 Arena
                </h4>
                <div className={`space-y-2 ${bodyText}`}>
                  <div className="flex items-start gap-2">
                    <CheckCircle2
                      className={`w-4 h-4 shrink-0 mt-0.5 ${
                        isDark ? 'text-[#2DD4BF]' : 'text-[#006A63]'
                      }`}
                    />
                    <div>
                      <strong>No Timer Pressure:</strong> Study questions at your own speed without the 15-second clock.
                    </div>
                  </div>
                  <div className="flex items-start gap-2">
                    <CheckCircle2
                      className={`w-4 h-4 shrink-0 mt-0.5 ${
                        isDark ? 'text-[#2DD4BF]' : 'text-[#006A63]'
                      }`}
                    />
                    <div>
                      <strong>Zero Negative LP Impact:</strong> Experiment and learn new topics without risking your competitive rank points.
                    </div>
                  </div>
                  <div className="flex items-start gap-2">
                    <CheckCircle2
                      className={`w-4 h-4 shrink-0 mt-0.5 ${
                        isDark ? 'text-[#2DD4BF]' : 'text-[#006A63]'
                      }`}
                    />
                    <div>
                      <strong>Full Distractor Breakdown:</strong> Read comprehensive explanations for why the correct option is right, plus detailed meanings for all 3 incorrect distractor options.
                    </div>
                  </div>
                </div>
              </div>

              <div className={`p-3.5 rounded-xl space-y-2 text-xs ${cardSurface}`}>
                <div className={`font-bold ${headingText}`}>Filters Available</div>
                <div className={`grid grid-cols-1 sm:grid-cols-2 gap-2 ${bodyText}`}>
                  <div className={`p-2 rounded-lg ${nestedSurface}`}>
                    <div className={`font-bold ${subTitleText}`}>By Exam Family</div>
                    <div className={`text-[11px] mt-0.5 ${mutedText}`}>
                      SSC (CGL, CHSL, CPO, MTS), Banking (SBI, IBPS), Defence (CDS, AFCAT, NDA), and DSSSB (ASO, DASS G2).
                    </div>
                  </div>
                  <div className={`p-2 rounded-lg ${nestedSurface}`}>
                    <div className={`font-bold ${subTitleText}`}>By Question Category</div>
                    <div className={`text-[11px] mt-0.5 ${mutedText}`}>
                      Synonyms, Antonyms, One Word Substitutions (OWS), and Idioms &amp; Phrases.
                    </div>
                  </div>
                </div>
              </div>

              {onNavigate && (
                <div className="pt-2">
                  <button
                    type="button"
                    onClick={() => {
                      soundManager.playTap();
                      onClose();
                      onNavigate('practice');
                    }}
                    className={`w-full py-2.5 px-4 rounded-xl font-bold text-xs flex items-center justify-center gap-2 transition cursor-pointer ${primaryCta}`}
                  >
                    <span>Open PYQ Practice Drills</span>
                    <ArrowRight className="w-4 h-4" />
                  </button>
                </div>
              )}
            </div>
          )}

          {/* SECTION: DAILY CHALLENGE */}
          {activeSection === 'daily_challenge' && (
            <div className="space-y-5 animate-fadeIn">
              <div>
                <h3 className={`text-lg font-bold flex items-center gap-2 ${headingText}`}>
                  <Calendar className={`w-5 h-5 ${accentIcon}`} />
                  <span>Daily Challenge</span>
                </h3>
                <p className={`text-xs mt-1 ${bodyText}`}>
                  20 synchronized questions released worldwide every 24 hours at midnight.
                </p>
              </div>

              <div className={`p-4 rounded-xl space-y-3 text-xs ${cardSurface}`}>
                <h4 className={`font-bold text-xs uppercase tracking-wider ${headingText}`}>
                  Key Rules &amp; Format
                </h4>
                <div className={`space-y-2 ${bodyText}`}>
                  <div className="flex items-start gap-2">
                    <Clock className={`w-4 h-4 shrink-0 mt-0.5 ${accentIcon}`} />
                    <div>
                      <strong>Synchronized Across India:</strong> Every user gets the exact same 20 questions in the same sequence on any given calendar date.
                    </div>
                  </div>
                  <div className="flex items-start gap-2">
                    <CheckCircle2 className={`w-4 h-4 shrink-0 mt-0.5 ${accentIcon}`} />
                    <div>
                      <strong>Balanced Syllabus:</strong> 5 Synonyms + 5 Antonyms + 5 One Word Substitutions + 5 Idioms.
                    </div>
                  </div>
                  <div className="flex items-start gap-2">
                    <Flame
                      className={`w-4 h-4 shrink-0 mt-0.5 ${
                        isDark ? 'text-amber-400' : 'text-[#B45309]'
                      }`}
                    />
                    <div>
                      <strong>Preserves Daily Streak:</strong> Completing the Daily Challenge guarantees streak continuation and earns bonus LP rewards.
                    </div>
                  </div>
                </div>
              </div>

              {onStartDailyChallenge && (
                <div className="pt-2">
                  <button
                    type="button"
                    onClick={() => {
                      soundManager.playTap();
                      onClose();
                      onStartDailyChallenge();
                    }}
                    className={`w-full py-2.5 px-4 rounded-xl font-bold text-xs flex items-center justify-center gap-2 transition cursor-pointer ${primaryCta}`}
                  >
                    <span>Play Today&apos;s Daily Challenge</span>
                    <ArrowRight className="w-4 h-4" />
                  </button>
                </div>
              )}
            </div>
          )}

          {/* SECTION: SPEED BLITZ */}
          {activeSection === 'speed_blitz' && (
            <div className="space-y-5 animate-fadeIn">
              <div>
                <h3 className={`text-lg font-bold flex items-center gap-2 ${headingText}`}>
                  <Zap className={`w-5 h-5 ${accentIcon}`} />
                  <span>Speed Blitz Sprint</span>
                </h3>
                <p className={`text-xs mt-1 ${bodyText}`}>
                  High-intensity rapid-fire vocabulary reflex sprints.
                </p>
              </div>

              <div className={`p-4 rounded-xl space-y-2 text-xs ${cardSurface}`}>
                <h4 className={`font-bold text-xs uppercase tracking-wider ${headingText}`}>
                  What is Speed Blitz?
                </h4>
                <p className={bodyText}>
                  Speed Blitz is designed for quick 2-minute study bursts between classes or daily commutes. It tests instant visual word recognition rather than slow, second-guessing reading.
                </p>
                <div className={`grid grid-cols-1 sm:grid-cols-2 gap-2 pt-2 text-[11px] ${bodyText}`}>
                  <div className={`p-2 rounded-lg ${nestedSurface}`}>
                    <strong>High Time Pressure:</strong> Answer as many words as possible under a rapid countdown.
                  </div>
                  <div className={`p-2 rounded-lg ${nestedSurface}`}>
                    <strong>Reflex Training:</strong> Teaches your subconscious to immediately spot Latin/Greek roots and prefixes.
                  </div>
                </div>
              </div>

              {onStartSpeedBlitz && (
                <div className="pt-2">
                  <button
                    type="button"
                    onClick={() => {
                      soundManager.playTap();
                      onClose();
                      onStartSpeedBlitz();
                    }}
                    className={`w-full py-2.5 px-4 rounded-xl font-bold text-xs flex items-center justify-center gap-2 transition cursor-pointer ${primaryCta}`}
                  >
                    <span>Launch Speed Blitz</span>
                    <ArrowRight className="w-4 h-4" />
                  </button>
                </div>
              )}
            </div>
          )}

          {/* SECTION: PLAY A FRIEND */}
          {activeSection === 'play_friend' && (
            <div className="space-y-5 animate-fadeIn">
              <div>
                <h3 className={`text-lg font-bold flex items-center gap-2 ${headingText}`}>
                  <Users className={`w-5 h-5 ${accentIcon}`} />
                  <span>Play a Friend (Custom Duel Lobby)</span>
                </h3>
                <p className={`text-xs mt-1 ${bodyText}`}>
                  Challenge your batchmate, coaching partner, or study group head-to-head.
                </p>
              </div>

              <div className={`p-4 rounded-xl space-y-3 text-xs ${cardSurface}`}>
                <h4 className={`font-bold text-xs uppercase tracking-wider ${headingText}`}>
                  How to Host or Join a Private Duel
                </h4>
                <div className={`space-y-2.5 ${bodyText}`}>
                  {[
                    {
                      step: '1',
                      title: 'Create a Room:',
                      text: 'Select your target exam and round count (10 or 20 questions) to generate a unique 6-character Room Code.',
                    },
                    {
                      step: '2',
                      title: 'Share with Friend:',
                      text: 'Send the code or direct link via WhatsApp, Telegram, or SMS.',
                    },
                    {
                      step: '3',
                      title: 'Duel in Real-Time:',
                      text: 'Both players see the exact same synchronized questions round-by-round with live score updates.',
                    },
                  ].map((item) => (
                    <div key={item.step} className="flex items-start gap-2.5">
                      <div
                        className={`w-5 h-5 rounded-full border font-bold flex items-center justify-center shrink-0 text-[10px] ${
                          isDark
                            ? 'bg-[#12151C] border-[#262C3A] text-[#E2E8F0]'
                            : 'bg-white border-[#CBD5E1] text-[#0051AF]'
                        }`}
                      >
                        {item.step}
                      </div>
                      <div>
                        <strong>{item.title}</strong> {item.text}
                      </div>
                    </div>
                  ))}
                </div>
              </div>

              {onStartFriendLobby && (
                <div className="pt-2">
                  <button
                    type="button"
                    onClick={() => {
                      soundManager.playTap();
                      onClose();
                      onStartFriendLobby();
                    }}
                    className={`w-full py-2.5 px-4 rounded-xl font-bold text-xs flex items-center justify-center gap-2 transition cursor-pointer ${primaryCta}`}
                  >
                    <span>Create / Join Friend Room</span>
                    <ArrowRight className="w-4 h-4" />
                  </button>
                </div>
              )}
            </div>
          )}

          {/* SECTION: LEADERBOARD & RANKS */}
          {activeSection === 'leaderboard' && (
            <div className="space-y-5 animate-fadeIn">
              <div>
                <h3 className={`text-lg font-bold flex items-center gap-2 ${headingText}`}>
                  <Trophy className={`w-5 h-5 ${accentIcon}`} />
                  <span>Leaderboards &amp; National Standings</span>
                </h3>
                <p className={`text-xs mt-1 ${bodyText}`}>
                  How national rankings, daily leagues, and state leaderboards work.
                </p>
              </div>

              <div className={`p-4 rounded-xl space-y-3 text-xs ${cardSurface}`}>
                <h4 className={`font-bold text-xs uppercase tracking-wider ${headingText}`}>
                  Leaderboard Categories
                </h4>
                <div className={`grid grid-cols-1 sm:grid-cols-3 gap-2 ${bodyText}`}>
                  <div className={`p-2.5 rounded-lg ${nestedSurface}`}>
                    <div className={`font-bold ${subTitleText}`}>Daily Top Scorers</div>
                    <div className={`text-[11px] mt-1 ${mutedText}`}>
                      Ranks players by LP and questions solved within the last 24 hours. Resets at midnight.
                    </div>
                  </div>
                  <div className={`p-2.5 rounded-lg ${nestedSurface}`}>
                    <div className={`font-bold ${subTitleText}`}>Weekly League</div>
                    <div className={`text-[11px] mt-1 ${mutedText}`}>
                      Tracks weekly promotions across Cadres and active win streaks across India.
                    </div>
                  </div>
                  <div className={`p-2.5 rounded-lg ${nestedSurface}`}>
                    <div className={`font-bold ${subTitleText}`}>All-Time Hall of Fame</div>
                    <div className={`text-[11px] mt-1 ${mutedText}`}>
                      Lifetime ranking of India&apos;s top Apex and Gazetted Officers by total LP and win rate.
                    </div>
                  </div>
                </div>
              </div>

              <div className={`p-3.5 rounded-xl space-y-1.5 text-xs ${cardSurface} ${bodyText}`}>
                <div className={`font-bold ${headingText}`}>State Representation</div>
                <p>
                  Set your state in your Profile (e.g. Uttar Pradesh, Bihar, Rajasthan, Maharashtra, Delhi, West Bengal) to represent your home state on regional leaderboards!
                </p>
              </div>

              {onNavigate && (
                <div className="pt-2">
                  <button
                    type="button"
                    onClick={() => {
                      soundManager.playTap();
                      onClose();
                      onNavigate('leaderboard');
                    }}
                    className={`w-full py-2.5 px-4 rounded-xl font-bold text-xs flex items-center justify-center gap-2 transition cursor-pointer ${primaryCta}`}
                  >
                    <span>View National Leaderboard</span>
                    <ArrowRight className="w-4 h-4" />
                  </button>
                </div>
              )}
            </div>
          )}
        </div>

        {/* Footer */}
        <div
          className={`p-3 sm:p-4 border-t flex items-center justify-between text-xs shrink-0 ${
            isDark
              ? 'border-[#1F2430] bg-[#0E1117] text-[#94A3B8]'
              : 'border-[#E2E8F0] bg-[#F8FAFC] text-[#64748B]'
          }`}
        >
          <div className="flex items-center gap-2">
            <span>VocabClash v1.2</span>
            <span>•</span>
            <span>24,000+ Exam PYQs</span>
          </div>
          <button
            type="button"
            onClick={() => {
              soundManager.playTap();
              onClose();
            }}
            className={`px-4 py-1.5 rounded-lg border font-medium transition cursor-pointer ${
              isDark
                ? 'bg-[#171B24] hover:bg-[#1E2430] text-[#E2E8F0] border-[#262C3A]'
                : 'bg-white hover:bg-[#F1F5F9] text-[#0F172A] border-[#CBD5E1]'
            }`}
          >
            Close Guide
          </button>
        </div>
      </div>
    </div>
  );
};
