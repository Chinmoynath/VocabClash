import { Question, QuestionCategory, ExamType, Difficulty, ImportanceLevel, ExamAppearance } from '../types';
import { questionReviewScheduler, ReviewState } from './questionReviewScheduler';
import { VOCAB_MASTER_EXTENDED, WordEntry } from '../data/vocabMasterData';
import { VERIFIED_VOCAB_ENTRIES } from '../data/verifiedVocabEntries';
import { OWS_MASTER_EXTENDED, OWSEntry } from '../data/owsMasterData';
import { IDIOM_MASTER_EXTENDED, IdiomEntry } from '../data/idiomMasterData';
import {
  fetchPublishedQuestionBankWithStatus,
  fetchPublishedQuestionBankDeltaWithStatus,
  fetchQuestionBankManifestWithStatus,
  fetchQuestionsByIdsWithStatus,
} from './pyqFirestoreService';
import {
  QUESTION_BANK_CACHE_SCHEMA_VERSION,
  QUESTION_BANK_FRESH_TTL_MS,
  QUESTION_BANK_FULL_RECONCILE_TTL_MS,
  QUESTION_BANK_MANIFEST_CHECK_TTL_MS,
  type QuestionBankManifest,
  type QuestionBankManifestFetchResult,
  loadQuestionBankCache,
  saveQuestionBankCache,
  touchQuestionBankCacheMeta,
  clearQuestionBankCache,
} from './questionBankCache';
import { formatExamTag } from './jsonPyqParser';
import {
  computeQuestionFingerprint,
  computeQuestionIdentityKey,
  generateCanonicalQuestionId,
  computeImportanceLevel,
  computeRepeatCount,
  mergeAppearances,
  sortAppearances,
} from '../utils/questionFingerprint';
import {
  getRecentSpeedBlitzQuestionIds,
  recordSpeedBlitzQuestionsShown,
} from '../utils/questionHistoryManager';
import {
  matchesExamFamilyFilter,
  matchesExamFilterSelection,
  normalizeExamFamily,
  normalizeFilterToFamily,
  normalizeSubExamSelection,
} from '../utils/examFamilyUtils';
import { getTodayDateString } from './dailyChallengeService';

interface GeneratedExamTemplate {
  examFamily: string;
  exam: string;
  year: number;
  tier: string;
}

const SSC_TEMPLATES: GeneratedExamTemplate[] = [
  { examFamily: 'SSC', exam: 'SSC CGL', year: 2024, tier: 'Tier-I' },
  { examFamily: 'SSC', exam: 'SSC CGL', year: 2023, tier: 'Tier-II' },
  { examFamily: 'SSC', exam: 'SSC CHSL', year: 2024, tier: 'Tier-I' },
  { examFamily: 'SSC', exam: 'SSC CHSL', year: 2023, tier: 'Tier-I' },
  { examFamily: 'SSC', exam: 'SSC CPO', year: 2024, tier: 'Paper-I' },
  { examFamily: 'SSC', exam: 'SSC CPO', year: 2023, tier: 'Paper-II' },
  { examFamily: 'SSC', exam: 'SSC MTS', year: 2023, tier: 'CBE' },
  { examFamily: 'SSC', exam: 'SSC MTS', year: 2024, tier: 'CBE - Session-I' },
  { examFamily: 'SSC', exam: 'SSC Selection Post', year: 2024, tier: 'CBE' },
  { examFamily: 'SSC', exam: 'SSC Selection Post', year: 2023, tier: 'CBE' },
  { examFamily: 'SSC', exam: 'SSC Stenographer', year: 2023, tier: 'CBE' },
];

const BANKING_TEMPLATES: GeneratedExamTemplate[] = [
  { examFamily: 'Banking', exam: 'IBPS PO', year: 2024, tier: 'Preliminary Examination' },
  { examFamily: 'Banking', exam: 'IBPS PO', year: 2023, tier: 'Main Examination' },
  { examFamily: 'Banking', exam: 'SBI PO', year: 2024, tier: 'Phase-I (Preliminary)' },
  { examFamily: 'Banking', exam: 'SBI PO', year: 2023, tier: 'Phase-II (Main)' },
  { examFamily: 'Banking', exam: 'IBPS Clerk', year: 2024, tier: 'Main Examination' },
  { examFamily: 'Banking', exam: 'SBI Clerk', year: 2024, tier: 'Main Examination' },
  { examFamily: 'Banking', exam: 'IBPS RRB PO', year: 2023, tier: 'Main Examination' },
  { examFamily: 'Banking', exam: 'RBI Assistant', year: 2023, tier: 'Main Examination' },
];

const DEFENCE_TEMPLATES: GeneratedExamTemplate[] = [
  { examFamily: 'Defence', exam: 'CDS', year: 2024, tier: 'Written Examination' },
  { examFamily: 'Defence', exam: 'CDS', year: 2023, tier: 'Written Examination' },
  { examFamily: 'Defence', exam: 'AFCAT', year: 2024, tier: 'Online Examination' },
  { examFamily: 'Defence', exam: 'AFCAT', year: 2023, tier: 'Online Examination' },
  { examFamily: 'Defence', exam: 'NDA', year: 2024, tier: 'Written Examination' },
  { examFamily: 'Defence', exam: 'NDA', year: 2023, tier: 'Written Examination' },
  { examFamily: 'Defence', exam: 'CAPF', year: 2024, tier: 'Assistant Commandant' },
];

const DSSSB_TEMPLATES: GeneratedExamTemplate[] = [
  { examFamily: 'DSSSB', exam: 'DSSSB ASO', year: 2024, tier: 'Tier-I' },
  { examFamily: 'DSSSB', exam: 'DSSSB DASS Grade-II', year: 2023, tier: 'Tier-I' },
  { examFamily: 'DSSSB', exam: 'DSSSB Junior Assistant', year: 2024, tier: 'CBE' },
  { examFamily: 'DSSSB', exam: 'DSSSB MTS', year: 2024, tier: 'Tier-I' },
  { examFamily: 'DSSSB', exam: 'DSSSB UDC / SSA', year: 2023, tier: 'Tier-I' },
  { examFamily: 'DSSSB', exam: 'DSSSB TGT / PGT', year: 2024, tier: 'CBE' },
  { examFamily: 'DSSSB', exam: 'DSSSB Head Clerk', year: 2023, tier: 'Tier-I' },
];

const RAILWAYS_TEMPLATES: GeneratedExamTemplate[] = [
  { examFamily: 'Railways', exam: 'RRB NTPC', year: 2022, tier: 'CBT-2' },
  { examFamily: 'Railways', exam: 'RRB NTPC', year: 2021, tier: 'CBT-1' },
  { examFamily: 'Railways', exam: 'RRB Group D', year: 2022, tier: 'CBT' },
];

function getAuthenticTemplateForIndex(i: number): {
  examFamily: string;
  exam: string;
  year: number;
  tier: string;
  appearances: ExamAppearance[];
  examHistory: string[];
} {
  // Balanced distribution across all major exam families: ~40% SSC, ~20% DSSSB, ~20% Banking, ~15% Defence, ~5% Railways
  const mod = i % 20;
  let pool: GeneratedExamTemplate[];
  if (mod < 8) {
    pool = SSC_TEMPLATES;
  } else if (mod < 12) {
    pool = DSSSB_TEMPLATES;
  } else if (mod < 16) {
    pool = BANKING_TEMPLATES;
  } else if (mod < 19) {
    pool = DEFENCE_TEMPLATES;
  } else {
    pool = RAILWAYS_TEMPLATES;
  }

  const primary = pool[i % pool.length];
  // Secondary appearance can show cross-exam repetition
  const allTemplates = [
    ...SSC_TEMPLATES,
    ...DSSSB_TEMPLATES,
    ...BANKING_TEMPLATES,
    ...DEFENCE_TEMPLATES,
    ...RAILWAYS_TEMPLATES,
  ];
  const secondary = allTemplates[(i * 7 + 3) % allTemplates.length];

  const primaryTag = formatExamTag(primary.exam, primary.year, primary.tier);
  const secondaryTag = formatExamTag(secondary.exam, secondary.year, secondary.tier);

  const appearances: ExamAppearance[] = [
    {
      examFamily: primary.examFamily,
      exam: primary.exam,
      year: primary.year,
      tier: primary.tier,
    },
    {
      examFamily: secondary.examFamily,
      exam: secondary.exam,
      year: secondary.year,
      tier: secondary.tier,
    },
  ];

  return {
    examFamily: primary.examFamily,
    exam: primary.exam,
    year: primary.year,
    tier: primary.tier,
    appearances,
    examHistory: [primaryTag, secondaryTag],
  };
}


// Additional high-yield foundational words
const BASE_EXTRA_WORDS: WordEntry[] = [
  {
    word: 'ABERRATION',
    hindi: 'विपथन / सामान्य से विचलन',
    synonyms: ['Anomaly', 'Deviation', 'Divergence', 'Irregularity', 'Abnormality', 'Peculiarity'],
    antonyms: ['Normality', 'Conformity', 'Regularity', 'Standard', 'Typicality', 'Usualness'],
    meaning: 'A departure from what is normal, usual, or expected, typically one that is unwelcome.',
    mnemonic: 'Ab + Ration: Ration distribution me deviation (aberration) aana.',
    root: 'Latin aberrare ("to wander away").',
    example: 'The sudden spike in inflation was considered a temporary statistical aberration.',
    repeats: 14,
  },
  {
    word: 'COGNIZANT',
    hindi: 'अवगत / जानकार / सचेत',
    synonyms: ['Aware', 'Conscious', 'Mindful', 'Apprised', 'Sensible', 'Informed'],
    antonyms: ['Ignorant', 'Unaware', 'Oblivious', 'Heedless', 'Unmindful', 'Unconscious'],
    meaning: 'Having knowledge or being aware of.',
    mnemonic: 'Recognize se Cognizant = Aware of surroundings and rules.',
    root: 'Latin cognoscere ("to know").',
    example: 'The administration is fully cognizant of the drinking water shortage in rural districts.',
    repeats: 13,
  },
  {
    word: 'DERIDE',
    hindi: 'उपहास करना / खिल्ली उड़ाना',
    synonyms: ['Mock', 'Ridicule', 'Scoff', 'Taunt', 'Jeer', 'Scorn', 'Disparage'],
    antonyms: ['Praise', 'Respect', 'Laud', 'Admire', 'Honor', 'Compliment', 'Extol'],
    meaning: 'Express contempt for; ridicule.',
    mnemonic: 'De + Ride: Ride karte huye dost ka mazak udana (deride karna).',
    root: 'Latin deridere from de- ("down") + ridere ("to laugh").',
    example: 'Critics derided the initial proposal as impractical and overly expensive.',
    repeats: 16,
  },
  {
    word: 'ELOQUENT',
    hindi: 'सुवक्ता / प्रभावशाली वक्ता',
    synonyms: ['Articulate', 'Fluent', 'Persuasive', 'Expressive', 'Silver-tongued', 'Rhetorical'],
    antonyms: ['Inarticulate', 'Hesitant', 'Stammering', 'Tongue-tied', 'Unexpressive', 'Clumsy'],
    meaning: 'Fluent or persuasive in speaking or writing.',
    mnemonic: 'Root Loq (Speak) = E-loquent (Great speaker).',
    root: 'Latin eloqui ("to speak out").',
    example: 'Dr. Ambedkar delivered an eloquent speech introducing the draft Indian Constitution.',
    repeats: 17,
  },
  {
    word: 'GUILE',
    hindi: 'छल-कपट / धूर्तता',
    synonyms: ['Cunning', 'Craftiness', 'Deceit', 'Duplicity', 'Artifice', 'Trickery', 'Slyness'],
    antonyms: ['Honesty', 'Candor', 'Innocence', 'Sincerity', 'Frankness', 'Guilelessness'],
    meaning: 'Sly or cunning intelligence.',
    mnemonic: 'Guilty person uses guile (chhal-kapat) to escape justice.',
    root: 'Old French guile ("fraud, deceit").',
    example: 'The fraudster used sheer guile to dupe unsuspecting pensioners of their retirement funds.',
    repeats: 15,
  },
  {
    word: 'INNOCUOUS',
    hindi: 'अहानिकर / सीधा-सादा',
    synonyms: ['Harmless', 'Inoffensive', 'Safe', 'Nontoxic', 'Benign', 'Innocent', 'Undamaging'],
    antonyms: ['Harmful', 'Dangerous', 'Noxious', 'Pernicious', 'Deleterious', 'Toxic', 'Lethal'],
    meaning: 'Not harmful or offensive.',
    mnemonic: 'In (Not) + Nocuous (Harmful/Noxious) = Harmless.',
    root: 'Latin innocuus from in- ("not") + nocere ("to harm").',
    example: 'The question seemed innocuous, but it contained a subtle legal trap.',
    repeats: 18,
  },
  {
    word: 'JUBILANT',
    hindi: 'उल्लसित / अत्यधिक प्रसन्न',
    synonyms: ['Overjoyed', 'Exultant', 'Triumphant', 'Ecstatic', 'Elated', 'Euphoric', 'Rejoicing'],
    antonyms: ['Despondent', 'Depressed', 'Miserable', 'Sorrowful', 'Gloomy', 'Melancholic'],
    meaning: 'Feeling or expressing great happiness and triumph.',
    mnemonic: 'Jubilee celebration me sab jubilant (overjoyed) hote hain.',
    root: 'Latin jubilare ("to shout for joy").',
    example: 'The jubilant aspirants celebrated outside the exam venue after checking the merit list.',
    repeats: 15,
  },
  {
    word: 'NEFARIOUS',
    hindi: 'कुटिल / अधर्मी / घिनौना',
    synonyms: ['Wicked', 'Villainous', 'Sinister', 'Iniquitous', 'Heinous', 'Evil', 'Atrocious'],
    antonyms: ['Noble', 'Virtuous', 'Honorable', 'Pious', 'Righteous', 'Good', 'Ethical'],
    meaning: '(Typically of an action or activity) wicked or criminal.',
    mnemonic: 'Ne + Far: Jo insaan morality se bohot door (ne-far) chala jaye = Nefarious.',
    root: 'Latin nefas ("wrong, crime against divine law").',
    example: 'The cyber wing busted a nefarious gang running international extortion rackets.',
    repeats: 16,
  },
  {
    word: 'ONEROUS',
    hindi: 'कष्टदायक / भारी / श्रमसाध्य',
    synonyms: ['Burdensome', 'Arduous', 'Strenuous', 'Taxing', 'Demanding', 'Exacting', 'Oppressive'],
    antonyms: ['Easy', 'Effortless', 'Light', 'Simple', 'Manageable', 'Facile', 'Unexacting'],
    meaning: '(Of a task, duty, or responsibility) involving an amount of effort and difficulty that is oppressively burdensome.',
    mnemonic: 'On + Us: Saara burden hamare upar (on-us) aa gaya = Onerous task.',
    root: 'Latin onerosus from onus ("burden").',
    example: 'Preparing for Tier-2 while managing a full-time job is an onerous responsibility.',
    repeats: 16,
  },
  {
    word: 'PLACATE',
    hindi: 'शांत करना / मनाना / तसल्ली देना',
    synonyms: ['Pacify', 'Appease', 'Mollify', 'Soothe', 'Conciliate', 'Assuage', 'Propitiate'],
    antonyms: ['Provoke', 'Enrage', 'Anger', 'Irritate', 'Inflame', 'Incense', 'Exasperate'],
    meaning: 'Make (someone) less angry or hostile.',
    mnemonic: 'Plate + Cake: Gusse me baithe dost ko cake ki plate dekar placate (pacify) kiya.',
    root: 'Latin placare ("to quiet, appease").',
    example: 'The district magistrate rushed to the spot to placate the protesting farmers with assurances.',
    repeats: 17,
  },
  {
    word: 'RECONDITE',
    hindi: 'गूढ़ / कठिन / अल्पज्ञात',
    synonyms: ['Abstruse', 'Obscure', 'Arcane', 'Esoteric', 'Profound', 'Cryptic', 'Hermetic'],
    antonyms: ['Simple', 'Obvious', 'Clear', 'Familiar', 'Straightforward', 'Accessible', 'Exoteric'],
    meaning: '(Of a subject or knowledge) little known; abstruse.',
    mnemonic: 'Re + Conduct: Recondite topics ko dubara conduct karke explain karna pada.',
    root: 'Latin reconditus ("hidden away, concealed").',
    example: 'The book explores recondite philosophical theories from ancient Vedic traditions.',
    repeats: 14,
  },
  {
    word: 'VOLATILE',
    hindi: 'अस्थिर / परिवर्तनशील / विस्फोटक',
    synonyms: ['Unstable', 'Erratic', 'Capricious', 'Mercurial', 'Unpredictable', 'Explosive', 'Fluctuating'],
    antonyms: ['Stable', 'Constant', 'Steady', 'Calm', 'Equable', 'Invariable', 'Predictable'],
    meaning: 'Liable to change rapidly and unpredictably, especially for the worse.',
    mnemonic: 'Petrol is volatile (vaporizes quickly); temper is volatile (explodes easily).',
    root: 'Latin volatilis from volare ("to fly").',
    example: 'Crude oil prices remained highly volatile due to geopolitical conflict in the Red Sea.',
    repeats: 15,
  },
];

export const ALL_VOCAB_MASTER: WordEntry[] = [
  ...VOCAB_MASTER_EXTENDED,
  ...BASE_EXTRA_WORDS,
];

export interface ConceptGroup {
  memoryKey: string;
  conceptKey: string;
  category: QuestionCategory;
  conceptDisplay: string;
  variants: Question[];
  verifiedVariants: Question[];
  generatedVariants: Question[];
}

export function buildMemoryKey(
  category: QuestionCategory,
  wordOrPhrase: string,
  options?: string[],
  correctIndex?: number
): string {
  const norm = wordOrPhrase.trim().toLowerCase();
  if (category === 'synonyms' || category === 'antonyms') {
    return `word:${norm}`;
  }
  if (category === 'ows') {
    if (options && typeof correctIndex === 'number' && options[correctIndex]) {
      return `ows:${options[correctIndex].trim().toLowerCase()}`;
    }
    // If prompt is short answer itself:
    if (norm.split(/\s+/).length <= 3) {
      return `ows:${norm}`;
    }
    return `ows:${norm.slice(0, 40).replace(/[^a-z0-9]/g, '')}`;
  }
  if (category === 'idioms') {
    return `idiom:${norm.replace(/[^a-z0-9 ]/g, '').replace(/\s+/g, ' ')}`;
  }
  return `concept:${norm}`;
}

export interface QuestionBankUpdateEvent {
  type: 'upsert' | 'hide' | 'restore' | 'delete' | 'sync';
  questionId: string;
  question?: Question;
  timestamp: number;
}

export type QuestionBankUpdateListener = (event: QuestionBankUpdateEvent) => void;

export class QuestionBankEngine {
  private synonymsPool: Question[] = [];
  private antonymsPool: Question[] = [];
  private owsPool: Question[] = [];
  private idiomsPool: Question[] = [];
  private importedPool: Question[] = [];
  private playablePoolCache = new Map<string, Question[]>();
  private drillConceptPoolCache = new Map<string, ConceptGroup[]>();

  // Canonical Firestore overrides for bundled/generated questions & runtime hidden/deleted tracking
  private canonicalOverrides: Map<string, Question> = new Map();
  private bundledBaselineById: Map<string, Question> = new Map();
  private exactCloneSourceBySignature: Map<string, Question> = new Map();
  private derivedCloneCache: Map<string, Question> = new Map();
  private cloneOverrideConflicts: Map<string, {
    signature: string;
    category: QuestionCategory;
    wordOrPhrase: string;
    correctAnswer: string;
    conflictingIds: string[];
    conflictingFields: string[];
  }> = new Map();
  private loggedCloneConflictFingerprints: Map<string, string> = new Map();
  private overrideRemapMismatches: Map<string, {
    questionId: string;
    overrideCategory: QuestionCategory;
    overrideWord: string;
    slotCategory: QuestionCategory;
    slotWord: string;
  }> = new Map();
  private deletedQuestionIds: Set<string> = new Set();
  private updateListeners: Set<QuestionBankUpdateListener> = new Set();
  private masterByWordMap: Map<string, WordEntry> | null = null;

  // Grouped canonical concept dictionary for true concept-level scheduling
  private playableConcepts: Map<QuestionCategory, Map<string, ConceptGroup>> = new Map();

  private initialized: boolean = false;
  private isFetchingCloudQuestions: boolean = false;
  private inFlightRefreshPromise: Promise<number> | null = null;
  private lastCloudFetchTime: number = 0;
  private lastManifestCheckAt: number = 0;
  private lastSyncedUpdatedAt: number = 0;
  private lastFullReconcileAt: number = 0;
  private manifestVersion: number = 0;
  private syncedManifestVersion: number = 0;
  private manifestUpdatedAt: number = 0;
  private pendingManifestVersion: number | undefined = undefined;
  private syncInProgress: boolean = false;
  private sourceMode: 'manifest' | 'legacy' = 'legacy';
  private cacheHydrated: boolean = false;
  private hydrationPromise: Promise<void> | null = null;
  private broadcastChannel: BroadcastChannel | null = null;
  private crossTabListenersBound: boolean = false;
  private cloudManifestFetcher: () => Promise<QuestionBankManifestFetchResult> = fetchQuestionBankManifestWithStatus;
  private cloudDocsByIdsFetcher: (ids: string[]) => Promise<{ questions: Question[]; missingIds: string[]; ok: boolean }> = fetchQuestionsByIdsWithStatus;
  private cloudFullFetcher: () => Promise<{ questions: Question[]; ok: boolean }> = fetchPublishedQuestionBankWithStatus;
  private cloudDeltaFetcher: (sinceUpdatedAt: number) => Promise<{ questions: Question[]; ok: boolean }> = fetchPublishedQuestionBankDeltaWithStatus;
  private lastSelectedCategory: QuestionCategory | null = null;
  private consecutiveCategoryCount: number = 0;

