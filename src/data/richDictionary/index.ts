import {
  RICH_OWS_DICTIONARY,
  RICH_IDIOM_OPTION_DICTIONARY,
  type RichVocabEntry,
  type RichIdiomOptionEntry,
} from './owsAndIdioms';
import { RICH_VOCAB_PART_1 } from './vocabPart1';
import { RICH_VOCAB_PART_2 } from './vocabPart2';
import { RICH_VOCAB_PART_3 } from './vocabPart3';
import { RICH_VOCAB_PART_4 } from './vocabPart4';
import { RICH_VOCAB_PART_5 } from './vocabPart5';
import { RICH_VOCAB_PART_6 } from './vocabPart6';

export type { RichVocabEntry, RichIdiomOptionEntry };

function normalizeDictKey(str: string): string {
  if (!str) return '';
  return str
    .trim()
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]/g, '');
}

const RAW_VOCAB_MERGED: Record<string, RichVocabEntry> = {
  ...RICH_VOCAB_PART_1,
  ...RICH_VOCAB_PART_2,
  ...RICH_VOCAB_PART_3,
  ...RICH_VOCAB_PART_4,
  ...RICH_VOCAB_PART_5,
  ...RICH_VOCAB_PART_6,
  ...RICH_OWS_DICTIONARY,
};

const NORMALIZED_VOCAB_INDEX = new Map<string, RichVocabEntry>();
for (const [k, v] of Object.entries(RAW_VOCAB_MERGED)) {
  const lower = k.trim().toLowerCase();
  if (lower) NORMALIZED_VOCAB_INDEX.set(lower, v);
  const norm = normalizeDictKey(k);
  if (norm && !NORMALIZED_VOCAB_INDEX.has(norm)) {
    NORMALIZED_VOCAB_INDEX.set(norm, v);
  }
}

const NORMALIZED_IDIOM_OPTION_INDEX = new Map<string, RichIdiomOptionEntry>();
for (const [k, v] of Object.entries(RICH_IDIOM_OPTION_DICTIONARY)) {
  const lower = k.trim().toLowerCase();
  if (lower) NORMALIZED_IDIOM_OPTION_INDEX.set(lower, v);
  const norm = normalizeDictKey(k);
  if (norm && !NORMALIZED_IDIOM_OPTION_INDEX.has(norm)) {
    NORMALIZED_IDIOM_OPTION_INDEX.set(norm, v);
  }
}

/**
 * O(1) lookup for extended rich vocabulary & OWS entries (English, Hindi, Mnemonic Hook, Etymology Root, Example).
 * Supports exact lowercase, punctuation/accent-normalized, and safe singular forms.
 */
export function lookupExtendedVocabEntry(word: string): RichVocabEntry | null {
  if (!word) return null;
  const rawLower = word.trim().toLowerCase();
  const direct = NORMALIZED_VOCAB_INDEX.get(rawLower);
  if (direct) return direct;

  const clean = normalizeDictKey(rawLower);
  if (!clean) return null;

  const byNorm = NORMALIZED_VOCAB_INDEX.get(clean);
  if (byNorm) return byNorm;

  // Safe simple singular fallback (e.g. "harangues" -> "harangue")
  if (clean.length >= 6 && clean.endsWith('s') && !clean.endsWith('ss') && !clean.endsWith('us') && !clean.endsWith('is')) {
    const singular = clean.slice(0, -1);
    const bySingular = NORMALIZED_VOCAB_INDEX.get(singular);
    if (bySingular) return bySingular;
  }

  return null;
}

/**
 * O(1) lookup for extended Idiom option phrases (English explanation, Hindi translation, and Option Hook).
 */
export function lookupExtendedIdiomOption(phrase: string): RichIdiomOptionEntry | null {
  if (!phrase) return null;
  const rawLower = phrase.trim().toLowerCase();
  const direct = NORMALIZED_IDIOM_OPTION_INDEX.get(rawLower);
  if (direct) return direct;

  const clean = normalizeDictKey(rawLower);
  if (!clean) return null;
  return NORMALIZED_IDIOM_OPTION_INDEX.get(clean) || null;
}
