import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  X,
  Save,
  AlertTriangle,
  BookOpen,
  Sparkles,
  RefreshCw,
  CheckCircle2,
  ShieldCheck,
  EyeOff,
  Eye,
  Trash2,
  History,
  RotateCcw,
  Copy,
  Check,
  Lock,
} from 'lucide-react';
import { Question, QuestionCategory, QuestionEditHistoryEntry, QuestionOptionDetail } from '../types';
import { normalizeText } from '../services/pyqQualityValidator';
import { enrichSingleQuestion } from '../services/pyqEnrichmentService';
import {
  fetchCanonicalQuestionFromFirestore,
  fetchQuestionEditHistory,
  hideAdminQuestion,
  permanentlyDeleteAdminQuestion,
  restoreAdminQuestion,
  rollbackAdminQuestionEdit,
  saveAdminQuestionEdit,
} from '../services/pyqFirestoreService';
import { questionBankEngine } from '../services/questionBankEngine';
import {
  isPlaceholderDefinitionText,
  splitCombinedMeaningParts,
} from '../utils/questionEducationResolver';
import { resolveQuestionOptionDetails } from '../utils/optionExplanations';

export interface AdminQuestionEditModalProps {
  question: Question;
  onClose: () => void;
  onSaved?: (savedQuestion: Question) => void | Promise<void>;
  onHidden?: (hiddenQuestion: Question) => void | Promise<void>;
  onRestored?: (restoredQuestion: Question) => void | Promise<void>;
  onDeleted?: (questionId: string) => void | Promise<void>;
  /** Legacy compatibility callback for callers that still handle local state after save */
  onSave?: (updatedFields: Partial<Question>, pushDirectly?: boolean) => Promise<void>;
  isSaving?: boolean;
  linkedReportIds?: string[];
  contextLabel?: string;
}

interface EditableOptionRow {
  option: string;
  englishMeaning: string;
  hindiMeaning: string;
  explanation: string;
  mnemonicHook: string;
}

function buildInitialOptionRows(q: Question): EditableOptionRow[] {
  const resolved = resolveQuestionOptionDetails(q);
  const rawOptions = Array.isArray(q.options) ? q.options : ['', '', '', ''];
  const rawDetails = Array.isArray(q.optionDetails) ? q.optionDetails : [];

  return [0, 1, 2, 3].map(idx => {
    const optText = String(rawOptions[idx] || '');
    const norm = optText.trim().toLowerCase();
    const storedMatch =
      rawDetails.find(od => od && String(od.option || '').trim().toLowerCase() === norm) ||
      rawDetails[idx];
    const resolvedMatch = resolved[idx];

    const clean = (v?: string) => (v && !isPlaceholderDefinitionText(v) ? v.trim() : '');

    return {
      option: optText,
      englishMeaning: clean(storedMatch?.englishMeaning) || clean(resolvedMatch?.englishMeaning) || '',
      hindiMeaning: clean(storedMatch?.hindiMeaning) || clean(resolvedMatch?.hindiMeaning) || '',
      explanation: (storedMatch?.explanation || storedMatch?.shortExplanation || '').trim(),
      mnemonicHook: (storedMatch?.mnemonicHook || resolvedMatch?.mnemonicHook || '').trim(),
    };
  });
}

function extractInitialSeparatedMeanings(q: Question): {
  targetEn: string;
  targetHi: string;
  answerEn: string;
  answerHi: string;
} {
  const [rawTargetEnPart, rawAnswerEnPart] = splitCombinedMeaningParts(q.meaning || '');
  const [rawTargetHiPart, rawAnswerHiPart] = splitCombinedMeaningParts(q.hindiMeaning || '');
  const resolvedOpts = resolveQuestionOptionDetails(q);
  const correctDetail = resolvedOpts[q.correctIndex];
  const clean = (v?: string) => (v && !isPlaceholderDefinitionText(v) ? v.trim() : '');

  const targetEn = clean(rawTargetEnPart) || clean(q.meaning);
  const targetHi = clean(rawTargetHiPart) || clean(q.hindiMeaning);
  let answerEn =
    clean(q.correctAnswerMeaning) ||
    clean(rawAnswerEnPart) ||
    clean(correctDetail?.englishMeaning) ||
    '';
  let answerHi =
    clean(q.correctAnswerHindi) ||
    clean(rawAnswerHiPart) ||
    clean(correctDetail?.hindiMeaning) ||
    '';

  if (q.category === 'antonyms') {
    if (answerEn && targetEn && answerEn.toLowerCase() === targetEn.toLowerCase()) answerEn = '';
    if (answerHi && targetHi && answerHi.toLowerCase() === targetHi.toLowerCase()) answerHi = '';
  }

  return { targetEn, targetHi, answerEn, answerHi };
}