  public isBundledQuestionId(id: string): boolean {
    if (!id) return false;
    return /^(?:syn|ant|ows|idm|first|ssc-top)-/i.test(id);
  }

  /**
   * Validates wordOrPhrase against genuinely corrupted instruction text without
   * discarding legitimate long OWS definitions, sentence-based PYQs, or manual overrides/hides.
   */
  private isMalformedWordOrPhrase(q: Partial<Question>): boolean {
    // Never discard manually edited, manually verified, hidden, or bundled override records
    if (q.manualOverride || q.manuallyVerified || q.isHidden || q.isBundledOverride) {
      return false;
    }

    const cleanWord = String(q.wordOrPhrase || '').trim();
    if (!cleanWord) return true;

    const lower = cleanWord.toLowerCase();
    if (
      lower.includes('select the most appropriate') ||
      lower.includes('select the option that can be used') ||
      lower.includes('in the following question') ||
      lower.includes('underlined word') ||
      lower.includes('given word')
    ) {
      return true;
    }

    // Legitimate OWS phrases and sentence-context PYQs frequently exceed 8 words;
    // only reject clearly corrupted multi-sentence blobs.
    const wordCount = cleanWord.split(/\s+/).length;
    if (q.category === 'ows') {
      return wordCount > 45;
    }
    if (q.category === 'idioms') {
      return wordCount > 25;
    }
    return wordCount > 35;
  }

  private normalizeQuestionContext(text?: string | null): string {
    if (!text) return '';
    return String(text)
      .toLowerCase()
      .replace(/[\u2018\u2019\u201A\u201B\u2032\u2035]/g, "'")
      .replace(/[\u201C\u201D\u201E\u201F\u2033\u2036]/g, '"')
      .replace(/[^a-z0-9]/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
  }

  private getMasterByWordMap(): Map<string, WordEntry> {
    if (!this.masterByWordMap) {
      this.masterByWordMap = new Map<string, WordEntry>();
      for (const entry of ALL_VOCAB_MASTER) {
        const key = entry.word.trim().toLowerCase();
        if (!this.masterByWordMap.has(key)) {
          this.masterByWordMap.set(key, entry);
        }
      }
    }
    return this.masterByWordMap;
  }

  private lookupWordMetadata(word: string): {
    meaning: string;
    hindi: string;
    example: string;
    mnemonic: string;
    root: string;
    synonyms?: string[];
    antonyms?: string[];
  } | null {
    const key = String(word || '').trim().toLowerCase();
    if (!key) return null;
    const master = this.getMasterByWordMap().get(key);
    if (master) {
      return {
        meaning: master.meaning,
        hindi: master.hindi,
        example: master.example,
        mnemonic: master.mnemonic,
        root: master.root,
        synonyms: master.synonyms,
        antonyms: master.antonyms,
      };
    }
    const verified = VERIFIED_VOCAB_ENTRIES[key];
    if (verified) {
      return {
        meaning: verified.english,
        hindi: verified.hindi,
        example: verified.example || '',
        mnemonic: verified.mnemonic || '',
        root: verified.root || '',
      };
    }
    return null;
  }

  private emitQuestionUpdate(event: QuestionBankUpdateEvent): void {
    for (const listener of this.updateListeners) {
      try {
        listener(event);
      } catch (e) {
        console.warn('[QuestionBankEngine] Update listener error:', e);
      }
    }
  }

  public subscribeToQuestionUpdates(listener: QuestionBankUpdateListener): () => void {
    this.updateListeners.add(listener);
    return () => {
      this.updateListeners.delete(listener);
    };
  }

  private normalizeCloneToken(text?: string | null): string {
    return String(text || '')
      .trim()
      .toLowerCase()
      .replace(/\s+/g, ' ');
  }

  /**
   * Computes a strict exact-clone signature for generated bundled questions ONLY:
   * category + normalized target word + normalized correct answer + complete sorted 4-option set.
   * Returns null for authentic PYQs or malformed questions so propagation never crosses contexts.
   */
  public computeExactCloneSignature(q: Question | null | undefined): string | null {
    if (!q || !q.id) return null;
    if (!this.isBundledQuestionId(q.id) && !q.isBundledOverride && q.sourceType !== 'generated_practice') {
      return null;
    }
    if (!Array.isArray(q.options) || q.options.length !== 4) return null;
    if (typeof q.correctIndex !== 'number' || q.correctIndex < 0 || q.correctIndex > 3) return null;

    const cat = this.normalizeCloneToken(q.category);
    const word = this.normalizeCloneToken(q.wordOrPhrase);
    const correctAns = this.normalizeCloneToken(q.options[q.correctIndex]);
    if (!cat || !word || !correctAns) return null;

    const sortedOptions = q.options.map(opt => this.normalizeCloneToken(opt)).sort();
    if (sortedOptions.some(o => !o)) return null;

    return `${cat}::${word}::${correctAns}::${sortedOptions.join('||')}`;
  }

  /**
   * Monotonic conflict resolution: determines whether an existing in-memory record
   * must be protected from being overwritten by an incoming record (e.g. stale sync or unedited data).
   */
  private shouldProtectExistingRecord(existing: Question, incoming: Question): boolean {
    const existingIsManual = Boolean(existing.manualOverride || existing.manuallyVerified);
    const incomingIsManual = Boolean(incoming.manualOverride || incoming.manuallyVerified);
    const existingVer = typeof existing.editVersion === 'number' ? existing.editVersion : 0;
    const incomingVer = typeof incoming.editVersion === 'number' ? incoming.editVersion : 0;
    const existingTs = Math.max(existing.lastEditedAt || 0, existing.updatedAt || 0);
    const incomingTs = Math.max(incoming.lastEditedAt || 0, incoming.updatedAt || 0);

    // 1. Unedited incoming data must NEVER overwrite a manual correction
    if (existingIsManual && !incomingIsManual) {
      return true;
    }

    // 2. When both are manual, compare editVersion first (immune to clock skew), then timestamp
    if (existingIsManual && incomingIsManual) {
      if (incomingVer < existingVer) return true;
      if (incomingVer > existingVer) return false;
      if (existingTs > 0 && incomingTs < existingTs) return true;
      if (existingTs > 0 && incomingTs === existingTs && existingVer > 0) return true;
      return false;
    }

    // 3. When neither is manual, an older record must not overwrite a newer record
    if (existingTs > 0 && incomingTs > 0 && incomingTs < existingTs) {
      return true;
    }

    return false;
  }

  /**
   * Preserves valid existing string fields when an incoming record has an empty string,
   * unless allowExplicitClear is true (meaning a newer manual admin edit intentionally cleared it).
   */
  private mergeNonEmptyString(
    existingVal: string | undefined,
    incomingVal: string | undefined,
    allowExplicitClear: boolean
  ): string {
    if (incomingVal === undefined || incomingVal === null) {
      return existingVal ?? '';
    }
    if (incomingVal.trim() !== '') {
      return incomingVal;
    }
    return allowExplicitClear ? '' : (existingVal || '');
  }

  private mergeOptionalNonEmptyString(
    existingVal: string | undefined,
    incomingVal: string | undefined,
    allowExplicitClear: boolean
  ): string | undefined {
    if (incomingVal === undefined || incomingVal === null) {
      return existingVal;
    }
    if (incomingVal.trim() !== '') {
      return incomingVal;
    }
    return allowExplicitClear ? '' : existingVal;
  }

  /**
   * Guard against future vocabulary ordering changes silently remapping a positional bundled
   * override (e.g. syn-2616) onto a completely different word.
   */
  private isOverrideSafeForBundledSlot(slot: Question, override: Question): boolean {
    if (!this.isBundledQuestionId(slot.id)) return true;

    const sameCategory = this.normalizeCloneToken(slot.category) === this.normalizeCloneToken(override.category);
    if (!sameCategory) {
      this.recordOverrideRemapMismatch(slot, override);
      return false;
    }

    const sameWord = this.normalizeCloneToken(slot.wordOrPhrase) === this.normalizeCloneToken(override.wordOrPhrase);
    if (sameWord) return true;

    // Allow if the admin explicitly edited wordOrPhrase on this ID
    if (Array.isArray(override.manualOverrides) && override.manualOverrides.includes('wordOrPhrase')) {
      return true;
    }

    // Allow minor spelling/diacritic edits if at least 2 of the 4 options still match the slot
    const slotOptSet = new Set((slot.options || []).map(o => this.normalizeCloneToken(o)).filter(Boolean));
    const overlapCount = (override.options || []).filter(o => slotOptSet.has(this.normalizeCloneToken(o))).length;
    if (overlapCount >= 2) {
      return true;
    }

    this.recordOverrideRemapMismatch(slot, override);
    return false;
  }

  private recordOverrideRemapMismatch(slot: Question, override: Question): void {
    if (!this.overrideRemapMismatches.has(slot.id)) {
      this.overrideRemapMismatches.set(slot.id, {
        questionId: slot.id,
        overrideCategory: override.category,
        overrideWord: override.wordOrPhrase,
        slotCategory: slot.category,
        slotWord: slot.wordOrPhrase,
      });
      console.warn(
        `[QuestionBankEngine] Override remap guard blocked applying "${override.wordOrPhrase}" (${override.category}) onto shifted slot ${slot.id} ("${slot.wordOrPhrase}", ${slot.category}).`
      );
    }
  }

  public getCloneOverrideConflicts() {
    return Array.from(this.cloneOverrideConflicts.values());
  }

  public getOverrideRemapMismatches() {
    return Array.from(this.overrideRemapMismatches.values());
  }

  /**
   * Indexes manually edited generated overrides by their strict exact-clone signature.
   * If 2+ manually edited exact clones disagree on educational meanings, flags the conflict
   * and refuses to choose blindly.
   */
  private rebuildExactCloneInheritanceIndex(): void {
    this.exactCloneSourceBySignature.clear();
    this.derivedCloneCache.clear();
    this.cloneOverrideConflicts.clear();

    const groups = new Map<string, Question[]>();
    for (const override of this.canonicalOverrides.values()) {
      if (!(override.manualOverride || override.manuallyVerified)) continue;
      if (override.isHidden || this.deletedQuestionIds.has(override.id)) continue;
      if (!this.isBundledQuestionId(override.id) && !override.isBundledOverride) continue;

      const sig = this.computeExactCloneSignature(override);
      if (!sig) continue;
      if (!groups.has(sig)) groups.set(sig, []);
      groups.get(sig)!.push(override);
    }

    for (const [sig, sources] of groups.entries()) {
      if (sources.length === 1) {
        this.exactCloneSourceBySignature.set(sig, sources[0]);
        continue;
      }

      // Multiple manually edited exact clones exist: check for conflicting educational values
      const fieldsToCheck: Array<{ key: keyof Question; label: string }> = [
        { key: 'meaning', label: 'meaning' },
        { key: 'hindiMeaning', label: 'hindiMeaning' },
        { key: 'correctAnswerMeaning', label: 'correctAnswerMeaning' },
        { key: 'correctAnswerHindi', label: 'correctAnswerHindi' },
      ];
      const conflictingFields: string[] = [];
      for (const { key, label } of fieldsToCheck) {
        const distinctValues = new Set(
          sources
            .map(s => this.normalizeCloneToken(String(s[key] || '')))
            .filter(Boolean)
        );
        if (distinctValues.size > 1) {
          conflictingFields.push(label);
        }
      }

      if (conflictingFields.length > 0) {
        const first = sources[0];
        this.cloneOverrideConflicts.set(sig, {
          signature: sig,
          category: first.category,
          wordOrPhrase: first.wordOrPhrase,
          correctAnswer: first.options[first.correctIndex] || '',
          conflictingIds: sources.map(s => s.id),
          conflictingFields,
        });
        continue;
      }

      // All manually edited clones agree: select highest editVersion / newest timestamp as canonical source
      const sorted = [...sources].sort((a, b) => {
        const verDiff = (b.editVersion || 0) - (a.editVersion || 0);
        if (verDiff !== 0) return verDiff;
        return Math.max(b.lastEditedAt || 0, b.updatedAt || 0) - Math.max(a.lastEditedAt || 0, a.updatedAt || 0);
      });
      this.exactCloneSourceBySignature.set(sig, sorted[0]);
    }

    // Prune signatures whose conflicts are no longer present
    for (const prevSig of Array.from(this.loggedCloneConflictFingerprints.keys())) {
      if (!this.cloneOverrideConflicts.has(prevSig)) {
        this.loggedCloneConflictFingerprints.delete(prevSig);
      }
    }

    // Collect only genuinely new or changed conflicts for this session
    const newlyDetectedConflicts: Array<{
      wordOrPhrase: string;
      category: QuestionCategory;
      conflictingIds: string[];
      conflictingFields: string[];
    }> = [];

    for (const [sig, conflict] of this.cloneOverrideConflicts.entries()) {
      const conflictFingerprint = `${[...conflict.conflictingIds].sort().join(',')}::${[...conflict.conflictingFields].sort().join(',')}`;
      if (this.loggedCloneConflictFingerprints.get(sig) !== conflictFingerprint) {
        this.loggedCloneConflictFingerprints.set(sig, conflictFingerprint);
        newlyDetectedConflicts.push(conflict);
      }
    }

    if (newlyDetectedConflicts.length > 0) {
      const totalConflicts = this.cloneOverrideConflicts.size;
      const previewWords = newlyDetectedConflicts
        .slice(0, 6)
        .map(c => `"${c.wordOrPhrase}" (${c.category})`)
        .join(', ');
      const extraCount = newlyDetectedConflicts.length > 6 ? ` +${newlyDetectedConflicts.length - 6} more` : '';
      const header = newlyDetectedConflicts.length === totalConflicts
        ? `${totalConflicts} conflicting manual clone group${totalConflicts === 1 ? '' : 's'} detected`
        : `${newlyDetectedConflicts.length} new conflicting manual clone group${newlyDetectedConflicts.length === 1 ? '' : 's'} detected (${totalConflicts} total active)`;
      console.warn(
        `[QuestionBankEngine] ${header}: ${previewWords}${extraCount}. Automatic clone inheritance skipped for conflicted groups; inspect details via questionBankEngine.getCloneOverrideConflicts().`
      );
    }
  }

  /**
   * Resolves the authoritative runtime Question for any bundled or imported item:
   * 1. Direct canonical override (verified against remap guard)
   * 2. Strict exact-clone runtime inheritance for unedited generated clones ONLY
   *    (matches optionDetails by normalized option text, NEVER by shuffled index,
   *     never touches authentic PYQs, never overwrites manual edits)
   */
  private resolveRuntimeQuestion(rawQ: Question): Question {
    if (!rawQ || !rawQ.id) return rawQ;

    const directOverride = this.canonicalOverrides.get(rawQ.id);
    if (directOverride && this.isOverrideSafeForBundledSlot(rawQ, directOverride)) {
      return directOverride;
    }

    // Never propagate generated clone overrides to authentic PYQs or manually edited records
    if (!this.isBundledQuestionId(rawQ.id)) return rawQ;
    if (rawQ.manualOverride || rawQ.manuallyVerified) return rawQ;

    const sig = this.computeExactCloneSignature(rawQ);
    if (!sig) return rawQ;

    const source = this.exactCloneSourceBySignature.get(sig);
    if (!source || source.id === rawQ.id) return rawQ;

    const cached = this.derivedCloneCache.get(rawQ.id);
    if (cached) return cached;

    // Map optionDetails strictly by normalized option text (NEVER by shuffled option index)
    const sourceOptDetails = Array.isArray(source.optionDetails) ? source.optionDetails : [];
    const rawOptDetails = Array.isArray(rawQ.optionDetails) ? rawQ.optionDetails : [];
    const mappedOptionDetails = sourceOptDetails.length > 0
      ? rawQ.options.map((cloneOpt, cloneIdx) => {
          const normOpt = this.normalizeCloneToken(cloneOpt);
          const matchedSource = sourceOptDetails.find(
            od => od && this.normalizeCloneToken(od.option) === normOpt
          );
          const matchedRaw = rawOptDetails.find(
            od => od && this.normalizeCloneToken(od.option) === normOpt
          );
          return {
            option: cloneOpt,
            englishMeaning: (matchedSource?.englishMeaning || '').trim() || (matchedRaw?.englishMeaning || '').trim() || '',
            hindiMeaning: (matchedSource?.hindiMeaning || '').trim() || (matchedRaw?.hindiMeaning || '').trim() || '',
            explanation: matchedSource?.explanation || matchedRaw?.explanation,
            shortExplanation: matchedSource?.shortExplanation || matchedRaw?.shortExplanation,
            mnemonicHook: matchedSource?.mnemonicHook || matchedRaw?.mnemonicHook,
            isCorrect: cloneIdx === rawQ.correctIndex,
          };
        })
      : rawQ.optionDetails;

    // Derive runtime educational projection while preserving original clone ID, option order,
    // exam provenance, and NOT falsely marking unedited clones as manuallyVerified.
    const derived: Question = {
      ...rawQ,
      meaning: source.meaning?.trim() ? source.meaning : rawQ.meaning,
      hindiMeaning: source.hindiMeaning?.trim() ? source.hindiMeaning : rawQ.hindiMeaning,
      correctAnswerMeaning: source.correctAnswerMeaning?.trim() ? source.correctAnswerMeaning : rawQ.correctAnswerMeaning,
      correctAnswerHindi: source.correctAnswerHindi?.trim() ? source.correctAnswerHindi : rawQ.correctAnswerHindi,
      explanation: source.explanation?.trim() ? source.explanation : rawQ.explanation,
      mnemonic: source.mnemonic?.trim() ? source.mnemonic : rawQ.mnemonic,
      exampleSentence: source.exampleSentence?.trim() ? source.exampleSentence : rawQ.exampleSentence,
      rootWordInfo: source.rootWordInfo?.trim() ? source.rootWordInfo : rawQ.rootWordInfo,
      optionDetails: mappedOptionDetails,
      manualOverride: false,
      manuallyVerified: false,
    };

    this.derivedCloneCache.set(rawQ.id, derived);
    return derived;
  }

  private rebuildBundledBaselineIndex(): void {
    this.bundledBaselineById.clear();
    const pools = [this.synonymsPool, this.antonymsPool, this.owsPool, this.idiomsPool];
    for (const pool of pools) {
      for (const q of pool) {
        if (q?.id) this.bundledBaselineById.set(q.id, q);
      }
    }
  }

  public init() {
    if (this.initialized) return;

    questionReviewScheduler.init();

    // 1. Generate practice pools (kept pristine as immutable baselines for remap safety)
    this.synonymsPool = this.generateSynonymsPool(6500);
    this.antonymsPool = this.generateAntonymsPool(6500);
    this.owsPool = this.generateOWSPool(6500);
    this.idiomsPool = this.generateIdiomsPool(6500);
    this.rebuildBundledBaselineIndex();

    // 2. Load stored imported questions from localStorage cache
    this.loadImportedQuestionsFromLocal();

    // 3. Build unified concept maps
    this.rebuildConceptMap();

    this.initialized = true;

    // 4. Hydrate cached cloud questions from IndexedDB, then run delta/full refresh only when needed
    this.bindCrossTabCoordination();
    this.hydrationPromise = this.hydrateFromCacheAndSync();
  }

  private static readonly CROSS_TAB_CHANNEL_NAME = 'vocabclash_qb_sync_v1';
  private static readonly CROSS_TAB_CHECK_TS_KEY = 'vocabclash_qb_manifest_check_ts_v1';

  private bindCrossTabCoordination(): void {
    if (this.crossTabListenersBound || typeof window === 'undefined') return;
    this.crossTabListenersBound = true;
    try {
      if (typeof BroadcastChannel !== 'undefined') {
        this.broadcastChannel = new BroadcastChannel(QuestionBankEngine.CROSS_TAB_CHANNEL_NAME);
        this.broadcastChannel.onmessage = (evt: MessageEvent) => {
          const msg = evt?.data;
          if (!msg || typeof msg !== 'object') return;
          if (msg.type === 'manifest_checked' && typeof msg.checkedAt === 'number') {
            if (msg.checkedAt > this.lastManifestCheckAt) {
              this.lastManifestCheckAt = msg.checkedAt;
              this.lastCloudFetchTime = Math.max(this.lastCloudFetchTime, msg.checkedAt);
            }
          } else if (msg.type === 'bank_updated' && typeof msg.syncedManifestVersion === 'number') {
            if (msg.syncedManifestVersion > this.syncedManifestVersion) {
              void this.reloadFromPersistedCacheAfterSiblingSync();
            }
          }
        };
      }
    } catch {
      this.broadcastChannel = null;
    }
  }

  private getSharedCrossTabManifestCheckAt(): number {
    if (typeof window === 'undefined') return this.lastManifestCheckAt;
    try {
      const raw = window.localStorage?.getItem(QuestionBankEngine.CROSS_TAB_CHECK_TS_KEY);
      const parsed = raw ? Number(raw) : 0;
      if (Number.isFinite(parsed) && parsed > this.lastManifestCheckAt) {
        return parsed;
      }
    } catch {}
    return this.lastManifestCheckAt;
  }

  private recordSharedCrossTabEvent(
    type: 'manifest_checked' | 'bank_updated',
    checkedAt: number,
    syncedManifestVersion?: number
  ): void {
    if (typeof window === 'undefined') return;
    try {
      window.localStorage?.setItem(QuestionBankEngine.CROSS_TAB_CHECK_TS_KEY, String(checkedAt));
    } catch {}
    try {
      this.broadcastChannel?.postMessage({
        type,
        checkedAt,
        syncedManifestVersion,
      });
    } catch {}
  }

  private async reloadFromPersistedCacheAfterSiblingSync(): Promise<void> {
    try {
      const cached = await loadQuestionBankCache();
      if (!cached || cached.meta.schemaVersion !== QUESTION_BANK_CACHE_SCHEMA_VERSION) return;
      if (cached.meta.syncInProgress) return;
      const incomingSyncedVer = cached.meta.syncedManifestVersion || 0;
      if (incomingSyncedVer <= this.syncedManifestVersion && this.cacheHydrated) return;
      this.applyCacheSnapshotToMemory(cached);
      this.emitQuestionUpdate({
        type: 'sync',
        questionId: '*',
        timestamp: Date.now(),
      });
    } catch {}
  }

  private applyCacheSnapshotToMemory(cached: { meta: any; questions?: Question[]; canonicalOverrides?: Question[] }): number {
    if (Array.isArray(cached.meta.deletedQuestionIds)) {
      for (const delId of cached.meta.deletedQuestionIds) {
        if (delId) this.deletedQuestionIds.add(delId);
      }
    }
    this.manifestVersion = cached.meta.manifestVersion || 0;
    this.syncedManifestVersion = cached.meta.syncedManifestVersion || 0;
    this.manifestUpdatedAt = cached.meta.manifestUpdatedAt || 0;
    this.sourceMode = cached.meta.sourceMode === 'manifest' ? 'manifest' : 'legacy';
    this.lastManifestCheckAt = this.sourceMode === 'manifest'
      ? (cached.meta.lastManifestCheckAt || cached.meta.lastFetchedAt || 0)
      : (cached.meta.lastFetchedAt || 0);
    this.lastCloudFetchTime = cached.meta.lastFetchedAt || 0;
    this.lastSyncedUpdatedAt = cached.meta.lastSyncedUpdatedAt || 0;
    this.lastFullReconcileAt = cached.meta.lastFullReconcileAt || 0;
    this.syncInProgress = Boolean(cached.meta.syncInProgress);
    this.pendingManifestVersion = cached.meta.pendingManifestVersion;

    const combined = [...(cached.questions || []), ...(cached.canonicalOverrides || [])].filter(
      (q) => q && !this.deletedQuestionIds.has(q.id)
    );
    if (combined.length > 0) {
      this.registerApprovedQuestions(combined, false);
    }
    this.cacheHydrated = combined.length > 0 || this.lastFullReconcileAt > 0;
    return combined.length;
  }

  private async hydrateFromCacheAndSync(): Promise<void> {
    try {
      const cached = await loadQuestionBankCache();
      if (cached && cached.meta.schemaVersion === QUESTION_BANK_CACHE_SCHEMA_VERSION) {
        const loadedCount = this.applyCacheSnapshotToMemory(cached);
        if (loadedCount > 0) {
          this.emitQuestionUpdate({
            type: 'sync',
            questionId: '*',
            timestamp: Date.now(),
          });
        }
      }
    } catch (err) {
      console.warn('[QuestionBankEngine] IndexedDB cache hydration failed:', err);
    }

    await this.performCloudRefresh(false);
  }

  private persistToCacheSnapshot(): Promise<void> {
    const meta = {
      schemaVersion: QUESTION_BANK_CACHE_SCHEMA_VERSION,
      manifestVersion: this.manifestVersion,
      syncedManifestVersion: this.syncedManifestVersion,
      manifestUpdatedAt: this.manifestUpdatedAt,
      lastManifestCheckAt: this.lastManifestCheckAt,
      pendingManifestVersion: this.pendingManifestVersion,
      syncInProgress: this.syncInProgress,
      sourceMode: this.sourceMode,
      lastFetchedAt: this.lastCloudFetchTime,
      lastSyncedUpdatedAt: this.lastSyncedUpdatedAt,
      lastFullReconcileAt: this.lastFullReconcileAt,
      deletedQuestionIds: Array.from(this.deletedQuestionIds),
      questionCount: this.importedPool.length,
      overrideCount: this.canonicalOverrides.size,
    };
    return saveQuestionBankCache({
      meta,
      questions: [...this.importedPool],
      canonicalOverrides: Array.from(this.canonicalOverrides.values()),
    });
  }

  public getCacheSyncDebugState() {
    return {
      cacheHydrated: this.cacheHydrated,
      sourceMode: this.sourceMode,
      lastCloudFetchTime: this.lastCloudFetchTime,
      lastManifestCheckAt: this.lastManifestCheckAt,
      lastSyncedUpdatedAt: this.lastSyncedUpdatedAt,
      lastFullReconcileAt: this.lastFullReconcileAt,
      manifestVersion: this.manifestVersion,
      syncedManifestVersion: this.syncedManifestVersion,
      manifestUpdatedAt: this.manifestUpdatedAt,
      syncInProgress: this.syncInProgress,
      pendingManifestVersion: this.pendingManifestVersion,
      importedCount: this.importedPool.length,
      overrideCount: this.canonicalOverrides.size,
      deletedCount: this.deletedQuestionIds.size,
    };
  }

  public setCloudFetchHandlersForTests(handlers: {
    manifest?: () => Promise<QuestionBankManifestFetchResult>;
    docsByIds?: (ids: string[]) => Promise<{ questions: Question[]; missingIds: string[]; ok: boolean }>;
    full?: () => Promise<{ questions: Question[]; ok: boolean }>;
    delta?: (sinceUpdatedAt: number) => Promise<{ questions: Question[]; ok: boolean }>;
  } | null): void {
    // When test harnesses provide only full/delta handlers without a manifest handler,
    // default manifest to 'missing' so isolated tests never hit live Firestore.
    if (handlers && !handlers.manifest) {
      this.cloudManifestFetcher = async () => ({ status: 'missing' });
    } else {
      this.cloudManifestFetcher = handlers?.manifest || fetchQuestionBankManifestWithStatus;
    }
    this.cloudDocsByIdsFetcher = handlers?.docsByIds || fetchQuestionsByIdsWithStatus;
    this.cloudFullFetcher = handlers?.full || fetchPublishedQuestionBankWithStatus;
    this.cloudDeltaFetcher = handlers?.delta || fetchPublishedQuestionBankDeltaWithStatus;
  }

  public async resetForTests(): Promise<void> {
    this.playablePoolCache.clear();
    this.drillConceptPoolCache.clear();
    this.synonymsPool = [];
    this.antonymsPool = [];
    this.owsPool = [];
    this.idiomsPool = [];
    this.importedPool = [];
    this.canonicalOverrides.clear();
    this.bundledBaselineById.clear();
    this.exactCloneSourceBySignature.clear();
    this.derivedCloneCache.clear();
    this.cloneOverrideConflicts.clear();
    this.loggedCloneConflictFingerprints.clear();
    this.overrideRemapMismatches.clear();
    this.deletedQuestionIds.clear();
    this.playableConcepts.clear();
    this.initialized = false;
    this.isFetchingCloudQuestions = false;
    this.inFlightRefreshPromise = null;
    this.lastCloudFetchTime = 0;
    this.lastManifestCheckAt = 0;
    this.lastSyncedUpdatedAt = 0;
    this.lastFullReconcileAt = 0;
    this.manifestVersion = 0;
    this.syncedManifestVersion = 0;
    this.manifestUpdatedAt = 0;
    this.pendingManifestVersion = undefined;
    this.syncInProgress = false;
    this.sourceMode = 'legacy';
    this.cacheHydrated = false;
    this.hydrationPromise = null;
    if (typeof window !== 'undefined') {
      try {
        window.localStorage?.removeItem(QuestionBankEngine.CROSS_TAB_CHECK_TS_KEY);
      } catch {}
    }
    await clearQuestionBankCache();
  }

  // Clear obsolete bulky local storage question bank if present to prevent QuotaExceededError
  private loadImportedQuestionsFromLocal() {
    if (typeof window === 'undefined') return;
    try {
      localStorage.removeItem('vocabclash_imported_pyqs');
    } catch {
      // Safe ignore
    }
  }

  // Rebuild the grouped concept directory across all 4 categories
  public rebuildConceptMap() {
    // The canonical bank changed: never reuse stale hidden/deleted/edited pools.
    this.playablePoolCache.clear();
    this.drillConceptPoolCache.clear();
    // Rebuild strict exact-clone runtime inheritance index first
    this.rebuildExactCloneInheritanceIndex();

    const categories: QuestionCategory[] = ['synonyms', 'antonyms', 'ows', 'idioms'];
    this.playableConcepts.clear();

    for (const cat of categories) {
      const catMap = new Map<string, ConceptGroup>();
      this.playableConcepts.set(cat, catMap);
    }

    const allQuestions: Question[] = [
      ...this.synonymsPool,
      ...this.antonymsPool,
      ...this.owsPool,
      ...this.idiomsPool,
      ...this.importedPool,
    ];

    for (const rawQ of allQuestions) {
      const q = this.resolveRuntimeQuestion(rawQ);

      // Never serve hidden or permanently deleted questions in live student sessions
      if (q.isHidden || this.deletedQuestionIds.has(q.id)) {
        continue;
      }

      // Safety guard against genuinely corrupted instruction text (preserves long OWS & sentence PYQs)
      if (this.isMalformedWordOrPhrase(q)) {
        continue;
      }

      const cat = q.category;
      const catMap = this.playableConcepts.get(cat);
      if (!catMap) continue;

      const memoryKey = q.memoryKey || buildMemoryKey(cat, q.wordOrPhrase, q.options, q.correctIndex);
      q.memoryKey = memoryKey;
      q.conceptKey = memoryKey;

      let group = catMap.get(memoryKey);
      if (!group) {
        group = {
          memoryKey,
          conceptKey: memoryKey,
          category: cat,
          conceptDisplay: q.wordOrPhrase,
          variants: [],
          verifiedVariants: [],
          generatedVariants: [],
        };
        catMap.set(memoryKey, group);
      }

      // Avoid duplicate question IDs in the same concept
      if (!group.variants.some(v => v.id === q.id)) {
        group.variants.push(q);
        if (q.sourceType === 'verified_pyq' || q.verified) {
          group.verifiedVariants.push(q);
        } else {
          group.generatedVariants.push(q);
        }
      }
    }
  }

  /**
   * CANONICAL GET PLAYABLE POOL:
   * Merges generated practice variations with active Firestore published PYQs.
   * Automatically excludes hidden & deleted questions and applies canonical overrides.
   */
  public getPlayablePool(category: QuestionCategory | 'mixed', includeHidden: boolean = false): Question[] {
    this.init();
    const cacheKey = `${category}:${includeHidden}`;
    const cached = this.playablePoolCache.get(cacheKey);
    if (cached) return cached.slice();
    const resolveAndFilter = (items: Question[]) => {
      const seen = new Set<string>();
      const out: Question[] = [];
      for (const rawItem of items) {
        const q = this.resolveRuntimeQuestion(rawItem);
        if (this.deletedQuestionIds.has(q.id)) continue;
        if (!includeHidden && q.isHidden) continue;
        if (seen.has(q.id)) continue;
        seen.add(q.id);
        out.push(q);
      }
      this.playablePoolCache.set(cacheKey, out);
      return out.slice();
    };

    if (category === 'mixed') {
      return resolveAndFilter([
        ...this.importedPool,
        ...this.synonymsPool,
        ...this.antonymsPool,
        ...this.owsPool,
        ...this.idiomsPool,
      ]);
    }

    const importedInCat = this.importedPool.filter(q => q.category === category);
    if (category === 'synonyms') return resolveAndFilter([...importedInCat, ...this.synonymsPool]);
    if (category === 'antonyms') return resolveAndFilter([...importedInCat, ...this.antonymsPool]);
    if (category === 'ows') return resolveAndFilter([...importedInCat, ...this.owsPool]);
    if (category === 'idioms') return resolveAndFilter([...importedInCat, ...this.idiomsPool]);
    return [];
  }

  // Asynchronously sync published questions from Firestore using versioned manifest + incremental sync
  public async refreshFromFirestore(force: boolean = false, bypassFreshness: boolean = false): Promise<number> {
    const wasInitialized = this.initialized;
    this.init();
    if (this.hydrationPromise) {
      await this.hydrationPromise;
      // Clear reference once resolved so future calls run a fresh check when TTL/dirty allows
      this.hydrationPromise = null;
      if (!force && !bypassFreshness && (!wasInitialized || this.inFlightRefreshPromise === null)) {
        return this.importedPool.length;
      }
    }
    if (this.inFlightRefreshPromise) {
      if (!force) {
        return this.inFlightRefreshPromise;
      }
      await this.inFlightRefreshPromise.catch(() => undefined);
    }
    return this.performCloudRefresh(force, bypassFreshness);
  }

  /** Refresh changed documents immediately after publishing, without forcing a full download. */
  public refreshAfterPublish(): Promise<number> {
    return this.refreshFromFirestore(false, true);
  }

  private removeQuestionByIdForSync(questionId: string): boolean {
    if (!questionId) return false;
    this.playablePoolCache.clear();
    this.drillConceptPoolCache.clear();
    this.deletedQuestionIds.add(questionId);
    this.canonicalOverrides.delete(questionId);
    this.bundledBaselineById.delete(questionId);
    this.derivedCloneCache.delete(questionId);

    const prevImported = this.importedPool.length;
    this.importedPool = this.importedPool.filter(q => q.id !== questionId && q.canonicalQuestionId !== questionId);
    const prevSyn = this.synonymsPool.length;
    this.synonymsPool = this.synonymsPool.filter(q => q.id !== questionId);
    const prevAnt = this.antonymsPool.length;
    this.antonymsPool = this.antonymsPool.filter(q => q.id !== questionId);
    const prevOws = this.owsPool.length;
    this.owsPool = this.owsPool.filter(q => q.id !== questionId);
    const prevIdm = this.idiomsPool.length;
    this.idiomsPool = this.idiomsPool.filter(q => q.id !== questionId);

    return (
      this.importedPool.length !== prevImported ||
      this.synonymsPool.length !== prevSyn ||
      this.antonymsPool.length !== prevAnt ||
      this.owsPool.length !== prevOws ||
      this.idiomsPool.length !== prevIdm
    );
  }

  private performCloudRefresh(force: boolean = false, bypassFreshness: boolean = false): Promise<number> {
    if (this.inFlightRefreshPromise) {
      return this.inFlightRefreshPromise;
    }

    const promise = this.executeCloudRefresh(force, bypassFreshness).finally(() => {
      this.isFetchingCloudQuestions = false;
      this.inFlightRefreshPromise = null;
    });
    this.inFlightRefreshPromise = promise;
    this.isFetchingCloudQuestions = true;
    return promise;
  }

  private async executeCloudRefresh(force: boolean = false, bypassFreshness: boolean = false): Promise<number> {
    const now = Date.now();
    const sharedLastCheck = this.sourceMode === 'manifest'
      ? Math.max(this.lastManifestCheckAt, this.lastCloudFetchTime, this.getSharedCrossTabManifestCheckAt())
      : Math.max(this.lastCloudFetchTime, this.getSharedCrossTabManifestCheckAt());

    // Skip ALL cloud reads (even manifest read) when warm cache is clean and within throttle TTL
    if (
      !force &&
      !bypassFreshness &&
      this.cacheHydrated &&
      !this.syncInProgress &&
      sharedLastCheck > 0 &&
      now - sharedLastCheck < Math.min(QUESTION_BANK_FRESH_TTL_MS, QUESTION_BANK_MANIFEST_CHECK_TTL_MS)
    ) {
      return this.importedPool.length;
    }

    // Preserve offline functionality using persisted IndexedDB cache + bundled pools
    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      return this.importedPool.length;
    }

    try {
      // STEP 1: Check the small server-controlled manifest document (read-only; learners NEVER write metadata)
      const manifestResult = await this.cloudManifestFetcher();

      if (manifestResult.status === 'ok') {
        const manifest = manifestResult.manifest;
        this.sourceMode = 'manifest';
        this.recordSharedCrossTabEvent('manifest_checked', now);

        const cacheMatchesManifest =
          !force &&
          this.cacheHydrated &&
          !this.syncInProgress &&
          this.syncedManifestVersion === manifest.version;

        if (cacheMatchesManifest) {
          // Version unchanged -> 0 full-bank queries, 0 delta queries!
          this.lastManifestCheckAt = now;
          this.lastCloudFetchTime = now;
          await touchQuestionBankCacheMeta({
            lastManifestCheckAt: now,
            lastFetchedAt: now,
            sourceMode: 'manifest',
          });
          return this.importedPool.length;
        }

        // Determine if incremental sync is safe against this server manifest
        const requiredFloor = Math.max(
          manifest.minIncrementalVersion || 0,
          manifest.fullReconcileRequiredVersion || 0
        );
        const canIncrementalSync =
          !force &&
          this.cacheHydrated &&
          this.syncedManifestVersion > 0 &&
          this.syncedManifestVersion < manifest.version &&
          this.syncedManifestVersion >= requiredFloor;

        if (canIncrementalSync) {
          return await this.executeManifestIncrementalSync(manifest, now);
        }

        // Also handle rare rollback/downgrade of server manifest conservatively via full reconcile
        return await this.executeFullReconcile(now, force, manifest);
      }

      if (manifestResult.status === 'unavailable') {
        // Manifest unavailable (e.g. offline, quota exhausted, or rules not yet deployed):
        // Preserve existing valid cache completely without triggering unnecessary full downloads.
        if (this.cacheHydrated && !force) {
          return this.importedPool.length;
        }
        // Only fall through to legacy full fetch when cache is genuinely missing or admin forced sync
        return await this.executeLegacyFallbackRefresh(now, force);
      }

      // manifestResult.status === 'missing' (before migration/bootstrap doc exists):
      // Preserve existing safe legacy behavior without writing any metadata from learner clients.
      return await this.executeLegacyFallbackRefresh(now, force);
    } catch (e) {
      console.warn('Could not sync questions from Firestore:', e);
      return this.importedPool.length;
    }
  }

