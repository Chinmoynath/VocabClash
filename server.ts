import express from 'express';
import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
import dotenv from 'dotenv';
import { getVercelOidcToken } from '@vercel/oidc';
import Razorpay from 'razorpay';
import nodemailer from 'nodemailer';
import { GoogleGenAI } from '@google/genai';
import {
  processPyqEnrichmentBatch,
  isGeminiInQuotaCooldown,
  setGeminiQuotaCooldown,
  runGeminiJsonInteraction,
  isGeminiQuotaError,
} from './server/pyqEnrichmentLogic';
import {
  handleRegisterDevice,
  handleUnregisterDevice,
  handlePreferences,
  handleRecordOpenEvent,
  handleAdminGetStatus,
  handleAdminTestSend,
  handleUserInbox,
  handleUserDevices,
  handleAdminCampaigns,
} from './lib/notifications/handlers';
import { requireVerifiedAdmin as requireNotifAdmin } from './lib/notifications/auth';
import { getNotificationsGoogleAccessToken } from './lib/notifications/googleAuth';
import { getGlobalSystemConfig } from './lib/notifications/store';
import {
  commitWritesAtomicallyWithManifest,
  toFsValue as toManifestFsValue,
  ManifestOperationType,
} from './server/questionBankManifest';

dotenv.config();

const app = express();
const isProduction =
  process.env.NODE_ENV === 'production' ||
  (typeof __filename === 'string' && __filename.endsWith('.cjs')) ||
  (typeof process.argv[1] === 'string' && process.argv[1].endsWith('.cjs'));
const PORT = isProduction ? (Number(process.env.PORT) || 3000) : 3000;

// Lazy initialization for Gemini AI SDK
let genAIClient: GoogleGenAI | null = null;
function getGenAI(): GoogleGenAI | null {
  const apiKey = process.env.GEMINI_API_KEY || process.env.API_KEY || process.env.VITE_GEMINI_API_KEY;
  if (!apiKey) {
    return null;
  }
  if (!genAIClient) {
    genAIClient = new GoogleGenAI({
      apiKey,
      httpOptions: {
        headers: {
          'User-Agent': 'aistudio-build',
        },
        timeout: 30000,
      },
    });
  }
  return genAIClient;
}

app.use(express.json({ limit: '50mb' }));
app.use(express.urlencoded({ limit: '50mb', extended: true }));

// Create reusable Nodemailer Transporter
let mailTransporter: nodemailer.Transporter | null = null;

async function getMailTransporter(): Promise<nodemailer.Transporter> {
  if (mailTransporter) return mailTransporter;

  const smtpHost = process.env.SMTP_HOST;
  const smtpPort = process.env.SMTP_PORT ? parseInt(process.env.SMTP_PORT, 10) : 587;
  const smtpUser = process.env.SMTP_USER || process.env.GMAIL_USER;
  const smtpPass = process.env.SMTP_PASS || process.env.GMAIL_APP_PASSWORD;

  if (smtpHost && smtpUser && smtpPass) {
    mailTransporter = nodemailer.createTransport({
      host: smtpHost,
      port: smtpPort,
      secure: smtpPort === 465,
      auth: {
        user: smtpUser,
        pass: smtpPass,
      },
    });
    console.log(`[EMAIL SERVICE] Initialized SMTP transporter for host: ${smtpHost} as ${smtpUser}`);
  } else if (process.env.GMAIL_USER && process.env.GMAIL_APP_PASSWORD) {
    mailTransporter = nodemailer.createTransport({
      service: 'gmail',
      auth: {
        user: process.env.GMAIL_USER,
        pass: process.env.GMAIL_APP_PASSWORD,
      },
    });
    console.log(`[EMAIL SERVICE] Initialized Gmail transporter for ${process.env.GMAIL_USER}`);
  } else {
    // If no custom SMTP credentials in environment, generate test SMTP account
    try {
      const testAccount = await nodemailer.createTestAccount();
      mailTransporter = nodemailer.createTransport({
        host: testAccount.smtp.host,
        port: testAccount.smtp.port,
        secure: testAccount.smtp.secure,
        auth: {
          user: testAccount.user,
          pass: testAccount.pass,
        },
      });
      console.log(`[EMAIL SERVICE] Created development SMTP transporter (${testAccount.user})`);
    } catch (e) {
      // Fallback direct transporter
      mailTransporter = nodemailer.createTransport({
        host: 'localhost',
        port: 1025,
        ignoreTLS: true,
      });
    }
  }

  return mailTransporter;
}

// In-memory OTP Store for email verification
interface OtpEntry {
  otp: string;
  expiresAt: number;
  attempts: number;
  lastSentAt: number;
}
const otpStore = new Map<string, OtpEntry>();

// Clean up expired OTPs periodically
setInterval(() => {
  const now = Date.now();
  for (const [email, entry] of otpStore.entries()) {
    if (entry.expiresAt < now) {
      otpStore.delete(email);
    }
  }
}, 60 * 1000);

// Endpoint: Send OTP for Email Signup
app.post('/api/auth/send-otp', async (req, res) => {
  try {
    const { email, name } = req.body;
    if (!email || typeof email !== 'string' || !email.includes('@')) {
      return res.status(400).json({ error: 'A valid email address is required.' });
    }

    const normalizedEmail = email.trim().toLowerCase();
    const existing = otpStore.get(normalizedEmail);
    const now = Date.now();

    // Enforce 30-second rate limit between resends
    if (existing && now - existing.lastSentAt < 30 * 1000) {
      const waitSec = Math.ceil((30 * 1000 - (now - existing.lastSentAt)) / 1000);
      return res.status(429).json({ 
        error: `Please wait ${waitSec} seconds before requesting a new OTP.` 
      });
    }

    // Generate secure 6-digit numeric OTP
    const otpCode = Math.floor(100000 + Math.random() * 900000).toString();
    const expiresAt = now + 10 * 60 * 1000; // 10 minutes expiry

    otpStore.set(normalizedEmail, {
      otp: otpCode,
      expiresAt,
      attempts: 0,
      lastSentAt: now,
    });

    const senderName = 'VocabClash Arena';
    const senderEmail = process.env.SMTP_FROM || process.env.GMAIL_USER || 'noreply@vocabclash.app';
    const aspirantName = name?.trim() || 'Aspirant';

    // HTML Email Template
    const htmlContent = `
    <!DOCTYPE html>
    <html>
    <head>
      <meta charset="utf-8">
      <meta name="viewport" content="width=device-width, initial-scale=1.0">
      <title>VocabClash Verification Code</title>
    </head>
    <body style="margin: 0; padding: 0; background-color: #0d0b18; font-family: 'Segoe UI', Helvetica, Arial, sans-serif; color: #f1f5f9;">
      <table align="center" border="0" cellpadding="0" cellspacing="0" width="100%" style="max-width: 560px; margin: 30px auto; background-color: #151224; border-radius: 16px; border: 1px solid #312e81; overflow: hidden; box-shadow: 0 10px 30px rgba(0,0,0,0.5);">
        <!-- Header -->
        <tr>
          <td style="padding: 28px 24px 20px; background: linear-gradient(135deg, #1e1b4b 0%, #311042 100%); text-align: center; border-bottom: 1px solid #4338ca;">
            <div style="font-size: 24px; font-weight: 900; letter-spacing: -0.5px; color: #fbbf24; margin-bottom: 4px;">
              ⚡ VOCABCLASH ARENA
            </div>
            <div style="font-size: 12px; color: #cbd5e1; font-weight: 600; text-transform: uppercase; letter-spacing: 1px;">
              Govt Exams Battleground • SSC • Banking • CDS • UPSC
            </div>
          </td>
        </tr>

        <!-- Body -->
        <tr>
          <td style="padding: 32px 28px;">
            <p style="font-size: 16px; line-height: 1.5; color: #e2e8f0; margin: 0 0 16px 0;">
              Hello <strong style="color: #60a5fa;">${aspirantName}</strong>,
            </p>
            <p style="font-size: 14px; line-height: 1.6; color: #94a3b8; margin: 0 0 24px 0;">
              Thank you for registering on VocabClash! Use the official 6-digit verification code below to complete your account setup and secure your battle rank:
            </p>

            <!-- OTP Box -->
            <table align="center" border="0" cellpadding="0" cellspacing="0" style="margin: 24px auto;">
              <tr>
                <td style="background-color: #0f0d1b; border: 2px solid #f59e0b; border-radius: 12px; padding: 16px 36px; text-align: center; box-shadow: inset 0 2px 8px rgba(0,0,0,0.6);">
                  <span style="font-family: 'Courier New', Courier, monospace; font-size: 36px; font-weight: 900; letter-spacing: 10px; color: #fbbf24; display: block;">
                    ${otpCode}
                  </span>
                </td>
              </tr>
            </table>

            <p style="font-size: 12px; color: #94a3b8; text-align: center; margin: 0 0 24px 0;">
              ⏱️ This code is valid for <strong>10 minutes</strong>.
            </p>

            <div style="background-color: #1e1b4b; border-left: 4px solid #6366f1; padding: 12px 16px; border-radius: 6px; margin: 20px 0;">
              <p style="font-size: 12px; color: #cbd5e1; margin: 0; line-height: 1.5;">
                🔒 <strong>Security Tip:</strong> Never share this OTP with anyone. VocabClash staff will never ask for your verification code.
              </p>
            </div>

            <p style="font-size: 13px; color: #64748b; line-height: 1.5; margin: 24px 0 0 0;">
              If you did not request this verification, you can safely ignore this email.
            </p>
          </td>
        </tr>

        <!-- Footer -->
        <tr>
          <td style="padding: 18px 24px; background-color: #0a0814; text-align: center; border-top: 1px solid #1e1b4b;">
            <p style="font-size: 11px; color: #64748b; margin: 0;">
              VocabClash Arena &copy; 2026. All rights reserved.
            </p>
          </td>
        </tr>
      </table>
    </body>
    </html>
    `;

    try {
      const transporter = await getMailTransporter();
      const info = await transporter.sendMail({
        from: `"${senderName}" <${senderEmail}>`,
        to: normalizedEmail,
        subject: `Your VocabClash Verification Code: ${otpCode}`,
        text: `Hello ${aspirantName},\n\nYour VocabClash verification code is: ${otpCode}\n\nThis code will expire in 10 minutes.\n\nNever share this code with anyone.`,
        html: htmlContent,
      });

      console.log(`[EMAIL DISPATCHED] Verification email sent to ${normalizedEmail}. MessageId: ${info.messageId}`);
      if (nodemailer.getTestMessageUrl(info)) {
        console.log(`[ETHEREAL PREVIEW URL] ${nodemailer.getTestMessageUrl(info)}`);
      }
    } catch (mailErr: any) {
      console.error('[EMAIL DISPATCH ERROR]', mailErr);
      // Even if SMTP server encounters transient network, we still have the OTP registered
    }

    res.json({
      success: true,
      message: `A 6-digit verification code was sent to ${normalizedEmail}. Please check your inbox and spam folder.`,
      expiresInMinutes: 10,
    });
  } catch (error: any) {
    console.error('Error in send-otp:', error);
    res.status(500).json({ error: 'Failed to send verification email. Please try again.' });
  }
});

// Endpoint: Verify OTP for Email Signup
app.post('/api/auth/verify-otp', (req, res) => {
  try {
    const { email, otp } = req.body;
    if (!email || !otp) {
      return res.status(400).json({ error: 'Email and OTP code are required.' });
    }

    const normalizedEmail = email.trim().toLowerCase();
    const entry = otpStore.get(normalizedEmail);
    const now = Date.now();

    if (!entry) {
      return res.status(400).json({ 
        error: 'No OTP found for this email or it has expired. Please request a new code.' 
      });
    }

    if (entry.expiresAt < now) {
      otpStore.delete(normalizedEmail);
      return res.status(400).json({ 
        error: 'Verification code has expired. Please request a new one.' 
      });
    }

    if (entry.attempts >= 5) {
      otpStore.delete(normalizedEmail);
      return res.status(429).json({ 
        error: 'Too many incorrect attempts. Please request a new verification code.' 
      });
    }

    const providedOtp = String(otp).trim();
    if (entry.otp !== providedOtp) {
      entry.attempts += 1;
      const remaining = 5 - entry.attempts;
      return res.status(400).json({ 
        error: `Incorrect verification code. ${remaining} attempt(s) remaining.` 
      });
    }

    // OTP is valid! Consume it.
    otpStore.delete(normalizedEmail);

    res.json({
      success: true,
      message: 'Email successfully verified!',
    });
  } catch (error: any) {
    console.error('Error in verify-otp:', error);
    res.status(500).json({ error: 'Verification failed. Please try again.' });
  }
});

// Lazy-init Razorpay client
function getRazorpay(): Razorpay | null {
  const keyId = process.env.RAZORPAY_KEY_ID;
  const keySecret = process.env.RAZORPAY_KEY_SECRET;
  if (!keyId || !keySecret) {
    return null;
  }
  return new Razorpay({
    key_id: keyId,
    key_secret: keySecret,
  });
}

// Config endpoint: return public Key ID and status
app.get('/api/payment/config', (req, res) => {
  const keyId = process.env.RAZORPAY_KEY_ID || process.env.VITE_RAZORPAY_KEY_ID || null;
  res.json({
    enabled: Boolean(keyId),
    keyId: keyId || null,
    currency: 'INR',
  });
});

