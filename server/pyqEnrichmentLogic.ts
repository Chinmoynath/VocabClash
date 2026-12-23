import { GoogleGenAI } from '@google/genai';

export interface EnrichmentQuestionInput {
  tempId?: string;
  id?: string;
  category: string;
  wordOrPhrase: string;
  question?: string;
  instruction?: string;
  options: string[];
  correctIndex: number | null;
  exam?: string;
  year?: number;
  examHistory?: string[];
  meaning?: string;
  englishMeaning?: string;
  hindiMeaning?: string;
  mnemonic?: string;
  mnemonicHook?: string;
  exampleSentence?: string;
  rootWordInfo?: string;
  rootEtymology?: string;
}

export interface EnrichedOptionDetail {
  option: string;
  englishMeaning: string;
  hindiMeaning: string;
  explanation: string;
  shortExplanation?: string;
  mnemonicHook?: string;
  isCorrect: boolean;
}

export interface EnrichedQuestionOutput {
  tempId: string;
  meaning: string;
  hindiMeaning: string;
  correctAnswerMeaning?: string;
  correctAnswerHindi?: string;
  mnemonic: string;
  exampleSentence: string;
  rootWordInfo: string;
  explanation: string;
  enrichmentWarning?: string;
  optionDetails: EnrichedOptionDetail[];
  enrichment?: {
    status: 'complete' | 'partial' | 'failed';
    version: string;
    enrichedAt?: number;
    provider?: string;
    warnings?: string;
  };
}

/**
 * Robust JSON extraction helper that handles markdown code blocks,
 * trailing text/brackets after JSON, and individual object fallback.
 */
function extractJsonArray(raw: string): any[] | null {
  if (!raw || typeof raw !== 'string') return null;
  const trimmed = raw.trim();

  // 1. Direct JSON parse
  try {
    const direct = JSON.parse(trimmed);
    if (Array.isArray(direct)) return direct;
    if (direct && typeof direct === 'object') {
      for (const val of Object.values(direct)) {
        if (Array.isArray(val)) return val as any[];
      }
    }
  } catch {}

  // 2. Strip code fences
  const cleaned = trimmed.replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/i, '').trim();
  try {
    const cleanedParsed = JSON.parse(cleaned);
    if (Array.isArray(cleanedParsed)) return cleanedParsed;
    if (cleanedParsed && typeof cleanedParsed === 'object') {
      for (const val of Object.values(cleanedParsed)) {
        if (Array.isArray(val)) return val as any[];
      }
    }
  } catch {}

  // 3. Balanced bracket extraction: find the FIRST '[' and scan until bracket depth reaches 0
  const firstBracket = cleaned.indexOf('[');
  if (firstBracket !== -1) {
    let depth = 0;
    let inString = false;
    let escape = false;

    for (let i = firstBracket; i < cleaned.length; i++) {
      const ch = cleaned[i];
      if (escape) {
        escape = false;
        continue;
      }
      if (ch === '\\') {
        escape = true;
        continue;
      }
      if (ch === '"') {
        inString = !inString;
        continue;
      }
      if (!inString) {
        if (ch === '[') depth++;
        else if (ch === ']') {
          depth--;
          if (depth === 0) {
            const candidate = cleaned.slice(firstBracket, i + 1);
            try {
              const parsed = JSON.parse(candidate);
              if (Array.isArray(parsed)) return parsed;
            } catch {
              try {
                const sanitized = candidate.replace(/,\s*([\]}])/g, '$1');
                const parsed = JSON.parse(sanitized);
                if (Array.isArray(parsed)) return parsed;
              } catch {}
            }
            break;
          }
        }
      }
    }
  }

  // 4. Substring between first '[' and last ']'
  const lastBracket = cleaned.lastIndexOf(']');
  if (firstBracket !== -1 && lastBracket > firstBracket) {
    const arraySubstring = cleaned.substring(firstBracket, lastBracket + 1);
    try {
      const parsedSlice = JSON.parse(arraySubstring);
      if (Array.isArray(parsedSlice)) return parsedSlice;
    } catch {}

    try {
      const sanitized = arraySubstring.replace(/,\s*([\]}])/g, '$1');
      const sanitizedParsed = JSON.parse(sanitized);
      if (Array.isArray(sanitizedParsed)) return sanitizedParsed;
    } catch {}
  }

  // 5. Individual object extraction fallback: extract each top-level {...}
  const extractedObjects: any[] = [];
  let braceDepth = 0;
  let inStr = false;
  let esc = false;
  let objStart = -1;

  for (let i = 0; i < cleaned.length; i++) {
    const ch = cleaned[i];
    if (esc) {
      esc = false;
      continue;
    }
    if (ch === '\\') {
      esc = true;
      continue;
    }
    if (ch === '"') {
      inStr = !inStr;
      continue;
    }
    if (!inStr) {
      if (ch === '{') {
        if (braceDepth === 0) objStart = i;
        braceDepth++;
      } else if (ch === '}') {
        braceDepth--;
        if (braceDepth === 0 && objStart !== -1) {
          const objCandidate = cleaned.slice(objStart, i + 1);
          try {
            const parsedObj = JSON.parse(objCandidate);
            if (parsedObj && typeof parsedObj === 'object') {
              extractedObjects.push(parsedObj);
            }
          } catch {
            try {
              const sanitizedObj = objCandidate.replace(/,\s*([\]}])/g, '$1');
              const parsedObj = JSON.parse(sanitizedObj);
              if (parsedObj && typeof parsedObj === 'object') {
                extractedObjects.push(parsedObj);
              }
            } catch {}
          }
          objStart = -1;
        }
      }
    }
  }

  if (extractedObjects.length > 0) {
    return extractedObjects;
  }

  return null;
}