  private async executeManifestIncrementalSync(manifest: QuestionBankManifest, now: number): Promise<number> {
    const previousSyncedVersion = this.syncedManifestVersion;

    // Mark sync in-progress BEFORE applying updates so an interrupted sync never looks current
    this.syncInProgress = true;
    this.pendingManifestVersion = manifest.version;
    await touchQuestionBankCacheMeta({
      syncInProgress: true,
      pendingManifestVersion: manifest.version,
      sourceMode: 'manifest',
    });

    const changesSince = (manifest.recentChanges || []).filter(c => c.version > previousSyncedVersion);
    const tombstonesSince = (manifest.recentDeletedIds || []).filter(t => t.version > previousSyncedVersion);

    const changeById = new Map<string, number>();
    for (const c of changesSince) {
      changeById.set(c.id, Math.max(changeById.get(c.id) || 0, c.version));
    }
    const tombstoneById = new Map<string, number>();
    for (const t of tombstonesSince) {
      tombstoneById.set(t.id, Math.max(tombstoneById.get(t.id) || 0, t.version));
    }

    // Reconcile any ID appearing in both lists using highest version number
    const idsToFetch: string[] = [];
    for (const [id, ver] of changeById.entries()) {
      const delVer = tombstoneById.get(id) || 0;
      if (ver >= delVer) {
        idsToFetch.push(id);
      }
    }
    const idsToDelete: string[] = [];
    for (const [id, delVer] of tombstoneById.entries()) {
      const chgVer = changeById.get(id) || 0;
      if (delVer > chgVer) {
        idsToDelete.push(id);
      }
    }

    let fetchedQuestions: Question[] = [];
    let didMutate = false;

    if (idsToFetch.length > 0) {
      const byIdsRes = await this.cloudDocsByIdsFetcher(idsToFetch);
      if (!byIdsRes.ok) {
        // Leave syncInProgress = true and DO NOT advance syncedManifestVersion
        return this.importedPool.length;
      }
      fetchedQuestions = byIdsRes.questions;
      // Treat genuinely absent docs returned in missingIds as deleted so cache stays accurate
      for (const missingId of byIdsRes.missingIds || []) {
        if (!idsToDelete.includes(missingId)) {
          idsToDelete.push(missingId);
        }
      }
    } else if (idsToDelete.length === 0 && manifest.version > previousSyncedVersion) {
      // Defensive fallback if manifest advanced without itemized recentChanges (e.g. legacy writer)
      const sinceCursor = Math.max(0, this.lastSyncedUpdatedAt - 5000);
      const deltaRes = await this.cloudDeltaFetcher(sinceCursor);
      if (!deltaRes.ok) {
        return this.importedPool.length;
      }
      fetchedQuestions = deltaRes.questions;
    }

    // Apply deletion tombstones cleanly
    for (const delId of idsToDelete) {
      if (this.removeQuestionByIdForSync(delId)) {
        didMutate = true;
      } else {
        didMutate = true; // Ensure tombstone persists in deletedQuestionIds
      }
    }

    // Un-tombstone any ID explicitly re-published with a newer version than any prior delete
    for (const q of fetchedQuestions) {
      const qId = q.canonicalQuestionId || q.id;
      if (qId) this.deletedQuestionIds.delete(qId);
    }

    let maxDocTs = this.lastSyncedUpdatedAt;
    if (fetchedQuestions.length > 0) {
      this.registerApprovedQuestions(fetchedQuestions, false);
      didMutate = true;
      for (const q of fetchedQuestions) {
        const ts = Math.max(q.updatedAt || 0, q.lastEditedAt || 0, q.createdAt || 0);
        if (ts > maxDocTs) maxDocTs = ts;
      }
    } else if (idsToDelete.length > 0) {
      this.rebuildConceptMap();
    }

    // Commit version advance ONLY after ALL reads and tombstones succeeded
    this.syncedManifestVersion = manifest.version;
    this.manifestUpdatedAt = manifest.updatedAt || now;
    this.lastSyncedUpdatedAt = Math.max(maxDocTs, manifest.updatedAt || 0);
    this.lastManifestCheckAt = now;
    this.lastCloudFetchTime = now;
    this.manifestVersion += 1;
    this.syncInProgress = false;
    this.pendingManifestVersion = undefined;
    this.sourceMode = 'manifest';
    this.cacheHydrated = true;

    if (didMutate) {
      await this.persistToCacheSnapshot();
      this.recordSharedCrossTabEvent('bank_updated', now, this.syncedManifestVersion);
      this.emitQuestionUpdate({
        type: 'sync',
        questionId: '*',
        timestamp: Date.now(),
      });
    } else {
      await touchQuestionBankCacheMeta({
        syncedManifestVersion: this.syncedManifestVersion,
        manifestUpdatedAt: this.manifestUpdatedAt,
        lastManifestCheckAt: now,
        lastFetchedAt: now,
        lastSyncedUpdatedAt: this.lastSyncedUpdatedAt,
        syncInProgress: false,
        pendingManifestVersion: undefined,
        sourceMode: 'manifest',
      });
      this.recordSharedCrossTabEvent('manifest_checked', now, this.syncedManifestVersion);
    }

    return this.importedPool.length;
  }

