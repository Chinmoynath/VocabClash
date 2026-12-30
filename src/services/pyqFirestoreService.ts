import {
  collection,
  doc,
  getDocs,
  getDoc,
  writeBatch,
  setDoc,
  deleteDoc,
  query,
  where,
  orderBy,
  limit
} from 'firebase/firestore';
import {
  db,
  handleFirestoreError,
  OperationType,
  auth,
  isFirestoreQuotaExhausted,
  markFirestoreQuotaExhausted
} from './firebaseService';
import { Question, QuestionCategory, QuestionOptionDetail, ExamAppearance, QuestionEditHistoryEntry } from '../types';
import { ImportBatch, AnswerConflictDetails } from '../types/pyqImport';
import { formatExamTag, normalizeExamDate } from './jsonPyqParser';
import { 
  computeQuestionFingerprint, 
  computeQuestionIdentityKey,
  generateCanonicalQuestionId,
  computeImportanceLevel,
  computeRepeatCount,
  mergeAppearances,
  sortAppearances 
} from '../utils/questionFingerprint';

export const ADMIN_EMAIL = 'nathchinmoy777@gmail.com';

/**
 * Remove undefined values recursively so Firestore setDoc/writeBatch never fails
 */
export function sanitizeForFirestore<T>(data: T): T {
  if (data === null || data === undefined) {
    return null as unknown as T;
  }
  if (Array.isArray(data)) {
    return data.map(item => sanitizeForFirestore(item)) as unknown as T;
  }
  if (typeof data === 'object' && data !== null) {
    const cleaned: Record<string, any> = {};
    for (const [key, value] of Object.entries(data as Record<string, any>)) {
      if (value !== undefined) {
        cleaned[key] = sanitizeForFirestore(value);
      }
    }
    return cleaned as T;
  }
  return data;
}

export function isUserAdmin(email?: string | null): boolean {
  if (!email) return false;
  const norm = email.trim().toLowerCase();
  return norm === ADMIN_EMAIL.toLowerCase();
}

export function mapFirestoreDocToQuestion(docId: string, data: any): Question | null {
  if (!data || !data.category || !data.wordOrPhrase || !Array.isArray(data.options)) {
    return null;
  }

  let validOptionDetails: QuestionOptionDetail[] | undefined = undefined;
  if (Array.isArray(data.optionDetails) && data.optionDetails.length === 4) {
    validOptionDetails = data.optionDetails.map((od: any, idx: number) => ({
      option: String(od?.option || data.options[idx] || ''),
      englishMeaning: String(od?.englishMeaning || od?.meaning || ''),
      hindiMeaning: String(od?.hindiMeaning || od?.hindi || ''),
      explanation: od?.explanation ? String(od.explanation) : undefined,
      shortExplanation: od?.shortExplanation ? String(od.shortExplanation) : undefined,
      mnemonicHook: od?.mnemonicHook ? String(od.mnemonicHook) : undefined,
      isCorrect: typeof od?.isCorrect === 'boolean' ? od.isCorrect : undefined,
    }));
  }

  const category = data.category as QuestionCategory;
  const wordOrPhrase = String(data.wordOrPhrase);
  const options = data.options.map((o: any) => String(o || ''));

  const hasNumberedOptions = Array.isArray(options) && options.some((opt: any) => {
    const s = String(opt || '').trim().toLowerCase();
    return s === '1 only' || s === '2 only' || s === '3 only' || s === '4 only' ||
           s.startsWith('both 1') || s.startsWith('neither 1') ||
           /^\d\s*,\s*\d\s*,\s*\d/.test(s);
  });
  if (hasNumberedOptions) {
    return null;
  }

  const correctIndex = typeof data.correctIndex === 'number' ? data.correctIndex : 0;
  const instruction = data.instruction || `Select the most appropriate ${String(category).toUpperCase()} of the given word:`;

  const fingerprint = data.fingerprint || computeQuestionFingerprint(
    category,
    wordOrPhrase,
    options,
    correctIndex,
    instruction
  );

  const identityKey = data.identityKey || computeQuestionIdentityKey(
    category,
    wordOrPhrase,
    options,
    instruction
  );

  const rawAppearances: ExamAppearance[] = Array.isArray(data.appearances) && data.appearances.length > 0
    ? data.appearances.map((a: any) => ({
        examFamily: a.examFamily || data.examFamily || 'SSC',
        exam: a.exam || data.exam || 'SSC CGL',
        year: typeof a.year === 'number' ? a.year : (data.year || 2024),
        tier: a.tier !== undefined ? a.tier : (data.tier || ''),
        shift: a.shift || null,
        examDate: a.examDate || null,
        questionNumber: a.questionNumber,
      }))
    : [
        {
          examFamily: data.examFamily || 'SSC',
          exam: data.exam || 'SSC CGL',
          year: data.year || 2024,
          tier: data.tier || '',
          shift: data.shift || null,
          examDate: data.examDate || null,
          questionNumber: data.questionNumber,
        }
      ];

  const appearances = sortAppearances(rawAppearances);
  const primaryApp = appearances[0];

  const examHistory = Array.isArray(data.examHistory) && data.examHistory.length > 0
    ? data.examHistory
    : appearances.map(app => formatExamTag(app.exam, app.year, app.tier));

  const repeatCount = computeRepeatCount(appearances, typeof data.repeatCount === 'number' ? data.repeatCount : 1);
  const importanceLevel = computeImportanceLevel(repeatCount);

  return {
    id: docId,
    canonicalQuestionId: data.canonicalQuestionId || docId,
    category,
    wordOrPhrase,
    question: data.question || undefined,
    instruction,
    options,
    correctIndex,
    meaning: data.meaning || '',
    hindiMeaning: data.hindiMeaning || '',
    correctAnswerMeaning: data.correctAnswerMeaning || undefined,
    correctAnswerHindi: data.correctAnswerHindi || undefined,
    exampleSentence: data.exampleSentence || '',
    mnemonic: data.mnemonic || '',
    rootWordInfo: data.rootWordInfo || '',
    explanation: data.explanation || '',
    optionDetails: validOptionDetails,
    enrichment: data.enrichment || undefined,
    fingerprint,
    identityKey,
    appearances,
    examHistory,
    repeatCount,
    importanceLevel: data.importanceLevel || importanceLevel,
    difficulty: data.difficulty || 'medium',
    isPYQ: data.isPYQ !== undefined ? Boolean(data.isPYQ) : true,
    verified: data.verified !== undefined ? Boolean(data.verified) : true,
    sourceType: data.sourceType || 'verified_pyq',
    examFamily: primaryApp.examFamily || data.examFamily || 'SSC',
    exam: primaryApp.exam || data.exam || 'SSC CGL',
    year: primaryApp.year || data.year || 2024,
    tier: primaryApp.tier !== undefined ? primaryApp.tier : (data.tier || ''),
    shift: primaryApp.shift || data.shift || null,
    examDate: primaryApp.examDate || data.examDate || null,
    questionNumber: primaryApp.questionNumber || data.questionNumber || undefined,
    manuallyVerified: Boolean(data.manuallyVerified),
    manuallyVerifiedAt: typeof data.manuallyVerifiedAt === 'number' ? data.manuallyVerifiedAt : undefined,
    manuallyVerifiedBy: typeof data.manuallyVerifiedBy === 'string' ? data.manuallyVerifiedBy : undefined,
    manualOverride: Boolean(data.manualOverride),
    manualOverrides: Array.isArray(data.manualOverrides) ? data.manualOverrides.map(String) : undefined,
    isHidden: Boolean(data.isHidden),
    hiddenAt: typeof data.hiddenAt === 'number' ? data.hiddenAt : undefined,
    hiddenBy: typeof data.hiddenBy === 'string' ? data.hiddenBy : undefined,
    hiddenReason: typeof data.hiddenReason === 'string' ? data.hiddenReason : undefined,
    isBundledOverride: Boolean(data.isBundledOverride),
    lastEditedAt: typeof data.lastEditedAt === 'number' ? data.lastEditedAt : undefined,
    lastEditedBy: typeof data.lastEditedBy === 'string' ? data.lastEditedBy : undefined,
    editVersion: typeof data.editVersion === 'number' ? data.editVersion : undefined,
    createdAt: typeof data.createdAt === 'number' ? data.createdAt : undefined,
    updatedAt: typeof data.updatedAt === 'number' ? data.updatedAt : undefined,
  };
}

/**
 * Fetch a single canonical question document directly from Firestore `question_bank/{id}`
 */
export async function fetchCanonicalQuestionFromFirestore(questionId: string): Promise<Question | null> {
  if (!questionId || isFirestoreQuotaExhausted()) return null;
  try {
    const snap = await getDoc(doc(db, 'question_bank', questionId));
    if (!snap.exists()) return null;
    return mapFirestoreDocToQuestion(snap.id, snap.data());
  } catch (err) {
    console.warn(`[Firestore] Failed to fetch canonical question ${questionId}:`, err);
    return null;
  }
}

/**
 * Fetch all published questions from Firestore `question_bank` collection with status metadata.
 */
export async function fetchPublishedQuestionBankWithStatus(): Promise<{ questions: Question[]; ok: boolean }> {
  const path = 'question_bank';
  try {
    if (isFirestoreQuotaExhausted()) {
      return { questions: [], ok: false };
    }

    const qCol = collection(db, path);
    const snapshot = await getDocs(qCol);
    const questions: Question[] = [];

    snapshot.forEach(docSnap => {
      const mapped = mapFirestoreDocToQuestion(docSnap.id, docSnap.data());
      if (mapped) {
        questions.push(mapped);
      }
    });

    return { questions, ok: true };
  } catch (err) {
    handleFirestoreError(err, OperationType.GET, path);
    return { questions: [], ok: false };
  }
}

/**
 * Incrementally fetch only question_bank documents updated after `sinceUpdatedAt`.
 */
