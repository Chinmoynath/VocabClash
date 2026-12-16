import { collection, doc, getDoc, getDocs, limit, query, setDoc } from 'firebase/firestore';
import {
  auth,
  db,
  handleFirestoreError,
  isActiveAuthenticatedOwner,
  isFirestorePermissionDeniedError,
  isFirestoreQuotaExhausted,
  OperationType,
  sanitizeForFirestore,
} from './firebaseService';
import { QuestionCategory } from '../types';
import {
  buildTop100CollectionKey,
  TOP100_MAX_ITEMS,
  Top100ExamGroupId,
} from './top100Service';

export type Top100LearningMode = 'revision' | 'practice';

export interface Top100CollectionProgress {
  collectionKey: string;
  examGroup: Top100ExamGroupId;
  subExam: string;
  category: QuestionCategory;
  attemptedIds: string[];
  correctIds: string[];
  incorrectIds: string[];
  masteredIds: string[];
  revisionCursorIndex: number;
  practiceCursorIndex: number;
  lastMode: Top100LearningMode;
  totalAttemptsCount: number;
  totalCorrectAnswers: number;
  totalIncorrectAnswers: number;
  completedBatches: number;
  collectionCompletedAt: number | null;
  updatedAt: number;
}

export interface Top100ProgressSummary {
  totalAvailable: number;
  attemptedCount: number;
  correctCount: number;
  incorrectCount: number;
  accuracyPercent: number;
  masteredCount: number;
  remainingCount: number;
  completionPercent: number;
}

const LOCAL_STORAGE_PREFIX = 'vocabclash_top100_progress_v1_';

function getLocalStorageKey(uid?: string | null): string {
  if (!uid || uid === 'default_user' || uid.startsWith('guest_')) {
    return `${LOCAL_STORAGE_PREFIX}guest`;
  }
  return `${LOCAL_STORAGE_PREFIX}${uid}`;
}

function isValidAuthenticatedUid(uid?: string | null): uid is string {
  return Boolean(uid && uid !== 'default_user' && !uid.startsWith('guest_'));
}

function uniqueBoundedIds(ids: unknown): string[] {
  if (!Array.isArray(ids)) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const id of ids) {
    if (typeof id === 'string' && id.trim().length > 0 && !seen.has(id)) {
      seen.add(id);
      out.push(id);
      if (out.length >= TOP100_MAX_ITEMS) break;
    }
  }
  return out;
}

export function createEmptyTop100Progress(
  examGroup: Top100ExamGroupId,
  subExam: string,
  category: QuestionCategory
): Top100CollectionProgress {
  const cleanSub = subExam || 'ALL';
  return {
    collectionKey: buildTop100CollectionKey(examGroup, cleanSub, category),
    examGroup,
    subExam: cleanSub,
    category,
    attemptedIds: [],
    correctIds: [],
    incorrectIds: [],
    masteredIds: [],
    revisionCursorIndex: 0,
    practiceCursorIndex: 0,
    lastMode: 'revision',
    totalAttemptsCount: 0,
    totalCorrectAnswers: 0,
    totalIncorrectAnswers: 0,
    completedBatches: 0,
    collectionCompletedAt: null,
    updatedAt: 0,
  };
}

