import { ExamType, Question, ExamAppearance } from '../types';

export type CanonicalExamFamily = 'ssc' | 'dsssb' | 'banking' | 'defence' | 'railways' | 'other';

export interface ExamFamilyPillOption {
  id: ExamType;
  label: string;
  family?: CanonicalExamFamily;
}

export interface SubExamOption {
  id: ExamType;
  label: string;
  tag?: string;
  family: CanonicalExamFamily;
}

export const EXAM_FAMILY_PILLS: ExamFamilyPillOption[] = [
  { id: 'ALL', label: 'All Exams' },
  { id: 'SSC', label: 'SSC', family: 'ssc' },
  { id: 'BANKING', label: 'Banking', family: 'banking' },
  { id: 'DEFENCE', label: 'Defence', family: 'defence' },
  { id: 'DSSSB', label: 'DSSSB', family: 'dsssb' },
];

/**
 * Informative non-touchable preview tags for what exams are covered under each board family.
 */
export const EXAM_FAMILY_SUB_TAGS: Record<CanonicalExamFamily, string[]> = {
  ssc: ['CGL (Tier 1/2)', 'CHSL (10+2)', 'CPO (SI)', 'MTS & Havaldar', 'Steno & Phase'],
  dsssb: ['ASO / DASS Gr-II', 'Junior Assistant (JA)', 'MTS', 'UDC / SSA', 'PRT / TGT / PGT', 'Head Clerk / SO'],
  banking: ['SBI PO', 'IBPS PO', 'SBI Clerk', 'IBPS Clerk', 'RRB & RBI Asst/PO'],
  defence: ['CDS (UPSC)', 'AFCAT', 'NDA / NA', 'CAPF (AC)'],
  railways: ['RRB NTPC', 'RRB Group D'],
  other: [],
};

export interface PyqSubExamChip {
  id: ExamType;
  label: string;
  shortLabel: string;
}

export const PYQ_SUB_EXAM_CHIPS: Record<CanonicalExamFamily, PyqSubExamChip[]> = {
  ssc: [
    { id: 'SSC_CGL', label: 'CGL (Tier 1/2)', shortLabel: 'CGL' },
    { id: 'SSC_CHSL', label: 'CHSL (10+2)', shortLabel: 'CHSL' },
    { id: 'SSC_CPO', label: 'CPO (SI)', shortLabel: 'CPO' },
    { id: 'SSC_MTS', label: 'MTS & Havaldar', shortLabel: 'MTS' },
    { id: 'SSC_STENO', label: 'Steno & Phase', shortLabel: 'Steno' },
  ],
  dsssb: [
    { id: 'DSSSB_ASO', label: 'ASO / DASS Gr-II', shortLabel: 'ASO' },
    { id: 'DSSSB_JA', label: 'Junior Assistant (JA)', shortLabel: 'JA' },
    { id: 'DSSSB_MTS', label: 'MTS', shortLabel: 'MTS' },
    { id: 'DSSSB_UDC_SSA', label: 'UDC / SSA / HC', shortLabel: 'UDC/SSA' },
    { id: 'DSSSB_PGT_TGT', label: 'PRT / TGT / PGT', shortLabel: 'Teaching' },
  ],
  banking: [
    { id: 'BANK_SBI_PO', label: 'SBI PO', shortLabel: 'SBI PO' },
    { id: 'BANK_IBPS_PO', label: 'IBPS PO', shortLabel: 'IBPS PO' },
    { id: 'BANK_SBI_CLERK', label: 'SBI Clerk', shortLabel: 'SBI Clerk' },
    { id: 'BANK_IBPS_CLERK', label: 'IBPS Clerk', shortLabel: 'IBPS Clerk' },
    { id: 'BANK_RRB_RBI', label: 'RRB & RBI Asst/PO', shortLabel: 'RRB/RBI' },
  ],
  defence: [
    { id: 'DEF_CDS', label: 'CDS (UPSC)', shortLabel: 'CDS' },
    { id: 'DEF_AFCAT', label: 'AFCAT', shortLabel: 'AFCAT' },
    { id: 'DEF_NDA', label: 'NDA / NA', shortLabel: 'NDA' },
    { id: 'DEF_CAPF', label: 'CAPF (AC)', shortLabel: 'CAPF' },
  ],
  railways: [
    { id: 'RRB_NTPC', label: 'RRB NTPC', shortLabel: 'NTPC' },
    { id: 'RRB_GROUP_D', label: 'RRB Group D', shortLabel: 'Group D' },
  ],
  other: [],
};

