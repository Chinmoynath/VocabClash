import { ExamAppearance, ExamType, Question, QuestionCategory } from '../types';
import { questionBankEngine } from './questionBankEngine';
import {
  CanonicalExamFamily,
  normalizeExamFamily,
  normalizeExamStringToFamily,
  normalizeFilterToFamily,
} from '../utils/examFamilyUtils';
import {
  getAppearanceKey,
  mergeAppearances,
  normalizeTextForFingerprint,
  sortAppearances,
} from '../utils/questionFingerprint';
import { isPlaceholderDefinitionText } from '../utils/questionEducationResolver';

export type Top100ExamGroupId = 'SSC' | 'BANKING' | 'DEFENCE' | 'DSSSB';

export interface Top100SubExamOption {
  id: string; // 'ALL' or specific sub-exam key (e.g. 'SSC_CGL', 'SSC_SELECTION_POST')
  label: string;
  shortLabel: string;
}

export interface Top100ExamGroupConfig {
  id: Top100ExamGroupId;
  family: CanonicalExamFamily;
  label: string;
  description: string;
  subExams: Top100SubExamOption[];
}

export interface Top100CategoryMeta {
  id: QuestionCategory;
  title: string;
  shortTitle: string;
  description: string;
}

export const TOP100_MAX_ITEMS = 100;
export const TOP100_BATCH_SIZE = 50;

export const TOP100_CATEGORIES: readonly Top100CategoryMeta[] = [
  {
    id: 'synonyms',
    title: 'Top 100 Synonyms',
    shortTitle: 'Synonyms',
    description: 'Most frequently repeated similar-meaning words',
  },
  {
    id: 'antonyms',
    title: 'Top 100 Antonyms',
    shortTitle: 'Antonyms',
    description: 'High-yield opposite-meaning exam words',
  },
  {
    id: 'ows',
    title: 'Top 100 One Word Substitutions',
    shortTitle: 'One Word Substitutions',
    description: 'Essential single-word substitutions from exam papers',
  },
  {
    id: 'idioms',
    title: 'Top 100 Idioms & Phrases',
    shortTitle: 'Idioms & Phrases',
    description: 'Recurring idioms, phrases, and figurative expressions',
  },
] as const;

export const TOP100_EXAM_GROUPS: readonly Top100ExamGroupConfig[] = [
  {
    id: 'SSC',
    family: 'ssc',
    label: 'SSC',
    description: 'CGL, CHSL, CPO, MTS, Selection Post & Stenographer',
    subExams: [
      { id: 'ALL', label: 'All SSC', shortLabel: 'All SSC' },
      { id: 'SSC_CGL', label: 'SSC CGL', shortLabel: 'CGL' },
      { id: 'SSC_CHSL', label: 'SSC CHSL', shortLabel: 'CHSL' },
      { id: 'SSC_CPO', label: 'SSC CPO', shortLabel: 'CPO' },
      { id: 'SSC_MTS', label: 'SSC MTS', shortLabel: 'MTS' },
      { id: 'SSC_SELECTION_POST', label: 'Selection Post', shortLabel: 'Selection Post' },
      { id: 'SSC_STENOGRAPHER', label: 'Stenographer', shortLabel: 'Stenographer' },
    ],
  },
  {
    id: 'BANKING',
    family: 'banking',
    label: 'Banking',
    description: 'SBI PO, SBI Clerk, IBPS PO, IBPS Clerk & RRB',
    subExams: [
      { id: 'ALL', label: 'All Banking', shortLabel: 'All Banking' },
      { id: 'BANK_SBI_PO', label: 'SBI PO', shortLabel: 'SBI PO' },
      { id: 'BANK_SBI_CLERK', label: 'SBI Clerk', shortLabel: 'SBI Clerk' },
      { id: 'BANK_IBPS_PO', label: 'IBPS PO', shortLabel: 'IBPS PO' },
      { id: 'BANK_IBPS_CLERK', label: 'IBPS Clerk', shortLabel: 'IBPS Clerk' },
      { id: 'BANK_RRB_RBI', label: 'RRB / RBI', shortLabel: 'RRB / RBI' },
    ],
  },
  {
    id: 'DEFENCE',
    family: 'defence',
    label: 'Defence',
    description: 'CDS, AFCAT, NDA & CAPF',
    subExams: [
      { id: 'ALL', label: 'All Defence', shortLabel: 'All Defence' },
      { id: 'DEF_CDS', label: 'CDS', shortLabel: 'CDS' },
      { id: 'DEF_AFCAT', label: 'AFCAT', shortLabel: 'AFCAT' },
      { id: 'DEF_NDA', label: 'NDA', shortLabel: 'NDA' },
      { id: 'DEF_CAPF', label: 'CAPF', shortLabel: 'CAPF' },
    ],
  },
  {
    id: 'DSSSB',
    family: 'dsssb',
    label: 'DSSSB',
    description: 'ASO / DASS Gr-II, JA, MTS, UDC / SSA & Teaching',
    subExams: [
      { id: 'ALL', label: 'All DSSSB', shortLabel: 'All DSSSB' },
      { id: 'DSSSB_ASO', label: 'ASO / DASS Gr-II', shortLabel: 'ASO / DASS' },
      { id: 'DSSSB_JA', label: 'Junior Assistant', shortLabel: 'Junior Asst' },
      { id: 'DSSSB_MTS', label: 'DSSSB MTS', shortLabel: 'MTS' },
      { id: 'DSSSB_UDC_SSA', label: 'UDC / SSA', shortLabel: 'UDC / SSA' },
      { id: 'DSSSB_PGT_TGT', label: 'TGT / PGT / PRT', shortLabel: 'Teaching' },
    ],
  },
] as const;