function sanitizeProgressRecord(
  raw: any,
  examGroup: Top100ExamGroupId,
  subExam: string,
  category: QuestionCategory
): Top100CollectionProgress {
  const base = createEmptyTop100Progress(examGroup, subExam, category);
  if (!raw || typeof raw !== 'object') return base;

  const attemptedIds = uniqueBoundedIds(raw.attemptedIds);
  const correctIds = uniqueBoundedIds(raw.correctIds);
  const incorrectIds = uniqueBoundedIds(raw.incorrectIds);
  const masteredIds = uniqueBoundedIds(raw.masteredIds);

  return {
    ...base,
    attemptedIds,
    correctIds,
    incorrectIds,
    masteredIds,
    revisionCursorIndex:
      typeof raw.revisionCursorIndex === 'number' && raw.revisionCursorIndex >= 0
        ? Math.floor(raw.revisionCursorIndex)
        : 0,
    practiceCursorIndex:
      typeof raw.practiceCursorIndex === 'number' && raw.practiceCursorIndex >= 0
        ? Math.floor(raw.practiceCursorIndex)
        : 0,
    lastMode: raw.lastMode === 'practice' ? 'practice' : 'revision',
    totalAttemptsCount:
      typeof raw.totalAttemptsCount === 'number' && raw.totalAttemptsCount >= 0
        ? Math.floor(raw.totalAttemptsCount)
        : attemptedIds.length,
    totalCorrectAnswers:
      typeof raw.totalCorrectAnswers === 'number' && raw.totalCorrectAnswers >= 0
        ? Math.floor(raw.totalCorrectAnswers)
        : correctIds.length,
    totalIncorrectAnswers:
      typeof raw.totalIncorrectAnswers === 'number' && raw.totalIncorrectAnswers >= 0
        ? Math.floor(raw.totalIncorrectAnswers)
        : incorrectIds.length,
    completedBatches:
      typeof raw.completedBatches === 'number' && raw.completedBatches >= 0
        ? Math.floor(raw.completedBatches)
        : 0,
    collectionCompletedAt:
      typeof raw.collectionCompletedAt === 'number' && raw.collectionCompletedAt > 0
        ? raw.collectionCompletedAt
        : null,
    updatedAt: typeof raw.updatedAt === 'number' && raw.updatedAt > 0 ? raw.updatedAt : 0,
  };
}

/**
 * Computes accurate collection progress metrics scoped strictly to the current curated question IDs.
 */
export function computeTop100ProgressSummary(
  progress: Top100CollectionProgress,
  curatedQuestionIds: string[]
): Top100ProgressSummary {
  const totalAvailable = curatedQuestionIds.length;
  if (totalAvailable === 0) {
    return {
      totalAvailable: 0,
      attemptedCount: 0,
      correctCount: 0,
      incorrectCount: 0,
      accuracyPercent: 0,
      masteredCount: 0,
      remainingCount: 0,
      completionPercent: 0,
    };
  }

  const validSet = new Set(curatedQuestionIds);
  const attemptedCount = progress.attemptedIds.filter((id) => validSet.has(id)).length;
  const correctCount = progress.correctIds.filter((id) => validSet.has(id)).length;
  const incorrectCount = progress.incorrectIds.filter((id) => validSet.has(id)).length;
  const masteredCount = progress.masteredIds.filter((id) => validSet.has(id)).length;
  const remainingCount = Math.max(0, totalAvailable - attemptedCount);
  const answeredTotal = correctCount + incorrectCount;
  const accuracyPercent =
    answeredTotal > 0 ? Math.round((correctCount / answeredTotal) * 100) : 0;
  const completionPercent = Math.min(100, Math.round((attemptedCount / totalAvailable) * 100));

  return {
    totalAvailable,
    attemptedCount,
    correctCount,
    incorrectCount,
    accuracyPercent,
    masteredCount,
    remainingCount,
    completionPercent,
  };
}

class Top100ProgressService {
  // Map<userScopeKey, Map<collectionKey, Top100CollectionProgress>>
  private memoryCache = new Map<string, Map<string, Top100CollectionProgress>>();
  private cloudHydratedUids = new Set<string>();
  private inflightHydrations = new Map<string, Promise<void>>();

  private getScopeKey(uid?: string | null): string {
    return isValidAuthenticatedUid(uid) ? uid : 'guest';
  }

  private getUserMap(uid?: string | null): Map<string, Top100CollectionProgress> {
    const scope = this.getScopeKey(uid);
    let map = this.memoryCache.get(scope);
    if (!map) {
      map = this.loadLocalMap(uid);
      this.memoryCache.set(scope, map);
    }
    return map;
  }

