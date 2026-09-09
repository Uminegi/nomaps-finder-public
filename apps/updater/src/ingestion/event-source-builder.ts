import { randomUUID } from 'node:crypto';
import * as cheerio from 'cheerio';
import {
  type ParsedProgramListItem,
  type FetchedDetailPageResult,
  type ParsedProgramDetail,
  type EventSourceCandidate,
  EventSourceCandidateSchema,
} from '@nomaps/domain';
import {
  sha256,
  normalizeDescription,
  computeSourceFieldHashes,
} from './hash';

export class EventSourceBuilderError extends Error {
  constructor(
    message: string,
    public readonly reason:
      | 'URL_MISMATCH'
      | 'DETAIL_HTML_MISMATCH'
      | 'SCHEMA_VALIDATION_ERROR',
    public readonly details?: unknown
  ) {
    super(`EventSourceBuilderError [${reason}]: ${message}`);
    this.name = 'EventSourceBuilderError';
  }
}

export interface BuildEventSourceCandidateInput {
  listItem: ParsedProgramListItem;
  fetched: FetchedDetailPageResult;
  detail: ParsedProgramDetail;
  options?: {
    id?: string;
    sourceKind?: string;
    editionYear?: number;
    discoveredFromUrl?: string;
    lastParsedAt?: string;
  };
}

/**
 * Combines parsed list item, fetched HTTP detail page result, and parsed detail page
 * into a verified EventSourceCandidate.
 *
 * Rules:
 * 1. listItem.discovered_detail_url must strictly match fetched.discovered_detail_url.
 * 2. fetched.html must correspond to the detail object (verifies title against HTML).
 * 3. detail.title is strictly adopted as the official event title.
 *    Any mismatch with listItem.list_title is ignored and does NOT overwrite detail.title.
 * 4. official_url is determined as fetched.final_url (verified origin & detail_page structure).
 *    Never rewritten by canonical or heuristic URL guessing.
 * 5. Tags and categories originate strictly from listItem (official_tags_raw, official_categories, official_format_tags).
 * 6. Content fields originate strictly from detail.
 */
export function buildEventSourceCandidate(
  input: BuildEventSourceCandidateInput
): EventSourceCandidate {
  const { listItem, fetched, detail, options } = input;

  // 1. Validate that list item and fetched result point to the exact same discovered URL
  if (listItem.discovered_detail_url !== fetched.discovered_detail_url) {
    throw new EventSourceBuilderError(
      `Discovered detail URL mismatch between list item ("${listItem.discovered_detail_url}") and fetch result ("${fetched.discovered_detail_url}")`,
      'URL_MISMATCH',
      {
        listItemDiscoveredUrl: listItem.discovered_detail_url,
        fetchedDiscoveredUrl: fetched.discovered_detail_url,
      }
    );
  }

  // 2. Prevent accidental cross-wiring of detail and fetched.html
  // Verify that the title in detail matches the h2.pg_ttl in fetched.html
  const $ = cheerio.load(fetched.html);
  const htmlTitle = $('article.detail_page h2.pg_ttl').first().text().trim();
  if (htmlTitle && htmlTitle !== detail.title) {
    throw new EventSourceBuilderError(
      `Detail title ("${detail.title}") does not match h2.pg_ttl in fetched HTML ("${htmlTitle}")`,
      'DETAIL_HTML_MISMATCH',
      { detailTitle: detail.title, htmlTitle }
    );
  }

  // 3. Compute deterministic hashes
  const rawHtmlHash = sha256(fetched.html);
  const normalizedDescHash = sha256(normalizeDescription(detail.official_description));
  const sourceHashes = computeSourceFieldHashes({
    title: detail.title,
    official_tags_raw: listItem.raw_tags,
    official_categories: listItem.official_categories,
    official_format_tags: listItem.official_format_tags,
    schedule: detail.schedule,
    venue_name: detail.venue_name,
    venue_address: detail.venue_address,
    venue_url: detail.venue_url,
    participation_raw: detail.participation_raw,
    official_description: detail.official_description,
    raw_html: fetched.html,
  });

  const now = new Date().toISOString();

  // 4. Construct candidate entity
  // Official URL is strictly the verified final_url
  const candidate: EventSourceCandidate = {
    id: options?.id ?? randomUUID(),
    source_kind: options?.sourceKind ?? 'nomaps_official',
    edition_year: options?.editionYear ?? 2026,
    official_url: fetched.final_url,
    discovered_from_url: options?.discoveredFromUrl ?? 'https://no-maps.jp/2026/program',
    discovered_detail_url: listItem.discovered_detail_url,
    requested_url: fetched.requested_url,
    final_url: fetched.final_url,
    canonical_url_raw: fetched.canonical_url_raw,
    canonical_status: fetched.canonical_status,

    // Official data
    title: detail.title, // Strict adoption of detail.title
    official_tags_raw: listItem.raw_tags,
    official_categories: listItem.official_categories,
    official_format_tags: listItem.official_format_tags,
    schedule: detail.schedule,
    venue_name: detail.venue_name,
    venue_address: detail.venue_address,
    venue_url: detail.venue_url,
    participation_raw: detail.participation_raw,
    official_description: detail.official_description,

    // Hashes
    raw_html_hash: rawHtmlHash,
    normalized_description_hash: normalizedDescHash,
    source_hashes: sourceHashes,

    // Timestamps
    fetched_at: fetched.fetched_at,
    last_parsed_at: options?.lastParsedAt ?? now,
  };

  const parsed = EventSourceCandidateSchema.safeParse(candidate);
  if (!parsed.success) {
    throw new EventSourceBuilderError(
      `EventSourceCandidate failed schema validation: ${parsed.error.message}`,
      'SCHEMA_VALIDATION_ERROR',
      parsed.error.issues
    );
  }

  return parsed.data;
}
