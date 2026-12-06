import { Question, QuestionOptionDetail } from '../types';
import { ExtractedQuestion } from '../types/pyqImport';
import { backfillBatchEnrichments, fetchPublishedQuestionBank } from './pyqFirestoreService';
import { questionBankEngine } from './questionBankEngine';
import { resolveCardEducation, lookupMasterEntry, isPlaceholderDefinitionText } from '../utils/questionEducationResolver';

const isPlaceholderEnrichmentText = isPlaceholderDefinitionText;

export interface EnrichmentProgress {
  current: number;
  total: number;
  stage: string;
}

/**
 * Detects whether a question contains robotic or placeholder fallback content
 * rather than rich, authentic Gemini AI educational vocabulary details.
 */
export function isFallbackEnrichment(q: Partial<ExtractedQuestion | Question> | null | undefined): boolean {
  if (!q) return false;
  if (q.enrichment?.provider === 'contextual_fallback' || q.enrichment?.provider === 'dictionary_synthesizer' || q.enrichment?.version?.includes('fallback')) return true;
  if (q.enrichmentWarning?.toLowerCase().includes('fallback') || q.enrichmentWarning?.toLowerCase().includes('placeholder') || q.enrichmentWarning?.toLowerCase().includes('template')) return true;

  const m = q.meaning || '';
  const h = q.hindiMeaning || '';
  const ex = q.exampleSentence || '';
  const root = q.rootWordInfo || '';
  const mn = q.mnemonic || '';

  // Generic fallback meanings
  if (
    m.includes('directly contrasting in meaning with') ||
    m.includes('closely matching in meaning and semantic connotation') ||
    m.includes('Accurately denotes the quality or attribute') ||
    m.includes('Expresses a state, action, or quality directly contrasting') ||
    m.includes('One who or that which fits the description:') ||
    m.includes('Figurative meaning: A common idiomatic phrase') ||
    m.includes('Accurately corresponds to') ||
    (m.includes('denoting "') && m.includes('serving as an exam distractor'))
  ) {
    return true;
  }

  // Generic fallback examples
  if (
    ex.includes('The official recognized the importance of') ||
    ex.includes('The author used the word') ||
    ex.includes('emphasize the central theme of the passage') ||
    ex.includes('appeared in standard examination practice') ||
    ex.includes('appeared in administrative literature')
  ) {
    return true;
  }

  // Generic fallback roots
  if (
    root.includes('Classical root structure for') ||
    root.includes('Linguistic root and etymology tested frequently') ||
    (root.includes('Root structure for') && root.includes('tested frequently'))
  ) {
    return true;
  }

  // Generic fallback mnemonics
  if (
    mn.includes('in your daily revision notes') ||
    mn.includes('during exam revision') ||
    mn.includes('in daily usage') ||
    mn.includes('for rapid recall in the exam hall') ||
    mn.includes('as two opposite states')
  ) {
    return true;
  }

  // Generic fallback Hindi translations
  if (
    h.includes('विलोमार्थी शब्द ->') ||
    h.includes('समानार्थी शब्द ->') ||
    h.includes('का शाब्दिक अर्थ') ||
    h.includes('का सटीक भावार्थ एवं समानार्थी शब्द') ||
    h.includes('का यथार्थ विलोमार्थी भाव') ||
    h.includes('का एक शब्द में सटीक अर्थ') ||
    h.includes('का लाक्षणिक अर्थ') ||
    h.includes('का स्वतंत्र अर्थ')
  ) {
    return true;
  }

  // Generic fallback optionDetails
  if (Array.isArray(q.optionDetails)) {
    const hasDistractorTemplate = q.optionDetails.some(od => {
      const eng = od.englishMeaning || '';
      const hin = od.hindiMeaning || '';
      return (
        eng.includes('Expresses the distinct concept of') ||
        eng.includes('serving as an exam distractor') ||
        eng.includes('serving as a distractor option') ||
        eng.includes('Distinct concept denoting') ||
        eng.includes('Accurately denotes the quality or attribute') ||
        hin.includes('का शाब्दिक अर्थ') ||
        hin.includes('का स्वतंत्र अर्थ') ||
        hin.includes('का सटीक भावार्थ एवं समानार्थी शब्द')
      );
    });
    if (hasDistractorTemplate) return true;
  }

  return false;
}

