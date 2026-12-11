import { QuestionCategory } from '../types';

export interface DailyChallengeAttempt {
  date: string; // ISO format "YYYY-MM-DD"
  timestamp: number;
  totalQuestions: number; // usually 20
  answeredCount: number;
  correctCount: number;
  wrongCount: number;
  score: number; // Marks (e.g. 1 mark per correct or total marks)
  maxMarks: number; // usually 20
  percentage: number; // Accuracy percentage (0-100)
  timeTakenSeconds: number; // Seconds spent (0-120)
  categoryBreakdown?: Record<QuestionCategory, { total: number; correct: number }>;
  rankPointsAwarded?: number;
  challengeId?: string;
  hasQuestionReview?: boolean;
  unansweredCount?: number;
  userId?: string;
  userEmail?: string;
}

export interface DailyChallengeReportStats {
  avgAccuracy: number | null; // e.g. 36.8 or null if 0 attempts
  avgSpeed: number; // Average total challenge completion duration in seconds (legacy alias)
  avgTimeSeconds: number; // Average total challenge completion duration in seconds
  bestScore: number; // Maximum marks scored out of 20
  completedDays: number; // Unique calendar days with a completed challenge in window
  totalAttempts: number;
  latestAttempt: DailyChallengeAttempt | null;
}

/**
 * Returns today's date formatted as YYYY-MM-DD in India Standard Time (Asia/Kolkata).
 * Ensures a single synchronized calendar date for all users worldwide.
 */
export function getTodayDateString(date: Date = new Date()): string {
  try {
    const formatter = new Intl.DateTimeFormat('en-US', {
      timeZone: 'Asia/Kolkata',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    });
    const parts = formatter.formatToParts(date);
    let year = '';
    let month = '';
    let day = '';
    for (const part of parts) {
      if (part.type === 'year') year = part.value;
      if (part.type === 'month') month = part.value.padStart(2, '0');
      if (part.type === 'day') day = part.value.padStart(2, '0');
    }
    if (year && month && day) {
      return `${year}-${month}-${day}`;
    }
  } catch {}

  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

/**
 * Formats a date string for display (e.g. "Dec 5")
 */
export function formatDisplayDate(dateStr: string): string {
  try {
    const [year, month, day] = dateStr.split('-').map(Number);
    const d = new Date(year, month - 1, day);
    return d.toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
  } catch {
    return dateStr;
  }
}

/**
 * Formats seconds into MM:SS or Xs string (e.g. "47s", "1m 24s")
 */
export function formatDuration(seconds: number): string {
  if (!isFinite(seconds) || isNaN(seconds) || seconds < 0) {
    return '0s';
  }
  const rounded = Math.round(seconds);
  const mins = Math.floor(rounded / 60);
  const secs = rounded % 60;
  if (mins === 0) return `${secs}s`;
  return `${mins}m ${secs.toString().padStart(2, '0')}s`;
}

/**
 * Parses numeric, ISO string, or Firestore Timestamp values into epoch milliseconds.
 */
function parseTimestampMs(rawTs: any): number | null {
  if (typeof rawTs === 'number' && isFinite(rawTs) && rawTs > 0) {
    // Handle epoch seconds if accidentally stored as 10-digit seconds
    return rawTs < 1e11 ? rawTs * 1000 : rawTs;
  }
  if (rawTs && typeof rawTs === 'object') {
    if (typeof rawTs.toMillis === 'function') {
      try {
        const ms = rawTs.toMillis();
        if (typeof ms === 'number' && isFinite(ms) && ms > 0) return ms;
      } catch {}
    }
    if (typeof rawTs.seconds === 'number' && isFinite(rawTs.seconds) && rawTs.seconds > 0) {
      return rawTs.seconds * 1000 + Math.floor((rawTs.nanoseconds || 0) / 1e6);
    }
    if (typeof rawTs._seconds === 'number' && isFinite(rawTs._seconds) && rawTs._seconds > 0) {
      return rawTs._seconds * 1000 + Math.floor((rawTs._nanoseconds || 0) / 1e6);
    }
  }
  if (typeof rawTs === 'string' && rawTs.trim()) {
    const parsed = Date.parse(rawTs.trim());
    if (isFinite(parsed) && parsed > 0) return parsed;
  }
  return null;
}

/**
 * Extracts a canonical YYYY-MM-DD calendar date in IST from string or timestamp inputs.
 */
function parseCalendarDateString(rawDate: any): string {
  if (typeof rawDate === 'string') {
    const trimmed = rawDate.trim();
    if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) {
      return trimmed;
    }
    // Full ISO datetime string (e.g. "2026-12-04T19:15:00.000Z") -> convert in Asia/Kolkata IST
    const parsedMs = Date.parse(trimmed);
    if (isFinite(parsedMs) && parsedMs > 0) {
      return getTodayDateString(new Date(parsedMs));
    }
  }
  const ms = parseTimestampMs(rawDate);
  if (ms !== null) {
    return getTodayDateString(new Date(ms));
  }
  return '';
}