export interface Top100RankedItem {
  question: Question;
  rank: number;
  score: number;
  isVerifiedPyq: boolean;
  verifiedAppearances: ExamAppearance[];
  distinctPaperCount: number;
  verifiedRepeatCount: number;
  latestYear: number | null;
  completenessScore: number;
}

export interface Top100Collection {
  collectionKey: string;
  examGroup: Top100ExamGroupId;
  subExam: string;
  examLabel: string;
  category: QuestionCategory;
  questionIds: string[];
  items: Top100RankedItem[];
  totalEligibleCount: number;
  verifiedPyqCount: number;
  generatedAt: number;
}

export interface Top100AuditRow {
  examGroup: Top100ExamGroupId;
  subExam: string;
  counts: Record<QuestionCategory, { eligible: number; curated: number; verifiedPyq: number }>;
}

const CURATED_ID_CACHE_KEY = 'vocabclash_top100_curated_ids_v2';
const MAX_CACHED_LISTS = 40;
const CURRENT_YEAR = new Date().getFullYear();

export function buildTop100CollectionKey(
  examGroup: Top100ExamGroupId,
  subExam: string,
  category: QuestionCategory
): string {
  const cleanGroup = examGroup.toLowerCase();
  const cleanSub = (subExam || 'ALL').toLowerCase().replace(/[^a-z0-9_]/g, '_');
  return `${cleanGroup}__${cleanSub}__${category}`;
}

export function getExamGroupConfig(groupId: Top100ExamGroupId): Top100ExamGroupConfig {
  return TOP100_EXAM_GROUPS.find((g) => g.id === groupId) || TOP100_EXAM_GROUPS[0];
}

export function getSubExamLabel(groupId: Top100ExamGroupId, subExamId: string): string {
  const group = getExamGroupConfig(groupId);
  const found = group.subExams.find((s) => s.id === subExamId);
  return found ? found.label : group.label;
}

/**
 * Resolves the user's saved target exam preference (`player.targetExam` or `selectedExam`)
 * into the default Top 100 examination group and optional sub-exam.
 */
export function resolveDefaultTop100ExamSelection(
  targetExam?: ExamType | string | null,
  fallbackSelectedExam?: ExamType | string | null
): { examGroup: Top100ExamGroupId; subExam: string } {
  const candidates = [targetExam, fallbackSelectedExam];

  for (const raw of candidates) {
    if (!raw || typeof raw !== 'string') continue;
    const upper = raw.trim().toUpperCase();
    if (!upper || upper === 'ALL' || upper === 'ALL_EXAMS' || upper === 'ALL EXAMS') {
      continue;
    }

    const family = normalizeFilterToFamily(upper);
    const familyToGroup: Partial<Record<CanonicalExamFamily, Top100ExamGroupId>> = {
      ssc: 'SSC',
      banking: 'BANKING',
      defence: 'DEFENCE',
      dsssb: 'DSSSB',
    };

    const groupId = family !== 'all' ? familyToGroup[family] : undefined;
    if (!groupId) continue;

    const groupCfg = getExamGroupConfig(groupId);
    // Direct sub-exam match if user selected a specific exam (e.g. SSC_CGL, DEF_CDS)
    const exactSub = groupCfg.subExams.find((s) => s.id === upper);
    if (exactSub && exactSub.id !== 'ALL') {
      return { examGroup: groupId, subExam: exactSub.id };
    }

    // Map legacy SSC_STENO / CDS_NDA / BANK_PO preferences cleanly
    if (upper === 'SSC_STENO') {
      return { examGroup: 'SSC', subExam: 'SSC_STENOGRAPHER' };
    }
    if (upper === 'BANK_PO') {
      return { examGroup: 'BANKING', subExam: 'BANK_IBPS_PO' };
    }
    if (upper === 'CDS_NDA') {
      return { examGroup: 'DEFENCE', subExam: 'DEF_CDS' };
    }
    if (upper.includes('SELECTION POST')) {
      return { examGroup: 'SSC', subExam: 'SSC_SELECTION_POST' };
    }
    if (upper.includes('STENO')) {
      return { examGroup: 'SSC', subExam: 'SSC_STENOGRAPHER' };
    }

    return { examGroup: groupId, subExam: 'ALL' };
  }

  return { examGroup: 'SSC', subExam: 'ALL' };
}