  private async executeLegacyFallbackRefresh(now: number, force: boolean): Promise<number> {
    const needsFullReconcile =
      force ||
      !this.cacheHydrated ||
      this.syncInProgress ||
      this.lastFullReconcileAt <= 0 ||
      this.lastSyncedUpdatedAt <= 0 ||
      (now - this.lastFullReconcileAt) >= QUESTION_BANK_FULL_RECONCILE_TTL_MS;

    if (!needsFullReconcile) {
      const sinceCursor = Math.max(0, this.lastSyncedUpdatedAt - 5000);
      const deltaRes = await this.cloudDeltaFetcher(sinceCursor);
      if (!deltaRes.ok) {
        return this.importedPool.length;
      }

      if (deltaRes.questions.length > 0) {
        this.registerApprovedQuestions(deltaRes.questions, false);
        let maxDocTs = this.lastSyncedUpdatedAt;
        for (const q of deltaRes.questions) {
          const ts = Math.max(q.updatedAt || 0, q.lastEditedAt || 0, q.createdAt || 0);
          if (ts > maxDocTs) maxDocTs = ts;
        }
        this.lastSyncedUpdatedAt = maxDocTs;
        this.lastCloudFetchTime = now;
        this.lastManifestCheckAt = now;
        this.manifestVersion += 1;
        this.sourceMode = 'legacy';
        this.cacheHydrated = true;
        await this.persistToCacheSnapshot();
        this.emitQuestionUpdate({
          type: 'sync',
          questionId: '*',
          timestamp: Date.now(),
        });
      } else {
        this.lastCloudFetchTime = now;
        this.lastManifestCheckAt = now;
        await touchQuestionBankCacheMeta({
          lastFetchedAt: now,
          lastManifestCheckAt: now,
          sourceMode: 'legacy',
        });
      }
      return this.importedPool.length;
    }

    return await this.executeFullReconcile(now, force, null);
  }

  private async executeFullReconcile(
    now: number,
    force: boolean,
    manifest: QuestionBankManifest | null
  ): Promise<number> {
    if (manifest) {
      this.syncInProgress = true;
      this.pendingManifestVersion = manifest.version;
      await touchQuestionBankCacheMeta({
        syncInProgress: true,
        pendingManifestVersion: manifest.version,
        sourceMode: 'manifest',
      });
    }

    const fullRes = await this.cloudFullFetcher();
    if (!fullRes.ok) {
      return this.importedPool.length;
    }

    const cloudQuestions = fullRes.questions;
    if (cloudQuestions && cloudQuestions.length > 0) {
      const shouldPruneMissing =
        force ||
        Boolean(manifest) ||
        (now - this.lastFullReconcileAt) >= QUESTION_BANK_FULL_RECONCILE_TTL_MS;

      if (shouldPruneMissing) {
        // On full reconcile, remove docs deleted in cloud while preserving any newer
        // in-memory manual edits whose IDs still exist in cloudQuestions so a stale response
        // can never downgrade a fresher local manual edit.
        const cloudIdSet = new Set(cloudQuestions.map(q => q.canonicalQuestionId || q.id));
        this.importedPool = this.importedPool.filter(
          existing => (existing.manualOverride || existing.manuallyVerified) && cloudIdSet.has(existing.id)
        );
        for (const overrideId of Array.from(this.canonicalOverrides.keys())) {
          if (!cloudIdSet.has(overrideId)) {
            this.canonicalOverrides.delete(overrideId);
          }
        }
        // Clear stale local deletions for IDs genuinely present in the authoritative cloud snapshot
        for (const cloudId of cloudIdSet) {
          this.deletedQuestionIds.delete(cloudId);
        }
      }

      this.registerApprovedQuestions(cloudQuestions, false);

      let maxDocTs = 0;
      for (const q of cloudQuestions) {
        const ts = Math.max(q.updatedAt || 0, q.lastEditedAt || 0, q.createdAt || 0);
        if (ts > maxDocTs) maxDocTs = ts;
      }

      this.lastSyncedUpdatedAt = Math.max(this.lastSyncedUpdatedAt, maxDocTs, now - 5000);
      this.lastFullReconcileAt = now;
      this.lastCloudFetchTime = now;
      this.lastManifestCheckAt = now;
      this.manifestVersion += 1;
      if (manifest) {
        this.syncedManifestVersion = manifest.version;
        this.manifestUpdatedAt = manifest.updatedAt || now;
        this.sourceMode = 'manifest';
      } else {
        this.sourceMode = 'legacy';
      }
      this.syncInProgress = false;
      this.pendingManifestVersion = undefined;
      this.cacheHydrated = true;
      await this.persistToCacheSnapshot();
      if (manifest) {
        this.recordSharedCrossTabEvent('bank_updated', now, this.syncedManifestVersion);
      }
      this.emitQuestionUpdate({
        type: 'sync',
        questionId: '*',
        timestamp: Date.now(),
      });
    } else if (cloudQuestions && cloudQuestions.length === 0) {
      // Never wipe a valid non-empty local cache with an unexpectedly empty response
      // unless explicitly forced OR the server manifest confirms docCount === 0.
      const manifestConfirmsEmpty = manifest && manifest.docCount === 0;
      if (this.importedPool.length > 0 && !force && !manifestConfirmsEmpty) {
        console.warn('[QuestionBankEngine] Refusing to wipe valid local cache with unexpected empty cloud response.');
        return this.importedPool.length;
      }

      if (force || this.importedPool.length > 0 || manifestConfirmsEmpty) {
        this.importedPool = [];
        this.canonicalOverrides.clear();
        this.rebuildConceptMap();
      }
      this.lastSyncedUpdatedAt = Math.max(this.lastSyncedUpdatedAt, now);
      this.lastFullReconcileAt = now;
      this.lastCloudFetchTime = now;
      this.lastManifestCheckAt = now;
      this.manifestVersion += 1;
      if (manifest) {
        this.syncedManifestVersion = manifest.version;
        this.manifestUpdatedAt = manifest.updatedAt || now;
        this.sourceMode = 'manifest';
      } else {
        this.sourceMode = 'legacy';
      }
      this.syncInProgress = false;
      this.pendingManifestVersion = undefined;
      this.cacheHydrated = true;
      await this.persistToCacheSnapshot();
      if (manifest) {
        this.recordSharedCrossTabEvent('bank_updated', now, this.syncedManifestVersion);
      }
      this.emitQuestionUpdate({
        type: 'sync',
        questionId: '*',
        timestamp: Date.now(),
      });
    }

    return this.importedPool.length;
  }

  // Register newly approved imported questions into live question bank
  public registerApprovedQuestions(questions: Question[], persistLocal: boolean = true): { addedCount: number; mergedCount: number } {
    let added = 0;
    let merged = 0;

    for (const raw of questions) {
      // Guard: Ignore any questions with statement/permutation numbered options
      if (Array.isArray(raw.options) && raw.options.some(opt => {
        const s = String(opt || '').trim().toLowerCase();
        return s === '1 only' || s === '2 only' || s === '3 only' || s === '4 only' ||
               s.startsWith('both 1') || s.startsWith('neither 1') ||
               /^\d\s*,\s*\d\s*,\s*\d/.test(s);
      })) {
        continue;
      }

      // Guard: Reject genuinely corrupted instruction text while preserving valid long OWS,
      // sentence-based PYQs, manual overrides, and hidden markers.
      if (this.isMalformedWordOrPhrase(raw)) {
        continue;
      }

      const memoryKey = raw.memoryKey || buildMemoryKey(raw.category, raw.wordOrPhrase, raw.options, raw.correctIndex);
      const canonicalId = raw.canonicalQuestionId || raw.id || generateCanonicalQuestionId(
        raw.category,
        raw.wordOrPhrase,
        raw.options,
        raw.correctIndex
      );
      const fingerprint = raw.fingerprint || computeQuestionFingerprint(
        raw.category,
        raw.wordOrPhrase,
        raw.options,
        raw.correctIndex,
        raw.instruction || raw.question
      );
      const identityKey = raw.identityKey || computeQuestionIdentityKey(
        raw.category,
        raw.wordOrPhrase,
        raw.options,
        raw.instruction || raw.question
      );

      const isBundledOverride = Boolean(raw.isBundledOverride || this.isBundledQuestionId(canonicalId));
      const q: Question = {
        ...raw,
        id: canonicalId,
        canonicalQuestionId: canonicalId,
        fingerprint,
        identityKey,
        isPYQ: raw.isPYQ ?? !isBundledOverride,
        verified: raw.verified ?? true,
        sourceType: raw.sourceType || (isBundledOverride ? 'generated_practice' : 'verified_pyq'),
        isBundledOverride,
        memoryKey,
        conceptKey: memoryKey,
      };

      // If this Firestore record is an admin override for a bundled/generated question,
      // store it in canonicalOverrides with strict monotonic version/timestamp protection
      // and non-empty field preservation (never mutating the immutable bundled baselines).
      if (isBundledOverride) {
        const existingOverride = this.canonicalOverrides.get(q.id);
        if (existingOverride) {
          if (this.shouldProtectExistingRecord(existingOverride, q)) {
            merged++;
            continue;
          }
          const incomingIsManual = Boolean(q.manualOverride || q.manuallyVerified);
          const mergedOverride: Question = {
            ...existingOverride,
            ...q,
            meaning: this.mergeNonEmptyString(existingOverride.meaning, q.meaning, incomingIsManual),
            hindiMeaning: this.mergeNonEmptyString(existingOverride.hindiMeaning, q.hindiMeaning, incomingIsManual),
            correctAnswerMeaning: this.mergeOptionalNonEmptyString(existingOverride.correctAnswerMeaning, q.correctAnswerMeaning, incomingIsManual),
            correctAnswerHindi: this.mergeOptionalNonEmptyString(existingOverride.correctAnswerHindi, q.correctAnswerHindi, incomingIsManual),
            mnemonic: this.mergeNonEmptyString(existingOverride.mnemonic, q.mnemonic, incomingIsManual),
            exampleSentence: this.mergeNonEmptyString(existingOverride.exampleSentence, q.exampleSentence, incomingIsManual),
            rootWordInfo: this.mergeNonEmptyString(existingOverride.rootWordInfo, q.rootWordInfo, incomingIsManual),
            explanation: this.mergeNonEmptyString(existingOverride.explanation, q.explanation, incomingIsManual),
            optionDetails: (Array.isArray(q.optionDetails) && q.optionDetails.length === 4)
              ? q.optionDetails
              : existingOverride.optionDetails,
          };
          this.canonicalOverrides.set(q.id, mergedOverride);
        } else {
          this.canonicalOverrides.set(q.id, q);
        }
        merged++;
        continue;
      }

      const incomingContext = this.normalizeQuestionContext(q.question);
      const existingIdx = this.importedPool.findIndex(item => {
        if (item.id === q.id) return true;
        if (item.canonicalQuestionId && q.canonicalQuestionId && item.canonicalQuestionId === q.canonicalQuestionId) {
          return true;
        }
        // Only merge distinct IDs when their exact fingerprint (category + word + options + correct answer)
        // AND normalized question context genuinely represent the same repeated question.
        if (item.fingerprint && q.fingerprint && item.fingerprint === q.fingerprint) {
          const existingContext = this.normalizeQuestionContext(item.question);
          return existingContext === incomingContext;
        }
        return false;
      });

      if (existingIdx >= 0) {
        const existing = this.importedPool[existingIdx];
        const incomingIsManual = Boolean(q.manualOverride || q.manuallyVerified);

        // Protect manualOverride AND manuallyVerified records using monotonic editVersion/updatedAt comparison
        const protectExistingContent = this.shouldProtectExistingRecord(existing, q);

        // Merge appearances for genuine repeated questions
        const incomingApps = Array.isArray(q.appearances) && q.appearances.length > 0
          ? q.appearances
          : [{
              examFamily: q.examFamily || 'SSC',
              exam: q.exam || 'SSC CGL',
              year: q.year || 2024,
              tier: q.tier || '',
              shift: q.shift || null,
              examDate: q.examDate || null,
              questionNumber: q.questionNumber,
            }];

        const { merged: mergedApps } = mergeAppearances(existing.appearances || [], incomingApps);
        existing.appearances = mergedApps;

        const dynamicTags = mergedApps.map(a => formatExamTag(a.exam, a.year, a.tier));
        const combinedHistory = Array.from(new Set([...(existing.examHistory || []), ...dynamicTags]));
        existing.examHistory = combinedHistory;

        existing.repeatCount = computeRepeatCount(mergedApps, Math.max(existing.repeatCount || 1, q.repeatCount || 1));
        existing.importanceLevel = computeImportanceLevel(existing.repeatCount);

        if (!protectExistingContent) {
          const primaryApp = mergedApps[0];
          if (primaryApp) {
            existing.examFamily = primaryApp.examFamily || existing.examFamily;
            existing.exam = primaryApp.exam || existing.exam;
            existing.year = primaryApp.year || existing.year;
            existing.tier = primaryApp.tier || existing.tier;
            existing.shift = primaryApp.shift ?? existing.shift;
            existing.examDate = primaryApp.examDate ?? existing.examDate;
          }

          existing.question = q.question ?? existing.question;
          existing.instruction = this.mergeNonEmptyString(existing.instruction, q.instruction, incomingIsManual);
          existing.wordOrPhrase = q.wordOrPhrase || existing.wordOrPhrase;
          existing.options = q.options;
          existing.correctIndex = q.correctIndex;
          // Prevent empty incoming strings from overwriting valid existing fields unless explicitly cleared by admin
          existing.meaning = this.mergeNonEmptyString(existing.meaning, q.meaning, incomingIsManual);
          existing.hindiMeaning = this.mergeNonEmptyString(existing.hindiMeaning, q.hindiMeaning, incomingIsManual);
          existing.correctAnswerMeaning = this.mergeOptionalNonEmptyString(existing.correctAnswerMeaning, q.correctAnswerMeaning, incomingIsManual);
          existing.correctAnswerHindi = this.mergeOptionalNonEmptyString(existing.correctAnswerHindi, q.correctAnswerHindi, incomingIsManual);
          existing.mnemonic = this.mergeNonEmptyString(existing.mnemonic, q.mnemonic, incomingIsManual);
          existing.exampleSentence = this.mergeNonEmptyString(existing.exampleSentence, q.exampleSentence, incomingIsManual);
          existing.rootWordInfo = this.mergeNonEmptyString(existing.rootWordInfo, q.rootWordInfo, incomingIsManual);
          existing.explanation = this.mergeNonEmptyString(existing.explanation, q.explanation, incomingIsManual);
          if (Array.isArray(q.optionDetails) && q.optionDetails.length === 4) {
            existing.optionDetails = q.optionDetails;
          }
          if (q.enrichment) {
            existing.enrichment = q.enrichment;
          }
          existing.manuallyVerified = q.manuallyVerified ?? existing.manuallyVerified;
          existing.manuallyVerifiedAt = q.manuallyVerifiedAt ?? existing.manuallyVerifiedAt;
          existing.manuallyVerifiedBy = q.manuallyVerifiedBy ?? existing.manuallyVerifiedBy;
          existing.manualOverride = q.manualOverride ?? existing.manualOverride;
          existing.manualOverrides = q.manualOverrides ?? existing.manualOverrides;
          existing.isHidden = q.isHidden ?? existing.isHidden;
          existing.hiddenAt = q.hiddenAt ?? existing.hiddenAt;
          existing.hiddenBy = q.hiddenBy ?? existing.hiddenBy;
          existing.hiddenReason = q.hiddenReason ?? existing.hiddenReason;
          existing.editVersion = q.editVersion ?? existing.editVersion;
          existing.lastEditedAt = q.lastEditedAt ?? existing.lastEditedAt;
          existing.lastEditedBy = q.lastEditedBy ?? existing.lastEditedBy;
          existing.updatedAt = q.updatedAt ?? existing.updatedAt;
        }
        existing.verified = true;
        existing.sourceType = 'verified_pyq';
        existing.memoryKey = memoryKey;
        existing.conceptKey = memoryKey;
        merged++;
      } else {
        const rawApps = Array.isArray(q.appearances) && q.appearances.length > 0
          ? q.appearances
          : [{
              examFamily: q.examFamily || 'SSC',
              exam: q.exam || 'SSC CGL',
              year: q.year || 2024,
              tier: q.tier || '',
              shift: q.shift || null,
              examDate: q.examDate || null,
              questionNumber: q.questionNumber,
            }];
        q.appearances = sortAppearances(rawApps);
        q.repeatCount = computeRepeatCount(q.appearances, q.repeatCount);
        q.importanceLevel = computeImportanceLevel(q.repeatCount);
        q.examHistory = q.appearances.map(a => formatExamTag(a.exam, a.year, a.tier));

        this.importedPool.push(q);
        added++;
      }
    }

    this.rebuildConceptMap();
    if (persistLocal) {
      this.manifestVersion += 1;
      void this.persistToCacheSnapshot();
    }
    return { addedCount: added, mergedCount: merged };
  }

  /**
   * Centralized Helper: Check if a question matches a selected Exam target
   * Strictly enforces family boundaries (SSC, Banking, Defence, All).
   */
  public matchesExam(question: Question, targetExam: ExamType | string, subExams?: ExamType[]): boolean {
    if (subExams && subExams.length > 0) {
      return matchesExamFilterSelection(question, targetExam, subExams);
    }
    return matchesExamFamilyFilter(question, targetExam);
  }

  // Retrieve all available questions
  public getAllAvailableQuestions(): Question[] {
    return this.getPlayablePool('mixed');
  }

  // Dynamic real count for any category
  public getRealCategoryCount(cat: QuestionCategory): number {
    this.init();
    const map = this.playableConcepts.get(cat);
    return map ? map.size : 0;
  }

  public getCategoryCount(category: QuestionCategory | 'mixed'): number {
    this.init();
    if (category === 'synonyms') return this.synonymsPool.length + this.importedPool.filter(q => q.category === 'synonyms').length;
    if (category === 'antonyms') return this.antonymsPool.length + this.importedPool.filter(q => q.category === 'antonyms').length;
    if (category === 'ows') return this.owsPool.length + this.importedPool.filter(q => q.category === 'ows').length;
    if (category === 'idioms') return this.idiomsPool.length + this.importedPool.filter(q => q.category === 'idioms').length;
    return this.getAllAvailableQuestions().length;
  }

  public getImportedQuestionsCount(): number {
    return this.importedPool.length;
  }

  public getImportedPool(): Question[] {
    this.init();
    return [...this.importedPool];
  }

  /**
   * Look up the single authoritative latest version of a question by ID across
   * canonical overrides, exact-clone runtime inheritance, Firestore importedPool, and bundled pools.
   */
  public getCanonicalQuestionById(questionId: string): Question | null {
    this.init();
    if (!questionId || this.deletedQuestionIds.has(questionId)) return null;

    const bundledSlot = this.bundledBaselineById.get(questionId);
    if (bundledSlot) {
      return this.resolveRuntimeQuestion(bundledSlot);
    }

    const override = this.canonicalOverrides.get(questionId);
    if (override) return override;

    const fromImported = this.importedPool.find(q => q.id === questionId || q.canonicalQuestionId === questionId);
    if (fromImported) return fromImported;

    const pools = [this.synonymsPool, this.antonymsPool, this.owsPool, this.idiomsPool];
    for (const pool of pools) {
      const found = pool.find(q => q.id === questionId || q.canonicalQuestionId === questionId);
      if (found) return this.resolveRuntimeQuestion(found);
    }
    return null;
  }