// Create Order endpoint (requires verified Firebase account)
app.post('/api/payment/create-order', async (req, res) => {
  try {
    const caller = await requireVerifiedEmailCaller(req, res, 'Please verify your email address before purchasing VocabClash VIP.');
    if (!caller) return;

    const { amount, currency = 'INR', receipt, notes } = req.body;

    if (!amount || amount <= 0) {
      return res.status(400).json({ error: 'Invalid amount' });
    }

    const rzp = getRazorpay();
    if (!rzp) {
      // If Razorpay keys aren't configured yet in server environment, provide a mock test order ID for development preview
      const fallbackKeyId = process.env.RAZORPAY_KEY_ID || process.env.VITE_RAZORPAY_KEY_ID || 'rzp_test_placeholder';
      return res.json({
        id: `order_sim_${Date.now()}`,
        amount: Math.round(amount * 100),
        currency,
        receipt: receipt || `rec_${Date.now()}`,
        status: 'created',
        isSimulation: true,
        keyId: fallbackKeyId,
      });
    }

    const options = {
      amount: Math.round(amount * 100), // amount in paise
      currency,
      receipt: receipt || `rcpt_${Date.now()}`,
      notes: { ...(notes || {}), verifiedUid: caller.uid },
    };

    const order = await rzp.orders.create(options);
    res.json({
      ...order,
      keyId: process.env.RAZORPAY_KEY_ID,
    });
  } catch (error: any) {
    console.error('Error creating Razorpay order:', error);
    res.status(500).json({
      error: error.message || 'Failed to create Razorpay order',
    });
  }
});

// Verify Payment endpoint (requires verified Firebase account)
app.post('/api/payment/verify', async (req, res) => {
  try {
    const caller = await requireVerifiedEmailCaller(req, res, 'Please verify your email address before verifying VocabClash VIP payment.');
    if (!caller) return;

    const { razorpay_order_id, razorpay_payment_id, razorpay_signature } = req.body;

    const keySecret = process.env.RAZORPAY_KEY_SECRET;
    if (!keySecret) {
      // In development simulation mode without keySecret
      return res.json({
        success: true,
        message: 'Payment verified in development simulation mode',
      });
    }

    if (!razorpay_order_id || !razorpay_payment_id || !razorpay_signature) {
      return res.status(400).json({ success: false, error: 'Missing verification parameters' });
    }

    const generatedSignature = crypto
      .createHmac('sha256', keySecret)
      .update(`${razorpay_order_id}|${razorpay_payment_id}`)
      .digest('hex');

    const isValid = generatedSignature === razorpay_signature;
    if (isValid) {
      res.json({ success: true, message: 'Payment verified successfully' });
    } else {
      res.status(400).json({ success: false, error: 'Invalid payment signature' });
    }
  } catch (error: any) {
    console.error('Error verifying payment:', error);
    res.status(500).json({ success: false, error: error.message || 'Verification failed' });
  }
});

function parseJwtPayload(token: string): any {
  try {
    const base64Url = token.split('.')[1];
    if (!base64Url) return null;
    const base64 = base64Url.replace(/-/g, '+').replace(/_/g, '/');
    const jsonPayload = Buffer.from(base64, 'base64').toString('utf8');
    return JSON.parse(jsonPayload);
  } catch {
    return null;
  }
}

function toFsValueHelper(val: any): any {
  if (val === null || val === undefined) return { nullValue: null };
  if (typeof val === 'boolean') return { booleanValue: val };
  if (typeof val === 'number') {
    if (Number.isInteger(val)) return { integerValue: String(val) };
    return { doubleValue: val };
  }
  if (typeof val === 'string') return { stringValue: val };
  if (Array.isArray(val)) {
    return { arrayValue: { values: val.map(toFsValueHelper) } };
  }
  if (typeof val === 'object') {
    const fields: Record<string, any> = {};
    for (const [k, v] of Object.entries(val)) {
      if (v !== undefined) {
        fields[k] = toFsValueHelper(v);
      }
    }
    return { mapValue: { fields } };
  }
  return { stringValue: String(val) };
}

// Public certificates cache for Firebase Auth ID token verification
let cachedFirebasePublicKeys: { [kid: string]: string } = {};
let firebaseKeysExpiry = 0;

async function getFirebasePublicKeys(): Promise<{ [kid: string]: string }> {
  const now = Date.now();
  if (cachedFirebasePublicKeys && firebaseKeysExpiry > now) {
    return cachedFirebasePublicKeys;
  }

  try {
    const res = await fetch(
      'https://www.googleapis.com/robot/v1/metadata/x509/securetoken@system.gserviceaccount.com'
    );
    if (!res.ok) throw new Error(`HTTP ${res.status}`);

    const cacheControl = res.headers.get('cache-control') || '';
    const maxAgeMatch = cacheControl.match(/max-age=(\d+)/);
    const maxAgeSec = maxAgeMatch ? parseInt(maxAgeMatch[1], 10) : 3600;

    cachedFirebasePublicKeys = await res.json();
    firebaseKeysExpiry = now + maxAgeSec * 1000;
    return cachedFirebasePublicKeys;
  } catch (err) {
    console.error('[Verify] Failed to fetch Firebase public certs:', err);
    if (Object.keys(cachedFirebasePublicKeys).length > 0) {
      return cachedFirebasePublicKeys;
    }
    throw new Error('Unable to fetch Firebase authentication keys');
  }
}

interface VerifiedFirebaseCaller {
  uid: string;
  email?: string;
  emailVerified: boolean;
  signInProvider: string | null;
  isAnonymousOrGuest: boolean;
}

const FIREBASE_PROJECT_ID = 'tactile-world-jq6d2';

async function verifyFirebaseIdToken(token: string, projectId: string): Promise<VerifiedFirebaseCaller> {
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
    throw new Error('Invalid token encoding');
  }

  if (header.alg !== 'RS256' || !header.kid) {
    throw new Error('Invalid token header algorithm or missing key ID');
  }

  const nowSec = Math.floor(Date.now() / 1000);
  if (payload.exp && payload.exp < nowSec) {
    throw new Error('Token expired');
  }
  if (payload.iat && payload.iat > nowSec + 300) {
    throw new Error('Token issued in the future');
  }
  if (payload.aud !== projectId) {
    throw new Error(`Invalid audience: expected ${projectId}`);
  }
  if (payload.iss !== `https://securetoken.google.com/${projectId}`) {
    throw new Error('Invalid issuer');
  }
  if (!payload.sub || typeof payload.sub !== 'string') {
    throw new Error('Missing token subject (UID)');
  }

  const publicKeys = await getFirebasePublicKeys();
  const cert = publicKeys[header.kid];
  if (!cert) {
    throw new Error('Unknown key identifier (kid)');
  }

  const verifier = crypto.createVerify('RSA-SHA256');
  verifier.update(`${headerB64}.${payloadB64}`);
  const isSignatureValid = verifier.verify(cert, signatureB64, 'base64url');

  if (!isSignatureValid) {
    throw new Error('Cryptographic signature verification failed');
  }

  const signInProvider =
    typeof payload.firebase?.sign_in_provider === 'string'
      ? payload.firebase.sign_in_provider
      : null;
  const cleanEmail = typeof payload.email === 'string' ? payload.email.trim().toLowerCase() : '';
  const isAnonymousOrGuest =
    signInProvider === 'anonymous' ||
    cleanEmail.endsWith('@guest.vocabclash.internal');

  return {
    uid: payload.sub,
    email: payload.email,
    emailVerified: payload.email_verified === true,
    signInProvider,
    isAnonymousOrGuest,
  };
}

async function extractVerifiedBearerCaller(req: any): Promise<VerifiedFirebaseCaller | null> {
  const authHeader = req.headers.authorization || '';
  if (!authHeader.startsWith('Bearer ')) {
    return null;
  }
  const idToken = authHeader.slice(7).trim();
  if (!idToken) return null;
  return verifyFirebaseIdToken(idToken, FIREBASE_PROJECT_ID);
}

async function requireVerifiedEmailCaller(
  req: any,
  res: any,
  verificationMessage: string
): Promise<VerifiedFirebaseCaller | null> {
  const authHeader = req.headers.authorization || '';
  const idToken = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
  if (!idToken) {
    res.status(401).json({
      success: false,
      code: 'AUTH_REQUIRED',
      error: 'Authentication required. Please sign in first.',
    });
    return null;
  }

  let caller: VerifiedFirebaseCaller;
  try {
    caller = await verifyFirebaseIdToken(idToken, FIREBASE_PROJECT_ID);
  } catch (authErr: any) {
    res.status(401).json({
      success: false,
      code: 'INVALID_AUTH_TOKEN',
      error: `Unauthorized: ${authErr?.message || 'Invalid Firebase ID token'}`,
    });
    return null;
  }

  if (caller.isAnonymousOrGuest || !caller.emailVerified) {
    res.status(403).json({
      success: false,
      code: 'EMAIL_VERIFICATION_REQUIRED',
      error: verificationMessage,
    });
    return null;
  }

  return caller;
}

let cachedServerPlayAccessToken: string | null = null;
let serverPlayTokenExpiry = 0;

