import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import type { Question } from '../src/types';
import type { NormalizedAttempt } from '../src/services/attemptTrackingService';
import type { ReviewState } from '../src/services/questionReviewScheduler';

import {
  computeYearWisePyqSummary,
  findMostRecentlyPractisedYear,
  getMatchingExamYearsForQuestion,
  getMistakeQuestionsForYearPool,
  isValidExamYear,
  isYearWiseSupportedForExamSelection,
  parseValidExamYear,
  pickNextQuestionForYearPool,
} from '../src/services/yearWisePyqProgress';

function makeQ(id: string, overrides: Partial<Question> = {}): Question {
  return {
    id,
    canonicalQuestionId: id,
    category: 'synonyms',
    wordOrPhrase: `Term_${id}`,
    options: ['A', 'B', 'C', 'D'],
    correctIndex: 0,
    meaning: `Meaning ${id}`,
    hindiMeaning: `अर्थ ${id}`,
    exampleSentence: '',
    mnemonic: '',
    examHistory: [],
    repeatCount: 1,
    importanceLevel: 'high',
    difficulty: 'medium',
    isPYQ: true,
    verified: true,
    sourceType: 'verified_pyq',
    ...overrides,
  };
}

function makeAttempt(questionId: string, correct: boolean, answeredAt: number): NormalizedAttempt {
  return {
    attemptId: `att_${questionId}_${answeredAt}`,
    questionId,
    conceptKey: questionId.toUpperCase(),
    category: 'synonyms',
    correct,
    answeredAt,
    hasReliableTimestamp: true,
    source: 'practice',
  };
}

const POOL: Question[] = [
  // Multi-exam, multi-shift canonical question: SSC CGL 2024 (2 shifts!) + SSC CHSL 2023 + DSSSB 2021
  makeQ('q_multi', {
    examFamily: 'SSC',
    exam: 'SSC CGL',
    year: 2024,
    appearances: [
      { examFamily: 'SSC', exam: 'SSC CGL', year: 2024, tier: 'Tier-I', shift: 'Shift-1' },
      { examFamily: 'SSC', exam: 'SSC CGL', year: 2024, tier: 'Tier-I', shift: 'Shift-2' },
      { examFamily: 'SSC', exam: 'SSC CHSL', year: 2023, tier: 'Tier-I' },
      { examFamily: 'DSSSB', exam: 'DSSSB ASO', year: 2021, tier: 'Tier-I' },
    ],
  }),
  // SSC CGL 2024 only
  makeQ('q_cgl_2024', {
    examFamily: 'SSC',
    exam: 'SSC CGL',
    year: 2024,
    appearances: [{ examFamily: 'SSC', exam: 'SSC CGL', year: 2024, tier: 'Tier-I' }],
  }),
  // SSC CGL 2025
  makeQ('q_cgl_2025', {
    examFamily: 'SSC',
    exam: 'SSC CGL',
    year: 2025,
    appearances: [{ examFamily: 'SSC', exam: 'SSC CGL', year: 2025, tier: 'Tier-I' }],
  }),
  // Generated practice (MUST be excluded)
  makeQ('q_gen', {
    sourceType: 'generated_practice',
    verified: false,
    isPYQ: false,
    examFamily: 'SSC',
    exam: 'SSC CGL',
    year: 2024,
    appearances: [{ examFamily: 'SSC', exam: 'SSC CGL', year: 2024 }],
  }),
  // Hidden question (MUST be excluded)
  makeQ('q_hidden', {
    isHidden: true,
    examFamily: 'SSC',
    exam: 'SSC CGL',
    year: 2024,
    appearances: [{ examFamily: 'SSC', exam: 'SSC CGL', year: 2024 }],
  }),
  // Missing year metadata (MUST NOT fabricate a year)
  makeQ('q_no_year', {
    examFamily: 'SSC',
    exam: 'SSC CGL',
    year: undefined,
    appearances: [],
  }),
  // Banking 2023 only
  makeQ('q_bank_2023', {
    category: 'antonyms',
    examFamily: 'Banking',
    exam: 'IBPS PO',
    year: 2023,
    appearances: [{ examFamily: 'Banking', exam: 'IBPS PO', year: 2023 }],
  }),
];

let passed = 0;
let failed = 0;