/**
 * Normalizes any historical, cloud, or client Daily Challenge attempt into
 * a canonical, strictly typed DailyChallengeAttempt object.
 * Guarantees finite numbers for all metrics, eliminating NaN, undefined, or malformed values.
 */
export function normalizeDailyChallengeAttempt(raw: any): DailyChallengeAttempt | null {
  if (!raw || typeof raw !== 'object') return null;

  // 1. Timestamp (parsed early so it can also act as fallback for date derivation)
  const parsedTimestamp =
    parseTimestampMs(raw.timestamp) ??
    parseTimestampMs(raw.completedAt) ??
    parseTimestampMs(raw.updatedAt);

  // 2. Date string validation (YYYY-MM-DD in IST)
  let date =
    parseCalendarDateString(raw.date) ||
    parseCalendarDateString(raw.dateKey) ||
    parseCalendarDateString(raw.day) ||
    parseCalendarDateString(raw.challengeDate);

  if (!date && parsedTimestamp !== null) {
    try {
      date = getTodayDateString(new Date(parsedTimestamp));
    } catch {}
  }
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) {
    console.warn('[Daily Challenge Normalizer] Excluded record with invalid date:', raw);
    return null;
  }

  // 3. Total Questions & Max Marks
  const totalQuestions =
    typeof raw.totalQuestions === 'number' && isFinite(raw.totalQuestions) && raw.totalQuestions > 0
      ? raw.totalQuestions
      : typeof raw.total === 'number' && isFinite(raw.total) && raw.total > 0
      ? raw.total
      : typeof raw.maxMarks === 'number' && isFinite(raw.maxMarks) && raw.maxMarks > 0
      ? raw.maxMarks
      : 20;

  // 4. Score (Marks)
  const scoreRaw = raw.score ?? raw.marks ?? raw.correctCount ?? raw.correctAnswers ?? raw.correct;
  let score = 0;
  if (typeof scoreRaw === 'number' && isFinite(scoreRaw)) {
    score = Math.max(0, Math.min(totalQuestions, Math.round(scoreRaw)));
  } else if (typeof scoreRaw === 'string') {
    const parsed = parseInt(scoreRaw, 10);
    if (isFinite(parsed)) score = Math.max(0, Math.min(totalQuestions, parsed));
  }

  const correctCount =
    typeof raw.correctCount === 'number' && isFinite(raw.correctCount)
      ? Math.max(0, Math.min(totalQuestions, raw.correctCount))
      : typeof raw.correctAnswers === 'number' && isFinite(raw.correctAnswers)
      ? Math.max(0, Math.min(totalQuestions, raw.correctAnswers))
      : typeof raw.correct === 'number' && isFinite(raw.correct)
      ? Math.max(0, Math.min(totalQuestions, raw.correct))
      : score;

  const answeredCount =
    typeof raw.answeredCount === 'number' && isFinite(raw.answeredCount)
      ? Math.max(correctCount, Math.min(totalQuestions, raw.answeredCount))
      : typeof raw.answered === 'number' && isFinite(raw.answered)
      ? Math.max(correctCount, Math.min(totalQuestions, raw.answered))
      : totalQuestions;

  const wrongCount =
    typeof raw.wrongCount === 'number' && isFinite(raw.wrongCount) && raw.wrongCount >= 0
      ? Math.min(totalQuestions - correctCount, Math.round(raw.wrongCount))
      : Math.max(0, answeredCount - correctCount);

  // 5. Accuracy Percentage (0 - 100)
  // Accommodates raw.percentage, raw.accuracy, string forms like "40%", or safely derives from score/totalQuestions
  let percentage: number;
  const rawPercentage = raw.percentage ?? raw.accuracy;
  if (typeof rawPercentage === 'number' && isFinite(rawPercentage) && !isNaN(rawPercentage)) {
    if (rawPercentage > 0 && rawPercentage <= 1 && totalQuestions > 1) {
      percentage = Math.round(rawPercentage * 100 * 10) / 10;
    } else {
      percentage = Math.min(100, Math.max(0, Math.round(rawPercentage * 10) / 10));
    }
  } else if (typeof rawPercentage === 'string') {
    const cleaned = parseFloat(rawPercentage.replace('%', '').trim());
    if (isFinite(cleaned) && !isNaN(cleaned)) {
      if (cleaned > 0 && cleaned <= 1 && totalQuestions > 1) {
        percentage = Math.round(cleaned * 100 * 10) / 10;
      } else {
        percentage = Math.min(100, Math.max(0, Math.round(cleaned * 10) / 10));
      }
    } else {
      percentage = totalQuestions > 0 ? Math.round((score / totalQuestions) * 100 * 10) / 10 : 0;
    }
  } else {
    percentage = totalQuestions > 0 ? Math.round((score / totalQuestions) * 100 * 10) / 10 : 0;
  }

  // 6. Duration (Seconds)
  // Accommodates raw.timeTakenSeconds, raw.speed, raw.timeTaken, raw.duration, raw.elapsedSeconds, raw.elapsedTime, raw.time
  const rawDuration =
    raw.timeTakenSeconds ??
    raw.elapsedSeconds ??
    raw.speed ??
    raw.timeTaken ??
    raw.duration ??
    raw.elapsedTime ??
    raw.time;

  let timeTakenSeconds = 0;
  if (typeof rawDuration === 'number' && isFinite(rawDuration) && !isNaN(rawDuration)) {
    if (rawDuration > 1000 && rawDuration <= 600000 && rawDuration % 1000 === 0) {
      timeTakenSeconds = Math.round(rawDuration / 1000);
    } else {
      timeTakenSeconds = Math.max(0, Math.round(rawDuration));
    }
  } else if (typeof rawDuration === 'string') {
    const s = rawDuration.trim();
    if (/^\d+(\.\d+)?s$/i.test(s)) {
      timeTakenSeconds = Math.max(0, Math.round(parseFloat(s)));
    } else if (/^\d+:\d+$/.test(s)) {
      const [m, sc] = s.split(':').map(Number);
      timeTakenSeconds = (m || 0) * 60 + (sc || 0);
    } else {
      const mMatch = s.match(/(?:(\d+)m)?\s*(?:(\d+)s)?/i);
      if (mMatch && (mMatch[1] || mMatch[2])) {
        const mins = mMatch[1] ? parseInt(mMatch[1], 10) : 0;
        const secs = mMatch[2] ? parseInt(mMatch[2], 10) : 0;
        timeTakenSeconds = mins * 60 + secs;
      } else {
        const num = parseFloat(s);
        if (isFinite(num) && !isNaN(num)) {
          timeTakenSeconds = Math.max(0, Math.round(num));
        }
      }
    }
  }

  // 7. Timestamp fallback
  let timestamp = parsedTimestamp ?? 0;
  if (!timestamp) {
    // Deterministic fallback derived from the attempt's calendar date rather than Date.now(),
    // so older records without a timestamp never accidentally outrank newer records on merge.
    const fallbackMs = Date.parse(`${date}T12:00:00+05:30`);
    timestamp = isFinite(fallbackMs) ? fallbackMs : Date.now();
  }

  // 8. Rank points awarded
  const rankPointsAwarded =
    typeof raw.rankPointsAwarded === 'number' && isFinite(raw.rankPointsAwarded) && raw.rankPointsAwarded >= 0
      ? raw.rankPointsAwarded
      : typeof raw.lpEarned === 'number' && isFinite(raw.lpEarned) && raw.lpEarned >= 0
      ? raw.lpEarned
      : typeof raw.lp === 'number' && isFinite(raw.lp) && raw.lp >= 0
      ? raw.lp
      : 0;

  const unansweredCount =
    typeof raw.unansweredCount === 'number' && isFinite(raw.unansweredCount) && raw.unansweredCount >= 0
      ? Math.min(totalQuestions, Math.round(raw.unansweredCount))
      : Math.max(0, totalQuestions - answeredCount);

  return {
    date,
    timestamp,
    totalQuestions,
    answeredCount,
    correctCount,
    wrongCount,
    unansweredCount,
    score,
    maxMarks: totalQuestions,
    percentage,
    timeTakenSeconds,
    rankPointsAwarded,
    challengeId: typeof raw.challengeId === 'string' && raw.challengeId.trim() ? raw.challengeId.trim() : `dc_${date}`,
    hasQuestionReview: typeof raw.hasQuestionReview === 'boolean' ? raw.hasQuestionReview : undefined,
    categoryBreakdown: raw.categoryBreakdown,
    userId: raw.userId || raw.uid,
    userEmail: raw.userEmail,
  };
}