/**
 * Checks whether a question is missing critical educational enrichment fields
 * or only has robotic template fallbacks that need real AI enrichment.
 */
export function needsEnrichment(q: ExtractedQuestion | Question): boolean {
  // Never auto-overwrite manually verified or manually overridden questions
  if ((q as Question).manuallyVerified || (q as Question).manualOverride) {
    return false;
  }
  if (!q.meaning || q.meaning.trim() === '') return true;
  if (!q.hindiMeaning || q.hindiMeaning.trim() === '') return true;
  if (!q.rootWordInfo || q.rootWordInfo.trim() === '') return true;
  if (!q.mnemonic || q.mnemonic.trim() === '') return true;
  if (!q.exampleSentence || q.exampleSentence.trim() === '') return true;
  if (!q.optionDetails || !Array.isArray(q.optionDetails) || q.optionDetails.length !== 4) return true;

  // If question is using robotic template fallback, it needs real AI enrichment
  if (isFallbackEnrichment(q)) return true;

  // Check if option details are empty or placeholder
  const hasIncompleteOptions = q.optionDetails.some(
    od => !od.englishMeaning ||
          od.englishMeaning.trim() === '' ||
          od.englishMeaning.toLowerCase().includes('vocabulary meaning') ||
          od.englishMeaning.toLowerCase().includes('exam concept:') ||
          od.englishMeaning.toLowerCase().includes('concept denoting') ||
          !od.hindiMeaning ||
          od.hindiMeaning.trim() === '' ||
          od.hindiMeaning.startsWith('अर्थ: "') ||
          od.hindiMeaning.includes('का अर्थ')
  );
  if (hasIncompleteOptions) return true;

  return false;
}

/**
 * Checks if enrichment is fully complete and high-quality
 */
export function isEnrichmentComplete(q: ExtractedQuestion | Question): boolean {
  return !needsEnrichment(q);
}

/**
 * Merges enriched fields into the original question while strictly protecting authoritative exam fields
 * and manually edited/verified admin data.
 */