export function getFamilyBoardExamId(family: 'all' | CanonicalExamFamily): ExamType {
  switch (family) {
    case 'ssc':
      return 'SSC';
    case 'dsssb':
      return 'DSSSB';
    case 'banking':
      return 'BANKING';
    case 'defence':
      return 'DEFENCE';
    case 'railways':
      return 'RRB_NTPC';
    default:
      return 'ALL';
  }
}

export function isBoardLevelExam(exam: ExamType | string | undefined | null): boolean {
  if (!exam) return true;
  const upper = String(exam).toUpperCase().trim();
  return upper === 'ALL' || upper === 'ALL_EXAMS' || upper === 'SSC' || upper === 'DSSSB' || upper === 'BANKING' || upper === 'DEFENCE';
}

export function deriveSubExamsFromExamType(exam: ExamType | string | undefined | null): ExamType[] {
  if (!exam || isBoardLevelExam(exam)) return [];
  const family = normalizeFilterToFamily(exam);
  if (family === 'all') return [];
  const validIds = new Set((PYQ_SUB_EXAM_CHIPS[family] || []).map(c => c.id));
  if (validIds.has(exam as ExamType)) {
    return [exam as ExamType];
  }
  return [];
}

export function normalizeSubExamSelection(
  exam: ExamType | string | undefined | null,
  subExams?: ExamType[] | null
): {
  family: 'all' | CanonicalExamFamily;
  boardExam: ExamType;
  subExams: ExamType[];
  canonicalExam: ExamType;
} {
  const family = normalizeFilterToFamily(exam);
  if (family === 'all') {
    return {
      family: 'all',
      boardExam: 'ALL',
      subExams: [],
      canonicalExam: 'ALL',
    };
  }

  const boardExam = getFamilyBoardExamId(family);
  const chips = PYQ_SUB_EXAM_CHIPS[family] || [];
  const validIds = new Set<ExamType>(chips.map(c => c.id));

  let resolved: ExamType[] = [];
  if (Array.isArray(subExams) && subExams.length > 0) {
    const seen = new Set<ExamType>();
    for (const item of subExams) {
      if (validIds.has(item) && !seen.has(item)) {
        seen.add(item);
        resolved.push(item);
      }
    }
  }

  if (resolved.length === 0 && exam && !isBoardLevelExam(exam) && validIds.has(exam as ExamType)) {
    resolved = [exam as ExamType];
  }

  // Selecting every available sub-exam in a board is equivalent to "All"
  if (chips.length > 0 && resolved.length >= chips.length) {
    resolved = [];
  }

  const canonicalExam: ExamType = resolved.length === 1 ? resolved[0] : boardExam;
  return {
    family,
    boardExam,
    subExams: resolved,
    canonicalExam,
  };
}

export function formatPyqFilterButtonLabel(
  exam: ExamType | string | undefined | null,
  subExams?: ExamType[] | null
): string {
  const { family, subExams: resolved } = normalizeSubExamSelection(exam, subExams);
  if (family === 'all') return 'All Exams';

  const boardLabel =
    family === 'ssc'
      ? 'SSC'
      : family === 'dsssb'
      ? 'DSSSB'
      : family === 'banking'
      ? 'Banking'
      : family === 'defence'
      ? 'Defence'
      : 'Railways';

  if (resolved.length === 0) return boardLabel;
  if (resolved.length === 1) {
    const chip = (PYQ_SUB_EXAM_CHIPS[family] || []).find(c => c.id === resolved[0]);
    return chip ? `${boardLabel} · ${chip.shortLabel}` : boardLabel;
  }
  return `${boardLabel} (${resolved.length})`;
}