/**
 * Extracts all Daily Challenge attempts stored on a Firestore root user document,
 * supporting:
 * 1. `dailyChallengeHistory` array
 * 2. Nested `dailyChallenges` map (`{ "YYYY-MM-DD": attempt }`)
 * 3. Legacy literal top-level dotted fields (`"dailyChallenges.YYYY-MM-DD"`)
 *    written by earlier `setDoc(..., { merge: true })` calls.
 */
export function extractDailyChallengesFromRootDoc(
  data: Record<string, any> | null | undefined
): DailyChallengeAttempt[] {
  if (!data || typeof data !== 'object') return [];
  const collected: any[] = [];

  if (Array.isArray(data.dailyChallengeHistory)) {
    for (const item of data.dailyChallengeHistory) {
      if (item && typeof item === 'object') {
        collected.push(item);
      }
    }
  }

  if (data.dailyChallenges && typeof data.dailyChallenges === 'object' && !Array.isArray(data.dailyChallenges)) {
    for (const [dateKey, item] of Object.entries(data.dailyChallenges)) {
      if (item && typeof item === 'object') {
        collected.push({ ...(item as Record<string, any>), date: (item as any).date || dateKey });
      }
    }
  }

  // Recover records trapped under literal top-level "dailyChallenges.YYYY-MM-DD" keys
  for (const [key, value] of Object.entries(data)) {
    const match = /^dailyChallenges\.(\d{4}-\d{2}-\d{2})$/.exec(key);
    if (match && value && typeof value === 'object') {
      collected.push({ ...(value as Record<string, any>), date: (value as any).date || match[1] });
    }
  }

  return deduplicateDailyChallengeHistory(collected);
}