export const AdminQuestionEditModal: React.FC<AdminQuestionEditModalProps> = ({
  question,
  onClose,
  onSaved,
  onHidden,
  onRestored,
  onDeleted,
  onSave,
  isSaving: externalIsSaving = false,
  linkedReportIds = [],
  contextLabel = 'Canonical Question Editor',
}) => {
  const [baseQuestion, setBaseQuestion] = useState<Question>(question);
  const [activeTab, setActiveTab] = useState<'edit' | 'history'>('edit');

  // Section A — Question & Exam Metadata
  const [category, setCategory] = useState<QuestionCategory>(question.category || 'synonyms');
  const [wordOrPhrase, setWordOrPhrase] = useState<string>(question.wordOrPhrase || '');
  const [originalQuestionText, setOriginalQuestionText] = useState<string>(question.question || '');
  const [instruction, setInstruction] = useState<string>(
    question.instruction || `Select the most appropriate ${(question.category || 'synonyms').toUpperCase()} of the given word:`
  );
  const [optionRows, setOptionRows] = useState<EditableOptionRow[]>(() => buildInitialOptionRows(question));
  const [correctIndex, setCorrectIndex] = useState<number>(
    typeof question.correctIndex === 'number' && question.correctIndex >= 0 && question.correctIndex < 4
      ? question.correctIndex
      : 0
  );
  const [examFamily, setExamFamily] = useState<string>(question.examFamily || 'SSC');
  const [examName, setExamName] = useState<string>(question.exam || 'SSC CGL');
  const [examYear, setExamYear] = useState<string>(String(question.year || 2024));
  const [examTier, setExamTier] = useState<string>(question.tier || '');
  const [examShift, setExamShift] = useState<string>(question.shift || '');
  const [repeatCount, setRepeatCount] = useState<string>(String(question.repeatCount || 1));

  // Section B — Strictly Separated Target vs Correct Answer Enrichment
  const initMeanings = useMemo(() => extractInitialSeparatedMeanings(question), [question]);
  const [meaning, setMeaning] = useState<string>(initMeanings.targetEn);
  const [hindiMeaning, setHindiMeaning] = useState<string>(initMeanings.targetHi);
  const [correctAnswerMeaning, setCorrectAnswerMeaning] = useState<string>(initMeanings.answerEn);
  const [correctAnswerHindi, setCorrectAnswerHindi] = useState<string>(initMeanings.answerHi);
  const [explanation, setExplanation] = useState<string>(question.explanation || '');
  const [mnemonic, setMnemonic] = useState<string>(
    isPlaceholderDefinitionText(question.mnemonic) ? '' : (question.mnemonic || '')
  );
  const [exampleSentence, setExampleSentence] = useState<string>(
    isPlaceholderDefinitionText(question.exampleSentence) ? '' : (question.exampleSentence || '')
  );
  const [rootWordInfo, setRootWordInfo] = useState<string>(
    isPlaceholderDefinitionText(question.rootWordInfo) ? '' : (question.rootWordInfo || '')
  );
  const [markVerified, setMarkVerified] = useState<boolean>(Boolean(question.manuallyVerified));

  // UI Status & Safety State
  const [isBusy, setIsBusy] = useState<boolean>(false);
  const [isEnriching, setIsEnriching] = useState<boolean>(false);
  const [validationError, setValidationError] = useState<string | null>(null);
  const [successBanner, setSuccessBanner] = useState<string | null>(null);
  const [remoteUpdateNotice, setRemoteUpdateNotice] = useState<Question | null>(null);
  const [hasUnsavedEdits, setHasUnsavedEditsState] = useState<boolean>(false);
  const hasUnsavedEditsRef = useRef<boolean>(false);
  const setHasUnsavedEdits = (dirty: boolean) => {
    hasUnsavedEditsRef.current = dirty;
    setHasUnsavedEditsState(dirty);
  };
  const [copiedId, setCopiedId] = useState<boolean>(false);

  // Confirmations for Hide / Delete
  const [showHideConfirm, setShowHideConfirm] = useState<boolean>(false);
  const [hideReason, setHideReason] = useState<string>(question.hiddenReason || '');
  const [showDeleteConfirm, setShowDeleteConfirm] = useState<boolean>(false);

  // Edit History Tab State
  const [historyEntries, setHistoryEntries] = useState<QuestionEditHistoryEntry[]>([]);
  const [historyLoading, setHistoryLoading] = useState<boolean>(false);
  const [confirmRollbackId, setConfirmRollbackId] = useState<string | null>(null);

  const isSavingNow = isBusy || externalIsSaving;
  const isBundledId = /^(?:syn|ant|ows|idm|first|ssc-top)-/i.test(baseQuestion.id || '');
  const correctOptionText = optionRows[correctIndex]?.option || '';

  const hydrateFromQuestion = (q: Question) => {
    setBaseQuestion(q);
    setCategory(q.category || 'synonyms');
    setWordOrPhrase(q.wordOrPhrase || '');
    setOriginalQuestionText(q.question || '');
    setInstruction(
      q.instruction || `Select the most appropriate ${(q.category || 'synonyms').toUpperCase()} of the given word:`
    );
    setOptionRows(buildInitialOptionRows(q));
    setCorrectIndex(
      typeof q.correctIndex === 'number' && q.correctIndex >= 0 && q.correctIndex < 4 ? q.correctIndex : 0
    );
    setExamFamily(q.examFamily || 'SSC');
    setExamName(q.exam || 'SSC CGL');
    setExamYear(String(q.year || 2024));
    setExamTier(q.tier || '');
    setExamShift(q.shift || '');
    setRepeatCount(String(q.repeatCount || 1));

    const sep = extractInitialSeparatedMeanings(q);
    setMeaning(sep.targetEn);
    setHindiMeaning(sep.targetHi);
    setCorrectAnswerMeaning(sep.answerEn);
    setCorrectAnswerHindi(sep.answerHi);
    setExplanation(q.explanation || '');
    setMnemonic(isPlaceholderDefinitionText(q.mnemonic) ? '' : (q.mnemonic || ''));
    setExampleSentence(isPlaceholderDefinitionText(q.exampleSentence) ? '' : (q.exampleSentence || ''));
    setRootWordInfo(isPlaceholderDefinitionText(q.rootWordInfo) ? '' : (q.rootWordInfo || ''));
    setMarkVerified(Boolean(q.manuallyVerified));
    setHideReason(q.hiddenReason || '');
    setHasUnsavedEdits(false);
    setRemoteUpdateNotice(null);
  };

  // Load latest canonical version from Firestore on mount to prevent editing stale data
  useEffect(() => {
    let active = true;
    (async () => {
      const latest = await fetchCanonicalQuestionFromFirestore(question.id);
      if (!active || !latest) return;
      const isNewer =
        (latest.editVersion || 0) > (question.editVersion || 0) ||
        (latest.updatedAt || 0) > (question.updatedAt || 0);
      if (isNewer) {
        if (!hasUnsavedEditsRef.current) {
          hydrateFromQuestion(latest);
        } else {
          setRemoteUpdateNotice(latest);
        }
      } else {
        setBaseQuestion(prev => ({
          ...prev,
          updatedAt: latest.updatedAt ?? prev.updatedAt,
          editVersion: latest.editVersion ?? prev.editVersion,
        }));
      }
    })();
    return () => {
      active = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [question.id]);

  // Escape key close (disabled while saving)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !isSavingNow) {
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isSavingNow, onClose]);

  const loadHistory = async () => {
    setHistoryLoading(true);
    try {
      const list = await fetchQuestionEditHistory(baseQuestion.id);
      setHistoryEntries(list);
    } finally {
      setHistoryLoading(false);
    }
  };

  useEffect(() => {
    if (activeTab === 'history') {
      loadHistory();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeTab, baseQuestion.id]);

  // Live quality warnings inside the modal
  const liveWarnings = useMemo(() => {
    const warns: string[] = [];
    if (category === 'antonyms') {
      if (meaning.trim() && correctAnswerMeaning.trim() && meaning.trim().toLowerCase() === correctAnswerMeaning.trim().toLowerCase()) {
        warns.push('Antonym warning: Target Word English Meaning and Correct Answer English Meaning are identical.');
      }
      if (hindiMeaning.trim() && correctAnswerHindi.trim() && hindiMeaning.trim().toLowerCase() === correctAnswerHindi.trim().toLowerCase()) {
        warns.push('Antonym warning: Target Word Hindi Meaning and Correct Answer Hindi Meaning are identical.');
      }
    }
    if (isPlaceholderDefinitionText(meaning) || isPlaceholderDefinitionText(hindiMeaning)) {
      warns.push('Target meaning contains placeholder template wording — replace with an authentic definition.');
    }
    const placeholderOpt = optionRows.find(r => isPlaceholderDefinitionText(r.englishMeaning) || isPlaceholderDefinitionText(r.hindiMeaning));
    if (placeholderOpt) {
      warns.push(`Option "${placeholderOpt.option}" contains placeholder wording — edit or clear it.`);
    }
    return warns;
  }, [category, meaning, hindiMeaning, correctAnswerMeaning, correctAnswerHindi, optionRows]);

  const updateOptionField = (idx: number, field: keyof EditableOptionRow, value: string) => {
    setHasUnsavedEdits(true);
    setOptionRows(prev => {
      const next = [...prev];
      next[idx] = { ...next[idx], [field]: value };
      return next;
    });
    // Keep Section B Correct Answer English/Hindi in sync when editing the correct option row
    if (idx === correctIndex) {
      if (field === 'englishMeaning') setCorrectAnswerMeaning(value);
      if (field === 'hindiMeaning') setCorrectAnswerHindi(value);
    }
  };

  const handleCorrectIndexChange = (nextIdx: number) => {
    setHasUnsavedEdits(true);
    setCorrectIndex(nextIdx);
    // Sync Section B Correct Answer box with the newly selected option's meanings
    const row = optionRows[nextIdx];
    if (row) {
      setCorrectAnswerMeaning(row.englishMeaning || '');
      setCorrectAnswerHindi(row.hindiMeaning || '');
    }
  };

  const handleCorrectAnswerMeaningChange = (val: string) => {
    setHasUnsavedEdits(true);
    setCorrectAnswerMeaning(val);
    setOptionRows(prev => {
      const next = [...prev];
      if (next[correctIndex]) {
        next[correctIndex] = { ...next[correctIndex], englishMeaning: val };
      }
      return next;
    });
  };

  const handleCorrectAnswerHindiChange = (val: string) => {
    setHasUnsavedEdits(true);
    setCorrectAnswerHindi(val);
    setOptionRows(prev => {
      const next = [...prev];
      if (next[correctIndex]) {
        next[correctIndex] = { ...next[correctIndex], hindiMeaning: val };
      }
      return next;
    });
  };

  const handleAutoEnrichDraft = async () => {
    try {
      setIsEnriching(true);
      setValidationError(null);
      setSuccessBanner(null);

      const draftQuestion = {
        tempId: baseQuestion.id,
        category,
        wordOrPhrase: wordOrPhrase.trim() || baseQuestion.wordOrPhrase,
        question: originalQuestionText.trim() || wordOrPhrase.trim(),
        instruction: instruction.trim(),
        options: optionRows.map(r => r.option.trim()),
        correctIndex,
        exam: examName,
        year: Number(examYear) || 2024,
        meaning: '',
        hindiMeaning: '',
      };

      const enriched = await enrichSingleQuestion(draftQuestion as any, true);

      // Populate draft form only — NEVER auto-save without admin review
      const nextMeaning = enriched.meaning && !isPlaceholderDefinitionText(enriched.meaning) ? enriched.meaning.trim() : '';
      const nextHindi = enriched.hindiMeaning && !isPlaceholderDefinitionText(enriched.hindiMeaning) ? enriched.hindiMeaning.trim() : '';
      const nextCorrectEn = (enriched as any).correctAnswerMeaning && !isPlaceholderDefinitionText((enriched as any).correctAnswerMeaning)
        ? String((enriched as any).correctAnswerMeaning).trim()
        : '';
      const nextCorrectHi = (enriched as any).correctAnswerHindi && !isPlaceholderDefinitionText((enriched as any).correctAnswerHindi)
        ? String((enriched as any).correctAnswerHindi).trim()
        : '';

      if (nextMeaning) setMeaning(nextMeaning);
      if (nextHindi) setHindiMeaning(nextHindi);
      if (nextCorrectEn) setCorrectAnswerMeaning(nextCorrectEn);
      if (nextCorrectHi) setCorrectAnswerHindi(nextCorrectHi);
      if (enriched.explanation) setExplanation(enriched.explanation.trim());
      if (enriched.mnemonic && !isPlaceholderDefinitionText(enriched.mnemonic)) setMnemonic(enriched.mnemonic.trim());
      if (enriched.exampleSentence && !isPlaceholderDefinitionText(enriched.exampleSentence)) setExampleSentence(enriched.exampleSentence.trim());
      if (enriched.rootWordInfo && !isPlaceholderDefinitionText(enriched.rootWordInfo)) setRootWordInfo(enriched.rootWordInfo.trim());

      if (Array.isArray(enriched.optionDetails) && enriched.optionDetails.length === 4) {
        setOptionRows(prev =>
          prev.map((row, idx) => {
            const norm = row.option.trim().toLowerCase();
            const match =
              enriched.optionDetails?.find(od => od && String(od.option || '').trim().toLowerCase() === norm) ||
              enriched.optionDetails?.[idx];
            if (!match) return row;
            const eng = match.englishMeaning && !isPlaceholderDefinitionText(match.englishMeaning) ? match.englishMeaning.trim() : row.englishMeaning;
            const hin = match.hindiMeaning && !isPlaceholderDefinitionText(match.hindiMeaning) ? match.hindiMeaning.trim() : row.hindiMeaning;
            return {
              ...row,
              englishMeaning: eng,
              hindiMeaning: hin,
              explanation: match.explanation?.trim() || row.explanation,
              mnemonicHook: match.mnemonicHook?.trim() || row.mnemonicHook,
            };
          })
        );
      }

      setHasUnsavedEdits(true);
      setSuccessBanner('AI draft populated into the form. Review all fields carefully, then click "Save Changes to Database".');
    } catch (err: any) {
      setValidationError(`AI draft error: ${err?.message || 'Could not draft enrichment'}`);
    } finally {
      setIsEnriching(false);
    }
  };

  const buildCandidateQuestion = (): Question => {
    const cleanedOptions = optionRows.map(r => r.option.trim());
    const cleanedOptionDetails: QuestionOptionDetail[] = optionRows.map((r, idx) => ({
      option: r.option.trim(),
      englishMeaning: r.englishMeaning.trim(),
      hindiMeaning: r.hindiMeaning.trim(),
      explanation: r.explanation.trim() || (idx === correctIndex ? 'Correct Answer' : ''),
      shortExplanation: r.explanation.trim() || (idx === correctIndex ? 'Correct Answer' : undefined),
      mnemonicHook: r.mnemonicHook.trim() || undefined,
      isCorrect: idx === correctIndex,
    }));

    const parsedYear = Number(examYear) || baseQuestion.year || 2024;
    const parsedRepeat = Math.max(1, Number(repeatCount) || baseQuestion.repeatCount || 1);
    const updatedPrimaryApp = {
      examFamily: examFamily.trim() || 'SSC',
      exam: examName.trim() || 'SSC CGL',
      year: parsedYear,
      tier: examTier.trim(),
      shift: examShift.trim() || null,
      examDate: baseQuestion.examDate || null,
      questionNumber: baseQuestion.questionNumber ?? null,
    };

    const existingApps = Array.isArray(baseQuestion.appearances) && baseQuestion.appearances.length > 0
      ? [updatedPrimaryApp, ...baseQuestion.appearances.slice(1)]
      : [updatedPrimaryApp];

    return {
      ...baseQuestion,
      category,
      wordOrPhrase: wordOrPhrase.trim(),
      question: originalQuestionText.trim() || undefined,
      instruction: instruction.trim(),
      options: cleanedOptions,
      correctIndex,
      meaning: meaning.trim(),
      hindiMeaning: hindiMeaning.trim(),
      correctAnswerMeaning: correctAnswerMeaning.trim() || cleanedOptionDetails[correctIndex]?.englishMeaning || '',
      correctAnswerHindi: correctAnswerHindi.trim() || cleanedOptionDetails[correctIndex]?.hindiMeaning || '',
      explanation: explanation.trim(),
      mnemonic: mnemonic.trim(),
      exampleSentence: exampleSentence.trim(),
      rootWordInfo: rootWordInfo.trim(),
      optionDetails: cleanedOptionDetails,
      examFamily: updatedPrimaryApp.examFamily,
      exam: updatedPrimaryApp.exam,
      year: parsedYear,
      tier: updatedPrimaryApp.tier,
      shift: updatedPrimaryApp.shift,
      appearances: existingApps,
      repeatCount: parsedRepeat,
    };
  };

  const handleSaveToDatabase = async (e: React.FormEvent) => {
    e.preventDefault();
    setValidationError(null);
    setSuccessBanner(null);

    if (!wordOrPhrase.trim()) {
      setValidationError('Target Word / Phrase cannot be empty.');
      return;
    }

    const cleanedOptions = optionRows.map(r => r.option.trim());
    if (cleanedOptions.some(opt => !opt)) {
      setValidationError('All 4 options must be non-empty.');
      return;
    }

    // Check target equals option on synonyms/antonyms/idioms
    const normTarget = normalizeText(wordOrPhrase);
    if (category === 'synonyms' || category === 'antonyms' || category === 'idioms') {
      const matchIdx = cleanedOptions.findIndex(opt => normalizeText(opt) === normTarget);
      if (matchIdx !== -1) {
        setValidationError(
          `Target word "${wordOrPhrase}" cannot appear as Option ${String.fromCharCode(65 + matchIdx)} in ${category.toUpperCase()}.`
        );
        return;
      }
    }

    // Check duplicate options
    if (new Set(cleanedOptions.map(normalizeText)).size !== 4) {
      setValidationError('All 4 options must be distinct. Duplicate options detected.');
      return;
    }

    // Hard guard against accidentally saving identical antonym meanings
    if (
      category === 'antonyms' &&
      meaning.trim() &&
      correctAnswerMeaning.trim() &&
      meaning.trim().toLowerCase() === correctAnswerMeaning.trim().toLowerCase()
    ) {
      setValidationError(
        'Antonym guard: Target Word English Meaning and Correct Answer English Meaning cannot be identical. Please separate them before saving.'
      );
      return;
    }

    const candidate = buildCandidateQuestion();

    setIsBusy(true);
    try {
      const res = await saveAdminQuestionEdit({
        question: candidate,
        previousQuestion: baseQuestion,
        action: markVerified && !baseQuestion.manuallyVerified ? 'verify' : 'edit',
        expectedUpdatedAt: baseQuestion.updatedAt,
        expectedEditVersion: baseQuestion.editVersion,
        markManuallyVerified: markVerified,
        note: `Edited via ${contextLabel}`,
      });

      if (!res.success || !res.savedQuestion) {
        if (res.conflict && res.latestQuestion) {
          setRemoteUpdateNotice(res.latestQuestion);
        }
        setValidationError(res.error || 'Failed to save changes to Firestore. Your draft is still intact.');
        return;
      }

      // Immediately sync live QuestionBankEngine (targeted single-question update, zero full refetch!)
      questionBankEngine.upsertCanonicalQuestion(res.savedQuestion);
      setBaseQuestion(res.savedQuestion);
      setHasUnsavedEdits(false);
      setRemoteUpdateNotice(null);

      if (onSaved) {
        await onSaved(res.savedQuestion);
      } else if (onSave) {
        await onSave(res.savedQuestion, true);
      }

      setSuccessBanner(
        `Saved to Firestore (v${res.savedQuestion.editVersion || 1})${res.savedQuestion.manuallyVerified ? ' • Marked Manually Verified' : ''}. Live across all modes.`
      );
    } catch (err: any) {
      setValidationError(err?.message || 'Unexpected error saving question.');
    } finally {
      setIsBusy(false);
    }
  };

  const handleHideOrRestore = async () => {
    setValidationError(null);
    setSuccessBanner(null);
    setIsBusy(true);
    try {
      if (baseQuestion.isHidden) {
        const res = await restoreAdminQuestion(baseQuestion, baseQuestion.updatedAt);
        if (!res.success || !res.savedQuestion) {
          setValidationError(res.error || 'Could not restore question.');
          return;
        }
        questionBankEngine.restoreQuestionById(res.savedQuestion.id, res.savedQuestion);
        setBaseQuestion(res.savedQuestion);
        if (onRestored) await onRestored(res.savedQuestion);
        if (onSaved) await onSaved(res.savedQuestion);
        setSuccessBanner('Question restored to active student sessions.');
      } else {
        const res = await hideAdminQuestion(baseQuestion, hideReason, baseQuestion.updatedAt);
        if (!res.success || !res.savedQuestion) {
          setValidationError(res.error || 'Could not hide question.');
          return;
        }
        questionBankEngine.hideQuestionById(res.savedQuestion.id, res.savedQuestion);
        setBaseQuestion(res.savedQuestion);
        setShowHideConfirm(false);
        if (onHidden) await onHidden(res.savedQuestion);
        setSuccessBanner('Question hidden from student sessions. It can be restored anytime from Admin Studio.');
      }
    } finally {
      setIsBusy(false);
    }
  };

  const handlePermanentDelete = async () => {
    setValidationError(null);
    setSuccessBanner(null);
    setIsBusy(true);
    try {
      const res = await permanentlyDeleteAdminQuestion(baseQuestion, linkedReportIds);
      if (!res.success) {
        setValidationError(res.error || 'Permanent delete failed.');
        return;
      }
      if (res.action === 'hidden') {
        questionBankEngine.hideQuestionById(baseQuestion.id, res.savedQuestion);
      } else {
        questionBankEngine.deleteQuestionById(baseQuestion.id);
      }
      setShowDeleteConfirm(false);
      if (onDeleted) await onDeleted(baseQuestion.id);
      onClose();
    } finally {
      setIsBusy(false);
    }
  };

  const handleRollback = async (entry: QuestionEditHistoryEntry) => {
    setValidationError(null);
    setSuccessBanner(null);
    setIsBusy(true);
    try {
      const res = await rollbackAdminQuestionEdit(baseQuestion, entry);
      if (!res.success || !res.savedQuestion) {
        setValidationError(res.error || 'Rollback failed.');
        return;
      }
      questionBankEngine.upsertCanonicalQuestion(res.savedQuestion);
      hydrateFromQuestion(res.savedQuestion);
      setConfirmRollbackId(null);
      if (onSaved) await onSaved(res.savedQuestion);
      setSuccessBanner(`Rolled back to version before ${new Date(entry.editedAt).toLocaleString()} and saved to Firestore.`);
      setActiveTab('edit');
    } finally {
      setIsBusy(false);
    }
  };

  const handleCopyId = () => {
    try {
      navigator.clipboard?.writeText(baseQuestion.id);
      setCopiedId(true);
      setTimeout(() => setCopiedId(false), 1500);
    } catch {}
  };

  return (
    <div
      className="fixed inset-0 z-[90] bg-slate-950/90 backdrop-blur-sm flex items-center justify-center p-2 sm:p-4 animate-fadeIn"
      onClick={(e) => {
        if (e.target === e.currentTarget && !isSavingNow) onClose();
      }}
    >
      <div className="w-full max-w-3xl bg-slate-900 border border-slate-700/90 rounded-2xl shadow-2xl flex flex-col max-h-[94vh] overflow-hidden">
        {/* Top Sticky Header */}
        <div className="flex items-start justify-between gap-3 px-4 sm:px-6 py-3.5 border-b border-slate-800 bg-slate-900/95 shrink-0">
          <div className="min-w-0">
            <div className="flex items-center gap-1.5 flex-wrap">
              <span className="text-[10px] uppercase tracking-wider font-bold text-emerald-300 bg-emerald-950/70 px-2 py-0.5 rounded border border-emerald-700/60">
                {contextLabel}
              </span>
              <span className="text-[10px] uppercase tracking-wider font-semibold text-sky-300 bg-sky-950/60 px-2 py-0.5 rounded border border-sky-800/60">
                {isBundledId ? 'Bundled Override' : 'Firestore PYQ'}
              </span>
              {baseQuestion.manuallyVerified && (
                <span className="text-[10px] uppercase tracking-wider font-bold text-amber-300 bg-amber-950/60 px-2 py-0.5 rounded border border-amber-700/60 flex items-center gap-1">
                  <ShieldCheck className="w-3 h-3" /> Manually Verified
                </span>
              )}
              {baseQuestion.isHidden && (
                <span className="text-[10px] uppercase tracking-wider font-bold text-rose-300 bg-rose-950/70 px-2 py-0.5 rounded border border-rose-700/60 flex items-center gap-1">
                  <EyeOff className="w-3 h-3" /> Hidden
                </span>
              )}
              {baseQuestion.editVersion ? (
                <span className="text-[10px] font-mono text-slate-400 bg-slate-800 px-1.5 py-0.5 rounded">
                  v{baseQuestion.editVersion}
                </span>
              ) : null}
            </div>
            <h3 className="text-base sm:text-lg font-bold text-slate-100 mt-1 flex items-center gap-2 truncate">
              <BookOpen className="w-4 h-4 sm:w-5 sm:h-5 text-emerald-400 shrink-0" />
              <span className="truncate">{wordOrPhrase || baseQuestion.wordOrPhrase}</span>
            </h3>
            <div className="flex items-center gap-1.5 mt-0.5 text-[11px] text-slate-400">
              <Lock className="w-3 h-3 text-slate-500" />
              <span>ID:</span>
              <code className="text-slate-300 font-mono text-[10px] bg-slate-950 px-1.5 py-0.5 rounded border border-slate-800 truncate max-w-[220px] sm:max-w-[340px]">
                {baseQuestion.id}
              </code>
              <button
                type="button"
                onClick={handleCopyId}
                className="text-slate-400 hover:text-slate-200 p-0.5 rounded"
                title="Copy stable Question ID"
              >
                {copiedId ? <Check className="w-3 h-3 text-emerald-400" /> : <Copy className="w-3 h-3" />}
              </button>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={handleAutoEnrichDraft}
              disabled={isEnriching || isSavingNow}
              className="px-2.5 py-1.5 bg-indigo-600/90 hover:bg-indigo-500 text-white font-semibold text-xs rounded-lg flex items-center gap-1.5 transition disabled:opacity-50"
              title="Draft meanings & option breakdown with AI (review before saving)"
            >
              {isEnriching ? (
                <RefreshCw className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Sparkles className="w-3.5 h-3.5 text-amber-300" />
              )}
              <span className="hidden sm:inline">{isEnriching ? 'Drafting...' : 'AI Draft'}</span>
            </button>
            <button
              type="button"
              onClick={() => !isSavingNow && onClose()}
              disabled={isSavingNow}
              className="text-slate-400 hover:text-slate-200 p-1.5 rounded-lg hover:bg-slate-800 transition-colors disabled:opacity-40"
              aria-label="Close modal"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        {/* Sub-Navigation Tabs */}
        <div className="flex items-center gap-2 px-4 sm:px-6 pt-2.5 border-b border-slate-800 bg-slate-900/70 shrink-0">
          <button
            type="button"
            onClick={() => setActiveTab('edit')}
            className={`px-3 py-2 text-xs font-bold border-b-2 transition-colors ${
              activeTab === 'edit'
                ? 'border-emerald-400 text-emerald-300'
                : 'border-transparent text-slate-400 hover:text-slate-200'
            }`}
          >
            Edit Question & Enrichment
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('history')}
            className={`px-3 py-2 text-xs font-bold border-b-2 transition-colors flex items-center gap-1.5 ${
              activeTab === 'history'
                ? 'border-sky-400 text-sky-300'
                : 'border-transparent text-slate-400 hover:text-slate-200'
            }`}
          >
            <History className="w-3.5 h-3.5" />
            Edit History & Rollback
          </button>
        </div>

        {/* Scrollable Body */}
        <div className="flex-1 overflow-y-auto px-4 sm:px-6 py-4 space-y-4">
          {/* Remote Update / Optimistic Concurrency Notice */}
          {remoteUpdateNotice && (
            <div className="p-3 bg-amber-950/60 border border-amber-700/80 rounded-xl text-amber-200 text-xs flex items-center justify-between gap-3">
              <div className="flex items-center gap-2">
                <AlertTriangle className="w-4 h-4 text-amber-400 shrink-0" />
                <span>
                  A newer version (v{remoteUpdateNotice.editVersion || '?'}) exists in Firestore. Reload before saving to avoid overwriting concurrent edits.
                </span>
              </div>
              <button
                type="button"
                onClick={() => hydrateFromQuestion(remoteUpdateNotice)}
                className="px-2.5 py-1 bg-amber-600 hover:bg-amber-500 text-white font-bold rounded-lg shrink-0"
              >
                Reload Latest
              </button>
            </div>
          )}

          {successBanner && (
            <div className="p-3 bg-emerald-950/60 border border-emerald-700/80 rounded-xl text-emerald-200 text-xs flex items-center gap-2">
              <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
              <span>{successBanner}</span>
            </div>
          )}

          {validationError && (
            <div className="p-3 bg-rose-950/70 border border-rose-700/80 rounded-xl text-rose-200 text-xs flex items-center gap-2">
              <AlertTriangle className="w-4 h-4 text-rose-400 shrink-0" />
              <span>{validationError}</span>
            </div>
          )}

          {liveWarnings.length > 0 && activeTab === 'edit' && (
            <div className="p-3 bg-amber-950/40 border border-amber-800/60 rounded-xl text-amber-200 text-xs space-y-1">
              {liveWarnings.map((w, i) => (
                <div key={i} className="flex items-start gap-2">
                  <AlertTriangle className="w-3.5 h-3.5 text-amber-400 shrink-0 mt-0.5" />
                  <span>{w}</span>
                </div>
              ))}
            </div>
          )}

          {activeTab === 'edit' ? (
            <form id="canonical-admin-question-form" onSubmit={handleSaveToDatabase} className="space-y-5 text-sm">
              {/* ================= SECTION A: QUESTION & METADATA ================= */}
              <section className="p-3.5 sm:p-4 rounded-xl bg-slate-950/60 border border-slate-800 space-y-3">
                <div className="flex items-center justify-between">
                  <h4 className="text-xs font-extrabold uppercase tracking-wider text-sky-400">
                    Section A — Question & Exam Metadata
                  </h4>
                  <span className="text-[10px] text-slate-500">Stable ID preserved</span>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <div>
                    <label className="block text-[11px] font-semibold text-slate-300 mb-1">Category</label>
                    <select
                      value={category}
                      onChange={e => {
                        setHasUnsavedEdits(true);
                        setCategory(e.target.value as QuestionCategory);
                      }}
                      className="w-full bg-slate-900 border border-slate-700 rounded-lg px-2.5 py-2 text-xs text-slate-100 outline-none focus:ring-1 focus:ring-emerald-500"
                    >
                      <option value="synonyms">Synonyms</option>
                      <option value="antonyms">Antonyms</option>
                      <option value="ows">One Word Substitution (OWS)</option>
                      <option value="idioms">Idioms & Phrases</option>
                    </select>
                  </div>
                  <div className="sm:col-span-2">
                    <label className="block text-[11px] font-semibold text-slate-300 mb-1">
                      Target Word / Phrase <span className="text-rose-400">*</span>
                    </label>
                    <input
                      type="text"
                      value={wordOrPhrase}
                      onChange={e => {
                        setHasUnsavedEdits(true);
                        setWordOrPhrase(e.target.value);
                      }}
                      className="w-full bg-slate-900 border border-slate-700 rounded-lg px-3 py-2 text-slate-100 font-bold text-xs sm:text-sm outline-none focus:ring-1 focus:ring-emerald-500"
                      required
                    />
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-[11px] font-semibold text-slate-300 mb-1">
                      Instruction / Prompt Line
                    </label>
                    <input
                      type="text"
                      value={instruction}
                      onChange={e => {
                        setHasUnsavedEdits(true);
                        setInstruction(e.target.value);
                      }}
                      className="w-full bg-slate-900 border border-slate-700 rounded-lg px-2.5 py-1.5 text-xs text-slate-200 outline-none focus:ring-1 focus:ring-emerald-500"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-semibold text-slate-300 mb-1">
                      Original Question Text (Optional sentence)
                    </label>
                    <input
                      type="text"
                      value={originalQuestionText}
                      onChange={e => {
                        setHasUnsavedEdits(true);
                        setOriginalQuestionText(e.target.value);
                      }}
                      placeholder="Optional full PYQ question sentence"
                      className="w-full bg-slate-900 border border-slate-700 rounded-lg px-2.5 py-1.5 text-xs text-slate-200 outline-none focus:ring-1 focus:ring-emerald-500"
                    />
                  </div>
                </div>

                {/* 4 Options & Correct Answer Radio */}
                <div>
                  <label className="block text-[11px] font-semibold text-slate-300 mb-1.5">
                    4 Options (Select radio for official Correct Answer) <span className="text-rose-400">*</span>
                  </label>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                    {optionRows.map((row, idx) => {
                      const label = String.fromCharCode(65 + idx);
                      const isSelected = correctIndex === idx;
                      return (
                        <div
                          key={idx}
                          className={`flex items-center gap-2 p-2 rounded-xl border transition-all ${
                            isSelected
                              ? 'bg-emerald-950/45 border-emerald-600/80'
                              : 'bg-slate-900/70 border-slate-800'
                          }`}
                        >
                          <label className="flex items-center gap-1.5 cursor-pointer shrink-0">
                            <input
                              type="radio"
                              name="correctIndex"
                              checked={isSelected}
                              onChange={() => handleCorrectIndexChange(idx)}
                              className="w-3.5 h-3.5 accent-emerald-500"
                            />
                            <span
                              className={`w-5 h-5 rounded font-bold text-[11px] flex items-center justify-center ${
                                isSelected ? 'bg-emerald-600 text-white' : 'bg-slate-800 text-slate-300'
                              }`}
                            >
                              {label}
                            </span>
                          </label>
                          <input
                            type="text"
                            value={row.option}
                            onChange={e => updateOptionField(idx, 'option', e.target.value)}
                            placeholder={`Option ${label}`}
                            className="w-full bg-slate-950 border border-slate-700/80 rounded-lg px-2.5 py-1.5 text-xs text-slate-100 outline-none focus:ring-1 focus:ring-emerald-500"
                            required
                          />
                        </div>
                      );
                    })}
                  </div>
                </div>

                {/* Exam Metadata Grid */}
                <div className="grid grid-cols-2 sm:grid-cols-7 gap-2 pt-1">
                  <div>
                    <label className="block text-[10px] font-semibold text-slate-400 mb-0.5">Family</label>
                    <input
                      type="text"
                      value={examFamily}
                      onChange={e => {
                        setHasUnsavedEdits(true);
                        setExamFamily(e.target.value);
                      }}
                      className="w-full bg-slate-900 border border-slate-700 rounded px-2 py-1 text-xs text-slate-200 outline-none"
                    />
                  </div>
                  <div className="col-span-2">
                    <label className="block text-[10px] font-semibold text-slate-400 mb-0.5">Exam Name</label>
                    <input
                      type="text"
                      value={examName}
                      onChange={e => {
                        setHasUnsavedEdits(true);
                        setExamName(e.target.value);
                      }}
                      className="w-full bg-slate-900 border border-slate-700 rounded px-2 py-1 text-xs text-slate-200 outline-none"
                    />
                  </div>
                  <div>
                    <label className="block text-[10px] font-semibold text-slate-400 mb-0.5">Year</label>
                    <input
                      type="number"
                      value={examYear}
                      onChange={e => {
                        setHasUnsavedEdits(true);
                        setExamYear(e.target.value);
                      }}
                      className="w-full bg-slate-900 border border-slate-700 rounded px-2 py-1 text-xs text-slate-200 outline-none"
                    />
                  </div>
                  <div>
                    <label className="block text-[10px] font-semibold text-slate-400 mb-0.5">Tier</label>
                    <input
                      type="text"
                      value={examTier}
                      onChange={e => {
                        setHasUnsavedEdits(true);
                        setExamTier(e.target.value);
                      }}
                      placeholder="Tier-I"
                      className="w-full bg-slate-900 border border-slate-700 rounded px-2 py-1 text-xs text-slate-200 outline-none"
                    />
                  </div>
                  <div>
                    <label className="block text-[10px] font-semibold text-slate-400 mb-0.5">Shift</label>
                    <input
                      type="text"
                      value={examShift}
                      onChange={e => {
                        setHasUnsavedEdits(true);
                        setExamShift(e.target.value);
                      }}
                      placeholder="Shift-1"
                      className="w-full bg-slate-900 border border-slate-700 rounded px-2 py-1 text-xs text-slate-200 outline-none"
                    />
                  </div>
                  <div>
                    <label className="block text-[10px] font-semibold text-slate-400 mb-0.5">Repeats</label>
                    <input
                      type="number"
                      min={1}
                      value={repeatCount}
                      onChange={e => {
                        setHasUnsavedEdits(true);
                        setRepeatCount(e.target.value);
                      }}
                      className="w-full bg-slate-900 border border-slate-700 rounded px-2 py-1 text-xs text-slate-200 outline-none"
                    />
                  </div>
                </div>
              </section>

              {/* ================= SECTION B: SEPARATED TARGET & ANSWER ENRICHMENT ================= */}
              <section className="p-3.5 sm:p-4 rounded-xl bg-slate-950/60 border border-slate-800 space-y-3">
                <h4 className="text-xs font-extrabold uppercase tracking-wider text-emerald-400">
                  Section B — Target Word & Correct Answer Enrichment (Strictly Separated)
                </h4>

                {/* Target Word Meaning Box */}
                <div className="p-3 rounded-xl bg-sky-950/25 border border-sky-800/50 space-y-2">
                  <div className="text-[11px] font-bold text-sky-300 uppercase tracking-wide">
                    Target Word: <span className="text-white">{wordOrPhrase || '—'}</span>
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                    <div>
                      <label className="block text-[11px] font-semibold text-slate-300 mb-1">
                        Target Word English Meaning
                      </label>
                      <textarea
                        value={meaning}
                        onChange={e => {
                          setHasUnsavedEdits(true);
                          setMeaning(e.target.value);
                        }}
                        rows={2}
                        placeholder="Definition of the target word ONLY"
                        className="w-full bg-slate-900 border border-slate-700 rounded-lg p-2 text-xs text-slate-100 outline-none focus:ring-1 focus:ring-sky-500"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] font-semibold text-slate-300 mb-1">
                        Target Word Hindi Meaning
                      </label>
                      <textarea
                        value={hindiMeaning}
                        onChange={e => {
                          setHasUnsavedEdits(true);
                          setHindiMeaning(e.target.value);
                        }}
                        rows={2}
                        placeholder="लक्ष्य शब्द का हिन्दी अर्थ"
                        className="w-full bg-slate-900 border border-slate-700 rounded-lg p-2 text-xs text-amber-200 outline-none focus:ring-1 focus:ring-sky-500"
                      />
                    </div>
                  </div>
                </div>

                {/* Correct Answer Meaning Box */}
                <div className="p-3 rounded-xl bg-emerald-950/25 border border-emerald-800/50 space-y-2">
                  <div className="text-[11px] font-bold text-emerald-300 uppercase tracking-wide">
                    Correct Answer ({String.fromCharCode(65 + correctIndex)}):{' '}
                    <span className="text-white">{correctOptionText || '—'}</span>
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                    <div>
                      <label className="block text-[11px] font-semibold text-slate-300 mb-1">
                        Correct Answer English Meaning
                      </label>
                      <textarea
                        value={correctAnswerMeaning}
                        onChange={e => handleCorrectAnswerMeaningChange(e.target.value)}
                        rows={2}
                        placeholder="Definition of the correct option ONLY"
                        className="w-full bg-slate-900 border border-slate-700 rounded-lg p-2 text-xs text-slate-100 outline-none focus:ring-1 focus:ring-emerald-500"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] font-semibold text-slate-300 mb-1">
                        Correct Answer Hindi Meaning
                      </label>
                      <textarea
                        value={correctAnswerHindi}
                        onChange={e => handleCorrectAnswerHindiChange(e.target.value)}
                        rows={2}
                        placeholder="सही उत्तर का हिन्दी अर्थ"
                        className="w-full bg-slate-900 border border-slate-700 rounded-lg p-2 text-xs text-amber-200 outline-none focus:ring-1 focus:ring-emerald-500"
                      />
                    </div>
                  </div>
                </div>

                {/* Rationale, Mnemonic, Example, Etymology */}
                <div>
                  <label className="block text-[11px] font-semibold text-slate-300 mb-1">
                    Answer Rationale / Solution Explanation
                  </label>
                  <textarea
                    value={explanation}
                    onChange={e => {
                      setHasUnsavedEdits(true);
                      setExplanation(e.target.value);
                    }}
                    rows={2}
                    placeholder="Why the correct option answers the question"
                    className="w-full bg-slate-900 border border-slate-700 rounded-lg p-2 text-xs text-slate-200 outline-none focus:ring-1 focus:ring-emerald-500"
                  />
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  <div>
                    <label className="block text-[11px] font-semibold text-slate-300 mb-1">
                      Mnemonic / Memory Hook (Target Word)
                    </label>
                    <input
                      type="text"
                      value={mnemonic}
                      onChange={e => {
                        setHasUnsavedEdits(true);
                        setMnemonic(e.target.value);
                      }}
                      placeholder="Memorable Hinglish or visual hook"
                      className="w-full bg-slate-900 border border-slate-700 rounded-lg px-2.5 py-2 text-xs text-slate-200 outline-none focus:ring-1 focus:ring-emerald-500"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-semibold text-slate-300 mb-1">
                      Example Sentence (Target Word)
                    </label>
                    <input
                      type="text"
                      value={exampleSentence}
                      onChange={e => {
                        setHasUnsavedEdits(true);
                        setExampleSentence(e.target.value);
                      }}
                      placeholder="Natural sentence using the target word"
                      className="w-full bg-slate-900 border border-slate-700 rounded-lg px-2.5 py-2 text-xs text-slate-200 outline-none focus:ring-1 focus:ring-emerald-500"
                    />
                  </div>
                </div>

                <div>
                  <label className="block text-[11px] font-semibold text-slate-300 mb-1">
                    Etymology / Root Word Info (Optional)
                  </label>
                  <input
                    type="text"
                    value={rootWordInfo}
                    onChange={e => {
                      setHasUnsavedEdits(true);
                      setRootWordInfo(e.target.value);
                    }}
                    placeholder="e.g. Greek panegyrikos (pan 'all' + agyris 'assembly')"
                    className="w-full bg-slate-900 border border-slate-700 rounded-lg px-2.5 py-2 text-xs text-slate-200 outline-none focus:ring-1 focus:ring-emerald-500"
                  />
                </div>
              </section>

              {/* ================= SECTION C: ALL 4 OPTION MEANINGS ================= */}
              <section className="p-3.5 sm:p-4 rounded-xl bg-slate-950/60 border border-slate-800 space-y-2.5">
                <div className="flex items-center justify-between">
                  <h4 className="text-xs font-extrabold uppercase tracking-wider text-amber-400">
                    Section C — All 4 Option Meanings (Option-Keyed)
                  </h4>
                  <span className="text-[10px] text-slate-500">Synced with Section A options</span>
                </div>

                <div className="space-y-2.5">
                  {optionRows.map((row, idx) => {
                    const label = String.fromCharCode(65 + idx);
                    const isCorr = idx === correctIndex;
                    return (
                      <div
                        key={idx}
                        className={`p-3 rounded-xl border space-y-2 ${
                          isCorr
                            ? 'bg-emerald-950/25 border-emerald-700/60'
                            : 'bg-slate-900/60 border-slate-800'
                        }`}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <div className="flex items-center gap-2">
                            <span
                              className={`w-5 h-5 rounded font-bold text-[11px] flex items-center justify-center ${
                                isCorr ? 'bg-emerald-600 text-white' : 'bg-slate-800 text-slate-300'
                              }`}
                            >
                              {label}
                            </span>
                            <span className="text-xs font-bold text-slate-100">
                              {row.option || `Option ${label}`}
                            </span>
                            {isCorr && (
                              <span className="text-[10px] font-bold px-1.5 py-0.5 rounded bg-emerald-500/20 text-emerald-300 border border-emerald-600/40">
                                CORRECT
                              </span>
                            )}
                          </div>
                        </div>

                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                          <input
                            type="text"
                            value={row.englishMeaning}
                            onChange={e => updateOptionField(idx, 'englishMeaning', e.target.value)}
                            placeholder={`English meaning of "${row.option || label}"`}
                            className="w-full bg-slate-950 border border-slate-700/80 rounded-lg px-2.5 py-1.5 text-xs text-slate-200 outline-none focus:ring-1 focus:ring-amber-500"
                          />
                          <input
                            type="text"
                            value={row.hindiMeaning}
                            onChange={e => updateOptionField(idx, 'hindiMeaning', e.target.value)}
                            placeholder={`Hindi meaning of "${row.option || label}"`}
                            className="w-full bg-slate-950 border border-slate-700/80 rounded-lg px-2.5 py-1.5 text-xs text-amber-200 outline-none focus:ring-1 focus:ring-amber-500"
                          />
                        </div>

                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                          <input
                            type="text"
                            value={row.explanation}
                            onChange={e => updateOptionField(idx, 'explanation', e.target.value)}
                            placeholder="Optional contextual explanation"
                            className="w-full bg-slate-950 border border-slate-800 rounded-lg px-2.5 py-1 text-[11px] text-slate-300 outline-none"
                          />
                          <input
                            type="text"
                            value={row.mnemonicHook}
                            onChange={e => updateOptionField(idx, 'mnemonicHook', e.target.value)}
                            placeholder="Optional mnemonic hook"
                            className="w-full bg-slate-950 border border-slate-800 rounded-lg px-2.5 py-1 text-[11px] text-slate-300 outline-none"
                          />
                        </div>
                      </div>
                    );
                  })}
                </div>
              </section>

              {/* Inline Hide Confirmation Drawer */}
              {showHideConfirm && (
                <div className="p-3.5 rounded-xl bg-amber-950/50 border border-amber-700/70 space-y-2.5">
                  <div className="text-xs font-bold text-amber-200 flex items-center gap-2">
                    <EyeOff className="w-4 h-4 text-amber-400" />
                    Hide / Disable this question from live student sessions?
                  </div>
                  <p className="text-[11px] text-amber-200/80">
                    Recommended over deleting: preserves student history and lets you restore anytime from Admin Studio.
                  </p>
                  <input
                    type="text"
                    value={hideReason}
                    onChange={e => setHideReason(e.target.value)}
                    placeholder="Optional reason (e.g. Ambiguous options / Duplicate PYQ)"
                    className="w-full bg-slate-950 border border-amber-800/70 rounded-lg px-2.5 py-1.5 text-xs text-slate-100 outline-none"
                  />
                  <div className="flex items-center gap-2 justify-end">
                    <button
                      type="button"
                      onClick={() => setShowHideConfirm(false)}
                      className="px-3 py-1.5 text-xs text-slate-300 hover:bg-slate-800 rounded-lg"
                    >
                      Cancel
                    </button>
                    <button
                      type="button"
                      disabled={isSavingNow}
                      onClick={handleHideOrRestore}
                      className="px-3.5 py-1.5 text-xs font-bold bg-amber-600 hover:bg-amber-500 text-white rounded-lg disabled:opacity-50"
                    >
                      Confirm Hide Question
                    </button>
                  </div>
                </div>
              )}

              {/* Inline Permanent Delete Confirmation Drawer */}
              {showDeleteConfirm && (
                <div className="p-3.5 rounded-xl bg-rose-950/60 border border-rose-700/80 space-y-2.5">
                  <div className="text-xs font-bold text-rose-200 flex items-center gap-2">
                    <Trash2 className="w-4 h-4 text-rose-400" />
                    Permanently delete this question?
                  </div>
                  <p className="text-[11px] text-rose-200/85">
                    We recommend using <strong>Hide Question</strong> instead so it remains recoverable. Deleting removes{' '}
                    <code className="font-mono">{baseQuestion.id}</code> from Firestore (an audit snapshot is saved in edit history).
                  </p>
                  <div className="flex items-center gap-2 justify-end">
                    <button
                      type="button"
                      onClick={() => setShowDeleteConfirm(false)}
                      className="px-3 py-1.5 text-xs text-slate-300 hover:bg-slate-800 rounded-lg"
                    >
                      Cancel
                    </button>
                    <button
                      type="button"
                      disabled={isSavingNow}
                      onClick={handlePermanentDelete}
                      className="px-3.5 py-1.5 text-xs font-bold bg-rose-600 hover:bg-rose-500 text-white rounded-lg disabled:opacity-50"
                    >
                      Permanently Delete
                    </button>
                  </div>
                </div>
              )}
            </form>
          ) : (
            /* ================= EDIT HISTORY & ROLLBACK TAB ================= */
            <div className="space-y-3">
              <div className="flex items-center justify-between">
                <p className="text-xs text-slate-400">
                  Immutable audit log stored in <code className="font-mono text-slate-300">question_edit_history</code>.
                </p>
                <button
                  type="button"
                  onClick={loadHistory}
                  disabled={historyLoading}
                  className="px-2.5 py-1 text-xs font-semibold text-sky-300 bg-sky-950/50 border border-sky-800/60 rounded-lg hover:bg-sky-900/50 flex items-center gap-1"
                >
                  <RefreshCw className={`w-3 h-3 ${historyLoading ? 'animate-spin' : ''}`} />
                  Refresh
                </button>
              </div>

              {historyLoading ? (
                <div className="py-8 text-center text-xs text-slate-400">Loading edit history...</div>
              ) : historyEntries.length === 0 ? (
                <div className="py-8 text-center text-xs text-slate-500 border border-dashed border-slate-800 rounded-xl">
                  No recorded admin edits yet for this question.
                </div>
              ) : (
                <div className="space-y-2.5">
                  {historyEntries.map(entry => (
                    <div
                      key={entry.id}
                      className="p-3 rounded-xl bg-slate-950/70 border border-slate-800 space-y-2"
                    >
                      <div className="flex items-center justify-between gap-2 flex-wrap">
                        <div className="flex items-center gap-2">
                          <span className="text-[10px] font-bold uppercase px-2 py-0.5 rounded bg-sky-500/15 text-sky-300 border border-sky-700/40">
                            {entry.action}
                          </span>
                          <span className="text-[11px] font-semibold text-slate-200">
                            {entry.editedByEmail}
                          </span>
                          <span className="text-[10px] font-mono text-slate-500">
                            v{entry.previousVersion ?? 0} → v{entry.newVersion ?? 1}
                          </span>
                        </div>
                        <span className="text-[10px] text-slate-400">
                          {new Date(entry.editedAt).toLocaleString()}
                        </span>
                      </div>

                      {entry.note && (
                        <div className="text-[11px] text-slate-400 italic">{entry.note}</div>
                      )}

                      {Array.isArray(entry.changedFields) && entry.changedFields.length > 0 && (
                        <div className="flex items-center gap-1 flex-wrap">
                          {entry.changedFields.map(f => (
                            <span
                              key={f}
                              className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-slate-800 text-slate-300"
                            >
                              {f}
                            </span>
                          ))}
                        </div>
                      )}

                      {entry.action !== 'delete' && (
                        <div className="pt-1 flex items-center justify-end gap-2">
                          {confirmRollbackId === entry.id ? (
                            <>
                              <button
                                type="button"
                                onClick={() => setConfirmRollbackId(null)}
                                className="px-2.5 py-1 text-[11px] text-slate-400 hover:text-slate-200"
                              >
                                Cancel
                              </button>
                              <button
                                type="button"
                                disabled={isSavingNow}
                                onClick={() => handleRollback(entry)}
                                className="px-3 py-1 text-[11px] font-bold bg-amber-600 hover:bg-amber-500 text-white rounded-lg flex items-center gap-1"
                              >
                                <RotateCcw className="w-3 h-3" /> Confirm Rollback
                              </button>
                            </>
                          ) : (
                            <button
                              type="button"
                              onClick={() => setConfirmRollbackId(entry.id)}
                              className="px-2.5 py-1 text-[11px] font-semibold text-amber-300 bg-amber-950/40 hover:bg-amber-900/50 border border-amber-800/50 rounded-lg flex items-center gap-1"
                            >
                              <RotateCcw className="w-3 h-3" /> Rollback to Before This Edit
                            </button>
                          )}
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>

        {/* Sticky Footer Actions */}
        <div className="px-4 sm:px-6 py-3 border-t border-slate-800 bg-slate-900/95 shrink-0 space-y-2.5">
          {activeTab === 'edit' && (
            <div className="flex flex-wrap items-center justify-between gap-2">
              {/* Explicit Manual Verification Checkbox */}
              <label className="flex items-center gap-2 cursor-pointer text-xs text-slate-200 select-none">
                <input
                  type="checkbox"
                  checked={markVerified}
                  onChange={e => {
                    setHasUnsavedEdits(true);
                    setMarkVerified(e.target.checked);
                  }}
                  className="w-4 h-4 accent-amber-500 rounded"
                />
                <ShieldCheck className="w-4 h-4 text-amber-400" />
                <span className="font-semibold">Mark as Manually Verified</span>
                <span className="text-[10px] text-slate-400 hidden sm:inline">
                  (Protects from automated overwrites)
                </span>
              </label>

              {/* Safe Lifecycle Actions: Hide / Restore / Delete */}
              <div className="flex items-center gap-1.5">
                {baseQuestion.isHidden ? (
                  <button
                    type="button"
                    disabled={isSavingNow}
                    onClick={handleHideOrRestore}
                    className="px-2.5 py-1.5 rounded-lg text-xs font-semibold text-emerald-300 bg-emerald-950/50 hover:bg-emerald-900/50 border border-emerald-800/60 flex items-center gap-1 disabled:opacity-50"
                  >
                    <Eye className="w-3.5 h-3.5" /> Restore
                  </button>
                ) : (
                  <button
                    type="button"
                    disabled={isSavingNow}
                    onClick={() => {
                      setShowDeleteConfirm(false);
                      setShowHideConfirm(v => !v);
                    }}
                    className="px-2.5 py-1.5 rounded-lg text-xs font-semibold text-amber-300 bg-amber-950/40 hover:bg-amber-900/50 border border-amber-800/60 flex items-center gap-1 disabled:opacity-50"
                  >
                    <EyeOff className="w-3.5 h-3.5" /> Hide
                  </button>
                )}

                <button
                  type="button"
                  disabled={isSavingNow}
                  onClick={() => {
                    setShowHideConfirm(false);
                    setShowDeleteConfirm(v => !v);
                  }}
                  className="px-2.5 py-1.5 rounded-lg text-xs font-semibold text-rose-300 bg-rose-950/40 hover:bg-rose-900/50 border border-rose-800/60 flex items-center gap-1 disabled:opacity-50"
                >
                  <Trash2 className="w-3.5 h-3.5" /> Delete
                </button>
              </div>
            </div>
          )}

          <div className="flex items-center justify-between gap-2">
            <button
              type="button"
              disabled={isSavingNow}
              onClick={onClose}
              className="px-4 py-2 rounded-xl text-xs font-semibold text-slate-300 hover:bg-slate-800 transition-colors disabled:opacity-40"
            >
              {successBanner ? 'Done' : 'Cancel'}
            </button>

            {activeTab === 'edit' && (
              <button
                type="submit"
                form="canonical-admin-question-form"
                disabled={isSavingNow}
                className="px-5 py-2 bg-gradient-to-r from-emerald-600 to-teal-600 hover:from-emerald-500 hover:to-teal-500 disabled:opacity-50 text-white font-bold text-xs rounded-xl flex items-center gap-2 shadow-lg shadow-emerald-950 transition-all"
              >
                {isSavingNow ? (
                  <>
                    <div className="w-3.5 h-3.5 border-2 border-white/30 border-t-white rounded-full animate-spin" />
                    Saving to Firestore...
                  </>
                ) : (
                  <>
                    <Save className="w-4 h-4" />
                    <span>Save Changes to Database</span>
                  </>
                )}
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
