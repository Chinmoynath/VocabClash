var __create = Object.create;
var __defProp = Object.defineProperty;
var __getOwnPropDesc = Object.getOwnPropertyDescriptor;
var __getOwnPropNames = Object.getOwnPropertyNames;
var __getProtoOf = Object.getPrototypeOf;
var __hasOwnProp = Object.prototype.hasOwnProperty;
var __copyProps = (to, from, except, desc) => {
  if (from && typeof from === "object" || typeof from === "function") {
    for (let key of __getOwnPropNames(from))
      if (!__hasOwnProp.call(to, key) && key !== except)
        __defProp(to, key, { get: () => from[key], enumerable: !(desc = __getOwnPropDesc(from, key)) || desc.enumerable });
  }
  return to;
};
var __toESM = (mod, isNodeMode, target) => (target = mod != null ? __create(__getProtoOf(mod)) : {}, __copyProps(
  // If the importer is in node compatibility mode or this is not an ESM
  // file that has been converted to a CommonJS file using a Babel-
  // compatible transform (i.e. "__esModule" has not been set), then set
  // "default" to the CommonJS "module.exports" for node compatibility.
  isNodeMode || !mod || !mod.__esModule ? __defProp(target, "default", { value: mod, enumerable: true }) : target,
  mod
));

// server.ts
var import_express = __toESM(require("express"), 1);
var import_fs = __toESM(require("fs"), 1);
var import_path = __toESM(require("path"), 1);
var import_crypto6 = __toESM(require("crypto"), 1);
var import_dotenv = __toESM(require("dotenv"), 1);
var import_oidc2 = require("@vercel/oidc");
var import_razorpay = __toESM(require("razorpay"), 1);
var import_nodemailer = __toESM(require("nodemailer"), 1);
var import_genai = require("@google/genai");

