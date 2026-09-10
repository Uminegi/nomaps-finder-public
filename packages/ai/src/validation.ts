import { z } from 'zod';
import { EventTypeSchema, type EventType } from '@nomaps/domain';

/**
 * Strict Structured Output schema for AI generation.
 * Any additional keys (e.g. venue, price, title, schedule) are strictly rejected.
 */
export const GeneratedMetadataOutputSchema = z
  .object({
    summary: z.string(),
    keywords: z.array(z.string()),
    event_types: z.array(EventTypeSchema),
  })
  .strict();

export type GeneratedMetadataOutput = z.infer<typeof GeneratedMetadataOutputSchema>;

export interface ValidationIssue {
  field: 'summary' | 'keywords' | 'event_types';
  code: string;
  message: string;
}

export interface ValidationResult {
  isValid: boolean;
  issues: ValidationIssue[];
}

const RECOMMENDATION_PATTERN =
  /(?:おすすめ|向いてい|是非|ぜひ|参加してみて|必見|注目|ご参加ください|お見逃しなく)/;
const URL_PATTERN = /(?:https?:\/\/|www\.)/i;
const MARKDOWN_HEADING_OR_LIST_PATTERN = /^(?:#{1,6}\s+|[-*+]\s+|\d+\.\s+)/m;

/**
 * Counts sentences in Japanese text intelligently without falsely splitting
 * question marks or exclamation marks inside quotations/titles.
 */
export function countJapaneseSentences(text: string): number {
  const trimmed = text.trim();
  if (!trimmed) return 0;

  // 1. Mask quotations and parentheses to avoid splitting titles like 『...？』 or 「...！」
  let masked = trimmed
    .replace(/「[^」]*」/g, (m) => '■'.repeat(m.length))
    .replace(/『[^』]*』/g, (m) => '■'.repeat(m.length))
    .replace(/（[^）]*）/g, (m) => '■'.repeat(m.length))
    .replace(/\([^\)]*\)/g, (m) => '■'.repeat(m.length))
    .replace(/"[^"]*"/g, (m) => '■'.repeat(m.length));

  // 2. Split by standard sentence terminators (periods, trailing newlines, or sentence-level ?/!)
  const sentences = masked
    .split(/(?:[。]+|[！？!?]+(?:\s+|$)|(?:\r?\n)+)/)
    .map((s) => s.trim())
    .filter((s) => s.length > 0);

  return sentences.length;
}

export interface ValidationOptions {
  /**
   * When true, allows 1 to 2 sentences for concise short sources (<= 100 characters)
   * to avoid artificial padding or hallucination.
   */
  allowShortSourceSummary?: boolean;
}

/**
 * Performs strict, deterministic validation on the raw generated metadata.
 */