function test(name: string, fn: () => void) {
  try {
    fn();
    passed += 1;
    console.log(`PASS: ${name}`);
  } catch (err: any) {
    failed += 1;
    console.error(`FAIL: ${name}\n  -> ${err?.stack || err?.message || err}`);
  }
}

test('Valid year validation rejects fabricated/malformed years', () => {
  assert.equal(isValidExamYear(2024), true);
  assert.equal(isValidExamYear(2015), true);
  assert.equal(isValidExamYear(1989), false);
  assert.equal(isValidExamYear(new Date().getFullYear() + 5), false);
  assert.equal(isValidExamYear(2024.5), false);
  assert.equal(isValidExamYear('2024'), false);
  assert.equal(isValidExamYear(null), false);
  assert.equal(isValidExamYear(NaN), false);
});

test('Multi-exam appearances map cleanly without leaking unrelated exam years', () => {
  assert.deepEqual(getMatchingExamYearsForQuestion(POOL[0], 'SSC_CGL', ['SSC_CGL']), [2024]);
  assert.deepEqual(getMatchingExamYearsForQuestion(POOL[0], 'SSC_CHSL', ['SSC_CHSL']), [2023]);
  assert.deepEqual(getMatchingExamYearsForQuestion(POOL[0], 'DSSSB_ASO', ['DSSSB_ASO']), [2021]);
  assert.deepEqual(getMatchingExamYearsForQuestion(POOL[0], 'SSC'), [2024, 2023]);
  assert.deepEqual(getMatchingExamYearsForQuestion(POOL[0], 'BANKING'), []);
});

test('Unique canonical counting per exam/year pool, excluding generated/hidden/no-year', () => {
  const cglSummary = computeYearWisePyqSummary({
    playablePool: POOL,
    category: 'mixed',
    exam: 'SSC_CGL',
    subExams: ['SSC_CGL'],
    selectedYear: 2024,
    attempts: [],
    reviewStates: [],
  });

  // Only real years 2025 & 2024 present (DSSSB 2021 and CHSL 2023 must NOT leak into SSC CGL!)
  assert.deepEqual(cglSummary.availableYears, [2025, 2024]);
  assert.equal(cglSummary.statsByYear[2024].total, 2); // q_multi counted ONCE despite 2 shifts + q_cgl_2024
  assert.equal(cglSummary.statsByYear[2025].total, 1);
  assert.equal(cglSummary.questionsMissingYearMetadata, 1); // q_no_year tracked honestly
  assert.equal(cglSummary.isYearDataAvailable, true);
  assert.equal(cglSummary.selectedYearStats?.remaining, 2);
});

test('Repeated answers never inflate attempted/progress; latest attempt controls mistake state', () => {
  const attempts: NormalizedAttempt[] = [
    // q_multi answered 3 times: wrong, wrong, then RIGHT -> 1 attempted, 0 mistakes
    makeAttempt('q_multi', false, 1000),
    makeAttempt('q_multi', false, 2000),
    makeAttempt('q_multi', true, 3000),
    // q_cgl_2024 answered 2 times: right, then WRONG -> 1 attempted, 1 mistake
    makeAttempt('q_cgl_2024', true, 1500),
    makeAttempt('q_cgl_2024', false, 4000),
  ];

  const summary = computeYearWisePyqSummary({
    playablePool: POOL,
    category: 'mixed',
    exam: 'SSC_CGL',
    subExams: ['SSC_CGL'],
    selectedYear: 2024,
    attempts,
    reviewStates: [],
  });

  const st = summary.selectedYearStats!;
  assert.equal(st.total, 2);
  assert.equal(st.attempted, 2);
  assert.equal(st.remaining, 0);
  assert.equal(st.progressPercent, 100);
  assert.equal(st.mistakesCount, 1);
  assert.deepEqual(st.mistakeQuestionIds, ['q_cgl_2024']);

  const mistakeQuestions = getMistakeQuestionsForYearPool({
    playablePool: POOL,
    summary,
    year: 2024,
  });
  assert.deepEqual(mistakeQuestions.map(q => q.id), ['q_cgl_2024']);
});

