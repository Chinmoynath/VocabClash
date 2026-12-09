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

/**
 * Centralized Web Push public VAPID key resolver.
 * - Primary: VITE_FIREBASE_VAPID_KEY
 * - Fallback: VITE_FCM_VAPID_KEY (existing Vercel production variable)
 * - Conflict protection: If both are set with different values, refuses to silently switch
 *   and reports a clear configuration warning without generating a new key.
 */
export function resolveVapidConfig(envOverride?: VapidEnvLike): VapidResolution {
  const env: VapidEnvLike =
    envOverride ?? ((import.meta as any)?.env as VapidEnvLike | undefined) ?? {};

  const primary =
    typeof env.VITE_FIREBASE_VAPID_KEY === 'string'
      ? env.VITE_FIREBASE_VAPID_KEY.trim()
      : '';
  const fallback =
    typeof env.VITE_FCM_VAPID_KEY === 'string'
      ? env.VITE_FCM_VAPID_KEY.trim()
      : '';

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
