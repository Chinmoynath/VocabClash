import { Question } from './index';

export type QualityStatus = 'valid' | 'missing_enrichment' | 'suspicious' | 'critical';

export type QualityIssueCode =
  | 'TARGET_EQUALS_OPTION'
  | 'DUPLICATE_OPTIONS'
  | 'INVALID_CORRECT_ANSWER'
  | 'MALFORMED_OPTIONS'
  | 'SUSPICIOUS_CATEGORY_MISMATCH'
  | 'QUESTION_TEXT_AS_OPTION'
  | 'DUPLICATE_QUESTION'
  | 'USER_REPORTED'
  // Systematic enrichment & semantic quality checks
  | 'ANTONYM_MEANING_DUPLICATED'
  | 'TARGET_ANSWER_MEANING_MISMATCH'
  | 'TARGET_MEANING_MISSING'
  | 'HINDI_MEANING_MISSING'
  | 'PLACEHOLDER_DEFINITION'
  | 'OPTION_MEANING_MISSING'
  | 'MIXED_TARGET_ANSWER_DEFINITION'
  | 'MNEMONIC_WORD_MISMATCH'
  | 'EXAMPLE_WORD_MISMATCH'
  | 'ETYMOLOGY_WORD_MISMATCH'
  | 'POTENTIALLY_AMBIGUOUS_ANSWER';

export interface QualityIssueDetail {
  code: QualityIssueCode;
  severity: 'missing_enrichment' | 'suspicious' | 'critical';
  title: string;
  description: string;
  offendingValues?: string[];
  needsHumanReview?: boolean;
}

export interface QuestionQualityResult {
  questionId: string;
  status: QualityStatus;
  issues: QualityIssueDetail[];
  scannedAt: number;
  manuallyVerified?: boolean;
  isHidden?: boolean;
}

export interface UserQuestionReport {
  reportId: string;
  questionId: string;
  category?: string;
  wordOrPhrase?: string;
  reason: string;
  notes?: string;
  userEmail?: string;
  userName?: string;
  reportedAt: number;
  status: 'open' | 'reviewed' | 'dismissed' | 'resolved';
  questionData?: Question;
}

export interface QualityAuditStats {
  totalScanned: number;
  validCount: number;
  missingEnrichmentCount: number;
  suspiciousCount: number;
  criticalCount: number;
  reportedCount: number;
  manuallyVerifiedCount: number;
  hiddenCount: number;
  byCategory: Record<string, { total: number; critical: number; suspicious: number; missingEnrichment: number; verified: number }>;
  byIssueCode: Record<string, number>;
  lastScannedAt: number | null;
}
