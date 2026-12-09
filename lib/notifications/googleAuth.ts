import crypto from 'crypto';
import { getVercelOidcToken } from '@vercel/oidc';

const GOOGLE_CLOUD_PROJECT_NUMBER = process.env.GOOGLE_CLOUD_PROJECT_NUMBER || '970204579955';
const GOOGLE_WIF_POOL_ID = process.env.GOOGLE_WIF_POOL_ID || 'vercel';
const GOOGLE_WIF_PROVIDER_ID = process.env.GOOGLE_WIF_PROVIDER_ID || 'vercel';

const DEDICATED_NOTIFICATIONS_SA =
  process.env.GOOGLE_NOTIFICATIONS_SERVICE_ACCOUNT_EMAIL?.trim() || '';

const FALLBACK_WIF_SA =
  process.env.GOOGLE_PLAY_SERVICE_ACCOUNT_EMAIL?.trim() || '';

export interface GoogleAuthResolution {
  accessToken: string | null;
  authMode: 'keyless_wif_dedicated' | 'keyless_wif_fallback' | 'service_account_json_fallback' | 'unconfigured';
  serviceAccountEmail: string | null;
  error?: string;
}

const SCOPES = [
  'https://www.googleapis.com/auth/datastore',
  'https://www.googleapis.com/auth/firebase.messaging',
];

let cachedToken: { token: string; expiresAtMs: number; authMode: GoogleAuthResolution['authMode']; email: string | null } | null = null;

function base64UrlEncode(input: string | Buffer): string {
  return Buffer.from(input).toString('base64url');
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
      return {
        accessToken: null,
        authMode: 'unconfigured',
        serviceAccountEmail: sa.client_email,
        error: `OAuth token exchange failed (HTTP ${tokenRes.status})`,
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
    };
  } catch (err: any) {
    return {
      accessToken: null,
      authMode: 'unconfigured',
      serviceAccountEmail: null,
      error: `Service account fallback error: ${err?.message || 'parse_failed'}`,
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
  const now = Date.now();
  if (cachedToken && cachedToken.expiresAtMs > now + 60_000) {
    return {
      accessToken: cachedToken.token,
      authMode: cachedToken.authMode,
      serviceAccountEmail: cachedToken.email,
    };
  }

  let vercelOidcToken: string | null = null;
  try {
    vercelOidcToken = await getVercelOidcToken();
  } catch {
    vercelOidcToken =
      (typeof req?.headers?.['x-vercel-oidc-token'] === 'string'
        ? req.headers['x-vercel-oidc-token']
        : null) ||
      process.env.VERCEL_OIDC_TOKEN ||
      null;
  }

  const targetServiceAccount = DEDICATED_NOTIFICATIONS_SA || FALLBACK_WIF_SA;
  const wifMode: GoogleAuthResolution['authMode'] = DEDICATED_NOTIFICATIONS_SA
    ? 'keyless_wif_dedicated'
    : 'keyless_wif_fallback';

  if (vercelOidcToken && targetServiceAccount) {
    try {
      const stsAudience = `//iam.googleapis.com/projects/${GOOGLE_CLOUD_PROJECT_NUMBER}/locations/global/workloadIdentityPools/${GOOGLE_WIF_POOL_ID}/providers/${GOOGLE_WIF_PROVIDER_ID}`;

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
        return {
          accessToken: null,
          authMode: 'unconfigured',
          serviceAccountEmail: targetServiceAccount,
          error: `WIF STS exchange failed (HTTP ${stsRes.status})`,
        };
      }

      const stsData: any = await stsRes.json();
      const federatedToken = stsData?.access_token;
      if (!federatedToken) {
        return {
          accessToken: null,
          authMode: 'unconfigured',
          serviceAccountEmail: targetServiceAccount,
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
          lifetime: '3600s',
        }),
      });

      if (!iamRes.ok) {
        return {
          accessToken: null,
          authMode: 'unconfigured',
          serviceAccountEmail: targetServiceAccount,
          error: `WIF service account impersonation failed (HTTP ${iamRes.status})`,
        };
      }

      const iamData: any = await iamRes.json();
      if (!iamData?.accessToken) {
        return {
          accessToken: null,
          authMode: 'unconfigured',
          serviceAccountEmail: targetServiceAccount,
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
      };
    } catch (err: any) {
      return {
        accessToken: null,
        authMode: 'unconfigured',
        serviceAccountEmail: targetServiceAccount,
        error: `WIF exception: ${err?.message || 'network_error'}`,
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
    error: !targetServiceAccount
      ? 'Set GOOGLE_NOTIFICATIONS_SERVICE_ACCOUNT_EMAIL for keyless WIF FCM delivery'
      : 'Vercel OIDC token unavailable in current runtime',
  };
}

export function getGoogleAuthConfigSummary() {
  return {
    dedicatedServiceAccountConfigured: Boolean(DEDICATED_NOTIFICATIONS_SA),
    configuredServiceAccountEmail: DEDICATED_NOTIFICATIONS_SA || FALLBACK_WIF_SA || null,
    wifPoolConfigured: Boolean(GOOGLE_CLOUD_PROJECT_NUMBER && GOOGLE_WIF_POOL_ID && GOOGLE_WIF_PROVIDER_ID),
    hasLocalServiceAccountFallback: Boolean(process.env.FIREBASE_SERVICE_ACCOUNT_JSON?.trim()),
  };
}