function isVerifiedPyqQuestion(q: Question): boolean {
  if (!q) return false;
  if (q.sourceType === 'generated_practice') return false;
  if (
    q.sourceType === 'verified_pyq' ||
    q.sourceType === 'json_import' ||
    q.sourceType === 'pdf_import' ||
    q.sourceType === 'manual_text'
  ) {
    return true;
  }
  return Boolean(q.isPYQ === true && !q.isBundledOverride);
}

function getAllSearchableExamTexts(q: Question): string[] {
  const texts: string[] = [];
  if (q.exam && typeof q.exam === 'string') texts.push(q.exam.toLowerCase());
  if (q.tier && typeof q.tier === 'string') texts.push(q.tier.toLowerCase());
  if (Array.isArray(q.appearances)) {
    for (const app of q.appearances) {
      if (!app) continue;
      if (app.exam) texts.push(String(app.exam).toLowerCase());
      if (app.tier) texts.push(String(app.tier).toLowerCase());
    }
  }
  if (Array.isArray(q.examHistory)) {
    for (const tag of q.examHistory) {
      if (typeof tag === 'string') texts.push(tag.toLowerCase());
    }
  }
  return texts;
}

function matchesSubExamText(combined: string, subExam: string): boolean {
  switch (subExam) {
    case 'ALL':
      return true;
    // SSC
    case 'SSC_CGL':
      return combined.includes('cgl') || combined.includes('combined graduate');
    case 'SSC_CHSL':
      return combined.includes('chsl') || combined.includes('combined higher') || combined.includes('10+2');
    case 'SSC_CPO':
      return combined.includes('cpo') || combined.includes('central police') || combined.includes('delhi police');
    case 'SSC_MTS':
      return (
        combined.includes('mts') ||
        combined.includes('multi tasking') ||
        combined.includes('multitasking') ||
        combined.includes('havaldar')
      );
    case 'SSC_SELECTION_POST':
      return combined.includes('selection post') || /\bphase\s*[-\s]?(ix|x|xi|xii|xiii|\d+)\b/.test(combined);
    case 'SSC_STENOGRAPHER':
      return combined.includes('steno') || combined.includes('stenographer');
    // Banking
    case 'BANK_SBI_PO':
      return combined.includes('sbi po') || (combined.includes('sbi') && combined.includes('po'));
    case 'BANK_SBI_CLERK':
      return combined.includes('sbi clerk') || (combined.includes('sbi') && combined.includes('clerk'));
    case 'BANK_IBPS_PO':
      return combined.includes('ibps po') || (combined.includes('ibps') && combined.includes('po'));
    case 'BANK_IBPS_CLERK':
      return combined.includes('ibps clerk') || (combined.includes('ibps') && combined.includes('clerk'));
    case 'BANK_RRB_RBI':
      return combined.includes('rrb') || combined.includes('rbi') || combined.includes('nabard');
    // Defence
    case 'DEF_CDS':
      return /\bcds\b/.test(combined);
    case 'DEF_AFCAT':
      return combined.includes('afcat') || combined.includes('air force');
    case 'DEF_NDA':
      return /\bnda\b/.test(combined) || combined.includes('naval academy');
    case 'DEF_CAPF':
      return combined.includes('capf') || combined.includes('central armed police') || combined.includes('commandant');
    // DSSSB
    case 'DSSSB_ASO':
      return (
        combined.includes('aso') ||
        combined.includes('assistant section') ||
        combined.includes('dass') ||
        combined.includes('grade-ii') ||
        combined.includes('grade 2')
      );
    case 'DSSSB_JA':
      return (
        combined.includes('junior assistant') ||
        combined.includes('ldc') ||
        combined.includes('lower division') ||
        combined.includes('steno')
      );
    case 'DSSSB_MTS':
      return combined.includes('mts') || combined.includes('multi tasking') || combined.includes('multitasking');
    case 'DSSSB_UDC_SSA':
      return (
        combined.includes('udc') ||
        combined.includes('ssa') ||
        combined.includes('upper division') ||
        combined.includes('secretariat') ||
        combined.includes('head clerk')
      );
    case 'DSSSB_PGT_TGT':
      return (
        combined.includes('tgt') ||
        combined.includes('pgt') ||
        combined.includes('prt') ||
        combined.includes('teaching') ||
        combined.includes('teacher')
      );
    default:
      return true;
  }
}

function getAppearanceFamily(app: ExamAppearance): CanonicalExamFamily {
  if (app.examFamily) {
    const f = normalizeExamStringToFamily(app.examFamily);
    if (f !== 'other') return f;
  }
  if (app.exam) {
    const f = normalizeExamStringToFamily(app.exam);
    if (f !== 'other') return f;
  }
  return 'other';
}