// server/pyqEnrichmentLogic.ts
function extractJsonArray(raw) {
  if (!raw || typeof raw !== "string") return null;
  const trimmed = raw.trim();
  try {
    const direct = JSON.parse(trimmed);
    if (Array.isArray(direct)) return direct;
    if (direct && typeof direct === "object") {
      for (const val of Object.values(direct)) {
        if (Array.isArray(val)) return val;
      }
    }
  } catch {
  }
  const cleaned = trimmed.replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/i, "").trim();
  try {
    const cleanedParsed = JSON.parse(cleaned);
    if (Array.isArray(cleanedParsed)) return cleanedParsed;
    if (cleanedParsed && typeof cleanedParsed === "object") {
      for (const val of Object.values(cleanedParsed)) {
        if (Array.isArray(val)) return val;
      }
    }
  } catch {
  }
  const firstBracket = cleaned.indexOf("[");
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
      if (ch === "\\") {
        escape = true;
        continue;
      }
      if (ch === '"') {
        inString = !inString;
        continue;
      }
      if (!inString) {
        if (ch === "[") depth++;
        else if (ch === "]") {
          depth--;
          if (depth === 0) {
            const candidate = cleaned.slice(firstBracket, i + 1);
            try {
              const parsed = JSON.parse(candidate);
              if (Array.isArray(parsed)) return parsed;
            } catch {
              try {
                const sanitized = candidate.replace(/,\s*([\]}])/g, "$1");
                const parsed = JSON.parse(sanitized);
                if (Array.isArray(parsed)) return parsed;
              } catch {
              }
            }
            break;
          }
        }
      }
    }
  }
  const lastBracket = cleaned.lastIndexOf("]");
  if (firstBracket !== -1 && lastBracket > firstBracket) {
    const arraySubstring = cleaned.substring(firstBracket, lastBracket + 1);
    try {
      const parsedSlice = JSON.parse(arraySubstring);
      if (Array.isArray(parsedSlice)) return parsedSlice;
    } catch {
    }
    try {
      const sanitized = arraySubstring.replace(/,\s*([\]}])/g, "$1");
      const sanitizedParsed = JSON.parse(sanitized);
      if (Array.isArray(sanitizedParsed)) return sanitizedParsed;
    } catch {
    }
  }
  const extractedObjects = [];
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
    if (ch === "\\") {
      esc = true;
      continue;
    }
    if (ch === '"') {
      inStr = !inStr;
      continue;
    }
    if (!inStr) {
      if (ch === "{") {
        if (braceDepth === 0) objStart = i;
        braceDepth++;
      } else if (ch === "}") {
        braceDepth--;
        if (braceDepth === 0 && objStart !== -1) {
          const objCandidate = cleaned.slice(objStart, i + 1);
          try {
            const parsedObj = JSON.parse(objCandidate);
            if (parsedObj && typeof parsedObj === "object") {
              extractedObjects.push(parsedObj);
            }
          } catch {
            try {
              const sanitizedObj = objCandidate.replace(/,\s*([\]}])/g, "$1");
              const parsedObj = JSON.parse(sanitizedObj);
              if (parsedObj && typeof parsedObj === "object") {
                extractedObjects.push(parsedObj);
              }
            } catch {
            }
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
var geminiQuotaCooldownUntil = 0;
function setGeminiQuotaCooldown(durationMs = 6e4) {
  geminiQuotaCooldownUntil = Math.max(geminiQuotaCooldownUntil, Date.now() + durationMs);
}
function isGeminiInQuotaCooldown() {
  return Date.now() < geminiQuotaCooldownUntil;
}
function parseRetryDelayMs(err) {
  try {
    const details = err?.error?.details || err?.details;
    if (Array.isArray(details)) {
      for (const d of details) {
        if (d?.["@type"]?.includes("RetryInfo") && d?.retryDelay) {
          const sec = parseFloat(String(d.retryDelay).replace(/[^\d.]/g, ""));
          if (!isNaN(sec) && sec > 0) return Math.ceil(sec * 1e3) + 1e3;
        }
      }
    }
    const msg = typeof err?.message === "string" ? err.message : JSON.stringify(err);
    const retryMatch = msg.match(/retry(?:Delay| in)?[:\s]+(\d+(?:\.\d+)?)\s*s/i);
    if (retryMatch && retryMatch[1]) {
      const sec = parseFloat(retryMatch[1]);
      if (!isNaN(sec) && sec > 0) return Math.ceil(sec * 1e3) + 1e3;
    }
  } catch {
  }
  return 6e4;
}
async function processPyqEnrichmentBatch(batch, ai) {
  const safeBatch = batch.slice(0, 10);
  if (isGeminiInQuotaCooldown()) {
    const remainingSec = Math.ceil((geminiQuotaCooldownUntil - Date.now()) / 1e3);
    console.log(`[GEMINI ENRICHMENT] AI currently in quota cooldown (${remainingSec}s remaining). Using high-yield offline educational synthesis.`);
    return safeBatch.map(createFallbackOutput);
  }
  if (ai) {
    const prompt = `You are a distinguished English Faculty and Senior Vocabulary Master for Indian Govt Examinations (SSC CGL, CHSL, CPO, MTS, CDS, NDA, Banking PO).
Provide high-retention, dictionary-accurate educational enrichment for the following batch of ${safeBatch.length} competitive exam questions.

INPUT QUESTIONS:
${JSON.stringify(
      safeBatch.map((q) => ({
        tempId: q.tempId || q.id || "q_temp",
        category: q.category,
        wordOrPhrase: q.wordOrPhrase,
        question: q.question || q.wordOrPhrase,
        instruction: q.instruction || "",
        options: q.options,
        correctIndex: typeof q.correctIndex === "number" ? q.correctIndex : 0,
        exam: q.exam || "SSC CGL",
        year: q.year || 2024,
        existingMeaning: q.meaning || q.englishMeaning || "",
        existingHindiMeaning: q.hindiMeaning || "",
        existingMnemonic: q.mnemonic || q.mnemonicHook || "",
        existingExample: q.exampleSentence || "",
        existingRoot: q.rootWordInfo || q.rootEtymology || ""
      })),
      null,
      2
    )}

STRICT EDUCATIONAL MANDATE (ZERO MIXED DEFINITIONS, ZERO PLACEHOLDERS):
1. TARGET WORD vs CORRECT ANSWER SEPARATION (CRITICAL \u2014 ESPECIALLY FOR ANTONYMS):
   - "meaning": ONLY the accurate, concise English dictionary definition of the TARGET WORD/PHRASE (wordOrPhrase). NEVER append "| <answer>" and NEVER describe the antonym/correct option here!
   - "hindiMeaning": ONLY natural Hindi meaning(s) of the TARGET WORD/PHRASE. NEVER combine target and answer with "/" or "|" (e.g. NEVER write "bulging: ... / contracting: ...").
   - "correctAnswerMeaning": ONLY the accurate, concise English dictionary definition of the CORRECT OPTION (options[correctIndex]). For ANTONYMS, this MUST be the opposite meaning of "meaning".
   - "correctAnswerHindi": ONLY natural Hindi meaning(s) of the CORRECT OPTION. For ANTONYMS, this MUST be the opposite Hindi meaning of "hindiMeaning".
2. Root & Etymology ("rootWordInfo"):
   - Genuine Latin, Greek, French, or Sanskrit root of the TARGET WORD/PHRASE only. Leave empty string "" if there is no authentic etymology \u2014 NEVER write generic filler.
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
    const modelCandidates = ["gemini-3.1-flash-lite", "gemini-3.8-flash", "gemini-flash-latest"];
    const isPlaceholder = (val) => {
      if (!val || !val.trim()) return true;
      const lower = val.trim().toLowerCase();
      return /^definition of\b/.test(lower) || /^meaning of\b/.test(lower) || /^exam concept:/.test(lower) || /^concept denoting\b/.test(lower) || /^expresses the distinct concept of\b/.test(lower) || lower.includes("serving as an exam distractor") || /^अर्थ:\s*["']/.test(val.trim()) || val.includes("\u0915\u093E \u0936\u093E\u092C\u094D\u0926\u093F\u0915 \u0905\u0930\u094D\u0925") || val.includes("\u0915\u093E \u0938\u094D\u0935\u0924\u0902\u0924\u094D\u0930 \u0905\u0930\u094D\u0925") || val.includes("\u0915\u093E \u092D\u093E\u0935\u093E\u0930\u094D\u0925") || val.includes("\u0935\u093F\u0932\u094B\u092E\u093E\u0930\u094D\u0925\u0940 \u0936\u092C\u094D\u0926 ->") || val.includes("\u0938\u092E\u093E\u0928\u093E\u0930\u094D\u0925\u0940 \u0936\u092C\u094D\u0926 ->");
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
              responseMimeType: "application/json"
            }
          });
          const responseText = response.text || "";
          if (responseText) {
            const parsedData = extractJsonArray(responseText);
            if (Array.isArray(parsedData) && parsedData.length > 0) {
              succeeded = true;
              return safeBatch.map((q, qIndex) => {
                const qId = q.tempId || q.id || "q_temp";
                const match = parsedData.find((p) => p && (p.tempId === qId || p.id === qId)) || parsedData.find((p) => p && p.wordOrPhrase && q.wordOrPhrase && String(p.wordOrPhrase).toLowerCase().trim() === String(q.wordOrPhrase).toLowerCase().trim()) || (parsedData[qIndex] && typeof parsedData[qIndex] === "object" ? parsedData[qIndex] : null);
                const correctIdx = typeof q.correctIndex === "number" ? q.correctIndex : 0;
                const options = Array.isArray(q.options) ? q.options : ["A", "B", "C", "D"];
                const isAntonym = q.category === "antonyms";
                if (match && (match.meaning || match.englishMeaning || match.hindiMeaning)) {
                  const rawMeaning = (match.meaning || match.englishMeaning || "").trim();
                  const rawHindi = (match.hindiMeaning || "").trim();
                  const resolvedMeaning = isPlaceholder(rawMeaning) ? "" : rawMeaning;
                  const resolvedHindi = isPlaceholder(rawHindi) ? "" : rawHindi;
                  const rawCorrectMeaning = (match.correctAnswerMeaning || "").trim();
                  const rawCorrectHindi = (match.correctAnswerHindi || "").trim();
                  let resolvedCorrectMeaning = isPlaceholder(rawCorrectMeaning) ? "" : rawCorrectMeaning;
                  let resolvedCorrectHindi = isPlaceholder(rawCorrectHindi) ? "" : rawCorrectHindi;
                  if (isAntonym && resolvedCorrectMeaning && resolvedMeaning && resolvedCorrectMeaning.toLowerCase() === resolvedMeaning.toLowerCase()) {
                    resolvedCorrectMeaning = "";
                  }
                  if (isAntonym && resolvedCorrectHindi && resolvedHindi && resolvedCorrectHindi.toLowerCase() === resolvedHindi.toLowerCase()) {
                    resolvedCorrectHindi = "";
                  }
                  const incomingOpts = Array.isArray(match.optionDetails) ? match.optionDetails : [];
                  const optDetails = options.map((opt, idx) => {
                    const normOpt = String(opt || "").trim().toLowerCase();
                    const od = incomingOpts.find((item) => item && String(item.option || "").trim().toLowerCase() === normOpt) || incomingOpts[idx] || {};
                    const isCorrect = idx === correctIdx;
                    let eng = typeof od.englishMeaning === "string" ? od.englishMeaning.trim() : "";
                    let hin = typeof od.hindiMeaning === "string" ? od.hindiMeaning.trim() : "";
                    if (isPlaceholder(eng)) eng = "";
                    if (isPlaceholder(hin)) hin = "";
                    if (isAntonym && isCorrect) {
                      if (eng && resolvedMeaning && eng.toLowerCase() === resolvedMeaning.toLowerCase()) eng = "";
                      if (hin && resolvedHindi && hin.toLowerCase() === resolvedHindi.toLowerCase()) hin = "";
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
                      explanation: typeof od.explanation === "string" && od.explanation.trim() ? od.explanation.trim() : isCorrect ? "Correct Answer" : "",
                      shortExplanation: typeof od.explanation === "string" && od.explanation.trim() ? od.explanation.trim() : isCorrect ? "Correct Answer" : void 0,
                      mnemonicHook: typeof od.mnemonicHook === "string" && od.mnemonicHook.trim() ? od.mnemonicHook.trim() : void 0,
                      isCorrect
                    };
                  });
                  const hasAllOptions = optDetails.every((od) => Boolean(od.englishMeaning));
                  return {
                    tempId: qId,
                    meaning: resolvedMeaning,
                    hindiMeaning: resolvedHindi,
                    correctAnswerMeaning: resolvedCorrectMeaning || void 0,
                    correctAnswerHindi: resolvedCorrectHindi || void 0,
                    rootWordInfo: isPlaceholder(match.rootWordInfo || match.rootEtymology) ? "" : match.rootWordInfo?.trim() || match.rootEtymology?.trim() || "",
                    mnemonic: isPlaceholder(match.mnemonic || match.mnemonicHook) ? "" : match.mnemonic?.trim() || match.mnemonicHook?.trim() || "",
                    exampleSentence: isPlaceholder(match.exampleSentence) ? "" : match.exampleSentence?.trim() || "",
                    explanation: match.explanation?.trim() || "",
                    enrichmentWarning: match.enrichmentWarning?.trim() || void 0,
                    optionDetails: optDetails,
                    enrichment: {
                      status: resolvedMeaning && resolvedHindi && hasAllOptions ? "complete" : "partial",
                      version: "learning-v2",
                      enrichedAt: Date.now(),
                      provider: "gemini-ai"
                    }
                  };
                }
                return createFallbackOutput(q);
              });
            }
          }
        } catch (err) {
          const isQuota = err?.status === 429 || err?.message?.includes("429") || err?.message?.includes("RESOURCE_EXHAUSTED") || err?.message?.includes("Quota exceeded") || err?.message?.includes("quota");
          if (isQuota) {
            const cooldownMs = Math.max(3e4, parseRetryDelayMs(err));
            setGeminiQuotaCooldown(cooldownMs);
            console.warn(`[GEMINI ENRICHMENT] Model ${modelName} reached rate/quota limit (429). Setting cooldown for ${Math.round(cooldownMs / 1e3)}s. Returning partial non-placeholder fallback.`);
            break;
          }
          const isTransient = err?.status === 503 || err?.message?.includes("503");
          if (attempt === 1 && isTransient) {
            const delay = 1e3 + Math.floor(Math.random() * 600);
            await new Promise((resolve) => setTimeout(resolve, delay));
            continue;
          }
          console.warn(`[GEMINI ENRICHMENT] Model ${modelName} unavailable, falling back:`, err?.status || err?.message);
          break;
        }
      }
      if (succeeded || isGeminiInQuotaCooldown()) break;
    }
  }
  return safeBatch.map(createFallbackOutput);
}
function createFallbackOutput(q) {
  const qId = q.tempId || q.id || "q_temp";
  const correctIdx = typeof q.correctIndex === "number" ? q.correctIndex : 0;
  const options = Array.isArray(q.options) ? q.options : ["A", "B", "C", "D"];
  const correctOption = options[correctIdx] || "";
  const targetWord = (q.wordOrPhrase || q.question || "").trim();
  const lowerTarget = targetWord.toLowerCase();
  let meaning = (q.meaning || q.englishMeaning || "").trim();
  let hindiMeaning = (q.hindiMeaning || "").trim();
  let explanation = "";
  let mnemonic = (q.mnemonic || q.mnemonicHook || "").trim();
  let rootWordInfo = (q.rootWordInfo || q.rootEtymology || "").trim();
  let example = (q.exampleSentence || "").trim();
  if (q.category === "idioms" || q.category === "idiom") {
    if (lowerTarget.includes("hard up")) {
      meaning = `Having very little money; experiencing severe financial difficulty or shortage of funds.`;
      hindiMeaning = `\u0905\u0924\u094D\u092F\u0927\u093F\u0915 \u0906\u0930\u094D\u0925\u093F\u0915 \u0924\u0902\u0917\u0940 \u092E\u0947\u0902 \u0939\u094B\u0928\u093E / \u092A\u0948\u0938\u0947 \u0915\u0940 \u092D\u093E\u0930\u0940 \u0915\u093F\u0932\u094D\u0932\u0924 \u0939\u094B\u0928\u093E`;
      mnemonic = `"Hard + Up" -> Jab paise khatam ho jayein aur guzara karna bohot "hard" ho jaye, to insaan "hard up" (tangi me) hota hai.`;
      example = `"After losing his job unexpectedly, he was hard up and had to curtail all unnecessary expenses."`;
      explanation = `The idiom "Be hard up" means having very little money or being in financial hardship, which matches "${correctOption}".`;
      rootWordInfo = `19th-century nautical idiom: describes a ship's helm turned all the way ('hard up') in storm distress.`;
    } else if (lowerTarget.includes("at the eleventh hour") || lowerTarget.includes("eleventh hour")) {
      meaning = `At the very last possible moment; almost too late.`;
      hindiMeaning = `\u0905\u0902\u0924\u093F\u092E \u0915\u094D\u0937\u0923 \u092E\u0947\u0902 / \u092C\u093F\u0932\u094D\u0915\u0941\u0932 \u0906\u0916\u093F\u0930\u0940 \u0935\u0915\u094D\u0924 \u092A\u0930`;
      mnemonic = `12-hour clock me 11th hour matlab bas din khatam hone se theek pehle -> Last moment.`;
      example = `"The candidate submitted his examination application at the eleventh hour."`;
      explanation = `"At the eleventh hour" means at the last possible moment, matching "${correctOption}".`;
      rootWordInfo = `Biblical origin: from the parable of workers hired at the eleventh hour of a twelve-hour workday.`;
    } else if (lowerTarget.includes("under the weather")) {
      meaning = `Feeling slightly unwell, sick, or indisposed.`;
      hindiMeaning = `\u0924\u092C\u0940\u092F\u0924 \u0916\u0930\u093E\u092C \u0939\u094B\u0928\u093E / \u0905\u0938\u094D\u0935\u0938\u094D\u0925 \u092E\u0939\u0938\u0942\u0938 \u0915\u0930\u0928\u093E`;
      mnemonic = `Kharab weather ke under aane se tabiyat kharab ho gayi -> Feeling sick.`;
      example = `"She stayed home from the coaching class as she was feeling under the weather."`;
      explanation = `"Under the weather" expresses feeling unwell, matching "${correctOption}".`;
      rootWordInfo = `Maritime origin: ill sailors went below deck to be sheltered 'under the weather'.`;
    } else if (lowerTarget.includes("bite the bullet")) {
      meaning = `To face a difficult or unpleasant situation with courage and fortitude.`;
      hindiMeaning = `\u0939\u093F\u092E\u094D\u092E\u0924 \u0938\u0947 \u0915\u0920\u093F\u0928 \u092A\u0930\u093F\u0938\u094D\u0925\u093F\u0924\u093F \u0915\u093E \u0938\u093E\u092E\u0928\u093E \u0915\u0930\u0928\u093E / \u092E\u091C\u092C\u0942\u0930\u0940 \u092E\u0947\u0902 \u0915\u0921\u093C\u093E \u092B\u0948\u0938\u0932\u093E \u0932\u0947\u0928\u093E`;
      mnemonic = `Dard sehte waqt bullet chabana -> Painful situation ko bravery se face karna.`;
      example = `"He decided to bite the bullet and confess his mistake to the board."`;
      explanation = `"Bite the bullet" means enduring hardship courageously, matching "${correctOption}".`;
      rootWordInfo = `Military surgery origin: soldiers bit on lead bullets during battlefield surgery without anesthesia.`;
    }
  }
  const optionDetails = options.map((opt, idx) => {
    const isCorrect = idx === correctIdx;
    const cleanOpt = String(opt || "").trim();
    return {
      option: cleanOpt,
      englishMeaning: "",
      hindiMeaning: "",
      explanation: isCorrect ? "Correct Answer" : "",
      shortExplanation: isCorrect ? "Correct Option" : void 0,
      mnemonicHook: void 0,
      isCorrect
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
    enrichmentWarning: "AI enrichment unavailable; review and complete missing fields manually or retry AI enrichment.",
    optionDetails,
    enrichment: {
      status: "partial",
      version: "learning-v2",
      enrichedAt: Date.now(),
      provider: "partial_fallback",
      warnings: "Incomplete enrichment \u2014 AI unavailable or rate-limited."
    }
  };
}

// lib/notifications/handlers.ts
var import_crypto5 = __toESM(require("crypto"), 1);

// lib/notifications/constants.ts
var FIREBASE_PROJECT_ID = "tactile-world-jq6d2";
var FIRESTORE_DATABASE_ID = "ai-studio-vocabclashgovtex-f49a3d8d-a36c-4264-be13-35bd86c794c3";
var ANDROID_APPLICATION_ID = "in.vocabclash.twa";
var PRODUCTION_ORIGIN = "https://www.vocabclash.in";
var AUTHORIZED_ADMIN_EMAIL = "nathchinmoy777@gmail.com";
var ANDROID_NOTIFICATION_CHANNELS = {
  daily_practice: {
    id: "daily_practice",
    name: "Daily Practice",
    description: "Daily Challenge and vocabulary practice reminders"
  },
  revision_reminders: {
    id: "revision_reminders",
    name: "Revision Reminders",
    description: "Mistake Vault and due vocabulary revision reminders"
  },
  challenges_rankings: {
    id: "challenges_rankings",
    name: "Challenges and Rankings",
    description: "1v1 Vocab Duel invites and leaderboard updates"
  },
  important_updates: {
    id: "important_updates",
    name: "Important Updates",
    description: "Important exam alerts, PYQ drops, and account updates"
  },
  offers_announcements: {
    id: "offers_announcements",
    name: "Offers and Announcements",
    description: "Optional announcements and special offers"
  }
};
var NOTIFICATION_CATEGORIES = {
  daily_challenge: {
    key: "daily_challenge",
    label: "Daily Challenge",
    description: "Daily vocabulary challenge availability and gentle reminders",
    preferenceKey: "dailyPractice",
    androidChannelId: "daily_practice",
    isEssential: false
  },
  vocab_practice: {
    key: "vocab_practice",
    label: "Vocabulary Practice",
    description: "Short vocabulary practice drills and weekly study check-ins",
    preferenceKey: "streakReminders",
    androidChannelId: "daily_practice",
    isEssential: false
  },
  mistake_vault: {
    key: "mistake_vault",
    label: "Mistake Vault Revision",
    description: "Reminders to revise saved mistakes and due vocabulary",
    preferenceKey: "mistakeVaultRevision",
    androidChannelId: "revision_reminders",
    isEssential: false
  },
  exam_alerts: {
    key: "exam_alerts",
    label: "Exam-Specific Notifications",
    description: "SSC, Banking, Defence, and DSSSB PYQ additions and exam notices",
    preferenceKey: "newPyqExamAlerts",
    androidChannelId: "important_updates",
    isEssential: false
  },
  competitions: {
    key: "competitions",
    label: "Competitions",
    description: "1v1 Vocab Duel Arena and leaderboard updates",
    preferenceKey: "duelsChallenges",
    androidChannelId: "challenges_rankings",
    isEssential: false
  },
  important_updates: {
    key: "important_updates",
    label: "Important Updates",
    description: "Essential VocabClash application updates and service notices",
    preferenceKey: "productUpdates",
    androidChannelId: "important_updates",
    isEssential: true
  },
  promotions: {
    key: "promotions",
    label: "Promotional Announcements",
    description: "Optional announcements and special offers (off by default)",
    preferenceKey: "offersPromotions",
    androidChannelId: "offers_announcements",
    isEssential: false
  }
};
function resolveCampaignCategory(raw) {
  if (typeof raw !== "string") return null;
  const key = raw.trim().toLowerCase();
  return NOTIFICATION_CATEGORIES[key] || null;
}
var AUDIENCE_SPECS = {
  my_test_device: {
    key: "my_test_device",
    label: "My Selected Test Device",
    description: "Single active device registered to your admin account",
    scope: "test"
  },
  all_admin_devices: {
    key: "all_admin_devices",
    label: "All My Registered Admin Devices",
    description: "All active Android and web devices registered to your admin account",
    scope: "test"
  },
  allowlisted_test_users: {
    key: "allowlisted_test_users",
    label: "All Allowlisted Test Accounts",
    description: "All explicitly allowlisted normal test accounts (works safely while production broadcasts are paused)",
    scope: "test"
  },
  specific_user: {
    key: "specific_user",
    label: "Specific Selected User",
    description: "All eligible devices for one specific user UID (allowlisted test accounts work while broadcasts are paused)",
    scope: "test"
  },
  all_opted_in: {
    key: "all_opted_in",
    label: "All Eligible Opted-In Users",
    description: "All opted-in users across selected platforms (requires broadcasts active)",
    scope: "broadcast"
  },
  all_android: {
    key: "all_android",
    label: "All Eligible Android Users",
    description: "Opted-in users with active native Android app registrations",
    scope: "broadcast",
    forcedPlatformFilter: "android"
  },
  all_web: {
    key: "all_web",
    label: "All Eligible Website Users",
    description: "Opted-in users with active website / PWA push registrations",
    scope: "broadcast",
    forcedPlatformFilter: "web"
  },
  exam_ssc: {
    key: "exam_ssc",
    label: "SSC Aspirants",
    description: "Opted-in users whose saved profile target exam explicitly matches SSC",
    scope: "broadcast"
  },
  exam_banking: {
    key: "exam_banking",
    label: "Banking Aspirants",
    description: "Opted-in users whose saved profile target exam explicitly matches Banking / Insurance",
    scope: "broadcast"
  },
  exam_defence: {
    key: "exam_defence",
    label: "Defence Aspirants",
    description: "Opted-in users whose saved profile target exam explicitly matches CDS / NDA / AFCAT / CAPF",
    scope: "broadcast"
  },
  exam_dsssb: {
    key: "exam_dsssb",
    label: "DSSSB Aspirants",
    description: "Opted-in users whose saved profile target exam explicitly matches DSSSB",
    scope: "broadcast"
  },
  inactive_7d: {
    key: "inactive_7d",
    label: "Inactive Users (7+ Days)",
    description: "Opted-in users with verified last-activity timestamp older than 7 days",
    scope: "broadcast"
  }
};
function resolveAudienceSpec(raw) {
  if (typeof raw !== "string") return null;
  const key = raw.trim().toLowerCase();
  return AUDIENCE_SPECS[key] || null;
}
var VALIDATED_DESTINATIONS = {
  daily_challenge: {
    key: "daily_challenge",
    label: "Daily Challenge",
    path: "/?mode=daily",
    defaultChannel: "daily_practice"
  },
  pyq_drill: {
    key: "pyq_drill",
    label: "PYQ Drill / Practice",
    path: "/pyq-drill",
    defaultChannel: "daily_practice"
  },
  mistake_vault: {
    key: "mistake_vault",
    label: "Mistake Vault",
    path: "/mistake-vault",
    defaultChannel: "revision_reminders"
  },
  due_revision: {
    key: "due_revision",
    label: "Vocabulary Due Revision",
    path: "/mistake-vault?mode=due-revision",
    defaultChannel: "revision_reminders"
  },
  arena: {
    key: "arena",
    label: "1v1 Vocab Duel Arena",
    path: "/1v1",
    defaultChannel: "challenges_rankings"
  },
  leaderboard: {
    key: "leaderboard",
    label: "All-India Leaderboard",
    path: "/leaderboard",
    defaultChannel: "challenges_rankings"
  },
  ai_coach: {
    key: "ai_coach",
    label: "AI Vocab Coach",
    path: "/ai-coach",
    defaultChannel: "daily_practice"
  },
  articles: {
    key: "articles",
    label: "Exam Study Articles",
    path: "/articles",
    defaultChannel: "important_updates"
  },
  premium: {
    key: "premium",
    label: "VocabClash VIP Pass",
    path: "/?modal=premium",
    defaultChannel: "offers_announcements"
  }
};
function resolveValidatedDestination(rawKey) {
  if (typeof rawKey !== "string") return null;
  const normalized = rawKey.trim().toLowerCase();
  if (normalized === "practice") return VALIDATED_DESTINATIONS.pyq_drill;
  if (normalized === "mistakes") return VALIDATED_DESTINATIONS.mistake_vault;
  if (normalized === "battle") return VALIDATED_DESTINATIONS.arena;
  return VALIDATED_DESTINATIONS[normalized] || null;
}
var NOTIFICATION_TEMPLATES = [
  {
    id: "daily_challenge_live",
    name: "Today's Daily Challenge is live",
    title: "Today's Daily Challenge is live",
    body: "Attempt today\u2019s fresh vocabulary set on VocabClash to build steady exam readiness.",
    category: "daily_challenge",
    destination: "daily_challenge"
  },
  {
    id: "practice_10_vocab",
    name: "Practise 10 vocabulary questions",
    title: "Practise 10 vocabulary questions",
    body: "Take a quick 5-minute drill on synonyms, antonyms, idioms, and one-word substitutions.",
    category: "vocab_practice",
    destination: "pyq_drill"
  },
  {
    id: "revise_mistakes",
    name: "Revise your previous mistakes",
    title: "Revise your previous mistakes",
    body: "Review saved words in your Mistake Vault to strengthen recall before exam day.",
    category: "mistake_vault",
    destination: "mistake_vault"
  },
  {
    id: "exam_pyq_practice",
    name: "Exam-specific PYQ practice",
    title: "Practise verified exam PYQs",
    body: "Open PYQ Drill to practise previous-year vocabulary questions for SSC, Banking, Defence, and DSSSB.",
    category: "exam_alerts",
    destination: "pyq_drill"
  },
  {
    id: "new_vocab_added",
    name: "New vocabulary questions added",
    title: "New vocabulary questions added",
    body: "Fresh exam-focused vocabulary questions are now available in VocabClash PYQ Drill.",
    category: "exam_alerts",
    destination: "pyq_drill"
  },
  {
    id: "important_app_update",
    name: "Important application update",
    title: "VocabClash app update available",
    body: "We have published improvements to practice stability and study tools. Open VocabClash to explore.",
    category: "important_updates",
    destination: "arena"
  },
  {
    id: "weekly_learning_reminder",
    name: "Weekly learning reminder",
    title: "Weekly vocabulary revision check-in",
    body: "Set aside a few minutes this week to revise due vocabulary and keep your preparation on track.",
    category: "vocab_practice",
    destination: "due_revision"
  }
];
var ALLOWED_PLATFORMS = /* @__PURE__ */ new Set([
  "android_native",
  "web_chrome",
  "web_edge",
  "web_firefox",
  "web_safari_pwa",
  "web_other"
]);
var DEFAULT_USER_PREFERENCES = {
  masterEnabled: true,
  categories: {
    dailyPractice: true,
    streakReminders: true,
    mistakeVaultRevision: true,
    newPyqExamAlerts: true,
    duelsChallenges: true,
    productUpdates: true,
    offersPromotions: false
  },
  preferredTimeWindow: "evening_19",
  frequency: "3_per_week",
  quietHoursStart: 22,
  quietHoursEnd: 7,
  timezone: "Asia/Kolkata"
};

// lib/notifications/auth.ts
var import_crypto = __toESM(require("crypto"), 1);
var cachedPublicKeys = {};
var keysExpiryMs = 0;
async function getFirebasePublicKeys(forceRefresh = false) {
  const now = Date.now();
  if (!forceRefresh && Object.keys(cachedPublicKeys).length > 0 && keysExpiryMs > now) {
    return cachedPublicKeys;
  }
  const res = await fetch(
    "https://www.googleapis.com/robot/v1/metadata/x509/securetoken@system.gserviceaccount.com"
  );
  if (!res.ok) {
    if (Object.keys(cachedPublicKeys).length > 0) {
      return cachedPublicKeys;
    }
    throw new Error(`Unable to fetch Firebase public certificates (HTTP ${res.status})`);
  }
  const cacheControl = res.headers.get("cache-control") || "";
  const maxAgeMatch = cacheControl.match(/max-age=(\d+)/);
  const maxAgeSec = maxAgeMatch ? parseInt(maxAgeMatch[1], 10) : 3600;
  cachedPublicKeys = await res.json();
  keysExpiryMs = now + Math.max(60, maxAgeSec) * 1e3;
  return cachedPublicKeys;
}
function extractBearerToken(req) {
  const authHeader = req?.headers?.authorization || req?.headers?.Authorization || "";
  if (typeof authHeader !== "string" || !authHeader.startsWith("Bearer ")) {
    return "";
  }
  return authHeader.slice(7).trim();
}
async function verifyFirebaseIdToken(token) {
  if (!token || typeof token !== "string") {
    throw new Error("Missing Firebase ID token");
  }
  const parts = token.split(".");
  if (parts.length !== 3) {
    throw new Error("Malformed JWT token");
  }
  const [headerB64, payloadB64, signatureB64] = parts;
  let header;
  let payload;
  try {
    header = JSON.parse(Buffer.from(headerB64, "base64url").toString("utf8"));
    payload = JSON.parse(Buffer.from(payloadB64, "base64url").toString("utf8"));
  } catch {
    throw new Error("Invalid JWT encoding");
  }
  if (header?.alg !== "RS256" || typeof header?.kid !== "string" || !header.kid) {
    throw new Error("Invalid token algorithm or missing key ID");
  }
  const nowSec = Math.floor(Date.now() / 1e3);
  if (typeof payload?.exp !== "number" || payload.exp <= nowSec) {
    throw new Error("Token expired");
  }
  if (typeof payload?.iat !== "number" || payload.iat > nowSec + 300) {
    throw new Error("Token issued-at timestamp invalid");
  }
  if (typeof payload?.auth_time === "number" && payload.auth_time > nowSec + 300) {
    throw new Error("Token auth_time invalid");
  }
  if (payload?.aud !== FIREBASE_PROJECT_ID) {
    throw new Error("Invalid token audience");
  }
  if (payload?.iss !== `https://securetoken.google.com/${FIREBASE_PROJECT_ID}`) {
    throw new Error("Invalid token issuer");
  }
  if (typeof payload?.sub !== "string" || payload.sub.length === 0 || payload.sub.length > 128) {
    throw new Error("Invalid token subject");
  }
  let keys = await getFirebasePublicKeys(false);
  let cert = keys[header.kid];
  if (!cert) {
    keys = await getFirebasePublicKeys(true);
    cert = keys[header.kid];
  }
  if (!cert) {
    throw new Error("Unknown signing key identifier");
  }
  const verifier = import_crypto.default.createVerify("RSA-SHA256");
  verifier.update(`${headerB64}.${payloadB64}`);
  const valid = verifier.verify(cert, signatureB64, "base64url");
  if (!valid) {
    throw new Error("Cryptographic signature verification failed");
  }
  return {
    uid: payload.sub,
    email: typeof payload.email === "string" ? payload.email : null,
    emailVerified: payload.email_verified === true,
    isAdminClaim: payload.admin === true
  };
}
async function requireVerifiedAdmin(req) {
  const token = extractBearerToken(req);
  if (!token) {
    const err = new Error("Unauthorized: Missing Authorization Bearer token");
    err.statusCode = 401;
    throw err;
  }
  let caller;
  try {
    caller = await verifyFirebaseIdToken(token);
  } catch (e) {
    const err = new Error(`Unauthorized: ${e?.message || "Invalid token"}`);
    err.statusCode = 401;
    throw err;
  }
  const isAuthorizedAdmin = caller.emailVerified === true && Boolean(caller.email) && caller.email.toLowerCase() === AUTHORIZED_ADMIN_EMAIL;
  if (!isAuthorizedAdmin) {
    const err = new Error("Forbidden: Verified administrator privileges required");
    err.statusCode = 403;
    throw err;
  }
  return caller;
}
async function requireAuthenticatedUser(req) {
  const token = extractBearerToken(req);
  if (!token) {
    const err = new Error("Unauthorized: Missing Authorization Bearer token");
    err.statusCode = 401;
    throw err;
  }
  try {
    return await verifyFirebaseIdToken(token);
  } catch (e) {
    const err = new Error(`Unauthorized: ${e?.message || "Invalid token"}`);
    err.statusCode = 401;
    throw err;
  }
}

// lib/notifications/googleAuth.ts
var import_crypto2 = __toESM(require("crypto"), 1);
var import_oidc = require("@vercel/oidc");
function getGoogleCloudProjectNumber() {
  return process.env.GOOGLE_CLOUD_PROJECT_NUMBER?.trim() || "970204579955";
}
function getGoogleWifPoolId() {
  return process.env.GOOGLE_WIF_POOL_ID?.trim() || "vercel";
}
function getGoogleWifProviderId() {
  return process.env.GOOGLE_WIF_PROVIDER_ID?.trim() || "vercel";
}
function getDedicatedNotificationsSa() {
  return process.env.GOOGLE_NOTIFICATIONS_SERVICE_ACCOUNT_EMAIL?.trim() || "";
}
function getFallbackWifSa() {
  return process.env.GOOGLE_PLAY_SERVICE_ACCOUNT_EMAIL?.trim() || "";
}
var SCOPES = [
  "https://www.googleapis.com/auth/datastore",
  "https://www.googleapis.com/auth/firebase.messaging"
];
var cachedToken = null;
function base64UrlEncode(input) {
  return Buffer.from(input).toString("base64url");
}
function sanitizeGoogleErrorText(raw) {
  return raw.replace(/Bearer\s+[A-Za-z0-9._~+/-]+=*/gi, "Bearer [REDACTED]").replace(/ya29\.[A-Za-z0-9._-]+/g, "[REDACTED_TOKEN]").replace(/eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+/g, "[REDACTED_JWT]").replace(/\s+/g, " ").trim().slice(0, 220);
}
async function parseGoogleUpstreamError(res) {
  try {
    const raw = await res.text();
    if (!raw) return {};
    try {
      const json = JSON.parse(raw);
      if (typeof json?.error === "string") {
        const code = sanitizeGoogleErrorText(json.error).slice(0, 64);
        const detail = typeof json?.error_description === "string" ? sanitizeGoogleErrorText(json.error_description) : void 0;
        return { code, detail };
      }
      if (json?.error && typeof json.error === "object") {
        const code = typeof json.error.status === "string" ? sanitizeGoogleErrorText(json.error.status).slice(0, 64) : void 0;
        const detail = typeof json.error.message === "string" ? sanitizeGoogleErrorText(json.error.message) : void 0;
        return { code, detail };
      }
    } catch {
      return { detail: sanitizeGoogleErrorText(raw) };
    }
    return {};
  } catch {
    return {};
  }
}
async function tryServiceAccountJsonFallback() {
  const rawJson = process.env.FIREBASE_SERVICE_ACCOUNT_JSON?.trim();
  if (!rawJson) return null;
  try {
    const sa = JSON.parse(rawJson);
    if (!sa?.client_email || !sa?.private_key) {
      return null;
    }
    const nowSec = Math.floor(Date.now() / 1e3);
    const header = base64UrlEncode(JSON.stringify({ alg: "RS256", typ: "JWT" }));
    const claimSet = base64UrlEncode(
      JSON.stringify({
        iss: sa.client_email,
        scope: SCOPES.join(" "),
        aud: "https://oauth2.googleapis.com/token",
        iat: nowSec,
        exp: nowSec + 3600
      })
    );
    const signer = import_crypto2.default.createSign("RSA-SHA256");
    signer.update(`${header}.${claimSet}`);
    const signature = signer.sign(sa.private_key, "base64url");
    const assertion = `${header}.${claimSet}.${signature}`;
    const tokenRes = await fetch("https://oauth2.googleapis.com/token", {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer",
        assertion
      })
    });
    if (!tokenRes.ok) {
      const upstream = await parseGoogleUpstreamError(tokenRes);
      return {
        accessToken: null,
        authMode: "unconfigured",
        serviceAccountEmail: sa.client_email,
        stage: "service_account_json_fallback",
        upstreamStatus: tokenRes.status,
        upstreamCode: upstream.code,
        error: `OAuth token exchange failed (HTTP ${tokenRes.status}${upstream.code ? ` ${upstream.code}` : ""})${upstream.detail ? `: ${upstream.detail}` : ""}`
      };
    }
    const tokenData = await tokenRes.json();
    const expiresInSec = typeof tokenData.expires_in === "number" ? tokenData.expires_in : 3e3;
    cachedToken = {
      token: tokenData.access_token,
      expiresAtMs: Date.now() + expiresInSec * 1e3,
      authMode: "service_account_json_fallback",
      email: sa.client_email
    };
    return {
      accessToken: tokenData.access_token,
      authMode: "service_account_json_fallback",
      serviceAccountEmail: sa.client_email,
      stage: "ok"
    };
  } catch (err) {
    return {
      accessToken: null,
      authMode: "unconfigured",
      serviceAccountEmail: null,
      stage: "service_account_json_fallback",
      error: `Service account fallback error: ${sanitizeGoogleErrorText(err?.message || "parse_failed")}`
    };
  }
}
async function getNotificationsGoogleAccessToken(req) {
  const dedicatedSa = getDedicatedNotificationsSa();
  const fallbackSa = getFallbackWifSa();
  const targetServiceAccount = dedicatedSa || fallbackSa;
  const wifMode = dedicatedSa ? "keyless_wif_dedicated" : "keyless_wif_fallback";
  const now = Date.now();
  if (cachedToken && cachedToken.expiresAtMs > now + 6e4 && (!targetServiceAccount || cachedToken.email === targetServiceAccount)) {
    return {
      accessToken: cachedToken.token,
      authMode: cachedToken.authMode,
      serviceAccountEmail: cachedToken.email,
      stage: "ok"
    };
  }
  let vercelOidcToken = null;
  let oidcReadErr = null;
  try {
    const token = await (0, import_oidc.getVercelOidcToken)();
    vercelOidcToken = typeof token === "string" && token.trim() ? token.trim() : null;
  } catch (err) {
    oidcReadErr = err?.message ? sanitizeGoogleErrorText(String(err.message)) : null;
    vercelOidcToken = null;
  }
  if (!vercelOidcToken) {
    const headerVal = req?.headers?.["x-vercel-oidc-token"] ?? req?.headers?.["X-Vercel-Oidc-Token"];
    const headerToken = typeof headerVal === "string" && headerVal.trim() ? headerVal.trim() : null;
    const envToken = process.env.VERCEL_OIDC_TOKEN?.trim() || null;
    vercelOidcToken = headerToken || envToken || null;
  }
  if (vercelOidcToken && targetServiceAccount) {
    const projectNumber = getGoogleCloudProjectNumber();
    const poolId = getGoogleWifPoolId();
    const providerId = getGoogleWifProviderId();
    try {
      const stsAudience = `//iam.googleapis.com/projects/${projectNumber}/locations/global/workloadIdentityPools/${poolId}/providers/${providerId}`;
      const stsRes = await fetch("https://sts.googleapis.com/v1/token", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          audience: stsAudience,
          grantType: "urn:ietf:params:oauth:grant-type:token-exchange",
          requestedTokenType: "urn:ietf:params:oauth:token-type:access_token",
          scope: "https://www.googleapis.com/auth/cloud-platform",
          subjectTokenType: "urn:ietf:params:oauth:token-type:jwt",
          subjectToken: vercelOidcToken
        })
      });
      if (!stsRes.ok) {
        const upstream = await parseGoogleUpstreamError(stsRes);
        return {
          accessToken: null,
          authMode: "unconfigured",
          serviceAccountEmail: targetServiceAccount,
          stage: "wif_sts_exchange",
          upstreamStatus: stsRes.status,
          upstreamCode: upstream.code,
          error: `WIF STS token exchange failed (HTTP ${stsRes.status}${upstream.code ? ` ${upstream.code}` : ""})${upstream.detail ? `: ${upstream.detail}` : ""}`
        };
      }
      const stsData = await stsRes.json();
      const federatedToken = stsData?.access_token;
      if (!federatedToken) {
        return {
          accessToken: null,
          authMode: "unconfigured",
          serviceAccountEmail: targetServiceAccount,
          stage: "wif_sts_exchange",
          error: "WIF STS response missing access_token"
        };
      }
      const impersonateUrl = `https://iamcredentials.googleapis.com/v1/projects/-/serviceAccounts/${encodeURIComponent(targetServiceAccount)}:generateAccessToken`;
      const iamRes = await fetch(impersonateUrl, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${federatedToken}`,
          "Content-Type": "application/json"
        },
        body: JSON.stringify({
          scope: SCOPES
        })
      });
      if (!iamRes.ok) {
        const upstream = await parseGoogleUpstreamError(iamRes);
        return {
          accessToken: null,
          authMode: "unconfigured",
          serviceAccountEmail: targetServiceAccount,
          stage: "iam_impersonation",
          upstreamStatus: iamRes.status,
          upstreamCode: upstream.code,
          error: `WIF service account impersonation failed for ${targetServiceAccount} (HTTP ${iamRes.status}${upstream.code ? ` ${upstream.code}` : ""})${upstream.detail ? `: ${upstream.detail}` : ""}`
        };
      }
      const iamData = await iamRes.json();
      if (!iamData?.accessToken) {
        return {
          accessToken: null,
          authMode: "unconfigured",
          serviceAccountEmail: targetServiceAccount,
          stage: "iam_impersonation",
          error: "IAM generateAccessToken response missing accessToken"
        };
      }
      const expireMs = iamData.expireTime ? new Date(iamData.expireTime).getTime() : Date.now() + 3e3 * 1e3;
      cachedToken = {
        token: iamData.accessToken,
        expiresAtMs: expireMs,
        authMode: wifMode,
        email: targetServiceAccount
      };
      return {
        accessToken: iamData.accessToken,
        authMode: wifMode,
        serviceAccountEmail: targetServiceAccount,
        stage: "ok"
      };
    } catch (err) {
      return {
        accessToken: null,
        authMode: "unconfigured",
        serviceAccountEmail: targetServiceAccount,
        stage: "wif_sts_exchange",
        error: `WIF network exception: ${sanitizeGoogleErrorText(err?.message || "network_error")}`
      };
    }
  }
  const fallback = await tryServiceAccountJsonFallback();
  if (fallback) {
    return fallback;
  }
  return {
    accessToken: null,
    authMode: "unconfigured",
    serviceAccountEmail: targetServiceAccount || null,
    stage: !targetServiceAccount ? "config_missing" : "vercel_oidc",
    error: !targetServiceAccount ? "Set GOOGLE_NOTIFICATIONS_SERVICE_ACCOUNT_EMAIL for keyless WIF FCM delivery" : `Vercel OIDC token unavailable in current runtime${oidcReadErr ? ` (${oidcReadErr})` : ""}`
  };
}
function getGoogleAuthConfigSummary() {
  const dedicatedSa = getDedicatedNotificationsSa();
  const fallbackSa = getFallbackWifSa();
  return {
    dedicatedServiceAccountConfigured: Boolean(dedicatedSa),
    configuredServiceAccountEmail: dedicatedSa || fallbackSa || null,
    wifPoolConfigured: Boolean(
      getGoogleCloudProjectNumber() && getGoogleWifPoolId() && getGoogleWifProviderId()
    ),
    hasLocalServiceAccountFallback: Boolean(process.env.FIREBASE_SERVICE_ACCOUNT_JSON?.trim())
  };
}

// lib/notifications/fcmClient.ts
var MAX_ATTEMPTS = 3;
var DEFAULT_TTL_SECONDS = 3600;
var MAX_WEBPUSH_TTL_SECONDS = 2419200;
var ALLOWED_WEBPUSH_URGENCIES = /* @__PURE__ */ new Set(["very-low", "low", "normal", "high"]);
var RESERVED_DATA_KEYS = /* @__PURE__ */ new Set(["from", "notification", "message_type"]);
var DEFAULT_WEBPUSH_ICON_URL = `${PRODUCTION_ORIGIN}/icon-192.png`;
var DEFAULT_WEBPUSH_BADGE_URL = `${PRODUCTION_ORIGIN}/icon-192.png`;
function parseRetryAfterMs(retryAfterHeader) {
  if (!retryAfterHeader) return null;
  const seconds = Number(retryAfterHeader);
  if (Number.isFinite(seconds) && seconds > 0) {
    return Math.min(seconds * 1e3, 5e3);
  }
  const dateMs = Date.parse(retryAfterHeader);
  if (Number.isFinite(dateMs)) {
    const delta = dateMs - Date.now();
    if (delta > 0) return Math.min(delta, 5e3);
  }
  return null;
}
function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
function sanitizeFcmText(raw, secretTokenToScrub) {
  if (typeof raw !== "string") return "";
  let text = raw.replace(/Bearer\s+[A-Za-z0-9._~+/-]+=*/gi, "Bearer [REDACTED]").replace(/ya29\.[A-Za-z0-9._-]+/g, "[REDACTED_TOKEN]").replace(/eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+/g, "[REDACTED_JWT]");
  if (secretTokenToScrub && secretTokenToScrub.trim().length >= 16) {
    const escaped = secretTokenToScrub.trim().replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    text = text.replace(new RegExp(escaped, "g"), "[REDACTED_FCM_TOKEN]");
  }
  return text.replace(/\s+/g, " ").trim().slice(0, 320);
}
function resolveAbsoluteHttpsUrl(pathOrUrl, fallbackPath = "/") {
  const safePath = typeof pathOrUrl === "string" && pathOrUrl.trim().startsWith("/") ? pathOrUrl.trim() : fallbackPath;
  try {
    const resolved = new URL(safePath, PRODUCTION_ORIGIN);
    if (resolved.protocol !== "https:" || resolved.origin !== PRODUCTION_ORIGIN) {
      return new URL(fallbackPath, PRODUCTION_ORIGIN).toString();
    }
    return resolved.toString();
  } catch {
    return new URL(fallbackPath, PRODUCTION_ORIGIN).toString();
  }
}
function isReservedFcmDataKey(key) {
  const lower = key.toLowerCase();
  return RESERVED_DATA_KEYS.has(lower) || lower.startsWith("google.") || lower.startsWith("gcm.");
}
function buildSanitizedDataMap(payload) {
  const safeRelativePath = typeof payload.destinationPath === "string" && payload.destinationPath.trim().startsWith("/") ? payload.destinationPath.trim() : "/";
  const rawEntries = [
    ["notificationId", String(payload.notificationId || "").trim()],
    ["destination", String(payload.destinationKey || "arena").trim()],
    ["url", safeRelativePath],
    ["category", String(payload.category || payload.channelId || "important_updates").trim()],
    ["channelId", String(payload.channelId || "important_updates").trim()],
    ["title", String(payload.title || "").trim()],
    ["body", String(payload.body || "").trim()],
    ["testSendId", payload.testSendId ? String(payload.testSendId).trim() : void 0]
  ];
  const dataMap = {};
  for (const [k, v] of rawEntries) {
    if (!k || isReservedFcmDataKey(k)) continue;
    if (v === void 0) continue;
    dataMap[k] = String(v);
  }
  return dataMap;
}
function buildMinimalFcmPayload(payload, validateOnly = false) {
  const body = {
    message: {
      token: String(payload.token || "").trim(),
      notification: {
        title: String(payload.title || "").trim(),
        body: String(payload.body || "").trim()
      }
    }
  };
  if (validateOnly) {
    body.validate_only = true;
  }
  return body;
}
function buildCoreFcmPayload(payload, validateOnly = false) {
  const body = {
    message: {
      token: String(payload.token || "").trim(),
      notification: {
        title: String(payload.title || "").trim(),
        body: String(payload.body || "").trim()
      },
      data: buildSanitizedDataMap(payload)
    }
  };
  if (validateOnly) {
    body.validate_only = true;
  }
  return body;
}
function buildAndroidFcmPayload(payload, validateOnly = false) {
  const body = {
    message: {
      token: String(payload.token || "").trim(),
      notification: {
        title: String(payload.title || "").trim(),
        body: String(payload.body || "").trim()
      },
      data: buildSanitizedDataMap(payload),
      android: {
        priority: "HIGH",
        ttl: `${DEFAULT_TTL_SECONDS}s`,
        notification: {
          channel_id: String(payload.channelId || "important_updates").trim(),
          icon: "ic_stat_vocabclash",
          color: "#f59e0b",
          tag: String(payload.notificationId || "").trim(),
          sound: "default"
        }
      }
    }
  };
  if (validateOnly) {
    body.validate_only = true;
  }
  return body;
}
function buildWebPushFcmPayload(payload, validateOnly = false) {
  const absoluteLink = resolveAbsoluteHttpsUrl(payload.destinationPath, "/");
  const iconUrl = resolveAbsoluteHttpsUrl("/icon-192.png", "/icon-192.png");
  const badgeUrl = resolveAbsoluteHttpsUrl("/icon-192.png", "/icon-192.png");
  const body = {
    message: {
      token: String(payload.token || "").trim(),
      notification: {
        title: String(payload.title || "").trim(),
        body: String(payload.body || "").trim()
      },
      data: buildSanitizedDataMap(payload),
      webpush: {
        headers: {
          Urgency: "high",
          TTL: String(DEFAULT_TTL_SECONDS)
        },
        notification: {
          title: String(payload.title || "").trim(),
          body: String(payload.body || "").trim(),
          icon: iconUrl,
          badge: badgeUrl,
          tag: String(payload.notificationId || "").trim()
        },
        fcm_options: {
          link: absoluteLink
        }
      }
    }
  };
  if (validateOnly) {
    body.validate_only = true;
  }
  return body;
}
function buildFcmV1RequestBody(payload, options = {}) {
  const mode = options.payloadMode === "minimal" ? "minimal" : "full";
  const validateOnly = options.validateOnly === true;
  if (mode === "minimal") {
    return buildMinimalFcmPayload(payload, validateOnly);
  }
  if (payload.platform === "android_native") {
    return buildAndroidFcmPayload(payload, validateOnly);
  }
  return buildWebPushFcmPayload(payload, validateOnly);
}
function validateFcmV1RequestBody(body) {
  const violations = [];
  const msg = body?.message;
  if (!msg || typeof msg !== "object") {
    return [{ field: "message", description: "message object is required." }];
  }
  const token = typeof msg.token === "string" ? msg.token.trim() : "";
  if (token.length < 20) {
    violations.push({
      field: "message.token",
      description: "Raw FCM registration token must be at least 20 characters."
    });
  } else if (token.startsWith("\u2026") || token.startsWith("\u2022") || /^[a-f0-9]{64}$/i.test(token)) {
    violations.push({
      field: "message.token",
      description: "message.token appears to be a fingerprint or SHA-256 hash instead of a raw FCM registration token."
    });
  }
  if (!msg.notification || typeof msg.notification.title !== "string" || !msg.notification.title.trim()) {
    violations.push({
      field: "message.notification.title",
      description: "Notification title must be a non-empty string."
    });
  }
  if (!msg.notification || typeof msg.notification.body !== "string" || !msg.notification.body.trim()) {
    violations.push({
      field: "message.notification.body",
      description: "Notification body must be a non-empty string."
    });
  }
  if (msg.data !== void 0) {
    for (const [k, v] of Object.entries(msg.data)) {
      if (isReservedFcmDataKey(k)) {
        violations.push({
          field: `message.data.${k}`,
          description: `Reserved FCM data key "${k}" is not allowed.`
        });
      }
      if (typeof v !== "string") {
        violations.push({
          field: `message.data.${k}`,
          description: "All message.data values must be strings."
        });
      }
    }
  }
  if (msg.android && msg.webpush) {
    violations.push({
      field: "message",
      description: "Single-device sends should include either android or webpush config, not both."
    });
  }
  if (msg.android) {
    if (!/^\d+s$/.test(msg.android.ttl)) {
      violations.push({
        field: "message.android.ttl",
        description: 'android.ttl must be a Protobuf Duration string ending in "s" (e.g. "3600s").'
      });
    }
    if (!/^#[0-9a-fA-F]{6}$/.test(msg.android.notification.color)) {
      violations.push({
        field: "message.android.notification.color",
        description: "android.notification.color must use #RRGGBB format."
      });
    }
  }
  if (msg.webpush) {
    for (const [hk, hv] of Object.entries(msg.webpush.headers || {})) {
      if (typeof hv !== "string") {
        violations.push({
          field: `message.webpush.headers.${hk}`,
          description: "All webpush.headers values must be strings."
        });
      }
    }
    const ttlStr = msg.webpush.headers?.TTL;
    if (ttlStr !== void 0) {
      if (!/^\d+$/.test(ttlStr) || Number(ttlStr) > MAX_WEBPUSH_TTL_SECONDS) {
        violations.push({
          field: "message.webpush.headers.TTL",
          description: "webpush.headers.TTL must be an integer seconds string between 0 and 2419200."
        });
      }
    }
    const urgency = msg.webpush.headers?.Urgency;
    if (urgency !== void 0 && !ALLOWED_WEBPUSH_URGENCIES.has(urgency)) {
      violations.push({
        field: "message.webpush.headers.Urgency",
        description: "webpush.headers.Urgency must be one of very-low, low, normal, high."
      });
    }
    const urlsToCheck = [
      ["message.webpush.fcm_options.link", msg.webpush.fcm_options?.link],
      ["message.webpush.notification.icon", msg.webpush.notification?.icon],
      ["message.webpush.notification.badge", msg.webpush.notification?.badge]
    ];
    for (const [fieldPath, urlVal] of urlsToCheck) {
      if (urlVal !== void 0) {
        try {
          const parsed = new URL(urlVal);
          if (parsed.protocol !== "https:") {
            violations.push({
              field: fieldPath,
              description: `${fieldPath} must use an absolute https:// URL.`
            });
          }
        } catch {
          violations.push({
            field: fieldPath,
            description: `${fieldPath} must be a valid absolute https:// URL.`
          });
        }
      }
    }
  }
  return violations;
}
function extractFcmErrorDetails(errorBody, secretTokenToScrub) {
  const errObj = errorBody?.error || {};
  const status = typeof errObj.status === "string" ? sanitizeFcmText(errObj.status, secretTokenToScrub).slice(0, 64) : "";
  const message = typeof errObj.message === "string" ? sanitizeFcmText(errObj.message, secretTokenToScrub) : "";
  let fcmErrorCode = null;
  const fieldViolations = [];
  const sanitizedDetails = [];
  if (Array.isArray(errObj.details)) {
    for (const detail of errObj.details) {
      if (!detail || typeof detail !== "object") continue;
      const typeStr = typeof detail["@type"] === "string" ? sanitizeFcmText(detail["@type"], secretTokenToScrub).slice(0, 120) : "unknown";
      const entry = { type: typeStr };
      if (typeof detail.errorCode === "string") {
        const cleanCode = sanitizeFcmText(detail.errorCode, secretTokenToScrub).slice(0, 64);
        entry.errorCode = cleanCode;
        if (typeStr.includes("FcmError") || !fcmErrorCode) {
          fcmErrorCode = cleanCode;
        }
      }
      if (typeof detail.reason === "string") {
        entry.reason = sanitizeFcmText(detail.reason, secretTokenToScrub).slice(0, 96);
      }
      if (typeof detail.domain === "string") {
        entry.domain = sanitizeFcmText(detail.domain, secretTokenToScrub).slice(0, 96);
      }
      if (typeof detail.detail === "string") {
        entry.detail = sanitizeFcmText(detail.detail, secretTokenToScrub);
      }
      if (Array.isArray(detail.fieldViolations)) {
        const parsedViolations = [];
        for (const fv of detail.fieldViolations) {
          if (!fv || typeof fv !== "object") continue;
          const field = sanitizeFcmText(String(fv.field || "unknown"), secretTokenToScrub).slice(0, 140);
          const description = sanitizeFcmText(String(fv.description || "Invalid value"), secretTokenToScrub);
          const item = { field, description };
          parsedViolations.push(item);
          fieldViolations.push(item);
        }
        if (parsedViolations.length > 0) {
          entry.fieldViolations = parsedViolations;
        }
      }
      sanitizedDetails.push(entry);
    }
  }
  return { status, fcmErrorCode, message, fieldViolations, sanitizedDetails };
}
function classifyFcmError(httpStatus, errorBody, secretTokenToScrub) {
  const { status, fcmErrorCode, message, fieldViolations, sanitizedDetails } = extractFcmErrorDetails(errorBody, secretTokenToScrub);
  const code = (fcmErrorCode || status || "").toUpperCase();
  const lowerMsg = message.toLowerCase();
  if (code === "UNREGISTERED" || httpStatus === 404 && code === "NOT_FOUND") {
    return {
      classification: "unregistered_token",
      fcmStatus: status || "NOT_FOUND",
      fcmErrorCode: code || "UNREGISTERED",
      message: message || "Device registration token is no longer registered with FCM.",
      fieldViolations,
      sanitizedDetails,
      shouldDeactivateToken: true,
      retryable: false
    };
  }
  if (code === "SENDER_ID_MISMATCH") {
    return {
      classification: "sender_id_mismatch",
      fcmStatus: status || "PERMISSION_DENIED",
      fcmErrorCode: code,
      message: message || "Registration token does not match this Firebase project sender ID.",
      fieldViolations,
      sanitizedDetails,
      shouldDeactivateToken: true,
      retryable: false
    };
  }
  if (code === "INVALID_ARGUMENT" || httpStatus === 400) {
    const tokenFieldViolationExplicit = fieldViolations.some((fv) => {
      const f = fv.field.toLowerCase();
      const d = fv.description.toLowerCase();
      return f === "message.token" && (d.includes("not a valid fcm registration token") || d.includes("invalid registration token") || d.includes("registration token is not valid"));
    });
    const isExplicitInvalidToken = tokenFieldViolationExplicit || lowerMsg.includes("registration token is not a valid fcm registration token") || lowerMsg.includes("invalid registration token") || lowerMsg.includes("not a valid fcm registration token") || lowerMsg.includes("the registration token is not valid");
    if (isExplicitInvalidToken) {
      return {
        classification: "invalid_registration_token",
        fcmStatus: status || "INVALID_ARGUMENT",
        fcmErrorCode: code || "INVALID_ARGUMENT",
        message: message || "Confirmed invalid FCM registration token.",
        fieldViolations,
        sanitizedDetails,
        shouldDeactivateToken: true,
        retryable: false
      };
    }
    const violationSummary = fieldViolations.length > 0 ? ` [${fieldViolations.map((v) => `${v.field}: ${v.description}`).join("; ")}]` : "";
    const detailTags = fieldViolations.length === 0 && sanitizedDetails.length > 0 ? sanitizedDetails.map(
      (d) => [d.errorCode, d.reason, d.detail].filter(Boolean).join(": ")
    ).filter(Boolean).join("; ") : "";
    const detailSummary = detailTags ? ` [${detailTags}]` : "";
    return {
      classification: "payload_or_config_error",
      fcmStatus: status || "INVALID_ARGUMENT",
      fcmErrorCode: code || "INVALID_ARGUMENT",
      message: (message || "FCM rejected message payload or field format (device token NOT deactivated).") + violationSummary + detailSummary,
      fieldViolations,
      sanitizedDetails,
      shouldDeactivateToken: false,
      retryable: false
    };
  }
  if (httpStatus === 401 || httpStatus === 403 || code === "THIRD_PARTY_AUTH_ERROR" || code === "PERMISSION_DENIED") {
    return {
      classification: "auth_or_permission_error",
      fcmStatus: status || `HTTP_${httpStatus}`,
      fcmErrorCode: code || `HTTP_${httpStatus}`,
      message: message || "FCM authorization or IAM permission error (verify roles/firebasecloudmessaging.admin).",
      fieldViolations,
      sanitizedDetails,
      shouldDeactivateToken: false,
      retryable: false
    };
  }
  if (httpStatus === 429 || httpStatus >= 500 || code === "UNAVAILABLE" || code === "INTERNAL" || code === "QUOTA_EXCEEDED") {
    return {
      classification: "transient_error",
      fcmStatus: status || `HTTP_${httpStatus}`,
      fcmErrorCode: code || `HTTP_${httpStatus}`,
      message: message || "Transient FCM service error.",
      fieldViolations,
      sanitizedDetails,
      shouldDeactivateToken: false,
      retryable: true
    };
  }
  return {
    classification: "unknown_permanent_error",
    fcmStatus: status || `HTTP_${httpStatus}`,
    fcmErrorCode: code || `HTTP_${httpStatus}`,
    message: message || `FCM returned HTTP ${httpStatus}.`,
    fieldViolations,
    sanitizedDetails,
    shouldDeactivateToken: false,
    retryable: false
  };
}
async function postSingleFcmAttempt(endpoint, accessToken, fcmBody) {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 8e3);
  const res = await fetch(endpoint, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${accessToken}`,
      "Content-Type": "application/json"
    },
    body: JSON.stringify(fcmBody),
    signal: controller.signal
  }).finally(() => clearTimeout(timeout));
  const rawText = await res.text();
  let parsed = null;
  try {
    parsed = rawText ? JSON.parse(rawText) : null;
  } catch {
    parsed = rawText ? { error: { message: sanitizeFcmText(rawText, fcmBody.message?.token) } } : null;
  }
  return {
    ok: res.ok,
    httpStatus: res.status,
    parsed,
    retryAfterHeader: res.headers.get("retry-after")
  };
}
async function runMinimalValidateOnlyProbe(endpoint, accessToken, payload) {
  try {
    const minimalBody = buildMinimalFcmPayload(payload, true);
    const probe = await postSingleFcmAttempt(endpoint, accessToken, minimalBody);
    if (probe.ok) {
      return {
        probePayloadMode: "minimal",
        probeValidateOnly: true,
        minimalAccepted: true,
        httpStatus: probe.httpStatus,
        fcmStatus: "OK",
        fcmErrorCode: null,
        errorMessage: null,
        fieldViolations: [],
        diagnosis: "Minimal payload (token + title + body) PASSED FCM validate_only=true. Registration token and IAM auth are valid; the rejection originated from an optional platform payload field."
      };
    }
    const classified = classifyFcmError(probe.httpStatus, probe.parsed, payload.token);
    return {
      probePayloadMode: "minimal",
      probeValidateOnly: true,
      minimalAccepted: false,
      httpStatus: probe.httpStatus,
      fcmStatus: classified.fcmStatus,
      fcmErrorCode: classified.fcmErrorCode,
      errorMessage: classified.message,
      fieldViolations: classified.fieldViolations,
      diagnosis: "Even the minimal payload (token + title + body) FAILED FCM validate_only=true. This isolates the cause to the stored registration token, Firebase project/sender configuration, or FCM endpoint rather than optional webpush/android fields."
    };
  } catch {
    return null;
  }
}
async function sendFcmV1Message(accessToken, payload, options = {}) {
  const endpoint = `https://fcm.googleapis.com/v1/projects/${FIREBASE_PROJECT_ID}/messages:send`;
  const payloadMode = options.payloadMode === "minimal" ? "minimal" : "full";
  const validateOnly = options.validateOnly === true;
  const shouldRunIsolationProbe = options.runMinimalIsolationProbe !== false && payloadMode === "full" && !validateOnly;
  const allowSafePayloadFallback = options.allowSafePayloadFallback !== false && payloadMode === "full" && !validateOnly;
  const fcmBody = buildFcmV1RequestBody(payload, { payloadMode, validateOnly });
  const localViolations = validateFcmV1RequestBody(fcmBody);
  if (localViolations.length > 0) {
    return {
      fcmAccepted: false,
      fcmMessageId: null,
      httpStatus: 400,
      classification: "payload_or_config_error",
      fcmStatus: "LOCAL_PREFLIGHT_INVALID_ARGUMENT",
      fcmErrorCode: "INVALID_ARGUMENT",
      errorMessage: `Pre-flight FCM payload validation failed: ${localViolations.map((v) => `${v.field}: ${v.description}`).join("; ")}`,
      fieldViolations: localViolations,
      sanitizedDetails: [
        {
          type: "local.preflight.BadRequest",
          fieldViolations: localViolations
        }
      ],
      payloadMode,
      fallbackPayloadUsed: null,
      validateOnly,
      shouldDeactivateToken: false,
      attempts: 0,
      deliveryNote: "Blocked by local pre-flight validator before contacting FCM. Device registration remains intact.",
      isolationDiagnostic: null
    };
  }
  let lastResult = null;
  const maxAttempts = validateOnly ? 1 : MAX_ATTEMPTS;
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    try {
      const response = await postSingleFcmAttempt(endpoint, accessToken, fcmBody);
      if (response.ok) {
        return {
          fcmAccepted: true,
          fcmMessageId: typeof response.parsed?.name === "string" ? response.parsed.name : null,
          httpStatus: response.httpStatus,
          classification: "accepted",
          fcmStatus: "OK",
          fcmErrorCode: null,
          errorMessage: null,
          fieldViolations: [],
          sanitizedDetails: [],
          payloadMode,
          fallbackPayloadUsed: null,
          validateOnly,
          shouldDeactivateToken: false,
          attempts: attempt,
          deliveryNote: validateOnly ? `FCM HTTP v1 validate_only=true PASSED (${payloadMode} payload). No notification was delivered to the device.` : `Accepted by FCM HTTP v1 (${payloadMode} payload). Acceptance does not guarantee device rendering; verify on the target device and check Open Events after tapping.`,
          isolationDiagnostic: null
        };
      }
      const classified = classifyFcmError(response.httpStatus, response.parsed, payload.token);
      const shouldDeactivateToken = validateOnly ? false : classified.shouldDeactivateToken;
      let isolationDiagnostic = null;
      if (shouldRunIsolationProbe && classified.classification === "payload_or_config_error") {
        isolationDiagnostic = await runMinimalValidateOnlyProbe(endpoint, accessToken, payload);
        if (allowSafePayloadFallback && isolationDiagnostic?.minimalAccepted) {
          const coreBody = buildCoreFcmPayload(payload, false);
          if (validateFcmV1RequestBody(coreBody).length === 0) {
            const coreRes = await postSingleFcmAttempt(endpoint, accessToken, coreBody).catch(() => null);
            if (coreRes?.ok) {
              return {
                fcmAccepted: true,
                fcmMessageId: typeof coreRes.parsed?.name === "string" ? coreRes.parsed.name : null,
                httpStatus: coreRes.httpStatus,
                classification: "accepted",
                fcmStatus: "OK",
                fcmErrorCode: null,
                errorMessage: null,
                fieldViolations: [],
                sanitizedDetails: [],
                payloadMode,
                fallbackPayloadUsed: "core",
                validateOnly: false,
                shouldDeactivateToken: false,
                attempts: attempt + 1,
                deliveryNote: "Full platform payload returned HTTP 400; automatic safe fallback (core notification + click data) was accepted by FCM HTTP v1.",
                isolationDiagnostic
              };
            }
          }
          const minimalLiveBody = buildMinimalFcmPayload(payload, false);
          if (validateFcmV1RequestBody(minimalLiveBody).length === 0) {
            const minRes = await postSingleFcmAttempt(endpoint, accessToken, minimalLiveBody).catch(() => null);
            if (minRes?.ok) {
              return {
                fcmAccepted: true,
                fcmMessageId: typeof minRes.parsed?.name === "string" ? minRes.parsed.name : null,
                httpStatus: minRes.httpStatus,
                classification: "accepted",
                fcmStatus: "OK",
                fcmErrorCode: null,
                errorMessage: null,
                fieldViolations: [],
                sanitizedDetails: [],
                payloadMode,
                fallbackPayloadUsed: "minimal",
                validateOnly: false,
                shouldDeactivateToken: false,
                attempts: attempt + 2,
                deliveryNote: "Full platform payload returned HTTP 400; automatic minimal fallback (token + title + body) was accepted by FCM HTTP v1.",
                isolationDiagnostic
              };
            }
          }
        }
      }
      lastResult = {
        fcmAccepted: false,
        fcmMessageId: null,
        httpStatus: response.httpStatus,
        classification: classified.classification,
        fcmStatus: classified.fcmStatus,
        fcmErrorCode: classified.fcmErrorCode,
        errorMessage: classified.message,
        fieldViolations: classified.fieldViolations,
        sanitizedDetails: classified.sanitizedDetails,
        payloadMode,
        fallbackPayloadUsed: null,
        validateOnly,
        shouldDeactivateToken,
        attempts: attempt,
        deliveryNote: shouldDeactivateToken ? "FCM rejected token permanently. Registration has been deactivated." : validateOnly ? "FCM validate_only=true rejected request. Device registration remains intact." : "FCM rejected request. Device registration remains intact.",
        isolationDiagnostic
      };
      if (!classified.retryable || attempt >= maxAttempts) {
        return lastResult;
      }
      const retryAfterMs = parseRetryAfterMs(response.retryAfterHeader);
      const baseDelay = attempt === 1 ? 500 : 1400;
      const jitter = Math.floor(Math.random() * 250);
      await sleep(retryAfterMs ?? baseDelay + jitter);
    } catch (err) {
      lastResult = {
        fcmAccepted: false,
        fcmMessageId: null,
        httpStatus: 0,
        classification: "transient_error",
        fcmStatus: "NETWORK_ERROR",
        fcmErrorCode: "NETWORK_ERROR",
        errorMessage: err?.name === "AbortError" ? "FCM request timed out" : sanitizeFcmText(err?.message || "Network error", payload.token),
        fieldViolations: [],
        sanitizedDetails: [],
        payloadMode,
        validateOnly,
        shouldDeactivateToken: false,
        attempts: attempt,
        deliveryNote: "Transient network error contacting FCM.",
        isolationDiagnostic: null
      };
      if (attempt >= maxAttempts) {
        return lastResult;
      }
      const baseDelay = attempt === 1 ? 500 : 1400;
      const jitter = Math.floor(Math.random() * 250);
      await sleep(baseDelay + jitter);
    }
  }
  return lastResult || {
    fcmAccepted: false,
    fcmMessageId: null,
    httpStatus: 0,
    classification: "transient_error",
    fcmStatus: "UNKNOWN",
    fcmErrorCode: "UNKNOWN",
    errorMessage: "FCM dispatch failed after retries",
    fieldViolations: [],
    sanitizedDetails: [],
    payloadMode,
    validateOnly,
    shouldDeactivateToken: false,
    attempts: maxAttempts,
    deliveryNote: "Dispatch failed.",
    isolationDiagnostic: null
  };
}

