export type QuestionCategory = 'synonyms' | 'antonyms' | 'ows' | 'idioms';

export type ExamType = 
  | 'ALL'
  | 'SSC'
  | 'DSSSB'
  | 'BANKING'
  | 'DEFENCE'
  | 'SSC_CGL'
  | 'SSC_CHSL'
  | 'SSC_CPO'
  | 'SSC_MTS'
  | 'SSC_STENO'
  | 'DSSSB_ASO'
  | 'DSSSB_DASS_G2'
  | 'DSSSB_JA'
  | 'DSSSB_MTS'
  | 'DSSSB_UDC_SSA'
  | 'DSSSB_PGT_TGT'
  | 'DSSSB_OTHER'
  | 'RRB_NTPC'
  | 'RRB_GROUP_D'
  | 'BANK_PO'
  | 'BANK_SBI_PO'
  | 'BANK_IBPS_PO'
  | 'BANK_SBI_CLERK'
  | 'BANK_IBPS_CLERK'
  | 'BANK_RRB_RBI'
  | 'DEF_CDS'
  | 'DEF_AFCAT'
  | 'DEF_NDA'
  | 'DEF_CAPF'
  | 'CDS_NDA';

export type Difficulty = 'easy' | 'medium' | 'hard';

export type ImportanceLevel = 'high' | 'very-high' | 'ultra-high';

export interface QuestionOptionDetail {
  option: string;
  englishMeaning: string;
  hindiMeaning: string;
  explanation?: string;
  shortExplanation?: string;
  mnemonicHook?: string;
  isCorrect?: boolean;
}

export interface ExamAppearance {
  examFamily?: string;
  exam: string;
  year: number;
  tier?: string;
  shift?: string | null;
  examDate?: string | null;
  questionNumber?: number | string;
  rawAppearanceKey?: string;
}

export interface Question {
  id: string;
  category: QuestionCategory;
  wordOrPhrase: string; // The core word, idiom, or description for OWS
  instruction?: string; // e.g. "Select the most appropriate ANTONYM of the given word"
  options: string[];
  correctIndex: number;
  meaning: string;
  hindiMeaning: string;
  correctAnswerMeaning?: string; // Explicit English meaning of the correct answer option (kept strictly separate from target meaning)
  correctAnswerHindi?: string; // Explicit Hindi meaning of the correct answer option
  exampleSentence: string;
  mnemonic: string; // Memory trick / Hinglish hook
  rootWordInfo?: string; // Etymology / Prefix / Suffix breakdown
  explanation?: string; // Concise rationale for why the correct option fits the category
  optionDetails?: QuestionOptionDetail[]; // Rich learning details for each of the 4 options
  enrichment?: {
    status: 'complete' | 'partial' | 'failed';
    version: string;
    enrichedAt?: number;
    provider?: string;
    warnings?: string;
  };
  enrichmentWarning?: string;
  question?: string; // Full question prompt if applicable
  tier?: string;
  examHistory: string[]; // e.g. ["SSC CGL 2023 Tier-1", "SSC CPO 2022", "RRB NTPC 2021"]
  repeatCount: number; // e.g. 14
  importanceLevel: ImportanceLevel;
  difficulty: Difficulty;
  isPYQ?: boolean;
  verified?: boolean;
  manuallyVerified?: boolean; // Explicitly verified by an admin; protected from automated enrichment overwrites
  manuallyVerifiedAt?: number;
  manuallyVerifiedBy?: string;
  manualOverride?: boolean; // Marks manual admin edits so auto-enrichment/imports never overwrite them
  manualOverrides?: string[]; // List of field names manually edited by an admin
  isHidden?: boolean; // Soft-hide / disable question from user-facing pools without destroying user history
  hiddenAt?: number;
  hiddenBy?: string;
  hiddenReason?: string;
  isBundledOverride?: boolean; // True when stored in Firestore question_bank to override a bundled/generated question ID
  lastEditedAt?: number;
  lastEditedBy?: string;
  editVersion?: number;
  createdAt?: number;
  updatedAt?: number;
  conceptKey?: string;
  memoryKey?: string;
  fingerprint?: string; // Deterministic question fingerprint (includes correct answer)
  identityKey?: string; // Question identity key (excludes correct answer to detect answer conflicts)
  canonicalQuestionId?: string;
  sourceQuestionId?: string;
  appearances?: ExamAppearance[]; // Canonical list of all exam occurrences
  sourceType?: 'verified_pyq' | 'generated_practice' | 'json_import' | 'pdf_import' | 'manual_text';
  reviewReason?: 'fresh' | 'due_review' | 'mistake_review' | 'saved_review' | 'pool_exhausted_review' | 'weak_category';
  examFamily?: string;
  exam?: string;
  year?: number;
  shift?: string | null;
  examDate?: string | null; // e.g. "19 Sept", "18 Oct"
  questionNumber?: number | string;
}