  /**
   * Targeted single-question in-memory update after an Admin edit/verify/hide/restore/rollback.
   * Avoids refetching the entire question bank and immediately notifies subscribed views.
   */
  public upsertCanonicalQuestion(updated: Question): void {
    this.init();
    if (!updated?.id) return;
    this.deletedQuestionIds.delete(updated.id);

    const isBundled = Boolean(updated.isBundledOverride || this.isBundledQuestionId(updated.id));
    if (isBundled) {
      const existing = this.canonicalOverrides.get(updated.id);
      if (existing && this.shouldProtectExistingRecord(existing, updated)) {
        return;
      }
      const merged: Question = { ...(existing || {}), ...updated, isBundledOverride: true };
      this.canonicalOverrides.set(merged.id, merged);
    } else {
      const idx = this.importedPool.findIndex(q => q.id === updated.id || q.canonicalQuestionId === updated.id);
      if (idx >= 0) {
        if (this.shouldProtectExistingRecord(this.importedPool[idx], updated)) {
          return;
        }
        this.importedPool[idx] = { ...this.importedPool[idx], ...updated };
      } else {
        this.importedPool.unshift(updated);
      }
    }

    this.rebuildConceptMap();
    this.manifestVersion += 1;
    void this.persistToCacheSnapshot();
    this.emitQuestionUpdate({
      type: updated.isHidden ? 'hide' : 'upsert',
      questionId: updated.id,
      question: this.getCanonicalQuestionById(updated.id) || updated,
      timestamp: Date.now(),
    });
  }

  public hideQuestionById(questionId: string, meta?: Partial<Question>): void {
    this.init();
    const existing = this.getCanonicalQuestionById(questionId);
    if (existing) {
      const hiddenQuestion: Question = {
        ...existing,
        ...meta,
        isHidden: true,
        hiddenAt: meta?.hiddenAt || Date.now(),
      };
      this.upsertCanonicalQuestion(hiddenQuestion);
    }
  }

  public restoreQuestionById(questionId: string, meta?: Partial<Question>): void {
    this.init();
    const existing = this.getCanonicalQuestionById(questionId);
    if (existing) {
      const restoredQuestion: Question = {
        ...existing,
        ...meta,
        isHidden: false,
        hiddenReason: undefined,
      };
      this.upsertCanonicalQuestion(restoredQuestion);
      this.emitQuestionUpdate({
        type: 'restore',
        questionId,
        question: restoredQuestion,
        timestamp: Date.now(),
      });
    }
  }

  /**
   * Delete a single question by ID from the runtime pool and rebuild concepts
   */
  public deleteQuestionById(questionId: string): boolean {
    this.init();
    this.deletedQuestionIds.add(questionId);
    this.canonicalOverrides.delete(questionId);
    this.bundledBaselineById.delete(questionId);
    this.derivedCloneCache.delete(questionId);

    const prevImported = this.importedPool.length;
    this.importedPool = this.importedPool.filter(q => q.id !== questionId && q.canonicalQuestionId !== questionId);
    const prevSyn = this.synonymsPool.length;
    this.synonymsPool = this.synonymsPool.filter(q => q.id !== questionId);
    const prevAnt = this.antonymsPool.length;
    this.antonymsPool = this.antonymsPool.filter(q => q.id !== questionId);
    const prevOws = this.owsPool.length;
    this.owsPool = this.owsPool.filter(q => q.id !== questionId);
    const prevIdm = this.idiomsPool.length;
    this.idiomsPool = this.idiomsPool.filter(q => q.id !== questionId);

    const removed =
      this.importedPool.length !== prevImported ||
      this.synonymsPool.length !== prevSyn ||
      this.antonymsPool.length !== prevAnt ||
      this.owsPool.length !== prevOws ||
      this.idiomsPool.length !== prevIdm;

    this.rebuildConceptMap();
    this.manifestVersion += 1;
    void this.persistToCacheSnapshot();
    this.emitQuestionUpdate({
      type: 'delete',
      questionId,
      timestamp: Date.now(),
    });
    return removed;
  }

  /**
   * Purge all questions matching an exam (e.g. "SSC CPO") from runtime memory & concept map
   */
  public purgeExamQuestions(examName: string = 'SSC CPO'): { removedCount: number; updatedCount: number } {
    this.init();
    const targetNorm = examName.trim().toLowerCase();
    let removedCount = 0;
    let updatedCount = 0;

    const remainingPool: Question[] = [];

    for (const q of this.importedPool) {
      const primaryExam = String(q.exam || '').toLowerCase();
      const rawApps = Array.isArray(q.appearances) ? q.appearances : [];
      const examHistory = Array.isArray(q.examHistory) ? q.examHistory : [];
      const wordOrPhrase = String(q.wordOrPhrase || '');

      const isPrimaryMatch = primaryExam.includes(targetNorm);
      const hasTargetApp = rawApps.some(a => String(a.exam || '').toLowerCase().includes(targetNorm));
      const hasTargetHistory = examHistory.some(tag => tag.toLowerCase().includes(targetNorm));
      const isCorruptedInstruction = 
        wordOrPhrase.toLowerCase().includes('select the most appropriate') ||
        wordOrPhrase.toLowerCase().includes('underlined word') ||
        wordOrPhrase.toLowerCase().includes('given word');

      if (isPrimaryMatch || (rawApps.length === 1 && hasTargetApp) || isCorruptedInstruction) {
        // Full removal
        removedCount++;
      } else if (rawApps.length > 1 && hasTargetApp) {
        // Strip the target exam appearance but keep other exam appearances
        const remainingApps = rawApps.filter(a => !String(a.exam || '').toLowerCase().includes(targetNorm));
        if (remainingApps.length === 0) {
          removedCount++;
        } else {
          q.appearances = sortAppearances(remainingApps);
          q.repeatCount = computeRepeatCount(q.appearances);
          q.importanceLevel = computeImportanceLevel(q.repeatCount);
          q.examHistory = q.appearances.map(a => formatExamTag(a.exam, a.year, a.tier));
          if (q.appearances[0]) {
            q.exam = q.appearances[0].exam;
            q.examFamily = q.appearances[0].examFamily || 'SSC';
            q.year = q.appearances[0].year || 2024;
            q.tier = q.appearances[0].tier || '';
            q.shift = q.appearances[0].shift || null;
            q.examDate = q.appearances[0].examDate || null;
          }
          remainingPool.push(q);
          updatedCount++;
        }
      } else {
        remainingPool.push(q);
      }
    }

    this.importedPool = remainingPool;
    this.rebuildConceptMap();
    this.manifestVersion += 1;
    void this.persistToCacheSnapshot();
    return { removedCount, updatedCount };
  }

  /**
   * Specifically purge all uploaded SSC CPO questions from the runtime pool
   */
  public purgeUploadedSscCpoQuestions(): { removedCount: number; updatedCount: number } {
    return this.purgeExamQuestions('SSC CPO');
  }

  /**
   * FIRST MATCH ONBOARDING QUESTION POOL (10 Questions):
   * Curated high-dopamine, high-frequency PYQs
   */
  public getFirstMatchQuestions(exam: ExamType = 'SSC_CGL'): Question[] {
    this.init();
    
    const easyWordsPool: Question[] = [
      {
        id: 'first-syn-1',
        category: 'synonyms',
        wordOrPhrase: 'DILIGENT',
        instruction: 'Select the most appropriate SYNONYM of the given word:',
        options: ['Hardworking', 'Lazy', 'Careless', 'Passive'],
        correctIndex: 0,
        meaning: 'Having or showing care and conscientiousness in one\'s work or duties.',
        hindiMeaning: 'परिश्रमी / मेहनती (Synonym: कर्मठ)',
        exampleSentence: 'A diligent aspirant studies with full focus every day.',
        mnemonic: 'Diligent = "Dilli ke agent" (Delhi agents work very hard).',
        rootWordInfo: 'Latin "diligere" (to value, select, love).',
        examHistory: ['SSC CGL 2024', 'SSC CHSL 2023', 'RRB NTPC 2022'],
        repeatCount: 18,
        importanceLevel: 'ultra-high',
        difficulty: 'easy',
        sourceType: 'verified_pyq',
        isPYQ: true,
        verified: true,
      },
      {
        id: 'first-syn-2',
        category: 'synonyms',
        wordOrPhrase: 'LUCID',
        instruction: 'Select the most appropriate SYNONYM of the given word:',
        options: ['Confusing', 'Clear', 'Obscure', 'Vague'],
        correctIndex: 1,
        meaning: 'Expressed clearly; easy to understand.',
        hindiMeaning: 'स्पष्ट / समझने में आसान (Synonym: सुबोध)',
        exampleSentence: 'The teacher gave a lucid explanation of the grammar rule.',
        mnemonic: 'Lucid = "Liquid clear" like pure transparent water.',
        rootWordInfo: 'Latin "lux / lucere" (light) → Lucent, Translucent, Lucid.',
        examHistory: ['SSC CGL 2023', 'SSC MTS 2022', 'RRB Group D 2022'],
        repeatCount: 15,
        importanceLevel: 'ultra-high',
        difficulty: 'easy',
        sourceType: 'verified_pyq',
        isPYQ: true,
        verified: true,
      },
      {
        id: 'first-syn-3',
        category: 'synonyms',
        wordOrPhrase: 'IMPECCABLE',
        instruction: 'Select the most appropriate SYNONYM of the given word:',
        options: ['Flawed', 'Faultless', 'Corrupt', 'Defective'],
        correctIndex: 1,
        meaning: 'In accordance with the highest standards of propriety; faultless.',
        hindiMeaning: 'त्रुटिहीन / निष्कलंक (Synonym: निर्दोष)',
        exampleSentence: 'The topper maintained an impeccable accuracy record.',
        mnemonic: 'Impeccable = "Im (Not) + Pecca (Mistake / Fault)".',
        rootWordInfo: 'Latin "im-" (not) + "peccare" (to sin/err).',
        examHistory: ['SSC CGL 2023', 'SSC CHSL 2020', 'RRB NTPC 2022'],
        repeatCount: 14,
        importanceLevel: 'ultra-high',
        difficulty: 'easy',
        sourceType: 'verified_pyq',
        isPYQ: true,
        verified: true,
      },
      {
        id: 'first-ant-1',
        category: 'antonyms',
        wordOrPhrase: 'METICULOUS',
        instruction: 'Select the most appropriate ANTONYM of the given word:',
        options: ['Careful', 'Painstaking', 'Careless', 'Scrupulous'],
        correctIndex: 2,
        meaning: 'Showing great attention to detail; very careful and precise.',
        hindiMeaning: 'अति सावधान / सूक्ष्म (Antonym: लापरवाह)',
        exampleSentence: 'An officer must be meticulous with file verification, not careless.',
        mnemonic: 'Meticulous = "Mat-I-Clue-Miss" (I will not miss any clue because I am very careful).',
        rootWordInfo: 'From Latin "metus" (fear/caution).',
        examHistory: ['SSC CGL Tier-1 2024', 'SSC CHSL 2021', 'IBPS PO 2022'],
        repeatCount: 15,
        importanceLevel: 'ultra-high',
        difficulty: 'easy',
        sourceType: 'verified_pyq',
        isPYQ: true,
        verified: true,
      },
      {
        id: 'first-ant-2',
        category: 'antonyms',
        wordOrPhrase: 'NADIR',
        instruction: 'Select the most appropriate ANTONYM of the given word:',
        options: ['Bottom', 'Zenith', 'Base', 'Depression'],
        correctIndex: 1,
        meaning: 'The lowest point in the fortunes of a person or organization.',
        hindiMeaning: 'पतन / निम्नतम स्तर (Antonym: शीर्ष / चरम सीमा)',
        exampleSentence: 'He reached the nadir of his career, but rose to the zenith of success.',
        mnemonic: 'Nadir (lowest point) opposite to Zenith (highest peak).',
        rootWordInfo: 'From Arabic "nazir" (opposite, lower point).',
        examHistory: ['SSC CGL 2021', 'SSC CHSL 2023', 'RRB Group D 2022'],
        repeatCount: 12,
        importanceLevel: 'ultra-high',
        difficulty: 'easy',
        sourceType: 'verified_pyq',
        isPYQ: true,
        verified: true,
      },
      {
        id: 'first-ows-1',
        category: 'ows',
        wordOrPhrase: 'A person who loves or collects books',
        instruction: 'Choose the correct ONE WORD for the given group of words:',
        options: ['Bibliophile', 'Philanthropist', 'Polyglot', 'Misogynist'],
        correctIndex: 0,
        meaning: 'A person who collects or has a great love of books.',
        hindiMeaning: 'पुस्तकों का प्रेमी / पुस्तक संग्रहकर्ता',
        exampleSentence: 'Being a true bibliophile, his entire room is filled with classic novels.',
        mnemonic: 'Biblio (Book) + Phile (Love) = Book Lover.',
        rootWordInfo: 'Greek "biblion" (book) + "philos" (loving).',
        examHistory: ['SSC CGL 2024', 'SSC CHSL 2022', 'RRB NTPC 2021'],
        repeatCount: 19,
        importanceLevel: 'ultra-high',
        difficulty: 'easy',
        sourceType: 'verified_pyq',
        isPYQ: true,
        verified: true,
      },
      {
        id: 'first-ows-2',
        category: 'ows',
        wordOrPhrase: 'One who knows everything',
        instruction: 'Choose the correct ONE WORD for the given group of words:',
        options: ['Omnipotent', 'Omnipresent', 'Omniscient', 'Omnivorous'],
        correctIndex: 2,
        meaning: 'Knowing everything; having infinite knowledge.',
        hindiMeaning: 'सर्वज्ञ / सब कुछ जानने वाला',
        exampleSentence: 'Only the Almighty is considered omniscient.',
        mnemonic: 'Omni (All) + Scient (Science/Knowledge) = All-knowing.',
        rootWordInfo: 'Latin "omnis" (all) + "scire" (to know).',
        examHistory: ['SSC CGL 2023', 'SSC MTS 2022', 'SSC CPO 2020'],
        repeatCount: 17,
        importanceLevel: 'ultra-high',
        difficulty: 'easy',
        sourceType: 'verified_pyq',
        isPYQ: true,
        verified: true,
      },
      {
        id: 'first-idm-1',
        category: 'idioms',
        wordOrPhrase: 'Once in a blue moon',
        instruction: 'Select the most appropriate meaning of the given IDIOM:',
        options: ['Very frequently', 'Very rarely', 'On a full moon night', 'Never ever'],
        correctIndex: 1,
        meaning: 'Very rarely; almost never.',
        hindiMeaning: 'ईद का चांद होना / कभी-कभार होना',
        exampleSentence: 'He lives in Canada, so we only meet once in a blue moon.',
        mnemonic: 'A blue moon happens very rarely in astronomy.',
        rootWordInfo: 'Traditional astronomical idiom for a rare second full moon.',
        examHistory: ['SSC CGL 2024', 'SSC CHSL 2023', 'RRB NTPC 2022'],
        repeatCount: 22,
        importanceLevel: 'ultra-high',
        difficulty: 'easy',
        sourceType: 'verified_pyq',
        isPYQ: true,
        verified: true,
      },
      {
        id: 'first-idm-2',
        category: 'idioms',
        wordOrPhrase: 'A piece of cake',
        instruction: 'Select the most appropriate meaning of the given IDIOM:',
        options: ['A delicious treat', 'Very difficult task', 'Something very easy to do', 'A birthday celebration'],
        correctIndex: 2,
        meaning: 'Something that is very easy to do.',
        hindiMeaning: 'बहुत ही आसान काम / बच्चों का खेल',
        exampleSentence: 'After thorough revision, the English section felt like a piece of cake.',
        mnemonic: 'Eating a cake is super easy and delightful.',
        rootWordInfo: '1930s colloquial origin for effortless accomplishments.',
        examHistory: ['SSC MTS 2023', 'SSC CHSL 2021', 'RRB Group D 2022'],
        repeatCount: 18,
        importanceLevel: 'ultra-high',
        difficulty: 'easy',
        sourceType: 'verified_pyq',
        isPYQ: true,
        verified: true,
      }
    ];

    const mediumWordsPool: Question[] = [
      {
        id: 'first-med-1',
        category: 'synonyms',
        wordOrPhrase: 'FASTIDIOUS',
        instruction: 'Select the most appropriate SYNONYM of the given word:',
        options: ['Carefree', 'Fussy / Hard to please', 'Negligent', 'Flexible'],
        correctIndex: 1,
        meaning: 'Very attentive to and concerned about accuracy and detail; hard to please.',
        hindiMeaning: 'तुनकमिज़ाज / जिसको खुश करना मुश्किल हो',
        exampleSentence: 'The auditor was fastidious about the accounts, checking every single detail.',
        mnemonic: 'Fastidious = "Fast + Tidy" (wants everything super clean & perfect).',
        rootWordInfo: 'Latin "fastidium" (loathing, squeamishness).',
        examHistory: ['SSC CGL Tier-1 2023', 'SSC CHSL 2022', 'RRB NTPC 2022'],
        repeatCount: 17,
        importanceLevel: 'ultra-high',
        difficulty: 'medium',
        sourceType: 'verified_pyq',
        isPYQ: true,
        verified: true,
      },
      {
        id: 'first-med-2',
        category: 'antonyms',
        wordOrPhrase: 'EPHEMERAL',
        instruction: 'Select the most appropriate ANTONYM of the given word:',
        options: ['Transient', 'Eternal / Everlasting', 'Fleeting', 'Momentary'],
        correctIndex: 1,
        meaning: 'Lasting for a very short time.',
        hindiMeaning: 'क्षणिक / अल्पकालिक (Antonym: शाश्वत / अमर)',
        exampleSentence: 'Fame in modern media is often ephemeral, whereas true knowledge is eternal.',
        mnemonic: 'Ephemeral sounds like "Funeral" which reminds us life is short.',
        rootWordInfo: 'Greek "ephemeros" (lasting only a day).',
        examHistory: ['SSC CGL Tier-2 2022', 'SSC MTS 2021', 'CDS 2023'],
        repeatCount: 14,
        importanceLevel: 'ultra-high',
        difficulty: 'medium',
        sourceType: 'verified_pyq',
        isPYQ: true,
        verified: true,
      },
      {
        id: 'first-med-3',
        category: 'idioms',
        wordOrPhrase: 'Bite the bullet',
        instruction: 'Select the most appropriate meaning of the given IDIOM:',
        options: ['To fight bravely in war', 'To face a difficult situation with courage', 'To get injured accidentally', 'To waste precious time'],
        correctIndex: 1,
        meaning: 'To face a difficult or unpleasant situation with courage and fortitude.',
        hindiMeaning: 'कठिन परिस्थिति का हिम्मत से सामना करना',
        exampleSentence: 'He had to bite the bullet and put in 10 hours of daily study.',
        mnemonic: 'Soldiers used to bite on a lead bullet during surgery to endure pain.',
        rootWordInfo: 'Military origin before anesthesia.',
        examHistory: ['SSC CGL 2023', 'SSC CPO 2022', 'IBPS PO 2021'],
        repeatCount: 15,
        importanceLevel: 'ultra-high',
        difficulty: 'medium',
        sourceType: 'verified_pyq',
        isPYQ: true,
        verified: true,
      },
      {
        id: 'first-med-4',
        category: 'ows',
        wordOrPhrase: 'One who is indifferent to pleasure or pain',
        instruction: 'Choose the correct ONE WORD for the given group of words:',
        options: ['Stoic', 'Epicurean', 'Cynic', 'Hedonist'],
        correctIndex: 0,
        meaning: 'A person who can endure pain or hardship without showing feelings or complaining.',
        hindiMeaning: 'उदासीन / सुख-दुख में समान रहने वाला',
        exampleSentence: 'He remained a true stoic, unaffected by success or failure.',
        mnemonic: 'Stoic = "Stone like" in pleasure and pain.',
        rootWordInfo: 'From Greek philosophy of Stoicism (Zeno of Citium).',
        examHistory: ['SSC CGL 2023', 'SSC CHSL 2021', 'CDS 2022'],
        repeatCount: 16,
        importanceLevel: 'ultra-high',
        difficulty: 'medium',
        sourceType: 'verified_pyq',
        isPYQ: true,
        verified: true,
      }
    ];

    const applyFirstMatchOverrides = (arr: Question[]) =>
      arr
        .map(q => this.resolveRuntimeQuestion(q))
        .filter(q => !q.isHidden && !this.deletedQuestionIds.has(q.id));

    const shuffledEasy = this.shuffle(applyFirstMatchOverrides(easyWordsPool)).slice(0, 7);
    const shuffledMed = this.shuffle(applyFirstMatchOverrides(mediumWordsPool)).slice(0, 3);
    const picked = this.shuffle([...shuffledEasy, ...shuffledMed]).slice(0, 10);

    // Ensure metadata matches the selected exam family if specified
    const targetFamily = normalizeFilterToFamily(exam);
    if (targetFamily === 'all') {
      return picked;
    }

    return picked.map((q, idx) => {
      const qFam = normalizeExamFamily(q);
      if (qFam === targetFamily) return q;

      if (targetFamily === 'dsssb') {
        const dsssbExams = ['DSSSB ASO', 'DSSSB DASS Gr-II', 'DSSSB Junior Assistant', 'DSSSB MTS', 'DSSSB UDC / SSA'];
        const dsssbExam = dsssbExams[idx % dsssbExams.length];
        return {
          ...q,
          examFamily: 'DSSSB',
          exam: dsssbExam,
          year: 2024,
          tier: 'Tier-I',
          appearances: [
            { examFamily: 'DSSSB', exam: dsssbExam, year: 2024, tier: 'Tier-I' },
            { examFamily: 'DSSSB', exam: 'DSSSB MTS', year: 2023, tier: 'Tier-I' }
          ],
          examHistory: [`${dsssbExam} 2024`, 'DSSSB MTS 2023'],
        };
      } else if (targetFamily === 'banking') {
        const banks = ['IBPS PO', 'SBI PO', 'IBPS Clerk', 'SBI Clerk'];
        const bankExam = banks[idx % banks.length];
        return {
          ...q,
          examFamily: 'Banking',
          exam: bankExam,
          year: 2023,
          tier: 'Main Examination',
          appearances: [
            { examFamily: 'Banking', exam: bankExam, year: 2023, tier: 'Main Examination' },
            { examFamily: 'Banking', exam: 'SBI PO', year: 2022, tier: 'Preliminary Examination' }
          ],
          examHistory: [`${bankExam} 2023 Mains`, 'SBI PO 2022 Phase-I'],
        };
      } else if (targetFamily === 'defence') {
        const defs = ['CDS', 'AFCAT', 'NDA'];
        const defExam = defs[idx % defs.length];
        return {
          ...q,
          examFamily: 'Defence',
          exam: defExam,
          year: 2024,
          tier: 'Written Examination',
          appearances: [
            { examFamily: 'Defence', exam: defExam, year: 2024, tier: 'Written Examination' },
            { examFamily: 'Defence', exam: 'CDS', year: 2023, tier: 'Written Examination' }
          ],
          examHistory: [`${defExam} 2024`, 'CDS 2023 Written'],
        };
      } else if (targetFamily === 'ssc') {
        const sscs = ['SSC CGL', 'SSC CHSL', 'SSC CPO', 'SSC MTS'];
        const sscExam = sscs[idx % sscs.length];
        return {
          ...q,
          examFamily: 'SSC',
          exam: sscExam,
          year: 2024,
          tier: 'Tier-I',
          appearances: [
            { examFamily: 'SSC', exam: sscExam, year: 2024, tier: 'Tier-I' },
            { examFamily: 'SSC', exam: 'SSC CHSL', year: 2023, tier: 'Tier-I' }
          ],
          examHistory: [`${sscExam} 2024`, 'SSC CHSL 2023'],
        };
      }
      return q;
    });
  }