// lib/notifications/campaigns.ts
var import_crypto4 = __toESM(require("crypto"), 1);

// lib/notifications/store.ts
var import_crypto3 = __toESM(require("crypto"), 1);
var FIRESTORE_BASE_URL = `https://firestore.googleapis.com/v1/projects/${FIREBASE_PROJECT_ID}/databases/${FIRESTORE_DATABASE_ID}/documents`;
var FIRESTORE_DOC_RESOURCE_PREFIX = `projects/${FIREBASE_PROJECT_ID}/databases/${FIRESTORE_DATABASE_ID}/documents`;
var DeviceOwnershipError = class extends Error {
  constructor(message) {
    super(message);
    this.statusCode = 403;
    this.name = "DeviceOwnershipError";
  }
};
var PreferencesValidationError = class extends Error {
  constructor(message) {
    super(message);
    this.statusCode = 400;
    this.name = "PreferencesValidationError";
  }
};
var FirestoreRequestError = class extends Error {
  constructor(params) {
    super(params.message);
    this.name = "FirestoreRequestError";
    this.stage = params.stage;
    this.upstreamStatus = params.upstreamStatus;
    this.firestoreStatus = params.firestoreStatus || null;
    this.sanitizedDetail = params.sanitizedDetail || null;
  }
};
function sanitizeFirestoreErrorText(raw) {
  return raw.replace(/Bearer\s+[A-Za-z0-9._~+/-]+=*/gi, "Bearer [REDACTED]").replace(/ya29\.[A-Za-z0-9._-]+/g, "[REDACTED_TOKEN]").replace(/eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+/g, "[REDACTED_JWT]").replace(/\s+/g, " ").trim().slice(0, 220);
}
async function buildFirestoreError(res, stage, operationLabel) {
  let firestoreStatus = null;
  let sanitizedDetail = null;
  try {
    const raw = await res.text();
    if (raw) {
      try {
        const parsed = JSON.parse(raw);
        const errObj = Array.isArray(parsed) ? parsed[0]?.error : parsed?.error;
        if (errObj && typeof errObj === "object") {
          if (typeof errObj.status === "string") {
            firestoreStatus = sanitizeFirestoreErrorText(errObj.status).slice(0, 64);
          }
          if (typeof errObj.message === "string") {
            sanitizedDetail = sanitizeFirestoreErrorText(errObj.message);
          }
        }
      } catch {
        sanitizedDetail = sanitizeFirestoreErrorText(raw);
      }
    }
  } catch {
  }
  const statusTag = firestoreStatus ? ` ${firestoreStatus}` : "";
  const detailSuffix = sanitizedDetail ? `: ${sanitizedDetail}` : "";
  return new FirestoreRequestError({
    stage,
    upstreamStatus: res.status,
    firestoreStatus,
    sanitizedDetail,
    message: `${operationLabel} failed (HTTP ${res.status}${statusTag})${detailSuffix}`
  });
}
function hashToken(token) {
  return import_crypto3.default.createHash("sha256").update(token).digest("hex");
}
function maskTokenFingerprint(token) {
  const clean = token.trim();
  if (clean.length <= 8) return "\u2022\u2022\u2022\u2022";
  return `\u2026${clean.slice(-6)}`;
}
function sanitizeRegistrationForClient(reg) {
  return {
    installationId: reg.installationId,
    platform: reg.platform,
    tokenFingerprint: reg.tokenFingerprint,
    deviceLabel: reg.deviceLabel,
    permissionStatus: reg.permissionStatus,
    appVersion: reg.appVersion,
    timezone: reg.timezone,
    isActive: reg.isActive,
    invalidatedReason: reg.invalidatedReason || null,
    lastSeenAt: reg.lastSeenAt,
    updatedAt: reg.updatedAt
  };
}
function toFsValue(val) {
  if (val === null || val === void 0) return { nullValue: null };
  if (typeof val === "boolean") return { booleanValue: val };
  if (typeof val === "number") {
    if (Number.isInteger(val)) return { integerValue: String(val) };
    return { doubleValue: val };
  }
  if (typeof val === "string") return { stringValue: val };
  if (Array.isArray(val)) {
    return { arrayValue: { values: val.map(toFsValue) } };
  }
  if (typeof val === "object") {
    const fields = {};
    for (const [k, v] of Object.entries(val)) {
      if (v !== void 0) fields[k] = toFsValue(v);
    }
    return { mapValue: { fields } };
  }
  return { stringValue: String(val) };
}
function fromFsValue(val) {
  if (!val || typeof val !== "object") return null;
  if ("nullValue" in val) return null;
  if ("booleanValue" in val) return Boolean(val.booleanValue);
  if ("integerValue" in val) return Number(val.integerValue);
  if ("doubleValue" in val) return Number(val.doubleValue);
  if ("stringValue" in val) return String(val.stringValue);
  if ("timestampValue" in val) return Date.parse(val.timestampValue) || val.timestampValue;
  if ("arrayValue" in val) {
    return Array.isArray(val.arrayValue?.values) ? val.arrayValue.values.map(fromFsValue) : [];
  }
  if ("mapValue" in val) {
    const out = {};
    const fields = val.mapValue?.fields || {};
    for (const [k, v] of Object.entries(fields)) {
      out[k] = fromFsValue(v);
    }
    return out;
  }
  return null;
}
function parseFsDoc(docJson) {
  if (!docJson || !docJson.fields) return null;
  const out = {};
  for (const [k, v] of Object.entries(docJson.fields)) {
    out[k] = fromFsValue(v);
  }
  if (typeof docJson.name === "string") {
    const segments = docJson.name.split("/");
    out._docId = segments[segments.length - 1];
  }
  return out;
}
async function fsGetDoc(accessToken, docPath) {
  const res = await fetch(`${FIRESTORE_BASE_URL}/${docPath}`, {
    method: "GET",
    headers: { Authorization: `Bearer ${accessToken}` }
  });
  if (res.status === 404) return null;
  if (!res.ok) {
    throw await buildFirestoreError(res, "firestore_read", `Firestore GET ${docPath.split("/")[0]}`);
  }
  const data = await res.json();
  return parseFsDoc(data);
}
async function fsSetDoc(accessToken, docPath, fieldsObj, mergeKeys) {
  const fields = {};
  for (const [k, v] of Object.entries(fieldsObj)) {
    if (v !== void 0) fields[k] = toFsValue(v);
  }
  const query = mergeKeys && mergeKeys.length > 0 ? "?" + mergeKeys.map((k) => `updateMask.fieldPaths=${encodeURIComponent(k)}`).join("&") : "";
  const res = await fetch(`${FIRESTORE_BASE_URL}/${docPath}${query}`, {
    method: "PATCH",
    headers: {
      Authorization: `Bearer ${accessToken}`,
      "Content-Type": "application/json"
    },
    body: JSON.stringify({ fields })
  });
  if (!res.ok) {
    throw await buildFirestoreError(res, "firestore_write", `Firestore PATCH ${docPath.split("/")[0]}`);
  }
}
async function fsRunQuery(accessToken, structuredQuery) {
  const res = await fetch(`${FIRESTORE_BASE_URL}:runQuery`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${accessToken}`,
      "Content-Type": "application/json"
    },
    body: JSON.stringify({ structuredQuery })
  });
  if (!res.ok) {
    throw await buildFirestoreError(res, "firestore_query", "Firestore runQuery");
  }
  const rows = await res.json();
  const docs = [];
  for (const row of rows) {
    if (row?.document) {
      const parsed = parseFsDoc(row.document);
      if (parsed) docs.push(parsed);
    }
  }
  return docs;
}
async function getGlobalSystemConfig(accessToken) {
  if (!accessToken) {
    return {
      globalOutboundPaused: true,
      phase: "phase_a_foundation",
      source: "fail_closed_default"
    };
  }
  try {
    const doc = await fsGetDoc(accessToken, "notification_system_config/global");
    if (!doc) {
      return {
        globalOutboundPaused: true,
        phase: "phase_a_foundation",
        source: "fail_closed_default"
      };
    }
    return {
      globalOutboundPaused: doc.globalOutboundPaused !== false,
      phase: typeof doc.phase === "string" ? doc.phase : "phase_a_foundation",
      source: "firestore"
    };
  } catch {
    return {
      globalOutboundPaused: true,
      phase: "phase_a_foundation",
      source: "fail_closed_default"
    };
  }
}
async function upsertDeviceRegistration(accessToken, params) {
  const now = Date.now();
  const tokenHash = hashToken(params.token);
  const tokenFingerprint = maskTokenFingerprint(params.token);
  const existing = await fsGetDoc(
    accessToken,
    `notification_registrations/${encodeURIComponent(params.installationId)}`
  );
  if (existing && existing.isActive === true && existing.uid && existing.uid !== params.uid && existing.tokenHash !== tokenHash) {
    throw new DeviceOwnershipError(
      "Forbidden: This installationId is currently owned by another account."
    );
  }
  const preserveUserDisabled = params.autoSync === true && existing && existing.uid === params.uid && existing.isActive === false && existing.invalidatedReason === "user_disabled_device";
  try {
    const duplicates = await fsRunQuery(accessToken, {
      from: [{ collectionId: "notification_registrations" }],
      where: {
        fieldFilter: {
          field: { fieldPath: "tokenHash" },
          op: "EQUAL",
          value: { stringValue: tokenHash }
        }
      },
      limit: 20
    });
    for (const dup of duplicates) {
      const dupId = dup.installationId || dup._docId;
      if (dupId && dupId !== params.installationId && (dup.isActive || dup.uid)) {
        await fsSetDoc(
          accessToken,
          `notification_registrations/${encodeURIComponent(dupId)}`,
          {
            uid: null,
            isActive: false,
            invalidatedReason: "reassigned_to_newer_installation",
            updatedAt: now
          },
          ["uid", "isActive", "invalidatedReason", "updatedAt"]
        );
      }
    }
  } catch {
  }
  const record = {
    installationId: params.installationId,
    uid: params.uid,
    platform: params.platform,
    token: params.token,
    tokenHash,
    tokenFingerprint,
    deviceLabel: params.deviceLabel,
    permissionStatus: params.permissionStatus,
    appVersion: params.appVersion,
    timezone: params.timezone,
    isActive: preserveUserDisabled ? false : true,
    invalidatedReason: preserveUserDisabled ? "user_disabled_device" : null,
    lastSeenAt: now,
    createdAt: typeof existing?.createdAt === "number" ? existing.createdAt : now,
    updatedAt: now
  };
  await fsSetDoc(
    accessToken,
    `notification_registrations/${encodeURIComponent(params.installationId)}`,
    record
  );
  return sanitizeRegistrationForClient(record);
}
async function unregisterDeviceRegistration(accessToken, installationId, uid, reason = "user_logout") {
  const existing = await fsGetDoc(
    accessToken,
    `notification_registrations/${encodeURIComponent(installationId)}`
  );
  if (!existing) return false;
  if (existing.uid && existing.uid !== uid) {
    throw new DeviceOwnershipError(
      "Forbidden: Cannot unregister a device installation owned by another account."
    );
  }
  const now = Date.now();
  await fsSetDoc(
    accessToken,
    `notification_registrations/${encodeURIComponent(installationId)}`,
    {
      uid: null,
      isActive: false,
      invalidatedReason: reason,
      updatedAt: now
    },
    ["uid", "isActive", "invalidatedReason", "updatedAt"]
  );
  return true;
}
async function deactivateRegistrationByServer(accessToken, installationId, reason) {
  await fsSetDoc(
    accessToken,
    `notification_registrations/${encodeURIComponent(installationId)}`,
    {
      isActive: false,
      invalidatedReason: reason,
      updatedAt: Date.now()
    },
    ["isActive", "invalidatedReason", "updatedAt"]
  );
}
async function listUserActiveDevices(accessToken, uid) {
  const docs = await fsRunQuery(accessToken, {
    from: [{ collectionId: "notification_registrations" }],
    where: {
      fieldFilter: {
        field: { fieldPath: "uid" },
        op: "EQUAL",
        value: { stringValue: uid }
      }
    },
    limit: 50
  });
  return docs.filter((d) => d.isActive === true && typeof d.installationId === "string").sort((a, b) => (Number(b.lastSeenAt) || 0) - (Number(a.lastSeenAt) || 0)).map((d) => sanitizeRegistrationForClient(d));
}
async function getOwnedActiveDeviceForTestSend(accessToken, installationId, adminUid) {
  const doc = await fsGetDoc(
    accessToken,
    `notification_registrations/${encodeURIComponent(installationId)}`
  );
  if (!doc) return null;
  if (doc.isActive !== true) return null;
  if (doc.uid !== adminUid) return null;
  if (typeof doc.token !== "string" || doc.token.length < 20) return null;
  return doc;
}
async function getUserNotificationPreferences(accessToken, uid) {
  const doc = await fsGetDoc(accessToken, `user_notification_preferences/${encodeURIComponent(uid)}`);
  if (!doc) {
    return {
      uid,
      ...DEFAULT_USER_PREFERENCES,
      updatedAt: null
    };
  }
  return {
    uid,
    masterEnabled: doc.masterEnabled !== false,
    categories: {
      ...DEFAULT_USER_PREFERENCES.categories,
      ...doc.categories && typeof doc.categories === "object" ? doc.categories : {}
    },
    preferredTimeWindow: typeof doc.preferredTimeWindow === "string" ? doc.preferredTimeWindow : DEFAULT_USER_PREFERENCES.preferredTimeWindow,
    frequency: typeof doc.frequency === "string" ? doc.frequency : DEFAULT_USER_PREFERENCES.frequency,
    quietHoursStart: typeof doc.quietHoursStart === "number" ? doc.quietHoursStart : 22,
    quietHoursEnd: typeof doc.quietHoursEnd === "number" ? doc.quietHoursEnd : 7,
    timezone: typeof doc.timezone === "string" ? doc.timezone : "Asia/Kolkata",
    updatedAt: typeof doc.updatedAt === "number" ? doc.updatedAt : null
  };
}
var ALLOWED_PREF_TOP_LEVEL_KEYS = /* @__PURE__ */ new Set([
  "uid",
  "masterEnabled",
  "categories",
  "preferredTimeWindow",
  "frequency",
  "quietHoursStart",
  "quietHoursEnd",
  "timezone",
  "updatedAt"
]);
var REQUIRED_PREF_CATEGORY_KEYS = [
  "dailyPractice",
  "streakReminders",
  "mistakeVaultRevision",
  "newPyqExamAlerts",
  "duelsChallenges",
  "productUpdates",
  "offersPromotions"
];
var ALLOWED_PREF_CATEGORY_KEYS = new Set(REQUIRED_PREF_CATEGORY_KEYS);
var ALLOWED_TIME_WINDOWS = /* @__PURE__ */ new Set(["morning_10", "evening_19", "both", "custom"]);
var ALLOWED_FREQUENCIES = /* @__PURE__ */ new Set(["daily", "3_per_week", "important_only"]);
function validateUserNotificationPreferencesPayload(uid, prefs) {
  if (!prefs || typeof prefs !== "object" || Array.isArray(prefs)) {
    throw new PreferencesValidationError("Preferences payload must be a JSON object.");
  }
  const body = prefs;
  for (const key of Object.keys(body)) {
    if (!ALLOWED_PREF_TOP_LEVEL_KEYS.has(key)) {
      throw new PreferencesValidationError(`Unsupported preference field: ${key}`);
    }
  }
  if (body.uid !== void 0 && body.uid !== uid) {
    throw new PreferencesValidationError("Preference uid must match authenticated user.");
  }
  if (typeof body.masterEnabled !== "boolean") {
    throw new PreferencesValidationError("masterEnabled must be a boolean.");
  }
  if (!body.categories || typeof body.categories !== "object" || Array.isArray(body.categories)) {
    throw new PreferencesValidationError("categories must be an object with boolean category flags.");
  }
  const rawCategories = body.categories;
  for (const key of Object.keys(rawCategories)) {
    if (!ALLOWED_PREF_CATEGORY_KEYS.has(key)) {
      throw new PreferencesValidationError(`Unsupported notification category: ${key}`);
    }
  }
  const validatedCategories = {};
  for (const key of REQUIRED_PREF_CATEGORY_KEYS) {
    if (typeof rawCategories[key] !== "boolean") {
      throw new PreferencesValidationError(`categories.${key} must be a boolean.`);
    }
    validatedCategories[key] = rawCategories[key];
  }
  if (typeof body.preferredTimeWindow !== "string" || !ALLOWED_TIME_WINDOWS.has(body.preferredTimeWindow)) {
    throw new PreferencesValidationError(
      "preferredTimeWindow must be one of: morning_10, evening_19, both, custom."
    );
  }
  if (typeof body.frequency !== "string" || !ALLOWED_FREQUENCIES.has(body.frequency)) {
    throw new PreferencesValidationError(
      "frequency must be one of: daily, 3_per_week, important_only."
    );
  }
  if (typeof body.quietHoursStart !== "number" || !Number.isInteger(body.quietHoursStart) || body.quietHoursStart < 0 || body.quietHoursStart > 23) {
    throw new PreferencesValidationError("quietHoursStart must be an integer between 0 and 23.");
  }
  if (typeof body.quietHoursEnd !== "number" || !Number.isInteger(body.quietHoursEnd) || body.quietHoursEnd < 0 || body.quietHoursEnd > 23) {
    throw new PreferencesValidationError("quietHoursEnd must be an integer between 0 and 23.");
  }
  if (typeof body.timezone !== "string") {
    throw new PreferencesValidationError("timezone must be a non-empty string (max 64 chars).");
  }
  const trimmedTz = body.timezone.trim();
  if (trimmedTz.length < 1 || trimmedTz.length > 64) {
    throw new PreferencesValidationError("timezone must be between 1 and 64 characters.");
  }
  const now = Date.now();
  return {
    uid,
    masterEnabled: body.masterEnabled,
    categories: validatedCategories,
    preferredTimeWindow: body.preferredTimeWindow,
    frequency: body.frequency,
    quietHoursStart: body.quietHoursStart,
    quietHoursEnd: body.quietHoursEnd,
    timezone: trimmedTz,
    updatedAt: now
  };
}
async function saveUserNotificationPreferences(accessToken, uid, prefs) {
  const safeDoc = validateUserNotificationPreferencesPayload(uid, prefs);
  await fsSetDoc(
    accessToken,
    `user_notification_preferences/${encodeURIComponent(uid)}`,
    safeDoc
  );
  return safeDoc;
}
async function recordAdminTestSendLog(accessToken, entry) {
  const now = Date.now();
  const safeViolations = Array.isArray(entry.fieldViolations) ? entry.fieldViolations.slice(0, 10).map((v) => ({
    field: String(v.field || "unknown").slice(0, 140),
    description: String(v.description || "").slice(0, 260)
  })) : [];
  await fsSetDoc(
    accessToken,
    `notification_logs/${encodeURIComponent(entry.testSendId)}`,
    {
      id: entry.testSendId,
      type: "admin_test_send",
      phase: "phase_a",
      title: entry.title,
      body: entry.body,
      destination: entry.destinationKey,
      channelId: entry.channelId,
      targetUid: entry.adminUid,
      targetInstallationId: entry.targetInstallationId,
      targetPlatform: entry.targetPlatform,
      targetTokenFingerprint: entry.targetTokenFingerprint,
      fcmAccepted: entry.fcmAccepted,
      fcmMessageId: entry.fcmMessageId,
      httpStatus: entry.httpStatus,
      status: entry.validateOnly ? entry.fcmAccepted ? "fcm_validate_only_passed" : "fcm_validate_only_rejected" : entry.fcmAccepted ? "fcm_accepted" : "fcm_rejected",
      classification: entry.classification,
      fcmStatus: entry.fcmStatus,
      fcmErrorCode: entry.fcmErrorCode,
      errorMessage: entry.errorMessage,
      fieldViolations: safeViolations,
      payloadMode: entry.payloadMode || "full",
      validateOnly: entry.validateOnly === true,
      isolationDiagnosis: entry.isolationDiagnosis || null,
      attempts: entry.attempts,
      sentByUid: entry.adminUid,
      sentByEmail: entry.adminEmail,
      createdAt: now
    }
  );
  const auditId = `audit_${now}_${import_crypto3.default.randomBytes(4).toString("hex")}`;
  await fsSetDoc(
    accessToken,
    `notification_audit_logs/${encodeURIComponent(auditId)}`,
    {
      id: auditId,
      action: entry.validateOnly ? "admin_test_validate_only" : "admin_test_send",
      actorUid: entry.adminUid,
      actorEmail: entry.adminEmail,
      targetUid: entry.adminUid,
      targetInstallationId: entry.targetInstallationId,
      targetPlatform: entry.targetPlatform,
      testSendId: entry.testSendId,
      fcmAccepted: entry.fcmAccepted,
      httpStatus: entry.httpStatus,
      classification: entry.classification,
      payloadMode: entry.payloadMode || "full",
      validateOnly: entry.validateOnly === true,
      globalOutboundPaused: entry.globalOutboundPausedAtSend,
      createdAt: now
    }
  );
}
async function recordNotificationOpenEvent(accessToken, event) {
  const now = Date.now();
  const eventId = `open_${now}_${import_crypto3.default.randomBytes(4).toString("hex")}`;
  await fsSetDoc(
    accessToken,
    `notification_open_events/${encodeURIComponent(eventId)}`,
    {
      id: eventId,
      notificationId: event.notificationId,
      testSendId: event.testSendId,
      uid: event.uid,
      installationId: event.installationId,
      platform: event.platform,
      destination: event.destination,
      launchMode: event.launchMode,
      openedAt: now
    }
  );
  return eventId;
}
async function listRecentAdminTestSends(accessToken, adminUid) {
  try {
    const docs = await fsRunQuery(accessToken, {
      from: [{ collectionId: "notification_logs" }],
      where: {
        fieldFilter: {
          field: { fieldPath: "sentByUid" },
          op: "EQUAL",
          value: { stringValue: adminUid }
        }
      },
      limit: 25
    });
    return docs.filter((d) => d.type === "admin_test_send").sort((a, b) => (Number(b.createdAt) || 0) - (Number(a.createdAt) || 0)).slice(0, 15);
  } catch {
    return [];
  }
}
async function listRecentAdminOpenEvents(accessToken, adminUid) {
  try {
    const docs = await fsRunQuery(accessToken, {
      from: [{ collectionId: "notification_open_events" }],
      where: {
        fieldFilter: {
          field: { fieldPath: "uid" },
          op: "EQUAL",
          value: { stringValue: adminUid }
        }
      },
      limit: 25
    });
    return docs.sort((a, b) => (Number(b.openedAt) || 0) - (Number(a.openedAt) || 0)).slice(0, 15);
  } catch {
    return [];
  }
}
async function fsDeleteDoc(accessToken, docPath) {
  const res = await fetch(`${FIRESTORE_BASE_URL}/${docPath}`, {
    method: "DELETE",
    headers: { Authorization: `Bearer ${accessToken}` }
  });
  if (res.status === 404) return;
  if (!res.ok) {
    throw await buildFirestoreError(res, "firestore_write", `Firestore DELETE ${docPath.split("/")[0]}`);
  }
}
async function fsListCollection(accessToken, collectionId, maxDocs = 1500, maskFieldPaths) {
  const results = [];
  let pageToken = "";
  while (results.length < maxDocs) {
    const pageSize = Math.min(300, maxDocs - results.length);
    const params = new URLSearchParams({ pageSize: String(pageSize) });
    if (pageToken) params.set("pageToken", pageToken);
    if (Array.isArray(maskFieldPaths)) {
      for (const fp of maskFieldPaths) {
        params.append("mask.fieldPaths", fp);
      }
    }
    const res = await fetch(`${FIRESTORE_BASE_URL}/${collectionId}?${params.toString()}`, {
      method: "GET",
      headers: { Authorization: `Bearer ${accessToken}` }
    });
    if (res.status === 404) break;
    if (!res.ok) {
      throw await buildFirestoreError(res, "firestore_read", `Firestore LIST ${collectionId}`);
    }
    const json = await res.json();
    const docs = Array.isArray(json?.documents) ? json.documents : [];
    for (const d of docs) {
      const parsed = parseFsDoc(d);
      if (parsed) results.push(parsed);
    }
    if (!json?.nextPageToken || docs.length === 0) break;
    pageToken = String(json.nextPageToken);
  }
  return results;
}
async function setGlobalOutboundPaused(accessToken, paused, actorUid, actorEmail) {
  const now = Date.now();
  await fsSetDoc(
    accessToken,
    "notification_system_config/global",
    {
      globalOutboundPaused: paused,
      phase: "phase_b_campaigns",
      updatedByUid: actorUid,
      updatedByEmail: actorEmail,
      updatedAt: now
    }
  );
  const auditId = `audit_${now}_${import_crypto3.default.randomBytes(4).toString("hex")}`;
  await fsSetDoc(accessToken, `notification_audit_logs/${encodeURIComponent(auditId)}`, {
    id: auditId,
    action: paused ? "global_outbound_paused" : "global_outbound_resumed",
    actorUid,
    actorEmail,
    globalOutboundPaused: paused,
    createdAt: now
  }).catch(() => {
  });
  return { globalOutboundPaused: paused, updatedAt: now };
}
async function listUserDevicesAll(accessToken, uid) {
  const docs = await fsRunQuery(accessToken, {
    from: [{ collectionId: "notification_registrations" }],
    where: {
      fieldFilter: {
        field: { fieldPath: "uid" },
        op: "EQUAL",
        value: { stringValue: uid }
      }
    },
    limit: 50
  });
  return docs.filter((d) => typeof d.installationId === "string").sort((a, b) => (Number(b.lastSeenAt) || 0) - (Number(a.lastSeenAt) || 0)).map((d) => sanitizeRegistrationForClient(d));
}
async function setDeviceEnabledByOwner(accessToken, installationId, uid, enabled) {
  const existing = await fsGetDoc(
    accessToken,
    `notification_registrations/${encodeURIComponent(installationId)}`
  );
  if (!existing) return null;
  if (existing.uid !== uid) {
    throw new DeviceOwnershipError(
      "Forbidden: Cannot modify notification state for a device owned by another account."
    );
  }
  const now = Date.now();
  const invalidatedReason = enabled ? null : "user_disabled_device";
  await fsSetDoc(
    accessToken,
    `notification_registrations/${encodeURIComponent(installationId)}`,
    {
      isActive: enabled,
      invalidatedReason,
      updatedAt: now
    },
    ["isActive", "invalidatedReason", "updatedAt"]
  );
  return sanitizeRegistrationForClient({
    ...existing,
    isActive: enabled,
    invalidatedReason,
    updatedAt: now
  });
}
async function listTestAllowlist(accessToken) {
  try {
    const docs = await fsListCollection(accessToken, "notification_test_allowlist", 100);
    return docs.filter((d) => typeof d.uid === "string" && d.enabled !== false).map((d) => ({
      uid: String(d.uid),
      email: typeof d.email === "string" ? d.email : "",
      displayName: typeof d.displayName === "string" ? d.displayName : "Test Account",
      note: typeof d.note === "string" ? d.note : "",
      addedByEmail: typeof d.addedByEmail === "string" ? d.addedByEmail : "",
      addedAt: Number(d.addedAt) || 0,
      enabled: d.enabled !== false
    })).sort((a, b) => b.addedAt - a.addedAt);
  } catch {
    return [];
  }
}
async function isUidInTestAllowlist(accessToken, uid) {
  const doc = await fsGetDoc(
    accessToken,
    `notification_test_allowlist/${encodeURIComponent(uid)}`
  );
  return Boolean(doc && doc.enabled !== false);
}
async function upsertTestAllowlistAccount(accessToken, entry) {
  const now = Date.now();
  const record = {
    uid: entry.uid,
    email: entry.email,
    displayName: entry.displayName,
    note: entry.note,
    addedByEmail: entry.addedByEmail,
    addedAt: now,
    enabled: true
  };
  await fsSetDoc(
    accessToken,
    `notification_test_allowlist/${encodeURIComponent(entry.uid)}`,
    record
  );
  return record;
}
async function removeTestAllowlistAccount(accessToken, uid) {
  await fsDeleteDoc(accessToken, `notification_test_allowlist/${encodeURIComponent(uid)}`);
}
function extractRealUserProfile(doc) {
  const uid = typeof doc.uid === "string" && doc.uid ? doc.uid : typeof doc._docId === "string" ? doc._docId : "";
  if (!uid) return null;
  const email = typeof doc.email === "string" ? doc.email : typeof doc.player?.email === "string" ? doc.player.email : "";
  const displayName = typeof doc.player?.name === "string" && doc.player.name.trim() ? doc.player.name.trim() : typeof doc.displayName === "string" && doc.displayName.trim() ? doc.displayName.trim() : email || uid.slice(0, 12);
  const rawExam = typeof doc.player?.targetExam === "string" ? doc.player.targetExam.trim() : typeof doc.targetExam === "string" ? doc.targetExam.trim() : "";
  const targetExam = rawExam || null;
  const streakTs = typeof doc.streak?.lastActiveTimestamp === "number" && doc.streak.lastActiveTimestamp > 0 ? doc.streak.lastActiveTimestamp : 0;
  const updatedTs = typeof doc.updatedAt === "number" && doc.updatedAt > 0 ? doc.updatedAt : 0;
  const maxActivity = Math.max(streakTs, updatedTs);
  const lastActivityAt = maxActivity > 0 ? maxActivity : null;
  return { uid, email, displayName, targetExam, lastActivityAt };
}
var USER_PROFILE_MASK_FIELDS = [
  "uid",
  "email",
  "displayName",
  "player.name",
  "player.email",
  "player.targetExam",
  "targetExam",
  "streak.lastActiveTimestamp",
  "updatedAt"
];
async function lookupUserProfiles(accessToken, queryText) {
  const clean = queryText.trim();
  if (!clean) return [];
  const direct = await fsGetDoc(accessToken, `users/${encodeURIComponent(clean)}`);
  if (direct) {
    const profile = extractRealUserProfile({ ...direct, _docId: clean });
    if (profile) return [profile];
  }
  const allUsers = await fsListCollection(accessToken, "users", 1e3, USER_PROFILE_MASK_FIELDS);
  const lower = clean.toLowerCase();
  const matches = [];
  for (const doc of allUsers) {
    const profile = extractRealUserProfile(doc);
    if (!profile) continue;
    if (profile.uid.toLowerCase() === lower || profile.email.toLowerCase().includes(lower) || profile.displayName.toLowerCase().includes(lower)) {
      matches.push(profile);
      if (matches.length >= 15) break;
    }
  }
  return matches;
}
async function listAllRegistrationsRaw(accessToken, maxDocs = 5e3) {
  const docs = await fsListCollection(accessToken, "notification_registrations", maxDocs);
  return docs.filter((d) => typeof d.installationId === "string");
}
async function getRegistryDiagnosticsSummary(accessToken) {
  const [allRegs, allowlist, legacyDocs] = await Promise.all([
    listAllRegistrationsRaw(accessToken, 5e3).catch(() => []),
    listTestAllowlist(accessToken).catch(() => []),
    fsListCollection(accessToken, "push_tokens", 500, ["updatedAt"]).catch(() => null)
  ]);
  const activeUsers = /* @__PURE__ */ new Set();
  const allUsers = /* @__PURE__ */ new Set();
  let activeAndroid = 0;
  let activeWeb = 0;
  let userDisabled = 0;
  let invalidated = 0;
  let loggedOutOrOther = 0;
  for (const reg of allRegs) {
    if (typeof reg.uid === "string" && reg.uid) {
      allUsers.add(reg.uid);
    }
    const isValidActive = reg.isActive === true && typeof reg.uid === "string" && reg.uid.length > 0 && typeof reg.token === "string" && reg.token.length >= 20;
    if (isValidActive) {
      activeUsers.add(reg.uid);
      if (reg.platform === "android_native") activeAndroid += 1;
      else activeWeb += 1;
    } else {
      const reason = String(reg.invalidatedReason || "");
      if (reason === "user_disabled_device") {
        userDisabled += 1;
      } else if (reason === "unregistered_token" || reason === "invalid_registration_token" || reason === "sender_id_mismatch") {
        invalidated += 1;
      } else {
        loggedOutOrOther += 1;
      }
    }
  }
  return {
    totalKnownRegisteredUsers: activeUsers.size,
    totalUsersWithAnyRegistration: allUsers.size,
    totalKnownRegistrations: allRegs.length,
    activeRegistrations: {
      total: activeAndroid + activeWeb,
      android: activeAndroid,
      web: activeWeb
    },
    inactiveRegistrations: {
      total: userDisabled + invalidated + loggedOutOrOther,
      userDisabled,
      invalidated,
      loggedOutOrOther
    },
    allowlistedTestAccounts: allowlist.length,
    legacyPushTokensCount: Array.isArray(legacyDocs) ? legacyDocs.length : null
  };
}
async function listAllUserProfilesMap(accessToken, maxDocs = 5e3) {
  const docs = await fsListCollection(accessToken, "users", maxDocs, USER_PROFILE_MASK_FIELDS);
  const map = /* @__PURE__ */ new Map();
  for (const doc of docs) {
    const profile = extractRealUserProfile(doc);
    if (profile) {
      map.set(profile.uid, profile);
    }
  }
  return map;
}
async function listAllUserPreferencesMap(accessToken, maxDocs = 5e3) {
  const docs = await fsListCollection(accessToken, "user_notification_preferences", maxDocs);
  const map = /* @__PURE__ */ new Map();
  for (const doc of docs) {
    const uid = typeof doc.uid === "string" && doc.uid ? doc.uid : doc._docId;
    if (uid) {
      map.set(uid, doc);
    }
  }
  return map;
}
async function listAllUserDeliveryStatsMap(accessToken, maxDocs = 5e3) {
  try {
    const docs = await fsListCollection(accessToken, "notification_user_delivery_stats", maxDocs);
    const map = /* @__PURE__ */ new Map();
    for (const doc of docs) {
      const uid = typeof doc.uid === "string" && doc.uid ? doc.uid : doc._docId;
      const arr = Array.isArray(doc.sentTimestamps) ? doc.sentTimestamps.filter((v) => typeof v === "number" && Number.isFinite(v)) : [];
      if (uid) map.set(uid, arr);
    }
    return map;
  } catch {
    return /* @__PURE__ */ new Map();
  }
}
async function fsBatchCommitUpdates(accessToken, items) {
  if (items.length === 0) return 0;
  let committed = 0;
  const chunkSize = 400;
  for (let i = 0; i < items.length; i += chunkSize) {
    const chunk = items.slice(i, i + chunkSize);
    const writes = chunk.map((item) => {
      const fields = {};
      for (const [k, v] of Object.entries(item.fieldsObj)) {
        if (v !== void 0) fields[k] = toFsValue(v);
      }
      return {
        update: {
          name: `${FIRESTORE_DOC_RESOURCE_PREFIX}/${item.docPath}`,
          fields
        }
      };
    });
    const res = await fetch(`${FIRESTORE_BASE_URL}:commit`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${accessToken}`,
        "Content-Type": "application/json"
      },
      body: JSON.stringify({ writes })
    });
    if (!res.ok) {
      throw await buildFirestoreError(res, "firestore_write", "Firestore batch :commit");
    }
    committed += chunk.length;
  }
  return committed;
}
async function batchRecordUserNonEssentialPushes(accessToken, entries, timestampMs) {
  if (entries.length === 0) return;
  const cutoff = timestampMs - 14 * 24 * 60 * 60 * 1e3;
  const items = entries.map((entry) => {
    const pruned = entry.existingTimestamps.filter((ts) => typeof ts === "number" && ts >= cutoff).concat(timestampMs).slice(-30);
    return {
      docPath: `notification_user_delivery_stats/${encodeURIComponent(entry.uid)}`,
      fieldsObj: {
        uid: entry.uid,
        sentTimestamps: pruned,
        lastSentAt: timestampMs,
        updatedAt: timestampMs
      }
    };
  });
  await fsBatchCommitUpdates(accessToken, items);
}
async function batchUpsertUserInboxEntries(accessToken, uids, template) {
  if (uids.length === 0) return 0;
  const uniqueUids = Array.from(new Set(uids));
  const items = uniqueUids.map((uid) => {
    const inboxId = `${uid}__${template.campaignId}`;
    return {
      docPath: `notification_inbox/${encodeURIComponent(inboxId)}`,
      fieldsObj: {
        id: inboxId,
        uid,
        campaignId: template.campaignId,
        title: template.title,
        body: template.body,
        category: template.category,
        destination: template.destination,
        destinationPath: template.destinationPath,
        source: template.source,
        createdAt: template.createdAt,
        isRead: false,
        readAt: null
      }
    };
  });
  return fsBatchCommitUpdates(accessToken, items);
}
async function listUserInbox(accessToken, uid, pageSize = 20, cursorCreatedAt) {
  const safeLimit = Math.min(Math.max(1, pageSize), 50);
  const docs = await fsRunQuery(accessToken, {
    from: [{ collectionId: "notification_inbox" }],
    where: {
      fieldFilter: {
        field: { fieldPath: "uid" },
        op: "EQUAL",
        value: { stringValue: uid }
      }
    },
    limit: 200
  });
  const allSorted = docs.filter((d) => typeof d.id === "string" && typeof d.title === "string").map((d) => ({
    id: String(d.id),
    uid: String(d.uid),
    campaignId: String(d.campaignId || ""),
    title: String(d.title),
    body: String(d.body || ""),
    category: String(d.category || "important_updates"),
    destination: String(d.destination || "arena"),
    destinationPath: String(d.destinationPath || "/1v1"),
    source: d.source === "test_campaign" ? "test_campaign" : "campaign",
    createdAt: Number(d.createdAt) || 0,
    isRead: d.isRead === true,
    readAt: typeof d.readAt === "number" ? d.readAt : null
  })).sort((a, b) => b.createdAt - a.createdAt);
  const unreadCount = allSorted.filter((item) => !item.isRead).length;
  const filtered = typeof cursorCreatedAt === "number" && cursorCreatedAt > 0 ? allSorted.filter((item) => item.createdAt < cursorCreatedAt) : allSorted;
  const pageItems = filtered.slice(0, safeLimit);
  const hasMore = filtered.length > safeLimit;
  const nextCursor = hasMore && pageItems.length > 0 ? pageItems[pageItems.length - 1].createdAt : null;
  return { items: pageItems, unreadCount, hasMore, nextCursor };
}
async function markInboxEntryRead(accessToken, uid, inboxId) {
  const existing = await fsGetDoc(
    accessToken,
    `notification_inbox/${encodeURIComponent(inboxId)}`
  );
  if (!existing) return false;
  if (existing.uid !== uid) {
    throw new DeviceOwnershipError("Forbidden: Cannot update another user inbox entry.");
  }
  if (existing.isRead === true) return true;
  await fsSetDoc(
    accessToken,
    `notification_inbox/${encodeURIComponent(inboxId)}`,
    { isRead: true, readAt: Date.now() },
    ["isRead", "readAt"]
  );
  return true;
}
async function markAllInboxRead(accessToken, uid) {
  const docs = await fsRunQuery(accessToken, {
    from: [{ collectionId: "notification_inbox" }],
    where: {
      fieldFilter: {
        field: { fieldPath: "uid" },
        op: "EQUAL",
        value: { stringValue: uid }
      }
    },
    limit: 200
  });
  const unread = docs.filter((d) => d.isRead !== true && typeof d.id === "string");
  const now = Date.now();
  await Promise.all(
    unread.map(
      (d) => fsSetDoc(
        accessToken,
        `notification_inbox/${encodeURIComponent(d.id)}`,
        { isRead: true, readAt: now },
        ["isRead", "readAt"]
      ).catch(() => {
      })
    )
  );
  return unread.length;
}
async function deleteInboxEntry(accessToken, uid, inboxId) {
  const docPath = `notification_inbox/${encodeURIComponent(inboxId)}`;
  const existing = await fsGetDoc(accessToken, docPath);
  if (!existing) return false;
  if (existing.uid !== uid) {
    throw new DeviceOwnershipError("Forbidden: Cannot delete another user inbox entry.");
  }
  await fsDeleteDoc(accessToken, docPath);
  return true;
}
async function saveNotificationCampaign(accessToken, campaign) {
  await fsSetDoc(
    accessToken,
    `notification_campaigns/${encodeURIComponent(campaign.id)}`,
    campaign
  );
}
async function getNotificationCampaign(accessToken, campaignId) {
  const doc = await fsGetDoc(
    accessToken,
    `notification_campaigns/${encodeURIComponent(campaignId)}`
  );
  return doc ? doc : null;
}
async function findCampaignByIdempotencyKey(accessToken, idempotencyKey) {
  if (!idempotencyKey) return null;
  try {
    const docs = await fsRunQuery(accessToken, {
      from: [{ collectionId: "notification_campaigns" }],
      where: {
        fieldFilter: {
          field: { fieldPath: "idempotencyKey" },
          op: "EQUAL",
          value: { stringValue: idempotencyKey }
        }
      },
      limit: 1
    });
    return docs.length > 0 ? docs[0] : null;
  } catch {
    return null;
  }
}
async function listNotificationCampaigns(accessToken, maxItems = 35) {
  try {
    const docs = await fsListCollection(accessToken, "notification_campaigns", 150);
    return docs.filter((d) => typeof d.id === "string" && typeof d.title === "string").sort((a, b) => (Number(b.updatedAt) || Number(b.createdAt) || 0) - (Number(a.updatedAt) || Number(a.createdAt) || 0)).slice(0, maxItems);
  } catch {
    return [];
  }
}
async function incrementCampaignOpenCount(accessToken, campaignId) {
  if (!campaignId || !campaignId.startsWith("camp_")) return;
  try {
    const existing = await fsGetDoc(
      accessToken,
      `notification_campaigns/${encodeURIComponent(campaignId)}`
    );
    if (!existing || !existing.metrics) return;
    const nextOpens = (Number(existing.metrics.openEvents) || 0) + 1;
    await fsSetDoc(
      accessToken,
      `notification_campaigns/${encodeURIComponent(campaignId)}`,
      {
        metrics: {
          ...existing.metrics,
          openEvents: nextOpens
        },
        updatedAt: Date.now()
      },
      ["metrics", "updatedAt"]
    );
  } catch {
  }
}
async function recordCampaignAuditLog(accessToken, entry) {
  const now = Date.now();
  const auditId = `audit_${now}_${import_crypto3.default.randomBytes(4).toString("hex")}`;
  await fsSetDoc(accessToken, `notification_audit_logs/${encodeURIComponent(auditId)}`, {
    id: auditId,
    ...entry,
    createdAt: now
  });
}