function questionMatchesTop100Filter(
  q: Question,
  examGroup: Top100ExamGroupId,
  subExam: string
): { matches: boolean; matchingAppearancesCount: number; directPrimaryMatch: boolean } {
  const targetFamily = getExamGroupConfig(examGroup).family;
  const primaryFamily = normalizeExamFamily(q);

  // Check appearances that specifically belong to the target exam family
  const apps = Array.isArray(q.appearances) ? q.appearances.filter((a) => Boolean(a && a.exam)) : [];
  const familyMatchingApps = apps.filter((app) => getAppearanceFamily(app) === targetFamily);

  // Must belong to the selected exam group either via primary family or explicit verified appearance
  if (primaryFamily !== targetFamily && familyMatchingApps.length === 0) {
    return { matches: false, matchingAppearancesCount: 0, directPrimaryMatch: false };
  }

  if (subExam === 'ALL') {
    return {
      matches: true,
      matchingAppearancesCount: Math.max(familyMatchingApps.length, primaryFamily === targetFamily ? 1 : 0),
      directPrimaryMatch: primaryFamily === targetFamily,
    };
  }

  // Granular sub-exam filter: check matching appearances first, then full question metadata
  const subMatchingApps = familyMatchingApps.filter((app) => {
    const appText = `${app.exam || ''} ${app.tier || ''}`.toLowerCase();
    return matchesSubExamText(appText, subExam);
  });

  if (subMatchingApps.length > 0) {
    const primaryText = `${q.exam || ''} ${q.tier || ''}`.toLowerCase();
    return {
      matches: true,
      matchingAppearancesCount: subMatchingApps.length,
      directPrimaryMatch: primaryFamily === targetFamily && matchesSubExamText(primaryText, subExam),
    };
  }

  // Check question's own exam/history fields if appearances lacked sub-exam granularity
  const combined = getAllSearchableExamTexts(q).join(' ');
  if (primaryFamily === targetFamily && matchesSubExamText(combined, subExam)) {
    const primaryText = `${q.exam || ''} ${q.tier || ''}`.toLowerCase();
    return {
      matches: true,
      matchingAppearancesCount: 1,
      directPrimaryMatch: matchesSubExamText(primaryText, subExam),
    };
  }

  return { matches: false, matchingAppearancesCount: 0, directPrimaryMatch: false };
}

/**
 * Validates that a question is reliable enough for Top 100 inclusion.
 */
function isReliableTop100Question(q: Question): boolean {
  if (!q || !q.id || q.isHidden) return false;
  if (!q.wordOrPhrase || q.wordOrPhrase.trim().length < 2) return false;
  if (!Array.isArray(q.options) || q.options.length < 2) return false;
  if (typeof q.correctIndex !== 'number' || q.correctIndex < 0 || q.correctIndex >= q.options.length) {
    return false;
  }
  const correctOpt = String(q.options[q.correctIndex] || '').trim();
  if (!correctOpt) return false;
  return true;
}

/**
 * Builds a normalized deduplication key to prevent duplicate words/phrases inside a collection.
 */
export function buildTop100DedupKey(q: Question): string {
  const normPrompt = normalizeTextForFingerprint(q.wordOrPhrase);
  if (q.category === 'ows') {
    const answerText = q.options?.[q.correctIndex] || '';
    const normAnswer = normalizeTextForFingerprint(answerText);
    if (normAnswer) {
      return `ows::${normAnswer}`;
    }
  }
  return `${q.category}::${normPrompt}`;
}

function extractValidLatestYear(q: Question, appearances: ExamAppearance[]): number | null {
  let latest: number | null = null;
  for (const app of appearances) {
    if (typeof app.year === 'number' && app.year >= 1995 && app.year <= CURRENT_YEAR + 1) {
      if (latest === null || app.year > latest) {
        latest = app.year;
      }
    }
  }
  if (typeof q.year === 'number' && q.year >= 1995 && q.year <= CURRENT_YEAR + 1) {
    if (latest === null || q.year > latest) {
      latest = q.year;
    }
  }
  return latest;
}

