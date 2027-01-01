/**
 * Shareable 5-Question Vocab Challenge Service
 *
 * Strictly cache-only & zero extra Firestore collections/reads/writes:
 * - Supports validated exact canonical question ID tokens (`ids-<base64url>`)
 *   and deterministic seed tokens (`seed-<slug>`).
 * - Guarantees identical 5 verified PYQs in identical order for every visitor to the same link.
 * - NEVER silently substitutes different questions when an ID is missing, deleted, or hidden.
 * - Reuses existing GA4 dispatcher (`trackEvent`) with zero PII or raw question text,
 *   while preserving allowlisted UTM attribution params.
 */

import { Question } from '../types';
import { trackEvent } from './analyticsService';

export const SHAREABLE_CHALLENGE_COUNT = 5;
export const CHALLENGE_BASE_URL = 'https://www.vocabclash.in';

export type ChallengeTokenType = 'ids' | 'seed';

export interface ParsedChallengeToken {
  raw: string;
  type: ChallengeTokenType;
  questionIds?: string[];
  seed?: string;
}

export interface SafeUtmParams {
  utm_source?: string;
  utm_medium?: string;
  utm_campaign?: string;
  utm_content?: string;
  utm_term?: string;
}

export type ResolvedChallengeStatus =
  | 'ready'
  | 'partial'
  | 'unavailable'
  | 'invalid';

export interface ResolvedShareableChallenge {
  status: ResolvedChallengeStatus;
  token: string;
  tokenType: ChallengeTokenType | 'invalid';
  expectedCount: number;
  questions: Question[];
  missingIds: string[];
  reason?:
    | 'invalid_token'
    | 'no_verified_pool'
    | 'all_missing_or_hidden'
    | 'some_missing_or_hidden';
}

const TOKEN_SAFE_REGEX = /^[A-Za-z0-9_-]{3,512}$/;
const SEED_SAFE_REGEX = /^[A-Za-z0-9_-]{1,64}$/;
const QUESTION_ID_SAFE_REGEX = /^[A-Za-z0-9._:@/-]{1,96}$/;
const ALLOWED_UTM_KEYS: (keyof SafeUtmParams)[] = [
  'utm_source',
  'utm_medium',
  'utm_campaign',
  'utm_content',
  'utm_term',
];
const CHALLENGE_SESSION_STORAGE_PREFIX = 'vocabclash_share_challenge_state_v1_';

