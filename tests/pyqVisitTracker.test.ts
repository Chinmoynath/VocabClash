import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createPyqVisitTracker } from '../src/services/pyqVisitTracker.js';

for (const [count, event] of [[0, 'pyq_exit_no_answer'], [1, 'pyq_exit_1_4'], [4, 'pyq_exit_1_4'], [5, 'pyq_exit_5_9'], [9, 'pyq_exit_5_9'], [10, 'pyq_exit_10_plus'], [40, 'pyq_exit_10_plus']] as const) {
  test(`visit with ${count} answers has one bounded exit event`, () => {
    const events: string[] = [];
    const visit = createPyqVisitTracker((name: string) => events.push(name));
    visit.start();
    visit.start();
    for (let i = 0; i < count; i++) visit.answer();
    visit.close();
    visit.close();
    visit.answer();
    assert.deepEqual(events, ['pyq_visit_started', ...(count ? ['pyq_visit_first_answer'] : []), event]);
  });
}

test('instant mount/cleanup emits nothing', () => {
  const events: string[] = [];
  const visit = createPyqVisitTracker((name: string) => events.push(name));
  visit.close();
  visit.start();
  assert.deepEqual(events, []);
});

test('early answer starts tracking; unavailable fires once', () => {
  const events: string[] = [];
  const visit = createPyqVisitTracker((name: string) => events.push(name));
  visit.answer();
  visit.questionUnavailable();
  visit.questionUnavailable();
  visit.close();
  assert.deepEqual(events, ['pyq_visit_started', 'pyq_visit_first_answer', 'pyq_question_unavailable', 'pyq_exit_1_4']);
});

test('analytics exceptions are ignored', () => {
  const visit = createPyqVisitTracker(() => { throw new Error('mock'); });
  assert.doesNotThrow(() => { visit.start(); visit.answer(); visit.questionUnavailable(); visit.close(); });
});
