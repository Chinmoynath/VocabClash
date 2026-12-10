import crypto from 'crypto';
import { getVercelOidcToken } from '@vercel/oidc';

function getGoogleCloudProjectNumber(): string {
  return process.env.GOOGLE_CLOUD_PROJECT_NUMBER?.trim() || '970204579955';
}

function getGoogleWifPoolId(): string {
  return process.env.GOOGLE_WIF_POOL_ID?.trim() || 'vercel';
}

function getGoogleWifProviderId(): string {
  return process.env.GOOGLE_WIF_PROVIDER_ID?.trim() || 'vercel';
}

function getDedicatedNotificationsSa(): string {
  return process.env.GOOGLE_NOTIFICATIONS_SERVICE_ACCOUNT_EMAIL?.trim() || '';
}

function getFallbackWifSa(): string {
  return process.env.GOOGLE_PLAY_SERVICE_ACCOUNT_EMAIL?.trim() || '';
}

export type GoogleAuthStage =
  | 'ok'
  | 'config_missing'
  | 'vercel_oidc'
  | 'wif_sts_exchange'
  | 'iam_impersonation'
  | 'service_account_json_fallback';

export interface GoogleAuthResolution {
  accessToken: string | null;
  authMode: 'keyless_wif_dedicated' | 'keyless_wif_fallback' | 'service_account_json_fallback' | 'unconfigured';
  serviceAccountEmail: string | null;
  stage?: GoogleAuthStage;
  upstreamStatus?: number;
  upstreamCode?: string;
  error?: string;
}

const SCOPES = [
  'https://www.googleapis.com/auth/datastore',
  'https://www.googleapis.com/auth/firebase.messaging',
];

let cachedToken: {
  token: string;
  expiresAtMs: number;
  authMode: GoogleAuthResolution['authMode'];
  email: string | null;
} | null = null;

function base64UrlEncode(input: string | Buffer): string {
  return Buffer.from(input).toString('base64url');
}

function sanitizeGoogleErrorText(raw: string): string {
  return raw
    .replace(/Bearer\s+[A-Za-z0-9._~+/-]+=*/gi, 'Bearer [REDACTED]')
    .replace(/ya29\.[A-Za-z0-9._-]+/g, '[REDACTED_TOKEN]')
    .replace(/eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+/g, '[REDACTED_JWT]')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 220);
}

async function parseGoogleUpstreamError(res: Response): Promise<{ code?: string; detail?: string }> {
  try {
    const raw = await res.text();
    if (!raw) return {};
    try {
      const json: any = JSON.parse(raw);
      // STS OAuth error shape: { error: "invalid_grant", error_description: "..." }
      if (typeof json?.error === 'string') {
        const code = sanitizeGoogleErrorText(json.error).slice(0, 64);
        const detail =
          typeof json?.error_description === 'string'
            ? sanitizeGoogleErrorText(json.error_description)
            : undefined;
        return { code, detail };
      }
      // Google API standard error shape: { error: { status: "PERMISSION_DENIED", message: "..." } }
      if (json?.error && typeof json.error === 'object') {
        const code =
          typeof json.error.status === 'string'
            ? sanitizeGoogleErrorText(json.error.status).slice(0, 64)
            : undefined;
        const detail =
          typeof json.error.message === 'string'
            ? sanitizeGoogleErrorText(json.error.message)
            : undefined;
        return { code, detail };
      }
    } catch {
      return { detail: sanitizeGoogleErrorText(raw) };
    }
    return {};
  } catch {
    return {};
  }
}

/**
 * Optional local-only fallback when explicit FIREBASE_SERVICE_ACCOUNT_JSON is provided
 * and Vercel OIDC keyless WIF is unavailable. Never generates or requires static keys in production.
 */