function toBase64Url(input: string): string {
  const bytes = new TextEncoder().encode(input);
  let binary = '';
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  const b64 =
    typeof btoa === 'function'
      ? btoa(binary)
      : Buffer.from(bytes).toString('base64');
  return b64.replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function fromBase64Url(input: string): string | null {
  try {
    const padded = input
      .replace(/-/g, '+')
      .replace(/_/g, '/')
      .padEnd(Math.ceil(input.length / 4) * 4, '=');
    if (typeof atob === 'function') {
      const binary = atob(padded);
      const bytes = new Uint8Array(binary.length);
      for (let i = 0; i < binary.length; i++) {
        bytes[i] = binary.charCodeAt(i);
      }
      return new TextDecoder().decode(bytes);
    }
    return Buffer.from(padded, 'base64').toString('utf8');
  } catch {
    return null;
  }
}

/**
 * Deterministic 32-bit FNV-1a hash used for seeded PRNG.
 */
function hashStringToUint32(str: string): number {
  let hash = 0x811c9dc5;
  for (let i = 0; i < str.length; i++) {
    hash ^= str.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return hash >>> 0;
}

/**
 * Deterministic Mulberry32 PRNG.
 */
function createSeededRng(seedInt: number): () => number {
  let state = seedInt >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Strict eligibility check: only genuine verified PYQs that are visible (not hidden).
 */
export function isEligibleVerifiedChallengeQuestion(q?: Question | null): q is Question {
  if (!q || !q.id || q.isHidden) return false;
  if (!Array.isArray(q.options) || q.options.length < 4) return false;
  if (typeof q.correctIndex !== 'number' || q.correctIndex < 0 || q.correctIndex >= q.options.length) {
    return false;
  }
  if (!q.wordOrPhrase || typeof q.wordOrPhrase !== 'string' || !q.wordOrPhrase.trim()) {
    return false;
  }
  if (q.sourceType === 'generated_practice') return false;
  return q.sourceType === 'verified_pyq' || q.verified === true || q.isPYQ === true;
}

/**
 * Extracts and validates the challenge token from URL pathname or hash.
 */
export function extractChallengeTokenFromLocation(
  pathname: string = '',
  hash: string = ''
): string | null {
  const pathMatch = pathname.match(/^\/challenge\/([^/?#]+)\/?$/i);
  if (pathMatch && pathMatch[1]) {
    try {
      return decodeURIComponent(pathMatch[1]).trim();
    } catch {
      return pathMatch[1].trim();
    }
  }
  const hashMatch = hash.match(/^#\/challenge\/([^/?#]+)\/?$/i);
  if (hashMatch && hashMatch[1]) {
    try {
      return decodeURIComponent(hashMatch[1]).trim();
    } catch {
      return hashMatch[1].trim();
    }
  }
  return null;
}

/**
 * Allowlists and sanitizes UTM attribution parameters (never allows emails/PII).
 */
export function extractSafeUtmParams(search: string = ''): SafeUtmParams {
  const out: SafeUtmParams = {};
  if (!search) return out;
  try {
    const params = new URLSearchParams(search.startsWith('?') ? search : `?${search}`);
    for (const key of ALLOWED_UTM_KEYS) {
      const rawVal = params.get(key);
      if (!rawVal) continue;
      const trimmed = rawVal.trim().slice(0, 64);
      if (!trimmed) continue;
      if (trimmed.includes('@') && trimmed.includes('.')) continue;
      if (!/^[A-Za-z0-9._-]+$/.test(trimmed)) continue;
      out[key] = trimmed;
    }
  } catch {
    // ignore invalid query strings
  }
  return out;
}

/**
 * Parses and strictly validates a shareable challenge token.
 */
export function parseChallengeToken(rawToken?: string | null): ParsedChallengeToken | null {
  if (!rawToken || typeof rawToken !== 'string') return null;
  const trimmed = rawToken.trim();
  if (!TOKEN_SAFE_REGEX.test(trimmed)) return null;

  if (trimmed.startsWith('ids-')) {
    const encoded = trimmed.slice(4);
    if (!encoded) return null;
    const decoded = fromBase64Url(encoded);
    if (!decoded) return null;
    const parts = decoded.split('\n').map(s => s.trim()).filter(Boolean);
    if (parts.length !== SHAREABLE_CHALLENGE_COUNT) return null;
    const unique = new Set<string>();
    for (const id of parts) {
      if (!QUESTION_ID_SAFE_REGEX.test(id)) return null;
      if (unique.has(id)) return null;
      unique.add(id);
    }
    return {
      raw: trimmed,
      type: 'ids',
      questionIds: parts,
    };
  }

  if (trimmed.startsWith('seed-')) {
    const seed = trimmed.slice(5);
    if (!SEED_SAFE_REGEX.test(seed)) return null;
    return {
      raw: trimmed,
      type: 'seed',
      seed,
    };
  }

  return null;
}

/**
 * Encodes exactly 5 unique canonical question IDs into a validated deep-link token.
 */
export function createChallengeTokenFromQuestions(questionIds: string[]): string | null {
  if (!Array.isArray(questionIds)) return null;
  const cleaned: string[] = [];
  const seen = new Set<string>();
  for (const rawId of questionIds) {
    const id = String(rawId || '').trim();
    if (!id || !QUESTION_ID_SAFE_REGEX.test(id) || seen.has(id)) continue;
    seen.add(id);
    cleaned.push(id);
    if (cleaned.length === SHAREABLE_CHALLENGE_COUNT) break;
  }
  if (cleaned.length !== SHAREABLE_CHALLENGE_COUNT) return null;
  const token = `ids-${toBase64Url(cleaned.join('\n'))}`;
  return TOKEN_SAFE_REGEX.test(token) ? token : null;
}

/**
 * Builds a validated deterministic seed token.
 */
export function createSeededChallengeToken(seed: string): string | null {
  const safeSeed = String(seed || '')
    .trim()
    .replace(/[^A-Za-z0-9_-]/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 64);
  if (!safeSeed) return null;
  return `seed-${safeSeed}`;
}

/**
 * Deterministically picks 5 unique verified PYQs sorted by canonical ID for any seed.
 * Returns null if fewer than 5 eligible verified PYQs exist in the pool.
 */
export function selectDeterministicVerifiedQuestions(
  eligiblePool: Question[],
  seed: string,
  count: number = SHAREABLE_CHALLENGE_COUNT
): Question[] {
  const uniqueById = new Map<string, Question>();
  for (const q of eligiblePool) {
    if (!isEligibleVerifiedChallengeQuestion(q)) continue;
    const canonicalId = q.canonicalQuestionId || q.id;
    if (!uniqueById.has(canonicalId)) {
      uniqueById.set(canonicalId, q);
    }
  }
  const sorted = Array.from(uniqueById.entries())
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([, q]) => q);

  if (sorted.length < count) {
    return [];
  }

  const rng = createSeededRng(hashStringToUint32(`vocabclash_challenge_v1|${seed}`));
  const pool = [...sorted];
  const selected: Question[] = [];
  for (let i = 0; i < count && pool.length > 0; i++) {
    const idx = Math.floor(rng() * pool.length);
    selected.push(pool[idx]);
    pool.splice(idx, 1);
  }
  return selected;
}

/**
 * Generates a fresh 5-question challenge token from eligible verified PYQs in the cache.
 * Uses exact canonical IDs so every recipient sees the exact same 5 questions & order,
 * and missing/hidden edits are reported honestly instead of silently substituted.
 */
export function createFreshChallengeFromPool(eligiblePool: Question[], seedHint?: string): {
  token: string;
  questions: Question[];
} | null {
  const seed = seedHint || `${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
  const picked = selectDeterministicVerifiedQuestions(eligiblePool, seed, SHAREABLE_CHALLENGE_COUNT);
  if (picked.length !== SHAREABLE_CHALLENGE_COUNT) return null;
  const ids = picked.map(q => q.canonicalQuestionId || q.id);
  const token = createChallengeTokenFromQuestions(ids);
  if (!token) return null;
  return { token, questions: picked };
}

/**
 * Resolves a validated shareable challenge token purely from cached canonical data.
 * NEVER substitutes missing, deleted, or hidden questions.
 */
export function resolveShareableChallenge(
  rawToken: string | null | undefined,
  lookupCanonicalById: (id: string) => Question | null,
  getEligibleVerifiedPool: () => Question[]
): ResolvedShareableChallenge {
  const parsed = parseChallengeToken(rawToken);
  if (!parsed) {
    return {
      status: 'invalid',
      token: String(rawToken || ''),
      tokenType: 'invalid',
      expectedCount: SHAREABLE_CHALLENGE_COUNT,
      questions: [],
      missingIds: [],
      reason: 'invalid_token',
    };
  }

  if (parsed.type === 'ids' && parsed.questionIds) {
    const resolved: Question[] = [];
    const missingIds: string[] = [];

    for (const id of parsed.questionIds) {
      const q = lookupCanonicalById(id);
      if (isEligibleVerifiedChallengeQuestion(q)) {
        resolved.push(q);
      } else {
        missingIds.push(id);
      }
    }

    if (resolved.length === 0) {
      return {
        status: 'unavailable',
        token: parsed.raw,
        tokenType: 'ids',
        expectedCount: SHAREABLE_CHALLENGE_COUNT,
        questions: [],
        missingIds,
        reason: 'all_missing_or_hidden',
      };
    }

    if (missingIds.length > 0) {
      return {
        status: 'partial',
        token: parsed.raw,
        tokenType: 'ids',
        expectedCount: SHAREABLE_CHALLENGE_COUNT,
        questions: resolved,
        missingIds,
        reason: 'some_missing_or_hidden',
      };
    }

    return {
      status: 'ready',
      token: parsed.raw,
      tokenType: 'ids',
      expectedCount: SHAREABLE_CHALLENGE_COUNT,
      questions: resolved,
      missingIds: [],
    };
  }

  // Deterministic seed mode
  const picked = selectDeterministicVerifiedQuestions(
    getEligibleVerifiedPool(),
    parsed.seed || 'default',
    SHAREABLE_CHALLENGE_COUNT
  );

  if (picked.length < SHAREABLE_CHALLENGE_COUNT) {
    return {
      status: 'unavailable',
      token: parsed.raw,
      tokenType: 'seed',
      expectedCount: SHAREABLE_CHALLENGE_COUNT,
      questions: [],
      missingIds: [],
      reason: 'no_verified_pool',
    };
  }

  return {
    status: 'ready',
    token: parsed.raw,
    tokenType: 'seed',
    expectedCount: SHAREABLE_CHALLENGE_COUNT,
    questions: picked,
    missingIds: [],
  };
}

/**
 * Builds the canonical share URL on www.vocabclash.in, preserving safe UTM params.
 */
export function buildChallengeShareUrl(
  token: string,
  utmParams?: SafeUtmParams
): string {
  const safeBase = `${CHALLENGE_BASE_URL}/challenge/${encodeURIComponent(token)}`;
  const query = new URLSearchParams();
  const effectiveUtm: SafeUtmParams = {
    utm_source: utmParams?.utm_source || 'vocabclash_share',
    utm_medium: utmParams?.utm_medium || 'challenge',
    utm_campaign: utmParams?.utm_campaign || 'vocab_challenge_5q',
    ...(utmParams?.utm_content ? { utm_content: utmParams.utm_content } : {}),
    ...(utmParams?.utm_term ? { utm_term: utmParams.utm_term } : {}),
  };
  for (const key of ALLOWED_UTM_KEYS) {
    const val = effectiveUtm[key];
    if (val) query.set(key, val);
  }
  const qs = query.toString();
  return qs ? `${safeBase}?${qs}` : safeBase;
}

/**
 * Persists in-progress challenge session state safely per token in sessionStorage
 * so accidental page refreshes keep the same answers/score without Firestore calls.
 */
export interface StoredChallengeProgress {
  token: string;
  phase: 'intro' | 'playing' | 'summary';
  currentIndex: number;
  answers: Array<{ questionId: string; selectedOption: number; isCorrect: boolean }>;
  updatedAt: number;
}

export function loadStoredChallengeProgress(token: string): StoredChallengeProgress | null {
  if (typeof window === 'undefined' || !token) return null;
  try {
    const raw = window.sessionStorage?.getItem(`${CHALLENGE_SESSION_STORAGE_PREFIX}${token}`);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as StoredChallengeProgress;
    if (
      parsed &&
      parsed.token === token &&
      Array.isArray(parsed.answers) &&
      typeof parsed.currentIndex === 'number'
    ) {
      return parsed;
    }
  } catch {
    // ignore storage issues
  }
  return null;
}

export function saveStoredChallengeProgress(progress: StoredChallengeProgress): void {
  if (typeof window === 'undefined' || !progress.token) return;
  try {
    window.sessionStorage?.setItem(
      `${CHALLENGE_SESSION_STORAGE_PREFIX}${progress.token}`,
      JSON.stringify(progress)
    );
  } catch {
    // ignore storage issues
  }
}

export function clearStoredChallengeProgress(token: string): void {
  if (typeof window === 'undefined' || !token) return;
  try {
    window.sessionStorage?.removeItem(`${CHALLENGE_SESSION_STORAGE_PREFIX}${token}`);
  } catch {
    // ignore storage issues
  }
}

/**
 * Zero-PII GA4 analytics dispatcher for shareable 5-question challenges.
 * Preserves allowlisted UTM attribution params and never logs raw question text or PII.
 */
export type ChallengeAnalyticsEventName =
  | 'challenge_view'
  | 'challenge_start'
  | 'challenge_complete'
  | 'challenge_share';

export function trackChallengeEvent(
  eventName: ChallengeAnalyticsEventName,
  params: {
    tokenType: ChallengeTokenType | 'invalid';
    status?: ResolvedChallengeStatus;
    questionCount?: number;
    availableCount?: number;
    missingCount?: number;
    score?: number;
    accuracy?: number;
    shareMethod?: 'native' | 'copy_link' | 'fallback_copy';
    shareType?: 'challenge' | 'score';
    isGuest?: boolean;
    utm?: SafeUtmParams;
  }
): void {
  const payload: Record<string, string | number | boolean> = {
    challenge_mode: 'shareable_5q',
    challenge_token_type: params.tokenType,
  };

  if (params.status) payload.challenge_status = params.status;
  if (typeof params.questionCount === 'number') payload.question_count = Math.max(0, Math.round(params.questionCount));
  if (typeof params.availableCount === 'number') payload.available_count = Math.max(0, Math.round(params.availableCount));
  if (typeof params.missingCount === 'number') payload.missing_count = Math.max(0, Math.round(params.missingCount));
  if (typeof params.score === 'number') payload.score = Math.max(0, Math.round(params.score));
  if (typeof params.accuracy === 'number') payload.accuracy = Math.min(100, Math.max(0, Math.round(params.accuracy)));
  if (params.shareMethod) payload.share_method = params.shareMethod;
  if (params.shareType) payload.share_type = params.shareType;
  if (typeof params.isGuest === 'boolean') payload.is_guest = params.isGuest;

  if (params.utm) {
    for (const key of ALLOWED_UTM_KEYS) {
      const val = params.utm[key];
      if (val) payload[key] = val;
    }
  }

  trackEvent(eventName, payload);
}
