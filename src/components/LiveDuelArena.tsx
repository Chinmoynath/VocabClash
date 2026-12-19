import React, { useState, useEffect, useRef } from 'react';
import { 
  Question, 
  PlayerProfile, 
  MatchState, 
  PlayerAnswerRecord 
} from '../types';
import { 
  calculateScore, 
  simulateOpponentAnswer, 
  createBotMatchSession,
  BotMatchSession,
} from '../services/matchmakingService';
import { 
  subscribeToLiveRoom, 
  submitPlayerAnswerToLiveRoom, 
  sendLiveRoomEmote, 
  forceFinalizeLiveRoom,
  forfeitLiveRoom,
  LiveDuelRoom,
  LiveRoomFinalResult 
} from '../services/realtimeMatchmaking';
import { soundManager } from '../utils/audio';
import { formatRepeatCount } from '../utils/questionFingerprint';
import { useNetworkStatus } from '../hooks/useNetworkStatus';
import { recordBattleAbandoned } from '../services/battleAnalyticsService';
import { UserAvatar } from './UserAvatar';
import { ExamAppearancesBadge } from './ExamAppearancesBadge';
import { getAdaptiveQuestionTextClass } from '../utils/questionTypography';
import { useTheme } from '../contexts/ThemeContext';
import { safeGetSessionStorage } from '../utils/safeStorage';
import { 
  Zap, 
  Clock, 
  HelpCircle, 
  Flame, 
  Check, 
  X, 
  Smile, 
  LogOut, 
  AlertTriangle,
  Loader2,
  Radio,
  Wifi,
  WifiOff,
  RefreshCw,
  Signal,
  CheckCircle2,
  BookOpen,
  Sparkles,
  Swords
} from 'lucide-react';

interface LiveDuelArenaProps {
  player: PlayerProfile;
  matchState: MatchState;
  onAnswerQuestion: (
    playerAnswer: PlayerAnswerRecord,
    opponentAnswer: PlayerAnswerRecord,
    updatedScores: { playerScore: number; opponentScore: number; combo: number; opponentCombo: number }
  ) => void;
  onCompleteMatch: (
    authoritativeResult?: LiveRoomFinalResult,
    finalScores?: { playerScore: number; opponentScore: number; combo?: number; opponentCombo?: number }
  ) => void;
  onSendEmote: (emoji: string) => void;
  onLeaveMatch: () => void;
}

const ROUND_TIME_SEC = 15;

