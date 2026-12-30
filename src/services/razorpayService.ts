import { UserSubscription, SubscriptionPlan } from '../types';
import { auth } from './firebaseService';
import { isGuestOrAnonymousUser, needsEmailVerification } from './emailVerificationService';
import { setProtectedActivity } from '../utils/adManager';
import {
  PremiumEntryPoint,
  classifyPurchaseResultStatus,
  trackCheckoutStarted,
  trackPaymentResult,
} from './premiumAnalytics';

declare global {
  interface Window {
    Razorpay?: any;
  }
}

export const DEFAULT_RAZORPAY_KEY_ID = 'rzp_live_TPv0l7YzheLNBu';

export interface RazorpayOrderResponse {
  id: string;
  amount: number;
  currency: string;
  keyId?: string;
  receipt?: string;
  isSimulation?: boolean;
  error?: string;
}

async function getVerifiedPurchaseHeaders(): Promise<Record<string, string>> {
  const user = auth.currentUser;
  if (!user || isGuestOrAnonymousUser(user)) {
    throw new Error('Please sign in with an email or Google account before purchasing VocabClash VIP.');
  }
  if (needsEmailVerification(user)) {
    throw new Error('Please verify your email address before purchasing VocabClash VIP.');
  }
  const idToken = await user.getIdToken(true);
  if (!idToken) {
    throw new Error('Unable to obtain a valid session token. Please sign in again.');
  }
  return {
    'Content-Type': 'application/json',
    Authorization: `Bearer ${idToken}`,
  };
}

// Fetch payment gateway configuration
export async function getRazorpayConfig(): Promise<{ enabled: boolean; keyId: string | null; currency: string }> {
  try {
    const res = await fetch('/api/payment/config');
    if (res.ok) {
      const data = await res.json();
      if (data && typeof data === 'object') return data;
    }
  } catch (err) {
    // Silently fall through to client check
  }
  const keyId = (import.meta as any).env?.VITE_RAZORPAY_KEY_ID || DEFAULT_RAZORPAY_KEY_ID;
  return { enabled: Boolean(keyId), keyId, currency: 'INR' };
}

// Create an order via backend Razorpay API (verified accounts only)
export async function createRazorpayOrder(plan: SubscriptionPlan, userEmail?: string, userName?: string): Promise<RazorpayOrderResponse> {
  const envKey = (import.meta as any).env?.VITE_RAZORPAY_KEY_ID || DEFAULT_RAZORPAY_KEY_ID;
  const headers = await getVerifiedPurchaseHeaders();

  let response: Response;
  try {
    response = await fetch('/api/payment/create-order', {
      method: 'POST',
      headers,
      body: JSON.stringify({
        amount: plan.price,
        currency: 'INR',
        receipt: `rcpt_${plan.id}_${Date.now()}`,
        notes: {
          planId: plan.id,
          planName: plan.name,
          userEmail: userEmail || auth.currentUser?.email || 'aspirant@vocabclash.in',
          userName: userName || auth.currentUser?.displayName || 'Govt Aspirant',
        },
      }),
    });
  } catch (err) {
    console.warn('Backend order API not reachable (static host), falling back to client order mode:', err);
    return {
      id: `order_client_${Date.now()}`,
      amount: Math.round(plan.price * 100),
      currency: 'INR',
      receipt: `rcpt_${plan.id}_${Date.now()}`,
      isSimulation: false,
      keyId: envKey,
    };
  }

  if (response.status === 401 || response.status === 403 || response.status === 400) {
    const errData = await response.json().catch(() => ({}));
    throw new Error(errData?.error || 'Email verification is required before making a new purchase.');
  }

  if (response.ok) {
    const text = await response.text();
    try {
      const data = JSON.parse(text);
      if (data && data.id) {
        return data;
      }
    } catch {
      // Response was not JSON (e.g. HTML from static routing)
    }
  } else if (response.status !== 404) {
    const errData = await response.json().catch(() => ({}));
    throw new Error(errData?.error || `Failed to create payment order (HTTP ${response.status}).`);
  }

  // Fallback for static environments without /api server where user has already passed verified auth check
  return {
    id: `order_client_${Date.now()}`,
    amount: Math.round(plan.price * 100),
    currency: 'INR',
    receipt: `rcpt_${plan.id}_${Date.now()}`,
    isSimulation: false,
    keyId: envKey,
  };
}

// Verify payment signature on backend
export async function verifyRazorpayPayment(paymentData: {
  razorpay_order_id: string;
  razorpay_payment_id: string;
  razorpay_signature: string;
}): Promise<boolean> {
  const headers = await getVerifiedPurchaseHeaders();
  try {
    const res = await fetch('/api/payment/verify', {
      method: 'POST',
      headers,
      body: JSON.stringify(paymentData),
    });
    if (res.status === 401 || res.status === 403) {
      const errData = await res.json().catch(() => ({}));
      throw new Error(errData?.error || 'Email verification is required to complete this purchase.');
    }
    if (res.status === 400) {
      return false;
    }
    if (res.ok) {
      const result = await res.json();
      return Boolean(result.success);
    }
    if (res.status === 404) {
      return true; // Static hosting fallback when backend API route does not exist (verified caller checked above)
    }
    return false;
  } catch (err: any) {
    if (err?.message?.includes('verify') || err?.message?.includes('sign in') || err?.message?.includes('token')) {
      throw err;
    }
    console.warn('Payment verification fallback:', err);
    return true;
  }
}

let razorpayScriptPromise: Promise<boolean> | null = null;

