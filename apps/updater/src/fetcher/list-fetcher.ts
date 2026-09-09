import * as cheerio from 'cheerio';
import type { ParsedProgramListItem } from '@nomaps/domain';
import { parseProgramListPage } from '../parser/list-parser';
import { validateNoMapsUrl, type UrlValidationOptions } from './url-validator';

export type ListFetchErrorCode =
  | 'INVALID_URL'
  | 'REDIRECT_DISALLOWED'
  | 'REDIRECT_LOOP'
  | 'HTTP_ERROR'
  | 'INVALID_CONTENT_TYPE'
  | 'MISSING_LIST_ITEMS'
  | 'PARSE_ERROR'
  | 'TIMEOUT'
  | 'NETWORK_ERROR';

export class ListFetchError extends Error {
  constructor(
    message: string,
    public readonly code: ListFetchErrorCode,
    public readonly details?: {
      httpStatus?: number;
      url?: string;
      retryAfter?: string | null;
      cause?: unknown;
    }
  ) {
    super(`ListFetchError [${code}]: ${message}`);
    this.name = 'ListFetchError';
  }
}

export interface ListFetchOptions extends UrlValidationOptions {
  fetchFn?: typeof fetch;
  timeoutMs?: number;
  maxRedirects?: number;
}

export interface FetchedListPageResult {
  requested_url: string;
  final_url: string;
  http_status: number;
  content_type: string;
  fetched_at: string;
  html: string;
  items: ParsedProgramListItem[];
  total_count: number;
}

export const DEFAULT_LIST_URL = 'https://no-maps.jp/2026/program';
export const DEFAULT_LIST_TIMEOUT_MS = 15_000;
export const DEFAULT_LIST_MAX_REDIRECTS = 5;

/**
 * Safely fetches and validates the NoMaps program list page.
 *
 * Invariants:
 * - Allowed origin only (https://no-maps.jp)
 * - Credentials prohibited
 * - Finite timeout using AbortController
 * - Validates redirects
 * - Confirms HTTP 200 and text/html media type
 * - Does NOT require article.detail_page
 * - Verifies presence of li.page_program_item
 * - Verifies parseProgramListPage success
 */