// Supported text models prioritized for high-throughput JSON enrichment and Free Tier quota headroom.
// gemini-3.5-flash-lite defaults to minimal thinking (~4-5s per 3-question batch) unlike gemini-helium (high thinking, 20 RPD free tier).
export const GEMINI_TEXT_MODEL_CANDIDATES = [
  'gemini-3.5-flash-lite',
  'gemini-helium',
  'gemini-4-hydrogen',
] as const;

// Per-model in-memory cooldown state so one model hitting its daily/RPM quota (429)
// immediately falls back to other healthy candidate models instead of stalling all enrichment.
const modelQuotaCooldownUntil = new Map<string, number>();

export function setGeminiQuotaCooldown(durationMs: number = 60000, modelName?: string): void {
  const until = Date.now() + durationMs;
  if (modelName) {
    modelQuotaCooldownUntil.set(modelName, Math.max(modelQuotaCooldownUntil.get(modelName) || 0, until));
    return;
  }
  for (const candidate of GEMINI_TEXT_MODEL_CANDIDATES) {
    modelQuotaCooldownUntil.set(candidate, Math.max(modelQuotaCooldownUntil.get(candidate) || 0, until));
  }
}

export function isGeminiModelInQuotaCooldown(modelName: string): boolean {
  return Date.now() < (modelQuotaCooldownUntil.get(modelName) || 0);
}

export function isGeminiInQuotaCooldown(): boolean {
  const now = Date.now();
  return GEMINI_TEXT_MODEL_CANDIDATES.every(m => now < (modelQuotaCooldownUntil.get(m) || 0));
}

function getShortestRemainingCooldownSec(): number {
  const now = Date.now();
  let shortest = Infinity;
  for (const m of GEMINI_TEXT_MODEL_CANDIDATES) {
    const remaining = (modelQuotaCooldownUntil.get(m) || 0) - now;
    if (remaining > 0 && remaining < shortest) shortest = remaining;
  }
  return Number.isFinite(shortest) ? Math.ceil(shortest / 1000) : 60;
}

