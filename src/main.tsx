import './utils/firestoreNetworkProbe';
import {StrictMode} from 'react';
import {createRoot} from 'react-dom/client';
import {SpeedInsights} from '@vercel/speed-insights/react';
import {Analytics} from '@vercel/analytics/react';
import App from './App.tsx';
import './index.css';
import { ThemeProvider, readStoredThemePreference, resolveTheme } from './contexts/ThemeContext';
import { isWebBrowser, cleanupServiceWorkersIfNative, isNativeCapacitor, configureNativeStatusBar } from './utils/platform';
import { shouldEnableVercelTelemetry } from './utils/telemetryGate';

// Early initialization for native Capacitor Android status bar
if (typeof window !== 'undefined' && isNativeCapacitor()) {
  const initialTheme = resolveTheme(readStoredThemePreference());
  configureNativeStatusBar(initialTheme).catch(() => {});
}

// Guard against benign browser iframe IndexedDB teardown / closing events and Vite HMR websocket closure
if (typeof window !== 'undefined') {
  const isBenignTransientError = (text: string) => {
    const lower = text.toLowerCase();
    return (
      lower.includes('websocket closed without opened') ||
      lower.includes('failed to connect to websocket') ||
      lower.includes('@vite/client') ||
      lower.includes('vite:ws') ||
      lower.includes('database is closing') ||
      lower.includes('closing/hidden') ||
      lower.includes('connection is closing') ||
      lower.includes('idbdatabase') ||
      lower.includes('indexeddb')
    );
  };

  window.addEventListener('unhandledrejection', (event) => {
    const reason = event?.reason;
    const msg = reason?.message || String(reason || '');
    const stack = reason?.stack || '';
    if (isBenignTransientError(msg) || isBenignTransientError(stack)) {
      // Suppress benign iframe IDB connection teardown & Vite HMR WebSocket warnings
      event.preventDefault();
      if (typeof event.stopImmediatePropagation === 'function') {
        event.stopImmediatePropagation();
      }
    }
  });

  window.addEventListener('error', (event) => {
    const msg = event?.message || String(event?.error?.message || '');
    const filename = event?.filename || '';
    if (isBenignTransientError(msg) || isBenignTransientError(filename)) {
      event.preventDefault();
      if (typeof event.stopImmediatePropagation === 'function') {
        event.stopImmediatePropagation();
      }
    }
  });
}

// Service Worker handling:
// - On dev/preview hostnames (localhost, ais-dev-*, ais-pre-*): unregister any stale SW and clear caches so live code updates show immediately
// - In production web browser & PWA: register canonical /sw.js at scope '/' and migrate any legacy /service-worker.js registration
// - In native Capacitor: clean up any legacy SW or caches from prior TWA installs to avoid stale asset lockups
if (typeof window !== 'undefined') {
  if (isWebBrowser()) {
    const hostname = window.location.hostname || '';
    const isDevPreviewHost =
      hostname === 'localhost' ||
      hostname === '127.0.0.1' ||
      hostname.startsWith('ais-dev-') ||
      hostname.startsWith('ais-pre-');

    if ('serviceWorker' in navigator) {
      window.addEventListener('load', async () => {
        try {
          if (isDevPreviewHost) {
            const hadController = Boolean(navigator.serviceWorker.controller);
            const registrations = await navigator.serviceWorker.getRegistrations();
            await Promise.allSettled(registrations.map((reg) => reg.unregister()));
            if ('caches' in window) {
              const cacheNames = await caches.keys();
              await Promise.allSettled(
                cacheNames
                  .filter((name) => name.startsWith('vocabclash-'))
                  .map((name) => caches.delete(name))
              );
            }
            if (hadController) {
              const previewReloadKey = 'vocabclash_preview_sw_cleared_v2_18';
              try {
                if (!sessionStorage.getItem(previewReloadKey)) {
                  sessionStorage.setItem(previewReloadKey, '1');
                  window.location.reload();
                }
              } catch {}
            }
            return;
          }

          const registrations = await navigator.serviceWorker.getRegistrations();
          const legacyRegs = registrations.filter((reg) => {
            const scriptUrl =
              reg.active?.scriptURL || reg.installing?.scriptURL || reg.waiting?.scriptURL || '';
            return scriptUrl.endsWith('/service-worker.js') || scriptUrl.endsWith('/firebase-messaging-sw.js');
          });

          const hadController = Boolean(navigator.serviceWorker.controller);
          if (hadController) {
            let reloadedForSwUpdate = false;
            navigator.serviceWorker.addEventListener('controllerchange', () => {
              if (reloadedForSwUpdate) return;
              const reloadKey = 'vocabclash_sw_reloaded_v2_18';
              try {
                if (sessionStorage.getItem(reloadKey)) return;
                sessionStorage.setItem(reloadKey, '1');
              } catch {}
              reloadedForSwUpdate = true;
              window.location.reload();
            });
          }

          const canonicalReg = await navigator.serviceWorker.register('/sw.js', {
            scope: '/',
            updateViaCache: 'none',
          });
          canonicalReg.update().catch(() => {});

          // Cleanly retire duplicate legacy registrations only after canonical /sw.js is registered
          if (canonicalReg && legacyRegs.length > 0) {
            await Promise.allSettled(legacyRegs.map((reg) => reg.unregister()));
          }
        } catch (err) {
          console.warn('Service worker registration non-blocking notice:', err);
        }
      });
    }
  } else {
    cleanupServiceWorkersIfNative();
  }
}

const enableVercelTelemetry = shouldEnableVercelTelemetry();

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <ThemeProvider>
      <App />
      {enableVercelTelemetry && <SpeedInsights />}
      {enableVercelTelemetry && <Analytics />}
    </ThemeProvider>
  </StrictMode>,
);

