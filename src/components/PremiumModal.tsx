import React, { useState, useEffect, useRef } from 'react';
import { User as FirebaseUser } from 'firebase/auth';
import { 
  SubscriptionPlanId, 
  SubscriptionPlan, 
  UserSubscription,
  PlayerProfile
} from '../types';
import { soundManager } from '../utils/audio';
import { 
  detectPaymentProvider, 
  purchasePlan, 
  PaymentProvider 
} from '../services/paymentProviderService';
import { restoreGooglePlayPurchases } from '../services/googlePlayBillingService';
import { 
  openCapacitorPlaySubscriptionManagement, 
  loadCapacitorPlayProducts 
} from '../services/capacitorPlayBillingService';
import { isAndroidCapacitor } from '../utils/platform';
import { mapPlanToGooglePlay } from '../config/playProducts';
import { GoogleAuthCard } from './GoogleAuthCard';
import { VocabClashLogo } from './VocabClashLogo';
import { extractCleanUserName } from '../utils/nameHelper';
import { useTheme } from '../contexts/ThemeContext';
import { isGuestOrAnonymousUser, needsEmailVerification } from '../services/emailVerificationService';
import {
  PremiumEntryPoint,
  trackPremiumOfferViewed,
  trackPremiumBuyClicked,
} from '../services/premiumAnalytics';
import { 
  X, 
  Check, 
  Crown, 
  ShieldCheck, 
  Sparkles, 
  Zap, 
  ChevronRight, 
  CheckCircle2,
  RefreshCw,
  Clock,
  ArrowLeft,
  CreditCard,
  Lock,
  UserCheck,
  AlertCircle,
  LogIn,
  RotateCcw
} from 'lucide-react';

interface PremiumModalProps {
  subscription: UserSubscription;
  player?: PlayerProfile;
  currentUser?: FirebaseUser | null;
  currentUserEmail?: string;
  onClose: () => void;
  onUpdateSubscription: (newSub: UserSubscription) => void;
  onOpenProfile?: () => void;
  onUserChange?: (user: FirebaseUser | null) => void;
  onRequireVerification?: (reason?: string) => void;
  entryPoint?: PremiumEntryPoint;
}

export const SUBSCRIPTION_PLANS: SubscriptionPlan[] = [
  {
    id: 'monthly',
    name: 'Monthly',
    price: 19,
    displayPrice: '₹19.00',
    perMonthPrice: '₹19 per month',
    periodDurationDays: 30,
    periodLabel: 'per month',
  },
  {
    id: 'quarterly',
    name: 'Quarterly',
    price: 49,
    displayPrice: '₹49.00',
    perMonthPrice: '₹16 per month',
    badge: 'Popular',
    periodDurationDays: 90,
    periodLabel: '/ 3 mo',
  },
  {
    id: 'six_months',
    name: '6 Months',
    price: 89,
    displayPrice: '₹89.00',
    perMonthPrice: '₹15 per month',
    badge: 'Save 25%',
    periodDurationDays: 180,
    periodLabel: '/ 6 mo',
  },
  {
    id: 'annual',
    name: 'Annual',
    price: 139,
    displayPrice: '₹139.00',
    perMonthPrice: '₹11.5 per month',
    badge: 'Save 40%',
    periodDurationDays: 365,
    periodLabel: '/ year',
  },
  {
    id: 'lifetime',
    name: 'Life Time',
    price: 299,
    displayPrice: '₹299.00',
    perMonthPrice: 'Lifetime access',
    badge: 'Best Value',
    periodLabel: 'one-time',
  },
];