function computeCompletenessScore(q: Question): number {
  let score = 0;
  // 4 distinct non-empty options
  const uniqueOpts = new Set(
    (q.options || []).map((o) => String(o || '').trim().toLowerCase()).filter(Boolean)
  );
  if (uniqueOpts.size === 4) score += 20;
  else if (uniqueOpts.size >= 2) score += 8;

  if (q.meaning && q.meaning.trim().length > 3 && !isPlaceholderDefinitionText(q.meaning)) {
    score += 14;
  }
  if (q.hindiMeaning && q.hindiMeaning.trim().length > 1 && !isPlaceholderDefinitionText(q.hindiMeaning)) {
    score += 12;
  }
  if (q.mnemonic && q.mnemonic.trim().length > 4 && !isPlaceholderDefinitionText(q.mnemonic)) {
    score += 10;
  }
  if (q.exampleSentence && q.exampleSentence.trim().length > 8) {
    score += 6;
  }
  if (q.rootWordInfo && q.rootWordInfo.trim().length > 4) {
    score += 4;
  }
  if (q.explanation && q.explanation.trim().length > 8) {
    score += 6;
  }
  if (q.manuallyVerified) score += 18;
  else if (q.verified) score += 8;
  if (q.enrichment?.status === 'complete') score += 8;

  return score;
}

function extractQuestionAppearances(q: Question): ExamAppearance[] {
  const validFromField = Array.isArray(q.appearances)
    ? q.appearances.filter((a) => Boolean(a && a.exam && String(a.exam).trim().length > 0))
    : [];
  if (validFromField.length > 0) {
    return sortAppearances(validFromField);
  }
  if (q.exam && String(q.exam).trim().length > 0) {
    const validYear =
      typeof q.year === 'number' && q.year >= 1995 && q.year <= CURRENT_YEAR + 1 ? q.year : 0;
    return [
      {
        exam: String(q.exam).trim(),
        year: validYear,
        tier: q.tier ? String(q.tier).trim() : '',
        examFamily: normalizeExamFamily(q),
      },
    ];
  }
  return [];
}

function doesAppearanceMatchFilter(
  app: ExamAppearance,
  examGroup: Top100ExamGroupId,
  subExam: string
): boolean {
  const targetFamily = getExamGroupConfig(examGroup).family;
  if (getAppearanceFamily(app) !== targetFamily) {
    return false;
  }
  if (subExam === 'ALL') {
    return true;
  }
  const appText = `${app.exam || ''} ${app.tier || ''}`.toLowerCase();
  return matchesSubExamText(appText, subExam);
}

function pickBestRepresentativeQuestion(candidates: Question[]): Question {
  let best = candidates[0];
  let bestQuality = -1;

  for (const q of candidates) {
    const comp = computeCompletenessScore(q);
    const repeatBonus = Math.min(typeof q.repeatCount === 'number' ? q.repeatCount : 1, 20) * 2;
    const yearBonus =
      typeof q.year === 'number' && q.year >= 1995 && q.year <= CURRENT_YEAR + 1
        ? Math.max(0, q.year - 2010) * 0.5
        : 0;
    const quality = comp + repeatBonus + yearBonus;
    if (
      quality > bestQuality ||
      (quality === bestQuality && q.id.localeCompare(best.id) < 0)
    ) {
      best = q;
      bestQuality = quality;
    }
  }
  return best;
}

/**
 * Scores a normalized vocabulary concept by aggregating ALL real verified appearances
 * across every document in the question bank for that concept.
 *
 * Ranking hierarchy (strictly repetition-first):
 *  1. Authentic Firebase PYQ tier > bundled generated practice tier
 *  2. Total verified repetition count across all exam papers/shifts
 *  3. Verified repetition count within the selected exam filter
 *  4. Multi-year persistence (distinct exam years, e.g. 2016, 2017, 2019, 2024, 2025)
 *  5. Cross-exam spread (distinct exams, e.g. CGL, CHSL, CPO, MTS)
 *  6. Light tie-breakers only: metadata completeness & recency (never able to override +1 real repeat)
 */
