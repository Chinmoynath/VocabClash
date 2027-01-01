import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import type { Question } from '../src/types';

const localStore = new Map<string, string>();
const sessionStore = new Map<string, string>();
const capturedEvents: Array<{ name: string; params: Record<string, any> }> = [];

const makeStorage = (map: Map<string, string>): Storage => ({
  get length() { return map.size; },
  clear() { map.clear(); },
  getItem(k: string) { return map.has(k) ? map.get(k)! : null; },
  key(i: number) { return Array.from(map.keys())[i] ?? null; },
  removeItem(k: string) { map.delete(k); },
  setItem(k: string, v: string) { map.set(k, String(v)); },
});

const mockLocal = makeStorage(localStore);
const mockSession = makeStorage(sessionStore);
mockLocal.setItem('vocabclash_analytics_debug', 'true');

(globalThis as any).localStorage = mockLocal;
(globalThis as any).sessionStorage = mockSession;
(globalThis as any).window = {
  localStorage: mockLocal,
  sessionStorage: mockSession,
  location: {
    origin: 'https://www.vocabclash.in',
    hostname: 'www.vocabclash.in',
    href: 'https://www.vocabclash.in/',
    pathname: '/',
    search: '?debug_mode=true',
    hash: '',
  },
  dataLayer: [],
  gtag: (cmd: string, name: string, params?: Record<string, any>) => {
    if (cmd === 'event') capturedEvents.push({ name, params: { ...(params || {}) } });
  },
};
Object.defineProperty(globalThis, 'navigator', {
  configurable: true,
  value: { onLine: true, userAgent: 'Mozilla/5.0' },
});

import {
  buildChallengeShareUrl,
  clearStoredChallengeProgress,
  createChallengeTokenFromQuestions,
  createFreshChallengeFromPool,
  createSeededChallengeToken,
  extractChallengeTokenFromLocation,
  extractSafeUtmParams,
  loadStoredChallengeProgress,
  parseChallengeToken,
  resolveShareableChallenge,
  saveStoredChallengeProgress,
  selectDeterministicVerifiedQuestions,
  trackChallengeEvent,
} from '../src/services/shareableChallengeService';
import { isRouteBypassingOnboarding } from '../src/utils/onboardingManager';

function makeQuestion(id: string, overrides: Partial<Question> = {}): Question {
  return {
    id,
    canonicalQuestionId: id,
    category: 'synonyms',
    wordOrPhrase: `Word_${id}`,
    options: ['Alpha', 'Beta', 'Gamma', 'Delta'],
    correctIndex: 1,
    meaning: `Meaning of ${id}`,
    hindiMeaning: `अर्थ ${id}`,
    exampleSentence: `Example sentence for ${id}.`,
    mnemonic: `Hook for ${id}`,
    examHistory: ['SSC CGL 2024 Tier-I'],
    repeatCount: 2,
    importanceLevel: 'high',
    difficulty: 'medium',
    isPYQ: true,
    verified: true,
    sourceType: 'verified_pyq',
    examFamily: 'SSC',
    exam: 'SSC CGL',
    year: 2024,
    ...overrides,
  };
}

const VERIFIED_POOL: Question[] = [
  makeQuestion('pyq_1'),
  makeQuestion('pyq_2'),
  makeQuestion('pyq_3'),
  makeQuestion('pyq_4'),
  makeQuestion('pyq_5'),
  makeQuestion('pyq_6'),
  makeQuestion('pyq_7'),
  makeQuestion('gen_1', { sourceType: 'generated_practice', verified: false, isPYQ: false }),
  makeQuestion('hid_1', { isHidden: true }),
];

let passed = 0;
let failed = 0;

async function test(name: string, fn: () => void | Promise<void>) {
  capturedEvents.length = 0;
  try {
    await fn();
    passed += 1;
    console.log(`PASS: ${name}`);
  } catch (err: any) {
    failed += 1;
    console.error(`FAIL: ${name}\n  -> ${err?.stack || err?.message || err}`);
  }
}