test('Stale/hidden/deleted questions adjust totals cleanly without exceeding 100%', () => {
  const reducedPool = POOL.filter(q => q.id !== 'q_cgl_2024');
  const attempts: NormalizedAttempt[] = [
    makeAttempt('q_cgl_2024', false, 1000), // now deleted from pool
    makeAttempt('q_multi', true, 2000),
  ];

  const summary = computeYearWisePyqSummary({
    playablePool: reducedPool,
    category: 'mixed',
    exam: 'SSC_CGL',
    subExams: ['SSC_CGL'],
    selectedYear: 2024,
    attempts,
    reviewStates: [],
  });

  assert.equal(summary.selectedYearStats?.total, 1);
  assert.equal(summary.selectedYearStats?.attempted, 1);
  assert.equal(summary.selectedYearStats?.remaining, 0);
  assert.equal(summary.selectedYearStats?.progressPercent, 100);
  assert.equal(summary.selectedYearStats?.mistakesCount, 0);
});

test('ReviewState fallback accurately attributes seen & mistake state for exact question IDs', () => {
  const rev: ReviewState[] = [
    {
      memoryKey: 'term_q_cgl_2025',
      category: 'synonyms',
      conceptDisplay: 'Term_q_cgl_2025',
      firstSeenAt: 100,
      lastSeenAt: 500,
      seenCount: 1,
      correctCount: 0,
      wrongCount: 1,
      consecutiveCorrect: 0,
      lapseCount: 1,
      lastResult: 'again',
      lastSeenOrdinal: 1,
      dueAt: 100,
      dueAfterOrdinal: 1,
      level: 'learning',
      recentQuestionIds: ['q_cgl_2025'],
      distinctDaysCount: 1,
      lastDayStr: '2026-12-30',
    },
  ];
  const summary = computeYearWisePyqSummary({
    playablePool: POOL,
    category: 'mixed',
    exam: 'SSC_CGL',
    subExams: ['SSC_CGL'],
    selectedYear: 2025,
    attempts: [],
    reviewStates: rev,
  });
  assert.equal(summary.selectedYearStats?.attempted, 1);
  assert.equal(summary.selectedYearStats?.mistakesCount, 1);
});

test('Empty pool & missing-year-only pool report unavailable honestly', () => {
  const emptyDef = computeYearWisePyqSummary({
    playablePool: POOL,
    category: 'mixed',
    exam: 'DEFENCE',
    attempts: [],
    reviewStates: [],
  });
  assert.equal(emptyDef.isYearDataAvailable, false);
  assert.deepEqual(emptyDef.availableYears, []);
  assert.equal(emptyDef.selectedYearStats, null);

  const noYearOnly = computeYearWisePyqSummary({
    playablePool: [POOL.find(q => q.id === 'q_no_year')!],
    category: 'mixed',
    exam: 'SSC_CGL',
    attempts: [],
    reviewStates: [],
  });
  assert.equal(noYearOnly.isYearDataAvailable, false);
  assert.equal(noYearOnly.questionsMissingYearMetadata, 1);
});

test('pickNextQuestionForYearPool stays strictly inside year pool and returns null on empty', () => {
  const picked = pickNextQuestionForYearPool({
    playablePool: POOL,
    category: 'mixed',
    exam: 'SSC_CGL',
    subExams: ['SSC_CGL'],
    year: 2024,
    attempts: [makeAttempt('q_multi', true, 1000)],
    reviewStates: [],
  });
  assert.ok(picked);
  assert.equal(picked!.id, 'q_cgl_2024'); // unattempted prioritized over attempted q_multi

  const emptyPick = pickNextQuestionForYearPool({
    playablePool: POOL,
    category: 'mixed',
    exam: 'DEFENCE',
    year: 2024,
    attempts: [],
    reviewStates: [],
  });
  assert.equal(emptyPick, null);
});