function buildAggregatedConceptCandidate(params: {
  activeDocs: Question[];
  matchingDocs: Question[];
  isVerifiedPyq: boolean;
  examGroup: Top100ExamGroupId;
  subExam: string;
}): Omit<Top100RankedItem, 'rank'> {
  const { activeDocs, matchingDocs, isVerifiedPyq, examGroup, subExam } = params;
  const repQ = pickBestRepresentativeQuestion(matchingDocs);

  // Merge all real appearances across every document for this word/concept
  let mergedAppearances: ExamAppearance[] = [];
  let maxDocRepeatCount = 0;
  let maxMatchingDocRepeatCount = 0;

  for (const doc of activeDocs) {
    const docApps = extractQuestionAppearances(doc);
    if (docApps.length > 0) {
      mergedAppearances = mergeAppearances(mergedAppearances, docApps).merged;
    }
    const r = typeof doc.repeatCount === 'number' && Number.isFinite(doc.repeatCount) ? doc.repeatCount : 0;
    if (r > maxDocRepeatCount) maxDocRepeatCount = r;
  }

  for (const doc of matchingDocs) {
    const r = typeof doc.repeatCount === 'number' && Number.isFinite(doc.repeatCount) ? doc.repeatCount : 0;
    if (r > maxMatchingDocRepeatCount) maxMatchingDocRepeatCount = r;
  }

  mergedAppearances = sortAppearances(mergedAppearances);

  const distinctPaperKeys = new Set<string>();
  const examMatchingPaperKeys = new Set<string>();
  const distinctYears = new Set<number>();
  const distinctExams = new Set<string>();

  for (const app of mergedAppearances) {
    const key = getAppearanceKey(app);
    distinctPaperKeys.add(key);
    if (doesAppearanceMatchFilter(app, examGroup, subExam)) {
      examMatchingPaperKeys.add(key);
    }
    if (typeof app.year === 'number' && app.year >= 1995 && app.year <= CURRENT_YEAR + 1) {
      distinctYears.add(app.year);
    }
    const normExam = String(app.exam || '').toLowerCase().replace(/\s+/g, ' ').trim();
    if (normExam) {
      distinctExams.add(normExam);
    }
  }

  for (const doc of activeDocs) {
    if (typeof doc.year === 'number' && doc.year >= 1995 && doc.year <= CURRENT_YEAR + 1) {
      distinctYears.add(doc.year);
    }
  }

  const distinctPaperCount = distinctPaperKeys.size;
  const verifiedRepeatCount = Math.max(
    distinctPaperCount,
    maxDocRepeatCount,
    activeDocs.length
  );
  const examMatchingRepeatCount = Math.min(
    verifiedRepeatCount,
    Math.max(examMatchingPaperKeys.size, maxMatchingDocRepeatCount, matchingDocs.length)
  );

  const latestYear = extractValidLatestYear(repQ, mergedAppearances);
  const completenessScore = computeCompletenessScore(repQ);

  // Strict repetition-first weighted score:
  // Even +1 extra real repetition (+2,000 to +3,200) always outweighs max tie-breakers (~52).
  const verifiedTierScore = isVerifiedPyq ? 1_000_000 : 0;
  const totalRepeatScore = Math.min(verifiedRepeatCount, 50) * 2_000;
  const examRepeatScore = Math.min(examMatchingRepeatCount, 30) * 1_200;
  const multiYearScore = Math.min(distinctYears.size, 15) * 800;
  const multiExamScore = Math.min(distinctExams.size, 10) * 400;
  const completenessTieBreaker = Math.round(completenessScore * 0.4); // max ~40
  const recencyTieBreaker = latestYear ? Math.max(0, Math.min(12, latestYear - 2014)) : 0; // max 12

  const totalScore =
    verifiedTierScore +
    totalRepeatScore +
    examRepeatScore +
    multiYearScore +
    multiExamScore +
    completenessTieBreaker +
    recencyTieBreaker;

  return {
    question: repQ,
    score: totalScore,
    isVerifiedPyq,
    verifiedAppearances: mergedAppearances,
    distinctPaperCount: Math.max(distinctPaperCount, verifiedRepeatCount),
    verifiedRepeatCount,
    latestYear,
    completenessScore,
  };
}

interface PersistedCuratedCache {
  signature: string;
  lists: Record<string, { ids: string[]; totalEligibleCount: number; updatedAt: number }>;
}

class Top100Service {
  private memoryCache = new Map<string, Top100Collection>();
  private lastDatasetSignature = '';
  private cloudSyncPromise: Promise<void> | null = null;

  private computeDatasetSignature(): string {
    const importedCount = questionBankEngine.getImportedQuestionsCount();
    const synCount = questionBankEngine.getRealCategoryCount('synonyms');
    const antCount = questionBankEngine.getRealCategoryCount('antonyms');
    const owsCount = questionBankEngine.getRealCategoryCount('ows');
    const idmCount = questionBankEngine.getRealCategoryCount('idioms');
    return `v2_${importedCount}_${synCount}_${antCount}_${owsCount}_${idmCount}`;
  }

  private ensureCacheFreshness(): string {
    const sig = this.computeDatasetSignature();
    if (sig !== this.lastDatasetSignature) {
      this.memoryCache.clear();
      this.lastDatasetSignature = sig;
    }
    return sig;
  }

  private readPersistedIdCache(signature: string): PersistedCuratedCache['lists'] {
    if (typeof window === 'undefined') return {};
    try {
      const raw = window.localStorage.getItem(CURATED_ID_CACHE_KEY);
      if (!raw) return {};
      const parsed = JSON.parse(raw) as PersistedCuratedCache;
      if (parsed && parsed.signature === signature && parsed.lists && typeof parsed.lists === 'object') {
        return parsed.lists;
      }
    } catch {
      // Ignore storage errors
    }
    return {};
  }