/**
 * Deduplicates and sorts challenge attempts by date ascending, ensuring
 * exactly one canonical attempt per calendar date.
 * Strictly preserves the existing product semantics of saveDailyChallengeAttempt & server.ts
 * where the latest completed attempt of the day is the official active result.
 */
export function deduplicateDailyChallengeHistory(attempts: any[]): DailyChallengeAttempt[] {
  if (!Array.isArray(attempts)) return [];

  const map = new Map<string, DailyChallengeAttempt>();

  for (const item of attempts) {
    const normalized = normalizeDailyChallengeAttempt(item);
    if (!normalized) continue;

    const existing = map.get(normalized.date);
    if (!existing) {
      map.set(normalized.date, normalized);
    } else {
      // The latest completed attempt represents the official daily challenge result;
      // preserve awarded LP and review availability flag if a duplicate copy omitted them.
      if (normalized.timestamp > existing.timestamp) {
        map.set(normalized.date, {
          ...normalized,
          rankPointsAwarded: normalized.rankPointsAwarded || existing.rankPointsAwarded || 0,
          hasQuestionReview: normalized.hasQuestionReview || existing.hasQuestionReview || undefined,
        });
      } else if (normalized.timestamp === existing.timestamp) {
        const mergedLp = Math.max(normalized.rankPointsAwarded || 0, existing.rankPointsAwarded || 0);
        const preferred =
          normalized.timeTakenSeconds > 0 && existing.timeTakenSeconds === 0
            ? normalized
            : existing;
        map.set(normalized.date, {
          ...preferred,
          rankPointsAwarded: mergedLp,
          hasQuestionReview: normalized.hasQuestionReview || existing.hasQuestionReview || undefined,
        });
      } else {
        const nextLp = existing.rankPointsAwarded || normalized.rankPointsAwarded || 0;
        const nextHasReview = existing.hasQuestionReview || normalized.hasQuestionReview || undefined;
        if (nextLp !== existing.rankPointsAwarded || nextHasReview !== existing.hasQuestionReview) {
          map.set(normalized.date, {
            ...existing,
            rankPointsAwarded: nextLp,
            hasQuestionReview: nextHasReview,
          });
        }
      }
    }
  }

  return Array.from(map.values()).sort((a, b) => a.date.localeCompare(b.date));
}