export async function fetchPublishedQuestionBankDeltaWithStatus(
  sinceUpdatedAt: number
): Promise<{ questions: Question[]; ok: boolean }> {
  const path = 'question_bank';
  try {
    if (isFirestoreQuotaExhausted()) {
      return { questions: [], ok: false };
    }
    if (!sinceUpdatedAt || sinceUpdatedAt <= 0) {
      return fetchPublishedQuestionBankWithStatus();
    }

    const qCol = collection(db, path);
    const deltaQuery = query(qCol, where('updatedAt', '>', sinceUpdatedAt));
    const snapshot = await getDocs(deltaQuery);
    const questions: Question[] = [];

    snapshot.forEach(docSnap => {
      const mapped = mapFirestoreDocToQuestion(docSnap.id, docSnap.data());
      if (mapped) {
        questions.push(mapped);
      }
    });

    return { questions, ok: true };
  } catch (err) {
    handleFirestoreError(err, OperationType.GET, path);
    return { questions: [], ok: false };
  }
}

/**
 * Fetch all published questions from Firestore `question_bank` collection
 */
export async function fetchPublishedQuestionBank(): Promise<Question[]> {
  const res = await fetchPublishedQuestionBankWithStatus();
  return res.questions;
}

/**
 * Record answer key conflicts to Firestore `pyq_import_conflicts` collection
 */
export async function recordAnswerConflicts(
  batchId: string,
  conflicts: {
    questionPrompt: string;
    targetWord: string;
    category: string;
    details: AnswerConflictDetails;
    sourceFileName?: string;
  }[]
): Promise<void> {
  if (conflicts.length === 0) return;
  try {
    const batchInstance = writeBatch(db);
    for (const conf of conflicts) {
      const conflictDocId = `conflict_${batchId}_${Math.random().toString(36).substring(2, 8)}`;
      const docRef = doc(db, 'pyq_import_conflicts', conflictDocId);
      batchInstance.set(docRef, sanitizeForFirestore({
        conflictId: conflictDocId,
        batchId,
        questionPrompt: conf.questionPrompt,
        targetWord: conf.targetWord,
        category: conf.category,
        existingQuestionId: conf.details.existingQuestionId,
        existingCorrectAnswer: conf.details.existingCorrectAnswer,
        incomingCorrectAnswer: conf.details.incomingCorrectAnswer,
        existingOptions: conf.details.existingOptions,
        incomingOptions: conf.details.incomingOptions,
        sourceFileName: conf.sourceFileName,
        status: 'unresolved',
        detectedAt: Date.now(),
      }));
    }
    await batchInstance.commit();
  } catch (err) {
    console.warn('Could not record import conflicts to Firestore:', err);
  }
}

const FIRESTORE_WRITE_TIMEOUT_MS = 45000;

function withFirestoreTimeout<T>(promise: Promise<T>, timeoutMs: number, operationLabel: string): Promise<T> {
  let timeoutHandle: any;
  const timeoutPromise = new Promise<T>((_, reject) => {
    timeoutHandle = setTimeout(
      () => reject(new Error(`Timeout: ${operationLabel} took longer than ${timeoutMs / 1000}s. Please check your network connection and retry.`)),
      timeoutMs
    );
  });

  return Promise.race([
    promise.finally(() => {
      if (timeoutHandle) clearTimeout(timeoutHandle);
    }),
    timeoutPromise
  ]);
}

/**
 * Publish approved questions to Firestore in batches (with cross-exam appearance merging and quota limit detection)
 */