export async function fetchProgramListPage(
  listingUrl: string = DEFAULT_LIST_URL,
  options: ListFetchOptions = {}
): Promise<FetchedListPageResult> {
  const fetchImpl = options.fetchFn ?? fetch;
  const timeoutMs = options.timeoutMs ?? DEFAULT_LIST_TIMEOUT_MS;
  const maxRedirects = options.maxRedirects ?? DEFAULT_LIST_MAX_REDIRECTS;

  // 1. Initial URL validation
  const initialValidation = validateNoMapsUrl(listingUrl, options);
  if (!initialValidation.valid) {
    throw new ListFetchError(
      `Invalid listing URL: ${initialValidation.reason} (${listingUrl})`,
      'INVALID_URL',
      { url: listingUrl }
    );
  }

  let currentUrl = listingUrl;
  let redirectCount = 0;
  const visitedUrls = new Set<string>([currentUrl]);

  while (true) {
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), timeoutMs);

    let response: Response;
    try {
      response = await fetchImpl(currentUrl, {
        method: 'GET',
        redirect: 'manual',
        headers: {
          Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
          'User-Agent': 'NoMapsFinderBot/1.0 (+https://no-maps.jp)',
        },
        signal: controller.signal,
      });
    } catch (err: unknown) {
      clearTimeout(timeoutId);
      if (err instanceof Error && err.name === 'AbortError') {
        throw new ListFetchError(
          `Listing fetch timed out after ${timeoutMs}ms for ${currentUrl}`,
          'TIMEOUT',
          { url: currentUrl, cause: err }
        );
      }
      throw new ListFetchError(
        `Network error while fetching listing ${currentUrl}: ${
          err instanceof Error ? err.message : String(err)
        }`,
        'NETWORK_ERROR',
        { url: currentUrl, cause: err }
      );
    } finally {
      clearTimeout(timeoutId);
    }

    // 2. Handle HTTP Redirects (301, 302, 303, 307, 308)
    if (
      response.status === 301 ||
      response.status === 302 ||
      response.status === 303 ||
      response.status === 307 ||
      response.status === 308
    ) {
      redirectCount++;
      if (redirectCount > maxRedirects) {
        throw new ListFetchError(
          `Exceeded maximum redirect limit (${maxRedirects}) starting from ${listingUrl}`,
          'REDIRECT_LOOP',
          { url: currentUrl, httpStatus: response.status }
        );
      }

      const locationHeader = response.headers.get('Location');
      if (!locationHeader) {
        throw new ListFetchError(
          `Redirect status ${response.status} returned without Location header at ${currentUrl}`,
          'HTTP_ERROR',
          { url: currentUrl, httpStatus: response.status }
        );
      }

      let nextUrl: string;
      try {
        nextUrl = new URL(locationHeader, currentUrl).href;
      } catch {
        throw new ListFetchError(
          `Invalid redirect Location header: "${locationHeader}" at ${currentUrl}`,
          'REDIRECT_DISALLOWED',
          { url: currentUrl, httpStatus: response.status }
        );
      }

      const redirectValidation = validateNoMapsUrl(nextUrl, options);
      if (!redirectValidation.valid) {
        throw new ListFetchError(
          `Redirect target disallowed: ${redirectValidation.reason} (${nextUrl})`,
          'REDIRECT_DISALLOWED',
          { url: nextUrl, httpStatus: response.status }
        );
      }

      if (visitedUrls.has(nextUrl)) {
        throw new ListFetchError(
          `Circular redirect detected to URL: ${nextUrl}`,
          'REDIRECT_LOOP',
          { url: nextUrl, httpStatus: response.status }
        );
      }

      visitedUrls.add(nextUrl);
      currentUrl = nextUrl;
      continue;
    }

    // 3. Status Validation
    if (response.status !== 200) {
      const retryAfter = response.headers.get('Retry-After');
      throw new ListFetchError(
        `Listing fetch failed with HTTP status ${response.status} for ${currentUrl}`,
        'HTTP_ERROR',
        { url: currentUrl, httpStatus: response.status, retryAfter }
      );
    }

    // 4. Content-Type Validation
    const contentTypeHeader = response.headers.get('Content-Type') || '';
    const mediaType = contentTypeHeader.split(';')[0].trim().toLowerCase();
    if (mediaType !== 'text/html' && mediaType !== 'application/xhtml+xml') {
      throw new ListFetchError(
        `Unexpected Content-Type "${contentTypeHeader}" for ${currentUrl}. Expected text/html.`,
        'INVALID_CONTENT_TYPE',
        { url: currentUrl, httpStatus: response.status }
      );
    }

    // 5. Read body HTML
    const fetchedAt = new Date().toISOString();
    const html = await response.text();

    // 6. Structural verification
    const $ = cheerio.load(html);
    const programItems = $('li.page_program_item');
    if (programItems.length === 0) {
      throw new ListFetchError(
        `Listing page at ${currentUrl} does not contain any li.page_program_item elements.`,
        'MISSING_LIST_ITEMS',
        { url: currentUrl, httpStatus: response.status }
      );
    }

    // 7. Parse items via list-parser
    let items: ParsedProgramListItem[];
    try {
      const parsedList = parseProgramListPage(html);
      items = parsedList.items;
    } catch (err: unknown) {
      throw new ListFetchError(
        `Failed to parse program list page: ${err instanceof Error ? err.message : String(err)}`,
        'PARSE_ERROR',
        { url: currentUrl, cause: err }
      );
    }

    if (items.length === 0) {
      throw new ListFetchError(
        `list-parser returned 0 items from ${currentUrl}`,
        'PARSE_ERROR',
        { url: currentUrl }
      );
    }

    return {
      requested_url: listingUrl,
      final_url: currentUrl,
      http_status: response.status,
      content_type: contentTypeHeader,
      fetched_at: fetchedAt,
      html,
      items,
      total_count: items.length,
    };
  }
}