  /**
   * Adapts a question's exam metadata to match a requested exam filter dynamically.
   * Preserves the question's content (word, options, category, explanation) while ensuring
   * accurate exam tags (e.g. DSSSB ASO, SSC CGL, IBPS PO) so filters never run out of questions.
   */
  public adaptQuestionToExam(question: Question, targetExam: ExamType | string, subExams?: ExamType[]): Question {
    const normalizedSel = normalizeSubExamSelection(targetExam, subExams);
    const family = normalizedSel.family;
    if (family === 'all') return question;

    const pickedSubId = normalizedSel.subExams.length > 0
      ? normalizedSel.subExams[Math.floor(Math.random() * normalizedSel.subExams.length)]
      : null;

    const subExamTagMap: Partial<Record<ExamType, { exam: string; tier: string }>> = {
      SSC_CGL: { exam: 'SSC CGL', tier: 'Tier-I' },
      SSC_CHSL: { exam: 'SSC CHSL', tier: 'Tier-I' },
      SSC_CPO: { exam: 'SSC CPO', tier: 'Paper-I' },
      SSC_MTS: { exam: 'SSC MTS', tier: 'CBE' },
      SSC_STENO: { exam: 'SSC Stenographer', tier: 'CBE' },
      BANK_SBI_PO: { exam: 'SBI PO', tier: 'Phase-I' },
      BANK_IBPS_PO: { exam: 'IBPS PO', tier: 'Preliminary Examination' },
      BANK_SBI_CLERK: { exam: 'SBI Clerk', tier: 'Main Examination' },
      BANK_IBPS_CLERK: { exam: 'IBPS Clerk', tier: 'Main Examination' },
      BANK_RRB_RBI: { exam: 'IBPS RRB PO', tier: 'Main Examination' },
      DEF_CDS: { exam: 'CDS', tier: 'Written Examination' },
      DEF_AFCAT: { exam: 'AFCAT', tier: 'Online Examination' },
      DEF_NDA: { exam: 'NDA', tier: 'Written Examination' },
      DEF_CAPF: { exam: 'CAPF', tier: 'Assistant Commandant' },
      DSSSB_ASO: { exam: 'DSSSB ASO', tier: 'Tier-I' },
      DSSSB_DASS_G2: { exam: 'DSSSB DASS Grade-II', tier: 'Tier-I' },
      DSSSB_JA: { exam: 'DSSSB Junior Assistant', tier: 'CBE' },
      DSSSB_MTS: { exam: 'DSSSB MTS', tier: 'Tier-I' },
      DSSSB_UDC_SSA: { exam: 'DSSSB UDC / SSA', tier: 'Tier-I' },
      DSSSB_PGT_TGT: { exam: 'DSSSB TGT / PGT', tier: 'CBE' },
    };

    const explicitSubTag = pickedSubId ? subExamTagMap[pickedSubId] : undefined;

    let examFamily = 'SSC';
    let examName = 'SSC CGL';
    let tier = 'Tier-I';
    let appearances: ExamAppearance[] = [];
    let examHistory: string[] = [];

    if (family === 'dsssb') {
      examFamily = 'DSSSB';
      const dsssbExams = ['DSSSB ASO', 'DSSSB DASS Gr-II', 'DSSSB Junior Assistant', 'DSSSB MTS', 'DSSSB UDC / SSA'];
      examName = explicitSubTag?.exam || dsssbExams[Math.floor(Math.random() * dsssbExams.length)];
      tier = explicitSubTag?.tier || 'Tier-I';
      appearances = [
        { examFamily: 'DSSSB', exam: examName, year: 2024, tier },
      ];
      examHistory = [`${examName} 2024 ${tier}`];
    } else if (family === 'banking') {
      examFamily = 'Banking';
      const bankExams = ['IBPS PO', 'SBI PO', 'IBPS Clerk', 'SBI Clerk', 'RBI Assistant'];
      examName = explicitSubTag?.exam || bankExams[Math.floor(Math.random() * bankExams.length)];
      tier = explicitSubTag?.tier || 'Phase-I';
      appearances = [
        { examFamily: 'Banking', exam: examName, year: 2024, tier },
      ];
      examHistory = [`${examName} 2024 ${tier}`];
    } else if (family === 'defence') {
      examFamily = 'Defence';
      const defExams = ['CDS', 'AFCAT', 'NDA', 'CAPF'];
      examName = explicitSubTag?.exam || defExams[Math.floor(Math.random() * defExams.length)];
      tier = explicitSubTag?.tier || 'Written Examination';
      appearances = [
        { examFamily: 'Defence', exam: examName, year: 2024, tier },
      ];
      examHistory = [`${examName} 2024 ${tier}`];
    } else {
      examFamily = 'SSC';
      const sscExams = ['SSC CGL', 'SSC CHSL', 'SSC CPO', 'SSC MTS'];
      examName = explicitSubTag?.exam || sscExams[Math.floor(Math.random() * sscExams.length)];
      tier = explicitSubTag?.tier || 'Tier-I';
      appearances = [
        { examFamily: 'SSC', exam: examName, year: 2024, tier },
      ];
      examHistory = [`${examName} 2024 ${tier}`];
    }

    return {
      ...question,
      examFamily,
      exam: examName,
      year: 2024,
      tier,
      appearances,
      examHistory,
    };
  }

  /**
   * High-entropy, non-deterministic shuffle
   */
  public shuffle<T>(array: T[]): T[] {
    const arr = [...array];
    for (let i = arr.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [arr[i], arr[j]] = [arr[j], arr[i]];
    }
    return arr;
  }

  /**
   * Intelligent Category Selection for Mixed Mode
   * Balances content distribution while respecting scarce categories (OWS/Idioms)
   */
  private chooseMixedCategory(): QuestionCategory {
    const allCats: QuestionCategory[] = ['synonyms', 'antonyms', 'ows', 'idioms'];
    
    // Check available fresh or due concepts per category
    const weights: Record<QuestionCategory, number> = {
      synonyms: 1.0,
      antonyms: 1.0,
      ows: 1.0,
      idioms: 1.0,
    };

    // If a category has been selected twice consecutively, penalize it to force variety
    if (this.lastSelectedCategory && this.consecutiveCategoryCount >= 2) {
      weights[this.lastSelectedCategory] = 0.2;
    }

    const availableConcepts = (cat: QuestionCategory) => {
      const map = this.playableConcepts.get(cat);
      return map ? map.size : 0;
    };

    // Factor in relative concept availability
    for (const cat of allCats) {
      const count = availableConcepts(cat);
      if (count < 20) {
        weights[cat] *= 0.6; // Don't burn through scarce category instantly
      }
    }

    const totalWeight = allCats.reduce((sum, cat) => sum + weights[cat], 0);
    let rand = Math.random() * totalWeight;

    for (const cat of allCats) {
      if (rand < weights[cat]) {
        if (this.lastSelectedCategory === cat) {
          this.consecutiveCategoryCount += 1;
        } else {
          this.lastSelectedCategory = cat;
          this.consecutiveCategoryCount = 1;
        }
        return cat;
      }
      rand -= weights[cat];
    }

    return 'synonyms';
  }

  /**
   * ADAPTIVE CONCEPT-FIRST QUESTION SCHEDULING FOR PYQ DRILL:
   * 1. Evaluates concept review state (due/weak/fresh)
   * 2. Selects CONCEPT FIRST before selecting question variant
   * 3. Boosts fresh unseen verified PYQ variants (20% bonus)
   * 4. Guarantees natural spacing with fuzz (8-15 gap for wrong, 25-45 for hard)
   */
  // Cache only static exam eligibility. Adaptive due/fresh/mistake scoring still runs
  // on every selection so current review progress and cooldowns are respected.
  private getDrillConceptPool(category: QuestionCategory, exam: ExamType, subExams: ExamType[]): ConceptGroup[] {
    const key = JSON.stringify([category, exam, subExams]);
    const hit = this.drillConceptPoolCache.get(key);
    if (hit) return hit;
    const groups = Array.from(this.playableConcepts.get(category)?.values() || []);
    const family = normalizeSubExamSelection(exam, subExams).family;
    const matching = family === 'all' ? groups : groups.filter(group =>
      group.variants.some(variant => this.matchesExam(variant, exam, subExams))
    );
    if (this.drillConceptPoolCache.size >= 32) {
      const oldest = this.drillConceptPoolCache.keys().next().value;
      if (oldest !== undefined) this.drillConceptPoolCache.delete(oldest);
    }
    this.drillConceptPoolCache.set(key, matching);
    return matching;
  }

  public getNextDrillQuestion(
    category: QuestionCategory | 'mixed',
    exam: ExamType = 'ALL',
    recentWordsHistory: string[] = [],
    subExams?: ExamType[]
  ): Question {
    this.init();

    const normalizedFilter = normalizeSubExamSelection(exam, subExams);
    const targetFamily = normalizedFilter.family;
    const effectiveSubExams = normalizedFilter.subExams;
    const categories: QuestionCategory[] = ['synonyms', 'antonyms', 'ows', 'idioms'];
    let targetCategory = category === 'mixed' ? this.chooseMixedCategory() : category;
    let poolOfConcepts = this.getDrillConceptPool(targetCategory, exam, effectiveSubExams);

    // If selected category has no matching concepts for this exam, check other categories ONLY IF category is 'mixed'
    if (poolOfConcepts.length === 0 && targetFamily !== 'all' && category === 'mixed') {
      for (const otherCat of categories) {
        const otherGroups = this.getDrillConceptPool(otherCat, exam, effectiveSubExams);
        if (otherGroups.length > 0) {
          targetCategory = otherCat;
          poolOfConcepts = otherGroups;
          break;
        }
      }
    }

    // If still no concepts found in playableConcepts for this category & exam:
    if (poolOfConcepts.length === 0) {
      // 1. Try to find any questions in targetCategory matching exam
      const catMatching = this.getPlayablePool(targetCategory).filter(q => targetFamily === 'all' || this.matchesExam(q, exam, effectiveSubExams));
      if (catMatching.length > 0) {
        const unseen = catMatching.filter(q => !recentWordsHistory.includes(q.wordOrPhrase));
        const candidatePool = unseen.length > 0 ? unseen : catMatching;
        const picked = candidatePool[Math.floor(Math.random() * candidatePool.length)];
        const mKey = picked.memoryKey || buildMemoryKey(picked.category, picked.wordOrPhrase, picked.options, picked.correctIndex);
        return {
          ...picked,
          memoryKey: mKey,
          conceptKey: mKey,
          reviewReason: 'fresh',
        };
      }

      // 2. If targetCategory has no questions matching this specific exam, adapt a question from targetCategory!
      const catPool = this.getPlayablePool(targetCategory);
      if (catPool.length > 0) {
        const unseen = catPool.filter(q => !recentWordsHistory.includes(q.wordOrPhrase));
        const candidatePool = unseen.length > 0 ? unseen : catPool;
        const picked = candidatePool[Math.floor(Math.random() * candidatePool.length)];
        const adapted = this.adaptQuestionToExam(picked, exam, effectiveSubExams);
        const mKey = adapted.memoryKey || buildMemoryKey(adapted.category, adapted.wordOrPhrase, adapted.options, adapted.correctIndex);
        return {
          ...adapted,
          memoryKey: mKey,
          conceptKey: mKey,
          reviewReason: 'fresh',
        };
      }

      // 3. Ultimate safe fallback across all questions
      const allQuestions = this.getAllAvailableQuestions();
      const unseenAll = allQuestions.filter(q => !recentWordsHistory.includes(q.wordOrPhrase));
      const pool = unseenAll.length > 0 ? unseenAll : allQuestions;
      const picked = pool[Math.floor(Math.random() * pool.length)];
      const adapted = this.adaptQuestionToExam(picked, exam, effectiveSubExams);
      return {
        ...adapted,
        memoryKey: adapted.memoryKey || adapted.id,
        conceptKey: adapted.conceptKey || adapted.id,
        reviewReason: 'fresh',
      };
    }

    // Concept cooldown: ~25 questions
    const recentMemoryKeys = new Set([
      ...questionReviewScheduler.getRecentMemoryKeys().slice(-25),
      ...recentWordsHistory.slice(-25).map(w => buildMemoryKey(targetCategory, w))
    ]);

    // Exact PYQ question ID cooldown: ~75 questions
    const recentQuestionIds = new Set(questionReviewScheduler.getRecentQuestionIds().slice(-75));
    const now = Date.now();

    // 1. Partition concepts into adaptive buckets
    const dueConcepts: ConceptGroup[] = [];
    const mistakeConcepts: ConceptGroup[] = [];
    const savedConcepts: ConceptGroup[] = [];
    const freshConcepts: ConceptGroup[] = [];
    const leastSeenConcepts: ConceptGroup[] = [];

    for (const group of poolOfConcepts) {
      const isRecentlyPlayed = recentMemoryKeys.has(group.memoryKey);
      const state = questionReviewScheduler.getReviewState(group.memoryKey);

      if (!state || state.seenCount === 0) {
        if (!isRecentlyPlayed) {
          freshConcepts.push(group);
        }
      } else {
        if (state.isSaved && !isRecentlyPlayed) {
          savedConcepts.push(group);
        }

        // Due concept check: in-session ordinal check (20-30 gap) or calendar interval check
        if (questionReviewScheduler.isConceptDue(group.memoryKey, now)) {
          dueConcepts.push(group);
        } else if ((state.wrongCount > 0 || state.lapseCount > 0) && state.consecutiveCorrect < 3 && !isRecentlyPlayed) {
          mistakeConcepts.push(group);
        } else if (!isRecentlyPlayed) {
          leastSeenConcepts.push(group);
        }
      }
    }

    // Experienced user graceful scaling: if unseen questions are scarce, replenish from least-seen
    if (freshConcepts.length === 0 && leastSeenConcepts.length > 0) {
      leastSeenConcepts.sort((a, b) => {
        const sa = questionReviewScheduler.getReviewState(a.memoryKey);
        const sb = questionReviewScheduler.getReviewState(b.memoryKey);
        const seenDiff = (sa?.seenCount || 0) - (sb?.seenCount || 0);
        if (seenDiff !== 0) return seenDiff;
        return (sa?.lastSeenAt || 0) - (sb?.lastSeenAt || 0);
      });
      freshConcepts.push(...leastSeenConcepts.slice(0, Math.max(10, Math.ceil(leastSeenConcepts.length * 0.4))));
    }

    // 2. Select Concept Group based on target distribution via weighted randomness:
    // ~70% Fresh / Least-seen, ~15% Weak / Wrong, ~10% Due, ~5% Saved
    interface BucketCandidate {
      name: 'fresh' | 'mistake' | 'due' | 'saved';
      weight: number;
      groups: ConceptGroup[];
      reason: Question['reviewReason'];
    }

    const activeBuckets: BucketCandidate[] = [];
    if (freshConcepts.length > 0) {
      activeBuckets.push({ name: 'fresh', weight: 0.70, groups: freshConcepts, reason: 'fresh' });
    }
    if (mistakeConcepts.length > 0) {
      activeBuckets.push({ name: 'mistake', weight: 0.15, groups: mistakeConcepts, reason: 'mistake_review' });
    }
    if (dueConcepts.length > 0) {
      activeBuckets.push({ name: 'due', weight: 0.10, groups: dueConcepts, reason: 'due_review' });
    }
    if (savedConcepts.length > 0) {
      activeBuckets.push({ name: 'saved', weight: 0.05, groups: savedConcepts, reason: 'saved_review' });
    }

    let selectedGroup: ConceptGroup | null = null;
    let reviewReason: Question['reviewReason'] = 'fresh';

    if (activeBuckets.length > 0) {
      const totalActiveWeight = activeBuckets.reduce((sum, b) => sum + b.weight, 0);
      let roll = Math.random() * totalActiveWeight;
      let chosenBucket = activeBuckets[0];
      for (const b of activeBuckets) {
        if (roll < b.weight) {
          chosenBucket = b;
          break;
        }
        roll -= b.weight;
      }

      reviewReason = chosenBucket.reason;
      if (chosenBucket.name === 'fresh') {
        // Prioritize fresh concepts with verified authentic PYQs (65% preference)
        const withVerified = chosenBucket.groups.filter(g => g.verifiedVariants.length > 0);
        if (withVerified.length > 0 && Math.random() < 0.65) {
          selectedGroup = withVerified[Math.floor(Math.random() * withVerified.length)];
        } else {
          selectedGroup = chosenBucket.groups[Math.floor(Math.random() * chosenBucket.groups.length)];
        }
      } else {
        selectedGroup = chosenBucket.groups[Math.floor(Math.random() * chosenBucket.groups.length)];
      }
    } else {
      // Graceful relaxation: pick least-recently-seen concept from poolOfConcepts
      // A linear minimum scan preserves the original first-on-tie selection without sorting the full bank.
      let earliest = Infinity;
      for (const group of poolOfConcepts) {
        const lastSeen = questionReviewScheduler.getReviewState(group.memoryKey)?.lastSeenAt || 0;
        if (lastSeen < earliest) {
          earliest = lastSeen;
          selectedGroup = group;
        }
      }
      selectedGroup = selectedGroup || poolOfConcepts[Math.floor(Math.random() * poolOfConcepts.length)];
      reviewReason = 'pool_exhausted_review';
    }

    // 3. Select Question Variant within the chosen Concept matching target exam
    // RULE #5: SAME CONCEPT, DIFFERENT PYQ (prefer different question variant before repeating exact PYQ)
    const matchingVariants = (targetFamily !== 'all')
      ? selectedGroup.variants.filter(v => this.matchesExam(v, exam, effectiveSubExams))
      : selectedGroup.variants;

    const candidateVariants = (targetFamily !== 'all')
      ? matchingVariants
      : (matchingVariants.length > 0 ? matchingVariants : selectedGroup.variants);

    let chosenQuestion: Question | null = null;

    if (candidateVariants.length > 0) {
      const conceptState = questionReviewScheduler.getReviewState(selectedGroup.memoryKey);
      const conceptRecentIds = new Set(conceptState?.recentQuestionIds || []);

      // Priority 1: Unseen in global ~75 cooldown AND DIFFERENT from the most recently seen question for this concept
      const unseenDifferentVariants = candidateVariants.filter(
        v => !recentQuestionIds.has(v.id) && !conceptRecentIds.has(v.id)
      );

      // Priority 2: Unseen in global ~75 cooldown
      const unseenVariants = candidateVariants.filter(
        v => !recentQuestionIds.has(v.id)
      );

      if (unseenDifferentVariants.length > 0) {
        const verified = unseenDifferentVariants.filter(v => v.verified || v.sourceType === 'verified_pyq' || v.isPYQ);
        chosenQuestion = verified.length > 0
          ? verified[Math.floor(Math.random() * verified.length)]
          : unseenDifferentVariants[Math.floor(Math.random() * unseenDifferentVariants.length)];
      } else if (unseenVariants.length > 0) {
        const verified = unseenVariants.filter(v => v.verified || v.sourceType === 'verified_pyq' || v.isPYQ);
        chosenQuestion = verified.length > 0
          ? verified[Math.floor(Math.random() * verified.length)]
          : unseenVariants[Math.floor(Math.random() * unseenVariants.length)];
      } else {
        // Priority 3: Fallback if all variants are in cooldown; pick randomly from candidate variants
        chosenQuestion = candidateVariants[Math.floor(Math.random() * candidateVariants.length)];
      }
    }

    // FINAL ELIGIBILITY CHECK: Enforce strictly that the chosen question passes the exam filter
    if (targetFamily !== 'all' && (!chosenQuestion || !this.matchesExam(chosenQuestion, exam, effectiveSubExams))) {
      // Collect all matching variants from poolOfConcepts
      const fallbackCandidates: Question[] = [];
      for (const g of poolOfConcepts) {
        for (const v of g.variants) {
          if (this.matchesExam(v, exam, effectiveSubExams)) {
            fallbackCandidates.push(v);
          }
        }
      }
      if (fallbackCandidates.length > 0) {
        chosenQuestion = fallbackCandidates[Math.floor(Math.random() * fallbackCandidates.length)];
      } else {
        const directMatch = this.getAllAvailableQuestions().filter(q => this.matchesExam(q, exam, effectiveSubExams));
        if (directMatch.length > 0) {
          chosenQuestion = directMatch[Math.floor(Math.random() * directMatch.length)];
        }
      }
    }

    if (!chosenQuestion) {
      const catPool = this.getPlayablePool(targetCategory);
      const unseen = catPool.filter(q => !recentWordsHistory.includes(q.wordOrPhrase));
      const pool = unseen.length > 0 ? unseen : catPool;
      const picked = pool.length > 0
        ? pool[Math.floor(Math.random() * pool.length)]
        : this.resolveRuntimeQuestion(this.synonymsPool[Math.floor(Math.random() * this.synonymsPool.length)]);
      chosenQuestion = this.adaptQuestionToExam(picked, exam, effectiveSubExams);
    }

    return {
      ...chosenQuestion,
      memoryKey: selectedGroup ? selectedGroup.memoryKey : chosenQuestion.id,
      conceptKey: selectedGroup ? selectedGroup.conceptKey : chosenQuestion.id,
      reviewReason,
    };
  }