export async function publishApprovedQuestionsToFirestore(
  batch: ImportBatch,
  questions: Question[],
  conflictsToRecord?: {
    questionPrompt: string;
    targetWord: string;
    category: string;
    details: AnswerConflictDetails;
    sourceFileName?: string;
  }[],
  onProgress?: (progress: { current: number; total: number; stage: string }) => void
): Promise<{ success: boolean; publishedCount: number; isQuotaExhausted?: boolean; error?: string }> {
  if (questions.length === 0 && (!conflictsToRecord || conflictsToRecord.length === 0)) {
    return { success: true, publishedCount: 0 };
  }

  // Ensure Firebase Auth persistence is resolved before checking admin identity
  try {
    if (typeof (auth as any).authStateReady === 'function') {
      await (auth as any).authStateReady();
    }
  } catch {}

  const currentUser = auth.currentUser;
  if (!currentUser || !isUserAdmin(currentUser.email)) {
    return { 
      success: false, 
      publishedCount: 0, 
      error: `Unauthorized: Publishing to cloud question bank requires the authorized admin account (${ADMIN_EMAIL}). Current identity: ${currentUser?.email || 'Guest / Not signed in'}.` 
    };
  }

  // Force-refresh auth token to ensure fresh token with verified email claims in Firestore rules
  try {
    await currentUser.getIdToken(true);
  } catch (tokErr) {
    console.warn('[Firestore Auth] Token refresh warning:', tokErr);
  }

  if (isFirestoreQuotaExhausted()) {
    return {
      success: false,
      isQuotaExhausted: true,
      publishedCount: 0,
      error: 'Firestore Free Tier daily write quota is currently reached (20,000 writes/day). The questions have been registered to your local runtime question bank and are 100% playable in-game!'
    };
  }

  let totalPublished = 0;

  try {
    onProgress?.({ current: 0, total: questions.length, stage: 'Connecting to Firestore cloud database...' });

    const resolvedBatchShift = (batch.shift && batch.shift !== 'Not Specified' && batch.shift !== 'null' && batch.shift !== 'undefined')
      ? batch.shift
      : null;
    const resolvedBatchExamDate = batch.examDate ? normalizeExamDate(batch.examDate) : null;

    console.log('[Publisher] click_received');
    console.log(`[Publisher] publish_started count=${questions.length}`);

    // STEP 1: Verify and Force Fresh Firebase ID Token
    console.log('[Publisher] auth_token_start');
    const idToken = await currentUser.getIdToken(true);
    console.log('[Publisher] auth_token_received');

    function parseJwtPayload(token: string) {
      try {
        const base64Url = token.split('.')[1];
        const base64 = base64Url.replace(/-/g, '+').replace(/_/g, '/');
        const jsonPayload = decodeURIComponent(
          atob(base64)
            .split('')
            .map(c => '%' + ('00' + c.charCodeAt(0).toString(16)).slice(-2))
            .join('')
        );
        return JSON.parse(jsonPayload);
      } catch {
        return null;
      }
    }

    const jwt = parseJwtPayload(idToken);
    const currentTimeSec = Math.floor(Date.now() / 1000);
    console.log(`[Publish Auth] aud=${jwt?.aud}`);
    console.log(`[Publish Auth] iss=${jwt?.iss}`);
    console.log(`[Publish Auth] sub_present=${Boolean(jwt?.sub)}`);
    console.log(`[Publish Auth] email=${jwt?.email}`);
    console.log(`[Publish Auth] exp=${jwt?.exp}`);
    console.log(`[Publish Auth] current_time=${currentTimeSec}`);

    if (jwt?.aud !== 'tactile-world-jq6d2' || jwt?.iss !== 'https://securetoken.google.com/tactile-world-jq6d2') {
      const authMismatchMsg = `Auth Token Audience/Issuer mismatch: aud=${jwt?.aud}, iss=${jwt?.iss}`;
      console.error(`[Publish Auth] STOP: ${authMismatchMsg}`);
      return { success: false, publishedCount: 0, error: authMismatchMsg };
    }

    onProgress?.({
      current: 0,
      total: questions.length,
      stage: `Publishing ${questions.length} questions to Question Bank via verified REST pipeline...`
    });

      const sanitizedQuestionsPayload = questions.map(q => {
        const resolvedShift = (q.shift && q.shift !== 'Not Specified' && q.shift !== 'null' && q.shift !== 'undefined') 
          ? q.shift 
          : resolvedBatchShift;
        const resolvedExamDate = q.examDate ? (normalizeExamDate(q.examDate) || q.examDate) : resolvedBatchExamDate;

        const defaultApp: ExamAppearance = {
          examFamily: q.examFamily || batch.examFamily || 'SSC',
          exam: q.exam || batch.exam || 'SSC CGL',
          year: q.year || batch.year || 2024,
          tier: q.tier || batch.tier || '',
          shift: resolvedShift,
          examDate: resolvedExamDate,
          questionNumber: q.questionNumber !== undefined && q.questionNumber !== null ? q.questionNumber : null,
        };

        const appearances: ExamAppearance[] = Array.isArray(q.appearances) && q.appearances.length > 0
          ? sortAppearances(q.appearances)
          : [defaultApp];

        const primaryApp = appearances[0] || defaultApp;
        const validOptionDetails = (Array.isArray(q.optionDetails) && q.optionDetails.length === 4)
          ? q.optionDetails
          : null;

        const targetDocId = q.canonicalQuestionId || q.id || generateCanonicalQuestionId(
          q.category,
          q.wordOrPhrase,
          q.options,
          q.correctIndex
        );

        const fingerprint = q.fingerprint || computeQuestionFingerprint(
          q.category,
          q.wordOrPhrase,
          q.options,
          q.correctIndex,
          q.instruction || q.question
        );

        const identityKey = q.identityKey || computeQuestionIdentityKey(
          q.category,
          q.wordOrPhrase,
          q.options,
          q.instruction || q.question
        );

        const examHistoryTags = appearances.map(app => formatExamTag(app.exam, app.year, app.tier));
        const repeatCount = computeRepeatCount(appearances, q.repeatCount);
        const importanceLevel = computeImportanceLevel(repeatCount);

        return sanitizeForFirestore({
          id: targetDocId,
          canonicalQuestionId: targetDocId,
          category: q.category,
          wordOrPhrase: q.wordOrPhrase,
          question: q.question || null,
          instruction: q.instruction || `Select the most appropriate ${q.category.toUpperCase()} of the given word:`,
          options: q.options,
          correctIndex: q.correctIndex,
          meaning: q.meaning || '',
          hindiMeaning: q.hindiMeaning || '',
          correctAnswerMeaning: q.correctAnswerMeaning || '',
          correctAnswerHindi: q.correctAnswerHindi || '',
          exampleSentence: q.exampleSentence || '',
          mnemonic: q.mnemonic || '',
          rootWordInfo: q.rootWordInfo || '',
          explanation: q.explanation || '',
          optionDetails: validOptionDetails,
          enrichment: q.enrichment || null,
          fingerprint,
          identityKey,
          appearances,
          examFamily: primaryApp.examFamily || 'SSC',
          exam: primaryApp.exam || 'SSC CGL',
          year: primaryApp.year || 2024,
          tier: primaryApp.tier || '',
          shift: primaryApp.shift || resolvedShift,
          examDate: primaryApp.examDate || resolvedExamDate,
          questionNumber: primaryApp.questionNumber || (q.questionNumber !== undefined ? q.questionNumber : null),
          examHistory: examHistoryTags,
          repeatCount,
          importanceLevel,
          difficulty: q.difficulty || 'medium',
          isPYQ: q.isPYQ !== undefined ? q.isPYQ : true,
          verified: q.verified !== undefined ? q.verified : true,
          sourceType: q.sourceType || (q.isPYQ === false ? 'generated_practice' : 'verified_pyq'),
          sourceBatchId: batch.batchId,
          ...(q.manuallyVerified !== undefined ? { manuallyVerified: q.manuallyVerified } : {}),
          ...(q.manuallyVerifiedAt !== undefined ? { manuallyVerifiedAt: q.manuallyVerifiedAt } : {}),
          ...(q.manuallyVerifiedBy !== undefined ? { manuallyVerifiedBy: q.manuallyVerifiedBy } : {}),
          ...(q.manualOverride !== undefined ? { manualOverride: q.manualOverride } : {}),
          ...(q.manualOverrides !== undefined ? { manualOverrides: q.manualOverrides } : {}),
          ...(q.isHidden !== undefined ? { isHidden: q.isHidden } : {}),
          ...(q.hiddenAt !== undefined ? { hiddenAt: q.hiddenAt } : {}),
          ...(q.hiddenBy !== undefined ? { hiddenBy: q.hiddenBy } : {}),
          ...(q.hiddenReason !== undefined ? { hiddenReason: q.hiddenReason } : {}),
          ...(q.isBundledOverride !== undefined ? { isBundledOverride: q.isBundledOverride } : {}),
          ...(q.lastEditedAt !== undefined ? { lastEditedAt: q.lastEditedAt } : {}),
          ...(q.lastEditedBy !== undefined ? { lastEditedBy: q.lastEditedBy } : {}),
          ...(q.editVersion !== undefined ? { editVersion: q.editVersion } : {}),
          createdAt: q.createdAt || Date.now(),
          updatedAt: Date.now(),
        });
      });

      // MANUAL EDIT PROTECTION: Never allow re-imports to overwrite existing manually edited
      // or manually verified documents in Firestore. If a target doc already has manualOverride
      // or manuallyVerified, preserve all manually curated content and only merge new appearances.
      const protectedQuestionsPayload: any[] = [];
      let protectedSkippedCount = 0;

      for (const incomingItem of sanitizedQuestionsPayload) {
        let existingManual: Question | null = null;
        try {
          const existing = await fetchCanonicalQuestionFromFirestore(incomingItem.id);
          if (existing && (existing.manualOverride || existing.manuallyVerified)) {
            existingManual = existing;
          }
        } catch {
          // If read fails transiently, continue safely
        }

        if (existingManual) {
          const incomingApps: ExamAppearance[] = Array.isArray(incomingItem.appearances) ? incomingItem.appearances : [];
          const { merged: mergedApps, addedCount } = mergeAppearances(existingManual.appearances || [], incomingApps);
          if (addedCount === 0) {
            protectedSkippedCount++;
            continue;
          }
          const repeatCount = computeRepeatCount(mergedApps, existingManual.repeatCount);
          const importanceLevel = computeImportanceLevel(repeatCount);
          const dynamicTags = mergedApps.map(a => formatExamTag(a.exam, a.year, a.tier));
          const combinedHistory = Array.from(new Set([...(existingManual.examHistory || []), ...dynamicTags]));
          // Only patch appearance provenance metadata — NEVER touch manually edited content or flags
          protectedQuestionsPayload.push(sanitizeForFirestore({
            id: existingManual.id,
            canonicalQuestionId: existingManual.canonicalQuestionId || existingManual.id,
            category: existingManual.category,
            wordOrPhrase: existingManual.wordOrPhrase,
            options: existingManual.options,
            correctIndex: existingManual.correctIndex,
            appearances: mergedApps,
            examHistory: combinedHistory,
            repeatCount,
            importanceLevel,
            manualOverride: Boolean(existingManual.manualOverride),
            manuallyVerified: Boolean(existingManual.manuallyVerified),
            updatedAt: Date.now(), // Include changed appearances in incremental refreshes.
          }));
        } else {
          protectedQuestionsPayload.push(incomingItem);
        }
      }

      if (protectedSkippedCount > 0) {
        console.log(`[Publisher] Protected ${protectedSkippedCount} manually edited/verified question(s) from re-import overwrite.`);
      }

      if (protectedQuestionsPayload.length === 0) {
        onProgress?.({
          current: questions.length,
          total: questions.length,
          stage: 'All matching questions are protected by manual admin edits.',
        });
        return { success: true, publishedCount: 0 };
      }

      console.log('[Publisher] rest_fetch_start url=/api/admin/publish-questions');
      const restStart = performance.now();
      const abortController = new AbortController();
      const abortTimeout = setTimeout(() => abortController.abort(), 18000);

      try {
        const response = await fetch('/api/admin/publish-questions', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'Authorization': `Bearer ${idToken}`,
          },
          body: JSON.stringify({
            merge: true,
            questions: protectedQuestionsPayload,
            batchMetadata: batch ? sanitizeForFirestore({
              ...batch,
              shift: resolvedBatchShift,
              examDate: resolvedBatchExamDate,
              status: 'completed',
              publishedCount: protectedQuestionsPayload.length,
              updatedAt: Date.now(),
            }) : undefined,
          }),
          signal: abortController.signal,
        });

        clearTimeout(abortTimeout);
        console.log(`[Publisher] rest_response_received status=${response.status}`);

        const contentType = response.headers.get('content-type') || '';
        const isJson = contentType.includes('application/json');
        const json = isJson ? await response.json().catch(() => ({})) : {};
        console.log(`[Publisher] rest_response_body=`, json);

        if (response.ok && json.success) {
          console.log(`[Publisher] publish_finished via high-speed REST pipeline in ${(performance.now() - restStart).toFixed(2)}ms, publishedCount=${json.publishedCount || protectedQuestionsPayload.length}`);
          onProgress?.({
            current: json.publishedCount || protectedQuestionsPayload.length,
            total: questions.length,
            stage: 'Publish completed successfully!'
          });
          return { success: true, publishedCount: json.publishedCount || protectedQuestionsPayload.length };
        } else {
          // A failed or timed-out response is not proof that Firestore committed zero
          // documents. The REST endpoint commits batches of 20, so retrying the entire
          // payload through the SDK here can duplicate paid writes.
          const isMissingRoute = !isJson && (
            response.status === 404 ||
            response.status === 405 ||
            (response.status === 200 && contentType.includes('text/html'))
          );
          if (!isMissingRoute) {
            const reportedCount = Number(json.publishedCount);
            const confirmedCount = Number.isInteger(reportedCount) && reportedCount > 0
              ? Math.min(reportedCount, protectedQuestionsPayload.length)
              : 0;
            return {
              success: false,
              publishedCount: confirmedCount,
              error: `Publishing was not confirmed (HTTP ${response.status}). Check the existing cloud questions before retrying; automatic duplicate writes were blocked.`,
            };
          }
          console.warn('[Publisher] REST route unavailable; using direct Firestore SDK.');
        }
      } catch (fetchErr: any) {
        clearTimeout(abortTimeout);
        console.warn('[Publisher] REST publish outcome unknown; automatic retry blocked.', fetchErr?.name || 'FETCH_NOTICE');
        return {
          success: false,
          publishedCount: 0,
          error: 'Publishing outcome is unknown. Some questions may already have been saved. Check the cloud question bank before retrying.',
        };
      }

      // DIRECT CLIENT FIRESTORE SDK BATCH FALLBACK
      // Only used when the REST route is demonstrably absent; never after an ambiguous commit.
      try {
        onProgress?.({
          current: 0,
          total: protectedQuestionsPayload.length,
          stage: `Publishing ${protectedQuestionsPayload.length} questions directly to Firestore...`,
        });

        const BATCH_LIMIT = 20;
        let sdkCommitted = 0;
        for (let bStart = 0; bStart < protectedQuestionsPayload.length; bStart += BATCH_LIMIT) {
          const chunk = protectedQuestionsPayload.slice(bStart, bStart + BATCH_LIMIT);
          const batchInstance = writeBatch(db);
          for (const item of chunk) {
            const docRef = doc(db, 'question_bank', item.id);
            batchInstance.set(docRef, item, { merge: true });
          }
          await batchInstance.commit();
          sdkCommitted += chunk.length;
          onProgress?.({
            current: sdkCommitted,
            total: protectedQuestionsPayload.length,
            stage: `Published ${sdkCommitted} / ${protectedQuestionsPayload.length} questions to Firestore...`,
          });
        }

        if (batch && batch.batchId) {
          try {
            const batchDocRef = doc(db, 'pyq_import_batches', batch.batchId);
            await setDoc(batchDocRef, sanitizeForFirestore({
              ...batch,
              shift: resolvedBatchShift,
              examDate: resolvedBatchExamDate,
              status: 'completed',
              publishedCount: questions.length,
              updatedAt: Date.now(),
            }));
          } catch (batchErr) {
            console.warn('[Publisher] Batch metadata record warning:', batchErr);
          }
        }

        console.log(`[Publisher] publish_finished via direct Firestore SDK in ${(performance.now() - restStart).toFixed(2)}ms, publishedCount=${sdkCommitted}`);
        onProgress?.({
          current: sdkCommitted,
          total: questions.length,
          stage: 'Publish completed successfully!',
        });
        return { success: true, publishedCount: sdkCommitted };
      } catch (sdkErr: any) {
        console.warn('[Publisher] Direct Firestore SDK fallback warning:', sdkErr?.message || sdkErr);
        return {
          success: false,
          publishedCount: 0,
          error: sdkErr?.message || 'Publishing failed. Please check your admin permissions.',
        };
      }
    } catch (err: any) {
      console.warn('[Publisher] General publish error:', err?.message || err);
      return {
        success: false,
        publishedCount: 0,
        error: err?.message || 'An unexpected error occurred during publish.',
      };
    }
  }