export function mergeEnrichment(
  original: ExtractedQuestion,
  enriched: Partial<ExtractedQuestion> & { correctAnswerMeaning?: string; correctAnswerHindi?: string }
): ExtractedQuestion {
  const isAntonym = original.category === 'antonyms';
  const isLockedManual = Boolean((original as any).manuallyVerified || (original as any).manualOverride);
  if (isLockedManual) {
    return original;
  }

  // Normalize option details to match original 4 options exactly (matching by option text first!)
  let finalOptionDetails: QuestionOptionDetail[] | undefined = original.optionDetails;

  if (Array.isArray(enriched.optionDetails) && enriched.optionDetails.length > 0) {
    finalOptionDetails = original.options.map((origOpt, idx) => {
      const normOpt = String(origOpt || '').trim().toLowerCase();
      const incoming =
        enriched.optionDetails?.find(od => od && String(od.option || '').trim().toLowerCase() === normOpt) ||
        enriched.optionDetails?.[idx];
      const isCorrect = idx === original.correctIndex;
      const masterLookup = lookupMasterEntry(origOpt);

      let eng = incoming?.englishMeaning?.trim() || '';
      let hin = incoming?.hindiMeaning?.trim() || '';

      // Strip placeholder strings rather than persisting them
      if (isPlaceholderEnrichmentText(eng)) eng = '';
      if (isPlaceholderEnrichmentText(hin)) hin = '';

      // On ANTONYM questions, NEVER copy target word meaning onto the correct answer option
      if (isAntonym && isCorrect) {
        if (eng && enriched.meaning && eng.toLowerCase() === enriched.meaning.trim().toLowerCase()) {
          eng = '';
        }
        if (hin && enriched.hindiMeaning && hin.toLowerCase() === enriched.hindiMeaning.trim().toLowerCase()) {
          hin = '';
        }
      }

      if (!eng) {
        eng = masterLookup?.english || (isCorrect && enriched.correctAnswerMeaning ? enriched.correctAnswerMeaning.trim() : '');
      }
      if (!hin) {
        hin = masterLookup?.hindi || (isCorrect && enriched.correctAnswerHindi ? enriched.correctAnswerHindi.trim() : '');
      }

      return {
        option: origOpt,
        englishMeaning: eng,
        hindiMeaning: hin,
        explanation: incoming?.explanation?.trim() || incoming?.shortExplanation?.trim() || (isCorrect ? 'Correct Answer' : ''),
        shortExplanation: incoming?.shortExplanation?.trim() || (isCorrect ? 'Correct Answer' : undefined),
        mnemonicHook: incoming?.mnemonicHook?.trim() || masterLookup?.mnemonic || undefined,
        isCorrect,
      };
    });
  }

  const isFallback = isFallbackEnrichment(enriched);
  const cleanMeaning = isPlaceholderEnrichmentText(enriched.meaning) ? '' : (enriched.meaning?.trim() || '');
  const cleanHindi = isPlaceholderEnrichmentText(enriched.hindiMeaning) ? '' : (enriched.hindiMeaning?.trim() || '');
  const cleanCorrectMeaning = isPlaceholderEnrichmentText(enriched.correctAnswerMeaning) ? '' : (enriched.correctAnswerMeaning?.trim() || '');
  const cleanCorrectHindi = isPlaceholderEnrichmentText(enriched.correctAnswerHindi) ? '' : (enriched.correctAnswerHindi?.trim() || '');

  const hasAllOptionMeanings = Array.isArray(finalOptionDetails) &&
    finalOptionDetails.length === 4 &&
    finalOptionDetails.every(od => Boolean(od.englishMeaning?.trim()));

  return {
    ...original,
    // Strictly preserve authoritative question facts
    tempId: original.tempId,
    question: original.question,
    wordOrPhrase: original.wordOrPhrase,
    options: original.options,
    correctIndex: original.correctIndex,
    category: original.category,
    examFamily: original.examFamily,
    exam: original.exam,
    year: original.year,
    tier: original.tier,
    shift: original.shift,
    questionNumber: original.questionNumber,
    paper: original.paper,
    reviewStatus: original.reviewStatus,
    duplicateConfidence: original.duplicateConfidence,
    duplicateOfId: original.duplicateOfId,
    duplicateOfQuestion: original.duplicateOfQuestion,
    sourceType: original.sourceType,
    sourceFileName: original.sourceFileName,
    pageNumber: original.pageNumber,
    rawText: original.rawText,

    // Merge educational fields with fallback to original (never overwriting with placeholders)
    instruction: original.instruction || enriched.instruction,
    meaning: cleanMeaning || original.meaning || '',
    hindiMeaning: cleanHindi || original.hindiMeaning || '',
    ...(cleanCorrectMeaning ? { correctAnswerMeaning: cleanCorrectMeaning } : {}),
    ...(cleanCorrectHindi ? { correctAnswerHindi: cleanCorrectHindi } : {}),
    mnemonic: isPlaceholderEnrichmentText(enriched.mnemonic) ? (original.mnemonic || '') : (enriched.mnemonic?.trim() || original.mnemonic || ''),
    exampleSentence: isPlaceholderEnrichmentText(enriched.exampleSentence) ? (original.exampleSentence || '') : (enriched.exampleSentence?.trim() || original.exampleSentence || ''),
    rootWordInfo: isPlaceholderEnrichmentText(enriched.rootWordInfo) ? (original.rootWordInfo || '') : (enriched.rootWordInfo?.trim() || original.rootWordInfo || ''),
    explanation: enriched.explanation?.trim() || original.explanation || '',
    optionDetails: finalOptionDetails,
    enrichment: {
      status: (!isFallback && (cleanMeaning || original.meaning) && (cleanHindi || original.hindiMeaning) && hasAllOptionMeanings) ? 'complete' : 'partial',
      version: 'learning-v2',
      enrichedAt: Date.now(),
      provider: enriched.enrichment?.provider || (isFallback ? 'dictionary_partial' : 'gemini-ai'),
      warnings: isFallback ? 'Partial dictionary enrichment only. Admin review or AI re-enrichment recommended.' : undefined,
    },
    enrichmentWarning: isFallback ? 'Partial Enrichment (Needs Review)' : undefined,
  } as ExtractedQuestion;
}