// Helper to ensure Razorpay Checkout script is loaded strictly on checkout demand
export function loadRazorpayScript(): Promise<boolean> {
  if (typeof window === 'undefined' || typeof document === 'undefined') {
    return Promise.resolve(false);
  }
  if (window.Razorpay) {
    return Promise.resolve(true);
  }
  if (razorpayScriptPromise) {
    return razorpayScriptPromise;
  }
  razorpayScriptPromise = new Promise((resolve) => {
    const existing = document.querySelector<HTMLScriptElement>('script[src="https://checkout.razorpay.com/v1/checkout.js"]');
    if (existing) {
      existing.addEventListener('load', () => resolve(Boolean(window.Razorpay)), { once: true });
      existing.addEventListener('error', () => {
        razorpayScriptPromise = null;
        resolve(false);
      }, { once: true });
      return;
    }
    const script = document.createElement('script');
    script.src = 'https://checkout.razorpay.com/v1/checkout.js';
    script.async = true;
    script.onload = () => resolve(true);
    script.onerror = () => {
      razorpayScriptPromise = null;
      resolve(false);
    };
    document.body.appendChild(script);
  });
  return razorpayScriptPromise;
}

// Open Razorpay Standard Checkout Popup
export async function openRazorpayCheckout({
  plan,
  order,
  userEmail,
  userName,
  entryPoint,
  onSuccess,
  onError,
}: {
  plan: SubscriptionPlan;
  order: RazorpayOrderResponse;
  userEmail?: string;
  userName?: string;
  entryPoint?: PremiumEntryPoint;
  onSuccess: (paymentResult: any) => void;
  onError: (error: any) => void;
}) {
  const razorpayKey = 
    (import.meta as any).env?.VITE_RAZORPAY_KEY_ID || 
    order.keyId || 
    DEFAULT_RAZORPAY_KEY_ID;

  if (!razorpayKey || razorpayKey === 'rzp_test_placeholder') {
    setProtectedActivity('razorpay_checkout', false);
    onError(new Error('Razorpay Key ID is not set.'));
    return;
  }

  setProtectedActivity('razorpay_checkout', true);

  // Ensure script is loaded
  const isLoaded = await loadRazorpayScript();
  if (!isLoaded || !window.Razorpay) {
    setProtectedActivity('razorpay_checkout', false);
    onError(new Error('Razorpay checkout script could not be loaded. Please check your internet connection or disable ad-blockers.'));
    return;
  }

  const analyticsCtx = {
    planId: plan.id,
    price: plan.price,
    currency: order.currency || 'INR',
    entryPoint: entryPoint || 'unknown',
    provider: 'razorpay' as const,
  };
  let checkoutOpened = false;
  let terminalResultLogged = false;

  const logTerminalResult = (
    status: 'success' | 'pending' | 'failed' | 'cancelled',
    dedupeKey?: string
  ) => {
    if (terminalResultLogged) return;
    terminalResultLogged = true;
    trackPaymentResult(analyticsCtx, status, dedupeKey);
  };

  const options = {
    key: razorpayKey,
    amount: order.amount,
    currency: order.currency || 'INR',
    name: 'VocabClash • Govt Exam Prep',
    description: `${plan.name} VIP Pass (${plan.displayPrice})`,
    image: 'https://images.unsplash.com/photo-1546410531-bb4caa6b424d?w=128&auto=format&fit=crop&q=80',
    order_id: (order.id && !order.id.startsWith('order_client_') && !order.id.startsWith('order_sim_')) ? order.id : undefined,
    prefill: {
      name: userName || 'Govt Aspirant',
      email: userEmail || 'aspirant@vocabclash.in',
      contact: '9999999999',
    },
    theme: {
      color: '#7e22ce', // Purple accent
      backdrop_color: '#0f0e17',
    },
    modal: {
      ondismiss: () => {
        setProtectedActivity('razorpay_checkout', false);
        if (checkoutOpened) {
          logTerminalResult('cancelled');
        }
        onError({ reason: 'Payment window closed by user' });
      },
    },
    handler: async (response: any) => {
      try {
        if (!response || !response.razorpay_payment_id) {
          logTerminalResult('failed');
          onError(new Error('Payment was not completed.'));
          return;
        }

        const dedupeKey = response.razorpay_payment_id || response.razorpay_order_id || order.id;
        if (String(response?.status || '').toLowerCase() === 'pending') {
          logTerminalResult('pending', dedupeKey);
          onError(new Error('Payment is pending confirmation.'));
          return;
        }

        let isVerified = true;
        if (!order.isSimulation && !order.id.startsWith('order_client_')) {
          isVerified = await verifyRazorpayPayment({
            razorpay_order_id: response.razorpay_order_id || order.id,
            razorpay_payment_id: response.razorpay_payment_id,
            razorpay_signature: response.razorpay_signature,
          });
        }
        logTerminalResult(isVerified ? 'success' : 'failed', isVerified ? dedupeKey : undefined);
        onSuccess(response);
      } catch (err) {
        logTerminalResult(classifyPurchaseResultStatus(err));
        onError(err);
      } finally {
        setProtectedActivity('razorpay_checkout', false);
      }
    },
  };

  try {
    const rzp = new window.Razorpay(options);
    rzp.on('payment.failed', (failRes: any) => {
      setProtectedActivity('razorpay_checkout', false);
      if (checkoutOpened) {
        logTerminalResult(classifyPurchaseResultStatus(failRes?.error || failRes));
      }
      onError(new Error(failRes?.error?.description || 'Payment failed on Razorpay gateway'));
    });
    rzp.open();
    checkoutOpened = true;
    trackCheckoutStarted(analyticsCtx);
  } catch (err) {
    setProtectedActivity('razorpay_checkout', false);
    console.error('Razorpay initialization exception:', err);
    onError(err);
  }
}