test('Cross-exam multi-appearance PYQs count in BOTH boards for All PYQs and Idioms separately', () => {
  const crossExamPool: Question[] = [
    // Primary examFamily is SSC, but ALSO genuinely appeared in IBPS PO (string year '2024')
    makeQ('q_cross_idiom', {
      category: 'idioms',
      examFamily: 'SSC',
      exam: 'SSC CGL',
      year: 2023,
      appearances: [
        { examFamily: 'SSC', exam: 'SSC CGL', year: 2023, tier: 'Tier-I' },
        { examFamily: 'Banking', exam: 'IBPS PO', year: '2024' as unknown as number },
        { exam: 'SBI Clerk', year: 2022 }, // omitted examFamily must still resolve to Banking
      ],
    }),
    // Primary SSC synonym with a Banking appearance missing year -> must NOT steal SSC 2023 into Banking
    makeQ('q_cross_syn_missing_bank_yr', {
      category: 'synonyms',
      examFamily: 'SSC',
      exam: 'SSC CGL',
      year: 2023,
      appearances: [
        { examFamily: 'SSC', exam: 'SSC CGL', year: 2023 },
        { examFamily: 'Banking', exam: 'IBPS Clerk', year: undefined as unknown as number },
      ],
    }),
    // Ambiguous plain "RRB" without PO/Clerk/IBPS/Banking -> must NOT be guessed into Banking
    makeQ('q_ambiguous_rrb', {
      category: 'idioms',
      exam: 'RRB',
      year: 2024,
      appearances: [{ exam: 'RRB', year: 2024 }],
    }),
    // Generated practice Banking idiom -> MUST stay excluded
    makeQ('q_gen_bank_idiom', {
      category: 'idioms',
      sourceType: 'generated_practice',
      verified: false,
      isPYQ: false,
      examFamily: 'Banking',
      exam: 'IBPS PO',
      year: 2024,
      appearances: [{ examFamily: 'Banking', exam: 'IBPS PO', year: 2024 }],
    }),
  ];

  // Banking + Idioms
  const bankIdioms = computeYearWisePyqSummary({
    playablePool: crossExamPool,
    category: 'idioms',
    exam: 'BANKING',
    attempts: [],
    reviewStates: [],
  });
  assert.deepEqual(bankIdioms.availableYears, [2024, 2022]); // SSC 2023 must NOT leak
  assert.equal(bankIdioms.statsByYear[2024].total, 1); // q_cross_idiom only (not q_ambiguous_rrb, not q_gen_bank_idiom)
  assert.equal(bankIdioms.statsByYear[2022].total, 1);
  assert.equal(bankIdioms.totalVerifiedInExamPool, 1); // canonical ID counted ONCE

  // Banking + IBPS PO sub-exam + Idioms
  const ibpsPoIdioms = computeYearWisePyqSummary({
    playablePool: crossExamPool,
    category: 'idioms',
    exam: 'BANK_IBPS_PO',
    subExams: ['BANK_IBPS_PO'],
    attempts: [],
    reviewStates: [],
  });
  assert.deepEqual(ibpsPoIdioms.availableYears, [2024]);
  assert.equal(ibpsPoIdioms.statsByYear[2024].total, 1);

  // Banking + All PYQs ('mixed')
  const bankMixed = computeYearWisePyqSummary({
    playablePool: crossExamPool,
    category: 'mixed',
    exam: 'BANKING',
    attempts: [],
    reviewStates: [],
  });
  assert.deepEqual(bankMixed.availableYears, [2024, 2022]);
  assert.equal(bankMixed.totalVerifiedInExamPool, 2); // q_cross_idiom + q_cross_syn_missing_bank_yr
  assert.equal(bankMixed.questionsMissingYearMetadata, 1); // q_cross_syn_missing_bank_yr did NOT steal SSC 2023

  // SSC CGL + Idioms sees ONLY 2023
  const sscCglIdioms = computeYearWisePyqSummary({
    playablePool: crossExamPool,
    category: 'idioms',
    exam: 'SSC_CGL',
    subExams: ['SSC_CGL'],
    attempts: [],
    reviewStates: [],
  });
  assert.deepEqual(sscCglIdioms.availableYears, [2023]);
  assert.equal(sscCglIdioms.statsByYear[2023].total, 1);
});

test('parseValidExamYear supports exact 4-digit strings and rejects ambiguous formats', () => {
  assert.equal(parseValidExamYear(2024), 2024);
  assert.equal(parseValidExamYear('2024'), 2024);
  assert.equal(parseValidExamYear(' 2021 '), 2021);
  assert.equal(parseValidExamYear('2020-21'), null);
  assert.equal(parseValidExamYear('24'), null);
  assert.equal(parseValidExamYear('recent'), null);
  assert.equal(parseValidExamYear('1980'), null);
  assert.equal(parseValidExamYear(String(new Date().getFullYear() + 5)), null);
});

