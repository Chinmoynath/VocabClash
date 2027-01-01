import React, { useState, useEffect, useRef, useMemo } from 'react';
import { QuestionCategory, ExamType, Question } from '../types';
import { getNextDrillQuestion } from '../services/matchmakingService';
import { questionReviewScheduler, ReviewState } from '../services/questionReviewScheduler';
import { getPersistentSeenWords } from '../utils/questionHistoryManager';
import { getOptionBreakdown, resolveQuestionOptionDetails, OptionDetail } from '../utils/optionExplanations';
import { soundManager } from '../utils/audio';
import { recordQuestionAttempt } from '../utils/userStatsManager';
import { AttemptSource } from '../services/attemptTrackingService';
import { isUserAdmin } from '../services/pyqFirestoreService';
import { AdminQuestionEditModal } from './AdminQuestionEditModal';
import { 
  Pencil,
  Target, 
  Check, 
  X, 
  ChevronRight,
  ChevronLeft,
  Sparkles, 
  Bookmark, 
  BookmarkCheck,
  Flame,
  Award,
  CheckCircle2,
  BookOpen,
  HelpCircle,
  ChevronDown,
  ChevronUp,
  Layers,
  Lightbulb,
  Flag,
  LifeBuoy,
  RotateCcw,
  CheckCircle,
  Info,
  Timer,
  Pause,
  Play,
  BarChart3,
  Trophy,
  XCircle,
  Filter,
  Calendar,
  Share2
} from 'lucide-react';
import { AdSenseUnit } from './AdSenseUnit';
import { ADSENSE_BANNER_SLOT, ADS_ENABLED } from '../services/adSenseService';
import { ReportQuestionModal } from './ReportQuestionModal';
import { SupportModal } from './SupportModal';
import { formatExamTag } from '../services/jsonPyqParser';
import { ExamAppearancesBadge } from './ExamAppearancesBadge';
import { formatRepeatCount } from '../utils/questionFingerprint';
import { getAdaptiveQuestionTextClass } from '../utils/questionTypography';

const QUESTION_TYPE_HIGHLIGHT_REGEX =
  /\b(one-word\s+substitution|one\s+word\s+substitution|one-word|one\s+word|idioms?\s*(?:and|\/|or)\s*phrases?|idioms?|proverbs?|antonyms?|opposite\s+in\s+meaning|opposite|synonyms?|same\s+in\s+meaning|similar\s+in\s+meaning|correctly\s+spelt|incorrectly\s+spelt|mis-?spelt|correct\s+spelling|spelling)\b/gi;

function renderHighlightedInstruction(text: string): React.ReactNode {
  const source = text || 'Select the correct option:';
  const parts: React.ReactNode[] = [];
  let lastIndex = 0;
  QUESTION_TYPE_HIGHLIGHT_REGEX.lastIndex = 0;

  let match: RegExpExecArray | null;
  while ((match = QUESTION_TYPE_HIGHLIGHT_REGEX.exec(source)) !== null) {
    if (match.index > lastIndex) {
      parts.push(source.slice(lastIndex, match.index));
    }
    const token = match[0];
    parts.push(
      <span
        key={`${match.index}-${token}`}
        className="font-bold text-[#111318] dark:text-[#FBBF24]"
      >
        {token}
      </span>
    );
    lastIndex = match.index + token.length;
  }

  if (lastIndex < source.length) {
    parts.push(source.slice(lastIndex));
  }

  return parts.length > 0 ? parts : source;
}

import { resolveCardEducation } from '../utils/questionEducationResolver';
import { QuestionSolutionBreakdown } from './QuestionSolutionBreakdown';
import { isAndroidCapacitor } from '../utils/platform';
import { openExternalUrl } from '../utils/externalLinks';
import { VaultFlyAnimation, VaultFlyItem } from './VaultFlyAnimation';
import {
  EXAM_FAMILY_PILLS,
  PYQ_SUB_EXAM_CHIPS,
  normalizeFilterToFamily,
  normalizeSubExamSelection,
  matchesExamFilterSelection,
  formatPyqFilterButtonLabel,
  getFamilyBoardExamId,
} from '../utils/examFamilyUtils';
import { questionBankEngine } from '../services/questionBankEngine';
import { 
  trackPracticeStart, 
  trackQuestionAnswered, 
  trackPracticeComplete, 
  normalizeAnalyticsCategory, 
  normalizeAnalyticsExamFamily, 
  PracticeType,
  trackGuestPyq10Completed, 
  trackGuestPyqSignupPromptView, 
  trackGuestPyqSignupPromptClose, 
  trackGuestPyqSignupClick,
  trackGuestSignupComplete
} from '../services/analyticsService';
import { User as FirebaseUser } from 'firebase/auth';
import { GuestConversionModal } from './GuestConversionModal';
import { safeGetLocalStorage, safeSetLocalStorage, safeGetSessionStorage } from '../utils/safeStorage';
import { setProtectedActivity } from '../utils/adManager';
import { usePyqFrictionTracking } from '../hooks/usePyqFrictionTracking';
import {
  computeYearWisePyqSummary,
  isYearWiseSupportedForExamSelection,
  parseValidExamYear,
  pickNextQuestionForYearPool,
} from '../services/yearWisePyqProgress';

interface PracticeModeProps {
  pyqScore: number;
  category?: QuestionCategory | 'mixed';
  exam?: ExamType;
  subExams?: ExamType[];
  year?: number | null;
  onFilterChange?: (category: QuestionCategory | 'mixed', exam: ExamType, subExams?: ExamType[], year?: number | null) => void;
  onUpdatePyqScore: (delta: number) => void;
  onBookmarkQuestion: (question: Question) => void;
  onOpenAiTutor: (question: Question) => void;
  onOpenStats?: () => void;
  onBatchComplete?: () => void;
  onSolveQuestion?: () => void;
  onPyqAnswered?: (question: Question) => void;
  onPyqAdvance?: () => void;
  onRecordMistake?: (question: Question) => void;
  bookmarkedIds: string[];
  isPremium?: boolean;
  isAdmin?: boolean;
  currentUser?: FirebaseUser | null;
  onUserChange?: (user: FirebaseUser | null) => void;
  // Targeted coaching drill session support & SSC Top 100
  customTargetQueue?: Question[] | null;
  customSessionTitle?: string | null;
  customInitialIndex?: number;
  customInitialCorrectCount?: number;
  customBadge?: string | null;
  attemptSource?: AttemptSource;
  onCustomQueueQuestionAnswered?: (q: Question, isCorrect: boolean, indexInQueue: number) => void;
  onCustomDrillCompleted?: (results: { isCorrect: boolean }[]) => void;
  onRestartCustomDrill?: () => void;
  onReviewMistakes?: () => void;
  onExitCustomQueue?: () => void;
  isActive?: boolean;
  analyticsVisitActive?: boolean;
  showFilterGuidance?: boolean;
  onFilterGuidanceDismissed?: () => void;
  onStartYearMistakesDrill?: (questions: Question[], title: string) => void;
}

export const STORAGE_KEY_ACTIVE_DRILL = 'vocabclash_active_drill_question_v1';

export interface StoredActiveDrill {
  question: Question;
  selectedOption: number | null;
  isAnswered: boolean;
  category: QuestionCategory | 'mixed';
  exam: ExamType;
  subExams?: ExamType[];
  customSessionTitle?: string | null;
  customQueueIndex?: number;
}

export const getStoredActiveDrill = (): StoredActiveDrill | null => {
  if (typeof window === 'undefined') return null;
  try {
    const raw = sessionStorage.getItem(STORAGE_KEY_ACTIVE_DRILL) || localStorage.getItem(STORAGE_KEY_ACTIVE_DRILL);
    if (!raw) return null;
    const parsed: StoredActiveDrill = JSON.parse(raw);
    if (parsed && parsed.question && parsed.question.id && Array.isArray(parsed.question.options)) {
      return parsed;
    }
  } catch {}
  return null;
};

export const saveStoredActiveDrill = (state: StoredActiveDrill | null) => {
  if (typeof window === 'undefined') return;
  try {
    if (!state) {
      sessionStorage.removeItem(STORAGE_KEY_ACTIVE_DRILL);
      localStorage.removeItem(STORAGE_KEY_ACTIVE_DRILL);
    } else {
      const serialized = JSON.stringify(state);
      sessionStorage.setItem(STORAGE_KEY_ACTIVE_DRILL, serialized);
      localStorage.setItem(STORAGE_KEY_ACTIVE_DRILL, serialized);
    }
  } catch {}
};

export const STORAGE_KEY_PYQ_FILTER = 'vocabclash_pyq_filter_preferences_v1';

export interface PyqFilterPreferences {
  category: QuestionCategory | 'mixed';
  exam: ExamType;
  subExams?: ExamType[];
  year?: number | null;
}

export const getStoredPyqFilterPreferences = (): PyqFilterPreferences => {
  if (typeof window !== 'undefined') {
    try {
      const raw = localStorage.getItem(STORAGE_KEY_PYQ_FILTER);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (parsed && (parsed.category || parsed.exam)) {
          const normalized = normalizeSubExamSelection(
            parsed.exam || 'ALL',
            Array.isArray(parsed.subExams) ? parsed.subExams : undefined
          );
          const yearSupported = isYearWiseSupportedForExamSelection(
            normalized.canonicalExam,
            normalized.subExams
          );
          return {
            category: parsed.category || 'mixed',
            exam: normalized.canonicalExam,
            subExams: normalized.subExams,
            year: yearSupported ? parseValidExamYear(parsed.year) : null,
          };
        }
      }
    } catch { /* ignore */ }
  }
  return {
    category: 'mixed',
    exam: 'ALL',
    subExams: [],
    year: null,
  };
};

export const saveStoredPyqFilterPreferences = (prefs: PyqFilterPreferences) => {
  if (typeof window !== 'undefined') {
    try {
      const normalized = normalizeSubExamSelection(prefs.exam, prefs.subExams);
      const safeYear = isYearWiseSupportedForExamSelection(
        normalized.canonicalExam,
        normalized.subExams
      )
        ? parseValidExamYear(prefs.year)
        : null;
      localStorage.setItem(
        STORAGE_KEY_PYQ_FILTER,
        JSON.stringify({
          ...prefs,
          exam: normalized.canonicalExam,
          subExams: normalized.subExams,
          year: safeYear,
        })
      );
    } catch { /* ignore */ }
  }
};

const getTodayStrKey = () => {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
};

const STORAGE_KEY_DAILY_DRILL = 'vocabclash_pyq_daily_progress_v2';

interface DailyDrillProgress {
  date: string;
  questionNumber: number;
  sessionSolvedCount: number;
  streak: number;
}

const getStoredDailyProgress = (): DailyDrillProgress => {
  const today = getTodayStrKey();
  try {
    const raw = localStorage.getItem(STORAGE_KEY_DAILY_DRILL);
    if (raw) {
      const parsed: DailyDrillProgress = JSON.parse(raw);
      if (parsed && parsed.date === today && typeof parsed.questionNumber === 'number') {
        return parsed;
      }
    }
  } catch {}
  return {
    date: today,
    questionNumber: 1,
    sessionSolvedCount: 0,
    streak: 0,
  };
};

const saveDailyProgress = (progress: DailyDrillProgress) => {
  try {
    localStorage.setItem(STORAGE_KEY_DAILY_DRILL, JSON.stringify(progress));
  } catch {}
};