export function parseGeminiRetryDelayMs(err: any): number {
  try {
    const details = err?.error?.details || err?.details;
    if (Array.isArray(details)) {
      for (const d of details) {
        if (d?.['@type']?.includes('RetryInfo') && d?.retryDelay) {
          const sec = parseFloat(String(d.retryDelay).replace(/[^\d.]/g, ''));
          if (!isNaN(sec) && sec > 0) return Math.min(Math.ceil(sec * 1000) + 1000, 24 * 60 * 60 * 1000);
        }
      }
    }
    const msg = typeof err?.message === 'string' ? err.message : JSON.stringify(err);
    // Support compound durations like "23h1m38s" or "1m30s"
    const compoundMatch = msg.match(/retry(?:Delay| in)?[:\s]+(?:(\d+)h)?(?:(\d+)m)?(?:(\d+(?:\.\d+)?)s)?/i);
    if (compoundMatch && (compoundMatch[1] || compoundMatch[2] || compoundMatch[3])) {
      const hours = Number(compoundMatch[1] || 0);
      const mins = Number(compoundMatch[2] || 0);
      const secs = Number(compoundMatch[3] || 0);
      const totalMs = (hours * 3600 + mins * 60 + secs) * 1000;
      if (totalMs > 0) return Math.min(Math.ceil(totalMs) + 1000, 24 * 60 * 60 * 1000);
    }
    if (/per day|daily/i.test(msg)) {
      return 60 * 60 * 1000; // 1h per-model cooldown if daily limit text omits exact duration
    }
  } catch {}
  return 60000; // 60s default cooldown on 429 RPM limit
}

function getFastGenerationConfig(modelName: string): { thinking_level: 'minimal' } | undefined {
  // Per @google/genai docs: thinking_level "minimal" is supported on gemini-helium (default is "high").
  // gemini-3.5-flash-lite already defaults to "minimal"; gemini-4-hydrogen rejects "minimal" (400).
  if (modelName === 'gemini-helium') {
    return { thinking_level: 'minimal' };
  }
  return undefined;
}

export function isGeminiQuotaError(err: any): boolean {
  const status = err?.status || err?.cause?.status;
  const msg = `${err?.message || ''} ${err?.cause?.message || ''}`.toLowerCase();
  return (
    status === 429 ||
    msg.includes('429') ||
    msg.includes('resource_exhausted') ||
    msg.includes('quota exceeded') ||
    msg.includes('quota')
  );
}

export function isGeminiTransientError(err: any): boolean {
  const status = Number(err?.status || err?.cause?.status || 0);
  if ([408, 500, 502, 503, 504].includes(status)) {
    return true;
  }

  const code = String(err?.code || err?.cause?.code || '').toUpperCase();
  if (
    code === 'ECONNRESET' ||
    code === 'ETIMEDOUT' ||
    code === 'ECONNREFUSED' ||
    code === 'EAI_AGAIN' ||
    code === 'ENOTFOUND' ||
    code === 'EPIPE' ||
    code.startsWith('UND_ERR_')
  ) {
    return true;
  }

  const msg = `${err?.message || ''} ${err?.cause?.message || ''}`.toLowerCase();
  return (
    msg.includes('fetch failed') ||
    msg.includes('network') ||
    msg.includes('socket') ||
    msg.includes('timeout') ||
    msg.includes('timed out') ||
    msg.includes('aborted') ||
    msg.includes('unavailable') ||
    msg.includes('high demand') ||
    msg.includes('econnreset') ||
    msg.includes('etimedout') ||
    msg.includes('eai_again') ||
    msg.includes('und_err') ||
    msg.includes('502') ||
    msg.includes('503') ||
    msg.includes('504')
  );
}

export function extractInteractionText(response: any): string {
  if (!response) return '';
  if (typeof response.output_text === 'string') {
    return response.output_text;
  }
  if (typeof response.text === 'string') {
    return response.text;
  }
  if (Array.isArray(response.outputs)) {
    const parts = response.outputs
      .filter((o: any) => o && typeof o.text === 'string')
      .map((o: any) => o.text);
    if (parts.length > 0) return parts.join('');
  }
  return '';
}