export interface DeduplicationResult {
  totalScanned: number;
  originalCount: number;
  canonicalCount: number;
  duplicateGroupsFound: number;
  mergedCount: number;
  deletedDocCount: number;
  conflictsFound: number;
  conflictCount: number;
  sampleMerged: { targetWord: string; category: string; appearancesCount: number; docIds: string[] }[];
}

/**
 * Migration Tool: Scans existing question bank, merges redundant duplicate documents
 * into canonical records with consolidated appearances, and cleans up redundant duplicates.
 */
export async function deduplicateAndMigrateQuestionBank(
  onProgress?: (progress: { current: number; total: number; stage: string }) => void,
  dryRun: boolean = false
): Promise<DeduplicationResult> {
  onProgress?.({ current: 0, total: 100, stage: 'Fetching published questions...' });
  const questions = await fetchPublishedQuestionBank();
  const fingerprintGroups = new Map<string, Question[]>();
  const identityGroups = new Map<string, Question[]>();

  onProgress?.({ current: 20, total: 100, stage: `Analyzing ${questions.length} questions across exams...` });

  questions.forEach(q => {
    const fp = q.fingerprint || computeQuestionFingerprint(
      q.category,
      q.wordOrPhrase,
      q.options,
      q.correctIndex,
      q.instruction || q.question
    );
    const idKey = q.identityKey || computeQuestionIdentityKey(
      q.category,
      q.wordOrPhrase,
      q.options,
      q.instruction || q.question
    );

    if (!fingerprintGroups.has(fp)) fingerprintGroups.set(fp, []);
    fingerprintGroups.get(fp)!.push(q);

    if (!identityGroups.has(idKey)) identityGroups.set(idKey, []);
    identityGroups.get(idKey)!.push(q);
  });

  let duplicateGroupsFound = 0;
  let mergedCount = 0;
  let deletedDocCount = 0;
  let conflictsFound = 0;
  const sampleMerged: { targetWord: string; category: string; appearancesCount: number; docIds: string[] }[] = [];

  // Check identity conflicts
  identityGroups.forEach((group) => {
    const answers = new Set(group.map(q => q.options[q.correctIndex]));
    if (answers.size > 1) {
      conflictsFound += group.length;
    }
  });

  const totalGroups = fingerprintGroups.size;
  let processedGroups = 0;

  for (const [fp, group] of fingerprintGroups.entries()) {
    processedGroups++;
    if (processedGroups % 20 === 0 || processedGroups === totalGroups) {
      onProgress?.({
        current: processedGroups,
        total: totalGroups,
        stage: `Consolidating group ${processedGroups}/${totalGroups} (${group[0]?.wordOrPhrase})...`,
      });
    }

    if (group.length <= 1) continue;

    duplicateGroupsFound++;
    mergedCount += group.length;

    // Prioritize manually verified/overridden documents and highest editVersion/timestamp as primary
    const prioritizedGroup = [...group].sort((a, b) => {
      const aManualScore = (a.manuallyVerified ? 2 : 0) + (a.manualOverride ? 2 : 0);
      const bManualScore = (b.manuallyVerified ? 2 : 0) + (b.manualOverride ? 2 : 0);
      if (bManualScore !== aManualScore) return bManualScore - aManualScore;
      const aVer = a.editVersion || 0;
      const bVer = b.editVersion || 0;
      if (bVer !== aVer) return bVer - aVer;
      const aTs = Math.max(a.lastEditedAt || 0, a.updatedAt || 0);
      const bTs = Math.max(b.lastEditedAt || 0, b.updatedAt || 0);
      return bTs - aTs;
    });

    const primaryDoc = prioritizedGroup[0];
    const primaryIsManual = Boolean(primaryDoc.manualOverride || primaryDoc.manuallyVerified);

    // Consolidate appearances across all questions in the group
    let consolidatedAppearances: ExamAppearance[] = [];
    const pickProtectedOrBest = (getter: (q: Question) => string | undefined): string => {
      const primaryVal = (getter(primaryDoc) || '').trim();
      if (primaryIsManual && primaryVal) return primaryVal;
      const best = prioritizedGroup.find(q => (getter(q) || '').trim() !== '');
      return best ? (getter(best) || '').trim() : primaryVal;
    };

    const bestOptionDetails =
      (primaryIsManual && Array.isArray(primaryDoc.optionDetails) && primaryDoc.optionDetails.length === 4)
        ? primaryDoc.optionDetails
        : prioritizedGroup.find(q => Array.isArray(q.optionDetails) && q.optionDetails.length === 4)?.optionDetails;
    const bestEnrichment =
      (primaryIsManual && primaryDoc.enrichment)
        ? primaryDoc.enrichment
        : prioritizedGroup.find(q => q.enrichment?.status === 'complete')?.enrichment;
    const bestMeaning = pickProtectedOrBest(q => q.meaning);
    const bestHindi = pickProtectedOrBest(q => q.hindiMeaning);
    const bestCorrectMeaning = pickProtectedOrBest(q => q.correctAnswerMeaning);
    const bestCorrectHindi = pickProtectedOrBest(q => q.correctAnswerHindi);
    const bestMnemonic = pickProtectedOrBest(q => q.mnemonic);
    const bestSentence = pickProtectedOrBest(q => q.exampleSentence);
    const bestRoot = pickProtectedOrBest(q => q.rootWordInfo);
    const bestExpl = pickProtectedOrBest(q => q.explanation);

    for (const q of prioritizedGroup) {
      if (Array.isArray(q.appearances) && q.appearances.length > 0) {
        const { merged } = mergeAppearances(consolidatedAppearances, q.appearances);
        consolidatedAppearances = merged;
      } else {
        const { merged } = mergeAppearances(consolidatedAppearances, {
          examFamily: q.examFamily || 'SSC',
          exam: q.exam || 'SSC CGL',
          year: q.year || 2024,
          tier: q.tier || '',
          shift: q.shift || null,
          examDate: q.examDate || null,
          questionNumber: q.questionNumber,
        });
        consolidatedAppearances = merged;
      }
    }

    // Preserve the primary manually edited document's existing ID so bookmarks/vault/edits never break
    const canonicalId = primaryIsManual
      ? primaryDoc.id
      : generateCanonicalQuestionId(
          primaryDoc.category,
          primaryDoc.wordOrPhrase,
          primaryDoc.options,
          primaryDoc.correctIndex
        );

    const docIds = prioritizedGroup.map(g => g.id);
    if (sampleMerged.length < 10) {
      sampleMerged.push({
        targetWord: primaryDoc.wordOrPhrase,
        category: primaryDoc.category,
        appearancesCount: consolidatedAppearances.length,
        docIds,
      });
    }

    if (!dryRun) {
      const repeatCount = computeRepeatCount(consolidatedAppearances);
      const importanceLevel = computeImportanceLevel(repeatCount);
      const examHistoryTags = consolidatedAppearances.map(a => formatExamTag(a.exam, a.year, a.tier));
      const primaryApp = consolidatedAppearances[0];

      // 1. Write the consolidated canonical document preserving manual flags and separated answer meanings
      const canonicalDocRef = doc(db, 'question_bank', canonicalId);
      const canonicalPayload = sanitizeForFirestore({
        ...primaryDoc,
        id: canonicalId,
        canonicalQuestionId: canonicalId,
        meaning: bestMeaning,
        hindiMeaning: bestHindi,
        ...(bestCorrectMeaning ? { correctAnswerMeaning: bestCorrectMeaning } : {}),
        ...(bestCorrectHindi ? { correctAnswerHindi: bestCorrectHindi } : {}),
        mnemonic: bestMnemonic,
        exampleSentence: bestSentence,
        rootWordInfo: bestRoot,
        explanation: bestExpl,
        optionDetails: bestOptionDetails,
        enrichment: bestEnrichment || null,
        appearances: consolidatedAppearances,
        repeatCount,
        importanceLevel,
        examHistory: examHistoryTags,
        examFamily: primaryApp?.examFamily || primaryDoc.examFamily || 'SSC',
        exam: primaryApp?.exam || primaryDoc.exam || 'SSC CGL',
        year: primaryApp?.year || primaryDoc.year || 2024,
        tier: primaryApp?.tier || primaryDoc.tier || '',
        shift: primaryApp?.shift || primaryDoc.shift || null,
        examDate: primaryApp?.examDate || primaryDoc.examDate || null,
        updatedAt: Date.now(),
      });

      await setDoc(canonicalDocRef, canonicalPayload, { merge: true });

      // 2. Delete redundant UNEDITED duplicate docs only — NEVER delete a manually edited/verified doc
      for (const oldDoc of prioritizedGroup) {
        if (oldDoc.id !== canonicalId) {
          if (oldDoc.manualOverride || oldDoc.manuallyVerified) {
            console.warn(`[Dedup] Skipping deletion of manually protected duplicate doc ${oldDoc.id}`);
            continue;
          }
          try {
            await deleteDoc(doc(db, 'question_bank', oldDoc.id));
            deletedDocCount++;
          } catch (e) {
            console.warn(`Failed to delete redundant duplicate doc ${oldDoc.id}:`, e);
          }
        }
      }
    }
  }

  const canonicalCount = fingerprintGroups.size;

  return {
    totalScanned: questions.length,
    originalCount: questions.length,
    canonicalCount,
    duplicateGroupsFound,
    mergedCount,
    deletedDocCount,
    conflictsFound,
    conflictCount: conflictsFound,
    sampleMerged,
  };
}