export const PracticeMode: React.FC<PracticeModeProps> = ({
  pyqScore,
  category: categoryProp,
  exam: examProp,
  subExams: subExamsProp,
  year: yearProp,
  onFilterChange,
  onUpdatePyqScore,
  onBookmarkQuestion,
  onOpenAiTutor,
  onOpenStats,
  onBatchComplete,
  onSolveQuestion,
  onPyqAnswered,
  onPyqAdvance,
  onRecordMistake,
  bookmarkedIds,
  isPremium = false,
  isAdmin = false,
  currentUser = null,
  onUserChange,
  customTargetQueue = null,
  customSessionTitle = null,
  customInitialIndex = 0,
  customInitialCorrectCount = 0,
  customBadge = null,
  attemptSource = 'practice',
  onCustomQueueQuestionAnswered,
  onCustomDrillCompleted,
  onRestartCustomDrill,
  onReviewMistakes,
  onExitCustomQueue,
  isActive = true,
  analyticsVisitActive = true,
  showFilterGuidance = false,
  onFilterGuidanceDismissed,
  onStartYearMistakesDrill,
}) => {
  const [category, setCategory] = useState<QuestionCategory | 'mixed'>(() => {
    return categoryProp || getStoredPyqFilterPreferences().category;
  });
  const [exam, setExam] = useState<ExamType>(() => {
    const stored = getStoredPyqFilterPreferences();
    return normalizeSubExamSelection(examProp || stored.exam, subExamsProp !== undefined ? subExamsProp : stored.subExams).canonicalExam;
  });
  const [subExams, setSubExams] = useState<ExamType[]>(() => {
    const stored = getStoredPyqFilterPreferences();
    return normalizeSubExamSelection(examProp || stored.exam, subExamsProp !== undefined ? subExamsProp : stored.subExams).subExams;
  });
  const [selectedYear, setSelectedYear] = useState<number | null>(() => {
    const stored = getStoredPyqFilterPreferences();
    const initialNormalized = normalizeSubExamSelection(
      examProp || stored.exam,
      subExamsProp !== undefined ? subExamsProp : stored.subExams
    );
    if (!isYearWiseSupportedForExamSelection(initialNormalized.canonicalExam, initialNormalized.subExams)) {
      return null;
    }
    return yearProp !== undefined ? parseValidExamYear(yearProp) : parseValidExamYear(stored.year);
  });
  const [yearPoolRevision, setYearPoolRevision] = useState<number>(0);
  const recentYearQuestionIdsRef = useRef<string[]>([]);

  // Strict admin check for inline PYQ editing (never visible to non-admins or guests)
  const canAdminEdit = Boolean(currentUser?.email && isUserAdmin(currentUser.email)) || Boolean(isAdmin && currentUser?.email);
  const [showAdminEditModal, setShowAdminEditModal] = useState<boolean>(false);

  // Guest-to-sign-in conversion flow for PYQ Drill
  const [showGuestPyqModal, setShowGuestPyqModal] = useState<boolean>(false);
  const [guestPyqStats, setGuestPyqStats] = useState<{
    correctCount: number;
    mistakeCount: number;
    accuracy: number;
  }>({ correctCount: 0, mistakeCount: 0, accuracy: 0 });

  const guestPyqSessionCountRef = useRef<number>(
    parseInt(safeGetSessionStorage('vocabclash_guest_pyq_session_count') || '0', 10) || 0
  );
  const guestPyqCorrectCountRef = useRef<number>(
    parseInt(safeGetSessionStorage('vocabclash_guest_pyq_session_correct') || '0', 10) || 0
  );
  const guestPyqMistakeCountRef = useRef<number>(
    parseInt(safeGetSessionStorage('vocabclash_guest_pyq_session_mistakes') || '0', 10) || 0
  );

  // Continuous drill session state - persists across tab switches for today and resets on a new day
  const [questionNumber, setQuestionNumber] = useState<number>(() => getStoredDailyProgress().questionNumber);
  const [sessionSolvedCount, setSessionSolvedCount] = useState<number>(() => getStoredDailyProgress().sessionSolvedCount);
  const [streak, setStreak] = useState<number>(() => getStoredDailyProgress().streak);

  const [recentWordsHistory, setRecentWordsHistory] = useState<string[]>(() => getPersistentSeenWords().slice(-100));

  // Retrieve cached active question to ensure switching tabs does not reset unanswered/active question
  const initialStoredDrill = useMemo(() => {
    return getStoredActiveDrill();
  }, []);

  const [currentQ, setCurrentQ] = useState<Question>(() => {
    if (customTargetQueue && customTargetQueue.length > 0) {
      const resolveCustomItem = (raw: Question): Question | null => {
        const canonical = raw?.id ? questionBankEngine.getCanonicalQuestionById(raw.id) : null;
        if (canonical) {
          return canonical.isHidden ? null : { ...raw, ...canonical };
        }
        return raw.isHidden ? null : raw;
      };
      const startIdx = (
        initialStoredDrill &&
        initialStoredDrill.customSessionTitle === customSessionTitle &&
        typeof initialStoredDrill.customQueueIndex === 'number' &&
        initialStoredDrill.customQueueIndex >= 0 &&
        initialStoredDrill.customQueueIndex < customTargetQueue.length
      )
        ? initialStoredDrill.customQueueIndex
        : Math.min(Math.max(0, customInitialIndex || 0), customTargetQueue.length - 1);

      for (let i = startIdx; i < customTargetQueue.length; i++) {
        const resolved = resolveCustomItem(customTargetQueue[i]);
        if (resolved) return resolved;
      }
      for (let i = 0; i < startIdx; i++) {
        const resolved = resolveCustomItem(customTargetQueue[i]);
        if (resolved) return resolved;
      }
      return customTargetQueue[startIdx];
    }

    const storedPrefs = getStoredPyqFilterPreferences();
    const initialCat = categoryProp || storedPrefs.category;
    const normalizedInit = normalizeSubExamSelection(
      examProp || storedPrefs.exam,
      subExamsProp !== undefined ? subExamsProp : storedPrefs.subExams
    );
    const initialEx = normalizedInit.canonicalExam;
    const initialSubs = normalizedInit.subExams;

    // Never change active question on navigation/tab-switch if it matches current filter,
    // but always resolve the freshest canonical version so edits & hidden flags apply immediately
    if (initialStoredDrill && initialStoredDrill.question && initialStoredDrill.question.id) {
      const canonicalStored = questionBankEngine.getCanonicalQuestionById(initialStoredDrill.question.id) || initialStoredDrill.question;
      if (!canonicalStored.isHidden) {
        const matchesCategory = initialCat === 'mixed' || canonicalStored.category === initialCat;
        const matchesExam = matchesExamFilterSelection(canonicalStored, initialEx, initialSubs);
        if (matchesCategory && matchesExam) {
          return canonicalStored;
        }
      }
    }

    const initHistory = getPersistentSeenWords().slice(-100);
    const newQ = getNextDrillQuestion(initialCat, initialEx, initHistory, initialSubs);
    saveStoredActiveDrill({
      question: newQ,
      selectedOption: null,
      isAnswered: false,
      category: initialCat,
      exam: initialEx,
      subExams: initialSubs,
    });
    return newQ;
  });

  const recordPyqVisitAnswer = usePyqFrictionTracking(
    Boolean(isActive && analyticsVisitActive && !canAdminEdit && !customTargetQueue?.length && attemptSource === 'practice'),
    Boolean(currentQ?.id),
  );

  // Keep state in sync if parent prop changes (e.g. from cloud fetch or global selector)
  useEffect(() => {
    if (categoryProp && categoryProp !== category) {
      setCategory(categoryProp);
      if (categoryProp !== 'mixed' && currentQ?.category !== categoryProp && !customTargetQueue) {
        const nextQ = getNextDrillQuestion(categoryProp, exam, recentWordsHistory, subExams);
        setCurrentQ(nextQ);
        setSelectedOption(null);
        setIsAnswered(false);
        setCountdown(0);
        setIsCountdownPaused(false);
        saveStoredActiveDrill({
          question: nextQ,
          selectedOption: null,
          isAnswered: false,
          category: categoryProp,
          exam,
          subExams,
        });
      }
    }
  }, [categoryProp, category, exam, subExams, currentQ, recentWordsHistory, customTargetQueue]);

  useEffect(() => {
    if (examProp !== undefined || subExamsProp !== undefined) {
      const nextNormalized = normalizeSubExamSelection(
        examProp ?? exam,
        subExamsProp !== undefined ? subExamsProp : subExams
      );
      const examChanged = nextNormalized.canonicalExam !== exam;
      const subsChanged =
        nextNormalized.subExams.length !== subExams.length ||
        nextNormalized.subExams.some((id, idx) => subExams[idx] !== id);

      if (examChanged || subsChanged) {
        setExam(nextNormalized.canonicalExam);
        setSubExams(nextNormalized.subExams);
        // Immediately reset active question if it does not match the new exam / sub-exam filter
        if (!matchesExamFilterSelection(currentQ, nextNormalized.canonicalExam, nextNormalized.subExams)) {
          const nextQ = getNextDrillQuestion(category, nextNormalized.canonicalExam, recentWordsHistory, nextNormalized.subExams);
          setCurrentQ(nextQ);
          setSelectedOption(null);
          setIsAnswered(false);
          setCountdown(0);
          setIsCountdownPaused(false);
          saveStoredActiveDrill({
            question: nextQ,
            selectedOption: null,
            isAnswered: false,
            category,
            exam: nextNormalized.canonicalExam,
            subExams: nextNormalized.subExams,
          });
        }
      }
    }
  }, [examProp, subExamsProp, exam, subExams, category, recentWordsHistory, currentQ]);

  useEffect(() => {
    if (yearProp === undefined) return;
    const normalizedYear = isYearWiseSupportedForExamSelection(exam, subExams)
      ? parseValidExamYear(yearProp)
      : null;
    if (normalizedYear === selectedYear) return;
    setSelectedYear(normalizedYear);
    setPendingYear(normalizedYear);
    if (normalizedYear !== null && !customTargetQueue) {
      const pool = questionBankEngine.getPlayablePool(category);
      const yearPicked = pickNextQuestionForYearPool({
        playablePool: pool,
        category,
        exam,
        subExams,
        year: normalizedYear,
        recentQuestionIds: recentYearQuestionIdsRef.current,
      });
      if (yearPicked) {
        recentYearQuestionIdsRef.current = [...recentYearQuestionIdsRef.current.slice(-20), yearPicked.id];
        setCurrentQ(yearPicked);
        setSelectedOption(null);
        setIsAnswered(false);
        setCountdown(0);
        setIsCountdownPaused(false);
        saveStoredActiveDrill({
          question: yearPicked,
          selectedOption: null,
          isAnswered: false,
          category,
          exam,
          subExams,
        });
      }
    }
  }, [yearProp, exam, subExams, category, selectedYear, customTargetQueue]);

  // Custom targeted coaching drill state
  const validInitialIndex = useMemo(() => {
    if (customTargetQueue && customTargetQueue.length > 0) {
      if (
        initialStoredDrill &&
        initialStoredDrill.customSessionTitle === customSessionTitle &&
        typeof initialStoredDrill.customQueueIndex === 'number' &&
        initialStoredDrill.customQueueIndex >= 0 &&
        initialStoredDrill.customQueueIndex < customTargetQueue.length
      ) {
        return initialStoredDrill.customQueueIndex;
      }
      if (typeof customInitialIndex === 'number') {
        return Math.min(Math.max(0, customInitialIndex), customTargetQueue.length - 1);
      }
    }
    return 0;
  }, [customTargetQueue, customInitialIndex, initialStoredDrill, customSessionTitle]);

  const [customQueueIndex, setCustomQueueIndex] = useState<number>(validInitialIndex);
  const [customQueueResults, setCustomQueueResults] = useState<{ isCorrect: boolean }[]>([]);
  const customResultsRef = useRef<{ isCorrect: boolean }[]>([]);
  const [customDrillCompleted, setCustomDrillCompleted] = useState<boolean>(false);

  // Derived drill metrics (strictly bounded by queue length, e.g. max 100 for SSC Top 100)
  const isSscTop100 = Boolean(
    attemptSource === 'ssc_top100' ||
    (customBadge && (customBadge.includes('SSC TOP 100') || customBadge === 'SSC TOP 100'))
  );

  const isWeakAreasDrill = Boolean(
    attemptSource === 'weak_areas' ||
    (customBadge && (customBadge.includes('WEAK AREAS') || customBadge.includes('TARGETED'))) ||
    (customSessionTitle && customSessionTitle.toLowerCase().includes('weak areas'))
  );

  const totalCustomQuestions = customTargetQueue ? customTargetQueue.length : 0;
  const currentDrillQuestionNum = customTargetQueue && customTargetQueue.length > 0
    ? Math.min(totalCustomQuestions, customQueueIndex + 1)
    : 0;
  const currentDrillSolvedCount = customTargetQueue && customTargetQueue.length > 0
    ? Math.min(totalCustomQuestions, (customInitialIndex || 0) + customQueueResults.length)
    : 0;
  const liveCorrectCount = customTargetQueue && customTargetQueue.length > 0
    ? Math.min(currentDrillSolvedCount, (customInitialCorrectCount || 0) + customQueueResults.filter(r => r.isCorrect).length)
    : 0;
  const liveMistakeCount = Math.max(0, currentDrillSolvedCount - liveCorrectCount);
  const liveRightPercent = currentDrillSolvedCount > 0
    ? Math.round((liveCorrectCount / currentDrillSolvedCount) * 100)
    : 0;
  const liveWrongPercent = currentDrillSolvedCount > 0
    ? Math.round((liveMistakeCount / currentDrillSolvedCount) * 100)
    : 0;
  const drillProgressPercent = totalCustomQuestions > 0
    ? Math.min(100, Math.round((currentDrillSolvedCount / totalCustomQuestions) * 100))
    : 0;

  // Clean, non-repetitive display badge and title for custom drills
  const displayBadge = useMemo(() => {
    if (customBadge) return customBadge;
    if (isSscTop100) return 'SSC TOP 100';
    if (isWeakAreasDrill) return 'WEAK AREAS DRILL';
    return 'TARGETED DRILL';
  }, [customBadge, isSscTop100, isWeakAreasDrill]);

  const displayTitle = useMemo(() => {
    if (!customSessionTitle) {
      if (isSscTop100) return 'SSC Top 100 Drill';
      if (isWeakAreasDrill) return 'Weak Areas Drill';
      return 'Vocab Drill';
    }
    let t = customSessionTitle;
    if (isSscTop100) {
      if (t.startsWith('SSC TOP 100 • ')) {
        t = t.replace('SSC TOP 100 • ', '').trim();
      }
      const lower = t.toLowerCase();
      if (lower.includes('synonyms')) return 'Synonyms Drill';
      if (lower.includes('antonyms')) return 'Antonyms Drill';
      if (lower.includes('one word') || lower.includes('ows')) return 'One Word Substitutions Drill';
      if (lower.includes('idioms')) return 'Idioms & Phrases Drill';
    }
    return t;
  }, [customSessionTitle, isSscTop100, isWeakAreasDrill]);

  const lastCustomQueueRef = useRef<Question[] | null>(null);
  useEffect(() => {
    if (customTargetQueue && customTargetQueue.length > 0 && lastCustomQueueRef.current !== customTargetQueue) {
      lastCustomQueueRef.current = customTargetQueue;
      const startIdx = validInitialIndex;
      setCustomQueueIndex(startIdx);
      setCustomQueueResults([]);
      customResultsRef.current = [];
      setCustomDrillCompleted(false);
      const rawStart = customTargetQueue[startIdx];
      const canonicalStart = rawStart?.id ? questionBankEngine.getCanonicalQuestionById(rawStart.id) : null;
      setCurrentQ(canonicalStart ? { ...rawStart, ...canonicalStart } : rawStart);
      if (!initialStoredDrill || initialStoredDrill.question?.id !== customTargetQueue[startIdx].id) {
        setSelectedOption(null);
        setIsAnswered(false);
      }
    }
  }, [customTargetQueue, validInitialIndex, initialStoredDrill]);

  const questionStartTimeRef = useRef<number>(Date.now());
  const isAdvancingRef = useRef<boolean>(false);
  const [currentReviewState, setCurrentReviewState] = useState<ReviewState | null>(() => 
    currentQ ? questionReviewScheduler.getReviewState(currentQ.memoryKey || currentQ.wordOrPhrase) || null : null
  );

  const [selectedOption, setSelectedOption] = useState<number | null>(() => {
    if (initialStoredDrill && initialStoredDrill.question?.id === currentQ?.id) {
      return initialStoredDrill.selectedOption;
    }
    return null;
  });
  const [isAnswered, setIsAnswered] = useState<boolean>(() => {
    if (initialStoredDrill && initialStoredDrill.question?.id === currentQ?.id) {
      return initialStoredDrill.isAnswered;
    }
    return false;
  });

  // Subscribe to live canonical question edits and initial Firestore sync completion
  useEffect(() => {
    return questionBankEngine.subscribeToQuestionUpdates((evt) => {
      if (!currentQ) return;

      // Handle initial/forced cloud sync completion safely
      if (evt.type === 'sync') {
        const canonical = questionBankEngine.getCanonicalQuestionById(currentQ.id);

        const hasEducationalDiff = (base: Question, next: Question): boolean => (
          (next.updatedAt || 0) > (base.updatedAt || 0) ||
          (next.editVersion || 0) > (base.editVersion || 0) ||
          Boolean(next.manualOverride) !== Boolean(base.manualOverride) ||
          Boolean(next.manuallyVerified) !== Boolean(base.manuallyVerified) ||
          (next.meaning || '') !== (base.meaning || '') ||
          (next.hindiMeaning || '') !== (base.hindiMeaning || '') ||
          (next.correctAnswerMeaning || '') !== (base.correctAnswerMeaning || '') ||
          (next.correctAnswerHindi || '') !== (base.correctAnswerHindi || '') ||
          (next.explanation || '') !== (base.explanation || '') ||
          (next.mnemonic || '') !== (base.mnemonic || '') ||
          (next.exampleSentence || '') !== (base.exampleSentence || '') ||
          (next.rootWordInfo || '') !== (base.rootWordInfo || '') ||
          JSON.stringify(next.optionDetails || null) !== JSON.stringify(base.optionDetails || null)
        );

        // If user already answered before delayed cloud sync finished, refresh ONLY educational
        // fields so corrected meanings/option breakdowns appear immediately WITHOUT changing
        // options, correctIndex, selectedOption, score, or grading.
        if (isAnswered) {
          if (canonical && hasEducationalDiff(currentQ, canonical)) {
            const refreshedAnswered: Question = {
              ...currentQ,
              meaning: canonical.meaning,
              hindiMeaning: canonical.hindiMeaning,
              correctAnswerMeaning: canonical.correctAnswerMeaning,
              correctAnswerHindi: canonical.correctAnswerHindi,
              optionDetails: canonical.optionDetails,
              explanation: canonical.explanation,
              mnemonic: canonical.mnemonic,
              exampleSentence: canonical.exampleSentence,
              rootWordInfo: canonical.rootWordInfo,
              manualOverride: canonical.manualOverride,
              manuallyVerified: canonical.manuallyVerified,
              editVersion: canonical.editVersion,
              lastEditedAt: canonical.lastEditedAt,
              updatedAt: canonical.updatedAt,
            };
            setCurrentQ(refreshedAnswered);
            saveStoredActiveDrill({
              question: refreshedAnswered,
              selectedOption,
              isAnswered: true,
              category,
              exam,
              customSessionTitle,
              customQueueIndex,
            });
          }
          return;
        }

        const isCustomSession = Boolean(customTargetQueue && customTargetQueue.length > 0);

        if (isCustomSession && customTargetQueue) {
          if (canonical?.isHidden) {
            for (let i = customQueueIndex + 1; i < customTargetQueue.length; i++) {
              const cand = customTargetQueue[i];
              const liveCand = cand?.id ? questionBankEngine.getCanonicalQuestionById(cand.id) : null;
              const merged = liveCand ? { ...cand, ...liveCand } : cand;
              if (!merged.isHidden) {
                setCustomQueueIndex(i);
                setCurrentQ(merged);
                saveStoredActiveDrill({
                  question: merged,
                  selectedOption: null,
                  isAnswered: false,
                  category,
                  exam,
                  customSessionTitle,
                  customQueueIndex: i,
                });
                return;
              }
            }
            return;
          }
          if (canonical) {
            const merged = { ...currentQ, ...canonical };
            const hasCanonicalDiff =
              hasEducationalDiff(currentQ, merged) ||
              merged.correctIndex !== currentQ.correctIndex;
            if (hasCanonicalDiff) {
              setCurrentQ(merged);
              saveStoredActiveDrill({
                question: merged,
                selectedOption,
                isAnswered: false,
                category,
                exam,
                customSessionTitle,
                customQueueIndex,
              });
            }
          }
          return;
        }

        // Standard PYQ Drill: if current unanswered question is now hidden or deleted, swap to another eligible question
        if (!canonical || canonical.isHidden) {
          const replacement = getNextDrillQuestion(category, exam, recentWordsHistory, subExams);
          const safeReplacement = !matchesExamFilterSelection(replacement, exam, subExams)
            ? questionBankEngine.getNextDrillQuestion(category, exam, recentWordsHistory, subExams)
            : replacement;
          setCurrentQ(safeReplacement);
          setSelectedOption(null);
          saveStoredActiveDrill({
            question: safeReplacement,
            selectedOption: null,
            isAnswered: false,
            category,
            exam,
            subExams,
          });
          return;
        }

        // If authoritative cloud version has newer or corrected fields, update unanswered card in place
        const hasCanonicalDiff =
          hasEducationalDiff(currentQ, canonical) ||
          canonical.correctIndex !== currentQ.correctIndex;
        if (hasCanonicalDiff) {
          setCurrentQ(canonical);
          saveStoredActiveDrill({
            question: canonical,
            selectedOption,
            isAnswered: false,
            category,
            exam,
            subExams,
          });
        }
        return;
      }

      if (evt.questionId !== currentQ.id) return;
      if (evt.type === 'upsert' || evt.type === 'restore') {
        if (evt.question) {
          setCurrentQ(evt.question);
          saveStoredActiveDrill({
            question: evt.question,
            selectedOption,
            isAnswered,
            category,
            exam,
            subExams,
            customSessionTitle,
            customQueueIndex,
          });
        }
      }
    });
  }, [currentQ, selectedOption, isAnswered, category, exam, subExams, customTargetQueue, customSessionTitle, customQueueIndex, recentWordsHistory]);
  const [flyItems, setFlyItems] = useState<VaultFlyItem[]>([]);
  const [showAllOptionBreakdown, setShowAllOptionBreakdown] = useState<boolean>(() => {
    if (typeof window === 'undefined') return false;
    try {
      return localStorage.getItem('vocabclash_pyq_show_option_explanations_v1') === 'true';
    } catch {
      return false;
    }
  });
  const handleToggleOptionBreakdown = () => {
    setShowAllOptionBreakdown((prev) => {
      const next = !prev;
      try {
        localStorage.setItem('vocabclash_pyq_show_option_explanations_v1', String(next));
      } catch {}
      return next;
    });
  };
  const [showReportModal, setShowReportModal] = useState<boolean>(false);
  const [showSupportModal, setShowSupportModal] = useState<boolean>(false);
  const [showSrsInfoModal, setShowSrsInfoModal] = useState<boolean>(false);
  const [isFilterOpen, setIsFilterOpen] = useState<boolean>(false);
  const [pendingCategory, setPendingCategory] = useState<QuestionCategory | 'mixed'>(category);
  const [pendingExam, setPendingExam] = useState<ExamType>(exam);
  const [pendingSubExams, setPendingSubExams] = useState<ExamType[]>(subExams);
  const [isAppliedAnimation, setIsAppliedAnimation] = useState<boolean>(false);
  const [pendingYear, setPendingYear] = useState<number | null>(selectedYear);
  const filterPopoverRef = useRef<HTMLDivElement | null>(null);

  // Recompute cache-only year pools on canonical edits/syncs & local attempt updates (zero Firestore calls)
  useEffect(() => {
    const unsubBank = questionBankEngine.subscribeToQuestionUpdates(() => {
      setYearPoolRevision((prev) => prev + 1);
    });
    const onStatsUpdated = () => {
      setYearPoolRevision((prev) => prev + 1);
    };
    window.addEventListener('user-stats-updated', onStatsUpdated);
    return () => {
      unsubBank();
      window.removeEventListener('user-stats-updated', onStatsUpdated);
    };
  }, []);

  const isYearWiseSupported = useMemo(
    () => isYearWiseSupportedForExamSelection(exam, subExams),
    [exam, subExams]
  );

  const isPendingYearWiseSupported = useMemo(
    () => isYearWiseSupportedForExamSelection(pendingExam, pendingSubExams),
    [pendingExam, pendingSubExams]
  );

  const yearWiseSummary = useMemo(() => {
    if (!isYearWiseSupported) return null;
    const pool = questionBankEngine.getPlayablePool(category);
    return computeYearWisePyqSummary({
      playablePool: pool,
      category,
      exam,
      subExams,
      selectedYear,
    });
  }, [isYearWiseSupported, category, exam, subExams, selectedYear, yearPoolRevision]);

  const pendingYearSummary = useMemo(() => {
    if (!isFilterOpen || !isPendingYearWiseSupported) return null;
    const pool = questionBankEngine.getPlayablePool(pendingCategory);
    return computeYearWisePyqSummary({
      playablePool: pool,
      category: pendingCategory,
      exam: pendingExam,
      subExams: pendingSubExams,
      selectedYear: pendingYear,
    });
  }, [isFilterOpen, isPendingYearWiseSupported, pendingCategory, pendingExam, pendingSubExams, pendingYear, yearPoolRevision]);

  // Clear active & pending year filter safely whenever switching to an unsupported/mixed selection
  // or when hidden/deleted questions remove that year from the cached pool.
  useEffect(() => {
    if (!isYearWiseSupported) {
      if (selectedYear !== null) {
        setSelectedYear(null);
        setPendingYear(null);
        saveStoredPyqFilterPreferences({ category, exam, subExams, year: null });
      }
      return;
    }
    if (
      selectedYear !== null &&
      yearWiseSummary &&
      yearWiseSummary.availableYears.length > 0 &&
      !yearWiseSummary.availableYears.includes(selectedYear)
    ) {
      setSelectedYear(null);
      saveStoredPyqFilterPreferences({ category, exam, subExams, year: null });
    }
  }, [isYearWiseSupported, selectedYear, yearWiseSummary, category, exam, subExams]);

  // Click outside to dismiss filter dropdown
  useEffect(() => {
    const handleClickOutside = (e: MouseEvent) => {
      if (filterPopoverRef.current && !filterPopoverRef.current.contains(e.target as Node)) {
        setIsFilterOpen(false);
      }
    };
    if (isFilterOpen) {
      document.addEventListener('mousedown', handleClickOutside);
    }
    return () => {
      document.removeEventListener('mousedown', handleClickOutside);
    };
  }, [isFilterOpen]);

  const hasFiredPracticeStartRef = useRef<boolean>(false);
  const batchCorrectCountRef = useRef<number>(0);
  const [hasEngagedSession, setHasEngagedSession] = useState<boolean>(false);

  // Reset engagement tracking whenever user switches away from the Practice tab
  useEffect(() => {
    if (!isActive) {
      setHasEngagedSession(false);
    }
  }, [isActive]);

  // Keep Study Break protected-activity flag synced while actively solving an unanswered question, custom drill, or drill modal
  useEffect(() => {
    const inActiveCustomQueue = Boolean(customTargetQueue && customTargetQueue.length > 0 && !customDrillCompleted);
    const hasOpenSubModal = showGuestPyqModal || showReportModal || showSupportModal || showAdminEditModal || showSrsInfoModal;
    const midActiveQuestion = Boolean(hasEngagedSession && currentQ && !isAnswered);
    const shouldProtect = Boolean(isActive && (inActiveCustomQueue || hasOpenSubModal || midActiveQuestion));
    setProtectedActivity('practice_active_question', shouldProtect);
    return () => {
      setProtectedActivity('practice_active_question', false);
    };
  }, [
    isActive,
    customTargetQueue,
    customDrillCompleted,
    showGuestPyqModal,
    showReportModal,
    showSupportModal,
    showAdminEditModal,
    showSrsInfoModal,
    hasEngagedSession,
    currentQ,
    isAnswered,
  ]);

  // Auto-advance countdown timer settings (0 = off, 3, 5, 8 seconds)
  const [autoAdvanceSec, setAutoAdvanceSec] = useState<number>(() => {
    const saved = safeGetLocalStorage('vocabclash_pyq_autonext');
    return saved !== null ? Number(saved) : 0;
  });
  const [countdown, setCountdown] = useState<number>(0);
  const [isCountdownPaused, setIsCountdownPaused] = useState<boolean>(false);

  const handleSetAutoAdvance = (sec: number) => {
    setAutoAdvanceSec(sec);
    safeSetLocalStorage('vocabclash_pyq_autonext', String(sec));
    if (sec === 0) {
      setCountdown(0);
    } else if (isAnswered) {
      setCountdown(sec);
    }
  };

  // Overall scheduler summary for top stats
  const [schedulerStats, setSchedulerStats] = useState(() => questionReviewScheduler.getStats());

  // Keep review state updated for the current question
  useEffect(() => {
    if (currentQ) {
      questionStartTimeRef.current = Date.now();
      setCurrentReviewState(questionReviewScheduler.getReviewState(currentQ.memoryKey || currentQ.wordOrPhrase) || null);
      setIsCountdownPaused(false);
      isAdvancingRef.current = false;
    }
  }, [currentQ]);

  // Auto-advance countdown timer when question is answered (clean interval + single-trigger timeout)
  useEffect(() => {
    if (!isActive || !isAnswered || autoAdvanceSec <= 0 || isCountdownPaused) {
      setCountdown(0);
      return;
    }

    setCountdown(autoAdvanceSec);

    // Visual countdown ticker (strictly UI-only, no side effects in state updater)
    const intervalId = setInterval(() => {
      setCountdown(prev => {
        if (prev <= 1) {
          clearInterval(intervalId);
          return 0;
        }
        return prev - 1;
      });
    }, 1000);

    // Dedicated single-shot advance timer
    const timeoutId = setTimeout(() => {
      handleNextQuestion();
    }, autoAdvanceSec * 1000);

    return () => {
      clearInterval(intervalId);
      clearTimeout(timeoutId);
    };
  }, [isActive, isAnswered, autoAdvanceSec, isCountdownPaused, currentQ?.id]);

  // Desktop keyboard controls (1-4 for options, S/B for bookmark, Space/Enter/N for Next question)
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

      if (!isActive) return;
      if (showReportModal || showSupportModal || showAdminEditModal) return;

      // Bookmark shortcut
      if (e.key === 's' || e.key === 'S' || e.key === 'b' || e.key === 'B') {
        e.preventDefault();
        handleToggleBookmark();
        return;
      }

      if (!isAnswered && currentQ) {
        if (e.key === '1' || e.key === 'a' || e.key === 'A') {
          handleSelectOption(0);
        } else if (e.key === '2' || e.key === 'b' || e.key === 'B') {
          handleSelectOption(1);
        } else if (e.key === '3' || e.key === 'c' || e.key === 'C') {
          handleSelectOption(2);
        } else if (e.key === '4' || e.key === 'd' || e.key === 'D') {
          handleSelectOption(3);
        }
      } else if (isAnswered) {
        if (e.key === ' ' || e.key === 'Enter' || e.key === 'n' || e.key === 'N' || e.key === 'ArrowRight') {
          e.preventDefault();
          handleNextQuestion();
        }
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isActive, isAnswered, currentQ, showReportModal, showSupportModal, showAdminEditModal, bookmarkedIds]);

  const handleApplyFilter = (
    newCat: QuestionCategory | 'mixed',
    newExam: ExamType,
    newSubExams?: ExamType[],
    newYear?: number | null
  ) => {
    soundManager.playTap();
    const normalized = normalizeSubExamSelection(newExam, newSubExams);
    const targetYearSupported = isYearWiseSupportedForExamSelection(
      normalized.canonicalExam,
      normalized.subExams
    );
    const resolvedYear = !targetYearSupported
      ? null
      : newYear !== undefined
      ? parseValidExamYear(newYear)
      : selectedYear;

    // Validate resolvedYear exists in the target cached pool (never fabricate empty years)
    let effectiveYear: number | null = resolvedYear;
    if (effectiveYear !== null) {
      const checkPool = questionBankEngine.getPlayablePool(newCat);
      const checkSummary = computeYearWisePyqSummary({
        playablePool: checkPool,
        category: newCat,
        exam: normalized.canonicalExam,
        subExams: normalized.subExams,
        selectedYear: effectiveYear,
      });
      if (!checkSummary.availableYears.includes(effectiveYear)) {
        effectiveYear = null;
      }
    }

    setCategory(newCat);
    setExam(normalized.canonicalExam);
    setSubExams(normalized.subExams);
    setSelectedYear(effectiveYear);
    if (!targetYearSupported) {
      setPendingYear(null);
    }
    saveStoredPyqFilterPreferences({
      category: newCat,
      exam: normalized.canonicalExam,
      subExams: normalized.subExams,
      year: effectiveYear,
    });
    if (onFilterChange) {
      onFilterChange(newCat, normalized.canonicalExam, normalized.subExams, effectiveYear);
    }
    if (customTargetQueue && onExitCustomQueue) {
      const allMatch = customTargetQueue.every(q =>
        matchesExamFilterSelection(q, normalized.canonicalExam, normalized.subExams)
      );
      if (!allMatch) {
        onExitCustomQueue();
      }
    }
    hasFiredPracticeStartRef.current = false;
    batchCorrectCountRef.current = 0;

    let nextQ: Question;
    if (effectiveYear !== null) {
      const pool = questionBankEngine.getPlayablePool(newCat);
      const yearPicked = pickNextQuestionForYearPool({
        playablePool: pool,
        category: newCat,
        exam: normalized.canonicalExam,
        subExams: normalized.subExams,
        year: effectiveYear,
        recentQuestionIds: recentYearQuestionIdsRef.current,
      });
      if (yearPicked) {
        recentYearQuestionIdsRef.current = [...recentYearQuestionIdsRef.current.slice(-20), yearPicked.id];
        nextQ = yearPicked;
      } else {
        nextQ = getNextDrillQuestion(newCat, normalized.canonicalExam, recentWordsHistory, normalized.subExams);
      }
    } else {
      nextQ = getNextDrillQuestion(newCat, normalized.canonicalExam, recentWordsHistory, normalized.subExams);
    }

    setCurrentQ(nextQ);
    setSelectedOption(null);
    setIsAnswered(false);
    setCountdown(0);
    setIsCountdownPaused(false);
    saveStoredActiveDrill({
      question: nextQ,
      selectedOption: null,
      isAnswered: false,
      category: newCat,
      exam: normalized.canonicalExam,
      subExams: normalized.subExams,
    });
  };

  const handleSelectOption = (idx: number) => {
    if (isAnswered || !currentQ) return;
    recordPyqVisitAnswer();
    setHasEngagedSession(true);
    setSelectedOption(idx);
    setIsAnswered(true);

    saveStoredActiveDrill({
      question: currentQ,
      selectedOption: idx,
      isAnswered: true,
      category,
      exam,
      subExams,
      customSessionTitle,
      customQueueIndex,
    });

    if (onSolveQuestion) {
      onSolveQuestion();
    }
    if (onPyqAnswered && currentQ) {
      onPyqAnswered(currentQ);
    }

    const elapsedMs = Date.now() - questionStartTimeRef.current;
    const isCorrect = idx === currentQ.correctIndex;

    // GA4 Core Event Parameters
    const isTop100 = Boolean(
      attemptSource === 'ssc_top100' ||
      (customSessionTitle && customSessionTitle.includes('SSC TOP 100')) ||
      (customBadge && customBadge.includes('SSC'))
    );
    const isDailySprint = attemptSource === 'daily_sprint' || Boolean(customSessionTitle && customSessionTitle.includes('Daily Sprint'));
    const currentPracticeType: PracticeType = isTop100 ? 'ssc_top100' : isDailySprint ? 'daily_sprint' : 'pyq_drill';
    const currentAnalyticsCat = normalizeAnalyticsCategory(currentQ.category || category);
    const currentAnalyticsExam = normalizeAnalyticsExamFamily((currentQ as any)?.examTag || exam);

    // 1. GA4: practice_start (fired once when user genuinely starts answering the practice session)
    if (!hasFiredPracticeStartRef.current) {
      hasFiredPracticeStartRef.current = true;
      trackPracticeStart({
        practice_type: currentPracticeType,
        category: currentAnalyticsCat,
        exam_family: currentAnalyticsExam,
      });
    }

    // 2. GA4: question_answered (fired for every submitted answer with non-PII metadata)
    trackQuestionAnswered({
      practice_type: currentPracticeType,
      category: currentAnalyticsCat,
      exam_family: currentAnalyticsExam,
      correct: isCorrect,
    });

    if (isCorrect) {
      batchCorrectCountRef.current += 1;
    }

    // Track results for custom coaching session
    if (customTargetQueue && customTargetQueue.length > 0) {
      const nextResults = [...customResultsRef.current, { isCorrect }];
      customResultsRef.current = nextResults;
      setCustomQueueResults(nextResults);
      if (onCustomQueueQuestionAnswered) {
        onCustomQueueQuestionAnswered(currentQ, isCorrect, customQueueIndex);
      }
    }

    // Record spaced repetition attempt in adaptive scheduler
    const updatedRecord = questionReviewScheduler.recordAttempt(currentQ, isCorrect, elapsedMs);
    setCurrentReviewState(updatedRecord);
    setSchedulerStats(questionReviewScheduler.getStats());

    // Add to session word history
    setRecentWordsHistory(prev => [...prev.slice(-50), currentQ.wordOrPhrase]);
    const nextSolvedCount = sessionSolvedCount + 1;
    setSessionSolvedCount(nextSolvedCount);

    // Non-logged-in guest tracking for 10-question milestone prompt
    if (!currentUser) {
      guestPyqSessionCountRef.current += 1;
      if (isCorrect) {
        guestPyqCorrectCountRef.current += 1;
      } else {
        guestPyqMistakeCountRef.current += 1;
      }
      try {
        sessionStorage.setItem('vocabclash_guest_pyq_session_count', String(guestPyqSessionCountRef.current));
        sessionStorage.setItem('vocabclash_guest_pyq_session_correct', String(guestPyqCorrectCountRef.current));
        sessionStorage.setItem('vocabclash_guest_pyq_session_mistakes', String(guestPyqMistakeCountRef.current));
      } catch {}

      if (guestPyqSessionCountRef.current === 10) {
        const c = guestPyqCorrectCountRef.current;
        const m = guestPyqMistakeCountRef.current;
        const acc = Math.round((c / 10) * 100);
        setGuestPyqStats({ correctCount: c, mistakeCount: m, accuracy: acc });
        trackGuestPyq10Completed({ correctCount: c, mistakeCount: m, accuracy: acc });
      }
    }

    // 3. GA4: 10-Question Milestone PYQ session completion (if not in a custom bounded queue)
    if (!customTargetQueue && nextSolvedCount % 10 === 0) {
      const correctInBatch = batchCorrectCountRef.current;
      trackPracticeComplete({
        practice_type: 'pyq_drill',
        questions_answered: 10,
        correct_count: correctInBatch,
        accuracy: Math.round((correctInBatch / 10) * 100),
      });
      batchCorrectCountRef.current = 0;
    }

    // Record in global daily stats & accuracy manager
    recordQuestionAttempt({
      isCorrect,
      responseTimeMs: elapsedMs,
      category: currentQ.category,
      pyqPoints: isCorrect ? 10 : -2,
      questionId: currentQ.id,
      conceptKey: currentQ.wordOrPhrase || currentQ.memoryKey,
      source: (attemptSource || 'practice') as AttemptSource,
    });

    const nextStreak = isCorrect ? streak + 1 : 0;
    if (isCorrect) {
      soundManager.playCorrect();
      setStreak(nextStreak);
      onUpdatePyqScore(10);
    } else {
      soundManager.playWrong();
      setStreak(0);
      onUpdatePyqScore(-2);
      if (onRecordMistake) {
        onRecordMistake(currentQ);
      }
    }

    saveDailyProgress({
      date: getTodayStrKey(),
      questionNumber: questionNumber,
      sessionSolvedCount: nextSolvedCount,
      streak: nextStreak,
    });
  };

  const proceedWithNextQuestion = () => {
    isAdvancingRef.current = true;
    soundManager.playTap();
    
    // Batch interval ad trigger (every 15 questions solved)
    if ((sessionSolvedCount + 1) % 15 === 0 && onBatchComplete) {
      onBatchComplete();
    }

    if (onPyqAdvance) {
      onPyqAdvance();
    }

    // Handle Custom Targeted Coaching Queue if active and matches current exam filter
    if (customTargetQueue && customTargetQueue.length > 0 && customTargetQueue.every(q => matchesExamFilterSelection(q, exam, subExams))) {
      // Find next non-hidden question in customTargetQueue while overlaying saved canonical corrections
      let nextIdx = customQueueIndex + 1;
      let resolvedNextQ: Question | null = null;
      while (nextIdx < customTargetQueue.length) {
        const rawCandidate = customTargetQueue[nextIdx];
        const canonicalCandidate = rawCandidate?.id
          ? questionBankEngine.getCanonicalQuestionById(rawCandidate.id)
          : null;
        const mergedCandidate = canonicalCandidate ? { ...rawCandidate, ...canonicalCandidate } : rawCandidate;
        if (!mergedCandidate.isHidden) {
          resolvedNextQ = mergedCandidate;
          break;
        }
        nextIdx++;
      }

      if (nextIdx >= customTargetQueue.length || !resolvedNextQ) {
        setCustomDrillCompleted(true);
        const isTop100 = Boolean(
          attemptSource === 'ssc_top100' ||
          (customSessionTitle && customSessionTitle.includes('SSC TOP 100')) ||
          (customBadge && customBadge.includes('SSC'))
        );
        const isDailySprint = attemptSource === 'daily_sprint' || Boolean(customSessionTitle && customSessionTitle.includes('Daily Sprint'));
        const total = customResultsRef.current.length;
        const correctCount = customResultsRef.current.filter(r => r.isCorrect).length;
        const accuracy = Math.round((correctCount / Math.max(1, total)) * 100);

        // GA4: practice_complete for custom sessions (Daily sprint or AI mentor drill)
        if (!isTop100) {
          trackPracticeComplete({
            practice_type: isDailySprint ? 'daily_sprint' : 'pyq_drill',
            questions_answered: total,
            correct_count: correctCount,
            accuracy,
          });
        }

        if (onCustomDrillCompleted) {
          onCustomDrillCompleted(customResultsRef.current);
        }
        saveStoredActiveDrill(null);
        setTimeout(() => {
          isAdvancingRef.current = false;
        }, 300);
        return;
      }
      setCustomQueueIndex(nextIdx);
      setCurrentQ(resolvedNextQ);
      setSelectedOption(null);
      setIsAnswered(false);
      setCountdown(0);
      setIsCountdownPaused(false);
      saveStoredActiveDrill({
        question: resolvedNextQ,
        selectedOption: null,
        isAnswered: false,
        category,
        exam,
        customSessionTitle,
        customQueueIndex: nextIdx,
      });
      setTimeout(() => {
        isAdvancingRef.current = false;
      }, 400);
      return;
    }

    // Pull next question strictly inside selected year pool when active on supported exams, otherwise keep existing adaptive PYQ selection
    let safeQ: Question;
    if (isYearWiseSupported && selectedYear !== null) {
      const pool = questionBankEngine.getPlayablePool(category);
      const yearPicked = pickNextQuestionForYearPool({
        playablePool: pool,
        category,
        exam,
        subExams,
        year: selectedYear,
        recentQuestionIds: [...recentYearQuestionIdsRef.current, currentQ.id],
      });
      if (yearPicked) {
        recentYearQuestionIdsRef.current = [...recentYearQuestionIdsRef.current.slice(-20), yearPicked.id];
        safeQ = yearPicked;
      } else {
        const nextQ = getNextDrillQuestion(category, exam, [...recentWordsHistory, currentQ.wordOrPhrase], subExams);
        safeQ = !matchesExamFilterSelection(nextQ, exam, subExams)
          ? questionBankEngine.getNextDrillQuestion(category, exam, recentWordsHistory, subExams)
          : nextQ;
      }
    } else {
      const nextQ = getNextDrillQuestion(category, exam, [...recentWordsHistory, currentQ.wordOrPhrase], subExams);
      safeQ = !matchesExamFilterSelection(nextQ, exam, subExams)
        ? questionBankEngine.getNextDrillQuestion(category, exam, recentWordsHistory, subExams)
        : nextQ;
    }
    setCurrentQ(safeQ);
    
    setQuestionNumber(prev => {
      const nextNum = prev + 1;
      saveDailyProgress({
        date: getTodayStrKey(),
        questionNumber: nextNum,
        sessionSolvedCount: sessionSolvedCount,
        streak: streak,
      });
      return nextNum;
    });

    setSelectedOption(null);
    setIsAnswered(false);
    setCountdown(0);
    setIsCountdownPaused(false);
    saveStoredActiveDrill({
      question: safeQ,
      selectedOption: null,
      isAnswered: false,
      category,
      exam,
      subExams,
    });

    setTimeout(() => {
      isAdvancingRef.current = false;
    }, 400);
  };

  const handleNextQuestion = () => {
    if (isAdvancingRef.current) return;

    // Check if non-logged-in guest completed 10 questions and hasn't seen the prompt yet
    const promptAlreadyShown = safeGetLocalStorage('guestPyqSignupPromptShown') === 'true';
    if (!currentUser && guestPyqSessionCountRef.current >= 10 && !promptAlreadyShown) {
      setIsCountdownPaused(true);
      setShowGuestPyqModal(true);
      trackGuestPyqSignupPromptView();
      return;
    }

    proceedWithNextQuestion();
  };

  const handleGuestPyqModalClose = () => {
    try {
      localStorage.setItem('guestPyqSignupPromptShown', 'true');
    } catch {}
    trackGuestPyqSignupPromptClose();
    setShowGuestPyqModal(false);
    setIsCountdownPaused(false);
    proceedWithNextQuestion();
  };

  const handleGuestPyqModalSuccess = (user: FirebaseUser) => {
    try {
      localStorage.setItem('guestPyqSignupPromptShown', 'true');
    } catch {}
    trackGuestSignupComplete('pyq');
    if (onUserChange) onUserChange(user);
    setShowGuestPyqModal(false);
    setIsCountdownPaused(false);
    proceedWithNextQuestion();
  };

  const handleToggleBookmark = (e?: React.MouseEvent<HTMLElement> | React.TouchEvent<HTMLElement>) => {
    if (!currentQ) return;

    // Detect click / tap coordinates for the letter flight origin
    let startX = typeof window !== 'undefined' ? window.innerWidth * 0.75 : 200;
    let startY = 120;

    if (e && 'clientX' in e && e.clientX && e.clientY) {
      startX = e.clientX;
      startY = e.clientY;
    } else if (e && 'touches' in e && e.touches && e.touches[0]) {
      startX = e.touches[0].clientX;
      startY = e.touches[0].clientY;
    } else if (typeof document !== 'undefined') {
      const btn = document.querySelector('#pyq-save-button, #pyq-explanation-save-button');
      if (btn) {
        const rect = btn.getBoundingClientRect();
        startX = rect.left + rect.width / 2;
        startY = rect.top + rect.height / 2;
      }
    }

    onBookmarkQuestion(currentQ);
    const alreadyBookmarked = bookmarkedIds.includes(currentQ.id);
    const nextSaved = !alreadyBookmarked;
    questionReviewScheduler.setSavedStatus(currentQ.memoryKey || currentQ.wordOrPhrase, nextSaved);

    // Audio & Haptic feedback
    if (nextSaved) {
      soundManager.playWhoosh();
    } else {
      soundManager.playUnsave();
    }

    const cleanWord = (currentQ.wordOrPhrase || 'Question').replace(/^["']+|["']+$/g, '').trim();
    const newFlyItem: VaultFlyItem = {
      id: `${currentQ.id}-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      startX,
      startY,
      word: cleanWord,
      isSave: nextSaved,
    };

    setFlyItems(prev => [...prev, newFlyItem]);
  };

  const isBookmarked = currentQ ? bookmarkedIds.includes(currentQ.id) : false;

  // Compute detailed breakdowns for all 4 options using option-keyed canonical resolver (zero placeholders, safe on shuffled options & antonyms)
  const optionDetails: OptionDetail[] = useMemo(() => {
    if (!currentQ) return [];
    return resolveQuestionOptionDetails(currentQ);
  }, [currentQ]);

  // Guaranteed educational fields resolution with disambiguated word & option meanings
  const eduDetails = useMemo(() => {
    if (!currentQ) return null;
    return resolveCardEducation(currentQ);
  }, [currentQ]);

  return (
    <div className="p-3.5 sm:p-5 lg:p-6 space-y-4 pb-8 max-w-4xl mx-auto w-full">
      {/* Smooth Flying Letter Whoosh Animation into Vault */}
      <VaultFlyAnimation
        items={flyItems}
        onComplete={(id) => setFlyItems(prev => prev.filter(item => item.id !== id))}
      />

      {/* Custom Coaching Drill Completion Summary */}
      {customDrillCompleted ? (
        isSscTop100 ? (
          <div className="bg-white dark:bg-[#111318] border border-[#E5E0D8] dark:border-[#8A4423] rounded-3xl p-6 sm:p-8 text-center space-y-5 shadow-md dark:shadow-none">
            <div className="w-20 h-20 rounded-2xl bg-[#FEF3C7] text-[#B45309] dark:bg-[#3A190A] dark:border dark:border-[#8A4423] dark:text-[#FBBF24] mx-auto flex items-center justify-center shadow-sm dark:shadow-none">
              <Trophy className="w-10 h-10 stroke-[2.2]" />
            </div>
            <div className="space-y-1.5">
              <div className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-black tracking-wider uppercase bg-[#FEF3C7] border border-[#FDE68A] text-[#B45309] dark:bg-[#2E2008] dark:border-[#92400E] dark:text-[#FBBF24]">
                <Flame className="w-3.5 h-3.5 fill-[#D97706] dark:fill-[#FBBF24]" />
                SSC TOP 100 DRILL COMPLETED
              </div>
              <h3 className="text-2xl sm:text-3xl font-daybreak-serif font-bold text-[#111318] dark:text-white">
                {customSessionTitle || 'Top 100 Drill Completed'}
              </h3>
              <p className="text-xs sm:text-sm text-[#374151] dark:text-[#9CA3AF] max-w-md mx-auto">
                You've solved all 100 high-frequency questions from TCS & Eduquity exam shifts.
              </p>
            </div>

            {/* Performance Grid with Right %, Wrong %, Solved */}
            <div className="grid grid-cols-3 gap-2.5 sm:gap-3 max-w-md mx-auto">
              <div className="bg-[#F0FDFA] dark:bg-[#0D2C28] border border-[#5EEAD4] dark:border-[#14B8A6] p-3 rounded-2xl">
                <div className="text-[11px] font-bold text-[#0F766E] dark:text-[#2DD4BF] uppercase tracking-wider flex items-center justify-center gap-1">
                  <CheckCircle2 className="w-3.5 h-3.5" />
                  Right %
                </div>
                <div className="text-xl sm:text-2xl font-daybreak-mono font-black text-[#0F766E] dark:text-[#2DD4BF] mt-1 tabular-nums">
                  {liveRightPercent}%
                </div>
                <div className="text-[11px] font-semibold text-[#003733] dark:text-[#D1D5DB] mt-0.5">
                  {liveCorrectCount} Correct
                </div>
              </div>

              <div className="bg-[#FEF2F2] dark:bg-[#331517] border border-[#FCA5A5] dark:border-[#DC2626] p-3 rounded-2xl">
                <div className="text-[11px] font-bold text-[#B91C1C] dark:text-[#F87171] uppercase tracking-wider flex items-center justify-center gap-1">
                  <XCircle className="w-3.5 h-3.5" />
                  Wrong %
                </div>
                <div className="text-xl sm:text-2xl font-daybreak-mono font-black text-[#B91C1C] dark:text-[#F87171] mt-1 tabular-nums">
                  {liveWrongPercent}%
                </div>
                <div className="text-[11px] font-semibold text-[#93000A] dark:text-[#D1D5DB] mt-0.5">
                  {liveMistakeCount} Wrong
                </div>
              </div>

              <div className="bg-[#FEF3C7] dark:bg-[#2E2008] border border-[#FDE68A] dark:border-[#92400E] p-3 rounded-2xl">
                <div className="text-[11px] font-bold text-[#B45309] dark:text-[#FBBF24] uppercase tracking-wider flex items-center justify-center gap-1">
                  <Award className="w-3.5 h-3.5" />
                  Solved
                </div>
                <div className="text-xl sm:text-2xl font-daybreak-mono font-black text-[#C2410C] dark:text-[#FBBF24] mt-1 tabular-nums">
                  100/100
                </div>
                <div className="text-[11px] font-semibold text-[#78350F] dark:text-[#D1D5DB] mt-0.5">
                  +{liveCorrectCount * 10 - liveMistakeCount * 2} pts
                </div>
              </div>
            </div>

            {/* Action Buttons */}
            <div className="flex flex-col sm:flex-row items-center justify-center gap-3 pt-2 max-w-md mx-auto">
              <button
                onClick={() => {
                  soundManager.playTap();
                  if (onRestartCustomDrill) {
                    onRestartCustomDrill();
                  } else {
                    setCustomDrillCompleted(false);
                    setCustomQueueIndex(0);
                    setCustomQueueResults([]);
                    customResultsRef.current = [];
                    if (customTargetQueue && customTargetQueue.length > 0) {
                      setCurrentQ(customTargetQueue[0]);
                      setSelectedOption(null);
                      setIsAnswered(false);
                    }
                  }
                }}
                className="w-full sm:w-auto px-5 py-2.5 rounded-xl bg-[#F3EFE9] hover:bg-[#EAE3D8] text-[#111318] border border-[#E5E0D8] dark:bg-[#181B22] dark:hover:bg-[#222630] dark:text-white font-bold text-xs dark:border-[#272B36] transition-all flex items-center justify-center gap-1.5 cursor-pointer"
              >
                <RotateCcw className="w-3.5 h-3.5 text-[#C2410C] dark:text-[#FB923C]" />
                Start Again
              </button>

              {liveMistakeCount > 0 && onReviewMistakes && (
                <button
                  onClick={() => {
                    soundManager.playTap();
                    onReviewMistakes();
                  }}
                  className="w-full sm:w-auto px-5 py-2.5 rounded-xl bg-[#FEF2F2] hover:bg-[#FEE2E2] border border-[#FCA5A5] text-[#B91C1C] dark:bg-[#331517] dark:hover:bg-[#441A1D] dark:border-[#DC2626] dark:text-[#F87171] font-bold text-xs transition-all flex items-center justify-center gap-1.5 cursor-pointer"
                >
                  <BookOpen className="w-3.5 h-3.5" />
                  Review Mistakes
                </button>
              )}

              {onExitCustomQueue && (
                <button
                  onClick={() => {
                    soundManager.playTap();
                    onExitCustomQueue();
                  }}
                  className="w-full sm:w-auto px-5 py-2.5 rounded-xl bg-[#C2410C] hover:bg-[#9A3412] text-white dark:bg-[#C2410C] dark:hover:bg-[#D94E14] dark:text-white font-bold text-xs shadow-sm dark:shadow-none transition-all flex items-center justify-center gap-1 cursor-pointer"
                >
                  Arena Home
                  <ChevronRight className="w-3.5 h-3.5" />
                </button>
              )}
            </div>
          </div>
        ) : (
          <div className="bg-white dark:bg-[#111318] border border-[#E5E0D8] dark:border-[#272B36] rounded-3xl p-6 sm:p-8 text-center space-y-5 shadow-md dark:shadow-none">
            <div className="w-16 h-16 rounded-2xl bg-[#F3E8FF] border border-[#E9D5FF] text-[#6D28D9] dark:bg-[#3A190A] dark:border-[#8A4423] dark:text-[#FB923C] mx-auto flex items-center justify-center">
              <Sparkles className="w-8 h-8" />
            </div>
            <div className="space-y-1.5">
              <div className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-black tracking-wider uppercase bg-[#F3E8FF] border border-[#E9D5FF] text-[#6D28D9] dark:bg-[#3A190A] dark:border-[#8A4423] dark:text-[#FB923C]">
                <Target className="w-3.5 h-3.5 text-[#6D28D9] dark:text-[#FB923C]" />
                {displayBadge} COMPLETED
              </div>
              <h3 className="text-xl sm:text-2xl font-daybreak-serif font-bold text-[#111318] dark:text-white">
                {displayTitle || 'Targeted Coaching Drill Complete!'}
              </h3>
              <p className="text-xs sm:text-sm text-[#374151] dark:text-[#9CA3AF] max-w-md mx-auto">
                You've successfully completed this targeted weak areas session. Spaced repetition memory levels and category accuracy have been refreshed.
              </p>
            </div>
            <div className="grid grid-cols-3 gap-2.5 sm:gap-3 max-w-md mx-auto">
              <div className="bg-[#F0FDFA] dark:bg-[#0D2C28] border border-[#5EEAD4] dark:border-[#14B8A6] p-3 rounded-2xl">
                <div className="text-[11px] font-bold text-[#0F766E] dark:text-[#2DD4BF] uppercase tracking-wider flex items-center justify-center gap-1">
                  <CheckCircle2 className="w-3.5 h-3.5" />
                  Right %
                </div>
                <div className="text-xl sm:text-2xl font-daybreak-mono font-black text-[#0F766E] dark:text-[#2DD4BF] mt-1 tabular-nums">
                  {liveRightPercent}%
                </div>
                <div className="text-[11px] font-semibold text-[#003733] dark:text-[#D1D5DB] mt-0.5">
                  {liveCorrectCount} Correct
                </div>
              </div>

              <div className="bg-[#FEF2F2] dark:bg-[#331517] border border-[#FCA5A5] dark:border-[#DC2626] p-3 rounded-2xl">
                <div className="text-[11px] font-bold text-[#B91C1C] dark:text-[#F87171] uppercase tracking-wider flex items-center justify-center gap-1">
                  <XCircle className="w-3.5 h-3.5" />
                  Wrong %
                </div>
                <div className="text-xl sm:text-2xl font-daybreak-mono font-black text-[#B91C1C] dark:text-[#F87171] mt-1 tabular-nums">
                  {liveWrongPercent}%
                </div>
                <div className="text-[11px] font-semibold text-[#93000A] dark:text-[#D1D5DB] mt-0.5">
                  {liveMistakeCount} Mistakes
                </div>
              </div>

              <div className="bg-[#F3E8FF] dark:bg-[#2E2008] border border-[#E9D5FF] dark:border-[#92400E] p-3 rounded-2xl">
                <div className="text-[11px] font-bold text-[#6D28D9] dark:text-[#FBBF24] uppercase tracking-wider flex items-center justify-center gap-1">
                  <Target className="w-3.5 h-3.5" />
                  Solved
                </div>
                <div className="text-xl sm:text-2xl font-daybreak-mono font-black text-[#6D28D9] dark:text-[#FBBF24] mt-1 tabular-nums">
                  {currentDrillSolvedCount}/{totalCustomQuestions}
                </div>
                <div className="text-[11px] font-semibold text-[#4C1D95] dark:text-[#D1D5DB] mt-0.5">
                  +{liveCorrectCount * 10 - liveMistakeCount * 2} pts
                </div>
              </div>
            </div>

            <div className="flex flex-col sm:flex-row items-center justify-center gap-3 pt-3 max-w-md mx-auto">
              <button
                onClick={() => {
                  soundManager.playTap();
                  if (onRestartCustomDrill) {
                    onRestartCustomDrill();
                  } else {
                    setCustomDrillCompleted(false);
                    setCustomQueueIndex(0);
                    setCustomQueueResults([]);
                    customResultsRef.current = [];
                    if (customTargetQueue && customTargetQueue.length > 0) {
                      setCurrentQ(customTargetQueue[0]);
                      setSelectedOption(null);
                      setIsAnswered(false);
                    }
                  }
                }}
                className="w-full sm:w-auto px-5 py-2.5 rounded-xl bg-[#C2410C] hover:bg-[#9A3412] dark:bg-[#C2410C] dark:hover:bg-[#D94E14] text-white font-bold text-xs shadow-sm dark:shadow-none transition-all flex items-center justify-center gap-1.5 cursor-pointer"
              >
                <RotateCcw className="w-3.5 h-3.5 text-white/90" />
                Train More Weak Areas
              </button>

              {liveMistakeCount > 0 && onReviewMistakes && (
                <button
                  onClick={() => {
                    soundManager.playTap();
                    onReviewMistakes();
                  }}
                  className="w-full sm:w-auto px-5 py-2.5 rounded-xl bg-[#FEF2F2] hover:bg-[#FEE2E2] border border-[#FCA5A5] text-[#B91C1C] dark:bg-[#331517] dark:hover:bg-[#441A1D] dark:border-[#DC2626] dark:text-[#F87171] font-bold text-xs transition-all flex items-center justify-center gap-1.5 cursor-pointer"
                >
                  <BookOpen className="w-3.5 h-3.5" />
                  Review Mistakes
                </button>
              )}

              {onExitCustomQueue && (
                <button
                  onClick={() => {
                    soundManager.playTap();
                    onExitCustomQueue();
                  }}
                  className="w-full sm:w-auto px-5 py-2.5 rounded-xl bg-[#F3EFE9] hover:bg-[#EAE3D8] text-[#111318] border border-[#E5E0D8] dark:bg-[#181B22] dark:hover:bg-[#222630] dark:text-[#D1D5DB] text-xs font-bold dark:border-[#272B36] transition-all flex items-center justify-center gap-1 cursor-pointer"
                >
                  Return to AI Coach
                  <ChevronRight className="w-3.5 h-3.5" />
                </button>
              )}
            </div>
          </div>
        )
      ) : customTargetQueue && customTargetQueue.length > 0 ? (
        /* Dedicated Targeted Coaching / SSC Top 100 Drill Header */
        <div className={`border rounded-2xl p-3 sm:p-4 shadow-xs dark:shadow-none space-y-3 bg-white ${
          isSscTop100 
            ? 'border-[#FDE68A] dark:bg-[#111318] dark:border-[#8A4423]' 
            : 'border-[#E9D5FF] dark:bg-[#111318] dark:border-[#272B36]'
        }`}>
          {/* Top Row: Category title, Subtitle/badge, and Exit Drill button */}
          <div className="flex items-center justify-between gap-3">
            <div className="flex items-center gap-2.5 min-w-0">
              <div className={`p-2 rounded-xl border shrink-0 ${
                isSscTop100
                  ? 'bg-[#FEF3C7] text-[#B45309] border-[#FDE68A] dark:bg-[#3A190A] dark:text-[#FB923C] dark:border-[#8A4423]'
                  : 'bg-[#F3E8FF] text-[#6D28D9] border-[#E9D5FF] dark:bg-[#3A190A] dark:text-[#FB923C] dark:border-[#8A4423]'
              }`}>
                {isSscTop100 ? (
                  <Flame className="w-5 h-5 text-[#B45309] fill-[#D97706] dark:text-[#FB923C] dark:fill-[#FB923C]" />
                ) : (
                  <Target className="w-5 h-5 text-[#6D28D9] dark:text-[#FB923C]" />
                )}
              </div>
              <div className="min-w-0">
                <div className="flex items-center gap-2">
                  <span className={`px-2 py-0.5 rounded-md text-[10px] font-black uppercase tracking-wider border ${
                    isSscTop100
                      ? 'bg-[#FEF3C7] text-[#B45309] border-[#FDE68A] dark:bg-[#2E2008] dark:text-[#FBBF24] dark:border-[#92400E]'
                      : 'bg-[#F3E8FF] text-[#6D28D9] border-[#E9D5FF] dark:bg-[#3A190A] dark:text-[#FB923C] dark:border-[#8A4423]'
                  }`}>
                    {displayBadge}
                  </span>
                  <span className="text-[11px] font-semibold text-[#6B7280] dark:text-[#9CA3AF] hidden sm:inline">
                    {isSscTop100 ? 'TCS & Eduquity PYQ Bank' : 'AI Adaptive Coaching • Weak Area Focus'}
                  </span>
                </div>
                <h3 className="text-sm sm:text-base font-black text-[#111318] dark:text-white truncate mt-0.5">
                  {displayTitle}
                </h3>
              </div>
            </div>

            <div className="flex items-center gap-2 shrink-0">
              {streak > 1 && (
                <div className="hidden xs:flex items-center gap-1 bg-[#FEF3C7] border border-[#FDE68A] text-[#B45309] dark:bg-[#2E2008] dark:border-[#92400E] dark:text-[#FBBF24] px-2 py-1 rounded-xl text-xs font-bold">
                  <Flame className="w-3.5 h-3.5 fill-[#D97706] dark:fill-[#FBBF24]" />
                  <span>{streak}x</span>
                </div>
              )}
              <div className={`flex items-center gap-1 bg-[#FAF8F5] dark:bg-[#181B22] border px-2.5 py-1 rounded-xl text-xs ${
                isSscTop100 ? 'border-[#FDE68A] dark:border-[#272B36]' : 'border-[#E9D5FF] dark:border-[#272B36]'
              }`}>
                <span className="text-[10px] font-bold text-[#6B7280] dark:text-[#9CA3AF] uppercase">PYQ</span>
                <span className={`font-daybreak-mono font-black ${isSscTop100 ? 'text-[#B45309] dark:text-[#FBBF24]' : 'text-[#6D28D9] dark:text-[#FBBF24]'}`}>
                  {pyqScore} pts
                </span>
              </div>
              {onExitCustomQueue && (
                <button
                  onClick={() => {
                    soundManager.playTap();
                    onExitCustomQueue();
                  }}
                  className="text-xs font-bold px-3 py-1 rounded-xl bg-[#F3EFE9] hover:bg-[#EAE3D8] text-[#111318] border border-[#E5E0D8] dark:bg-[#181B22] dark:hover:bg-[#222630] dark:text-[#D1D5DB] dark:hover:text-white dark:border-[#272B36] transition-colors cursor-pointer"
                >
                  Exit Drill
                </button>
              )}
            </div>
          </div>

          {/* Drill Progress & Live Right/Wrong Stats Bar */}
          <div className="bg-[#FAF8F5] dark:bg-[#181B22] border border-[#E5E0D8] dark:border-[#272B36] rounded-xl p-2.5 space-y-2">
            <div className="flex items-center justify-between text-xs">
              <div className="flex items-center gap-2">
                <span className={`font-black flex items-center gap-1 ${
                  isSscTop100 ? 'text-[#C2410C] dark:text-[#FB923C]' : 'text-[#6D28D9] dark:text-[#FB923C]'
                }`}>
                  <BookOpen className="w-3.5 h-3.5" />
                  Question {currentDrillQuestionNum} of {totalCustomQuestions}
                </span>
                <span className="text-[#D1C7B8] dark:text-[#3E4454]">•</span>
                <span className="text-[#374151] dark:text-[#9CA3AF] font-semibold text-[11px]">
                  Drill Progress: <b className="text-[#111318] dark:text-white">{currentDrillSolvedCount}/{totalCustomQuestions}</b>
                </span>
              </div>
              <div className="flex items-center gap-3 text-[11px] font-bold">
                <span className="text-[#0F766E] dark:text-[#2DD4BF] flex items-center gap-1">
                  <CheckCircle2 className="w-3.5 h-3.5" />
                  {liveCorrectCount} Right ({liveRightPercent}%)
                </span>
                <span className="text-[#B91C1C] dark:text-[#F87171] flex items-center gap-1">
                  <XCircle className="w-3.5 h-3.5" />
                  {liveMistakeCount} Wrong ({liveWrongPercent}%)
                </span>
              </div>
            </div>

            {/* Progress Bar */}
            <div className="w-full bg-[#E5E0D8] dark:bg-[#272B36] rounded-full h-1.5 overflow-hidden">
              <div
                className={`h-full rounded-full transition-all duration-300 ${
                  isSscTop100 ? 'bg-[#C2410C] dark:bg-[#C2410C]' : 'bg-[#6D28D9] dark:bg-[#C2410C]'
                }`}
                style={{ width: `${drillProgressPercent}%` }}
              />
            </div>
          </div>
        </div>
      ) : (
        <>
          {/* Header */}
          <div className="flex items-center justify-between gap-2">
            <div className="min-w-0">
              <h2 className="text-sm sm:text-base font-extrabold text-[#111318] dark:text-white flex items-center gap-1.5 truncate">
                <Target className="w-4 h-4 sm:w-5 sm:h-5 text-[#C2410C] dark:text-[#FB923C] shrink-0" />
                <span>PYQ Endless Drill</span>
              </h2>
              <p className="text-[11px] sm:text-xs text-[#6B7280] dark:text-[#9CA3AF] truncate">
                24,000+ Govt Exam PYQ Pool with Adaptive Spaced Repetition & Option Analysis
              </p>
            </div>

            <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
              {streak > 1 && (
                <div className="hidden xs:flex items-center gap-1 bg-[#FEF3C7] border border-[#FDE68A] text-[#B45309] dark:bg-[#2E2008] dark:border-[#92400E] dark:text-[#FBBF24] px-2 py-0.5 rounded-full text-xs font-bold">
                  <Flame className="w-3 h-3 fill-[#D97706] dark:fill-[#FBBF24]" />
                  <span>{streak}x</span>
                </div>
              )}

              {/* 🎯 Small Exam & Category Filter Option (To the Left of Stats Button) */}
              <div className="relative shrink-0" ref={filterPopoverRef}>
                <button
                  type="button"
                  id="practice-filter-button"
                  onClick={() => {
                    soundManager.playTap();
                    if (showFilterGuidance) {
                      onFilterGuidanceDismissed?.();
                    }
                    if (!isFilterOpen) {
                      setPendingCategory(category);
                      setPendingExam(exam);
                      setPendingSubExams(subExams);
                      setPendingYear(isYearWiseSupported ? selectedYear : null);
                      setIsAppliedAnimation(false);
                    }
                    setIsFilterOpen(prev => !prev);
                  }}
                  className={`flex items-center justify-center gap-1 sm:gap-1.5 px-2.5 py-1.5 rounded-xl border text-xs font-bold transition-all shadow-xs dark:shadow-none cursor-pointer select-none active:scale-95 shrink-0 ${
                    showFilterGuidance && !isFilterOpen
                      ? 'bg-[#FEF3C7] border-[#D97706] text-[#B45309] ring-2 ring-[#F59E0B]/40 dark:bg-[#2E2008] dark:border-[#FBBF24] dark:text-[#FBBF24] dark:ring-[#FBBF24]/50'
                      : isFilterOpen || normalizeFilterToFamily(exam) !== 'all' || (isYearWiseSupported && selectedYear !== null)
                      ? 'bg-[#FFF7ED] border-[#C2410C]/40 text-[#C2410C] dark:bg-[#3A190A] dark:border-[#8A4423] dark:text-[#FB923C]'
                      : 'bg-white hover:bg-[#F3EFE9] border-[#E5E0D8] text-[#111318] dark:bg-[#181B22] dark:hover:bg-[#222630] dark:border-[#272B36] dark:text-[#D1D5DB] dark:hover:text-white'
                  }`}
                  title={isYearWiseSupported ? 'Filter Exam Board, Vocab Section & Year' : 'Filter Exam Board & Vocab Section'}
                  aria-expanded={isFilterOpen}
                  aria-haspopup="true"
                >
                  <Filter className="w-3.5 h-3.5 text-[#C2410C] dark:text-[#FB923C] shrink-0" />
                  <span className="text-[11px] font-bold whitespace-nowrap">
                    {formatPyqFilterButtonLabel(exam, subExams)}{isYearWiseSupported && selectedYear ? ` · ${selectedYear}` : ''}
                  </span>
                  <ChevronDown className={`w-3 h-3 text-[#6B7280] dark:text-[#9CA3AF] transition-transform duration-200 shrink-0 ${isFilterOpen ? 'rotate-180 text-[#C2410C] dark:text-[#FB923C]' : ''}`} />
                </button>

                {/* 🎯 Subtle Animated Filter Guidance Pointer (Target / Exam Filter Education) */}
                {showFilterGuidance && !isFilterOpen && (
                  <div 
                    id="pyq-filter-guidance-container"
                    className="absolute right-0 top-full mt-2 z-40 flex flex-col items-end pointer-events-auto select-none"
                    onClick={(e) => {
                      e.stopPropagation();
                      soundManager.playTap();
                      onFilterGuidanceDismissed?.();
                      setPendingCategory(category);
                      setPendingExam(exam);
                      setPendingSubExams(subExams);
                      setPendingYear(isYearWiseSupported ? selectedYear : null);
                      setIsAppliedAnimation(false);
                      setIsFilterOpen(true);
                    }}
                  >
                    {/* Pulsing Upward Pointer Arrow */}
                    <div className="mr-5 mb-1 text-[#C2410C] dark:text-[#FBBF24] animate-bounce flex items-center justify-center">
                      <svg className="w-5 h-5 drop-shadow-[0_2px_6px_rgba(155,47,0,0.35)] dark:drop-shadow-[0_2px_8px_rgba(251,191,36,0.5)]" viewBox="0 0 24 24" fill="currentColor">
                        <path d="M12 3L4 11h5v10h6V11h5L12 3z" />
                      </svg>
                    </div>

                    {/* Compact Explanatory Tooltip Card */}
                    <div className="bg-white dark:bg-[#111318] border border-[#C2410C]/40 dark:border-[#8A4423] rounded-xl p-2 sm:p-2.5 shadow-xl dark:shadow-[0_12px_32px_rgba(0,0,0,0.85)] text-right backdrop-blur-md max-w-[210px] sm:max-w-[240px] cursor-pointer hover:border-[#C2410C] dark:hover:border-[#FB923C] transition-all ring-1 ring-[#C2410C]/15 dark:ring-[#8A4423]/40 active:scale-95">
                      <div className="text-[11px] font-extrabold text-[#C2410C] dark:text-[#FBBF24] flex items-center justify-end gap-1">
                        <span>Tap to choose target exam</span>
                        <Target className="w-3 h-3 text-[#C2410C] dark:text-[#FB923C] shrink-0" />
                      </div>
                      <div className="text-[10px] text-[#374151] dark:text-[#D1D5DB] mt-0.5 leading-snug">
                        Filter by SSC, Banking, Defence, or DSSSB
                      </div>
                    </div>
                  </div>
                )}

                {/* Dropdown Popover */}
                {isFilterOpen && (
                  <div
                    id="practice-filter-dropdown"
                    className="absolute right-0 top-full mt-1.5 z-50 w-72 max-w-[calc(100vw-2rem)] sm:w-80 bg-white dark:bg-[#111318] border border-[#E5E0D8] dark:border-[#272B36] rounded-2xl shadow-xl dark:shadow-2xl p-3 sm:p-3.5 backdrop-blur-xl animate-in fade-in zoom-in-95 duration-150 space-y-3"
                  >
                    {/* Header */}
                    <div className="flex items-center justify-between border-b border-[#E5E0D8] dark:border-[#272B36] pb-2">
                      <div className="flex items-center gap-1.5 text-xs font-bold text-[#111318] dark:text-white">
                        <Filter className="w-3.5 h-3.5 text-[#C2410C] dark:text-[#FB923C]" />
                        <span>Filter PYQ Pool</span>
                      </div>
                      <button
                        type="button"
                        onClick={() => {
                          soundManager.playTap();
                          setIsFilterOpen(false);
                        }}
                        className="p-1 rounded-lg hover:bg-[#F3EFE9] text-[#6B7280] hover:text-[#111318] dark:hover:bg-[#181B22] dark:text-[#9CA3AF] dark:hover:text-white text-xs transition-colors cursor-pointer active:scale-95"
                        aria-label="Close Filter"
                      >
                        <X className="w-3.5 h-3.5" />
                      </button>
                    </div>

                    {/* Target Exam Family Selector */}
                    <div className="space-y-1.5">
                      <div className="flex items-center justify-between text-[11px] font-bold text-[#111318] dark:text-[#D1D5DB]">
                        <span className="flex items-center gap-1">
                          <Target className="w-3 h-3 text-[#C2410C] dark:text-[#FB923C]" />
                          Target Exam:
                        </span>
                        <span className="text-[10px] text-[#C2410C] dark:text-[#FBBF24] font-daybreak-mono font-semibold">
                          {normalizeFilterToFamily(pendingExam) === 'all'
                            ? 'All Board PYQs'
                            : `${normalizeFilterToFamily(pendingExam).toUpperCase()} PYQ Bank`}
                        </span>
                      </div>

                      <div className="grid grid-cols-2 gap-1.5">
                        {EXAM_FAMILY_PILLS.map(pill => {
                          const activeFam = normalizeFilterToFamily(pendingExam);
                          const isSelected = (pill.id === 'ALL' && activeFam === 'all') || (pill.family && activeFam === pill.family);
                          return (
                            <button
                              key={pill.id}
                              type="button"
                              onClick={() => {
                                soundManager.playTap();
                                if (pill.id === 'ALL') {
                                  setPendingExam('ALL');
                                  setPendingSubExams([]);
                                  setPendingYear(null);
                                } else if (pill.family !== activeFam) {
                                  setPendingExam(pill.id as ExamType);
                                  setPendingSubExams([]);
                                  if (!isYearWiseSupportedForExamSelection(pill.id as ExamType, [])) {
                                    setPendingYear(null);
                                  }
                                }
                              }}
                              className={`px-2.5 py-1.5 rounded-xl border text-xs font-bold transition-all text-center cursor-pointer flex items-center justify-center gap-1 active:scale-95 ${
                                isSelected
                                  ? 'bg-[#C2410C] border-[#C2410C] text-white font-bold shadow-xs dark:bg-[#C2410C] dark:border-[#C2410C] dark:text-white dark:shadow-none'
                                  : 'bg-[#FAF8F5] border-[#E5E0D8] text-[#374151] hover:bg-[#F3EFE9] hover:text-[#111318] dark:bg-[#181B22] dark:border-[#272B36] dark:text-[#D1D5DB] dark:hover:bg-[#222630] dark:hover:text-white'
                              }`}
                            >
                              {isSelected && <Check className="w-3 h-3 text-white stroke-[3] shrink-0" />}
                              <span>{pill.label}</span>
                            </button>
                          );
                        })}
                      </div>

                      {/* Touchable Multi-Select Sub-Exam Chips */}
                      {(() => {
                        const activeFam = normalizeFilterToFamily(pendingExam);
                        const chips = activeFam !== 'all' ? (PYQ_SUB_EXAM_CHIPS[activeFam] || []) : [];
                        if (activeFam === 'all' || chips.length === 0) return null;
                        const boardExamId = getFamilyBoardExamId(activeFam);
                        const isAllSelected = pendingSubExams.length === 0;

                        return (
                          <div className="pt-1.5 bg-[#FAF8F5] dark:bg-[#181B22] border border-[#E5E0D8] dark:border-[#272B36] rounded-xl p-2 space-y-1.5">
                            <div className="flex items-center justify-between gap-2">
                              <span className="text-[10px] uppercase font-bold tracking-wider text-[#6B7280] dark:text-[#9CA3AF]">
                                Included In {activeFam.toUpperCase()}:
                              </span>
                              <span className="text-[10px] font-semibold text-[#9A3412] dark:text-[#FB923C]">
                                {isAllSelected ? 'All selected' : `${pendingSubExams.length} selected`}
                              </span>
                            </div>
                            <div className="flex flex-wrap gap-1.5">
                              <button
                                type="button"
                                onClick={() => {
                                  soundManager.playTap();
                                  setPendingSubExams([]);
                                  setPendingExam(boardExamId);
                                }}
                                aria-pressed={isAllSelected}
                                className={`px-2.5 py-1 rounded-lg border text-[11px] transition-all cursor-pointer flex items-center gap-1 active:scale-95 ${
                                  isAllSelected
                                    ? 'bg-[#FFF7ED] border-[#C2410C] text-[#9A3412] font-bold shadow-2xs dark:bg-[#3A190A] dark:border-[#FB923C]/80 dark:text-[#FDBA74]'
                                    : 'bg-white border-[#E5E0D8] text-[#374151] hover:border-[#C2410C]/40 hover:text-[#111318] dark:bg-[#111318] dark:border-[#272B36] dark:text-[#9CA3AF] dark:hover:border-[#8A4423] dark:hover:text-white font-medium'
                                }`}
                              >
                                {isAllSelected && <Check className="w-2.5 h-2.5 stroke-[3] text-[#C2410C] dark:text-[#FB923C] shrink-0" />}
                                <span>All</span>
                              </button>

                              {chips.map(chip => {
                                const isChipSelected = pendingSubExams.includes(chip.id);
                                return (
                                  <button
                                    key={chip.id}
                                    type="button"
                                    onClick={() => {
                                      soundManager.playTap();
                                      const exists = pendingSubExams.includes(chip.id);
                                      let next = exists
                                        ? pendingSubExams.filter(id => id !== chip.id)
                                        : [...pendingSubExams, chip.id];

                                      if (next.length >= chips.length) {
                                        next = [];
                                      }
                                      setPendingSubExams(next);
                                      setPendingExam(next.length === 1 ? next[0] : boardExamId);
                                    }}
                                    aria-pressed={isChipSelected}
                                    className={`px-2 py-1 rounded-lg border text-[11px] transition-all cursor-pointer flex items-center gap-1 active:scale-95 ${
                                      isChipSelected
                                        ? 'bg-[#FFF7ED] border-[#C2410C] text-[#9A3412] font-bold shadow-2xs dark:bg-[#3A190A] dark:border-[#FB923C]/80 dark:text-[#FDBA74]'
                                        : 'bg-white border-[#E5E0D8] text-[#374151] hover:border-[#C2410C]/40 hover:text-[#111318] dark:bg-[#111318] dark:border-[#272B36] dark:text-[#9CA3AF] dark:hover:border-[#8A4423] dark:hover:text-white font-medium'
                                    }`}
                                  >
                                    {isChipSelected && <Check className="w-2.5 h-2.5 stroke-[3] text-[#C2410C] dark:text-[#FB923C] shrink-0" />}
                                    <span>{chip.label}</span>
                                  </button>
                                );
                              })}
                            </div>
                          </div>
                        );
                      })()}
                    </div>

                    {/* Optional Exam Year Filter (Enabled only for SSC and Defence) */}
                    {isPendingYearWiseSupported && (
                      <div className="space-y-1.5 border-t border-[#E5E0D8] dark:border-[#272B36] pt-2.5">
                        <div className="flex items-center justify-between text-[11px] font-bold text-[#111318] dark:text-[#D1D5DB]">
                          <span className="flex items-center gap-1">
                            <Calendar className="w-3 h-3 text-[#C2410C] dark:text-[#FB923C]" />
                            Exam Year (Optional):
                          </span>
                          <span className="text-[10px] text-[#C2410C] dark:text-[#FBBF24] font-daybreak-mono">
                            {pendingYear && pendingYearSummary?.availableYears.includes(pendingYear)
                              ? String(pendingYear)
                              : 'All Years'}
                          </span>
                        </div>

                        {pendingYearSummary && pendingYearSummary.isYearDataAvailable ? (
                          <div className="flex flex-wrap gap-1 max-h-24 overflow-y-auto pr-0.5">
                            <button
                              type="button"
                              onClick={() => {
                                soundManager.playTap();
                                setPendingYear(null);
                              }}
                              className={`px-2 py-1 rounded-lg border text-[11px] font-bold transition-all cursor-pointer active:scale-95 ${
                                !pendingYear || !pendingYearSummary.availableYears.includes(pendingYear)
                                  ? 'bg-[#C2410C] border-[#C2410C] text-white'
                                  : 'bg-[#FAF8F5] border-[#E5E0D8] text-[#374151] dark:bg-[#181B22] dark:border-[#272B36] dark:text-[#9CA3AF]'
                              }`}
                            >
                              All Years
                            </button>
                            {pendingYearSummary.availableYears.map(yr => {
                              const stats = pendingYearSummary.statsByYear[yr];
                              const isSelected = pendingYear === yr;
                              return (
                                <button
                                  key={yr}
                                  type="button"
                                  onClick={() => {
                                    soundManager.playTap();
                                    setPendingYear(isSelected ? null : yr);
                                  }}
                                  className={`px-2 py-1 rounded-lg border text-[11px] font-bold transition-all cursor-pointer active:scale-95 tabular-nums ${
                                    isSelected
                                      ? 'bg-[#FFF7ED] border-[#C2410C] text-[#9A3412] dark:bg-[#3A190A] dark:border-[#FB923C]/80 dark:text-[#FDBA74]'
                                      : 'bg-white border-[#E5E0D8] text-[#374151] dark:bg-[#181B22] dark:border-[#272B36] dark:text-[#9CA3AF]'
                                  }`}
                                >
                                  {yr} <span className="opacity-70 font-daybreak-mono text-[10px]">({stats?.total ?? 0})</span>
                                </button>
                              );
                            })}
                          </div>
                        ) : (
                          <p className="text-[11px] text-[#6B7280] dark:text-[#9CA3AF] italic">
                            Year metadata unavailable for this exam/category pool.
                          </p>
                        )}
                      </div>
                    )}

                    {/* Footer Apply & Close Button with Real Click Feedback */}
                    <div className="pt-2 border-t border-[#E5E0D8] dark:border-[#272B36]">
                      <button
                        type="button"
                        id="apply-filter-button"
                        onClick={() => {
                          soundManager.playTap();
                          setIsAppliedAnimation(true);
                          handleApplyFilter(
                            pendingCategory,
                            pendingExam,
                            pendingSubExams,
                            isPendingYearWiseSupported ? pendingYear : null
                          );
                          setTimeout(() => {
                            setIsFilterOpen(false);
                            setIsAppliedAnimation(false);
                          }, 200);
                        }}
                        className="w-full py-2.5 px-4 rounded-xl bg-[#C2410C] hover:bg-[#9A3412] text-white dark:bg-[#C2410C] dark:hover:bg-[#D94E14] active:scale-[0.97] active:brightness-90 dark:text-white text-xs sm:text-sm font-bold shadow-sm dark:shadow-none border border-transparent transition-all duration-150 cursor-pointer flex items-center justify-center gap-2 select-none"
                      >
                        {isAppliedAnimation ? (
                          <>
                            <Check className="w-4 h-4 text-white stroke-[3] animate-bounce" />
                            <span>Filters Applied!</span>
                          </>
                        ) : (
                          <>
                            <Check className="w-4 h-4 text-white stroke-[2.5]" />
                            <span>Apply & Close</span>
                          </>
                        )}
                      </button>
                    </div>
                  </div>
                )}
              </div>

              {/* PYQ Score & Stats Symbol */}
              <button
                onClick={() => {
                  if (onOpenStats) {
                    soundManager.playTap();
                    onOpenStats();
                  }
                }}
                id="practice-stats-button"
                className="flex items-center gap-1.5 bg-white hover:bg-[#FAF8F5] border border-[#E5E0D8] hover:border-[#D1C7B8] dark:bg-[#181B22] dark:hover:bg-[#222630] dark:border-[#272B36] dark:hover:border-[#8A4423] px-2 sm:px-2.5 py-1.5 rounded-xl shadow-xs dark:shadow-none transition-all group active:scale-95 cursor-pointer shrink-0"
                title="View Solved Questions, Right/Wrong Counts & Daily Accuracy Graph"
                aria-label="View Performance Statistics"
              >
                <div className="w-4 h-4 rounded bg-[#FEF3C7] text-[#B45309] dark:bg-[#2E2008] dark:text-[#FBBF24] flex items-center justify-center group-hover:scale-110 transition-transform">
                  <BarChart3 className="w-3 h-3" />
                </div>
                <div className="flex items-baseline gap-1">
                  <span className="text-[10px] font-bold text-[#6B7280] dark:text-[#9CA3AF] uppercase tracking-wider hidden xs:inline">PYQ</span>
                  <span className="text-xs font-daybreak-mono font-bold text-[#111318] dark:text-[#FBBF24] tabular-nums">
                    {pyqScore} pts
                  </span>
                </div>
              </button>
            </div>
          </div>

          {/* Mastery & Session Bar */}
          <div className="bg-white dark:bg-[#111318] border border-[#E5E0D8] dark:border-[#272B36] rounded-xl px-3 py-2 flex items-center justify-between text-xs text-[#374151] dark:text-[#D1D5DB] shadow-[0_1px_2px_rgba(15,23,42,0.04)] dark:shadow-none">
            <div className="flex items-center gap-2">
              <span className="text-[#C2410C] dark:text-[#FB923C] font-bold flex items-center gap-1 whitespace-nowrap">
                <BookOpen className="w-3.5 h-3.5" />
                Question #{questionNumber}
              </span>
              <span className="text-[#D1C7B8] dark:text-[#3E4454]">•</span>
              <span className="text-[#374151] dark:text-[#9CA3AF] font-medium text-[11px] whitespace-nowrap tabular-nums">
                {sessionSolvedCount} solved
              </span>
            </div>
            <div className="flex items-center gap-3 text-[11px]">
              <button
                type="button"
                onClick={() => {
                  soundManager.playTap();
                  setShowSrsInfoModal(true);
                }}
                className="flex items-center gap-1 hover:opacity-80 transition-opacity cursor-pointer whitespace-nowrap bg-transparent p-0 border-0"
                title="Tap to learn how Due & Mastered work"
              >
                <span className="text-[#6B7280] dark:text-[#9CA3AF]">Due:</span>
                <span className="font-daybreak-mono font-bold text-[#0051AF] dark:text-[#2DD4BF] tabular-nums">{schedulerStats.dueCount}</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  soundManager.playTap();
                  setShowSrsInfoModal(true);
                }}
                className="flex items-center gap-1 hover:opacity-80 transition-opacity cursor-pointer whitespace-nowrap bg-transparent p-0 border-0"
                title="Tap to learn how Due & Mastered work"
              >
                <Award className="w-3.5 h-3.5 text-[#B45309] dark:text-[#FBBF24]" />
                <span className="text-[#6B7280] dark:text-[#9CA3AF]">Mastered:</span>
                <span className="font-daybreak-mono font-bold text-[#0F766E] dark:text-[#FBBF24] tabular-nums">{schedulerStats.masteredCount}</span>
              </button>
            </div>
          </div>

          {/* Category Pills */}
          <div className="flex gap-1.5 overflow-x-auto pb-1 text-xs no-scrollbar">
            {[
              { id: 'mixed', label: 'All PYQs' },
              { id: 'antonyms', label: 'Antonyms' },
              { id: 'synonyms', label: 'Synonyms' },
              { id: 'ows', label: 'One Word' },
              { id: 'idioms', label: 'Idioms' },
            ].map(tab => (
              <button
                key={tab.id}
                type="button"
                onClick={() => {
                  soundManager.playTap();
                  handleApplyFilter(tab.id as QuestionCategory | 'mixed', exam);
                }}
                className={`px-3 py-1.5 rounded-full sm:rounded-xl border font-bold dark:font-semibold text-xs whitespace-nowrap transition-all flex items-center gap-1 cursor-pointer active:scale-95 ${
                  category === tab.id
                    ? 'bg-[#C2410C] border-[#C2410C] text-white shadow-xs dark:bg-[#C2410C] dark:border-[#C2410C] dark:shadow-none'
                    : 'bg-white border-[#E5E0D8] text-[#374151] hover:bg-[#F3EFE9] hover:text-[#111318] dark:bg-[#111318] dark:border-[#272B36] dark:text-[#9CA3AF] dark:hover:text-white dark:hover:border-[#3E4454]'
                }`}
              >
                <span>{tab.label}</span>
              </button>
            ))}
          </div>

          {/* Compact Year Dropdown & Slim Progress Bar (SSC & Defence only; hidden completely for unsupported families) */}
          {isYearWiseSupported && yearWiseSummary?.isYearDataAvailable && (
            <div
              id="practice-year-progress-bar"
              className="space-y-1.5"
              title="Unique completed verified PYQs vs. currently available verified PYQs in this filter"
            >
              <div className="flex items-center justify-between gap-3 min-w-0">
                <div className="relative inline-flex items-center shrink-0">
                  <select
                    id="practice-year-select"
                    aria-label="Filter by exam year"
                    value={yearWiseSummary.selectedYearStats ? String(yearWiseSummary.selectedYearStats.year) : ''}
                    onChange={(e) => {
                      const val = e.target.value;
                      const nextYear = val ? parseValidExamYear(val) : null;
                      handleApplyFilter(category, exam, subExams, nextYear);
                    }}
                    className="appearance-none bg-white dark:bg-[#111318] border border-[#E5E0D8] dark:border-[#272B36] hover:border-[#C2410C]/40 dark:hover:border-[#8A4423] rounded-xl pl-3 pr-7 py-1.5 text-xs font-daybreak-mono font-bold text-[#111318] dark:text-[#F8FAFC] cursor-pointer focus:outline-none focus:ring-1 focus:ring-[#C2410C]/40 transition-colors tabular-nums"
                  >
                    <option value="">All Years</option>
                    {yearWiseSummary.availableYears.map((yr) => (
                      <option key={yr} value={String(yr)}>
                        {yr}
                      </option>
                    ))}
                  </select>
                  <ChevronDown className="w-3.5 h-3.5 text-[#6B7280] dark:text-[#9CA3AF] pointer-events-none absolute right-2" />
                </div>

                {yearWiseSummary.selectedYearStats && (
                  <span className="text-[11px] sm:text-xs text-[#374151] dark:text-[#9CA3AF] tabular-nums truncate">
                    <strong className="font-daybreak-mono font-bold text-[#111318] dark:text-[#F8FAFC]">
                      {yearWiseSummary.selectedYearStats.attempted}/{yearWiseSummary.selectedYearStats.total}
                    </strong>{' '}
                    completed
                  </span>
                )}
              </div>

              {yearWiseSummary.selectedYearStats && (
                <div className="w-full h-1 rounded-full bg-[#E5E0D8]/80 dark:bg-[#1E2430] overflow-hidden">
                  <div
                    className="h-full rounded-full bg-[#C2410C] dark:bg-[#FB923C] transition-all duration-300"
                    style={{ width: `${yearWiseSummary.selectedYearStats.progressPercent}%` }}
                  />
                </div>
              )}
            </div>
          )}
        </>
      )}

      {/* Question Card */}
      {currentQ && !customDrillCompleted && (
        <div className="space-y-2 sm:space-y-3 pt-0.5 sm:pt-1">
          {/* Top Info & Actions Header (Clean 1-line layout) */}
          <div className="flex items-center justify-between text-xs text-[#6B7280] dark:text-[#9CA3AF] gap-2">
            <div className="flex items-center gap-1.5 min-w-0 flex-wrap">
              <span 
                title={currentQ.repeatCount > 5 ? `Repeated ${currentQ.repeatCount} times in official exams` : undefined}
                className="inline-flex items-center gap-1 bg-[#FEF3C7] text-[#B45309] border border-[#FDE68A] dark:bg-[#2E2008] dark:text-[#FBBF24] dark:border-[#92400E] px-2 py-0.5 rounded-full font-bold text-[10px] shrink-0"
              >
                <Sparkles className="w-2.5 h-2.5 text-[#B45309] dark:text-[#FBBF24] shrink-0" />
                <span>Repeated {formatRepeatCount(currentQ.repeatCount)}</span>
              </span>

              {/* Spaced Review Reason Pill (Subtle & clean) */}
              {currentQ.reviewReason === 'due_review' && (
                <span className="bg-[#EFF6FF] text-[#0051AF] border border-[#DBEAFE] dark:bg-[#0D2C28] dark:text-[#2DD4BF] dark:border-[#14B8A6]/60 px-2 py-0.5 rounded-full font-bold text-[10px] flex items-center gap-1 shrink-0">
                  <RotateCcw className="w-2.5 h-2.5" />
                  Due Review
                </span>
              )}
              {currentQ.reviewReason === 'mistake_review' && (
                <span className="bg-[#FEF2F2] text-[#B91C1C] border border-[#FCA5A5] dark:bg-[#331517] dark:text-[#F87171] dark:border-[#DC2626]/60 px-2 py-0.5 rounded-full font-bold text-[10px] flex items-center gap-1 shrink-0">
                  <RotateCcw className="w-2.5 h-2.5" />
                  Mistake Review
                </span>
              )}
              {currentQ.reviewReason === 'saved_review' && (
                <span className="bg-[#FEF3C7] text-[#B45309] border border-[#FDE68A] dark:bg-[#2E2008] dark:text-[#FBBF24] dark:border-[#92400E] px-2 py-0.5 rounded-full font-bold text-[10px] flex items-center gap-1 shrink-0">
                  <Bookmark className="w-2.5 h-2.5" />
                  Saved Review
                </span>
              )}
              {currentQ.reviewReason === 'weak_category' && (
                <span className="bg-[#F3E8FF] text-[#6D28D9] border border-[#E9D5FF] dark:bg-[#3A190A] dark:text-[#FB923C] dark:border-[#8A4423] px-2 py-0.5 rounded-full font-bold text-[10px] flex items-center gap-1 shrink-0">
                  <Target className="w-2.5 h-2.5 text-[#6D28D9] dark:text-[#FB923C]" />
                  Weak Area Focus
                </span>
              )}

              {/* 5-State Concept Memory Level */}
              {currentReviewState?.level === 'mastered' ? (
                <span className="bg-[#F0FDFA] text-[#0F766E] border border-[#5EEAD4] dark:bg-[#0D2C28] dark:text-[#2DD4BF] dark:border-[#14B8A6]/70 px-2 py-0.5 rounded-full font-bold text-[10px] flex items-center gap-1 shrink-0">
                  <CheckCircle2 className="w-2.5 h-2.5" />
                  Mastered
                </span>
              ) : currentReviewState?.level === 'strong' ? (
                <span className="bg-[#EEF2FF] text-[#3730A3] border border-[#C7D2FE] dark:bg-[#251A3E] dark:text-[#C4B5FD] dark:border-[#5B21B6]/60 px-2 py-0.5 rounded-full font-semibold text-[10px] shrink-0">
                  Strong ({currentReviewState.consecutiveCorrect}✓)
                </span>
              ) : currentReviewState?.level === 'familiar' ? (
                <span className="bg-[#F0FDFA] text-[#0F766E] border border-[#5EEAD4] dark:bg-[#0D2C28] dark:text-[#2DD4BF] dark:border-[#14B8A6]/50 px-2 py-0.5 rounded-full font-semibold text-[10px] shrink-0">
                  Familiar ({currentReviewState.correctCount}✓)
                </span>
              ) : currentReviewState?.level === 'learning' ? (
                <span className="bg-[#EFF6FF] text-[#0051AF] border border-[#DBEAFE] dark:bg-[#3A190A] dark:text-[#FB923C] dark:border-[#8A4423]/70 px-2 py-0.5 rounded-full font-semibold text-[10px] shrink-0">
                  Learning
                </span>
              ) : (
                <span className="bg-[#F3EFE9] text-[#374151] border border-[#E5E0D8] dark:bg-[#181B22] dark:text-[#9CA3AF] dark:border-[#272B36] px-2 py-0.5 rounded-full font-medium text-[10px] shrink-0">
                  Fresh Concept
                </span>
              )}
            </div>

            {/* Right side: Admin Edit Pencil (Admin ONLY) + Transparent Red Flag + Save + Next */}
            <div className="flex items-center gap-1.5 shrink-0">
              {/* Admin-Only Inline Question Edit Pencil Button */}
              {canAdminEdit && currentQ && (
                <button
                  type="button"
                  id="pyq-admin-edit-button"
                  onClick={() => {
                    soundManager.playTap();
                    setIsCountdownPaused(true);
                    setShowAdminEditModal(true);
                  }}
                  className="p-2 rounded-xl bg-[#F0FDFA] hover:bg-[#99F6E4] text-[#0F766E] border border-[#5EEAD4] dark:bg-[#0D2C28] dark:hover:bg-[#133C37] dark:text-[#2DD4BF] dark:border-[#14B8A6]/60 active:scale-90 transition-all cursor-pointer"
                  title="Admin Edit Question (Database-Connected)"
                  aria-label="Edit Question (Admin)"
                >
                  <Pencil className="w-3.5 h-3.5" />
                </button>
              )}

              {/* Transparent Red Flag Report Button */}
              <button
                onClick={() => {
                  soundManager.playTap();
                  setShowReportModal(true);
                }}
                className="p-2 rounded-xl text-[#B91C1C]/75 hover:text-[#B91C1C] hover:bg-[#FEF2F2] border border-transparent hover:border-[#FCA5A5] dark:text-[#F87171]/80 dark:hover:text-[#F87171] dark:hover:bg-[#331517] dark:hover:border-[#DC2626]/50 active:scale-90 transition-all cursor-pointer"
                title="Report issue in this question (support@vocabclash.in)"
                aria-label="Report Question"
              >
                <Flag className="w-3.5 h-3.5" />
              </button>

              {/* Save / Bookmark Button - Symbol ONLY */}
              <button
                onClick={(e) => handleToggleBookmark(e)}
                id="pyq-save-button"
                className={`p-2 rounded-xl border transition-all active:scale-90 flex items-center justify-center cursor-pointer ${
                  isBookmarked
                    ? 'bg-[#FFF7ED] border-[#C2410C]/40 text-[#C2410C] shadow-xs dark:bg-[#3A190A] dark:border-[#8A4423] dark:text-[#FB923C] dark:shadow-none'
                    : 'bg-white hover:bg-[#F3EFE9] border-[#E5E0D8] text-[#374151] hover:text-[#111318] dark:bg-[#181B22] dark:hover:bg-[#222630] dark:border-[#272B36] dark:text-[#9CA3AF] dark:hover:text-white'
                }`}
                title={isBookmarked ? "Saved in Revision Vault (Click to remove, or press S/B)" : "Save Question to Revision Vault (Press S/B)"}
                aria-label={isBookmarked ? "Saved Question" : "Save Question"}
              >
                <Bookmark className={`w-3.5 h-3.5 transition-transform ${isBookmarked ? 'fill-[#C2410C] text-[#C2410C] dark:fill-[#FB923C] dark:text-[#FB923C] scale-105' : 'text-[#6B7280] dark:text-[#9CA3AF]'}`} />
              </button>

              {/* Next Question Symbol & Quick Action */}
              <button
                onClick={handleNextQuestion}
                id="pyq-top-next-button"
                className={`px-2.5 py-1.5 sm:px-3 sm:py-1.5 rounded-xl border transition-colors duration-75 active:scale-95 shadow-xs dark:shadow-none flex items-center gap-1 group font-bold text-xs cursor-pointer ${
                  customTargetQueue && customQueueIndex === customTargetQueue.length - 1
                    ? 'bg-[#FEF3C7] border-[#FDE68A] text-[#B45309] hover:bg-[#FDE68A]/70 dark:border-[#92400E] dark:bg-[#2E2008] dark:text-[#FBBF24] dark:hover:bg-[#3B290B]'
                    : 'bg-[#FFF7ED] border-[#FDBA74] text-[#C2410C] hover:bg-[#FDBA74]/60 dark:border-[#8A4423] dark:bg-[#3A190A] dark:hover:bg-[#4A200D] dark:text-[#FB923C] dark:hover:text-white'
                }`}
                title={customTargetQueue && customQueueIndex === customTargetQueue.length - 1 ? `Finish Drill (${totalCustomQuestions}/${totalCustomQuestions})` : "Next Question / Skip (Press Space / Enter / N)"}
                aria-label={customTargetQueue && customQueueIndex === customTargetQueue.length - 1 ? "Finish Drill" : "Next Question"}
              >
                <span className="text-[11px] font-bold hidden sm:inline">
                  {customTargetQueue && customQueueIndex === customTargetQueue.length - 1 ? `Finish (${totalCustomQuestions}/${totalCustomQuestions}) 🏆` : 'Next'}
                </span>
                <ChevronRight className="w-3.5 h-3.5 group-hover:translate-x-0.5 transition-transform" />
              </button>
            </div>
          </div>

          {/* Main Question Card (Stitch Daybreak Editorial Card + Charcoal Dark Card) */}
          <div className="bg-white dark:bg-[#111318] border border-[#E5E0D8] dark:border-[#272B36] rounded-2xl p-3.5 sm:p-5 shadow-[0_1px_2px_rgba(15,23,42,0.04)] dark:shadow-none text-center space-y-2 sm:space-y-2.5 relative transition-colors">
            <p className={`${getAdaptiveQuestionTextClass(currentQ.instruction || 'Select the correct option:', 'compact')} font-medium text-[#374151] dark:text-[#D1D5DB] text-balance`}>
              {renderHighlightedInstruction(currentQ.instruction || 'Select the correct option:')}
            </p>
            <h3 className={`${getAdaptiveQuestionTextClass(currentQ.wordOrPhrase)} font-daybreak-serif font-bold text-[#111318] dark:text-[#FBBF24] break-words`}>
              “{currentQ.wordOrPhrase}”
            </h3>
            <div className="pt-0.5 sm:pt-1 flex items-center justify-center w-full min-w-0">
              <ExamAppearancesBadge
                appearances={currentQ.appearances}
                exam={currentQ.exam}
                year={currentQ.year}
                tier={currentQ.tier}
                examHistory={currentQ.examHistory}
                repeatCount={currentQ.repeatCount}
                showRepeatCount={true}
                size="xs"
              />
            </div>
          </div>

          {/* 4 Options */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 sm:gap-2.5">
            {currentQ.options.map((option, idx) => {
              const isSelected = selectedOption === idx;
              const isCorrect = idx === currentQ.correctIndex;
              const inlineEnglishMeaning = isAnswered ? (optionDetails[idx]?.englishMeaning || '').trim() : '';

              let style =
                'bg-white border-[#E5E0D8] text-[#111318] hover:border-[#D1C7B8] hover:bg-[#FAF8F5] dark:bg-[#111318] dark:border-[#272B36] dark:text-white dark:hover:bg-[#181B22] dark:hover:border-[#3E4454] active:scale-[0.99] cursor-pointer';
              let letterBadgeStyle =
                'bg-[#F3EFE9] border-[#E5E0D8] text-[#374151] dark:bg-[#181B22] dark:border-[#272B36] dark:text-[#9CA3AF]';
              let optionLabelStyle = 'text-[#111318] dark:text-white';

              if (isAnswered) {
                if (isCorrect) {
                  style =
                    'bg-[#F0FDFA] border-[#0F766E] text-[#003733] font-bold dark:bg-[#0D2C28] dark:border-[#14B8A6] dark:text-white';
                  letterBadgeStyle =
                    'bg-[#0F766E] border-[#0F766E] text-white dark:bg-[#111318] dark:border-[#14B8A6] dark:text-[#2DD4BF]';
                  optionLabelStyle = 'text-[#003733] dark:text-white';
                } else if (isSelected) {
                  style =
                    'bg-[#FEF2F2] border-[#B91C1C] text-[#93000A] font-bold dark:bg-[#331517] dark:border-[#DC2626] dark:text-white';
                  letterBadgeStyle =
                    'bg-[#B91C1C] border-[#B91C1C] text-white dark:bg-[#111318] dark:border-[#DC2626] dark:text-[#F87171]';
                  optionLabelStyle = 'text-[#93000A] dark:text-white';
                } else {
                  style =
                    'bg-white border-[#E5E0D8] text-[#374151] dark:bg-[#111318] dark:border-[#272B36] dark:text-white';
                  optionLabelStyle = 'text-[#374151] dark:text-white';
                }
              }

              return (
                <button
                  key={idx}
                  disabled={isAnswered}
                  onClick={() => handleSelectOption(idx)}
                  className={`w-full min-h-[48px] sm:min-h-[58px] py-2.5 px-3 sm:p-3.5 rounded-2xl border text-left flex ${isAnswered ? 'items-start' : 'items-center'} justify-between text-[15px] font-semibold transition-colors duration-75 shadow-[0_1px_2px_rgba(15,23,42,0.03)] dark:shadow-none ${style}`}
                >
                  <div className={`flex ${isAnswered ? 'items-start' : 'items-start sm:items-center'} gap-3 min-w-0 flex-1`}>
                    <span className={`w-8 h-8 sm:w-9 sm:h-9 rounded-lg border text-xs font-daybreak-mono flex items-center justify-center font-semibold shrink-0 mt-0.5 transition-colors ${letterBadgeStyle}`}>
                      {String.fromCharCode(65 + idx)}
                    </span>
                    <div className="min-w-0 flex-1">
                      <span className={`block text-[15px] font-semibold break-words leading-snug ${optionLabelStyle}`}>{option}</span>
                      {inlineEnglishMeaning && (
                        <span
                          className={`block mt-1 text-[13px] font-normal leading-snug break-words ${
                            isCorrect
                              ? 'text-[#003733]/85 dark:text-[#D1D5DB]'
                              : isSelected
                              ? 'text-[#93000A]/85 dark:text-[#FCA5A5]'
                              : 'text-[#6B7280] dark:text-[#9CA3AF]'
                          }`}
                        >
                          {inlineEnglishMeaning}
                        </span>
                      )}
                    </div>
                  </div>

                  <div className="flex items-center gap-1.5 shrink-0 ml-2 mt-0.5">
                    <span className="hidden md:inline-flex text-[10px] font-daybreak-mono text-[#6B7280] bg-[#F3EFE9] border-[#E5E0D8] dark:text-[#9CA3AF] dark:bg-[#181B22] px-1.5 py-0.5 rounded border dark:border-[#272B36]">
                      {idx + 1}
                    </span>
                    {isAnswered && isCorrect && (
                      <span className="w-5 h-5 rounded-full bg-[#0F766E] text-white dark:w-auto dark:h-auto dark:bg-transparent dark:text-[#2DD4BF] flex items-center justify-center">
                        <Check className="w-3.5 h-3.5 dark:w-4 dark:h-4 stroke-[2.75]" />
                      </span>
                    )}
                    {isAnswered && isSelected && !isCorrect && (
                      <span className="w-5 h-5 rounded-full bg-[#B91C1C] text-white dark:w-auto dark:h-auto dark:bg-transparent dark:text-[#F87171] flex items-center justify-center">
                        <X className="w-3.5 h-3.5 dark:w-4 dark:h-4 stroke-[2.75]" />
                      </span>
                    )}
                  </div>
                </button>
              );
            })}
          </div>

          {!isAnswered && (
            <div className="text-center py-1 sm:py-1.5 text-xs sm:text-[13px] text-[#6B7280] dark:text-[#9CA3AF] font-medium select-none">
              {isAndroidCapacitor() ? (
                <span className="inline-flex items-center justify-center gap-1">
                  <button
                    type="button"
                    onClick={() => openExternalUrl('https://vocabclash.in')}
                    className="text-[#111318] dark:text-[#D1D5DB] font-semibold hover:text-[#C2410C] dark:hover:text-[#FB923C] transition-colors cursor-pointer"
                  >
                    VocabClash.in
                  </button>
                  <span className="text-[#6B7280] dark:text-[#9CA3AF] font-normal">• Official Website</span>
                </span>
              ) : (
                <>💡 Select an option (or press <span className="text-[#C2410C] dark:text-[#FB923C] font-daybreak-mono font-bold">1, 2, 3, 4</span> on keyboard) to check answer & reveal breakdown</>
              )}
            </div>
          )}

          {/* Post-Answer Detailed Explanation Box with 4 Options Breakdown */}
          {isAnswered && (
            <div className="bg-transparent border-0 p-0 shadow-none space-y-3.5 animate-fadeIn">
              {/* Header Action Bar & Structured Educational Solution Breakdown */}
              <div className="bg-white dark:bg-[#111318] border border-[#E5E0D8] dark:border-[#272B36] rounded-2xl p-3.5 sm:p-4 space-y-3 shadow-[0_1px_2px_rgba(15,23,42,0.04)] dark:shadow-none">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2 min-w-0">
                    <BookOpen className="w-4 h-4 text-[#C2410C] dark:text-[#FBBF24] shrink-0" />
                    <span className="text-xs sm:text-[13px] font-bold text-[#111318] dark:text-xs dark:font-semibold dark:uppercase dark:tracking-wide dark:text-[#FBBF24] truncate">
                      {currentQ.category === 'ows'
                        ? 'One Word Substitution Insight'
                        : currentQ.category === 'idioms'
                        ? 'Idiom & Phrase Insight'
                        : currentQ.category === 'antonyms'
                        ? 'Antonym & Contrast Insight'
                        : 'Vocabulary & Solution Insight'}
                    </span>
                  </div>
                  <div className="flex items-center gap-1.5 shrink-0">
                    <button
                      onClick={(e) => handleToggleBookmark(e)}
                      id="pyq-explanation-save-button"
                      className={`px-2.5 py-1 rounded-lg border text-[11px] dark:text-xs flex items-center gap-1.5 font-bold dark:font-semibold transition-all active:scale-95 cursor-pointer ${
                        isBookmarked
                          ? 'bg-[#FFF7ED] border-[#C2410C]/40 text-[#C2410C] dark:bg-[#3A190A] dark:border-[#8A4423] dark:text-[#FB923C]'
                          : 'bg-white border-[#E5E0D8] text-[#111318] hover:bg-[#FAF8F5] dark:bg-[#181B22] dark:border-[#272B36] dark:text-[#D1D5DB] dark:hover:bg-[#222630] dark:hover:text-white'
                      }`}
                    >
                      <Bookmark className={`w-3.5 h-3.5 ${isBookmarked ? 'fill-[#C2410C] dark:fill-[#FB923C]' : ''}`} />
                      <span>{isBookmarked ? 'Saved' : 'Save'}</span>
                    </button>
                  </div>
                </div>

                {eduDetails && (
                  <QuestionSolutionBreakdown
                    breakdown={eduDetails.meaningsBreakdown}
                    meaning={eduDetails.meaning}
                    hindiMeaning={eduDetails.hindiMeaning}
                    rootWordInfo={eduDetails.rootWordInfo}
                    category={currentQ.category}
                  />
                )}
              </div>

              {/* Mnemonic Hook and Example */}
              {eduDetails && (eduDetails.mnemonic || eduDetails.exampleSentence) && (
                <div className="text-xs dark:text-[13px] text-[#111318] dark:text-white bg-white dark:bg-[#111318] p-3.5 sm:p-4 rounded-2xl border border-[#E5E0D8] dark:border-[#272B36] shadow-[0_1px_2px_rgba(15,23,42,0.04)] dark:shadow-none space-y-2">
                  {eduDetails.mnemonic && (
                    <div className="space-y-1 dark:space-y-0">
                      <div className="flex items-center gap-1.5 font-bold text-[#111318] dark:hidden">
                        <Lightbulb className="w-3.5 h-3.5 text-[#D97706] shrink-0" />
                        <span>Mnemonic Hook</span>
                      </div>
                      <p className="text-[#374151] dark:text-white leading-relaxed">
                        <span className="hidden dark:inline font-semibold text-[#FB923C]">Mnemonic Hook: </span>
                        {eduDetails.mnemonic}
                      </p>
                    </div>
                  )}
                  {eduDetails.exampleSentence && (
                    <div className={`text-[11px] sm:text-xs dark:text-[13px] text-[#374151] dark:text-[#9CA3AF] italic ${eduDetails.mnemonic ? 'pt-1.5 dark:pt-0 border-t border-[#E5E0D8] dark:border-t-0' : ''}`}>
                      <span className="font-semibold dark:font-normal text-[#6B7280] dark:text-[#9CA3AF] not-italic dark:italic">Example: </span>“{eduDetails.exampleSentence}”
                    </div>
                  )}
                </div>
              )}

              {/* Option explanations Section (Collapsed by default until tapped) */}
              <div className="bg-white dark:bg-[#111318] border border-[#E5E0D8] dark:border-[#272B36] rounded-2xl p-3.5 sm:p-4 shadow-[0_1px_2px_rgba(15,23,42,0.04)] dark:shadow-none space-y-2.5 dark:space-y-3">
                <button
                  type="button"
                  onClick={handleToggleOptionBreakdown}
                  aria-expanded={showAllOptionBreakdown}
                  className={`w-full flex items-center justify-between gap-2 text-left cursor-pointer ${
                    showAllOptionBreakdown ? 'border-b border-[#E5E0D8] dark:border-[#272B36] pb-2.5' : ''
                  }`}
                >
                  <div className="flex items-center gap-2 min-w-0">
                    <Layers className="w-4 h-4 text-[#C2410C] dark:text-[#FBBF24] shrink-0" aria-hidden="true" />
                    <h3 className="text-[13px] sm:text-sm font-bold text-[#111318] dark:text-xs dark:font-semibold dark:uppercase dark:tracking-wide dark:text-white leading-snug">
                      <span className="dark:hidden">Option explanations</span>
                      <span className="hidden dark:inline">All 4 Options Meaning &amp; Explanation:</span>
                    </h3>
                  </div>
                  <span className="text-[#374151] hover:text-[#111318] dark:text-[#9CA3AF] dark:hover:text-white text-xs flex items-center gap-1 font-medium shrink-0 px-1.5 py-0.5 rounded-lg transition-colors">
                    <span>{showAllOptionBreakdown ? 'Hide' : 'Show All'}</span>
                    {showAllOptionBreakdown ? (
                      <ChevronUp className="w-4 h-4 dark:w-3.5 dark:h-3.5" aria-hidden="true" />
                    ) : (
                      <ChevronDown className="w-4 h-4 dark:w-3.5 dark:h-3.5" aria-hidden="true" />
                    )}
                  </span>
                </button>

                {showAllOptionBreakdown && (
                  <div className="space-y-2.5">
                    {optionDetails.map((detail, idx) => {
                      const letter = String.fromCharCode(65 + idx);
                      const isCorrect = detail.isCorrect;
                      const isUserChoice = selectedOption === idx;
                      const isSelectedIncorrect = isUserChoice && !isCorrect;

                      return (
                        <div
                          key={idx}
                          className={`px-3 py-2.5 dark:p-3.5 rounded-xl border transition-all ${
                            isCorrect
                              ? 'bg-[#F0FDFA] border-[#0F766E]/50 text-[#003733] dark:bg-[#0D2C28] dark:border-[#14B8A6] dark:text-white shadow-2xs dark:shadow-none'
                              : isSelectedIncorrect
                              ? 'bg-[#FEF2F2] border-[#B91C1C]/50 text-[#93000A] dark:bg-[#331517] dark:border-[#DC2626] dark:text-white'
                              : 'bg-[#FAF8F5] border-[#E5E0D8] text-[#374151] dark:bg-[#181B22] dark:border-[#272B36] dark:text-[#D1D5DB]'
                          }`}
                        >
                          <div className="flex items-start justify-between gap-2">
                            <div className="flex items-center gap-2.5 min-w-0 flex-1">
                              <span
                                className={`w-5 h-5 dark:w-7 dark:h-7 rounded-md dark:rounded-lg font-daybreak-mono text-[11px] dark:text-xs font-black dark:font-semibold flex items-center justify-center border shrink-0 ${
                                  isCorrect
                                    ? 'bg-[#0F766E] border-[#0F766E] text-white dark:bg-[#0F766E] dark:border-[#0F766E] dark:text-white'
                                    : isSelectedIncorrect
                                    ? 'bg-[#B91C1C] border-[#B91C1C] text-white dark:bg-[#DC2626] dark:border-[#DC2626] dark:text-white'
                                    : 'bg-white border-[#D1C7B8] text-[#374151] dark:bg-[#111318] dark:border-[#272B36] dark:text-[#9CA3AF]'
                                }`}
                              >
                                {letter}
                              </span>
                              <span className={`font-bold dark:font-semibold text-[13px] sm:text-sm dark:text-[15px] leading-snug break-words min-w-0 ${
                                isCorrect
                                  ? 'text-[#003733] dark:text-white'
                                  : isSelectedIncorrect
                                  ? 'text-[#93000A] dark:text-white'
                                  : 'text-[#111318] dark:text-white'
                              }`}>
                                {detail.option}
                              </span>
                            </div>

                            {/* Day Mode icons + Dark Mode status capsules */}
                            {isCorrect ? (
                              <>
                                <span
                                  className="dark:hidden shrink-0 mt-0.5 text-[#0F766E]"
                                  role="img"
                                  aria-label="Correct option"
                                  title="Correct option"
                                >
                                  <Check className="w-4 h-4 stroke-[2.75]" aria-hidden="true" />
                                </span>
                                <span className="hidden dark:inline-flex shrink-0 items-center px-2 py-0.5 rounded-full bg-[#111318] border border-[#14B8A6] text-[11px] font-semibold text-[#2DD4BF]">
                                  ✓ Correct Option
                                </span>
                              </>
                            ) : isSelectedIncorrect ? (
                              <>
                                <span
                                  className="dark:hidden shrink-0 mt-0.5 text-[#B91C1C]"
                                  role="img"
                                  aria-label="Selected incorrect option"
                                  title="Selected incorrect option"
                                >
                                  <X className="w-4 h-4 stroke-[2.75]" aria-hidden="true" />
                                </span>
                                <span className="hidden dark:inline-flex shrink-0 items-center px-2 py-0.5 rounded-full bg-[#111318] border border-[#DC2626] text-[11px] font-semibold text-[#F87171]">
                                  ✕ Your Choice
                                </span>
                              </>
                            ) : (
                              <span className="hidden dark:inline-flex shrink-0 items-center px-2 py-0.5 rounded-full bg-[#111318] border border-[#272B36] text-[11px] font-medium text-[#9CA3AF]">
                                Option Meaning
                              </span>
                            )}
                          </div>

                          {(detail.hindiMeaning || detail.englishMeaning || detail.mnemonicHook) && (
                            <div className="pl-7 dark:pl-9.5 mt-1 dark:mt-1.5 space-y-0.5 dark:space-y-1">
                              {detail.hindiMeaning && (
                                <div className="text-[#C2410C] dark:text-[#FBBF24] font-semibold dark:font-medium text-xs leading-snug break-words">
                                  {detail.hindiMeaning}
                                </div>
                              )}
                              {detail.englishMeaning && (
                                <div className="text-[#374151] dark:text-[#D1D5DB] text-xs dark:text-[13px] leading-snug break-words">
                                  {detail.englishMeaning}
                                </div>
                              )}
                              {detail.mnemonicHook && (
                                <div className={`text-[11px] dark:text-xs flex items-start gap-1 pt-0.5 leading-snug ${
                                  isCorrect
                                    ? 'text-[#0F766E] dark:text-[#2DD4BF]'
                                    : 'text-[#0F766E] dark:text-[#FB923C]'
                                }`}>
                                  <Lightbulb className="w-3 h-3 text-[#0F766E] dark:hidden shrink-0 mt-0.5" aria-hidden="true" />
                                  <span className="break-words"><b className="dark:font-semibold">Hook:</b> {detail.mnemonicHook}</span>
                                </div>
                              )}
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>

              {/* Next Question CTA & Auto-Advance Control */}
              <div className="space-y-2.5 pt-0.5">
                <button
                  onClick={handleNextQuestion}
                  id="pyq-bottom-next-button"
                  className={`w-full font-bold py-3.5 px-4 rounded-xl sm:rounded-2xl text-xs sm:text-sm tracking-wide dark:uppercase dark:tracking-wider flex items-center justify-center gap-2 shadow-sm dark:shadow-none active:scale-[0.99] transition-colors duration-75 relative overflow-hidden group cursor-pointer ${
                    customTargetQueue && customQueueIndex === customTargetQueue.length - 1
                      ? 'bg-[#C2410C] hover:bg-[#9A3412] text-white dark:bg-[#C2410C] dark:hover:bg-[#D94E14] dark:text-white'
                      : 'bg-[#C2410C] hover:bg-[#9A3412] active:bg-[#6E2100] text-white shadow-[#9B2F00]/20 dark:bg-[#C2410C] dark:hover:bg-[#D94E14] dark:active:bg-[#A63508] dark:text-white'
                  }`}
                >
                  {/* Subtle timer progress bar when auto-advance active */}
                  {autoAdvanceSec > 0 && countdown > 0 && !isCountdownPaused && (
                    <div 
                      className="absolute bottom-0 left-0 top-0 bg-white/20 transition-all duration-1000 ease-linear pointer-events-none"
                      style={{ width: `${(countdown / autoAdvanceSec) * 100}%` }}
                    />
                  )}

                  <span className="relative z-10 flex items-center gap-1.5 sm:gap-2">
                    <span>
                      {customTargetQueue && customQueueIndex === customTargetQueue.length - 1
                        ? `FINISH DRILL & VIEW RESULTS (${totalCustomQuestions}/${totalCustomQuestions}) 🏆`
                        : 'Next Question'}
                    </span>
                    {autoAdvanceSec > 0 && countdown > 0 && (
                      <span className="bg-black/20 dark:bg-black/25 border border-white/25 text-white text-[10px] sm:text-[11px] px-2 py-0.5 rounded-full font-daybreak-mono font-bold tabular-nums">
                        {isCountdownPaused ? 'Paused' : `${countdown}s`}
                      </span>
                    )}
                    <ChevronRight className="w-4 h-4 group-hover:translate-x-1 transition-transform" />
                  </span>
                </button>

                {/* Auto-Next Time Option Pill Selector */}
                <div className="flex items-center justify-between bg-white dark:bg-[#111318] border border-[#E5E0D8] dark:border-[#272B36] rounded-2xl dark:rounded-xl px-3.5 py-2 dark:px-4 dark:py-2.5 text-xs shadow-[0_1px_2px_rgba(15,23,42,0.04)] dark:shadow-none">
                  <div className="flex items-center gap-1.5 text-[#374151] dark:text-[#D1D5DB] text-[11px] dark:text-xs font-semibold">
                    <Timer className="w-3.5 h-3.5 text-[#374151] dark:text-[#FB923C]" />
                    <span className="dark:hidden">Auto-Next:</span>
                    <span className="hidden dark:inline">Auto-Next Timer:</span>
                  </div>

                  <div className="flex items-center gap-1">
                    {[
                      { sec: 0, label: 'Off' },
                      { sec: 3, label: '3s' },
                      { sec: 5, label: '5s' },
                      { sec: 8, label: '8s' },
                    ].map(opt => (
                      <button
                        key={opt.sec}
                        onClick={() => {
                          soundManager.playTap();
                          handleSetAutoAdvance(opt.sec);
                        }}
                        className={`px-2.5 py-1 rounded-full dark:rounded-lg text-[11px] dark:text-xs font-bold dark:font-semibold transition-all cursor-pointer ${
                          opt.sec > 0 ? 'dark:font-daybreak-mono tabular-nums' : ''
                        } ${
                          autoAdvanceSec === opt.sec
                            ? 'bg-[#C2410C] text-white shadow-xs dark:bg-[#C2410C] dark:text-white dark:border dark:border-[#C2410C] dark:shadow-none'
                            : 'bg-[#F3EFE9] text-[#374151] hover:text-[#111318] hover:bg-[#EAE3D8] dark:bg-[#181B22] dark:border dark:border-[#272B36] dark:text-[#9CA3AF] dark:hover:text-white dark:hover:bg-[#222630]'
                        }`}
                        title={opt.sec === 0 ? 'Manual Next button click' : `Automatically advance to next question in ${opt.sec}s`}
                      >
                        {opt.label}
                      </button>
                    ))}
                    {autoAdvanceSec > 0 && isAnswered && (
                      <button
                        onClick={() => setIsCountdownPaused(!isCountdownPaused)}
                        className="ml-1 p-1 sm:px-1.5 rounded-lg bg-[#F3EFE9] border border-[#E5E0D8] text-[#C2410C] hover:bg-[#EAE3D8] dark:bg-[#181B22] dark:border-[#272B36] dark:text-[#FB923C] dark:hover:bg-[#222630] text-[10px] flex items-center gap-0.5 font-bold cursor-pointer"
                        title={isCountdownPaused ? 'Resume auto timer' : 'Pause auto timer'}
                      >
                        {isCountdownPaused ? <Play className="w-3 h-3" /> : <Pause className="w-3 h-3" />}
                        <span className="hidden sm:inline text-[9px]">{isCountdownPaused ? 'Resume' : 'Pause'}</span>
                      </button>
                    )}
                  </div>
                </div>
              </div>
            </div>
          )}
        </div>
      )}

      {/* AdSense / AdMob Banner Slot (Free users only, gated by ADS_ENABLED) */}
      {ADS_ENABLED && !isPremium && (
        <div className="pt-2">
          <AdSenseUnit slotId={ADSENSE_BANNER_SLOT} format="horizontal" isPremium={isPremium} />
        </div>
      )}

      {/* Spaced Repetition System (SRS) Due & Mastered Info Modal */}
      {showSrsInfoModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/45 dark:bg-black/80 backdrop-blur-sm animate-fade-in">
          <div className="bg-white dark:bg-[#111318] border border-[#E5E0D8] dark:border-[#272B36] w-full max-w-md rounded-2xl p-5 shadow-2xl text-[#111318] dark:text-[#D1D5DB] relative overflow-hidden max-h-[90vh] flex flex-col">
            <div className="flex items-center justify-between pb-3 border-b border-[#E5E0D8] dark:border-[#272B36]">
              <div className="flex items-center gap-2">
                <div className="p-1.5 rounded-lg bg-[#FFF7ED] text-[#C2410C] dark:bg-[#3A190A] dark:border dark:border-[#8A4423] dark:text-[#FB923C]">
                  <BookOpen className="w-4 h-4" />
                </div>
                <div>
                  <h3 className="font-bold text-sm sm:text-base text-[#111318] dark:text-white">How Due & Mastered Work</h3>
                  <p className="text-[11px] text-[#6B7280] dark:text-[#9CA3AF]">Scientifically optimized Spaced Repetition (SRS)</p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setShowSrsInfoModal(false)}
                className="p-1.5 rounded-lg hover:bg-[#F3EFE9] text-[#6B7280] hover:text-[#111318] dark:hover:bg-[#181B22] dark:text-[#9CA3AF] dark:hover:text-white transition-colors cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="py-3.5 space-y-3 overflow-y-auto text-xs leading-relaxed text-[#374151] dark:text-[#D1D5DB]">
              {/* Due Explanation */}
              <div className="bg-[#EFF6FF] dark:bg-[#0D2C28] border border-[#DBEAFE] dark:border-[#14B8A6]/60 rounded-xl p-3">
                <div className="flex items-center gap-1.5 font-bold text-[#0051AF] dark:text-[#2DD4BF] mb-1">
                  <Timer className="w-4 h-4" />
                  <span>Due ({schedulerStats.dueCount} words)</span>
                </div>
                <p className="text-[#374151] dark:text-[#D1D5DB] text-[11px]">
                  Words or questions you have practiced previously whose memory retention interval has elapsed. Practicing them right when they are <b>Due</b> cements them into your long-term memory just before you forget them.
                </p>
                <div className="mt-2 text-[10px] text-[#0051AF] dark:text-[#2DD4BF] bg-white dark:bg-[#111318] border border-[#DBEAFE] dark:border-[#14B8A6]/40 rounded-lg p-2 font-daybreak-mono">
                  • Mistakes repeat in ~20-30 questions & next day<br/>
                  • Correct answers space out: 3d → 7d → 14d → 30d
                </div>
              </div>

              {/* Mastered Explanation */}
              <div className="bg-[#FEF3C7] dark:bg-[#2E2008] border border-[#FDE68A] dark:border-[#92400E] rounded-xl p-3">
                <div className="flex items-center gap-1.5 font-bold text-[#B45309] dark:text-[#FBBF24] mb-1">
                  <Award className="w-4 h-4" />
                  <span>Mastered ({schedulerStats.masteredCount} words)</span>
                </div>
                <p className="text-[#78350F] dark:text-[#D1D5DB] text-[11px]">
                  Words you have successfully answered correctly <b>4+ consecutive times</b> across <b>multiple distinct days</b> with zero active lapses.
                </p>
                <p className="text-[#92400E] dark:text-[#9CA3AF] text-[10px] mt-1.5">
                  Mastered words are locked in your permanent memory and scheduled at long 30–60 day intervals so you focus more time on unmastered or tricky questions.
                </p>
              </div>

              {/* Memory Stages Breakdown */}
              <div className="bg-[#FAF8F5] dark:bg-[#181B22] border border-[#E5E0D8] dark:border-[#272B36] rounded-xl p-3">
                <h4 className="font-bold text-[#111318] dark:text-white text-xs mb-2">Memory Retention Stages</h4>
                <div className="space-y-1.5 text-[11px]">
                  <div className="flex items-center justify-between">
                    <span className="text-[#6B7280] dark:text-[#9CA3AF]">1. New</span>
                    <span className="text-[#374151] dark:text-[#D1D5DB]">Unseen PYQ questions</span>
                  </div>
                  <div className="flex items-center justify-between">
                    <span className="text-[#B45309] dark:text-[#FB923C] font-medium">2. Learning</span>
                    <span className="text-[#374151] dark:text-[#D1D5DB]">1 review or recent mistake</span>
                  </div>
                  <div className="flex items-center justify-between">
                    <span className="text-[#0051AF] dark:text-[#2DD4BF] font-medium">3. Familiar</span>
                    <span className="text-[#374151] dark:text-[#D1D5DB]">2 correct in a row (3d interval)</span>
                  </div>
                  <div className="flex items-center justify-between">
                    <span className="text-[#6D28D9] dark:text-[#C4B5FD] font-medium">4. Strong</span>
                    <span className="text-[#374151] dark:text-[#D1D5DB]">3 correct in a row (7-14d interval)</span>
                  </div>
                  <div className="flex items-center justify-between font-bold">
                    <span className="text-[#0F766E] dark:text-[#FBBF24] flex items-center gap-1">
                      <Award className="w-3 h-3" /> 5. Mastered
                    </span>
                    <span className="text-[#0F766E] dark:text-[#FBBF24]">4+ correct across 2+ days</span>
                  </div>
                </div>
              </div>
            </div>

            <div className="pt-2 border-t border-[#E5E0D8] dark:border-[#272B36]">
              <button
                type="button"
                onClick={() => setShowSrsInfoModal(false)}
                className="w-full py-2.5 bg-[#C2410C] hover:bg-[#9A3412] dark:bg-[#C2410C] dark:hover:bg-[#D94E14] active:scale-98 text-white font-bold rounded-xl text-xs transition-all cursor-pointer"
              >
                Got It, Keep Practicing
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Question Discrepancy / Report Modal */}
      {showReportModal && currentQ && (
        <ReportQuestionModal
          question={currentQ}
          onClose={() => setShowReportModal(false)}
        />
      )}

      {/* Admin-Only Inline Database-Connected Question Editor */}
      {showAdminEditModal && canAdminEdit && currentQ && (
        <AdminQuestionEditModal
          question={currentQ}
          contextLabel="PYQ Drill Inline Edit"
          onClose={() => setShowAdminEditModal(false)}
          onSaved={(savedQ) => {
            setCurrentQ(savedQ);
            saveStoredActiveDrill({
              question: savedQ,
              selectedOption,
              isAnswered,
              category,
              exam,
              customSessionTitle,
              customQueueIndex,
            });
          }}
          onHidden={() => {
            setShowAdminEditModal(false);
            saveStoredActiveDrill(null);
            proceedWithNextQuestion();
          }}
          onDeleted={() => {
            setShowAdminEditModal(false);
            saveStoredActiveDrill(null);
            proceedWithNextQuestion();
          }}
        />
      )}

      {/* Support & Help Modal */}
      {showSupportModal && (
        <SupportModal
          onClose={() => setShowSupportModal(false)}
          prefilledSubject={`[PYQ Drill Support] VocabClash Question: "${currentQ?.wordOrPhrase || ''}"`}
          prefilledBody={`Hi VocabClash Support,\n\nI am practicing in PYQ Drill Mode and have a query regarding word: "${currentQ?.wordOrPhrase || ''}" (ID: ${currentQ?.id || ''}).\n\nIssue/Query details:`}
        />
      )}

      {/* Non-logged-in Guest Conversion Modal (after 10 PYQ Drill questions) */}
      <GuestConversionModal
        isOpen={showGuestPyqModal}
        variant="pyq_10"
        stats={guestPyqStats}
        onClose={handleGuestPyqModalClose}
        onSuccess={handleGuestPyqModalSuccess}
        onGoogleClick={trackGuestPyqSignupClick}
      />
    </div>
  );
};
