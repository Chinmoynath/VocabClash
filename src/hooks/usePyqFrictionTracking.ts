import { useEffect, useRef } from 'react';
import { trackEvent } from '../services/analyticsService';
import { createPyqVisitTracker } from '../services/pyqVisitTracker.js';

/** Only call for the visible, ordinary PYQ drill, after onboarding. */
export function usePyqFrictionTracking(active: boolean, questionReady: boolean) {
  const visitRef = useRef<ReturnType<typeof createPyqVisitTracker> | null>(null);
  useEffect(() => {
    if (!active || typeof window === 'undefined') return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const begin = () => {
      if (visitRef.current) return;
      const visit = createPyqVisitTracker(trackEvent);
      visitRef.current = visit;
      // Avoid React StrictMode's synthetic mount/unmount and fleeting visits.
      timer = setTimeout(() => visit.start(), 750);
    };
    const end = () => {
      if (timer !== undefined) clearTimeout(timer);
      const visit = visitRef.current;
      visitRef.current = null;
      visit?.close();
    };
    const restore = (event: PageTransitionEvent) => {
      if (event.persisted) begin();
    };
    begin();
    window.addEventListener('pagehide', end);
    window.addEventListener('pageshow', restore);
    return () => {
      window.removeEventListener('pagehide', end);
      window.removeEventListener('pageshow', restore);
      end();
    };
  }, [active]);

  useEffect(() => {
    if (!active || questionReady) return;
    const timer = setTimeout(() => visitRef.current?.questionUnavailable(), 5000);
    return () => clearTimeout(timer);
  }, [active, questionReady]);

  return () => visitRef.current?.answer();
}