async function tryServiceAccountJsonFallback(): Promise<GoogleAuthResolution | null> {
  const rawJson = process.env.FIREBASE_SERVICE_ACCOUNT_JSON?.trim();
  if (!rawJson) return null;

  try {
    const sa = JSON.parse(rawJson);
    if (!sa?.client_email || !sa?.private_key) {
      return null;
    }

    const nowSec = Math.floor(Date.now() / 1000);
    const header = base64UrlEncode(JSON.stringify({ alg: 'RS256', typ: 'JWT' }));
    const claimSet = base64UrlEncode(
      JSON.stringify({
        iss: sa.client_email,
        scope: SCOPES.join(' '),
        aud: 'https://oauth2.googleapis.com/token',
        iat: nowSec,
        exp: nowSec + 3600,
      })
    );

    const signer = crypto.createSign('RSA-SHA256');
    signer.update(`${header}.${claimSet}`);
    const signature = signer.sign(sa.private_key, 'base64url');
    const assertion = `${header}.${claimSet}.${signature}`;

    const tokenRes = await fetch('https://oauth2.googleapis.com/token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
        assertion,
      }),
    });

    if (!tokenRes.ok) {
      const upstream = await parseGoogleUpstreamError(tokenRes);
      return {
        accessToken: null,
        authMode: 'unconfigured',
        serviceAccountEmail: sa.client_email,
        stage: 'service_account_json_fallback',
        upstreamStatus: tokenRes.status,
        upstreamCode: upstream.code,
        error: `OAuth token exchange failed (HTTP ${tokenRes.status}${upstream.code ? ` ${upstream.code}` : ''})${upstream.detail ? `: ${upstream.detail}` : ''}`,
      };
    }

    const tokenData: any = await tokenRes.json();
    const expiresInSec = typeof tokenData.expires_in === 'number' ? tokenData.expires_in : 3000;
    cachedToken = {
      token: tokenData.access_token,
      expiresAtMs: Date.now() + expiresInSec * 1000,
      authMode: 'service_account_json_fallback',
      email: sa.client_email,
    };

    return {
      accessToken: tokenData.access_token,
      authMode: 'service_account_json_fallback',
      serviceAccountEmail: sa.client_email,
      stage: 'ok',
    };
  } catch (err: any) {
    return {
      accessToken: null,
      authMode: 'unconfigured',
      serviceAccountEmail: null,
      stage: 'service_account_json_fallback',
      error: `Service account fallback error: ${sanitizeGoogleErrorText(err?.message || 'parse_failed')}`,
    };
  }
}

/**
 * Obtains a short-lived Google Cloud OAuth2 access token using keyless Vercel OIDC +
 * Google Cloud Workload Identity Federation.
 * Prefers dedicated GOOGLE_NOTIFICATIONS_SERVICE_ACCOUNT_EMAIL so FCM permissions are
 * isolated from Google Play Billing.
 */
