import React, { useState } from 'react';
import { soundManager } from '../utils/audio';
import {
  X,
  Mail,
  Copy,
  Check,
  LifeBuoy,
  CreditCard,
  AlertTriangle,
  Lightbulb,
  MessageSquare,
  ShieldCheck,
  ChevronRight,
  Send,
} from 'lucide-react';
import { PlayerProfile, UserSubscription } from '../types';
import { openMailto } from '../utils/externalLinks';
import { useTheme } from '../contexts/ThemeContext';

interface SupportModalProps {
  onClose: () => void;
  player?: PlayerProfile;
  subscription?: UserSubscription;
  prefilledSubject?: string;
  prefilledBody?: string;
}

export const SupportModal: React.FC<SupportModalProps> = ({
  onClose,
  player,
  subscription,
  prefilledSubject,
  prefilledBody,
}) => {
  const { isDark } = useTheme();
  const [copied, setCopied] = useState<boolean>(false);
  const [selectedTopic, setSelectedTopic] = useState<string>('general');
  const [customMessage, setCustomMessage] = useState<string>(prefilledBody || '');
  const [sentToast, setSentToast] = useState<boolean>(false);

  const SUPPORT_EMAIL = 'support@vocabclash.in';

  const handleCopyEmail = () => {
    soundManager.playTap();
    navigator.clipboard?.writeText(SUPPORT_EMAIL);
    setCopied(true);
    setTimeout(() => setCopied(false), 2500);
  };

  const getSubject = () => {
    if (prefilledSubject) return prefilledSubject;
    switch (selectedTopic) {
      case 'payment':
        return `[Payment / VIP Issue] VocabClash - User: ${player?.name || 'Aspirant'}`;
      case 'question':
        return `[Question Error / PYQ Report] VocabClash`;
      case 'feature':
        return `[Feature Suggestion] VocabClash`;
      case 'bug':
        return `[Bug Report] VocabClash`;
      default:
        return `[General Support] VocabClash - ${player?.name || 'Aspirant'}`;
    }
  };

  const getBody = () => {
    const baseInfo = `
--------------------------------------
Aspirant Name: ${player?.name || 'Guest'}
Target Exam: ${player?.targetExam || 'Govt Exam'}
Rank / LP: ${player?.rankPoints || 0} LP (${player?.tierTitle || 'Aspirant'})
VIP Status: ${subscription?.isPremium ? 'Active VIP' : 'Free Tier'}
Date: ${new Date().toLocaleDateString('en-IN')}
--------------------------------------
    `.trim();

    return `${customMessage ? customMessage + '\n\n' : ''}${baseInfo}`;
  };

  const handleSendEmail = () => {
    soundManager.playTap();
    const subject = getSubject();
    const body = getBody();
    openMailto(SUPPORT_EMAIL, subject, body);
    setSentToast(true);
    setTimeout(() => setSentToast(false), 3000);
  };

  return (
    <div
      className={`fixed inset-0 z-50 backdrop-blur-md flex items-center justify-center p-3 sm:p-4 animate-fadeIn ${
        isDark ? 'bg-black/75' : 'bg-slate-900/50'
      }`}
      onClick={onClose}
    >
      <div
        className={`w-full max-w-md rounded-3xl p-4 sm:p-5 relative max-h-[92vh] overflow-y-auto space-y-4 no-scrollbar transition-colors ${
          isDark
            ? 'bg-[#12151C] border border-[#1F2430] text-[#F8FAFC] shadow-[0_20px_48px_rgba(0,0,0,0.65)]'
            : 'bg-white border border-[#E2E8F0] text-[#0F172A] shadow-[0_14px_34px_rgba(15,23,42,0.12)]'
        }`}
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2.5">
            <div
              className={`w-9 h-9 rounded-2xl border flex items-center justify-center ${
                isDark
                  ? 'bg-[#0B2239] border-[#1E3A5F] text-[#38BDF8]'
                  : 'bg-[#EFF6FF] border-[#BFDBFE] text-[#0051AF]'
              }`}
            >
              <LifeBuoy className="w-5 h-5" />
            </div>
            <div>
              <h3 className={`font-extrabold text-sm flex items-center gap-1.5 ${isDark ? 'text-[#F8FAFC]' : 'text-[#0F172A]'}`}>
                VocabClash Help &amp; Support
              </h3>
              <p className={`text-[11px] ${isDark ? 'text-[#94A3B8]' : 'text-[#64748B]'}`}>
                Direct assistance for all Govt Exam aspirants
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => {
              soundManager.playTap();
              onClose();
            }}
            aria-label="Close support modal"
            className={`w-8 h-8 rounded-full flex items-center justify-center border transition-colors cursor-pointer ${
              isDark
                ? 'bg-[#171B24] hover:bg-[#1E2430] text-[#94A3B8] hover:text-[#F8FAFC] border-[#262C3A]'
                : 'bg-[#F8FAFC] hover:bg-[#F1F5F9] text-[#475569] hover:text-[#0F172A] border-[#E2E8F0]'
            }`}
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Support Email Card */}
        <div
          className={`rounded-2xl p-3.5 space-y-2 border ${
            isDark
              ? 'bg-gradient-to-r from-[#0B2239]/85 via-[#171B24] to-[#1A1C35]/85 border-[#1E3A5F]'
              : 'bg-[#EFF6FF] border-[#BFDBFE]'
          }`}
        >
          <div className="flex items-center justify-between">
            <span
              className={`text-[11px] font-bold uppercase tracking-wider flex items-center gap-1.5 ${
                isDark ? 'text-[#7DD3FC]' : 'text-[#0051AF]'
              }`}
            >
              <Mail className={`w-3.5 h-3.5 ${isDark ? 'text-[#38BDF8]' : 'text-[#0051AF]'}`} />
              Official Support Email
            </span>
            <span className={`text-[10px] font-mono ${isDark ? 'text-[#94A3B8]' : 'text-[#475569]'}`}>
              Response: &lt; 24 hrs
            </span>
          </div>

          <div
            className={`flex items-center justify-between border rounded-xl px-3 py-2 ${
              isDark
                ? 'bg-[#12151C] border-[#262C3A]'
                : 'bg-white border-[#BFDBFE]'
            }`}
          >
            <span className={`text-xs font-mono font-bold select-all ${isDark ? 'text-[#F8FAFC]' : 'text-[#0F172A]'}`}>
              {SUPPORT_EMAIL}
            </span>
            <button
              type="button"
              onClick={handleCopyEmail}
              className={`flex items-center gap-1 text-[11px] font-bold px-2.5 py-1 rounded-lg border transition-colors cursor-pointer ${
                isDark
                  ? 'bg-[#171B24] hover:bg-[#1E2430] text-[#7DD3FC] border-[#262C3A]'
                  : 'bg-[#F8FAFC] hover:bg-[#EFF6FF] text-[#0051AF] border-[#CBD5E1]'
              }`}
            >
              {copied ? (
                <>
                  <Check className={`w-3 h-3 ${isDark ? 'text-[#2DD4BF]' : 'text-[#006A63]'}`} />
                  <span className={isDark ? 'text-[#2DD4BF]' : 'text-[#006A63]'}>Copied!</span>
                </>
              ) : (
                <>
                  <Copy className="w-3 h-3" />
                  <span>Copy</span>
                </>
              )}
            </button>
          </div>
        </div>

        {/* Quick Topic Selector */}
        <div className="space-y-1.5">
          <label className={`text-[11px] font-bold ${isDark ? 'text-[#CBD5E1]' : 'text-[#334155]'}`}>
            How can we help you today?
          </label>
          <div className="grid grid-cols-2 gap-1.5 text-xs">
            {[
              { id: 'payment', label: 'Payment / VIP Pass', icon: CreditCard, darkColor: 'text-amber-400', lightColor: 'text-[#B45309]' },
              { id: 'question', label: 'Report Question / PYQ', icon: AlertTriangle, darkColor: 'text-rose-400', lightColor: 'text-[#BA1A1A]' },
              { id: 'bug', label: 'Report Bug / Glitch', icon: MessageSquare, darkColor: 'text-sky-400', lightColor: 'text-[#0051AF]' },
              { id: 'feature', label: 'Suggest New Feature', icon: Lightbulb, darkColor: 'text-emerald-400', lightColor: 'text-[#006A63]' },
            ].map(topic => {
              const Icon = topic.icon;
              const isSelected = selectedTopic === topic.id;
              return (
                <button
                  key={topic.id}
                  type="button"
                  onClick={() => {
                    soundManager.playTap();
                    setSelectedTopic(topic.id);
                  }}
                  className={`p-2 rounded-xl border flex items-center gap-2 text-left font-medium transition-all cursor-pointer ${
                    isSelected
                      ? isDark
                        ? 'bg-[#0B2239] border-[#38BDF8] text-[#F8FAFC] shadow-sm'
                        : 'bg-[#EFF6FF] border-[#0051AF] text-[#002E69] shadow-sm'
                      : isDark
                        ? 'bg-[#171B24] hover:bg-[#1E2430] border-[#262C3A] text-[#94A3B8] hover:text-[#CBD5E1]'
                        : 'bg-[#F8FAFC] hover:bg-[#F1F5F9] border-[#E2E8F0] text-[#475569] hover:text-[#0F172A]'
                  }`}
                >
                  <Icon className={`w-3.5 h-3.5 ${isDark ? topic.darkColor : topic.lightColor} shrink-0`} />
                  <span className="text-[11px] leading-tight font-semibold">{topic.label}</span>
                </button>
              );
            })}
          </div>
        </div>

        {/* Custom Message Field */}
        <div className="space-y-1.5">
          <label className={`text-[11px] font-bold ${isDark ? 'text-[#CBD5E1]' : 'text-[#334155]'}`}>
            Details / Explanation (Optional):
          </label>
          <textarea
            rows={3}
            value={customMessage}
            onChange={e => setCustomMessage(e.target.value)}
            placeholder="Describe what happened or how we can help..."
            className={`w-full border rounded-xl p-2.5 text-xs focus:outline-none resize-none transition-colors ${
              isDark
                ? 'bg-[#171B24] border-[#262C3A] text-[#F8FAFC] placeholder-[#64748B] focus:border-[#38BDF8] shadow-inner'
                : 'bg-[#F8FAFC] border-[#CBD5E1] text-[#0F172A] placeholder-[#94A3B8] focus:border-[#0051AF]'
            }`}
          />
        </div>

        {/* 1-Click Send Email Action */}
        <div className="space-y-2">
          <button
            type="button"
            onClick={handleSendEmail}
            className={`w-full active:scale-[0.99] text-white font-extrabold p-3 rounded-2xl text-xs flex items-center justify-center gap-2 transition-all cursor-pointer ${
              isDark
                ? 'bg-[#0284C7] hover:bg-[#0EA5E9] shadow-lg shadow-black/40'
                : 'bg-[#0051AF] hover:bg-[#003F8A] shadow-md shadow-[#0051AF]/20'
            }`}
          >
            <Send className="w-4 h-4" />
            <span>Open Email Client ({SUPPORT_EMAIL})</span>
          </button>

          {sentToast && (
            <div className={`text-center text-[11px] font-bold animate-fadeIn ${isDark ? 'text-[#2DD4BF]' : 'text-[#006A63]'}`}>
              Opening your default email app with pre-filled details...
            </div>
          )}
        </div>

        {/* Frequently Asked Questions */}
        <div className={`space-y-2 pt-2 border-t ${isDark ? 'border-[#1F2430]' : 'border-[#E2E8F0]'}`}>
          <div className={`text-[11px] font-bold uppercase tracking-wider ${isDark ? 'text-[#94A3B8]' : 'text-[#64748B]'}`}>
            Common Aspirant Queries
          </div>

          <div className="space-y-1.5 text-xs">
            {[
              {
                title: '💳 Amount deducted but VIP Pass not showing?',
                body: (
                  <>
                    Razorpay payments activate automatically within 30 seconds. If it takes longer, tap &quot;Sign In with Google&quot; to sync your subscription or email your Payment ID to <b>support@vocabclash.in</b> for instant activation.
                  </>
                ),
              },
              {
                title: '❓ Found an error in question or answer key?',
                body: (
                  <>
                    Click the <b>&quot;Report Question&quot;</b> button on any PYQ drill card to send us the exact question ID. Our English exam subject experts review and fix discrepancies within 24 hours.
                  </>
                ),
              },
              {
                title: '🔄 How to save my streak across different devices?',
                body: (
                  <>
                    Simply sign in with Google in your Aspirant Profile. Your LP, Rank, 24,000+ mastery statistics, and Mistake Vault will sync automatically.
                  </>
                ),
              },
            ].map((item) => (
              <details
                key={item.title}
                className={`border rounded-xl p-2.5 group ${
                  isDark
                    ? 'bg-[#171B24] border-[#262C3A]'
                    : 'bg-[#F8FAFC] border-[#E2E8F0]'
                }`}
              >
                <summary
                  className={`font-bold cursor-pointer list-none flex items-center justify-between text-[11px] ${
                    isDark ? 'text-[#F8FAFC]' : 'text-[#0F172A]'
                  }`}
                >
                  <span>{item.title}</span>
                  <ChevronRight
                    className={`w-3.5 h-3.5 group-open:rotate-90 transition-transform shrink-0 ${
                      isDark ? 'text-[#94A3B8]' : 'text-[#64748B]'
                    }`}
                  />
                </summary>
                <p className={`mt-1.5 text-[11px] leading-relaxed ${isDark ? 'text-[#94A3B8]' : 'text-[#475569]'}`}>
                  {item.body}
                </p>
              </details>
            ))}
          </div>
        </div>

        {/* Footer Guarantee */}
        <div className={`flex items-center justify-center gap-1.5 text-[10px] pt-1 ${isDark ? 'text-[#94A3B8]' : 'text-[#64748B]'}`}>
          <ShieldCheck className={`w-3.5 h-3.5 ${isDark ? 'text-[#2DD4BF]' : 'text-[#006A63]'}`} />
          <span>Official Support Team • VocabClash India</span>
        </div>
      </div>
    </div>
  );
};