export const EXAM_SUB_OPTIONS: Record<CanonicalExamFamily, SubExamOption[]> = {
  ssc: [
    { id: 'SSC', label: 'All SSC Shifts', tag: 'Combined', family: 'ssc' },
    { id: 'SSC_CGL', label: 'SSC CGL', tag: 'Tier 1/2', family: 'ssc' },
    { id: 'SSC_CHSL', label: 'SSC CHSL', tag: '10+2', family: 'ssc' },
    { id: 'SSC_CPO', label: 'SSC CPO', tag: 'SI / DP', family: 'ssc' },
    { id: 'SSC_MTS', label: 'SSC MTS', tag: 'Havaldar', family: 'ssc' },
    { id: 'SSC_STENO', label: 'SSC Steno & Selection', tag: 'Phase', family: 'ssc' },
  ],
  dsssb: [
    { id: 'DSSSB', label: 'All DSSSB Shifts', tag: 'Combined', family: 'dsssb' },
    { id: 'DSSSB_ASO', label: 'DSSSB ASO / DASS Gr-II', tag: 'Group B', family: 'dsssb' },
    { id: 'DSSSB_JA', label: 'Junior Assistant (JA / Steno)', tag: 'LDC', family: 'dsssb' },
    { id: 'DSSSB_MTS', label: 'DSSSB MTS', tag: 'Multi-Tasking', family: 'dsssb' },
    { id: 'DSSSB_UDC_SSA', label: 'DSSSB UDC / SSA', tag: 'Secretariat', family: 'dsssb' },
    { id: 'DSSSB_PGT_TGT', label: 'DSSSB Teaching (TGT/PGT/PRT)', tag: 'Teaching', family: 'dsssb' },
  ],
  banking: [
    { id: 'BANKING', label: 'All Banking', tag: 'Combined', family: 'banking' },
    { id: 'BANK_SBI_PO', label: 'SBI PO', tag: 'Phase I/II', family: 'banking' },
    { id: 'BANK_IBPS_PO', label: 'IBPS PO', tag: 'Prelims/Mains', family: 'banking' },
    { id: 'BANK_SBI_CLERK', label: 'SBI Clerk', tag: 'Mains', family: 'banking' },
    { id: 'BANK_IBPS_CLERK', label: 'IBPS Clerk', tag: 'Clerk', family: 'banking' },
    { id: 'BANK_RRB_RBI', label: 'RRB & RBI', tag: 'PO / Asst', family: 'banking' },
  ],
  defence: [
    { id: 'DEFENCE', label: 'All Defence', tag: 'Combined', family: 'defence' },
    { id: 'DEF_CDS', label: 'CDS', tag: 'UPSC OTA/IMA', family: 'defence' },
    { id: 'DEF_AFCAT', label: 'AFCAT', tag: 'IAF Flying', family: 'defence' },
    { id: 'DEF_NDA', label: 'NDA / NA', tag: 'Cadet Wing', family: 'defence' },
    { id: 'DEF_CAPF', label: 'CAPF', tag: 'Asst. Comdt.', family: 'defence' },
  ],
  railways: [
    { id: 'RRB_NTPC', label: 'RRB NTPC', tag: 'CBT 1/2', family: 'railways' },
    { id: 'RRB_GROUP_D', label: 'RRB Group D', tag: 'CBT', family: 'railways' },
  ],
  other: [],
};

/**
 * Returns clean, human-readable display info for the current exam filter.
 */
export function getExamFilterDisplayName(exam: ExamType | string | undefined | null): {
  familyName: string;
  subName: string;
  fullLabel: string;
} {
  const family = normalizeFilterToFamily(exam);
  if (family === 'all') {
    return {
      familyName: 'All Govt Exams',
      subName: 'All Board PYQs',
      fullLabel: 'All Govt Exams',
    };
  }

  const familyLabel = family === 'ssc' ? 'SSC' : family === 'dsssb' ? 'DSSSB' : family === 'banking' ? 'Banking' : family === 'defence' ? 'Defence' : 'Railways';
  const subOptions = EXAM_SUB_OPTIONS[family] || [];
  const found = subOptions.find(opt => opt.id === exam);

  if (!found || found.id === 'SSC' || found.id === 'DSSSB' || found.id === 'BANKING' || found.id === 'DEFENCE') {
    return {
      familyName: familyLabel,
      subName: `All ${familyLabel} Shifts`,
      fullLabel: `${familyLabel} (All Shifts)`,
    };
  }

  return {
    familyName: familyLabel,
    subName: `${found.label}${found.tag ? ` (${found.tag})` : ''}`,
    fullLabel: `${familyLabel} > ${found.label}`,
  };
}