export function validateGeneratedMetadata(
  data: GeneratedMetadataOutput,
  options?: ValidationOptions
): ValidationResult {
  const issues: ValidationIssue[] = [];

  // 1. Summary validation
  const summaryTrimmed = (data.summary || '').trim();
  if (!summaryTrimmed) {
    issues.push({
      field: 'summary',
      code: 'EMPTY_SUMMARY',
      message: 'Summary must be non-empty.',
    });
  } else {
    if (summaryTrimmed.length < 25) {
      issues.push({
        field: 'summary',
        code: 'SUMMARY_TOO_SHORT',
        message: `Summary length (${summaryTrimmed.length}) is below 25 characters.`,
      });
    }
    if (summaryTrimmed.length > 450) {
      issues.push({
        field: 'summary',
        code: 'SUMMARY_TOO_LONG',
        message: `Summary length (${summaryTrimmed.length}) exceeds 450 characters.`,
      });
    }

    const sentenceCount = countJapaneseSentences(summaryTrimmed);
    if (options?.allowShortSourceSummary) {
      if (sentenceCount < 1 || sentenceCount > 2) {
        issues.push({
          field: 'summary',
          code: 'INVALID_SENTENCE_COUNT',
          message: `Summary has ${sentenceCount} sentences; expected 1 to 2 sentences for short source.`,
        });
      }
    } else {
      if (sentenceCount < 2 || sentenceCount > 3) {
        issues.push({
          field: 'summary',
          code: 'INVALID_SENTENCE_COUNT',
          message: `Summary has ${sentenceCount} sentences; expected 2 to 3 sentences.`,
        });
      }
    }

    if (URL_PATTERN.test(summaryTrimmed)) {
      issues.push({
        field: 'summary',
        code: 'SUMMARY_CONTAINS_URL',
        message: 'Summary must not contain URLs.',
      });
    }

    if (MARKDOWN_HEADING_OR_LIST_PATTERN.test(summaryTrimmed)) {
      issues.push({
        field: 'summary',
        code: 'SUMMARY_CONTAINS_MARKDOWN',
        message: 'Summary must not contain Markdown headings or list markers.',
      });
    }

    if (RECOMMENDATION_PATTERN.test(summaryTrimmed)) {
      issues.push({
        field: 'summary',
        code: 'SUMMARY_CONTAINS_RECOMMENDATION',
        message: 'Summary must not contain recommendation or persuasive phrases.',
      });
    }
  }

  // 2. Keywords validation
  const rawKeywords = data.keywords ?? [];
  if (!Array.isArray(rawKeywords) || rawKeywords.length < 3 || rawKeywords.length > 5) {
    issues.push({
      field: 'keywords',
      code: 'INVALID_KEYWORD_COUNT',
      message: `Keywords count is ${rawKeywords?.length}; expected 3 to 5 keywords.`,
    });
  } else {
    const trimmedKeywords = rawKeywords.map((k) => (typeof k === 'string' ? k.trim() : ''));
    if (trimmedKeywords.some((k) => !k)) {
      issues.push({
        field: 'keywords',
        code: 'EMPTY_KEYWORD',
        message: 'All keywords must be non-empty after trimming.',
      });
    }

    const uniqueKeywords = new Set(trimmedKeywords.map((k) => k.toLowerCase()));
    if (uniqueKeywords.size !== trimmedKeywords.length) {
      issues.push({
        field: 'keywords',
        code: 'DUPLICATE_KEYWORDS',
        message: 'Keywords must not contain duplicates.',
      });
    }

    if (trimmedKeywords.some((k) => k.length > 64)) {
      issues.push({
        field: 'keywords',
        code: 'KEYWORD_TOO_LONG',
        message: 'Keywords must not exceed 64 characters each.',
      });
    }
  }

  // 3. Event types validation
  const rawEventTypes = data.event_types ?? [];
  if (!Array.isArray(rawEventTypes) || rawEventTypes.length === 0) {
    issues.push({
      field: 'event_types',
      code: 'EMPTY_EVENT_TYPES',
      message: 'Event types must contain at least 1 type.',
    });
  } else {
    const allowedTypes = new Set<EventType>([
      'SESSION',
      'EXHIBITION',
      'PARTICIPATORY',
      'NETWORKING',
      'OTHER',
    ]);
    const invalid = rawEventTypes.filter((t) => !allowedTypes.has(t));
    if (invalid.length > 0) {
      issues.push({
        field: 'event_types',
        code: 'INVALID_EVENT_TYPE_ENUM',
        message: `Invalid event type values: ${invalid.join(', ')}`,
      });
    }

    const uniqueTypes = new Set(rawEventTypes);
    if (uniqueTypes.size !== rawEventTypes.length) {
      issues.push({
        field: 'event_types',
        code: 'DUPLICATE_EVENT_TYPES',
        message: 'Event types must not contain duplicates.',
      });
    }

    if (uniqueTypes.has('OTHER') && uniqueTypes.size > 1) {
      issues.push({
        field: 'event_types',
        code: 'OTHER_TYPE_EXCLUSIVE_VIOLATION',
        message: '"OTHER" event type cannot be combined with specific event types.',
      });
    }
  }

  return {
    isValid: issues.length === 0,
    issues,
  };
}
