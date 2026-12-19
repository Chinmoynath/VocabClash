import React, { useState, useEffect, useRef } from 'react';
import { 
  Users, 
  Copy, 
  Check, 
  Share2, 
  X, 
  Swords, 
  ArrowRight, 
  Radio, 
  Sparkles, 
  Crown, 
  AlertCircle, 
  Loader2,
  RefreshCw,
  Zap,
  HelpCircle,
  Filter,
  ShieldCheck,
  LogIn,
  CheckCircle2,
  Mail,
  Lock,
  User,
  Eye,
  EyeOff,
  KeyRound,
  WifiOff,
  Shield,
  BarChart3,
  UserPlus,
  ArrowLeftRight,
  Target,
  FileText,
  Award,
  Hourglass,
  BookOpen,
  Link2
} from 'lucide-react';
import { User as FirebaseUser } from 'firebase/auth';
import { useNetworkStatus } from '../hooks/useNetworkStatus';
import { useTheme } from '../contexts/ThemeContext';
import { 
  PlayerProfile, 
  QuestionCategory, 
  ExamType, 
  Question, 
  FriendLobby 
} from '../types';
import { soundManager } from '../utils/audio';
import { isAndroidCapacitor } from '../utils/platform';
import { validateProperEmail } from '../utils/emailValidator';
import { openExternalUrl } from '../utils/externalLinks';
import { safeGetSessionStorage, safeSetSessionStorage } from '../utils/safeStorage';
import { UserAvatar } from './UserAvatar';
import { 
  createFriendLobby, 
  joinFriendLobby, 
  subscribeToFriendLobby, 
  launchFriendLobbyDuel, 
  leaveOrCancelLobby,
  fetchLiveRoomQuestions,
  FetchLiveRoomQuestionsResult
} from '../services/friendLobbyService';
import { 
  signInWithGoogle, 
  signInWithGoogleRedirect, 
  signInWithEmailPassword,
  registerWithEmailPassword,
  sendPasswordReset,
  logOut,
  getFriendlyAuthErrorMessage,
  isExpectedAuthError
} from '../services/firebaseService';
import {
  needsEmailVerification,
  reloadAndRefreshVerifiedUser,
} from '../services/emailVerificationService';
import { 
  EXAM_FAMILY_PILLS, 
  EXAM_FAMILY_SUB_TAGS, 
  normalizeFilterToFamily, 
  getExamFilterDisplayName 
} from '../utils/examFamilyUtils';

interface FriendLobbyModalProps {
  player: PlayerProfile;
  currentUser?: FirebaseUser | null;
  initialCategory: QuestionCategory | 'mixed';
  initialExam: ExamType;
  initialCode?: string;
  onUserChange?: (user: FirebaseUser | null) => void;
  onSelectPlayOnline?: () => void;
  onRequireVerification?: (reason?: string) => void;
  onClose: () => void;
  onStartMatch: (
    opponent: PlayerProfile, 
    questions: Question[], 
    roomId: string
  ) => void;
}

