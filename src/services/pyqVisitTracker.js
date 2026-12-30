/**
 * In-memory GA4-only PYQ visit accounting. No persistence, network reads, or
 * question/user identifiers. Very short visits with no answer are ignored.
 * pagehide delivery is best effort; these events are not an exact cohort.
 */
export function createPyqVisitTracker(emit) {
  let started = false;
  let closed = false;
  let answers = 0;
  let unavailable = false;
  const send = (name) => {
    try { emit(name); } catch { /* Analytics must never interrupt practice. */ }
  };
  const start = () => {
    if (started || closed) return;
    started = true;
    send('pyq_visit_started');
  };
  return {
    start,
    answer() {
      if (closed) return;
      start();
      answers += 1;
      if (answers === 1) send('pyq_visit_first_answer');
    },
    questionUnavailable() {
      if (closed || unavailable) return;
      start();
      unavailable = true;
      send('pyq_question_unavailable');
    },
    close() {
      if (closed) return;
      closed = true;
      if (!started) return;
      send(answers === 0 ? 'pyq_exit_no_answer'
        : answers < 5 ? 'pyq_exit_1_4'
        : answers < 10 ? 'pyq_exit_5_9' : 'pyq_exit_10_plus');
    },
  };
}