async function getServerGooglePlayAccessToken(req: any): Promise<string | null> {
  const now = Date.now();
  if (cachedServerPlayAccessToken && serverPlayTokenExpiry > now + 60000) {
    return cachedServerPlayAccessToken;
  }

  let vercelOidcToken: string | null = null;
  try {
    vercelOidcToken = await getVercelOidcToken();
  } catch {
    vercelOidcToken =
      req?.headers?.['x-vercel-oidc-token'] ||
      process.env.VERCEL_OIDC_TOKEN ||
      null;
  }

  if (!vercelOidcToken) {
    console.warn('[WIF] Missing Vercel OIDC token in x-vercel-oidc-token header or VERCEL_OIDC_TOKEN env.');
    return null;
  }

  const projectNumber = process.env.GOOGLE_CLOUD_PROJECT_NUMBER || '970204579955';
  const poolId = process.env.GOOGLE_WIF_POOL_ID || 'vercel';
  const providerId = process.env.GOOGLE_WIF_PROVIDER_ID || 'vercel';
  const saEmail = process.env.GOOGLE_PLAY_SERVICE_ACCOUNT_EMAIL || 'vocabclash-play-billing@tactile-world-jq6d2.iam.gserviceaccount.com';

  const stsAudience = `//iam.googleapis.com/projects/${projectNumber}/locations/global/workloadIdentityPools/${poolId}/providers/${providerId}`;

  let federatedToken = '';
  try {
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
      const stsErr = await stsRes.text();
      console.error('[WIF] STS token exchange failed:', stsRes.status, stsErr);
      return null;
    }

    const stsData = await stsRes.json();
    federatedToken = stsData.access_token;
  } catch (err: any) {
    console.error('[WIF] STS request network exception:', err?.message || err);
    return null;
  }

  if (!federatedToken) {
    console.error('[WIF] STS response missing access_token');
    return null;
  }

  const impersonateUrl = `https://iamcredentials.googleapis.com/v1/projects/-/serviceAccounts/${encodeURIComponent(saEmail)}:generateAccessToken`;

  let googleAccessToken = '';
  let expireTimeStr: string | null = null;
  try {
    const iamRes = await fetch(impersonateUrl, {
      method: 'POST',
      headers: {
        'Authorization': `Bearer ${federatedToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        scope: [
          'https://www.googleapis.com/auth/androidpublisher',
          'https://www.googleapis.com/auth/datastore',
        ],
      }),
    });

    if (!iamRes.ok) {
      const iamErr = await iamRes.text();
      console.error('[WIF] IAM service account impersonation failed:', iamRes.status, iamErr);
      return null;
    }

    const iamData = await iamRes.json();
    googleAccessToken = iamData.accessToken;
    expireTimeStr = iamData.expireTime;
  } catch (err: any) {
    console.error('[WIF] IAM request network exception:', err?.message || err);
    return null;
  }

  if (!googleAccessToken) {
    console.error('[WIF] IAM response missing accessToken');
    return null;
  }

  cachedServerPlayAccessToken = googleAccessToken;
  serverPlayTokenExpiry = expireTimeStr ? new Date(expireTimeStr).getTime() : now + 3600000;
  return cachedServerPlayAccessToken;
}

// Google Play Billing Verification Endpoint
app.post('/api/payments/google/verify', async (req, res) => {
  try {
    const projectId = 'tactile-world-jq6d2';
    const databaseId = 'ai-studio-vocabclashgovtex-f49a3d8d-a36c-4264-be13-35bd86c794c3';
    const packageName = process.env.GOOGLE_PLAY_PACKAGE_NAME || 'in.vocabclash.twa';
    const baseUrl = `https://firestore.googleapis.com/v1/projects/${projectId}/databases/${databaseId}/documents`;

    // 1. Authenticate caller using cryptographically verified Firebase ID Token
    const authHeader = req.headers.authorization || '';
    const isBearer = authHeader.startsWith('Bearer ');
    const idToken = isBearer ? authHeader.slice(7).trim() : '';

    if (!idToken) {
      return res.status(401).json({
        success: false,
        verified: false,
        error: 'Unauthorized: Missing Firebase ID token in Authorization header',
      });
    }

    let verifiedCaller: VerifiedFirebaseCaller;
    try {
      verifiedCaller = await verifyFirebaseIdToken(idToken, projectId);
    } catch (authErr: any) {
      return res.status(401).json({
        success: false,
        verified: false,
        error: `Unauthorized: ${authErr.message}`,
      });
    }

    const verifiedUid = verifiedCaller.uid;
    const { purchaseToken, sku, productId, planId, isRestore } = req.body || {};
    const isRestoreRequest = isRestore === true;

    // Require verified email for all new purchases; guests cannot buy VIP.
    // Unverified existing accounts may only restore a pre-existing VIP/owned token (never create new purchases).
    if (verifiedCaller.isAnonymousOrGuest) {
      return res.status(403).json({
        success: false,
        verified: false,
        code: 'EMAIL_VERIFICATION_REQUIRED',
        error: 'Please sign in with a verified email or Google account before purchasing VocabClash VIP.',
      });
    }
    if (!verifiedCaller.emailVerified && !isRestoreRequest) {
      return res.status(403).json({
        success: false,
        verified: false,
        code: 'EMAIL_VERIFICATION_REQUIRED',
        error: 'Please verify your email address before purchasing VocabClash VIP.',
      });
    }

    // 2. Validate input parameters
    if (!purchaseToken || typeof purchaseToken !== 'string' || purchaseToken.trim().length < 5) {
      return res.status(400).json({
        success: false,
        verified: false,
        error: 'Invalid or missing Google Play purchase token. Entitlement not granted.',
      });
    }

    const candidateProduct = (productId || sku || '').trim();

    // 3. Obtain Trusted Server Access Token via WIF for Google Play & Firestore Operations
    const serverAccessToken = await getServerGooglePlayAccessToken(req);
    if (!serverAccessToken) {
      console.warn('[Google Play] Keyless Vercel OIDC / WIF authentication could not be completed.');
      return res.status(503).json({
        success: false,
        verified: false,
        error: 'Keyless Vercel OIDC / Workload Identity Federation authentication failed. Please ensure OpenID Connect is enabled in Vercel project settings.',
      });
    }

    // 4. Token Replay Protection (Server Identity): Check if purchaseToken has already been claimed
    const tokenHash = crypto.createHash('sha256').update(purchaseToken).digest('hex');
    const tokenRecordUrl = `${baseUrl}/google_play_purchases/${tokenHash}`;
    let existingTokenClaimedByCaller = false;

    try {
      const existingTokenRes = await fetch(tokenRecordUrl, {
        headers: { 'Authorization': `Bearer ${serverAccessToken}` },
      });

      if (existingTokenRes.ok) {
        const tokenDoc = await existingTokenRes.json();
        const claimedBy = tokenDoc?.fields?.claimedByUid?.stringValue;
        if (claimedBy && claimedBy !== verifiedUid) {
          console.warn(`[Token Replay] Purchase token already claimed by ${claimedBy}, caller is ${verifiedUid}`);
          return res.status(409).json({
            success: false,
            verified: false,
            error: 'This Google Play purchase has already been claimed by another account.',
          });
        }
        if (claimedBy === verifiedUid) {
          existingTokenClaimedByCaller = true;
        }
      }
    } catch (replayErr) {
      console.warn('[Token Replay] Check notice:', replayErr);
    }

    if (!verifiedCaller.emailVerified && isRestoreRequest && !existingTokenClaimedByCaller) {
      let existingUserIsPremium = false;
      try {
        const userDocRes = await fetch(`${baseUrl}/users/${verifiedUid}`, {
          headers: { 'Authorization': `Bearer ${serverAccessToken}` },
        });
        if (userDocRes.ok) {
          const userDoc = await userDocRes.json();
          existingUserIsPremium =
            userDoc?.fields?.subscription?.mapValue?.fields?.isPremium?.booleanValue === true;
        }
      } catch {
        // fallback false
      }
      if (!existingUserIsPremium) {
        return res.status(403).json({
          success: false,
          verified: false,
          code: 'EMAIL_VERIFICATION_REQUIRED',
          error: 'Please verify your email address before activating a new VocabClash VIP purchase.',
        });
      }
    }

    // 5. Verify purchase with Google Play Developer API (Android Publisher v3)
    let verifiedProductId = candidateProduct;
    let verifiedExpiryTimeMs: number | null = null;
    let verifiedOrderId: string = `GPA-${Date.now()}`;
    let verifiedState: string = 'ACTIVE';
    let isAcknowledged = false;

    if (candidateProduct !== 'vocabclash_lifetime') {
      const playUrl = `https://androidpublisher.googleapis.com/androidpublisher/v3/applications/${packageName}/purchases/subscriptionsv2/tokens/${encodeURIComponent(purchaseToken)}`;
      const playRes = await fetch(playUrl, {
        headers: { 'Authorization': `Bearer ${serverAccessToken}` },
      });

        if (!playRes.ok) {
          const playErr = await playRes.text();
          console.error('[Google Play API] Subscription verification error:', playRes.status, playErr);
          return res.status(400).json({
            success: false,
            verified: false,
            error: `Google Play API rejected purchase verification (${playRes.status})`,
          });
        }

        const subData = await playRes.json();
        const state = subData.subscriptionState;
        const lineItem = subData.lineItems?.[0];
        verifiedProductId = lineItem?.productId || candidateProduct;
        isAcknowledged = subData.acknowledgementState === 'ACKNOWLEDGEMENT_STATE_ACKNOWLEDGED';
        verifiedOrderId = subData.latestOrderId || verifiedOrderId;

        const expiryTimeIso = lineItem?.expiryTime;
        if (expiryTimeIso) {
          verifiedExpiryTimeMs = new Date(expiryTimeIso).getTime();
        }

        const nowMs = Date.now();
        const isCurrentlyEntitled =
          state === 'SUBSCRIPTION_STATE_ACTIVE' ||
          state === 'SUBSCRIPTION_STATE_IN_GRACE_PERIOD' ||
          (state === 'SUBSCRIPTION_STATE_CANCELED' && verifiedExpiryTimeMs !== null && verifiedExpiryTimeMs > nowMs);

        if (!isCurrentlyEntitled) {
          return res.status(400).json({
            success: false,
            verified: false,
            error: `Subscription is not currently active in Google Play (State: ${state})`,
          });
        }

        verifiedState = state;
      } else {
        // Branch B: One-Time Lifetime Product Verification via purchases.productsv2.getproductpurchasev2
        const playUrl = `https://androidpublisher.googleapis.com/androidpublisher/v3/applications/${packageName}/purchases/productsv2/tokens/${encodeURIComponent(purchaseToken)}`;
        const playRes = await fetch(playUrl, {
          headers: { 'Authorization': `Bearer ${serverAccessToken}` },
        });

        if (!playRes.ok) {
          const playErr = await playRes.text();
          console.error('[Google Play API] Productsv2 verification error:', playRes.status, playErr);
          return res.status(400).json({
            success: false,
            verified: false,
            error: `Google Play API rejected product verification (${playRes.status})`,
          });
        }

        const prodData = await playRes.json();
        
        // 1. Verify purchaseStateContext.purchaseState is PURCHASED (reject CANCELLED or PENDING)
        const purchaseState =
          prodData.purchaseStateContext?.purchaseState ||
          prodData.purchaseState ||
          '';

        if (purchaseState !== 'PURCHASED' && purchaseState !== 0) {
          return res.status(400).json({
            success: false,
            verified: false,
            error: `One-time purchase state is not complete (purchaseState: ${purchaseState || 'UNKNOWN'})`,
          });
        }

        // 2. Verify productLineItem contains productId = vocabclash_lifetime (never trust client claims)
        const lineItems = Array.isArray(prodData.productLineItem)
          ? prodData.productLineItem
          : prodData.productLineItem
          ? [prodData.productLineItem]
          : Array.isArray(prodData.lineItems)
          ? prodData.lineItems
          : [];

        const hasLifetimeProduct = lineItems.some((item: any) => item.productId === 'vocabclash_lifetime');
        if (!hasLifetimeProduct && prodData.productId !== 'vocabclash_lifetime') {
          return res.status(400).json({
            success: false,
            verified: false,
            error: 'Google Play response does not contain the vocabclash_lifetime product.',
          });
        }

        verifiedProductId = 'vocabclash_lifetime';

        // 3. Obtain actual orderId from Google if available
        const matchedItem = lineItems.find((item: any) => item.productId === 'vocabclash_lifetime') || lineItems[0];
        verifiedOrderId = matchedItem?.orderId || prodData.orderId || prodData.latestOrderId || verifiedOrderId;

        // 4. Acknowledgement state from Google's response
        isAcknowledged =
          prodData.acknowledgementState === 'ACKNOWLEDGEMENT_STATE_ACKNOWLEDGED' ||
          prodData.acknowledgementState === 1 ||
          prodData.acknowledgementState === true;

        verifiedExpiryTimeMs = null;
        verifiedState = 'PURCHASED';
      }

    // 5. Map confirmed product to internal VocabClash plan
    const isLifetime = verifiedProductId === 'vocabclash_lifetime';
    let effectivePlanId = planId || 'quarterly';
    if (verifiedProductId === 'vocabclash_monthly') effectivePlanId = 'monthly';
    else if (verifiedProductId === 'vocabclash_quarterly') effectivePlanId = 'quarterly';
    else if (verifiedProductId === 'vocabclash_half_yearly') effectivePlanId = 'six_months';
    else if (verifiedProductId === 'vocabclash_yearly') effectivePlanId = 'annual';
    else if (verifiedProductId === 'vocabclash_lifetime') effectivePlanId = 'lifetime';

    const now = Date.now();
    const planName = isLifetime
      ? 'Life Time'
      : effectivePlanId === 'monthly'
      ? 'Monthly'
      : effectivePlanId === 'six_months'
      ? '6 Months'
      : effectivePlanId === 'annual'
      ? 'Annual'
      : 'Quarterly';

    const renewDate = isLifetime
      ? 'Lifetime Active'
      : verifiedExpiryTimeMs
      ? `Renews ${new Date(verifiedExpiryTimeMs).toLocaleDateString('en-US', {
          month: 'short',
          day: 'numeric',
          year: 'numeric',
        })} at ${new Date(verifiedExpiryTimeMs).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' })}`
      : 'Active Subscription';

    const subscriptionPayload = {
      isPremium: true,
      planId: effectivePlanId,
      planName,
      subscribedAt: now,
      renewalDate: renewDate,
      autoRenew: !isLifetime && verifiedState === 'SUBSCRIPTION_STATE_ACTIVE',
      provider: 'google_play',
      orderId: verifiedOrderId,
      purchaseType: isLifetime ? 'one_time' : 'subscription',
      expiresAt: isLifetime ? null : verifiedExpiryTimeMs,
      verifiedAt: now,
    };

    // 6. Ensure user document existence & atomically write entitlement and token registry to Firestore
    const userDocUrl = `${baseUrl}/users/${verifiedUid}`;
    let userDocExists = false;
    try {
      const userDocCheckRes = await fetch(userDocUrl, {
        headers: { 'Authorization': `Bearer ${serverAccessToken}` },
      });
      userDocExists = userDocCheckRes.ok;
    } catch {
      userDocExists = false;
    }

    const userWrite = userDocExists
      ? {
          update: {
            name: `projects/${projectId}/databases/${databaseId}/documents/users/${verifiedUid}`,
            fields: {
              subscription: toFsValueHelper(subscriptionPayload),
              updatedAt: toFsValueHelper(now),
            },
          },
          updateMask: {
            fieldPaths: ['subscription', 'updatedAt'],
          },
        }
      : {
          update: {
            name: `projects/${projectId}/databases/${databaseId}/documents/users/${verifiedUid}`,
            fields: {
              uid: toFsValueHelper(verifiedUid),
              ...(verifiedCaller.email ? { email: toFsValueHelper(verifiedCaller.email) } : {}),
              subscription: toFsValueHelper(subscriptionPayload),
              updatedAt: toFsValueHelper(now),
            },
          },
          updateMask: {
            fieldPaths: ['uid', 'subscription', 'updatedAt', ...(verifiedCaller.email ? ['email'] : [])],
          },
        };

    const commitUrl = `${baseUrl}:commit`;
    const commitRes = await fetch(commitUrl, {
      method: 'POST',
      headers: {
        'Authorization': `Bearer ${serverAccessToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        writes: [
          userWrite,
          {
            update: {
              name: `projects/${projectId}/databases/${databaseId}/documents/google_play_purchases/${tokenHash}`,
              fields: {
                claimedByUid: toFsValueHelper(verifiedUid),
                productId: toFsValueHelper(verifiedProductId),
                orderId: toFsValueHelper(verifiedOrderId),
                verifiedAt: toFsValueHelper(now),
                expiresAt: toFsValueHelper(verifiedExpiryTimeMs),
                state: toFsValueHelper(verifiedState),
              },
            },
          },
        ],
      }),
    });

    if (!commitRes.ok) {
      const errorText = await commitRes.text();
      console.error('[Google Play Verification] Firestore commit failed:', commitRes.status, errorText);
      return res.status(commitRes.status).json({
        success: false,
        verified: false,
        error: `Entitlement write failed (${commitRes.status}): ${errorText}`,
      });
    }

    // 7. Explicit confirmation: verify that BOTH entitlement and purchase token registry persisted
    try {
      const verifyDocRes = await fetch(userDocUrl, {
        headers: { 'Authorization': `Bearer ${serverAccessToken}` },
      });
      if (!verifyDocRes.ok) {
        console.error('[Google Play Verification] Entitlement users/{uid} could not be verified after commit');
        return res.status(500).json({
          success: false,
          verified: false,
          error: 'Firestore entitlement could not be verified after commit.',
        });
      }
      const verifyDocJson = await verifyDocRes.json();
      const confirmedSub = verifyDocJson?.fields?.subscription?.mapValue?.fields;
      if (!confirmedSub || confirmedSub?.isPremium?.booleanValue !== true) {
        console.error('[Google Play Verification] Entitlement subscription is not active in Firestore');
        return res.status(500).json({
          success: false,
          verified: false,
          error: 'Firestore entitlement verification failed: subscription is not active.',
        });
      }
    } catch (verifyReadErr: any) {
      console.error('[Google Play Verification] Post-commit user document read failed:', verifyReadErr);
      return res.status(500).json({
        success: false,
        verified: false,
        error: 'Firestore entitlement could not be verified after commit.',
      });
    }

    const purchaseDocUrl = `${baseUrl}/google_play_purchases/${tokenHash}`;
    try {
      const verifyPurchaseRes = await fetch(purchaseDocUrl, {
        headers: { 'Authorization': `Bearer ${serverAccessToken}` },
      });
      if (!verifyPurchaseRes.ok) {
        console.error('[Google Play Verification] google_play_purchases/{tokenHash} could not be verified after commit');
        return res.status(500).json({
          success: false,
          verified: false,
          error: 'Google Play token registry could not be confirmed in cloud database.',
        });
      }
    } catch (verifyPurchaseErr: any) {
      console.error('[Google Play Verification] Post-commit token registry read failed:', verifyPurchaseErr);
      return res.status(500).json({
        success: false,
        verified: false,
        error: 'Google Play token registry could not be confirmed in cloud database.',
      });
    }

    res.json({
      success: true,
      verified: true,
      isAcknowledged,
      message: 'Google Play purchase verified by Developer API and entitlement granted',
      subscription: subscriptionPayload,
    });
  } catch (error: any) {
    console.error('Error during Google Play verification:', error);
    res.status(500).json({
      success: false,
      verified: false,
      error: error.message || 'Google Play purchase verification failed',
    });
  }
});

// ==========================================
// Custom 6-Digit Friend Lobby Server Endpoints
// ==========================================
interface ServerFriendLobby {
  code: string;
  roomId: string;
  host: any;
  guest?: any;
  category: string;
  exam: string;
  roundCount: number;
  status: 'waiting' | 'ready' | 'starting' | 'in_progress' | 'cancelled' | 'expired';
  questions?: any[];
  hostReady: boolean;
  guestReady: boolean;
  createdAt: number;
  expiresAt: number;
  updatedAt: number;
}

const serverLobbies = new Map<string, ServerFriendLobby>();
const serverLiveRooms = new Map<string, any>();

// Realtime 1v1 Random Matchmaking In-Memory Queue (Zero Latency Dual-Channel Coordinator)
interface ServerQueueEntry {
  uid: string;
  player: any;
  category: string;
  exam: string;
  roundCount: number;
  questions: any[];
  status: 'waiting' | 'matched' | 'cancelled';
  createdAt: number;
  heartbeatAt: number;
  matchedRoomId?: string;
  matchedOpponent?: any;
  matchedQuestions?: any[];
}

const serverMatchmakingQueue = new Map<string, ServerQueueEntry>();

// Periodic cleanup of stale lobbies & matchmaking queue (> 10s old)
setInterval(() => {
  const now = Date.now();
  for (const [code, lobby] of serverLobbies.entries()) {
    if (lobby.expiresAt < now || lobby.status === 'cancelled') {
      serverLobbies.delete(code);
    }
  }
  for (const [roomId, room] of serverLiveRooms.entries()) {
    if (room.updatedAt && now - room.updatedAt > 3600000) {
      serverLiveRooms.delete(roomId);
    }
  }
  for (const [uid, entry] of serverMatchmakingQueue.entries()) {
    if (entry.status === 'cancelled' || now - entry.heartbeatAt > 12000 || now - entry.createdAt > 20000) {
      serverMatchmakingQueue.delete(uid);
    }
  }
}, 5000);

// Fast 1v1 Matchmaking Join / Match Endpoint
app.post('/api/matchmaking/join', async (req, res) => {
  try {
    let bearerCaller: VerifiedFirebaseCaller | null = null;
    try {
      bearerCaller = await extractVerifiedBearerCaller(req);
    } catch (authErr: any) {
      return res.status(401).json({
        success: false,
        code: 'INVALID_AUTH_TOKEN',
        error: `Unauthorized: ${authErr?.message || 'Invalid Firebase ID token'}`,
      });
    }

    const { player, category = 'mixed', exam = 'SSC CGL', roundCount = 10, questions = [] } = req.body;
    if (!player || !player.id) {
      return res.status(400).json({ success: false, error: 'Player profile with id is required' });
    }

    if (bearerCaller) {
      if (!bearerCaller.isAnonymousOrGuest && !bearerCaller.emailVerified) {
        return res.status(403).json({
          success: false,
          code: 'EMAIL_VERIFICATION_REQUIRED',
          error: 'Please verify your email address to join competitive 1v1 matchmaking.',
        });
      }
      if (player.id !== bearerCaller.uid) {
        return res.status(403).json({
          success: false,
          code: 'UID_MISMATCH',
          error: 'Authenticated user does not match matchmaking player ID.',
        });
      }
    } else if (
      typeof player.email === 'string' &&
      player.email.trim().length > 0 &&
      !player.email.trim().toLowerCase().endsWith('@guest.vocabclash.internal')
    ) {
      return res.status(403).json({
        success: false,
        code: 'EMAIL_VERIFICATION_REQUIRED',
        error: 'Verified Firebase authentication is required for registered email accounts.',
      });
    }

    const uid = bearerCaller ? bearerCaller.uid : player.id;
    const now = Date.now();

    // Look for another waiting human candidate in queue (excluding current player, active within last 12s, matching category)
    let matchedCandidate: ServerQueueEntry | null = null;
    for (const [cId, candidate] of serverMatchmakingQueue.entries()) {
      if (
        cId !== uid &&
        candidate.status === 'waiting' &&
        now - candidate.heartbeatAt < 12000
      ) {
        const matchesCategory =
          category === 'mixed' ||
          candidate.category === 'mixed' ||
          candidate.category === category;
        if (matchesCategory) {
          matchedCandidate = candidate;
          break;
        }
      }
    }

    if (matchedCandidate) {
      // Instant Match Found!
      const sortedPair = [uid, matchedCandidate.uid].sort();
      const matchId = `duel_1v1_${sortedPair[0].slice(0, 6)}_${sortedPair[1].slice(0, 6)}_${Date.now()}`;
      
      const sharedQuestions = (matchedCandidate.questions && matchedCandidate.questions.length > 0)
        ? matchedCandidate.questions
        : (questions && questions.length > 0 ? questions : []);

      // Update matched candidate in queue
      matchedCandidate.status = 'matched';
      matchedCandidate.matchedRoomId = matchId;
      matchedCandidate.matchedOpponent = player;
      matchedCandidate.matchedQuestions = sharedQuestions;
      serverMatchmakingQueue.set(matchedCandidate.uid, matchedCandidate);

      // Register the live room on the server
      const liveRoomData = {
        id: matchId,
        roomId: matchId,
        mode: roundCount === 10 ? 'quick_duel' : '1v1_ranked',
        category,
        exam,
        roundCount,
        player1: player,
        player2: matchedCandidate.player,
        questions: sharedQuestions,
        status: 'in_progress',
        scores: {
          [player.id]: 0,
          [matchedCandidate.player.id]: 0,
        },
        combos: {
          [player.id]: 0,
          [matchedCandidate.player.id]: 0,
        },
        answers: {
          [player.id]: [],
          [matchedCandidate.player.id]: [],
        },
        completedPlayers: [],
        activeEmotes: [],
        createdAt: now,
        updatedAt: now,
      };
      serverLiveRooms.set(matchId, liveRoomData);

      console.log(`[MATCHMAKING-SERVER] Instant match created: ${player.name} (${uid}) vs ${matchedCandidate.player.name} (${matchedCandidate.uid}) in room ${matchId}`);

      return res.json({
        success: true,
        matched: true,
        roomId: matchId,
        opponent: matchedCandidate.player,
        questions: sharedQuestions,
        isRealPlayer: true,
      });
    }

    // No immediate match: register in waiting queue
    const myEntry: ServerQueueEntry = {
      uid,
      player,
      category,
      exam,
      roundCount,
      questions,
      status: 'waiting',
      createdAt: now,
      heartbeatAt: now,
    };
    serverMatchmakingQueue.set(uid, myEntry);

    console.log(`[MATCHMAKING-SERVER] Player entered queue: ${player.name} (${uid}). Waiting pool size: ${serverMatchmakingQueue.size}`);

    return res.json({
      success: true,
      matched: false,
      waiting: true,
    });
  } catch (error: any) {
    console.error('Error in matchmaking join:', error);
    res.status(500).json({ success: false, error: error.message });
  }
});

// Fast Matchmaking Poll Endpoint (checks every 300-400ms)
app.post('/api/matchmaking/poll', (req, res) => {
  try {
    const { uid } = req.body;
    if (!uid) {
      return res.status(400).json({ success: false, error: 'uid is required' });
    }

    const entry = serverMatchmakingQueue.get(uid);
    if (!entry) {
      return res.json({ success: true, matched: false, queueExpired: true });
    }

    // Refresh heartbeat
    entry.heartbeatAt = Date.now();
    serverMatchmakingQueue.set(uid, entry);

    if (entry.status === 'matched' && entry.matchedRoomId && entry.matchedOpponent) {
      console.log(`[MATCHMAKING-SERVER] Poll returned match for ${uid} -> room ${entry.matchedRoomId}`);
      return res.json({
        success: true,
        matched: true,
        roomId: entry.matchedRoomId,
        opponent: entry.matchedOpponent,
        questions: entry.matchedQuestions || [],
        isRealPlayer: true,
      });
    }

    return res.json({
      success: true,
      matched: false,
      status: entry.status,
    });
  } catch (error: any) {
    res.status(500).json({ success: false, error: error.message });
  }
});

// Matchmaking Cancel / Leave Endpoint
app.post('/api/matchmaking/leave', (req, res) => {
  try {
    const { uid } = req.body;
    if (uid) {
      serverMatchmakingQueue.delete(uid);
      console.log(`[MATCHMAKING-SERVER] Player ${uid} left matchmaking queue`);
    }
    res.json({ success: true });
  } catch (error: any) {
    res.status(500).json({ success: false, error: error.message });
  }
});

// Create or Register Lobby Endpoint (requires verified email Firebase account)
app.post('/api/lobby/create', async (req, res) => {
  try {
    const caller = await requireVerifiedEmailCaller(
      req,
      res,
      'Please verify your email address before creating a 6-digit Friend Lobby.'
    );
    if (!caller) return;

    const { 
      code: customCode, 
      roomId: customRoomId, 
      host, 
      category = 'mixed', 
      exam = 'SSC_CGL', 
      roundCount = 20, 
      questions = [] 
    } = req.body;

    if (!host || !host.id) {
      return res.status(400).json({ success: false, error: 'Host player profile is required' });
    }
    if (host.id !== caller.uid) {
      return res.status(403).json({ success: false, error: 'Host ID must match verified account UID' });
    }

    // Use requested code if provided and valid, otherwise generate unique 6-digit code
    let code = (customCode && typeof customCode === 'string') 
      ? customCode.trim().replace(/\D/g, '') 
      : '';
    
    if (code.length !== 6) {
      code = Math.floor(100000 + Math.random() * 900000).toString();
      while (serverLobbies.has(code)) {
        code = Math.floor(100000 + Math.random() * 900000).toString();
      }
    }

    const roomId = customRoomId || `duel_friend_${code}_${Date.now()}`;
    const now = Date.now();
    const lobby: ServerFriendLobby = {
      code,
      roomId,
      host,
      category,
      exam,
      roundCount,
      status: 'waiting',
      questions,
      hostReady: true,
      guestReady: false,
      createdAt: now,
      expiresAt: now + 3600000, // 1 hour TTL
      updatedAt: now,
    };

    serverLobbies.set(code, lobby);
    console.log(`[LOBBY] Created/Registered 6-digit lobby ${code} by ${host.name} (${host.id})`);
    res.json({ success: true, code, roomId, lobby });
  } catch (error: any) {
    console.error('Error creating lobby:', error);
    res.status(500).json({ success: false, error: error.message || 'Failed to create lobby' });
  }
});

// Join Lobby Endpoint (requires verified email Firebase account)
app.post('/api/lobby/join', async (req, res) => {
  try {
    const caller = await requireVerifiedEmailCaller(
      req,
      res,
      'Please verify your email address before joining a 6-digit Friend Lobby.'
    );
    if (!caller) return;

    const { code, guest } = req.body;
    if (!code || typeof code !== 'string') {
      return res.status(400).json({ success: false, error: '6-digit room code is required' });
    }
    if (!guest || !guest.id) {
      return res.status(400).json({ success: false, error: 'Guest player profile is required' });
    }
    if (guest.id !== caller.uid) {
      return res.status(403).json({ success: false, error: 'Guest ID must match verified account UID' });
    }

    const cleanCode = code.trim().replace(/\D/g, '');
    const lobby = serverLobbies.get(cleanCode);

    if (!lobby) {
      return res.status(404).json({ success: false, error: `Room #${cleanCode} not found on server. Please check the code with your friend.` });
    }

    if (lobby.status !== 'waiting' && lobby.guest?.id !== guest.id) {
      return res.status(400).json({ success: false, error: 'Lobby is already full or battle is already in progress.' });
    }

    if (lobby.expiresAt < Date.now()) {
      serverLobbies.delete(cleanCode);
      return res.status(410).json({ success: false, error: 'This lobby has expired. Ask your friend to create a new one.' });
    }

    // Join player as guest
    lobby.guest = guest;
    lobby.guestReady = true;
    lobby.status = 'ready';
    lobby.updatedAt = Date.now();
    serverLobbies.set(cleanCode, lobby);

    console.log(`[LOBBY] Player ${guest.name} (${guest.id}) joined lobby ${cleanCode}`);
    res.json({ success: true, lobby });
  } catch (error: any) {
    console.error('Error joining lobby:', error);
    res.status(500).json({ success: false, error: error.message || 'Failed to join lobby' });
  }
});

// Get Lobby Status Endpoint
app.get('/api/lobby/:code', (req, res) => {
  const code = (req.params.code || '').trim().replace(/\D/g, '');
  const lobby = serverLobbies.get(code);
  if (!lobby) {
    return res.status(404).json({ success: false, error: 'Lobby not found' });
  }
  res.json({ success: true, lobby });
});

// Start Match in Lobby Endpoint (requires verified email Firebase account matching host)
app.post('/api/lobby/start', async (req, res) => {
  try {
    const caller = await requireVerifiedEmailCaller(
      req,
      res,
      'Please verify your email address before starting a Friend Lobby match.'
    );
    if (!caller) return;

    const { code, hostId, questions } = req.body;
    const cleanCode = (code || '').trim().replace(/\D/g, '');
    const lobby = serverLobbies.get(cleanCode);

    if (!lobby) {
      return res.status(404).json({ success: false, error: 'Lobby not found' });
    }

    if (lobby.host.id !== caller.uid || lobby.host.id !== hostId) {
      return res.status(403).json({ success: false, error: 'Only the host can start the duel' });
    }

    if (!lobby.guest) {
      return res.status(400).json({ success: false, error: 'Waiting for friend to join before starting' });
    }

    lobby.status = 'in_progress';
    if (questions && Array.isArray(questions) && questions.length > 0) {
      lobby.questions = questions;
    }
    lobby.updatedAt = Date.now();
    serverLobbies.set(cleanCode, lobby);

    // Also initialize serverLiveRoom
    const liveRoomData = {
      id: lobby.roomId,
      roomId: lobby.roomId,
      mode: 'friend_lobby',
      category: lobby.category,
      exam: lobby.exam,
      roundCount: lobby.roundCount,
      player1: lobby.host,
      player2: lobby.guest,
      questions: lobby.questions || questions || [],
      status: 'in_progress',
      scores: {
        [lobby.host.id]: 0,
        [lobby.guest.id]: 0,
      },
      combos: {
        [lobby.host.id]: 0,
        [lobby.guest.id]: 0,
      },
      answers: {
        [lobby.host.id]: [],
        [lobby.guest.id]: [],
      },
      completedPlayers: [],
      activeEmotes: [],
      createdAt: Date.now(),
      updatedAt: Date.now(),
    };
    serverLiveRooms.set(lobby.roomId, liveRoomData);

    console.log(`[LOBBY] Match started for room ${cleanCode} (RoomId: ${lobby.roomId})`);
    res.json({ success: true, lobby, liveRoom: liveRoomData });
  } catch (error: any) {
    console.error('Error starting lobby:', error);
    res.status(500).json({ success: false, error: error.message || 'Failed to start match' });
  }
});

// Live Room Sync Endpoint (Score, Answers, Emotes fallback)
app.post('/api/match/room/sync', (req, res) => {
  try {
    const { roomId, playerId, score, combo, answerRecord, emote, isLastQuestion } = req.body;
    if (!roomId) {
      return res.status(400).json({ success: false, error: 'roomId is required' });
    }

    let room = serverLiveRooms.get(roomId);
    if (!room) {
      room = {
        id: roomId,
        roomId,
        scores: {},
        combos: {},
        answers: {},
        completedPlayers: [],
        activeEmotes: [],
        updatedAt: Date.now(),
      };
      serverLiveRooms.set(roomId, room);
    }

    if (playerId) {
      if (typeof score === 'number') {
        room.scores = room.scores || {};
        room.scores[playerId] = score;
      }
      if (typeof combo === 'number') {
        room.combos = room.combos || {};
        room.combos[playerId] = combo;
      }
      if (answerRecord) {
        room.answers = room.answers || {};
        room.answers[playerId] = room.answers[playerId] || [];
        // Avoid duplicate answers
        const exists = room.answers[playerId].some((a: any) => a.questionId === answerRecord.questionId);
        if (!exists) {
          room.answers[playerId].push(answerRecord);
        }
      }
      if (isLastQuestion) {
        room.completedPlayers = room.completedPlayers || [];
        if (!room.completedPlayers.includes(playerId)) {
          room.completedPlayers.push(playerId);
        }
      }

      // Check for dual completion or forfeit
      if (room.completedPlayers && (room.completedPlayers.length >= 2 || (isLastQuestion && room.forfeitedBy))) {
        const p1Id = room.player1?.id;
        const p2Id = room.player2?.id;
        const p1Score = (p1Id ? room.scores?.[p1Id] : 0) ?? 0;
        const p2Score = (p2Id ? room.scores?.[p2Id] : 0) ?? 0;
        
        let winnerId = '';
        let loserId = '';
        if (room.forfeitedBy) {
          loserId = room.forfeitedBy;
          winnerId = loserId === p1Id ? (p2Id || '') : (p1Id || '');
        } else {
          winnerId = p1Score > p2Score ? p1Id : (p2Score > p1Score ? p2Id : 'draw');
          loserId = winnerId === p1Id ? p2Id : (winnerId === p2Id ? p1Id : '');
        }

        room.status = 'completed';
        room.finalResult = {
          winnerId,
          loserId,
          player1FinalScore: p1Score,
          player2FinalScore: p2Score,
          player1LPChange: winnerId === p1Id ? 30 : (winnerId === 'draw' ? 5 : -15),
          player2LPChange: winnerId === p2Id ? 30 : (winnerId === 'draw' ? 5 : -15),
          finalised: true,
        };
      }
    }

    if (emote) {
      room.activeEmotes = room.activeEmotes || [];
      room.activeEmotes.push({
        ...emote,
        timestamp: Date.now(),
      });
      // Keep only last 10 seconds of emotes
      room.activeEmotes = room.activeEmotes.filter((e: any) => Date.now() - e.timestamp < 10000);
    }

    room.updatedAt = Date.now();
    serverLiveRooms.set(roomId, room);
    res.json({ success: true, room });
  } catch (error: any) {
    res.status(500).json({ success: false, error: error.message });
  }
});

// Live Room Forfeit Endpoint (Forfeiting player automatically takes a loss, non-forfeiting opponent wins)
app.post('/api/match/room/forfeit', (req, res) => {
  try {
    const { roomId, forfeitingPlayerId } = req.body;
    if (!roomId) {
      return res.status(400).json({ success: false, error: 'roomId is required' });
    }
    const room = serverLiveRooms.get(roomId);
    if (room) {
      room.forfeitedBy = forfeitingPlayerId;
      const p1Id = room.player1?.id;
      const p2Id = room.player2?.id;
      const winnerId = forfeitingPlayerId === p1Id ? p2Id : p1Id;
      const p1Score = (p1Id ? room.scores?.[p1Id] : 0) ?? 0;
      const p2Score = (p2Id ? room.scores?.[p2Id] : 0) ?? 0;

      room.status = 'completed';
      room.finalResult = {
        winnerId: winnerId || '',
        loserId: forfeitingPlayerId,
        player1FinalScore: p1Score,
        player2FinalScore: p2Score,
        player1LPChange: forfeitingPlayerId === p1Id ? -15 : 30,
        player2LPChange: forfeitingPlayerId === p2Id ? -15 : 30,
        finalised: true,
      };
      room.updatedAt = Date.now();
      serverLiveRooms.set(roomId, room);
    }
    res.json({ success: true, room });
  } catch (error: any) {
    res.status(500).json({ success: false, error: error.message });
  }
});

// Live Room Get Endpoint
app.get('/api/match/room/:roomId', (req, res) => {
  const roomId = req.params.roomId;
  const room = serverLiveRooms.get(roomId);
  if (!room) {
    return res.status(404).json({ success: false, error: 'Room not found' });
  }
  res.json({ success: true, room });
});

// Admin Publish to Firestore Endpoint (Atomic with question_bank_meta/manifest)
app.post('/api/admin/publish-questions', async (req, res) => {
  console.log('[Publish API] request_received');
  try {
    const authHeader = req.headers.authorization || '';
    const isBearer = authHeader.startsWith('Bearer ');
    const token = isBearer ? authHeader.slice(7).trim() : '';

    if (!isBearer || !token) {
      console.warn('[Publish API] Rejected: Missing or invalid Authorization header');
      return res.status(401).json({ success: false, error: 'Unauthorized: Missing admin authorization token' });
    }

    const {
      questions,
      batchMetadata,
      merge,
      operation,
      operationId,
      forceFullReconcile,
      requireManifest,
    } = req.body || {};
    const useMergeMask = merge !== false;
    console.log(`[Publish API] payload_question_count=${Array.isArray(questions) ? questions.length : 0} merge=${useMergeMask}`);

    if (!Array.isArray(questions) || questions.length === 0) {
      return res.status(400).json({ success: false, error: 'No questions provided for publishing' });
    }

    const ALLOWED_PUBLISH_OPS = new Set<ManifestOperationType>([
      'publish',
      'edit',
      'hide',
      'restore',
      'enrich',
      'dedupe',
      'purge',
    ]);
    const manifestOperation: ManifestOperationType = ALLOWED_PUBLISH_OPS.has(operation)
      ? operation
      : 'publish';

    const sanitizedOperationId =
      typeof operationId === 'string' && /^[A-Za-z0-9._:-]{1,128}$/.test(operationId.trim())
        ? operationId.trim()
        : undefined;

    const projectId = 'tactile-world-jq6d2';
    const databaseId = 'ai-studio-vocabclashgovtex-f49a3d8d-a36c-4264-be13-35bd86c794c3';

    function formatFieldPath(key: string): string {
      return /^[A-Za-z_][A-Za-z0-9_]*$/.test(key) ? key : `\`${key.replace(/`/g, '\\`')}\``;
    }

    const CHUNK_SIZE = 20;
    const chunks: Array<{ writes: any[]; changedIds: string[]; itemCount: number }> = [];

    for (let i = 0; i < questions.length; i += CHUNK_SIZE) {
      const slice = questions.slice(i, i + CHUNK_SIZE);
      const writes: any[] = [];
      const changedIds: string[] = [];

      for (const q of slice) {
        if (!q || typeof q !== 'object') {
          return res.status(400).json({ success: false, error: 'Invalid question payload entry.' });
        }
        const rawDocId = String(q.canonicalQuestionId || q.id || `q_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`).trim();
        if (!rawDocId || rawDocId.includes('/') || rawDocId.includes('..') || rawDocId.length > 300) {
          return res.status(400).json({ success: false, error: 'Invalid question document ID.' });
        }
        const docId = rawDocId;
        const fields: Record<string, any> = {};
        const fieldPaths: string[] = [];
        for (const [k, v] of Object.entries(q)) {
          if (v !== undefined) {
            fields[k] = toManifestFsValue(v);
            fieldPaths.push(formatFieldPath(k));
          }
        }

        const writeOp: any = {
          update: {
            name: `projects/${projectId}/databases/${databaseId}/documents/question_bank/${docId}`,
            fields,
          },
        };
        if (useMergeMask && fieldPaths.length > 0) {
          writeOp.updateMask = { fieldPaths };
        }
        writes.push(writeOp);
        changedIds.push(docId);
      }

      chunks.push({ writes, changedIds, itemCount: slice.length });
    }

    const extraWritesOnFinalChunk: any[] = [];
    if (batchMetadata && typeof batchMetadata === 'object' && typeof batchMetadata.batchId === 'string') {
      const batchDocId = batchMetadata.batchId.trim();
      if (batchDocId && !batchDocId.includes('/') && !batchDocId.includes('..') && batchDocId.length <= 300) {
        const batchFields: Record<string, any> = {};
        for (const [k, v] of Object.entries(batchMetadata)) {
          if (v !== undefined) {
            batchFields[k] = toManifestFsValue(v);
          }
        }
        extraWritesOnFinalChunk.push({
          update: {
            name: `projects/${projectId}/databases/${databaseId}/documents/pyq_import_batches/${batchDocId}`,
            fields: batchFields,
          },
        });
      }
    }

    const effectiveOperationId =
      sanitizedOperationId ||
      (chunks.length > 1 ? `op_pub_${Date.now()}_${crypto.randomBytes(4).toString('hex')}` : undefined);

    const result = await commitWritesAtomicallyWithManifest(
      {
        chunks,
        operation: manifestOperation,
        operationId: effectiveOperationId,
        forceFullReconcile: Boolean(forceFullReconcile),
        extraWritesOnFinalChunk,
        requireManifest: Boolean(requireManifest),
      },
      {
        fetchImpl: fetch,
        projectId,
        databaseId,
        authToken: token,
      }
    );

    if (!result.success) {
      console.error(`[Publish API] atomic_commit_failed status=${result.errorStatus || 503} manifestStatus=${result.manifestStatus}`);
      return res.status(result.errorStatus || 503).json({
        success: false,
        publishedCount: result.committedCount,
        manifestUpdated: result.manifestUpdated,
        manifestVersion: result.manifestVersion,
        manifestStatus: result.manifestStatus,
        skippedDuplicateChunks: result.skippedDuplicateChunks || 0,
        operationId: result.operationId,
        error: result.error || 'Atomic publish failed.',
      });
    }

    console.log(
      `[Publish API] atomic_commit_ok count=${result.committedCount} manifestUpdated=${result.manifestUpdated} manifestVersion=${result.manifestVersion ?? 'none'} manifestStatus=${result.manifestStatus}`
    );
    return res.json({
      success: true,
      publishedCount: result.committedCount,
      manifestUpdated: result.manifestUpdated,
      manifestVersion: result.manifestVersion,
      manifestStatus: result.manifestStatus,
      skippedDuplicateChunks: result.skippedDuplicateChunks || 0,
      operationId: result.operationId,
    });
  } catch (err: any) {
    console.error('[Publish API] firestore_request_failed exception:', err);
    return res.status(500).json({ success: false, error: err?.message || 'Server error during publish' });
  }
});

// Admin Delete Question & Linked Reports from Firestore Endpoint (Atomic with question_bank_meta/manifest)
app.post('/api/admin/delete-question', async (req, res) => {
  console.log('[Delete API] request_received');
  try {
    const authHeader = req.headers.authorization || '';
    const isBearer = authHeader.startsWith('Bearer ');
    const token = isBearer ? authHeader.slice(7).trim() : '';

    if (!isBearer || !token) {
      console.warn('[Delete API] Rejected: Missing admin authorization token');
      return res.status(401).json({ success: false, error: 'Unauthorized: Missing admin authorization token' });
    }

    const { questionIds, reportIds, operationId, requireManifest } = req.body || {};
    const targetQuestionIds: string[] = Array.isArray(questionIds)
      ? questionIds.map((id: any) => String(id || '').trim()).filter(Boolean)
      : (req.body?.questionId ? [String(req.body.questionId).trim()] : []);
    const targetReportIds: string[] = Array.isArray(reportIds)
      ? reportIds.map((id: any) => String(id || '').trim()).filter(Boolean)
      : (req.body?.reportId ? [String(req.body.reportId).trim()] : []);

    if (targetQuestionIds.length === 0 && targetReportIds.length === 0) {
      return res.status(400).json({ success: false, error: 'No questionIds or reportIds provided for deletion' });
    }

    for (const id of [...targetQuestionIds, ...targetReportIds]) {
      if (id.includes('/') || id.includes('..') || id.length > 300) {
        return res.status(400).json({ success: false, error: 'Invalid document ID.' });
      }
    }

    const sanitizedOperationId =
      typeof operationId === 'string' && /^[A-Za-z0-9._:-]{1,128}$/.test(operationId.trim())
        ? operationId.trim()
        : undefined;

    const projectId = 'tactile-world-jq6d2';
    const databaseId = 'ai-studio-vocabclashgovtex-f49a3d8d-a36c-4264-be13-35bd86c794c3';

    const reportDeleteWrites = targetReportIds.map((rId) => ({
      delete: `projects/${projectId}/databases/${databaseId}/documents/question_reports/${rId}`,
    }));

    const CHUNK_SIZE = 20;
    const chunks: Array<{ writes: any[]; deletedIds: string[]; itemCount: number }> = [];

    if (targetQuestionIds.length === 0) {
      // Deleting reports only — no question_bank manifest mutation needed
      const commitUrl = `https://firestore.googleapis.com/v1/projects/${projectId}/databases/${databaseId}/documents:commit`;
      const commitRes = await fetch(commitUrl, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ writes: reportDeleteWrites }),
      });
      if (!commitRes.ok) {
        const errorText = await commitRes.text().catch(() => '');
        return res.status(commitRes.status).json({ success: false, error: `Firestore delete error: ${errorText}` });
      }
      return res.json({
        success: true,
        deletedQuestions: 0,
        deletedReports: targetReportIds.length,
        manifestUpdated: false,
        manifestStatus: 'not_applicable',
      });
    }

    for (let i = 0; i < targetQuestionIds.length; i += CHUNK_SIZE) {
      const slice = targetQuestionIds.slice(i, i + CHUNK_SIZE);
      const writes = slice.map((qId) => ({
        delete: `projects/${projectId}/databases/${databaseId}/documents/question_bank/${qId}`,
      }));
      chunks.push({ writes, deletedIds: slice, itemCount: slice.length });
    }

    const effectiveOperationId =
      sanitizedOperationId ||
      (chunks.length > 1 ? `op_del_${Date.now()}_${crypto.randomBytes(4).toString('hex')}` : undefined);

    console.log(`[Delete API] atomically deleting ${targetQuestionIds.length} question docs and ${targetReportIds.length} report docs`);

    const result = await commitWritesAtomicallyWithManifest(
      {
        chunks,
        operation: targetQuestionIds.length > 1 ? 'batch_delete' : 'delete',
        operationId: effectiveOperationId,
        extraWritesOnFinalChunk: reportDeleteWrites,
        requireManifest: Boolean(requireManifest),
      },
      {
        fetchImpl: fetch,
        projectId,
        databaseId,
        authToken: token,
      }
    );

    if (!result.success) {
      console.error(`[Delete API] atomic_delete_failed status=${result.errorStatus || 503} manifestStatus=${result.manifestStatus}`);
      return res.status(result.errorStatus || 503).json({
        success: false,
        deletedQuestions: result.committedCount,
        deletedReports: 0,
        manifestUpdated: result.manifestUpdated,
        manifestVersion: result.manifestVersion,
        manifestStatus: result.manifestStatus,
        skippedDuplicateChunks: result.skippedDuplicateChunks || 0,
        operationId: result.operationId,
        error: result.error || 'Atomic delete failed.',
      });
    }

    return res.json({
      success: true,
      deletedQuestions: result.committedCount,
      deletedReports: targetReportIds.length,
      manifestUpdated: result.manifestUpdated,
      manifestVersion: result.manifestVersion,
      manifestStatus: result.manifestStatus,
      skippedDuplicateChunks: result.skippedDuplicateChunks || 0,
      operationId: result.operationId,
    });
  } catch (err: any) {
    console.error('[Delete API] exception:', err);
    return res.status(500).json({ success: false, error: err?.message || 'Server error during delete' });
  }
});