export const FriendLobbyModal: React.FC<FriendLobbyModalProps> = ({
  player,
  currentUser,
  initialCategory,
  initialExam,
  initialCode = '',
  onUserChange,
  onSelectPlayOnline,
  onRequireVerification,
  onClose,
  onStartMatch,
}) => {
  const network = useNetworkStatus();
  const { isDark } = useTheme();
  const [activeTab, setActiveTab] = useState<'create' | 'join'>(initialCode ? 'join' : 'create');
  
  // Auth state for Sign-In Gate
  const [isSigningIn, setIsSigningIn] = useState<boolean>(false);
  const [authError, setAuthError] = useState<string | null>(null);
  const [authSuccessMessage, setAuthSuccessMessage] = useState<string | null>(null);
  const [showEmailForm, setShowEmailForm] = useState<boolean>(false);
  const [emailAuthMode, setEmailAuthMode] = useState<'signin' | 'signup' | 'forgot'>('signin');
  const [emailInput, setEmailInput] = useState<string>('');
  const [passwordInput, setPasswordInput] = useState<string>('');
  const [nameInput, setNameInput] = useState<string>('');
  const [showPassword, setShowPassword] = useState<boolean>(false);
  const [isSubmittingEmail, setIsSubmittingEmail] = useState<boolean>(false);
  const [isRefreshingVerification, setIsRefreshingVerification] = useState<boolean>(false);

  // Create Room Configuration State
  const [category, setCategory] = useState<QuestionCategory | 'mixed'>(initialCategory);
  const [exam, setExam] = useState<ExamType>(initialExam);
  const [roundCount, setRoundCount] = useState<number>(20);
  
  // Active Lobby State
  const [activeLobby, setActiveLobby] = useState<FriendLobby | null>(null);
  const activeLobbyRef = useRef<FriendLobby | null>(null);
  const [isCreating, setIsCreating] = useState<boolean>(false);
  const [createElapsedSec, setCreateElapsedSec] = useState<number>(0);
  const [createError, setCreateError] = useState<string | null>(null);
  const [isStartingDuel, setIsStartingDuel] = useState<boolean>(false);
  
  // Guest match launch & failure retry state
  const [isGuestLoadingBattle, setIsGuestLoadingBattle] = useState<boolean>(false);
  const [guestBattleError, setGuestBattleError] = useState<string | null>(null);
  const [guestBattlePermissionDenied, setGuestBattlePermissionDenied] = useState<boolean>(false);
  
  // Join Room Input State
  const [joinCodeDigits, setJoinCodeDigits] = useState<string[]>(() => {
    if (initialCode && initialCode.length === 6) {
      return initialCode.split('');
    }
    return ['', '', '', '', '', ''];
  });
  const [isJoining, setIsJoining] = useState<boolean>(false);
  const [joinError, setJoinError] = useState<string | null>(null);
  
  // Clipboard copied status
  const [copiedCode, setCopiedCode] = useState<boolean>(false);
  const [copiedLink, setCopiedLink] = useState<boolean>(false);
  
  // Input refs for 6-digit auto-advance
  const inputRefs = useRef<(HTMLInputElement | null)[]>([]);
  const unsubscribeRef = useRef<(() => void) | null>(null);
  const isMatchLaunchedRef = useRef<boolean>(false);
  const createAttemptRef = useRef<number>(0);

  // Categories config
  const categoriesList: { id: QuestionCategory | 'mixed'; label: string; icon: string }[] = [
    { id: 'mixed', label: 'All Mixed Pool', icon: '⚡' },
    { id: 'synonyms', label: 'Synonyms', icon: '🔁' },
    { id: 'antonyms', label: 'Antonyms', icon: '🔀' },
    { id: 'ows', label: 'One Word Substitution', icon: '🎯' },
    { id: 'idioms', label: 'Idioms & Phrases', icon: '📜' },
  ];

  // Exams config - 4 primary families
  const examsList = EXAM_FAMILY_PILLS;

  // Clean up listener on unmount
  useEffect(() => {
    return () => {
      if (unsubscribeRef.current) {
        unsubscribeRef.current();
        unsubscribeRef.current = null;
      }
    };
  }, []);

  // Rotate create lobby loading messages based on elapsed time (0-6s, 6-12s, 12-18s, 18s+)
  useEffect(() => {
    if (!isCreating) {
      setCreateElapsedSec(0);
      return;
    }
    setCreateElapsedSec(0);
    const startTime = Date.now();
    const interval = setInterval(() => {
      const elapsed = Math.floor((Date.now() - startTime) / 1000);
      setCreateElapsedSec(elapsed);
    }, 250);

    return () => clearInterval(interval);
  }, [isCreating]);

  const getCreateLoadingMessage = (): string => {
    if (createElapsedSec >= 18) {
      return 'Still working — this is taking a little longer than usual...';
    }
    if (createElapsedSec >= 12) {
      return 'Almost there — connecting your room...';
    }
    if (createElapsedSec >= 6) {
      return 'Setting up your private lobby...';
    }
    return 'Generating your 6-digit room...';
  };

  // Handle Real-Time Lobby State Updates
  const handleLobbyUpdate = (lobby: FriendLobby) => {
    const prevGuest = activeLobbyRef.current?.guest;
    activeLobbyRef.current = lobby;
    setActiveLobby(lobby);

    // If friend joined
    if (lobby.guest && !prevGuest) {
      soundManager.playMatchFound();
    }

    // If match was launched by host
    if (lobby.status === 'in_progress' && lobby.roomId && lobby.guest && !isMatchLaunchedRef.current) {
      const g4 = Date.now();
      console.log(`[FriendLobbyTiming] G4: Guest receives in_progress lobby snapshot at ${g4} (roomId: ${lobby.roomId})`);

      const isGuestPlayer = lobby.host.id !== player.id;
      if (isGuestPlayer) {
        handleGuestFetchAndLaunch(lobby, g4);
      }
    }
  };

  // Attempt to fetch authoritative questions for the Guest from live_rooms/{roomId}
  const handleGuestFetchAndLaunch = async (lobbyToLaunch: FriendLobby, g4Timestamp = Date.now()) => {
    if (!lobbyToLaunch.roomId) return;
    const roomId = lobbyToLaunch.roomId;
    const opponent = lobbyToLaunch.host;

    setIsGuestLoadingBattle(true);
    setGuestBattleError(null);
    setGuestBattlePermissionDenied(false);

    try {
      const result: FetchLiveRoomQuestionsResult = await fetchLiveRoomQuestions(roomId, player, g4Timestamp);
      if (result.success && result.questions && result.questions.length > 0) {
        // Authoritative questions fetched successfully from live_rooms
        isMatchLaunchedRef.current = true;
        safeSetSessionStorage('vclash_friend_lobby_role', 'guest');
        soundManager.playMatchFound();

        const g5 = Date.now();
        console.log(`[FriendLobbyTiming] G5: guest onStartMatch called in ${g5 - g4Timestamp}ms from G4 (${result.questions.length} questions)`);
        onStartMatch(opponent, result.questions, roomId);
      } else {
        // Failed: DO NOT generate replacement questions. DO NOT launch with different question set.
        // Keep Guest in the lobby/start-loading state with a concise retry option.
        setIsGuestLoadingBattle(false);
        setGuestBattleError(result.error || "Couldn't load the battle. Tap to retry.");
        setGuestBattlePermissionDenied(Boolean(result.isPermissionDenied));
        isMatchLaunchedRef.current = false;
      }
    } catch (err: any) {
      console.error('[FriendLobby] Unexpected error in handleGuestFetchAndLaunch:', err);
      setIsGuestLoadingBattle(false);
      setGuestBattleError("Couldn't load the battle. Tap to retry.");
      isMatchLaunchedRef.current = false;
    }
  };

  // Handle Google 1-Tap Sign-In from Friend Lobby Gate
  const handleGoogleSignInGate = async (forceRedirect = false) => {
    try {
      soundManager.playTap();
      setIsSigningIn(true);
      setAuthError(null);
      setAuthSuccessMessage(null);
      const user = await signInWithGoogle(forceRedirect);
      if (user) {
        soundManager.playCorrect();
        if (onUserChange) {
          onUserChange(user);
        }
      } else if (safeGetSessionStorage('vclash_auth_redirect_pending') === '1') {
        setAuthSuccessMessage('Connecting to Google Sign-In...');
      }
    } catch (err: any) {
      console.error('Friend Lobby Sign-In Error:', err);
      setAuthError(getFriendlyAuthErrorMessage(err));
    } finally {
      if (safeGetSessionStorage('vclash_auth_redirect_pending') !== '1') {
        setIsSigningIn(false);
      }
    }
  };

  // Handle Email / Password Sign-In & Sign-Up
  const handleEmailAuthSubmit = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    const cleanEmail = emailInput.trim().toLowerCase();
    
    const emailValidation = validateProperEmail(cleanEmail);
    if (!emailValidation.isValid) {
      setAuthError(emailValidation.error || 'Please enter a valid email address.');
      return;
    }

    if (emailAuthMode !== 'forgot' && !passwordInput) {
      setAuthError('Please enter your password.');
      return;
    }
    if (emailAuthMode === 'signup' && passwordInput.length < 6) {
      setAuthError('Password must be at least 6 characters long.');
      return;
    }

    try {
      soundManager.playTap();
      setIsSubmittingEmail(true);
      setAuthError(null);
      setAuthSuccessMessage(null);

      if (emailAuthMode === 'signin') {
        const user = await signInWithEmailPassword(cleanEmail, passwordInput);
        soundManager.playCorrect();
        if (onUserChange) {
          onUserChange(user);
        }
      } else if (emailAuthMode === 'signup') {
        const user = await registerWithEmailPassword(
          cleanEmail, 
          passwordInput, 
          nameInput.trim() || undefined
        );
        soundManager.playCorrect();
        if (onUserChange) {
          onUserChange(user);
        }
        if (needsEmailVerification(user)) {
          setAuthSuccessMessage(
            `Verification link sent to ${cleanEmail}. Verify your email to unlock Friend Lobbies.`
          );
          onRequireVerification?.(
            'Verify your email address to create or join a 6-digit Friend Lobby.'
          );
        }
      } else if (emailAuthMode === 'forgot') {
        await sendPasswordReset(cleanEmail);
        soundManager.playCorrect();
        setAuthSuccessMessage(`Password reset link sent to ${cleanEmail}! Check your inbox.`);
        setEmailAuthMode('signin');
      }
    } catch (err: any) {
      if (!isExpectedAuthError(err)) {
        console.error('Email Auth Error in Friend Lobby:', { code: err?.code || 'unknown', message: err?.message || String(err) });
      }
      setAuthError(getFriendlyAuthErrorMessage(err));
    } finally {
      setIsSubmittingEmail(false);
    }
  };

  // 1. Create a 6-Digit Lobby
  const handleCreateLobby = async () => {
    console.log(`[FriendLobbyTiming] ANDROID_CREATE_1: handleCreateLobby entered (isAndroid: ${isAndroidCapacitor()})`);
    console.log(`[FriendLobbyTiming] ANDROID_CREATE_2: isCreating value before changing it: ${isCreating}`);

    if (!network.isOnline) {
      soundManager.playWrong();
      setCreateError('You are offline. Please connect to the internet to create a friend room.');
      return;
    }

    const attemptId = Date.now();
    createAttemptRef.current = attemptId;
    const c0 = attemptId;

    setIsCreating(true);
    setCreateError(null);
    soundManager.playTap();

    console.log(`[FriendLobbyTiming] ANDROID_CREATE_3: createFriendLobby called at +${Date.now() - c0}ms (Attempt ID: ${attemptId})`);
    try {
      const res = await createFriendLobby(player, category, exam, roundCount, c0);

      // Verify that this attempt is still the active attempt
      if (createAttemptRef.current !== attemptId) {
        console.warn(`[FriendLobbyTiming] Stale create attempt ${attemptId} ignored (active attempt is ${createAttemptRef.current})`);
        return;
      }

      const ac10Time = Date.now();
      console.log(`[FriendLobbyTiming] AC10: FriendLobbyModal received response in +${ac10Time - c0}ms:`, {
        success: res.success,
        code: res.code,
        hasLobby: !!res.lobby,
        error: res.error,
      });

      if (res.success && res.code && res.lobby) {
        console.log(`[FriendLobbyTiming] AC11: setActiveLobby called for code: ${res.code}`);
        activeLobbyRef.current = res.lobby;
        setActiveLobby(res.lobby);

        // Subscribe to real-time updates for this code
        if (unsubscribeRef.current) unsubscribeRef.current();
        unsubscribeRef.current = subscribeToFriendLobby(res.code, handleLobbyUpdate);
      } else {
        setCreateError(res.error || 'Failed to create room. Please try again.');
      }
    } catch (err: any) {
      if (createAttemptRef.current === attemptId) {
        console.error('Error generating room:', err);
        setCreateError(err?.message || 'Failed to create room. Please try again.');
      }
    } finally {
      if (createAttemptRef.current === attemptId) {
        setIsCreating(false);
      }
    }
  };

  // 2. Join a 6-Digit Lobby
  const handleJoinLobby = async () => {
    if (!network.isOnline) {
      setJoinError('You are offline. Please connect to the internet to join a friend room.');
      soundManager.playWrong();
      return;
    }
    const fullCode = joinCodeDigits.join('').trim();
    if (fullCode.length !== 6) {
      setJoinError('Please enter all 6 digits of the room code.');
      return;
    }

    const j0 = Date.now();
    console.log(`[FriendLobbyTiming] J0: Join tapped at ${j0} for code: ${fullCode}`);

    setIsJoining(true);
    setJoinError(null);
    soundManager.playTap();

    try {
      const res = await joinFriendLobby(fullCode, player, j0);
      if (res.success && res.lobby) {
        activeLobbyRef.current = res.lobby;
        setActiveLobby(res.lobby);
        const j4 = Date.now();
        console.log(`[FriendLobbyTiming] J4: joined lobby UI rendered in ${j4 - j0}ms from tap`);
        soundManager.playMatchFound();

        // Subscribe to real-time updates
        if (unsubscribeRef.current) unsubscribeRef.current();
        unsubscribeRef.current = subscribeToFriendLobby(fullCode, handleLobbyUpdate);
      } else {
        setJoinError(res.error || 'Unable to join room. Please check the code.');
      }
    } catch (err: any) {
      setJoinError(err.message || 'Failed to join lobby.');
    } finally {
      setIsJoining(false);
    }
  };

  // 3. Host Launches the Duel
  const handleStartLobbyMatch = async () => {
    if (!activeLobby || !activeLobby.guest) return;

    const s0 = Date.now();
    console.log(`[FriendLobbyTiming] S0: Start tapped at ${s0}`);

    setIsStartingDuel(true);
    soundManager.playTap();

    try {
      const res = await launchFriendLobbyDuel(activeLobby, s0);
      if (!res.success) {
        alert(res.error || 'Failed to launch duel.');
        setIsStartingDuel(false);
        return;
      }

      // Host starts immediately locally after successful launch
      // Prevent double-launch: set isMatchLaunchedRef.current BEFORE calling onStartMatch
      if (!isMatchLaunchedRef.current) {
        isMatchLaunchedRef.current = true;
        safeSetSessionStorage('vclash_friend_lobby_role', 'host');
        soundManager.playMatchFound();

        const opponent = activeLobby.guest;
        const questions = (activeLobby.questions && activeLobby.questions.length > 0)
          ? activeLobby.questions
          : (res.questions || []);
        const roomId = res.roomId || activeLobby.roomId;

        onStartMatch(opponent, questions, roomId);
      }
    } catch (err) {
      console.error('Error launching duel:', err);
      setIsStartingDuel(false);
    }
  };

  // Copy Room Code to Clipboard
  const handleCopyCode = (code: string) => {
    navigator.clipboard.writeText(code);
    soundManager.playTap();
    setCopiedCode(true);
    setTimeout(() => setCopiedCode(false), 2000);
  };

  // Copy Direct Share Link
  const handleCopyLink = (code: string) => {
    const origin = typeof window !== 'undefined' ? window.location.origin : 'https://vocabclash.in';
    const inviteUrl = `${origin}?lobby=${code}`;
    navigator.clipboard.writeText(inviteUrl);
    soundManager.playTap();
    setCopiedLink(true);
    setTimeout(() => setCopiedLink(false), 2000);
  };

  // Share via WhatsApp
  const handleShareWhatsApp = (code: string) => {
    const origin = typeof window !== 'undefined' ? window.location.origin : 'https://vocabclash.in';
    const inviteUrl = `${origin}?lobby=${code}`;
    const message = `⚔️ *VocabClash 1v1 Battle Challenge!*\n\nJoin my private room to duel on SSC & Govt Exam English PYQs in real-time!\n\n🔑 *Room Code:* ${code}\n🔗 *Direct Join Link:* ${inviteUrl}`;
    const whatsappUrl = `https://api.whatsapp.com/send?text=${encodeURIComponent(message)}`;
    openExternalUrl(whatsappUrl);
  };

  // 6-Digit PIN input handling
  const handleDigitChange = (index: number, val: string) => {
    const clean = val.replace(/\D/g, '');
    const newDigits = [...joinCodeDigits];

    if (clean.length > 1) {
      // Handle pasting whole 6 digits into single box
      const chars = clean.slice(0, 6).split('');
      for (let i = 0; i < 6; i++) {
        newDigits[i] = chars[i] || '';
      }
      setJoinCodeDigits(newDigits);
      const nextFocus = Math.min(chars.length, 5);
      inputRefs.current[nextFocus]?.focus();
      return;
    }

    newDigits[index] = clean;
    setJoinCodeDigits(newDigits);
    setJoinError(null);

    // Auto-advance to next input box
    if (clean && index < 5) {
      inputRefs.current[index + 1]?.focus();
    }
  };

  const handleDigitKeyDown = (index: number, e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Backspace' && !joinCodeDigits[index] && index > 0) {
      inputRefs.current[index - 1]?.focus();
    }
  };

  // Leave / Cancel Room
  const handleLeaveLobby = () => {
    soundManager.playTap();
    if (activeLobby) {
      const isHost = activeLobby.host.id === player.id;
      leaveOrCancelLobby(activeLobby.code, player.id, isHost);
    }
    setActiveLobby(null);
    setIsGuestLoadingBattle(false);
    setGuestBattleError(null);
    setGuestBattlePermissionDenied(false);
    onClose();
  };

  const isHost = activeLobby ? activeLobby.host.id === player.id : true;
  const isGuest = activeLobby ? activeLobby.guest?.id === player.id : false;

  const renderDayCategoryIcon = (catId: QuestionCategory | 'mixed') => {
    switch (catId) {
      case 'mixed':
        return <Zap className="w-4 h-4 text-[#B45309]" />;
      case 'synonyms':
        return <RefreshCw className="w-4 h-4 text-[#0051AF]" />;
      case 'antonyms':
        return <ArrowLeftRight className="w-4 h-4 text-[#0F766E]" />;
      case 'ows':
        return <Target className="w-4 h-4 text-[#C2410C]" />;
      case 'idioms':
        return <FileText className="w-4 h-4 text-[#B45309]" />;
      default:
        return <Zap className="w-4 h-4 text-[#B45309]" />;
    }
  };

  if (!isDark) {
    const isCodeComplete = joinCodeDigits.join('').length === 6;

    return (
      <div className="fixed inset-0 z-50 bg-[#111318]/45 backdrop-blur-sm flex items-center justify-center p-3.5 sm:p-4 overflow-y-auto animate-in fade-in duration-200">
        <div className="w-full max-w-md sm:max-w-lg bg-white border border-[#E5E0D8] rounded-2xl p-5 sm:p-6 shadow-xl relative overflow-hidden text-[#111318] my-auto flex flex-col gap-4">

          {/* Header */}
          <header className="flex flex-col items-center text-center gap-2 relative pt-0.5">
            <button
              type="button"
              onClick={handleLeaveLobby}
              aria-label="Close friend lobby"
              className="absolute top-0 right-0 inline-flex items-center justify-center w-9 h-9 rounded-full bg-white text-[#374151] hover:text-[#111318] border border-[#E5E0D8] hover:bg-[#FAF8F5] transition-colors cursor-pointer z-10"
            >
              <X className="w-4 h-4" />
            </button>

            <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-[#EFF6FF] text-[#0051AF] border border-[#E5E0D8]">
              <Users className="w-3.5 h-3.5 text-[#0051AF]" />
              <span className="font-mono text-[11px] font-semibold tracking-wider uppercase">PLAY WITH FRIEND</span>
            </span>

            <h2 className="font-['Domine',serif] text-2xl font-bold tracking-tight text-[#111318] leading-tight">
              Custom 1v1 Friend Lobby
            </h2>

            <p className="text-sm text-[#374151] text-pretty max-w-sm leading-snug">
              Duel your friends, study partners, or coaching mates on identical PYQs
            </p>
          </header>

          {/* Offline Notice Banner */}
          {!network.isOnline && (
            <div className="p-3 rounded-xl bg-[#FEF2F2] border border-[#B91C1C]/30 text-[#93000A] text-xs flex items-center gap-2.5">
              <div className="w-8 h-8 rounded-lg bg-white border border-[#B91C1C]/20 flex items-center justify-center text-[#B91C1C] shrink-0">
                <WifiOff className="w-4 h-4" />
              </div>
              <div className="flex-1 min-w-0">
                <p className="font-semibold text-[#93000A]">Device is Offline</p>
                <p className="text-[11px] text-[#B91C1C]">Connect to the internet to create or join a friend lobby.</p>
              </div>
            </div>
          )}

          {/* VIEW D: ACTIVE LIVE WAITING / READY LOBBY */}
          {activeLobby ? (
            <div className="flex flex-col gap-4">
              {/* Room Code Card */}
              <section className="bg-[#FAF8F5] border border-[#B45309] rounded-2xl p-4 flex flex-col items-center gap-3">
                <div className="flex items-center gap-2">
                  <span className="font-mono text-[11px] font-semibold text-[#B45309] tracking-wider uppercase">
                    ROOM CODE
                  </span>
                  <span className="px-2 py-0.5 rounded-md bg-[#FEF3C7] text-[#B45309] font-mono text-[11px] font-semibold uppercase tracking-wide">
                    SHARE WITH FRIEND
                  </span>
                </div>

                {/* 6-Digit Code Boxes */}
                <div className="grid grid-cols-6 gap-1.5 sm:gap-2 w-full">
                  {activeLobby.code.split('').map((digit, idx) => (
                    <div
                      key={idx}
                      className="h-12 rounded-lg bg-white border-2 border-[#B45309] flex items-center justify-center font-mono text-lg font-semibold text-[#111318] tabular-nums"
                    >
                      {digit}
                    </div>
                  ))}
                </div>

                {/* Share Actions */}
                <div className="w-full grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={() => handleCopyCode(activeLobby.code)}
                    className="inline-flex items-center justify-center gap-1.5 py-2 px-3 rounded-lg bg-white hover:bg-[#F3EFE9] active:scale-[0.98] border border-[#E5E0D8] text-xs font-semibold text-[#111318] transition-all cursor-pointer"
                  >
                    {copiedCode ? (
                      <Check className="w-3.5 h-3.5 text-[#0F766E] shrink-0" />
                    ) : (
                      <Copy className="w-3.5 h-3.5 text-[#B45309] shrink-0" />
                    )}
                    <span className="truncate">{copiedCode ? 'Code Copied!' : 'Copy Code'}</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => handleShareWhatsApp(activeLobby.code)}
                    className="inline-flex items-center justify-center gap-1.5 py-2 px-3 rounded-lg bg-[#0F766E] hover:bg-[#00544E] active:scale-[0.98] text-xs font-semibold text-white transition-all cursor-pointer"
                  >
                    <Share2 className="w-3.5 h-3.5 shrink-0" />
                    <span className="truncate">WhatsApp Invite</span>
                  </button>
                </div>

                <button
                  type="button"
                  onClick={() => handleCopyLink(activeLobby.code)}
                  className="inline-flex items-center justify-center gap-1.5 py-1.5 px-3.5 rounded-full bg-white hover:bg-[#EFF6FF] active:scale-[0.98] border border-[#E5E0D8] text-[11px] font-semibold text-[#0051AF] transition-all cursor-pointer"
                >
                  {copiedLink ? (
                    <Check className="w-3.5 h-3.5 text-[#0F766E]" />
                  ) : (
                    <Sparkles className="w-3.5 h-3.5 text-[#0051AF]" />
                  )}
                  <span>{copiedLink ? 'Link Copied!' : 'Copy Link'}</span>
                </button>
              </section>

              {/* Match Config Strip */}
              <div className="bg-[#F3EFE9] rounded-xl px-3.5 py-2 border border-[#E5E0D8] flex items-center justify-between gap-2 text-[11px]">
                <span className="text-[#374151] font-medium">
                  Exam: <strong className="font-semibold text-[#0051AF]">{activeLobby.exam}</strong>
                </span>
                <span className="text-[#374151] font-medium">
                  Topic: <strong className="font-semibold text-[#B45309] capitalize">{activeLobby.category}</strong>
                </span>
                <span className="text-[#374151] font-medium">
                  Length: <strong className="font-mono font-semibold text-[#0F766E] tabular-nums">{activeLobby.roundCount} Qs</strong>
                </span>
              </div>

              {/* Host vs Guest Head-to-Head Cards */}
              <section className="relative grid grid-cols-2 gap-2.5 items-stretch">
                {/* Host Card */}
                <div className="bg-[#FAF8F5] border border-[#B45309] rounded-2xl p-3.5 flex flex-col items-center text-center gap-1.5">
                  <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-[#FEF3C7] text-[#B45309] font-mono text-[11px] font-semibold uppercase">
                    <Award className="w-3 h-3" />
                    <span>HOST</span>
                  </span>

                  <UserAvatar
                    photoURL={activeLobby.host.photoURL}
                    avatar={activeLobby.host.avatar || '👨‍💼'}
                    name={activeLobby.host.name}
                    className="w-12 h-12 rounded-full bg-[#FFF7ED] text-[#C2410C] border border-[#C2410C] flex items-center justify-center text-2xl shrink-0 overflow-hidden my-0.5"
                  />

                  <span className="font-semibold text-[15px] text-[#111318] truncate w-full leading-tight">
                    {activeLobby.host.name}
                  </span>
                  <span className="font-mono text-[11px] font-semibold text-[#B45309] tabular-nums">
                    {activeLobby.host.rankPoints} LP
                  </span>
                  <span className="text-[11px] text-[#374151] truncate max-w-full">
                    {activeLobby.host.targetExam}
                  </span>
                  <span className="mt-0.5 px-2.5 py-1 rounded-full bg-[#F0FDFA] text-[#0F766E] text-[11px] font-semibold">
                    Ready to Battle
                  </span>
                </div>

                {/* Center VS Badge */}
                <div className="absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 w-8 h-8 rounded-full bg-[#C2410C] text-white border-2 border-white flex items-center justify-center z-20 shadow-sm">
                  <span className="font-mono text-[11px] font-semibold">VS</span>
                </div>

                {/* Guest Card */}
                {activeLobby.guest ? (
                  <div className="bg-[#FAF8F5] border border-[#0F766E] rounded-2xl p-3.5 flex flex-col items-center text-center gap-1.5 animate-in zoom-in-95 duration-200">
                    <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-[#EFF6FF] text-[#0051AF] font-mono text-[11px] font-semibold uppercase">
                      <span>CHALLENGER</span>
                    </span>

                    <UserAvatar
                      photoURL={activeLobby.guest.photoURL}
                      avatar={activeLobby.guest.avatar || '🎯'}
                      name={activeLobby.guest.name}
                      className="w-12 h-12 rounded-full bg-[#EFF6FF] text-[#0051AF] border border-[#0051AF] flex items-center justify-center text-2xl shrink-0 overflow-hidden my-0.5"
                    />

                    <span className="font-semibold text-[15px] text-[#111318] truncate w-full leading-tight">
                      {activeLobby.guest.name}
                    </span>
                    <span className="font-mono text-[11px] font-semibold text-[#0051AF] tabular-nums">
                      {activeLobby.guest.rankPoints} LP
                    </span>
                    <span className="text-[11px] text-[#374151] truncate max-w-full">
                      {activeLobby.guest.targetExam}
                    </span>
                    <span className="mt-0.5 px-2.5 py-1 rounded-full bg-[#F0FDFA] text-[#0F766E] text-[11px] font-semibold inline-flex items-center gap-1">
                      <span className="w-1.5 h-1.5 rounded-full bg-[#0F766E] animate-pulse" />
                      <span>Connected</span>
                    </span>
                  </div>
                ) : (
                  <div className="bg-white border border-dashed border-[#6B7280] rounded-2xl p-3.5 flex flex-col items-center justify-center text-center gap-1.5">
                    <div className="w-12 h-12 rounded-full bg-[#F3EFE9] text-[#374151] flex items-center justify-center my-0.5">
                      <Users className="w-5 h-5" />
                    </div>
                    <span className="font-semibold text-xs text-[#111318]">
                      Waiting for Friend...
                    </span>
                    <span className="font-mono text-[11px] font-semibold text-[#B45309] tabular-nums">
                      Share code {activeLobby.code}
                    </span>
                    <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-[#0051AF]">
                      <Radio className="w-3 h-3 animate-pulse" />
                      <span>Listening for joins...</span>
                    </span>
                  </div>
                )}
              </section>

              {/* Launch / Waiting Action Area */}
              <div>
                {isHost ? (
                  <button
                    type="button"
                    disabled={!activeLobby.guest || isStartingDuel}
                    onClick={handleStartLobbyMatch}
                    className={`w-full inline-flex items-center justify-center gap-2 px-4 py-3.5 rounded-xl transition-all ${
                      activeLobby.guest
                        ? 'bg-[#C2410C] hover:bg-[#9A3412] active:scale-[0.98] text-white font-semibold text-sm tracking-wide uppercase cursor-pointer shadow-sm'
                        : 'bg-white text-[#111318] border border-[#E5E0D8] font-mono text-xs font-semibold tracking-wide uppercase cursor-not-allowed'
                    }`}
                  >
                    {isStartingDuel ? (
                      <>
                        <Loader2 className="w-4 h-4 animate-spin" />
                        <span>Launching Duel...</span>
                      </>
                    ) : activeLobby.guest ? (
                      <>
                        <Swords className="w-4 h-4" />
                        <span>START 1V1 DUEL NOW (2/2 READY)</span>
                      </>
                    ) : (
                      <>
                        <Hourglass className="w-4 h-4 text-[#111318]" />
                        <span>WAITING FOR FRIEND TO JOIN...</span>
                      </>
                    )}
                  </button>
                ) : guestBattleError ? (
                  <div className="bg-[#FEF2F2] border border-[#B91C1C]/35 rounded-xl p-3.5 text-center space-y-2.5">
                    <div className="flex items-center justify-center gap-2 text-[#93000A] text-xs font-semibold">
                      <AlertCircle className="w-4 h-4 text-[#B91C1C] shrink-0" />
                      <span>{guestBattleError}</span>
                    </div>
                    {!guestBattlePermissionDenied && (
                      <button
                        type="button"
                        onClick={() => handleGuestFetchAndLaunch(activeLobby)}
                        className="w-full py-2.5 px-4 rounded-xl bg-[#C2410C] hover:bg-[#9A3412] active:scale-[0.98] text-white text-xs font-semibold uppercase tracking-wider flex items-center justify-center gap-1.5 transition-all cursor-pointer"
                      >
                        <RefreshCw className="w-3.5 h-3.5" />
                        <span>Couldn't load the battle. Tap to retry</span>
                      </button>
                    )}
                  </div>
                ) : isGuestLoadingBattle || activeLobby.status === 'in_progress' ? (
                  <div className="bg-[#FEF3C7] border border-[#B45309]/40 rounded-xl p-3.5 text-center space-y-1">
                    <div className="flex items-center justify-center gap-2 text-[#B45309] text-xs font-semibold">
                      <Loader2 className="w-4 h-4 animate-spin text-[#B45309]" />
                      <span>Joining duel battle...</span>
                    </div>
                    <p className="text-[11px] text-[#374151]">
                      Synchronizing battle questions with host...
                    </p>
                  </div>
                ) : (
                  <div className="bg-[#EFF6FF] border border-[#0051AF]/30 rounded-xl p-3.5 text-center space-y-1">
                    <div className="flex items-center justify-center gap-2 text-[#0051AF] text-xs font-semibold">
                      <Loader2 className="w-4 h-4 animate-spin text-[#0051AF]" />
                      <span>Waiting for Host ({activeLobby.host.name}) to start match...</span>
                    </div>
                    <p className="text-[11px] text-[#374151]">
                      The duel will begin automatically for both of you in real-time.
                    </p>
                  </div>
                )}

                <button
                  type="button"
                  onClick={handleLeaveLobby}
                  className="w-full mt-2 py-2 text-center text-xs text-[#6B7280] hover:text-[#B91C1C] transition-colors font-medium cursor-pointer"
                >
                  {isHost ? 'Cancel & Close Room' : 'Leave Room'}
                </button>
              </div>
            </div>
          ) : currentUser && needsEmailVerification(currentUser) ? (
            /* DAY MODE VERIFICATION GATE FOR FRIEND DUELS */
            <div className="flex flex-col gap-4 animate-in fade-in duration-200 text-center py-2">
              <div className="w-14 h-14 mx-auto rounded-2xl bg-[#FFF7ED] text-[#C2410C] border border-[#FDBA74] flex items-center justify-center">
                <Mail className="w-7 h-7" />
              </div>
              <div className="space-y-1.5">
                <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-[#FEF3C7] text-[#B45309] border border-[#FDE68A] font-mono text-[11px] font-semibold uppercase tracking-wider">
                  Email Verification Required
                </span>
                <h3 className="font-['Domine',serif] text-[18px] leading-6 font-semibold text-[#111318] pt-1">
                  Verify Your Email to Duel Friends
                </h3>
                <p className="text-xs text-[#374151] max-w-sm mx-auto leading-relaxed">
                  Please verify <span className="font-bold text-[#111318]">{currentUser.email}</span> before hosting or joining private 6-digit Friend Lobbies.
                </p>
              </div>
              {authError && (
                <div className="text-xs text-[#B91C1C] bg-[#FEF2F2] border border-[#FCA5A5] rounded-xl p-2.5">
                  {authError}
                </div>
              )}
              <div className="space-y-2.5">
                <button
                  type="button"
                  onClick={() => {
                    soundManager.playTap();
                    onRequireVerification?.(
                      'Verify your email address to host or join a 6-digit Friend Lobby.'
                    );
                  }}
                  className="w-full py-3 px-4 rounded-xl bg-[#C2410C] hover:bg-[#9A3412] text-white font-bold text-sm cursor-pointer transition-all"
                >
                  Verify Email Address
                </button>
                <button
                  type="button"
                  disabled={isRefreshingVerification}
                  onClick={async () => {
                    soundManager.playTap();
                    setIsRefreshingVerification(true);
                    setAuthError(null);
                    try {
                      const res = await reloadAndRefreshVerifiedUser(currentUser);
                      if (res.verified && res.user) {
                        soundManager.playCorrect();
                        onUserChange?.(res.user);
                      } else {
                        setAuthError(
                          'Email verification is still pending. Check your inbox or tap "Verify Email Address" to resend.'
                        );
                      }
                    } finally {
                      setIsRefreshingVerification(false);
                    }
                  }}
                  className="w-full py-2.5 px-4 rounded-xl bg-[#FAF8F5] hover:bg-[#F3EFE9] border border-[#E5E0D8] text-[#111318] font-semibold text-xs flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-60"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${isRefreshingVerification ? 'animate-spin' : ''}`} />
                  <span>I&apos;ve Verified (Refresh Status)</span>
                </button>
              </div>
              <div className="flex items-center justify-between pt-2 border-t border-[#E5E0D8] text-xs">
                <button
                  type="button"
                  onClick={() => {
                    soundManager.playTap();
                    onClose();
                  }}
                  className="text-[#0F766E] font-bold hover:underline cursor-pointer"
                >
                  Continue Solo Practice
                </button>
                <button
                  type="button"
                  onClick={async () => {
                    soundManager.playTap();
                    await logOut();
                    onUserChange?.(null);
                  }}
                  className="text-[#B91C1C] font-bold hover:underline cursor-pointer"
                >
                  Sign Out
                </button>
              </div>
            </div>
          ) : !currentUser ? (
            /* VIEW A: 1V1 FRIEND SIGN-IN GATE */
            <div className="flex flex-col gap-4 animate-in fade-in duration-200">
              <section className="flex flex-col items-center text-center gap-3">
                <div className="w-14 h-14 rounded-2xl bg-[#F3E8FF] text-[#6D28D9] border border-[#6D28D9] flex items-center justify-center">
                  <Users className="w-7 h-7" />
                </div>

                <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-[#F0FDFA] text-[#0F766E] border border-[#E5E0D8]">
                  <ShieldCheck className="w-3.5 h-3.5 text-[#0F766E]" />
                  <span className="font-mono text-[11px] font-semibold tracking-wider uppercase">
                    VERIFIED 1V1 ASPIRANT LOBBY
                  </span>
                </span>

                <div className="flex flex-col gap-1">
                  <h3 className="font-['Domine',serif] text-[18px] leading-6 font-semibold text-[#111318]">
                    {initialCode ? `Sign in to Join Room #${initialCode}` : 'Sign In to Duel Friends'}
                  </h3>
                  <p className="text-sm text-[#374151] max-w-sm mx-auto leading-relaxed text-pretty">
                    Sign in with Google or your Email to create private 6-digit rooms and duel study partners with verified stats.
                  </p>
                </div>

                {/* 3 Feature Highlights */}
                <div className="w-full grid grid-cols-3 gap-1.5 sm:gap-2 items-stretch">
                  <div className="bg-[#FAF8F5] border border-[#E5E0D8] rounded-xl p-2.5 flex flex-col items-start text-left gap-1">
                    <Shield className="w-4 h-4 text-[#C2410C]" />
                    <span className="text-xs font-semibold text-[#111318] leading-tight">Real Profile</span>
                    <span className="text-[11px] text-[#374151] leading-tight">Unique UID &amp; Stats</span>
                  </div>
                  <div className="bg-[#FAF8F5] border border-[#E5E0D8] rounded-xl p-2.5 flex flex-col items-start text-left gap-1">
                    <BarChart3 className="w-4 h-4 text-[#0F766E]" />
                    <span className="text-xs font-semibold text-[#111318] leading-tight">Live Sync</span>
                    <span className="text-[11px] text-[#374151] leading-tight">Instant score &amp; LP</span>
                  </div>
                  <div className="bg-[#FAF8F5] border border-[#E5E0D8] rounded-xl p-2.5 flex flex-col items-start text-left gap-1">
                    <Swords className="w-4 h-4 text-[#0051AF]" />
                    <span className="text-xs font-semibold text-[#111318] leading-tight">PYQ Battles</span>
                    <span className="text-[11px] text-[#374151] leading-tight">Synced 1v1 rounds</span>
                  </div>
                </div>
              </section>

              {/* Continue with Google */}
              <button
                type="button"
                disabled={isSigningIn || isSubmittingEmail}
                onClick={() => handleGoogleSignInGate(false)}
                className="w-full inline-flex items-center justify-center gap-2.5 px-4 py-3 rounded-xl bg-white hover:bg-[#FAF8F5] active:scale-[0.98] border border-[#E5E0D8] text-[#111318] font-semibold text-sm transition-all cursor-pointer disabled:opacity-60"
              >
                {isSigningIn ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin text-[#111318]" />
                    <span>Signing in with Google...</span>
                  </>
                ) : (
                  <>
                    <svg className="w-[18px] h-[18px] shrink-0" viewBox="0 0 24 24" aria-hidden="true">
                      <path
                        fill="#4285F4"
                        d="M23.745 12.27c0-.7-.06-1.4-.19-2.07H12v4.51h6.6c-.29 1.52-1.14 2.82-2.4 3.68v3.05h3.88c2.27-2.09 3.665-5.17 3.665-9.17z"
                      />
                      <path
                        fill="#34A853"
                        d="M12 24c3.24 0 5.95-1.08 7.93-2.91l-3.88-3.05c-1.08.72-2.45 1.16-4.05 1.16-3.12 0-5.77-2.11-6.72-4.96H1.29v3.14C3.26 21.3 7.31 24 12 24z"
                      />
                      <path
                        fill="#FBBC05"
                        d="M5.28 14.24c-.24-.72-.38-1.49-.38-2.24s.14-1.52.38-2.24V6.62H1.29C.47 8.24 0 10.06 0 12s.47 3.76 1.29 5.38l3.99-3.14z"
                      />
                      <path
                        fill="#EA4335"
                        d="M12 4.75c1.77 0 3.35.61 4.6 1.8l3.42-3.42C17.95 1.19 15.24 0 12 0 7.31 0 3.26 2.7 1.29 6.62l3.99 3.14c.95-2.85 3.6-4.96 6.72-4.96z"
                      />
                    </svg>
                    <span>Continue with Google</span>
                  </>
                )}
              </button>

              {/* Divider */}
              <div className="flex items-center gap-2.5">
                <div className="flex-1 h-px bg-[#E5E0D8]" />
                <span className="font-mono text-[11px] font-semibold text-[#374151] tracking-wider uppercase">
                  OR CONTINUE WITH EMAIL
                </span>
                <div className="flex-1 h-px bg-[#E5E0D8]" />
              </div>

              {/* Email Auth Card */}
              <section className="bg-[#FAF8F5] border border-[#E5E0D8] rounded-xl p-3.5 flex flex-col gap-3">
                {/* Sign In / Create Account Toggle */}
                <div className="bg-[#F3EFE9] rounded-lg p-1 grid grid-cols-2 gap-1 border border-[#E5E0D8]">
                  <button
                    type="button"
                    onClick={() => {
                      soundManager.playTap();
                      setEmailAuthMode('signin');
                      setAuthError(null);
                      setAuthSuccessMessage(null);
                    }}
                    className={`inline-flex items-center justify-center gap-1.5 py-1.5 px-2 rounded-md text-xs font-semibold transition-all cursor-pointer ${
                      emailAuthMode === 'signin'
                        ? 'bg-[#C2410C] text-white'
                        : 'text-[#374151] hover:text-[#111318]'
                    }`}
                  >
                    <LogIn className="w-3.5 h-3.5" />
                    <span>Sign In</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      soundManager.playTap();
                      setEmailAuthMode('signup');
                      setAuthError(null);
                      setAuthSuccessMessage(null);
                    }}
                    className={`inline-flex items-center justify-center gap-1.5 py-1.5 px-2 rounded-md text-xs font-semibold transition-all cursor-pointer ${
                      emailAuthMode === 'signup'
                        ? 'bg-[#C2410C] text-white'
                        : 'text-[#374151] hover:text-[#111318]'
                    }`}
                  >
                    <UserPlus className="w-3.5 h-3.5" />
                    <span>Create Account</span>
                  </button>
                </div>

                <form onSubmit={handleEmailAuthSubmit} onKeyDown={e => e.stopPropagation()} className="flex flex-col gap-2.5">
                  {emailAuthMode === 'signup' && (
                    <div className="flex flex-col gap-1">
                      <label className="text-[11px] font-semibold text-[#374151]">
                        Aspirant Name / Nickname
                      </label>
                      <input
                        type="text"
                        value={nameInput}
                        onChange={e => setNameInput(e.target.value)}
                        placeholder="e.g., Raj / Inspector Rahul"
                        className="w-full rounded-lg bg-white border border-[#E5E0D8] px-3 py-2 text-sm text-[#111318] placeholder:text-[#6B7280] focus:outline-none focus:border-[#C2410C] focus:ring-1 focus:ring-[#C2410C]"
                      />
                    </div>
                  )}

                  <div className="flex flex-col gap-1">
                    <label className="text-[11px] font-semibold text-[#374151]">
                      Email Address
                    </label>
                    <input
                      type="email"
                      required
                      value={emailInput}
                      onChange={e => setEmailInput(e.target.value)}
                      placeholder="aspirant@vocabpyq.in"
                      className="w-full rounded-lg bg-white border border-[#E5E0D8] px-3 py-2 text-sm text-[#111318] placeholder:text-[#6B7280] focus:outline-none focus:border-[#C2410C] focus:ring-1 focus:ring-[#C2410C]"
                    />
                  </div>

                  {emailAuthMode !== 'forgot' && (
                    <div className="flex flex-col gap-1">
                      <div className="flex items-center justify-between">
                        <label className="text-[11px] font-semibold text-[#374151]">
                          Password {emailAuthMode === 'signup' && <span className="text-[#6B7280] font-normal">(min 6 chars)</span>}
                        </label>
                        {emailAuthMode === 'signin' && (
                          <button
                            type="button"
                            onClick={() => {
                              soundManager.playTap();
                              setEmailAuthMode('forgot');
                              setAuthError(null);
                            }}
                            className="text-[11px] text-[#0051AF] hover:underline font-semibold cursor-pointer"
                          >
                            Forgot?
                          </button>
                        )}
                      </div>
                      <div className="relative">
                        <input
                          type={showPassword ? 'text' : 'password'}
                          required
                          value={passwordInput}
                          onChange={e => setPasswordInput(e.target.value)}
                          placeholder="••••••••"
                          className="w-full rounded-lg bg-white border border-[#E5E0D8] pl-3 pr-9 py-2 text-sm text-[#111318] placeholder:text-[#6B7280] focus:outline-none focus:border-[#C2410C] focus:ring-1 focus:ring-[#C2410C]"
                        />
                        <button
                          type="button"
                          onClick={() => setShowPassword(!showPassword)}
                          className="absolute right-3 top-1/2 -translate-y-1/2 text-[#6B7280] hover:text-[#111318] cursor-pointer"
                        >
                          {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                        </button>
                      </div>
                    </div>
                  )}

                  {emailAuthMode === 'forgot' && (
                    <div className="p-2.5 rounded-lg bg-[#EFF6FF] border border-[#0051AF]/25 text-xs text-[#002E69] flex items-start gap-2">
                      <KeyRound className="w-4 h-4 text-[#0051AF] shrink-0 mt-0.5" />
                      <div>
                        We will send a password reset link to your email.
                        <button
                          type="button"
                          onClick={() => setEmailAuthMode('signin')}
                          className="block text-[#0051AF] font-semibold underline mt-1 cursor-pointer"
                        >
                          Back to Sign In
                        </button>
                      </div>
                    </div>
                  )}

                  <button
                    type="submit"
                    disabled={isSubmittingEmail || isSigningIn}
                    className="mt-1 w-full inline-flex items-center justify-center gap-2 px-4 py-3 rounded-xl bg-[#C2410C] hover:bg-[#9A3412] active:scale-[0.98] text-white font-semibold text-sm transition-all cursor-pointer disabled:opacity-60"
                  >
                    {isSubmittingEmail ? (
                      <>
                        <Loader2 className="w-4 h-4 animate-spin text-white" />
                        <span>Verifying...</span>
                      </>
                    ) : (
                      <>
                        <span>
                          {emailAuthMode === 'signin'
                            ? 'Sign In & Enter Lobby'
                            : emailAuthMode === 'signup'
                            ? 'Create Account & Enter Lobby'
                            : 'Send Reset Link'}
                        </span>
                        <ArrowRight className="w-4 h-4" />
                      </>
                    )}
                  </button>
                </form>
              </section>

              {authSuccessMessage && (
                <div className="p-2.5 rounded-xl bg-[#F0FDFA] border border-[#0F766E]/30 text-[#003733] text-xs flex items-center gap-2 animate-in fade-in">
                  <CheckCircle2 className="w-4 h-4 text-[#0F766E] shrink-0" />
                  <span className="flex-1">{authSuccessMessage}</span>
                </div>
              )}

              {authError && (
                <div className="p-2.5 rounded-xl bg-[#FEF2F2] border border-[#B91C1C]/30 text-[#93000A] text-xs flex items-center gap-2 animate-in fade-in">
                  <AlertCircle className="w-4 h-4 text-[#B91C1C] shrink-0" />
                  <span className="flex-1">{authError}</span>
                </div>
              )}

              {/* Casual Alternative without Login */}
              <div className="pt-2.5 border-t border-[#E5E0D8] flex items-center justify-between gap-2 text-xs">
                <span className="text-[#374151]">Prefer playing without sign-in?</span>
                <button
                  type="button"
                  onClick={() => {
                    soundManager.playTap();
                    onClose();
                    if (onSelectPlayOnline) onSelectPlayOnline();
                  }}
                  className="text-[#C2410C] hover:text-[#9A3412] font-semibold underline cursor-pointer flex items-center gap-1"
                >
                  <span>Play Online Ranked</span>
                  <ArrowRight className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>
          ) : (
            /* VIEW B & C: CREATE ROOM / JOIN WITH CODE */
            <div className="flex flex-col gap-4">
              {/* Create Room / Join with Code Switcher */}
              <nav
                aria-label="Room mode"
                className="bg-[#F3EFE9] rounded-xl p-1 grid grid-cols-2 gap-1 border border-[#E5E0D8]"
              >
                <button
                  type="button"
                  onClick={() => {
                    soundManager.playTap();
                    setActiveTab('create');
                  }}
                  className={`inline-flex items-center justify-center gap-1.5 py-2 px-3 rounded-lg text-xs font-semibold transition-all cursor-pointer ${
                    activeTab === 'create'
                      ? 'bg-[#C2410C] text-white'
                      : 'text-[#374151] hover:text-[#111318]'
                  }`}
                >
                  <Sparkles className="w-3.5 h-3.5" />
                  <span>Create Room</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    soundManager.playTap();
                    setActiveTab('join');
                  }}
                  className={`inline-flex items-center justify-center gap-1.5 py-2 px-3 rounded-lg text-xs font-semibold transition-all cursor-pointer ${
                    activeTab === 'join'
                      ? 'bg-[#C2410C] text-white'
                      : 'text-[#374151] hover:text-[#111318]'
                  }`}
                >
                  <Users className="w-3.5 h-3.5" />
                  <span>Join with Code</span>
                </button>
              </nav>

              {activeTab === 'create' ? (
                /* VIEW B: CREATE 1V1 FRIEND ROOM */
                <div className="flex flex-col gap-4">
                  {createError && (
                    <div className="p-3 rounded-xl bg-[#FEF2F2] border border-[#B91C1C]/30 text-[#93000A] text-xs flex items-center justify-between gap-2 animate-in fade-in duration-200">
                      <div className="flex items-center gap-2 min-w-0">
                        <AlertCircle className="w-4 h-4 text-[#B91C1C] shrink-0" />
                        <span className="font-semibold">{createError}</span>
                      </div>
                      <button
                        type="button"
                        onClick={() => setCreateError(null)}
                        className="text-[#B91C1C] hover:text-[#93000A] p-1 shrink-0 cursor-pointer"
                      >
                        <X className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  )}

                  {/* Target Govt Exam */}
                  <section className="flex flex-col gap-1.5">
                    <div className="flex items-center justify-between gap-2">
                      <div className="inline-flex items-center gap-1.5">
                        <Filter className="w-3.5 h-3.5 text-[#0F766E]" />
                        <span className="text-xs font-semibold text-[#111318]">Target Govt Exam:</span>
                      </div>
                      <span className="font-mono text-[11px] font-semibold text-[#374151]">
                        {normalizeFilterToFamily(exam) === 'all'
                          ? 'All Board PYQs'
                          : normalizeFilterToFamily(exam) === 'ssc'
                          ? 'All SSC Exams'
                          : normalizeFilterToFamily(exam) === 'banking'
                          ? 'All Banking Exams'
                          : 'All Defence Exams'}
                      </span>
                    </div>

                    <div className="flex flex-wrap gap-1.5">
                      {examsList.map(item => {
                        const isSelected =
                          (item.id === 'ALL' && normalizeFilterToFamily(exam) === 'all') ||
                          (item.family && normalizeFilterToFamily(exam) === item.family);
                        return (
                          <button
                            key={item.id}
                            type="button"
                            onClick={() => {
                              soundManager.playTap();
                              setExam(item.id);
                            }}
                            className={`px-3 py-1.5 rounded-full text-[11px] font-semibold border transition-all cursor-pointer whitespace-nowrap ${
                              isSelected
                                ? 'bg-[#0F766E] text-white border-[#0F766E]'
                                : 'bg-white text-[#374151] border-[#E5E0D8] hover:bg-[#FAF8F5] hover:text-[#111318]'
                            }`}
                          >
                            {item.label}
                          </button>
                        );
                      })}
                    </div>

                    {normalizeFilterToFamily(exam) !== 'all' &&
                      EXAM_FAMILY_SUB_TAGS[normalizeFilterToFamily(exam)]?.length > 0 && (
                        <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar pt-0.5 select-none pointer-events-none">
                          <span className="text-[#6B7280] font-semibold shrink-0 text-[10px] uppercase tracking-wider">
                            Includes:
                          </span>
                          <div className="flex items-center gap-1 overflow-x-auto no-scrollbar">
                            {EXAM_FAMILY_SUB_TAGS[normalizeFilterToFamily(exam)].map((tag, idx) => (
                              <span
                                key={idx}
                                className="px-2 py-0.5 rounded-md bg-[#FAF8F5] border border-[#E5E0D8] text-[#374151] font-medium text-[10px] whitespace-nowrap shrink-0"
                              >
                                {tag}
                              </span>
                            ))}
                          </div>
                        </div>
                      )}
                  </section>

                  {/* Topic / Section */}
                  <section className="flex flex-col gap-1.5">
                    <span className="text-xs font-semibold text-[#111318]">Topic / Section:</span>
                    <div className="grid grid-cols-2 gap-2 items-stretch">
                      {categoriesList.map(cat => {
                        const isSelected = category === cat.id;
                        return (
                          <button
                            key={cat.id}
                            type="button"
                            onClick={() => {
                              soundManager.playTap();
                              setCategory(cat.id);
                            }}
                            className={`text-left rounded-xl p-2.5 flex flex-col gap-1 transition-all cursor-pointer ${
                              isSelected
                                ? 'bg-[#FEF3C7] border-2 border-[#B45309]'
                                : 'bg-white border border-[#E5E0D8] hover:bg-[#FAF8F5]'
                            }`}
                          >
                            {renderDayCategoryIcon(cat.id)}
                            <span className="text-xs font-semibold text-[#111318] leading-tight">
                              {cat.label}
                            </span>
                          </button>
                        );
                      })}
                    </div>
                  </section>

                  {/* Match Length */}
                  <section className="flex flex-col gap-1.5">
                    <span className="text-xs font-semibold text-[#111318]">Match Length:</span>
                    <div className="grid grid-cols-2 gap-2.5 items-stretch">
                      <button
                        type="button"
                        onClick={() => {
                          soundManager.playTap();
                          setRoundCount(10);
                        }}
                        className={`text-left rounded-xl p-3 flex flex-col gap-1.5 transition-all cursor-pointer ${
                          roundCount === 10
                            ? 'bg-[#FEF3C7] border-2 border-[#B45309]'
                            : 'bg-white border border-[#E5E0D8] hover:bg-[#FAF8F5]'
                        }`}
                      >
                        <div className="flex items-center justify-between gap-1.5">
                          <div className="inline-flex items-center gap-1.5 min-w-0">
                            <Zap className="w-4 h-4 text-[#B45309] shrink-0" />
                            <span className="text-sm font-semibold text-[#111318] leading-tight">
                              10 Rounds
                            </span>
                          </div>
                          <span className="text-[11px] font-semibold text-[#B45309] text-right leading-tight shrink-0">
                            Speed Blitz
                          </span>
                        </div>
                        <span className="text-[11px] font-medium text-[#374151]">~3 mins duel</span>
                      </button>

                      <button
                        type="button"
                        onClick={() => {
                          soundManager.playTap();
                          setRoundCount(20);
                        }}
                        className={`text-left rounded-xl p-3 flex flex-col gap-1.5 transition-all cursor-pointer ${
                          roundCount === 20
                            ? 'bg-[#FEF3C7] border-2 border-[#B45309]'
                            : 'bg-white border border-[#E5E0D8] hover:bg-[#FAF8F5]'
                        }`}
                      >
                        <div className="flex items-center justify-between gap-1.5">
                          <div className="inline-flex items-center gap-1.5 min-w-0">
                            <Swords className="w-4 h-4 text-[#111318] shrink-0" />
                            <span className="text-sm font-semibold text-[#111318] leading-tight">
                              20 Rounds
                            </span>
                          </div>
                          <span className="text-[11px] font-semibold text-[#B45309] text-right leading-tight shrink-0">
                            Full Battle
                          </span>
                        </div>
                        <span className="text-[11px] font-medium text-[#374151]">
                          Comprehensive PYQs
                        </span>
                      </button>
                    </div>
                  </section>

                  {/* Create 6-Digit Room CTA */}
                  <button
                    type="button"
                    disabled={isCreating}
                    onClick={() => {
                      console.log(`[FriendLobbyTiming] ANDROID_CREATE_0: button onClick fired (isAndroid: ${isAndroidCapacitor()})`);
                      handleCreateLobby();
                    }}
                    className="w-full inline-flex items-center justify-center gap-2 px-4 py-3.5 rounded-xl bg-[#C2410C] hover:bg-[#9A3412] active:scale-[0.98] text-white font-semibold text-sm transition-all cursor-pointer disabled:opacity-70"
                  >
                    {isCreating ? (
                      <>
                        <Loader2 className="w-4 h-4 animate-spin shrink-0 text-white" />
                        <span className="text-xs sm:text-sm font-semibold text-center leading-snug">
                          {getCreateLoadingMessage()}
                        </span>
                      </>
                    ) : (
                      <>
                        <Sparkles className="w-4 h-4 shrink-0" />
                        <span className="uppercase tracking-wide">CREATE 6-DIGIT ROOM</span>
                      </>
                    )}
                  </button>
                </div>
              ) : (
                /* VIEW C: JOIN 1V1 FRIEND ROOM */
                <section className="flex flex-col items-center text-center gap-4 py-2">
                  <div className="flex flex-col gap-1">
                    <h3 className="text-base font-semibold text-[#111318]">
                      Enter Friend&apos;s 6-Digit Room Code:
                    </h3>
                    <p className="text-sm text-[#374151]">
                      Ask your friend for their 6-digit code or check WhatsApp
                    </p>
                  </div>

                  {/* 6-Digit Code Inputs */}
                  <div className="grid grid-cols-6 gap-1.5 sm:gap-2 w-full">
                    {joinCodeDigits.map((digit, idx) => (
                      <input
                        key={idx}
                        ref={el => {
                          inputRefs.current[idx] = el;
                        }}
                        type="text"
                        inputMode="numeric"
                        maxLength={6}
                        aria-label={`Digit ${idx + 1}`}
                        value={digit}
                        onChange={e => handleDigitChange(idx, e.target.value)}
                        onKeyDown={e => handleDigitKeyDown(idx, e)}
                        className={`h-14 w-full text-center rounded-xl bg-white font-mono text-xl font-semibold text-[#111318] tabular-nums transition-all outline-none focus:border-[#C2410C] focus:ring-1 focus:ring-[#C2410C] ${
                          digit ? 'border-2 border-[#C2410C]' : 'border border-[#E5E0D8]'
                        }`}
                      />
                    ))}
                  </div>

                  {/* Error Message */}
                  {joinError && (
                    <div className="w-full bg-[#FEF2F2] border border-[#B91C1C]/30 rounded-xl p-2.5 text-xs text-[#93000A] flex items-center gap-2 text-left animate-in fade-in">
                      <AlertCircle className="w-4 h-4 text-[#B91C1C] shrink-0" />
                      <span>{joinError}</span>
                    </div>
                  )}

                  {/* Join CTA */}
                  <button
                    type="button"
                    disabled={isJoining || !isCodeComplete}
                    onClick={handleJoinLobby}
                    className={`w-full inline-flex items-center justify-center gap-2 px-4 py-3.5 rounded-xl text-sm font-semibold tracking-wide uppercase transition-all ${
                      isCodeComplete && !isJoining
                        ? 'bg-[#C2410C] hover:bg-[#9A3412] active:scale-[0.98] text-white cursor-pointer'
                        : 'bg-[#F3EFE9] text-[#374151] border border-[#E5E0D8] cursor-not-allowed'
                    }`}
                  >
                    {isJoining ? (
                      <>
                        <Loader2 className="w-4 h-4 animate-spin" />
                        <span>Verifying &amp; Joining Room...</span>
                      </>
                    ) : (
                      <>
                        <span>JOIN FRIEND&apos;S ROOM</span>
                        <ArrowRight className="w-4 h-4" />
                      </>
                    )}
                  </button>
                </section>
              )}
            </div>
          )}
        </div>
      </div>
    );
  }

  const renderDarkCategoryIcon = (catId: QuestionCategory | 'mixed') => {
    switch (catId) {
      case 'mixed':
        return <Zap className="w-4 h-4 text-[#FB923C]" />;
      case 'synonyms':
        return <RefreshCw className="w-4 h-4 text-[#FB923C]" />;
      case 'antonyms':
        return <ArrowLeftRight className="w-4 h-4 text-[#FB923C]" />;
      case 'ows':
        return <Target className="w-4 h-4 text-[#FB923C]" />;
      case 'idioms':
        return <BookOpen className="w-4 h-4 text-[#FB923C]" />;
      default:
        return <Zap className="w-4 h-4 text-[#FB923C]" />;
    }
  };

  const isCodeCompleteDark = joinCodeDigits.join('').length === 6;

  return (
    <div className="fixed inset-0 z-50 bg-[#0A0B0E]/92 backdrop-blur-md flex items-center justify-center p-3.5 sm:p-4 overflow-y-auto animate-in fade-in duration-200">
      <div className="w-full max-w-md sm:max-w-lg bg-[#111318] border border-[#272B36] rounded-xl sm:rounded-2xl p-5 sm:p-6 shadow-2xl relative overflow-hidden text-white my-auto flex flex-col gap-4">

        {/* Close Button */}
        <button
          type="button"
          onClick={handleLeaveLobby}
          aria-label="Close friend lobby"
          className="absolute top-4 right-4 w-9 h-9 rounded-full bg-[#181B22] hover:bg-[#222630] text-[#D1D5DB] hover:text-white flex items-center justify-center border border-[#272B36] transition-colors cursor-pointer z-10"
        >
          <X className="w-4 h-4" />
        </button>

        {/* Modal Header */}
        <header className="flex flex-col items-center text-center gap-2 pt-0.5">
          <div className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-[#3A190A] border border-[#8A4423] text-[#FB923C] text-[11px] font-semibold tracking-wider uppercase">
            <Users className="w-3.5 h-3.5 text-[#FB923C]" />
            <span>Play with Friend</span>
          </div>
          <h2 className="font-daybreak-serif text-2xl font-bold tracking-tight text-white leading-tight">
            Custom 1v1 Friend Lobby
          </h2>
          <p className="text-sm text-[#9CA3AF] max-w-xs text-pretty leading-snug">
            Duel your friends, study partners, or coaching mates on identical PYQs
          </p>
        </header>

        {/* Offline Notice Banner */}
        {!network.isOnline && (
          <div className="p-3 rounded-xl bg-[#331517] border border-[#DC2626] text-[#F87171] text-xs flex items-center gap-2.5">
            <div className="w-8 h-8 rounded-lg bg-[#0A0B0E]/50 border border-[#DC2626]/40 flex items-center justify-center text-[#F87171] shrink-0">
              <WifiOff className="w-4 h-4" />
            </div>
            <div className="flex-1 min-w-0">
              <p className="font-semibold text-white">Device is Offline</p>
              <p className="text-[11px] text-[#F87171]">Connect to the internet to create or join a friend lobby.</p>
            </div>
          </div>
        )}

        {/* IF IN ACTIVE LOBBY: SHOW LIVE STAGE */}
        {activeLobby ? (
          <div className="flex flex-col gap-4">

            {/* 6-Digit Room Code Banner */}
            <section className="bg-[#0A0B0E] border border-[#8A4423] rounded-xl p-4 flex flex-col items-center gap-3">
              <div className="flex items-center justify-center gap-2">
                <span className="text-xs font-semibold text-[#FB923C] tracking-wider uppercase">
                  Room Code
                </span>
                <span className="px-2 py-0.5 rounded-md bg-[#3A190A] border border-[#8A4423] text-[#FB923C] text-[11px] font-semibold uppercase tracking-wide">
                  Share with Friend
                </span>
              </div>

              {/* 6-Digit Code Tiles */}
              <div className="grid grid-cols-6 gap-1.5 sm:gap-2 w-full">
                {activeLobby.code.split('').map((digit, idx) => (
                  <div
                    key={idx}
                    className="h-12 rounded-xl bg-[#111318] border border-[#8A4423] flex items-center justify-center font-daybreak-mono text-lg sm:text-xl font-semibold text-[#FB923C] tabular-nums"
                  >
                    {digit}
                  </div>
                ))}
              </div>

              {/* Action Buttons: Copy Code, WhatsApp, Link */}
              <div className="flex flex-wrap items-center justify-center gap-2 w-full">
                <button
                  type="button"
                  onClick={() => handleCopyCode(activeLobby.code)}
                  className="px-3 py-2 rounded-xl bg-[#181B22] hover:bg-[#222630] active:scale-[0.98] border border-[#272B36] text-xs font-semibold text-white flex items-center gap-1.5 transition-all cursor-pointer"
                >
                  {copiedCode ? (
                    <Check className="w-3.5 h-3.5 text-[#2DD4BF] shrink-0" />
                  ) : (
                    <Copy className="w-3.5 h-3.5 text-[#FB923C] shrink-0" />
                  )}
                  <span>{copiedCode ? 'Code Copied!' : 'Copy Code'}</span>
                </button>

                <button
                  type="button"
                  onClick={() => handleShareWhatsApp(activeLobby.code)}
                  className="px-3.5 py-2 rounded-xl bg-[#0F766E] hover:opacity-95 active:scale-[0.98] text-xs font-semibold text-white flex items-center gap-1.5 transition-all cursor-pointer"
                >
                  <Share2 className="w-3.5 h-3.5 shrink-0" />
                  <span>WhatsApp Invite</span>
                </button>

                <button
                  type="button"
                  onClick={() => handleCopyLink(activeLobby.code)}
                  className="px-3 py-2 rounded-xl bg-[#181B22] hover:bg-[#222630] active:scale-[0.98] border border-[#272B36] text-xs font-semibold text-white flex items-center gap-1.5 transition-all cursor-pointer"
                >
                  {copiedLink ? (
                    <Check className="w-3.5 h-3.5 text-[#2DD4BF] shrink-0" />
                  ) : (
                    <Link2 className="w-3.5 h-3.5 text-[#FB923C] shrink-0" />
                  )}
                  <span>{copiedLink ? 'Link Copied!' : 'Copy Link'}</span>
                </button>
              </div>
            </section>

            {/* Match Rules & Pool Summary Strip */}
            <div className="bg-[#181B22] border border-[#272B36] rounded-xl px-3.5 py-2 flex items-center justify-between gap-2 text-xs font-semibold">
              <span className="text-[#9CA3AF]">
                Exam: <strong className="font-semibold text-white">{activeLobby.exam}</strong>
              </span>
              <span className="text-[#9CA3AF]">
                Topic: <strong className="font-semibold text-[#FB923C] capitalize">{activeLobby.category}</strong>
              </span>
              <span className="text-[#9CA3AF] tabular-nums">
                Length: <strong className="font-daybreak-mono font-semibold text-[#2DD4BF]">{activeLobby.roundCount} Qs</strong>
              </span>
            </div>

            {/* 2-Player Head-to-Head Visual Stage */}
            <div className="grid grid-cols-2 gap-3 relative items-stretch pt-2">

              {/* Host Card */}
              <article className="bg-[#181B22] border border-[#8A4423] rounded-xl p-3 pt-5 flex flex-col items-center text-center gap-1.5 relative h-full">
                <span className="px-3 py-0.5 rounded-full bg-[#C2410C] text-white text-[10px] font-semibold uppercase inline-flex items-center gap-1 absolute -top-2.5">
                  <Crown className="w-3 h-3" />
                  <span>Host</span>
                </span>
                <UserAvatar
                  photoURL={activeLobby.host.photoURL}
                  avatar={activeLobby.host.avatar || '👨‍💼'}
                  name={activeLobby.host.name}
                  className="w-14 h-14 rounded-full bg-[#3A190A] text-[#FB923C] border-2 border-[#FB923C] flex items-center justify-center text-2xl shrink-0 overflow-hidden"
                />
                <div className="font-semibold text-sm text-white truncate w-full leading-tight">
                  {activeLobby.host.name}
                </div>
                <div className="font-daybreak-mono text-xs font-semibold text-[#FB923C] tabular-nums">
                  {activeLobby.host.rankPoints} LP
                </div>
                <div className="text-[11px] text-[#9CA3AF] truncate w-full">
                  {activeLobby.host.targetExam}
                </div>
                <span className="mt-auto px-2.5 py-1 rounded-full bg-[#0D2C28] border border-[#14B8A6] text-[#2DD4BF] text-[11px] font-semibold inline-flex items-center gap-1.5">
                  <span className="w-1.5 h-1.5 rounded-full bg-[#2DD4BF] animate-pulse" />
                  <span>Ready to Battle</span>
                </span>
              </article>

              {/* Center VS Circle */}
              <div className="w-9 h-9 rounded-full bg-[#C2410C] text-white text-xs font-semibold flex items-center justify-center absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 z-10 border-2 border-[#111318]">
                VS
              </div>

              {/* Guest / Friend Side */}
              {activeLobby.guest ? (
                <article className="bg-[#181B22] border border-[#14B8A6] rounded-xl p-3 pt-5 flex flex-col items-center text-center gap-1.5 relative h-full animate-in zoom-in-95 duration-200">
                  <span className="px-3 py-0.5 rounded-full bg-[#0F766E] text-white text-[10px] font-semibold uppercase absolute -top-2.5">
                    Challenger
                  </span>
                  <UserAvatar
                    photoURL={activeLobby.guest.photoURL}
                    avatar={activeLobby.guest.avatar || '🎯'}
                    name={activeLobby.guest.name}
                    className="w-14 h-14 rounded-full bg-[#0D2C28] text-[#2DD4BF] border-2 border-[#2DD4BF] flex items-center justify-center text-2xl shrink-0 overflow-hidden"
                  />
                  <div className="font-semibold text-sm text-white truncate w-full leading-tight">
                    {activeLobby.guest.name}
                  </div>
                  <div className="font-daybreak-mono text-xs font-semibold text-[#2DD4BF] tabular-nums">
                    {activeLobby.guest.rankPoints} LP
                  </div>
                  <div className="text-[11px] text-[#9CA3AF] truncate w-full">
                    {activeLobby.guest.targetExam}
                  </div>
                  <span className="mt-auto px-2.5 py-1 rounded-full bg-[#0D2C28] border border-[#14B8A6] text-[#2DD4BF] text-[11px] font-semibold inline-flex items-center gap-1.5">
                    <span className="w-1.5 h-1.5 rounded-full bg-[#2DD4BF] animate-pulse" />
                    <span>Connected</span>
                  </span>
                </article>
              ) : (
                <article className="bg-[#0A0B0E] border border-dashed border-[#3E4454] rounded-xl p-3 flex flex-col items-center justify-center text-center gap-2 h-full">
                  <div className="w-14 h-14 rounded-full bg-[#181B22] border border-[#272B36] flex items-center justify-center text-[#9CA3AF]">
                    <Users className="w-6 h-6" />
                  </div>
                  <div className="font-semibold text-xs sm:text-sm text-[#D1D5DB]">
                    Waiting for Friend...
                  </div>
                  <p className="font-daybreak-mono text-[11px] text-[#9CA3AF] tabular-nums">
                    Share code <span className="text-[#FB923C] font-semibold">{activeLobby.code}</span>
                  </p>
                  <div className="inline-flex items-center gap-1 text-[#FB923C] text-[11px] font-semibold">
                    <Radio className="w-3 h-3 animate-pulse" />
                    <span>Listening for joins...</span>
                  </div>
                </article>
              )}

            </div>

            {/* Launch / Waiting Action Button */}
            <div>
              {isHost ? (
                <button
                  type="button"
                  disabled={!activeLobby.guest || isStartingDuel}
                  onClick={handleStartLobbyMatch}
                  className={`w-full py-3.5 px-4 rounded-xl text-xs sm:text-sm font-semibold tracking-wider uppercase flex items-center justify-center gap-2 transition-all ${
                    activeLobby.guest
                      ? 'bg-[#C2410C] hover:bg-[#9A3412] active:scale-[0.98] text-white cursor-pointer'
                      : 'bg-[#181B22] text-[#9CA3AF] border border-[#272B36] cursor-not-allowed'
                  }`}
                >
                  {isStartingDuel ? (
                    <>
                      <Loader2 className="w-4 h-4 animate-spin" />
                      <span>Launching Duel...</span>
                    </>
                  ) : activeLobby.guest ? (
                    <>
                      <Swords className="w-4 h-4" />
                      <span>START 1V1 DUEL NOW (2/2 READY)</span>
                    </>
                  ) : (
                    <>
                      <Hourglass className="w-4 h-4 text-[#9CA3AF]" />
                      <span>Waiting for Friend to Join...</span>
                    </>
                  )}
                </button>
              ) : (
                guestBattleError ? (
                  <div className="bg-[#331517] border border-[#DC2626] rounded-xl p-3.5 text-center space-y-2.5">
                    <div className="flex items-center justify-center gap-2 text-[#F87171] text-xs font-semibold">
                      <AlertCircle className="w-4 h-4 text-[#F87171] shrink-0" />
                      <span>{guestBattleError}</span>
                    </div>
                    {!guestBattlePermissionDenied && (
                      <button
                        type="button"
                        onClick={() => handleGuestFetchAndLaunch(activeLobby)}
                        className="w-full py-2.5 px-4 rounded-xl bg-[#C2410C] hover:bg-[#9A3412] text-white text-xs font-semibold uppercase tracking-wider flex items-center justify-center gap-1.5 transition-all active:scale-[0.98] cursor-pointer"
                      >
                        <RefreshCw className="w-3.5 h-3.5" />
                        <span>Couldn&apos;t load the battle. Tap to retry</span>
                      </button>
                    )}
                  </div>
                ) : isGuestLoadingBattle || activeLobby.status === 'in_progress' ? (
                  <div className="bg-[#3A190A] border border-[#8A4423] rounded-xl p-3.5 text-center space-y-1">
                    <div className="flex items-center justify-center gap-2 text-[#FB923C] text-xs font-semibold">
                      <Loader2 className="w-4 h-4 animate-spin text-[#FB923C]" />
                      <span>Joining duel battle...</span>
                    </div>
                    <p className="text-[11px] text-[#D1D5DB]">
                      Synchronizing battle questions with host...
                    </p>
                  </div>
                ) : (
                  <div className="bg-[#181B22] border border-[#272B36] rounded-xl p-3.5 text-center space-y-1">
                    <div className="flex items-center justify-center gap-2 text-white text-xs font-semibold">
                      <Loader2 className="w-4 h-4 animate-spin text-[#FB923C]" />
                      <span>Waiting for Host ({activeLobby.host.name}) to start match...</span>
                    </div>
                    <p className="text-[11px] text-[#9CA3AF]">
                      The duel will begin automatically for both of you in real-time.
                    </p>
                  </div>
                )
              )}

              <button
                type="button"
                onClick={handleLeaveLobby}
                className="w-full mt-2 py-2 text-center text-xs text-[#9CA3AF] hover:text-[#F87171] transition-colors font-medium cursor-pointer"
              >
                {isHost ? 'Cancel & Close Room' : 'Leave Room'}
              </button>
            </div>

          </div>
        ) : currentUser && needsEmailVerification(currentUser) ? (
          /* DARK MODE VERIFICATION GATE FOR FRIEND DUELS */
          <div className="flex flex-col gap-4 animate-in fade-in duration-200 text-center py-2">
            <div className="w-16 h-16 mx-auto rounded-xl bg-[#181B22] border border-[#8A4423] text-[#FB923C] flex items-center justify-center">
              <Mail className="w-7 h-7" />
            </div>
            <div className="space-y-1.5">
              <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-[#2A1810] border border-[#8A4423] text-[#FBBF24] text-[11px] font-semibold uppercase tracking-wider">
                Email Verification Required
              </span>
              <h3 className="font-daybreak-serif text-lg sm:text-xl font-semibold text-white tracking-tight pt-1">
                Verify Your Email to Duel Friends
              </h3>
              <p className="text-xs text-[#D1D5DB] max-w-sm mx-auto leading-relaxed">
                Please verify <span className="font-bold text-white">{currentUser.email}</span> before hosting or joining private 6-digit Friend Lobbies.
              </p>
            </div>
            {authError && (
              <div className="text-xs text-[#FCA5A5] bg-[#2A1215] border border-[#7F1D1D] rounded-xl p-2.5">
                {authError}
              </div>
            )}
            <div className="space-y-2.5">
              <button
                type="button"
                onClick={() => {
                  soundManager.playTap();
                  onRequireVerification?.(
                    'Verify your email address to host or join a 6-digit Friend Lobby.'
                  );
                }}
                className="w-full py-3 px-4 rounded-xl bg-[#C2410C] hover:bg-[#EA580C] text-white font-bold text-sm cursor-pointer transition-all"
              >
                Verify Email Address
              </button>
              <button
                type="button"
                disabled={isRefreshingVerification}
                onClick={async () => {
                  soundManager.playTap();
                  setIsRefreshingVerification(true);
                  setAuthError(null);
                  try {
                    const res = await reloadAndRefreshVerifiedUser(currentUser);
                    if (res.verified && res.user) {
                      soundManager.playCorrect();
                      onUserChange?.(res.user);
                    } else {
                      setAuthError(
                        'Email verification is still pending. Check your inbox or tap "Verify Email Address" to resend.'
                      );
                    }
                  } finally {
                    setIsRefreshingVerification(false);
                  }
                }}
                className="w-full py-2.5 px-4 rounded-xl bg-[#181B22] hover:bg-[#222630] border border-[#272B36] text-white font-semibold text-xs flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-60"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${isRefreshingVerification ? 'animate-spin' : ''}`} />
                <span>I&apos;ve Verified (Refresh Status)</span>
              </button>
            </div>
            <div className="flex items-center justify-between pt-2 border-t border-[#272B36] text-xs">
              <button
                type="button"
                onClick={() => {
                  soundManager.playTap();
                  onClose();
                }}
                className="text-[#5EEAD4] font-bold hover:underline cursor-pointer"
              >
                Continue Solo Practice
              </button>
              <button
                type="button"
                onClick={async () => {
                  soundManager.playTap();
                  await logOut();
                  onUserChange?.(null);
                }}
                className="text-[#F87171] font-bold hover:underline cursor-pointer"
              >
                Sign Out
              </button>
            </div>
          </div>
        ) : !currentUser ? (
          /* AUTH GATEWAY: REQUIRE SIGN-IN (GOOGLE OR EMAIL & PASSWORD) FOR FRIEND DUELS */
          <div className="flex flex-col gap-4 animate-in fade-in duration-200">
            <section className="flex flex-col items-center text-center gap-3">
              <div className="w-16 h-16 rounded-xl bg-[#181B22] border border-[#8A4423] text-[#FB923C] flex items-center justify-center">
                <Users className="w-7 h-7" />
              </div>

              <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-[#181B22] border border-[#8A4423] text-[#FB923C] text-[11px] font-semibold uppercase tracking-wider">
                <ShieldCheck className="w-3.5 h-3.5 text-[#FB923C]" />
                <span>Verified 1v1 Aspirant Lobby</span>
              </span>

              <div className="flex flex-col gap-1">
                <h3 className="font-daybreak-serif text-lg sm:text-xl font-semibold text-white tracking-tight">
                  {initialCode ? `Sign in to Join Room #${initialCode}` : 'Sign In to Duel Friends'}
                </h3>
                <p className="text-sm text-[#D1D5DB] max-w-sm mx-auto leading-relaxed text-pretty">
                  Sign in with Google or your Email to create private 6-digit rooms and duel study partners with verified stats.
                </p>
              </div>
            </section>

            {/* 3-Column Feature Strip */}
            <div className="w-full grid grid-cols-3 gap-2 items-stretch">
              <div className="bg-[#181B22] border border-[#272B36] rounded-xl p-2.5 flex flex-col items-start text-left gap-1 min-w-0">
                <Shield className="w-4 h-4 text-[#FB923C]" />
                <span className="text-xs font-semibold text-white leading-tight">Real Profile</span>
                <span className="text-[11px] text-[#9CA3AF] leading-tight">Unique UID &amp; Stats</span>
              </div>
              <div className="bg-[#181B22] border border-[#272B36] rounded-xl p-2.5 flex flex-col items-start text-left gap-1 min-w-0">
                <BarChart3 className="w-4 h-4 text-[#2DD4BF]" />
                <span className="text-xs font-semibold text-white leading-tight">Live Sync</span>
                <span className="text-[11px] text-[#9CA3AF] leading-tight">Instant score &amp; LP</span>
              </div>
              <div className="bg-[#181B22] border border-[#272B36] rounded-xl p-2.5 flex flex-col items-start text-left gap-1 min-w-0">
                <Swords className="w-4 h-4 text-[#FB923C]" />
                <span className="text-xs font-semibold text-white leading-tight">PYQ Battles</span>
                <span className="text-[11px] text-[#9CA3AF] leading-tight">Synced 1v1 rounds</span>
              </div>
            </div>

            {/* Google 1-Tap Sign-In */}
            <button
              type="button"
              disabled={isSigningIn || isSubmittingEmail}
              onClick={() => handleGoogleSignInGate(false)}
              className="w-full bg-white hover:opacity-95 active:scale-[0.98] text-[#0A0B0E] font-semibold py-3 px-4 rounded-xl flex items-center justify-center gap-2.5 transition-all cursor-pointer text-sm disabled:opacity-60"
            >
              {isSigningIn ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin text-[#0A0B0E]" />
                  <span>Signing in with Google...</span>
                </>
              ) : (
                <>
                  <svg className="w-[18px] h-[18px] shrink-0" viewBox="0 0 24 24" aria-hidden="true">
                    <path
                      fill="#4285F4"
                      d="M23.745 12.27c0-.7-.06-1.4-.19-2.07H12v4.51h6.6c-.29 1.52-1.14 2.82-2.4 3.68v3.05h3.88c2.27-2.09 3.665-5.17 3.665-9.17z"
                    />
                    <path
                      fill="#34A853"
                      d="M12 24c3.24 0 5.95-1.08 7.93-2.91l-3.88-3.05c-1.08.72-2.45 1.16-4.05 1.16-3.12 0-5.77-2.11-6.72-4.96H1.29v3.14C3.26 21.3 7.31 24 12 24z"
                    />
                    <path
                      fill="#FBBC05"
                      d="M5.28 14.24c-.24-.72-.38-1.49-.38-2.24s.14-1.52.38-2.24V6.62H1.29C.47 8.24 0 10.06 0 12s.47 3.76 1.29 5.38l3.99-3.14z"
                    />
                    <path
                      fill="#EA4335"
                      d="M12 4.75c1.77 0 3.35.61 4.6 1.8l3.42-3.42C17.95 1.19 15.24 0 12 0 7.31 0 3.26 2.7 1.29 6.62l3.99 3.14c.95-2.85 3.6-4.96 6.72-4.96z"
                    />
                  </svg>
                  <span>Continue with Google</span>
                </>
              )}
            </button>

            {/* Divider */}
            <div className="flex items-center gap-3">
              <span className="flex-1 h-px bg-[#272B36]" />
              <span className="text-[11px] uppercase font-semibold text-[#9CA3AF] tracking-wider">
                Or Continue with Email
              </span>
              <span className="flex-1 h-px bg-[#272B36]" />
            </div>

            {/* Email Auth Card */}
            <div className="bg-[#181B22] border border-[#272B36] rounded-xl p-3.5 flex flex-col gap-3">
              {/* Subtabs: Sign In vs Create Account */}
              <div className="grid grid-cols-2 bg-[#111318] p-1 rounded-xl border border-[#272B36] gap-1">
                <button
                  type="button"
                  onClick={() => {
                    soundManager.playTap();
                    setEmailAuthMode('signin');
                    setAuthError(null);
                    setAuthSuccessMessage(null);
                  }}
                  className={`py-2 px-3 rounded-lg text-xs font-semibold transition-all cursor-pointer flex items-center justify-center gap-1.5 ${
                    emailAuthMode === 'signin'
                      ? 'bg-[#C2410C] text-white'
                      : 'text-[#D1D5DB] hover:text-white'
                  }`}
                >
                  <LogIn className="w-3.5 h-3.5" />
                  <span>Sign In</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    soundManager.playTap();
                    setEmailAuthMode('signup');
                    setAuthError(null);
                    setAuthSuccessMessage(null);
                  }}
                  className={`py-2 px-3 rounded-lg text-xs font-semibold transition-all cursor-pointer flex items-center justify-center gap-1.5 ${
                    emailAuthMode === 'signup'
                      ? 'bg-[#C2410C] text-white'
                      : 'text-[#D1D5DB] hover:text-white'
                  }`}
                >
                  <UserPlus className="w-3.5 h-3.5" />
                  <span>Create Account</span>
                </button>
              </div>

              <form onSubmit={handleEmailAuthSubmit} onKeyDown={e => e.stopPropagation()} className="flex flex-col gap-2.5">
                {emailAuthMode === 'signup' && (
                  <div className="flex flex-col gap-1">
                    <label className="text-[11px] font-semibold text-[#9CA3AF] uppercase tracking-wider">
                      Aspirant Name / Nickname
                    </label>
                    <div className="relative">
                      <User className="w-4 h-4 text-[#9CA3AF] absolute left-3 top-1/2 -translate-y-1/2" />
                      <input
                        type="text"
                        value={nameInput}
                        onChange={e => setNameInput(e.target.value)}
                        placeholder="e.g., Raj / Inspector Rahul"
                        className="w-full rounded-xl bg-[#111318] border border-[#272B36] pl-9 pr-3 py-2.5 text-sm text-white placeholder:text-[#9CA3AF] focus:outline-none focus:border-[#FB923C]"
                      />
                    </div>
                  </div>
                )}

                <div className="flex flex-col gap-1">
                  <label className="text-[11px] font-semibold text-[#9CA3AF] uppercase tracking-wider">
                    Email Address
                  </label>
                  <div className="relative">
                    <Mail className="w-4 h-4 text-[#9CA3AF] absolute left-3 top-1/2 -translate-y-1/2" />
                    <input
                      type="email"
                      required
                      value={emailInput}
                      onChange={e => setEmailInput(e.target.value)}
                      placeholder="aspirant@vocabclash.in"
                      className="w-full rounded-xl bg-[#111318] border border-[#272B36] pl-9 pr-3 py-2.5 text-sm text-white placeholder:text-[#9CA3AF] focus:outline-none focus:border-[#FB923C]"
                    />
                  </div>
                </div>

                {emailAuthMode !== 'forgot' && (
                  <div className="flex flex-col gap-1">
                    <div className="flex items-center justify-between">
                      <label className="text-[11px] font-semibold text-[#9CA3AF] uppercase tracking-wider">
                        Password {emailAuthMode === 'signup' && <span className="text-[#9CA3AF] normal-case font-normal">(min 6 chars)</span>}
                      </label>
                      {emailAuthMode === 'signin' && (
                        <button
                          type="button"
                          onClick={() => {
                            soundManager.playTap();
                            setEmailAuthMode('forgot');
                            setAuthError(null);
                          }}
                          className="text-[11px] text-[#FB923C] hover:underline font-semibold cursor-pointer"
                        >
                          Forgot?
                        </button>
                      )}
                    </div>
                    <div className="relative">
                      <Lock className="w-4 h-4 text-[#9CA3AF] absolute left-3 top-1/2 -translate-y-1/2" />
                      <input
                        type={showPassword ? 'text' : 'password'}
                        required
                        value={passwordInput}
                        onChange={e => setPasswordInput(e.target.value)}
                        placeholder="••••••••"
                        className="w-full rounded-xl bg-[#111318] border border-[#272B36] pl-9 pr-9 py-2.5 text-sm text-white placeholder:text-[#9CA3AF] focus:outline-none focus:border-[#FB923C]"
                      />
                      <button
                        type="button"
                        onClick={() => setShowPassword(!showPassword)}
                        className="absolute right-3 top-1/2 -translate-y-1/2 text-[#9CA3AF] hover:text-white cursor-pointer"
                      >
                        {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                      </button>
                    </div>
                  </div>
                )}

                {emailAuthMode === 'forgot' && (
                  <div className="p-2.5 rounded-xl bg-[#3A190A] border border-[#8A4423] text-xs text-[#FB923C] flex items-start gap-2">
                    <KeyRound className="w-4 h-4 text-[#FB923C] shrink-0 mt-0.5" />
                    <div>
                      We will send a password reset link to your email.
                      <button
                        type="button"
                        onClick={() => setEmailAuthMode('signin')}
                        className="block text-white font-semibold underline mt-1 cursor-pointer"
                      >
                        Back to Sign In
                      </button>
                    </div>
                  </div>
                )}

                <button
                  type="submit"
                  disabled={isSubmittingEmail || isSigningIn}
                  className="mt-1 w-full bg-[#C2410C] hover:bg-[#9A3412] active:scale-[0.98] text-white font-semibold py-3 px-4 rounded-xl flex items-center justify-center gap-2 transition-all cursor-pointer text-sm disabled:opacity-60"
                >
                  {isSubmittingEmail ? (
                    <>
                      <Loader2 className="w-4 h-4 animate-spin text-white" />
                      <span>Verifying...</span>
                    </>
                  ) : (
                    <>
                      <span>
                        {emailAuthMode === 'signin'
                          ? 'Sign In & Enter Lobby'
                          : emailAuthMode === 'signup'
                          ? 'Create Account & Enter Lobby'
                          : 'Send Reset Link'}
                      </span>
                      <ArrowRight className="w-4 h-4" />
                    </>
                  )}
                </button>
              </form>
            </div>

            {authSuccessMessage && (
              <div className="p-2.5 rounded-xl bg-[#0D2C28] border border-[#14B8A6] text-[#2DD4BF] text-xs flex items-center gap-2 animate-in fade-in">
                <CheckCircle2 className="w-4 h-4 text-[#2DD4BF] shrink-0" />
                <span className="flex-1">{authSuccessMessage}</span>
              </div>
            )}

            {authError && (
              <div className="p-2.5 rounded-xl bg-[#331517] border border-[#DC2626] text-[#F87171] text-xs flex items-center gap-2 animate-in fade-in">
                <AlertCircle className="w-4 h-4 text-[#F87171] shrink-0" />
                <span className="flex-1">{authError}</span>
              </div>
            )}

            {/* Casual Alternative without Login */}
            <div className="pt-2.5 border-t border-[#272B36] flex items-center justify-between gap-2 text-xs">
              <span className="text-[#9CA3AF]">Prefer playing without sign-in?</span>
              <button
                type="button"
                onClick={() => {
                  soundManager.playTap();
                  onClose();
                  if (onSelectPlayOnline) onSelectPlayOnline();
                }}
                className="text-[#FB923C] hover:text-white font-semibold underline cursor-pointer flex items-center gap-1"
              >
                <span>Play Online Ranked</span>
                <ArrowRight className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>
        ) : (
          /* IF NOT IN LOBBY & SIGNED IN: SHOW CREATE VS JOIN TABS */
          <div className="flex flex-col gap-4">

            {/* Create Room / Join with Code Switcher */}
            <div className="bg-[#181B22] border border-[#272B36] rounded-full p-1 grid grid-cols-2 gap-1">
              <button
                type="button"
                onClick={() => {
                  soundManager.playTap();
                  setActiveTab('create');
                }}
                className={`py-2 px-3 rounded-full text-xs font-semibold flex items-center justify-center gap-1.5 transition-all cursor-pointer ${
                  activeTab === 'create'
                    ? 'bg-[#C2410C] text-white'
                    : 'text-[#D1D5DB] hover:text-white'
                }`}
              >
                <Sparkles className="w-3.5 h-3.5" />
                <span>Create Room</span>
              </button>

              <button
                type="button"
                onClick={() => {
                  soundManager.playTap();
                  setActiveTab('join');
                }}
                className={`py-2 px-3 rounded-full text-xs font-semibold flex items-center justify-center gap-1.5 transition-all cursor-pointer ${
                  activeTab === 'join'
                    ? 'bg-[#C2410C] text-white'
                    : 'text-[#D1D5DB] hover:text-white'
                }`}
              >
                <Users className="w-3.5 h-3.5" />
                <span>Join with Code</span>
              </button>
            </div>

            {/* TAB 1: CREATE ROOM */}
            {activeTab === 'create' ? (
              <div className="flex flex-col gap-4">

                {createError && (
                  <div className="p-3 rounded-xl bg-[#331517] border border-[#DC2626] text-[#F87171] text-xs flex items-center justify-between gap-2 animate-in fade-in duration-200">
                    <div className="flex items-center gap-2 min-w-0">
                      <AlertCircle className="w-4 h-4 text-[#F87171] shrink-0" />
                      <span className="font-semibold">{createError}</span>
                    </div>
                    <button
                      type="button"
                      onClick={() => setCreateError(null)}
                      className="text-[#F87171] hover:text-white p-1 shrink-0 cursor-pointer"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  </div>
                )}

                {/* Target Govt Exam */}
                <section className="flex flex-col gap-2">
                  <div className="flex items-center justify-between gap-2">
                    <div className="inline-flex items-center gap-1.5">
                      <Filter className="w-3.5 h-3.5 text-[#FB923C]" />
                      <span className="text-xs font-semibold text-white">Target Govt Exam:</span>
                    </div>
                    <span className="font-daybreak-mono text-[11px] text-[#9CA3AF]">
                      {normalizeFilterToFamily(exam) === 'all'
                        ? 'All Board PYQs'
                        : normalizeFilterToFamily(exam) === 'ssc'
                        ? 'All SSC Exams'
                        : normalizeFilterToFamily(exam) === 'banking'
                        ? 'All Banking Exams'
                        : 'All Defence Exams'}
                    </span>
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    {examsList.map(item => {
                      const isSelected =
                        (item.id === 'ALL' && normalizeFilterToFamily(exam) === 'all') ||
                        (item.family && normalizeFilterToFamily(exam) === item.family);
                      return (
                        <button
                          key={item.id}
                          type="button"
                          onClick={() => {
                            soundManager.playTap();
                            setExam(item.id);
                          }}
                          className={`px-3 py-1.5 rounded-full text-xs font-semibold border transition-all cursor-pointer whitespace-nowrap ${
                            isSelected
                              ? 'bg-[#C2410C] text-white border-[#C2410C]'
                              : 'bg-[#181B22] text-[#D1D5DB] border-[#272B36] hover:text-white hover:border-[#3E4454]'
                          }`}
                        >
                          {item.label}
                        </button>
                      );
                    })}
                  </div>

                  {normalizeFilterToFamily(exam) !== 'all' &&
                    EXAM_FAMILY_SUB_TAGS[normalizeFilterToFamily(exam)]?.length > 0 && (
                      <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar pt-0.5 select-none pointer-events-none">
                        <span className="text-[#9CA3AF] font-semibold shrink-0 text-[10px] uppercase tracking-wider">
                          Includes:
                        </span>
                        <div className="flex items-center gap-1 overflow-x-auto no-scrollbar">
                          {EXAM_FAMILY_SUB_TAGS[normalizeFilterToFamily(exam)].map((tag, idx) => (
                            <span
                              key={idx}
                              className="px-2 py-0.5 rounded-md bg-[#181B22] border border-[#272B36] text-[#D1D5DB] font-medium text-[10px] whitespace-nowrap shrink-0"
                            >
                              {tag}
                            </span>
                          ))}
                        </div>
                      </div>
                    )}
                </section>

                {/* Topic / Section */}
                <section className="flex flex-col gap-2">
                  <span className="text-xs font-semibold text-white">Topic / Section:</span>
                  <div className="grid grid-cols-2 gap-2 items-stretch">
                    {categoriesList.map(cat => {
                      const isSelected = category === cat.id;
                      return (
                        <button
                          key={cat.id}
                          type="button"
                          onClick={() => {
                            soundManager.playTap();
                            setCategory(cat.id);
                          }}
                          className={`rounded-xl p-3 flex flex-col items-start gap-2 text-left border transition-all cursor-pointer ${
                            isSelected
                              ? 'bg-[#3A190A] border-[#8A4423] text-white'
                              : 'bg-[#181B22] border-[#272B36] hover:border-[#3E4454] text-white'
                          }`}
                        >
                          {renderDarkCategoryIcon(cat.id)}
                          <span className="text-sm font-semibold text-white leading-snug">
                            {cat.label}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                </section>

                {/* Match Length */}
                <section className="flex flex-col gap-2">
                  <span className="text-xs font-semibold text-white">Match Length:</span>
                  <div className="grid grid-cols-2 gap-2.5 items-stretch">
                    <button
                      type="button"
                      onClick={() => {
                        soundManager.playTap();
                        setRoundCount(10);
                      }}
                      className={`rounded-xl p-3 flex flex-col items-start gap-1 text-left border transition-all cursor-pointer ${
                        roundCount === 10
                          ? 'bg-[#3A190A] border-[#8A4423]'
                          : 'bg-[#181B22] border-[#272B36] hover:border-[#3E4454]'
                      }`}
                    >
                      <div className="flex items-center gap-1.5">
                        <Zap className="w-4 h-4 text-[#FB923C] shrink-0" />
                        <span className="text-sm font-semibold text-white tabular-nums">10 Rounds</span>
                      </div>
                      <span className="text-xs font-semibold text-[#FB923C]">Speed Blitz</span>
                      <span className={`text-[11px] ${roundCount === 10 ? 'text-[#D1D5DB]' : 'text-[#9CA3AF]'}`}>
                        ~3 mins duel
                      </span>
                    </button>

                    <button
                      type="button"
                      onClick={() => {
                        soundManager.playTap();
                        setRoundCount(20);
                      }}
                      className={`rounded-xl p-3 flex flex-col items-start gap-1 text-left border transition-all cursor-pointer ${
                        roundCount === 20
                          ? 'bg-[#3A190A] border-[#8A4423]'
                          : 'bg-[#181B22] border-[#272B36] hover:border-[#3E4454]'
                      }`}
                    >
                      <div className="flex items-center gap-1.5">
                        <Swords className="w-4 h-4 text-[#FB923C] shrink-0" />
                        <span className="text-sm font-semibold text-white tabular-nums">20 Rounds</span>
                      </div>
                      <span className="text-xs font-semibold text-[#FB923C]">Full Battle</span>
                      <span className={`text-[11px] ${roundCount === 20 ? 'text-[#D1D5DB]' : 'text-[#9CA3AF]'}`}>
                        Comprehensive PYQs
                      </span>
                    </button>
                  </div>
                </section>

                {/* Create Room Button */}
                <button
                  type="button"
                  disabled={isCreating}
                  onClick={() => {
                    console.log(`[FriendLobbyTiming] ANDROID_CREATE_0: button onClick fired (isAndroid: ${isAndroidCapacitor()})`);
                    handleCreateLobby();
                  }}
                  className="w-full py-3.5 px-4 rounded-xl bg-[#C2410C] hover:bg-[#9A3412] active:scale-[0.98] text-white font-semibold text-sm uppercase tracking-wide flex items-center justify-center gap-2 transition-all cursor-pointer disabled:opacity-70"
                >
                  {isCreating ? (
                    <>
                      <Loader2 className="w-4 h-4 animate-spin shrink-0 text-white" />
                      <span className="text-xs sm:text-sm font-semibold normal-case text-center leading-snug">
                        {getCreateLoadingMessage()}
                      </span>
                    </>
                  ) : (
                    <>
                      <Sparkles className="w-4 h-4 shrink-0" />
                      <span>Create 6-Digit Room</span>
                    </>
                  )}
                </button>

              </div>
            ) : (
              /* TAB 2: JOIN ROOM */
              <div className="flex flex-col items-center text-center gap-4 py-2">
                <div className="flex flex-col gap-1">
                  <h3 className="text-base font-semibold text-white">
                    Enter Friend&apos;s 6-Digit Room Code:
                  </h3>
                  <p className="text-sm text-[#9CA3AF]">
                    Ask your friend for their 6-digit code or check WhatsApp
                  </p>
                </div>

                {/* 6-Digit PIN Boxes */}
                <div className="grid grid-cols-6 gap-1.5 sm:gap-2 w-full">
                  {joinCodeDigits.map((digit, idx) => (
                    <input
                      key={idx}
                      ref={el => {
                        inputRefs.current[idx] = el;
                      }}
                      type="text"
                      inputMode="numeric"
                      maxLength={6}
                      aria-label={`Room code digit ${idx + 1}`}
                      value={digit}
                      onChange={e => handleDigitChange(idx, e.target.value)}
                      onKeyDown={e => handleDigitKeyDown(idx, e)}
                      className={`h-14 w-full text-center rounded-xl bg-[#0A0B0E] border font-daybreak-mono text-xl font-semibold tabular-nums transition-all outline-none focus:border-[#FB923C] ${
                        digit
                          ? 'border-[#FB923C] text-[#FB923C]'
                          : 'border-[#3E4454] text-white'
                      }`}
                    />
                  ))}
                </div>

                {joinError && (
                  <div className="w-full bg-[#331517] border border-[#DC2626] rounded-xl p-2.5 text-xs text-[#F87171] flex items-center gap-2 text-left animate-in fade-in">
                    <AlertCircle className="w-4 h-4 text-[#F87171] shrink-0" />
                    <span>{joinError}</span>
                  </div>
                )}

                <button
                  type="button"
                  disabled={isJoining || !isCodeCompleteDark}
                  onClick={handleJoinLobby}
                  className={`w-full py-3.5 px-4 rounded-xl text-sm font-semibold tracking-wide uppercase flex items-center justify-center gap-2 transition-all ${
                    isCodeCompleteDark && !isJoining
                      ? 'bg-[#C2410C] hover:bg-[#9A3412] active:scale-[0.98] text-white cursor-pointer'
                      : 'bg-[#181B22] text-[#D1D5DB] border border-[#3E4454] cursor-not-allowed'
                  }`}
                >
                  {isJoining ? (
                    <>
                      <Loader2 className="w-4 h-4 animate-spin" />
                      <span>Verifying &amp; Joining Room...</span>
                    </>
                  ) : (
                    <>
                      <span>Join Friend&apos;s Room</span>
                      <ArrowRight className="w-4 h-4" />
                    </>
                  )}
                </button>
              </div>
            )}

          </div>
        )}

      </div>
    </div>
  );
};