// lib/notifications/targeting.ts
function matchExamFamily(targetExam, family) {
  if (typeof targetExam !== "string") return false;
  const trimmed = targetExam.trim();
  if (!trimmed) return false;
  switch (family) {
    case "ssc":
      return /\bssc\b/i.test(trimmed);
    case "banking":
      return /\b(bank|banking|sbi|ibps|rbi|nabard|sebi|lic)\b/i.test(trimmed);
    case "defence":
      return /\b(cds|nda|afcat|capf|defence|defense)\b/i.test(trimmed);
    case "dsssb":
      return /\bdsssb\b/i.test(trimmed);
    default:
      return false;
  }
}
function isUserVerifiedInactive(lastActivityAt, nowMs, thresholdDays = 7) {
  if (typeof lastActivityAt !== "number" || !Number.isFinite(lastActivityAt) || lastActivityAt <= 0) {
    return false;
  }
  const thresholdMs = thresholdDays * 24 * 60 * 60 * 1e3;
  return nowMs - lastActivityAt >= thresholdMs;
}
function getLocalHourInTimezone(nowMs, timezone) {
  const tz = typeof timezone === "string" && timezone.trim() ? timezone.trim() : "Asia/Kolkata";
  try {
    const formatted = new Intl.DateTimeFormat("en-US", {
      timeZone: tz,
      hour: "numeric",
      hour12: false
    }).format(new Date(nowMs));
    const parsed = Number.parseInt(formatted, 10);
    if (Number.isFinite(parsed)) {
      return parsed === 24 ? 0 : parsed % 24;
    }
  } catch {
  }
  const istDate = new Date(nowMs + 330 * 60 * 1e3);
  return istDate.getUTCHours();
}
function isWithinQuietHours(nowMs, quietHoursStart, quietHoursEnd, timezone) {
  const start = Number.isInteger(quietHoursStart) ? quietHoursStart : 22;
  const end = Number.isInteger(quietHoursEnd) ? quietHoursEnd : 7;
  if (start === end) return false;
  const hour = getLocalHourInTimezone(nowMs, timezone);
  if (start > end) {
    return hour >= start || hour < end;
  }
  return hour >= start && hour < end;
}
function evaluateAntiSpamPolicy(params) {
  const catSpec = NOTIFICATION_CATEGORIES[params.category] || NOTIFICATION_CATEGORIES.important_updates;
  const prefs = {
    uid: params.prefs?.uid || "",
    masterEnabled: params.prefs?.masterEnabled !== void 0 ? params.prefs.masterEnabled : DEFAULT_USER_PREFERENCES.masterEnabled,
    categories: {
      ...DEFAULT_USER_PREFERENCES.categories,
      ...params.prefs?.categories || {}
    },
    preferredTimeWindow: params.prefs?.preferredTimeWindow || DEFAULT_USER_PREFERENCES.preferredTimeWindow,
    frequency: params.prefs?.frequency || DEFAULT_USER_PREFERENCES.frequency,
    quietHoursStart: typeof params.prefs?.quietHoursStart === "number" ? params.prefs.quietHoursStart : DEFAULT_USER_PREFERENCES.quietHoursStart,
    quietHoursEnd: typeof params.prefs?.quietHoursEnd === "number" ? params.prefs.quietHoursEnd : DEFAULT_USER_PREFERENCES.quietHoursEnd,
    timezone: params.prefs?.timezone || DEFAULT_USER_PREFERENCES.timezone
  };
  if (!prefs.masterEnabled) {
    return {
      inboxAllowed: catSpec.isEssential,
      pushAllowed: false,
      suppressionReason: "master_disabled"
    };
  }
  const categoryEnabled = prefs.categories[catSpec.preferenceKey] === true;
  if (!categoryEnabled) {
    return {
      inboxAllowed: false,
      pushAllowed: false,
      suppressionReason: "category_opted_out"
    };
  }
  if (catSpec.isEssential) {
    return {
      inboxAllowed: true,
      pushAllowed: true,
      suppressionReason: null
    };
  }
  if (params.bypassQuietAndCapsForAdminTest) {
    return {
      inboxAllowed: true,
      pushAllowed: true,
      suppressionReason: null
    };
  }
  if (prefs.frequency === "important_only") {
    return {
      inboxAllowed: true,
      pushAllowed: false,
      suppressionReason: "frequency_important_only"
    };
  }
  if (isWithinQuietHours(params.nowMs, prefs.quietHoursStart, prefs.quietHoursEnd, prefs.timezone)) {
    return {
      inboxAllowed: true,
      pushAllowed: false,
      suppressionReason: "quiet_hours"
    };
  }
  const dayMs = 24 * 60 * 60 * 1e3;
  const weekMs = 7 * dayMs;
  const recent24h = params.recentNonEssentialPushTimestamps.filter(
    (ts) => typeof ts === "number" && params.nowMs - ts < dayMs && ts <= params.nowMs
  );
  const recent7d = params.recentNonEssentialPushTimestamps.filter(
    (ts) => typeof ts === "number" && params.nowMs - ts < weekMs && ts <= params.nowMs
  );
  if (recent24h.length >= 1) {
    return {
      inboxAllowed: true,
      pushAllowed: false,
      suppressionReason: "daily_cap_reached"
    };
  }
  const weeklyLimit = prefs.frequency === "daily" ? 7 : 3;
  if (recent7d.length >= weeklyLimit) {
    return {
      inboxAllowed: true,
      pushAllowed: false,
      suppressionReason: "weekly_cap_reached"
    };
  }
  return {
    inboxAllowed: true,
    pushAllowed: true,
    suppressionReason: null
  };
}
function deviceMatchesPlatformFilter(platform, platformFilter) {
  if (platformFilter === "android") return platform === "android_native";
  if (platformFilter === "web") return platform !== "android_native";
  return true;
}
function deduplicateDevices(devices) {
  const sorted = [...devices].sort((a, b) => (Number(b.lastSeenAt) || 0) - (Number(a.lastSeenAt) || 0));
  const seenTokens = /* @__PURE__ */ new Set();
  const seenInstallations = /* @__PURE__ */ new Set();
  const unique = [];
  for (const dev of sorted) {
    if (!dev.isActive || !dev.uid || typeof dev.token !== "string" || dev.token.length < 20) {
      continue;
    }
    const tokenKey = dev.tokenHash || dev.token;
    if (seenTokens.has(tokenKey) || seenInstallations.has(dev.installationId)) {
      continue;
    }
    seenTokens.add(tokenKey);
    seenInstallations.add(dev.installationId);
    unique.push(dev);
  }
  return unique;
}
function userMatchesAudienceSegment(audience, profile, hasActiveAndroid, hasActiveWeb, nowMs) {
  switch (audience) {
    case "all_opted_in":
      return true;
    case "all_android":
      return hasActiveAndroid;
    case "all_web":
      return hasActiveWeb;
    case "exam_ssc":
      return matchExamFamily(profile?.targetExam, "ssc");
    case "exam_banking":
      return matchExamFamily(profile?.targetExam, "banking");
    case "exam_defence":
      return matchExamFamily(profile?.targetExam, "defence");
    case "exam_dsssb":
      return matchExamFamily(profile?.targetExam, "dsssb");
    case "inactive_7d":
      return isUserVerifiedInactive(profile?.lastActivityAt, nowMs, 7);
    default:
      return false;
  }
}

// lib/notifications/campaigns.ts
var CampaignDispatchError = class extends Error {
  constructor(statusCode, code, message) {
    super(message);
    this.name = "CampaignDispatchError";
    this.statusCode = statusCode;
    this.code = code;
  }
};
var inFlightIdempotencyKeys = /* @__PURE__ */ new Set();
async function runInBatches(items, batchSize, worker) {
  const results = [];
  for (let i = 0; i < items.length; i += batchSize) {
    const slice = items.slice(i, i + batchSize);
    const chunk = await Promise.all(slice.map(worker));
    results.push(...chunk);
  }
  return results;
}
function normalizePlatformFilter(raw) {
  if (raw === "android" || raw === "web" || raw === "both") return raw;
  return "both";
}
function addReasonCount(map, reason, count = 1) {
  if (count <= 0) return;
  map[reason] = (map[reason] || 0) + count;
}
function isValidActiveRegistration(reg) {
  return reg.isActive === true && typeof reg.uid === "string" && reg.uid.length > 0 && typeof reg.token === "string" && reg.token.length >= 20;
}
function classifyInactiveDeviceReason(reg) {
  const reason = String(reg.invalidatedReason || "");
  if (reason === "user_disabled_device") return "user_disabled_device";
  if (reason === "unregistered_token" || reason === "invalid_registration_token" || reason === "sender_id_mismatch") {
    return "invalidated_or_unregistered";
  }
  return "logged_out_or_inactive";
}
function computeRegistrySnapshot(allRegs) {
  const activeByUid = /* @__PURE__ */ new Map();
  const inactiveByUid = /* @__PURE__ */ new Map();
  for (const reg of allRegs) {
    if (isValidActiveRegistration(reg)) {
      const uid = reg.uid;
      const list = activeByUid.get(uid) || [];
      list.push(reg);
      activeByUid.set(uid, list);
    } else if (typeof reg.uid === "string" && reg.uid.length > 0) {
      const list = inactiveByUid.get(reg.uid) || [];
      list.push(reg);
      inactiveByUid.set(reg.uid, list);
    }
  }
  return {
    totalKnownRegisteredUsers: activeByUid.size,
    totalKnownRegistrations: allRegs.length,
    activeByUid,
    inactiveByUid
  };
}
function buildZeroSendReason(params) {
  if (params.pushEligibleDevices > 0) return null;
  if (params.blockedReason) return params.blockedReason;
  const parts = [];
  const u = params.excludedUsersByReason;
  const d = params.excludedDevicesByReason;
  if (u.master_disabled) parts.push(`${u.master_disabled} user(s) disabled all notifications`);
  if (u.category_opted_out) parts.push(`${u.category_opted_out} user(s) opted out of this category`);
  if (u.quiet_hours) parts.push(`${u.quiet_hours} user(s) in quiet hours (10 PM\u20137 AM IST)`);
  if (u.daily_cap_reached) parts.push(`${u.daily_cap_reached} user(s) reached daily frequency cap`);
  if (u.weekly_cap_reached) parts.push(`${u.weekly_cap_reached} user(s) reached weekly frequency cap`);
  if (u.frequency_important_only) {
    parts.push(`${u.frequency_important_only} user(s) set frequency to Important Updates Only`);
  }
  if (d.user_disabled_device) parts.push(`${d.user_disabled_device} device(s) disabled by user`);
  if (d.invalidated_or_unregistered) {
    parts.push(`${d.invalidated_or_unregistered} device(s) had invalidated/unregistered tokens`);
  }
  if (d.platform_filter_mismatch) {
    parts.push(`${d.platform_filter_mismatch} active device(s) excluded by platform filter (${params.platformFilter})`);
  }
  if (u.no_active_registered_device) {
    parts.push(
      `${u.no_active_registered_device} targeted user(s) have no active registered push device (open VocabClash on target device and tap Enable Reminders on This Device)`
    );
  }
  if (parts.length > 0) {
    return `0 push-eligible devices: ${parts.join("; ")}.`;
  }
  if (params.audienceType === "allowlisted_test_users") {
    return "0 push-eligible devices across allowlisted test accounts. Verify each test account has enabled reminders on at least one device.";
  }
  return "0 push-eligible devices matched this audience, platform filter, and preference policy.";
}
async function resolveCampaignAudience(accessToken, params) {
  const nowMs = params.nowMs ?? Date.now();
  const audienceSpec = AUDIENCE_SPECS[params.audienceType];
  if (!audienceSpec) {
    throw new CampaignDispatchError(400, "INVALID_AUDIENCE", "Unsupported notification audience.");
  }
  const effectivePlatformFilter = audienceSpec.forcedPlatformFilter || params.platformFilter || "both";
  const [systemConfig, allRegsRaw] = await Promise.all([
    getGlobalSystemConfig(accessToken),
    listAllRegistrationsRaw(accessToken, 5e3)
  ]);
  const registry = computeRegistrySnapshot(allRegsRaw);
  const excludedUsersByReason = {};
  const excludedDevicesByReason = {};
  if (params.audienceType === "my_test_device") {
    const diagnosticMode = params.bypassQuietAndCapsForAdminTest !== false;
    const installId = (params.targetInstallationId || "").trim();
    if (!installId) {
      const blockedReason2 = "Select one of your registered admin test devices first.";
      return {
        audienceType: params.audienceType,
        scope: "test",
        platformFilter: effectivePlatformFilter,
        globalOutboundPaused: systemConfig.globalOutboundPaused,
        allowedWhilePaused: true,
        blockedReason: blockedReason2,
        totalKnownRegisteredUsers: registry.totalKnownRegisteredUsers,
        totalKnownRegistrations: registry.totalKnownRegistrations,
        eligibleUsers: 0,
        eligibleDevices: 0,
        pushEligibleDevices: 0,
        suppressedOptOut: 0,
        suppressedQuietOrCap: 0,
        excludedUsersByReason,
        excludedDevicesByReason,
        diagnosticMode,
        zeroSendReason: blockedReason2,
        platformBreakdown: { android: 0, web: 0 },
        inboxRecipientUids: [],
        pushTargets: []
      };
    }
    const ownedDevice = await getOwnedActiveDeviceForTestSend(
      accessToken,
      installId,
      params.adminUid
    );
    if (!ownedDevice) {
      addReasonCount(excludedDevicesByReason, "selected_device_inactive_or_unowned");
      const blockedReason2 = "Selected test device is not active or does not belong to your verified admin account.";
      return {
        audienceType: params.audienceType,
        scope: "test",
        platformFilter: effectivePlatformFilter,
        globalOutboundPaused: systemConfig.globalOutboundPaused,
        allowedWhilePaused: true,
        blockedReason: blockedReason2,
        totalKnownRegisteredUsers: registry.totalKnownRegisteredUsers,
        totalKnownRegistrations: registry.totalKnownRegistrations,
        eligibleUsers: 0,
        eligibleDevices: 0,
        pushEligibleDevices: 0,
        suppressedOptOut: 0,
        suppressedQuietOrCap: 0,
        excludedUsersByReason,
        excludedDevicesByReason,
        diagnosticMode,
        zeroSendReason: blockedReason2,
        platformBreakdown: { android: 0, web: 0 },
        inboxRecipientUids: [],
        pushTargets: []
      };
    }
    const prefs = await getUserNotificationPreferences(
      accessToken,
      params.adminUid
    );
    const evalResult = evaluateAntiSpamPolicy({
      prefs,
      category: params.category,
      recentNonEssentialPushTimestamps: [],
      nowMs,
      bypassQuietAndCapsForAdminTest: diagnosticMode
    });
    const matchesPlatform = deviceMatchesPlatformFilter(
      ownedDevice.platform,
      effectivePlatformFilter
    );
    if (!matchesPlatform) {
      addReasonCount(excludedDevicesByReason, "platform_filter_mismatch");
    }
    if (evalResult.suppressionReason) {
      addReasonCount(excludedUsersByReason, evalResult.suppressionReason);
      if (matchesPlatform) {
        addReasonCount(excludedDevicesByReason, evalResult.suppressionReason);
      }
    }
    const pushTargets2 = evalResult.pushAllowed && matchesPlatform ? [{ uid: params.adminUid, device: ownedDevice, recentTimestamps: [] }] : [];
    const inboxRecipientUids2 = evalResult.inboxAllowed ? [params.adminUid] : [];
    return {
      audienceType: params.audienceType,
      scope: "test",
      platformFilter: effectivePlatformFilter,
      globalOutboundPaused: systemConfig.globalOutboundPaused,
      allowedWhilePaused: true,
      blockedReason: null,
      totalKnownRegisteredUsers: registry.totalKnownRegisteredUsers,
      totalKnownRegistrations: registry.totalKnownRegistrations,
      eligibleUsers: inboxRecipientUids2.length,
      eligibleDevices: matchesPlatform ? 1 : 0,
      pushEligibleDevices: pushTargets2.length,
      suppressedOptOut: evalResult.suppressionReason === "master_disabled" || evalResult.suppressionReason === "category_opted_out" ? 1 : 0,
      suppressedQuietOrCap: evalResult.suppressionReason === "quiet_hours" || evalResult.suppressionReason === "daily_cap_reached" || evalResult.suppressionReason === "weekly_cap_reached" || evalResult.suppressionReason === "frequency_important_only" ? 1 : 0,
      excludedUsersByReason,
      excludedDevicesByReason,
      diagnosticMode,
      zeroSendReason: buildZeroSendReason({
        pushEligibleDevices: pushTargets2.length,
        blockedReason: null,
        excludedUsersByReason,
        excludedDevicesByReason,
        audienceType: params.audienceType,
        platformFilter: effectivePlatformFilter
      }),
      platformBreakdown: {
        android: pushTargets2.filter((t) => t.device.platform === "android_native").length,
        web: pushTargets2.filter((t) => t.device.platform !== "android_native").length
      },
      inboxRecipientUids: inboxRecipientUids2,
      pushTargets: pushTargets2
    };
  }
  if (params.audienceType === "all_admin_devices") {
    const diagnosticMode = params.bypassQuietAndCapsForAdminTest !== false;
    const rawActive = registry.activeByUid.get(params.adminUid) || [];
    const rawInactive = registry.inactiveByUid.get(params.adminUid) || [];
    const prefs = await getUserNotificationPreferences(
      accessToken,
      params.adminUid
    );
    for (const inact of rawInactive) {
      addReasonCount(excludedDevicesByReason, classifyInactiveDeviceReason(inact));
    }
    const dedupedActive = deduplicateDevices(rawActive);
    const dedupDropped = rawActive.length - dedupedActive.length;
    if (dedupDropped > 0) {
      addReasonCount(excludedDevicesByReason, "duplicate_token_deduped", dedupDropped);
    }
    const filtered = dedupedActive.filter(
      (d) => deviceMatchesPlatformFilter(d.platform, effectivePlatformFilter)
    );
    const platformExcluded = dedupedActive.length - filtered.length;
    if (platformExcluded > 0) {
      addReasonCount(excludedDevicesByReason, "platform_filter_mismatch", platformExcluded);
    }
    const evalResult = evaluateAntiSpamPolicy({
      prefs,
      category: params.category,
      recentNonEssentialPushTimestamps: [],
      nowMs,
      bypassQuietAndCapsForAdminTest: diagnosticMode
    });
    if (evalResult.suppressionReason) {
      addReasonCount(excludedUsersByReason, evalResult.suppressionReason);
      if (filtered.length > 0) {
        addReasonCount(excludedDevicesByReason, evalResult.suppressionReason, filtered.length);
      }
    } else if (filtered.length === 0) {
      addReasonCount(excludedUsersByReason, "no_active_registered_device");
    }
    const inboxRecipientUids2 = evalResult.inboxAllowed ? [params.adminUid] : [];
    const pushTargets2 = evalResult.pushAllowed ? filtered.map((device) => ({ uid: params.adminUid, device, recentTimestamps: [] })) : [];
    return {
      audienceType: params.audienceType,
      scope: "test",
      platformFilter: effectivePlatformFilter,
      globalOutboundPaused: systemConfig.globalOutboundPaused,
      allowedWhilePaused: true,
      blockedReason: null,
      totalKnownRegisteredUsers: registry.totalKnownRegisteredUsers,
      totalKnownRegistrations: registry.totalKnownRegistrations,
      eligibleUsers: inboxRecipientUids2.length,
      eligibleDevices: filtered.length,
      pushEligibleDevices: pushTargets2.length,
      suppressedOptOut: evalResult.suppressionReason === "master_disabled" || evalResult.suppressionReason === "category_opted_out" ? 1 : 0,
      suppressedQuietOrCap: evalResult.suppressionReason === "quiet_hours" || evalResult.suppressionReason === "daily_cap_reached" || evalResult.suppressionReason === "weekly_cap_reached" || evalResult.suppressionReason === "frequency_important_only" ? 1 : 0,
      excludedUsersByReason,
      excludedDevicesByReason,
      diagnosticMode,
      zeroSendReason: buildZeroSendReason({
        pushEligibleDevices: pushTargets2.length,
        blockedReason: null,
        excludedUsersByReason,
        excludedDevicesByReason,
        audienceType: params.audienceType,
        platformFilter: effectivePlatformFilter
      }),
      platformBreakdown: {
        android: pushTargets2.filter((t) => t.device.platform === "android_native").length,
        web: pushTargets2.filter((t) => t.device.platform !== "android_native").length
      },
      inboxRecipientUids: inboxRecipientUids2,
      pushTargets: pushTargets2
    };
  }
  if (params.audienceType === "allowlisted_test_users") {
    const diagnosticMode = params.bypassQuietAndCapsForAdminTest !== false;
    const [allowlist, prefsMap2, deliveryStatsMap2] = await Promise.all([
      listTestAllowlist(accessToken),
      listAllUserPreferencesMap(accessToken, 2500),
      listAllUserDeliveryStatsMap(accessToken, 2500)
    ]);
    if (allowlist.length === 0) {
      const blockedReason2 = "No test accounts are currently in the Test Account Allowlist. Add a test receiver account in the History & Allowlist tab first.";
      return {
        audienceType: params.audienceType,
        scope: "test",
        platformFilter: effectivePlatformFilter,
        globalOutboundPaused: systemConfig.globalOutboundPaused,
        allowedWhilePaused: true,
        blockedReason: blockedReason2,
        totalKnownRegisteredUsers: registry.totalKnownRegisteredUsers,
        totalKnownRegistrations: registry.totalKnownRegistrations,
        eligibleUsers: 0,
        eligibleDevices: 0,
        pushEligibleDevices: 0,
        suppressedOptOut: 0,
        suppressedQuietOrCap: 0,
        excludedUsersByReason,
        excludedDevicesByReason,
        diagnosticMode,
        zeroSendReason: blockedReason2,
        platformBreakdown: { android: 0, web: 0 },
        inboxRecipientUids: [],
        pushTargets: []
      };
    }
    const inboxRecipientUids2 = [];
    const pushTargets2 = [];
    let eligibleDevices2 = 0;
    let suppressedOptOut2 = 0;
    let suppressedQuietOrCap2 = 0;
    for (const acc of allowlist) {
      const uid = acc.uid;
      const rawActive = registry.activeByUid.get(uid) || [];
      const rawInactive = registry.inactiveByUid.get(uid) || [];
      for (const inact of rawInactive) {
        addReasonCount(excludedDevicesByReason, classifyInactiveDeviceReason(inact));
      }
      const dedupedActive = deduplicateDevices(rawActive);
      const dedupDropped = rawActive.length - dedupedActive.length;
      if (dedupDropped > 0) {
        addReasonCount(excludedDevicesByReason, "duplicate_token_deduped", dedupDropped);
      }
      const filtered = dedupedActive.filter(
        (d) => deviceMatchesPlatformFilter(d.platform, effectivePlatformFilter)
      );
      const platformExcluded = dedupedActive.length - filtered.length;
      if (platformExcluded > 0) {
        addReasonCount(excludedDevicesByReason, "platform_filter_mismatch", platformExcluded);
      }
      const prefs = prefsMap2.get(uid) || null;
      const recentTimestamps = deliveryStatsMap2.get(uid) || [];
      const evalResult = evaluateAntiSpamPolicy({
        prefs,
        category: params.category,
        recentNonEssentialPushTimestamps: recentTimestamps,
        nowMs,
        bypassQuietAndCapsForAdminTest: diagnosticMode
      });
      if (evalResult.suppressionReason === "master_disabled" || evalResult.suppressionReason === "category_opted_out") {
        suppressedOptOut2 += 1;
        addReasonCount(excludedUsersByReason, evalResult.suppressionReason);
        if (filtered.length > 0) {
          addReasonCount(excludedDevicesByReason, evalResult.suppressionReason, filtered.length);
        }
      } else if (evalResult.suppressionReason === "quiet_hours" || evalResult.suppressionReason === "daily_cap_reached" || evalResult.suppressionReason === "weekly_cap_reached" || evalResult.suppressionReason === "frequency_important_only") {
        suppressedQuietOrCap2 += 1;
        addReasonCount(excludedUsersByReason, evalResult.suppressionReason);
        if (filtered.length > 0) {
          addReasonCount(excludedDevicesByReason, evalResult.suppressionReason, filtered.length);
        }
      } else if (filtered.length === 0) {
        addReasonCount(excludedUsersByReason, "no_active_registered_device");
      }
      if (evalResult.inboxAllowed) {
        inboxRecipientUids2.push(uid);
        eligibleDevices2 += filtered.length;
      }
      if (evalResult.pushAllowed) {
        for (const device of filtered) {
          pushTargets2.push({ uid, device, recentTimestamps });
        }
      }
    }
    return {
      audienceType: params.audienceType,
      scope: "test",
      platformFilter: effectivePlatformFilter,
      globalOutboundPaused: systemConfig.globalOutboundPaused,
      allowedWhilePaused: true,
      blockedReason: null,
      totalKnownRegisteredUsers: registry.totalKnownRegisteredUsers,
      totalKnownRegistrations: registry.totalKnownRegistrations,
      eligibleUsers: inboxRecipientUids2.length,
      eligibleDevices: eligibleDevices2,
      pushEligibleDevices: pushTargets2.length,
      suppressedOptOut: suppressedOptOut2,
      suppressedQuietOrCap: suppressedQuietOrCap2,
      excludedUsersByReason,
      excludedDevicesByReason,
      diagnosticMode,
      zeroSendReason: buildZeroSendReason({
        pushEligibleDevices: pushTargets2.length,
        blockedReason: null,
        excludedUsersByReason,
        excludedDevicesByReason,
        audienceType: params.audienceType,
        platformFilter: effectivePlatformFilter
      }),
      platformBreakdown: {
        android: pushTargets2.filter((t) => t.device.platform === "android_native").length,
        web: pushTargets2.filter((t) => t.device.platform !== "android_native").length
      },
      inboxRecipientUids: inboxRecipientUids2,
      pushTargets: pushTargets2
    };
  }
  if (params.audienceType === "specific_user") {
    const targetUid = (params.targetUid || "").trim();
    if (!targetUid) {
      const blockedReason3 = "Select a specific user UID first.";
      return {
        audienceType: params.audienceType,
        scope: "test",
        platformFilter: effectivePlatformFilter,
        globalOutboundPaused: systemConfig.globalOutboundPaused,
        allowedWhilePaused: false,
        blockedReason: blockedReason3,
        totalKnownRegisteredUsers: registry.totalKnownRegisteredUsers,
        totalKnownRegistrations: registry.totalKnownRegistrations,
        eligibleUsers: 0,
        eligibleDevices: 0,
        pushEligibleDevices: 0,
        suppressedOptOut: 0,
        suppressedQuietOrCap: 0,
        excludedUsersByReason,
        excludedDevicesByReason,
        diagnosticMode: false,
        zeroSendReason: blockedReason3,
        platformBreakdown: { android: 0, web: 0 },
        inboxRecipientUids: [],
        pushTargets: []
      };
    }
    const isAdminSelf = targetUid === params.adminUid;
    const isAllowlisted = isAdminSelf || await isUidInTestAllowlist(accessToken, targetUid);
    const scope = isAllowlisted ? "test" : "broadcast";
    const allowedWhilePaused = isAllowlisted;
    const diagnosticMode = isAllowlisted && params.bypassQuietAndCapsForAdminTest !== false;
    const blockedReason2 = systemConfig.globalOutboundPaused && !allowedWhilePaused ? "Global outbound broadcasts are PAUSED. Add this account to the Test Account Allowlist to run audited cross-account tests while broadcasts remain paused." : null;
    const [prefs, statsMap] = await Promise.all([
      getUserNotificationPreferences(accessToken, targetUid),
      listAllUserDeliveryStatsMap(accessToken, 500)
    ]);
    const recentTimestamps = statsMap.get(targetUid) || [];
    const rawActive = registry.activeByUid.get(targetUid) || [];
    const rawInactive = registry.inactiveByUid.get(targetUid) || [];
    for (const inact of rawInactive) {
      addReasonCount(excludedDevicesByReason, classifyInactiveDeviceReason(inact));
    }
    const dedupedActive = deduplicateDevices(rawActive);
    const dedupDropped = rawActive.length - dedupedActive.length;
    if (dedupDropped > 0) {
      addReasonCount(excludedDevicesByReason, "duplicate_token_deduped", dedupDropped);
    }
    const filtered = dedupedActive.filter(
      (d) => deviceMatchesPlatformFilter(d.platform, effectivePlatformFilter)
    );
    const platformExcluded = dedupedActive.length - filtered.length;
    if (platformExcluded > 0) {
      addReasonCount(excludedDevicesByReason, "platform_filter_mismatch", platformExcluded);
    }
    const evalResult = evaluateAntiSpamPolicy({
      prefs,
      category: params.category,
      recentNonEssentialPushTimestamps: recentTimestamps,
      nowMs,
      bypassQuietAndCapsForAdminTest: diagnosticMode
    });
    if (evalResult.suppressionReason) {
      addReasonCount(excludedUsersByReason, evalResult.suppressionReason);
      if (filtered.length > 0) {
        addReasonCount(excludedDevicesByReason, evalResult.suppressionReason, filtered.length);
      }
    } else if (filtered.length === 0) {
      addReasonCount(excludedUsersByReason, "no_active_registered_device");
    }
    const inboxRecipientUids2 = evalResult.inboxAllowed ? [targetUid] : [];
    const pushTargets2 = evalResult.pushAllowed ? filtered.map((device) => ({ uid: targetUid, device, recentTimestamps })) : [];
    return {
      audienceType: params.audienceType,
      scope,
      platformFilter: effectivePlatformFilter,
      globalOutboundPaused: systemConfig.globalOutboundPaused,
      allowedWhilePaused,
      blockedReason: blockedReason2,
      totalKnownRegisteredUsers: registry.totalKnownRegisteredUsers,
      totalKnownRegistrations: registry.totalKnownRegistrations,
      eligibleUsers: inboxRecipientUids2.length,
      eligibleDevices: filtered.length,
      pushEligibleDevices: pushTargets2.length,
      suppressedOptOut: evalResult.suppressionReason === "master_disabled" || evalResult.suppressionReason === "category_opted_out" ? 1 : 0,
      suppressedQuietOrCap: evalResult.suppressionReason === "quiet_hours" || evalResult.suppressionReason === "daily_cap_reached" || evalResult.suppressionReason === "weekly_cap_reached" || evalResult.suppressionReason === "frequency_important_only" ? 1 : 0,
      excludedUsersByReason,
      excludedDevicesByReason,
      diagnosticMode,
      zeroSendReason: buildZeroSendReason({
        pushEligibleDevices: pushTargets2.length,
        blockedReason: blockedReason2,
        excludedUsersByReason,
        excludedDevicesByReason,
        audienceType: params.audienceType,
        platformFilter: effectivePlatformFilter
      }),
      platformBreakdown: {
        android: pushTargets2.filter((t) => t.device.platform === "android_native").length,
        web: pushTargets2.filter((t) => t.device.platform !== "android_native").length
      },
      inboxRecipientUids: inboxRecipientUids2,
      pushTargets: pushTargets2
    };
  }
  const needsUserProfiles = params.audienceType === "exam_ssc" || params.audienceType === "exam_banking" || params.audienceType === "exam_defence" || params.audienceType === "exam_dsssb" || params.audienceType === "inactive_7d";
  const [profilesMap, prefsMap, deliveryStatsMap] = await Promise.all([
    needsUserProfiles ? listAllUserProfilesMap(accessToken, 5e3) : Promise.resolve(/* @__PURE__ */ new Map()),
    listAllUserPreferencesMap(accessToken, 5e3),
    listAllUserDeliveryStatsMap(accessToken, 5e3)
  ]);
  for (const reg of allRegsRaw) {
    if (!isValidActiveRegistration(reg)) {
      addReasonCount(excludedDevicesByReason, classifyInactiveDeviceReason(reg));
    }
  }
  const candidateUids = /* @__PURE__ */ new Set();
  for (const uid of profilesMap.keys()) candidateUids.add(uid);
  for (const uid of prefsMap.keys()) candidateUids.add(uid);
  for (const uid of registry.activeByUid.keys()) candidateUids.add(uid);
  const inboxRecipientUids = [];
  const pushTargets = [];
  let eligibleDevices = 0;
  let suppressedOptOut = 0;
  let suppressedQuietOrCap = 0;
  for (const uid of candidateUids) {
    const profile = profilesMap.get(uid) || null;
    const rawActive = registry.activeByUid.get(uid) || [];
    const uidDevicesAll = deduplicateDevices(rawActive);
    const dedupDropped = rawActive.length - uidDevicesAll.length;
    if (dedupDropped > 0) {
      addReasonCount(excludedDevicesByReason, "duplicate_token_deduped", dedupDropped);
    }
    const hasActiveAndroid = uidDevicesAll.some((d) => d.platform === "android_native");
    const hasActiveWeb = uidDevicesAll.some((d) => d.platform !== "android_native");
    const matchesSegment = userMatchesAudienceSegment(
      params.audienceType,
      profile,
      hasActiveAndroid,
      hasActiveWeb,
      nowMs
    );
    if (!matchesSegment) {
      addReasonCount(excludedUsersByReason, "segment_mismatch");
      if (uidDevicesAll.length > 0) {
        addReasonCount(excludedDevicesByReason, "segment_mismatch", uidDevicesAll.length);
      }
      continue;
    }
    const platformMatchingDevices = uidDevicesAll.filter(
      (d) => deviceMatchesPlatformFilter(d.platform, effectivePlatformFilter)
    );
    const platformExcluded = uidDevicesAll.length - platformMatchingDevices.length;
    if (platformExcluded > 0) {
      addReasonCount(excludedDevicesByReason, "platform_filter_mismatch", platformExcluded);
    }
    if (effectivePlatformFilter !== "both" && platformMatchingDevices.length === 0) {
      addReasonCount(excludedUsersByReason, "platform_filter_mismatch");
      continue;
    }
    const prefs = prefsMap.get(uid) || null;
    const recentTimestamps = deliveryStatsMap.get(uid) || [];
    const evalResult = evaluateAntiSpamPolicy({
      prefs,
      category: params.category,
      recentNonEssentialPushTimestamps: recentTimestamps,
      nowMs,
      bypassQuietAndCapsForAdminTest: false
      // NEVER bypass anti-spam for general broadcasts
    });
    if (evalResult.suppressionReason === "master_disabled" || evalResult.suppressionReason === "category_opted_out") {
      suppressedOptOut += 1;
      addReasonCount(excludedUsersByReason, evalResult.suppressionReason);
      if (platformMatchingDevices.length > 0) {
        addReasonCount(
          excludedDevicesByReason,
          evalResult.suppressionReason,
          platformMatchingDevices.length
        );
      }
    } else if (evalResult.suppressionReason === "quiet_hours" || evalResult.suppressionReason === "daily_cap_reached" || evalResult.suppressionReason === "weekly_cap_reached" || evalResult.suppressionReason === "frequency_important_only") {
      suppressedQuietOrCap += 1;
      addReasonCount(excludedUsersByReason, evalResult.suppressionReason);
      if (platformMatchingDevices.length > 0) {
        addReasonCount(
          excludedDevicesByReason,
          evalResult.suppressionReason,
          platformMatchingDevices.length
        );
      }
    } else if (platformMatchingDevices.length === 0) {
      addReasonCount(excludedUsersByReason, "no_active_registered_device");
    }
    if (evalResult.inboxAllowed) {
      inboxRecipientUids.push(uid);
      eligibleDevices += platformMatchingDevices.length;
    }
    if (evalResult.pushAllowed) {
      for (const device of platformMatchingDevices) {
        pushTargets.push({ uid, device, recentTimestamps });
      }
    }
  }
  const blockedReason = systemConfig.globalOutboundPaused ? "Global outbound broadcasts are currently PAUSED. Use My Selected Test Device, All My Registered Admin Devices, All Allowlisted Test Accounts, or an allowlisted Specific User for safe testing, or explicitly resume broadcasts when ready." : null;
  return {
    audienceType: params.audienceType,
    scope: "broadcast",
    platformFilter: effectivePlatformFilter,
    globalOutboundPaused: systemConfig.globalOutboundPaused,
    allowedWhilePaused: false,
    blockedReason,
    totalKnownRegisteredUsers: registry.totalKnownRegisteredUsers,
    totalKnownRegistrations: registry.totalKnownRegistrations,
    eligibleUsers: inboxRecipientUids.length,
    eligibleDevices,
    pushEligibleDevices: pushTargets.length,
    suppressedOptOut,
    suppressedQuietOrCap,
    excludedUsersByReason,
    excludedDevicesByReason,
    diagnosticMode: false,
    zeroSendReason: buildZeroSendReason({
      pushEligibleDevices: pushTargets.length,
      blockedReason,
      excludedUsersByReason,
      excludedDevicesByReason,
      audienceType: params.audienceType,
      platformFilter: effectivePlatformFilter
    }),
    platformBreakdown: {
      android: pushTargets.filter((t) => t.device.platform === "android_native").length,
      web: pushTargets.filter((t) => t.device.platform !== "android_native").length
    },
    inboxRecipientUids,
    pushTargets
  };
}
function toPublicAudiencePreview(plan) {
  return {
    audienceType: plan.audienceType,
    scope: plan.scope,
    platformFilter: plan.platformFilter,
    globalOutboundPaused: plan.globalOutboundPaused,
    allowedWhilePaused: plan.allowedWhilePaused,
    blockedReason: plan.blockedReason,
    totalKnownRegisteredUsers: plan.totalKnownRegisteredUsers,
    totalKnownRegistrations: plan.totalKnownRegistrations,
    eligibleUsers: plan.eligibleUsers,
    eligibleDevices: plan.eligibleDevices,
    pushEligibleDevices: plan.pushEligibleDevices,
    suppressedOptOut: plan.suppressedOptOut,
    suppressedQuietOrCap: plan.suppressedQuietOrCap,
    excludedUsersByReason: plan.excludedUsersByReason,
    excludedDevicesByReason: plan.excludedDevicesByReason,
    diagnosticMode: plan.diagnosticMode,
    zeroSendReason: plan.zeroSendReason,
    platformBreakdown: plan.platformBreakdown
  };
}
async function executeCampaignDispatch(accessToken, admin, params) {
  const title = params.title.trim().slice(0, 100);
  const body = params.body.trim().slice(0, 300);
  if (!title || !body) {
    throw new CampaignDispatchError(
      400,
      "INVALID_CONTENT",
      "Title (1-100 chars) and message body (1-300 chars) are required."
    );
  }
  const catSpec = resolveCampaignCategory(params.category);
  if (!catSpec) {
    throw new CampaignDispatchError(400, "INVALID_CATEGORY", "Unsupported notification category.");
  }
  const destSpec = resolveValidatedDestination(params.destination);
  if (!destSpec) {
    throw new CampaignDispatchError(
      400,
      "INVALID_DESTINATION",
      "Invalid or unallowlisted notification destination."
    );
  }
  const audienceSpec = resolveAudienceSpec(params.audienceType);
  if (!audienceSpec) {
    throw new CampaignDispatchError(400, "INVALID_AUDIENCE", "Unsupported notification audience.");
  }
  const platformFilter = normalizePlatformFilter(params.platformFilter);
  const idempotencyKey = typeof params.idempotencyKey === "string" && params.idempotencyKey.trim().length >= 8 ? params.idempotencyKey.trim().slice(0, 96) : null;
  if (idempotencyKey) {
    if (inFlightIdempotencyKeys.has(idempotencyKey)) {
      throw new CampaignDispatchError(
        409,
        "CAMPAIGN_IN_FLIGHT",
        "A campaign dispatch with this idempotencyKey is already in progress."
      );
    }
    const existing = await findCampaignByIdempotencyKey(accessToken, idempotencyKey);
    if (existing) {
      return {
        deduplicated: true,
        campaign: existing,
        deliveryNote: "Idempotency key matched an already-dispatched campaign. Duplicate broadcast prevented."
      };
    }
    inFlightIdempotencyKeys.add(idempotencyKey);
  }
  try {
    let plan = await resolveCampaignAudience(accessToken, {
      adminUid: admin.uid,
      audienceType: audienceSpec.key,
      category: catSpec.key,
      platformFilter,
      targetInstallationId: params.targetInstallationId,
      targetUid: params.targetUid,
      bypassQuietAndCapsForAdminTest: params.bypassQuietAndCapsForAdminTest
    });
    if (plan.globalOutboundPaused && !plan.allowedWhilePaused) {
      if (params.confirmed === true && params.enableGlobalBroadcasts === true) {
        await setGlobalOutboundPaused(accessToken, false, admin.uid, admin.email);
        plan = {
          ...plan,
          globalOutboundPaused: false,
          blockedReason: null,
          zeroSendReason: plan.pushTargets.length > 0 ? null : buildZeroSendReason({
            pushEligibleDevices: plan.pushTargets.length,
            blockedReason: null,
            excludedUsersByReason: plan.excludedUsersByReason,
            excludedDevicesByReason: plan.excludedDevicesByReason,
            audienceType: plan.audienceType,
            platformFilter: plan.platformFilter
          })
        };
      } else {
        throw new CampaignDispatchError(
          403,
          "GLOBAL_OUTBOUND_PAUSED",
          plan.blockedReason || "Global outbound broadcasts are currently PAUSED. Broadcast blocked for safety."
        );
      }
    }
    if (plan.blockedReason && plan.eligibleUsers === 0) {
      throw new CampaignDispatchError(400, "TARGET_UNAVAILABLE", plan.blockedReason);
    }
    if (plan.scope === "broadcast" && params.confirmed !== true) {
      throw new CampaignDispatchError(
        400,
        "CONFIRMATION_REQUIRED",
        "Production broadcast campaigns require explicit final confirmation."
      );
    }
    if (plan.eligibleUsers === 0 && plan.pushTargets.length === 0) {
      throw new CampaignDispatchError(
        400,
        "NO_ELIGIBLE_RECIPIENTS",
        plan.zeroSendReason || "No eligible recipients matched this audience and category preference (check opt-outs, quiet hours, or registered devices)."
      );
    }
    const now = Date.now();
    let campaignId = `camp_${now}_${import_crypto4.default.randomBytes(4).toString("hex")}`;
    if (params.draftId && params.draftId.startsWith("camp_")) {
      const existingDraft = await getNotificationCampaign(accessToken, params.draftId);
      if (existingDraft && existingDraft.status === "draft") {
        campaignId = existingDraft.id;
      }
    }
    const initialRecord = {
      id: campaignId,
      status: "sending",
      scope: plan.scope,
      idempotencyKey,
      title,
      body,
      category: catSpec.key,
      destination: destSpec.key,
      destinationPath: destSpec.path,
      audienceType: plan.audienceType,
      targetInstallationId: params.targetInstallationId || null,
      targetUid: params.targetUid || null,
      platformFilter: plan.platformFilter,
      createdByUid: admin.uid,
      createdByEmail: admin.email,
      createdAt: now,
      updatedAt: now,
      sentAt: now,
      metrics: {
        eligibleUsers: plan.eligibleUsers,
        eligibleDevices: plan.eligibleDevices,
        pushEligibleDevices: plan.pushEligibleDevices,
        suppressedQuietOrCap: plan.suppressedQuietOrCap,
        suppressedOptOut: plan.suppressedOptOut,
        fcmAccepted: 0,
        fcmRejected: 0,
        invalidRegistrations: 0,
        inboxEntriesCreated: 0,
        openEvents: 0
      },
      sampleErrors: []
    };
    await saveNotificationCampaign(accessToken, initialRecord);
    let fcmAccepted = 0;
    let fcmRejected = 0;
    let invalidRegistrations = 0;
    const sampleErrors = [];
    const deviceDispatches = [];
    const uidsWithAcceptedPush = /* @__PURE__ */ new Map();
    await runInBatches(plan.pushTargets, 20, async (target) => {
      const fcmResult = await sendFcmV1Message(
        accessToken,
        {
          token: target.device.token,
          platform: target.device.platform,
          title,
          body,
          channelId: catSpec.androidChannelId,
          notificationId: campaignId,
          testSendId: plan.scope === "test" ? campaignId : void 0,
          destinationKey: destSpec.key,
          destinationPath: destSpec.path,
          category: catSpec.key
        },
        {
          payloadMode: "full",
          validateOnly: false,
          runMinimalIsolationProbe: true,
          allowSafePayloadFallback: true
        }
      );
      if (deviceDispatches.length < 25) {
        deviceDispatches.push({
          deviceLabel: target.device.deviceLabel || target.device.platform,
          platform: target.device.platform,
          tokenFingerprint: target.device.tokenFingerprint,
          status: fcmResult.fcmAccepted ? "fcm_accepted" : "fcm_rejected",
          httpStatus: fcmResult.httpStatus,
          classification: fcmResult.classification,
          fcmStatus: fcmResult.fcmStatus,
          fcmErrorCode: fcmResult.fcmErrorCode,
          fieldViolations: fcmResult.fieldViolations?.slice(0, 5) || [],
          isolationDiagnosis: fcmResult.isolationDiagnostic?.diagnosis || null,
          minimalTokenValid: fcmResult.isolationDiagnostic ? fcmResult.isolationDiagnostic.minimalAccepted : null,
          fallbackPayloadUsed: fcmResult.fallbackPayloadUsed || null,
          errorMessage: fcmResult.fcmAccepted ? null : fcmResult.errorMessage || "FCM rejected message"
        });
      }
      if (fcmResult.fcmAccepted) {
        fcmAccepted += 1;
        if (!uidsWithAcceptedPush.has(target.uid)) {
          uidsWithAcceptedPush.set(target.uid, target.recentTimestamps);
        }
      } else {
        fcmRejected += 1;
        if (sampleErrors.length < 10) {
          sampleErrors.push({
            platform: target.device.platform,
            tokenFingerprint: target.device.tokenFingerprint,
            classification: fcmResult.classification,
            httpStatus: fcmResult.httpStatus,
            fcmStatus: fcmResult.fcmStatus,
            fcmErrorCode: fcmResult.fcmErrorCode,
            fieldViolations: fcmResult.fieldViolations?.slice(0, 5) || [],
            isolationDiagnosis: fcmResult.isolationDiagnostic?.diagnosis || null,
            minimalTokenValid: fcmResult.isolationDiagnostic ? fcmResult.isolationDiagnostic.minimalAccepted : null,
            errorMessage: fcmResult.errorMessage || "FCM rejected message"
          });
        }
        if (fcmResult.shouldDeactivateToken) {
          invalidRegistrations += 1;
          await deactivateRegistrationByServer(
            accessToken,
            target.device.installationId,
            fcmResult.classification
          ).catch(() => {
          });
        }
      }
    });
    let inboxEntriesCreated = 0;
    try {
      inboxEntriesCreated = await batchUpsertUserInboxEntries(
        accessToken,
        plan.inboxRecipientUids,
        {
          campaignId,
          title,
          body,
          category: catSpec.key,
          destination: destSpec.key,
          destinationPath: destSpec.path,
          source: plan.scope === "test" ? "test_campaign" : "campaign",
          createdAt: now
        }
      );
    } catch {
      inboxEntriesCreated = 0;
    }
    if (plan.scope === "broadcast" && !catSpec.isEssential && uidsWithAcceptedPush.size > 0) {
      const acceptedEntries = Array.from(uidsWithAcceptedPush.entries()).map(
        ([uid, existingTimestamps]) => ({ uid, existingTimestamps })
      );
      await batchRecordUserNonEssentialPushes(accessToken, acceptedEntries, now).catch(() => {
      });
    }
    let finalZeroSendReason = null;
    if (fcmAccepted === 0) {
      if (plan.pushTargets.length === 0) {
        finalZeroSendReason = plan.zeroSendReason || "0 push-eligible devices were matched after applying targeting, platform filters, and user preferences.";
      } else {
        const firstErr = sampleErrors[0];
        const diagNote = firstErr?.isolationDiagnosis ? ` Diagnosis: ${firstErr.isolationDiagnosis}` : "";
        finalZeroSendReason = firstErr ? `All ${fcmRejected} FCM push attempt(s) were rejected by Google FCM (first error: HTTP ${firstErr.httpStatus} ${firstErr.classification} \u2014 ${firstErr.errorMessage}).${diagNote}` : `All ${fcmRejected} FCM push attempt(s) were rejected by Google FCM.`;
      }
    }
    const diagnostics = {
      totalKnownRegisteredUsers: plan.totalKnownRegisteredUsers,
      totalKnownRegistrations: plan.totalKnownRegistrations,
      fcmAttempted: plan.pushTargets.length,
      platformBreakdown: plan.platformBreakdown,
      excludedUsersByReason: plan.excludedUsersByReason,
      excludedDevicesByReason: plan.excludedDevicesByReason,
      diagnosticMode: plan.diagnosticMode,
      zeroSendReason: finalZeroSendReason,
      deviceDispatches
    };
    const completedRecord = {
      ...initialRecord,
      status: "completed",
      updatedAt: Date.now(),
      metrics: {
        eligibleUsers: plan.eligibleUsers,
        eligibleDevices: plan.eligibleDevices,
        pushEligibleDevices: plan.pushEligibleDevices,
        suppressedQuietOrCap: plan.suppressedQuietOrCap,
        suppressedOptOut: plan.suppressedOptOut,
        fcmAccepted,
        fcmRejected,
        invalidRegistrations,
        inboxEntriesCreated,
        openEvents: 0
      },
      diagnostics,
      sampleErrors
    };
    await saveNotificationCampaign(accessToken, completedRecord);
    await recordCampaignAuditLog(accessToken, {
      action: plan.scope === "test" ? "campaign_test_send" : "campaign_broadcast_send",
      actorUid: admin.uid,
      actorEmail: admin.email,
      campaignId,
      scope: plan.scope,
      audienceType: plan.audienceType,
      eligibleUsers: plan.eligibleUsers,
      eligibleDevices: plan.eligibleDevices,
      fcmAccepted,
      fcmRejected,
      inboxEntriesCreated,
      globalOutboundPaused: plan.globalOutboundPaused,
      detail: `${catSpec.label} -> ${destSpec.label} (${plan.platformFilter})${finalZeroSendReason ? ` | 0-push: ${finalZeroSendReason.slice(0, 120)}` : ""}`
    }).catch(() => {
    });
    const deliveryNote = fcmAccepted > 0 ? `FCM HTTP v1 accepted ${fcmAccepted}/${plan.pushEligibleDevices} device request(s) and created ${inboxEntriesCreated} in-app inbox item(s). Note: FCM acceptance confirms Google queued the message, NOT confirmed physical display on the device \u2014 verify on target devices and inspect Open Events.` : `WARNING \u2014 0 push notifications were accepted by FCM (${plan.pushTargets.length} attempted, ${fcmRejected} rejected; ${inboxEntriesCreated} in-app inbox item(s) created). ${finalZeroSendReason || ""}`;
    return {
      deduplicated: false,
      campaign: completedRecord,
      deliveryNote
    };
  } finally {
    if (idempotencyKey) {
      inFlightIdempotencyKeys.delete(idempotencyKey);
    }
  }
}
var PHASE_B_CATEGORY_LIST = Object.values(NOTIFICATION_CATEGORIES);
var PHASE_B_AUDIENCE_LIST = Object.values(AUDIENCE_SPECS);