test('isYearWiseSupportedForExamSelection enables ONLY SSC and Defence families/sub-exams', () => {
  // Supported: SSC & sub-exams
  assert.equal(isYearWiseSupportedForExamSelection('SSC'), true);
  assert.equal(isYearWiseSupportedForExamSelection('SSC_CGL', ['SSC_CGL']), true);
  assert.equal(isYearWiseSupportedForExamSelection('SSC', ['SSC_CGL', 'SSC_CHSL', 'SSC_MTS', 'SSC_CPO']), true);
  assert.equal(isYearWiseSupportedForExamSelection('SSC_STENO', ['SSC_STENO']), true);

  // Supported: Defence & sub-exams
  assert.equal(isYearWiseSupportedForExamSelection('DEFENCE'), true);
  assert.equal(isYearWiseSupportedForExamSelection('DEF_CDS', ['DEF_CDS']), true);
  assert.equal(isYearWiseSupportedForExamSelection('DEF_NDA', ['DEF_NDA']), true);
  assert.equal(isYearWiseSupportedForExamSelection('DEF_AFCAT', ['DEF_AFCAT']), true);
  assert.equal(isYearWiseSupportedForExamSelection('DEFENCE', ['DEF_CDS', 'DEF_NDA', 'DEF_AFCAT', 'DEF_CAPF']), true);

  // Unsupported: Banking, Railways, DSSSB, All Exams, mixed selections
  assert.equal(isYearWiseSupportedForExamSelection('BANKING'), false);
  assert.equal(isYearWiseSupportedForExamSelection('BANK_SBI_PO', ['BANK_SBI_PO']), false);
  assert.equal(isYearWiseSupportedForExamSelection('BANK_IBPS_PO', ['BANK_IBPS_PO']), false);
  assert.equal(isYearWiseSupportedForExamSelection('BANK_RRB_RBI', ['BANK_RRB_RBI']), false);
  assert.equal(isYearWiseSupportedForExamSelection('RRB_NTPC'), false);
  assert.equal(isYearWiseSupportedForExamSelection('RRB_GROUP_D'), false);
  assert.equal(isYearWiseSupportedForExamSelection('RAILWAYS'), false);
  assert.equal(isYearWiseSupportedForExamSelection('DSSSB'), false);
  assert.equal(isYearWiseSupportedForExamSelection('DSSSB_ASO', ['DSSSB_ASO']), false);
  assert.equal(isYearWiseSupportedForExamSelection('ALL'), false);
  assert.equal(isYearWiseSupportedForExamSelection('ALL_EXAMS'), false);
  assert.equal(isYearWiseSupportedForExamSelection('SSC', ['SSC_CGL', 'BANK_IBPS_PO']), false);
  assert.equal(isYearWiseSupportedForExamSelection('SSC', ['SSC_CGL', 'DEF_CDS']), false);
  assert.equal(isYearWiseSupportedForExamSelection('DEFENCE', ['DEF_CDS', 'RRB_NTPC']), false);
});

test('findMostRecentlyPractisedYear resolves latest attempted year accurately', () => {
  const pool = [
    makeQ('q_2022', { exam: 'SSC CGL', examFamily: 'ssc', year: 2022, appearances: [{ exam: 'SSC CGL', examFamily: 'ssc', year: 2022 }] }),
    makeQ('q_2024', { exam: 'SSC CGL', examFamily: 'ssc', year: 2024, appearances: [{ exam: 'SSC CGL', examFamily: 'ssc', year: 2024 }] }),
    makeQ('q_2025', { exam: 'SSC CGL', examFamily: 'ssc', year: 2025, appearances: [{ exam: 'SSC CGL', examFamily: 'ssc', year: 2025 }] }),
  ];
  const attempts: NormalizedAttempt[] = [
    {
      attemptId: 'att_1',
      questionId: 'q_2025',
      conceptKey: 'term_q_2025',
      correct: true,
      category: 'synonyms',
      source: 'practice',
      answeredAt: 1000,
      hasReliableTimestamp: true,
    },
    {
      attemptId: 'att_2',
      questionId: 'q_2022',
      conceptKey: 'term_q_2022',
      correct: false,
      category: 'synonyms',
      source: 'practice',
      answeredAt: 5000,
      hasReliableTimestamp: true,
    },
  ];
  const summary = computeYearWisePyqSummary({
    playablePool: pool,
    category: 'mixed',
    exam: 'SSC',
    attempts,
    reviewStates: [],
  });
  assert.equal(findMostRecentlyPractisedYear(summary, attempts, []), 2022);
  assert.equal(findMostRecentlyPractisedYear(summary, [], []), null);
});

