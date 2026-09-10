import { createHash } from 'node:crypto';

export interface EventGenerationInput {
  title: string;
  official_description: string;
  official_categories: string[];
  official_format_tags: string[];
}

/**
 * Deterministically stringifies any object/array/primitive by sorting object keys recursively.
 */
export function stableStringify(value: unknown): string {
  if (value === null || typeof value !== 'object') {
    return JSON.stringify(value);
  }

  if (Array.isArray(value)) {
    return '[' + value.map((item) => stableStringify(item)).join(',') + ']';
  }

  const obj = value as Record<string, unknown>;
  const sortedKeys = Object.keys(obj).sort();
  const entries = sortedKeys.map(
    (k) => `${JSON.stringify(k)}:${stableStringify(obj[k])}`
  );
  return '{' + entries.join(',') + '}';
}

/**
 * Computes deterministic SHA-256 hash from generation input fields.
 * Invariant:
 * - Schedule changes do NOT alter this hash.
 * - Venue changes do NOT alter this hash.
 * - Title, description, categories, or format tags changes DO alter this hash.
 * - Prompt version, provider, model, and generated_at are strictly excluded.
 */
export function computeGenerationInputHash(input: EventGenerationInput): string {
  const payload = {
    title: input.title,
    official_description: input.official_description,
    official_categories: input.official_categories,
    official_format_tags: input.official_format_tags,
  };

  return createHash('sha256')
    .update(stableStringify(payload), 'utf8')
    .digest('hex');
}

/**
 * Computes deterministic SHA-256 hash from exact search document text.
 */
export function computeSearchTextHash(searchText: string): string {
  return createHash('sha256')
    .update(searchText, 'utf8')
    .digest('hex');
}