  private writePersistedIdCache(
    signature: string,
    collectionKey: string,
    ids: string[],
    totalEligibleCount: number
  ): void {
    if (typeof window === 'undefined') return;
    try {
      const existing = this.readPersistedIdCache(signature);
      existing[collectionKey] = {
        ids,
        totalEligibleCount,
        updatedAt: Date.now(),
      };
      // Bound cache size
      const keys = Object.keys(existing);
      if (keys.length > MAX_CACHED_LISTS) {
        keys
          .sort((a, b) => (existing[a]?.updatedAt || 0) - (existing[b]?.updatedAt || 0))
          .slice(0, keys.length - MAX_CACHED_LISTS)
          .forEach((k) => delete existing[k]);
      }
      window.localStorage.setItem(
        CURATED_ID_CACHE_KEY,
        JSON.stringify({ signature, lists: existing } satisfies PersistedCuratedCache)
      );
    } catch {
      // Storage full or restricted
    }
  }

  /**
   * Ensures Firestore question_bank is hydrated once via questionBankEngine's 10-minute TTL cache.
   * Never performs duplicate full-bank Firestore reads when opening or switching filters.
   */
  public async ensureQuestionBankHydrated(): Promise<void> {
    if (this.cloudSyncPromise) {
      return this.cloudSyncPromise;
    }
    this.cloudSyncPromise = questionBankEngine
      .refreshFromFirestore(false)
      .then(() => {
        this.ensureCacheFreshness();
      })
      .catch(() => {
        // Offline/quota fallback to bundled pool is automatic
      })
      .finally(() => {
        this.cloudSyncPromise = null;
      });
    return this.cloudSyncPromise;
  }

  /**
   * Clears in-memory curated collection caches when questionBankEngine receives live edits/syncs.
   */
  public invalidateCache(): void {
    this.memoryCache.clear();
    this.lastDatasetSignature = '';
  }

  /**
   * Returns the supported Top 100 examination groups (SSC, Banking, Defence, DSSSB).
   */
  public getAvailableExamGroups(): Top100ExamGroupConfig[] {
    return [...TOP100_EXAM_GROUPS];
  }

  /**
   * Builds concept-aggregated candidates across the entire category pool for a given exam filter.
   * Keeps authentic Firebase PYQs strictly separated from bundled generated practice templates.
   */
  private buildConceptCandidatesMap(
    pool: Question[],
    examGroup: Top100ExamGroupId,
    cleanSub: string
  ): Map<string, Omit<Top100RankedItem, 'rank'>> {
    interface ConceptBucket {
      verifiedDocs: Question[];
      matchingVerifiedDocs: Question[];
      generatedDocs: Question[];
      matchingGeneratedDocs: Question[];
    }

    const buckets = new Map<string, ConceptBucket>();

    for (const q of pool) {
      if (!isReliableTop100Question(q)) continue;
      const dedupKey = buildTop100DedupKey(q);
      let bucket = buckets.get(dedupKey);
      if (!bucket) {
        bucket = {
          verifiedDocs: [],
          matchingVerifiedDocs: [],
          generatedDocs: [],
          matchingGeneratedDocs: [],
        };
        buckets.set(dedupKey, bucket);
      }

      const isVerified = isVerifiedPyqQuestion(q);
      const matchInfo = questionMatchesTop100Filter(q, examGroup, cleanSub);

      if (isVerified) {
        bucket.verifiedDocs.push(q);
        if (matchInfo.matches) {
          bucket.matchingVerifiedDocs.push(q);
        }
      } else {
        bucket.generatedDocs.push(q);
        if (matchInfo.matches) {
          bucket.matchingGeneratedDocs.push(q);
        }
      }
    }

    const aggregated = new Map<string, Omit<Top100RankedItem, 'rank'>>();

    for (const [dedupKey, bucket] of buckets.entries()) {
      if (bucket.matchingVerifiedDocs.length > 0) {
        aggregated.set(
          dedupKey,
          buildAggregatedConceptCandidate({
            activeDocs: bucket.verifiedDocs,
            matchingDocs: bucket.matchingVerifiedDocs,
            isVerifiedPyq: true,
            examGroup,
            subExam: cleanSub,
          })
        );
      } else if (bucket.matchingGeneratedDocs.length > 0) {
        aggregated.set(
          dedupKey,
          buildAggregatedConceptCandidate({
            activeDocs: bucket.generatedDocs,
            matchingDocs: bucket.matchingGeneratedDocs,
            isVerifiedPyq: false,
            examGroup,
            subExam: cleanSub,
          })
        );
      }
    }

    return aggregated;
  }