/**
 * Update learning enrichment fields for a specific question in Firestore
 */
export async function updateQuestionEnrichment(
  questionId: string,
  enrichmentFields: {
    meaning?: string;
    hindiMeaning?: string;
    correctAnswerMeaning?: string;
    correctAnswerHindi?: string;
    mnemonic?: string;
    exampleSentence?: string;
    rootWordInfo?: string;
    explanation?: string;
    optionDetails?: QuestionOptionDetail[];
    enrichment?: {
      status: 'complete' | 'partial' | 'failed';
      version: string;
      enrichedAt?: number;
      provider?: string;
    };
  }
): Promise<boolean> {
  const path = `question_bank/${questionId}`;
  try {
    if (isFirestoreQuotaExhausted()) return false;
    const docRef = doc(db, 'question_bank', questionId);

    // Never allow automatic enrichment to overwrite manually edited or manually verified questions
    const existingSnap = await getDoc(docRef);
    if (existingSnap.exists()) {
      const existingData = existingSnap.data();
      if (existingData?.manualOverride || existingData?.manuallyVerified) {
        console.warn(`[Enrichment] Blocked overwrite on manually protected document ${questionId}`);
        return false;
      }
    }

    // Never overwrite valid existing text fields with empty strings during auto-enrichment
    const nonEmptyFields: Record<string, any> = {};
    for (const [k, v] of Object.entries(enrichmentFields)) {
      if (v === undefined || v === null) continue;
      if (typeof v === 'string' && v.trim() === '') continue;
      nonEmptyFields[k] = v;
    }

    if (Object.keys(nonEmptyFields).length === 0) return true;

    const sanitized = sanitizeForFirestore({
      ...nonEmptyFields,
      updatedAt: Date.now(),
    });
    await setDoc(docRef, sanitized, { merge: true });
    return true;
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, path);
    return false;
  }
}

/**
 * Backfill batches of questions in Firestore (strictly skipping manually protected docs & empty strings)
 */
export async function backfillBatchEnrichments(
  updates: { id: string; fields: Partial<Question> }[]
): Promise<{ updatedCount: number; failedCount: number }> {
  let updatedCount = 0;
  let failedCount = 0;
  const CHUNK_SIZE = 15;

  for (let i = 0; i < updates.length; i += CHUNK_SIZE) {
    const chunk = updates.slice(i, i + CHUNK_SIZE);
    const batchInstance = writeBatch(db);
    let chunkWriteCount = 0;

    for (const item of chunk) {
      const docRef = doc(db, 'question_bank', item.id);
      try {
        const snap = await getDoc(docRef);
        if (snap.exists()) {
          const data = snap.data();
          if (data?.manualOverride || data?.manuallyVerified) {
            console.warn(`[Backfill] Skipping manually protected document ${item.id}`);
            continue;
          }
        }
      } catch {
        // If verification read fails, skip rather than risking overwriting manual edits
        failedCount++;
        continue;
      }

      const nonEmptyFields: Record<string, any> = {};
      for (const [k, v] of Object.entries(item.fields || {})) {
        if (v === undefined || v === null) continue;
        if (typeof v === 'string' && v.trim() === '') continue;
        nonEmptyFields[k] = v;
      }
      if (Object.keys(nonEmptyFields).length === 0) continue;

      const sanitized = sanitizeForFirestore({
        ...nonEmptyFields,
        updatedAt: Date.now(),
      });
      batchInstance.set(docRef, sanitized, { merge: true });
      chunkWriteCount++;
    }

    if (chunkWriteCount === 0) continue;

    try {
      await batchInstance.commit();
      updatedCount += chunkWriteCount;
      if (i + CHUNK_SIZE < updates.length) {
        await new Promise(r => setTimeout(r, 200));
      }
    } catch (e) {
      console.error('Batch enrichment commit error:', e);
      failedCount += chunkWriteCount;
    }
  }

  return { updatedCount, failedCount };
}

/**
 * Fetch recent import batches for admin review history
 */
export async function fetchRecentBatches(limitCount: number = 20): Promise<ImportBatch[]> {
  const path = 'pyq_import_batches';
  try {
    if (isFirestoreQuotaExhausted()) {
      return [];
    }

    const colRef = collection(db, path);
    const q = query(colRef, orderBy('dateImported', 'desc'), limit(limitCount));
    const snap = await getDocs(q);
    const list: ImportBatch[] = [];
    snap.forEach(docSnap => {
      list.push(docSnap.data() as ImportBatch);
    });
    return list;
  } catch (err) {
    handleFirestoreError(err, OperationType.GET, path);
    return [];
  }
}

/**
 * Delete a single question from Firestore question_bank by exact document ID (Admin only)
 * Uses high-speed server REST pipeline with Bearer token authentication and timeout protection.
 */
