import { isNativeCapacitor } from './platform';

export interface TelemetryEnvironmentOverride {
  isNative?: boolean;
  hostname?: string;
}

/**
 * Enables Vercel Analytics & SpeedInsights ONLY on public production web domains.
 * Prevents background telemetry beacons and script fetches in:
 * - Native Capacitor Android shells
 * - Localhost / 127.0.0.1 / .local dev servers
 * - Cloud Run / AI Studio preview hosts (ais-dev-*, ais-pre-*, *.run.app)
 */
export function shouldEnableVercelTelemetry(override?: TelemetryEnvironmentOverride): boolean {
  const isNative = typeof override?.isNative === 'boolean' ? override.isNative : isNativeCapacitor();
  if (isNative) return false;

  const rawHost =
    typeof override?.hostname === 'string'
      ? override.hostname
      : typeof window !== 'undefined'
        ? window.location?.hostname || ''
        : '';

  const hostname = rawHost.trim().toLowerCase();
  if (!hostname) return false;

  if (
    hostname === 'localhost' ||
    hostname === '127.0.0.1' ||
    hostname === '0.0.0.0' ||
    hostname.endsWith('.local') ||
    hostname.endsWith('.run.app') ||
    hostname.startsWith('ais-dev-') ||
    hostname.startsWith('ais-pre-')
  ) {
    return false;
  }

  return true;
}
