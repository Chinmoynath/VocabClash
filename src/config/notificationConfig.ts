export interface VapidResolution {
  vapidKey: string;
  isConfigured: boolean;
  source: 'VITE_FIREBASE_VAPID_KEY' | 'VITE_FCM_VAPID_KEY' | 'conflict' | 'missing';
  hasConflict: boolean;
  warningMessage: string | null;
}

export interface VapidEnvLike {
  VITE_FIREBASE_VAPID_KEY?: string;
  VITE_FCM_VAPID_KEY?: string;
}

function readBuildTimePrimaryVapidKey(): string | undefined {
  try {
    return import.meta.env.VITE_FIREBASE_VAPID_KEY;
  } catch {
    return undefined;
  }
}

function readBuildTimeFallbackVapidKey(): string | undefined {
  try {
    return import.meta.env.VITE_FCM_VAPID_KEY;
  } catch {
    return undefined;
  }
}

/**
 * Centralized Web Push public VAPID key resolver.
 * - Primary: import.meta.env.VITE_FIREBASE_VAPID_KEY (explicit static reference for Vite build-time replacement)
 * - Fallback: import.meta.env.VITE_FCM_VAPID_KEY (existing Vercel Production variable)
 * - Conflict protection: If both are set with different values, refuses to silently switch
 *   and reports a clear configuration warning without generating a new key.
 */
export function resolveVapidConfig(envOverride?: VapidEnvLike): VapidResolution {
  const rawPrimary =
    envOverride !== undefined
      ? envOverride.VITE_FIREBASE_VAPID_KEY
      : readBuildTimePrimaryVapidKey();
  const rawFallback =
    envOverride !== undefined
      ? envOverride.VITE_FCM_VAPID_KEY
      : readBuildTimeFallbackVapidKey();

  const primary = typeof rawPrimary === 'string' ? rawPrimary.trim() : '';
  const fallback = typeof rawFallback === 'string' ? rawFallback.trim() : '';

  if (primary && fallback && primary !== fallback) {
    return {
      vapidKey: '',
      isConfigured: false,
      source: 'conflict',
      hasConflict: true,
      warningMessage:
        'Configuration conflict: both VITE_FIREBASE_VAPID_KEY and VITE_FCM_VAPID_KEY are set with different values. Align them or remove the duplicate variable so browser push registrations are not silently switched.',
    };
  }

  if (primary) {
    return {
      vapidKey: primary,
      isConfigured: true,
      source: 'VITE_FIREBASE_VAPID_KEY',
      hasConflict: false,
      warningMessage: null,
    };
  }

  if (fallback) {
    return {
      vapidKey: fallback,
      isConfigured: true,
      source: 'VITE_FCM_VAPID_KEY',
      hasConflict: false,
      warningMessage: null,
    };
  }

  return {
    vapidKey: '',
    isConfigured: false,
    source: 'missing',
    hasConflict: false,
    warningMessage:
      'Web Push public VAPID key is missing in this environment. Set VITE_FCM_VAPID_KEY (existing Vercel Production variable) or VITE_FIREBASE_VAPID_KEY.',
  };
}
