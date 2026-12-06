import { GoogleGenAI, Type } from '@google/genai';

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

// Global in-memory cooldown state to prevent hammering Gemini API when 429 quota limits are hit
let geminiQuotaCooldownUntil = 0;

export function setGeminiQuotaCooldown(durationMs: number = 60000): void {
  geminiQuotaCooldownUntil = Math.max(geminiQuotaCooldownUntil, Date.now() + durationMs);
}

export function isGeminiInQuotaCooldown(): boolean {
  return Date.now() < geminiQuotaCooldownUntil;
}

function parseRetryDelayMs(err: any): number {
  try {
    const details = err?.error?.details || err?.details;
    if (Array.isArray(details)) {
      for (const d of details) {
        if (d?.['@type']?.includes('RetryInfo') && d?.retryDelay) {
          const sec = parseFloat(String(d.retryDelay).replace(/[^\d.]/g, ''));
          if (!isNaN(sec) && sec > 0) return Math.ceil(sec * 1000) + 1000;
        }
      }
    }
    const msg = typeof err?.message === 'string' ? err.message : JSON.stringify(err);
    const retryMatch = msg.match(/retry(?:Delay| in)?[:\s]+(\d+(?:\.\d+)?)\s*s/i);
    if (retryMatch && retryMatch[1]) {
      const sec = parseFloat(retryMatch[1]);
      if (!isNaN(sec) && sec > 0) return Math.ceil(sec * 1000) + 1000;
    }
  } catch {}
  return 60000; // 60s default cooldown on 429
}

export async function processPyqEnrichmentBatch(
  batch: EnrichmentQuestionInput[],
  ai: GoogleGenAI | null
): Promise<EnrichedQuestionOutput[]> {
  const safeBatch = batch.slice(0, 10);

  // If AI is in quota cooldown or unavailable, immediately return authentic high-yield synthesis fallback
  if (isGeminiInQuotaCooldown()) {
    const remainingSec = Math.ceil((geminiQuotaCooldownUntil - Date.now()) / 1000);
    console.log(`[GEMINI ENRICHMENT] AI currently in quota cooldown (${remainingSec}s remaining). Using high-yield offline educational synthesis.`);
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

    // Active candidate models prioritized for high-speed, reliable, high-yield AI vocabulary enrichment per @google/genai guidelines
    const modelCandidates = ['gemini-3.1-flash-lite', 'gemini-3.8-flash', 'gemini-flash-latest'];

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

    for (const modelName of modelCandidates) {
      if (isGeminiInQuotaCooldown()) break;
      let succeeded = false;
      for (let attempt = 1; attempt <= 2; attempt++) {
        if (isGeminiInQuotaCooldown()) break;
        try {
          const response = await ai.models.generateContent({
            model: modelName,
            contents: prompt,
            config: {
              responseMimeType: 'application/json',
            },
          });

          const responseText = response.text || '';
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
          const isQuota = err?.status === 429 ||
            err?.message?.includes('429') ||
            err?.message?.includes('RESOURCE_EXHAUSTED') ||
            err?.message?.includes('Quota exceeded') ||
            err?.message?.includes('quota');

          if (isQuota) {
            const cooldownMs = Math.max(30000, parseRetryDelayMs(err));
            setGeminiQuotaCooldown(cooldownMs);
            console.warn(`[GEMINI ENRICHMENT] Model ${modelName} reached rate/quota limit (429). Setting cooldown for ${Math.round(cooldownMs / 1000)}s. Returning partial non-placeholder fallback.`);
            break;
          }

          const isTransient = err?.status === 503 || err?.message?.includes('503');
          if (attempt === 1 && isTransient) {
            const delay = 1000 + Math.floor(Math.random() * 600);
            await new Promise(resolve => setTimeout(resolve, delay));
            continue;
          }
          console.warn(`[GEMINI ENRICHMENT] Model ${modelName} unavailable, falling back:`, err?.status || err?.message);
          break;
        }
      }
      if (succeeded || isGeminiInQuotaCooldown()) break;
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