/**
 * Enriches a batch of extracted questions using the server Gemini endpoint
 */
export async function enrichQuestionBatch(
  questions: ExtractedQuestion[],
  onProgress?: (progress: EnrichmentProgress) => void,
  force: boolean = false
): Promise<{
  enrichedQuestions: ExtractedQuestion[];
  successCount: number;
  failedCount: number;
}> {
  console.log(`[PYQ ENRICHMENT] ${questions.length} questions received (force=${force})`);

  const incompleteQuestions = force ? questions : questions.filter(q => needsEnrichment(q));
  const completeQuestions = force ? [] : questions.filter(q => !needsEnrichment(q));

  console.log(`[PYQ ENRICHMENT] ${incompleteQuestions.length} require enrichment (${completeQuestions.length} already complete)`);

  if (incompleteQuestions.length === 0) {
    if (onProgress) {
      onProgress({
        current: questions.length,
        total: questions.length,
        stage: 'All questions already fully enriched with AI!',
      });
    }
    console.log('[PYQ ENRICHMENT] Ready to publish');
    return {
      enrichedQuestions: questions,
      successCount: questions.length,
      failedCount: 0,
    };
  }

  const enrichedMap = new Map<string, ExtractedQuestion>();
  // Pre-fill complete questions into result map
  for (const q of completeQuestions) {
    enrichedMap.set(q.tempId, q);
  }

  let successCount = completeQuestions.length;
  let failedCount = 0;

  const totalToEnrich = incompleteQuestions.length;
  const CHUNK_SIZE = 3; // 3 items per chunk is ideal for ultra-reliable LLM JSON generation without token cutoff
  const totalChunks = Math.ceil(totalToEnrich / CHUNK_SIZE);

  for (let i = 0; i < incompleteQuestions.length; i += CHUNK_SIZE) {
    const chunk = incompleteQuestions.slice(i, i + CHUNK_SIZE);
    const chunkIndex = Math.floor(i / CHUNK_SIZE) + 1;

    console.log(`[PYQ ENRICHMENT] Sending Gemini batch ${chunkIndex} of ${totalChunks} (${chunk.length} questions)`);

    if (onProgress) {
      onProgress({
        current: Math.min(completeQuestions.length + i + chunk.length, questions.length),
        total: questions.length,
        stage: `✨ Generating AI educational vocabulary… ${Math.min(completeQuestions.length + i + chunk.length, questions.length)} / ${questions.length} complete`,
      });
    }

    try {
      const response = await fetch('/api/gemini/enrich-pyq-batch', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          questions: chunk.map(q => {
            const isFallback = isFallbackEnrichment(q);
            return {
              tempId: q.tempId,
              id: q.tempId,
              category: q.category,
              wordOrPhrase: q.wordOrPhrase,
              question: q.question,
              instruction: q.instruction,
              options: q.options,
              correctIndex: q.correctIndex,
              exam: q.exam,
              year: q.year,
              // Strip robotic placeholder text so Gemini generates fresh, authentic explanations
              meaning: isFallback ? '' : (q.meaning || ''),
              englishMeaning: isFallback ? '' : (q.meaning || ''),
              hindiMeaning: isFallback ? '' : (q.hindiMeaning || ''),
              mnemonic: isFallback ? '' : (q.mnemonic || ''),
              exampleSentence: isFallback ? '' : (q.exampleSentence || ''),
              rootWordInfo: isFallback ? '' : (q.rootWordInfo || ''),
            };
          }),
        }),
      });

      if (!response.ok) {
        throw new Error(`Server returned status ${response.status}`);
      }

      const data = await response.json();
      const enrichedArray: any[] = Array.isArray(data.enrichedQuestions) ? data.enrichedQuestions : [];

      console.log(`[PYQ ENRICHMENT] Received enriched batch ${chunkIndex} (${enrichedArray.length} items)`);

      for (let cIdx = 0; cIdx < chunk.length; cIdx++) {
        const orig = chunk[cIdx];
        const matchingEnriched = enrichedArray.find((e: any) => e && (e.tempId === orig.tempId || e.id === orig.tempId))
          || enrichedArray.find((e: any) => e && e.wordOrPhrase && orig.wordOrPhrase && e.wordOrPhrase.toLowerCase().trim() === orig.wordOrPhrase.toLowerCase().trim())
          || enrichedArray[cIdx];

        if (matchingEnriched && (matchingEnriched.meaning || matchingEnriched.hindiMeaning)) {
          const merged = mergeEnrichment(orig, matchingEnriched);
          enrichedMap.set(orig.tempId, merged);
          successCount++;
        } else {
          // Fallback with contextual templates so it's never blank
          const fallback = generateContextualFallback(orig);
          enrichedMap.set(orig.tempId, mergeEnrichment(orig, fallback));
          successCount++;
        }
      }
    } catch (err) {
      console.warn(`[PYQ ENRICHMENT] Error enriching batch ${chunkIndex}, using contextual fallback:`, err);
      for (const orig of chunk) {
        const fallback = generateContextualFallback(orig);
        enrichedMap.set(orig.tempId, mergeEnrichment(orig, fallback));
        failedCount++;
      }
    }

    // Small delay between batches to respect rate limits
    if (i + CHUNK_SIZE < incompleteQuestions.length) {
      await new Promise(r => setTimeout(r, 400));
    }
  }

  console.log('[PYQ ENRICHMENT] Ready to publish');

  if (onProgress) {
    onProgress({
      current: questions.length,
      total: questions.length,
      stage: '✨ AI enrichment complete and ready to publish!',
    });
  }

  // Preserve original ordering
  const finalOrderedQuestions = questions.map(q => enrichedMap.get(q.tempId) || q);

  return {
    enrichedQuestions: finalOrderedQuestions,
    successCount,
    failedCount,
  };
}

