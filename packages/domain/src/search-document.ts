import type { PublishedEvent } from './index';

export const SEARCH_DOCUMENT_VERSION_V1 = 'event-search-v1';

export interface EmbeddingSpaceIdOptions {
  provider: string;
  model: string;
  dimensions: number;
  documentVersion?: string;
}

/**
 * Builds a deterministic embedding space ID identifying provider, model, dimensions, and search doc version.
 * e.g. "openai:text-embedding-3-small:1536:event-search-v1"
 */
export function buildEmbeddingSpaceId(options: EmbeddingSpaceIdOptions): string {
  const version = options.documentVersion ?? SEARCH_DOCUMENT_VERSION_V1;
  return `${options.provider}:${options.model}:${options.dimensions}:${version}`;
}

export interface EventSearchDocumentInput {
  publishedEvent: PublishedEvent;
  officialFormatTags?: string[];
  officialDescription?: string | null;
  hasher?: (text: string) => string;
}

export interface EventSearchDocument {
  searchText: string;
  searchTextHash?: string;
  version: string;
}

/**
 * Safely removes verified terminal operational boilerplates from event description.
 * Preserves all substantive content and heading text unless matching verified terminal patterns.
 */
export function cleanDescriptionBoilerplate(description: string | null | undefined): string | null {
  if (!description) return null;
  let text = description.trim();
  if (!text) return null;

  // 1. Meetup verified terminal section: "パスポート・チケットの購入について"
  const meetupMarker = text.indexOf('パスポート・チケットの購入について');
  if (meetupMarker !== -1) {
    text = text.slice(0, meetupMarker).trim();
  }

  // 2. CONFERENCE verified terminal notice: "「NoMaps CONFERENCE」へのご参加には「NoMapsパスポート"
  const confMarker = text.indexOf('「NoMaps CONFERENCE」へのご参加には「NoMapsパスポート');
  if (confMarker !== -1) {
    text = text.slice(0, confMarker).trim();
  }

  return text.length > 0 ? text : null;
}

/**
 * Pure deterministic function to construct a searchable document from a PublishedEvent and source text.
 * Strictly adheres to field ordering and omits operational facts (address, dates, prices, ticket URLs).
 */
export function buildEventSearchDocument(input: EventSearchDocumentInput): EventSearchDocument {
  const { publishedEvent, officialFormatTags = [], officialDescription } = input;
  const sections: string[] = [];

  // 1. Title (always present)
  if (publishedEvent.title && publishedEvent.title.trim()) {
    sections.push(`タイトル:\n${publishedEvent.title.trim()}`);
  }

  // 2. Official Categories
  const categories = (publishedEvent.official_categories || [])
    .map(c => c.trim())
    .filter(Boolean);
  if (categories.length > 0) {
    sections.push(`公式カテゴリ:\n${categories.join(', ')}`);
  }

  // 3. Official Format Tags
  const formatTags = officialFormatTags
    .map(t => t.trim())
    .filter(Boolean);
  if (formatTags.length > 0) {
    sections.push(`公式形式タグ:\n${formatTags.join(', ')}`);
  }

  // 4. Published Event Types (from Resolver, NOT raw generated)
  const eventTypes = (publishedEvent.event_types || [])
    .map(t => t.trim())
    .filter(Boolean);
  if (eventTypes.length > 0) {
    sections.push(`イベント形式:\n${eventTypes.join(', ')}`);
  }

  // 5. Published Keywords
  const keywords = (publishedEvent.keywords || [])
    .map(k => k.trim())
    .filter(Boolean);
  if (keywords.length > 0) {
    sections.push(`キーワード:\n${keywords.join(', ')}`);
  }

  // 6. Published Summary
  if (publishedEvent.summary && publishedEvent.summary.trim()) {
    sections.push(`要約:\n${publishedEvent.summary.trim()}`);
  }

  // 7. Cleaned Official Description
  const cleanedDesc = cleanDescriptionBoilerplate(officialDescription);
  if (cleanedDesc) {
    sections.push(`説明:\n${cleanedDesc}`);
  }

  // 8. Venue Name (stored fact, used verbatim: no normalization or abbreviation expansion)
  if (publishedEvent.venue_name && publishedEvent.venue_name.trim()) {
    sections.push(`会場:\n${publishedEvent.venue_name.trim()}`);
  }

  const searchText = sections.join('\n\n');
  const searchTextHash = input.hasher ? input.hasher(searchText) : undefined;

  return {
    searchText,
    searchTextHash,
    version: SEARCH_DOCUMENT_VERSION_V1,
  };
}