export interface QuestionEditHistoryEntry {
  id: string;
  questionId: string;
  editedByUid: string;
  editedByEmail: string;
  editedAt: number;
  action: 'edit' | 'verify' | 'unverify' | 'hide' | 'restore' | 'delete' | 'rollback';
  changedFields: string[];
  previousValues: Record<string, any>;
  updatedValues: Record<string, any>;
  previousVersion?: number;
  newVersion?: number;
  note?: string;
}

export type RankTier = 
  | 'Aspirant' 
  | 'Clerk_Assistant' 
  | 'Auditor_Accountant' 
  | 'GST_IT_Inspector' 
  | 'Gazetted_Officer'
  | 'Apex_Officer';

export interface PlayerProfile {
  id: string;
  name: string;
  avatar: string;
  photoURL?: string | null;
  email?: string;
  country: string;
  countryCode: string;
  targetExam: string;
  rankPoints: number; // LP
  pyqScore: number; // Persistent PYQ drill score (+10 correct, -2 wrong)
  tier: RankTier;
  tierTitle: string;
  level: number;
  matchesPlayed: number;
  matchesWon: number;
  winStreak: number;
  accuracyRate: number;
  bestCategory: QuestionCategory;
  badges: string[];
  createdAt?: number;
  preferredExams?: ExamType[];
  practiceFilters?: {
    category: QuestionCategory | 'mixed';
    exam: ExamType;
    subExams?: ExamType[];
  };
}

export interface OnboardingPreferencesState {
  version: number;
  completed: boolean;
  skipped: boolean;
  completedAt?: number | null;
  skippedAt?: number | null;
  selectedExams: ExamType[];
  primaryExam: ExamType;
  dailyGoal: number;
  introQuizCompleted?: boolean;
  introQuizScore?: number;
  introQuizTotal?: number;
}

export interface PlayerAnswerRecord {
  questionId: string;
  selectedIndex: number;
  timeTakenMs: number;
  isCorrect: boolean;
  scoreGained: number;
}

export interface MatchState {
  matchId: string;
  isRealPlayer?: boolean;
  realRoomId?: string;
  mode: '1v1_ranked' | 'quick_duel' | 'daily_challenge' | 'exam_sprint';
  categoryFilter: QuestionCategory | 'mixed';
  examFilter: ExamType;
  opponent: PlayerProfile;
  questions: Question[];
  currentQuestionIndex: number;
  playerScore: number;
  opponentScore: number;
  playerAnswers: PlayerAnswerRecord[];
  opponentAnswers: PlayerAnswerRecord[];
  status: 'matching' | 'ready' | 'in_round' | 'round_feedback' | 'finished';
  questionStartTime: number;
  timeRemainingSec: number;
  comboStreak: number;
  opponentCombo: number;
  activeEmotes: {
    sender: 'player' | 'opponent';
    emoji: string;
    text?: string;
    timestamp: number;
  }[];
  powerups: {
    fiftyFiftyUsed: boolean;
    freezeTimeUsed: boolean;
    hintUsed: boolean;
  };
  eliminatedOptionIndices: number[];
  isTimeFrozen: boolean;
  hintRevealed: boolean;
  finalResult?: {
    winnerId: string;
    loserId: string;
    player1FinalScore: number;
    player2FinalScore: number;
    player1LPChange: number;
    player2LPChange: number;
    finalised: boolean;
  };
}

export interface SavedWord {
  question: Question;
  savedAt: number;
  mistakeCount: number;
  correctCount: number;
  isSaved?: boolean;
  isMistake?: boolean;
  isBookmarked: boolean;
  isUserSaved?: boolean;
  lastReviewedAt?: number;
}

export interface LeaderboardUser {
  rank: number;
  id: string;
  name: string;
  avatar: string;
  photoURL?: string | null;
  countryCode: string;
  targetExam: string;
  rankPoints: number;
  tierTitle?: string;
  winRate: number;
  winStreak: number;
  matchesPlayed?: number;
  matchesWon?: number;
  createdAt?: number;
  updatedAt?: number;
  isCurrentUser?: boolean;
}

export type SubscriptionPlanId = 'monthly' | 'quarterly' | 'six_months' | 'annual' | 'lifetime';

export interface SubscriptionPlan {
  id: SubscriptionPlanId;
  name: string;
  price: number;
  displayPrice: string;
  perMonthPrice: string;
  badge?: string;
  periodDurationDays?: number;
  periodLabel: string;
}

