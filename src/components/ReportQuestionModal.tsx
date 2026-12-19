import React, { useState, useEffect } from 'react';
import { soundManager } from '../utils/audio';
import {
  X,
  Flag,
  Check,
  Mail,
  Copy,
  CheckCircle2,
} from 'lucide-react';
import { Question } from '../types';
import { submitQuestionReport } from '../services/pyqQualityAuditService';
import { openMailto } from '../utils/externalLinks';
import { useTheme } from '../contexts/ThemeContext';

interface ReportQuestionModalProps {
  question: Question;
  onClose: () => void;
  userEmail?: string;
  userName?: string;
}

const REPORT_REASONS = [
  { id: 'wrong_answer', label: 'Wrong Correct Answer Key Marked' },
  { id: 'wrong_options', label: 'Wrong / Mismatched Options' },
  { id: 'target_in_option', label: 'Target Word/Phrase appears as Option' },
  { id: 'incorrect_meaning', label: 'Hindi / English Meaning is Incorrect' },
  { id: 'typo', label: 'Spelling Mistake / Typo in Question or Options' },
  { id: 'exam_tag', label: 'Incorrect Exam or Year Tag' },
  { id: 'duplicate', label: 'Duplicate Question' },
  { id: 'other', label: 'Other Discrepancy / Query' },
];