/**
 * Calculates the calendar day offset between an attempt date and the 30-day window start date (0 to 29).
 */
export function getCalendarDayOffset(dateStr: string, startDateStr: string): number {
  try {
    const [y1, m1, d1] = dateStr.split('-').map(Number);
    const [y0, m0, d0] = startDateStr.split('-').map(Number);
    const dateObj = new Date(y1, m1 - 1, d1);
    const startObj = new Date(y0, m0 - 1, d0);
    const diffMs = dateObj.getTime() - startObj.getTime();
    return Math.max(0, Math.min(29, Math.round(diffMs / (1000 * 60 * 60 * 24))));
  } catch {
    return 0;
  }
}

/**
 * Returns the rolling 30-calendar-day range ending today in India Standard Time.
 * (e.g. today Oct 2 -> startDate Sep 3, endDate Oct 2 inclusive = 30 calendar days).
 */
export function getLast30DaysRange(todayStr: string = getTodayDateString()): { startDate: string; endDate: string } {
  const [y, m, d] = todayStr.split('-').map(Number);
  const today = new Date(y, m - 1, d);
  const past30 = new Date(today);
  past30.setDate(past30.getDate() - 29); // 30 calendar days inclusive
  const startYear = past30.getFullYear();
  const startMonth = String(past30.getMonth() + 1).padStart(2, '0');
  const startDay = String(past30.getDate()).padStart(2, '0');
  return {
    startDate: `${startYear}-${startMonth}-${startDay}`,
    endDate: todayStr,
  };
}

/**
 * Filters normalized challenge attempts to ONLY those falling within the last 30 calendar days.
 * Older records remain safely stored in Firebase and local storage; they are only filtered for report display.
 */
export function getLast30DaysChallengeAttempts(
  history: any[],
  todayStr: string = getTodayDateString()
): DailyChallengeAttempt[] {
  const deduplicated = deduplicateDailyChallengeHistory(history);
  const { startDate, endDate } = getLast30DaysRange(todayStr);

  return deduplicated.filter(attempt => attempt.date >= startDate && attempt.date <= endDate);
}

/**
 * Computes deterministic aggregate statistics from valid challenge attempts within the 30-day window.
 * Missing days are NOT counted as zeroes and do NOT penalize averages.
 */