// lib/notifications/handlers.ts
var rateBuckets = /* @__PURE__ */ new Map();
var recentTestRequestCache = /* @__PURE__ */ new Map();
function checkRateLimit(key, maxRequests, windowMs) {
  const now = Date.now();
  const prev = (rateBuckets.get(key) || []).filter((ts) => now - ts < windowMs);
  if (prev.length >= maxRequests) {
    rateBuckets.set(key, prev);
    return false;
  }
  prev.push(now);
  rateBuckets.set(key, prev);
  return true;
}
var ALLOWED_NOTIFICATION_ORIGINS = /* @__PURE__ */ new Set([
  "https://www.vocabclash.in",
  "https://vocabclash.in",
  "https://localhost",
  "capacitor://localhost",
  "http://localhost",
  "http://localhost:3000"
]);
function applyNotificationCors(req, res) {
  const rawOrigin = typeof req?.headers?.origin === "string" ? req.headers.origin.trim() : typeof req?.headers?.Origin === "string" ? req.headers.Origin.trim() : "";
  res.setHeader("Vary", "Origin");
  if (rawOrigin && ALLOWED_NOTIFICATION_ORIGINS.has(rawOrigin)) {
    res.setHeader("Access-Control-Allow-Origin", rawOrigin);
    res.setHeader("Access-Control-Allow-Methods", "GET, POST, PUT, PATCH, OPTIONS");
    res.setHeader("Access-Control-Allow-Headers", "Authorization, Content-Type");
    res.setHeader("Access-Control-Max-Age", "86400");
  }
  if (req?.method === "OPTIONS") {
    res.setHeader("Cache-Control", "no-store");
    res.status(204).end();
    return true;
  }
  return false;
}
function sendJson(res, status, body) {
  res.setHeader("Cache-Control", "no-store");
  return res.status(status).json(body);
}
function parseRequestBody(req) {
  if (!req || req.body == null) return {};
  if (typeof req.body === "string") {
    try {
      const parsed = JSON.parse(req.body);
      return parsed && typeof parsed === "object" ? parsed : {};
    } catch {
      return {};
    }
  }
  return typeof req.body === "object" ? req.body : {};
}
function sanitizeDiagnosticText(raw) {
  if (typeof raw !== "string") return "unexpected_error";
  return raw.replace(/Bearer\s+[A-Za-z0-9._~+/-]+=*/gi, "Bearer [REDACTED]").replace(/ya29\.[A-Za-z0-9._-]+/g, "[REDACTED_TOKEN]").replace(/eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+/g, "[REDACTED_JWT]").replace(/\s+/g, " ").trim().slice(0, 240);
}
function buildSanitizedFirestoreFailurePayload(fallbackMessage, err) {
  if (err instanceof FirestoreRequestError) {
    const permissionHint = err.upstreamStatus === 403 || err.firestoreStatus === "PERMISSION_DENIED" ? " Verify roles/datastore.user and its named Firestore database IAM condition for the notification service account." : "";
    return {
      success: false,
      error: `${fallbackMessage}: ${sanitizeDiagnosticText(err.message)}${permissionHint}`,
      stage: err.stage,
      code: err.firestoreStatus || `HTTP_${err.upstreamStatus}`,
      upstreamStatus: err.upstreamStatus
    };
  }
  return {
    success: false,
    error: `${fallbackMessage} (${sanitizeDiagnosticText(err?.message || "unexpected_error")}).`,
    stage: "server_handler"
  };
}
function sanitizeId(raw, maxLen = 128) {
  if (typeof raw !== "string") return "";
  return raw.trim().replace(/[^a-zA-Z0-9._:-]/g, "").slice(0, maxLen);
}
function sanitizeShortText(raw, maxLen) {
  if (typeof raw !== "string") return "";
  return raw.trim().slice(0, maxLen);
}
async function handleRegisterDevice(req, res) {
  if (applyNotificationCors(req, res)) return;
  if (req.method !== "POST") {
    return sendJson(res, 405, { success: false, error: "Method Not Allowed" });
  }
  let caller;
  try {
    caller = await requireAuthenticatedUser(req);
  } catch (err) {
    return sendJson(res, err?.statusCode || 401, { success: false, error: err?.message || "Unauthorized" });
  }
  if (!checkRateLimit(`reg:${caller.uid}`, 20, 6e4)) {
    return sendJson(res, 429, { success: false, error: "Too many registration requests. Try again shortly." });
  }
  const body = parseRequestBody(req);
  const installationId = sanitizeId(body.installationId, 96);
  const platform = sanitizeShortText(body.platform, 32);
  const token = typeof body.token === "string" ? body.token.trim() : "";
  const deviceLabel = sanitizeShortText(body.deviceLabel, 80) || platform;
  const permissionStatus = sanitizeShortText(body.permissionStatus, 32) || "granted";
  const appVersion = sanitizeShortText(body.appVersion, 32) || "unknown";
  const timezone = sanitizeShortText(body.timezone, 64) || "Asia/Kolkata";
  if (!installationId || installationId.length < 8) {
    return sendJson(res, 400, { success: false, error: "Valid installationId (8-96 chars) is required." });
  }
  if (!ALLOWED_PLATFORMS.has(platform)) {
    return sendJson(res, 400, { success: false, error: "Unsupported notification platform." });
  }
  if (token.length < 20 || token.length > 512) {
    return sendJson(res, 400, { success: false, error: "Invalid FCM registration token length." });
  }
  const googleAuth = await getNotificationsGoogleAccessToken(req);
  if (!googleAuth.accessToken) {
    const authDetail = sanitizeDiagnosticText(
      googleAuth.error || "Notification backend WIF credentials unavailable"
    );
    console.error("[Notifications] Device registration auth failed:", {
      stage: googleAuth.stage,
      authMode: googleAuth.authMode,
      upstreamStatus: googleAuth.upstreamStatus,
      upstreamCode: googleAuth.upstreamCode,
      error: authDetail
    });
    return sendJson(res, 503, {
      success: false,
      error: `Notification backend auth failed (${googleAuth.stage || "google_auth"}): ${authDetail}`,
      stage: googleAuth.stage || "google_auth",
      code: googleAuth.upstreamCode || (googleAuth.upstreamStatus ? `HTTP_${googleAuth.upstreamStatus}` : "AUTH_UNAVAILABLE"),
      upstreamStatus: googleAuth.upstreamStatus || null,
      authMode: googleAuth.authMode
    });
  }
  try {
    const registration = await upsertDeviceRegistration(googleAuth.accessToken, {
      installationId,
      uid: caller.uid,
      platform,
      token,
      deviceLabel,
      permissionStatus,
      appVersion,
      timezone,
      autoSync: body.autoSync === true
    });
    return sendJson(res, 200, {
      success: true,
      registration
    });
  } catch (err) {
    if (err instanceof DeviceOwnershipError || err?.statusCode === 403) {
      return sendJson(res, 403, { success: false, error: err?.message || "Forbidden: Device ownership mismatch." });
    }
    const diagnostic = buildSanitizedFirestoreFailurePayload(
      "Failed to persist device registration",
      err
    );
    console.error("[Notifications] Device registration failed:", diagnostic);
    return sendJson(res, 500, diagnostic);
  }
}
async function handleUnregisterDevice(req, res) {
  if (applyNotificationCors(req, res)) return;
  if (req.method !== "POST") {
    return sendJson(res, 405, { success: false, error: "Method Not Allowed" });
  }
  let caller;
  try {
    caller = await requireAuthenticatedUser(req);
  } catch (err) {
    return sendJson(res, err?.statusCode || 401, { success: false, error: err?.message || "Unauthorized" });
  }
  const body = parseRequestBody(req);
  const installationId = sanitizeId(body.installationId, 96);
  const reason = sanitizeShortText(body.reason, 48) || "user_logout";
  if (!installationId) {
    return sendJson(res, 400, { success: false, error: "installationId is required." });
  }
  const googleAuth = await getNotificationsGoogleAccessToken(req);
  if (!googleAuth.accessToken) {
    return sendJson(res, 200, {
      success: true,
      unregistered: false,
      note: "Backend credentials not configured; local device state cleared."
    });
  }
  try {
    const unregistered = await unregisterDeviceRegistration(
      googleAuth.accessToken,
      installationId,
      caller.uid,
      reason
    );
    return sendJson(res, 200, { success: true, unregistered });
  } catch (err) {
    if (err instanceof DeviceOwnershipError || err?.statusCode === 403) {
      return sendJson(res, 403, { success: false, error: err?.message || "Forbidden: Device ownership mismatch." });
    }
    const diagnostic = buildSanitizedFirestoreFailurePayload("Failed to unregister device", err);
    console.error("[Notifications] Unregister failed:", diagnostic);
    return sendJson(res, 500, diagnostic);
  }
}
async function handlePreferences(req, res) {
  if (applyNotificationCors(req, res)) return;
  if (req.method !== "GET" && req.method !== "PUT") {
    return sendJson(res, 405, { success: false, error: "Method Not Allowed" });
  }
  let caller;
  try {
    caller = await requireAuthenticatedUser(req);
  } catch (err) {
    return sendJson(res, err?.statusCode || 401, { success: false, error: err?.message || "Unauthorized" });
  }
  const googleAuth = await getNotificationsGoogleAccessToken(req);
  if (!googleAuth.accessToken) {
    return sendJson(res, 503, {
      success: false,
      error: `Notification preference store auth failed (${googleAuth.stage || "google_auth"}): ${sanitizeDiagnosticText(googleAuth.error || "missing WIF credentials")}`,
      stage: googleAuth.stage || "google_auth",
      upstreamStatus: googleAuth.upstreamStatus || null
    });
  }
  try {
    if (req.method === "GET") {
      const preferences = await getUserNotificationPreferences(googleAuth.accessToken, caller.uid);
      return sendJson(res, 200, { success: true, preferences });
    }
    const updated = await saveUserNotificationPreferences(
      googleAuth.accessToken,
      caller.uid,
      parseRequestBody(req)
    );
    return sendJson(res, 200, { success: true, preferences: updated });
  } catch (err) {
    if (err instanceof PreferencesValidationError || err?.statusCode === 400) {
      return sendJson(res, 400, { success: false, error: err?.message || "Invalid notification preferences payload." });
    }
    const diagnostic = buildSanitizedFirestoreFailurePayload(
      "Failed to access notification preferences",
      err
    );
    console.error("[Notifications] Preferences error:", diagnostic);
    return sendJson(res, 500, diagnostic);
  }
}
async function handleRecordOpenEvent(req, res) {
  if (applyNotificationCors(req, res)) return;
  if (req.method !== "POST") {
    return sendJson(res, 405, { success: false, error: "Method Not Allowed" });
  }
  let caller;
  try {
    caller = await requireAuthenticatedUser(req);
  } catch (err) {
    return sendJson(res, err?.statusCode || 401, { success: false, error: err?.message || "Unauthorized" });
  }
  if (!checkRateLimit(`open:${caller.uid}`, 30, 6e4)) {
    return sendJson(res, 429, { success: false, error: "Rate limit exceeded." });
  }
  const body = parseRequestBody(req);
  const notificationId = sanitizeId(body.notificationId, 120);
  const testSendId = sanitizeId(body.testSendId, 120) || null;
  const installationId = sanitizeId(body.installationId, 96) || null;
  const platform = sanitizeShortText(body.platform, 32) || "unknown";
  const destination = sanitizeShortText(body.destination, 48) || "arena";
  const launchMode = sanitizeShortText(body.launchMode, 32) || "unknown";
  if (!notificationId) {
    return sendJson(res, 400, { success: false, error: "notificationId is required." });
  }
  const googleAuth = await getNotificationsGoogleAccessToken(req);
  if (!googleAuth.accessToken) {
    return sendJson(res, 202, {
      success: true,
      persisted: false,
      note: "Open event accepted (backend storage not configured yet)."
    });
  }
  try {
    const eventId = await recordNotificationOpenEvent(googleAuth.accessToken, {
      notificationId,
      testSendId,
      uid: caller.uid,
      installationId,
      platform,
      destination,
      launchMode
    });
    const campaignIdToCredit = notificationId.startsWith("camp_") ? notificationId : testSendId && testSendId.startsWith("camp_") ? testSendId : null;
    if (campaignIdToCredit) {
      await incrementCampaignOpenCount(googleAuth.accessToken, campaignIdToCredit).catch(() => {
      });
    }
    return sendJson(res, 200, { success: true, persisted: true, eventId });
  } catch (err) {
    const diagnostic = buildSanitizedFirestoreFailurePayload("Failed to record open event", err);
    console.error("[Notifications] Open event record error:", diagnostic);
    return sendJson(res, 500, diagnostic);
  }
}
async function handleAdminGetStatus(req, res) {
  if (applyNotificationCors(req, res)) return;
  if (req.method !== "GET") {
    return sendJson(res, 405, { success: false, error: "Method Not Allowed" });
  }
  let admin;
  try {
    admin = await requireVerifiedAdmin(req);
  } catch (err) {
    return sendJson(res, err?.statusCode || 403, { success: false, error: err?.message || "Forbidden" });
  }
  const googleAuth = await getNotificationsGoogleAccessToken(req);
  const authSummary = getGoogleAuthConfigSummary();
  const systemConfig = await getGlobalSystemConfig(googleAuth.accessToken);
  let myDevices = [];
  let recentTestSends = [];
  let recentOpenEvents = [];
  if (googleAuth.accessToken) {
    try {
      [myDevices, recentTestSends, recentOpenEvents] = await Promise.all([
        listUserActiveDevices(googleAuth.accessToken, admin.uid),
        listRecentAdminTestSends(googleAuth.accessToken, admin.uid),
        listRecentAdminOpenEvents(googleAuth.accessToken, admin.uid)
      ]);
    } catch (err) {
      console.error("[Notifications Admin] Status fetch warning:", err?.message || "unknown_error");
    }
  }
  const androidDeviceCount = myDevices.filter((d) => d.platform === "android_native").length;
  const webDeviceCount = myDevices.filter((d) => d.platform !== "android_native").length;
  return sendJson(res, 200, {
    success: true,
    adminEmail: admin.email,
    globalOutboundPaused: systemConfig.globalOutboundPaused,
    systemConfigSource: systemConfig.source,
    phase: "phase_b_campaigns",
    backend: {
      fcmReady: Boolean(googleAuth.accessToken),
      authMode: googleAuth.authMode,
      serviceAccountEmail: googleAuth.serviceAccountEmail,
      dedicatedServiceAccountConfigured: authSummary.dedicatedServiceAccountConfigured,
      stage: googleAuth.stage || (googleAuth.accessToken ? "ok" : "google_auth"),
      upstreamStatus: googleAuth.upstreamStatus || null,
      error: googleAuth.accessToken ? null : googleAuth.error || null
    },
    android: {
      applicationId: ANDROID_APPLICATION_ID,
      registeredAdminTestDevices: androidDeviceCount,
      channels: Object.values(ANDROID_NOTIFICATION_CHANNELS)
    },
    web: {
      registeredAdminTestDevices: webDeviceCount
    },
    destinations: Object.values(VALIDATED_DESTINATIONS),
    myTestDevices: myDevices,
    recentTestSends,
    recentOpenEvents
  });
}
async function handleAdminTestSend(req, res) {
  if (applyNotificationCors(req, res)) return;
  if (req.method !== "POST") {
    return sendJson(res, 405, { success: false, error: "Method Not Allowed" });
  }
  let admin;
  try {
    admin = await requireVerifiedAdmin(req);
  } catch (err) {
    return sendJson(res, err?.statusCode || 403, { success: false, error: err?.message || "Forbidden" });
  }
  if (!checkRateLimit(`admin-test:${admin.uid}`, 12, 6e4)) {
    return sendJson(res, 429, { success: false, error: "Test-send rate limit reached (max 12/min)." });
  }
  const reqBody = parseRequestBody(req);
  if (reqBody.broadcast === true || reqBody.targetSegment || reqBody.targetUid) {
    return sendJson(res, 403, {
      success: false,
      error: "Forbidden: Phase A test-send only allows targeting one of your own registered test devices."
    });
  }
  const targetInstallationId = sanitizeId(reqBody.targetInstallationId, 96);
  const clientRequestId = sanitizeId(reqBody.clientRequestId, 96);
  const title = sanitizeShortText(reqBody.title, 100);
  const body = sanitizeShortText(reqBody.body, 300);
  const destinationSpec = resolveValidatedDestination(reqBody.destination);
  const payloadMode = reqBody.payloadMode === "minimal" ? "minimal" : "full";
  const validateOnly = reqBody.validateOnly === true;
  if (clientRequestId && !validateOnly) {
    const cacheKey = `${admin.uid}:${clientRequestId}`;
    const cached = recentTestRequestCache.get(cacheKey);
    if (cached && cached.expiresAt > Date.now()) {
      return sendJson(res, 200, {
        ...cached.response,
        deduplicated: true
      });
    }
  }
  if (!targetInstallationId) {
    return sendJson(res, 400, { success: false, error: "Select one of your registered test devices first." });
  }
  if (!title || !body) {
    return sendJson(res, 400, { success: false, error: "Title (1-100 chars) and message body (1-300 chars) are required." });
  }
  if (!destinationSpec) {
    return sendJson(res, 400, { success: false, error: "Invalid or unallowlisted notification destination." });
  }
  const googleAuth = await getNotificationsGoogleAccessToken(req);
  if (!googleAuth.accessToken) {
    return sendJson(res, 503, {
      success: false,
      error: `FCM backend authentication is not configured yet (${googleAuth.error || "missing WIF credentials"}).`,
      authMode: googleAuth.authMode
    });
  }
  const systemConfig = await getGlobalSystemConfig(googleAuth.accessToken);
  const ownedDevice = await getOwnedActiveDeviceForTestSend(
    googleAuth.accessToken,
    targetInstallationId,
    admin.uid
  );
  if (!ownedDevice) {
    return sendJson(res, 403, {
      success: false,
      error: "Forbidden or not found: Target device must be an active installation registered to your own verified administrator account."
    });
  }
  const testSendId = `test_${Date.now()}_${import_crypto5.default.randomBytes(4).toString("hex")}`;
  const fcmResult = await sendFcmV1Message(
    googleAuth.accessToken,
    {
      token: ownedDevice.token,
      platform: ownedDevice.platform,
      title,
      body,
      channelId: destinationSpec.defaultChannel,
      notificationId: testSendId,
      testSendId,
      destinationKey: destinationSpec.key,
      destinationPath: destinationSpec.path,
      category: destinationSpec.defaultChannel
    },
    {
      payloadMode,
      validateOnly,
      runMinimalIsolationProbe: payloadMode === "full" && !validateOnly
    }
  );
  if (!fcmResult.fcmAccepted) {
    console.error("[Notifications Admin] FCM HTTP v1 rejected test-send:", {
      testSendId,
      targetPlatform: ownedDevice.platform,
      targetTokenFingerprint: ownedDevice.tokenFingerprint,
      payloadMode: fcmResult.payloadMode,
      validateOnly: fcmResult.validateOnly,
      httpStatus: fcmResult.httpStatus,
      fcmStatus: fcmResult.fcmStatus,
      fcmErrorCode: fcmResult.fcmErrorCode,
      classification: fcmResult.classification,
      fieldViolations: fcmResult.fieldViolations,
      sanitizedDetails: fcmResult.sanitizedDetails,
      isolationDiagnostic: fcmResult.isolationDiagnostic ? {
        minimalAccepted: fcmResult.isolationDiagnostic.minimalAccepted,
        httpStatus: fcmResult.isolationDiagnostic.httpStatus,
        fcmStatus: fcmResult.isolationDiagnostic.fcmStatus,
        fcmErrorCode: fcmResult.isolationDiagnostic.fcmErrorCode,
        fieldViolations: fcmResult.isolationDiagnostic.fieldViolations
      } : null
    });
  }
  if (fcmResult.shouldDeactivateToken && !validateOnly) {
    await deactivateRegistrationByServer(
      googleAuth.accessToken,
      ownedDevice.installationId,
      fcmResult.classification
    ).catch(() => {
    });
  }
  await recordAdminTestSendLog(googleAuth.accessToken, {
    testSendId,
    adminUid: admin.uid,
    adminEmail: admin.email || "admin",
    targetInstallationId: ownedDevice.installationId,
    targetPlatform: ownedDevice.platform,
    targetTokenFingerprint: ownedDevice.tokenFingerprint,
    title,
    body,
    destinationKey: destinationSpec.key,
    channelId: destinationSpec.defaultChannel,
    fcmAccepted: fcmResult.fcmAccepted,
    fcmMessageId: fcmResult.fcmMessageId,
    httpStatus: fcmResult.httpStatus,
    classification: fcmResult.classification,
    fcmStatus: fcmResult.fcmStatus,
    fcmErrorCode: fcmResult.fcmErrorCode,
    errorMessage: fcmResult.errorMessage,
    fieldViolations: fcmResult.fieldViolations,
    payloadMode: fcmResult.payloadMode,
    validateOnly: fcmResult.validateOnly,
    isolationDiagnosis: fcmResult.isolationDiagnostic?.diagnosis || null,
    attempts: fcmResult.attempts,
    globalOutboundPausedAtSend: systemConfig.globalOutboundPaused
  }).catch((err) => {
    console.error("[Notifications Admin] Audit log write warning:", err?.message || "unknown_error");
  });
  const responsePayload = {
    success: fcmResult.fcmAccepted,
    testSendId,
    globalOutboundPaused: systemConfig.globalOutboundPaused,
    targetDevice: {
      installationId: ownedDevice.installationId,
      platform: ownedDevice.platform,
      deviceLabel: ownedDevice.deviceLabel,
      tokenFingerprint: ownedDevice.tokenFingerprint
    },
    destination: destinationSpec,
    payloadMode: fcmResult.payloadMode,
    validateOnly: fcmResult.validateOnly,
    fcmAccepted: fcmResult.fcmAccepted,
    fcmMessageId: fcmResult.fcmMessageId,
    httpStatus: fcmResult.httpStatus,
    fcmStatus: fcmResult.fcmStatus,
    classification: fcmResult.classification,
    fcmErrorCode: fcmResult.fcmErrorCode,
    error: fcmResult.errorMessage,
    fieldViolations: fcmResult.fieldViolations,
    sanitizedDetails: fcmResult.sanitizedDetails,
    isolationDiagnostic: fcmResult.isolationDiagnostic,
    tokenDeactivated: fcmResult.shouldDeactivateToken && !validateOnly,
    attempts: fcmResult.attempts,
    deliveryNote: fcmResult.deliveryNote
  };
  if (clientRequestId && fcmResult.fcmAccepted && !validateOnly) {
    recentTestRequestCache.set(`${admin.uid}:${clientRequestId}`, {
      expiresAt: Date.now() + 15e3,
      response: responsePayload
    });
  }
  return sendJson(res, fcmResult.fcmAccepted ? 200 : 502, responsePayload);
}
async function handleUserInbox(req, res) {
  if (applyNotificationCors(req, res)) return;
  if (req.method !== "GET" && req.method !== "POST") {
    return sendJson(res, 405, { success: false, error: "Method Not Allowed" });
  }
  let caller;
  try {
    caller = await requireAuthenticatedUser(req);
  } catch (err) {
    return sendJson(res, err?.statusCode || 401, {
      success: false,
      error: err?.message || "Unauthorized"
    });
  }
  if (!checkRateLimit(`inbox:${caller.uid}`, 60, 6e4)) {
    return sendJson(res, 429, { success: false, error: "Rate limit exceeded." });
  }
  const googleAuth = await getNotificationsGoogleAccessToken(req);
  if (!googleAuth.accessToken) {
    return sendJson(res, 503, {
      success: false,
      error: `Notification inbox auth unavailable (${googleAuth.stage || "google_auth"}).`
    });
  }
  try {
    if (req.method === "GET") {
      const limitRaw = Number(req.query?.limit);
      const limit = Number.isFinite(limitRaw) && limitRaw > 0 ? Math.min(limitRaw, 50) : 20;
      const cursorRaw = Number(req.query?.cursor);
      const cursor = Number.isFinite(cursorRaw) && cursorRaw > 0 ? cursorRaw : void 0;
      const data = await listUserInbox(googleAuth.accessToken, caller.uid, limit, cursor);
      return sendJson(res, 200, {
        success: true,
        items: data.items,
        unreadCount: data.unreadCount,
        hasMore: data.hasMore,
        nextCursor: data.nextCursor
      });
    }
    const body = parseRequestBody(req);
    const action = sanitizeShortText(body.action, 32);
    if (action === "mark_read") {
      const inboxId = sanitizeId(body.inboxId, 180);
      if (!inboxId) {
        return sendJson(res, 400, { success: false, error: "inboxId is required." });
      }
      const updated = await markInboxEntryRead(googleAuth.accessToken, caller.uid, inboxId);
      return sendJson(res, 200, { success: true, updated });
    }
    if (action === "mark_all_read") {
      const updatedCount = await markAllInboxRead(googleAuth.accessToken, caller.uid);
      return sendJson(res, 200, { success: true, updatedCount });
    }
    if (action === "delete") {
      const inboxId = sanitizeId(body.inboxId, 180);
      if (!inboxId) {
        return sendJson(res, 400, { success: false, error: "inboxId is required." });
      }
      const deleted = await deleteInboxEntry(googleAuth.accessToken, caller.uid, inboxId);
      return sendJson(res, 200, { success: true, deleted });
    }
    return sendJson(res, 400, {
      success: false,
      error: "Unsupported inbox action. Use mark_read, mark_all_read, or delete."
    });
  } catch (err) {
    if (err instanceof DeviceOwnershipError || err?.statusCode === 403) {
      return sendJson(res, 403, { success: false, error: err?.message || "Forbidden" });
    }
    const diagnostic = buildSanitizedFirestoreFailurePayload("Failed to access notification inbox", err);
    console.error("[Notifications] Inbox error:", diagnostic);
    return sendJson(res, 500, diagnostic);
  }
}
async function handleUserDevices(req, res) {
  if (applyNotificationCors(req, res)) return;
  if (req.method !== "GET" && req.method !== "PATCH") {
    return sendJson(res, 405, { success: false, error: "Method Not Allowed" });
  }
  let caller;
  try {
    caller = await requireAuthenticatedUser(req);
  } catch (err) {
    return sendJson(res, err?.statusCode || 401, {
      success: false,
      error: err?.message || "Unauthorized"
    });
  }
  if (!checkRateLimit(`devices:${caller.uid}`, 40, 6e4)) {
    return sendJson(res, 429, { success: false, error: "Rate limit exceeded." });
  }
  const googleAuth = await getNotificationsGoogleAccessToken(req);
  if (!googleAuth.accessToken) {
    return sendJson(res, 503, {
      success: false,
      error: `Device registry auth unavailable (${googleAuth.stage || "google_auth"}).`
    });
  }
  try {
    if (req.method === "GET") {
      const devices = await listUserDevicesAll(googleAuth.accessToken, caller.uid);
      return sendJson(res, 200, { success: true, devices });
    }
    const body = parseRequestBody(req);
    const installationId = sanitizeId(body.installationId, 96);
    if (!installationId) {
      return sendJson(res, 400, { success: false, error: "installationId is required." });
    }
    if (typeof body.enabled !== "boolean") {
      return sendJson(res, 400, { success: false, error: "enabled boolean is required." });
    }
    const updated = await setDeviceEnabledByOwner(
      googleAuth.accessToken,
      installationId,
      caller.uid,
      body.enabled
    );
    if (!updated) {
      return sendJson(res, 404, { success: false, error: "Device registration not found." });
    }
    return sendJson(res, 200, { success: true, device: updated });
  } catch (err) {
    if (err instanceof DeviceOwnershipError || err?.statusCode === 403) {
      return sendJson(res, 403, { success: false, error: err?.message || "Forbidden" });
    }
    const diagnostic = buildSanitizedFirestoreFailurePayload("Failed to manage user devices", err);
    console.error("[Notifications] User devices error:", diagnostic);
    return sendJson(res, 500, diagnostic);
  }
}
async function handleAdminCampaigns(req, res) {
  if (applyNotificationCors(req, res)) return;
  if (req.method !== "GET" && req.method !== "POST") {
    return sendJson(res, 405, { success: false, error: "Method Not Allowed" });
  }
  let admin;
  try {
    admin = await requireVerifiedAdmin(req);
  } catch (err) {
    return sendJson(res, err?.statusCode || 403, {
      success: false,
      error: err?.message || "Forbidden: Verified administrator privileges required."
    });
  }
  if (!checkRateLimit(`admin-camp:${admin.uid}`, 45, 6e4)) {
    return sendJson(res, 429, { success: false, error: "Admin campaign rate limit reached." });
  }
  const googleAuth = await getNotificationsGoogleAccessToken(req);
  if (!googleAuth.accessToken) {
    return sendJson(res, 503, {
      success: false,
      error: `Notification backend auth unavailable (${googleAuth.stage || "google_auth"}): ${sanitizeDiagnosticText(
        googleAuth.error || "missing WIF credentials"
      )}`
    });
  }
  try {
    if (req.method === "GET") {
      const [systemConfig, myTestDevices, allowlistRaw, allCampaigns, registrySummary] = await Promise.all([
        getGlobalSystemConfig(googleAuth.accessToken),
        listUserActiveDevices(googleAuth.accessToken, admin.uid),
        listTestAllowlist(googleAuth.accessToken),
        listNotificationCampaigns(googleAuth.accessToken, 50),
        getRegistryDiagnosticsSummary(googleAuth.accessToken)
      ]);
      const allowlist = await Promise.all(
        allowlistRaw.map(async (acc) => {
          const devices = await listUserActiveDevices(googleAuth.accessToken, acc.uid).catch(
            () => []
          );
          return {
            ...acc,
            activeDeviceCount: devices.length,
            androidDeviceCount: devices.filter((d) => d.platform === "android_native").length,
            webDeviceCount: devices.filter((d) => d.platform !== "android_native").length
          };
        })
      );
      const drafts = allCampaigns.filter((c) => c.status === "draft");
      const campaigns = allCampaigns.filter((c) => c.status !== "draft");
      return sendJson(res, 200, {
        success: true,
        adminEmail: admin.email,
        globalOutboundPaused: systemConfig.globalOutboundPaused,
        systemConfigSource: systemConfig.source,
        registrySummary,
        categories: Object.values(NOTIFICATION_CATEGORIES),
        audiences: Object.values(AUDIENCE_SPECS),
        destinations: Object.values(VALIDATED_DESTINATIONS),
        templates: NOTIFICATION_TEMPLATES,
        myTestDevices,
        allowlist,
        drafts,
        campaigns
      });
    }
    const body = parseRequestBody(req);
    const action = sanitizeShortText(body.action, 40);
    if (action === "preview_audience") {
      const audienceSpec = resolveAudienceSpec(body.audienceType);
      const catSpec = resolveCampaignCategory(body.category) || NOTIFICATION_CATEGORIES.important_updates;
      if (!audienceSpec) {
        return sendJson(res, 400, { success: false, error: "Unsupported audienceType." });
      }
      const plan = await resolveCampaignAudience(googleAuth.accessToken, {
        adminUid: admin.uid,
        audienceType: audienceSpec.key,
        category: catSpec.key,
        platformFilter: normalizePlatformFilter(body.platformFilter),
        targetInstallationId: sanitizeId(body.targetInstallationId, 96) || null,
        targetUid: sanitizeId(body.targetUid, 128) || null,
        bypassQuietAndCapsForAdminTest: typeof body.bypassQuietAndCapsForAdminTest === "boolean" ? body.bypassQuietAndCapsForAdminTest : void 0
      });
      return sendJson(res, 200, {
        success: true,
        preview: toPublicAudiencePreview(plan)
      });
    }
    if (action === "save_draft") {
      const title = sanitizeShortText(body.title, 100);
      const msgBody = sanitizeShortText(body.body, 300);
      const catSpec = resolveCampaignCategory(body.category);
      const destSpec = resolveValidatedDestination(body.destination);
      const audienceSpec = resolveAudienceSpec(body.audienceType);
      if (!title || !msgBody) {
        return sendJson(res, 400, { success: false, error: "Title and message body are required." });
      }
      if (!catSpec || !destSpec || !audienceSpec) {
        return sendJson(res, 400, {
          success: false,
          error: "Valid category, destination, and audienceType are required."
        });
      }
      const now = Date.now();
      const existingDraftId = sanitizeId(body.draftId, 96);
      let draftId = `camp_${now}_${import_crypto5.default.randomBytes(4).toString("hex")}`;
      let createdAt = now;
      if (existingDraftId && existingDraftId.startsWith("camp_")) {
        const existing = await getNotificationCampaign(googleAuth.accessToken, existingDraftId);
        if (existing && existing.status === "draft") {
          draftId = existing.id;
          createdAt = existing.createdAt;
        }
      }
      const draft = {
        id: draftId,
        status: "draft",
        scope: audienceSpec.scope,
        idempotencyKey: null,
        title,
        body: msgBody,
        category: catSpec.key,
        destination: destSpec.key,
        destinationPath: destSpec.path,
        audienceType: audienceSpec.key,
        targetInstallationId: sanitizeId(body.targetInstallationId, 96) || null,
        targetUid: sanitizeId(body.targetUid, 128) || null,
        platformFilter: audienceSpec.forcedPlatformFilter || normalizePlatformFilter(body.platformFilter),
        createdByUid: admin.uid,
        createdByEmail: admin.email || "admin",
        createdAt,
        updatedAt: now,
        sentAt: null,
        metrics: {
          eligibleUsers: 0,
          eligibleDevices: 0,
          pushEligibleDevices: 0,
          suppressedQuietOrCap: 0,
          suppressedOptOut: 0,
          fcmAccepted: 0,
          fcmRejected: 0,
          invalidRegistrations: 0,
          inboxEntriesCreated: 0,
          openEvents: 0
        }
      };
      await saveNotificationCampaign(googleAuth.accessToken, draft);
      await recordCampaignAuditLog(googleAuth.accessToken, {
        action: "campaign_draft_saved",
        actorUid: admin.uid,
        actorEmail: admin.email || "admin",
        campaignId: draft.id,
        audienceType: draft.audienceType
      }).catch(() => {
      });
      return sendJson(res, 200, { success: true, draft });
    }
    if (action === "cancel_draft") {
      const draftId = sanitizeId(body.draftId, 96);
      if (!draftId) {
        return sendJson(res, 400, { success: false, error: "draftId is required." });
      }
      const existing = await getNotificationCampaign(googleAuth.accessToken, draftId);
      if (!existing || existing.status !== "draft") {
        return sendJson(res, 404, { success: false, error: "Draft campaign not found." });
      }
      const cancelled = {
        ...existing,
        status: "cancelled",
        updatedAt: Date.now()
      };
      await saveNotificationCampaign(googleAuth.accessToken, cancelled);
      await recordCampaignAuditLog(googleAuth.accessToken, {
        action: "campaign_draft_cancelled",
        actorUid: admin.uid,
        actorEmail: admin.email || "admin",
        campaignId: draftId
      }).catch(() => {
      });
      return sendJson(res, 200, { success: true, campaign: cancelled });
    }
    if (action === "send_campaign") {
      const result = await executeCampaignDispatch(
        googleAuth.accessToken,
        { uid: admin.uid, email: admin.email || "admin" },
        {
          draftId: sanitizeId(body.draftId, 96) || null,
          idempotencyKey: sanitizeId(body.idempotencyKey, 96) || null,
          title: sanitizeShortText(body.title, 100),
          body: sanitizeShortText(body.body, 300),
          category: sanitizeShortText(body.category, 40),
          destination: sanitizeShortText(body.destination, 48),
          audienceType: sanitizeShortText(body.audienceType, 40),
          platformFilter: sanitizeShortText(body.platformFilter, 16) || "both",
          targetInstallationId: sanitizeId(body.targetInstallationId, 96) || null,
          targetUid: sanitizeId(body.targetUid, 128) || null,
          bypassQuietAndCapsForAdminTest: typeof body.bypassQuietAndCapsForAdminTest === "boolean" ? body.bypassQuietAndCapsForAdminTest : void 0,
          confirmed: body.confirmed === true,
          enableGlobalBroadcasts: body.enableGlobalBroadcasts === true
        }
      );
      return sendJson(res, 200, {
        success: true,
        deduplicated: result.deduplicated,
        campaign: result.campaign,
        deliveryNote: result.deliveryNote
      });
    }
    if (action === "set_global_pause") {
      if (typeof body.paused !== "boolean") {
        return sendJson(res, 400, { success: false, error: "paused boolean is required." });
      }
      if (body.paused === false && body.confirmed !== true) {
        return sendJson(res, 400, {
          success: false,
          error: "Explicit confirmation is required before enabling production broadcasts."
        });
      }
      const updated = await setGlobalOutboundPaused(
        googleAuth.accessToken,
        body.paused,
        admin.uid,
        admin.email || "admin"
      );
      return sendJson(res, 200, {
        success: true,
        globalOutboundPaused: updated.globalOutboundPaused,
        updatedAt: updated.updatedAt
      });
    }
    if (action === "lookup_user") {
      const query = sanitizeShortText(body.query, 100);
      if (query.length < 2) {
        return sendJson(res, 400, { success: false, error: "Enter at least 2 characters to search." });
      }
      const [profiles, allowlist] = await Promise.all([
        lookupUserProfiles(googleAuth.accessToken, query),
        listTestAllowlist(googleAuth.accessToken)
      ]);
      const allowSet = new Set(allowlist.map((a) => a.uid));
      const enriched = await Promise.all(
        profiles.map(async (p) => {
          const devices = await listUserActiveDevices(googleAuth.accessToken, p.uid).catch(
            () => []
          );
          return {
            uid: p.uid,
            email: p.email,
            displayName: p.displayName,
            targetExam: p.targetExam,
            isAllowlisted: allowSet.has(p.uid) || p.uid === admin.uid,
            activeDeviceCount: devices.length,
            androidDeviceCount: devices.filter((d) => d.platform === "android_native").length,
            webDeviceCount: devices.filter((d) => d.platform !== "android_native").length
          };
        })
      );
      return sendJson(res, 200, { success: true, users: enriched });
    }
    if (action === "add_test_account") {
      const targetUid = sanitizeId(body.uid, 128);
      if (!targetUid) {
        return sendJson(res, 400, { success: false, error: "Valid target uid is required." });
      }
      const profiles = await lookupUserProfiles(googleAuth.accessToken, targetUid);
      const matched = profiles.find((p) => p.uid === targetUid);
      const record = await upsertTestAllowlistAccount(googleAuth.accessToken, {
        uid: targetUid,
        email: matched?.email || sanitizeShortText(body.email, 120),
        displayName: matched?.displayName || sanitizeShortText(body.displayName, 80) || "Test Account",
        note: sanitizeShortText(body.note, 140),
        addedByEmail: admin.email || "admin"
      });
      await recordCampaignAuditLog(googleAuth.accessToken, {
        action: "test_allowlist_added",
        actorUid: admin.uid,
        actorEmail: admin.email || "admin",
        detail: `Added test receiver UID ${targetUid}`
      }).catch(() => {
      });
      return sendJson(res, 200, { success: true, account: record });
    }
    if (action === "remove_test_account") {
      const targetUid = sanitizeId(body.uid, 128);
      if (!targetUid) {
        return sendJson(res, 400, { success: false, error: "Valid target uid is required." });
      }
      await removeTestAllowlistAccount(googleAuth.accessToken, targetUid);
      await recordCampaignAuditLog(googleAuth.accessToken, {
        action: "test_allowlist_removed",
        actorUid: admin.uid,
        actorEmail: admin.email || "admin",
        detail: `Removed test receiver UID ${targetUid}`
      }).catch(() => {
      });
      return sendJson(res, 200, { success: true, removedUid: targetUid });
    }
    return sendJson(res, 400, { success: false, error: `Unsupported action: ${action}` });
  } catch (err) {
    if (err instanceof CampaignDispatchError) {
      return sendJson(res, err.statusCode, {
        success: false,
        code: err.code,
        error: err.message
      });
    }
    const diagnostic = buildSanitizedFirestoreFailurePayload(
      "Admin campaign operation failed",
      err
    );
    console.error("[Notifications Admin] Campaign error:", diagnostic);
    return sendJson(res, 500, diagnostic);
  }
}

