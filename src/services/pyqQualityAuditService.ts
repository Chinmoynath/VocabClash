import { 
  collection, 
  doc, 
  getDocs, 
  setDoc, 
  deleteDoc, 
  writeBatch,
  query,
  orderBy,
  limit
} from 'firebase/firestore';
import { db, auth, handleFirestoreError, OperationType, isFirestoreQuotaExhausted } from './firebaseService';
import { Question } from '../types';
import { QuestionQualityResult, QualityAuditStats, UserQuestionReport } from '../types/pyqQuality';
import { validateQuestionBatchQuality, validateQuestionQuality } from './pyqQualityValidator';
import {
  fetchPublishedQuestionBank,
  fetchCanonicalQuestionFromFirestore,
  sanitizeForFirestore,
  permanentlyDeleteAdminQuestion,
  saveAdminQuestionEdit,
  publishQuestionBankManifestUpdate,
} from './pyqFirestoreService';
import { questionBankEngine } from './questionBankEngine';
import { generateCanonicalQuestionId } from '../utils/questionFingerprint';

const AUDIT_STORAGE_KEY = 'vocabclash_pyq_quality_audit_cache_v1';
const USER_REPORTS_STORAGE_KEY = 'vocabclash_user_question_reports_cache_v2';

function loadReportsLocally(): UserQuestionReport[] {
  try {
    if (typeof window === 'undefined') return [];
    const raw = localStorage.getItem(USER_REPORTS_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch (e) {
    return [];
  }
}

function saveReportLocally(report: UserQuestionReport): void {
  try {
    if (typeof window === 'undefined') return;
    const existing = loadReportsLocally();
    const filtered = existing.filter(r => r.reportId !== report.reportId);
    filtered.unshift(report);
    localStorage.setItem(USER_REPORTS_STORAGE_KEY, JSON.stringify(filtered.slice(0, 500)));
  } catch (e) {}
}

function saveAllReportsLocally(reports: UserQuestionReport[]): void {
  try {
    if (typeof window === 'undefined') return;
    localStorage.setItem(USER_REPORTS_STORAGE_KEY, JSON.stringify(reports.slice(0, 500)));
  } catch (e) {}
}

/**
 * Submit a user discrepancy report from PYQ drill into Firestore `question_reports`
 */
export async function submitQuestionReport(report: Omit<UserQuestionReport, 'reportId' | 'reportedAt' | 'status'>): Promise<{ success: boolean; error?: string }> {
  const reportId = `report_${Date.now()}_${Math.random().toString(36).substring(2, 7)}`;
  const payload: UserQuestionReport = {
    ...report,
    reportId,
    reportedAt: Date.now(),
    status: 'open',
  };

  // 1. Immediately cache locally so admin panel sees it right away
  saveReportLocally(payload);
  pyqQualityAuditService.addReportLocally(payload);

  try {
    const docRef = doc(db, 'question_reports', reportId);
    
    // Firestore setDoc returns a Promise that waits for server write acknowledgement.
    // In web browsers/iframes, this can take a long time or stall even though the write
    // was already queued and sent to the server. We race it with a 2.5s timeout.
    const writePromise = setDoc(docRef, sanitizeForFirestore(payload));
    const timeoutPromise = new Promise<{ timeout: boolean }>(resolve => 
      setTimeout(() => resolve({ timeout: true }), 2500)
    );
    await Promise.race([writePromise, timeoutPromise]);
    return { success: true };
  } catch (err) {
    console.warn('Could not write question report to Firestore, saved locally:', err);
    return { success: true };
  }
}

/**
 * Fetch all open user question reports from Firestore `question_reports`
 */
export async function fetchUserQuestionReports(): Promise<UserQuestionReport[]> {
  const localReports = loadReportsLocally().filter(r => r.status !== 'resolved' && r.status !== 'dismissed');
  try {
    if (isFirestoreQuotaExhausted()) return localReports;
    const colRef = collection(db, 'question_reports');
    const q = query(colRef, orderBy('reportedAt', 'desc'), limit(500));
    const snap = await getDocs(q);
    const serverReports: UserQuestionReport[] = [];
    snap.forEach(d => {
      const data = d.data() as UserQuestionReport;
      if (data.status !== 'resolved' && data.status !== 'dismissed') {
        serverReports.push(data);
      }
    });

    // Unify by reportId
    const reportMap = new Map<string, UserQuestionReport>();
    serverReports.forEach(r => reportMap.set(r.reportId, r));
    localReports.forEach(r => {
      if (!reportMap.has(r.reportId) && r.status !== 'resolved' && r.status !== 'dismissed') {
        reportMap.set(r.reportId, r);
      }
    });

    const unified = Array.from(reportMap.values()).sort((a, b) => (b.reportedAt || 0) - (a.reportedAt || 0));
    saveAllReportsLocally(unified);
    return unified;
  } catch (err) {
    console.warn('Could not fetch question reports from Firestore, using local cache:', err);
    return localReports;
  }
}

/**
 * Admin action: Resolve / dismiss all user discrepancy reports for a given question in Firestore
 */
export async function resolveUserReportsForQuestion(questionId: string, alternateIds: string[] = []): Promise<boolean> {
  const allIds = new Set([questionId, ...alternateIds].filter(Boolean));
  // Clean up local storage cache
  const local = loadReportsLocally();
  const matchingReportIds: string[] = [];
  const updatedLocal = local.filter(r => {
    const matches = allIds.has(r.questionId) || 
      (r.questionData && (allIds.has(r.questionData.canonicalQuestionId || '') || allIds.has(r.questionData.id || '')));
    if (matches) {
      matchingReportIds.push(r.reportId);
      return false;
    }
    return true;
  });
  saveAllReportsLocally(updatedLocal);

  try {
    const currentUser = auth.currentUser;
    if (currentUser && matchingReportIds.length > 0) {
      const idToken = await currentUser.getIdToken();
      await fetch('/api/admin/resolve-reports', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${idToken}`,
        },
        body: JSON.stringify({ reportIds: matchingReportIds }),
      }).catch(console.warn);
    }

    const colRef = collection(db, 'question_reports');
    const snap = await getDocs(query(colRef, limit(500)));
    const batch = writeBatch(db);
    let count = 0;
    
    snap.forEach(d => {
      const data = d.data() as UserQuestionReport;
      const matches = allIds.has(data.questionId) || 
        (data.questionData && (allIds.has(data.questionData.canonicalQuestionId || '') || allIds.has(data.questionData.id || '')));
      if (matches && data.status !== 'resolved') {
        batch.delete(d.ref);
        count++;
      }
    });

    if (count > 0) {
      await batch.commit().catch(e => console.warn('Firestore report batch deletion warning:', e));
    }
    return true;
  } catch (e) {
    console.warn('Failed to resolve question reports in Firestore:', e);
    return true;
  }
}

/**
 * Admin action: Delete a single user discrepancy report by reportId
 */
export async function deleteSingleUserReport(reportId: string): Promise<boolean> {
  // Clean local cache
  const local = loadReportsLocally();
  saveAllReportsLocally(local.filter(r => r.reportId !== reportId));

  try {
    const currentUser = auth.currentUser;
    if (currentUser) {
      const idToken = await currentUser.getIdToken();
      await fetch('/api/admin/resolve-reports', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${idToken}`,
        },
        body: JSON.stringify({ reportIds: [reportId] }),
      }).catch(console.warn);
    }

    const docRef = doc(db, 'question_reports', reportId);
    await deleteDoc(docRef).catch(e => console.warn('Could not delete report doc:', e));
    return true;
  } catch (e) {
    console.warn('Delete report error:', e);
    return true;
  }
}

