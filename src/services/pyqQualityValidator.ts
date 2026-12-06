import { Question, QuestionCategory, QuestionOptionDetail } from '../types';
import { QualityIssueDetail, QuestionQualityResult, QualityStatus } from '../types/pyqQuality';
import {
  isPlaceholderDefinitionText,
  splitCombinedMeaningParts,
  lookupMasterEntry,
} from '../utils/questionEducationResolver';
import { ALL_VOCAB_MASTER } from './questionBankEngine';

/**
 * Clean and normalize a string for deterministic comparison:
 * - lowercase
 * - trim whitespace
 * - strip outer quotation marks and punctuation
 * - collapse multiple spaces
 */
export function normalizeText(str?: string | null): string {
  if (!str) return '';
  return String(str)
    .toLowerCase()
    .replace(/^[“”"''`«»\s\.\,\;\:\-\(\)]+|[“”"''`«»\s\.\,\;\:\-\(\)]+$/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function escapeRegExp(str: string): string {
  return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function containsWholeWord(haystack: string, needle: string): boolean {
  const cleanNeedle = normalizeText(needle);
  if (!cleanNeedle || cleanNeedle.length < 3 || !haystack) return false;
  const rx = new RegExp(`\\b${escapeRegExp(cleanNeedle)}\\b`, 'i');
  return rx.test(haystack);
}

function stripLeadingWordLabel(text: string, word?: string): string {
  let cleaned = (text || '').trim();
  if (!cleaned) return '';
  if (word) {
    cleaned = cleaned.replace(new RegExp(`^${escapeRegExp(word)}(?:\\s*\\([^)]*\\))?\\s*[-–:]\\s*`, 'i'), '').trim();
  }
  cleaned = cleaned
    .replace(/^(?:target\s*word|given\s*word|question\s*term|word|meaning|correct\s*answer|answer|option|हिन्दी|भावार्थ|अर्थ)\s*[-–:]\s*/i, '')
    .trim();
  cleaned = cleaned.replace(/\s*।\s*$/, '').trim();
  return cleaned;
}

/**
 * Lazily-built synonym clusters derived from ALL_VOCAB_MASTER for deterministic
 * ambiguity detection (never mutates questions or auto-rewrites PYQ keys).
 */
let _synonymClusterMap: Map<string, Set<string>> | null = null;

function getSynonymClusterMap(): Map<string, Set<string>> {
  if (_synonymClusterMap) return _synonymClusterMap;
  const map = new Map<string, Set<string>>();
  const addLink = (a: string, b: string) => {
    const na = normalizeText(a);
    const nb = normalizeText(b);
    if (!na || !nb || na === nb) return;
    if (!map.has(na)) map.set(na, new Set());
    if (!map.has(nb)) map.set(nb, new Set());
    map.get(na)!.add(nb);
    map.get(nb)!.add(na);
  };

  if (Array.isArray(ALL_VOCAB_MASTER)) {
    for (const entry of ALL_VOCAB_MASTER) {
      const group = [entry.word, ...(entry.synonyms || [])].map(normalizeText).filter(Boolean);
      for (let i = 0; i < group.length; i++) {
        for (let j = i + 1; j < group.length; j++) {
          addLink(group[i], group[j]);
        }
      }
    }
  }

  _synonymClusterMap = map;
  return map;
}

/**
 * Known grammar / sentence improvement phrase fragments that indicate a question
 * or its options were misclassified under a vocabulary category (synonym/antonym/idiom/ows).
 */
const GRAMMAR_IMPROVEMENT_FRAGMENTS = [
  'no substitution required',
  'no improvement required',
  'no improvement',
  'no correction required',
  'no error',
  'underlined segment',
  'underlined phrase',
  'underlined word',
  'substitute the underlined',
  'the three families',
  'of the three families',
  'in the three families',
  'among the three families',
];

/**
 * Validates a single question deterministically against high-confidence data quality
 * and enrichment-mapping rules. Never modifies or mutates the question object.
 */
export function validateQuestionQuality(
  question: Question | (Partial<Question> & { wordOrPhrase?: string; options?: string[]; correctIndex?: number | null; category?: any }),
  duplicateIdSet?: Set<string>,
  reportedCountMap?: Map<string, number>
): QuestionQualityResult {
  const issues: QualityIssueDetail[] = [];
  const qId = question.id || question.canonicalQuestionId || 'unknown_id';
  const category = (question.category || '').toLowerCase() as QuestionCategory;
  const wordOrPhrase = question.wordOrPhrase || '';
  const options = Array.isArray(question.options) ? question.options : [];
  const correctIndex = question.correctIndex;
  const instruction = question.instruction || question.question || '';
  const hasValidCorrectIdx = typeof correctIndex === 'number' && !isNaN(correctIndex) && correctIndex >= 0 && correctIndex < options.length;
  const correctOption = hasValidCorrectIdx ? (options[correctIndex] || '') : '';

  const normTarget = normalizeText(wordOrPhrase);
  const normCorrectOption = normalizeText(correctOption);
  const normOptions = options.map(opt => normalizeText(opt));

  // ==========================================
  // Check A: TARGET_EQUALS_OPTION
  // ==========================================
  if (normTarget.length > 0 && (category === 'synonyms' || category === 'antonyms' || category === 'idioms')) {
    const matchingOptionIndices: number[] = [];
    normOptions.forEach((normOpt, idx) => {
      if (normOpt.length > 0 && normOpt === normTarget) {
        matchingOptionIndices.push(idx);
      }
    });

    if (matchingOptionIndices.length > 0) {
      const offendingOptions = matchingOptionIndices.map(i => `[${String.fromCharCode(65 + i)}] "${options[i]}"`);
      issues.push({
        code: 'TARGET_EQUALS_OPTION',
        severity: 'critical',
        title: 'Target Appears as Answer Option',
        description: `The prompt word/phrase "${wordOrPhrase}" appears verbatim as option ${offendingOptions.join(', ')}. Target words must not be their own answer options in ${category.toUpperCase()}.`,
        offendingValues: offendingOptions,
      });
    }
  }

  // ==========================================
  // Check B: DUPLICATE_OPTIONS
  // ==========================================
  const seenNormOptions = new Map<string, number>();
  const duplicatePairs: string[] = [];

  normOptions.forEach((normOpt, idx) => {
    if (normOpt.length > 0) {
      if (seenNormOptions.has(normOpt)) {
        const firstIdx = seenNormOptions.get(normOpt)!;
        duplicatePairs.push(`Option ${String.fromCharCode(65 + firstIdx)} & Option ${String.fromCharCode(65 + idx)}: "${options[idx]}"`);
      } else {
        seenNormOptions.set(normOpt, idx);
      }
    }
  });

  if (duplicatePairs.length > 0) {
    issues.push({
      code: 'DUPLICATE_OPTIONS',
      severity: 'critical',
      title: 'Duplicate Options Detected',
      description: `Identical or redundant options found: ${duplicatePairs.join('; ')}.`,
      offendingValues: duplicatePairs,
    });
  }

  // ==========================================
  // Check C: INVALID_CORRECT_ANSWER
  // ==========================================
  let isAnswerInvalid = false;
  let answerReason = '';

  if (correctIndex === undefined || correctIndex === null || typeof correctIndex !== 'number' || isNaN(correctIndex)) {
    isAnswerInvalid = true;
    answerReason = `Missing or non-numeric correctIndex (${String(correctIndex)})`;
  } else if (correctIndex < 0 || correctIndex >= options.length) {
    isAnswerInvalid = true;
    answerReason = `correctIndex ${correctIndex} is out of bounds (options count: ${options.length})`;
  } else if (!options[correctIndex] || options[correctIndex].trim() === '') {
    isAnswerInvalid = true;
    answerReason = `correctIndex ${correctIndex} points to an empty option`;
  }

  if (isAnswerInvalid) {
    issues.push({
      code: 'INVALID_CORRECT_ANSWER',
      severity: 'critical',
      title: 'Invalid Correct Answer Key',
      description: answerReason,
      offendingValues: [String(correctIndex)],
    });
  }

  // ==========================================
  // Check D: EMPTY_OR_MALFORMED_OPTIONS
  // ==========================================
  const emptyIndices: number[] = [];
  const gsArtifacts: string[] = [];

  if (options.length < 4) {
    issues.push({
      code: 'MALFORMED_OPTIONS',
      severity: 'critical',
      title: 'Insufficient Options',
      description: `Question has ${options.length} options (standard schema requires 4).`,
      offendingValues: options,
    });
  }

  options.forEach((opt, idx) => {
    if (opt === undefined || opt === null || typeof opt !== 'string' || opt.trim() === '') {
      emptyIndices.push(idx);
    } else {
      const s = opt.trim().toLowerCase();
      if (
        s === '1 only' || s === '2 only' || s === '3 only' || s === '4 only' ||
        s.startsWith('both 1') || s.startsWith('neither 1') ||
        /^\d\s*,\s*\d\s*,\s*\d/.test(s)
      ) {
        gsArtifacts.push(`[${String.fromCharCode(65 + idx)}] "${opt}"`);
      }
    }
  });

  if (emptyIndices.length > 0) {
    issues.push({
      code: 'MALFORMED_OPTIONS',
      severity: 'critical',
      title: 'Empty Options Found',
      description: `Option(s) ${emptyIndices.map(i => String.fromCharCode(65 + i)).join(', ')} are empty or null.`,
      offendingValues: emptyIndices.map(i => `Option ${String.fromCharCode(65 + i)}`),
    });
  }

  if (gsArtifacts.length > 0) {
    issues.push({
      code: 'MALFORMED_OPTIONS',
      severity: 'critical',
      title: 'Numbered Statement Artifacts',
      description: `Options contain GS statement numbers: ${gsArtifacts.join(', ')}.`,
      offendingValues: gsArtifacts,
    });
  }

  // ==========================================
  // Check E: SUSPICIOUS_CATEGORY_MISMATCH
  // ==========================================
  const grammarHits: string[] = [];
  for (const opt of options) {
    const normOpt = normalizeText(opt);
    for (const fragment of GRAMMAR_IMPROVEMENT_FRAGMENTS) {
      if (normOpt.includes(fragment)) {
        grammarHits.push(`"${opt}" (matches "${fragment}")`);
        break;
      }
    }
  }

  const isSingleWordTarget = wordOrPhrase.trim().split(/\s+/).length <= 2;
  const isAllOptionsLongClauses = options.length >= 4 && options.every(opt => opt.trim().split(/\s+/).length >= 7);

  if (grammarHits.length > 0) {
    issues.push({
      code: 'SUSPICIOUS_CATEGORY_MISMATCH',
      severity: 'critical',
      title: 'Grammar / Sentence Improvement Mismatch',
      description: `Question under category "${category.toUpperCase()}" contains sentence-improvement or grammar options: ${grammarHits.join('; ')}.`,
      offendingValues: grammarHits,
    });
  } else if ((category === 'synonyms' || category === 'antonyms') && isSingleWordTarget && isAllOptionsLongClauses) {
    issues.push({
      code: 'SUSPICIOUS_CATEGORY_MISMATCH',
      severity: 'suspicious',
      title: 'Vocabulary vs Full-Sentence Option Mismatch',
      description: `Target word "${wordOrPhrase}" is a single word, but all options are full sentences/clauses.`,
      offendingValues: options,
    });
  }

  // ==========================================
  // Check F: QUESTION_TEXT_AS_OPTION / INSTRUCTION EMBEDDED
  // ==========================================
  if (normTarget.includes('select the most appropriate') || normTarget.includes('given word')) {
    issues.push({
      code: 'QUESTION_TEXT_AS_OPTION',
      severity: 'critical',
      title: 'Instruction Text Embedded in Target Word',
      description: `The target word/phrase contains full instruction text: "${wordOrPhrase}".`,
      offendingValues: [wordOrPhrase],
    });
  }

  if (instruction.length > 20) {
    const normInstruction = normalizeText(instruction);
    options.forEach((opt, idx) => {
      const normOpt = normalizeText(opt);
      if (normOpt.length > 25 && normInstruction.includes(normOpt)) {
        issues.push({
          code: 'QUESTION_TEXT_AS_OPTION',
          severity: 'suspicious',
          title: 'Question Instruction Stored as Option',
          description: `Option ${String.fromCharCode(65 + idx)} contains question instruction text: "${opt}".`,
          offendingValues: [opt],
        });
      }
    });
  }

  // ==========================================
  // Check G: DUPLICATE QUESTION / IDENTICAL CONTENT
  // ==========================================
  if (duplicateIdSet && duplicateIdSet.has(qId)) {
    issues.push({
      code: 'DUPLICATE_QUESTION',
      severity: 'suspicious',
      title: 'Duplicate Question Record',
      description: `Multiple documents share the exact same question identity or fingerprint.`,
      offendingValues: [qId],
    });
  }

  // ==========================================
  // Check H: USER_REPORTED
  // ==========================================
  const userReports = reportedCountMap?.get(qId) || 0;
  if (userReports > 0) {
    issues.push({
      code: 'USER_REPORTED',
      severity: 'suspicious',
      title: 'Aspirant Discrepancy Reports',
      description: `This question has received ${userReports} user discrepancy report(s) from the PYQ Drill.`,
      offendingValues: [`${userReports} report(s)`],
    });
  }

  // ==========================================
  // SYSTEMATIC ENRICHMENT & SEMANTIC QUALITY CHECKS (13-rule suite)
  // ==========================================
  const rawMeaning = (question.meaning || '').trim();
  const rawHindi = (question.hindiMeaning || '').trim();
  const rawAnswerEn = (question.correctAnswerMeaning || '').trim();
  const rawAnswerHi = (question.correctAnswerHindi || '').trim();
  const optionDetails = Array.isArray(question.optionDetails) ? question.optionDetails : [];

  const matchedCorrectDetail = hasValidCorrectIdx
    ? (optionDetails.find(od => od && normalizeText(od.option) === normCorrectOption) || optionDetails[correctIndex!])
    : undefined;

  const [meaningPartA, meaningPartB] = splitCombinedMeaningParts(rawMeaning);
  const [hindiPartA, hindiPartB] = splitCombinedMeaningParts(rawHindi);

  const effectiveTargetEn = stripLeadingWordLabel(meaningPartA || rawMeaning, wordOrPhrase);
  const effectiveTargetHi = stripLeadingWordLabel(hindiPartA || rawHindi, wordOrPhrase);
  const effectiveAnswerEn = stripLeadingWordLabel(
    rawAnswerEn || matchedCorrectDetail?.englishMeaning || meaningPartB || '',
    correctOption
  );
  const effectiveAnswerHi = stripLeadingWordLabel(
    rawAnswerHi || matchedCorrectDetail?.hindiMeaning || hindiPartB || '',
    correctOption
  );

  // Check I: MIXED_TARGET_ANSWER_DEFINITION
  const mixedOffenders: string[] = [];
  if (meaningPartB && meaningPartB.length > 2) {
    mixedOffenders.push(`English meaning contains combined target & answer: "${rawMeaning.slice(0, 90)}"`);
  }
  if (hindiPartB && hindiPartB.length > 2) {
    mixedOffenders.push(`Hindi meaning contains combined target & answer: "${rawHindi.slice(0, 90)}"`);
  }
  if (mixedOffenders.length > 0) {
    issues.push({
      code: 'MIXED_TARGET_ANSWER_DEFINITION',
      severity: 'suspicious',
      title: 'Mixed Target & Answer Definition',
      description: `Target and correct-answer meanings are combined inside one field using "|" or "/". Separate them cleanly into Target Word vs Correct Answer fields.`,
      offendingValues: mixedOffenders,
    });
  }

  // Check J: ANTONYM_MEANING_DUPLICATED
  if (category === 'antonyms' && hasValidCorrectIdx && normTarget && normCorrectOption && normTarget !== normCorrectOption) {
    const normTEn = normalizeText(effectiveTargetEn);
    const normAEn = normalizeText(effectiveAnswerEn);
    const normTHi = normalizeText(effectiveTargetHi);
    const normAHi = normalizeText(effectiveAnswerHi);

    const duplicatedEn = Boolean(normTEn && normAEn && normTEn.length >= 4 && normTEn === normAEn);
    const duplicatedHi = Boolean(normTHi && normAHi && normTHi.length >= 2 && normTHi === normAHi);

    if (duplicatedEn || duplicatedHi) {
      const offenders: string[] = [];
      if (duplicatedEn) offenders.push(`English duplicated: "${effectiveTargetEn}"`);
      if (duplicatedHi) offenders.push(`Hindi duplicated: "${effectiveTargetHi}"`);
      issues.push({
        code: 'ANTONYM_MEANING_DUPLICATED',
        severity: 'critical',
        title: 'Antonym Meaning Duplicated',
        description: `Target word "${wordOrPhrase}" and its antonym "${correctOption}" share the identical ${duplicatedEn && duplicatedHi ? 'English & Hindi' : duplicatedEn ? 'English' : 'Hindi'} meaning.`,
        offendingValues: offenders,
      });
    }
  }

  // Check K: TARGET_ANSWER_MEANING_MISMATCH
  if (category === 'antonyms' && hasValidCorrectIdx && normTarget && normCorrectOption && normTarget !== normCorrectOption) {
    const targetDict = lookupMasterEntry(wordOrPhrase);
    const answerDict = lookupMasterEntry(correctOption);
    const mismatchReasons: string[] = [];

    // 1. Target meaning explicitly starts with the correct answer's label (e.g. "Nefarious – ...")
    if (normCorrectOption.length >= 4) {
      const answerPrefixRx = new RegExp(`^${escapeRegExp(correctOption)}(?:\\s*\\([^)]*\\))?\\s*[-–:]`, 'i');
      if (answerPrefixRx.test(rawMeaning)) {
        mismatchReasons.push(`Target English starts with antonym label "${correctOption}"`);
      }
      if (answerPrefixRx.test(rawHindi)) {
        mismatchReasons.push(`Target Hindi starts with antonym label "${correctOption}"`);
      }
    }

    // 2. Target meaning matches the verified dictionary definition of the antonym instead of the target
    if (answerDict && effectiveTargetEn) {
      const normStoredT = normalizeText(effectiveTargetEn);
      const normDictA = normalizeText(answerDict.english);
      const normDictT = targetDict ? normalizeText(targetDict.english) : '';
      if (normStoredT && normDictA && normStoredT === normDictA && normStoredT !== normDictT) {
        mismatchReasons.push(`Target "${wordOrPhrase}" displays the dictionary definition of its antonym "${correctOption}"`);
      }
    }
    if (answerDict && effectiveTargetHi) {
      const normStoredTHi = normalizeText(effectiveTargetHi);
      const normDictAHi = normalizeText(answerDict.hindi);
      const normDictTHi = targetDict ? normalizeText(targetDict.hindi) : '';
      if (normStoredTHi && normDictAHi && normStoredTHi === normDictAHi && normStoredTHi !== normDictTHi) {
        mismatchReasons.push(`Target "${wordOrPhrase}" displays the Hindi meaning of its antonym "${correctOption}"`);
      }
    }

    if (mismatchReasons.length > 0) {
      issues.push({
        code: 'TARGET_ANSWER_MEANING_MISMATCH',
        severity: 'critical',
        title: 'Target / Antonym Meaning Swapped',
        description: mismatchReasons.join('; ') + '.',
        offendingValues: mismatchReasons,
      });
    }
  }

  // Check L: PLACEHOLDER_DEFINITION
  const placeholderHits: string[] = [];
  const checkFieldPlaceholder = (label: string, val?: string) => {
    if (val && isPlaceholderDefinitionText(val)) {
      placeholderHits.push(`${label}: "${val.slice(0, 70)}"`);
    }
  };
  checkFieldPlaceholder('Target Meaning', rawMeaning);
  checkFieldPlaceholder('Target Hindi', rawHindi);
  checkFieldPlaceholder('Correct Answer Meaning', rawAnswerEn);
  checkFieldPlaceholder('Correct Answer Hindi', rawAnswerHi);
  checkFieldPlaceholder('Mnemonic', question.mnemonic);
  checkFieldPlaceholder('Example', question.exampleSentence);
  checkFieldPlaceholder('Root/Etymology', question.rootWordInfo);
  optionDetails.forEach((od, idx) => {
    if (!od) return;
    checkFieldPlaceholder(`Option ${String.fromCharCode(65 + idx)} English`, od.englishMeaning);
    checkFieldPlaceholder(`Option ${String.fromCharCode(65 + idx)} Hindi`, od.hindiMeaning);
    checkFieldPlaceholder(`Option ${String.fromCharCode(65 + idx)} Explanation`, od.explanation || od.shortExplanation);
  });

  if (placeholderHits.length > 0) {
    issues.push({
      code: 'PLACEHOLDER_DEFINITION',
      severity: 'critical',
      title: 'Placeholder / Fabricated Definition',
      description: `Synthetic placeholder copy detected instead of real vocabulary definitions (${placeholderHits.length} field(s)).`,
      offendingValues: placeholderHits,
    });
  }

  // Check M: TARGET_MEANING_MISSING (skip OWS where the prompt phrase itself is the English definition)
  if (category !== 'ows' && (!effectiveTargetEn || isPlaceholderDefinitionText(effectiveTargetEn))) {
    issues.push({
      code: 'TARGET_MEANING_MISSING',
      severity: 'missing_enrichment',
      title: 'Missing Target English Meaning',
      description: `No English meaning is stored for target word/phrase "${wordOrPhrase}".`,
      offendingValues: [wordOrPhrase],
    });
  }

  // Check N: HINDI_MEANING_MISSING
  if (!effectiveTargetHi || isPlaceholderDefinitionText(effectiveTargetHi)) {
    issues.push({
      code: 'HINDI_MEANING_MISSING',
      severity: 'missing_enrichment',
      title: 'Missing Target Hindi Meaning',
      description: `No Hindi meaning is stored for target word/phrase "${wordOrPhrase}".`,
      offendingValues: [wordOrPhrase],
    });
  }

  // Check O: OPTION_MEANING_MISSING
  const missingOptLabels: string[] = [];
  if (options.length === 4) {
    options.forEach((opt, idx) => {
      const cleanOpt = (opt || '').trim();
      if (!cleanOpt) return;
      const normOpt = normalizeText(cleanOpt);
      const detail = optionDetails.find(od => od && normalizeText(od.option) === normOpt) || optionDetails[idx];
      const hasValidEn = Boolean(detail?.englishMeaning && detail.englishMeaning.trim() && !isPlaceholderDefinitionText(detail.englishMeaning));
      const hasValidHi = Boolean(detail?.hindiMeaning && detail.hindiMeaning.trim() && !isPlaceholderDefinitionText(detail.hindiMeaning));
      if (!hasValidEn && !hasValidHi) {
        missingOptLabels.push(`[${String.fromCharCode(65 + idx)}] ${cleanOpt}`);
      }
    });
  }
  if (missingOptLabels.length > 0) {
    issues.push({
      code: 'OPTION_MEANING_MISSING',
      severity: 'missing_enrichment',
      title: 'Missing Option Definitions',
      description: `${missingOptLabels.length} of 4 options are missing English/Hindi breakdown meanings: ${missingOptLabels.join(', ')}.`,
      offendingValues: missingOptLabels,
    });
  }

  // Check P: MNEMONIC_WORD_MISMATCH
  const mnemonic = (question.mnemonic || '').trim();
  if (
    category === 'antonyms' &&
    mnemonic &&
    !isPlaceholderDefinitionText(mnemonic) &&
    normTarget.length >= 4 &&
    normCorrectOption.length >= 4 &&
    containsWholeWord(mnemonic, correctOption) &&
    !containsWholeWord(mnemonic, wordOrPhrase)
  ) {
    issues.push({
      code: 'MNEMONIC_WORD_MISMATCH',
      severity: 'suspicious',
      title: 'Mnemonic References Antonym Instead of Target',
      description: `Mnemonic mentions "${correctOption}" without referencing target word "${wordOrPhrase}".`,
      offendingValues: [mnemonic.slice(0, 100)],
    });
  }

  // Check Q: EXAMPLE_WORD_MISMATCH
  const exampleSentence = (question.exampleSentence || '').trim();
  if (
    (category === 'antonyms' || category === 'synonyms') &&
    exampleSentence &&
    !isPlaceholderDefinitionText(exampleSentence) &&
    normTarget.length >= 4 &&
    normCorrectOption.length >= 4 &&
    containsWholeWord(exampleSentence, correctOption) &&
    !containsWholeWord(exampleSentence, wordOrPhrase)
  ) {
    issues.push({
      code: 'EXAMPLE_WORD_MISMATCH',
      severity: 'suspicious',
      title: 'Example Sentence Uses Answer Instead of Target',
      description: `Example sentence uses "${correctOption}" without demonstrating target word "${wordOrPhrase}".`,
      offendingValues: [exampleSentence.slice(0, 100)],
    });
  }

  // Check R: ETYMOLOGY_WORD_MISMATCH
  const rootWordInfo = (question.rootWordInfo || '').trim();
  if (
    category === 'antonyms' &&
    rootWordInfo &&
    !isPlaceholderDefinitionText(rootWordInfo) &&
    normTarget.length >= 4 &&
    normCorrectOption.length >= 4
  ) {
    const targetDict = lookupMasterEntry(wordOrPhrase);
    const answerDict = lookupMasterEntry(correctOption);
    const normRoot = normalizeText(rootWordInfo);
    const normAnswerRoot = answerDict?.root ? normalizeText(answerDict.root) : '';
    const normTargetRoot = targetDict?.root ? normalizeText(targetDict.root) : '';

    const matchesAnswerRoot = Boolean(normAnswerRoot && normRoot === normAnswerRoot && normRoot !== normTargetRoot);
    const mentionsAnswerOnly = containsWholeWord(rootWordInfo, correctOption) && !containsWholeWord(rootWordInfo, wordOrPhrase);

    if (matchesAnswerRoot || mentionsAnswerOnly) {
      issues.push({
        code: 'ETYMOLOGY_WORD_MISMATCH',
        severity: 'suspicious',
        title: 'Etymology Belongs to Antonym, Not Target',
        description: `Root/etymology note appears to describe "${correctOption}" instead of target word "${wordOrPhrase}".`,
        offendingValues: [rootWordInfo.slice(0, 100)],
      });
    }
  }

  // Check S: POTENTIALLY_AMBIGUOUS_ANSWER (Human Review Only — NEVER auto-rewrites answer key!)
  if ((category === 'antonyms' || category === 'synonyms') && hasValidCorrectIdx && options.length === 4) {
    const clusters = getSynonymClusterMap();
    const correctSynonyms = clusters.get(normCorrectOption);
    if (correctSynonyms && correctSynonyms.size > 0) {
      const competingOptions: string[] = [];
      options.forEach((opt, idx) => {
        if (idx === correctIndex) return;
        const nOpt = normalizeText(opt);
        if (nOpt && nOpt !== normCorrectOption && correctSynonyms.has(nOpt)) {
          competingOptions.push(`[${String.fromCharCode(65 + idx)}] "${opt}"`);
        }
      });

      if (competingOptions.length > 0) {
        issues.push({
          code: 'POTENTIALLY_AMBIGUOUS_ANSWER',
          severity: 'suspicious',
          title: 'Potentially Ambiguous Answer Options (Human Review)',
          description: `Option(s) ${competingOptions.join(', ')} are known synonyms of the marked key "${correctOption}" and may also be valid ${category === 'antonyms' ? 'antonyms' : 'synonyms'} of "${wordOrPhrase}". Official PYQ keys are never auto-modified; review manually.`,
          offendingValues: [`Key: "${correctOption}"`, ...competingOptions],
          needsHumanReview: true,
        });
      }
    }
  }

  // ==========================================
  // Determine Overall Quality Status
  // ==========================================
  const hasCritical = issues.some(i => i.severity === 'critical');
  const hasSuspicious = issues.some(i => i.severity === 'suspicious');
  const hasMissing = issues.some(i => i.severity === 'missing_enrichment');

  const status: QualityStatus = hasCritical
    ? 'critical'
    : hasSuspicious
    ? 'suspicious'
    : hasMissing
    ? 'missing_enrichment'
    : 'valid';

  return {
    questionId: qId,
    status,
    issues,
    scannedAt: Date.now(),
    manuallyVerified: Boolean(question.manuallyVerified),
    isHidden: Boolean(question.isHidden),
  };
}

/**
 * Validates an entire batch of questions deterministically and flags duplicates/conflicts.
 */
export function validateQuestionBatchQuality(
  questions: Question[],
  reportedCountMap?: Map<string, number>
): QuestionQualityResult[] {
  const contentMap = new Map<string, string[]>();
  questions.forEach(q => {
    const normTarget = normalizeText(q.wordOrPhrase);
    const normOptions = (q.options || []).map(o => normalizeText(o)).sort().join('|');
    const contentKey = `${q.category || ''}::${normTarget}::${normOptions}`;

    if (!contentMap.has(contentKey)) {
      contentMap.set(contentKey, []);
    }
    contentMap.get(contentKey)!.push(q.id || q.canonicalQuestionId || '');
  });

  const duplicateIdSet = new Set<string>();
  contentMap.forEach(ids => {
    if (ids.length > 1) {
      ids.forEach(id => {
        if (id) duplicateIdSet.add(id);
      });
    }
  });

  return questions.map(q => validateQuestionQuality(q, duplicateIdSet, reportedCountMap));
}

export interface DeterministicRepairPreview {
  hasChanges: boolean;
  changes: Array<{ field: string; before: string; after: string }>;
  repaired: Question;
}

/**
 * Computes a SAFE, REVIEWABLE deterministic repair preview for a single question.
 * - NEVER auto-writes to Firestore
 * - NEVER modifies questions marked manuallyVerified or manualOverride
 * - NEVER alters options or correctIndex (official PYQ answer keys stay intact)
 * - Only splits legacy combined Target|Answer strings, strips synthetic placeholders,
 *   fixes verified antonym target/answer swaps, and fills verified dictionary definitions.
 */
export function buildSafeDeterministicRepairPreview(q: Question): DeterministicRepairPreview | null {
  if (!q || q.manuallyVerified || q.manualOverride) return null;

  const category = (q.category || '').toLowerCase();
  const target = (q.wordOrPhrase || '').trim();
  const options = Array.isArray(q.options) ? q.options : [];
  const correctOpt = typeof q.correctIndex === 'number' && options[q.correctIndex] ? options[q.correctIndex].trim() : '';

  const targetDict = lookupMasterEntry(target);
  const answerDict = correctOpt ? lookupMasterEntry(correctOpt) : null;

  const next: Question = {
    ...q,
    optionDetails: Array.isArray(q.optionDetails) ? q.optionDetails.map(od => ({ ...od })) : undefined,
  };
  const changes: Array<{ field: string; before: string; after: string }> = [];

  const recordChange = (field: string, before: string | undefined, after: string | undefined) => {
    const b = (before || '').trim();
    const a = (after || '').trim();
    if (b !== a) {
      changes.push({ field, before: b || '(empty)', after: a || '(cleared)' });
    }
  };

  // 1. Split combined meaning ("Target – ... | Answer – ...") and remove placeholders
  const rawMeaning = (q.meaning || '').trim();
  const [mPartA, mPartB] = splitCombinedMeaningParts(rawMeaning);
  let cleanTargetEn = stripLeadingWordLabel(mPartA, target);
  let extractedAnswerEn = stripLeadingWordLabel(mPartB, correctOpt);

  if (isPlaceholderDefinitionText(cleanTargetEn)) cleanTargetEn = '';
  if (isPlaceholderDefinitionText(extractedAnswerEn)) extractedAnswerEn = '';

  // Fix antonym swap if target meaning matches answer's verified dictionary definition
  if (category === 'antonyms' && targetDict && answerDict) {
    const normCur = normalizeText(cleanTargetEn);
    if (
      !normCur ||
      normCur === normalizeText(answerDict.english) ||
      (correctOpt.length >= 4 && new RegExp(`^${escapeRegExp(correctOpt)}\\s*[-–:]`, 'i').test(rawMeaning))
    ) {
      cleanTargetEn = targetDict.english;
    }
  } else if (!cleanTargetEn && targetDict && category !== 'ows') {
    cleanTargetEn = targetDict.english;
  }

  if (cleanTargetEn !== rawMeaning && (mPartB || isPlaceholderDefinitionText(rawMeaning) || (cleanTargetEn && cleanTargetEn !== rawMeaning))) {
    recordChange('Target English Meaning', rawMeaning, cleanTargetEn);
    next.meaning = cleanTargetEn;
  }

  // 2. Split combined Hindi ("Target: ... / Answer: ...") and remove placeholders
  const rawHindi = (q.hindiMeaning || '').trim();
  const [hPartA, hPartB] = splitCombinedMeaningParts(rawHindi);
  let cleanTargetHi = stripLeadingWordLabel(hPartA, target);
  let extractedAnswerHi = stripLeadingWordLabel(hPartB, correctOpt);

  if (isPlaceholderDefinitionText(cleanTargetHi)) cleanTargetHi = '';
  if (isPlaceholderDefinitionText(extractedAnswerHi)) extractedAnswerHi = '';

  if (category === 'antonyms' && targetDict && answerDict) {
    const normCurHi = normalizeText(cleanTargetHi);
    if (
      !normCurHi ||
      normCurHi === normalizeText(answerDict.hindi) ||
      (correctOpt.length >= 4 && new RegExp(`^${escapeRegExp(correctOpt)}\\s*[-–:]`, 'i').test(rawHindi))
    ) {
      cleanTargetHi = targetDict.hindi;
    }
  } else if (!cleanTargetHi && targetDict) {
    cleanTargetHi = targetDict.hindi;
  }

  if (cleanTargetHi !== rawHindi && (hPartB || isPlaceholderDefinitionText(rawHindi) || (cleanTargetHi && cleanTargetHi !== rawHindi))) {
    recordChange('Target Hindi Meaning', rawHindi, cleanTargetHi);
    next.hindiMeaning = cleanTargetHi;
  }

  // 3. Separate correctAnswerMeaning / correctAnswerHindi
  let cleanAnswerEn = (q.correctAnswerMeaning || '').trim();
  if (isPlaceholderDefinitionText(cleanAnswerEn)) cleanAnswerEn = '';
  if (!cleanAnswerEn && extractedAnswerEn) cleanAnswerEn = extractedAnswerEn;
  if (!cleanAnswerEn && answerDict) cleanAnswerEn = answerDict.english;
  if (category === 'antonyms' && normalizeText(cleanAnswerEn) === normalizeText(next.meaning)) {
    cleanAnswerEn = answerDict?.english || '';
  }
  if (cleanAnswerEn && cleanAnswerEn !== (q.correctAnswerMeaning || '').trim()) {
    recordChange('Correct Answer English', q.correctAnswerMeaning, cleanAnswerEn);
    next.correctAnswerMeaning = cleanAnswerEn;
  }

  let cleanAnswerHi = (q.correctAnswerHindi || '').trim();
  if (isPlaceholderDefinitionText(cleanAnswerHi)) cleanAnswerHi = '';
  if (!cleanAnswerHi && extractedAnswerHi) cleanAnswerHi = extractedAnswerHi;
  if (!cleanAnswerHi && answerDict) cleanAnswerHi = answerDict.hindi;
  if (category === 'antonyms' && normalizeText(cleanAnswerHi) === normalizeText(next.hindiMeaning)) {
    cleanAnswerHi = answerDict?.hindi || '';
  }
  if (cleanAnswerHi && cleanAnswerHi !== (q.correctAnswerHindi || '').trim()) {
    recordChange('Correct Answer Hindi', q.correctAnswerHindi, cleanAnswerHi);
    next.correctAnswerHindi = cleanAnswerHi;
  }

  // 4. Clean placeholder or antonym-mismatched mnemonic / example / root
  if (q.mnemonic && isPlaceholderDefinitionText(q.mnemonic)) {
    const replacement = targetDict?.mnemonic || '';
    recordChange('Mnemonic', q.mnemonic, replacement);
    next.mnemonic = replacement;
  } else if (
    category === 'antonyms' &&
    q.mnemonic &&
    correctOpt.length >= 4 &&
    containsWholeWord(q.mnemonic, correctOpt) &&
    !containsWholeWord(q.mnemonic, target)
  ) {
    const replacement = targetDict?.mnemonic || '';
    recordChange('Mnemonic (antonym mismatch)', q.mnemonic, replacement);
    next.mnemonic = replacement;
  }

  if (q.exampleSentence && isPlaceholderDefinitionText(q.exampleSentence)) {
    const replacement = targetDict?.example || '';
    recordChange('Example Sentence', q.exampleSentence, replacement);
    next.exampleSentence = replacement;
  } else if (
    category === 'antonyms' &&
    q.exampleSentence &&
    correctOpt.length >= 4 &&
    containsWholeWord(q.exampleSentence, correctOpt) &&
    !containsWholeWord(q.exampleSentence, target)
  ) {
    const replacement = targetDict?.example || '';
    recordChange('Example Sentence (antonym mismatch)', q.exampleSentence, replacement);
    next.exampleSentence = replacement;
  }

  if (q.rootWordInfo && isPlaceholderDefinitionText(q.rootWordInfo)) {
    const replacement = targetDict?.root || '';
    recordChange('Root / Etymology', q.rootWordInfo, replacement);
    next.rootWordInfo = replacement;
  }

  // 5. Repair optionDetails (match by option text, strip placeholders, fix antonym target-copying, enrich from verified dictionary)
  if (options.length === 4) {
    const existingDetails = Array.isArray(q.optionDetails) ? q.optionDetails : [];
    const repairedDetails: QuestionOptionDetail[] = options.map((opt, idx) => {
      const cleanOpt = (opt || '').trim();
      const normOpt = normalizeText(cleanOpt);
      const isCorrectOpt = idx === q.correctIndex;
      const existing = existingDetails.find(od => od && normalizeText(od.option) === normOpt) || existingDetails[idx];
      const dict = lookupMasterEntry(cleanOpt);

      let en = (existing?.englishMeaning || '').trim();
      let hi = (existing?.hindiMeaning || '').trim();
      let expl = (existing?.explanation || existing?.shortExplanation || '').trim();

      if (isPlaceholderDefinitionText(en)) en = '';
      if (isPlaceholderDefinitionText(hi)) hi = '';
      if (isPlaceholderDefinitionText(expl)) expl = '';

      if (category === 'antonyms' && isCorrectOpt) {
        if (en && normalizeText(en) === normalizeText(next.meaning)) en = '';
        if (hi && normalizeText(hi) === normalizeText(next.hindiMeaning)) hi = '';
      }

      if (!en && isCorrectOpt && next.correctAnswerMeaning) en = next.correctAnswerMeaning;
      if (!hi && isCorrectOpt && next.correctAnswerHindi) hi = next.correctAnswerHindi;
      if (!en && dict?.english) en = dict.english;
      if (!hi && dict?.hindi) hi = dict.hindi;

      return {
        option: cleanOpt,
        englishMeaning: en,
        hindiMeaning: hi,
        shortExplanation: expl || existing?.shortExplanation || '',
        explanation: expl || existing?.explanation || '',
        mnemonicHook: existing?.mnemonicHook && !isPlaceholderDefinitionText(existing.mnemonicHook) ? existing.mnemonicHook : (dict?.mnemonic || ''),
        isCorrect: isCorrectOpt,
      };
    });

    const beforeSig = JSON.stringify(existingDetails.map(d => [d?.option || '', d?.englishMeaning || '', d?.hindiMeaning || '']));
    const afterSig = JSON.stringify(repairedDetails.map(d => [d.option, d.englishMeaning, d.hindiMeaning]));
    if (beforeSig !== afterSig) {
      const changedOpts = repairedDetails
        .map((d, idx) => {
          const prev = existingDetails.find(od => od && normalizeText(od.option) === normalizeText(d.option)) || existingDetails[idx];
          if ((prev?.englishMeaning || '') !== d.englishMeaning || (prev?.hindiMeaning || '') !== d.hindiMeaning) {
            return `${String.fromCharCode(65 + idx)} (${d.option})`;
          }
          return null;
        })
        .filter(Boolean);
      changes.push({
        field: `Option Breakdowns (${changedOpts.join(', ')})`,
        before: existingDetails.length ? `${existingDetails.length} option entries (had missing/placeholder/mixed data)` : '(missing option details)',
        after: `Cleaned & aligned all 4 option entries`,
      });
      next.optionDetails = repairedDetails;
    }
  }

  return {
    hasChanges: changes.length > 0,
    changes,
    repaired: next,
  };
}