/**
 * Normalizes any raw string (exam name, family name, or history tag) into a CanonicalExamFamily.
 * Robust against aliases, punctuation, spacing, and casing.
 */
export function normalizeExamStringToFamily(raw: string | undefined | null): CanonicalExamFamily {
  if (!raw || typeof raw !== 'string') return 'other';

  const clean = raw
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]/g, ' ')
    .replace(/\s+/g, ' ');

  if (!clean) return 'other';

  // 1. DSSSB CHECKS (Must check before general keywords to correctly classify DSSSB MTS, DSSSB Steno, etc.)
  if (
    clean.includes('dsssb') ||
    clean.includes('delhi subordinate') ||
    clean.includes('dass') ||
    clean.includes('delhi administrative') ||
    clean.includes('delhi gov') ||
    clean.includes('delhi govt')
  ) {
    return 'dsssb';
  }

  // 2. BANKING CHECKS (Must check before general RRB to avoid misclassifying IBPS RRB as Railways)
  if (
    clean.includes('ibps') ||
    clean.includes('sbi') ||
    clean.includes('rbi') ||
    clean.includes('nabard') ||
    clean.includes('sebi') ||
    clean.includes('bank') ||
    clean.includes('banking') ||
    clean.includes('lic aao') ||
    clean.includes('niacl') ||
    clean.includes('rrb po') ||
    clean.includes('rrb clerk') ||
    clean.includes('ibps rrb')
  ) {
    return 'banking';
  }

  // 3. DEFENCE CHECKS
  if (
    clean.includes('defence') ||
    clean.includes('defense') ||
    clean.includes('cds') ||
    clean.includes('afcat') ||
    clean.includes('nda') ||
    clean.includes('capf') ||
    clean.includes('territorial army') ||
    clean.includes('air force') ||
    clean.includes('naval') ||
    clean.includes('navy') ||
    clean.includes('coast guard') ||
    clean.includes('inet') ||
    /\bna\b/.test(clean)
  ) {
    return 'defence';
  }

  // 4. RAILWAYS CHECKS
  if (
    clean.includes('railway') ||
    clean.includes('railways') ||
    clean.includes('ntpc') ||
    clean.includes('group d') ||
    clean.includes('groupd') ||
    clean.includes('rrc') ||
    clean.includes('rrb') ||
    clean.includes('alp') ||
    clean.includes('loco pilot')
  ) {
    return 'railways';
  }

  // 5. SSC CHECKS
  if (
    clean.includes('ssc') ||
    clean.includes('cgl') ||
    clean.includes('combined graduate level') ||
    clean.includes('chsl') ||
    clean.includes('combined higher secondary') ||
    clean.includes('10 2') ||
    clean.includes('cpo') ||
    clean.includes('delhi police') ||
    clean.includes('mts') ||
    clean.includes('multi tasking') ||
    clean.includes('multitasking') ||
    clean.includes('havaldar') ||
    clean.includes('selection post') ||
    clean.includes('stenographer') ||
    clean.includes('steno') ||
    clean.includes('gd constable') ||
    clean.includes('ssc gd')
  ) {
    return 'ssc';
  }

  return 'other';
}

/**
 * Centralized function to determine the canonical exam family of a Question, ExamAppearance, or string.
 * Inspects:
 *  1. Direct examFamily property
 *  2. Direct exam property
 *  3. Primary / all appearances
 *  4. Exam history tags
 */