export async function deleteQuestionFromFirestore(exactDocId: string): Promise<boolean> {
  if (!exactDocId || typeof exactDocId !== 'string' || exactDocId.trim() === '') {
    console.error('[Quality Delete] failed: No valid exact document ID provided');
    return false;
  }

  const cleanDocId = exactDocId.trim();
  const currentUser = auth.currentUser;
  if (!currentUser || !isUserAdmin(currentUser.email)) {
    console.error('[Quality Delete] failed: Unauthorized admin delete attempt');
    return false;
  }

  console.log('[Quality Delete] confirmed');
  console.log(`[Quality Delete] question_id_resolved target_doc_id=${cleanDocId}`);
  console.log(`[Quality Delete] request_started`);

  try {
    const idToken = await currentUser.getIdToken();
    const abortController = new AbortController();
    const timeoutId = setTimeout(() => abortController.abort(), 10000);

    try {
      const response = await fetch('/api/admin/delete-question', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${idToken}`,
        },
        body: JSON.stringify({
          questionIds: [cleanDocId],
        }),
        signal: abortController.signal,
      });
      clearTimeout(timeoutId);

      const contentType = (response.headers.get('content-type') || '').toLowerCase();
      const isJson = contentType.includes('application/json');
      const data = isJson ? await response.json().catch(() => null) : null;

      console.log(`[Quality Delete] response_status status=${response.status} isJson=${isJson}`);

      // Treat API response as successful ONLY when HTTP is OK AND valid JSON explicitly confirms success
      if (response.ok && isJson && data && data.success === true) {
        console.log(`[Quality Delete] document_verified_absent id=${cleanDocId}`);
        return true;
      }

      // Preserve genuine authorization/permission denials from backend/Firestore rules
      if (response.status === 401 || response.status === 403) {
        console.error('[Quality Delete] REST delete unauthorized:', data?.error || response.statusText);
        return false;
      }

      // Otherwise (e.g., 404 on Vercel, HTTP 200 HTML SPA fallback, 5xx), fall through to authorized Web SDK
      console.warn(
        `[Quality Delete] REST endpoint unavailable or invalid response (status=${response.status}, contentType=${contentType || 'none'}); falling back to authorized Firestore SDK.`
      );
    } catch (restErr: any) {
      clearTimeout(timeoutId);
      console.warn('[Quality Delete] REST request error; falling back to authorized Firestore SDK:', restErr?.message || restErr);
    }

    // Authorized Firestore Web SDK fallback (enforces Firestore security rules)
    const docRef = doc(db, 'question_bank', cleanDocId);
    await withFirestoreTimeout(deleteDoc(docRef), 10000, 'Deleting question from Firestore');
    console.log(`[Quality Delete] document_verified_absent via Web SDK id=${cleanDocId}`);
    return true;
  } catch (err: any) {
    console.error(`[Quality Delete] failed code=${err?.code || 'DELETE_ERROR'} message=${err?.message || 'Delete error'}`);
    return false;
  }
}

/**
 * Delete a batch of question IDs from Firestore question_bank
 */
export async function deleteQuestionsBatch(
  questionIds: string[],
  onProgress?: (progress: { current: number; total: number; stage: string }) => void
): Promise<{ deletedCount: number; failedCount: number }> {
  let deletedCount = 0;
  let failedCount = 0;
  const CHUNK_SIZE = 25;

  for (let i = 0; i < questionIds.length; i += CHUNK_SIZE) {
    const chunk = questionIds.slice(i, i + CHUNK_SIZE);
    const batchInstance = writeBatch(db);

    for (const qId of chunk) {
      const docRef = doc(db, 'question_bank', qId);
      batchInstance.delete(docRef);
    }

    try {
      await batchInstance.commit();
      deletedCount += chunk.length;
      onProgress?.({
        current: deletedCount,
        total: questionIds.length,
        stage: `Deleted ${deletedCount}/${questionIds.length} questions...`
      });
      if (i + CHUNK_SIZE < questionIds.length) {
        await new Promise(r => setTimeout(r, 200));
      }
    } catch (e) {
      console.error('Batch deletion error:', e);
      failedCount += chunk.length;
    }
  }

  return { deletedCount, failedCount };
}

export interface PurgeExamResult {
  success: boolean;
  examTarget: string;
  totalScanned: number;
  deletedDocCount: number;
  updatedDocCount: number;
  deletedBatchesCount: number;
  error?: string;
}

/**
 * Permanently purge all questions associated with a specific exam (e.g. "SSC CPO") from Firestore question_bank.
 * Also cleans up corresponding pyq_import_batches.
 */
export async function purgeQuestionsByExam(
  examName: string = 'SSC CPO',
  onProgress?: (progress: { current: number; total: number; stage: string }) => void
): Promise<PurgeExamResult> {
  const targetNorm = examName.trim().toLowerCase();
  onProgress?.({ current: 0, total: 100, stage: `Scanning Firestore question_bank for ${examName} questions...` });

  try {
    const qCol = collection(db, 'question_bank');
    const snapshot = await getDocs(qCol);
    const docsToDelete: string[] = [];
    const docsToUpdate: { id: string; appearances: ExamAppearance[]; examHistory: string[]; repeatCount: number; importanceLevel: any; primaryApp: ExamAppearance }[] = [];

    onProgress?.({ current: 20, total: 100, stage: `Analyzing ${snapshot.size} total questions...` });

    snapshot.forEach(docSnap => {
      const data = docSnap.data();
      if (!data) return;

      const primaryExam = String(data.exam || '').toLowerCase();
      const rawApps: ExamAppearance[] = Array.isArray(data.appearances) ? data.appearances : [];
      const examHistory: string[] = Array.isArray(data.examHistory) ? data.examHistory : [];
      const wordOrPhrase = String(data.wordOrPhrase || '');

      // Check if primary exam matches target
      const isPrimaryMatch = primaryExam.includes(targetNorm);

      // Check if any appearance matches target
      const hasTargetApp = rawApps.some(a => String(a.exam || '').toLowerCase().includes(targetNorm));
      const hasTargetHistory = examHistory.some(tag => tag.toLowerCase().includes(targetNorm));

      // Check if question has the instruction text embedded into wordOrPhrase (corrupted instruction artifact)
      const isCorruptedInstruction = 
        wordOrPhrase.toLowerCase().includes('select the most appropriate') ||
        wordOrPhrase.toLowerCase().includes('underlined word') ||
        wordOrPhrase.toLowerCase().includes('given word');

      if (isPrimaryMatch || (rawApps.length === 1 && hasTargetApp) || isCorruptedInstruction) {
        // Solely an SSC CPO question or corrupted instruction doc -> Full Delete
        docsToDelete.push(docSnap.id);
      } else if (rawApps.length > 1 && hasTargetApp) {
        // Multi-exam question -> Strip SSC CPO from appearances and preserve other exams
        const remainingApps = rawApps.filter(a => !String(a.exam || '').toLowerCase().includes(targetNorm));
        if (remainingApps.length === 0) {
          docsToDelete.push(docSnap.id);
        } else {
          const sorted = sortAppearances(remainingApps);
          const primaryApp = sorted[0];
          const newTags = sorted.map(a => formatExamTag(a.exam, a.year, a.tier));
          const repeatCount = computeRepeatCount(sorted);
          const importanceLevel = computeImportanceLevel(repeatCount);
          docsToUpdate.push({
            id: docSnap.id,
            appearances: sorted,
            examHistory: newTags,
            repeatCount,
            importanceLevel,
            primaryApp,
          });
        }
      }
    });

    onProgress?.({
      current: 40,
      total: 100,
      stage: `Found ${docsToDelete.length} documents to delete and ${docsToUpdate.length} to update. Processing deletions...`
    });

    // 1. Process deletions in chunks
    let deletedDocCount = 0;
    const CHUNK_SIZE = 25;
    for (let i = 0; i < docsToDelete.length; i += CHUNK_SIZE) {
      const chunk = docsToDelete.slice(i, i + CHUNK_SIZE);
      const writeBatchInstance = writeBatch(db);
      for (const docId of chunk) {
        writeBatchInstance.delete(doc(db, 'question_bank', docId));
      }
      await writeBatchInstance.commit();
      deletedDocCount += chunk.length;
      onProgress?.({
        current: 40 + Math.floor((deletedDocCount / Math.max(docsToDelete.length, 1)) * 30),
        total: 100,
        stage: `Deleted ${deletedDocCount}/${docsToDelete.length} ${examName} questions from Firestore...`
      });
      if (i + CHUNK_SIZE < docsToDelete.length) {
        await new Promise(r => setTimeout(r, 150));
      }
    }

    // 2. Process updates in chunks
    let updatedDocCount = 0;
    for (let i = 0; i < docsToUpdate.length; i += CHUNK_SIZE) {
      const chunk = docsToUpdate.slice(i, i + CHUNK_SIZE);
      const writeBatchInstance = writeBatch(db);
      for (const item of chunk) {
        const docRef = doc(db, 'question_bank', item.id);
        writeBatchInstance.set(docRef, sanitizeForFirestore({
          appearances: item.appearances,
          examHistory: item.examHistory,
          repeatCount: item.repeatCount,
          importanceLevel: item.importanceLevel,
          exam: item.primaryApp.exam,
          examFamily: item.primaryApp.examFamily || 'SSC',
          year: item.primaryApp.year || 2024,
          tier: item.primaryApp.tier || '',
          shift: item.primaryApp.shift || null,
          examDate: item.primaryApp.examDate || null,
          updatedAt: Date.now(),
        }), { merge: true });
      }
      await writeBatchInstance.commit();
      updatedDocCount += chunk.length;
      if (i + CHUNK_SIZE < docsToUpdate.length) {
        await new Promise(r => setTimeout(r, 150));
      }
    }

    // 3. Clean up pyq_import_batches matching examName
    onProgress?.({ current: 85, total: 100, stage: `Cleaning up import batch records for ${examName}...` });
    let deletedBatchesCount = 0;
    try {
      const batchCol = collection(db, 'pyq_import_batches');
      const batchSnap = await getDocs(batchCol);
      const batchDeletes: string[] = [];
      batchSnap.forEach(bSnap => {
        const bData = bSnap.data();
        if (bData && String(bData.exam || '').toLowerCase().includes(targetNorm)) {
          batchDeletes.push(bSnap.id);
        }
      });

      if (batchDeletes.length > 0) {
        const batchWrite = writeBatch(db);
        for (const bId of batchDeletes) {
          batchWrite.delete(doc(db, 'pyq_import_batches', bId));
        }
        await batchWrite.commit();
        deletedBatchesCount = batchDeletes.length;
      }
    } catch (bErr) {
      console.warn('Could not clean import batches:', bErr);
    }

    onProgress?.({
      current: 100,
      total: 100,
      stage: `Completed! Deleted ${deletedDocCount} questions, updated ${updatedDocCount}, and deleted ${deletedBatchesCount} batches.`
    });

    return {
      success: true,
      examTarget: examName,
      totalScanned: snapshot.size,
      deletedDocCount,
      updatedDocCount,
      deletedBatchesCount,
    };
  } catch (err: any) {
    console.error(`Error purging ${examName} questions:`, err);
    return {
      success: false,
      examTarget: examName,
      totalScanned: 0,
      deletedDocCount: 0,
      updatedDocCount: 0,
      deletedBatchesCount: 0,
      error: err?.message || 'Failed to purge exam questions.',
    };
  }
}

/**
 * Convenience helper to purge all uploaded SSC CPO questions specifically
 */
export async function purgeAllSscCpoQuestions(
  onProgress?: (progress: { current: number; total: number; stage: string }) => void
): Promise<PurgeExamResult> {
  return purgeQuestionsByExam('SSC CPO', onProgress);
}

// ============================================================================
// CANONICAL ADMIN QUESTION EDITING, AUDIT HISTORY, HIDE/RESTORE & ROLLBACK
// ============================================================================

const TRACKED_AUDIT_FIELDS: (keyof Question)[] = [
  'category',
  'wordOrPhrase',
  'question',
  'instruction',
  'options',
  'correctIndex',
  'meaning',
  'hindiMeaning',
  'correctAnswerMeaning',
  'correctAnswerHindi',
  'explanation',
  'mnemonic',
  'exampleSentence',
  'rootWordInfo',
  'optionDetails',
  'examFamily',
  'exam',
  'year',
  'tier',
  'shift',
  'repeatCount',
  'examHistory',
  'manuallyVerified',
  'isHidden',
  'hiddenReason',
];

function computeQuestionFieldDiff(
  prev: Partial<Question> | null | undefined,
  next: Partial<Question>
): {
  changedFields: string[];
  previousValues: Record<string, any>;
  updatedValues: Record<string, any>;
} {
  const changedFields: string[] = [];
  const previousValues: Record<string, any> = {};
  const updatedValues: Record<string, any> = {};

  for (const field of TRACKED_AUDIT_FIELDS) {
    const oldVal = prev ? (prev as any)[field] : undefined;
    const newVal = (next as any)[field];
    const oldNorm = JSON.stringify(oldVal ?? null);
    const newNorm = JSON.stringify(newVal ?? null);
    if (oldNorm !== newNorm) {
      changedFields.push(String(field));
      previousValues[String(field)] = oldVal === undefined ? null : oldVal;
      updatedValues[String(field)] = newVal === undefined ? null : newVal;
    }
  }

  return { changedFields, previousValues, updatedValues };
}

async function persistAuditHistoryEntry(entry: QuestionEditHistoryEntry, idToken: string): Promise<boolean> {
  const sanitizedEntry = sanitizeForFirestore(entry);
  try {
    const abortController = new AbortController();
    const timer = setTimeout(() => abortController.abort(), 10000);
    const res = await fetch('/api/admin/question-history', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${idToken}`,
      },
      body: JSON.stringify({ entry: sanitizedEntry }),
      signal: abortController.signal,
    });
    clearTimeout(timer);
    if (res.ok) {
      const ct = res.headers.get('content-type') || '';
      if (ct.includes('application/json')) {
        const json = await res.json().catch(() => ({}));
        if (json.success) return true;
      }
    }
  } catch {
    // Fallback to direct Firestore SDK (e.g. Capacitor native APK)
  }

  try {
    await withFirestoreTimeout(
      setDoc(doc(db, 'question_edit_history', entry.id), sanitizedEntry),
      12000,
      'Recording audit history'
    );
    return true;
  } catch (err) {
    console.warn('[Admin Audit] Failed to write question_edit_history entry:', err);
    return false;
  }
}

