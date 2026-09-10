import { createHash } from 'node:crypto';
import type { Schedule } from '@nomaps/domain';

/**
 * Calculates deterministic SHA-256 hex digest of a UTF-8 string.
 */
export function sha256(data: string): string {
  return createHash('sha256').update(data, 'utf8').digest('hex');
}

/**
 * Deterministically serializes a value into a canonical JSON string.
 * - Object keys are sorted lexicographically.
 * - Arrays preserve their original sequence (preserving official document order).
 * - Primitives and nulls are serialized consistently.
 */
export function stableStringify(value: unknown): string {
  if (value === null || typeof value !== 'object') {
    return JSON.stringify(value);
  }

  if (Array.isArray(value)) {
    return `[${value.map((item) => stableStringify(item)).join(',')}]`;
  }

  const obj = value as Record<string, unknown>;
  const sortedKeys = Object.keys(obj).sort();
  const pairs = sortedKeys
    .filter((k) => obj[k] !== undefined)
    .map((k) => `${JSON.stringify(k)}:${stableStringify(obj[k])}`);
  return `{${pairs.join(',')}}`;
}

/**
 * Normalizes official description text without losing semantically important text.
 * - Replaces \r\n and \r with \n.
 * - Normalizes horizontal whitespace (spaces, full-width spaces \u3000, tabs) within lines to a single space.
 * - Trims leading and trailing whitespace from each line.
 * - Collapses runs of 3+ consecutive newlines to 2 newlines (single blank line).
 * - Trims leading and trailing empty lines from the entire text.
 * - Never modifies words, dates, prices, punctuation, or negations.
 */
export function normalizeDescription(text: string | null | undefined): string | null {
  if (!text) return null;

  const normalized = text
    .replace(/\r\n|\r/g, '\n')
    .split('\n')
    .map((line) => line.replace(/[\t \u3000]+/g, ' ').trim())
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();

  return normalized.length > 0 ? normalized : null;
}

export interface SourceFieldHashInputs {
  title: string;
  official_tags_raw: string[];
  official_categories: string[];
  official_format_tags: string[];
  schedule: Schedule;
  venue_name: string;
  venue_address: string | null;
  venue_url: string | null;
  participation_raw: string;
  official_description: string | null;
  raw_html?: string;
}

/**
 * Computes individual SHA-256 digests for key official fields.
 */
export function computeSourceFieldHashes(
  inputs: SourceFieldHashInputs
): Record<string, string> {
  const normalizedDesc = normalizeDescription(inputs.official_description);

  const hashes: Record<string, string> = {
    title: sha256(inputs.title),
    official_tags_raw: sha256(stableStringify(inputs.official_tags_raw)),
    official_categories: sha256(stableStringify(inputs.official_categories)),
    official_format_tags: sha256(stableStringify(inputs.official_format_tags)),
    schedule: sha256(stableStringify(inputs.schedule)),
    venue_name: sha256(inputs.venue_name),
    venue_address: sha256(inputs.venue_address ?? ''),
    venue_url: sha256(inputs.venue_url ?? ''),
    participation_raw: sha256(inputs.participation_raw),
    official_description: sha256(stableStringify(inputs.official_description)),
    normalized_description: sha256(stableStringify(normalizedDesc)),
  };

  if (inputs.raw_html !== undefined) {
    hashes.raw_html = sha256(inputs.raw_html);
  }

  return hashes;
}