export function normalizeExamFamily(
  input: Question | ExamAppearance | { examFamily?: string; exam?: string; appearances?: ExamAppearance[]; examHistory?: string[] } | string | undefined | null
): CanonicalExamFamily {
  if (!input) return 'other';

  if (typeof input === 'string') {
    return normalizeExamStringToFamily(input);
  }

  // 1. Direct examFamily string property
  if (input.examFamily && typeof input.examFamily === 'string') {
    const fromFamily = normalizeExamStringToFamily(input.examFamily);
    if (fromFamily !== 'other') return fromFamily;
  }

  // 2. Direct exam property
  if (input.exam && typeof input.exam === 'string') {
    const fromExam = normalizeExamStringToFamily(input.exam);
    if (fromExam !== 'other') return fromExam;
  }

  // 3. Primary appearance from appearances array
  if ('appearances' in input && Array.isArray(input.appearances) && input.appearances.length > 0) {
    for (const app of input.appearances) {
      if (!app) continue;
      if (app.examFamily) {
        const fam = normalizeExamStringToFamily(app.examFamily);
        if (fam !== 'other') return fam;
      }
      if (app.exam) {
        const fam = normalizeExamStringToFamily(app.exam);
        if (fam !== 'other') return fam;
      }
    }
  }

  // 4. Exam history tags
  if ('examHistory' in input && Array.isArray(input.examHistory) && input.examHistory.length > 0) {
    for (const tag of input.examHistory) {
      if (typeof tag === 'string') {
        const fam = normalizeExamStringToFamily(tag);
        if (fam !== 'other') return fam;
      }
    }
  }

  // Default fallback for legacy Govt PYQs with no explicit exam info
  return 'ssc';
}

/**
 * Converts user filter selection (ExamType or string) into target canonical family or 'all'.
 */
export function normalizeFilterToFamily(
  filter: ExamType | string | undefined | null
): 'all' | CanonicalExamFamily {
  if (!filter) return 'all';

  const normalized = String(filter).toUpperCase().trim();

  if (normalized === 'ALL' || normalized === 'ALL_EXAMS' || normalized === 'ALL EXAMS') {
    return 'all';
  }

  if (normalized === 'SSC' || normalized.startsWith('SSC_')) {
    return 'ssc';
  }

  if (normalized === 'DSSSB' || normalized.startsWith('DSSSB_')) {
    return 'dsssb';
  }

  if (normalized === 'BANKING' || normalized.startsWith('BANK_') || normalized === 'BANK') {
    return 'banking';
  }

  if (normalized === 'DEFENCE' || normalized.startsWith('DEF_') || normalized === 'CDS_NDA' || normalized === 'DEFENSE') {
    return 'defence';
  }

  if (normalized.startsWith('RRB_') || normalized === 'RAILWAYS') {
    return 'railways';
  }

  const detected = normalizeExamStringToFamily(filter);
  return detected === 'other' ? 'all' : detected;
}

/**
 * Checks if a question matches the target exam filter.
 * Guaranteed:
 *  - When ALL: matches everything.
 *  - When SSC: ONLY questions whose canonical family is 'ssc' match.
 *  - When DSSSB: ONLY questions whose canonical family is 'dsssb' match.
 *  - When BANKING: ONLY questions whose canonical family is 'banking' match.
 *  - When DEFENCE: ONLY questions whose canonical family is 'defence' match.
 *  - Sub-exam granularity is preserved for granular selection (e.g. 'SSC_CGL', 'DSSSB_ASO').
 */
export function matchesExamFamilyFilter(
  question: Question | { examFamily?: string; exam?: string; appearances?: ExamAppearance[]; examHistory?: string[] } | undefined | null,
  filter: ExamType | string | undefined | null
): boolean {
  if (!question) return false;
  if (!filter) return true;

  const targetFamily = normalizeFilterToFamily(filter);
  if (targetFamily === 'all') return true;

  const questionFamily = normalizeExamFamily(question);

  // Strictly enforce family boundary
  if (questionFamily !== targetFamily) {
    return false;
  }

  // If a general family was chosen (e.g. SSC, DSSSB, BANKING, DEFENCE)
  const rawFilter = String(filter).toUpperCase().trim();
  if (
    rawFilter === 'SSC' ||
    rawFilter === 'DSSSB' ||
    rawFilter === 'BANKING' ||
    rawFilter === 'DEFENCE' ||
    rawFilter === 'ALL'
  ) {
    return true;
  }

  // If a granular sub-filter was specified (e.g. 'SSC_CGL', 'DSSSB_ASO', 'BANK_SBI_PO')
  return matchGranularSubExam(question, rawFilter);
}