export interface UserSubscription {
  isPremium: boolean;
  planId?: SubscriptionPlanId;
  planName?: string;
  subscribedAt?: number;
  renewalDate?: string;
  autoRenew: boolean;
  provider?: 'google_play' | 'razorpay';
  purchaseToken?: string;
  orderId?: string;
  purchaseType?: 'subscription' | 'one_time';
  expiresAt?: number;
  verifiedAt?: number;
}

export interface DailyStreakState {
  currentStreak: number;
  longestStreak: number;
  lastActiveDate: string; // YYYY-MM-DD
  lastActiveTimestamp: number;
  claimedToday: boolean;
  lastClaimedBonusDate?: string; // YYYY-MM-DD representing the day the streak daily bonus (+25 LP) was claimed
  claimedMilestones?: number[]; // e.g., [3, 7, 14, 30]
  totalDaysActive: number;
  history: Record<string, boolean>; // { "2026-08-14": true }
  streakBrokenNotice?: boolean;
}

export type FriendLobbyStatus = 
  | 'waiting' 
  | 'ready' 
  | 'starting' 
  | 'in_progress' 
  | 'cancelled' 
  | 'expired';

export interface DailyAccuracyRecord {
  date: string; // YYYY-MM-DD
  solved: number;
  correct: number;
  wrong: number;
  accuracy: number; // 0 - 100 percentage
  avgResponseMs?: number;
  pyqPointsGained?: number;
  categories?: Partial<Record<QuestionCategory, { solved: number; correct: number; wrong: number }>>;
}

export type MentorPeriod = 'week' | 'month' | 'all_time';

export interface MentorCategoryStat {
  category: QuestionCategory;
  name: string;
  hindiName: string;
  attempted: number;
  correct: number;
  wrong: number;
  accuracy: number | null; // null if attempted === 0
  hasEnoughData: boolean; // attempted >= MIN_SAMPLE_THRESHOLD (5)
  status: 'unattempted' | 'limited_data' | 'critical' | 'moderate' | 'strong';
}

export interface RepeatedMistakeItem {
  wordOrPhrase: string;
  category: QuestionCategory;
  wrongCount: number;
  meaning?: string;
  hindiMeaning?: string;
  lastMissedAt?: number;
}

export interface MentorAnalytics {
  period: MentorPeriod;
  periodLabel: string;
  previousPeriodLabel?: string;
  totalAttempted: number;
  totalCorrect: number;
  totalWrong: number;
  overallAccuracy: number | null;
  currentPeriodAccuracy: number | null;
  previousPeriodAccuracy: number | null;
  accuracyDeltaPp: number | null; // percentage points delta (e.g. +7 or -4)
  trend: 'improving' | 'declining' | 'stable' | 'insufficient_data';
  categoryStats: Record<QuestionCategory, MentorCategoryStat>;
  strongestCategory: QuestionCategory | null;
  weakestCategory: QuestionCategory | null;
  repeatedMistakes: RepeatedMistakeItem[];
  dueReviews: number;
  unresolvedMistakesCount: number;
  examReadinessScore: number;
  targetExam: string;
  hasEnoughUserData: boolean; // totalAttempted >= 20
  activeDaysCount: number;
}

export interface MentorAiReport {
  diagnosis: string;
  whatImproved: string;
  mainWeakness: string;
  whatToDoNext: string[];
  encouragement: string;
  generatedAt: number;
  isFallback: boolean;
  period: MentorPeriod;
  periodKey: string;
}

export interface CategoryStatsRecord {
  category: QuestionCategory;
  solved: number;
  correct: number;
  wrong: number;
  accuracy: number;
  masteredCount: number;
}

export interface UserStatsSummary {
  totalSolved: number;
  totalCorrect: number;
  totalWrong: number;
  overallAccuracy: number;
  currentMonthSolved: number;
  currentMonthAccuracy: number;
  lastMonthSolved: number;
  lastMonthAccuracy: number;
  monthOverMonthAccuracyDelta: number; // e.g. +5.2% or -1.4%
  bestCategory: QuestionCategory;
  averageResponseTimeMs: number;
  currentStreak: number;
  longestStreak: number;
  pyqScore: number;
  examReadinessScore: number; // 0 - 100 benchmark
  dailyHistory: DailyAccuracyRecord[]; // Array of last 14-30 days
  categoryBreakdown: Record<QuestionCategory, CategoryStatsRecord>;
  lastUpdated: number;
}

export interface FriendLobby {
  code: string; // 6-digit numeric room code (e.g. "492810")
  roomId: string; // Unique shared match room ID
  host: PlayerProfile;
  guest?: PlayerProfile;
  category: QuestionCategory | 'mixed';
  exam: ExamType;
  roundCount: number;
  status: FriendLobbyStatus;
  questions?: Question[];
  hostReady: boolean;
  guestReady: boolean;
  createdAt: number;
  expiresAt: number;
  updatedAt: number;
}