export function calculateDailyChallengeReportStats(attempts: DailyChallengeAttempt[]): DailyChallengeReportStats {
  if (!Array.isArray(attempts) || attempts.length === 0) {
    return {
      avgAccuracy: null,
      avgSpeed: 0,
      avgTimeSeconds: 0,
      bestScore: 0,
      completedDays: 0,
      totalAttempts: 0,
      latestAttempt: null,
    };
  }

  const total = attempts.length;
  let sumAcc = 0;
  let sumTime = 0;
  let maxScore = 0;

  for (const att of attempts) {
    sumAcc += att.percentage;
    sumTime += att.timeTakenSeconds;
    if (att.score > maxScore) {
      maxScore = att.score;
    }
  }

  const avgTimeSeconds = Math.round(sumTime / total);

  return {
    avgAccuracy: Math.round((sumAcc / total) * 10) / 10,
    avgSpeed: avgTimeSeconds,
    avgTimeSeconds,
    bestScore: maxScore,
    completedDays: total,
    totalAttempts: total,
    latestAttempt: attempts[attempts.length - 1],
  };
}

export interface DailyChallengeChartPoint {
  index: number;
  x: number;
  y: number;
  value: number;
  label: string;
  showXLabel: boolean;
  isToday: boolean;
  isLatest: boolean;
  attempt: DailyChallengeAttempt;
}

export interface DailyChallengeChartLayout {
  width: number;
  height: number;
  padLeft: number;
  padRight: number;
  padTop: number;
  padBottom: number;
  plotWidth: number;
  plotHeight: number;
  yTicks: number[];
  maxY: number;
  points: DailyChallengeChartPoint[];
  linePath: string;
  areaPath: string;
  hasDateGaps: boolean;
}

/**
 * Computes responsive, collision-free SVG coordinates for the Daily Challenge performance chart.
 * Uses an attempt-based categorical X-axis over completed attempts within the last 30 days
 * so sparse histories (1–3 attempts) are balanced cleanly across the width while dense histories
 * (8–30 attempts) automatically thin X-axis date labels without losing any interactive data points.
 */
