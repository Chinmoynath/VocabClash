export interface DailyMilestone {
  index: number;
  value: number;
  ratio: number;
  label: string;
  isStart: boolean;
  isFinal: boolean;
  x: number;
  y: number;
  labelY: number;
}

export interface JourneyPoint {
  x: number;
  y: number;
}

export interface MilestoneProgressSnapshot {
  solved: number;
  target: number;
  remaining: number;
  exceededBy: number;
  percentage: number;
  pathRatio: number;
  isCompleted: boolean;
  milestones: Array<
    DailyMilestone & {
      reached: boolean;
      isCurrentCheckpoint: boolean;
    }
  >;
  indicatorPoint: JourneyPoint;
  showBetweenIndicator: boolean;
  motivationalText: string;
}

interface CubicSegment {
  p0: JourneyPoint;
  p1: JourneyPoint;
  p2: JourneyPoint;
  p3: JourneyPoint;
}

/**
 * Smooth S-wave journey path inside viewBox="0 0 400 126":
 * - Start (0%): (38, 76)
 * - Crest (~33%): (144, 44)
 * - Trough (~67%): (250, 76)
 * - Goal Peak (100%): (354, 52) — leaves room above for "+LP" reward & below for label
 */
const JOURNEY_SEGMENTS: CubicSegment[] = [
  {
    p0: { x: 38, y: 76 },
    p1: { x: 80, y: 76 },
    p2: { x: 100, y: 44 },
    p3: { x: 144, y: 44 },
  },
  {
    p0: { x: 144, y: 44 },
    p1: { x: 188, y: 44 },
    p2: { x: 206, y: 76 },
    p3: { x: 250, y: 76 },
  },
  {
    p0: { x: 250, y: 76 },
    p1: { x: 294, y: 76 },
    p2: { x: 312, y: 52 },
    p3: { x: 354, y: 52 },
  },
];

export const JOURNEY_PATH_D =
  'M 38 76 C 80 76, 100 44, 144 44 C 188 44, 206 76, 250 76 C 294 76, 312 52, 354 52';

function evalCubic(seg: CubicSegment, t: number): JourneyPoint {
  const mt = 1 - t;
  const mt2 = mt * mt;
  const mt3 = mt2 * mt;
  const t2 = t * t;
  const t3 = t2 * t;
  return {
    x: mt3 * seg.p0.x + 3 * mt2 * t * seg.p1.x + 3 * mt * t2 * seg.p2.x + t3 * seg.p3.x,
    y: mt3 * seg.p0.y + 3 * mt2 * t * seg.p1.y + 3 * mt * t2 * seg.p2.y + t3 * seg.p3.y,
  };
}

interface ArcSample {
  length: number;
  x: number;
  y: number;
}

const ARC_SAMPLES: ArcSample[] = (() => {
  const samples: ArcSample[] = [];
  const stepsPerSeg = 60;
  let cumulative = 0;
  let prev = JOURNEY_SEGMENTS[0].p0;
  samples.push({ length: 0, x: prev.x, y: prev.y });

  for (const seg of JOURNEY_SEGMENTS) {
    for (let i = 1; i <= stepsPerSeg; i++) {
      const pt = evalCubic(seg, i / stepsPerSeg);
      const dx = pt.x - prev.x;
      const dy = pt.y - prev.y;
      cumulative += Math.hypot(dx, dy);
      samples.push({ length: cumulative, x: pt.x, y: pt.y });
      prev = pt;
    }
  }
  return samples;
})();

export const JOURNEY_TOTAL_LENGTH = ARC_SAMPLES[ARC_SAMPLES.length - 1].length;

/**
 * Returns exact (x, y) coordinates on the curved SVG path for any arc-length ratio in [0, 1].
 */
export function getJourneyPointAtRatio(ratio: number): JourneyPoint {
  const clamped = Math.max(0, Math.min(1, Number.isFinite(ratio) ? ratio : 0));
  if (clamped <= 0) {
    return { x: JOURNEY_SEGMENTS[0].p0.x, y: JOURNEY_SEGMENTS[0].p0.y };
  }
  if (clamped >= 1) {
    const lastSeg = JOURNEY_SEGMENTS[JOURNEY_SEGMENTS.length - 1];
    return { x: lastSeg.p3.x, y: lastSeg.p3.y };
  }
  const targetLen = clamped * JOURNEY_TOTAL_LENGTH;

  let lo = 0;
  let hi = ARC_SAMPLES.length - 1;
  while (lo < hi - 1) {
    const mid = (lo + hi) >> 1;
    if (ARC_SAMPLES[mid].length <= targetLen) {
      lo = mid;
    } else {
      hi = mid;
    }
  }

  const a = ARC_SAMPLES[lo];
  const b = ARC_SAMPLES[hi];
  const span = b.length - a.length;
  const frac = span > 0 ? (targetLen - a.length) / span : 0;
  return {
    x: a.x + (b.x - a.x) * frac,
    y: a.y + (b.y - a.y) * frac,
  };
}