export async function runGeminiJsonInteraction(
  ai: GoogleGenAI,
  prompt: string,
  options?: {
    schema?: Record<string, any>;
    logPrefix?: string;
    modelCandidates?: readonly string[];
    maxAttemptsPerModel?: number;
  }
): Promise<{ text: string; model: string }> {
  const candidates = options?.modelCandidates || GEMINI_TEXT_MODEL_CANDIDATES;
  const maxAttempts = options?.maxAttemptsPerModel ?? 3;
  const prefix = options?.logPrefix || '[GEMINI]';
  let lastErr: any = null;

  for (const modelName of candidates) {
    if (isGeminiModelInQuotaCooldown(modelName)) {
      continue;
    }

    const generationConfig = getFastGenerationConfig(modelName);
    for (let attempt = 1; attempt <= maxAttempts; attempt++) {
      try {
        const response = await ai.interactions.create({
          model: modelName,
          input: prompt,
          store: false,
          ...(generationConfig ? { generation_config: generationConfig } : {}),
          response_format: options?.schema
            ? { type: 'text', mime_type: 'application/json', schema: options.schema }
            : { type: 'text', mime_type: 'application/json' },
        });

        const text = extractInteractionText(response).trim();
        if (text) {
          return { text, model: modelName };
        }
        lastErr = new Error(`Empty response from ${modelName}`);
      } catch (err: any) {
        lastErr = err;

        if (isGeminiQuotaError(err)) {
          const cooldownMs = Math.max(30000, parseGeminiRetryDelayMs(err));
          setGeminiQuotaCooldown(cooldownMs, modelName);
          console.warn(`${prefix} Model ${modelName} reached rate/quota limit (429). Cooling down ${modelName} for ${Math.round(cooldownMs / 1000)}s and trying next model.`);
          break;
        }

        if (attempt < maxAttempts && isGeminiTransientError(err)) {
          const delay = 600 * attempt + Math.floor(Math.random() * 400);
          await new Promise(resolve => setTimeout(resolve, delay));
          continue;
        }

        console.warn(`${prefix} Model ${modelName} unavailable (${err?.status || err?.cause?.code || err?.message || 'unknown error'}), trying next candidate...`);
        break;
      }
    }
  }

  if (isGeminiInQuotaCooldown()) {
    const quotaErr: any = new Error('Gemini rate limit exceeded');
    quotaErr.status = 429;
    throw quotaErr;
  }

  throw lastErr || new Error('Gemini AI unavailable');
}