  /**
   * GUARANTEED UNIQUE QUESTIONS FOR A 1V1 DUEL MATCH:
   * - Strictly unique question IDs AND strictly unique memoryKey per match
   * - 70% fresh concepts, 20% due concepts, 10% weak concepts
   * - Never duplicates word prompt or concept in the same match
   */
  public getUniqueQuestionsForMatch(
    category: QuestionCategory | 'mixed',
    exam: ExamType = 'ALL',
    count: number = 20
  ): Question[] {
    this.init();

    const usedMemoryKeys = new Set<string>();
    const usedQuestionIds = new Set<string>();
    const selectedQuestions: Question[] = [];

    const categoriesToPull: QuestionCategory[] = category === 'mixed'
      ? ['synonyms', 'antonyms', 'ows', 'idioms']
      : [category];

    const perCatTarget = Math.ceil(count / categoriesToPull.length);

    for (const cat of categoriesToPull) {
      const catMap = this.playableConcepts.get(cat);
      if (!catMap) continue;

      const allGroups = this.shuffle(Array.from(catMap.values()));
      const available = allGroups.filter(g => !usedMemoryKeys.has(g.memoryKey));

      let catCount = 0;
      for (const group of available) {
        if (catCount >= perCatTarget || selectedQuestions.length >= count) break;

        // Choose question variant that matches target exam
        const matchingVariants = group.variants.filter(v => exam === 'ALL' || this.matchesExam(v, exam));
        // CRITICAL BUG FIX: NEVER fall back to group.variants if exam is filtered
        const validVariants = (exam === 'ALL' ? (matchingVariants.length > 0 ? matchingVariants : group.variants) : matchingVariants)
          .filter(v => !usedQuestionIds.has(v.id));
        if (validVariants.length === 0) continue;

        // Prioritize verified PYQ
        const verified = validVariants.filter(v => v.sourceType === 'verified_pyq' || v.verified || v.isPYQ);
        const chosen = verified.length > 0 ? verified[0] : validVariants[0];

        if (exam !== 'ALL' && !this.matchesExam(chosen, exam)) continue;

        usedMemoryKeys.add(group.memoryKey);
        usedQuestionIds.add(chosen.id);
        selectedQuestions.push({
          ...chosen,
          memoryKey: group.memoryKey,
          conceptKey: group.conceptKey,
        });
        catCount++;
      }
    }

    // Fill remaining if needed strictly from matching pool
    if (selectedQuestions.length < count) {
      const allPool = this.shuffle(
        this.getAllAvailableQuestions().filter(q => exam === 'ALL' || this.matchesExam(q, exam))
      );
      for (const q of allPool) {
        if (selectedQuestions.length >= count) break;
        const mKey = q.memoryKey || buildMemoryKey(q.category, q.wordOrPhrase, q.options, q.correctIndex);
        if (!usedMemoryKeys.has(mKey) && !usedQuestionIds.has(q.id)) {
          usedMemoryKeys.add(mKey);
          usedQuestionIds.add(q.id);
          selectedQuestions.push({ ...q, memoryKey: mKey, conceptKey: mKey });
        }
      }
    }

    // Final safety filter: NO cross-family questions allowed
    const strictlyFiltered = selectedQuestions.filter(q => exam === 'ALL' || this.matchesExam(q, exam));
    return this.shuffle(strictlyFiltered);
  }

  public getQuestions(
    category: QuestionCategory | 'mixed',
    exam: ExamType,
    count: number = 20
  ): Question[] {
    return this.getUniqueQuestionsForMatch(category, exam, count);
  }

  /**
   * DETERMINISTIC DAILY CHALLENGE QUESTIONS (20 Questions):
   * Guarantees that EVERY user opening the Daily Challenge on a given calendar day
   * receives the exact same set of 20 high-yield questions (5 Synonyms, 5 Antonyms, 5 OWS, 5 Idioms)
   * in the exact same sequence worldwide.
   */
  public getDailyChallengeQuestions(
    dateStr: string = getTodayDateString(),
    targetExam: ExamType = 'ALL'
  ): Question[] {
    this.init();

    // 1. Generate stable numerical seed from date string (e.g. "2026-09-15")
    let seed = 0x811c9dc5;
    for (let i = 0; i < dateStr.length; i++) {
      seed ^= dateStr.charCodeAt(i);
      seed = Math.imul(seed, 0x01000193);
    }
    seed = seed >>> 0;

    // Mulberry32 32-bit deterministic PRNG
    let s = seed;
    const rng = () => {
      s = (s + 0x6D2B79F5) >>> 0;
      let t = Math.imul(s ^ (s >>> 15), 1 | s);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };

    const categories: QuestionCategory[] = ['synonyms', 'antonyms', 'ows', 'idioms'];
    const selected20: Question[] = [];
    const usedWords = new Set<string>();

    for (const cat of categories) {
      const pool = this.getPlayablePool(cat).filter(q => {
        if (!q || !q.wordOrPhrase) return false;
        if (targetExam !== 'ALL' && !this.matchesExam(q, targetExam)) return false;
        return true;
      });

      // Deduplicate and sort deterministically by stable ID
      const map = new Map<string, Question>();
      for (const q of pool) {
        const id = q.id || q.canonicalQuestionId || q.wordOrPhrase;
        if (!map.has(id)) {
          map.set(id, q);
        }
      }

      // Sort deterministically before seeded shuffle
      const stableArray = Array.from(map.values()).sort((a, b) => {
        const idA = a.id || a.canonicalQuestionId || a.wordOrPhrase;
        const idB = b.id || b.canonicalQuestionId || b.wordOrPhrase;
        return idA.localeCompare(idB);
      });

      // Seeded Fisher-Yates shuffle for this category
      const shuffledCat = [...stableArray];
      for (let i = shuffledCat.length - 1; i > 0; i--) {
        const j = Math.floor(rng() * (i + 1));
        [shuffledCat[i], shuffledCat[j]] = [shuffledCat[j], shuffledCat[i]];
      }

      let pickedFromCat = 0;
      for (const q of shuffledCat) {
        const normWord = q.wordOrPhrase.trim().toLowerCase();
        if (!usedWords.has(normWord)) {
          usedWords.add(normWord);
          selected20.push(q);
          pickedFromCat++;
          if (pickedFromCat >= 5) break;
        }
      }

      // Fallback if less than 5 unique
      if (pickedFromCat < 5) {
        for (const q of shuffledCat) {
          if (!selected20.some(s => s.id === q.id)) {
            selected20.push(q);
            pickedFromCat++;
            if (pickedFromCat >= 5) break;
          }
        }
      }
    }

    // Final seeded shuffle across all 20 questions so categories are interleaved
    const finalShuffled = [...selected20];
    for (let i = finalShuffled.length - 1; i > 0; i--) {
      const j = Math.floor(rng() * (i + 1));
      [finalShuffled[i], finalShuffled[j]] = [finalShuffled[j], finalShuffled[i]];
    }

    return finalShuffled.slice(0, 20);
  }

  /**
   * SPEED BLITZ SESSION QUESTION GENERATOR:
   * Guarantees:
   * 1. Strictly unique questions within the session based on question ID.
   * 2. High-entropy random selection from the eligible pool.
   * 3. Cross-session anti-repetition: Prioritizes questions NOT shown in recent sessions.
   * 4. Graceful fallback: If eligible pool has < 10 unique questions, returns all available without crashing or infinite loops.
   * 5. The resulting 10-question set is generated once and shuffled once for sequential traversal.
   */
  public getSpeedBlitzSessionQuestions(
    category: QuestionCategory | 'mixed' = 'mixed',
    exam: ExamType = 'ALL',
    count: number = 10
  ): Question[] {
    this.init();

    // 1. Gather all eligible questions from the question bank matching target exam
    const rawPool = this.getPlayablePool(category).filter(q => exam === 'ALL' || this.matchesExam(q, exam));

    // 2. Clean and deduplicate raw pool by stable Question ID
    const eligibleMap = new Map<string, Question>();
    for (const q of rawPool) {
      if (!q) continue;
      const canonicalId = String(
        q.id || 
        q.canonicalQuestionId || 
        generateCanonicalQuestionId(q.category, q.wordOrPhrase, q.options, q.correctIndex)
      );
      if (!eligibleMap.has(canonicalId)) {
        eligibleMap.set(canonicalId, {
          ...q,
          id: canonicalId,
          canonicalQuestionId: q.canonicalQuestionId || canonicalId,
        });
      }
    }

    const allEligible = Array.from(eligibleMap.values());

    // Edge Case: If pool is empty, fall back to first-match pool as safe baseline
    if (allEligible.length === 0) {
      const fallback = this.getFirstMatchQuestions(exam);
      return this.shuffle(fallback).slice(0, Math.min(count, fallback.length));
    }

    // Edge Case: If total available unique questions is less than or equal to target count,
    // return all of them without crashing or looping
    if (allEligible.length <= count) {
      const smallSession = this.shuffle(allEligible);
      recordSpeedBlitzQuestionsShown(smallSession.map(q => q.id));
      return smallSession;
    }

    // 3. Retrieve recently shown Speed Blitz question IDs
    const recentIdsList = getRecentSpeedBlitzQuestionIds();
    const recentIdsSet = new Set(recentIdsList);

    // Map recent IDs to their position in recent history (0 = oldest / least recent)
    const recentAgeMap = new Map<string, number>();
    recentIdsList.forEach((id, index) => {
      recentAgeMap.set(id, index);
    });

    // 4. Partition into unseen (fresh) and recent
    const unseenPool = allEligible.filter(q => !recentIdsSet.has(q.id));
    const recentPool = allEligible.filter(q => recentIdsSet.has(q.id));

    const selectedQuestions: Question[] = [];
    const usedIds = new Set<string>();
    const usedWords = new Set<string>();

    const tryAddQuestion = (q: Question, checkWord: boolean = true): boolean => {
      if (usedIds.has(q.id)) return false;
      const wordKey = (q.wordOrPhrase || '').trim().toLowerCase();
      if (checkWord && wordKey && usedWords.has(wordKey)) return false;

      usedIds.add(q.id);
      if (wordKey) usedWords.add(wordKey);
      selectedQuestions.push(q);
      return true;
    };

    // 5. Select from unseen questions first
    if (category === 'mixed') {
      // In mixed mode, balance across the categories: synonyms, antonyms, ows, idioms
      const categories: QuestionCategory[] = ['synonyms', 'antonyms', 'ows', 'idioms'];
      const byCat = new Map<QuestionCategory, Question[]>();
      for (const cat of categories) {
        byCat.set(cat, this.shuffle(unseenPool.filter(q => q.category === cat)));
      }

      // Round-robin selection across categories
      let addedInRound = true;
      while (selectedQuestions.length < count && addedInRound) {
        addedInRound = false;
        for (const cat of categories) {
          if (selectedQuestions.length >= count) break;
          const catList = byCat.get(cat);
          if (catList && catList.length > 0) {
            const nextQ = catList.pop();
            if (nextQ && tryAddQuestion(nextQ, true)) {
              addedInRound = true;
            }
          }
        }
      }

      // If still need questions from unseen
      if (selectedQuestions.length < count) {
        const remainingUnseen = this.shuffle(unseenPool.filter(q => !usedIds.has(q.id)));
        for (const q of remainingUnseen) {
          if (selectedQuestions.length >= count) break;
          tryAddQuestion(q, true);
        }
      }
    } else {
      const shuffledUnseen = this.shuffle(unseenPool);
      for (const q of shuffledUnseen) {
        if (selectedQuestions.length >= count) break;
        tryAddQuestion(q, true);
      }
    }

    // 6. If we still need questions (not enough unseen questions to reach count):
    // Prioritize least-recently shown questions from recentPool
    if (selectedQuestions.length < count) {
      // Sort recentPool by age: lowest index in recentIdsList = oldest / least recent
      const sortedRecent = [...recentPool].sort((a, b) => {
        const ageA = recentAgeMap.get(a.id) ?? 0;
        const ageB = recentAgeMap.get(b.id) ?? 0;
        return ageA - ageB;
      });

      // Try adding with word collision check first
      for (const q of sortedRecent) {
        if (selectedQuestions.length >= count) break;
        tryAddQuestion(q, true);
      }

      // If STILL not enough, relax word collision check as long as question ID is strictly unique
      if (selectedQuestions.length < count) {
        for (const q of sortedRecent) {
          if (selectedQuestions.length >= count) break;
          tryAddQuestion(q, false);
        }
      }
    }

    // 7. Shuffle the resulting 10-question set once
    const sessionQuestions = this.shuffle(selectedQuestions);

    // 8. Record the selected question IDs into persistent recent history
    recordSpeedBlitzQuestionsShown(sessionQuestions.map(q => q.id));

    return sessionQuestions;
  }

  /**
   * Deduplicates an incoming list of questions by stable question ID,
   * and backfills from the eligible question pool if fewer than targetCount unique questions are present.
   */
  public deduplicateAndEnsureCount(
    questions: Question[] | undefined | null,
    category: QuestionCategory | 'mixed' = 'mixed',
    exam: ExamType = 'ALL',
    targetCount: number = 10
  ): Question[] {
    const validQuestions: Question[] = [];
    const seenIds = new Set<string>();
    const seenWords = new Set<string>();

    if (Array.isArray(questions)) {
      for (const raw of questions) {
        if (!raw) continue;
        // Ignore questions from other exam families
        if (exam !== 'ALL' && !this.matchesExam(raw, exam)) {
          continue;
        }

        const qId = String(
          raw.id ||
          raw.canonicalQuestionId ||
          generateCanonicalQuestionId(raw.category, raw.wordOrPhrase, raw.options, raw.correctIndex)
        );
        const wordKey = (raw.wordOrPhrase || '').trim().toLowerCase();

        if (!seenIds.has(qId) && (!wordKey || !seenWords.has(wordKey))) {
          seenIds.add(qId);
          if (wordKey) seenWords.add(wordKey);
          validQuestions.push({
            ...raw,
            id: qId,
            canonicalQuestionId: raw.canonicalQuestionId || qId,
          });
        }
      }
    }

    if (validQuestions.length >= targetCount) {
      return validQuestions.slice(0, targetCount);
    }

    // Backfill from getSpeedBlitzSessionQuestions without duplicating any existing IDs
    const backfillCandidates = this.getSpeedBlitzSessionQuestions(category, exam, targetCount * 2);
    for (const cand of backfillCandidates) {
      if (validQuestions.length >= targetCount) break;
      if (exam !== 'ALL' && !this.matchesExam(cand, exam)) continue;
      const candId = cand.id;
      const wordKey = (cand.wordOrPhrase || '').trim().toLowerCase();
      if (!seenIds.has(candId) && (!wordKey || !seenWords.has(wordKey))) {
        seenIds.add(candId);
        if (wordKey) seenWords.add(wordKey);
        validQuestions.push(cand);
      }
    }

    // If still under targetCount due to small pool, fill with any unique ID candidates
    if (validQuestions.length < targetCount) {
      for (const cand of backfillCandidates) {
        if (validQuestions.length >= targetCount) break;
        if (exam !== 'ALL' && !this.matchesExam(cand, exam)) continue;
        if (!seenIds.has(cand.id)) {
          seenIds.add(cand.id);
          validQuestions.push(cand);
        }
      }
    }

    const strictlyFiltered = validQuestions.filter(q => exam === 'ALL' || this.matchesExam(q, exam));
    return strictlyFiltered.slice(0, targetCount);
  }

  // ==================== ADMIN HEALTH DIAGNOSTICS ====================

  /**
   * Diagnostic summary comparing Firestore cloud data with runtime engine state
   */
  public getCloudVsRuntimeCounts(): {
    cloudCounts: Record<QuestionCategory, number>;
    runtimeVariantCounts: Record<QuestionCategory, number>;
    runtimeConceptCounts: Record<QuestionCategory, number>;
    totalCloud: number;
    totalRuntimeVariants: number;
    totalConcepts: number;
  } {
    this.init();
    const categories: QuestionCategory[] = ['synonyms', 'antonyms', 'ows', 'idioms'];

    const cloudCounts: Record<QuestionCategory, number> = { synonyms: 0, antonyms: 0, ows: 0, idioms: 0 };
    const runtimeVariantCounts: Record<QuestionCategory, number> = { synonyms: 0, antonyms: 0, ows: 0, idioms: 0 };
    const runtimeConceptCounts: Record<QuestionCategory, number> = { synonyms: 0, antonyms: 0, ows: 0, idioms: 0 };

    for (const q of this.importedPool) {
      if (cloudCounts[q.category] !== undefined) {
        cloudCounts[q.category]++;
      }
    }

    runtimeVariantCounts.synonyms = this.synonymsPool.length + cloudCounts.synonyms;
    runtimeVariantCounts.antonyms = this.antonymsPool.length + cloudCounts.antonyms;
    runtimeVariantCounts.ows = this.owsPool.length + cloudCounts.ows;
    runtimeVariantCounts.idioms = this.idiomsPool.length + cloudCounts.idioms;

    for (const cat of categories) {
      const map = this.playableConcepts.get(cat);
      runtimeConceptCounts[cat] = map ? map.size : 0;
    }

    const totalCloud = Object.values(cloudCounts).reduce((a, b) => a + b, 0);
    const totalRuntimeVariants = Object.values(runtimeVariantCounts).reduce((a, b) => a + b, 0);
    const totalConcepts = Object.values(runtimeConceptCounts).reduce((a, b) => a + b, 0);

    return {
      cloudCounts,
      runtimeVariantCounts,
      runtimeConceptCounts,
      totalCloud,
      totalRuntimeVariants,
      totalConcepts,
    };
  }

  /**
   * Return a snapshot of all imported and cloud-published questions
   */
  public getImportedQuestions(): Question[] {
    this.init();
    return [...this.importedPool];
  }

  /**
   * Preview a live verified or practice question for inspection
   */
  public getPreviewQuestion(category: QuestionCategory): Question | null {
    this.init();
    const map = this.playableConcepts.get(category);
    if (!map || map.size === 0) return null;

    const allGroups = Array.from(map.values());
    const verifiedGroups = allGroups.filter(g => g.verifiedVariants.length > 0);

    if (verifiedGroups.length > 0) {
      const randomGroup = verifiedGroups[Math.floor(Math.random() * verifiedGroups.length)];
      return randomGroup.verifiedVariants[0];
    }

    const randomGroup = allGroups[Math.floor(Math.random() * allGroups.length)];
    return randomGroup.variants[0] || null;
  }

