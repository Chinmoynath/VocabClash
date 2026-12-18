/**
 * Safe storage access helpers for browser environments where accessing
 * window.localStorage / window.sessionStorage throws a DOMException SecurityError
 * (e.g. third-party storage disabled in cross-origin preview iframes).
 */

export function safeGetLocalStorage(key: string): string | null {
  if (typeof window === 'undefined') return null;
  try {
    return window.localStorage ? window.localStorage.getItem(key) : null;
  } catch {
    return null;
  }
}

export function safeSetLocalStorage(key: string, value: string): void {
  if (typeof window === 'undefined') return;
  try {
    if (window.localStorage) {
      window.localStorage.setItem(key, value);
    }
  } catch {
    // Non-fatal in restricted storage contexts
  }
}

export function safeRemoveLocalStorage(key: string): void {
  if (typeof window === 'undefined') return;
  try {
    if (window.localStorage) {
      window.localStorage.removeItem(key);
    }
  } catch {
    // Non-fatal in restricted storage contexts
  }
}

export function safeGetSessionStorage(key: string): string | null {
  if (typeof window === 'undefined') return null;
  try {
    return window.sessionStorage ? window.sessionStorage.getItem(key) : null;
  } catch {
    return null;
  }
}

export function safeSetSessionStorage(key: string, value: string): void {
  if (typeof window === 'undefined') return;
  try {
    if (window.sessionStorage) {
      window.sessionStorage.setItem(key, value);
    }
  } catch {
    // Non-fatal in restricted storage contexts
  }
}

export function safeRemoveSessionStorage(key: string): void {
  if (typeof window === 'undefined') return;
  try {
    if (window.sessionStorage) {
      window.sessionStorage.removeItem(key);
    }
  } catch {
    // Non-fatal in restricted storage contexts
  }
}