export const ReportQuestionModal: React.FC<ReportQuestionModalProps> = ({
  question,
  onClose,
  userEmail,
  userName,
}) => {
  const { isDark } = useTheme();
  const [selectedReason, setSelectedReason] = useState<string>('wrong_answer');
  const [notes, setNotes] = useState<string>('');
  const [copied, setCopied] = useState<boolean>(false);
  const [isSubmitting, setIsSubmitting] = useState<boolean>(false);
  const [submitted, setSubmitted] = useState<boolean>(false);

  const SUPPORT_EMAIL = 'support@vocabclash.in';

  const correctOptionText = question.options[question.correctIndex] || 'Unknown';

  const getReportBody = () => {
    const reasonLabel = REPORT_REASONS.find(r => r.id === selectedReason)?.label || selectedReason;

    return `
========================================
VOCABCLASH QUESTION DISCREPANCY REPORT
========================================
Question ID: ${question.id}
Word / Phrase: "${question.wordOrPhrase}"
Category: ${question.category?.toUpperCase()}
Exam History: ${question.examHistory?.join(', ') || 'SSC / Banking PYQ'}
Repeated Count: ${question.repeatCount}x

All Options:
${question.options.map((opt, i) => `  [${String.fromCharCode(65 + i)}] ${opt}${i === question.correctIndex ? '  <-- (Current Marked Key)' : ''}`).join('\n')}

Meaning: ${question.meaning || 'N/A'}
Hindi Meaning: ${question.hindiMeaning || 'N/A'}

REPORTED ISSUE:
Type: ${reasonLabel}
Aspirant Notes: ${notes.trim() || 'Please review this question and verify against standard official keys.'}

Reporter Details:
Aspirant: ${userName || 'Govt Aspirant'}
Email: ${userEmail || 'Not provided'}
Timestamp: ${new Date().toISOString()}
========================================
    `.trim();
  };

  useEffect(() => {
    if (submitted) {
      const timer = setTimeout(() => {
        onClose();
      }, 2200);
      return () => clearTimeout(timer);
    }
  }, [submitted, onClose]);

  const handleSubmitReport = async () => {
    soundManager.playTap();
    setIsSubmitting(true);
    let resolved = false;

    const safetyTimer = setTimeout(() => {
      if (!resolved) {
        resolved = true;
        setIsSubmitting(false);
        setSubmitted(true);
      }
    }, 1500);

    try {
      const reasonLabel = REPORT_REASONS.find(r => r.id === selectedReason)?.label || selectedReason;
      await submitQuestionReport({
        questionId: question.id,
        category: question.category,
        wordOrPhrase: question.wordOrPhrase,
        reason: reasonLabel,
        notes: notes.trim() || undefined,
        userEmail: userEmail || undefined,
        userName: userName || undefined,
        questionData: question,
      });
      if (!resolved) {
        resolved = true;
        clearTimeout(safetyTimer);
        setSubmitted(true);
      }
    } catch (e) {
      console.warn('Report submission fallback:', e);
      if (!resolved) {
        resolved = true;
        clearTimeout(safetyTimer);
        setSubmitted(true);
      }
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleSendEmail = () => {
    soundManager.playTap();
    const subject = `[Question Error Report] ID: ${question.id} - Word: "${question.wordOrPhrase}"`;
    const body = getReportBody();
    openMailto(SUPPORT_EMAIL, subject, body);
  };

  const handleCopy = () => {
    soundManager.playTap();
    navigator.clipboard?.writeText(getReportBody());
    setCopied(true);
    setTimeout(() => setCopied(false), 2500);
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
            : 'bg-white border border-[#E5E0D8] text-[#111318] shadow-[0_14px_34px_rgba(15,23,42,0.12)]'
        }`}
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2.5">
            <div
              className={`w-8 h-8 rounded-2xl border flex items-center justify-center ${
                isDark
                  ? 'bg-[#2A1215] border-[#7F1D1D] text-rose-400'
                  : 'bg-[#FEF2F2] border-[#FCA5A5] text-[#B91C1C]'
              }`}
            >
              <Flag className="w-4 h-4" />
            </div>
            <div>
              <h3 className={`font-extrabold text-sm flex items-center gap-1.5 ${isDark ? 'text-[#F8FAFC]' : 'text-[#111318]'}`}>
                Report Question
              </h3>
              <p className={`text-[11px] ${isDark ? 'text-[#94A3B8]' : 'text-[#6B7280]'}`}>
                Help maintain 100% accurate PYQ answer keys
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => {
              soundManager.playTap();
              onClose();
            }}
            aria-label="Close report modal"
            className={`w-8 h-8 rounded-full flex items-center justify-center border transition-colors cursor-pointer ${
              isDark
                ? 'bg-[#171B24] hover:bg-[#1E2430] text-[#94A3B8] hover:text-[#F8FAFC] border-[#262C3A]'
                : 'bg-[#FAF8F5] hover:bg-[#F3EFE9] text-[#374151] hover:text-[#111318] border-[#E5E0D8]'
            }`}
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Question Snapshot Card */}
        <div
          className={`border rounded-2xl p-3 space-y-2 ${
            isDark
              ? 'bg-[#171B24] border-[#262C3A]'
              : 'bg-[#FAF8F5] border-[#E5E0D8]'
          }`}
        >
          <div className="flex items-center justify-between text-[11px]">
            <span
              className={`font-bold uppercase font-mono tracking-wider ${
                isDark ? 'text-amber-400' : 'text-[#B45309]'
              }`}
            >
              {question.category}
            </span>
            <span className={`text-[10px] ${isDark ? 'text-[#94A3B8]' : 'text-[#6B7280]'}`}>
              ID: <span className={`font-mono ${isDark ? 'text-[#CBD5E1]' : 'text-[#374151]'}`}>{question.id}</span>
            </span>
          </div>

          <div className={`text-sm font-black ${isDark ? 'text-[#F8FAFC]' : 'text-[#111318]'}`}>
            &quot;{question.wordOrPhrase}&quot;
          </div>

          <div
            className={`p-2 rounded-xl border text-xs space-y-1 ${
              isDark
                ? 'bg-[#12151C] border-[#262C3A] text-[#CBD5E1]'
                : 'bg-white border-[#E5E0D8] text-[#374151]'
            }`}
          >
            <div className={`text-[11px] ${isDark ? 'text-[#94A3B8]' : 'text-[#6B7280]'}`}>
              Marked Answer:{' '}
              <b className={`font-bold ${isDark ? 'text-[#2DD4BF]' : 'text-[#0F766E]'}`}>
                {correctOptionText}
              </b>
            </div>
            {question.hindiMeaning && (
              <div className={`text-[11px] ${isDark ? 'text-[#94A3B8]' : 'text-[#6B7280]'}`}>
                Hindi Meaning:{' '}
                <span className={isDark ? 'text-[#E2E8F0]' : 'text-[#111318]'}>
                  {question.hindiMeaning}
                </span>
              </div>
            )}
          </div>
        </div>

        {/* Issue Selection */}
        <div className="space-y-1.5">
          <label className={`text-[11px] font-bold ${isDark ? 'text-[#CBD5E1]' : 'text-[#374151]'}`}>
            What is the issue with this question?
          </label>
          <div className="space-y-1">
            {REPORT_REASONS.map(reason => {
              const isSelected = selectedReason === reason.id;
              return (
                <label
                  key={reason.id}
                  onClick={() => soundManager.playTap()}
                  className={`flex items-center gap-2 p-2 rounded-xl border cursor-pointer transition-all ${
                    isSelected
                      ? isDark
                        ? 'bg-[#2A1215]/75 border-rose-500/80 text-rose-200 shadow-sm'
                        : 'bg-[#FEF2F2] border-[#B91C1C] text-[#7F1D1D] shadow-sm'
                      : isDark
                        ? 'bg-[#171B24] hover:bg-[#1E2430] border-[#262C3A] text-[#CBD5E1]'
                        : 'bg-[#FAF8F5] hover:bg-[#F3EFE9] border-[#E5E0D8] text-[#374151]'
                  }`}
                >
                  <input
                    type="radio"
                    name="report_reason"
                    checked={isSelected}
                    onChange={() => setSelectedReason(reason.id)}
                    className={`w-3.5 h-3.5 ${isDark ? 'accent-rose-500' : 'accent-[#B91C1C]'}`}
                  />
                  <span className="text-xs font-medium">{reason.label}</span>
                </label>
              );
            })}
          </div>
        </div>

        {/* Aspirant Note */}
        <div className="space-y-1.5">
          <label className={`text-[11px] font-bold ${isDark ? 'text-[#CBD5E1]' : 'text-[#374151]'}`}>
            Additional Notes / Correct Explanation:
          </label>
          <textarea
            rows={2}
            value={notes}
            onChange={e => setNotes(e.target.value)}
            placeholder="e.g. As per SSC CGL 2023 official answer key, option B should be correct because..."
            className={`w-full border rounded-xl p-2.5 text-xs focus:outline-none resize-none transition-colors ${
              isDark
                ? 'bg-[#171B24] border-[#262C3A] text-[#F8FAFC] placeholder-[#64748B] focus:border-rose-400 shadow-inner'
                : 'bg-[#FAF8F5] border-[#D1C7B8] text-[#111318] placeholder-[#94A3B8] focus:border-[#B91C1C]'
            }`}
          />
        </div>

        {/* Action Buttons */}
        <div className="space-y-2">
          {submitted ? (
            <div className="space-y-2">
              <div
                className={`p-3 border rounded-2xl text-center text-xs font-semibold flex items-center justify-center gap-2 ${
                  isDark
                    ? 'bg-emerald-950/80 border-emerald-700/60 text-emerald-200'
                    : 'bg-[#F0FDFA] border-[#99E2DB] text-[#004D47]'
                }`}
              >
                <CheckCircle2
                  className={`w-4 h-4 shrink-0 ${isDark ? 'text-[#2DD4BF]' : 'text-[#0F766E]'}`}
                />
                <span>Report logged successfully for Admin Review!</span>
              </div>
              <button
                type="button"
                onClick={onClose}
                className={`w-full font-bold p-2.5 rounded-xl text-xs border transition-colors cursor-pointer ${
                  isDark
                    ? 'bg-[#171B24] hover:bg-[#1E2430] text-[#E2E8F0] border-[#262C3A]'
                    : 'bg-[#FAF8F5] hover:bg-[#F3EFE9] text-[#111318] border-[#D1C7B8]'
                }`}
              >
                Close
              </button>
            </div>
          ) : (
            <>
              <button
                type="button"
                onClick={handleSubmitReport}
                disabled={isSubmitting}
                className={`w-full active:scale-[0.98] disabled:opacity-50 text-white font-extrabold p-3 rounded-2xl text-xs flex items-center justify-center gap-2 transition-all cursor-pointer ${
                  isDark
                    ? 'bg-rose-600 hover:bg-rose-500 shadow-lg shadow-black/40'
                    : 'bg-[#B91C1C] hover:bg-[#991B1B] shadow-md shadow-[#BA1A1A]/20'
                }`}
              >
                {isSubmitting ? (
                  <>
                    <div className="w-4 h-4 border-2 border-white/30 border-t-white rounded-full animate-spin" />
                    <span>Submitting Report...</span>
                  </>
                ) : (
                  <>
                    <Flag className="w-4 h-4" />
                    <span>Submit Discrepancy Report</span>
                  </>
                )}
              </button>

              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={handleSendEmail}
                  className={`flex-1 border font-medium p-2 rounded-xl text-[11px] flex items-center justify-center gap-1.5 transition-colors cursor-pointer ${
                    isDark
                      ? 'bg-[#171B24] hover:bg-[#1E2430] border-[#262C3A] text-[#CBD5E1]'
                      : 'bg-[#FAF8F5] hover:bg-[#F3EFE9] border-[#E5E0D8] text-[#374151]'
                  }`}
                >
                  <Mail className={`w-3.5 h-3.5 ${isDark ? 'text-[#94A3B8]' : 'text-[#6B7280]'}`} />
                  <span>Email Support</span>
                </button>
                <button
                  type="button"
                  onClick={handleCopy}
                  className={`flex-1 border font-medium p-2 rounded-xl text-[11px] flex items-center justify-center gap-1.5 transition-colors cursor-pointer ${
                    isDark
                      ? 'bg-[#171B24] hover:bg-[#1E2430] border-[#262C3A] text-[#CBD5E1]'
                      : 'bg-[#FAF8F5] hover:bg-[#F3EFE9] border-[#E5E0D8] text-[#374151]'
                  }`}
                >
                  {copied ? (
                    <>
                      <Check className={`w-3.5 h-3.5 ${isDark ? 'text-[#2DD4BF]' : 'text-[#0F766E]'}`} />
                      <span className={isDark ? 'text-[#2DD4BF]' : 'text-[#0F766E]'}>Copied!</span>
                    </>
                  ) : (
                    <>
                      <Copy className={`w-3.5 h-3.5 ${isDark ? 'text-[#94A3B8]' : 'text-[#6B7280]'}`} />
                      <span>Copy Info</span>
                    </>
                  )}
                </button>
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
};