// server.ts
import_dotenv.default.config();
var app = (0, import_express.default)();
var isProduction = process.env.NODE_ENV === "production" || typeof __filename === "string" && __filename.endsWith(".cjs") || typeof process.argv[1] === "string" && process.argv[1].endsWith(".cjs");
var PORT = isProduction ? Number(process.env.PORT) || 3e3 : 3e3;
var genAIClient = null;
function getGenAI() {
  const apiKey = process.env.GEMINI_API_KEY || process.env.API_KEY || process.env.VITE_GEMINI_API_KEY;
  if (!apiKey) {
    return null;
  }
  if (!genAIClient) {
    genAIClient = new import_genai.GoogleGenAI({
      apiKey,
      httpOptions: {
        headers: {
          "User-Agent": "aistudio-build"
        }
      }
    });
  }
  return genAIClient;
}
app.use(import_express.default.json({ limit: "50mb" }));
app.use(import_express.default.urlencoded({ limit: "50mb", extended: true }));
var mailTransporter = null;
async function getMailTransporter() {
  if (mailTransporter) return mailTransporter;
  const smtpHost = process.env.SMTP_HOST;
  const smtpPort = process.env.SMTP_PORT ? parseInt(process.env.SMTP_PORT, 10) : 587;
  const smtpUser = process.env.SMTP_USER || process.env.GMAIL_USER;
  const smtpPass = process.env.SMTP_PASS || process.env.GMAIL_APP_PASSWORD;
  if (smtpHost && smtpUser && smtpPass) {
    mailTransporter = import_nodemailer.default.createTransport({
      host: smtpHost,
      port: smtpPort,
      secure: smtpPort === 465,
      auth: {
        user: smtpUser,
        pass: smtpPass
      }
    });
    console.log(`[EMAIL SERVICE] Initialized SMTP transporter for host: ${smtpHost} as ${smtpUser}`);
  } else if (process.env.GMAIL_USER && process.env.GMAIL_APP_PASSWORD) {
    mailTransporter = import_nodemailer.default.createTransport({
      service: "gmail",
      auth: {
        user: process.env.GMAIL_USER,
        pass: process.env.GMAIL_APP_PASSWORD
      }
    });
    console.log(`[EMAIL SERVICE] Initialized Gmail transporter for ${process.env.GMAIL_USER}`);
  } else {
    try {
      const testAccount = await import_nodemailer.default.createTestAccount();
      mailTransporter = import_nodemailer.default.createTransport({
        host: testAccount.smtp.host,
        port: testAccount.smtp.port,
        secure: testAccount.smtp.secure,
        auth: {
          user: testAccount.user,
          pass: testAccount.pass
        }
      });
      console.log(`[EMAIL SERVICE] Created development SMTP transporter (${testAccount.user})`);
    } catch (e) {
      mailTransporter = import_nodemailer.default.createTransport({
        host: "localhost",
        port: 1025,
        ignoreTLS: true
      });
    }
  }
  return mailTransporter;
}
var otpStore = /* @__PURE__ */ new Map();
setInterval(() => {
  const now = Date.now();
  for (const [email, entry] of otpStore.entries()) {
    if (entry.expiresAt < now) {
      otpStore.delete(email);
    }
  }
}, 60 * 1e3);
app.post("/api/auth/send-otp", async (req, res) => {
  try {
    const { email, name } = req.body;
    if (!email || typeof email !== "string" || !email.includes("@")) {
      return res.status(400).json({ error: "A valid email address is required." });
    }
    const normalizedEmail = email.trim().toLowerCase();
    const existing = otpStore.get(normalizedEmail);
    const now = Date.now();
    if (existing && now - existing.lastSentAt < 30 * 1e3) {
      const waitSec = Math.ceil((30 * 1e3 - (now - existing.lastSentAt)) / 1e3);
      return res.status(429).json({
        error: `Please wait ${waitSec} seconds before requesting a new OTP.`
      });
    }
    const otpCode = Math.floor(1e5 + Math.random() * 9e5).toString();
    const expiresAt = now + 10 * 60 * 1e3;
    otpStore.set(normalizedEmail, {
      otp: otpCode,
      expiresAt,
      attempts: 0,
      lastSentAt: now
    });
    const senderName = "VocabClash Arena";
    const senderEmail = process.env.SMTP_FROM || process.env.GMAIL_USER || "noreply@vocabclash.app";
    const aspirantName = name?.trim() || "Aspirant";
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
              \u26A1 VOCABCLASH ARENA
            </div>
            <div style="font-size: 12px; color: #cbd5e1; font-weight: 600; text-transform: uppercase; letter-spacing: 1px;">
              Govt Exams Battleground \u2022 SSC \u2022 Banking \u2022 CDS \u2022 UPSC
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
              \u23F1\uFE0F This code is valid for <strong>10 minutes</strong>.
            </p>

            <div style="background-color: #1e1b4b; border-left: 4px solid #6366f1; padding: 12px 16px; border-radius: 6px; margin: 20px 0;">
              <p style="font-size: 12px; color: #cbd5e1; margin: 0; line-height: 1.5;">
                \u{1F512} <strong>Security Tip:</strong> Never share this OTP with anyone. VocabClash staff will never ask for your verification code.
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
        text: `Hello ${aspirantName},

Your VocabClash verification code is: ${otpCode}

This code will expire in 10 minutes.

Never share this code with anyone.`,
        html: htmlContent
      });
      console.log(`[EMAIL DISPATCHED] Verification email sent to ${normalizedEmail}. MessageId: ${info.messageId}`);
      if (import_nodemailer.default.getTestMessageUrl(info)) {
        console.log(`[ETHEREAL PREVIEW URL] ${import_nodemailer.default.getTestMessageUrl(info)}`);
      }
    } catch (mailErr) {
      console.error("[EMAIL DISPATCH ERROR]", mailErr);
    }
    res.json({
      success: true,
      message: `A 6-digit verification code was sent to ${normalizedEmail}. Please check your inbox and spam folder.`,
      expiresInMinutes: 10
    });
  } catch (error) {
    console.error("Error in send-otp:", error);
    res.status(500).json({ error: "Failed to send verification email. Please try again." });
  }
});
app.post("/api/auth/verify-otp", (req, res) => {
  try {
    const { email, otp } = req.body;
    if (!email || !otp) {
      return res.status(400).json({ error: "Email and OTP code are required." });
    }
    const normalizedEmail = email.trim().toLowerCase();
    const entry = otpStore.get(normalizedEmail);
    const now = Date.now();
    if (!entry) {
      return res.status(400).json({
        error: "No OTP found for this email or it has expired. Please request a new code."
      });
    }
    if (entry.expiresAt < now) {
      otpStore.delete(normalizedEmail);
      return res.status(400).json({
        error: "Verification code has expired. Please request a new one."
      });
    }
    if (entry.attempts >= 5) {
      otpStore.delete(normalizedEmail);
      return res.status(429).json({
        error: "Too many incorrect attempts. Please request a new verification code."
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
    otpStore.delete(normalizedEmail);
    res.json({
      success: true,
      message: "Email successfully verified!"
    });
  } catch (error) {
    console.error("Error in verify-otp:", error);
    res.status(500).json({ error: "Verification failed. Please try again." });
  }
});
function getRazorpay() {
  const keyId = process.env.RAZORPAY_KEY_ID;
  const keySecret = process.env.RAZORPAY_KEY_SECRET;
  if (!keyId || !keySecret) {
    return null;
  }
  return new import_razorpay.default({
    key_id: keyId,
    key_secret: keySecret
  });
}
app.get("/api/payment/config", (req, res) => {
  const keyId = process.env.RAZORPAY_KEY_ID || process.env.VITE_RAZORPAY_KEY_ID || null;
  res.json({
    enabled: Boolean(keyId),
    keyId: keyId || null,
    currency: "INR"
  });
});
app.post("/api/payment/create-order", async (req, res) => {
  try {
    const caller = await requireVerifiedEmailCaller(req, res, "Please verify your email address before purchasing VocabClash VIP.");
    if (!caller) return;
    const { amount, currency = "INR", receipt, notes } = req.body;
    if (!amount || amount <= 0) {
      return res.status(400).json({ error: "Invalid amount" });
    }
    const rzp = getRazorpay();
    if (!rzp) {
      const fallbackKeyId = process.env.RAZORPAY_KEY_ID || process.env.VITE_RAZORPAY_KEY_ID || "rzp_test_placeholder";
      return res.json({
        id: `order_sim_${Date.now()}`,
        amount: Math.round(amount * 100),
        currency,
        receipt: receipt || `rec_${Date.now()}`,
        status: "created",
        isSimulation: true,
        keyId: fallbackKeyId
      });
    }
    const options = {
      amount: Math.round(amount * 100),
      // amount in paise
      currency,
      receipt: receipt || `rcpt_${Date.now()}`,
      notes: { ...notes || {}, verifiedUid: caller.uid }
    };
    const order = await rzp.orders.create(options);
    res.json({
      ...order,
      keyId: process.env.RAZORPAY_KEY_ID
    });
  } catch (error) {
    console.error("Error creating Razorpay order:", error);
    res.status(500).json({
      error: error.message || "Failed to create Razorpay order"
    });
  }
});
app.post("/api/payment/verify", async (req, res) => {
  try {
    const caller = await requireVerifiedEmailCaller(req, res, "Please verify your email address before verifying VocabClash VIP payment.");
    if (!caller) return;
    const { razorpay_order_id, razorpay_payment_id, razorpay_signature } = req.body;
    const keySecret = process.env.RAZORPAY_KEY_SECRET;
    if (!keySecret) {
      return res.json({
        success: true,
        message: "Payment verified in development simulation mode"
      });
    }
    if (!razorpay_order_id || !razorpay_payment_id || !razorpay_signature) {
      return res.status(400).json({ success: false, error: "Missing verification parameters" });
    }
    const generatedSignature = import_crypto6.default.createHmac("sha256", keySecret).update(`${razorpay_order_id}|${razorpay_payment_id}`).digest("hex");
    const isValid = generatedSignature === razorpay_signature;
    if (isValid) {
      res.json({ success: true, message: "Payment verified successfully" });
    } else {
      res.status(400).json({ success: false, error: "Invalid payment signature" });
    }
  } catch (error) {
    console.error("Error verifying payment:", error);
    res.status(500).json({ success: false, error: error.message || "Verification failed" });
  }
});
function toFsValueHelper(val) {
  if (val === null || val === void 0) return { nullValue: null };
  if (typeof val === "boolean") return { booleanValue: val };
  if (typeof val === "number") {
    if (Number.isInteger(val)) return { integerValue: String(val) };
    return { doubleValue: val };
  }
  if (typeof val === "string") return { stringValue: val };
  if (Array.isArray(val)) {
    return { arrayValue: { values: val.map(toFsValueHelper) } };
  }
  if (typeof val === "object") {
    const fields = {};
    for (const [k, v] of Object.entries(val)) {
      if (v !== void 0) {
        fields[k] = toFsValueHelper(v);
      }
    }
    return { mapValue: { fields } };
  }
  return { stringValue: String(val) };
}
var cachedFirebasePublicKeys = {};
var firebaseKeysExpiry = 0;
async function getFirebasePublicKeys2() {
  const now = Date.now();
  if (cachedFirebasePublicKeys && firebaseKeysExpiry > now) {
    return cachedFirebasePublicKeys;
  }
  try {
    const res = await fetch(
      "https://www.googleapis.com/robot/v1/metadata/x509/securetoken@system.gserviceaccount.com"
    );
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const cacheControl = res.headers.get("cache-control") || "";
    const maxAgeMatch = cacheControl.match(/max-age=(\d+)/);
    const maxAgeSec = maxAgeMatch ? parseInt(maxAgeMatch[1], 10) : 3600;
    cachedFirebasePublicKeys = await res.json();
    firebaseKeysExpiry = now + maxAgeSec * 1e3;
    return cachedFirebasePublicKeys;
  } catch (err) {
    console.error("[Verify] Failed to fetch Firebase public certs:", err);
    if (Object.keys(cachedFirebasePublicKeys).length > 0) {
      return cachedFirebasePublicKeys;
    }
    throw new Error("Unable to fetch Firebase authentication keys");
  }
}
var FIREBASE_PROJECT_ID2 = "tactile-world-jq6d2";
async function verifyFirebaseIdToken2(token, projectId) {
  const parts = token.split(".");
  if (parts.length !== 3) {
    throw new Error("Malformed JWT token");
  }
  const [headerB64, payloadB64, signatureB64] = parts;
  let header;
  let payload;
  try {
    header = JSON.parse(Buffer.from(headerB64, "base64url").toString("utf8"));
    payload = JSON.parse(Buffer.from(payloadB64, "base64url").toString("utf8"));
  } catch {
    throw new Error("Invalid token encoding");
  }
  if (header.alg !== "RS256" || !header.kid) {
    throw new Error("Invalid token header algorithm or missing key ID");
  }
  const nowSec = Math.floor(Date.now() / 1e3);
  if (payload.exp && payload.exp < nowSec) {
    throw new Error("Token expired");
  }
  if (payload.iat && payload.iat > nowSec + 300) {
    throw new Error("Token issued in the future");
  }
  if (payload.aud !== projectId) {
    throw new Error(`Invalid audience: expected ${projectId}`);
  }
  if (payload.iss !== `https://securetoken.google.com/${projectId}`) {
    throw new Error("Invalid issuer");
  }
  if (!payload.sub || typeof payload.sub !== "string") {
    throw new Error("Missing token subject (UID)");
  }
  const publicKeys = await getFirebasePublicKeys2();
  const cert = publicKeys[header.kid];
  if (!cert) {
    throw new Error("Unknown key identifier (kid)");
  }
  const verifier = import_crypto6.default.createVerify("RSA-SHA256");
  verifier.update(`${headerB64}.${payloadB64}`);
  const isSignatureValid = verifier.verify(cert, signatureB64, "base64url");
  if (!isSignatureValid) {
    throw new Error("Cryptographic signature verification failed");
  }
  const signInProvider = typeof payload.firebase?.sign_in_provider === "string" ? payload.firebase.sign_in_provider : null;
  const cleanEmail = typeof payload.email === "string" ? payload.email.trim().toLowerCase() : "";
  const isAnonymousOrGuest = signInProvider === "anonymous" || cleanEmail.endsWith("@guest.vocabclash.internal");
  return {
    uid: payload.sub,
    email: payload.email,
    emailVerified: payload.email_verified === true,
    signInProvider,
    isAnonymousOrGuest
  };
}
async function extractVerifiedBearerCaller(req) {
  const authHeader = req.headers.authorization || "";
  if (!authHeader.startsWith("Bearer ")) {
    return null;
  }
  const idToken = authHeader.slice(7).trim();
  if (!idToken) return null;
  return verifyFirebaseIdToken2(idToken, FIREBASE_PROJECT_ID2);
}
async function requireVerifiedEmailCaller(req, res, verificationMessage) {
  const authHeader = req.headers.authorization || "";
  const idToken = authHeader.startsWith("Bearer ") ? authHeader.slice(7).trim() : "";
  if (!idToken) {
    res.status(401).json({
      success: false,
      code: "AUTH_REQUIRED",
      error: "Authentication required. Please sign in first."
    });
    return null;
  }
  let caller;
  try {
    caller = await verifyFirebaseIdToken2(idToken, FIREBASE_PROJECT_ID2);
  } catch (authErr) {
    res.status(401).json({
      success: false,
      code: "INVALID_AUTH_TOKEN",
      error: `Unauthorized: ${authErr?.message || "Invalid Firebase ID token"}`
    });
    return null;
  }
  if (caller.isAnonymousOrGuest || !caller.emailVerified) {
    res.status(403).json({
      success: false,
      code: "EMAIL_VERIFICATION_REQUIRED",
      error: verificationMessage
    });
    return null;
  }
  return caller;
}
var cachedServerPlayAccessToken = null;
var serverPlayTokenExpiry = 0;
async function getServerGooglePlayAccessToken(req) {
  const now = Date.now();
  if (cachedServerPlayAccessToken && serverPlayTokenExpiry > now + 6e4) {
    return cachedServerPlayAccessToken;
  }
  let vercelOidcToken = null;
  try {
    vercelOidcToken = await (0, import_oidc2.getVercelOidcToken)();
  } catch {
    vercelOidcToken = req?.headers?.["x-vercel-oidc-token"] || process.env.VERCEL_OIDC_TOKEN || null;
  }
  if (!vercelOidcToken) {
    console.warn("[WIF] Missing Vercel OIDC token in x-vercel-oidc-token header or VERCEL_OIDC_TOKEN env.");
    return null;
  }
  const projectNumber = process.env.GOOGLE_CLOUD_PROJECT_NUMBER || "970204579955";
  const poolId = process.env.GOOGLE_WIF_POOL_ID || "vercel";
  const providerId = process.env.GOOGLE_WIF_PROVIDER_ID || "vercel";
  const saEmail = process.env.GOOGLE_PLAY_SERVICE_ACCOUNT_EMAIL || "vocabclash-play-billing@tactile-world-jq6d2.iam.gserviceaccount.com";
  const stsAudience = `//iam.googleapis.com/projects/${projectNumber}/locations/global/workloadIdentityPools/${poolId}/providers/${providerId}`;
  let federatedToken = "";
  try {
    const stsRes = await fetch("https://sts.googleapis.com/v1/token", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        audience: stsAudience,
        grantType: "urn:ietf:params:oauth:grant-type:token-exchange",
        requestedTokenType: "urn:ietf:params:oauth:token-type:access_token",
        scope: "https://www.googleapis.com/auth/cloud-platform",
        subjectTokenType: "urn:ietf:params:oauth:token-type:jwt",
        subjectToken: vercelOidcToken
      })
    });
    if (!stsRes.ok) {
      const stsErr = await stsRes.text();
      console.error("[WIF] STS token exchange failed:", stsRes.status, stsErr);
      return null;
    }
    const stsData = await stsRes.json();
    federatedToken = stsData.access_token;
  } catch (err) {
    console.error("[WIF] STS request network exception:", err?.message || err);
    return null;
  }
  if (!federatedToken) {
    console.error("[WIF] STS response missing access_token");
    return null;
  }
  const impersonateUrl = `https://iamcredentials.googleapis.com/v1/projects/-/serviceAccounts/${encodeURIComponent(saEmail)}:generateAccessToken`;
  let googleAccessToken = "";
  let expireTimeStr = null;
  try {
    const iamRes = await fetch(impersonateUrl, {
      method: "POST",
      headers: {
        "Authorization": `Bearer ${federatedToken}`,
        "Content-Type": "application/json"
      },
      body: JSON.stringify({
        scope: [
          "https://www.googleapis.com/auth/androidpublisher",
          "https://www.googleapis.com/auth/datastore"
        ]
      })
    });
    if (!iamRes.ok) {
      const iamErr = await iamRes.text();
      console.error("[WIF] IAM service account impersonation failed:", iamRes.status, iamErr);
      return null;
    }
    const iamData = await iamRes.json();
    googleAccessToken = iamData.accessToken;
    expireTimeStr = iamData.expireTime;
  } catch (err) {
    console.error("[WIF] IAM request network exception:", err?.message || err);
    return null;
  }
  if (!googleAccessToken) {
    console.error("[WIF] IAM response missing accessToken");
    return null;
  }
  cachedServerPlayAccessToken = googleAccessToken;
  serverPlayTokenExpiry = expireTimeStr ? new Date(expireTimeStr).getTime() : now + 36e5;
  return cachedServerPlayAccessToken;
}
app.post("/api/payments/google/verify", async (req, res) => {
  try {
    const projectId = "tactile-world-jq6d2";
    const databaseId = "ai-studio-vocabclashgovtex-f49a3d8d-a36c-4264-be13-35bd86c794c3";
    const packageName = process.env.GOOGLE_PLAY_PACKAGE_NAME || "in.vocabclash.twa";
    const baseUrl = `https://firestore.googleapis.com/v1/projects/${projectId}/databases/${databaseId}/documents`;
    const authHeader = req.headers.authorization || "";
    const isBearer = authHeader.startsWith("Bearer ");
    const idToken = isBearer ? authHeader.slice(7).trim() : "";
    if (!idToken) {
      return res.status(401).json({
        success: false,
        verified: false,
        error: "Unauthorized: Missing Firebase ID token in Authorization header"
      });
    }
    let verifiedCaller;
    try {
      verifiedCaller = await verifyFirebaseIdToken2(idToken, projectId);
    } catch (authErr) {
      return res.status(401).json({
        success: false,
        verified: false,
        error: `Unauthorized: ${authErr.message}`
      });
    }
    const verifiedUid = verifiedCaller.uid;
    const { purchaseToken, sku, productId, planId, isRestore } = req.body || {};
    const isRestoreRequest = isRestore === true;
    if (verifiedCaller.isAnonymousOrGuest) {
      return res.status(403).json({
        success: false,
        verified: false,
        code: "EMAIL_VERIFICATION_REQUIRED",
        error: "Please sign in with a verified email or Google account before purchasing VocabClash VIP."
      });
    }
    if (!verifiedCaller.emailVerified && !isRestoreRequest) {
      return res.status(403).json({
        success: false,
        verified: false,
        code: "EMAIL_VERIFICATION_REQUIRED",
        error: "Please verify your email address before purchasing VocabClash VIP."
      });
    }
    if (!purchaseToken || typeof purchaseToken !== "string" || purchaseToken.trim().length < 5) {
      return res.status(400).json({
        success: false,
        verified: false,
        error: "Invalid or missing Google Play purchase token. Entitlement not granted."
      });
    }
    const candidateProduct = (productId || sku || "").trim();
    const serverAccessToken = await getServerGooglePlayAccessToken(req);
    if (!serverAccessToken) {
      console.warn("[Google Play] Keyless Vercel OIDC / WIF authentication could not be completed.");
      return res.status(503).json({
        success: false,
        verified: false,
        error: "Keyless Vercel OIDC / Workload Identity Federation authentication failed. Please ensure OpenID Connect is enabled in Vercel project settings."
      });
    }
    const tokenHash = import_crypto6.default.createHash("sha256").update(purchaseToken).digest("hex");
    const tokenRecordUrl = `${baseUrl}/google_play_purchases/${tokenHash}`;
    let existingTokenClaimedByCaller = false;
    try {
      const existingTokenRes = await fetch(tokenRecordUrl, {
        headers: { "Authorization": `Bearer ${serverAccessToken}` }
      });
      if (existingTokenRes.ok) {
        const tokenDoc = await existingTokenRes.json();
        const claimedBy = tokenDoc?.fields?.claimedByUid?.stringValue;
        if (claimedBy && claimedBy !== verifiedUid) {
          console.warn(`[Token Replay] Purchase token already claimed by ${claimedBy}, caller is ${verifiedUid}`);
          return res.status(409).json({
            success: false,
            verified: false,
            error: "This Google Play purchase has already been claimed by another account."
          });
        }
        if (claimedBy === verifiedUid) {
          existingTokenClaimedByCaller = true;
        }
      }
    } catch (replayErr) {
      console.warn("[Token Replay] Check notice:", replayErr);
    }
    if (!verifiedCaller.emailVerified && isRestoreRequest && !existingTokenClaimedByCaller) {
      let existingUserIsPremium = false;
      try {
        const userDocRes = await fetch(`${baseUrl}/users/${verifiedUid}`, {
          headers: { "Authorization": `Bearer ${serverAccessToken}` }
        });
        if (userDocRes.ok) {
          const userDoc = await userDocRes.json();
          existingUserIsPremium = userDoc?.fields?.subscription?.mapValue?.fields?.isPremium?.booleanValue === true;
        }
      } catch {
      }
      if (!existingUserIsPremium) {
        return res.status(403).json({
          success: false,
          verified: false,
          code: "EMAIL_VERIFICATION_REQUIRED",
          error: "Please verify your email address before activating a new VocabClash VIP purchase."
        });
      }
    }
    let verifiedProductId = candidateProduct;
    let verifiedExpiryTimeMs = null;
    let verifiedOrderId = `GPA-${Date.now()}`;
    let verifiedState = "ACTIVE";
    let isAcknowledged = false;
    if (candidateProduct !== "vocabclash_lifetime") {
      const playUrl = `https://androidpublisher.googleapis.com/androidpublisher/v3/applications/${packageName}/purchases/subscriptionsv2/tokens/${encodeURIComponent(purchaseToken)}`;
      const playRes = await fetch(playUrl, {
        headers: { "Authorization": `Bearer ${serverAccessToken}` }
      });
      if (!playRes.ok) {
        const playErr = await playRes.text();
        console.error("[Google Play API] Subscription verification error:", playRes.status, playErr);
        return res.status(400).json({
          success: false,
          verified: false,
          error: `Google Play API rejected purchase verification (${playRes.status})`
        });
      }
      const subData = await playRes.json();
      const state = subData.subscriptionState;
      const lineItem = subData.lineItems?.[0];
      verifiedProductId = lineItem?.productId || candidateProduct;
      isAcknowledged = subData.acknowledgementState === "ACKNOWLEDGEMENT_STATE_ACKNOWLEDGED";
      verifiedOrderId = subData.latestOrderId || verifiedOrderId;
      const expiryTimeIso = lineItem?.expiryTime;
      if (expiryTimeIso) {
        verifiedExpiryTimeMs = new Date(expiryTimeIso).getTime();
      }
      const nowMs = Date.now();
      const isCurrentlyEntitled = state === "SUBSCRIPTION_STATE_ACTIVE" || state === "SUBSCRIPTION_STATE_IN_GRACE_PERIOD" || state === "SUBSCRIPTION_STATE_CANCELED" && verifiedExpiryTimeMs !== null && verifiedExpiryTimeMs > nowMs;
      if (!isCurrentlyEntitled) {
        return res.status(400).json({
          success: false,
          verified: false,
          error: `Subscription is not currently active in Google Play (State: ${state})`
        });
      }
      verifiedState = state;
    } else {
      const playUrl = `https://androidpublisher.googleapis.com/androidpublisher/v3/applications/${packageName}/purchases/productsv2/tokens/${encodeURIComponent(purchaseToken)}`;
      const playRes = await fetch(playUrl, {
        headers: { "Authorization": `Bearer ${serverAccessToken}` }
      });
      if (!playRes.ok) {
        const playErr = await playRes.text();
        console.error("[Google Play API] Productsv2 verification error:", playRes.status, playErr);
        return res.status(400).json({
          success: false,
          verified: false,
          error: `Google Play API rejected product verification (${playRes.status})`
        });
      }
      const prodData = await playRes.json();
      const purchaseState = prodData.purchaseStateContext?.purchaseState || prodData.purchaseState || "";
      if (purchaseState !== "PURCHASED" && purchaseState !== 0) {
        return res.status(400).json({
          success: false,
          verified: false,
          error: `One-time purchase state is not complete (purchaseState: ${purchaseState || "UNKNOWN"})`
        });
      }
      const lineItems = Array.isArray(prodData.productLineItem) ? prodData.productLineItem : prodData.productLineItem ? [prodData.productLineItem] : Array.isArray(prodData.lineItems) ? prodData.lineItems : [];
      const hasLifetimeProduct = lineItems.some((item) => item.productId === "vocabclash_lifetime");
      if (!hasLifetimeProduct && prodData.productId !== "vocabclash_lifetime") {
        return res.status(400).json({
          success: false,
          verified: false,
          error: "Google Play response does not contain the vocabclash_lifetime product."
        });
      }
      verifiedProductId = "vocabclash_lifetime";
      const matchedItem = lineItems.find((item) => item.productId === "vocabclash_lifetime") || lineItems[0];
      verifiedOrderId = matchedItem?.orderId || prodData.orderId || prodData.latestOrderId || verifiedOrderId;
      isAcknowledged = prodData.acknowledgementState === "ACKNOWLEDGEMENT_STATE_ACKNOWLEDGED" || prodData.acknowledgementState === 1 || prodData.acknowledgementState === true;
      verifiedExpiryTimeMs = null;
      verifiedState = "PURCHASED";
    }
    const isLifetime = verifiedProductId === "vocabclash_lifetime";
    let effectivePlanId = planId || "quarterly";
    if (verifiedProductId === "vocabclash_monthly") effectivePlanId = "monthly";
    else if (verifiedProductId === "vocabclash_quarterly") effectivePlanId = "quarterly";
    else if (verifiedProductId === "vocabclash_half_yearly") effectivePlanId = "six_months";
    else if (verifiedProductId === "vocabclash_yearly") effectivePlanId = "annual";
    else if (verifiedProductId === "vocabclash_lifetime") effectivePlanId = "lifetime";
    const now = Date.now();
    const planName = isLifetime ? "Life Time" : effectivePlanId === "monthly" ? "Monthly" : effectivePlanId === "six_months" ? "6 Months" : effectivePlanId === "annual" ? "Annual" : "Quarterly";
    const renewDate = isLifetime ? "Lifetime Active" : verifiedExpiryTimeMs ? `Renews ${new Date(verifiedExpiryTimeMs).toLocaleDateString("en-US", {
      month: "short",
      day: "numeric",
      year: "numeric"
    })} at ${new Date(verifiedExpiryTimeMs).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" })}` : "Active Subscription";
    const subscriptionPayload = {
      isPremium: true,
      planId: effectivePlanId,
      planName,
      subscribedAt: now,
      renewalDate: renewDate,
      autoRenew: !isLifetime && verifiedState === "SUBSCRIPTION_STATE_ACTIVE",
      provider: "google_play",
      orderId: verifiedOrderId,
      purchaseType: isLifetime ? "one_time" : "subscription",
      expiresAt: isLifetime ? null : verifiedExpiryTimeMs,
      verifiedAt: now
    };
    const userDocUrl = `${baseUrl}/users/${verifiedUid}`;
    let userDocExists = false;
    try {
      const userDocCheckRes = await fetch(userDocUrl, {
        headers: { "Authorization": `Bearer ${serverAccessToken}` }
      });
      userDocExists = userDocCheckRes.ok;
    } catch {
      userDocExists = false;
    }
    const userWrite = userDocExists ? {
      update: {
        name: `projects/${projectId}/databases/${databaseId}/documents/users/${verifiedUid}`,
        fields: {
          subscription: toFsValueHelper(subscriptionPayload),
          updatedAt: toFsValueHelper(now)
        }
      },
      updateMask: {
        fieldPaths: ["subscription", "updatedAt"]
      }
    } : {
      update: {
        name: `projects/${projectId}/databases/${databaseId}/documents/users/${verifiedUid}`,
        fields: {
          uid: toFsValueHelper(verifiedUid),
          ...verifiedCaller.email ? { email: toFsValueHelper(verifiedCaller.email) } : {},
          subscription: toFsValueHelper(subscriptionPayload),
          updatedAt: toFsValueHelper(now)
        }
      },
      updateMask: {
        fieldPaths: ["uid", "subscription", "updatedAt", ...verifiedCaller.email ? ["email"] : []]
      }
    };
    const commitUrl = `${baseUrl}:commit`;
    const commitRes = await fetch(commitUrl, {
      method: "POST",
      headers: {
        "Authorization": `Bearer ${serverAccessToken}`,
        "Content-Type": "application/json"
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
                state: toFsValueHelper(verifiedState)
              }
            }
          }
        ]
      })
    });
    if (!commitRes.ok) {
      const errorText = await commitRes.text();
      console.error("[Google Play Verification] Firestore commit failed:", commitRes.status, errorText);
      return res.status(commitRes.status).json({
        success: false,
        verified: false,
        error: `Entitlement write failed (${commitRes.status}): ${errorText}`
      });
    }
    try {
      const verifyDocRes = await fetch(userDocUrl, {
        headers: { "Authorization": `Bearer ${serverAccessToken}` }
      });
      if (!verifyDocRes.ok) {
        console.error("[Google Play Verification] Entitlement users/{uid} could not be verified after commit");
        return res.status(500).json({
          success: false,
          verified: false,
          error: "Firestore entitlement could not be verified after commit."
        });
      }
      const verifyDocJson = await verifyDocRes.json();
      const confirmedSub = verifyDocJson?.fields?.subscription?.mapValue?.fields;
      if (!confirmedSub || confirmedSub?.isPremium?.booleanValue !== true) {
        console.error("[Google Play Verification] Entitlement subscription is not active in Firestore");
        return res.status(500).json({
          success: false,
          verified: false,
          error: "Firestore entitlement verification failed: subscription is not active."
        });
      }
    } catch (verifyReadErr) {
      console.error("[Google Play Verification] Post-commit user document read failed:", verifyReadErr);
      return res.status(500).json({
        success: false,
        verified: false,
        error: "Firestore entitlement could not be verified after commit."
      });
    }
    const purchaseDocUrl = `${baseUrl}/google_play_purchases/${tokenHash}`;
    try {
      const verifyPurchaseRes = await fetch(purchaseDocUrl, {
        headers: { "Authorization": `Bearer ${serverAccessToken}` }
      });
      if (!verifyPurchaseRes.ok) {
        console.error("[Google Play Verification] google_play_purchases/{tokenHash} could not be verified after commit");
        return res.status(500).json({
          success: false,
          verified: false,
          error: "Google Play token registry could not be confirmed in cloud database."
        });
      }
    } catch (verifyPurchaseErr) {
      console.error("[Google Play Verification] Post-commit token registry read failed:", verifyPurchaseErr);
      return res.status(500).json({
        success: false,
        verified: false,
        error: "Google Play token registry could not be confirmed in cloud database."
      });
    }
    res.json({
      success: true,
      verified: true,
      isAcknowledged,
      message: "Google Play purchase verified by Developer API and entitlement granted",
      subscription: subscriptionPayload
    });
  } catch (error) {
    console.error("Error during Google Play verification:", error);
    res.status(500).json({
      success: false,
      verified: false,
      error: error.message || "Google Play purchase verification failed"
    });
  }
});
var serverLobbies = /* @__PURE__ */ new Map();
var serverLiveRooms = /* @__PURE__ */ new Map();
var serverMatchmakingQueue = /* @__PURE__ */ new Map();
setInterval(() => {
  const now = Date.now();
  for (const [code, lobby] of serverLobbies.entries()) {
    if (lobby.expiresAt < now || lobby.status === "cancelled") {
      serverLobbies.delete(code);
    }
  }
  for (const [roomId, room] of serverLiveRooms.entries()) {
    if (room.updatedAt && now - room.updatedAt > 36e5) {
      serverLiveRooms.delete(roomId);
    }
  }
  for (const [uid, entry] of serverMatchmakingQueue.entries()) {
    if (entry.status === "cancelled" || now - entry.heartbeatAt > 12e3 || now - entry.createdAt > 2e4) {
      serverMatchmakingQueue.delete(uid);
    }
  }
}, 5e3);
app.post("/api/matchmaking/join", async (req, res) => {
  try {
    let bearerCaller = null;
    try {
      bearerCaller = await extractVerifiedBearerCaller(req);
    } catch (authErr) {
      return res.status(401).json({
        success: false,
        code: "INVALID_AUTH_TOKEN",
        error: `Unauthorized: ${authErr?.message || "Invalid Firebase ID token"}`
      });
    }
    const { player, category = "mixed", exam = "SSC CGL", roundCount = 10, questions = [] } = req.body;
    if (!player || !player.id) {
      return res.status(400).json({ success: false, error: "Player profile with id is required" });
    }
    if (bearerCaller) {
      if (!bearerCaller.isAnonymousOrGuest && !bearerCaller.emailVerified) {
        return res.status(403).json({
          success: false,
          code: "EMAIL_VERIFICATION_REQUIRED",
          error: "Please verify your email address to join competitive 1v1 matchmaking."
        });
      }
      if (player.id !== bearerCaller.uid) {
        return res.status(403).json({
          success: false,
          code: "UID_MISMATCH",
          error: "Authenticated user does not match matchmaking player ID."
        });
      }
    } else if (typeof player.email === "string" && player.email.trim().length > 0 && !player.email.trim().toLowerCase().endsWith("@guest.vocabclash.internal")) {
      return res.status(403).json({
        success: false,
        code: "EMAIL_VERIFICATION_REQUIRED",
        error: "Verified Firebase authentication is required for registered email accounts."
      });
    }
    const uid = bearerCaller ? bearerCaller.uid : player.id;
    const now = Date.now();
    let matchedCandidate = null;
    for (const [cId, candidate] of serverMatchmakingQueue.entries()) {
      if (cId !== uid && candidate.status === "waiting" && now - candidate.heartbeatAt < 12e3) {
        const matchesCategory = category === "mixed" || candidate.category === "mixed" || candidate.category === category;
        if (matchesCategory) {
          matchedCandidate = candidate;
          break;
        }
      }
    }
    if (matchedCandidate) {
      const sortedPair = [uid, matchedCandidate.uid].sort();
      const matchId = `duel_1v1_${sortedPair[0].slice(0, 6)}_${sortedPair[1].slice(0, 6)}_${Date.now()}`;
      const sharedQuestions = matchedCandidate.questions && matchedCandidate.questions.length > 0 ? matchedCandidate.questions : questions && questions.length > 0 ? questions : [];
      matchedCandidate.status = "matched";
      matchedCandidate.matchedRoomId = matchId;
      matchedCandidate.matchedOpponent = player;
      matchedCandidate.matchedQuestions = sharedQuestions;
      serverMatchmakingQueue.set(matchedCandidate.uid, matchedCandidate);
      const liveRoomData = {
        id: matchId,
        roomId: matchId,
        mode: roundCount === 10 ? "quick_duel" : "1v1_ranked",
        category,
        exam,
        roundCount,
        player1: player,
        player2: matchedCandidate.player,
        questions: sharedQuestions,
        status: "in_progress",
        scores: {
          [player.id]: 0,
          [matchedCandidate.player.id]: 0
        },
        combos: {
          [player.id]: 0,
          [matchedCandidate.player.id]: 0
        },
        answers: {
          [player.id]: [],
          [matchedCandidate.player.id]: []
        },
        completedPlayers: [],
        activeEmotes: [],
        createdAt: now,
        updatedAt: now
      };
      serverLiveRooms.set(matchId, liveRoomData);
      console.log(`[MATCHMAKING-SERVER] Instant match created: ${player.name} (${uid}) vs ${matchedCandidate.player.name} (${matchedCandidate.uid}) in room ${matchId}`);
      return res.json({
        success: true,
        matched: true,
        roomId: matchId,
        opponent: matchedCandidate.player,
        questions: sharedQuestions,
        isRealPlayer: true
      });
    }
    const myEntry = {
      uid,
      player,
      category,
      exam,
      roundCount,
      questions,
      status: "waiting",
      createdAt: now,
      heartbeatAt: now
    };
    serverMatchmakingQueue.set(uid, myEntry);
    console.log(`[MATCHMAKING-SERVER] Player entered queue: ${player.name} (${uid}). Waiting pool size: ${serverMatchmakingQueue.size}`);
    return res.json({
      success: true,
      matched: false,
      waiting: true
    });
  } catch (error) {
    console.error("Error in matchmaking join:", error);
    res.status(500).json({ success: false, error: error.message });
  }
});
app.post("/api/matchmaking/poll", (req, res) => {
  try {
    const { uid } = req.body;
    if (!uid) {
      return res.status(400).json({ success: false, error: "uid is required" });
    }
    const entry = serverMatchmakingQueue.get(uid);
    if (!entry) {
      return res.json({ success: true, matched: false, queueExpired: true });
    }
    entry.heartbeatAt = Date.now();
    serverMatchmakingQueue.set(uid, entry);
    if (entry.status === "matched" && entry.matchedRoomId && entry.matchedOpponent) {
      console.log(`[MATCHMAKING-SERVER] Poll returned match for ${uid} -> room ${entry.matchedRoomId}`);
      return res.json({
        success: true,
        matched: true,
        roomId: entry.matchedRoomId,
        opponent: entry.matchedOpponent,
        questions: entry.matchedQuestions || [],
        isRealPlayer: true
      });
    }
    return res.json({
      success: true,
      matched: false,
      status: entry.status
    });
  } catch (error) {
    res.status(500).json({ success: false, error: error.message });
  }
});
app.post("/api/matchmaking/leave", (req, res) => {
  try {
    const { uid } = req.body;
    if (uid) {
      serverMatchmakingQueue.delete(uid);
      console.log(`[MATCHMAKING-SERVER] Player ${uid} left matchmaking queue`);
    }
    res.json({ success: true });
  } catch (error) {
    res.status(500).json({ success: false, error: error.message });
  }
});
app.post("/api/lobby/create", async (req, res) => {
  try {
    const caller = await requireVerifiedEmailCaller(
      req,
      res,
      "Please verify your email address before creating a 6-digit Friend Lobby."
    );
    if (!caller) return;
    const {
      code: customCode,
      roomId: customRoomId,
      host,
      category = "mixed",
      exam = "SSC_CGL",
      roundCount = 20,
      questions = []
    } = req.body;
    if (!host || !host.id) {
      return res.status(400).json({ success: false, error: "Host player profile is required" });
    }
    if (host.id !== caller.uid) {
      return res.status(403).json({ success: false, error: "Host ID must match verified account UID" });
    }
    let code = customCode && typeof customCode === "string" ? customCode.trim().replace(/\D/g, "") : "";
    if (code.length !== 6) {
      code = Math.floor(1e5 + Math.random() * 9e5).toString();
      while (serverLobbies.has(code)) {
        code = Math.floor(1e5 + Math.random() * 9e5).toString();
      }
    }
    const roomId = customRoomId || `duel_friend_${code}_${Date.now()}`;
    const now = Date.now();
    const lobby = {
      code,
      roomId,
      host,
      category,
      exam,
      roundCount,
      status: "waiting",
      questions,
      hostReady: true,
      guestReady: false,
      createdAt: now,
      expiresAt: now + 36e5,
      // 1 hour TTL
      updatedAt: now
    };
    serverLobbies.set(code, lobby);
    console.log(`[LOBBY] Created/Registered 6-digit lobby ${code} by ${host.name} (${host.id})`);
    res.json({ success: true, code, roomId, lobby });
  } catch (error) {
    console.error("Error creating lobby:", error);
    res.status(500).json({ success: false, error: error.message || "Failed to create lobby" });
  }
});
app.post("/api/lobby/join", async (req, res) => {
  try {
    const caller = await requireVerifiedEmailCaller(
      req,
      res,
      "Please verify your email address before joining a 6-digit Friend Lobby."
    );
    if (!caller) return;
    const { code, guest } = req.body;
    if (!code || typeof code !== "string") {
      return res.status(400).json({ success: false, error: "6-digit room code is required" });
    }
    if (!guest || !guest.id) {
      return res.status(400).json({ success: false, error: "Guest player profile is required" });
    }
    if (guest.id !== caller.uid) {
      return res.status(403).json({ success: false, error: "Guest ID must match verified account UID" });
    }
    const cleanCode = code.trim().replace(/\D/g, "");
    const lobby = serverLobbies.get(cleanCode);
    if (!lobby) {
      return res.status(404).json({ success: false, error: `Room #${cleanCode} not found on server. Please check the code with your friend.` });
    }
    if (lobby.status !== "waiting" && lobby.guest?.id !== guest.id) {
      return res.status(400).json({ success: false, error: "Lobby is already full or battle is already in progress." });
    }
    if (lobby.expiresAt < Date.now()) {
      serverLobbies.delete(cleanCode);
      return res.status(410).json({ success: false, error: "This lobby has expired. Ask your friend to create a new one." });
    }
    lobby.guest = guest;
    lobby.guestReady = true;
    lobby.status = "ready";
    lobby.updatedAt = Date.now();
    serverLobbies.set(cleanCode, lobby);
    console.log(`[LOBBY] Player ${guest.name} (${guest.id}) joined lobby ${cleanCode}`);
    res.json({ success: true, lobby });
  } catch (error) {
    console.error("Error joining lobby:", error);
    res.status(500).json({ success: false, error: error.message || "Failed to join lobby" });
  }
});
app.get("/api/lobby/:code", (req, res) => {
  const code = (req.params.code || "").trim().replace(/\D/g, "");
  const lobby = serverLobbies.get(code);
  if (!lobby) {
    return res.status(404).json({ success: false, error: "Lobby not found" });
  }
  res.json({ success: true, lobby });
});
app.post("/api/lobby/start", async (req, res) => {
  try {
    const caller = await requireVerifiedEmailCaller(
      req,
      res,
      "Please verify your email address before starting a Friend Lobby match."
    );
    if (!caller) return;
    const { code, hostId, questions } = req.body;
    const cleanCode = (code || "").trim().replace(/\D/g, "");
    const lobby = serverLobbies.get(cleanCode);
    if (!lobby) {
      return res.status(404).json({ success: false, error: "Lobby not found" });
    }
    if (lobby.host.id !== caller.uid || lobby.host.id !== hostId) {
      return res.status(403).json({ success: false, error: "Only the host can start the duel" });
    }
    if (!lobby.guest) {
      return res.status(400).json({ success: false, error: "Waiting for friend to join before starting" });
    }
    lobby.status = "in_progress";
    if (questions && Array.isArray(questions) && questions.length > 0) {
      lobby.questions = questions;
    }
    lobby.updatedAt = Date.now();
    serverLobbies.set(cleanCode, lobby);
    const liveRoomData = {
      id: lobby.roomId,
      roomId: lobby.roomId,
      mode: "friend_lobby",
      category: lobby.category,
      exam: lobby.exam,
      roundCount: lobby.roundCount,
      player1: lobby.host,
      player2: lobby.guest,
      questions: lobby.questions || questions || [],
      status: "in_progress",
      scores: {
        [lobby.host.id]: 0,
        [lobby.guest.id]: 0
      },
      combos: {
        [lobby.host.id]: 0,
        [lobby.guest.id]: 0
      },
      answers: {
        [lobby.host.id]: [],
        [lobby.guest.id]: []
      },
      completedPlayers: [],
      activeEmotes: [],
      createdAt: Date.now(),
      updatedAt: Date.now()
    };
    serverLiveRooms.set(lobby.roomId, liveRoomData);
    console.log(`[LOBBY] Match started for room ${cleanCode} (RoomId: ${lobby.roomId})`);
    res.json({ success: true, lobby, liveRoom: liveRoomData });
  } catch (error) {
    console.error("Error starting lobby:", error);
    res.status(500).json({ success: false, error: error.message || "Failed to start match" });
  }
});
app.post("/api/match/room/sync", (req, res) => {
  try {
    const { roomId, playerId, score, combo, answerRecord, emote, isLastQuestion } = req.body;
    if (!roomId) {
      return res.status(400).json({ success: false, error: "roomId is required" });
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
        updatedAt: Date.now()
      };
      serverLiveRooms.set(roomId, room);
    }
    if (playerId) {
      if (typeof score === "number") {
        room.scores = room.scores || {};
        room.scores[playerId] = score;
      }
      if (typeof combo === "number") {
        room.combos = room.combos || {};
        room.combos[playerId] = combo;
      }
      if (answerRecord) {
        room.answers = room.answers || {};
        room.answers[playerId] = room.answers[playerId] || [];
        const exists = room.answers[playerId].some((a) => a.questionId === answerRecord.questionId);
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
      if (room.completedPlayers && (room.completedPlayers.length >= 2 || isLastQuestion && room.forfeitedBy)) {
        const p1Id = room.player1?.id;
        const p2Id = room.player2?.id;
        const p1Score = (p1Id ? room.scores?.[p1Id] : 0) ?? 0;
        const p2Score = (p2Id ? room.scores?.[p2Id] : 0) ?? 0;
        let winnerId = "";
        let loserId = "";
        if (room.forfeitedBy) {
          loserId = room.forfeitedBy;
          winnerId = loserId === p1Id ? p2Id || "" : p1Id || "";
        } else {
          winnerId = p1Score > p2Score ? p1Id : p2Score > p1Score ? p2Id : "draw";
          loserId = winnerId === p1Id ? p2Id : winnerId === p2Id ? p1Id : "";
        }
        room.status = "completed";
        room.finalResult = {
          winnerId,
          loserId,
          player1FinalScore: p1Score,
          player2FinalScore: p2Score,
          player1LPChange: winnerId === p1Id ? 30 : winnerId === "draw" ? 5 : -15,
          player2LPChange: winnerId === p2Id ? 30 : winnerId === "draw" ? 5 : -15,
          finalised: true
        };
      }
    }
    if (emote) {
      room.activeEmotes = room.activeEmotes || [];
      room.activeEmotes.push({
        ...emote,
        timestamp: Date.now()
      });
      room.activeEmotes = room.activeEmotes.filter((e) => Date.now() - e.timestamp < 1e4);
    }
    room.updatedAt = Date.now();
    serverLiveRooms.set(roomId, room);
    res.json({ success: true, room });
  } catch (error) {
    res.status(500).json({ success: false, error: error.message });
  }
});
app.post("/api/match/room/forfeit", (req, res) => {
  try {
    const { roomId, forfeitingPlayerId } = req.body;
    if (!roomId) {
      return res.status(400).json({ success: false, error: "roomId is required" });
    }
    const room = serverLiveRooms.get(roomId);
    if (room) {
      room.forfeitedBy = forfeitingPlayerId;
      const p1Id = room.player1?.id;
      const p2Id = room.player2?.id;
      const winnerId = forfeitingPlayerId === p1Id ? p2Id : p1Id;
      const p1Score = (p1Id ? room.scores?.[p1Id] : 0) ?? 0;
      const p2Score = (p2Id ? room.scores?.[p2Id] : 0) ?? 0;
      room.status = "completed";
      room.finalResult = {
        winnerId: winnerId || "",
        loserId: forfeitingPlayerId,
        player1FinalScore: p1Score,
        player2FinalScore: p2Score,
        player1LPChange: forfeitingPlayerId === p1Id ? -15 : 30,
        player2LPChange: forfeitingPlayerId === p2Id ? -15 : 30,
        finalised: true
      };
      room.updatedAt = Date.now();
      serverLiveRooms.set(roomId, room);
    }
    res.json({ success: true, room });
  } catch (error) {
    res.status(500).json({ success: false, error: error.message });
  }
});
app.get("/api/match/room/:roomId", (req, res) => {
  const roomId = req.params.roomId;
  const room = serverLiveRooms.get(roomId);
  if (!room) {
    return res.status(404).json({ success: false, error: "Room not found" });
  }
  res.json({ success: true, room });
});
app.post("/api/admin/publish-questions", async (req, res) => {
  console.log("[Publish API] request_received");
  try {
    let toFsValue2 = function(val) {
      if (val === null || val === void 0) return { nullValue: null };
      if (typeof val === "boolean") return { booleanValue: val };
      if (typeof val === "number") {
        if (Number.isInteger(val)) return { integerValue: String(val) };
        return { doubleValue: val };
      }
      if (typeof val === "string") return { stringValue: val };
      if (Array.isArray(val)) {
        return { arrayValue: { values: val.map(toFsValue2) } };
      }
      if (typeof val === "object") {
        const fields = {};
        for (const [k, v] of Object.entries(val)) {
          if (v !== void 0) {
            fields[k] = toFsValue2(v);
          }
        }
        return { mapValue: { fields } };
      }
      return { stringValue: String(val) };
    }, formatFieldPath = function(key) {
      return /^[A-Za-z_][A-Za-z0-9_]*$/.test(key) ? key : `\`${key.replace(/`/g, "\\`")}\``;
    };
    const authHeader = req.headers.authorization || "";
    const isBearer = authHeader.startsWith("Bearer ");
    const token = isBearer ? authHeader.slice(7).trim() : "";
    const tokenSegments = token ? token.split(".").length : 0;
    console.log(`[Publish API] authorization_present=${Boolean(authHeader)}`);
    console.log(`[Publish API] auth_scheme=${isBearer ? "Bearer" : "unknown"}`);
    console.log(`[Publish API] token_length=${token.length}`);
    console.log(`[Publish API] token_segments=${tokenSegments}`);
    if (!isBearer || !token) {
      console.warn("[Publish API] Rejected: Missing or invalid Authorization header");
      return res.status(401).json({ success: false, error: "Unauthorized: Missing admin authorization token" });
    }
    const { questions, batchMetadata, merge } = req.body;
    const useMergeMask = merge !== false;
    console.log(`[Publish API] payload_question_count=${Array.isArray(questions) ? questions.length : 0} merge=${useMergeMask}`);
    if (!Array.isArray(questions) || questions.length === 0) {
      return res.status(400).json({ success: false, error: "No questions provided for publishing" });
    }
    const projectId = "tactile-world-jq6d2";
    const databaseId = "ai-studio-vocabclashgovtex-f49a3d8d-a36c-4264-be13-35bd86c794c3";
    const baseUrl = `https://firestore.googleapis.com/v1/projects/${projectId}/databases/${databaseId}/documents`;
    const commitUrl = `${baseUrl}:commit`;
    const CHUNK_SIZE = 20;
    let totalCommitted = 0;
    for (let i = 0; i < questions.length; i += CHUNK_SIZE) {
      const chunk = questions.slice(i, i + CHUNK_SIZE);
      const writes = [];
      for (const q of chunk) {
        const rawDocId = String(q.canonicalQuestionId || q.id || `q_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`).trim();
        if (!rawDocId || rawDocId.includes("/") || rawDocId.includes("..") || rawDocId.length > 300) {
          return res.status(400).json({ success: false, error: "Invalid question document ID." });
        }
        const docId = rawDocId;
        const fields = {};
        const fieldPaths = [];
        for (const [k, v] of Object.entries(q)) {
          if (v !== void 0) {
            fields[k] = toFsValue2(v);
            fieldPaths.push(formatFieldPath(k));
          }
        }
        const writeOp = {
          update: {
            name: `projects/${projectId}/databases/${databaseId}/documents/question_bank/${docId}`,
            fields
          }
        };
        if (useMergeMask && fieldPaths.length > 0) {
          writeOp.updateMask = { fieldPaths };
        }
        writes.push(writeOp);
      }
      console.log(`[Publish API] firestore_url=${commitUrl}`);
      console.log(`[Publish API] auth_scheme=Bearer`);
      console.log(`[Publish API] outbound_token_length=${token.length}`);
      console.log(`[Publish API] writes_count=${writes.length}`);
      console.log(`[Publish API] firestore_request_started chunk=${Math.floor(i / CHUNK_SIZE) + 1} count=${chunk.length}`);
      const commitRes = await fetch(commitUrl, {
        method: "POST",
        headers: {
          "Authorization": `Bearer ${token}`,
          "Content-Type": "application/json"
        },
        body: JSON.stringify({ writes })
      });
      console.log(`[Publish API] firestore_response_status=${commitRes.status}`);
      if (!commitRes.ok) {
        const errorText = await commitRes.text();
        let errorJson = null;
        try {
          errorJson = JSON.parse(errorText);
        } catch {
        }
        console.error(`[Publish API] firestore_request_failed HTTP ${commitRes.status}:`, errorJson?.error?.status || "UNKNOWN", errorJson?.error?.message || errorText);
        return res.status(commitRes.status).json({
          success: false,
          error: `Firestore commit error (${commitRes.status}): ${errorJson?.error?.message || errorText}`,
          publishedCount: totalCommitted
        });
      }
      console.log(`[Publish API] firestore_response_finished chunk=${Math.floor(i / CHUNK_SIZE) + 1}`);
      totalCommitted += chunk.length;
    }
    if (batchMetadata && batchMetadata.batchId) {
      try {
        const batchDocId = batchMetadata.batchId;
        const batchFields = {};
        for (const [k, v] of Object.entries(batchMetadata)) {
          if (v !== void 0) {
            batchFields[k] = toFsValue2(v);
          }
        }
        await fetch(commitUrl, {
          method: "POST",
          headers: {
            "Authorization": `Bearer ${token}`,
            "Content-Type": "application/json"
          },
          body: JSON.stringify({
            writes: [{
              update: {
                name: `projects/${projectId}/databases/${databaseId}/documents/pyq_import_batches/${batchDocId}`,
                fields: batchFields
              }
            }]
          })
        });
      } catch (batchLogErr) {
        console.warn("[Publish API] Batch metadata log warning:", batchLogErr);
      }
    }
    return res.json({
      success: true,
      publishedCount: totalCommitted
    });
  } catch (err) {
    console.error("[Publish API] firestore_request_failed exception:", err);
    return res.status(500).json({ success: false, error: err?.message || "Server error during publish" });
  }
});
app.post("/api/admin/delete-question", async (req, res) => {
  console.log("[Delete API] request_received");
  try {
    const authHeader = req.headers.authorization || "";
    const isBearer = authHeader.startsWith("Bearer ");
    const token = isBearer ? authHeader.slice(7).trim() : "";
    if (!isBearer || !token) {
      console.warn("[Delete API] Rejected: Missing admin authorization token");
      return res.status(401).json({ success: false, error: "Unauthorized: Missing admin authorization token" });
    }
    const { questionIds, reportIds } = req.body;
    const targetQuestionIds = Array.isArray(questionIds) ? questionIds.filter(Boolean) : req.body.questionId ? [String(req.body.questionId)] : [];
    const targetReportIds = Array.isArray(reportIds) ? reportIds.filter(Boolean) : req.body.reportId ? [String(req.body.reportId)] : [];
    if (targetQuestionIds.length === 0 && targetReportIds.length === 0) {
      return res.status(400).json({ success: false, error: "No questionIds or reportIds provided for deletion" });
    }
    const projectId = "tactile-world-jq6d2";
    const databaseId = "ai-studio-vocabclashgovtex-f49a3d8d-a36c-4264-be13-35bd86c794c3";
    const baseUrl = `https://firestore.googleapis.com/v1/projects/${projectId}/databases/${databaseId}/documents`;
    const commitUrl = `${baseUrl}:commit`;
    const writes = [];
    for (const qId of targetQuestionIds) {
      writes.push({
        delete: `projects/${projectId}/databases/${databaseId}/documents/question_bank/${qId}`
      });
    }
    for (const rId of targetReportIds) {
      writes.push({
        delete: `projects/${projectId}/databases/${databaseId}/documents/question_reports/${rId}`
      });
    }
    console.log(`[Delete API] deleting ${targetQuestionIds.length} question docs and ${targetReportIds.length} report docs via Firestore REST`);
    const commitRes = await fetch(commitUrl, {
      method: "POST",
      headers: {
        "Authorization": `Bearer ${token}`,
        "Content-Type": "application/json"
      },
      body: JSON.stringify({ writes })
    });
    console.log(`[Delete API] firestore_response_status=${commitRes.status}`);
    if (!commitRes.ok) {
      const errorText = await commitRes.text();
      console.error(`[Delete API] commit failed HTTP ${commitRes.status}:`, errorText);
      return res.status(commitRes.status).json({ success: false, error: `Firestore delete error: ${errorText}` });
    }
    return res.json({
      success: true,
      deletedQuestions: targetQuestionIds.length,
      deletedReports: targetReportIds.length
    });
  } catch (err) {
    console.error("[Delete API] exception:", err);
    return res.status(500).json({ success: false, error: err?.message || "Server error during delete" });
  }
});
app.post("/api/admin/question-history", async (req, res) => {
  try {
    const authHeader = req.headers.authorization || "";
    const isBearer = authHeader.startsWith("Bearer ");
    const token = isBearer ? authHeader.slice(7).trim() : "";
    if (!isBearer || !token) {
      return res.status(401).json({ success: false, error: "Unauthorized: Missing admin authorization token" });
    }
    const { entry } = req.body;
    if (!entry || typeof entry !== "object" || !entry.id || !entry.questionId) {
      return res.status(400).json({ success: false, error: "Invalid audit history entry payload" });
    }
    const projectId = "tactile-world-jq6d2";
    const databaseId = "ai-studio-vocabclashgovtex-f49a3d8d-a36c-4264-be13-35bd86c794c3";
    const baseUrl = `https://firestore.googleapis.com/v1/projects/${projectId}/databases/${databaseId}/documents`;
    const commitUrl = `${baseUrl}:commit`;
    const toFsValue2 = (val) => {
      if (val === null || val === void 0) return { nullValue: null };
      if (typeof val === "boolean") return { booleanValue: val };
      if (typeof val === "number") {
        if (Number.isInteger(val)) return { integerValue: String(val) };
        return { doubleValue: val };
      }
      if (typeof val === "string") return { stringValue: val };
      if (Array.isArray(val)) return { arrayValue: { values: val.map(toFsValue2) } };
      if (typeof val === "object") {
        const fields2 = {};
        for (const [k, v] of Object.entries(val)) {
          if (v !== void 0) fields2[k] = toFsValue2(v);
        }
        return { mapValue: { fields: fields2 } };
      }
      return { stringValue: String(val) };
    };
    const fields = {};
    for (const [k, v] of Object.entries(entry)) {
      if (v !== void 0) fields[k] = toFsValue2(v);
    }
    const commitRes = await fetch(commitUrl, {
      method: "POST",
      headers: {
        "Authorization": `Bearer ${token}`,
        "Content-Type": "application/json"
      },
      body: JSON.stringify({
        writes: [{
          update: {
            name: `projects/${projectId}/databases/${databaseId}/documents/question_edit_history/${entry.id}`,
            fields
          },
          currentDocument: { exists: false }
        }]
      })
    });
    if (!commitRes.ok) {
      const errorText = await commitRes.text();
      return res.status(commitRes.status).json({ success: false, error: `Firestore audit write error: ${errorText}` });
    }
    return res.json({ success: true, id: entry.id });
  } catch (err) {
    return res.status(500).json({ success: false, error: err?.message || "Server error recording question history" });
  }
});
app.post("/api/admin/resolve-reports", async (req, res) => {
  console.log("[Resolve Reports API] request_received");
  try {
    const authHeader = req.headers.authorization || "";
    const isBearer = authHeader.startsWith("Bearer ");
    const token = isBearer ? authHeader.slice(7).trim() : "";
    if (!isBearer || !token) {
      return res.status(401).json({ success: false, error: "Unauthorized: Missing admin authorization token" });
    }
    const { reportIds, status = "resolved", resolutionNotes } = req.body;
    const targetReportIds = Array.isArray(reportIds) ? reportIds.filter(Boolean) : req.body.reportId ? [String(req.body.reportId)] : [];
    if (targetReportIds.length === 0) {
      return res.json({ success: true, resolvedCount: 0 });
    }
    const targetStatus = status === "dismissed" ? "dismissed" : "resolved";
    const now = Date.now();
    const projectId = "tactile-world-jq6d2";
    const databaseId = "ai-studio-vocabclashgovtex-f49a3d8d-a36c-4264-be13-35bd86c794c3";
    const baseUrl = `https://firestore.googleapis.com/v1/projects/${projectId}/databases/${databaseId}/documents`;
    const commitUrl = `${baseUrl}:commit`;
    const fieldPaths = ["status", "updatedAt", targetStatus === "resolved" ? "resolvedAt" : "dismissedAt"];
    if (resolutionNotes) {
      fieldPaths.push("resolutionNotes");
    }
    const writes = targetReportIds.map((rId) => {
      const fields = {
        status: { stringValue: targetStatus },
        updatedAt: { integerValue: String(now) }
      };
      if (targetStatus === "resolved") {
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
          fields
        },
        updateMask: {
          fieldPaths
        }
      };
    });
    const commitRes = await fetch(commitUrl, {
      method: "POST",
      headers: {
        "Authorization": `Bearer ${token}`,
        "Content-Type": "application/json"
      },
      body: JSON.stringify({ writes })
    });
    if (!commitRes.ok) {
      const errText = await commitRes.text();
      console.warn("[Resolve Reports API] Warning:", errText);
      return res.status(commitRes.status).json({ success: false, error: errText });
    }
    console.log(`[Resolve Reports API] Successfully updated ${targetReportIds.length} reports to status='${targetStatus}'`);
    return res.json({ success: true, updatedCount: targetReportIds.length, status: targetStatus });
  } catch (err) {
    return res.status(500).json({ success: false, error: err?.message || "Server error during report resolution" });
  }
});
app.post("/api/lobby/leave", (req, res) => {
  try {
    const { code, playerId } = req.body;
    const cleanCode = (code || "").trim();
    const lobby = serverLobbies.get(cleanCode);
    if (lobby) {
      if (lobby.host.id === playerId) {
        lobby.status = "cancelled";
        serverLobbies.delete(cleanCode);
      } else if (lobby.guest?.id === playerId) {
        lobby.guest = void 0;
        lobby.guestReady = false;
        lobby.status = "waiting";
        lobby.updatedAt = Date.now();
        serverLobbies.set(cleanCode, lobby);
      }
    }
    res.json({ success: true });
  } catch (error) {
    res.status(500).json({ success: false, error: error.message });
  }
});
var handleEnrichmentRequest = async (req, res) => {
  try {
    let questionsList = [];
    if (Array.isArray(req.body.questions)) {
      questionsList = req.body.questions;
    } else if (req.body.question && typeof req.body.question === "object") {
      questionsList = [req.body.question];
    } else if (req.body.wordOrPhrase) {
      questionsList = [req.body];
    }
    if (questionsList.length === 0) {
      return res.status(400).json({ error: "Array of questions or question object is required" });
    }
    const ai = getGenAI();
    const enrichedList = await processPyqEnrichmentBatch(questionsList, ai);
    return res.json({
      success: true,
      enrichedQuestions: enrichedList,
      // For single question requests:
      enrichedQuestion: enrichedList[0] || null
    });
  } catch (error) {
    console.warn("Issue in PYQ enrichment handler:", error?.status || error?.message || error);
    res.status(500).json({ success: false, error: error?.message || "Enrichment failed" });
  }
};
app.post("/api/gemini/enrich-pyq", handleEnrichmentRequest);
app.post("/api/gemini/enrich-pyq-batch", handleEnrichmentRequest);
var handleExplainRequest = async (req, res) => {
  if (req.method !== "POST" && req.method !== "GET") {
    return res.status(405).json({ error: "Method not allowed" });
  }
  const wordOrPhrase = req.method === "POST" ? req.body?.wordOrPhrase : req.query?.wordOrPhrase || req.query?.word;
  const category = req.method === "POST" ? req.body?.category : req.query?.category;
  const meaning = req.method === "POST" ? req.body?.meaning : req.query?.meaning;
  const examHistory = req.method === "POST" ? req.body?.examHistory : req.query?.examHistory;
  if (!wordOrPhrase || typeof wordOrPhrase !== "string") {
    return res.status(400).json({ error: "Word or phrase is required" });
  }
  const prompt = `You are an expert English Faculty for SSC CGL, CHSL, CPO, CDS & Banking Govt examinations in India.
Analyze the following English vocabulary term for an aspirant preparing for SSC/Govt exams:
Word/Phrase: "${wordOrPhrase}"
Category: "${category || "General Vocabulary"}"
Context Meaning: "${meaning || ""}"
Past Exam Appearances: "${Array.isArray(examHistory) ? examHistory.join(", ") : examHistory || "SSC CGL"}"

Respond strictly with a JSON object in this exact schema without markdown formatting or code fences:
{
  "meaning": "clear, precise, and complete English dictionary and exam definition of the word/phrase",
  "hindiMeaning": "accurate Hindi meaning with Devanagari script and clear explanation (e.g. \u0905\u0932\u094D\u092A\u092D\u093E\u0937\u0940 / \u0915\u092E \u092C\u094B\u0932\u0928\u0947 \u0935\u093E\u0932\u093E)",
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
      error: "Gemini AI API key not configured",
      aiEnrichmentAvailable: false
    });
  }
  if (isGeminiInQuotaCooldown()) {
    return res.status(429).json({
      success: false,
      status: 429,
      error: "Gemini rate limit exceeded",
      aiEnrichmentAvailable: false
    });
  }
  const modelCandidates = ["gemini-3.1-flash-lite", "gemini-3.8-flash", "gemini-flash-latest"];
  let lastErrorStatus = 500;
  let lastErrorMessage = "Gemini AI unavailable";
  for (const modelName of modelCandidates) {
    if (isGeminiInQuotaCooldown()) break;
    for (let attempt = 1; attempt <= 2; attempt++) {
      if (isGeminiInQuotaCooldown()) break;
      try {
        const response = await ai.models.generateContent({
          model: modelName,
          contents: prompt,
          config: {
            responseMimeType: "application/json"
          }
        });
        const responseText = response.text || "";
        if (responseText) {
          let parsedData = null;
          try {
            parsedData = JSON.parse(responseText.trim());
          } catch {
            const cleaned = responseText.replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/i, "").trim();
            try {
              parsedData = JSON.parse(cleaned);
            } catch {
              const firstBrace = cleaned.indexOf("{");
              const lastBrace = cleaned.lastIndexOf("}");
              if (firstBrace !== -1 && lastBrace > firstBrace) {
                try {
                  parsedData = JSON.parse(cleaned.substring(firstBrace, lastBrace + 1));
                } catch {
                }
              }
            }
          }
          if (parsedData && (parsedData.mnemonicHook || parsedData.rootEtymology || parsedData.meaning)) {
            return res.json({ success: true, analysis: parsedData, source: "gemini" });
          }
        }
      } catch (err) {
        const isQuota = err?.status === 429 || err?.message?.includes("429") || err?.message?.includes("RESOURCE_EXHAUSTED") || err?.message?.includes("Quota exceeded") || err?.message?.includes("quota");
        if (isQuota) {
          setGeminiQuotaCooldown(6e4);
          console.warn(`[GEMINI EXPLAIN] Model ${modelName} hit quota limit (429). Setting 60s cooldown.`);
          return res.status(429).json({
            success: false,
            status: 429,
            error: "Gemini rate limit exceeded",
            aiEnrichmentAvailable: false
          });
        }
        const isTransient = err?.status === 503 || err?.message?.includes("503");
        if (attempt === 1 && isTransient) {
          await new Promise((resolve) => setTimeout(resolve, 500));
          continue;
        }
        lastErrorStatus = err?.status || 500;
        lastErrorMessage = err?.message || "Gemini error";
        console.warn(`[GEMINI EXPLAIN] Model ${modelName} unavailable (${err?.status || err?.message}), trying next candidate...`);
        break;
      }
    }
  }
  return res.status(lastErrorStatus).json({
    success: false,
    status: lastErrorStatus,
    error: lastErrorMessage,
    aiEnrichmentAvailable: false
  });
};
app.post("/api/gemini/explain", handleExplainRequest);
app.get("/api/gemini/explain", handleExplainRequest);
app.options("/api/gemini/explain", (_req, res) => {
  res.setHeader("Allow", "POST, GET, OPTIONS");
  res.setHeader("Access-Control-Allow-Methods", "POST, GET, OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type, Authorization");
  res.sendStatus(204);
});
app.post("/api/gemini/mentor-insight", async (req, res) => {
  const {
    analytics,
    targetExam,
    overallAccuracy,
    weakestCategory,
    weakestCategoryAccuracy,
    strongestCategory,
    strongestCategoryAccuracy,
    mistakesCount,
    totalSolved
  } = req.body;
  const target = (analytics?.targetExam || targetExam || "SSC CGL").trim();
  const periodLabel = analytics?.periodLabel || "This Week";
  const solved = typeof analytics?.totalAttempted === "number" ? analytics.totalAttempted : totalSolved || 0;
  const correct = typeof analytics?.totalCorrect === "number" ? analytics.totalCorrect : 0;
  const overallAcc = typeof analytics?.overallAccuracy === "number" ? `${analytics.overallAccuracy}%` : overallAccuracy ? `${overallAccuracy}%` : solved > 0 ? `${Math.round(correct / solved * 100)}%` : "Not enough data";
  const weakCat = analytics?.weakestCategory || (weakestCategory ? String(weakestCategory).toLowerCase() : null);
  const strongCat = analytics?.strongestCategory || (strongestCategory ? String(strongestCategory).toLowerCase() : null);
  const weakStat = weakCat && analytics?.categoryStats?.[weakCat];
  const weakAccStr = weakStat && typeof weakStat.accuracy === "number" ? `${weakStat.accuracy}% (${weakStat.correct}/${weakStat.attempted})` : typeof weakestCategoryAccuracy === "number" ? `${weakestCategoryAccuracy}%` : "Not enough data";
  const strongStat = strongCat && analytics?.categoryStats?.[strongCat];
  const strongAccStr = strongStat && typeof strongStat.accuracy === "number" ? `${strongStat.accuracy}% (${strongStat.correct}/${strongStat.attempted})` : typeof strongestCategoryAccuracy === "number" ? `${strongestCategoryAccuracy}%` : "Not enough data";
  const mistakes = typeof analytics?.unresolvedMistakesCount === "number" ? analytics.unresolvedMistakesCount : mistakesCount || 0;
  const dueReviews = typeof analytics?.dueReviews === "number" ? analytics.dueReviews : 0;
  const repeatedWords = Array.isArray(analytics?.repeatedMistakes) ? analytics.repeatedMistakes.slice(0, 5).map((m) => `${m.wordOrPhrase} (missed ${m.wrongCount}x)`).join(", ") : "";
  const deltaStr = typeof analytics?.accuracyDeltaPp === "number" ? `${analytics.accuracyDeltaPp >= 0 ? "+" : ""}${analytics.accuracyDeltaPp} percentage points vs previous period` : "No previous period comparison available";
  let categorySummary = "";
  if (analytics?.categoryStats) {
    categorySummary = Object.entries(analytics.categoryStats).map(([cat, stat]) => {
      const acc = typeof stat.accuracy === "number" ? `${stat.accuracy}%` : "Not attempted";
      return `${cat.toUpperCase()}: ${acc} (${stat.correct || 0}/${stat.attempted || 0} correct)`;
    }).join("; ");
  }
  const prompt = `You are an elite, objective Senior English Vocabulary Mentor for Indian Competitive Exams (${target}).
Here is the student's real, deterministic performance analytics on VocabClash:
- Target Exam: ${target}
- Period: ${periodLabel}
- Questions Attempted: ${solved} (Correct: ${correct})
- Overall Accuracy: ${overallAcc}
- Accuracy Trend: ${deltaStr}
- Category Breakdown: ${categorySummary || "N/A"}
- Weakest Category: ${weakCat ? `${weakCat.toUpperCase()} at ${weakAccStr}` : "Not enough category data yet (<5 questions)"}
- Strongest Category: ${strongCat ? `${strongCat.toUpperCase()} at ${strongAccStr}` : "Not enough category data yet (<5 questions)"}
- Repeatedly Missed Words: ${repeatedWords || "None recorded"}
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
  if (ai) {
    const modelCandidates = ["gemini-3.1-flash-lite", "gemini-3.8-flash", "gemini-flash-latest"];
    for (const modelName of modelCandidates) {
      for (let attempt = 1; attempt <= 2; attempt++) {
        try {
          const response = await ai.models.generateContent({
            model: modelName,
            contents: prompt,
            config: {
              responseMimeType: "application/json"
            }
          });
          const responseText = response.text || "";
          if (responseText) {
            let parsedData = null;
            try {
              parsedData = JSON.parse(responseText.trim());
            } catch {
              const cleaned = responseText.replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/i, "").trim();
              try {
                parsedData = JSON.parse(cleaned);
              } catch {
                const firstBrace = cleaned.indexOf("{");
                const lastBrace = cleaned.lastIndexOf("}");
                if (firstBrace !== -1 && lastBrace > firstBrace) {
                  try {
                    parsedData = JSON.parse(cleaned.substring(firstBrace, lastBrace + 1));
                  } catch {
                  }
                }
              }
            }
            if (parsedData && parsedData.diagnosis) {
              const report = {
                diagnosis: parsedData.diagnosis,
                whatImproved: parsedData.whatImproved || "Keep practicing daily to build steady vocabulary recall.",
                mainWeakness: parsedData.mainWeakness || (weakCat ? `${weakCat.toUpperCase()} is currently your lowest-scoring area.` : "Continue practicing all categories to identify specific patterns."),
                whatToDoNext: Array.isArray(parsedData.whatToDoNext) ? parsedData.whatToDoNext : ["Practice questions in your weakest category", "Clear due spaced repetition reviews", "Review repeatedly missed words"],
                encouragement: parsedData.encouragement || parsedData.motivationalQuote || "Consistent daily vocabulary practice builds long-term exam mastery.",
                // Legacy compatibility fields
                recommendedFocus: Array.isArray(parsedData.whatToDoNext) ? parsedData.whatToDoNext : ["Root words and prefixes", "High-frequency exam words", "Daily mistake vault review"],
                tacticalTip: parsedData.mainWeakness || "Analyze question context and eliminate wrong options systematically.",
                motivationalQuote: parsedData.encouragement || "Consistent daily revision separates the aspirants from the selected officers."
              };
              return res.json({ insight: report, report });
            }
          }
        } catch (err) {
          const isTransient = err?.status === 503 || err?.status === 429 || err?.message?.includes("503") || err?.message?.includes("429");
          if (attempt === 1 && isTransient) {
            await new Promise((resolve) => setTimeout(resolve, 500));
            continue;
          }
          console.warn(`[GEMINI MENTOR INSIGHT] Model ${modelName} unavailable, trying next candidate...`);
          break;
        }
      }
    }
  }
  const fallbackDiagnosis = weakCat && weakStat && typeof weakStat.accuracy === "number" ? `Your ${weakCat.toUpperCase()} accuracy is currently ${weakStat.accuracy}% across ${weakStat.attempted} questions, while overall accuracy is ${overallAcc}.` : solved > 0 ? `You have completed ${solved} vocabulary questions with an overall accuracy of ${overallAcc}.` : `Complete at least 20 vocabulary questions across categories to establish detailed diagnostics.`;
  const fallbackImproved = typeof analytics?.accuracyDeltaPp === "number" && analytics.accuracyDeltaPp > 0 ? `Your accuracy improved by ${analytics.accuracyDeltaPp} percentage points compared to the previous period.` : strongCat && strongStat && typeof strongStat.accuracy === "number" ? `${strongCat.toUpperCase()} is your strongest category at ${strongStat.accuracy}% accuracy (${strongStat.correct}/${strongStat.attempted} correct).` : `Daily consistent practice creates durable memory traces.`;
  const fallbackWeakness = weakCat && weakStat && typeof weakStat.accuracy === "number" ? `${weakCat.toUpperCase()} requires targeted focus (${weakStat.wrong} incorrect answers recorded).` : repeatedWords ? `Repeatedly missed words like ${repeatedWords} need focused revision.` : `More category attempts are needed to isolate specific weaknesses.`;
  const fallbackReport = {
    diagnosis: fallbackDiagnosis,
    whatImproved: fallbackImproved,
    mainWeakness: fallbackWeakness,
    whatToDoNext: [
      weakCat ? `Complete a 10-question Weak Areas Drill in ${weakCat.toUpperCase()}` : "Complete questions across all 4 categories",
      dueReviews > 0 ? `Review your ${dueReviews} due spaced repetition concepts` : "Check your Mistake Vault for unresolved words",
      "Maintain your daily practice streak to consolidate long-term retention"
    ],
    encouragement: "Consistent daily vocabulary practice builds steady long-term exam mastery.",
    // Legacy fields
    recommendedFocus: [
      "Negative prefixes: IN-, IM-, DIS-, UN-",
      "Root morphology: LOQ-, BENE-, MAL-, CHRON-",
      "Frequently repeated exam concepts"
    ],
    tacticalTip: "Verify word polarity and context before confirming your choice.",
    motivationalQuote: "Consistency in revision converts weak areas into strengths."
  };
  res.json({ insight: fallbackReport, report: fallbackReport });
});
app.get("/ads.txt", (req, res) => {
  res.setHeader("Content-Type", "text/plain; charset=utf-8");
  res.send("google.com, pub-6402582146558440, DIRECT, f08c47fec0942fa0\n");
});
app.get("/sitemap.xml", (req, res) => {
  res.setHeader("Content-Type", "application/xml; charset=utf-8");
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
app.get("/robots.txt", (req, res) => {
  res.setHeader("Content-Type", "text/plain; charset=utf-8");
  res.send("User-agent: *\nAllow: /\nDisallow: /admin\nDisallow: /admin/\nDisallow: /api/\nDisallow: /.well-known/\n\nSitemap: https://vocabclash.in/sitemap.xml\n");
});
var serverDailyChallengeStore = /* @__PURE__ */ new Map();
app.get("/api/daily-challenge/history", (req, res) => {
  const userId = req.query.userId || "";
  if (!userId || userId === "default_user" || userId === "guest_user") {
    return res.json({ success: true, history: [] });
  }
  const history = serverDailyChallengeStore.get(userId) || [];
  res.json({ success: true, history });
});
app.post("/api/daily-challenge/attempt", (req, res) => {
  try {
    const { userId = "", attempt } = req.body;
    if (!attempt || !attempt.date) {
      return res.status(400).json({ success: false, error: "Valid attempt data required" });
    }
    if (!userId || userId === "default_user" || userId === "guest_user") {
      return res.json({ success: true, history: [] });
    }
    const current = serverDailyChallengeStore.get(userId) || [];
    const updated = current.filter((a) => a.date !== attempt.date);
    updated.push({
      ...attempt,
      userId
    });
    updated.sort((a, b) => a.date.localeCompare(b.date));
    serverDailyChallengeStore.set(userId, updated);
    res.json({ success: true, history: updated });
  } catch (error) {
    console.error("Error saving daily challenge attempt:", error);
    res.status(500).json({ success: false, error: error.message || "Failed to save attempt" });
  }
});
app.delete("/api/daily-challenge/history", (req, res) => {
  const userId = req.query.userId || "";
  if (userId) {
    serverDailyChallengeStore.delete(userId);
  }
  res.json({ success: true });
});
app.post("/api/notifications/register-device", (req, res) => {
  handleRegisterDevice(req, res);
});
app.post("/api/notifications/unregister-device", (req, res) => {
  handleUnregisterDevice(req, res);
});
app.get("/api/notifications/preferences", (req, res) => {
  handlePreferences(req, res);
});
app.put("/api/notifications/preferences", (req, res) => {
  handlePreferences(req, res);
});
app.post("/api/notifications/events/open", (req, res) => {
  handleRecordOpenEvent(req, res);
});
app.get("/api/notifications/inbox", (req, res) => {
  handleUserInbox(req, res);
});
app.post("/api/notifications/inbox", (req, res) => {
  handleUserInbox(req, res);
});
app.get("/api/notifications/devices", (req, res) => {
  handleUserDevices(req, res);
});
app.patch("/api/notifications/devices", (req, res) => {
  handleUserDevices(req, res);
});
app.get("/api/admin/notifications/status", (req, res) => {
  handleAdminGetStatus(req, res);
});
app.post("/api/admin/notifications/test-send", (req, res) => {
  handleAdminTestSend(req, res);
});
app.get("/api/admin/notifications/campaigns", (req, res) => {
  handleAdminCampaigns(req, res);
});
app.post("/api/admin/notifications/campaigns", (req, res) => {
  handleAdminCampaigns(req, res);
});
app.post("/api/admin/push-notification", async (req, res) => {
  try {
    await requireVerifiedAdmin(req);
  } catch (err) {
    return res.status(err?.statusCode || 403).json({
      success: false,
      error: err?.message || "Forbidden: Verified administrator privileges required"
    });
  }
  return res.status(410).json({
    success: false,
    deprecated: true,
    globalOutboundPaused: true,
    error: "Legacy /api/admin/push-notification endpoint is permanently disabled. Use /api/admin/notifications/test-send during Phase A."
  });
});
var serveAdsTxt = (req, res) => {
  const adsContent = "google.com, pub-6402582146558440, DIRECT, f08c47fec0942fa0\n";
  res.setHeader("Content-Type", "text/plain; charset=utf-8");
  res.setHeader("Cache-Control", "public, max-age=86400");
  res.send(adsContent);
};
app.get("/ads.txt", serveAdsTxt);
app.get("/app-ads.txt", serveAdsTxt);
var resolvePublicAsset = (...segments) => {
  const inPublic = import_path.default.join(process.cwd(), "public", ...segments);
  if (import_fs.default.existsSync(inPublic)) return inPublic;
  const inDist = import_path.default.join(process.cwd(), "dist", ...segments);
  if (import_fs.default.existsSync(inDist)) return inDist;
  return import_path.default.join(process.cwd(), "build", ...segments);
};
var serveServiceWorker = (req, res) => {
  const swPath = resolvePublicAsset("sw.js");
  res.sendFile(swPath, {
    cacheControl: false,
    headers: {
      "Content-Type": "application/javascript; charset=utf-8",
      "Service-Worker-Allowed": "/",
      "Cache-Control": "no-cache, no-store, must-revalidate"
    }
  });
};
app.get("/sw.js", serveServiceWorker);
app.get("/service-worker.js", serveServiceWorker);
app.get("/.well-known/assetlinks.json", (req, res) => {
  const assetLinksPath = resolvePublicAsset(".well-known", "assetlinks.json");
  res.setHeader("Content-Type", "application/json; charset=utf-8");
  res.setHeader("Cache-Control", "public, max-age=86400");
  res.sendFile(assetLinksPath);
});
app.get("/manifest.json", (req, res) => {
  const manifestPath = resolvePublicAsset("manifest.json");
  res.setHeader("Content-Type", "application/manifest+json; charset=utf-8");
  res.setHeader("Cache-Control", "public, max-age=3600");
  res.sendFile(manifestPath);
});
app.get("/healthz", (_req, res) => {
  res.status(200).send("ok");
});
async function startServer() {
  if (!isProduction) {
    const { createServer: createViteServer } = await import("vite");
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        hmr: false,
        allowedHosts: true
      },
      appType: "spa"
    });
    app.use((req, res, next) => {
      if (req.method === "GET" && (req.path === "/" || req.path === "/index.html" || req.path.startsWith("/src/") || !req.path.includes("."))) {
        const noStore = "no-store, no-cache, must-revalidate, proxy-revalidate";
        const origSetHeader = res.setHeader.bind(res);
        res.setHeader = ((name, value) => {
          if (name.toLowerCase() === "cache-control") {
            return origSetHeader("Cache-Control", noStore);
          }
          return origSetHeader(name, value);
        });
        origSetHeader("Cache-Control", noStore);
        origSetHeader("Pragma", "no-cache");
        origSetHeader("Expires", "0");
      }
      next();
    });
    app.use(vite.middlewares);
  } else {
    const candidateDist = import_path.default.join(process.cwd(), "dist");
    const candidateBuild = import_path.default.join(process.cwd(), "build");
    const distPath = import_fs.default.existsSync(import_path.default.join(candidateDist, "index.html")) ? candidateDist : candidateBuild;
    app.use(import_express.default.static(distPath));
    app.get("*all", (req, res) => {
      res.sendFile(import_path.default.join(distPath, "index.html"));
    });
  }
  app.listen(PORT, "0.0.0.0", () => {
    console.log(`Server listening on port ${PORT} (mode=${isProduction ? "production" : "development"})`);
  });
}
startServer().catch((err) => {
  console.error("Fatal error starting server:", err);
  process.exit(1);
});
//# sourceMappingURL=server.cjs.map