/**
 * Dynamically generates proportional milestones (~0%, 33%, 67%, 100%)
 * with sensible integer rounding and strictly deduplicated checkpoints.
 */
export function computeDynamicMilestones(target: number): DailyMilestone[] {
  const safeTarget = Math.max(1, Math.round(Number.isFinite(target) ? target : 30));

  const rawValues = [
    0,
    Math.round(safeTarget / 3),
    Math.round((safeTarget * 2) / 3),
    safeTarget,
  ];

  const uniqueValues: number[] = [];
  for (const v of rawValues) {
    const clamped = Math.max(0, Math.min(safeTarget, v));
    if (!uniqueValues.includes(clamped)) {
      uniqueValues.push(clamped);
    }
  }
  uniqueValues.sort((a, b) => a - b);

  return uniqueValues.map((value, index) => {
    const isStart = index === 0;
    const isFinal = index === uniqueValues.length - 1;
    const ratio = safeTarget > 0 ? value / safeTarget : 0;
    const pt = getJourneyPointAtRatio(ratio);
    // Position label cleanly below each checkpoint node with extra clearance for final trophy ring
    const labelOffset = isFinal ? 36 : 31;
    return {
      index,
      value,
      ratio,
      label: `${value} Qs`,
      isStart,
      isFinal,
      x: pt.x,
      y: pt.y,
      labelY: Math.min(119, pt.y + labelOffset),
    };
  });
}

/**
 * Builds the complete milestone progress snapshot for 0%, partial, 100%, and exceeded states.
 * Never marks a milestone completed before the user actually reaches it.
 */
export function computeMilestoneProgress(
  solvedRaw: number,
  targetRaw: number
): MilestoneProgressSnapshot {
  const target = Math.max(1, Math.round(Number.isFinite(targetRaw) ? targetRaw : 30));
  const solved = Math.max(0, Math.floor(Number.isFinite(solvedRaw) ? solvedRaw : 0));
  const isCompleted = solved >= target;
  const remaining = Math.max(0, target - solved);
  const exceededBy = Math.max(0, solved - target);
  const pathRatio = Math.max(0, Math.min(1, solved / target));
  const percentage = isCompleted
    ? 100
    : Math.max(0, Math.min(99, Math.round((solved / target) * 100)));

  const baseMilestones = computeDynamicMilestones(target);
  const exactMilestoneHit = baseMilestones.some((m) => !m.isStart && !m.isFinal && m.value === solved);

  const milestones = baseMilestones.map((m) => {
    // Start checkpoint completes once the learner has answered at least 1 question;
    // all other checkpoints complete strictly when solved >= milestone value.
    const reached = m.isStart ? solved > 0 : solved >= m.value;
    const isCurrentCheckpoint =
      (solved === 0 && m.isStart) ||
      (isCompleted && m.isFinal) ||
      (!isCompleted && solved > 0 && !m.isStart && m.value === solved);

    return {
      ...m,
      reached,
      isCurrentCheckpoint,
    };
  });

  const indicatorPoint = getJourneyPointAtRatio(pathRatio);
  const showBetweenIndicator = solved > 0 && !isCompleted && !exactMilestoneHit;

  let motivationalText: string;
  if (isCompleted) {
    motivationalText =
      exceededBy > 0
        ? `Daily Target Completed! +${exceededBy} extra ${exceededBy === 1 ? 'question' : 'questions'} solved today`
        : 'Daily Target Completed!';
  } else if (solved === 0) {
    motivationalText = `Start your journey — ${target} questions to reach today's goal`;
  } else if (remaining === 1) {
    motivationalText = 'Just 1 question away!';
  } else if (remaining <= 5) {
    motivationalText = `Almost there — just ${remaining} questions away!`;
  } else {
    motivationalText = `Just ${remaining} questions away!`;
  }

  return {
    solved,
    target,
    remaining,
    exceededBy,
    percentage,
    pathRatio,
    isCompleted,
    milestones,
    indicatorPoint,
    showBetweenIndicator,
    motivationalText,
  };
}