test('Static safety check: zero Firestore imports, compact Drill UI, Home card SSC/Defence only, 5-Q Challenge admin-only, and PYQ friction tracking intact', () => {
  const svcSrc = fs.readFileSync(path.resolve('src/services/yearWisePyqProgress.ts'), 'utf8');
  const pmSrc = fs.readFileSync(path.resolve('src/components/PracticeMode.tsx'), 'utf8');
  const cvSrc = fs.readFileSync(path.resolve('src/components/ShareableChallengeView.tsx'), 'utf8');
  const homeCardSrc = fs.readFileSync(path.resolve('src/components/PyqProgressHomeCard.tsx'), 'utf8');
  const adminSrc = fs.readFileSync(path.resolve('src/components/AdminPyqImporter.tsx'), 'utf8');
  const adminGenSrc = fs.readFileSync(path.resolve('src/components/admin/AdminChallengeGenerator.tsx'), 'utf8');
  const appSrc = fs.readFileSync(path.resolve('src/App.tsx'), 'utf8');

  assert.ok(!svcSrc.includes('firebase/firestore'), 'yearWisePyqProgress must be strictly cache-only');
  assert.ok(!pmSrc.includes('Revise 10 due mistakes'), 'Must not duplicate existing Revise 10 due mistakes card');
  assert.ok(pmSrc.includes('usePyqFrictionTracking'), 'Must preserve GitHub PYQ friction tracking hook');
  assert.ok(pmSrc.includes('analyticsVisitActive'), 'Must preserve analyticsVisitActive prop');
  assert.ok(cvSrc.includes('refreshFromFirestore(false)'), 'Cold guest challenge must wait on existing engine hydration');
  assert.ok(pmSrc.includes('isYearWiseSupportedForExamSelection'), 'PracticeMode must gate year-wise controls to SSC & Defence');
  assert.ok(pmSrc.includes('isPendingYearWiseSupported && ('), 'Exam Year filter must be hidden for unsupported/mixed selections');

  // Compact PYQ Drill: no coming-soon message, no large year card, no user-facing 5-Q Link button
  assert.ok(!pmSrc.includes('Year-wise progress coming soon'), 'Coming-soon message must be completely removed from PracticeMode');
  assert.ok(!pmSrc.includes('launch-shareable-5q-button'), '5-Q Link button must be removed from PracticeMode');
  assert.ok(!pmSrc.includes('5-Q Link'), '5-Q Link label must be removed from PracticeMode');
  assert.ok(pmSrc.includes('id="practice-year-select"'), 'Compact year dropdown must exist for SSC/Defence');
  assert.ok(pmSrc.includes('completed'), 'Selected year must show real completed count');

  // Home card: SSC/Defence only, Continue + View all years
  assert.ok(homeCardSrc.includes('isYearWiseSupportedForExamSelection'), 'Home PYQ Progress card must gate to SSC & Defence only');
  assert.ok(homeCardSrc.includes('View all years'), 'Home PYQ Progress card must include View all years action');
  assert.ok(homeCardSrc.includes('Continue'), 'Home PYQ Progress card must include Continue action');

  // Admin-only 5-Q Challenge generator
  assert.ok(adminSrc.includes("adminView === 'challenge'"), 'Admin Studio must include 5-Q Challenge tab');
  assert.ok(adminGenSrc.includes('createFreshChallengeFromPool'), 'Admin generator must reuse existing challenge service');
  assert.ok(!cvSrc.includes('Start Fresh 5-Q Challenge'), 'Regular users must not see fresh 5-Q link generator in ShareableChallengeView');
  assert.ok(cvSrc.includes('Sign in (optional)'), 'Public challenge must still offer optional sign-in after completion');

  // App wiring: PracticeMode does NOT get onOpenShareableChallenge; AdminPyqImporter DOES
  const pmTagMatch = appSrc.match(/<PracticeMode[\s\S]*?\/>/);
  assert.ok(pmTagMatch && !pmTagMatch[0].includes('onOpenShareableChallenge'), 'PracticeMode must not receive onOpenShareableChallenge');
  const adminTagMatch = appSrc.match(/<AdminPyqImporter[\s\S]*?\/>/);
  assert.ok(adminTagMatch && adminTagMatch[0].includes('onOpenShareableChallenge'), 'AdminPyqImporter must receive onOpenShareableChallenge');
});

console.log(`\nYear-Wise PYQ Progress Tests: ${passed} passed, ${failed} failed`);
if (failed > 0) process.exit(1);