export async function processPyqEnrichmentBatch(
  batch: EnrichmentQuestionInput[],
  ai: GoogleGenAI | null
): Promise<EnrichedQuestionOutput[]> {
  const safeBatch = batch.slice(0, 10);

  // If ALL AI models are in quota cooldown, immediately return authentic high-yield synthesis fallback
  if (isGeminiInQuotaCooldown()) {
    const remainingSec = getShortestRemainingCooldownSec();
    console.log(`[GEMINI ENRICHMENT] All AI models currently in quota cooldown (${remainingSec}s remaining). Using partial offline dictionary fallback.`);
    return safeBatch.map(createFallbackOutput);
  }

  if (ai) {
    const prompt = `You are a distinguished English Faculty and Senior Vocabulary Master for Indian Govt Examinations (SSC CGL, CHSL, CPO, MTS, CDS, NDA, Banking PO).
Provide high-retention, dictionary-accurate educational enrichment for the following batch of ${safeBatch.length} competitive exam questions.

INPUT QUESTIONS:
${JSON.stringify(
  safeBatch.map(q => ({
    tempId: q.tempId || q.id || 'q_temp',
    category: q.category,
    wordOrPhrase: q.wordOrPhrase,
    question: q.question || q.wordOrPhrase,
    instruction: q.instruction || '',
    options: q.options,
    correctIndex: typeof q.correctIndex === 'number' ? q.correctIndex : 0,
    exam: q.exam || 'SSC CGL',
    year: q.year || 2024,
    existingMeaning: q.meaning || q.englishMeaning || '',
    existingHindiMeaning: q.hindiMeaning || '',
    existingMnemonic: q.mnemonic || q.mnemonicHook || '',
    existingExample: q.exampleSentence || '',
    existingRoot: q.rootWordInfo || q.rootEtymology || ''
  })),
  null,
  2
)}

STRICT EDUCATIONAL MANDATE (ZERO MIXED DEFINITIONS, ZERO PLACEHOLDERS):
1. TARGET WORD vs CORRECT ANSWER SEPARATION (CRITICAL — ESPECIALLY FOR ANTONYMS):
   - "meaning": ONLY the accurate, concise English dictionary definition of the TARGET WORD/PHRASE (wordOrPhrase). NEVER append "| <answer>" and NEVER describe the antonym/correct option here!
   - "hindiMeaning": ONLY natural Hindi meaning(s) of the TARGET WORD/PHRASE. NEVER combine target and answer with "/" or "|" (e.g. NEVER write "bulging: ... / contracting: ...").
   - "correctAnswerMeaning": ONLY the accurate, concise English dictionary definition of the CORRECT OPTION (options[correctIndex]). For ANTONYMS, this MUST be the opposite meaning of "meaning".
   - "correctAnswerHindi": ONLY natural Hindi meaning(s) of the CORRECT OPTION. For ANTONYMS, this MUST be the opposite Hindi meaning of "hindiMeaning".
2. Root & Etymology ("rootWordInfo"):
   - Genuine Latin, Greek, French, or Sanskrit root of the TARGET WORD/PHRASE only. Leave empty string "" if there is no authentic etymology — NEVER write generic filler.
3. Mnemonic Hook ("mnemonic"):
   - High-retention Hinglish/visual memory hook specifically for the TARGET WORD/PHRASE (never for its antonym).
4. Example Sentence ("exampleSentence"):
   - Natural competitive-exam usage sentence actually using the TARGET WORD/PHRASE.
5. Exam Rationale ("explanation"):
   - 1 to 2 clear sentences explaining why options[correctIndex] is the correct answer for wordOrPhrase.
6. ALL 4 Options Breakdown ("optionDetails"):
   - EXACTLY 4 items matching input options IN EXACT ORDER.
   - Every single option MUST have its OWN independent dictionary meaning:
     * "option": Exact string of option.
     * "englishMeaning": Real dictionary definition of THAT specific option (NEVER copy target meaning onto an antonym option, and NEVER write placeholder text like "Definition of X" or "Concept denoting X").
     * "hindiMeaning": Real Hindi meaning of THAT specific option.
     * "explanation": Brief note explaining why it is right or why it is a distractor.
     * "mnemonicHook": Optional brief hook for that option.
     * "isCorrect": true if index === correctIndex, else false.

Respond strictly with a JSON array.`;

    const isPlaceholder = (val?: string): boolean => {
      if (!val || !val.trim()) return true;
      const lower = val.trim().toLowerCase();
      return (
        /^definition of\b/.test(lower) ||
        /^meaning of\b/.test(lower) ||
        /^exam concept:/.test(lower) ||
        /^concept denoting\b/.test(lower) ||
        /^expresses the distinct concept of\b/.test(lower) ||
        lower.includes('serving as an exam distractor') ||
        /^अर्थ:\s*["']/.test(val.trim()) ||
        val.includes('का शाब्दिक अर्थ') ||
        val.includes('का स्वतंत्र अर्थ') ||
        val.includes('का भावार्थ') ||
        val.includes('विलोमार्थी शब्द ->') ||
        val.includes('समानार्थी शब्द ->')
      );
    };

    let lastFailureReason = '';
    for (const modelName of GEMINI_TEXT_MODEL_CANDIDATES) {
      if (isGeminiModelInQuotaCooldown(modelName)) continue;
      let succeeded = false;
      const generationConfig = getFastGenerationConfig(modelName);
      for (let attempt = 1; attempt <= 3; attempt++) {
        if (isGeminiModelInQuotaCooldown(modelName)) break;
        try {
          const response = await ai.interactions.create({
            model: modelName,
            input: prompt,
            store: false,
            ...(generationConfig ? { generation_config: generationConfig } : {}),
            response_format: {
              type: 'text',
              mime_type: 'application/json',
            },
          });

          const responseText = extractInteractionText(response);
          if (responseText) {
            const parsedData = extractJsonArray(responseText);

            if (Array.isArray(parsedData) && parsedData.length > 0) {
              succeeded = true;
              return safeBatch.map((q, qIndex) => {
                const qId = q.tempId || q.id || 'q_temp';
                const match = parsedData.find((p: any) => p && (p.tempId === qId || p.id === qId))
                  || parsedData.find((p: any) => p && p.wordOrPhrase && q.wordOrPhrase && String(p.wordOrPhrase).toLowerCase().trim() === String(q.wordOrPhrase).toLowerCase().trim())
                  || (parsedData[qIndex] && typeof parsedData[qIndex] === 'object' ? parsedData[qIndex] : null);
                const correctIdx = typeof q.correctIndex === 'number' ? q.correctIndex : 0;
                const options = Array.isArray(q.options) ? q.options : ['A', 'B', 'C', 'D'];
                const isAntonym = q.category === 'antonyms';

                if (match && (match.meaning || match.englishMeaning || match.hindiMeaning)) {
                  const rawMeaning = (match.meaning || match.englishMeaning || '').trim();
                  const rawHindi = (match.hindiMeaning || '').trim();
                  const resolvedMeaning = isPlaceholder(rawMeaning) ? '' : rawMeaning;
                  const resolvedHindi = isPlaceholder(rawHindi) ? '' : rawHindi;
                  const rawCorrectMeaning = (match.correctAnswerMeaning || '').trim();
                  const rawCorrectHindi = (match.correctAnswerHindi || '').trim();
                  let resolvedCorrectMeaning = isPlaceholder(rawCorrectMeaning) ? '' : rawCorrectMeaning;
                  let resolvedCorrectHindi = isPlaceholder(rawCorrectHindi) ? '' : rawCorrectHindi;

                  // Guard: on antonyms, correctAnswerMeaning must never equal target meaning
                  if (isAntonym && resolvedCorrectMeaning && resolvedMeaning && resolvedCorrectMeaning.toLowerCase() === resolvedMeaning.toLowerCase()) {
                    resolvedCorrectMeaning = '';
                  }
                  if (isAntonym && resolvedCorrectHindi && resolvedHindi && resolvedCorrectHindi.toLowerCase() === resolvedHindi.toLowerCase()) {
                    resolvedCorrectHindi = '';
                  }

                  // Match optionDetails by option text first, then index; NEVER fabricate placeholders or copy antonym target meaning
                  const incomingOpts = Array.isArray(match.optionDetails) ? match.optionDetails : [];
                  const optDetails: EnrichedOptionDetail[] = options.map((opt, idx) => {
                    const normOpt = String(opt || '').trim().toLowerCase();
                    const od =
                      incomingOpts.find((item: any) => item && String(item.option || '').trim().toLowerCase() === normOpt) ||
                      incomingOpts[idx] ||
                      {};
                    const isCorrect = idx === correctIdx;

                    let eng = typeof od.englishMeaning === 'string' ? od.englishMeaning.trim() : '';
                    let hin = typeof od.hindiMeaning === 'string' ? od.hindiMeaning.trim() : '';
                    if (isPlaceholder(eng)) eng = '';
                    if (isPlaceholder(hin)) hin = '';

                    if (isAntonym && isCorrect) {
                      if (eng && resolvedMeaning && eng.toLowerCase() === resolvedMeaning.toLowerCase()) eng = '';
                      if (hin && resolvedHindi && hin.toLowerCase() === resolvedHindi.toLowerCase()) hin = '';
                    }

                    if (isCorrect) {
                      if (!eng && resolvedCorrectMeaning) eng = resolvedCorrectMeaning;
                      if (!hin && resolvedCorrectHindi) hin = resolvedCorrectHindi;
                      if (!resolvedCorrectMeaning && eng) resolvedCorrectMeaning = eng;
                      if (!resolvedCorrectHindi && hin) resolvedCorrectHindi = hin;
                    }

                    return {
                      option: opt,
                      englishMeaning: eng,
                      hindiMeaning: hin,
                      explanation: typeof od.explanation === 'string' && od.explanation.trim()
                        ? od.explanation.trim()
                        : (isCorrect ? 'Correct Answer' : ''),
                      shortExplanation: typeof od.explanation === 'string' && od.explanation.trim()
                        ? od.explanation.trim()
                        : (isCorrect ? 'Correct Answer' : undefined),
                      mnemonicHook: typeof od.mnemonicHook === 'string' && od.mnemonicHook.trim() ? od.mnemonicHook.trim() : undefined,
                      isCorrect,
                    };
                  });

                  const hasAllOptions = optDetails.every(od => Boolean(od.englishMeaning));

                  return {
                    tempId: qId,
                    meaning: resolvedMeaning,
                    hindiMeaning: resolvedHindi,
                    correctAnswerMeaning: resolvedCorrectMeaning || undefined,
                    correctAnswerHindi: resolvedCorrectHindi || undefined,
                    rootWordInfo: isPlaceholder(match.rootWordInfo || match.rootEtymology) ? '' : (match.rootWordInfo?.trim() || match.rootEtymology?.trim() || ''),
                    mnemonic: isPlaceholder(match.mnemonic || match.mnemonicHook) ? '' : (match.mnemonic?.trim() || match.mnemonicHook?.trim() || ''),
                    exampleSentence: isPlaceholder(match.exampleSentence) ? '' : (match.exampleSentence?.trim() || ''),
                    explanation: match.explanation?.trim() || '',
                    enrichmentWarning: match.enrichmentWarning?.trim() || undefined,
                    optionDetails: optDetails,
                    enrichment: {
                      status: (resolvedMeaning && resolvedHindi && hasAllOptions) ? 'complete' : 'partial',
                      version: 'learning-v2',
                      enrichedAt: Date.now(),
                      provider: 'gemini-ai',
                    },
                  };
                }

                // Fallback for this single item
                return createFallbackOutput(q);
              });
            }
          }
        } catch (err: any) {
          if (isGeminiQuotaError(err)) {
            const cooldownMs = Math.max(30000, parseGeminiRetryDelayMs(err));
            setGeminiQuotaCooldown(cooldownMs, modelName);
            console.warn(`[GEMINI ENRICHMENT] Model ${modelName} reached rate/quota limit (429). Cooling down ${modelName} for ${Math.round(cooldownMs / 1000)}s and trying next model.`);
            break;
          }

          lastFailureReason = err?.status ? `HTTP ${err.status}` : (err?.cause?.code || err?.message || 'unknown error');
          if (attempt < 3 && isGeminiTransientError(err)) {
            const delay = 600 * attempt + Math.floor(Math.random() * 400);
            await new Promise(resolve => setTimeout(resolve, delay));
            continue;
          }
          break;
        }
      }
      if (succeeded) break;
    }

    if (lastFailureReason && !isGeminiInQuotaCooldown()) {
      console.warn(`[GEMINI ENRICHMENT] Falling back to offline synthesis (${lastFailureReason}).`);
    }
  }

  // Fallback if AI unavailable or offline — NEVER emit fake placeholders or copy antonym meanings
  return safeBatch.map(createFallbackOutput);
}

function createFallbackOutput(q: EnrichmentQuestionInput): EnrichedQuestionOutput {
  const qId = q.tempId || q.id || 'q_temp';
  const correctIdx = typeof q.correctIndex === 'number' ? q.correctIndex : 0;
  const options = Array.isArray(q.options) ? q.options : ['A', 'B', 'C', 'D'];
  const correctOption = options[correctIdx] || '';
  const targetWord = (q.wordOrPhrase || q.question || '').trim();
  const lowerTarget = targetWord.toLowerCase();

  let meaning = (q.meaning || q.englishMeaning || '').trim();
  let hindiMeaning = (q.hindiMeaning || '').trim();
  let explanation = '';
  let mnemonic = (q.mnemonic || q.mnemonicHook || '').trim();
  let rootWordInfo = (q.rootWordInfo || q.rootEtymology || '').trim();
  let example = (q.exampleSentence || '').trim();

  // Only populate verified, authentic idiom entries; never fabricate placeholder text for unknown words
  if (q.category === 'idioms' || q.category === 'idiom') {
    if (lowerTarget.includes('hard up')) {
      meaning = `Having very little money; experiencing severe financial difficulty or shortage of funds.`;
      hindiMeaning = `अत्यधिक आर्थिक तंगी में होना / पैसे की भारी किल्लत होना`;
      mnemonic = `"Hard + Up" -> Jab paise khatam ho jayein aur guzara karna bohot "hard" ho jaye, to insaan "hard up" (tangi me) hota hai.`;
      example = `"After losing his job unexpectedly, he was hard up and had to curtail all unnecessary expenses."`;
      explanation = `The idiom "Be hard up" means having very little money or being in financial hardship, which matches "${correctOption}".`;
      rootWordInfo = `19th-century nautical idiom: describes a ship's helm turned all the way ('hard up') in storm distress.`;
    } else if (lowerTarget.includes('at the eleventh hour') || lowerTarget.includes('eleventh hour')) {
      meaning = `At the very last possible moment; almost too late.`;
      hindiMeaning = `अंतिम क्षण में / बिल्कुल आखिरी वक्त पर`;
      mnemonic = `12-hour clock me 11th hour matlab bas din khatam hone se theek pehle -> Last moment.`;
      example = `"The candidate submitted his examination application at the eleventh hour."`;
      explanation = `"At the eleventh hour" means at the last possible moment, matching "${correctOption}".`;
      rootWordInfo = `Biblical origin: from the parable of workers hired at the eleventh hour of a twelve-hour workday.`;
    } else if (lowerTarget.includes('under the weather')) {
      meaning = `Feeling slightly unwell, sick, or indisposed.`;
      hindiMeaning = `तबीयत खराब होना / अस्वस्थ महसूस करना`;
      mnemonic = `Kharab weather ke under aane se tabiyat kharab ho gayi -> Feeling sick.`;
      example = `"She stayed home from the coaching class as she was feeling under the weather."`;
      explanation = `"Under the weather" expresses feeling unwell, matching "${correctOption}".`;
      rootWordInfo = `Maritime origin: ill sailors went below deck to be sheltered 'under the weather'.`;
    } else if (lowerTarget.includes('bite the bullet')) {
      meaning = `To face a difficult or unpleasant situation with courage and fortitude.`;
      hindiMeaning = `हिम्मत से कठिन परिस्थिति का सामना करना / मजबूरी में कड़ा फैसला लेना`;
      mnemonic = `Dard sehte waqt bullet chabana -> Painful situation ko bravery se face karna.`;
      example = `"He decided to bite the bullet and confess his mistake to the board."`;
      explanation = `"Bite the bullet" means enduring hardship courageously, matching "${correctOption}".`;
      rootWordInfo = `Military surgery origin: soldiers bit on lead bullets during battlefield surgery without anesthesia.`;
    }
  }

  // Never copy target word meaning onto an antonym option, and never synthesize placeholder definitions
  const optionDetails: EnrichedOptionDetail[] = options.map((opt, idx) => {
    const isCorrect = idx === correctIdx;
    const cleanOpt = String(opt || '').trim();
    return {
      option: cleanOpt,
      englishMeaning: '',
      hindiMeaning: '',
      explanation: isCorrect ? 'Correct Answer' : '',
      shortExplanation: isCorrect ? 'Correct Option' : undefined,
      mnemonicHook: undefined,
      isCorrect,
    };
  });

  return {
    tempId: qId,
    meaning,
    hindiMeaning,
    rootWordInfo,
    mnemonic,
    exampleSentence: example,
    explanation,
    enrichmentWarning: 'AI enrichment unavailable; review and complete missing fields manually or retry AI enrichment.',
    optionDetails,
    enrichment: {
      status: 'partial',
      version: 'learning-v2',
      enrichedAt: Date.now(),
      provider: 'partial_fallback',
      warnings: 'Incomplete enrichment — AI unavailable or rate-limited.',
    },
  };
}