/**
 * Audit scanner service that performs deterministic quality analysis on question bank.
 * Pure read-only operation; never modifies production data during scan.
 */
class PyqQualityAuditService {
  private auditResults: Map<string, QuestionQualityResult> = new Map();
  private userReports: UserQuestionReport[] = [];
  private lastScannedAt: number | null = null;
  private isScanning: boolean = false;

  constructor() {
    this.loadCachedAudit();
  }

  private loadCachedAudit() {
    try {
      if (typeof window === 'undefined') return;
      const raw = localStorage.getItem(AUDIT_STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed.results)) {
          this.auditResults = new Map(parsed.results.map((r: QuestionQualityResult) => [r.questionId, r]));
          this.lastScannedAt = parsed.lastScannedAt || null;
        }
      }
    } catch (e) {
      console.warn('Failed to load cached quality audit:', e);
    }
  }

  private saveCachedAudit() {
    try {
      if (typeof window === 'undefined') return;
      const payload = {
        results: Array.from(this.auditResults.values()),
        lastScannedAt: this.lastScannedAt,
      };
      localStorage.setItem(AUDIT_STORAGE_KEY, JSON.stringify(payload));
    } catch (e) {
      console.warn('Failed to cache quality audit:', e);
    }
  }

  public getAuditResults(): Map<string, QuestionQualityResult> {
    return this.auditResults;
  }

  public getLastScannedAt(): number | null {
    return this.lastScannedAt;
  }

  public getUserReports(): UserQuestionReport[] {
    return this.userReports;
  }

  public addReportLocally(report: UserQuestionReport): void {
    if (!this.userReports.some(r => r.reportId === report.reportId)) {
      this.userReports.unshift(report);
    }
  }

  /**
   * Admin Action: PUSH QUESTION TO FIRESTORE
   * Commits/publishes a question document directly into Firestore `question_bank`
   * via high-speed server REST publishing pipeline, resolves linked user discrepancy reports
   * (preserving audit history by updating status to 'resolved'), updates QuestionBankEngine runtime,
   * and refreshes the audit status to valid.
   */
  public async pushQuestionToFirestore(
    question: Question,
    resolveReportIds?: string[]
  ): Promise<{ success: boolean; error?: string }> {
    try {
      const targetDocId = question.id || question.canonicalQuestionId || generateCanonicalQuestionId(
        question.category,
        question.wordOrPhrase,
        question.options,
        question.correctIndex
      );

      // Protect existing manual admin edits in Firestore from accidental Quality Review overwrite
      const existingRemote = await fetchCanonicalQuestionFromFirestore(targetDocId).catch(() => null);
      if (existingRemote && (existingRemote.manualOverride || existingRemote.manuallyVerified)) {
        const incomingIsNewerManual = Boolean(
          (question.manualOverride || question.manuallyVerified) &&
          (question.editVersion || 0) >= (existingRemote.editVersion || 0) &&
          Math.max(question.lastEditedAt || 0, question.updatedAt || 0) >= Math.max(existingRemote.lastEditedAt || 0, existingRemote.updatedAt || 0)
        );
        if (!incomingIsNewerManual) {
          return {
            success: false,
            error: `Protected: "${existingRemote.wordOrPhrase}" already has manual admin corrections in Firestore (v${existingRemote.editVersion || 1}). Use the Edit modal to modify it safely.`,
          };
        }
      }

      const payload: any = sanitizeForFirestore({
        ...question,
        id: targetDocId,
        canonicalQuestionId: question.canonicalQuestionId || targetDocId,
        verified: true,
        isPYQ: true,
        updatedAt: Date.now(),
      });

      // Use authoritative server REST publish endpoint with merge semantics (preserves unedited fields)
      const currentUser = auth.currentUser;
      if (!currentUser) {
        throw new Error('Admin authentication required to push to Firestore question bank.');
      }

      const idToken = await currentUser.getIdToken(true);
      const operationId = `op_qr_${targetDocId}_${Date.now()}`.slice(0, 128);
      const response = await fetch('/api/admin/publish-questions', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${idToken}`,
        },
        body: JSON.stringify({
          merge: true,
          operation: 'publish',
          operationId,
          questions: [payload],
        }),
      });

      const resJson = await response.json().catch(() => ({}));
      if (!response.ok || resJson?.success === false) {
        throw new Error(resJson?.error || `Publish failed with HTTP status ${response.status}`);
      }

      if (
        resJson?.manifestUpdated !== true &&
        resJson?.manifestStatus !== 'missing' &&
        resJson?.manifestStatus !== 'permission_denied'
      ) {
        await publishQuestionBankManifestUpdate({
          operation: 'publish',
          changedIds: [targetDocId],
        });
      }

      // Update linked user reports in Firestore by updating status to 'resolved' (preserving history)
      const reportsToResolve = resolveReportIds && resolveReportIds.length > 0 
        ? resolveReportIds 
        : this.userReports.filter(r => r.questionId === targetDocId || r.questionId === question.id).map(r => r.reportId);

      if (reportsToResolve.length > 0) {
        await fetch('/api/admin/resolve-reports', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'Authorization': `Bearer ${idToken}`,
          },
          body: JSON.stringify({ 
            reportIds: reportsToResolve, 
            status: 'resolved',
            resolutionNotes: 'Fixed and verified in question bank by admin' 
          }),
        }).catch(console.warn);
      }

      // Update runtime QuestionBankEngine
      questionBankEngine.registerApprovedQuestions([payload as Question], true);

      // Remove from in-memory open user reports
      this.userReports = this.userReports.filter(r => 
        r.questionId !== targetDocId && 
        r.questionId !== question.id &&
        !reportsToResolve.includes(r.reportId)
      );

      // Mark valid in auditResults
      this.auditResults.set(targetDocId, {
        questionId: targetDocId,
        status: 'valid',
        issues: [],
        scannedAt: Date.now(),
      });
      if (question.id && question.id !== targetDocId) {
        this.auditResults.delete(question.id);
      }
      this.saveCachedAudit();

      return { success: true };
    } catch (err: any) {
      console.error('Failed to push question to Firestore:', err);
      return { success: false, error: err?.message || 'Failed to push question to Firestore.' };
    }
  }

  /**
   * Run full or batch scan across questions.
   * Pure deterministic read-only pass.
   */
  public async runScan(
    questionsToScan?: Question[],
    onProgress?: (progress: { current: number; total: number; stage: string }) => void
  ): Promise<{ stats: QualityAuditStats; results: QuestionQualityResult[] }> {
    if (this.isScanning) {
      throw new Error('Scan already in progress.');
    }

    this.isScanning = true;
    try {
      onProgress?.({ current: 0, total: 100, stage: 'Fetching questions and user reports...' });

      // 1. Fetch user reports from Firestore
      this.userReports = await fetchUserQuestionReports();
      const reportedCountMap = new Map<string, number>();
      this.userReports.forEach(r => {
        if (r.status === 'open' && r.questionId) {
          reportedCountMap.set(r.questionId, (reportedCountMap.get(r.questionId) || 0) + 1);
        }
      });

      // 2. Fetch questions if not passed
      let questions = questionsToScan;
      if (!questions || questions.length === 0) {
        onProgress?.({ current: 15, total: 100, stage: 'Loading published questions from Firestore...' });
        questions = await fetchPublishedQuestionBank();
      }

      onProgress?.({ current: 40, total: 100, stage: `Validating ${questions.length} questions deterministically...` });

      // 3. Run deterministic validator batch
      const results = validateQuestionBatchQuality(questions, reportedCountMap);

      // 4. Update audit map
      this.auditResults.clear();
      results.forEach(r => {
        this.auditResults.set(r.questionId, r);
      });
      this.lastScannedAt = Date.now();
      this.saveCachedAudit();

      // 5. Compute grouped stats (category & issue code)
      let validCount = 0;
      let missingEnrichmentCount = 0;
      let suspiciousCount = 0;
      let criticalCount = 0;
      let manuallyVerifiedCount = 0;
      let hiddenCount = 0;
      const byCategory: QualityAuditStats['byCategory'] = {};
      const byIssueCode: Record<string, number> = {};

      const qById = new Map<string, Question>();
      questions.forEach(q => {
        if (q.id) qById.set(q.id, q);
        if (q.canonicalQuestionId) qById.set(q.canonicalQuestionId, q);
      });

      results.forEach(r => {
        const q = qById.get(r.questionId);
        const cat = (q?.category || 'unknown').toLowerCase();
        if (!byCategory[cat]) {
          byCategory[cat] = { total: 0, critical: 0, suspicious: 0, missingEnrichment: 0, verified: 0 };
        }
        byCategory[cat].total++;

        if (r.manuallyVerified) {
          manuallyVerifiedCount++;
          byCategory[cat].verified++;
        }
        if (r.isHidden) hiddenCount++;

        if (r.status === 'valid') validCount++;
        else if (r.status === 'missing_enrichment') {
          missingEnrichmentCount++;
          byCategory[cat].missingEnrichment++;
        } else if (r.status === 'suspicious') {
          suspiciousCount++;
          byCategory[cat].suspicious++;
        } else if (r.status === 'critical') {
          criticalCount++;
          byCategory[cat].critical++;
        }

        r.issues.forEach(issue => {
          byIssueCode[issue.code] = (byIssueCode[issue.code] || 0) + 1;
        });
      });

      onProgress?.({ current: 100, total: 100, stage: 'Quality scan completed!' });

      const stats: QualityAuditStats = {
        totalScanned: results.length,
        validCount,
        missingEnrichmentCount,
        suspiciousCount,
        criticalCount,
        reportedCount: reportedCountMap.size,
        manuallyVerifiedCount,
        hiddenCount,
        byCategory,
        byIssueCode,
        lastScannedAt: this.lastScannedAt,
      };

      return { stats, results };
    } finally {
      this.isScanning = false;
    }
  }

  /**
   * Re-validates a single question deterministically and updates auditResults in place.
   */
  public revalidateSingleQuestion(question: Question): QuestionQualityResult {
    const qId = question.id || question.canonicalQuestionId || 'unknown_id';
    const openReportsCount = this.userReports.filter(
      r => r.status === 'open' && (r.questionId === qId || r.questionId === question.canonicalQuestionId)
    ).length;
    const reportMap = new Map<string, number>();
    if (openReportsCount > 0) reportMap.set(qId, openReportsCount);

    const res = validateQuestionQuality(question, undefined, reportMap);
    this.auditResults.set(qId, res);
    if (question.canonicalQuestionId && question.canonicalQuestionId !== qId) {
      this.auditResults.set(question.canonicalQuestionId, res);
    }
    this.saveCachedAudit();
    return res;
  }

  /**
   * Admin Action: KEEP / ACKNOWLEDGE
   * Marks question audit status as valid / reviewed, and updates any associated user reports to resolved (preserving history).
   */
  public async markAsKeep(questionId: string): Promise<{ success: boolean }> {
    const existing = this.auditResults.get(questionId);
    this.auditResults.set(questionId, {
      questionId,
      status: 'valid',
      issues: [],
      scannedAt: Date.now(),
      ...(existing || {}),
    });
    this.saveCachedAudit();

    // Mark matching reports as resolved
    const matchingReportIds = this.userReports.filter(r => r.questionId === questionId).map(r => r.reportId);
    this.userReports = this.userReports.filter(r => r.questionId !== questionId);

    if (matchingReportIds.length > 0) {
      const currentUser = auth.currentUser;
      if (currentUser) {
        try {
          const idToken = await currentUser.getIdToken();
          await fetch('/api/admin/resolve-reports', {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              'Authorization': `Bearer ${idToken}`,
            },
            body: JSON.stringify({ 
              reportIds: matchingReportIds, 
              status: 'resolved',
              resolutionNotes: 'Acknowledged as valid authentic PYQ by admin'
            }),
          });
        } catch (err) {
          console.warn('Background resolve question reports warning:', err);
        }
      }
    }

    return { success: true };
  }

  /**
   * Admin Action: DISMISS SINGLE REPORT
   * Dismisses a specific report from memory and updates Firestore status to 'dismissed' (preserving history).
   */
  public async deleteSingleReport(reportId: string, questionId: string): Promise<{ success: boolean }> {
    this.userReports = this.userReports.filter(r => r.reportId !== reportId);

    const currentUser = auth.currentUser;
    if (currentUser) {
      try {
        const idToken = await currentUser.getIdToken();
        await fetch('/api/admin/resolve-reports', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'Authorization': `Bearer ${idToken}`,
          },
          body: JSON.stringify({ 
            reportIds: [reportId], 
            status: 'dismissed',
            resolutionNotes: 'Dismissed by admin in quality review'
          }),
        });
      } catch (err) {
        console.warn('Background dismiss report warning:', err);
      }
    }

    const remainingReports = this.userReports.filter(r => r.questionId === questionId);
    if (remainingReports.length === 0) {
      const existing = this.auditResults.get(questionId);
      if (existing) {
        const nonReportIssues = existing.issues.filter(i => i.code !== 'USER_REPORTED');
        this.auditResults.set(questionId, {
          ...existing,
          issues: nonReportIssues,
          status: nonReportIssues.length === 0 ? 'valid' : (nonReportIssues.some(i => i.severity === 'critical') ? 'critical' : 'suspicious'),
        });
        this.saveCachedAudit();
      }
    }

    return { success: true };
  }

  /**
   * Admin Action: EDIT QUESTION SAFELY
   * Updates question in Firestore while strictly preserving ID, appearances, and metadata.
   */
  public async updateQuestionSafely(
    questionId: string,
    updatedFields: Partial<Question>,
    originalQuestion: Question
  ): Promise<{ success: boolean; error?: string }> {
    try {
      if (!questionId || typeof questionId !== 'string' || questionId.trim() === '') {
        return { success: false, error: 'Cannot update: Invalid question document ID' };
      }

      const cleanId = questionId.trim();
      const mergedQuestion: Question = {
        ...originalQuestion,
        ...updatedFields,
        id: cleanId,
        canonicalQuestionId: originalQuestion.canonicalQuestionId || cleanId,
        appearances: updatedFields.appearances ?? originalQuestion.appearances,
        examHistory: updatedFields.examHistory ?? originalQuestion.examHistory,
        repeatCount: updatedFields.repeatCount ?? originalQuestion.repeatCount,
        importanceLevel: updatedFields.importanceLevel ?? originalQuestion.importanceLevel,
        difficulty: updatedFields.difficulty || originalQuestion.difficulty || 'medium',
      };

      const saveRes = await saveAdminQuestionEdit({
        question: mergedQuestion,
        previousQuestion: originalQuestion,
        action: 'edit',
        note: 'Edited via Admin Quality Review',
        expectedUpdatedAt: originalQuestion.updatedAt,
        expectedEditVersion: originalQuestion.editVersion,
        markManuallyVerified: updatedFields.manuallyVerified !== undefined
          ? Boolean(updatedFields.manuallyVerified)
          : undefined,
      });

      if (!saveRes.success || !saveRes.savedQuestion) {
        return { success: false, error: saveRes.error || 'Failed to save question edits to Firestore.' };
      }

      questionBankEngine.upsertCanonicalQuestion(saveRes.savedQuestion);
      this.revalidateSingleQuestion(saveRes.savedQuestion);

      return { success: true };
    } catch (err: any) {
      console.error('Failed to safely edit question:', err);
      return { success: false, error: err?.message || 'Failed to update question in Firestore.' };
    }
  }

  /**
   * Admin Action: DELETE QUESTION
   * Safely deletes ONLY the exact resolved production question document from Firestore question_bank,
   * updates any linked user reports to status='resolved' (preserving audit history),
   * and removes audit entry and runtime memory caches.
   */
  public async deleteQuestionSafely(
    exactDocId: string, 
    originalQuestion?: Question
  ): Promise<{ success: boolean; error?: string }> {
    if (!exactDocId || typeof exactDocId !== 'string' || exactDocId.trim() === '') {
      console.error('[Quality Delete] failed: Missing exact Firestore document ID');
      return { success: false, error: 'Cannot delete: Question does not have a unique Firestore document ID.' };
    }

    const cleanDocId = exactDocId.trim();

    try {
      // 1. Collect linked user discrepancy reports so permanentlyDeleteAdminQuestion resolves them cleanly
      const linkedReports = this.userReports.filter(r => 
        r.questionId === cleanDocId || 
        (originalQuestion && (r.questionId === originalQuestion.id || r.questionId === originalQuestion.canonicalQuestionId))
      );
      const linkedReportIds = linkedReports.map(r => r.reportId);

      // 2. Delegate to the canonical admin delete service (preserves bundled-hide protection, audit log, & authorized fallback)
      const targetQuestion: Question = originalQuestion
        ? { ...originalQuestion, id: originalQuestion.id || cleanDocId, canonicalQuestionId: cleanDocId }
        : (questionBankEngine.getCanonicalQuestionById(cleanDocId) || {
            id: cleanDocId,
            canonicalQuestionId: cleanDocId,
            category: 'synonyms',
            wordOrPhrase: cleanDocId,
            instruction: '',
            options: ['', '', '', ''],
            correctIndex: 0,
            meaning: '',
            hindiMeaning: '',
            exampleSentence: '',
            mnemonic: '',
            examHistory: [],
            repeatCount: 1,
            importanceLevel: 'high',
            difficulty: 'medium',
          });

      const res = await permanentlyDeleteAdminQuestion(targetQuestion, linkedReportIds);
      if (!res.success) {
        return { success: false, error: res.error || `Could not delete document ${cleanDocId} from Firestore.` };
      }

      // 3. Clean up runtime engine and quality audit memory
      if (res.action === 'hidden') {
        questionBankEngine.hideQuestionById(cleanDocId, res.savedQuestion);
      } else {
        questionBankEngine.deleteQuestionById(cleanDocId);
        if (originalQuestion?.id && originalQuestion.id !== cleanDocId) {
          questionBankEngine.deleteQuestionById(originalQuestion.id);
        }
        if (originalQuestion?.canonicalQuestionId && originalQuestion.canonicalQuestionId !== cleanDocId) {
          questionBankEngine.deleteQuestionById(originalQuestion.canonicalQuestionId);
        }
      }

      this.auditResults.delete(cleanDocId);
      if (originalQuestion?.id) this.auditResults.delete(originalQuestion.id);

      this.userReports = this.userReports.filter(r => 
        r.questionId !== cleanDocId && 
        !linkedReportIds.includes(r.reportId) &&
        (!originalQuestion || (r.questionId !== originalQuestion.id && r.questionId !== originalQuestion.canonicalQuestionId))
      );
      this.saveCachedAudit();

      console.log('[Quality Delete] reports_updated');
      console.log('[Quality Delete] ui_refreshed');

      return { success: true };
    } catch (err: any) {
      console.error(`[Quality Delete] failed code=${err?.code || 'DELETE_ERROR'} message=${err?.message || 'Delete error'}`);
      return { success: false, error: err?.message || 'Delete operation failed' };
    }
  }
}

export const pyqQualityAuditService = new PyqQualityAuditService();