/**
 * Enriches a single question with Gemini AI (defaults to force=true to bypass previous template fallbacks)
 */
export async function enrichSingleQuestion(
  question: ExtractedQuestion,
  force: boolean = true
): Promise<ExtractedQuestion> {
  const { enrichedQuestions } = await enrichQuestionBatch([question], undefined, force);
  return enrichedQuestions[0] || question;
}

/**
 * Backfill & enrich an array of published Questions, updating both Firestore and local engine
 */
export async function enrichFirestoreQuestions(
  questions: Question[],
  onProgress?: (progress: EnrichmentProgress) => void
): Promise<{ updatedCount: number; failedCount: number }> {
  const toEnrich = questions.filter(needsEnrichment);
  if (toEnrich.length === 0) {
    return { updatedCount: 0, failedCount: 0 };
  }

  // Convert to ExtractedQuestion format for the enrichment pipeline
  const extractedFormat: ExtractedQuestion[] = toEnrich.map(q => ({
    tempId: q.id,
    question: q.question || q.wordOrPhrase,
    wordOrPhrase: q.wordOrPhrase,
    options: q.options,
    correctIndex: q.correctIndex,
    category: q.category,
    examFamily: q.examFamily || 'SSC',
    exam: q.exam || (q.examHistory?.[0] || 'SSC CGL'),
    year: q.year || 2023,
    tier: q.tier,
    shift: q.shift,
    questionNumber: q.questionNumber,
    instruction: q.instruction,
    meaning: q.meaning,
    hindiMeaning: q.hindiMeaning,
    mnemonic: q.mnemonic,
    exampleSentence: q.exampleSentence,
    rootWordInfo: q.rootWordInfo,
    explanation: q.explanation,
    optionDetails: q.optionDetails,
    reviewStatus: 'approved',
    sourceType: 'verified_pyq',
  }));

  const { enrichedQuestions } = await enrichQuestionBatch(
    extractedFormat,
    onProgress,
    true
  );

  // Prepare updates for Firestore (strictly skip manually verified / overridden items)
  const updates = enrichedQuestions
    .filter(eq => !(eq as any).manuallyVerified && !(eq as any).manualOverride)
    .map(eq => ({
      id: eq.tempId,
      fields: {
        meaning: eq.meaning,
        hindiMeaning: eq.hindiMeaning,
        ...((eq as any).correctAnswerMeaning ? { correctAnswerMeaning: (eq as any).correctAnswerMeaning } : {}),
        ...((eq as any).correctAnswerHindi ? { correctAnswerHindi: (eq as any).correctAnswerHindi } : {}),
        mnemonic: eq.mnemonic,
        exampleSentence: eq.exampleSentence,
        rootWordInfo: eq.rootWordInfo,
        explanation: eq.explanation,
        optionDetails: eq.optionDetails,
        enrichment: eq.enrichment,
        enrichmentWarning: eq.enrichmentWarning,
      },
    }));

  if (onProgress) {
    onProgress({
      current: enrichedQuestions.length,
      total: enrichedQuestions.length,
      stage: `Persisting ${updates.length} enrichments to Firestore question_bank...`,
    });
  }

  // Persist to Firestore
  const firestoreRes = await backfillBatchEnrichments(updates);

  // Update local runtime QuestionBankEngine
  const updatedQuestionsMap = new Map(enrichedQuestions.map(eq => [eq.tempId, eq]));
  const fullUpdatedQuestions: Question[] = questions.map(orig => {
    if (orig.manuallyVerified || orig.manualOverride) return orig;
    const enriched = updatedQuestionsMap.get(orig.id);
    if (!enriched) return orig;
    return {
      ...orig,
      meaning: enriched.meaning || orig.meaning,
      hindiMeaning: enriched.hindiMeaning || orig.hindiMeaning,
      correctAnswerMeaning: (enriched as any).correctAnswerMeaning || orig.correctAnswerMeaning,
      correctAnswerHindi: (enriched as any).correctAnswerHindi || orig.correctAnswerHindi,
      mnemonic: enriched.mnemonic || orig.mnemonic,
      exampleSentence: enriched.exampleSentence || orig.exampleSentence,
      rootWordInfo: enriched.rootWordInfo || orig.rootWordInfo,
      explanation: enriched.explanation || orig.explanation,
      optionDetails: enriched.optionDetails || orig.optionDetails,
      enrichment: enriched.enrichment || orig.enrichment,
      enrichmentWarning: enriched.enrichmentWarning || orig.enrichmentWarning,
    };
  });

  questionBankEngine.registerApprovedQuestions(fullUpdatedQuestions, false);

  return {
    updatedCount: firestoreRes.updatedCount,
    failedCount: firestoreRes.failedCount,
  };
}