export interface SaveAdminQuestionEditParams {
  question: Question;
  previousQuestion?: Question | null;
  action?: QuestionEditHistoryEntry['action'];
  expectedUpdatedAt?: number;
  expectedEditVersion?: number;
  markManuallyVerified?: boolean;
  note?: string;
  skipConcurrencyCheck?: boolean;
}

export interface SaveAdminQuestionEditResult {
  success: boolean;
  savedQuestion?: Question;
  historyEntry?: QuestionEditHistoryEntry;
  conflict?: boolean;
  latestQuestion?: Question | null;
  error?: string;
}

/**
 * Authoritative Admin persistence for editing, verifying, hiding, restoring, or rolling back
 * ANY question (Firestore PYQ or bundled/generated override) in `question_bank/{id}`.
 *
 * Guarantees:
 * - Enforces authenticated admin account (`ADMIN_EMAIL`) + fresh Firebase ID token
 * - Checks optimistic concurrency against live Firestore doc before writing
 * - Waits for real Firestore server confirmation before returning `success: true`
 * - Appends an immutable diff record into `question_edit_history`
 */
export async function saveAdminQuestionEdit(
  params: SaveAdminQuestionEditParams
): Promise<SaveAdminQuestionEditResult> {
  const {
    question,
    previousQuestion,
    action = 'edit',
    expectedUpdatedAt,
    expectedEditVersion,
    markManuallyVerified,
    note,
    skipConcurrencyCheck = false,
  } = params;

  try {
    if (typeof (auth as any).authStateReady === 'function') {
      await (auth as any).authStateReady();
    }
  } catch {}

  const currentUser = auth.currentUser;
  if (!currentUser || !isUserAdmin(currentUser.email)) {
    return {
      success: false,
      error: `Unauthorized: Only the authorized admin (${ADMIN_EMAIL}) can edit questions.`,
    };
  }

  if (isFirestoreQuotaExhausted()) {
    return {
      success: false,
      error: 'Firestore daily write quota is temporarily exhausted. Please try again later.',
    };
  }

  const targetId = (question.canonicalQuestionId || question.id || '').trim();
  if (!targetId) {
    return { success: false, error: 'Missing stable question ID.' };
  }

  let idToken = '';
  try {
    idToken = await currentUser.getIdToken(true);
  } catch (err: any) {
    return { success: false, error: `Authentication token refresh failed: ${err?.message || 'Sign in again.'}` };
  }

  // 1. Optimistic concurrency check against live Firestore record
  let remoteDoc: Question | null = null;
  try {
    remoteDoc = await fetchCanonicalQuestionFromFirestore(targetId);
  } catch {}

  if (!skipConcurrencyCheck && remoteDoc) {
    const versionMismatch =
      typeof expectedEditVersion === 'number' &&
      typeof remoteDoc.editVersion === 'number' &&
      remoteDoc.editVersion !== expectedEditVersion;
    const timestampMismatch =
      typeof expectedUpdatedAt === 'number' &&
      typeof remoteDoc.updatedAt === 'number' &&
      remoteDoc.updatedAt > expectedUpdatedAt;

    if (versionMismatch || timestampMismatch) {
      return {
        success: false,
        conflict: true,
        latestQuestion: remoteDoc,
        error: `Conflict detected: This question was modified by ${remoteDoc.lastEditedBy || 'another admin session'} at ${new Date(remoteDoc.updatedAt || Date.now()).toLocaleTimeString()}. Reload the latest version before saving.`,
      };
    }
  }

  const baseline = remoteDoc || previousQuestion || null;
  const now = Date.now();
  const nextVersion = Math.max(baseline?.editVersion || 0, question.editVersion || 0) + 1;
  const isBundledOverride = Boolean(
    question.isBundledOverride || /^(?:syn|ant|ows|idm|first|ssc-top)-/i.test(targetId)
  );

  // Determine manual verification state (NEVER auto-verify unless explicitly requested)
  let nextManuallyVerified = Boolean(question.manuallyVerified);
  let nextManuallyVerifiedAt = question.manuallyVerifiedAt;
  let nextManuallyVerifiedBy = question.manuallyVerifiedBy;
  if (markManuallyVerified === true) {
    nextManuallyVerified = true;
    nextManuallyVerifiedAt = now;
    nextManuallyVerifiedBy = currentUser.email || ADMIN_EMAIL;
  } else if (markManuallyVerified === false) {
    nextManuallyVerified = false;
    nextManuallyVerifiedAt = undefined;
    nextManuallyVerifiedBy = undefined;
  }

  // Recompute examHistory & appearances cleanly while preserving secondary appearances & provenance
  const appearances: ExamAppearance[] = Array.isArray(question.appearances) && question.appearances.length > 0
    ? sortAppearances(question.appearances)
    : [{
        examFamily: question.examFamily || 'SSC',
        exam: question.exam || 'SSC CGL',
        year: question.year || 2024,
        tier: question.tier || '',
        shift: question.shift || null,
        examDate: question.examDate || null,
        questionNumber: question.questionNumber ?? null,
      }];

  const appearanceTags = appearances.map(a => formatExamTag(a.exam, a.year, a.tier)).filter(Boolean);
  const oldPrimaryTag = baseline
    ? formatExamTag(baseline.exam || 'SSC CGL', baseline.year || 2024, baseline.tier || '')
    : '';
  const newPrimaryTag = formatExamTag(question.exam || 'SSC CGL', question.year || 2024, question.tier || '');
  const primaryExamChanged = Boolean(
    baseline && (
      (baseline.exam || '') !== (question.exam || '') ||
      (baseline.year || 0) !== (question.year || 0) ||
      (baseline.tier || '') !== (question.tier || '')
    )
  );

  let examHistory: string[];
  if (Array.isArray(question.examHistory) && question.examHistory.length > 0) {
    if (primaryExamChanged) {
      // Replace stale primary tag while preserving all other secondary/historical provenance tags
      const preservedSecondary = question.examHistory.filter(
        tag => tag && tag !== oldPrimaryTag && tag !== newPrimaryTag
      );
      examHistory = Array.from(new Set([newPrimaryTag, ...appearanceTags, ...preservedSecondary].filter(Boolean)));
    } else {
      examHistory = Array.from(new Set([...question.examHistory, ...appearanceTags].filter(Boolean)));
    }
  } else {
    examHistory = Array.from(new Set([newPrimaryTag, ...appearanceTags].filter(Boolean)));
  }

  const repeatCount = typeof question.repeatCount === 'number' && question.repeatCount >= 1
    ? question.repeatCount
    : computeRepeatCount(appearances, 1);

  const fingerprint = computeQuestionFingerprint(
    question.category,
    question.wordOrPhrase,
    question.options,
    question.correctIndex,
    question.instruction || question.question
  );
  const identityKey = computeQuestionIdentityKey(
    question.category,
    question.wordOrPhrase,
    question.options,
    question.instruction || question.question
  );

  const candidateQuestion: Question = {
    ...question,
    id: targetId,
    canonicalQuestionId: targetId,
    fingerprint,
    identityKey,
    appearances,
    examHistory,
    repeatCount,
    importanceLevel: question.importanceLevel || computeImportanceLevel(repeatCount),
    isBundledOverride,
    manualOverride: true,
    manuallyVerified: nextManuallyVerified,
    manuallyVerifiedAt: nextManuallyVerifiedAt,
    manuallyVerifiedBy: nextManuallyVerifiedBy,
    lastEditedAt: now,
    lastEditedBy: currentUser.email || ADMIN_EMAIL,
    editVersion: nextVersion,
    createdAt: baseline?.createdAt || question.createdAt || now,
    updatedAt: now,
  };

  const { changedFields, previousValues, updatedValues } = computeQuestionFieldDiff(baseline, candidateQuestion);
  const existingOverrides = Array.isArray(baseline?.manualOverrides) ? baseline!.manualOverrides! : [];
  candidateQuestion.manualOverrides = Array.from(new Set([...existingOverrides, ...changedFields]));

  const firestorePayload = sanitizeForFirestore({
    id: candidateQuestion.id,
    canonicalQuestionId: candidateQuestion.canonicalQuestionId,
    category: candidateQuestion.category,
    wordOrPhrase: candidateQuestion.wordOrPhrase,
    question: candidateQuestion.question || null,
    instruction: candidateQuestion.instruction || '',
    options: candidateQuestion.options,
    correctIndex: candidateQuestion.correctIndex,
    meaning: candidateQuestion.meaning || '',
    hindiMeaning: candidateQuestion.hindiMeaning || '',
    correctAnswerMeaning: candidateQuestion.correctAnswerMeaning || '',
    correctAnswerHindi: candidateQuestion.correctAnswerHindi || '',
    exampleSentence: candidateQuestion.exampleSentence || '',
    mnemonic: candidateQuestion.mnemonic || '',
    rootWordInfo: candidateQuestion.rootWordInfo || '',
    explanation: candidateQuestion.explanation || '',
    optionDetails: Array.isArray(candidateQuestion.optionDetails) && candidateQuestion.optionDetails.length === 4
      ? candidateQuestion.optionDetails
      : null,
    ...(candidateQuestion.enrichment !== undefined
      ? { enrichment: candidateQuestion.enrichment }
      : (baseline?.enrichment !== undefined ? { enrichment: baseline.enrichment } : {})),
    fingerprint: candidateQuestion.fingerprint,
    identityKey: candidateQuestion.identityKey,
    appearances: candidateQuestion.appearances,
    examFamily: candidateQuestion.examFamily || 'SSC',
    exam: candidateQuestion.exam || 'SSC CGL',
    year: candidateQuestion.year || 2024,
    tier: candidateQuestion.tier || '',
    shift: candidateQuestion.shift ?? baseline?.shift ?? null,
    examDate: candidateQuestion.examDate ?? baseline?.examDate ?? null,
    questionNumber: candidateQuestion.questionNumber ?? baseline?.questionNumber ?? null,
    examHistory: candidateQuestion.examHistory,
    repeatCount: candidateQuestion.repeatCount,
    importanceLevel: candidateQuestion.importanceLevel,
    difficulty: candidateQuestion.difficulty || 'medium',
    isPYQ: candidateQuestion.isPYQ !== undefined ? candidateQuestion.isPYQ : !isBundledOverride,
    verified: candidateQuestion.verified !== undefined ? candidateQuestion.verified : true,
    sourceType: candidateQuestion.sourceType || (isBundledOverride ? 'generated_practice' : 'verified_pyq'),
    isBundledOverride,
    manualOverride: true,
    manualOverrides: candidateQuestion.manualOverrides,
    manuallyVerified: candidateQuestion.manuallyVerified || false,
    manuallyVerifiedAt: candidateQuestion.manuallyVerifiedAt ?? null,
    manuallyVerifiedBy: candidateQuestion.manuallyVerifiedBy ?? null,
    isHidden: candidateQuestion.isHidden || false,
    hiddenAt: candidateQuestion.hiddenAt ?? null,
    hiddenBy: candidateQuestion.hiddenBy ?? null,
    hiddenReason: candidateQuestion.hiddenReason ?? null,
    lastEditedAt: now,
    lastEditedBy: currentUser.email || ADMIN_EMAIL,
    editVersion: nextVersion,
    createdAt: candidateQuestion.createdAt,
    updatedAt: now,
  });

  // 2. Persist to Firestore question_bank/{id} using merge semantics (updateMask on REST, merge:true on SDK)
  // so every unedited Firestore field (e.g. sourceBatchId, legacy metadata) is strictly preserved.
  let persisted = false;
  let lastError = '';

  try {
    const abortController = new AbortController();
    const timer = setTimeout(() => abortController.abort(), 14000);
    const response = await fetch('/api/admin/publish-questions', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${idToken}`,
      },
      body: JSON.stringify({ merge: true, questions: [firestorePayload] }),
      signal: abortController.signal,
    });
    clearTimeout(timer);

    const contentType = response.headers.get('content-type') || '';
    const json = contentType.includes('application/json') ? await response.json().catch(() => ({})) : {};
    if (response.ok && json.success) {
      persisted = true;
    } else if (response.status === 401 || response.status === 403) {
      return { success: false, error: json.error || 'Permission denied by Firestore security rules.' };
    } else {
      lastError = json.error || `REST status ${response.status}`;
    }
  } catch (restErr: any) {
    lastError = restErr?.message || 'REST endpoint unavailable';
  }

  if (!persisted) {
    try {
      await withFirestoreTimeout(
        setDoc(doc(db, 'question_bank', targetId), firestorePayload, { merge: true }),
        15000,
        'Saving question to Firestore'
      );
      persisted = true;
    } catch (sdkErr: any) {
      return {
        success: false,
        error: sdkErr?.message || lastError || 'Failed to save changes to Firestore.',
      };
    }
  }

  // 3. Record immutable audit log in `question_edit_history`
  const historyEntry: QuestionEditHistoryEntry = {
    id: `hist_${targetId}_${now}_${Math.random().toString(36).slice(2, 6)}`,
    questionId: targetId,
    editedByUid: currentUser.uid,
    editedByEmail: currentUser.email || ADMIN_EMAIL,
    editedAt: now,
    action,
    changedFields,
    previousValues,
    updatedValues,
    previousVersion: baseline?.editVersion || 0,
    newVersion: nextVersion,
    note: note || undefined,
  };

  await persistAuditHistoryEntry(historyEntry, idToken);

  return {
    success: true,
    savedQuestion: candidateQuestion,
    historyEntry,
  };
}

export async function hideAdminQuestion(
  question: Question,
  reason?: string,
  expectedUpdatedAt?: number
): Promise<SaveAdminQuestionEditResult> {
  const now = Date.now();
  const email = auth.currentUser?.email || ADMIN_EMAIL;
  return saveAdminQuestionEdit({
    question: {
      ...question,
      isHidden: true,
      hiddenAt: now,
      hiddenBy: email,
      hiddenReason: reason?.trim() || 'Hidden by admin',
    },
    previousQuestion: question,
    action: 'hide',
    expectedUpdatedAt,
    note: reason?.trim() || 'Hidden from student sessions',
  });
}

export async function restoreAdminQuestion(
  question: Question,
  expectedUpdatedAt?: number
): Promise<SaveAdminQuestionEditResult> {
  return saveAdminQuestionEdit({
    question: {
      ...question,
      isHidden: false,
      hiddenAt: undefined,
      hiddenBy: undefined,
      hiddenReason: undefined,
    },
    previousQuestion: question,
    action: 'restore',
    expectedUpdatedAt,
    note: 'Restored to active student sessions',
  });
}

export async function permanentlyDeleteAdminQuestion(
  question: Question,
  linkedReportIds: string[] = []
): Promise<{ success: boolean; error?: string; action?: 'hidden' | 'deleted'; savedQuestion?: Question }> {
  const currentUser = auth.currentUser;
  if (!currentUser || !isUserAdmin(currentUser.email)) {
    return { success: false, error: `Unauthorized: Only ${ADMIN_EMAIL} can delete questions.` };
  }

  const targetId = (question.canonicalQuestionId || question.id || '').trim();
  if (!targetId) return { success: false, error: 'Missing question ID.' };

  let idToken = '';
  try {
    idToken = await currentUser.getIdToken(true);
  } catch (err: any) {
    return { success: false, error: err?.message || 'Auth token failed.' };
  }

  // If bundled question (generated pool or static SSC Top 100), persistently hide instead of deleting
  // so deleting the Firestore override never resurrects the unedited bundled copy.
  const isBundled = Boolean(question.isBundledOverride || /^(?:syn|ant|ows|idm|first|ssc-top)-/i.test(targetId));
  if (isBundled) {
    const hideRes = await hideAdminQuestion(question, 'Permanently removed bundled question by admin');
    if (hideRes.success && linkedReportIds.length > 0) {
      try {
        await fetch('/api/admin/resolve-reports', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${idToken}` },
          body: JSON.stringify({ reportIds: linkedReportIds, status: 'resolved', resolutionNotes: 'Bundled question permanently hidden by admin' }),
        });
      } catch {}
    }
    return {
      success: hideRes.success,
      error: hideRes.error,
      action: hideRes.success ? 'hidden' : undefined,
      savedQuestion: hideRes.savedQuestion,
    };
  }

  // Record audit history entry before permanent delete
  const now = Date.now();
  const deleteEntry: QuestionEditHistoryEntry = {
    id: `hist_${targetId}_${now}_del`,
    questionId: targetId,
    editedByUid: currentUser.uid,
    editedByEmail: currentUser.email || ADMIN_EMAIL,
    editedAt: now,
    action: 'delete',
    changedFields: ['deleted'],
    previousValues: {
      wordOrPhrase: question.wordOrPhrase,
      category: question.category,
      options: question.options,
      correctIndex: question.correctIndex,
      meaning: question.meaning || '',
      hindiMeaning: question.hindiMeaning || '',
    },
    updatedValues: { deleted: true },
    previousVersion: question.editVersion || 0,
    newVersion: (question.editVersion || 0) + 1,
    note: 'Permanently deleted by admin',
  };
  await persistAuditHistoryEntry(deleteEntry, idToken);

  const deleted = await deleteQuestionFromFirestore(targetId);
  if (!deleted) {
    return { success: false, error: 'Failed to delete question from Firestore. Verify admin authorization and network connection.' };
  }

  // Resolve any linked reports if provided
  if (linkedReportIds.length > 0) {
    try {
      await fetch('/api/admin/resolve-reports', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${idToken}` },
        body: JSON.stringify({ reportIds: linkedReportIds, status: 'resolved', resolutionNotes: 'Question deleted by admin' }),
      });
    } catch {}
  }

  return { success: true, action: 'deleted' };
}

/**
 * Fetch edit history entries for a specific question (newest first)
 */
export async function fetchQuestionEditHistory(questionId: string): Promise<QuestionEditHistoryEntry[]> {
  if (!questionId || isFirestoreQuotaExhausted()) return [];
  const currentUser = auth.currentUser;
  if (!currentUser || !isUserAdmin(currentUser.email)) return [];

  try {
    const qRef = query(
      collection(db, 'question_edit_history'),
      where('questionId', '==', questionId),
      limit(30)
    );
    const snap = await getDocs(qRef);
    const entries: QuestionEditHistoryEntry[] = [];
    snap.forEach(docSnap => {
      const d = docSnap.data() as QuestionEditHistoryEntry;
      if (d && d.questionId) {
        entries.push({ ...d, id: docSnap.id });
      }
    });
    entries.sort((a, b) => (b.editedAt || 0) - (a.editedAt || 0));
    return entries;
  } catch (err) {
    console.warn(`[Admin Audit] Could not fetch edit history for ${questionId}:`, err);
    return [];
  }
}

/**
 * Roll back a question to the state recorded BEFORE a specific history entry
 */
export async function rollbackAdminQuestionEdit(
  currentQuestion: Question,
  historyEntry: QuestionEditHistoryEntry
): Promise<SaveAdminQuestionEditResult> {
  if (!historyEntry?.previousValues || typeof historyEntry.previousValues !== 'object') {
    return { success: false, error: 'Selected history entry has no rollback snapshot.' };
  }

  const restoredQuestion: Question = { ...currentQuestion };
  for (const [key, prevVal] of Object.entries(historyEntry.previousValues)) {
    if (key === 'deleted') continue;
    (restoredQuestion as any)[key] = prevVal === null ? undefined : prevVal;
  }

  return saveAdminQuestionEdit({
    question: restoredQuestion,
    previousQuestion: currentQuestion,
    action: 'rollback',
    expectedUpdatedAt: currentQuestion.updatedAt,
    expectedEditVersion: currentQuestion.editVersion,
    note: `Rolled back edit ${historyEntry.id} (${new Date(historyEntry.editedAt).toLocaleString()})`,
  });
}