  /**
   * Returns the stable, curated Top 100 collection (up to 100 unique normalized questions)
   * for a given examination group, sub-exam filter, and vocabulary category.
   */
  public getCuratedCollection(
    examGroup: Top100ExamGroupId,
    subExam: string,
    category: QuestionCategory
  ): Top100Collection {
    const signature = this.ensureCacheFreshness();
    const cleanSub = subExam || 'ALL';
    const collectionKey = buildTop100CollectionKey(examGroup, cleanSub, category);

    const memHit = this.memoryCache.get(collectionKey);
    if (memHit) {
      return memHit;
    }

    const pool = questionBankEngine.getPlayablePool(category);
    const aggregatedMap = this.buildConceptCandidatesMap(pool, examGroup, cleanSub);

    // Check fast persisted ID-list cache first (re-hydrates full aggregated multi-year metadata by ID)
    const persisted = this.readPersistedIdCache(signature)[collectionKey];
    if (persisted && Array.isArray(persisted.ids) && persisted.ids.length > 0) {
      const byRepId = new Map<string, Omit<Top100RankedItem, 'rank'>>();
      for (const item of aggregatedMap.values()) {
        byRepId.set(item.question.id, item);
      }

      const hydratedItems: Top100RankedItem[] = [];
      for (const id of persisted.ids) {
        const candidate = byRepId.get(id);
        if (!candidate) continue;
        hydratedItems.push({ ...candidate, rank: hydratedItems.length + 1 });
      }

      if (hydratedItems.length === persisted.ids.length) {
        const collection: Top100Collection = {
          collectionKey,
          examGroup,
          subExam: cleanSub,
          examLabel: getSubExamLabel(examGroup, cleanSub),
          category,
          questionIds: hydratedItems.map((i) => i.question.id),
          items: hydratedItems,
          totalEligibleCount: aggregatedMap.size,
          verifiedPyqCount: hydratedItems.filter((i) => i.isVerifiedPyq).length,
          generatedAt: persisted.updatedAt,
        };
        this.memoryCache.set(collectionKey, collection);
        return collection;
      }
    }

    // Deterministic sort strictly prioritizing highest real repetition frequency first
    const sorted = Array.from(aggregatedMap.values()).sort((a, b) => {
      if (b.score !== a.score) return b.score - a.score;
      if (b.verifiedRepeatCount !== a.verifiedRepeatCount) {
        return b.verifiedRepeatCount - a.verifiedRepeatCount;
      }
      if (b.distinctPaperCount !== a.distinctPaperCount) {
        return b.distinctPaperCount - a.distinctPaperCount;
      }
      if ((b.latestYear || 0) !== (a.latestYear || 0)) {
        return (b.latestYear || 0) - (a.latestYear || 0);
      }
      return a.question.id.localeCompare(b.question.id);
    });

    const totalEligibleCount = sorted.length;
    const topItems: Top100RankedItem[] = sorted.slice(0, TOP100_MAX_ITEMS).map((item, idx) => ({
      ...item,
      rank: idx + 1,
    }));

    const questionIds = topItems.map((i) => i.question.id);
    const now = Date.now();

    const collection: Top100Collection = {
      collectionKey,
      examGroup,
      subExam: cleanSub,
      examLabel: getSubExamLabel(examGroup, cleanSub),
      category,
      questionIds,
      items: topItems,
      totalEligibleCount,
      verifiedPyqCount: topItems.filter((i) => i.isVerifiedPyq).length,
      generatedAt: now,
    };

    this.memoryCache.set(collectionKey, collection);
    this.writePersistedIdCache(signature, collectionKey, questionIds, totalEligibleCount);

    return collection;
  }

  /**
   * Returns all 4 category collections for an exam group + sub-exam filter.
   */
  public getExamCollections(
    examGroup: Top100ExamGroupId,
    subExam: string = 'ALL'
  ): Record<QuestionCategory, Top100Collection> {
    return {
      synonyms: this.getCuratedCollection(examGroup, subExam, 'synonyms'),
      antonyms: this.getCuratedCollection(examGroup, subExam, 'antonyms'),
      ows: this.getCuratedCollection(examGroup, subExam, 'ows'),
      idioms: this.getCuratedCollection(examGroup, subExam, 'idioms'),
    };
  }

  /**
   * Audits eligible & curated counts across all exam groups and sub-exams.
   */
  public auditEligibilityMatrix(): Top100AuditRow[] {
    const rows: Top100AuditRow[] = [];
    for (const group of TOP100_EXAM_GROUPS) {
      for (const sub of group.subExams) {
        const cols = this.getExamCollections(group.id, sub.id);
        rows.push({
          examGroup: group.id,
          subExam: sub.id,
          counts: {
            synonyms: {
              eligible: cols.synonyms.totalEligibleCount,
              curated: cols.synonyms.items.length,
              verifiedPyq: cols.synonyms.verifiedPyqCount,
            },
            antonyms: {
              eligible: cols.antonyms.totalEligibleCount,
              curated: cols.antonyms.items.length,
              verifiedPyq: cols.antonyms.verifiedPyqCount,
            },
            ows: {
              eligible: cols.ows.totalEligibleCount,
              curated: cols.ows.items.length,
              verifiedPyq: cols.ows.verifiedPyqCount,
            },
            idioms: {
              eligible: cols.idioms.totalEligibleCount,
              curated: cols.idioms.items.length,
              verifiedPyq: cols.idioms.verifiedPyqCount,
            },
          },
        });
      }
    }
    return rows;
  }
}

export const top100Service = new Top100Service();