  private loadLocalMap(uid?: string | null): Map<string, Top100CollectionProgress> {
    const map = new Map<string, Top100CollectionProgress>();
    if (typeof window === 'undefined') return map;
    try {
      const raw = window.localStorage.getItem(getLocalStorageKey(uid));
      if (!raw) return map;
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed === 'object') {
        for (const [key, val] of Object.entries(parsed)) {
          const rec = val as Partial<Top100CollectionProgress>;
          if (rec && rec.examGroup && rec.category) {
            map.set(
              key,
              sanitizeProgressRecord(rec, rec.examGroup, rec.subExam || 'ALL', rec.category)
            );
          }
        }
      }
    } catch {
      // Ignore storage errors
    }
    return map;
  }

  private saveLocalMap(uid?: string | null): void {
    if (typeof window === 'undefined') return;
    try {
      const map = this.getUserMap(uid);
      const serialized: Record<string, Top100CollectionProgress> = {};
      map.forEach((value, key) => {
        serialized[key] = value;
      });
      window.localStorage.setItem(getLocalStorageKey(uid), JSON.stringify(serialized));
    } catch {
      // Ignore storage quota errors
    }
  }

  /**
   * Hydrates all saved Top 100 progress docs for an authenticated user once per session
   * (bounded to 60 docs — single lightweight subcollection read, zero full-bank reads).
   */
  public async hydrateUserProgress(uid?: string | null): Promise<void> {
    if (!isActiveAuthenticatedOwner(uid) || !db || isFirestoreQuotaExhausted()) {
      return;
    }
    if (this.cloudHydratedUids.has(uid)) {
      return;
    }
    const existing = this.inflightHydrations.get(uid);
    if (existing) {
      return existing;
    }

    const promise = (async () => {
      const path = `users/${uid}/top100_progress`;
      try {
        if (!isActiveAuthenticatedOwner(uid)) return;
        const colRef = collection(db, 'users', uid, 'top100_progress');
        const snap = await getDocs(query(colRef, limit(60)));
        if (auth.currentUser?.uid !== uid) return;
        const map = this.getUserMap(uid);

        snap.forEach((docSnap) => {
          const data = docSnap.data() as Partial<Top100CollectionProgress>;
          if (!data?.examGroup || !data?.category) return;
          const sanitized = sanitizeProgressRecord(
            data,
            data.examGroup,
            data.subExam || 'ALL',
            data.category
          );
          const localExisting = map.get(sanitized.collectionKey);
          if (!localExisting || sanitized.updatedAt >= localExisting.updatedAt) {
            map.set(sanitized.collectionKey, sanitized);
          }
        });

        this.saveLocalMap(uid);
        this.cloudHydratedUids.add(uid);
      } catch (err) {
        if (!isActiveAuthenticatedOwner(uid) && isFirestorePermissionDeniedError(err)) {
          return;
        }
        handleFirestoreError(err, OperationType.LIST, path);
      } finally {
        this.inflightHydrations.delete(uid);
      }
    })();

    this.inflightHydrations.set(uid, promise);
    return promise;
  }

  /**
   * Synchronous read from hydrated memory/local cache (instant UI rendering).
   */
  public getProgressSync(
    uid: string | null | undefined,
    examGroup: Top100ExamGroupId,
    subExam: string,
    category: QuestionCategory
  ): Top100CollectionProgress {
    const cleanSub = subExam || 'ALL';
    const key = buildTop100CollectionKey(examGroup, cleanSub, category);
    const map = this.getUserMap(uid);
    return map.get(key) || createEmptyTop100Progress(examGroup, cleanSub, category);
  }

  /**
   * Fetches progress for a specific collection (checks Firestore if not yet hydrated).
   */
  public async fetchCollectionProgress(
    uid: string | null | undefined,
    examGroup: Top100ExamGroupId,
    subExam: string,
    category: QuestionCategory
  ): Promise<Top100CollectionProgress> {
    const cleanSub = subExam || 'ALL';
    const key = buildTop100CollectionKey(examGroup, cleanSub, category);
    const map = this.getUserMap(uid);

    if (isActiveAuthenticatedOwner(uid) && !this.cloudHydratedUids.has(uid) && db && !isFirestoreQuotaExhausted()) {
      const path = `users/${uid}/top100_progress/${key}`;
      try {
        const ref = doc(db, 'users', uid, 'top100_progress', key);
        const snap = await getDoc(ref);
        if (auth.currentUser?.uid === uid && snap.exists()) {
          const cloud = sanitizeProgressRecord(snap.data(), examGroup, cleanSub, category);
          const local = map.get(key);
          if (!local || cloud.updatedAt >= local.updatedAt) {
            map.set(key, cloud);
            this.saveLocalMap(uid);
          }
        }
      } catch (err) {
        if (!isActiveAuthenticatedOwner(uid) && isFirestorePermissionDeniedError(err)) {
          return map.get(key) || createEmptyTop100Progress(examGroup, cleanSub, category);
        }
        handleFirestoreError(err, OperationType.GET, path);
      }
    }

    return map.get(key) || createEmptyTop100Progress(examGroup, cleanSub, category);
  }

  public async saveCollectionProgress(
    uid: string | null | undefined,
    progress: Top100CollectionProgress
  ): Promise<Top100CollectionProgress> {
    const updated: Top100CollectionProgress = {
      ...progress,
      updatedAt: Date.now(),
    };

    const map = this.getUserMap(uid);
    map.set(updated.collectionKey, updated);
    this.saveLocalMap(uid);

    if (isActiveAuthenticatedOwner(uid) && db && !isFirestoreQuotaExhausted()) {
      const path = `users/${uid}/top100_progress/${updated.collectionKey}`;
      try {
        const ref = doc(db, 'users', uid, 'top100_progress', updated.collectionKey);
        await setDoc(ref, sanitizeForFirestore(updated), { merge: true });
      } catch (err) {
        if (!isActiveAuthenticatedOwner(uid) && isFirestorePermissionDeniedError(err)) {
          return updated;
        }
        handleFirestoreError(err, OperationType.WRITE, path);
      }
    }

    return updated;
  }

  /**
   * Records a Practice Mode MCQ answer.
   * Updates attempted/correct/incorrect sets and advances the practice cursor.
   * Does NOT mark a question as mastered merely from viewing an explanation;
   * answering correctly adds to `correctIds` (and removes from `incorrectIds`).
   */
  public async recordPracticeAnswer(params: {
    uid: string | null | undefined;
    examGroup: Top100ExamGroupId;
    subExam: string;
    category: QuestionCategory;
    questionId: string;
    isCorrect: boolean;
    nextPracticeIndex?: number;
    curatedQuestionIds: string[];
  }): Promise<{ progress: Top100CollectionProgress; justCompletedCollection: boolean }> {
    const current = this.getProgressSync(
      params.uid,
      params.examGroup,
      params.subExam,
      params.category
    );

    const attempted = new Set(current.attemptedIds);
    const correct = new Set(current.correctIds);
    const incorrect = new Set(current.incorrectIds);
    const mastered = new Set(current.masteredIds);

    attempted.add(params.questionId);
    if (params.isCorrect) {
      correct.add(params.questionId);
      incorrect.delete(params.questionId);
    } else {
      incorrect.add(params.questionId);
      correct.delete(params.questionId);
      mastered.delete(params.questionId);
    }

    const validSet = new Set(params.curatedQuestionIds);
    const attemptedValidCount = Array.from(attempted).filter((id) => validSet.has(id)).length;
    const isNowComplete =
      params.curatedQuestionIds.length > 0 && attemptedValidCount >= params.curatedQuestionIds.length;
    const justCompletedCollection = isNowComplete && !current.collectionCompletedAt;

    const nextProgress: Top100CollectionProgress = {
      ...current,
      attemptedIds: Array.from(attempted).slice(0, TOP100_MAX_ITEMS),
      correctIds: Array.from(correct).slice(0, TOP100_MAX_ITEMS),
      incorrectIds: Array.from(incorrect).slice(0, TOP100_MAX_ITEMS),
      masteredIds: Array.from(mastered).slice(0, TOP100_MAX_ITEMS),
      practiceCursorIndex:
        typeof params.nextPracticeIndex === 'number'
          ? Math.max(0, Math.min(params.curatedQuestionIds.length, params.nextPracticeIndex))
          : current.practiceCursorIndex,
      lastMode: 'practice',
      totalAttemptsCount: current.totalAttemptsCount + 1,
      totalCorrectAnswers: current.totalCorrectAnswers + (params.isCorrect ? 1 : 0),
      totalIncorrectAnswers: current.totalIncorrectAnswers + (params.isCorrect ? 0 : 1),
      collectionCompletedAt: isNowComplete
        ? current.collectionCompletedAt || Date.now()
        : current.collectionCompletedAt,
      updatedAt: Date.now(),
    };

    const saved = await this.saveCollectionProgress(params.uid, nextProgress);
    return { progress: saved, justCompletedCollection };
  }

  /**
   * Explicitly toggles mastery for a question (user-initiated "Mark as Mastered" action).
   * Viewing an explanation alone NEVER invokes this method.
   */
  public async toggleMastered(params: {
    uid: string | null | undefined;
    examGroup: Top100ExamGroupId;
    subExam: string;
    category: QuestionCategory;
    questionId: string;
    forceValue?: boolean;
  }): Promise<Top100CollectionProgress> {
    const current = this.getProgressSync(
      params.uid,
      params.examGroup,
      params.subExam,
      params.category
    );
    const mastered = new Set(current.masteredIds);
    const shouldMaster =
      typeof params.forceValue === 'boolean' ? params.forceValue : !mastered.has(params.questionId);

    if (shouldMaster) {
      mastered.add(params.questionId);
    } else {
      mastered.delete(params.questionId);
    }

    return this.saveCollectionProgress(params.uid, {
      ...current,
      masteredIds: Array.from(mastered).slice(0, TOP100_MAX_ITEMS),
      updatedAt: Date.now(),
    });
  }

  /**
   * Persists the user's current Revision Mode position without marking any word as mastered.
   */
  public async updateRevisionCursor(params: {
    uid: string | null | undefined;
    examGroup: Top100ExamGroupId;
    subExam: string;
    category: QuestionCategory;
    cursorIndex: number;
  }): Promise<Top100CollectionProgress> {
    const current = this.getProgressSync(
      params.uid,
      params.examGroup,
      params.subExam,
      params.category
    );
    const safeIdx = Math.max(0, Math.floor(params.cursorIndex));
    if (current.revisionCursorIndex === safeIdx && current.lastMode === 'revision' && current.updatedAt > 0) {
      return current;
    }
    return this.saveCollectionProgress(params.uid, {
      ...current,
      revisionCursorIndex: safeIdx,
      lastMode: 'revision',
      updatedAt: Date.now(),
    });
  }

  /**
   * Records completion of a 10-question practice batch.
   */
  public async recordBatchCompleted(params: {
    uid: string | null | undefined;
    examGroup: Top100ExamGroupId;
    subExam: string;
    category: QuestionCategory;
  }): Promise<Top100CollectionProgress> {
    const current = this.getProgressSync(
      params.uid,
      params.examGroup,
      params.subExam,
      params.category
    );
    return this.saveCollectionProgress(params.uid, {
      ...current,
      completedBatches: current.completedBatches + 1,
      lastMode: 'practice',
      updatedAt: Date.now(),
    });
  }

  /**
   * Restarts Practice Mode progress for a collection while preserving explicit Revision mastered words.
   */
  public async restartPractice(params: {
    uid: string | null | undefined;
    examGroup: Top100ExamGroupId;
    subExam: string;
    category: QuestionCategory;
  }): Promise<Top100CollectionProgress> {
    const current = this.getProgressSync(
      params.uid,
      params.examGroup,
      params.subExam,
      params.category
    );
    return this.saveCollectionProgress(params.uid, {
      ...current,
      attemptedIds: [],
      correctIds: [],
      incorrectIds: [],
      practiceCursorIndex: 0,
      completedBatches: 0,
      collectionCompletedAt: null,
      lastMode: 'practice',
      updatedAt: Date.now(),
    });
  }

  /**
   * Clears in-memory hydration markers when a user signs out.
   */
  public handleSignOut(): void {
    this.cloudHydratedUids.clear();
    this.inflightHydrations.clear();
    this.memoryCache.clear();
  }
}

export const top100ProgressService = new Top100ProgressService();