export const LiveDuelArena: React.FC<LiveDuelArenaProps> = ({
  player,
  matchState,
  onAnswerQuestion,
  onCompleteMatch,
  onSendEmote,
  onLeaveMatch,
}) => {
  const { isDark } = useTheme();
  const currentQIndex = matchState.currentQuestionIndex;
  const isOutOfBounds = !matchState.questions || matchState.questions.length === 0 || currentQIndex >= matchState.questions.length;
  const currentQuestion = matchState.questions?.[currentQIndex] || matchState.questions?.[matchState.questions.length - 1] || ({
    id: 'placeholder',
    question: 'Loading next PYQ clash round...',
    options: ['Option A', 'Option B', 'Option C', 'Option D'],
    correctIndex: 0,
    category: 'synonyms',
    wordOrPhrase: '',
    repeatCount: 1,
  } as Question);

  const isRealMatch = Boolean(matchState.isRealPlayer && (matchState.realRoomId || matchState.matchId));
  const roomId = matchState.realRoomId || matchState.matchId;
  const myPlayerId = player.id || 'player';
  const oppPlayerId = matchState.opponent.id;

  const [timeRemaining, setTimeRemaining] = useState<number>(ROUND_TIME_SEC);
  const [selectedOption, setSelectedOption] = useState<number | null>(null);
  const [isAnswered, setIsAnswered] = useState<boolean>(false);
  const [isWaitingForOpponent, setIsWaitingForOpponent] = useState<boolean>(false);

  // Authoritative live state from Firestore (for real-player matches)
  const [liveRoom, setLiveRoom] = useState<LiveDuelRoom | null>(null);
  const [opponentLeft, setOpponentLeft] = useState<boolean>(false);
  const [showOpponentLeftNotice, setShowOpponentLeftNotice] = useState<boolean>(false);
  const [isOpponentLeftNoticeFading, setIsOpponentLeftNoticeFading] = useState<boolean>(false);

  // Authoritative live scores & combos for instant real-time UI synchronization
  const [livePlayerScore, setLivePlayerScore] = useState<number>(matchState.playerScore);
  const [liveOpponentScore, setLiveOpponentScore] = useState<number>(matchState.opponentScore);
  const [livePlayerCombo, setLivePlayerCombo] = useState<number>(matchState.comboStreak);
  const [liveOpponentCombo, setLiveOpponentCombo] = useState<number>(matchState.opponentCombo);

  const [opponentAnsweredState, setOpponentAnsweredState] = useState<{
    answered: boolean;
    isCorrect: boolean;
    points: number;
  }>({ answered: false, isCorrect: false, points: 0 });

  // Network connection state & chess.com-style mid-match disconnection protection
  const network = useNetworkStatus();
  const [isDisconnected, setIsDisconnected] = useState<boolean>(!network.isOnline);
  const [reconnectSecondsLeft, setReconnectSecondsLeft] = useState<number>(30);
  const [isReconnectingCheck, setIsReconnectingCheck] = useState<boolean>(false);
  const [showReconnectedToast, setShowReconnectedToast] = useState<boolean>(false);
  const [isForfeitedDueToDisconnect, setIsForfeitedDueToDisconnect] = useState<boolean>(false);
  const reconnectIntervalRef = useRef<NodeJS.Timeout | null>(null);

  // Powerups local state for current question
  const [eliminatedOptions, setEliminatedOptions] = useState<number[]>([]);
  const [isTimeFrozen, setIsTimeFrozen] = useState<boolean>(false);
  const [showHindiHint, setShowHindiHint] = useState<boolean>(false);
  const [showEmotePicker, setShowEmotePicker] = useState<boolean>(false);
  const [showLeaveConfirm, setShowLeaveConfirm] = useState<boolean>(false);

  // Floating emotes
  const [floatingEmotes, setFloatingEmotes] = useState<
    { id: string; sender: 'player' | 'opponent'; emoji: string; text?: string }[]
  >([]);

  const questionStartTimeRef = useRef<number>(Date.now());
  const timerRef = useRef<NodeJS.Timeout | null>(null);
  const opponentTimerRef = useRef<NodeJS.Timeout | null>(null);
  const advanceTimerRef = useRef<NodeJS.Timeout | null>(null);
  const opponentAnswerResultRef = useRef<{ selectedIndex: number; timeTakenMs: number; isCorrect: boolean } | null>(null);
  const botSessionRef = useRef<BotMatchSession | null>(null);
  const processedEmoteTimestampsRef = useRef<Set<number>>(new Set());
  const hasCompletedRef = useRef<boolean>(false);
  const isRoundAdvancingRef = useRef<boolean>(false);
  const hasAnsweredCurrentQRef = useRef<boolean>(false);
  const isSubmittingOptionRef = useRef<boolean>(false);
  const playerAnswerRecordRef = useRef<PlayerAnswerRecord | null>(null);
  const opponentAnswerRecordRef = useRef<PlayerAnswerRecord | null>(null);
  const currentLiveScoresRef = useRef<{
    playerScore: number;
    opponentScore: number;
    combo: number;
    opponentCombo: number;
  }>({
    playerScore: matchState.playerScore,
    opponentScore: matchState.opponentScore,
    combo: matchState.comboStreak,
    opponentCombo: matchState.opponentCombo,
  });

  // Synchronize live score state when current question index changes (new round)
  useEffect(() => {
    currentLiveScoresRef.current = {
      playerScore: matchState.playerScore,
      opponentScore: matchState.opponentScore,
      combo: matchState.comboStreak,
      opponentCombo: matchState.opponentCombo,
    };
    setLivePlayerScore(matchState.playerScore);
    setLiveOpponentScore(matchState.opponentScore);
    setLivePlayerCombo(matchState.comboStreak);
    setLiveOpponentCombo(matchState.opponentCombo);
  }, [currentQIndex]);

  // Performance timing log for S3 (host) and S6 (guest): first question rendered
  const hasLoggedQ1RenderRef = useRef<boolean>(false);
  useEffect(() => {
    if (!hasLoggedQ1RenderRef.current && currentQIndex === 0 && currentQuestion.id !== 'placeholder') {
      const isFriendLobbyMatch = Boolean(matchState.realRoomId && matchState.realRoomId.startsWith('duel_friend_'));
      if (isFriendLobbyMatch) {
        hasLoggedQ1RenderRef.current = true;
        const storedRole = safeGetSessionStorage('vclash_friend_lobby_role');
        const isHostPlayer = storedRole === 'guest' ? false : (storedRole === 'host' ? true : (liveRoom ? liveRoom.player1.id === myPlayerId : true));
        if (isHostPlayer) {
          console.log(`[FriendLobbyTiming] S3: host first question rendered at ${Date.now()} (Q: ${currentQuestion.wordOrPhrase || currentQuestion.question})`);
        } else {
          console.log(`[FriendLobbyTiming] G6: first Guest question rendered at ${Date.now()} (Q: ${currentQuestion.wordOrPhrase || currentQuestion.question})`);
        }
      }
    }
  }, [currentQIndex, currentQuestion, matchState.realRoomId, liveRoom, myPlayerId]);

  const currentQIndexRef = useRef<number>(currentQIndex);
  const isWaitingForOpponentRef = useRef<boolean>(isWaitingForOpponent);
  const opponentAnsweredRef = useRef<boolean>(opponentAnsweredState.answered);
  const totalQCountRef = useRef<number>(matchState.questions.length);
  const onCompleteMatchRef = useRef(onCompleteMatch);
  currentQIndexRef.current = currentQIndex;
  isWaitingForOpponentRef.current = isWaitingForOpponent;
  opponentAnsweredRef.current = opponentAnsweredState.answered;
  totalQCountRef.current = matchState.questions.length;
  onCompleteMatchRef.current = onCompleteMatch;

  // 1. REAL-PLAYER REAL-TIME SUBSCRIPTION (subscribe once per room session)
  useEffect(() => {
    if (!isRealMatch || !roomId) return;

    const unsubscribe = subscribeToLiveRoom(roomId, (roomData) => {
      setLiveRoom(roomData);

      // Check if opponent forfeited or left
      if (roomData.forfeitedBy && roomData.forfeitedBy === oppPlayerId) {
        setOpponentLeft(true);
      }

      // Extract authoritative scores
      if (roomData.scores) {
        const authPlayerScore = roomData.scores[myPlayerId] ?? currentLiveScoresRef.current.playerScore;
        const authOpponentScore = roomData.scores[oppPlayerId] ?? currentLiveScoresRef.current.opponentScore;
        currentLiveScoresRef.current.playerScore = authPlayerScore;
        currentLiveScoresRef.current.opponentScore = authOpponentScore;
        setLivePlayerScore(authPlayerScore);
        setLiveOpponentScore(authOpponentScore);
      }

      if (roomData.combos) {
        const authPlayerCombo = roomData.combos[myPlayerId] ?? currentLiveScoresRef.current.combo;
        const authOpponentCombo = roomData.combos[oppPlayerId] ?? currentLiveScoresRef.current.opponentCombo;
        currentLiveScoresRef.current.combo = authPlayerCombo;
        currentLiveScoresRef.current.opponentCombo = authOpponentCombo;
        setLivePlayerCombo(authPlayerCombo);
        setLiveOpponentCombo(authOpponentCombo);
      }

      const activeQIndex = currentQIndexRef.current;

      // Check opponent answer for current question
      if (roomData.answers && roomData.answers[oppPlayerId]) {
        const oppAnswers = roomData.answers[oppPlayerId];
        const currentQAnswer = oppAnswers[activeQIndex];
        if (currentQAnswer && !opponentAnsweredRef.current) {
          opponentAnsweredRef.current = true;
          setOpponentAnsweredState({
            answered: true,
            isCorrect: currentQAnswer.isCorrect,
            points: currentQAnswer.scoreGained,
          });
        }
      }

      // Sync active emotes from opponent
      if (roomData.activeEmotes && roomData.activeEmotes.length > 0) {
        roomData.activeEmotes.forEach(emote => {
          if (emote.senderId === oppPlayerId && !processedEmoteTimestampsRef.current.has(emote.timestamp)) {
            processedEmoteTimestampsRef.current.add(emote.timestamp);
            triggerFloatingEmote('opponent', emote.emoji, emote.text);
          }
        });
      }

      // Check for match completion: ONLY when both players have finished or room is finalized
      const totalQCount = totalQCountRef.current;
      const isOnLastQuestion = activeQIndex + 1 >= totalQCount || activeQIndex >= totalQCount;
      if ((isOnLastQuestion || isWaitingForOpponentRef.current) && !hasCompletedRef.current) {
        if (roomData.finalResult && roomData.finalResult.finalised) {
          hasCompletedRef.current = true;
          onCompleteMatchRef.current(roomData.finalResult, {
            playerScore: currentLiveScoresRef.current.playerScore,
            opponentScore: currentLiveScoresRef.current.opponentScore,
            combo: currentLiveScoresRef.current.combo,
            opponentCombo: currentLiveScoresRef.current.opponentCombo,
          });
        } else {
          const myAns = roomData.answers?.[myPlayerId] || [];
          const oppAns = roomData.answers?.[oppPlayerId] || [];
          const bothFinished = 
            (roomData.completedPlayers && roomData.completedPlayers.includes(myPlayerId) && roomData.completedPlayers.includes(oppPlayerId)) ||
            (myAns.length >= totalQCount && oppAns.length >= totalQCount);

          if (bothFinished) {
            const pScore = currentLiveScoresRef.current.playerScore;
            const oScore = currentLiveScoresRef.current.opponentScore;
            const winnerId = pScore > oScore ? myPlayerId : (oScore > pScore ? oppPlayerId : 'draw');
            const loserId = winnerId === myPlayerId ? oppPlayerId : (winnerId === oppPlayerId ? myPlayerId : '');
            const calculatedFinalResult: LiveRoomFinalResult = {
              winnerId,
              loserId,
              player1FinalScore: pScore,
              player2FinalScore: oScore,
              player1LPChange: winnerId === myPlayerId ? 30 : (winnerId === 'draw' ? 5 : -15),
              player2LPChange: winnerId === oppPlayerId ? 30 : (winnerId === 'draw' ? 5 : -15),
              finalised: true,
            };
            hasCompletedRef.current = true;
            forceFinalizeLiveRoom(roomId, myPlayerId, pScore, oScore, calculatedFinalResult).catch(() => {});
            onCompleteMatchRef.current(calculatedFinalResult, {
              playerScore: pScore,
              opponentScore: oScore,
              combo: currentLiveScoresRef.current.combo,
              opponentCombo: currentLiveScoresRef.current.opponentCombo,
            });
          }
        }
      }
    });

    return () => {
      unsubscribe();
    };
  }, [isRealMatch, roomId, myPlayerId, oppPlayerId]);

  // Listen to network changes for mid-match disconnection handling (Chess.com style)
  useEffect(() => {
    if (!network.isOnline) {
      setIsDisconnected(true);
      setReconnectSecondsLeft(30);
      soundManager.playWrong();
    } else {
      if (isDisconnected && !isForfeitedDueToDisconnect) {
        setIsDisconnected(false);
        setShowReconnectedToast(true);
        soundManager.playCorrect();
        const toastTimer = setTimeout(() => {
          setShowReconnectedToast(false);
        }, 3000);
        return () => clearTimeout(toastTimer);
      }
    }
  }, [network.isOnline, isDisconnected, isForfeitedDueToDisconnect]);

  // Handle mid-match disconnection 30-second countdown grace timer
  useEffect(() => {
    if (isDisconnected && !isForfeitedDueToDisconnect && !hasCompletedRef.current) {
      if (reconnectIntervalRef.current) clearInterval(reconnectIntervalRef.current);
      reconnectIntervalRef.current = setInterval(() => {
        setReconnectSecondsLeft(prev => {
          if (prev <= 1) {
            clearInterval(reconnectIntervalRef.current!);
            handleDisconnectTimeout();
            return 0;
          }
          if (prev <= 5) {
            soundManager.playTick();
          }
          return prev - 1;
        });
      }, 1000);
    } else {
      if (reconnectIntervalRef.current) clearInterval(reconnectIntervalRef.current);
    }

    return () => {
      if (reconnectIntervalRef.current) clearInterval(reconnectIntervalRef.current);
    };
  }, [isDisconnected, isForfeitedDueToDisconnect]);

  // Opponent left notice timer: show for 5 seconds, then smoothly fade out
  useEffect(() => {
    if (opponentLeft && isRealMatch) {
      setShowOpponentLeftNotice(true);
      setIsOpponentLeftNoticeFading(false);

      // Start fade out at 4.2s so it transitions smoothly before disappearing at 5.0s
      const fadeTimer = setTimeout(() => {
        setIsOpponentLeftNoticeFading(true);
      }, 4200);

      const hideTimer = setTimeout(() => {
        setShowOpponentLeftNotice(false);
      }, 5000);

      return () => {
        clearTimeout(fadeTimer);
        clearTimeout(hideTimer);
      };
    }
  }, [opponentLeft, isRealMatch]);

  const handleDisconnectTimeout = () => {
    setIsForfeitedDueToDisconnect(true);
    hasCompletedRef.current = true;
    soundManager.playWrong();

    const pScore = currentLiveScoresRef.current.playerScore;
    const oScore = currentLiveScoresRef.current.opponentScore;

    try {
      recordBattleAbandoned({
        matchId: matchState.matchId,
        mode: (matchState.mode as any) || '1v1_ranked',
        isGuest: !player.id || player.id.startsWith('guest_') || player.id === 'user-live-1',
        isRealPlayer: Boolean(isRealMatch),
        roundCount: matchState.questions.length,
        currentQuestionIndex: currentQIndex,
        questionsAnswered: currentQIndex,
        reason: 'disconnect',
        userId: player.id,
      });
    } catch {}

    if (isRealMatch && roomId) {
      forfeitLiveRoom(roomId, myPlayerId, oppPlayerId).catch(() => {});
      const finalResult: LiveRoomFinalResult = {
        winnerId: oppPlayerId,
        loserId: myPlayerId,
        player1FinalScore: pScore,
        player2FinalScore: oScore,
        player1LPChange: -15,
        player2LPChange: 30,
        finalised: true,
      };
      forceFinalizeLiveRoom(roomId, myPlayerId, pScore, oScore, finalResult).catch(() => {});
    }
  };

  const handleManualReconnectCheck = async () => {
    setIsReconnectingCheck(true);
    const result = await network.checkConnection();
    setIsReconnectingCheck(false);

    if (result.isOnline) {
      setIsDisconnected(false);
      setShowReconnectedToast(true);
      soundManager.playCorrect();
      setTimeout(() => setShowReconnectedToast(false), 3000);
    } else {
      soundManager.playWrong();
    }
  };

  const advanceToNextRound = () => {
    if (isRoundAdvancingRef.current) return;
    isRoundAdvancingRef.current = true;

    if (timerRef.current) clearInterval(timerRef.current);
    if (opponentTimerRef.current) clearTimeout(opponentTimerRef.current);

    const isLastQuestion = currentQIndex + 1 >= matchState.questions.length;
    const finalScoresSnapshot = {
      playerScore: currentLiveScoresRef.current.playerScore,
      opponentScore: currentLiveScoresRef.current.opponentScore,
      combo: currentLiveScoresRef.current.combo,
      opponentCombo: currentLiveScoresRef.current.opponentCombo,
    };

    if (isRealMatch && roomId) {
      const pRecord = playerAnswerRecordRef.current || {
        questionId: currentQuestion.id,
        selectedIndex: -1,
        timeTakenMs: ROUND_TIME_SEC * 1000,
        isCorrect: false,
        scoreGained: -40,
      };
      const tempOppRecord: PlayerAnswerRecord = {
        questionId: currentQuestion.id,
        selectedIndex: -1,
        timeTakenMs: 0,
        isCorrect: false,
        scoreGained: 0,
      };
      onAnswerQuestion(pRecord, tempOppRecord, finalScoresSnapshot);

      if (isLastQuestion) {
        if (liveRoom?.finalResult && liveRoom.finalResult.finalised && !hasCompletedRef.current) {
          hasCompletedRef.current = true;
          onCompleteMatch(liveRoom.finalResult, finalScoresSnapshot);
        } else if (opponentLeft || liveRoom?.forfeitedBy) {
          // Opponent forfeited or left! The remaining active player is the definite winner
          const pScore = currentLiveScoresRef.current.playerScore;
          const oScore = currentLiveScoresRef.current.opponentScore;
          const forfeiter = liveRoom?.forfeitedBy || (opponentLeft ? oppPlayerId : myPlayerId);
          const winnerId = forfeiter === oppPlayerId ? myPlayerId : oppPlayerId;
          const loserId = forfeiter;
          const finalResult: LiveRoomFinalResult = {
            winnerId,
            loserId,
            player1FinalScore: pScore,
            player2FinalScore: oScore,
            player1LPChange: winnerId === myPlayerId ? 30 : -15,
            player2LPChange: winnerId === oppPlayerId ? 30 : -15,
            finalised: true,
          };
          hasCompletedRef.current = true;
          forceFinalizeLiveRoom(roomId, myPlayerId, pScore, oScore, finalResult).catch(() => {});
          onCompleteMatch(finalResult, finalScoresSnapshot);
        } else {
          // Check if opponent already answered all questions
          const oppAnswers = liveRoom?.answers?.[oppPlayerId] || [];
          if (oppAnswers.length >= matchState.questions.length) {
            const pScore = currentLiveScoresRef.current.playerScore;
            const oScore = currentLiveScoresRef.current.opponentScore;
            const winnerId = pScore > oScore ? myPlayerId : (oScore > pScore ? oppPlayerId : 'draw');
            const loserId = winnerId === myPlayerId ? oppPlayerId : (winnerId === oppPlayerId ? myPlayerId : '');
            const finalResult: LiveRoomFinalResult = {
              winnerId,
              loserId,
              player1FinalScore: pScore,
              player2FinalScore: oScore,
              player1LPChange: winnerId === myPlayerId ? 30 : (winnerId === 'draw' ? 5 : -15),
              player2LPChange: winnerId === oppPlayerId ? 30 : (winnerId === 'draw' ? 5 : -15),
              finalised: true,
            };
            hasCompletedRef.current = true;
            forceFinalizeLiveRoom(roomId, myPlayerId, pScore, oScore, finalResult).catch(() => {});
            onCompleteMatch(finalResult, finalScoresSnapshot);
          } else {
            setIsWaitingForOpponent(true);
          }
        }
      }
    } else {
      // Bot Match
      const pRecord = playerAnswerRecordRef.current || {
        questionId: currentQuestion.id,
        selectedIndex: -1,
        timeTakenMs: ROUND_TIME_SEC * 1000,
        isCorrect: false,
        scoreGained: -40,
      };
      const oRecord = opponentAnswerRecordRef.current || {
        questionId: currentQuestion.id,
        selectedIndex: opponentAnswerResultRef.current?.selectedIndex ?? currentQuestion.correctIndex,
        timeTakenMs: opponentAnswerResultRef.current?.timeTakenMs ?? 3000,
        isCorrect: opponentAnswerResultRef.current?.isCorrect ?? true,
        scoreGained: opponentAnsweredState.points,
      };

      onAnswerQuestion(pRecord, oRecord, finalScoresSnapshot);

      if (isLastQuestion) {
        onCompleteMatch(undefined, finalScoresSnapshot);
      }
    }
  };

  const scheduleAdvance = (delayMs: number = 1200) => {
    if (advanceTimerRef.current) clearTimeout(advanceTimerRef.current);
    advanceTimerRef.current = setTimeout(() => {
      advanceToNextRound();
    }, delayMs);
  };

  // Bot execute answer logic
  const executeBotAnswer = (oppResult: { selectedIndex: number; timeTakenMs: number; isCorrect: boolean }) => {
    if (opponentAnswerRecordRef.current !== null || isRoundAdvancingRef.current) return;

    const nextOppCombo = oppResult.isCorrect ? currentLiveScoresRef.current.opponentCombo + 1 : 0;
    const oppScoreGained = calculateScore(
      oppResult.isCorrect,
      ROUND_TIME_SEC - oppResult.timeTakenMs / 1000,
      ROUND_TIME_SEC,
      nextOppCombo
    );
    const newOppScore = Math.max(0, currentLiveScoresRef.current.opponentScore + oppScoreGained);

    currentLiveScoresRef.current.opponentScore = newOppScore;
    currentLiveScoresRef.current.opponentCombo = nextOppCombo;

    setLiveOpponentScore(newOppScore);
    setLiveOpponentCombo(nextOppCombo);
    setOpponentAnsweredState({
      answered: true,
      isCorrect: oppResult.isCorrect,
      points: oppScoreGained,
    });

    opponentAnswerRecordRef.current = {
      questionId: currentQuestion.id,
      selectedIndex: oppResult.selectedIndex,
      timeTakenMs: oppResult.timeTakenMs,
      isCorrect: oppResult.isCorrect,
      scoreGained: oppScoreGained,
    };

    // Update session streak tracking
    if (botSessionRef.current) {
      if (oppResult.isCorrect) {
        botSessionRef.current.recentBotStreak += 1;
        botSessionRef.current.lastMissedCount = 0;
      } else {
        botSessionRef.current.recentBotStreak = 0;
        botSessionRef.current.lastMissedCount += 1;
      }
    }

    // If player has also already answered, schedule round advance
    if (playerAnswerRecordRef.current !== null) {
      scheduleAdvance(1200);
    }
  };

  // Reset for each new question
  useEffect(() => {
    setTimeRemaining(ROUND_TIME_SEC);
    setSelectedOption(null);
    setIsAnswered(false);
    setEliminatedOptions([]);
    setIsTimeFrozen(false);
    setShowHindiHint(false);
    setOpponentAnsweredState({ answered: false, isCorrect: false, points: 0 });
    
    playerAnswerRecordRef.current = null;
    opponentAnswerRecordRef.current = null;
    isRoundAdvancingRef.current = false;
    hasAnsweredCurrentQRef.current = false;
    isSubmittingOptionRef.current = false;
    questionStartTimeRef.current = Date.now();

    if (advanceTimerRef.current) clearTimeout(advanceTimerRef.current);

    // Prepare opponent simulated answer ONLY IF IT'S A BOT MATCH
    if (!isRealMatch && currentQuestion) {
      if (!botSessionRef.current) {
        botSessionRef.current = createBotMatchSession(
          matchState.opponent,
          player.rankPoints,
          {
            accuracyRate: player.accuracyRate,
            matchesPlayed: player.matchesPlayed,
            pyqScore: player.pyqScore,
          }
        );
      }

      // Pre-compute and lock round decision at round start
      const oppResult = simulateOpponentAnswer(
        currentQuestion,
        botSessionRef.current,
        ROUND_TIME_SEC,
        {
          recentBotStreak: botSessionRef.current.recentBotStreak,
          lastMissedCount: botSessionRef.current.lastMissedCount,
        }
      );
      opponentAnswerResultRef.current = oppResult;

      // Schedule opponent answer event
      opponentTimerRef.current = setTimeout(() => {
        executeBotAnswer(oppResult);
      }, oppResult.timeTakenMs);
    }

    return () => {
      if (opponentTimerRef.current) clearTimeout(opponentTimerRef.current);
      if (advanceTimerRef.current) clearTimeout(advanceTimerRef.current);
    };
  }, [currentQIndex, currentQuestion, isRealMatch]);

  // Main countdown timer (pauses automatically if disconnected)
  useEffect(() => {
    if (isAnswered || isWaitingForOpponent || isDisconnected || isForfeitedDueToDisconnect) return;

    timerRef.current = setInterval(() => {
      setTimeRemaining(prev => {
        if (isTimeFrozen) return prev; // Time is frozen by powerup
        if (prev <= 1) {
          clearInterval(timerRef.current!);
          handleTimeExpired();
          return 0;
        }
        if (prev <= 4) {
          soundManager.playTick();
        }
        return prev - 1;
      });
    }, 1000);

    return () => {
      if (timerRef.current) clearInterval(timerRef.current);
    };
  }, [isAnswered, isTimeFrozen, currentQIndex, isWaitingForOpponent, isDisconnected, isForfeitedDueToDisconnect]);

  // Fallback safety timeout if waiting for opponent on last question
  useEffect(() => {
    if (!isWaitingForOpponent || !isRealMatch || !roomId) return;

    // If opponent already left or forfeited, immediately finalize as victory for remaining active player
    if (opponentLeft || liveRoom?.forfeitedBy) {
      if (!hasCompletedRef.current) {
        const pScore = currentLiveScoresRef.current.playerScore;
        const oScore = currentLiveScoresRef.current.opponentScore;
        const forfeiter = liveRoom?.forfeitedBy || (opponentLeft ? oppPlayerId : myPlayerId);
        const winnerId = forfeiter === oppPlayerId ? myPlayerId : oppPlayerId;
        const loserId = forfeiter;
        const finalResult: LiveRoomFinalResult = {
          winnerId,
          loserId,
          player1FinalScore: pScore,
          player2FinalScore: oScore,
          player1LPChange: winnerId === myPlayerId ? 30 : -15,
          player2LPChange: winnerId === oppPlayerId ? 30 : -15,
          finalised: true,
        };
        hasCompletedRef.current = true;
        forceFinalizeLiveRoom(roomId, myPlayerId, pScore, oScore, finalResult).catch(() => {});
        onCompleteMatch(finalResult, {
          playerScore: pScore,
          opponentScore: oScore,
          combo: currentLiveScoresRef.current.combo,
          opponentCombo: currentLiveScoresRef.current.opponentCombo,
        });
      }
      return;
    }

    const safetyTimer = setTimeout(() => {
      if (!hasCompletedRef.current) {
        const pScore = currentLiveScoresRef.current.playerScore;
        const oScore = currentLiveScoresRef.current.opponentScore;
        forceFinalizeLiveRoom(roomId, myPlayerId, pScore, oScore).then(finalizedRoom => {
          if (finalizedRoom?.finalResult && !hasCompletedRef.current) {
            hasCompletedRef.current = true;
            onCompleteMatch(finalizedRoom.finalResult, {
              playerScore: pScore,
              opponentScore: oScore,
              combo: currentLiveScoresRef.current.combo,
              opponentCombo: currentLiveScoresRef.current.opponentCombo,
            });
          }
        });
      }
    }, 60000); // 60s generous safety window for friend to finish remaining questions

    return () => clearTimeout(safetyTimer);
  }, [isWaitingForOpponent, isRealMatch, roomId, opponentLeft, liveRoom, myPlayerId, oppPlayerId, onCompleteMatch]);

  const handleTimeExpired = () => {
    if (hasAnsweredCurrentQRef.current || isSubmittingOptionRef.current || isAnswered || isRoundAdvancingRef.current) return;
    handleSelectOption(-1); // Timed out (unanswered)
  };

  const handleSelectOption = async (index: number) => {
    if (
      hasAnsweredCurrentQRef.current ||
      isSubmittingOptionRef.current ||
      isAnswered || 
      isWaitingForOpponent || 
      isRoundAdvancingRef.current || 
      isDisconnected || 
      isForfeitedDueToDisconnect
    ) return;

    // Synchronous immediate lock against rapid-clicks/double-firing
    hasAnsweredCurrentQRef.current = true;
    isSubmittingOptionRef.current = true;
    setIsAnswered(true);
    setSelectedOption(index);

    const timeTakenMs = Date.now() - questionStartTimeRef.current;
    const isCorrect = index === currentQuestion.correctIndex;

    if (isCorrect) {
      soundManager.playCorrect();
    } else {
      soundManager.playWrong();
    }

    const nextPlayerCombo = isCorrect ? currentLiveScoresRef.current.combo + 1 : 0;
    const playerScoreGained = index === -1 
      ? -40 
      : calculateScore(isCorrect, timeRemaining, ROUND_TIME_SEC, nextPlayerCombo);
    const newPlayerScore = Math.max(0, currentLiveScoresRef.current.playerScore + playerScoreGained);

    currentLiveScoresRef.current.playerScore = newPlayerScore;
    currentLiveScoresRef.current.combo = nextPlayerCombo;

    setLivePlayerScore(newPlayerScore);
    setLivePlayerCombo(nextPlayerCombo);

    const isLastQuestion = currentQIndex + 1 >= matchState.questions.length;

    const playerRecord: PlayerAnswerRecord = {
      questionId: currentQuestion.id,
      selectedIndex: index,
      timeTakenMs,
      isCorrect,
      scoreGained: playerScoreGained,
    };
    playerAnswerRecordRef.current = playerRecord;

    if (isRealMatch && roomId) {
      // SUBMIT ANSWER ATOMICALLY TO FIRESTORE LIVE ROOM
      submitPlayerAnswerToLiveRoom(roomId, myPlayerId, playerRecord, newPlayerScore, nextPlayerCombo, isLastQuestion).then(updatedRoom => {
        if (isLastQuestion && updatedRoom?.finalResult && updatedRoom.finalResult.finalised && !hasCompletedRef.current) {
          hasCompletedRef.current = true;
          setTimeout(() => {
            onCompleteMatch(updatedRoom.finalResult, {
              playerScore: currentLiveScoresRef.current.playerScore,
              opponentScore: currentLiveScoresRef.current.opponentScore,
              combo: currentLiveScoresRef.current.combo,
              opponentCombo: currentLiveScoresRef.current.opponentCombo,
            });
          }, 1200);
        }
      });

      scheduleAdvance(1500);
    } else {
      // BOT MATCH FLOW
      const oppResult = opponentAnswerResultRef.current || {
        selectedIndex: currentQuestion.correctIndex,
        timeTakenMs: 3000,
        isCorrect: true,
      };

      if (opponentAnswerRecordRef.current !== null) {
        // Bot has ALREADY answered! Both have now finished this question
        scheduleAdvance(1200);
      } else {
        // Bot is still thinking:
        // If bot scheduled time is more than 2.2s away, accelerate it slightly so the user watches bot answer naturally
        const elapsedTimeMs = Date.now() - questionStartTimeRef.current;
        const remainingDelay = oppResult.timeTakenMs - elapsedTimeMs;

        if (opponentTimerRef.current) clearTimeout(opponentTimerRef.current);

        const naturalFollowupDelay = remainingDelay > 2200
          ? Math.round(700 + Math.random() * 1100) // 0.7s - 1.8s
          : Math.max(400, remainingDelay);

        opponentTimerRef.current = setTimeout(() => {
          executeBotAnswer(oppResult);
        }, naturalFollowupDelay);
      }
    }
  };

  // Powerup: 50-50
  const handleUseFiftyFifty = () => {
    if (matchState.powerups.fiftyFiftyUsed || eliminatedOptions.length > 0 || isAnswered) return;
    soundManager.playPowerup();
    matchState.powerups.fiftyFiftyUsed = true;

    // Pick 2 wrong option indices
    const wrongIndices = [0, 1, 2, 3].filter(idx => idx !== currentQuestion.correctIndex);
    const toEliminate = wrongIndices.sort(() => 0.5 - Math.random()).slice(0, 2);
    setEliminatedOptions(toEliminate);
  };

  // Powerup: Freeze Time (+5s)
  const handleUseFreezeTime = () => {
    if (matchState.powerups.freezeTimeUsed || isTimeFrozen || isAnswered) return;
    soundManager.playPowerup();
    matchState.powerups.freezeTimeUsed = true;
    setIsTimeFrozen(true);
    setTimeRemaining(prev => Math.min(ROUND_TIME_SEC, prev + 5));

    setTimeout(() => {
      setIsTimeFrozen(false);
    }, 4000);
  };

  // Powerup: Hindi Meaning / Mnemonic Hint
  const handleUseHint = () => {
    if (matchState.powerups.hintUsed || showHindiHint || isAnswered) return;
    soundManager.playPowerup();
    matchState.powerups.hintUsed = true;
    setShowHindiHint(true);
  };

  const triggerFloatingEmote = (sender: 'player' | 'opponent', emoji: string, text?: string) => {
    const id = `emote-${Date.now()}-${Math.random()}`;
    setFloatingEmotes(prev => [...prev, { id, sender, emoji, text }]);
    setTimeout(() => {
      setFloatingEmotes(prev => prev.filter(e => e.id !== id));
    }, 2400);
  };

  const handleSendEmote = (emoji: string) => {
    soundManager.playTap();
    triggerFloatingEmote('player', emoji);
    if (isRealMatch && roomId) {
      sendLiveRoomEmote(roomId, myPlayerId, emoji);
    }
    onSendEmote(emoji);
    setShowEmotePicker(false);
  };

  // Keyboard hotkeys for fast desktop gameplay (1, 2, 3, 4 or A, B, C, D)
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      // Never intercept keystrokes when typing into any input, textarea, or contenteditable field
      const target = e.target as HTMLElement | null;
      if (
        target instanceof HTMLInputElement ||
        target instanceof HTMLTextAreaElement ||
        target?.isContentEditable ||
        target?.tagName === 'INPUT' ||
        target?.tagName === 'TEXTAREA'
      ) {
        return;
      }

      if (isAnswered || !currentQuestion || isWaitingForOpponent || isDisconnected || isForfeitedDueToDisconnect) return;
      if (e.key === '1' || e.key === 'a' || e.key === 'A') {
        handleSelectOption(0);
      } else if (e.key === '2' || e.key === 'b' || e.key === 'B') {
        handleSelectOption(1);
      } else if (e.key === '3' || e.key === 'c' || e.key === 'C') {
        handleSelectOption(2);
      } else if (e.key === '4' || e.key === 'd' || e.key === 'D') {
        handleSelectOption(3);
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isAnswered, currentQuestion, isWaitingForOpponent, isDisconnected, isForfeitedDueToDisconnect]);

  // Safety completion for bot matches if currentQIndex is out of bounds
  useEffect(() => {
    if (isOutOfBounds && !isRealMatch && !hasCompletedRef.current) {
      hasCompletedRef.current = true;
      onCompleteMatch(undefined, {
        playerScore: currentLiveScoresRef.current.playerScore,
        opponentScore: currentLiveScoresRef.current.opponentScore,
        combo: currentLiveScoresRef.current.combo,
        opponentCombo: currentLiveScoresRef.current.opponentCombo,
      });
    }
  }, [isOutOfBounds, isRealMatch, onCompleteMatch]);

  // For real matches: if out of bounds (player finished all questions) but match not finalized yet, ensure waiting state
  useEffect(() => {
    if (isOutOfBounds && isRealMatch && !isWaitingForOpponent && !hasCompletedRef.current && !liveRoom?.finalResult?.finalised) {
      setIsWaitingForOpponent(true);
    }
  }, [isOutOfBounds, isRealMatch, isWaitingForOpponent, liveRoom]);

  // Timer ring percentage
  const timerFraction = timeRemaining / ROUND_TIME_SEC;
  const isTimerCritical = timeRemaining <= 3;

  if (isOutOfBounds && !isWaitingForOpponent) {
    return (
      <div className={`flex-1 min-h-0 h-full flex flex-col items-center justify-center p-6 text-center ${isDark ? 'bg-[#0A0B0E] text-[#D1D5DB]' : 'text-[#374151] bg-[#FAF8F5]'}`}>
        <div className={`w-10 h-10 border-4 ${isDark ? 'border-[#FB923C]' : 'border-[#B45309]'} border-t-transparent rounded-full animate-spin mb-3`} />
        <p className={`text-sm font-bold ${isDark ? 'text-white' : 'text-[#111318]'}`}>Syncing final round...</p>
        <p className={`text-xs mt-1 ${isDark ? 'text-[#9CA3AF]' : 'text-[#374151]'}`}>Waiting for opponent to complete remaining questions...</p>
      </div>
    );
  }

  const oppQuestionsAnswered = liveRoom?.answers?.[oppPlayerId]?.length || 0;
  const totalQuestionsInDuel = matchState.questions.length;

  return (
    <div className={`flex-1 h-full min-h-0 flex flex-col justify-between p-3 sm:p-5 lg:p-6 space-y-2 sm:space-y-3 pb-0 sm:pb-0 relative max-w-4xl mx-auto w-full overflow-hidden ${isDark ? 'bg-[#0A0B0E]' : 'bg-[#FAF8F5]'}`}>
      {/* Floating Reaction Emotes */}
      <div className="absolute inset-0 pointer-events-none z-40 overflow-hidden">
        {floatingEmotes.map(emote => (
          <div
            key={emote.id}
            className={`absolute animate-bounce transition-all ${
              isDark
                ? emote.sender === 'player'
                  ? 'left-6 bottom-28 bg-[#181B22] border-2 border-[#8A4423] text-[#FB923C] shadow-2xl'
                  : 'right-6 bottom-28 bg-[#3A190A] border-2 border-[#FB923C] text-white shadow-2xl'
                : emote.sender === 'player'
                  ? 'left-6 bottom-28 bg-white border-2 border-[#C2410C] text-[#C2410C] shadow-lg'
                  : 'right-6 bottom-28 bg-white border-2 border-[#B45309] text-[#B45309] shadow-lg'
            } px-3 py-1.5 rounded-2xl flex items-center gap-1.5 text-xs font-bold`}
          >
            <span className="text-2xl">{emote.emoji}</span>
            {emote.text && <span>{emote.text}</span>}
          </div>
        ))}
      </div>

      {/* Waiting for Opponent Finalize Overlay */}
      {isWaitingForOpponent && (
        <div className={`fixed inset-0 z-50 flex items-center justify-center p-4 ${isDark ? 'bg-[#0A0B0E]/92 backdrop-blur-md' : 'bg-[#111318]/45 backdrop-blur-sm'}`}>
          <div className={`rounded-xl p-6 sm:p-8 max-w-md w-full text-center space-y-5 relative overflow-hidden ${isDark ? 'bg-[#111318] border border-[#272B36] shadow-2xl' : 'bg-white border border-[#E5E0D8] shadow-xl rounded-3xl'}`}>
            <div className={`w-16 h-16 rounded-xl flex items-center justify-center mx-auto ${isDark ? 'bg-[#3A190A] border border-[#8A4423] text-[#FB923C]' : 'bg-[#FEF3C7] border border-[#B45309]/40 text-[#B45309] rounded-2xl'}`}>
              <Loader2 className="w-8 h-8 animate-spin" />
            </div>
            <div className="space-y-1.5">
              <div className={`inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-semibold uppercase tracking-wider ${isDark ? 'bg-[#0D2C28] border border-[#14B8A6] text-[#2DD4BF]' : 'bg-[#F0FDFA] border border-[#0F766E]/30 text-[#0F766E]'}`}>
                <span>✓ You Completed All Questions</span>
              </div>
              <h3 className={`font-['Domine',serif] text-xl font-bold ${isDark ? 'text-white' : 'text-[#111318]'}`}>
                Waiting for {matchState.opponent.name}
              </h3>
              <p className={`text-xs max-w-xs mx-auto ${isDark ? 'text-[#9CA3AF]' : 'text-[#374151]'}`}>
                Your friend is solving the remaining questions. The final scoreboard will sync the instant they finish!
              </p>
            </div>

            {/* Live Synchronized Scores Card */}
            <div className={`grid grid-cols-2 gap-3 p-3 rounded-xl border ${isDark ? 'bg-[#181B22] border-[#272B36]' : 'bg-[#FAF8F5] border-[#E5E0D8] rounded-2xl'}`}>
              <div className={`text-center p-2.5 rounded-xl border ${isDark ? 'bg-[#111318] border-[#272B36]' : 'bg-white border-[#E5E0D8]'}`}>
                <div className={`text-[10px] uppercase font-semibold tracking-wider ${isDark ? 'text-[#9CA3AF]' : 'text-[#6B7280]'}`}>Your Score</div>
                <div className={`text-lg font-bold font-mono mt-0.5 tabular-nums ${isDark ? 'text-white' : 'text-[#B45309]'}`}>{livePlayerScore}</div>
                <div className={`text-[10px] font-semibold mt-0.5 ${isDark ? 'text-[#2DD4BF]' : 'text-[#0F766E]'}`}>Finished (100%)</div>
              </div>
              <div className={`text-center p-2.5 rounded-xl border ${isDark ? 'bg-[#111318] border-[#272B36]' : 'bg-white border-[#E5E0D8]'}`}>
                <div className={`text-[10px] uppercase font-semibold tracking-wider truncate ${isDark ? 'text-[#9CA3AF]' : 'text-[#6B7280]'}`}>
                  {matchState.opponent.name}
                </div>
                <div className={`text-lg font-bold font-mono mt-0.5 tabular-nums ${isDark ? 'text-[#FB923C]' : 'text-[#C2410C]'}`}>{liveOpponentScore}</div>
                <div className={`text-[10px] font-semibold mt-0.5 ${isDark ? 'text-[#D1D5DB]' : 'text-[#B45309]'}`}>
                  Question {Math.min(totalQuestionsInDuel, oppQuestionsAnswered + 1)} of {totalQuestionsInDuel}
                </div>
              </div>
            </div>

            <div className={`flex items-center justify-center gap-2 text-[11px] ${isDark ? 'text-[#9CA3AF]' : 'text-[#6B7280]'}`}>
              <span className={`w-2 h-2 rounded-full animate-pulse ${isDark ? 'bg-[#FB923C]' : 'bg-[#B45309]'}`} />
              <span>Real-time lobby sync active</span>
            </div>
          </div>
        </div>
      )}

      {/* 1. MID-MATCH DISCONNECTION OVERLAY (Chess.com Style Grace Period) */}
      {isDisconnected && !isForfeitedDueToDisconnect && (
        <div className={`fixed inset-0 z-50 flex items-center justify-center p-4 animate-in fade-in duration-200 ${isDark ? 'bg-[#0A0B0E]/92 backdrop-blur-lg' : 'bg-[#111318]/45 backdrop-blur-sm'}`}>
          <div className={`w-full max-w-sm rounded-xl p-6 relative overflow-hidden text-center space-y-4 ${isDark ? 'bg-[#111318] border border-[#DC2626] shadow-2xl' : 'bg-white border border-[#B91C1C]/30 shadow-xl rounded-3xl'}`}>
            {/* Disconnect Icon with radar pulse */}
            <div className={`relative mx-auto w-16 h-16 rounded-xl flex items-center justify-center ${isDark ? 'bg-[#331517] border border-[#DC2626] text-[#F87171]' : 'bg-[#FEF2F2] border border-[#B91C1C]/30 text-[#B91C1C] rounded-2xl'}`}>
              <WifiOff className="w-8 h-8 animate-pulse" />
              <div className={`absolute -inset-1 rounded-xl border animate-ping pointer-events-none ${isDark ? 'border-[#DC2626]/40' : 'border-[#B91C1C]/25 rounded-2xl'}`} />
            </div>

            <div className="space-y-1.5">
              <div className={`inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-[11px] font-semibold uppercase tracking-wider border ${isDark ? 'bg-[#331517] border-[#DC2626] text-[#F87171]' : 'bg-[#FEF2F2] border-[#B91C1C]/25 text-[#B91C1C]'}`}>
                <AlertTriangle className={`w-3 h-3 ${isDark ? 'text-[#F87171]' : 'text-[#B91C1C]'}`} />
                <span>Connection Lost</span>
              </div>
              <h3 className={`font-['Domine',serif] text-xl font-bold ${isDark ? 'text-white' : 'text-[#111318]'}`}>
                Reconnecting to 1v1 Battle...
              </h3>
              <p className={`text-xs leading-relaxed ${isDark ? 'text-[#D1D5DB]' : 'text-[#374151]'}`}>
                Match clock is paused. Please check your Wi-Fi or mobile data.
              </p>
            </div>

            {/* Grace period countdown badge */}
            <div className={`p-3.5 rounded-xl border space-y-2 ${isDark ? 'bg-[#181B22] border-[#272B36]' : 'bg-[#FAF8F5] border-[#E5E0D8] rounded-2xl'}`}>
              <div className="flex items-center justify-between text-xs">
                <span className={`font-medium ${isDark ? 'text-[#9CA3AF]' : 'text-[#374151]'}`}>Reconnection Grace Timer:</span>
                <span className={`font-mono font-bold text-base tabular-nums ${isDark ? 'text-[#F87171]' : 'text-[#B91C1C]'}`}>{reconnectSecondsLeft}s</span>
              </div>
              <div className={`w-full h-2 rounded-full overflow-hidden ${isDark ? 'bg-[#111318]' : 'bg-[#E5E0D8]'}`}>
                <div 
                  className={`h-full transition-all duration-1000 ${isDark ? 'bg-[#DC2626]' : 'bg-[#B91C1C]'}`}
                  style={{ width: `${(reconnectSecondsLeft / 30) * 100}%` }}
                />
              </div>
              <div className={`text-[10px] text-left ${isDark ? 'text-[#9CA3AF]' : 'text-[#6B7280]'}`}>
                If not reconnected within 30s, this match will be forfeited (-15 LP).
              </div>
            </div>

            {/* Action Buttons */}
            <div className="space-y-2 pt-1">
              <button
                onClick={handleManualReconnectCheck}
                disabled={isReconnectingCheck}
                className={`w-full py-3 px-4 rounded-xl font-semibold text-xs uppercase tracking-wider flex items-center justify-center gap-2 transition-colors cursor-pointer disabled:opacity-60 active:scale-[0.98] ${
                  isDark
                    ? 'bg-[#C2410C] hover:bg-[#9A3412] text-white'
                    : 'bg-[#C2410C] hover:bg-[#9A3412] text-white shadow-sm'
                }`}
              >
                <RefreshCw className={`w-4 h-4 ${isReconnectingCheck ? 'animate-spin' : ''}`} />
                <span>{isReconnectingCheck ? 'Testing Connection...' : 'Retry Connection Now'}</span>
              </button>

              <button
                onClick={() => {
                  handleDisconnectTimeout();
                }}
                className={`w-full py-2.5 px-4 rounded-xl border text-xs font-semibold transition-colors cursor-pointer ${
                  isDark
                    ? 'bg-[#181B22] hover:bg-[#331517] border-[#272B36] hover:border-[#DC2626] text-[#D1D5DB] hover:text-[#F87171]'
                    : 'bg-white hover:bg-[#FEF2F2] border-[#E5E0D8] hover:border-[#B91C1C]/40 text-[#374151] hover:text-[#B91C1C]'
                }`}
              >
                Surrender & Exit
              </button>
            </div>
          </div>
        </div>
      )}

      {/* 2. FORFEITED BY DISCONNECTION RESULT SCREEN */}
      {isForfeitedDueToDisconnect && (
        <div className={`fixed inset-0 z-50 flex items-center justify-center p-4 animate-in fade-in duration-200 ${isDark ? 'bg-[#0A0B0E]/95 backdrop-blur-lg' : 'bg-[#111318]/45 backdrop-blur-sm'}`}>
          <div className={`w-full max-w-sm rounded-xl p-6 text-center space-y-4 ${isDark ? 'bg-[#111318] border border-[#DC2626] shadow-2xl' : 'bg-white border border-[#E5E0D8] shadow-xl rounded-3xl'}`}>
            <div className={`w-16 h-16 rounded-xl flex items-center justify-center mx-auto text-3xl ${isDark ? 'bg-[#331517] border border-[#DC2626] text-[#F87171]' : 'bg-[#FEF2F2] border border-[#B91C1C]/25 text-[#B91C1C] rounded-2xl'}`}>
              <Swords className="w-7 h-7" />
            </div>

            <div className="space-y-1">
              <span className={`inline-block text-[11px] font-semibold uppercase tracking-wider px-3 py-1 rounded-full border ${isDark ? 'bg-[#331517] text-[#F87171] border-[#DC2626]' : 'bg-[#FEF2F2] text-[#B91C1C] border-[#B91C1C]/25'}`}>
                Match Forfeited
              </span>
              <h3 className={`font-['Domine',serif] text-xl font-bold ${isDark ? 'text-white' : 'text-[#111318]'}`}>
                Defeat by Disconnection
              </h3>
              <p className={`text-xs ${isDark ? 'text-[#9CA3AF]' : 'text-[#374151]'}`}>
                The 30-second reconnection grace period expired while device was offline.
              </p>
            </div>

            <div className={`p-3 rounded-xl border flex items-center justify-between text-xs ${isDark ? 'bg-[#181B22] border-[#272B36]' : 'bg-[#FAF8F5] border-[#E5E0D8] rounded-2xl'}`}>
              <span className={isDark ? 'text-[#9CA3AF]' : 'text-[#374151]'}>LP Rating Change:</span>
              <span className={`font-mono font-bold text-sm ${isDark ? 'text-[#F87171]' : 'text-[#B91C1C]'}`}>-15 LP</span>
            </div>

            <div className="space-y-2 pt-2">
              <button
                onClick={() => {
                  soundManager.playTap();
                  onLeaveMatch();
                }}
                className={`w-full py-3 px-4 rounded-xl border font-semibold text-xs uppercase tracking-wider transition-colors cursor-pointer ${
                  isDark
                    ? 'bg-white hover:bg-[#D1D5DB] border-white text-[#0A0B0E]'
                    : 'bg-[#C2410C] hover:bg-[#9A3412] border-[#C2410C] text-white'
                }`}
              >
                Return to Arena Lobby
              </button>
            </div>
          </div>
        </div>
      )}

      {/* 3. RECONNECTED TOAST */}
      {showReconnectedToast && (
        <div className={`fixed top-5 left-1/2 -translate-x-1/2 z-50 px-4 py-2 rounded-full flex items-center gap-2 text-xs font-bold animate-in slide-in-from-top duration-300 border ${
          isDark
            ? 'bg-[#0D2C28] border-[#14B8A6] text-[#2DD4BF] shadow-2xl'
            : 'bg-[#F0FDFA] border-[#0F766E] text-[#003733] shadow-lg'
        }`}>
          <CheckCircle2 className={`w-4 h-4 ${isDark ? 'text-[#2DD4BF]' : 'text-[#0F766E]'}`} />
          <span>Connection Restored! Resuming 1v1 Battle...</span>
        </div>
      )}

      {/* Opponent Disconnected Notice Banner (Real Player Match - displays for 5s then fades out) */}
      {isRealMatch && showOpponentLeftNotice && (
        <div 
          className={`rounded-xl p-2.5 text-xs flex items-center justify-between gap-2 transition-all duration-800 ease-out border ${
            isDark
              ? 'bg-[#3A190A] border-[#8A4423] text-[#FB923C]'
              : 'bg-[#FEF3C7] border-[#B45309]/40 text-[#5D1800] shadow-xs rounded-2xl'
          } ${
            isOpponentLeftNoticeFading ? 'opacity-0 -translate-y-2 pointer-events-none' : 'opacity-100 translate-y-0'
          }`}
        >
          <div className="flex items-center gap-2">
            <Radio className={`w-4 h-4 animate-pulse ${isDark ? 'text-[#FB923C]' : 'text-[#B45309]'}`} />
            <span className="font-semibold">Opponent left the match! Your final score will determine the victory.</span>
          </div>
        </div>
      )}

      {/* TOP: Split Live Score Arena Header & Leave Match Option */}
      <div className="space-y-2.5 shrink-0">
        {/* Round number, Leave Match Button & Repeat tag */}
        <div className="flex items-center justify-between gap-2 text-xs sm:text-sm">
          {/* Leave Match / Exit Button */}
          <button
            onClick={() => {
              soundManager.playTap();
              setShowLeaveConfirm(true);
            }}
            className={
              isDark
                ? 'inline-flex items-center gap-1.5 bg-[#331517] hover:bg-[#451A1D] border border-[#DC2626] text-[#F87171] px-3 py-1.5 rounded-full text-xs font-semibold transition-colors active:scale-95 cursor-pointer'
                : 'inline-flex items-center gap-1.5 bg-[#FEF2F2] hover:bg-[#FEE2E2] border border-[#E5E0D8] text-[#B91C1C] px-3 py-1.5 rounded-full text-xs font-semibold transition-colors active:scale-95 cursor-pointer'
            }
            title="Leave match and return to lobby"
          >
            <LogOut className="w-3.5 h-3.5" />
            <span>Leave</span>
          </button>

          <div className="flex items-center gap-1.5 sm:gap-2">
            <div
              className={
                isDark
                  ? 'inline-flex items-center gap-1.5 bg-[#111318] border border-[#272B36] px-3.5 py-1.5 rounded-full text-white font-semibold text-xs tabular-nums'
                  : 'inline-flex items-center gap-1.5 bg-white border border-[#E5E0D8] px-3.5 py-1.5 rounded-full text-[#111318] font-mono font-semibold text-[11px] sm:text-xs tabular-nums'
              }
            >
              <span>Round {currentQIndex + 1}/{matchState.questions.length}</span>
              <span className={isDark ? 'text-[#9CA3AF]' : 'text-[#94A3B8]'}>·</span>
              <span className={isDark ? 'text-[#FB923C] uppercase text-[11px] font-semibold' : 'uppercase text-[#111318]'}>
                {currentQuestion.category}
              </span>
            </div>

            {/* Network Latency & Quality Pill */}
            <div
              className={`hidden sm:flex items-center gap-1 px-2.5 py-1 rounded-full text-[10px] font-mono font-semibold border ${
                isDark
                  ? network.isOnline
                    ? 'bg-[#0D2C28] text-[#2DD4BF] border-[#14B8A6]'
                    : 'bg-[#331517] text-[#F87171] border-[#DC2626]'
                  : network.isOnline
                    ? 'bg-[#F0FDFA] text-[#0F766E] border-[#E5E0D8]'
                    : 'bg-[#FEF2F2] text-[#B91C1C] border-[#E5E0D8]'
              }`}
            >
              <span
                className={`w-1.5 h-1.5 rounded-full ${
                  network.isOnline
                    ? isDark
                      ? 'bg-[#2DD4BF] animate-pulse'
                      : 'bg-[#0F766E] animate-pulse'
                    : isDark
                      ? 'bg-[#F87171]'
                      : 'bg-[#B91C1C]'
                }`}
              />
              <span>{network.isOnline ? (network.pingMs ? `${network.pingMs}ms` : 'Online') : 'Offline'}</span>
            </div>
          </div>

          <div
            title={currentQuestion.repeatCount > 5 ? `Repeated ${currentQuestion.repeatCount} times in exams` : undefined}
            className={
              isDark
                ? 'inline-flex items-center gap-1.5 bg-[#3A190A] border border-[#8A4423] text-[#FB923C] px-3 py-1.5 rounded-full text-xs font-mono font-semibold tabular-nums'
                : 'inline-flex items-center gap-1 bg-[#FEF3C7] border border-[#E5E0D8] text-[#B45309] px-2.5 py-1.5 rounded-full text-xs font-mono font-semibold tabular-nums'
            }
          >
            <Sparkles className={`w-3.5 h-3.5 shrink-0 ${isDark ? 'text-[#FB923C]' : 'text-[#B45309]'}`} />
            <span>{formatRepeatCount(currentQuestion.repeatCount)}</span>
          </div>
        </div>

        {/* Dynamic Head-to-Head Scorebar */}
        <div
          className={
            isDark
              ? 'bg-[#111318] border border-[#272B36] rounded-xl p-3 flex items-center justify-between gap-2'
              : 'bg-white border border-[#E5E0D8] rounded-2xl p-3 flex items-center justify-between gap-2'
          }
        >
          {/* Player Side */}
          <div className="flex items-center gap-2.5 flex-1 min-w-0">
            <UserAvatar
              photoURL={player.photoURL}
              avatar={player.avatar}
              name={player.name}
              className={
                isDark
                  ? 'w-10 h-10 rounded-full bg-[#181B22] border border-[#3E4454] text-white flex items-center justify-center text-base font-semibold shrink-0 overflow-hidden'
                  : 'w-10 h-10 rounded-full bg-[#FFF7ED] text-[#C2410C] border border-[#C2410C] flex items-center justify-center text-lg shrink-0 overflow-hidden'
              }
            />
            <div className="min-w-0 flex-1">
              <div className={isDark ? 'text-xs sm:text-sm font-semibold text-white truncate' : 'text-xs sm:text-sm font-semibold text-[#111318] truncate'}>
                {player.name}
              </div>
              <div className="flex items-center gap-1.5">
                <span className={isDark ? 'text-base sm:text-lg font-semibold text-white font-mono tabular-nums' : 'text-base sm:text-lg font-bold text-[#B45309] font-mono tabular-nums'}>
                  {livePlayerScore}
                </span>
                {livePlayerCombo > 1 && (
                  <span
                    className={`text-[9px] sm:text-[10px] font-semibold px-1.5 py-0.5 rounded flex items-center ${
                      isDark ? 'bg-[#C2410C] text-white' : 'bg-[#C2410C] text-white'
                    }`}
                  >
                    <Flame className="w-2.5 h-2.5 mr-0.5 fill-white" />
                    {livePlayerCombo}x
                  </span>
                )}
              </div>
            </div>
          </div>

          {/* Center Timer Ring */}
          <div
            className={`relative w-12 h-12 flex items-center justify-center shrink-0 rounded-full ${
              isDark
                ? 'bg-[#181B22]'
                : isTimerCritical
                  ? 'bg-[#FEF2F2]'
                  : isTimeFrozen
                    ? 'bg-[#EFF6FF]'
                    : 'bg-[#FEF3C7]'
            }`}
          >
            <svg className="w-full h-full transform -rotate-90" viewBox="0 0 48 48">
              <circle
                cx="24"
                cy="24"
                r="20"
                className={isDark ? 'stroke-[#272B36]' : 'stroke-[#E5E0D8]'}
                strokeWidth="3.5"
                fill="transparent"
              />
              <circle
                cx="24"
                cy="24"
                r="20"
                className={`transition-all duration-300 ${
                  isDark
                    ? isTimerCritical
                      ? 'stroke-[#DC2626]'
                      : isTimeFrozen
                        ? 'stroke-[#2DD4BF]'
                        : 'stroke-[#FB923C]'
                    : isTimerCritical
                      ? 'stroke-[#B91C1C]'
                      : isTimeFrozen
                        ? 'stroke-[#0051AF]'
                        : 'stroke-[#B45309]'
                }`}
                strokeWidth="3.5"
                strokeDasharray={125.66}
                strokeDashoffset={125.66 * (1 - timerFraction)}
                strokeLinecap="round"
                fill="transparent"
              />
            </svg>
            <span
              className={`absolute text-base font-mono tabular-nums ${
                isDark
                  ? `font-semibold ${isTimerCritical ? 'text-[#F87171] animate-pulse' : isTimeFrozen ? 'text-[#2DD4BF]' : 'text-white'}`
                  : `font-bold ${isTimerCritical ? 'text-[#B91C1C] animate-pulse' : isTimeFrozen ? 'text-[#0051AF]' : 'text-[#111318]'}`
              }`}
            >
              {timeRemaining}
            </span>
          </div>

          {/* Opponent Side */}
          <div className="flex items-center justify-end gap-2.5 flex-1 min-w-0 text-right">
            <div className="min-w-0 flex-1">
              <div className="flex items-center justify-end gap-1 truncate">
                {opponentLeft && (
                  <span
                    className={`text-[9px] font-semibold px-1.5 py-0.5 rounded-full shrink-0 border ${
                      isDark
                        ? 'bg-[#331517] border-[#DC2626] text-[#F87171]'
                        : 'bg-[#FEF2F2] border-[#B91C1C]/30 text-[#B91C1C]'
                    }`}
                  >
                    Left
                  </span>
                )}
                <span className={isDark ? 'text-xs sm:text-sm font-semibold text-white truncate' : 'text-xs sm:text-sm font-semibold text-[#111318] truncate'}>
                  {matchState.opponent.name}
                </span>
              </div>
              <div className="flex items-center justify-end gap-1.5">
                <span className={isDark ? 'text-base sm:text-lg font-semibold text-[#FB923C] font-mono tabular-nums' : 'text-base sm:text-lg font-bold text-[#B45309] font-mono tabular-nums'}>
                  {liveOpponentScore}
                </span>
                {opponentAnsweredState.answered && (
                  <span
                    className={`text-[10px] font-mono font-semibold px-1.5 py-0.5 rounded border ${
                      isDark
                        ? opponentAnsweredState.isCorrect
                          ? 'bg-[#0D2C28] border-[#14B8A6] text-[#2DD4BF]'
                          : 'bg-[#331517] border-[#DC2626] text-[#F87171]'
                        : opponentAnsweredState.isCorrect
                          ? 'bg-[#F0FDFA] border-transparent text-[#0F766E]'
                          : 'bg-[#FEF2F2] border-transparent text-[#B91C1C]'
                    }`}
                  >
                    {opponentAnsweredState.isCorrect ? (isDark ? '✓ IN' : 'IN') : (isDark ? '✗ OUT' : 'OUT')}
                  </span>
                )}
              </div>
            </div>
            <UserAvatar
              photoURL={matchState.opponent.photoURL}
              avatar={matchState.opponent.avatar}
              name={matchState.opponent.name}
              className={
                isDark
                  ? 'w-10 h-10 rounded-full bg-[#3A190A] border border-[#8A4423] text-[#FB923C] flex items-center justify-center text-base font-semibold shrink-0 overflow-hidden'
                  : 'w-10 h-10 rounded-full bg-[#FEF3C7] text-[#B45309] border border-[#B45309] flex items-center justify-center text-lg shrink-0 overflow-hidden'
              }
            />
          </div>
        </div>
      </div>

      {/* CENTER: Main Question Card & Options (Occupies remaining height stably) */}
      <div className="flex-1 min-h-0 flex flex-col justify-center space-y-2 sm:space-y-3.5 py-1 overflow-y-auto no-scrollbar">
        {/* Exam Past Occurrences Pill (Strictly 1 line on mobile with tap-to-expand overflow) */}
        <div className="flex items-center justify-center gap-1.5 sm:gap-2 flex-nowrap sm:flex-wrap max-w-full min-w-0 shrink-0">
          <ExamAppearancesBadge
            appearances={currentQuestion.appearances}
            exam={currentQuestion.exam}
            year={currentQuestion.year}
            tier={currentQuestion.tier}
            examHistory={currentQuestion.examHistory}
            size="xs"
            align="center"
            className="min-w-0"
          />
          <span
            className={
              isDark
                ? 'inline-flex items-center gap-1 text-[10px] sm:text-xs bg-[#0D2C28] text-[#2DD4BF] border border-[#14B8A6] px-2 sm:px-3 py-0.5 sm:py-1 rounded-full sm:rounded-lg font-semibold shrink-0 whitespace-nowrap'
                : 'inline-flex items-center gap-1 text-[10px] sm:text-xs bg-[#F0FDFA] text-[#0F766E] border border-[#E5E0D8] px-2 sm:px-3 py-0.5 sm:py-1 rounded-full font-semibold shrink-0 whitespace-nowrap'
            }
          >
            <Zap className={`w-3 h-3 sm:w-3.5 sm:h-3.5 shrink-0 ${isDark ? 'text-[#2DD4BF]' : 'text-[#0F766E]'}`} />
            <span className="sm:hidden">PYQ Pool</span>
            <span className="hidden sm:inline">100% Guaranteed PYQ Pool</span>
          </span>
        </div>

        {/* Question Statement Box */}
        <div
          className={
            isDark
              ? 'shrink-0 bg-[#111318] border border-[#272B36] rounded-xl p-3.5 sm:p-6 text-center flex flex-col items-center gap-1.5 sm:gap-2.5 relative'
              : 'shrink-0 bg-white border border-[#E5E0D8] rounded-2xl p-3.5 sm:p-6 text-center flex flex-col items-center gap-1.5 sm:gap-2.5 relative'
          }
        >
          <div
            className={
              isDark
                ? 'text-[10px] sm:text-xs font-semibold text-[#D1D5DB] uppercase tracking-wide leading-tight max-w-md'
                : 'text-[10px] sm:text-xs font-semibold text-[#374151] uppercase tracking-wider leading-tight max-w-md'
            }
          >
            {currentQuestion.instruction || 'Select the most appropriate answer:'}
          </div>

          <h2
            className={
              isDark
                ? `font-['Domine',serif] ${getAdaptiveQuestionTextClass(currentQuestion.wordOrPhrase)} font-bold text-[#FB923C] tracking-tight break-words`
                : `font-['Domine',serif] ${getAdaptiveQuestionTextClass(currentQuestion.wordOrPhrase)} font-bold text-[#C2410C] tracking-tight break-words`
            }
          >
            "{currentQuestion.wordOrPhrase}"
          </h2>

          {/* Hindi Clue Reveal if powerup used */}
          {showHindiHint && (
            <div
              className={
                isDark
                  ? 'w-full mt-1 p-3 rounded-xl bg-[#3A190A] border border-[#8A4423] text-[#D1D5DB] text-xs animate-fadeIn'
                  : 'w-full mt-1 p-3 rounded-xl bg-[#FEF3C7]/60 border border-[#B45309]/30 text-[#5D1800] text-xs animate-fadeIn'
              }
            >
              <span className={`font-bold ${isDark ? 'text-white' : ''}`}>हिन्दी अर्थ: </span>
              <span>{currentQuestion.hindiMeaning}</span>
              {currentQuestion.mnemonic && (
                <div className={`text-[11px] mt-1 italic ${isDark ? 'text-[#FB923C]' : 'text-[#C2410C]'}`}>
                  💡 {currentQuestion.mnemonic}
                </div>
              )}
            </div>
          )}
        </div>

        {/* 4 Answer Option Buttons */}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 sm:gap-2.5 shrink-0">
          {currentQuestion.options.map((option, idx) => {
            const isEliminated = eliminatedOptions.includes(idx);
            const isChosen = selectedOption === idx;
            const isCorrectOption = idx === currentQuestion.correctIndex;

            let buttonStyle = isDark
              ? 'bg-[#111318] border-[#272B36] text-white hover:bg-[#181B22] active:scale-[0.99] cursor-pointer'
              : 'bg-white border-[#E5E0D8] text-[#111318] hover:bg-[#FAF8F5] active:scale-[0.99] cursor-pointer';

            let iconElement = (
              <span
                className={
                  isDark
                    ? 'w-8 h-8 rounded-lg bg-[#181B22] border border-[#272B36] text-xs font-mono font-semibold text-[#9CA3AF] flex items-center justify-center shrink-0'
                    : 'w-9 h-9 rounded-xl bg-[#F3EFE9] border border-[#E5E0D8] text-xs font-mono font-semibold text-[#374151] flex items-center justify-center shrink-0'
                }
              >
                {String.fromCharCode(65 + idx)}
              </span>
            );

            if (isEliminated) {
              buttonStyle = isDark
                ? 'bg-[#111318]/40 border-[#272B36]/40 text-[#9CA3AF]/40 line-through opacity-40 pointer-events-none cursor-default'
                : 'bg-[#FAF8F5] border-[#E5E0D8]/70 text-[#94A3B8] line-through opacity-45 pointer-events-none cursor-default';
            } else if (isAnswered) {
              if (isCorrectOption) {
                buttonStyle = isDark
                  ? 'bg-[#0D2C28] border-[#14B8A6] text-white font-semibold'
                  : 'bg-[#F0FDFA] border-[#0F766E] text-[#003733] font-semibold ring-1 ring-[#0F766E]/30';
                iconElement = isDark ? (
                  <span className="w-8 h-8 rounded-lg bg-[#0F766E] text-white flex items-center justify-center shrink-0">
                    <Check className="w-4 h-4 stroke-[2.5]" />
                  </span>
                ) : (
                  <span className="w-9 h-9 rounded-xl bg-[#0F766E] text-white flex items-center justify-center shrink-0">
                    <Check className="w-4 h-4 stroke-[2.5]" />
                  </span>
                );
              } else if (isChosen && !isCorrectOption) {
                buttonStyle = isDark
                  ? 'bg-[#331517] border-[#DC2626] text-[#F87171] font-semibold animate-shake'
                  : 'bg-[#FEF2F2] border-[#B91C1C] text-[#93000A] font-semibold ring-1 ring-[#B91C1C]/30 animate-shake';
                iconElement = isDark ? (
                  <span className="w-8 h-8 rounded-lg bg-[#DC2626] text-white flex items-center justify-center shrink-0">
                    <X className="w-4 h-4 stroke-[2.5]" />
                  </span>
                ) : (
                  <span className="w-9 h-9 rounded-xl bg-[#B91C1C] text-white flex items-center justify-center shrink-0">
                    <X className="w-4 h-4 stroke-[2.5]" />
                  </span>
                );
              }
            }

            return (
              <button
                key={`${currentQuestion.id}-opt-${idx}`}
                disabled={isAnswered || isEliminated || isWaitingForOpponent}
                onClick={() => handleSelectOption(idx)}
                className={`w-full py-2.5 px-3 sm:p-3.5 ${isDark ? 'rounded-xl' : 'rounded-2xl'} border text-left flex items-center gap-3 transition-all duration-150 relative min-h-[46px] sm:min-h-[54px] ${buttonStyle}`}
              >
                {iconElement}
                <span className={isDark ? 'text-[15px] font-semibold flex-1 leading-snug' : 'text-[15px] font-semibold flex-1 leading-snug'}>
                  {option}
                </span>
                <span
                  className={`hidden md:inline-flex text-[10px] font-mono px-1.5 py-0.5 rounded border shrink-0 ${
                    isDark
                      ? 'text-[#9CA3AF] bg-[#181B22] border-[#272B36]'
                      : 'text-[#6B7280] bg-[#F3EFE9] border-[#E5E0D8]'
                  }`}
                >
                  {idx + 1}
                </span>
              </button>
            );
          })}
        </div>
      </div>

      {/* BOTTOM: Powerups & Emote Trigger Bar (Firmly pinned to bottom) */}
      <div
        className={
          isDark
            ? 'bg-[#111318] border-t border-[#272B36] -mx-3 sm:-mx-5 lg:-mx-6 px-3 sm:px-5 lg:px-6 py-3 shrink-0 relative'
            : 'bg-white border-t border-[#E5E0D8] -mx-3 sm:-mx-5 lg:-mx-6 px-3 sm:px-5 lg:px-6 py-3 shrink-0 relative'
        }
      >
        {/* Lifelines / Combat Powerups */}
        <div className={isDark ? 'flex items-center justify-between gap-2' : 'grid grid-cols-4 gap-2'}>
          {/* 50-50 Lifeline */}
          <button
            disabled={matchState.powerups.fiftyFiftyUsed || isAnswered || isWaitingForOpponent}
            onClick={handleUseFiftyFifty}
            className={
              isDark
                ? `flex-1 py-2.5 px-2.5 rounded-xl border text-xs font-semibold flex items-center justify-center gap-1.5 transition-colors min-h-[44px] ${
                    matchState.powerups.fiftyFiftyUsed
                      ? 'bg-[#111318] border-[#272B36] text-[#9CA3AF] opacity-45 cursor-not-allowed'
                      : 'bg-[#3A190A] hover:bg-[#4A200D] border-[#8A4423] text-white active:scale-95 cursor-pointer'
                  }`
                : `inline-flex items-center justify-center gap-1.5 py-2.5 px-2 rounded-2xl border text-xs font-mono font-semibold transition-all min-h-[44px] ${
                    matchState.powerups.fiftyFiftyUsed
                      ? 'bg-[#FAF8F5] border-[#E5E0D8] text-[#94A3B8] opacity-55 cursor-not-allowed'
                      : 'bg-[#FEF3C7] hover:bg-[#FDE68A]/80 border-[#E5E0D8] text-[#B45309] active:scale-95 cursor-pointer'
                  }`
            }
          >
            <Zap className={`w-4 h-4 shrink-0 ${isDark && !matchState.powerups.fiftyFiftyUsed ? 'text-[#FB923C]' : ''}`} />
            <span>50-50</span>
          </button>

          {/* Time Freeze Lifeline */}
          <button
            disabled={matchState.powerups.freezeTimeUsed || isTimeFrozen || isAnswered || isWaitingForOpponent}
            onClick={handleUseFreezeTime}
            className={
              isDark
                ? `flex-1 py-2.5 px-2.5 rounded-xl border text-xs font-semibold flex items-center justify-center gap-1.5 transition-colors min-h-[44px] ${
                    matchState.powerups.freezeTimeUsed
                      ? 'bg-[#111318] border-[#272B36] text-[#9CA3AF] opacity-45 cursor-not-allowed'
                      : 'bg-[#181B22] hover:bg-[#222630] border-[#3E4454] text-white active:scale-95 cursor-pointer'
                  }`
                : `inline-flex items-center justify-center gap-1.5 py-2.5 px-2 rounded-2xl border text-xs font-mono font-semibold transition-all min-h-[44px] ${
                    matchState.powerups.freezeTimeUsed
                      ? 'bg-[#FAF8F5] border-[#E5E0D8] text-[#94A3B8] opacity-55 cursor-not-allowed'
                      : 'bg-[#EFF6FF] hover:bg-[#DBEAFE]/80 border-[#E5E0D8] text-[#0051AF] active:scale-95 cursor-pointer'
                  }`
            }
          >
            <Clock className={`w-4 h-4 shrink-0 ${isDark && !matchState.powerups.freezeTimeUsed ? 'text-[#FB923C]' : ''}`} />
            <span>{isDark ? '+5s Freeze' : '+5s'}</span>
          </button>

          {/* Hindi Clue Lifeline */}
          <button
            disabled={matchState.powerups.hintUsed || showHindiHint || isAnswered || isWaitingForOpponent}
            onClick={handleUseHint}
            className={
              isDark
                ? `flex-1 py-2.5 px-2.5 rounded-xl border text-xs font-semibold flex items-center justify-center gap-1.5 transition-colors min-h-[44px] ${
                    matchState.powerups.hintUsed
                      ? 'bg-[#111318] border-[#272B36] text-[#9CA3AF] opacity-45 cursor-not-allowed'
                      : 'bg-[#181B22] hover:bg-[#222630] border-[#3E4454] text-white active:scale-95 cursor-pointer'
                  }`
                : `inline-flex items-center justify-center gap-1.5 py-2.5 px-2 rounded-2xl border text-xs font-semibold transition-all min-h-[44px] ${
                    matchState.powerups.hintUsed
                      ? 'bg-[#FAF8F5] border-[#E5E0D8] text-[#94A3B8] opacity-55 cursor-not-allowed'
                      : 'bg-[#F3E8FF] hover:bg-[#E9D5FF]/80 border-[#E5E0D8] text-[#6D28D9] active:scale-95 cursor-pointer'
                  }`
            }
          >
            <HelpCircle className={`w-4 h-4 shrink-0 ${isDark && !matchState.powerups.hintUsed ? 'text-[#FB923C]' : ''}`} />
            <span>{isDark ? 'हिन्दी Hint' : 'Hint'}</span>
          </button>

          {/* Live Emote / Taunt Launcher */}
          <button
            disabled={isWaitingForOpponent}
            onClick={() => {
              soundManager.playTap();
              setShowEmotePicker(prev => !prev);
            }}
            className={
              isDark
                ? `w-11 h-11 rounded-xl border transition-colors active:scale-95 flex items-center justify-center shrink-0 cursor-pointer ${
                    showEmotePicker
                      ? 'bg-[#C2410C] text-white border-[#FB923C]'
                      : 'bg-[#181B22] hover:bg-[#222630] border-[#272B36] text-[#FB923C]'
                  }`
                : `inline-flex items-center justify-center py-2.5 px-2 rounded-2xl border transition-all active:scale-95 min-h-[44px] cursor-pointer ${
                    showEmotePicker
                      ? 'bg-[#FFF7ED] text-[#C2410C] border-[#C2410C]'
                      : 'bg-[#F3EFE9] hover:bg-[#EAE3D8]/70 border-[#E5E0D8] text-[#374151]'
                  }`
            }
            title="Send Reaction Emote"
            aria-label="Send reaction"
          >
            <Smile className="w-4 h-4 sm:w-5 sm:h-5" />
          </button>
        </div>

        {/* Emote Quick Bar Popup (Floats directly above the emoji button) */}
        {showEmotePicker && (
          <div
            className={`absolute right-3 bottom-16 z-50 rounded-xl p-2.5 animate-fadeIn flex flex-col gap-1.5 min-w-[220px] ${
              isDark
                ? 'bg-[#111318] border border-[#8A4423] shadow-2xl'
                : 'bg-white border border-[#E5E0D8] shadow-xl rounded-2xl'
            }`}
          >
            <div
              className={`flex items-center justify-between text-[10px] font-semibold px-1 border-b pb-1 ${
                isDark ? 'text-[#9CA3AF] border-[#272B36]' : 'text-[#374151] border-[#E5E0D8]'
              }`}
            >
              <span>Send Reaction</span>
              <button
                onClick={() => setShowEmotePicker(false)}
                className={isDark ? 'text-[#9CA3AF] hover:text-white cursor-pointer' : 'text-[#6B7280] hover:text-[#111318] cursor-pointer'}
              >
                ✕
              </button>
            </div>
            <div className="grid grid-cols-5 gap-2 pt-1">
              {['🔥', '👏', '🤯', '⚡', '💪', '😂', '🎯', '💀', '👑', '😱'].map(emoji => (
                <button
                  key={emoji}
                  onClick={() => handleSendEmote(emoji)}
                  className={
                    isDark
                      ? 'w-9 h-9 rounded-lg bg-[#181B22] hover:bg-[#3A190A] active:scale-110 border border-[#272B36] hover:border-[#8A4423] text-xl flex items-center justify-center transition-all cursor-pointer'
                      : 'w-9 h-9 rounded-xl bg-[#FAF8F5] hover:bg-[#FEF3C7] active:scale-125 border border-[#E5E0D8] hover:border-[#B45309] text-xl flex items-center justify-center transition-all cursor-pointer'
                  }
                  title={`Send ${emoji}`}
                >
                  {emoji}
                </button>
              ))}
            </div>
          </div>
        )}
      </div>

      {/* Leave Match Confirmation Modal */}
      {showLeaveConfirm && (
        <div className={`fixed inset-0 z-50 flex items-center justify-center p-4 animate-fadeIn ${isDark ? 'bg-[#0A0B0E]/85 backdrop-blur-sm' : 'bg-[#111318]/45 backdrop-blur-sm'}`}>
          <div className={`rounded-xl p-5 w-full max-w-xs space-y-4 text-center ${isDark ? 'bg-[#111318] border border-[#272B36] shadow-2xl' : 'bg-white border border-[#E5E0D8] shadow-xl rounded-3xl'}`}>
            <div className={`w-12 h-12 rounded-xl flex items-center justify-center mx-auto ${isDark ? 'bg-[#331517] border border-[#DC2626] text-[#F87171]' : 'bg-[#FEF2F2] border border-[#B91C1C]/30 text-[#B91C1C] rounded-2xl'}`}>
              <AlertTriangle className="w-6 h-6" />
            </div>

            <div className="space-y-1.5">
              <h3 className={`font-['Domine',serif] text-lg font-bold ${isDark ? 'text-white' : 'text-[#111318]'}`}>
                Forfeit Active Duel?
              </h3>
              <p className={`text-xs font-semibold ${isDark ? 'text-[#F87171]' : 'text-[#B91C1C]'}`}>
                You will lose -15 LP by leaving now.
              </p>
            </div>

            <div className="flex flex-col gap-2 pt-1">
              <button
                onClick={() => {
                  soundManager.playWrong();
                  setShowLeaveConfirm(false);
                  if (isRealMatch && roomId) {
                    forfeitLiveRoom(roomId, myPlayerId, oppPlayerId).catch(console.warn);
                  }
                  onLeaveMatch();
                }}
                className={`w-full active:scale-[0.98] text-white font-semibold py-2.5 rounded-xl text-xs flex items-center justify-center gap-1.5 transition-colors cursor-pointer ${
                  isDark ? 'bg-[#DC2626] hover:bg-[#B91C1C]' : 'bg-[#B91C1C] hover:bg-[#93000A] shadow-sm'
                }`}
              >
                <LogOut className="w-4 h-4" />
                <span>Yes, Forfeit (-15 LP)</span>
              </button>

              <button
                onClick={() => {
                  soundManager.playTap();
                  setShowLeaveConfirm(false);
                }}
                className={`w-full active:scale-[0.98] font-semibold py-2.5 rounded-xl text-xs transition-colors border cursor-pointer ${
                  isDark
                    ? 'bg-[#181B22] hover:bg-[#222630] text-white border-[#272B36]'
                    : 'bg-white hover:bg-[#FAF8F5] text-[#111318] border-[#E5E0D8]'
                }`}
              >
                Continue Playing
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