async function run() {
  await test('Token creation and strict validation', () => {
    const token = createChallengeTokenFromQuestions(['pyq_1', 'pyq_2', 'pyq_3', 'pyq_4', 'pyq_5']);
    assert.ok(token && token.startsWith('ids-'));
    const parsed = parseChallengeToken(token);
    assert.equal(parsed?.type, 'ids');
    assert.deepEqual(parsed?.questionIds, ['pyq_1', 'pyq_2', 'pyq_3', 'pyq_4', 'pyq_5']);

    // Duplicate IDs rejected
    assert.equal(createChallengeTokenFromQuestions(['pyq_1', 'pyq_1', 'pyq_2', 'pyq_3', 'pyq_4']), null);
    // Fewer than 5 rejected
    assert.equal(createChallengeTokenFromQuestions(['pyq_1', 'pyq_2', 'pyq_3']), null);
    // Invalid / malformed tokens rejected
    assert.equal(parseChallengeToken(''), null);
    assert.equal(parseChallengeToken('bad_token'), null);
    assert.equal(parseChallengeToken('ids-not_valid_base64!!'), null);
    assert.equal(parseChallengeToken('seed-../../etc/passwd'), null);
    assert.equal(parseChallengeToken('seed-' + 'a'.repeat(100)), null);
    // Valid seed token
    const seedToken = createSeededChallengeToken('ssc_2024_daily_1');
    assert.equal(seedToken, 'seed-ssc_2024_daily_1');
    assert.equal(parseChallengeToken(seedToken)?.seed, 'ssc_2024_daily_1');
  });

  await test('Deterministic order across shuffled input pools (seed & ids)', () => {
    const reversedPool = [...VERIFIED_POOL].reverse();
    const pickA = selectDeterministicVerifiedQuestions(VERIFIED_POOL, 'ssc-daily-1', 5);
    const pickB = selectDeterministicVerifiedQuestions(reversedPool, 'ssc-daily-1', 5);
    assert.equal(pickA.length, 5);
    assert.deepEqual(pickA.map(q => q.id), pickB.map(q => q.id));

    // Must exclude generated_practice and hidden questions
    for (const q of pickA) {
      assert.ok(!q.id.startsWith('gen_'), 'Generated practice must not enter shareable challenge');
      assert.ok(!q.id.startsWith('hid_'), 'Hidden question must not enter shareable challenge');
    }

    const fresh = createFreshChallengeFromPool(VERIFIED_POOL, 'fixed-seed');
    assert.ok(fresh);
    const lookup = (id: string) => VERIFIED_POOL.find(q => q.id === id) || null;
    const res1 = resolveShareableChallenge(fresh!.token, lookup, () => VERIFIED_POOL);
    const res2 = resolveShareableChallenge(fresh!.token, lookup, () => reversedPool);
    assert.equal(res1.status, 'ready');
    assert.deepEqual(res1.questions.map(q => q.id), res2.questions.map(q => q.id));
  });

  await test('Missing, deleted, or hidden questions are NOT silently substituted', () => {
    const token = createChallengeTokenFromQuestions(['pyq_1', 'pyq_2', 'pyq_missing', 'hid_1', 'pyq_5'])!;
    const lookup = (id: string) => VERIFIED_POOL.find(q => q.id === id) || null;

    const partial = resolveShareableChallenge(token, lookup, () => VERIFIED_POOL);
    assert.equal(partial.status, 'partial');
    assert.equal(partial.expectedCount, 5);
    assert.deepEqual(partial.questions.map(q => q.id), ['pyq_1', 'pyq_2', 'pyq_5']);
    assert.deepEqual(partial.missingIds, ['pyq_missing', 'hid_1']);

    // All missing -> unavailable (empty questions array, no substitution!)
    const allMissingToken = createChallengeTokenFromQuestions(['m1', 'm2', 'm3', 'm4', 'm5'])!;
    const unavail = resolveShareableChallenge(allMissingToken, lookup, () => VERIFIED_POOL);
    assert.equal(unavail.status, 'unavailable');
    assert.equal(unavail.questions.length, 0);
    assert.equal(unavail.missingIds.length, 5);

    // Malformed -> invalid
    const inv = resolveShareableChallenge('corrupt!!', lookup, () => VERIFIED_POOL);
    assert.equal(inv.status, 'invalid');
    assert.equal(inv.questions.length, 0);
  });

  await test('Corrected question metadata applies without changing challenge order', () => {
    const token = createChallengeTokenFromQuestions(['pyq_1', 'pyq_2', 'pyq_3', 'pyq_4', 'pyq_5'])!;
    const correctedMap = new Map(VERIFIED_POOL.map(q => [q.id, q]));
    correctedMap.set('pyq_2', makeQuestion('pyq_2', { correctIndex: 3, meaning: 'Corrected meaning' }));

    const res = resolveShareableChallenge(token, (id) => correctedMap.get(id) || null, () => VERIFIED_POOL);
    assert.equal(res.status, 'ready');
    assert.deepEqual(res.questions.map(q => q.id), ['pyq_1', 'pyq_2', 'pyq_3', 'pyq_4', 'pyq_5']);
    assert.equal(res.questions[1].correctIndex, 3);
    assert.equal(res.questions[1].meaning, 'Corrected meaning');
  });

  await test('URL parsing, UTM preservation, PII stripping, and share URL builder', () => {
    assert.equal(extractChallengeTokenFromLocation('/challenge/seed-abc_123', ''), 'seed-abc_123');
    assert.equal(extractChallengeTokenFromLocation('/challenge/seed-abc_123/', ''), 'seed-abc_123');
    assert.equal(extractChallengeTokenFromLocation('/', '#/challenge/seed-xyz'), 'seed-xyz');
    assert.equal(extractChallengeTokenFromLocation('/pyq-drill', ''), null);

    const utms = extractSafeUtmParams('?utm_source=whatsapp&utm_medium=social&utm_campaign=ssc_5q&utm_content=user@secret.com&email=bad@a.com');
    assert.deepEqual(utms, {
      utm_source: 'whatsapp',
      utm_medium: 'social',
      utm_campaign: 'ssc_5q',
    });

    const url = buildChallengeShareUrl('seed-test1', utms);
    assert.ok(url.startsWith('https://www.vocabclash.in/challenge/seed-test1?'));
    assert.ok(url.includes('utm_source=whatsapp'));
    assert.ok(!url.includes('user@secret.com'));
  });

  await test('Refresh persistence via sessionStorage', () => {
    const token = 'seed-refresh-test';
    saveStoredChallengeProgress({
      token,
      phase: 'playing',
      currentIndex: 2,
      answers: [
        { questionId: 'pyq_1', selectedOption: 1, isCorrect: true },
        { questionId: 'pyq_2', selectedOption: 0, isCorrect: false },
      ],
      updatedAt: Date.now(),
    });
    const loaded = loadStoredChallengeProgress(token);
    assert.equal(loaded?.currentIndex, 2);
    assert.equal(loaded?.answers.length, 2);
    assert.equal(loaded?.answers[0].isCorrect, true);
    clearStoredChallengeProgress(token);
    assert.equal(loadStoredChallengeProgress(token), null);
  });

  await test('GA4 challenge events emit zero PII/question text and preserve UTMs', () => {
    const utm = { utm_source: 'telegram', utm_campaign: 'cgl_5q' };
    trackChallengeEvent('challenge_view', { tokenType: 'ids', status: 'ready', questionCount: 5, availableCount: 5, missingCount: 0, isGuest: true, utm });
    trackChallengeEvent('challenge_start', { tokenType: 'ids', status: 'ready', questionCount: 5, availableCount: 5, isGuest: true, utm });
    trackChallengeEvent('challenge_complete', { tokenType: 'ids', status: 'ready', questionCount: 5, availableCount: 5, score: 4, accuracy: 80, isGuest: true, utm });
    trackChallengeEvent('challenge_share', { tokenType: 'ids', questionCount: 5, shareMethod: 'copy_link', shareType: 'score', score: 4, accuracy: 80, isGuest: true, utm });

    assert.deepEqual(
      capturedEvents.map(e => e.name),
      ['challenge_view', 'challenge_start', 'challenge_complete', 'challenge_share']
    );
    for (const ev of capturedEvents) {
      assert.equal(ev.params.utm_source, 'telegram');
      assert.equal(ev.params.utm_campaign, 'cgl_5q');
      assert.equal(ev.params.challenge_mode, 'shareable_5q');
      assert.equal('wordOrPhrase' in ev.params, false);
      assert.equal('email' in ev.params, false);
      assert.equal('uid' in ev.params, false);
    }
  });

  await test('Guest challenge links bypass mandatory onboarding', () => {
    assert.equal(isRouteBypassingOnboarding('/challenge/seed-abc123', '', ''), true);
    assert.equal(isRouteBypassingOnboarding('/', '#/challenge/seed-abc123', ''), true);
    assert.equal(isRouteBypassingOnboarding('/', '', ''), false);
  });

  await test('Static safety checks: zero Firestore calls, no window.alert/open', () => {
    const svcSrc = fs.readFileSync(path.resolve('src/services/shareableChallengeService.ts'), 'utf8');
    const viewSrc = fs.readFileSync(path.resolve('src/components/ShareableChallengeView.tsx'), 'utf8');
    assert.ok(!svcSrc.includes('firebase/firestore'), 'Service must not import Firestore');
    assert.ok(!viewSrc.includes('firebase/firestore'), 'View must not import Firestore');
    assert.ok(!viewSrc.includes('window.alert') && !viewSrc.includes('window.open'), 'No window.alert/open in View');
  });

  console.log(`\nShareable Challenge Tests: ${passed} passed, ${failed} failed`);
  if (failed > 0) process.exit(1);
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