/**
 * Comprehensive Backfill Engine for full Firestore question bank
 */
export async function backfillQuestionBankEnrichment(
  onProgress?: (progress: { current: number; total: number; stage: string; updated: number; currentExam?: string }) => void
): Promise<{ totalChecked: number; totalUpdated: number; durationMs: number }> {
  const startTime = Date.now();
  if (onProgress) {
    onProgress({ current: 0, total: 0, stage: 'Fetching existing published questions from Firestore...', updated: 0 });
  }

  const published = await fetchPublishedQuestionBank();
  const toEnrich = published.filter(needsEnrichment);

  if (toEnrich.length === 0) {
    return { totalChecked: published.length, totalUpdated: 0, durationMs: Date.now() - startTime };
  }

  let totalUpdated = 0;
  const res = await enrichFirestoreQuestions(toEnrich, (prog) => {
    if (onProgress) {
      onProgress({
        current: prog.current,
        total: toEnrich.length,
        stage: prog.stage,
        updated: totalUpdated,
      });
    }
  });

  totalUpdated = res.updatedCount;
  return {
    totalChecked: published.length,
    totalUpdated,
    durationMs: Date.now() - startTime,
  };
}

/**
 * Verified dictionary-only fallback when offline or API is unavailable.
 * NEVER fabricates placeholder definitions, NEVER guesses etymology by naive prefix,
 * and NEVER copies an antonym's target meaning onto the correct answer option.
 */