/**
 * Checks whether a question matches the active exam board + optional multi-select sub-exams.
 * - If subExams is empty/omitted and exam is a board (e.g. 'SSC'), matches all questions in that board.
 * - If one or more subExams are selected (e.g. ['SSC_CGL', 'SSC_CHSL']), matches any question in that board
 *   that appeared in AT LEAST ONE of the selected sub-exams (even if it also appeared in unselected exams like CPO).
 */
export function matchesExamFilterSelection(
  question: Question | { examFamily?: string; exam?: string; appearances?: ExamAppearance[]; examHistory?: string[] } | undefined | null,
  exam: ExamType | string | undefined | null,
  subExams?: ExamType[] | null
): boolean {
  if (!question) return false;
  const { family, canonicalExam, subExams: resolvedSubExams } = normalizeSubExamSelection(exam, subExams);
  if (family === 'all') return true;

  const questionFamily = normalizeExamFamily(question);
  if (questionFamily !== family) {
    return false;
  }

  if (resolvedSubExams.length === 0) {
    return matchesExamFamilyFilter(question, canonicalExam);
  }

  return resolvedSubExams.some(subId => matchGranularSubExam(question, String(subId).toUpperCase().trim()));
}

/**
 * Builds normalized per-source metadata strings so multi-appearance matching does not leak across
 * unrelated appearances (e.g. 'SBI Clerk' + 'IBPS PO' won't falsely combine into 'SBI PO',
 * and 'DSSSB MTS' won't falsely satisfy 'SSC_MTS').
 */
function extractQuestionExamEntries(question: any): { text: string; family: CanonicalExamFamily }[] {
  const rawEntries: string[] = [];

  if (question.exam && typeof question.exam === 'string') {
    const primaryText = [question.exam, typeof question.tier === 'string' ? question.tier : ''].filter(Boolean).join(' ');
    rawEntries.push(primaryText);
  } else if (question.tier && typeof question.tier === 'string') {
    rawEntries.push(question.tier);
  }

  if (Array.isArray(question.appearances)) {
    for (const app of question.appearances) {
      if (!app) continue;
      const appText = [app.examFamily || '', app.exam || '', app.tier || ''].filter(Boolean).join(' ');
      if (appText.trim()) rawEntries.push(appText);
    }
  }

  if (Array.isArray(question.examHistory)) {
    for (const tag of question.examHistory) {
      if (typeof tag === 'string' && tag.trim()) rawEntries.push(tag);
    }
  }

  return rawEntries.map(raw => ({
    text: raw.toLowerCase(),
    family: normalizeExamStringToFamily(raw),
  }));
}

/**
 * Robust matcher for granular sub-exams within a board family.
 */
