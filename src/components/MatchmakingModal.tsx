import React, { useState, useEffect, useRef } from 'react';
import { PlayerProfile, ExamType, QuestionCategory, Question } from '../types';
import { soundManager } from '../utils/audio';
import { realtimeMatchmaker, MatchSuccessResult } from '../services/realtimeMatchmaking';
import { getSpeedBlitzSessionQuestions, deduplicateAndEnsureCount, getFilteredQuestions } from '../services/matchmakingService';
import { useNetworkStatus } from '../hooks/useNetworkStatus';
import { Swords, X, Radio, WifiOff, RefreshCw, BookOpen } from 'lucide-react';
import { UserAvatar } from './UserAvatar';
import { useTheme } from '../contexts/ThemeContext';

interface MatchmakingModalProps {
  player: PlayerProfile;
  initialBotOpponent: PlayerProfile;
  mode: string;
  category: QuestionCategory | 'mixed';
  exam: ExamType;
  onCancel: () => void;
  onReadyToFight: (
    finalOpponent: PlayerProfile, 
    isRealPlayer: boolean, 
    matchedQuestions?: Question[], 
    sharedRoomId?: string
  ) => void;
  onPlayOffline?: () => void;
}

export const MatchmakingModal: React.FC<MatchmakingModalProps> = ({
  player,
  initialBotOpponent,
  mode,
  category,
  exam,
  onCancel,
  onReadyToFight,
  onPlayOffline,
}) => {
  const { isDark } = useTheme();
  const network = useNetworkStatus();
  const [searchStep, setSearchStep] = useState<number>(0);
  const [countdown, setCountdown] = useState<number | null>(null);
  const [matchedOpponent, setMatchedOpponent] = useState<PlayerProfile | null>(null);
  const [isRealOpponent, setIsRealOpponent] = useState<boolean>(false);
  const [matchedQuestions, setMatchedQuestions] = useState<Question[] | undefined>(undefined);
  const [sharedRoomId, setSharedRoomId] = useState<string | undefined>(undefined);
  const SEARCH_DURATION_SECONDS = 6;
  const [searchSecondsLeft, setSearchSecondsLeft] = useState<number>(SEARCH_DURATION_SECONDS);
  const [isRetryingOffline, setIsRetryingOffline] = useState<boolean>(false);

  const isMatchedRef = useRef<boolean>(false);
  const playerRef = useRef<PlayerProfile>(player);
  const initialBotOpponentRef = useRef<PlayerProfile>(initialBotOpponent);
  playerRef.current = player;
  initialBotOpponentRef.current = initialBotOpponent;

  // Active search countdown visual (5-8s window)
  useEffect(() => {
    if (searchStep >= 2 || !network.isOnline) return;
    setSearchSecondsLeft(SEARCH_DURATION_SECONDS);
    const interval = setInterval(() => {
      setSearchSecondsLeft(prev => {
        if (prev <= 1) {
          clearInterval(interval);
          return 0;
        }
        return prev - 1;
      });
    }, 1000);
    return () => clearInterval(interval);
  }, [searchStep, network.isOnline]);

  useEffect(() => {
    if (!network.isOnline) {
      realtimeMatchmaker.cancelMatchmaking();
      return;
    }

    isMatchedRef.current = false;
    const roundCount = mode === 'quick_duel' ? 10 : 20;

    // Connect to Firestore + Server dual-channel matchmaking queue
    realtimeMatchmaker.enterMatchQueue(
      playerRef.current,
      category,
      exam,
      roundCount,
      // 1. Real Match Found: Triggered instantly when paired!
      (result: MatchSuccessResult) => {
        if (isMatchedRef.current) return;
        isMatchedRef.current = true;
        setIsRealOpponent(true);
        setMatchedOpponent(result.opponent);
        const uniqueQuestions = deduplicateAndEnsureCount(result.questions, category, exam, roundCount);
        setMatchedQuestions(uniqueQuestions);
        setSharedRoomId(result.roomId);
        setSearchStep(2);
        soundManager.playMatchFound();
        setTimeout(() => {
          setCountdown(3);
        }, 1000);
      },
      // 2. Fallback Callback: Exactly 6.0 seconds passed with no human -> start bot match
      () => {
        if (isMatchedRef.current) return;
        isMatchedRef.current = true;
        setIsRealOpponent(false);
        setMatchedOpponent(initialBotOpponentRef.current);
        const botQuestions = mode === 'quick_duel'
          ? getSpeedBlitzSessionQuestions(category, exam, roundCount)
          : getFilteredQuestions(category, exam, roundCount);
        setMatchedQuestions(botQuestions);
        setSearchStep(2);
        soundManager.playMatchFound();
        setTimeout(() => {
          setCountdown(3);
        }, 1000);
      }
    );

    return () => {
      realtimeMatchmaker.cancelMatchmaking();
    };
  }, [category, exam, mode, network.isOnline]);

  // Countdown timer once match is found (3... 2... 1... GO!)
  useEffect(() => {
    if (countdown === null) return;
    if (countdown > 1) {
      const timer = setTimeout(() => {
        soundManager.playTick();
        setCountdown(countdown - 1);
      }, 900);
      return () => clearTimeout(timer);
    } else if (countdown === 1) {
      const timer = setTimeout(() => {
        soundManager.playTick();
        setCountdown(0);
        if (matchedOpponent) {
          onReadyToFight(matchedOpponent, isRealOpponent, matchedQuestions, sharedRoomId);
        }
      }, 900);
      return () => clearTimeout(timer);
    }
  }, [countdown, matchedOpponent, isRealOpponent, matchedQuestions, sharedRoomId, onReadyToFight]);

  if (!isDark) {
    return (
      <div className="fixed inset-0 z-50 bg-[#111318]/45 backdrop-blur-sm flex items-center justify-center p-4">
        <div className="w-full max-w-sm bg-white border border-[#E5E0D8] rounded-2xl p-6 shadow-xl relative overflow-hidden flex flex-col items-center text-center">
          {/* Cancel button if still searching */}
          {searchStep < 2 && (
            <button
              type="button"
              aria-label="Cancel matchmaking"
              onClick={() => {
                soundManager.playTap();
                realtimeMatchmaker.cancelMatchmaking();
                onCancel();
              }}
              className="absolute top-4 right-4 w-9 h-9 rounded-full bg-white hover:bg-[#FAF8F5] text-[#374151] flex items-center justify-center border border-[#E5E0D8] transition-colors cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          )}

          {!network.isOnline && searchStep < 2 ? (
            /* Offline Search Interrupted View */
            <div className="py-5 space-y-4 flex flex-col items-center w-full">
              <div className="w-16 h-16 rounded-2xl bg-[#FEF2F2] border border-[#B91C1C]/30 flex items-center justify-center text-[#B91C1C] mx-auto animate-pulse">
                <WifiOff className="w-8 h-8" />
              </div>

              <div className="space-y-1.5">
                <div className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-[#FEF2F2] border border-[#B91C1C]/25 text-[#B91C1C] text-[11px] font-semibold uppercase tracking-wider">
                  <span>Search Paused • Offline</span>
                </div>
                <h3 className="font-['Domine',serif] text-xl font-bold text-[#111318]">
                  No Internet Connection
                </h3>
                <p className="text-xs text-[#374151] leading-relaxed px-2">
                  1v1 matchmaking requires an active internet connection to match aspirants.
                </p>
              </div>

              <div className="w-full space-y-2.5 pt-2">
                {onPlayOffline && (
                  <button
                    type="button"
                    onClick={() => {
                      soundManager.playTap();
                      onCancel();
                      onPlayOffline();
                    }}
                    className="w-full py-3 px-4 rounded-xl bg-[#C2410C] hover:bg-[#9A3412] text-white font-semibold text-xs uppercase tracking-wider flex items-center justify-center gap-2 shadow-sm transition-colors cursor-pointer"
                  >
                    <BookOpen className="w-4 h-4" />
                    <span>Play Solo Practice Offline</span>
                  </button>
                )}

                <button
                  type="button"
                  onClick={async () => {
                    soundManager.playTap();
                    setIsRetryingOffline(true);
                    await network.checkConnection();
                    setIsRetryingOffline(false);
                  }}
                  disabled={isRetryingOffline}
                  className="w-full py-2.5 px-4 rounded-xl bg-white hover:bg-[#FAF8F5] border border-[#E5E0D8] text-[#111318] font-semibold text-xs flex items-center justify-center gap-2 transition-colors cursor-pointer disabled:opacity-50"
                >
                  <RefreshCw className={`w-3.5 h-3.5 text-[#B45309] ${isRetryingOffline ? 'animate-spin' : ''}`} />
                  <span>{isRetryingOffline ? 'Checking connection...' : 'Retry Connection'}</span>
                </button>
              </div>
            </div>
          ) : searchStep < 2 ? (
            /* Radar Scanning View */
            <div className="pt-6 pb-2 space-y-5 flex flex-col items-center w-full">
              {/* Animated Radar */}
              <div className="relative w-36 h-36 flex items-center justify-center">
                <div className="absolute inset-0 rounded-full border-2 border-[#FEF3C7] animate-ping opacity-70" />
                <div className="absolute inset-0 rounded-full border border-[#FEF3C7]" />
                <div className="absolute inset-4 rounded-full border border-[#B45309]" />
                <UserAvatar
                  photoURL={player.photoURL}
                  avatar={player.avatar}
                  name={player.name}
                  className="w-16 h-16 rounded-full bg-[#FFF7ED] text-[#C2410C] border border-[#C2410C] flex items-center justify-center text-2xl z-10 shrink-0 overflow-hidden"
                />
                <div className="absolute inset-0 rounded-full border-t-2 border-[#B45309] animate-spin" />
              </div>

              <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-[#FEF3C7] text-[#B45309] border border-[#E5E0D8] text-xs font-semibold">
                <Radio className="w-3.5 h-3.5 text-[#B45309] animate-pulse" />
                <span>All-India Online Lobby</span>
              </span>

              <div className="flex flex-col gap-1 w-full">
                <h3 className="font-['Domine',serif] text-[22px] leading-7 font-bold text-[#111318] tracking-tight">
                  Finding Live Opponent ({searchSecondsLeft}s)
                </h3>
                <p className="text-sm text-[#374151]">
                  Category:{' '}
                  <span className="font-semibold text-[#B45309] capitalize">
                    {category === 'mixed' ? 'Mixed PYQs' : category}
                  </span>
                </p>
              </div>

              <div className="w-full h-2 bg-[#F3EFE9] rounded-full overflow-hidden">
                <div
                  className="h-full bg-[#B45309] rounded-full transition-all duration-1000 ease-linear"
                  style={{ width: `${Math.max(0, (searchSecondsLeft / SEARCH_DURATION_SECONDS) * 100)}%` }}
                />
              </div>
            </div>
          ) : (
            /* Match Found VS View */
            <div className="w-full py-1 flex flex-col items-center gap-5">
              <span className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-full bg-[#F0FDFA] text-[#0F766E] border border-[#0F766E] text-xs font-mono font-semibold tracking-wide">
                <Swords className="w-4 h-4 text-[#0F766E]" />
                <span>OPPONENT FOUND!</span>
              </span>

              {/* Side-by-Side VS Matchup */}
              <div className="w-full grid grid-cols-2 gap-2.5 items-stretch">
                {/* Player Side */}
                <div className="h-full bg-[#FAF8F5] border border-[#E5E0D8] rounded-2xl p-3.5 flex flex-col items-center justify-center gap-2 text-center">
                  <UserAvatar
                    photoURL={player.photoURL}
                    avatar={player.avatar}
                    name={player.name}
                    className="w-14 h-14 rounded-full bg-[#FFF7ED] text-[#C2410C] border border-[#C2410C] flex items-center justify-center text-2xl shrink-0 overflow-hidden"
                  />
                  <div className="flex flex-col gap-0.5 min-w-0 w-full">
                    <div className="font-semibold text-[15px] leading-snug text-[#111318] truncate">
                      {player.name}
                    </div>
                    <div className="text-[11px] font-semibold text-[#374151] line-clamp-1">
                      {player.targetExam}
                    </div>
                  </div>
                </div>

                {/* Opponent Side */}
                {matchedOpponent && (
                  <div className="h-full bg-[#FAF8F5] border border-[#B45309] rounded-2xl p-3.5 flex flex-col items-center justify-center gap-2 text-center">
                    <UserAvatar
                      photoURL={matchedOpponent.photoURL}
                      avatar={matchedOpponent.avatar}
                      name={matchedOpponent.name}
                      className="w-14 h-14 rounded-full bg-[#FEF3C7] text-[#B45309] border border-[#B45309] flex items-center justify-center text-2xl shrink-0 overflow-hidden"
                    />
                    <div className="flex flex-col gap-0.5 min-w-0 w-full">
                      <div className="font-semibold text-[15px] leading-snug text-[#111318] truncate">
                        {matchedOpponent.name}
                      </div>
                      <div className="text-[11px] font-semibold text-[#374151] line-clamp-1">
                        {matchedOpponent.targetExam}
                      </div>
                    </div>
                  </div>
                )}
              </div>

              {/* VS Badge & Countdown */}
              <div className="flex flex-col items-center gap-1.5">
                <span className="px-3.5 py-1 rounded-full bg-[#C2410C] text-white font-mono text-xs font-semibold">
                  VS
                </span>
                <div className="font-mono text-3xl font-bold text-[#B45309] tabular-nums leading-tight">
                  {countdown !== null && countdown > 0 ? countdown : 'GO!'}
                </div>
                <div className="text-sm text-[#374151]">
                  Starting Vocab Duel...
                </div>
              </div>
            </div>
          )}
        </div>
      </div>
    );
  }

  return (
    <div className="fixed inset-0 z-50 bg-[#0A0B0E]/90 backdrop-blur-lg flex items-center justify-center p-4">
      <div className="w-full max-w-sm bg-[#111318] border border-[#272B36] rounded-xl p-6 shadow-2xl relative overflow-hidden flex flex-col items-center text-center">
        {/* Cancel button if still searching */}
        {searchStep < 2 && (
          <button
            onClick={() => {
              soundManager.playTap();
              realtimeMatchmaker.cancelMatchmaking();
              onCancel();
            }}
            className="absolute top-4 right-4 w-9 h-9 rounded-full bg-[#181B22] hover:bg-[#222630] text-[#D1D5DB] hover:text-white flex items-center justify-center border border-[#272B36] transition-colors cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        )}

        {!network.isOnline && searchStep < 2 ? (
          /* Offline Search Interrupted View */
          <div className="py-6 space-y-4 flex flex-col items-center w-full">
            <div className="w-16 h-16 rounded-xl bg-[#331517] border border-[#DC2626] flex items-center justify-center text-[#F87171] mx-auto">
              <WifiOff className="w-8 h-8" />
            </div>

            <div className="space-y-1.5">
              <div className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-[#331517] border border-[#DC2626] text-[#F87171] text-[11px] font-semibold uppercase tracking-wider">
                <span>Search Paused • Offline</span>
              </div>
              <h3 className="font-['Domine',serif] text-lg font-bold text-white">
                No Internet Connection
              </h3>
              <p className="text-xs text-[#D1D5DB] leading-relaxed px-2">
                1v1 matchmaking requires an active internet connection to match aspirants.
              </p>
            </div>

            <div className="w-full space-y-2 pt-2">
              {onPlayOffline && (
                <button
                  onClick={() => {
                    soundManager.playTap();
                    onCancel();
                    onPlayOffline();
                  }}
                  className="w-full py-3 px-4 rounded-xl bg-[#C2410C] hover:bg-[#9A3412] text-white font-semibold text-xs uppercase tracking-wider flex items-center justify-center gap-2 transition-colors cursor-pointer"
                >
                  <BookOpen className="w-4 h-4" />
                  <span>Play Solo Practice Offline</span>
                </button>
              )}

              <button
                onClick={async () => {
                  soundManager.playTap();
                  setIsRetryingOffline(true);
                  await network.checkConnection();
                  setIsRetryingOffline(false);
                }}
                disabled={isRetryingOffline}
                className="w-full py-2.5 px-4 rounded-xl bg-[#181B22] hover:bg-[#222630] border border-[#272B36] text-[#D1D5DB] hover:text-white font-semibold text-xs flex items-center justify-center gap-2 transition-colors cursor-pointer disabled:opacity-50"
              >
                <RefreshCw className={`w-3.5 h-3.5 text-[#FB923C] ${isRetryingOffline ? 'animate-spin' : ''}`} />
                <span>{isRetryingOffline ? 'Checking connection...' : 'Retry Connection'}</span>
              </button>
            </div>
          </div>
        ) : searchStep < 2 ? (
          /* Radar Scanning View */
          <div className="py-7 space-y-5 flex flex-col items-center w-full">
            {/* Animated Radar */}
            <div className="relative w-36 h-36 flex items-center justify-center">
              <div className="absolute inset-0 rounded-full border border-[#272B36]"></div>
              <div className="absolute inset-3 rounded-full border border-[#8A4423]"></div>
              <UserAvatar
                photoURL={player.photoURL}
                avatar={player.avatar}
                name={player.name}
                className="w-16 h-16 rounded-full bg-[#C2410C] border-2 border-white text-white font-['Domine',serif] font-bold flex items-center justify-center text-2xl z-10 shrink-0 overflow-hidden"
              />
              <div className="absolute inset-0 rounded-full border-t-2 border-[#FB923C] animate-spin"></div>
            </div>

            <div className="space-y-2 w-full">
              <div className="inline-flex items-center gap-1.5 px-3.5 py-1 rounded-full bg-[#3A190A] border border-[#8A4423] text-[#FB923C] text-xs font-semibold">
                <Radio className="w-3.5 h-3.5 text-[#FB923C] animate-pulse" />
                <span>All-India Online Lobby</span>
              </div>
              <h3 className="text-lg font-semibold text-white tabular-nums">
                Finding Live Opponent ({searchSecondsLeft}s)
              </h3>
              <p className="text-sm text-[#9CA3AF]">
                Category: <span className="text-[#FB923C] font-semibold capitalize">{category === 'mixed' ? 'Mixed PYQs' : category}</span>
              </p>
              <div className="w-48 h-1.5 bg-[#181B22] rounded-full mx-auto overflow-hidden mt-1">
                <div 
                  className="h-full bg-[#FB923C] rounded-full transition-all duration-1000 ease-linear"
                  style={{ width: `${Math.max(0, (searchSecondsLeft / SEARCH_DURATION_SECONDS) * 100)}%` }}
                />
              </div>
            </div>
          </div>
        ) : (
          /* Match Found VS View */
          <div className="w-full py-2 space-y-5">
            <div className="inline-flex items-center gap-1.5 px-4 py-1.5 rounded-full bg-[#0D2C28] border border-[#14B8A6] text-[#2DD4BF] text-xs font-semibold uppercase tracking-wider">
              <Swords className="w-4 h-4 text-[#2DD4BF]" />
              <span>OPPONENT FOUND!</span>
            </div>

            {/* Head-to-Head Split Card */}
            <div className="grid grid-cols-2 gap-3 relative items-stretch py-1">
              {/* Player Side */}
              <div className="bg-[#181B22] border border-[#3E4454] rounded-xl p-3 flex flex-col items-center justify-between text-center gap-1.5">
                <UserAvatar
                  photoURL={player.photoURL}
                  avatar={player.avatar}
                  name={player.name}
                  className="w-12 h-12 rounded-full bg-[#111318] border-2 border-white text-white font-['Domine',serif] font-bold flex items-center justify-center text-lg shrink-0 overflow-hidden"
                />
                <div className="font-semibold text-sm text-white truncate w-full">{player.name}</div>
                <div className="text-[11px] text-[#9CA3AF] line-clamp-2 leading-tight">{player.targetExam}</div>
              </div>

              {/* Center VS Badge */}
              <div className="absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 w-8 h-8 rounded-full bg-[#C2410C] border-2 border-[#111318] flex items-center justify-center font-semibold text-[11px] text-white z-20">
                VS
              </div>

              {/* Opponent Side */}
              {matchedOpponent && (
                <div className="bg-[#3A190A] border border-[#8A4423] rounded-xl p-3 flex flex-col items-center justify-between text-center gap-1.5">
                  <UserAvatar
                    photoURL={matchedOpponent.photoURL}
                    avatar={matchedOpponent.avatar}
                    name={matchedOpponent.name}
                    className="w-12 h-12 rounded-full bg-[#C2410C] border-2 border-[#FB923C] text-white font-['Domine',serif] font-bold flex items-center justify-center text-lg shrink-0 overflow-hidden"
                  />
                  <div className="font-semibold text-sm text-white truncate w-full">{matchedOpponent.name}</div>
                  <div className="text-[11px] text-[#D1D5DB] line-clamp-2 leading-tight">{matchedOpponent.targetExam}</div>
                </div>
              )}
            </div>

            {/* Countdown to Battle */}
            <div className="pt-1 space-y-1">
              <div className="text-2xl font-bold text-[#FB923C] font-mono tabular-nums">
                {countdown !== null && countdown > 0 ? countdown : 'GO!'}
              </div>
              <div className="text-sm text-[#9CA3AF] font-medium">
                Starting Vocab Duel...
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