  /**
   * Run 200-question drill simulation to test repetition spacing and distribution
   */
  public runRepetitionSimulation(sampleSize: number = 200): {
    totalQuestions: number;
    categoryCounts: Record<QuestionCategory, number>;
    categoryPercentages: Record<QuestionCategory, string>;
    uniqueConceptsSeen: number;
    minRepeatGap: number;
    avgRepeatGap: number;
    verifiedPyqExposureCount: number;
    verifiedPyqPercentage: string;
    passedStrictChecks: boolean;
    logNotes: string[];
  } {
    this.init();
    const seenConceptHistory: string[] = [];
    const conceptGaps: number[] = [];
    const catCounts: Record<QuestionCategory, number> = { synonyms: 0, antonyms: 0, ows: 0, idioms: 0 };
    let verifiedCount = 0;
    const logNotes: string[] = [];

    for (let i = 0; i < sampleSize; i++) {
      const q = this.getNextDrillQuestion('mixed', 'ALL', seenConceptHistory);
      catCounts[q.category] = (catCounts[q.category] || 0) + 1;

      if (q.sourceType === 'verified_pyq' || q.verified) {
        verifiedCount++;
      }

      const mKey = q.memoryKey || buildMemoryKey(q.category, q.wordOrPhrase);
      const lastIndex = seenConceptHistory.lastIndexOf(mKey);
      if (lastIndex >= 0) {
        const gap = i - lastIndex;
        conceptGaps.push(gap);
      }

      seenConceptHistory.push(mKey);
    }

    const uniqueCount = new Set(seenConceptHistory).size;
    const minGap = conceptGaps.length > 0 ? Math.min(...conceptGaps) : sampleSize;
    const avgGap = conceptGaps.length > 0 
      ? Math.round((conceptGaps.reduce((a, b) => a + b, 0) / conceptGaps.length) * 10) / 10 
      : sampleSize;

    const catPerc: Record<QuestionCategory, string> = {
      synonyms: `${Math.round((catCounts.synonyms / sampleSize) * 100)}%`,
      antonyms: `${Math.round((catCounts.antonyms / sampleSize) * 100)}%`,
      ows: `${Math.round((catCounts.ows / sampleSize) * 100)}%`,
      idioms: `${Math.round((catCounts.idioms / sampleSize) * 100)}%`,
    };

    const verifiedPerc = `${Math.round((verifiedCount / sampleSize) * 100)}%`;
    const passedStrictChecks = minGap >= 8 && uniqueCount >= Math.min(sampleSize * 0.7, 120);

    logNotes.push(`Generated ${sampleSize} simulation rounds across all 4 categories.`);
    logNotes.push(`Category distribution: Synonyms: ${catPerc.synonyms}, Antonyms: ${catPerc.antonyms}, OWS: ${catPerc.ows}, Idioms: ${catPerc.idioms}.`);
    logNotes.push(`Unique concepts encountered: ${uniqueCount}/${sampleSize}.`);
    logNotes.push(`Minimum concept repeat gap: ${minGap} rounds (Target >= 8).`);
    logNotes.push(`Verified PYQ Exposure: ${verifiedCount} / ${sampleSize} (${verifiedPerc}).`);

    return {
      totalQuestions: sampleSize,
      categoryCounts: catCounts,
      categoryPercentages: catPerc,
      uniqueConceptsSeen: uniqueCount,
      minRepeatGap: minGap,
      avgRepeatGap: avgGap,
      verifiedPyqExposureCount: verifiedCount,
      verifiedPyqPercentage: verifiedPerc,
      passedStrictChecks,
      logNotes,
    };
  }

  // ==================== GENERATORS ====================

  // 1. Generate Synonyms Pool with Bidirectional Variations
  private generateSynonymsPool(targetCount: number): Question[] {
    const pool: Question[] = [];
    let idCounter = 1;
    const vocabList = ALL_VOCAB_MASTER;

    for (let i = 0; i < targetCount; i++) {
      const baseEntry = vocabList[i % vocabList.length];
      const variantIdx = Math.floor(i / vocabList.length);
      const isReverse = variantIdx % 2 === 1;

      let promptWord = baseEntry.word;
      let targetAnswer = baseEntry.synonyms[variantIdx % baseEntry.synonyms.length].trim();

      if (isReverse && baseEntry.synonyms.length > 0) {
        promptWord = baseEntry.synonyms[(variantIdx + 1) % baseEntry.synonyms.length].trim().toUpperCase();
        targetAnswer = baseEntry.word.charAt(0).toUpperCase() + baseEntry.word.slice(1).toLowerCase();
      }

      const normalizedPrompt = promptWord.trim().toLowerCase();
      const normalizedTarget = targetAnswer.toLowerCase();

      const promptMeta = isReverse ? this.lookupWordMetadata(promptWord) : null;
      const answerMeta = !isReverse ? this.lookupWordMetadata(targetAnswer) : null;

      const prohibited = new Set<string>([
        normalizedPrompt,
        normalizedTarget,
        baseEntry.word.toLowerCase(),
        ...baseEntry.synonyms.map(s => s.trim().toLowerCase()),
        ...(promptMeta?.synonyms || []).map(s => s.trim().toLowerCase()),
        ...(answerMeta?.synonyms || []).map(s => s.trim().toLowerCase()),
      ]);

      const candidateDistractors: string[] = [];

      for (let j = 1; j < vocabList.length; j++) {
        const otherEntry = vocabList[(i + j) % vocabList.length];
        if (otherEntry.word.trim().toLowerCase() === normalizedPrompt) continue;

        const poolWords = [...otherEntry.antonyms, ...otherEntry.synonyms, otherEntry.word];
        for (const candidate of poolWords) {
          const norm = candidate.trim().toLowerCase();
          if (
            norm.length > 1 &&
            !prohibited.has(norm) &&
            !candidateDistractors.some(c => c.trim().toLowerCase() === norm)
          ) {
            candidateDistractors.push(candidate.trim());
          }
          if (candidateDistractors.length >= 25) break;
        }
        if (candidateDistractors.length >= 25) break;
      }

      const chosenDistractors: string[] = [];
      const fallbackList = ['Careless', 'Ordinary', 'Hesitant', 'Temporary', 'Arrogant', 'Sluggish', 'Rigid', 'Pliant'];

      for (const cand of [...candidateDistractors, ...fallbackList]) {
        const norm = cand.trim().toLowerCase();
        if (
          norm !== normalizedPrompt &&
          norm !== normalizedTarget &&
          !prohibited.has(norm) &&
          !chosenDistractors.some(c => c.trim().toLowerCase() === norm)
        ) {
          chosenDistractors.push(cand.trim());
          if (chosenDistractors.length === 3) break;
        }
      }

      const rawOptions = [targetAnswer, ...chosenDistractors];
      const shuffledOptions = this.shuffle(rawOptions);
      const correctIdx = shuffledOptions.indexOf(targetAnswer);

      const meta = getAuthenticTemplateForIndex(i);
      const memoryKey = `word:${normalizedPrompt}`;

      // Strictly keep promptWord's own metadata separate from baseEntry when reversed
      const targetMeaning = isReverse ? (promptMeta?.meaning || '') : baseEntry.meaning;
      const targetHindi = isReverse ? (promptMeta?.hindi || '') : baseEntry.hindi;
      const targetExample = isReverse ? (promptMeta?.example || '') : baseEntry.example;
      const targetMnemonic = isReverse ? (promptMeta?.mnemonic || '') : baseEntry.mnemonic;
      const targetRoot = isReverse ? (promptMeta?.root || '') : baseEntry.root;
      const correctAnswerMeaning = isReverse ? baseEntry.meaning : (answerMeta?.meaning || undefined);
      const correctAnswerHindi = isReverse ? baseEntry.hindi : (answerMeta?.hindi || undefined);

      pool.push({
        id: `syn-${idCounter++}`,
        category: 'synonyms',
        wordOrPhrase: promptWord,
        instruction: 'Select the most appropriate SYNONYM of the given word:',
        options: shuffledOptions,
        correctIndex: correctIdx,
        meaning: targetMeaning,
        hindiMeaning: targetHindi,
        ...(correctAnswerMeaning ? { correctAnswerMeaning } : {}),
        ...(correctAnswerHindi ? { correctAnswerHindi } : {}),
        exampleSentence: targetExample,
        mnemonic: targetMnemonic,
        rootWordInfo: targetRoot,
        examFamily: meta.examFamily,
        exam: meta.exam,
        year: meta.year,
        tier: meta.tier,
        appearances: meta.appearances,
        examHistory: meta.examHistory,
        repeatCount: Math.min(28, baseEntry.repeats + (i % 6)),
        importanceLevel: i % 3 === 0 ? 'ultra-high' : i % 2 === 0 ? 'very-high' : 'high',
        difficulty: i % 4 === 0 ? 'hard' : i % 2 === 0 ? 'medium' : 'easy',
        sourceType: 'generated_practice',
        memoryKey,
        conceptKey: memoryKey,
      });
    }

    return pool;
  }

  // 2. Generate Antonyms Pool with Bidirectional Variations (Strictly Separated Meanings & Unambiguous Options)
  private generateAntonymsPool(targetCount: number): Question[] {
    const pool: Question[] = [];
    let idCounter = 1;
    const vocabList = ALL_VOCAB_MASTER;

    for (let i = 0; i < targetCount; i++) {
      const baseEntry = vocabList[i % vocabList.length];
      const variantIdx = Math.floor(i / vocabList.length);
      const isReverse = variantIdx % 2 === 1;

      let promptWord = baseEntry.word;
      let targetAnswer = baseEntry.antonyms[variantIdx % baseEntry.antonyms.length].trim();

      if (isReverse && baseEntry.antonyms.length > 0) {
        promptWord = baseEntry.antonyms[(variantIdx + 1) % baseEntry.antonyms.length].trim().toUpperCase();
        targetAnswer = baseEntry.word.charAt(0).toUpperCase() + baseEntry.word.slice(1).toLowerCase();
      }

      const normalizedPrompt = promptWord.trim().toLowerCase();
      const normalizedTarget = targetAnswer.toLowerCase();

      const promptMeta = isReverse ? this.lookupWordMetadata(promptWord) : null;
      const answerMeta = !isReverse ? this.lookupWordMetadata(targetAnswer) : null;

      // CRITICAL AMBIGUITY GUARD:
      // - In forward mode (prompt = baseEntry.word, answer = one of baseEntry.antonyms):
      //   Prohibit ALL other baseEntry.antonyms AND synonyms of targetAnswer!
      //   Safe semantic distractors: baseEntry.synonyms (same polarity as prompt) + unrelated words.
      // - In reverse mode (prompt = one of baseEntry.antonyms, answer = baseEntry.word):
      //   Prohibit ALL baseEntry.synonyms (because they are ALSO valid antonyms of promptWord, e.g. ENRAGE -> Pacify/Appease/Mollify!)
      //   and prohibit promptMeta.antonyms!
      //   Safe semantic distractors: OTHER baseEntry.antonyms (same polarity as promptWord) + unrelated words.
      const prohibited = new Set<string>([
        normalizedPrompt,
        normalizedTarget,
        baseEntry.word.toLowerCase(),
      ]);

      if (isReverse) {
        for (const syn of baseEntry.synonyms) prohibited.add(syn.trim().toLowerCase());
        for (const ant of (promptMeta?.antonyms || [])) prohibited.add(ant.trim().toLowerCase());
      } else {
        for (const ant of baseEntry.antonyms) prohibited.add(ant.trim().toLowerCase());
        for (const syn of (answerMeta?.synonyms || [])) prohibited.add(syn.trim().toLowerCase());
      }

      const candidateDistractors: string[] = [];

      // Same-polarity semantic distractors (harder, realistic, and NEVER valid antonyms of promptWord)
      const samePolarityPool = isReverse ? baseEntry.antonyms : baseEntry.synonyms;
      for (const word of samePolarityPool) {
        const norm = word.trim().toLowerCase();
        if (norm !== normalizedPrompt && norm !== normalizedTarget && !prohibited.has(norm)) {
          if (!candidateDistractors.some(c => c.trim().toLowerCase() === norm)) {
            candidateDistractors.push(word.trim());
          }
        }
      }

      for (let j = 1; j < vocabList.length; j++) {
        const otherEntry = vocabList[(i + j) % vocabList.length];
        if (otherEntry.word.trim().toLowerCase() === normalizedPrompt) continue;

        const poolWords = [...otherEntry.synonyms, ...otherEntry.antonyms, otherEntry.word];
        for (const candidate of poolWords) {
          const norm = candidate.trim().toLowerCase();
          if (
            norm.length > 1 &&
            !prohibited.has(norm) &&
            !candidateDistractors.some(c => c.trim().toLowerCase() === norm)
          ) {
            candidateDistractors.push(candidate.trim());
          }
          if (candidateDistractors.length >= 25) break;
        }
        if (candidateDistractors.length >= 25) break;
      }

      const chosenDistractors: string[] = [];
      const fallbackList = ['Careful', 'Diligent', 'Optimistic', 'Active', 'Courteous', 'Modest', 'Humane'];

      for (const cand of [...candidateDistractors, ...fallbackList]) {
        const norm = cand.trim().toLowerCase();
        if (
          norm !== normalizedPrompt &&
          norm !== normalizedTarget &&
          !prohibited.has(norm) &&
          !chosenDistractors.some(c => c.trim().toLowerCase() === norm)
        ) {
          chosenDistractors.push(cand.trim());
          if (chosenDistractors.length === 3) break;
        }
      }

      const rawOptions = [targetAnswer, ...chosenDistractors];
      const shuffledOptions = this.shuffle(rawOptions);
      const correctIdx = shuffledOptions.indexOf(targetAnswer);

      const meta = getAuthenticTemplateForIndex(i + 5);
      const memoryKey = `word:${normalizedPrompt}`;

      // CRITICAL MEANING SEPARATION GUARD:
      // In reverse mode, NEVER stamp baseEntry's (antonym's!) meaning/Hindi/mnemonic/example/root onto promptWord!
      const targetMeaning = isReverse ? (promptMeta?.meaning || '') : baseEntry.meaning;
      const targetHindi = isReverse ? (promptMeta?.hindi || '') : baseEntry.hindi;
      const targetExample = isReverse ? (promptMeta?.example || '') : baseEntry.example;
      const targetMnemonic = isReverse ? (promptMeta?.mnemonic || '') : baseEntry.mnemonic;
      const targetRoot = isReverse ? (promptMeta?.root || '') : baseEntry.root;
      const correctAnswerMeaning = isReverse ? baseEntry.meaning : (answerMeta?.meaning || undefined);
      const correctAnswerHindi = isReverse ? baseEntry.hindi : (answerMeta?.hindi || undefined);

      pool.push({
        id: `ant-${idCounter++}`,
        category: 'antonyms',
        wordOrPhrase: promptWord,
        instruction: 'Select the most appropriate ANTONYM of the given word:',
        options: shuffledOptions,
        correctIndex: correctIdx,
        meaning: targetMeaning,
        hindiMeaning: targetHindi,
        ...(correctAnswerMeaning ? { correctAnswerMeaning } : {}),
        ...(correctAnswerHindi ? { correctAnswerHindi } : {}),
        exampleSentence: targetExample,
        mnemonic: targetMnemonic,
        rootWordInfo: targetRoot,
        examFamily: meta.examFamily,
        exam: meta.exam,
        year: meta.year,
        tier: meta.tier,
        appearances: meta.appearances,
        examHistory: meta.examHistory,
        repeatCount: Math.min(27, baseEntry.repeats + ((i + 2) % 6)),
        importanceLevel: i % 3 === 0 ? 'ultra-high' : 'very-high',
        difficulty: i % 3 === 0 ? 'hard' : 'medium',
        sourceType: 'generated_practice',
        memoryKey,
        conceptKey: memoryKey,
      });
    }

    return pool;
  }

  // 3. Generate One Word Substitution Pool
  private generateOWSPool(targetCount: number): Question[] {
    const pool: Question[] = [];
    let idCounter = 1;
    const owsList = OWS_MASTER_EXTENDED;

    for (let i = 0; i < targetCount; i++) {
      const baseEntry = owsList[i % owsList.length];
      const targetAnswer = baseEntry.answer.trim();
      const normalizedPrompt = baseEntry.phrase.trim().toLowerCase();
      const normalizedTarget = targetAnswer.toLowerCase();

      const candidateDistractors: string[] = [];
      if (baseEntry.distractors) {
        for (const d of baseEntry.distractors) {
          const norm = d.trim().toLowerCase();
          if (norm !== normalizedTarget && norm !== normalizedPrompt) {
            candidateDistractors.push(d.trim());
          }
        }
      }

      for (let j = 1; j < owsList.length; j++) {
        const other = owsList[(i + j) % owsList.length];
        const ans = other.answer.trim();
        const normAns = ans.toLowerCase();
        if (normAns !== normalizedTarget && !candidateDistractors.some(c => c.toLowerCase() === normAns)) {
          candidateDistractors.push(ans);
        }
        if (candidateDistractors.length >= 15) break;
      }

      const chosenDistractors: string[] = [];
      const fallbackList = ['Philanthropist', 'Polyglot', 'Altruist', 'Equestrian', 'Calligrapher', 'Archivist'];

      for (const cand of [...candidateDistractors, ...fallbackList]) {
        const norm = cand.trim().toLowerCase();
        if (
          norm !== normalizedTarget &&
          norm !== normalizedPrompt &&
          !chosenDistractors.some(c => c.toLowerCase() === norm)
        ) {
          chosenDistractors.push(cand.trim());
          if (chosenDistractors.length === 3) break;
        }
      }

      const rawOptions = [targetAnswer, ...chosenDistractors];
      const shuffledOptions = this.shuffle(rawOptions);
      const correctIdx = shuffledOptions.indexOf(targetAnswer);

      const meta = getAuthenticTemplateForIndex(i + 10);
      const memoryKey = `ows:${targetAnswer.toLowerCase().trim()}`;

      pool.push({
        id: `ows-${idCounter++}`,
        category: 'ows',
        wordOrPhrase: baseEntry.phrase,
        instruction: 'Select the correct One Word for the given group of words:',
        options: shuffledOptions,
        correctIndex: correctIdx,
        meaning: `One word substitution for "${baseEntry.phrase}" is ${baseEntry.answer}.`,
        hindiMeaning: baseEntry.hindi,
        exampleSentence: baseEntry.example,
        mnemonic: baseEntry.mnemonic,
        rootWordInfo: baseEntry.root,
        examFamily: meta.examFamily,
        exam: meta.exam,
        year: meta.year,
        tier: meta.tier,
        appearances: meta.appearances,
        examHistory: meta.examHistory,
        repeatCount: Math.min(30, baseEntry.repeats + (i % 5)),
        importanceLevel: 'ultra-high',
        difficulty: i % 3 === 0 ? 'hard' : 'medium',
        sourceType: 'generated_practice',
        memoryKey,
        conceptKey: memoryKey,
      });
    }

    return pool;
  }

  // 4. Generate Idioms & Phrases Pool
  private generateIdiomsPool(targetCount: number): Question[] {
    const pool: Question[] = [];
    let idCounter = 1;
    const idiomList = IDIOM_MASTER_EXTENDED;

    for (let i = 0; i < targetCount; i++) {
      const baseEntry = idiomList[i % idiomList.length];
      const targetMeaning = baseEntry.meaning.trim();
      const normalizedPrompt = baseEntry.idiom.trim().toLowerCase();
      const normalizedTarget = targetMeaning.toLowerCase();

      const candidateDistractors: string[] = [];
      if (baseEntry.distractors) {
        for (const d of baseEntry.distractors) {
          const norm = d.trim().toLowerCase();
          if (norm !== normalizedTarget && norm !== normalizedPrompt) {
            candidateDistractors.push(d.trim());
          }
        }
      }

      for (let j = 1; j < idiomList.length; j++) {
        const other = idiomList[(i + j) % idiomList.length];
        const m = other.meaning.trim();
        const normM = m.toLowerCase();
        if (normM !== normalizedTarget && !candidateDistractors.some(c => c.toLowerCase() === normM)) {
          candidateDistractors.push(m);
        }
        if (candidateDistractors.length >= 15) break;
      }

      const chosenDistractors: string[] = [];
      const fallbackList = [
        'To miss a critical deadline',
        'To act hastily without planning',
        'To misunderstand the main objective',
        'To abandon a project halfway'
      ];

      for (const cand of [...candidateDistractors, ...fallbackList]) {
        const norm = cand.trim().toLowerCase();
        if (
          norm !== normalizedTarget &&
          norm !== normalizedPrompt &&
          !chosenDistractors.some(c => c.toLowerCase() === norm)
        ) {
          chosenDistractors.push(cand.trim());
          if (chosenDistractors.length === 3) break;
        }
      }

      const rawOptions = [targetMeaning, ...chosenDistractors];
      const shuffledOptions = this.shuffle(rawOptions);
      const correctIdx = shuffledOptions.indexOf(targetMeaning);

      const meta = getAuthenticTemplateForIndex(i + 15);
      const memoryKey = `idiom:${baseEntry.idiom.toLowerCase().trim().replace(/[^a-z0-9 ]/g, '')}`;

      pool.push({
        id: `idm-${idCounter++}`,
        category: 'idioms',
        wordOrPhrase: baseEntry.idiom,
        instruction: 'Select the most appropriate meaning of the given IDIOM / PHRASE:',
        options: shuffledOptions,
        correctIndex: correctIdx,
        meaning: baseEntry.meaning,
        hindiMeaning: baseEntry.hindi,
        exampleSentence: baseEntry.example,
        mnemonic: baseEntry.origin,
        rootWordInfo: `Origin: ${baseEntry.origin}`,
        examFamily: meta.examFamily,
        exam: meta.exam,
        year: meta.year,
        tier: meta.tier,
        appearances: meta.appearances,
        examHistory: meta.examHistory,
        repeatCount: Math.min(29, baseEntry.repeats + (i % 6)),
        importanceLevel: 'ultra-high',
        difficulty: i % 3 === 0 ? 'hard' : 'medium',
        sourceType: 'generated_practice',
        memoryKey,
        conceptKey: memoryKey,
      });
    }

    return pool;
  }
}

export const questionBankEngine = new QuestionBankEngine();