function matchGranularSubExam(question: any, subFilter: string): boolean {
  const expectedFamily = normalizeFilterToFamily(subFilter);
  const allEntries = extractQuestionExamEntries(question);
  const entries = (expectedFamily !== 'all')
    ? allEntries.filter(e => e.family === expectedFamily || e.family === 'other')
    : allEntries;

  const hasEntry = (predicate: (entry: string) => boolean): boolean =>
    entries.some(e => predicate(e.text));

  switch (subFilter) {
    // DSSSB Sub-exams
    case 'DSSSB_ASO':
      return hasEntry(t => t.includes('aso') || t.includes('assistant section') || t.includes('dass') || t.includes('grade-ii') || t.includes('grade 2') || t.includes('gr-ii'));
    case 'DSSSB_DASS_G2':
      return hasEntry(t => t.includes('dass') || t.includes('grade-ii') || t.includes('grade 2') || t.includes('gr-ii'));
    case 'DSSSB_JA':
      return hasEntry(t => t.includes('junior assistant') || /\bja\b/.test(t) || t.includes('stenographer') || t.includes('steno') || /\bldc\b/.test(t) || t.includes('lower division'));
    case 'DSSSB_MTS':
      return hasEntry(t => /\bmts\b/.test(t) || t.includes('multi tasking') || t.includes('multitasking') || t.includes('peon') || t.includes('attendant'));
    case 'DSSSB_UDC_SSA':
      return hasEntry(t => /\budc\b/.test(t) || /\bssa\b/.test(t) || t.includes('upper division') || t.includes('senior secretariat') || t.includes('head clerk') || t.includes('section officer'));
    case 'DSSSB_PGT_TGT':
      return hasEntry(t => /\btgt\b/.test(t) || /\bpgt\b/.test(t) || /\bprt\b/.test(t) || t.includes('teacher') || t.includes('teaching') || t.includes('educator'));
    case 'DSSSB_OTHER':
      return hasEntry(t => t.includes('dsssb') || t.includes('delhi'));

    // SSC Sub-exams
    case 'SSC_CGL':
      return hasEntry(t => /\bcgl\b/.test(t) || t.includes('combined graduate'));
    case 'SSC_CHSL':
      return hasEntry(t => /\bchsl\b/.test(t) || t.includes('combined higher') || t.includes('10+2') || /\b10\s+2\b/.test(t));
    case 'SSC_CPO':
      return hasEntry(t => /\bcpo\b/.test(t) || t.includes('central police') || t.includes('delhi police') || /\bsi\b/.test(t) || t.includes('sub inspector') || t.includes('sub-inspector'));
    case 'SSC_MTS':
      return hasEntry(t => /\bmts\b/.test(t) || t.includes('multi tasking') || t.includes('multitasking') || t.includes('havaldar'));
    case 'SSC_STENO':
      return hasEntry(t => t.includes('steno') || t.includes('selection post') || t.includes('phase'));

    // Banking Sub-exams
    case 'BANK_SBI_PO':
      return hasEntry(t => t.includes('sbi po') || (t.includes('sbi') && /\bpo\b/.test(t)));
    case 'BANK_IBPS_PO':
      return hasEntry(t => (t.includes('ibps po') && !t.includes('rrb')) || (t.includes('ibps') && !t.includes('rrb') && /\bpo\b/.test(t)));
    case 'BANK_SBI_CLERK':
      return hasEntry(t => t.includes('sbi clerk') || (t.includes('sbi') && t.includes('clerk')));
    case 'BANK_IBPS_CLERK':
      return hasEntry(t => (t.includes('ibps clerk') && !t.includes('rrb')) || (t.includes('ibps') && !t.includes('rrb') && t.includes('clerk')));
    case 'BANK_RRB_RBI':
      return hasEntry(t => (/\brrb\b/.test(t) && !t.includes('ntpc') && !t.includes('group d') && !t.includes('group-d')) || /\brbi\b/.test(t) || t.includes('nabard'));
    case 'BANK_PO':
      return hasEntry(t => /\bpo\b/.test(t) || t.includes('probationary'));

    // Defence Sub-exams
    case 'DEF_CDS':
      return hasEntry(t => /\bcds\b/.test(t));
    case 'DEF_AFCAT':
      return hasEntry(t => t.includes('afcat') || t.includes('air force'));
    case 'DEF_NDA':
      return hasEntry(t => /\bnda\b/.test(t) || t.includes('naval academy'));
    case 'DEF_CAPF':
      return hasEntry(t => t.includes('capf') || t.includes('central armed police') || t.includes('commandant'));
    case 'CDS_NDA':
      return hasEntry(t => /\bcds\b/.test(t) || /\bnda\b/.test(t) || t.includes('afcat'));

    // Railways Sub-exams
    case 'RRB_NTPC':
      return hasEntry(t => t.includes('ntpc'));
    case 'RRB_GROUP_D':
      return hasEntry(t => t.includes('group d') || t.includes('group-d'));

    default:
      return true;
  }
}