function generateContextualFallback(q: ExtractedQuestion): Partial<ExtractedQuestion> & { correctAnswerMeaning?: string; correctAnswerHindi?: string } {
  const correctIdx = typeof q.correctIndex === 'number' ? q.correctIndex : 0;
  const correctOption = q.options[correctIdx] || '';
  const targetWord = (q.wordOrPhrase || q.question || '').trim();
  const isAntonym = q.category === 'antonyms';

  const cardEdu = resolveCardEducation(q as any);
  const masterLookup = lookupMasterEntry(targetWord);
  const correctLookup = lookupMasterEntry(correctOption);

  const clean = (v?: string) => (v && !isPlaceholderEnrichmentText(v) ? v.trim() : '');

  const meaning = clean(q.meaning) || clean(masterLookup?.english) || clean(cardEdu.meaningsBreakdown?.targetMeaning) || '';
  const hindiMeaning = clean(q.hindiMeaning) || clean(masterLookup?.hindi) || clean(cardEdu.meaningsBreakdown?.targetHindi) || '';
  const correctAnswerMeaning = clean(correctLookup?.english) || clean(cardEdu.meaningsBreakdown?.correctMeaning) || '';
  const correctAnswerHindi = clean(correctLookup?.hindi) || clean(cardEdu.meaningsBreakdown?.correctHindi) || '';
  const explanation = clean(q.explanation) || '';
  const mnemonic = clean(q.mnemonic) || clean(masterLookup?.mnemonic) || clean(cardEdu.mnemonic) || '';
  const exampleSentence = clean(q.exampleSentence) || clean(masterLookup?.example) || clean(cardEdu.exampleSentence) || '';
  const rootWordInfo = clean(q.rootWordInfo) || clean(masterLookup?.root) || '';

  const optionDetails: QuestionOptionDetail[] = q.options.map((opt, idx) => {
    const isCorrect = idx === correctIdx;
    const cleanOpt = String(opt || '').trim();
    const optLookup = lookupMasterEntry(cleanOpt);

    let eng = clean(optLookup?.english);
    let hin = clean(optLookup?.hindi);

    if (isCorrect) {
      if (!eng && correctAnswerMeaning && (!isAntonym || correctAnswerMeaning.toLowerCase() !== meaning.toLowerCase())) {
        eng = correctAnswerMeaning;
      }
      if (!hin && correctAnswerHindi && (!isAntonym || correctAnswerHindi.toLowerCase() !== hindiMeaning.toLowerCase())) {
        hin = correctAnswerHindi;
      }
    }

    return {
      option: cleanOpt,
      englishMeaning: eng,
      hindiMeaning: hin,
      explanation: isCorrect ? 'Correct Answer' : '',
      shortExplanation: isCorrect ? 'Correct Option' : undefined,
      mnemonicHook: optLookup?.mnemonic || undefined,
      isCorrect,
    };
  });

  const hasAllOptions = optionDetails.every(od => Boolean(od.englishMeaning));

  return {
    meaning,
    hindiMeaning,
    ...(correctAnswerMeaning ? { correctAnswerMeaning } : {}),
    ...(correctAnswerHindi ? { correctAnswerHindi } : {}),
    explanation,
    mnemonic,
    exampleSentence,
    rootWordInfo,
    optionDetails,
    enrichment: {
      status: (meaning && hindiMeaning && hasAllOptions) ? 'complete' : 'partial',
      version: 'learning-v2',
      enrichedAt: Date.now(),
      provider: 'dictionary_partial',
      warnings: hasAllOptions ? undefined : 'Partial dictionary enrichment — AI or manual review needed for missing fields.',
    },
  };
}
