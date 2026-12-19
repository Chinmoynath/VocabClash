import { Capacitor } from '@capacitor/core';

export interface AppLifecycleEvent {
  isForeground: boolean;
  reason: string;
  timestamp: number;
}

type LifecycleListener = (event: AppLifecycleEvent) => void;

class AppLifecycleManager {
  private listeners = new Set<LifecycleListener>();
  private initialized = false;
  private foreground = true;
  private testOverrideBackgrounded: boolean | null = null;

  private ensureInitialized() {
    if (this.initialized) return;
    this.initialized = true;

    if (typeof document !== 'undefined') {
      this.foreground = document.visibilityState !== 'hidden';
      document.addEventListener('visibilitychange', () => {
        const nextForeground = document.visibilityState !== 'hidden';
        this.transition(nextForeground, 'visibilitychange');
      });
    }

    if (typeof window !== 'undefined') {
      window.addEventListener('pagehide', () => {
        this.transition(false, 'pagehide');
      });
      window.addEventListener('pageshow', () => {
        if (typeof document === 'undefined' || document.visibilityState !== 'hidden') {
          this.transition(true, 'pageshow');
        }
      });
      window.addEventListener('focus', () => {
        if (typeof document === 'undefined' || document.visibilityState !== 'hidden') {
          this.transition(true, 'window_focus');
        }
      });
    }

    if (typeof window !== 'undefined' && Capacitor.isNativePlatform()) {
      import('@capacitor/app')
        .then(({ App: CapApp }) => {
          CapApp.addListener('appStateChange', ({ isActive }) => {
            this.transition(isActive, 'capacitor_appStateChange');
          }).catch(() => {});
          CapApp.addListener('pause', () => {
            this.transition(false, 'capacitor_pause');
          }).catch(() => {});
          CapApp.addListener('resume', () => {
            this.transition(true, 'capacitor_resume');
          }).catch(() => {});
        })
        .catch(() => {});
    }
  }

  private transition(nextForeground: boolean, reason: string) {
    if (this.testOverrideBackgrounded !== null) {
      return;
    }
    if (this.foreground === nextForeground) {
      return;
    }
    this.foreground = nextForeground;
    const event: AppLifecycleEvent = {
      isForeground: nextForeground,
      reason,
      timestamp: Date.now(),
    };
    this.listeners.forEach((listener) => {
      try {
        listener(event);
      } catch (err) {
        console.warn('[AppLifecycle] Listener error:', err);
      }
    });
  }

  public isBackgrounded(): boolean {
    if (this.testOverrideBackgrounded !== null) {
      return this.testOverrideBackgrounded;
    }
    this.ensureInitialized();
    if (typeof document !== 'undefined' && document.visibilityState === 'hidden') {
      return true;
    }
    return !this.foreground;
  }

  public subscribe(listener: LifecycleListener): () => void {
    this.ensureInitialized();
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  public setBackgroundedForTests(backgrounded: boolean): void {
    this.ensureInitialized();
    this.testOverrideBackgrounded = backgrounded;
    const nextForeground = !backgrounded;
    if (this.foreground !== nextForeground) {
      this.foreground = nextForeground;
      const event: AppLifecycleEvent = {
        isForeground: nextForeground,
        reason: 'test_override',
        timestamp: Date.now(),
      };
      this.listeners.forEach((listener) => {
        try {
          listener(event);
        } catch {}
      });
    }
  }

  public resetForTests(): void {
    this.testOverrideBackgrounded = null;
    this.foreground =
      typeof document !== 'undefined' ? document.visibilityState !== 'hidden' : true;
  }
}

export const appLifecycleManager = new AppLifecycleManager();

export function isAppBackgrounded(): boolean {
  return appLifecycleManager.isBackgrounded();
}

export function subscribeAppLifecycle(listener: LifecycleListener): () => void {
  return appLifecycleManager.subscribe(listener);
}

export function setAppBackgroundedForTests(backgrounded: boolean): void {
  appLifecycleManager.setBackgroundedForTests(backgrounded);
}

export function resetAppLifecycleForTests(): void {
  appLifecycleManager.resetForTests();
}