export function computeDailyChallengeChartLayout(
  attempts: DailyChallengeAttempt[],
  metric: 'accuracy' | 'score',
  containerWidth: number,
  todayStr: string = getTodayDateString()
): DailyChallengeChartLayout {
  const safeWidth = Math.max(260, Math.min(720, Math.round(containerWidth || 360)));
  const height = safeWidth < 400 ? 188 : 204;
  const isAccuracy = metric === 'accuracy';
  const padLeft = isAccuracy ? 38 : 28;
  const padRight = 18;
  const padTop = 14;
  const padBottom = 30;
  const plotWidth = Math.max(160, safeWidth - padLeft - padRight);
  const plotHeight = Math.max(96, height - padTop - padBottom);
  const maxY = isAccuracy ? 100 : 20;
  const yTicks = isAccuracy ? [0, 25, 50, 75, 100] : [0, 5, 10, 15, 20];

  const sorted = Array.isArray(attempts)
    ? [...attempts].sort((a, b) => a.date.localeCompare(b.date))
    : [];
  const n = sorted.length;

  // Detect whether there are skipped calendar days between consecutive recorded attempts
  let hasDateGaps = false;
  for (let i = 1; i < n; i++) {
    const [y0, m0, d0] = sorted[i - 1].date.split('-').map(Number);
    const [y1, m1, d1] = sorted[i].date.split('-').map(Number);
    const diffDays = Math.round(
      (Date.UTC(y1, m1 - 1, d1) - Date.UTC(y0, m0 - 1, d0)) / (1000 * 60 * 60 * 24)
    );
    if (diffDays > 1) {
      hasDateGaps = true;
      break;
    }
  }

  // Compute adaptive X positions based on attempt count
  const getXForIndex = (idx: number): number => {
    if (n <= 1) {
      return padLeft + plotWidth / 2;
    }
    if (n === 2) {
      const inset = plotWidth * 0.26;
      return idx === 0 ? padLeft + inset : padLeft + plotWidth - inset;
    }
    if (n === 3) {
      const inset = plotWidth * 0.14;
      const usable = plotWidth - inset * 2;
      return padLeft + inset + (idx / 2) * usable;
    }
    if (n <= 7) {
      const inset = Math.min(28, plotWidth * 0.08);
      const usable = plotWidth - inset * 2;
      return padLeft + inset + (idx / (n - 1)) * usable;
    }
    const inset = Math.min(18, plotWidth * 0.04);
    const usable = plotWidth - inset * 2;
    return padLeft + inset + (idx / (n - 1)) * usable;
  };

  const rawPoints = sorted.map((attempt, idx) => {
    const rawVal = isAccuracy ? attempt.percentage : attempt.score;
    const value = typeof rawVal === 'number' && isFinite(rawVal) ? rawVal : 0;
    const ratio = Math.max(0, Math.min(1, value / maxY));
    const x = Math.round(getXForIndex(idx) * 10) / 10;
    const y = Math.round((padTop + plotHeight - ratio * plotHeight) * 10) / 10;
    return {
      index: idx,
      x,
      y,
      value,
      label: formatDisplayDate(attempt.date),
      showXLabel: false,
      isToday: attempt.date === todayStr,
      isLatest: idx === n - 1,
      attempt,
    };
  });

  // Collision-free X-axis date label selection
  const minLabelGap = safeWidth < 380 ? 52 : 58;
  if (n === 1) {
    rawPoints[0].showXLabel = true;
  } else if (n > 1) {
    const span = rawPoints[n - 1].x - rawPoints[0].x;
    const maxLabels = Math.max(2, Math.floor(span / minLabelGap) + 1);
    const selectedIndices: number[] = [];

    if (n <= maxLabels) {
      // Check adjacent spacing just in case
      let lastX = -Infinity;
      for (let i = 0; i < n; i++) {
        if (i === 0 || rawPoints[i].x - lastX >= minLabelGap) {
          selectedIndices.push(i);
          lastX = rawPoints[i].x;
        }
      }
      // Guarantee last label is visible without colliding with the previous selected label
      if (selectedIndices[selectedIndices.length - 1] !== n - 1) {
        const lastSelectedIdx = selectedIndices[selectedIndices.length - 1];
        if (
          selectedIndices.length > 1 &&
          rawPoints[n - 1].x - rawPoints[lastSelectedIdx].x < minLabelGap
        ) {
          selectedIndices[selectedIndices.length - 1] = n - 1;
        } else {
          selectedIndices.push(n - 1);
        }
      }
    } else {
      const step = Math.ceil((n - 1) / (maxLabels - 1));
      let lastX = -Infinity;
      for (let i = 0; i < n - 1; i += step) {
        if (rawPoints[i].x - lastX >= minLabelGap) {
          selectedIndices.push(i);
          lastX = rawPoints[i].x;
        }
      }
      // Ensure latest date is always shown cleanly without collision
      const prevIdx = selectedIndices[selectedIndices.length - 1];
      if (
        prevIdx !== undefined &&
        selectedIndices.length > 1 &&
        rawPoints[n - 1].x - rawPoints[prevIdx].x < minLabelGap
      ) {
        selectedIndices[selectedIndices.length - 1] = n - 1;
      } else {
        selectedIndices.push(n - 1);
      }
    }

    for (const idx of selectedIndices) {
      rawPoints[idx].showXLabel = true;
    }
  }

  // Straight-segment SVG path (no Bezier overshoot)
  let linePath = '';
  let areaPath = '';
  if (rawPoints.length >= 2) {
    linePath = rawPoints
      .map((pt, i) => `${i === 0 ? 'M' : 'L'} ${pt.x} ${pt.y}`)
      .join(' ');
    const baselineY = padTop + plotHeight;
    areaPath = `${linePath} L ${rawPoints[rawPoints.length - 1].x} ${baselineY} L ${rawPoints[0].x} ${baselineY} Z`;
  }

  return {
    width: safeWidth,
    height,
    padLeft,
    padRight,
    padTop,
    padBottom,
    plotWidth,
    plotHeight,
    yTicks,
    maxY,
    points: rawPoints,
    linePath,
    areaPath,
    hasDateGaps,
  };
}