export async function getNotificationsGoogleAccessToken(req?: any): Promise<GoogleAuthResolution> {
  const dedicatedSa = getDedicatedNotificationsSa();
  const fallbackSa = getFallbackWifSa();
  const targetServiceAccount = dedicatedSa || fallbackSa;
  const wifMode: GoogleAuthResolution['authMode'] = dedicatedSa
    ? 'keyless_wif_dedicated'
    : 'keyless_wif_fallback';

  const now = Date.now();
  if (
    cachedToken &&
    cachedToken.expiresAtMs > now + 60_000 &&
    (!targetServiceAccount || cachedToken.email === targetServiceAccount)
  ) {
    return {
      accessToken: cachedToken.token,
      authMode: cachedToken.authMode,
      serviceAccountEmail: cachedToken.email,
      stage: 'ok',
    };
  }

  let vercelOidcToken: string | null = null;
  let oidcReadErr: string | null = null;
  try {
    const token = await getVercelOidcToken();
    vercelOidcToken = typeof token === 'string' && token.trim() ? token.trim() : null;
  } catch (err: any) {
    oidcReadErr = err?.message ? sanitizeGoogleErrorText(String(err.message)) : null;
    vercelOidcToken = null;
  }

  if (!vercelOidcToken) {
    const headerVal =
      req?.headers?.['x-vercel-oidc-token'] ?? req?.headers?.['X-Vercel-Oidc-Token'];
    const headerToken = typeof headerVal === 'string' && headerVal.trim() ? headerVal.trim() : null;
    const envToken = process.env.VERCEL_OIDC_TOKEN?.trim() || null;
    vercelOidcToken = headerToken || envToken || null;
  }

  if (vercelOidcToken && targetServiceAccount) {
    const projectNumber = getGoogleCloudProjectNumber();
    const poolId = getGoogleWifPoolId();
    const providerId = getGoogleWifProviderId();

    try {
      const stsAudience = `//iam.googleapis.com/projects/${projectNumber}/locations/global/workloadIdentityPools/${poolId}/providers/${providerId}`;

      const stsRes = await fetch('https://sts.googleapis.com/v1/token', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          audience: stsAudience,
          grantType: 'urn:ietf:params:oauth:grant-type:token-exchange',
          requestedTokenType: 'urn:ietf:params:oauth:token-type:access_token',
          scope: 'https://www.googleapis.com/auth/cloud-platform',
          subjectTokenType: 'urn:ietf:params:oauth:token-type:jwt',
          subjectToken: vercelOidcToken,
        }),
      });

      if (!stsRes.ok) {
        const upstream = await parseGoogleUpstreamError(stsRes);
        return {
          accessToken: null,
          authMode: 'unconfigured',
          serviceAccountEmail: targetServiceAccount,
          stage: 'wif_sts_exchange',
          upstreamStatus: stsRes.status,
          upstreamCode: upstream.code,
          error: `WIF STS token exchange failed (HTTP ${stsRes.status}${upstream.code ? ` ${upstream.code}` : ''})${upstream.detail ? `: ${upstream.detail}` : ''}`,
        };
      }

      const stsData: any = await stsRes.json();
      const federatedToken = stsData?.access_token;
      if (!federatedToken) {
        return {
          accessToken: null,
          authMode: 'unconfigured',
          serviceAccountEmail: targetServiceAccount,
          stage: 'wif_sts_exchange',
          error: 'WIF STS response missing access_token',
        };
      }

      const impersonateUrl = `https://iamcredentials.googleapis.com/v1/projects/-/serviceAccounts/${encodeURIComponent(targetServiceAccount)}:generateAccessToken`;
      const iamRes = await fetch(impersonateUrl, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${federatedToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          scope: SCOPES,
        }),
      });

      if (!iamRes.ok) {
        const upstream = await parseGoogleUpstreamError(iamRes);
        return {
          accessToken: null,
          authMode: 'unconfigured',
          serviceAccountEmail: targetServiceAccount,
          stage: 'iam_impersonation',
          upstreamStatus: iamRes.status,
          upstreamCode: upstream.code,
          error: `WIF service account impersonation failed for ${targetServiceAccount} (HTTP ${iamRes.status}${upstream.code ? ` ${upstream.code}` : ''})${upstream.detail ? `: ${upstream.detail}` : ''}`,
        };
      }

      const iamData: any = await iamRes.json();
      if (!iamData?.accessToken) {
        return {
          accessToken: null,
          authMode: 'unconfigured',
          serviceAccountEmail: targetServiceAccount,
          stage: 'iam_impersonation',
          error: 'IAM generateAccessToken response missing accessToken',
        };
      }

      const expireMs = iamData.expireTime
        ? new Date(iamData.expireTime).getTime()
        : Date.now() + 3000 * 1000;

      cachedToken = {
        token: iamData.accessToken,
        expiresAtMs: expireMs,
        authMode: wifMode,
        email: targetServiceAccount,
      };

      return {
        accessToken: iamData.accessToken,
        authMode: wifMode,
        serviceAccountEmail: targetServiceAccount,
        stage: 'ok',
      };
    } catch (err: any) {
      return {
        accessToken: null,
        authMode: 'unconfigured',
        serviceAccountEmail: targetServiceAccount,
        stage: 'wif_sts_exchange',
        error: `WIF network exception: ${sanitizeGoogleErrorText(err?.message || 'network_error')}`,
      };
    }
  }

  // Optional local fallback only if explicitly configured
  const fallback = await tryServiceAccountJsonFallback();
  if (fallback) {
    return fallback;
  }

  return {
    accessToken: null,
    authMode: 'unconfigured',
    serviceAccountEmail: targetServiceAccount || null,
    stage: !targetServiceAccount ? 'config_missing' : 'vercel_oidc',
    error: !targetServiceAccount
      ? 'Set GOOGLE_NOTIFICATIONS_SERVICE_ACCOUNT_EMAIL for keyless WIF FCM delivery'
      : `Vercel OIDC token unavailable in current runtime${oidcReadErr ? ` (${oidcReadErr})` : ''}`,
  };
}

export function getGoogleAuthConfigSummary() {
  const dedicatedSa = getDedicatedNotificationsSa();
  const fallbackSa = getFallbackWifSa();
  return {
    dedicatedServiceAccountConfigured: Boolean(dedicatedSa),
    configuredServiceAccountEmail: dedicatedSa || fallbackSa || null,
    wifPoolConfigured: Boolean(
      getGoogleCloudProjectNumber() && getGoogleWifPoolId() && getGoogleWifProviderId()
    ),
    hasLocalServiceAccountFallback: Boolean(process.env.FIREBASE_SERVICE_ACCOUNT_JSON?.trim()),
  };
}