// Admin Immutable Question Edit History Audit Endpoint
app.post('/api/admin/question-history', async (req, res) => {
  try {
    const authHeader = req.headers.authorization || '';
    const isBearer = authHeader.startsWith('Bearer ');
    const token = isBearer ? authHeader.slice(7).trim() : '';

    if (!isBearer || !token) {
      return res.status(401).json({ success: false, error: 'Unauthorized: Missing admin authorization token' });
    }

    const { entry } = req.body;
    if (!entry || typeof entry !== 'object' || !entry.id || !entry.questionId) {
      return res.status(400).json({ success: false, error: 'Invalid audit history entry payload' });
    }

    const projectId = 'tactile-world-jq6d2';
    const databaseId = 'ai-studio-vocabclashgovtex-f49a3d8d-a36c-4264-be13-35bd86c794c3';
    const baseUrl = `https://firestore.googleapis.com/v1/projects/${projectId}/databases/${databaseId}/documents`;
    const commitUrl = `${baseUrl}:commit`;

    const toFsValue = (val: any): any => {
      if (val === null || val === undefined) return { nullValue: null };
      if (typeof val === 'boolean') return { booleanValue: val };
      if (typeof val === 'number') {
        if (Number.isInteger(val)) return { integerValue: String(val) };
        return { doubleValue: val };
      }
      if (typeof val === 'string') return { stringValue: val };
      if (Array.isArray(val)) return { arrayValue: { values: val.map(toFsValue) } };
      if (typeof val === 'object') {
        const fields: Record<string, any> = {};
        for (const [k, v] of Object.entries(val)) {
          if (v !== undefined) fields[k] = toFsValue(v);
        }
        return { mapValue: { fields } };
      }
      return { stringValue: String(val) };
    };

    const fields: Record<string, any> = {};
    for (const [k, v] of Object.entries(entry)) {
      if (v !== undefined) fields[k] = toFsValue(v);
    }

    const commitRes = await fetch(commitUrl, {
      method: 'POST',
      headers: {
        'Authorization': `Bearer ${token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        writes: [{
          update: {
            name: `projects/${projectId}/databases/${databaseId}/documents/question_edit_history/${entry.id}`,
            fields,
          },
          currentDocument: { exists: false },
        }],
      }),
    });

    if (!commitRes.ok) {
      const errorText = await commitRes.text();
      return res.status(commitRes.status).json({ success: false, error: `Firestore audit write error: ${errorText}` });
    }

    return res.json({ success: true, id: entry.id });
  } catch (err: any) {
    return res.status(500).json({ success: false, error: err?.message || 'Server error recording question history' });
  }
});

// Admin Resolve / Dismiss Reports Endpoint (Preserves report history by updating status)
app.post('/api/admin/resolve-reports', async (req, res) => {
  console.log('[Resolve Reports API] request_received');
  try {
    const authHeader = req.headers.authorization || '';
    const isBearer = authHeader.startsWith('Bearer ');
    const token = isBearer ? authHeader.slice(7).trim() : '';

    if (!isBearer || !token) {
      return res.status(401).json({ success: false, error: 'Unauthorized: Missing admin authorization token' });
    }

    const { reportIds, status = 'resolved', resolutionNotes } = req.body;
    const targetReportIds: string[] = Array.isArray(reportIds) 
      ? reportIds.filter(Boolean) 
      : (req.body.reportId ? [String(req.body.reportId)] : []);

    if (targetReportIds.length === 0) {
      return res.json({ success: true, resolvedCount: 0 });
    }

    const targetStatus: string = status === 'dismissed' ? 'dismissed' : 'resolved';
    const now = Date.now();

    const projectId = 'tactile-world-jq6d2';
    const databaseId = 'ai-studio-vocabclashgovtex-f49a3d8d-a36c-4264-be13-35bd86c794c3';
    const baseUrl = `https://firestore.googleapis.com/v1/projects/${projectId}/databases/${databaseId}/documents`;
    const commitUrl = `${baseUrl}:commit`;

    const fieldPaths = ['status', 'updatedAt', targetStatus === 'resolved' ? 'resolvedAt' : 'dismissedAt'];
    if (resolutionNotes) {
      fieldPaths.push('resolutionNotes');
    }

    const writes = targetReportIds.map(rId => {
      const fields: Record<string, any> = {
        status: { stringValue: targetStatus },
        updatedAt: { integerValue: String(now) },
      };

      if (targetStatus === 'resolved') {
        fields.resolvedAt = { integerValue: String(now) };
      } else {
        fields.dismissedAt = { integerValue: String(now) };
      }

      if (resolutionNotes) {
        fields.resolutionNotes = { stringValue: String(resolutionNotes) };
      }

      return {
        update: {
          name: `projects/${projectId}/databases/${databaseId}/documents/question_reports/${rId}`,
          fields,
        },
        updateMask: {
          fieldPaths,
        },
      };
    });

    const commitRes = await fetch(commitUrl, {
      method: 'POST',
      headers: {
        'Authorization': `Bearer ${token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ writes }),
    });

    if (!commitRes.ok) {
      const errText = await commitRes.text();
      console.warn('[Resolve Reports API] Warning:', errText);
      return res.status(commitRes.status).json({ success: false, error: errText });
    }

    console.log(`[Resolve Reports API] Successfully updated ${targetReportIds.length} reports to status='${targetStatus}'`);
    return res.json({ success: true, updatedCount: targetReportIds.length, status: targetStatus });
  } catch (err: any) {
    return res.status(500).json({ success: false, error: err?.message || 'Server error during report resolution' });
  }
});

// Cancel / Leave Lobby Endpoint
app.post('/api/lobby/leave', (req, res) => {
  try {
    const { code, playerId } = req.body;
    const cleanCode = (code || '').trim();
    const lobby = serverLobbies.get(cleanCode);

    if (lobby) {
      if (lobby.host.id === playerId) {
        lobby.status = 'cancelled';
        serverLobbies.delete(cleanCode);
      } else if (lobby.guest?.id === playerId) {
        lobby.guest = undefined;
        lobby.guestReady = false;
        lobby.status = 'waiting';
        lobby.updatedAt = Date.now();
        serverLobbies.set(cleanCode, lobby);
      }
    }
    res.json({ success: true });
  } catch (error: any) {
    res.status(500).json({ success: false, error: error.message });
  }
});

// Gemini AI Batch Educational Enrichment Endpoint for PYQs (supports /enrich-pyq and /enrich-pyq-batch)
const handleEnrichmentRequest = async (req: express.Request, res: express.Response) => {
  try {
    let questionsList: any[] = [];
    if (Array.isArray(req.body.questions)) {
      questionsList = req.body.questions;
    } else if (req.body.question && typeof req.body.question === 'object') {
      questionsList = [req.body.question];
    } else if (req.body.wordOrPhrase) {
      questionsList = [req.body];
    }

    if (questionsList.length === 0) {
      return res.status(400).json({ error: 'Array of questions or question object is required' });
    }

    const ai = getGenAI();
    const enrichedList = await processPyqEnrichmentBatch(questionsList, ai);

    return res.json({
      success: true,
      enrichedQuestions: enrichedList,
      // For single question requests:
      enrichedQuestion: enrichedList[0] || null,
    });
  } catch (error: any) {
    console.warn('Issue in PYQ enrichment handler:', error?.status || error?.message || error);
    res.status(500).json({ success: false, error: error?.message || 'Enrichment failed' });
  }
};

app.post('/api/gemini/enrich-pyq', handleEnrichmentRequest);
app.post('/api/gemini/enrich-pyq-batch', handleEnrichmentRequest);

// Gemini AI Tutor Vocabulary Explanation Endpoint
const handleExplainRequest = async (req: express.Request, res: express.Response) => {
  if (req.method !== 'POST' && req.method !== 'GET') {
    return res.status(405).json({ error: 'Method not allowed' });
  }

  const wordOrPhrase = req.method === 'POST' ? req.body?.wordOrPhrase : (req.query?.wordOrPhrase || req.query?.word);
  const category = req.method === 'POST' ? req.body?.category : req.query?.category;
  const meaning = req.method === 'POST' ? req.body?.meaning : req.query?.meaning;
  const examHistory = req.method === 'POST' ? req.body?.examHistory : req.query?.examHistory;

  if (!wordOrPhrase || typeof wordOrPhrase !== 'string') {
    return res.status(400).json({ error: 'Word or phrase is required' });
  }

  const prompt = `You are an expert English Faculty for SSC CGL, CHSL, CPO, CDS & Banking Govt examinations in India.
Analyze the following English vocabulary term for an aspirant preparing for SSC/Govt exams:
Word/Phrase: "${wordOrPhrase}"
Category: "${category || 'General Vocabulary'}"
Context Meaning: "${meaning || ''}"
Past Exam Appearances: "${Array.isArray(examHistory) ? examHistory.join(', ') : (examHistory || 'SSC CGL')}"

Respond strictly with a JSON object in this exact schema without markdown formatting or code fences:
{
  "meaning": "clear, precise, and complete English dictionary and exam definition of the word/phrase",
  "hindiMeaning": "accurate Hindi meaning with Devanagari script and clear explanation (e.g. अल्पभाषी / कम बोलने वाला)",
  "partOfSpeech": "part of speech (e.g. Adjective, Noun, Verb, Adverb, Idiom/Phrase)",
  "rootEtymology": "concise root word origin, Latin/Greek components and meanings in 1-2 lines",
  "mnemonicHook": "a clever, humorous, or highly effective memory trick / Hinglish trick (like how KD Campus / Neetu Singh / Jaideep Sir teach) to never forget this word",
  "examTrapTip": "common traps set by exam paper setters (e.g. confuse with similar sounding words, synonym vs antonym trap, trap risk)",
  "sampleUsage": "a crisp sentence demonstrating authentic usage in an administrative / exam context",
  "relatedWords": ["word1", "word2", "word3", "word4"]
}`;

  const ai = getGenAI();
  if (!ai) {
    return res.status(503).json({
      success: false,
      error: 'Gemini AI API key not configured',
      aiEnrichmentAvailable: false,
    });
  }

  // Fast-fail if Gemini is already known to be in rate limit or daily quota cooldown
  if (isGeminiInQuotaCooldown()) {
    return res.status(429).json({
      success: false,
      status: 429,
      error: 'Gemini rate limit exceeded',
      aiEnrichmentAvailable: false,
    });
  }

  try {
    const { text: responseText } = await runGeminiJsonInteraction(ai, prompt, {
      logPrefix: '[GEMINI EXPLAIN]',
    });

    if (responseText) {
      let parsedData: any = null;
      try {
        parsedData = JSON.parse(responseText.trim());
      } catch {
        const cleaned = responseText.replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/i, '').trim();
        try {
          parsedData = JSON.parse(cleaned);
        } catch {
          const firstBrace = cleaned.indexOf('{');
          const lastBrace = cleaned.lastIndexOf('}');
          if (firstBrace !== -1 && lastBrace > firstBrace) {
            try {
              parsedData = JSON.parse(cleaned.substring(firstBrace, lastBrace + 1));
            } catch {}
          }
        }
      }
      if (parsedData && (parsedData.mnemonicHook || parsedData.rootEtymology || parsedData.meaning)) {
        return res.json({ success: true, analysis: parsedData, source: 'gemini' });
      }
    }

    return res.status(502).json({
      success: false,
      status: 502,
      error: 'Incomplete analysis from AI model',
      aiEnrichmentAvailable: false,
    });
  } catch (err: any) {
    const isQuota = isGeminiQuotaError(err);
    const status = isQuota ? 429 : (err?.status || 503);
    const message = isQuota ? 'Gemini rate limit exceeded' : (err?.message || 'Gemini AI unavailable');
    return res.status(status).json({
      success: false,
      status,
      error: message,
      aiEnrichmentAvailable: false,
    });
  }
};

app.post('/api/gemini/explain', handleExplainRequest);
app.get('/api/gemini/explain', handleExplainRequest);
app.options('/api/gemini/explain', (_req, res) => {
  res.setHeader('Allow', 'POST, GET, OPTIONS');
  res.setHeader('Access-Control-Allow-Methods', 'POST, GET, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');
  res.sendStatus(204);
});

// Gemini AI Vocab Mentor Personalized Coaching Insight Endpoint
app.post('/api/gemini/mentor-insight', async (req, res) => {
  const {
    analytics,
    targetExam,
    overallAccuracy,
    weakestCategory,
    weakestCategoryAccuracy,
    strongestCategory,
    strongestCategoryAccuracy,
    mistakesCount,
    totalSolved,
  } = req.body;

  // Extract from unified analytics object if provided
  const target = (analytics?.targetExam || targetExam || 'SSC CGL').trim();
  const periodLabel = analytics?.periodLabel || 'This Week';
  const solved = typeof analytics?.totalAttempted === 'number' ? analytics.totalAttempted : (totalSolved || 0);
  const correct = typeof analytics?.totalCorrect === 'number' ? analytics.totalCorrect : 0;
  const overallAcc = typeof analytics?.overallAccuracy === 'number' 
    ? `${analytics.overallAccuracy}%` 
    : (overallAccuracy ? `${overallAccuracy}%` : (solved > 0 ? `${Math.round((correct / solved) * 100)}%` : 'Not enough data'));
  
  const weakCat = analytics?.weakestCategory || (weakestCategory ? String(weakestCategory).toLowerCase() : null);
  const strongCat = analytics?.strongestCategory || (strongestCategory ? String(strongestCategory).toLowerCase() : null);

  const weakStat = weakCat && analytics?.categoryStats?.[weakCat];
  const weakAccStr = weakStat && typeof weakStat.accuracy === 'number' 
    ? `${weakStat.accuracy}% (${weakStat.correct}/${weakStat.attempted})` 
    : (typeof weakestCategoryAccuracy === 'number' ? `${weakestCategoryAccuracy}%` : 'Not enough data');

  const strongStat = strongCat && analytics?.categoryStats?.[strongCat];
  const strongAccStr = strongStat && typeof strongStat.accuracy === 'number'
    ? `${strongStat.accuracy}% (${strongStat.correct}/${strongStat.attempted})`
    : (typeof strongestCategoryAccuracy === 'number' ? `${strongestCategoryAccuracy}%` : 'Not enough data');

  const mistakes = typeof analytics?.unresolvedMistakesCount === 'number' 
    ? analytics.unresolvedMistakesCount 
    : (mistakesCount || 0);
  const dueReviews = typeof analytics?.dueReviews === 'number' ? analytics.dueReviews : 0;
  const repeatedWords = Array.isArray(analytics?.repeatedMistakes)
    ? analytics.repeatedMistakes.slice(0, 5).map((m: any) => `${m.wordOrPhrase} (missed ${m.wrongCount}x)`).join(', ')
    : '';

  const deltaStr = typeof analytics?.accuracyDeltaPp === 'number'
    ? `${analytics.accuracyDeltaPp >= 0 ? '+' : ''}${analytics.accuracyDeltaPp} percentage points vs previous period`
    : 'No previous period comparison available';

  // Category summary string
  let categorySummary = '';
  if (analytics?.categoryStats) {
    categorySummary = Object.entries(analytics.categoryStats).map(([cat, stat]: [string, any]) => {
      const acc = typeof stat.accuracy === 'number' ? `${stat.accuracy}%` : 'Not attempted';
      return `${cat.toUpperCase()}: ${acc} (${stat.correct || 0}/${stat.attempted || 0} correct)`;
    }).join('; ');
  }

  const prompt = `You are an elite, objective Senior English Vocabulary Mentor for Indian Competitive Exams (${target}).
Here is the student's real, deterministic performance analytics on VocabClash:
- Target Exam: ${target}
- Period: ${periodLabel}
- Questions Attempted: ${solved} (Correct: ${correct})
- Overall Accuracy: ${overallAcc}
- Accuracy Trend: ${deltaStr}
- Category Breakdown: ${categorySummary || 'N/A'}
- Weakest Category: ${weakCat ? `${weakCat.toUpperCase()} at ${weakAccStr}` : 'Not enough category data yet (<5 questions)'}
- Strongest Category: ${strongCat ? `${strongCat.toUpperCase()} at ${strongAccStr}` : 'Not enough category data yet (<5 questions)'}
- Repeatedly Missed Words: ${repeatedWords || 'None recorded'}
- Concepts Due for Spaced Repetition Review: ${dueReviews}
- Active Mistakes in Vault: ${mistakes}

STRICT GROUNDING RULES:
1. You may ONLY make claims strictly supported by the supplied analytics.
2. NEVER invent accuracy percentages, question counts, marks, exam patterns, user behavior or question statistics.
3. NEVER make unsupported claims like "examiners frequently put synonyms in Option A" or promises like "This will increase your score by 4-6 marks".
4. If a metric is "Not enough data" or "Not attempted", state that clearly rather than assuming 0% or fabricating a reason.
5. Provide a crisp, professional coaching report strictly in JSON format without markdown code blocks:
{
  "diagnosis": "2 sharp, objective sentences diagnosing their current vocabulary performance and accuracy based strictly on the provided numbers.",
  "whatImproved": "1-2 sentences highlighting positive trends or areas with solid accuracy, referencing actual figures if applicable.",
  "mainWeakness": "1-2 sentences describing their lowest-accuracy category or repeated mistakes without making ungrounded claims.",
  "whatToDoNext": ["Actionable step 1 based on weakest category or due reviews", "Actionable step 2", "Actionable step 3"],
  "encouragement": "1 crisp, uplifting competitive exam mantra (10-15 words)."
}`;

  const ai = getGenAI();
  if (ai && !isGeminiInQuotaCooldown()) {
    try {
      const { text: responseText } = await runGeminiJsonInteraction(ai, prompt, {
        logPrefix: '[GEMINI MENTOR INSIGHT]',
        maxAttemptsPerModel: 2,
      });

      if (responseText) {
        let parsedData: any = null;
        try {
          parsedData = JSON.parse(responseText.trim());
        } catch {
          const cleaned = responseText.replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/i, '').trim();
          try {
            parsedData = JSON.parse(cleaned);
          } catch {
            const firstBrace = cleaned.indexOf('{');
            const lastBrace = cleaned.lastIndexOf('}');
            if (firstBrace !== -1 && lastBrace > firstBrace) {
              try {
                parsedData = JSON.parse(cleaned.substring(firstBrace, lastBrace + 1));
              } catch {}
            }
          }
        }
        if (parsedData && parsedData.diagnosis) {
          const report = {
            diagnosis: parsedData.diagnosis,
            whatImproved: parsedData.whatImproved || 'Keep practicing daily to build steady vocabulary recall.',
            mainWeakness: parsedData.mainWeakness || (weakCat ? `${weakCat.toUpperCase()} is currently your lowest-scoring area.` : 'Continue practicing all categories to identify specific patterns.'),
            whatToDoNext: Array.isArray(parsedData.whatToDoNext) ? parsedData.whatToDoNext : ['Practice questions in your weakest category', 'Clear due spaced repetition reviews', 'Review repeatedly missed words'],
            encouragement: parsedData.encouragement || parsedData.motivationalQuote || 'Consistent daily vocabulary practice builds long-term exam mastery.',
            // Legacy compatibility fields
            recommendedFocus: Array.isArray(parsedData.whatToDoNext) ? parsedData.whatToDoNext : ['Root words and prefixes', 'High-frequency exam words', 'Daily mistake vault review'],
            tacticalTip: parsedData.mainWeakness || 'Analyze question context and eliminate wrong options systematically.',
            motivationalQuote: parsedData.encouragement || 'Consistent daily revision separates the aspirants from the selected officers.',
          };
          return res.json({ insight: report, report });
        }
      }
    } catch (err: any) {
      console.warn('[GEMINI MENTOR INSIGHT] Falling back to grounded analytics report:', err?.status || err?.message || err);
    }
  }

  // Strictly grounded deterministic fallback if Gemini is offline or unavailable
  const fallbackDiagnosis = weakCat && weakStat && typeof weakStat.accuracy === 'number'
    ? `Your ${weakCat.toUpperCase()} accuracy is currently ${weakStat.accuracy}% across ${weakStat.attempted} questions, while overall accuracy is ${overallAcc}.`
    : solved > 0 
    ? `You have completed ${solved} vocabulary questions with an overall accuracy of ${overallAcc}.`
    : `Complete at least 20 vocabulary questions across categories to establish detailed diagnostics.`;

  const fallbackImproved = typeof analytics?.accuracyDeltaPp === 'number' && analytics.accuracyDeltaPp > 0
    ? `Your accuracy improved by ${analytics.accuracyDeltaPp} percentage points compared to the previous period.`
    : strongCat && strongStat && typeof strongStat.accuracy === 'number'
    ? `${strongCat.toUpperCase()} is your strongest category at ${strongStat.accuracy}% accuracy (${strongStat.correct}/${strongStat.attempted} correct).`
    : `Daily consistent practice creates durable memory traces.`;

  const fallbackWeakness = weakCat && weakStat && typeof weakStat.accuracy === 'number'
    ? `${weakCat.toUpperCase()} requires targeted focus (${weakStat.wrong} incorrect answers recorded).`
    : repeatedWords
    ? `Repeatedly missed words like ${repeatedWords} need focused revision.`
    : `More category attempts are needed to isolate specific weaknesses.`;

  const fallbackReport = {
    diagnosis: fallbackDiagnosis,
    whatImproved: fallbackImproved,
    mainWeakness: fallbackWeakness,
    whatToDoNext: [
      weakCat ? `Complete a 10-question Weak Areas Drill in ${weakCat.toUpperCase()}` : 'Complete questions across all 4 categories',
      dueReviews > 0 ? `Review your ${dueReviews} due spaced repetition concepts` : 'Check your Mistake Vault for unresolved words',
      'Maintain your daily practice streak to consolidate long-term retention',
    ],
    encouragement: 'Consistent daily vocabulary practice builds steady long-term exam mastery.',
    // Legacy fields
    recommendedFocus: [
      'Negative prefixes: IN-, IM-, DIS-, UN-',
      'Root morphology: LOQ-, BENE-, MAL-, CHRON-',
      'Frequently repeated exam concepts'
    ],
    tacticalTip: 'Verify word polarity and context before confirming your choice.',
    motivationalQuote: 'Consistency in revision converts weak areas into strengths.',
  };

  res.json({ insight: fallbackReport, report: fallbackReport });
});

// Canonical /sw.js and /service-worker.js are served below via serveServiceWorker from public/sw.js

// Google AdSense ads.txt explicit endpoint
app.get('/ads.txt', (req, res) => {
  res.setHeader('Content-Type', 'text/plain; charset=utf-8');
  res.send('google.com, pub-6402582146558440, DIRECT, f08c47fec0942fa0\n');
});

// XML Sitemap Endpoint for Google Search Console
app.get('/sitemap.xml', (req, res) => {
  res.setHeader('Content-Type', 'application/xml; charset=utf-8');
  const sitemapXml = `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"
        xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance"
        xsi:schemaLocation="http://www.sitemaps.org/schemas/sitemap/0.9
        http://www.sitemaps.org/schemas/sitemap/0.9/sitemap.xsd">
  <url>
    <loc>https://vocabclash.in/</loc>
    <lastmod>2026-09-03</lastmod>
    <changefreq>daily</changefreq>
    <priority>1.0</priority>
  </url>
  <url>
    <loc>https://vocabclash.in/ssc-vocabulary</loc>
    <lastmod>2026-09-03</lastmod>
    <changefreq>weekly</changefreq>
    <priority>0.9</priority>
  </url>
  <url>
    <loc>https://vocabclash.in/ssc-cgl-vocabulary</loc>
    <lastmod>2026-09-03</lastmod>
    <changefreq>weekly</changefreq>
    <priority>0.9</priority>
  </url>
  <url>
    <loc>https://vocabclash.in/ssc-chsl-vocabulary</loc>
    <lastmod>2026-09-03</lastmod>
    <changefreq>weekly</changefreq>
    <priority>0.9</priority>
  </url>
  <url>
    <loc>https://vocabclash.in/synonyms</loc>
    <lastmod>2026-09-03</lastmod>
    <changefreq>weekly</changefreq>
    <priority>0.9</priority>
  </url>
  <url>
    <loc>https://vocabclash.in/antonyms</loc>
    <lastmod>2026-09-03</lastmod>
    <changefreq>weekly</changefreq>
    <priority>0.9</priority>
  </url>
  <url>
    <loc>https://vocabclash.in/one-word-substitution</loc>
    <lastmod>2026-09-03</lastmod>
    <changefreq>weekly</changefreq>
    <priority>0.9</priority>
  </url>
  <url>
    <loc>https://vocabclash.in/idioms-and-phrases</loc>
    <lastmod>2026-09-03</lastmod>
    <changefreq>weekly</changefreq>
    <priority>0.9</priority>
  </url>
  <url>
    <loc>https://vocabclash.in/ssc-english-pyq</loc>
    <lastmod>2026-09-03</lastmod>
    <changefreq>weekly</changefreq>
    <priority>0.9</priority>
  </url>
  <url>
    <loc>https://vocabclash.in/articles</loc>
    <lastmod>2026-09-07</lastmod>
    <changefreq>daily</changefreq>
    <priority>0.9</priority>
  </url>
  <url>
    <loc>https://vocabclash.in/articles/top-50-ssc-cgl-repeated-synonyms</loc>
    <lastmod>2026-09-07</lastmod>
    <changefreq>weekly</changefreq>
    <priority>0.8</priority>
  </url>
  <url>
    <loc>https://vocabclash.in/articles/how-to-score-50-in-ssc-english-vocabulary</loc>
    <lastmod>2026-09-07</lastmod>
    <changefreq>weekly</changefreq>
    <priority>0.8</priority>
  </url>
  <url>
    <loc>https://vocabclash.in/privacy.html</loc>
    <lastmod>2026-09-03</lastmod>
    <changefreq>monthly</changefreq>
    <priority>0.3</priority>
  </url>
  <url>
    <loc>https://vocabclash.in/terms.html</loc>
    <lastmod>2026-09-03</lastmod>
    <changefreq>monthly</changefreq>
    <priority>0.3</priority>
  </url>
</urlset>`;
  res.send(sitemapXml);
});

// robots.txt Endpoint
app.get('/robots.txt', (req, res) => {
  res.setHeader('Content-Type', 'text/plain; charset=utf-8');
  res.send('User-agent: *\nAllow: /\nDisallow: /admin\nDisallow: /admin/\nDisallow: /api/\nDisallow: /.well-known/\n\nSitemap: https://vocabclash.in/sitemap.xml\n');
});

// Daily Challenge In-Memory / Server Store (Keyed by User ID or device)
interface ServerDailyChallengeAttempt {
  userId: string;
  date: string;
  timestamp: number;
  totalQuestions: number;
  answeredCount: number;
  correctCount: number;
  wrongCount: number;
  score: number;
  maxMarks: number;
  percentage: number;
  timeTakenSeconds: number;
  rankPointsAwarded: number;
}

const serverDailyChallengeStore = new Map<string, ServerDailyChallengeAttempt[]>();

app.get('/api/daily-challenge/history', (req, res) => {
  const userId = (req.query.userId as string) || '';
  if (!userId || userId === 'default_user' || userId === 'guest_user') {
    return res.json({ success: true, history: [] });
  }
  const history = serverDailyChallengeStore.get(userId) || [];
  res.json({ success: true, history });
});

app.post('/api/daily-challenge/attempt', (req, res) => {
  try {
    const { userId = '', attempt } = req.body;
    if (!attempt || !attempt.date) {
      return res.status(400).json({ success: false, error: 'Valid attempt data required' });
    }
    if (!userId || userId === 'default_user' || userId === 'guest_user') {
      return res.json({ success: true, history: [] });
    }

    const current = serverDailyChallengeStore.get(userId) || [];
    // Keep only genuine attempts, replacing existing record for the same day
    const updated = current.filter(a => a.date !== attempt.date);
    updated.push({
      ...attempt,
      userId,
    });
    updated.sort((a, b) => a.date.localeCompare(b.date));
    serverDailyChallengeStore.set(userId, updated);

    res.json({ success: true, history: updated });
  } catch (error: any) {
    console.error('Error saving daily challenge attempt:', error);
    res.status(500).json({ success: false, error: error.message || 'Failed to save attempt' });
  }
});

app.delete('/api/daily-challenge/history', (req, res) => {
  const userId = (req.query.userId as string) || '';
  if (userId) {
    serverDailyChallengeStore.delete(userId);
  }
  res.json({ success: true });
});

// ==========================================
// Phase A Production Notification Foundation (Parity with Vercel /api/*)
// ==========================================

app.post('/api/notifications/register-device', (req, res) => {
  handleRegisterDevice(req, res);
});

app.post('/api/notifications/unregister-device', (req, res) => {
  handleUnregisterDevice(req, res);
});

app.get('/api/notifications/preferences', (req, res) => {
  handlePreferences(req, res);
});

app.put('/api/notifications/preferences', (req, res) => {
  handlePreferences(req, res);
});

app.post('/api/notifications/events/open', (req, res) => {
  handleRecordOpenEvent(req, res);
});

app.get('/api/notifications/inbox', (req, res) => {
  handleUserInbox(req, res);
});

app.post('/api/notifications/inbox', (req, res) => {
  handleUserInbox(req, res);
});

app.get('/api/notifications/devices', (req, res) => {
  handleUserDevices(req, res);
});

app.patch('/api/notifications/devices', (req, res) => {
  handleUserDevices(req, res);
});

app.get('/api/admin/notifications/status', (req, res) => {
  handleAdminGetStatus(req, res);
});

app.post('/api/admin/notifications/test-send', (req, res) => {
  handleAdminTestSend(req, res);
});

app.get('/api/admin/notifications/campaigns', (req, res) => {
  handleAdminCampaigns(req, res);
});

app.post('/api/admin/notifications/campaigns', (req, res) => {
  handleAdminCampaigns(req, res);
});

// Legacy broadcast endpoint permanently retired — cannot bypass Phase A/B/C security even if globalOutboundPaused changes
app.post('/api/admin/push-notification', async (req, res) => {
  try {
    await requireNotifAdmin(req);
  } catch (err: any) {
    return res.status(err?.statusCode || 403).json({
      success: false,
      error: err?.message || 'Forbidden: Verified administrator privileges required',
    });
  }

  return res.status(410).json({
    success: false,
    deprecated: true,
    globalOutboundPaused: true,
    error:
      'Legacy /api/admin/push-notification endpoint is permanently disabled. Use /api/admin/notifications/test-send during Phase A.',
  });
});

// ads.txt & app-ads.txt Endpoints for Google AdSense & Google AdMob verification
const serveAdsTxt = (req: express.Request, res: express.Response) => {
  const adsContent = 'google.com, pub-6402582146558440, DIRECT, f08c47fec0942fa0\n';
  res.setHeader('Content-Type', 'text/plain; charset=utf-8');
  res.setHeader('Cache-Control', 'public, max-age=86400');
  res.send(adsContent);
};

app.get('/ads.txt', serveAdsTxt);
app.get('/app-ads.txt', serveAdsTxt);

// Resolve static asset from public/ or built dist/ safely in both dev and Cloud Run containers
const resolvePublicAsset = (...segments: string[]) => {
  const inPublic = path.join(process.cwd(), 'public', ...segments);
  if (fs.existsSync(inPublic)) return inPublic;
  const inDist = path.join(process.cwd(), 'dist', ...segments);
  if (fs.existsSync(inDist)) return inDist;
  return path.join(process.cwd(), 'build', ...segments);
};

// Service Worker Endpoints (sw.js and service-worker.js) with proper PWA & TWA headers
const serveServiceWorker = (req: express.Request, res: express.Response) => {
  const swPath = resolvePublicAsset('sw.js');
  res.sendFile(swPath, {
    cacheControl: false,
    headers: {
      'Content-Type': 'application/javascript; charset=utf-8',
      'Service-Worker-Allowed': '/',
      'Cache-Control': 'no-cache, no-store, must-revalidate',
    },
  });
};

app.get('/sw.js', serveServiceWorker);
app.get('/service-worker.js', serveServiceWorker);

// Digital Asset Links Endpoint for Android TWA APK (Removes Chrome URL bar)
app.get('/.well-known/assetlinks.json', (req, res) => {
  const assetLinksPath = resolvePublicAsset('.well-known', 'assetlinks.json');
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'public, max-age=86400');
  res.sendFile(assetLinksPath);
});

// Web App Manifest Endpoint
app.get('/manifest.json', (req, res) => {
  const manifestPath = resolvePublicAsset('manifest.json');
  res.setHeader('Content-Type', 'application/manifest+json; charset=utf-8');
  res.setHeader('Cache-Control', 'public, max-age=3600');
  res.sendFile(manifestPath);
});

// Lightweight Cloud Run health check endpoint
app.get('/healthz', (_req, res) => {
  res.status(200).send('ok');
});

async function startServer() {
  const isAiStudioPreview =
    !isProduction && Boolean(process.env.CONTROL_PLANE_PORT);
  const candidateDist = path.join(process.cwd(), 'dist');
  const candidateBuild = path.join(process.cwd(), 'build');
  const useCompiledDistInPreview =
    isAiStudioPreview && fs.existsSync(path.join(candidateDist, 'index.html'));

  if (!isProduction && !useCompiledDistInPreview) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        hmr: false,
        allowedHosts: true,
        watch: {
          ignored: [
            '**/dist/**',
            '**/build/**',
            '**/.git/**',
            '**/android/**',
            '**/.backup-admob-checkpoint/**',
            '**/.rollback/**',
          ],
        },
      },
      appType: 'spa',
    });
    app.use((req, res, next) => {
      if (
        req.method === 'GET' &&
        (req.path === '/' ||
          req.path === '/index.html' ||
          req.path.startsWith('/src/') ||
          !req.path.includes('.'))
      ) {
        const noStore = 'no-store, no-cache, must-revalidate, proxy-revalidate';
        const origSetHeader = res.setHeader.bind(res);
        res.setHeader = ((name: string, value: number | string | readonly string[]) => {
          if (name.toLowerCase() === 'cache-control') {
            return origSetHeader('Cache-Control', noStore);
          }
          return origSetHeader(name, value);
        }) as typeof res.setHeader;
        origSetHeader('Cache-Control', noStore);
        origSetHeader('Pragma', 'no-cache');
        origSetHeader('Expires', '0');
      }
      next();
    });
    app.use(vite.middlewares);
  } else {
    const distPath = fs.existsSync(path.join(candidateDist, 'index.html'))
      ? candidateDist
      : candidateBuild;
    if (useCompiledDistInPreview) {
      app.use(
        express.static(distPath, {
          setHeaders: (res, filePath) => {
            if (filePath.endsWith('index.html')) {
              res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
            } else if (
              filePath.includes(`${path.sep}assets${path.sep}`) &&
              /\.(js|css|woff2?|png|webp|svg)$/i.test(filePath)
            ) {
              res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
            }
          },
        })
      );
      app.get('*all', (req, res) => {
        res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
        res.sendFile(path.join(distPath, 'index.html'));
      });
    } else {
      app.use(express.static(distPath));
      app.get('*all', (req, res) => {
        res.sendFile(path.join(distPath, 'index.html'));
      });
    }
  }

  const serverMode = isProduction
    ? 'production'
    : useCompiledDistInPreview
    ? 'preview-compiled'
    : 'development';
  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Server listening on port ${PORT} (mode=${serverMode})`);
  });
}

startServer().catch((err) => {
  console.error('Fatal error starting server:', err);
  process.exit(1);
});
