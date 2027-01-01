import React, { useMemo, useState } from 'react';
import {
  Check,
  Copy,
  ExternalLink,
  Link2,
  RefreshCw,
  Sparkles,
} from 'lucide-react';
import { ExamType, Question, QuestionCategory } from '../../types';
import { questionBankEngine } from '../../services/questionBankEngine';
import {
  SHAREABLE_CHALLENGE_COUNT,
  buildChallengeShareUrl,
  createFreshChallengeFromPool,
  isEligibleVerifiedChallengeQuestion,
} from '../../services/shareableChallengeService';
import { matchesExamFilterSelection } from '../../utils/examFamilyUtils';

interface AdminChallengeGeneratorProps {
  onPreviewChallenge?: (token: string) => void;
}

async function copyLinkWithFallback(text: string): Promise<boolean> {
  try {
    if (typeof navigator !== 'undefined' && navigator.clipboard && navigator.clipboard.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // Fall through to textarea fallback
  }

  try {
    const el = document.createElement('textarea');
    el.value = text;
    el.setAttribute('readonly', 'true');
    el.style.position = 'fixed';
    el.style.opacity = '0';
    document.body.appendChild(el);
    el.select();
    const ok = document.execCommand('copy');
    document.body.removeChild(el);
    return ok;
  } catch {
    return false;
  }
}

export const AdminChallengeGenerator: React.FC<AdminChallengeGeneratorProps> = ({
  onPreviewChallenge,
}) => {
  const [examFilter, setExamFilter] = useState<ExamType>('ALL');
  const [categoryFilter, setCategoryFilter] = useState<QuestionCategory | 'mixed'>('mixed');
  const [seedHint, setSeedHint] = useState<string>('');
  const [generated, setGenerated] = useState<{
    token: string;
    url: string;
    questions: Question[];
  } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  const eligiblePool = useMemo(() => {
    const allVerified = questionBankEngine
      .getPlayablePool(categoryFilter)
      .filter(isEligibleVerifiedChallengeQuestion);
    if (examFilter === 'ALL') return allVerified;
    return allVerified.filter((q) => matchesExamFilterSelection(q, examFilter));
  }, [examFilter, categoryFilter]);

  const handleGenerate = () => {
    setError(null);
    setCopied(false);

    if (eligiblePool.length < SHAREABLE_CHALLENGE_COUNT) {
      setGenerated(null);
      setError(
        `Only ${eligiblePool.length} eligible verified PYQ${eligiblePool.length === 1 ? '' : 's'} match this filter. Need at least ${SHAREABLE_CHALLENGE_COUNT}.`
      );
      return;
    }

    const trimmedSeed = seedHint.trim() || undefined;
    const created = createFreshChallengeFromPool(eligiblePool, trimmedSeed);
    if (!created) {
      setGenerated(null);
      setError('Could not generate a challenge link from the current verified pool.');
      return;
    }

    const url = buildChallengeShareUrl(created.token);
    setGenerated({
      token: created.token,
      url,
      questions: created.questions,
    });
  };

  const handleCopy = async () => {
    if (!generated) return;
    const ok = await copyLinkWithFallback(generated.url);
    if (ok) {
      setCopied(true);
      setTimeout(() => setCopied(false), 2500);
    } else {
      setError('Clipboard copy blocked. Select and copy the URL directly below.');
    }
  };

  return (
    <div className="space-y-4">
      <div className="bg-slate-900/90 border border-slate-800 rounded-2xl p-4 sm:p-5 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
          <div>
            <h2 className="text-base sm:text-lg font-bold text-white flex items-center gap-2">
              <Link2 className="w-4 h-4 text-amber-400 shrink-0" />
              <span>5-Question Challenge Link Generator</span>
            </h2>
            <p className="text-xs text-slate-400 mt-1">
              Create a public, deterministic link using {SHAREABLE_CHALLENGE_COUNT} verified PYQs from the existing question bank. Recipients can play without logging in or installing the app.
            </p>
          </div>
          <div className="px-3 py-1.5 rounded-xl bg-slate-950 border border-slate-800 text-xs font-mono text-emerald-400 shrink-0 self-start sm:self-center">
            {eligiblePool.length} verified PYQs
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
          <div className="space-y-1">
            <label className="block text-[11px] font-semibold text-slate-400">
              Exam Filter
            </label>
            <select
              value={examFilter}
              onChange={(e) => {
                setExamFilter(e.target.value as ExamType);
                setError(null);
              }}
              className="w-full bg-slate-950 border border-slate-700 rounded-xl px-3 py-2 text-xs font-semibold text-white focus:outline-none focus:border-amber-500"
            >
              <option value="ALL">All Verified Exams</option>
              <option value="SSC">SSC</option>
              <option value="DEFENCE">Defence</option>
              <option value="BANKING">Banking</option>
              <option value="RAILWAYS">Railways</option>
            </select>
          </div>

          <div className="space-y-1">
            <label className="block text-[11px] font-semibold text-slate-400">
              Category
            </label>
            <select
              value={categoryFilter}
              onChange={(e) => {
                setCategoryFilter(e.target.value as QuestionCategory | 'mixed');
                setError(null);
              }}
              className="w-full bg-slate-950 border border-slate-700 rounded-xl px-3 py-2 text-xs font-semibold text-white focus:outline-none focus:border-amber-500"
            >
              <option value="mixed">All Categories</option>
              <option value="synonyms">Synonyms</option>
              <option value="antonyms">Antonyms</option>
              <option value="ows">One Word Substitution</option>
              <option value="idioms">Idioms &amp; Phrases</option>
            </select>
          </div>

          <div className="space-y-1">
            <label className="block text-[11px] font-semibold text-slate-400">
              Optional Seed (Deterministic)
            </label>
            <input
              type="text"
              value={seedHint}
              onChange={(e) => setSeedHint(e.target.value)}
              placeholder="Leave blank for fresh set"
              maxLength={64}
              className="w-full bg-slate-950 border border-slate-700 rounded-xl px-3 py-2 text-xs text-white placeholder:text-slate-500 focus:outline-none focus:border-amber-500"
            />
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2.5 pt-1">
          <button
            type="button"
            id="admin-generate-5q-btn"
            onClick={handleGenerate}
            className="px-4 py-2.5 rounded-xl bg-amber-500 hover:bg-amber-400 text-slate-950 text-xs sm:text-sm font-bold flex items-center gap-2 transition cursor-pointer active:scale-95"
          >
            {generated ? <RefreshCw className="w-4 h-4" /> : <Sparkles className="w-4 h-4" />}
            <span>{generated ? 'Generate Another 5-Q Link' : 'Generate 5-Q Link'}</span>
          </button>
        </div>

        {error && (
          <div className="rounded-xl bg-rose-950/50 border border-rose-500/40 px-3.5 py-2.5 text-xs text-rose-200">
            {error}
          </div>
        )}
      </div>

      {generated && (
        <div className="bg-slate-900/90 border border-emerald-500/30 rounded-2xl p-4 sm:p-5 space-y-4">
          <div className="space-y-2">
            <label className="block text-[11px] font-bold uppercase tracking-wider text-emerald-400">
              Shareable Public Link
            </label>
            <div className="flex flex-col sm:flex-row gap-2">
              <input
                type="text"
                readOnly
                value={generated.url}
                onFocus={(e) => e.currentTarget.select()}
                className="flex-1 min-w-0 bg-slate-950 border border-slate-700 rounded-xl px-3 py-2.5 text-xs font-mono text-slate-200 focus:outline-none focus:border-emerald-500"
              />
              <button
                type="button"
                id="admin-copy-5q-link-btn"
                onClick={handleCopy}
                className={`px-4 py-2.5 rounded-xl text-xs font-bold flex items-center justify-center gap-1.5 transition cursor-pointer shrink-0 ${
                  copied
                    ? 'bg-emerald-500 text-slate-950'
                    : 'bg-sky-500 hover:bg-sky-400 text-slate-950'
                }`}
              >
                {copied ? <Check className="w-4 h-4" /> : <Copy className="w-4 h-4" />}
                <span>{copied ? 'Copied!' : 'Copy Link'}</span>
              </button>
              {onPreviewChallenge && (
                <button
                  type="button"
                  onClick={() => onPreviewChallenge(generated.token)}
                  className="px-4 py-2.5 rounded-xl bg-slate-800 hover:bg-slate-700 border border-slate-700 text-white text-xs font-bold flex items-center justify-center gap-1.5 transition cursor-pointer shrink-0"
                >
                  <ExternalLink className="w-4 h-4" />
                  <span>Preview</span>
                </button>
              )}
            </div>
          </div>

          <div className="space-y-2">
            <div className="text-[11px] font-bold uppercase tracking-wider text-slate-400">
              Included Questions ({generated.questions.length})
            </div>
            <div className="space-y-1.5">
              {generated.questions.map((q, idx) => (
                <div
                  key={q.id}
                  className="flex items-start justify-between gap-3 rounded-xl bg-slate-950 border border-slate-800 px-3 py-2.5"
                >
                  <div className="min-w-0">
                    <div className="text-xs font-bold text-white break-words">
                      {idx + 1}. {q.wordOrPhrase}
                    </div>
                    <div className="text-[11px] text-slate-400 mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5">
                      <span className="uppercase text-amber-400 font-semibold">{q.category}</span>
                      {q.exam && <span>{q.exam}</span>}
                      {q.year && <span>{q.year}</span>}
                    </div>
                  </div>
                  <span className="text-[10px] font-mono text-slate-500 shrink-0 hidden sm:inline">
                    {q.canonicalQuestionId || q.id}
                  </span>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