export const PremiumModal: React.FC<PremiumModalProps> = ({
  subscription,
  player,
  currentUser,
  currentUserEmail,
  onClose,
  onUpdateSubscription,
  onOpenProfile,
  onUserChange,
  onRequireVerification,
  entryPoint = 'unknown',
}) => {
  const { isDark } = useTheme();
  const [selectedPlanId, setSelectedPlanId] = useState<SubscriptionPlanId>(
    subscription.planId || 'quarterly'
  );
  const [showManageSheet, setShowManageSheet] = useState<boolean>(false);
  const [showAuthGate, setShowAuthGate] = useState<boolean>(false);
  const [isProcessing, setIsProcessing] = useState<boolean>(false);
  const [isRestoring, setIsRestoring] = useState<boolean>(false);
  const [paymentProvider, setPaymentProvider] = useState<PaymentProvider>('razorpay');
  const [isDetectingProvider, setIsDetectingProvider] = useState<boolean>(true);
  const [availablePlans, setAvailablePlans] = useState<SubscriptionPlan[]>(SUBSCRIPTION_PLANS);
  const [statusMessage, setStatusMessage] = useState<{ text: string; type: 'success' | 'error' | 'info' } | null>(null);
  const offerViewedFiredRef = useRef<boolean>(false);

  useEffect(() => {
    let isMounted = true;
    detectPaymentProvider()
      .then((provider) => {
        if (isMounted) {
          setPaymentProvider(provider);
          setIsDetectingProvider(false);
        }
      })
      .catch(() => {
        if (isMounted) {
          setPaymentProvider('razorpay');
          setIsDetectingProvider(false);
        }
      });

    if (isAndroidCapacitor()) {
      loadCapacitorPlayProducts()
        .then((loadedProducts) => {
          if (isMounted && loadedProducts && loadedProducts.size > 0) {
            setAvailablePlans(prevPlans =>
              prevPlans.map(plan => {
                const playMapping = mapPlanToGooglePlay(plan.id);
                const nativeInfo = loadedProducts.get(playMapping.productId);
                if (nativeInfo?.priceString) {
                  return {
                    ...plan,
                    displayPrice: nativeInfo.priceString,
                  };
                }
                return plan;
              })
            );
          }
        })
        .catch(() => {});
    }

    return () => {
      isMounted = false;
    };
  }, []);

  const effectiveEmail = currentUser?.email || currentUserEmail || player?.email;
  const effectiveName = extractCleanUserName(currentUser?.displayName || player?.name, effectiveEmail);

  const isGooglePlay = paymentProvider === 'google_play' || 
    paymentProvider === 'capacitor_google_play' || 
    paymentProvider === 'capacitor_google_play_unavailable';

  const isCapacitorUnavailable = paymentProvider === 'capacitor_google_play_unavailable';

  const selectedPlan = availablePlans.find(p => p.id === selectedPlanId) || availablePlans[1];

  useEffect(() => {
    if (isDetectingProvider || subscription.isPremium || showAuthGate || offerViewedFiredRef.current) {
      return;
    }
    offerViewedFiredRef.current = true;
    trackPremiumOfferViewed({
      planId: selectedPlan.id,
      price: selectedPlan.price,
      currency: 'INR',
      entryPoint,
      provider: paymentProvider,
    });
  }, [isDetectingProvider, subscription.isPremium, showAuthGate, paymentProvider, entryPoint, selectedPlan.id, selectedPlan.price]);

  const featurePills = [
    { label: 'Always Ad-Free', highlight: true },
    { label: 'Unlimited PYQ Practice' },
    { label: '1v1 Battles' },
    { label: 'Workouts' },
    { label: 'Error Practice' },
    { label: 'Practise session works offline' },
  ];

  const executePurchaseFlow = async () => {
    const playMapping = mapPlanToGooglePlay(selectedPlan.id);
    console.log('[Play Billing] Purchase clicked');
    console.log(`[Play Billing] Selected plan: ${selectedPlan.id}`);
    console.log(`[Play Billing] Product ID / SKU: ${playMapping.sku}`);

    if (isProcessing) return;

    setIsProcessing(true);
    setStatusMessage(null);

    await purchasePlan({
      plan: selectedPlan,
      userEmail: effectiveEmail,
      userName: effectiveName,
      userId: currentUser?.uid,
      entryPoint,
      onSuccess: (updatedSub) => {
        if (!updatedSub || !updatedSub.isPremium) {
          console.warn('[Play Billing] onSuccess called without confirmed premium entitlement from server');
          setIsProcessing(false);
          setStatusMessage({
            text: 'Subscription verification did not complete. Entitlement could not be verified.',
            type: 'error',
          });
          setTimeout(() => setStatusMessage(null), 5000);
          return;
        }
        soundManager.playCorrect();
        setIsProcessing(false);
        setShowAuthGate(false);

        onUpdateSubscription(updatedSub);

        if (typeof window !== 'undefined') {
          window.dispatchEvent(new CustomEvent('user-stats-updated'));
        }

        setStatusMessage({
          text: `Payment Successful! VIP Pass activated for ${selectedPlan.name}.`,
          type: 'success',
        });

        setTimeout(() => {
          setStatusMessage(null);
        }, 3500);
      },
      onError: (err: any) => {
        setIsProcessing(false);
        const errorName = err?.name || 'Error';
        const errorMsg = err?.message || '';
        const lowerMsg = errorMsg.toLowerCase();

        const isUserCancellation =
          lowerMsg.includes('payment window closed by user') ||
          lowerMsg.includes('user_cancelled') ||
          lowerMsg.includes('payment was cancelled') ||
          lowerMsg.includes('checkout was cancelled');

        if (isUserCancellation) {
          setStatusMessage({
            text: 'Payment cancelled. No amount was charged.',
            type: 'info',
          });
          setTimeout(() => setStatusMessage(null), 3500);
          return;
        }

        console.warn('[Payments] Purchase did not complete:', errorName, errorMsg);

        let userFriendlyMsg = isGooglePlay
          ? "Google Play couldn't start the purchase. Please try again."
          : "Razorpay couldn't complete the payment. Please try again.";

        if (
          errorMsg.includes('verification') ||
          errorMsg.includes('Verification') ||
          errorMsg.includes('Network') ||
          errorMsg.includes('network') ||
          errorMsg.includes('found your Google Play subscription') ||
          errorMsg.includes('sign in') ||
          errorMsg.includes('Entitlement')
        ) {
          userFriendlyMsg = errorMsg;
        } else if (errorMsg && errorMsg.length > 5 && !errorMsg.includes('PaymentRequest')) {
          userFriendlyMsg = errorMsg;
        }

        setStatusMessage({
          text: userFriendlyMsg,
          type: 'error',
        });
        setTimeout(() => setStatusMessage(null), 5000);
      },
    });
  };

  const handlePurchase = async () => {
    soundManager.playTap();

    if (!isProcessing) {
      trackPremiumBuyClicked({
        planId: selectedPlan.id,
        price: selectedPlan.price,
        currency: 'INR',
        entryPoint,
        provider: paymentProvider,
      });
    }

    // Payment Guard: Check if user is logged into a non-guest account
    if (!currentUser || isGuestOrAnonymousUser(currentUser)) {
      setShowAuthGate(true);
      setStatusMessage({
        text: 'Please log in or create an account before making payment so your VIP status is linked to your email.',
        type: 'info',
      });
      return;
    }

    // Verification Guard: Require Firebase-verified email before new VIP purchases
    if (needsEmailVerification(currentUser)) {
      const reason =
        'Please verify your email address before purchasing a new VocabClash VIP plan.';
      setStatusMessage({
        text: reason,
        type: 'error',
      });
      onRequireVerification?.(reason);
      return;
    }

    await executePurchaseFlow();
  };

  const handleRestorePurchases = async () => {
    soundManager.playTap();
    if (isRestoring) return;

    setIsRestoring(true);
    setStatusMessage({
      text: 'Checking Google Play for previous purchases...',
      type: 'info',
    });

    try {
      const restored = await restoreGooglePlayPurchases(currentUser?.uid, effectiveEmail);
      setIsRestoring(false);
      if (restored && restored.isPremium) {
        soundManager.playCorrect();
        onUpdateSubscription(restored);
        if (typeof window !== 'undefined') {
          window.dispatchEvent(new CustomEvent('user-stats-updated'));
        }
        setStatusMessage({
          text: 'Google Play purchases restored successfully! VIP activated.',
          type: 'success',
        });
      } else {
        setStatusMessage({
          text: 'No active Google Play purchases found for this account.',
          type: 'info',
        });
      }
      setTimeout(() => setStatusMessage(null), 3500);
    } catch (err: any) {
      setIsRestoring(false);
      setStatusMessage({
        text: err?.message || 'Could not restore Google Play purchases.',
        type: 'error',
      });
      setTimeout(() => setStatusMessage(null), 3500);
    }
  };

  const handleCancelSubscription = () => {
    soundManager.playTap();
    onUpdateSubscription({
      isPremium: false,
      planId: undefined,
      planName: undefined,
      subscribedAt: undefined,
      renewalDate: undefined,
      autoRenew: false,
    });
    setShowManageSheet(false);
    setStatusMessage({
      text: 'Subscription cancelled. Free tier active.',
      type: 'success',
    });
    setTimeout(() => setStatusMessage(null), 2500);
  };

  if (!isDark) {
    return (
      <div
        className="fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-md flex items-center justify-center p-3 sm:p-4 md:p-6 overflow-y-auto animate-fadeIn"
        onClick={onClose}
        role="dialog"
        aria-modal="true"
        aria-label="VocabClash VIP Checkout"
      >
        <div
          className="w-full max-w-md md:max-w-3xl lg:max-w-4xl xl:max-w-5xl bg-[#FAF8F5] text-[#111318] border border-[#E5E0D8] rounded-[28px] sm:rounded-[32px] shadow-2xl relative max-h-[94vh] md:max-h-[90vh] flex flex-col overflow-hidden"
          onClick={(e) => e.stopPropagation()}
        >
          {/* Sticky Top Navigation Bar */}
          <header className="sticky top-0 z-20 bg-white border-b border-[#E5E0D8] px-4 sm:px-6 py-3.5 flex items-center justify-between gap-2 shrink-0">
            <button
              type="button"
              onClick={() => {
                soundManager.playTap();
                if (showAuthGate) {
                  setShowAuthGate(false);
                } else {
                  onClose();
                }
              }}
              aria-label={showAuthGate ? 'Back to plan selection' : 'Back'}
              className="w-9 h-9 rounded-full bg-white hover:bg-[#FAF8F5] text-[#374151] hover:text-[#111318] flex items-center justify-center border border-[#E5E0D8] transition-colors cursor-pointer shrink-0"
            >
              <ArrowLeft className="w-4 h-4" />
            </button>

            <div className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-[#FEF3C7] text-[#B45309] border border-[#FDE68A] font-mono text-[11px] font-semibold tracking-wide uppercase">
              <Lock className="w-3 h-3 shrink-0" />
              <span>
                {isGooglePlay ? 'GOOGLE PLAY VIP' : 'RAZORPAY SECURE VIP'}
              </span>
            </div>

            <button
              type="button"
              onClick={() => {
                soundManager.playTap();
                onClose();
              }}
              aria-label="Close premium modal"
              className="w-9 h-9 rounded-full bg-white hover:bg-[#FAF8F5] text-[#374151] hover:text-[#111318] flex items-center justify-center border border-[#E5E0D8] transition-colors cursor-pointer shrink-0"
            >
              <X className="w-4 h-4" />
            </button>
          </header>

          {/* Scrollable Main Content */}
          <div className="flex-1 overflow-y-auto overscroll-contain px-4 sm:px-6 py-5 md:py-6 no-scrollbar md:custom-scrollbar">
            {/* Status Toast */}
            {statusMessage && (
              <div
                className={`mb-4 px-3.5 py-2.5 rounded-xl text-xs font-semibold flex items-center justify-center gap-2 animate-fadeIn border ${
                  statusMessage.type === 'success'
                    ? 'bg-[#F0FDFA] border-[#0F766E]/30 text-[#003733]'
                    : statusMessage.type === 'info'
                    ? 'bg-[#FEF3C7] border-[#B45309]/35 text-[#78350F]'
                    : 'bg-[#FEF2F2] border-[#B91C1C]/30 text-[#93000A]'
                }`}
              >
                {statusMessage.type === 'success' ? (
                  <CheckCircle2 className="w-4 h-4 text-[#0F766E] shrink-0" />
                ) : statusMessage.type === 'info' ? (
                  <LogIn className="w-4 h-4 text-[#B45309] shrink-0" />
                ) : (
                  <X className="w-4 h-4 text-[#B91C1C] shrink-0" />
                )}
                <span className="text-center">{statusMessage.text}</span>
              </div>
            )}

            {/* Auth Gate View when payment clicked without being logged in */}
            {showAuthGate && !currentUser ? (
              <div className="space-y-4 my-auto py-2 md:py-6 max-w-md mx-auto w-full animate-fadeIn">
                <div className="text-center space-y-2">
                  <div className="w-12 h-12 rounded-2xl bg-[#FEF3C7] border border-[#FDE68A] flex items-center justify-center text-[#B45309] mx-auto">
                    <LogIn className="w-6 h-6" />
                  </div>
                  <h3 className="font-['Domine',serif] text-xl font-bold text-[#111318]">
                    Please Log In to Continue
                  </h3>
                  <p className="text-xs text-[#374151] px-2 leading-relaxed">
                    To link your <span className="text-[#B45309] font-semibold">{selectedPlan.name} VIP Pass ({selectedPlan.displayPrice})</span> securely across all your devices, please log in or create an account with email or Google.
                  </p>
                </div>

                <div className="rounded-2xl border border-[#E5E0D8] p-1 bg-white">
                  <GoogleAuthCard
                    currentUser={currentUser || null}
                    isSyncing={false}
                    onUserChange={(newUser) => {
                      if (onUserChange) onUserChange(newUser);
                      if (newUser) {
                        setShowAuthGate(false);
                        if (needsEmailVerification(newUser)) {
                          const reason =
                            'Please verify your email address before purchasing VocabClash VIP.';
                          setStatusMessage({ text: reason, type: 'info' });
                          onRequireVerification?.(reason);
                        } else {
                          setStatusMessage({
                            text: `Logged in as ${newUser.email || newUser.displayName}! You can now proceed with payment.`,
                            type: 'success',
                          });
                        }
                      }
                    }}
                    onRequireVerification={(_user, reason) => {
                      setShowAuthGate(false);
                      onRequireVerification?.(
                        reason || 'Please verify your email address before purchasing VocabClash VIP.'
                      );
                    }}
                  />
                </div>

                <div className="space-y-2 pt-1 text-center">
                  <button
                    type="button"
                    onClick={() => {
                      soundManager.playTap();
                      setShowAuthGate(false);
                    }}
                    className="w-full py-2.5 bg-white hover:bg-[#F3EFE9] text-[#111318] border border-[#E5E0D8] rounded-xl text-xs font-semibold cursor-pointer transition-colors"
                  >
                    Back to Plan Selection
                  </button>
                </div>
              </div>
            ) : (
              /* Normal Plan Selection & Feature List: Stacked on mobile, balanced 2-column on md+ */
              <div className="flex flex-col md:grid md:grid-cols-12 md:gap-6 lg:gap-7 md:items-stretch">
                {/* LEFT COLUMN ON DESKTOP: VocabClash Logo above Go Premium, Account Identity & VIP Benefits */}
                <div className="md:col-span-5 md:bg-white md:border md:border-[#E5E0D8] md:rounded-2xl md:p-6 flex flex-col justify-between gap-5">
                  <section className="flex flex-col items-center text-center gap-2.5">
                    {/* VocabClash Brand Logo kept right above Go Premium */}
                    <div className="relative w-16 h-16 shrink-0 flex items-center justify-center">
                      <VocabClashLogo size="lg" className="rounded-2xl ring-2 ring-[#B45309]/30 shadow-md" />
                    </div>

                    <h2 className="font-['Domine',serif] text-[28px] font-bold text-[#111318] leading-tight tracking-tight">
                      {subscription.isPremium ? 'Premium Active' : 'Go Premium'}
                    </h2>

                    <p className="text-sm text-[#374151] leading-relaxed max-w-xs">
                      {subscription.isPremium && subscription.renewalDate
                        ? subscription.renewalDate
                        : 'Accelerate your Govt Exam English preparation ad-free'}
                    </p>

                    {/* Account Identity Pill */}
                    <div className="pt-0.5">
                      {currentUser ? (
                        <div className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-white md:bg-[#FAF8F5] border border-[#E5E0D8] text-xs font-semibold text-[#111318]">
                          <UserCheck className="w-3.5 h-3.5 text-[#0F766E] shrink-0" />
                          <span className="truncate max-w-[220px]">
                            {currentUser.email || currentUser.displayName}
                          </span>
                        </div>
                      ) : (
                        <button
                          type="button"
                          onClick={() => setShowAuthGate(true)}
                          className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-full bg-[#FEF3C7] hover:bg-[#FDE68A]/70 border border-[#B45309]/40 text-[#B45309] text-xs font-semibold transition-colors cursor-pointer"
                        >
                          <LogIn className="w-3.5 h-3.5 shrink-0" />
                          <span>Log In / Create Account</span>
                        </button>
                      )}
                    </div>
                  </section>

                  {/* VIP Benefits Chips (centered wrap on mobile, clean list on desktop) */}
                  <section aria-label="VIP benefits" className="flex flex-wrap items-center justify-center gap-2 md:flex-col md:flex-nowrap md:items-stretch">
                    {featurePills.map((pill, idx) => (
                      <div
                        key={idx}
                        className={`inline-flex items-center gap-1.5 md:gap-2.5 px-3 py-1.5 md:px-3.5 md:py-2 rounded-full md:rounded-xl text-[11px] md:text-xs font-semibold border transition-colors ${
                          pill.highlight
                            ? 'bg-[#FEF3C7] border-[#B45309] text-[#B45309]'
                            : 'bg-white md:bg-[#FAF8F5] border-[#E5E0D8] text-[#111318]'
                        }`}
                      >
                        <span className="w-1.5 h-1.5 rounded-full bg-[#B45309] shrink-0" aria-hidden="true" />
                        <span className="md:flex-1">{pill.label}</span>
                        <Check className="hidden md:block w-3.5 h-3.5 text-[#B45309] shrink-0" />
                      </div>
                    ))}
                  </section>
                </div>

                {/* RIGHT COLUMN ON DESKTOP: Plan Selection + Manage Sheet + Primary CTA */}
                <div className="md:col-span-7 flex flex-col justify-between mt-6 md:mt-0">
                  {/* "Choose your plan" Section */}
                  <section aria-label="Choose your plan" className="space-y-2.5">
                    <div className="flex items-center justify-between gap-2 px-0.5">
                      <h3 className="text-[16px] font-semibold text-[#111318]">
                        Choose your plan
                      </h3>
                      <span className="font-mono text-[11px] font-semibold text-[#B45309]">
                        Verified PYQ Pool
                      </span>
                    </div>

                    <div className="space-y-2.5">
                      {availablePlans.map((plan) => {
                        const isSelected = selectedPlanId === plan.id;
                        const isCurrentActive = subscription.isPremium && subscription.planId === plan.id;

                        return (
                          <button
                            key={plan.id}
                            type="button"
                            onClick={() => {
                              soundManager.playTap();
                              setSelectedPlanId(plan.id);
                            }}
                            className={`w-full text-left p-3.5 sm:px-4 rounded-2xl cursor-pointer transition-colors flex items-center justify-between gap-3 ${
                              isSelected
                                ? 'bg-[#FEF3C7]/60 border-2 border-[#B45309]'
                                : 'bg-white border border-[#E5E0D8] hover:bg-[#FAF8F5]'
                            }`}
                          >
                            {/* Left Side: Radio circle & Plan Name */}
                            <div className="flex items-center gap-3 min-w-0">
                              <span
                                className={`w-6 h-6 rounded-full flex items-center justify-center transition-colors shrink-0 ${
                                  isSelected
                                    ? 'bg-[#B45309] text-white'
                                    : 'border-2 border-[#6B7280] bg-white'
                                }`}
                              >
                                {isSelected && <Check className="w-3.5 h-3.5 stroke-[3]" />}
                              </span>

                              <div className="min-w-0">
                                <div className="flex items-center gap-2 flex-wrap">
                                  <span className="text-[15px] sm:text-[16px] font-semibold text-[#111318]">
                                    {plan.name}
                                  </span>

                                  {plan.badge && (
                                    <span
                                      className={`text-[10px] font-semibold px-2 py-0.5 rounded-md uppercase tracking-wide ${
                                        plan.id === 'quarterly' || plan.id === 'lifetime'
                                          ? isSelected
                                            ? 'bg-white text-[#B45309] border border-[#B45309]/25'
                                            : 'bg-[#FEF3C7] text-[#B45309]'
                                          : 'bg-[#F0FDFA] text-[#0F766E]'
                                      }`}
                                    >
                                      {plan.badge}
                                    </span>
                                  )}

                                  {isCurrentActive && (
                                    <span className="text-[10px] bg-[#F0FDFA] text-[#0F766E] border border-[#0F766E]/30 px-2 py-0.5 rounded-md font-semibold">
                                      Current
                                    </span>
                                  )}
                                </div>

                                <div className="text-[11px] text-[#374151] font-semibold tabular-nums mt-0.5">
                                  {plan.perMonthPrice}
                                </div>
                              </div>
                            </div>

                            {/* Right Side: Price */}
                            <div className="text-right shrink-0 pl-2">
                              <div className="font-mono text-[17px] sm:text-[18px] font-semibold tabular-nums text-[#111318] leading-tight">
                                {plan.displayPrice}
                              </div>
                              <div className="text-[11px] font-semibold text-[#374151] mt-0.5">
                                {plan.periodLabel}
                              </div>
                            </div>
                          </button>
                        );
                      })}
                    </div>
                  </section>

                  {/* Manage Subscription Overlay sheet when clicked */}
                  {showManageSheet && (
                    <div className="mt-3 p-4 bg-white border border-[#E5E0D8] rounded-2xl space-y-2.5 animate-fadeIn">
                      <div className="text-xs font-semibold text-[#111318] flex items-center justify-between">
                        <span>Manage VIP Subscription</span>
                        <button
                          type="button"
                          onClick={() => setShowManageSheet(false)}
                          className="text-[#6B7280] text-xs hover:text-[#111318] cursor-pointer"
                        >
                          ✕
                        </button>
                      </div>
                      <div className="text-xs text-[#374151] leading-relaxed">
                        Active Plan: <span className="text-[#B45309] font-semibold">{subscription.planName || 'Pro'}</span>
                        <br />
                        Status: <span className="text-[#0F766E] font-semibold">{subscription.renewalDate || 'Active'}</span>
                      </div>
                      <div className="grid grid-cols-2 gap-2 pt-1">
                        <button
                          type="button"
                          onClick={handlePurchase}
                          className="bg-[#B45309] hover:bg-[#92400E] text-white font-semibold py-2 rounded-xl text-xs cursor-pointer transition-colors"
                        >
                          Switch to {selectedPlan.name}
                        </button>
                        <button
                          type="button"
                          onClick={handleCancelSubscription}
                          className="bg-[#FEF2F2] hover:bg-[#FEE2E2] border border-[#B91C1C]/30 text-[#B91C1C] font-semibold py-2 rounded-xl text-xs cursor-pointer transition-colors"
                        >
                          Cancel Subscription
                        </button>
                      </div>

                      {isGooglePlay && isAndroidCapacitor() && (
                        <button
                          type="button"
                          onClick={() => {
                            soundManager.playTap();
                            openCapacitorPlaySubscriptionManagement();
                          }}
                          className="w-full bg-[#FEF3C7] hover:bg-[#FDE68A]/70 border border-[#B45309]/35 text-[#B45309] font-semibold py-2 rounded-xl text-xs flex items-center justify-center gap-1.5 cursor-pointer transition-colors"
                        >
                          <ShieldCheck className="w-3.5 h-3.5 shrink-0" />
                          <span>Manage on Google Play Store</span>
                        </button>
                      )}

                      {isGooglePlay && !isAndroidCapacitor() && (
                        <button
                          type="button"
                          disabled={isRestoring}
                          onClick={handleRestorePurchases}
                          className="w-full text-center text-[11px] text-[#374151] hover:text-[#B45309] pt-1 flex items-center justify-center gap-1 cursor-pointer transition-colors"
                        >
                          <RotateCcw className={`w-3 h-3 ${isRestoring ? 'animate-spin text-[#B45309]' : ''}`} />
                          <span>{isRestoring ? 'Restoring...' : 'Restore Google Play Purchases'}</span>
                        </button>
                      )}
                    </div>
                  )}

                  {/* Bottom CTA Action Button */}
                  <div className="mt-5 pt-1 space-y-2.5">
                    {subscription.isPremium ? (
                      <button
                        type="button"
                        onClick={() => {
                          soundManager.playTap();
                          setShowManageSheet(!showManageSheet);
                        }}
                        className="w-full bg-[#C2410C] hover:bg-[#9A3412] active:scale-[0.99] text-white font-semibold py-3.5 px-6 rounded-xl text-sm flex items-center justify-center gap-2 transition-all cursor-pointer"
                      >
                        <ShieldCheck className="w-4 h-4 shrink-0" />
                        <span>Manage VIP Subscription</span>
                      </button>
                    ) : (
                      <button
                        type="button"
                        disabled={isProcessing || isDetectingProvider || isCapacitorUnavailable}
                        onClick={handlePurchase}
                        className="w-full bg-[#C2410C] hover:bg-[#9A3412] active:scale-[0.99] text-white font-semibold py-3.5 px-6 rounded-xl text-sm flex items-center justify-center gap-2 transition-all disabled:opacity-50 cursor-pointer tabular-nums"
                      >
                        {isCapacitorUnavailable ? (
                          <span className="flex items-center gap-2">
                            <AlertCircle className="w-4 h-4 text-[#FEF3C7]" />
                            <span>Google Play Billing Unavailable</span>
                          </span>
                        ) : isProcessing ? (
                          <>
                            <RefreshCw className="w-4 h-4 animate-spin shrink-0" />
                            <span>
                              {isGooglePlay ? 'Connecting to Google Play...' : 'Connecting to Razorpay...'}
                            </span>
                          </>
                        ) : (
                          <>
                            <CreditCard className="w-4 h-4 shrink-0" />
                            <span>
                              {isGooglePlay
                                ? `Upgrade with Google Play · ${selectedPlan.displayPrice}`
                                : `Pay via Razorpay · ${selectedPlan.displayPrice}`}
                            </span>
                          </>
                        )}
                      </button>
                    )}

                    {!subscription.isPremium && needsEmailVerification(currentUser) && (
                      <button
                        type="button"
                        onClick={() => {
                          soundManager.playTap();
                          onRequireVerification?.(
                            'Please verify your email address before purchasing a new VocabClash VIP plan.'
                          );
                        }}
                        className="w-full py-2 px-3 rounded-xl bg-[#FFFBEB] hover:bg-[#FEF3C7] border border-[#FDE68A] text-[#92400E] text-xs font-semibold flex items-center justify-center gap-1.5 cursor-pointer transition-colors"
                      >
                        <AlertCircle className="w-3.5 h-3.5 shrink-0 text-[#B45309]" />
                        <span>Verify your email first to unlock new VIP purchases</span>
                      </button>
                    )}

                    {/* Provider Security Subtext */}
                    <div className="flex flex-col items-center justify-center gap-1 text-[11px] text-[#374151]">
                      <div className="flex items-center justify-center gap-2">
                        <span className="flex items-center gap-1">
                          <Lock className="w-3 h-3 text-[#0F766E]" />
                          {isCapacitorUnavailable
                            ? 'Google Play Services unavailable on this device'
                            : isGooglePlay
                            ? 'Secure payment via Google Play'
                            : 'Secure payment via Razorpay'}
                        </span>
                        <span aria-hidden="true">·</span>
                        <span>Instant VIP Unlock</span>
                      </div>

                      {isGooglePlay && !isAndroidCapacitor() && !subscription.isPremium && (
                        <button
                          type="button"
                          disabled={isRestoring}
                          onClick={handleRestorePurchases}
                          className="text-[11px] text-[#374151] hover:text-[#B45309] flex items-center gap-1 mt-0.5 cursor-pointer transition-colors"
                        >
                          <RotateCcw className={`w-2.5 h-2.5 ${isRestoring ? 'animate-spin text-[#B45309]' : ''}`} />
                          <span>Restore Purchases</span>
                        </button>
                      )}
                    </div>
                  </div>
                </div>
              </div>
            )}
          </div>
        </div>
      </div>
    );
  }

  return (
    <div
      className="fixed inset-0 z-50 bg-[#0A0B0E]/92 backdrop-blur-md flex items-center justify-center p-3 sm:p-4 md:p-6 overflow-y-auto animate-fadeIn"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-label="VocabClash VIP Checkout"
    >
      <div
        className="w-full max-w-md md:max-w-3xl lg:max-w-4xl xl:max-w-5xl bg-[#111318] text-white border border-[#272B36] rounded-[28px] sm:rounded-[32px] shadow-2xl relative max-h-[94vh] md:max-h-[90vh] flex flex-col overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Sticky Top Navigation Bar */}
        <header className="sticky top-0 z-20 bg-[#111318] border-b border-[#272B36] px-4 sm:px-6 py-3.5 flex items-center justify-between gap-2 shrink-0">
          <button
            type="button"
            onClick={() => {
              soundManager.playTap();
              if (showAuthGate) {
                setShowAuthGate(false);
              } else {
                onClose();
              }
            }}
            aria-label={showAuthGate ? 'Back to plan selection' : 'Back'}
            className="w-9 h-9 rounded-full bg-[#181B22] hover:bg-[#222630] text-white flex items-center justify-center border border-[#272B36] transition-colors cursor-pointer shrink-0"
          >
            <ArrowLeft className="w-4 h-4" />
          </button>

          <div className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-[#3A190A] text-[#FB923C] border border-[#8A4423] font-daybreak-mono text-[11px] font-semibold tracking-wider uppercase">
            <Lock className="w-3 h-3 shrink-0" />
            <span>
              {isGooglePlay ? 'GOOGLE PLAY VIP' : 'RAZORPAY SECURE VIP'}
            </span>
          </div>

          <button
            type="button"
            onClick={() => {
              soundManager.playTap();
              onClose();
            }}
            aria-label="Close premium modal"
            className="w-9 h-9 rounded-full bg-[#181B22] hover:bg-[#222630] text-white flex items-center justify-center border border-[#272B36] transition-colors cursor-pointer shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </header>

        {/* Scrollable Main Content */}
        <div className="flex-1 overflow-y-auto overscroll-contain px-4 sm:px-6 py-5 md:py-6 no-scrollbar md:custom-scrollbar">
          {/* Status Toast */}
          {statusMessage && (
            <div
              className={`mb-4 px-3.5 py-2.5 rounded-xl text-xs font-semibold flex items-center justify-center gap-2 animate-fadeIn border ${
                statusMessage.type === 'success'
                  ? 'bg-[#0D2C28] border-[#14B8A6] text-[#2DD4BF]'
                  : statusMessage.type === 'info'
                  ? 'bg-[#3A190A] border-[#8A4423] text-[#FB923C]'
                  : 'bg-[#331517] border-[#DC2626]/60 text-[#F87171]'
              }`}
            >
              {statusMessage.type === 'success' ? (
                <CheckCircle2 className="w-4 h-4 text-[#2DD4BF] shrink-0" />
              ) : statusMessage.type === 'info' ? (
                <LogIn className="w-4 h-4 text-[#FB923C] shrink-0" />
              ) : (
                <X className="w-4 h-4 text-[#F87171] shrink-0" />
              )}
              <span className="text-center">{statusMessage.text}</span>
            </div>
          )}

          {/* Auth Gate View when payment clicked without being logged in */}
          {showAuthGate && !currentUser ? (
            <div className="space-y-4 my-auto py-2 md:py-6 max-w-md mx-auto w-full animate-fadeIn">
              <div className="text-center space-y-2">
                <div className="w-12 h-12 rounded-2xl bg-[#3A190A] border border-[#8A4423] flex items-center justify-center text-[#FB923C] mx-auto">
                  <LogIn className="w-6 h-6" />
                </div>
                <h3 className="font-daybreak-serif text-xl font-bold text-white">
                  Please Log In to Continue
                </h3>
                <p className="text-xs text-[#D1D5DB] px-2 leading-relaxed">
                  To link your <span className="text-[#FB923C] font-semibold">{selectedPlan.name} VIP Pass ({selectedPlan.displayPrice})</span> securely across all your devices, please log in or create an account with email or Google.
                </p>
              </div>

              <div className="rounded-2xl border border-[#272B36] p-1 bg-[#181B22]">
                <GoogleAuthCard
                  currentUser={currentUser || null}
                  isSyncing={false}
                  onUserChange={(newUser) => {
                    if (onUserChange) onUserChange(newUser);
                    if (newUser) {
                      setShowAuthGate(false);
                      if (needsEmailVerification(newUser)) {
                        const reason =
                          'Please verify your email address before purchasing VocabClash VIP.';
                        setStatusMessage({ text: reason, type: 'info' });
                        onRequireVerification?.(reason);
                      } else {
                        setStatusMessage({
                          text: `Logged in as ${newUser.email || newUser.displayName}! You can now proceed with payment.`,
                          type: 'success',
                        });
                      }
                    }
                  }}
                  onRequireVerification={(_user, reason) => {
                    setShowAuthGate(false);
                    onRequireVerification?.(
                      reason || 'Please verify your email address before purchasing VocabClash VIP.'
                    );
                  }}
                />
              </div>

              <div className="space-y-2 pt-1 text-center">
                <button
                  type="button"
                  onClick={() => {
                    soundManager.playTap();
                    setShowAuthGate(false);
                  }}
                  className="w-full py-2.5 bg-[#181B22] hover:bg-[#222630] text-white border border-[#272B36] rounded-xl text-xs font-semibold cursor-pointer transition-colors"
                >
                  Back to Plan Selection
                </button>
              </div>
            </div>
          ) : (
            /* Normal Plan Selection & Feature List: Stacked on mobile, balanced 2-column on md+ */
            <div className="flex flex-col md:grid md:grid-cols-12 md:gap-6 lg:gap-7 md:items-stretch">
              {/* LEFT COLUMN ON DESKTOP: VocabClash Logo above Go Premium, Account Identity & VIP Benefits */}
              <div className="md:col-span-5 md:bg-[#181B22] md:border md:border-[#272B36] md:rounded-2xl md:p-6 flex flex-col justify-between gap-5">
                <section className="flex flex-col items-center text-center gap-2.5">
                  <div className="relative w-16 h-16 shrink-0 flex items-center justify-center">
                    <VocabClashLogo size="lg" className="rounded-2xl ring-2 ring-[#8A4423] shadow-md" />
                  </div>

                  <h2 className="font-daybreak-serif text-[28px] font-bold text-white leading-tight tracking-tight">
                    {subscription.isPremium ? 'Premium Active' : 'Go Premium'}
                  </h2>

                  <p className="text-sm text-[#D1D5DB] leading-relaxed max-w-xs">
                    {subscription.isPremium && subscription.renewalDate
                      ? subscription.renewalDate
                      : 'Accelerate your Govt Exam English preparation ad-free'}
                  </p>

                  {/* Account Identity / Login CTA */}
                  <div className="pt-0.5">
                    {currentUser ? (
                      <div className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-[#181B22] md:bg-[#111318] border border-[#272B36] text-xs font-semibold text-white">
                        <UserCheck className="w-3.5 h-3.5 text-[#2DD4BF] shrink-0" />
                        <span className="truncate max-w-[220px]">
                          {currentUser.email || currentUser.displayName}
                        </span>
                      </div>
                    ) : (
                      <button
                        type="button"
                        onClick={() => setShowAuthGate(true)}
                        className="inline-flex items-center gap-2 px-4 py-1.5 rounded-full bg-[#3A190A] hover:bg-[#222630] border border-[#8A4423] text-[#FB923C] text-xs font-semibold transition-colors cursor-pointer"
                      >
                        <LogIn className="w-3.5 h-3.5 shrink-0" />
                        <span>Log In / Create Account</span>
                      </button>
                    )}
                  </div>
                </section>

                {/* VIP Benefits Chips (centered wrap on mobile, structured list on desktop) */}
                <section aria-label="VIP benefits" className="flex flex-wrap items-center justify-center gap-2 md:flex-col md:flex-nowrap md:items-stretch">
                  {featurePills.map((pill, idx) => (
                    <div
                      key={idx}
                      className={`inline-flex items-center gap-1.5 md:gap-2.5 px-3 py-1.5 md:px-3.5 md:py-2 rounded-full md:rounded-xl text-[11px] md:text-xs font-semibold border transition-colors ${
                        pill.highlight
                          ? 'bg-[#3A190A] border-[#FB923C] text-white'
                          : 'bg-[#181B22] md:bg-[#111318] border-[#272B36] text-white'
                      }`}
                    >
                      <span className="w-1.5 h-1.5 rounded-full bg-[#FB923C] shrink-0" aria-hidden="true" />
                      <span className="md:flex-1">{pill.label}</span>
                      <Check className="hidden md:block w-3.5 h-3.5 text-[#FB923C] shrink-0" />
                    </div>
                  ))}
                </section>
              </div>

              {/* RIGHT COLUMN ON DESKTOP: Plan Selection + Manage Sheet + Primary CTA */}
              <div className="md:col-span-7 flex flex-col justify-between mt-6 md:mt-0">
                {/* "Choose your plan" Section */}
                <section aria-label="Choose your plan" className="space-y-2.5">
                  <div className="flex items-baseline justify-between gap-2 px-0.5">
                    <h3 className="font-daybreak-serif text-[18px] font-semibold text-white">
                      Choose your plan
                    </h3>
                    <span className="font-daybreak-mono text-[12px] font-semibold text-[#FB923C]">
                      Verified PYQ Pool
                    </span>
                  </div>

                  <div className="space-y-2.5">
                    {availablePlans.map((plan) => {
                      const isSelected = selectedPlanId === plan.id;
                      const isCurrentActive = subscription.isPremium && subscription.planId === plan.id;

                      return (
                        <button
                          key={plan.id}
                          type="button"
                          aria-pressed={isSelected}
                          onClick={() => {
                            soundManager.playTap();
                            setSelectedPlanId(plan.id);
                          }}
                          className={`w-full text-left p-3.5 sm:px-4 rounded-xl cursor-pointer transition-colors flex items-center justify-between gap-3 ${
                            isSelected
                              ? 'bg-[#3A190A] border-2 border-[#FB923C]'
                              : 'bg-[#181B22] border border-[#272B36] hover:bg-[#222630]'
                          }`}
                        >
                          {/* Left Side: Radio circle & Plan Name */}
                          <div className="flex items-center gap-3 min-w-0">
                            <span
                              className={`w-6 h-6 rounded-full flex items-center justify-center transition-colors shrink-0 ${
                                isSelected
                                  ? 'bg-[#FB923C] text-[#111318]'
                                  : 'border-2 border-[#3E4454] bg-transparent'
                              }`}
                            >
                              {isSelected && <Check className="w-3.5 h-3.5 stroke-[3]" />}
                            </span>

                            <div className="min-w-0">
                              <div className="flex items-center gap-2 flex-wrap">
                                <span className="text-[15px] sm:text-[16px] font-semibold text-white">
                                  {plan.name}
                                </span>

                                {plan.badge && (
                                  <span
                                    className={`text-[10px] font-semibold px-2 py-0.5 rounded-full uppercase tracking-wide ${
                                      plan.id === 'quarterly'
                                        ? 'bg-[#C2410C] text-white'
                                        : plan.id === 'lifetime'
                                        ? 'bg-[#3A190A] border border-[#8A4423] text-[#FB923C]'
                                        : 'bg-[#0D2C28] border border-[#14B8A6] text-[#2DD4BF]'
                                    }`}
                                  >
                                    {plan.badge}
                                  </span>
                                )}

                                {isCurrentActive && (
                                  <span className="text-[10px] bg-[#0D2C28] text-[#2DD4BF] border border-[#14B8A6] px-2 py-0.5 rounded-full font-semibold">
                                    Current
                                  </span>
                                )}
                              </div>

                              <div className="text-[12px] text-[#D1D5DB] tabular-nums mt-0.5">
                                {plan.perMonthPrice}
                              </div>
                            </div>
                          </div>

                          {/* Right Side: Price */}
                          <div className="text-right shrink-0 pl-2">
                            <div className="font-daybreak-mono text-[17px] sm:text-[18px] font-semibold tabular-nums text-white leading-tight">
                              {plan.displayPrice}
                            </div>
                            <div className="text-[12px] text-[#D1D5DB] tabular-nums mt-0.5">
                              {plan.periodLabel}
                            </div>
                          </div>
                        </button>
                      );
                    })}
                  </div>
                </section>

                {/* Manage Subscription Overlay sheet when clicked */}
                {showManageSheet && (
                  <div className="mt-3 p-4 bg-[#181B22] border border-[#272B36] rounded-xl space-y-2.5 animate-fadeIn">
                    <div className="text-xs font-semibold text-white flex items-center justify-between">
                      <span>Manage VIP Subscription</span>
                      <button
                        type="button"
                        onClick={() => setShowManageSheet(false)}
                        className="text-[#9CA3AF] text-xs hover:text-white cursor-pointer"
                      >
                        ✕
                      </button>
                    </div>
                    <div className="text-xs text-[#D1D5DB] leading-relaxed">
                      Active Plan: <span className="text-[#FB923C] font-semibold">{subscription.planName || 'Pro'}</span>
                      <br />
                      Status: <span className="text-[#2DD4BF] font-semibold">{subscription.renewalDate || 'Active'}</span>
                    </div>
                    <div className="grid grid-cols-2 gap-2 pt-1">
                      <button
                        type="button"
                        onClick={handlePurchase}
                        className="bg-[#C2410C] hover:bg-[#8A4423] text-white font-semibold py-2 rounded-xl text-xs cursor-pointer transition-colors"
                      >
                        Switch to {selectedPlan.name}
                      </button>
                      <button
                        type="button"
                        onClick={handleCancelSubscription}
                        className="bg-[#331517] hover:bg-[#DC2626]/25 border border-[#DC2626]/50 text-[#F87171] font-semibold py-2 rounded-xl text-xs cursor-pointer transition-colors"
                      >
                        Cancel Subscription
                      </button>
                    </div>

                    {isGooglePlay && isAndroidCapacitor() && (
                      <button
                        type="button"
                        onClick={() => {
                          soundManager.playTap();
                          openCapacitorPlaySubscriptionManagement();
                        }}
                        className="w-full bg-[#3A190A] hover:bg-[#222630] border border-[#8A4423] text-[#FB923C] font-semibold py-2 rounded-xl text-xs flex items-center justify-center gap-1.5 cursor-pointer transition-colors"
                      >
                        <ShieldCheck className="w-3.5 h-3.5 shrink-0" />
                        <span>Manage on Google Play Store</span>
                      </button>
                    )}

                    {isGooglePlay && !isAndroidCapacitor() && (
                      <button
                        type="button"
                        disabled={isRestoring}
                        onClick={handleRestorePurchases}
                        className="w-full text-center text-[11px] text-[#D1D5DB] hover:text-[#FB923C] pt-1 flex items-center justify-center gap-1 cursor-pointer transition-colors"
                      >
                        <RotateCcw className={`w-3 h-3 ${isRestoring ? 'animate-spin text-[#FB923C]' : ''}`} />
                        <span>{isRestoring ? 'Restoring...' : 'Restore Google Play Purchases'}</span>
                      </button>
                    )}
                  </div>
                )}

                {/* Bottom CTA Action Button */}
                <div className="mt-5 pt-1 space-y-2.5">
                  {subscription.isPremium ? (
                    <button
                      type="button"
                      onClick={() => {
                        soundManager.playTap();
                        setShowManageSheet(!showManageSheet);
                      }}
                      className="w-full bg-[#C2410C] hover:bg-[#8A4423] active:scale-[0.99] text-white font-semibold py-3.5 px-6 rounded-full text-sm flex items-center justify-center gap-2 transition-colors cursor-pointer"
                    >
                      <ShieldCheck className="w-4 h-4 shrink-0" />
                      <span>Manage VIP Subscription</span>
                    </button>
                  ) : (
                    <button
                      type="button"
                      disabled={isProcessing || isDetectingProvider || isCapacitorUnavailable}
                      onClick={handlePurchase}
                      className="w-full bg-[#C2410C] hover:bg-[#8A4423] active:scale-[0.99] text-white font-semibold py-3.5 px-6 rounded-full text-sm flex items-center justify-center gap-2 transition-colors disabled:opacity-50 cursor-pointer tabular-nums"
                    >
                      {isCapacitorUnavailable ? (
                        <span className="flex items-center gap-2">
                          <AlertCircle className="w-4 h-4 text-[#FB923C]" />
                          <span>Google Play Billing Unavailable</span>
                        </span>
                      ) : isProcessing ? (
                        <>
                          <RefreshCw className="w-4 h-4 animate-spin shrink-0" />
                          <span>
                            {isGooglePlay ? 'Connecting to Google Play...' : 'Connecting to Razorpay...'}
                          </span>
                        </>
                      ) : (
                        <>
                          <CreditCard className="w-4 h-4 shrink-0" />
                          <span>
                            {isGooglePlay
                              ? `Upgrade with Google Play · ${selectedPlan.displayPrice}`
                              : `Pay via Razorpay · ${selectedPlan.displayPrice}`}
                          </span>
                        </>
                      )}
                    </button>
                  )}

                  {!subscription.isPremium && needsEmailVerification(currentUser) && (
                    <button
                      type="button"
                      onClick={() => {
                        soundManager.playTap();
                        onRequireVerification?.(
                          'Please verify your email address before purchasing a new VocabClash VIP plan.'
                        );
                      }}
                      className="w-full py-2 px-3 rounded-xl bg-[#2A1810] hover:bg-[#3A190A] border border-[#8A4423] text-[#FDBA74] text-xs font-semibold flex items-center justify-center gap-1.5 cursor-pointer transition-colors"
                    >
                      <AlertCircle className="w-3.5 h-3.5 shrink-0 text-[#FB923C]" />
                      <span>Verify your email first to unlock new VIP purchases</span>
                    </button>
                  )}

                  {/* Provider Security Subtext */}
                  <div className="flex flex-col items-center justify-center gap-1 text-[12px] text-[#D1D5DB]">
                    <div className="flex items-center justify-center gap-1.5 flex-wrap text-center">
                      <span className="inline-flex items-center gap-1">
                        <Lock className="w-3 h-3 text-[#2DD4BF] shrink-0" />
                        <span>
                          {isCapacitorUnavailable
                            ? 'Google Play Services unavailable on this device'
                            : isGooglePlay
                            ? 'Secure payment via Google Play'
                            : 'Secure payment via Razorpay'}
                        </span>
                      </span>
                      <span className="text-[#9CA3AF]" aria-hidden="true">·</span>
                      <span>Instant VIP Unlock</span>
                    </div>

                    {isGooglePlay && !isAndroidCapacitor() && !subscription.isPremium && (
                      <button
                        type="button"
                        disabled={isRestoring}
                        onClick={handleRestorePurchases}
                        className="text-[11px] text-[#9CA3AF] hover:text-[#FB923C] flex items-center gap-1 mt-0.5 cursor-pointer transition-colors"
                      >
                        <RotateCcw className={`w-2.5 h-2.5 ${isRestoring ? 'animate-spin text-[#FB923C]' : ''}`} />
                        <span>Restore Purchases</span>
                      </button>
                    )}
                  </div>
                </div>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};

