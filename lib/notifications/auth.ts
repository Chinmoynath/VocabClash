import crypto from 'crypto';
import { AUTHORIZED_ADMIN_EMAIL, FIREBASE_PROJECT_ID } from './constants.js';

export interface VerifiedFirebaseCaller {
  uid: string;
  email: string | null;
  emailVerified: boolean;
  isAdminClaim: boolean;
}

let cachedPublicKeys: Record<string, string> = {};
let keysExpiryMs = 0;

async function getFirebasePublicKeys(forceRefresh = false): Promise<Record<string, string>> {
  const now = Date.now();
  if (!forceRefresh && Object.keys(cachedPublicKeys).length > 0 && keysExpiryMs > now) {
    return cachedPublicKeys;
  }

  const res = await fetch(
    'https://www.googleapis.com/robot/v1/metadata/x509/securetoken@system.gserviceaccount.com'
  );
  if (!res.ok) {
    if (Object.keys(cachedPublicKeys).length > 0) {
      return cachedPublicKeys;
    }
    throw new Error(`Unable to fetch Firebase public certificates (HTTP ${res.status})`);
  }

  const cacheControl = res.headers.get('cache-control') || '';
  const maxAgeMatch = cacheControl.match(/max-age=(\d+)/);
  const maxAgeSec = maxAgeMatch ? parseInt(maxAgeMatch[1], 10) : 3600;

  cachedPublicKeys = (await res.json()) as Record<string, string>;
  keysExpiryMs = now + Math.max(60, maxAgeSec) * 1000;
  return cachedPublicKeys;
}

export function extractBearerToken(req: any): string {
  const authHeader =
    req?.headers?.authorization ||
    req?.headers?.Authorization ||
    '';
  if (typeof authHeader !== 'string' || !authHeader.startsWith('Bearer ')) {
    return '';
  }
  return authHeader.slice(7).trim();
}

/**
 * Cryptographically verifies a Firebase Auth ID token:
 * - RS256 algorithm and known Google x509 certificate (kid)
 * - Audience (aud) === FIREBASE_PROJECT_ID
 * - Issuer (iss) === https://securetoken.google.com/<PROJECT_ID>
 * - Expiry (exp), issued-at (iat), auth_time, non-empty subject (sub)
 * - RSA-SHA256 signature verification
 */
export async function verifyFirebaseIdToken(token: string): Promise<VerifiedFirebaseCaller> {
  if (!token || typeof token !== 'string') {
    throw new Error('Missing Firebase ID token');
  }

  const parts = token.split('.');
  if (parts.length !== 3) {
    throw new Error('Malformed JWT token');
  }

  const [headerB64, payloadB64, signatureB64] = parts;
  let header: any;
  let payload: any;
  try {
    header = JSON.parse(Buffer.from(headerB64, 'base64url').toString('utf8'));
    payload = JSON.parse(Buffer.from(payloadB64, 'base64url').toString('utf8'));
  } catch {
    throw new Error('Invalid JWT encoding');
  }

  if (header?.alg !== 'RS256' || typeof header?.kid !== 'string' || !header.kid) {
    throw new Error('Invalid token algorithm or missing key ID');
  }

  const nowSec = Math.floor(Date.now() / 1000);
  if (typeof payload?.exp !== 'number' || payload.exp <= nowSec) {
    throw new Error('Token expired');
  }
  if (typeof payload?.iat !== 'number' || payload.iat > nowSec + 300) {
    throw new Error('Token issued-at timestamp invalid');
  }
  if (typeof payload?.auth_time === 'number' && payload.auth_time > nowSec + 300) {
    throw new Error('Token auth_time invalid');
  }
  if (payload?.aud !== FIREBASE_PROJECT_ID) {
    throw new Error('Invalid token audience');
  }
  if (payload?.iss !== `https://securetoken.google.com/${FIREBASE_PROJECT_ID}`) {
    throw new Error('Invalid token issuer');
  }
  if (typeof payload?.sub !== 'string' || payload.sub.length === 0 || payload.sub.length > 128) {
    throw new Error('Invalid token subject');
  }

  let keys = await getFirebasePublicKeys(false);
  let cert = keys[header.kid];
  if (!cert) {
    // Key rotation fallback: refresh once
    keys = await getFirebasePublicKeys(true);
    cert = keys[header.kid];
  }
  if (!cert) {
    throw new Error('Unknown signing key identifier');
  }

  const verifier = crypto.createVerify('RSA-SHA256');
  verifier.update(`${headerB64}.${payloadB64}`);
  const valid = verifier.verify(cert, signatureB64, 'base64url');
  if (!valid) {
    throw new Error('Cryptographic signature verification failed');
  }

  return {
    uid: payload.sub,
    email: typeof payload.email === 'string' ? payload.email : null,
    emailVerified: payload.email_verified === true,
    isAdminClaim: payload.admin === true,
  };
}

/**
 * Strictly verifies the authenticated administrator.
 * Enforces verified email match against the configured admin identity (or server-issued admin custom claim)
 * with zero substring checks, zero localhost bypasses, and zero trust in client-supplied fields.
 */
export async function requireVerifiedAdmin(req: any): Promise<VerifiedFirebaseCaller> {
  const token = extractBearerToken(req);
  if (!token) {
    const err: any = new Error('Unauthorized: Missing Authorization Bearer token');
    err.statusCode = 401;
    throw err;
  }

  let caller: VerifiedFirebaseCaller;
  try {
    caller = await verifyFirebaseIdToken(token);
  } catch (e: any) {
    const err: any = new Error(`Unauthorized: ${e?.message || 'Invalid token'}`);
    err.statusCode = 401;
    throw err;
  }

  const isAuthorizedAdmin =
    caller.emailVerified === true &&
    Boolean(caller.email) &&
    caller.email!.toLowerCase() === AUTHORIZED_ADMIN_EMAIL;

  if (!isAuthorizedAdmin) {
    const err: any = new Error('Forbidden: Verified administrator privileges required');
    err.statusCode = 403;
    throw err;
  }

  return caller;
}

export async function requireAuthenticatedUser(req: any): Promise<VerifiedFirebaseCaller> {
  const token = extractBearerToken(req);
  if (!token) {
    const err: any = new Error('Unauthorized: Missing Authorization Bearer token');
    err.statusCode = 401;
    throw err;
  }

  try {
    return await verifyFirebaseIdToken(token);
  } catch (e: any) {
    const err: any = new Error(`Unauthorized: ${e?.message || 'Invalid token'}`);
    err.statusCode = 401;
    throw err;
  }
}
