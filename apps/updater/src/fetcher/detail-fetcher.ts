import * as cheerio from 'cheerio';
import {
  type FetchedDetailPageResult,
  FetchedDetailPageResultSchema,
  type CanonicalStatus,
} from '@nomaps/domain';
import { validateNoMapsUrl, type UrlValidationOptions } from './url-validator';

export type DetailFetchErrorCode =
  | 'INVALID_URL'
  | 'REDIRECT_DISALLOWED'
  | 'REDIRECT_LOOP'
  | 'HTTP_ERROR'
  | 'INVALID_CONTENT_TYPE'
  | 'MISSING_DETAIL_PAGE'
  | 'MULTIPLE_DETAIL_PAGES'
  | 'TIMEOUT'
  | 'NETWORK_ERROR';

export class DetailFetchError extends Error {
  constructor(
    message: string,
    public readonly code: DetailFetchErrorCode,
    public readonly details?: {
      httpStatus?: number;
      url?: string;
      retryAfter?: string | null;
      cause?: unknown;
    }
  ) {
    super(`DetailFetchError [${code}]: ${message}`);
    this.name = 'DetailFetchError';
  }
}

export interface DetailFetchOptions extends UrlValidationOptions {
  fetchFn?: typeof fetch;
  timeoutMs?: number;
  maxRedirects?: number;
}

export const DEFAULT_TIMEOUT_MS = 10_000;
export const DEFAULT_MAX_REDIRECTS = 5;

/**
 * Resolves and classifies the canonical URL from HTML.
 * Follows the mutually exclusive priority:
 * 1. NONE: link tag does not exist or has empty href
 * 2. INVALID: href cannot be parsed as a URL relative to finalUrl
 * 3. EXTERNAL_HOST: resolved host differs from finalUrl host
 * 4. MATCH_FINAL: resolved href matches final_url (takes precedence even if also matching discovered)
 * 5. MATCH_DISCOVERED_ONLY: resolved href matches discovered_detail_url but differs from final_url
 * 6. SAME_HOST_DIFFERENT: same host but different path/query from both
 */
export function determineCanonicalStatus(
  canonicalRaw: string | null,
  finalUrl: string,
  discoveredUrl: string
): { status: CanonicalStatus; resolvedUrl: string | null } {
  if (!canonicalRaw || canonicalRaw.trim() === '') {
    return { status: 'NONE', resolvedUrl: null };
  }

  let resolved: URL;
  try {
    resolved = new URL(canonicalRaw, finalUrl);
  } catch {
    return { status: 'INVALID', resolvedUrl: null };
  }

  const finalObj = new URL(finalUrl);
  if (resolved.origin !== finalObj.origin) {
    return { status: 'EXTERNAL_HOST', resolvedUrl: resolved.href };
  }

  if (resolved.href === finalUrl) {
    return { status: 'MATCH_FINAL', resolvedUrl: resolved.href };
  }

  if (resolved.href === discoveredUrl) {
    return { status: 'MATCH_DISCOVERED_ONLY', resolvedUrl: resolved.href };
  }

  return { status: 'SAME_HOST_DIFFERENT', resolvedUrl: resolved.href };
}

/**
 * Safely fetches a NoMaps program detail page given a discovered_detail_url.
 *
 * Enforces strict boundary rules:
 * - Validates initial requested URL and all redirect locations against allowlist
 * - Respects HTTP timeout using AbortController
 * - Follows redirects manually up to maxRedirects, distinguishing requested_url vs final_url
 * - Verifies HTTP status 200, Content-Type media type (text/html)
 * - Verifies that article.detail_page is exactly 1 (detects redirects to home/error pages)
 * - Extracts link[rel="canonical"] href as raw value and strictly classifies canonical_status
 * - Never guesses, normalizes, or rewrites the URL strings
 */
export async function fetchDetailPage(
  discoveredDetailUrl: string,
  options?: DetailFetchOptions
): Promise<FetchedDetailPageResult> {
  const fetchFn = options?.fetchFn ?? fetch;
  const timeoutMs = options?.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const maxRedirects = options?.maxRedirects ?? DEFAULT_MAX_REDIRECTS;

  // 1. Initial URL validation
  const validation = validateNoMapsUrl(discoveredDetailUrl, options);
  if (!validation.valid) {
    throw new DetailFetchError(
      `Discovered detail URL validation failed: ${validation.message}`,
      'INVALID_URL',
      { url: discoveredDetailUrl }
    );
  }

  const requestedUrl = discoveredDetailUrl;
  let currentUrl = requestedUrl;
  const visitedUrls = new Set<string>([currentUrl]);
  let redirectCount = 0;
  let response: Response | null = null;

  while (true) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);

    try {
      response = await fetchFn(currentUrl, {
        method: 'GET',
        redirect: 'manual',
        headers: {
          Accept: 'text/html,application/xhtml+xml',
          'User-Agent': 'NoMaps-Finder-Bot/1.0',
        },
        signal: controller.signal,
      });
    } catch (err: any) {
      if (err.name === 'AbortError' || controller.signal.aborted) {
        throw new DetailFetchError(
          `HTTP request timed out after ${timeoutMs}ms: ${currentUrl}`,
          'TIMEOUT',
          { url: currentUrl, cause: err }
        );
      }
      throw new DetailFetchError(
        `Network error while fetching ${currentUrl}: ${err.message}`,
        'NETWORK_ERROR',
        { url: currentUrl, cause: err }
      );
    } finally {
      clearTimeout(timer);
    }

    // Check for HTTP redirect responses (301, 302, 303, 307, 308)
    if (
      response.status === 301 ||
      response.status === 302 ||
      response.status === 303 ||
      response.status === 307 ||
      response.status === 308
    ) {
      redirectCount++;
      if (redirectCount > maxRedirects) {
        throw new DetailFetchError(
          `Exceeded maximum redirect limit (${maxRedirects}) from ${requestedUrl}`,
          'REDIRECT_LOOP',
          { httpStatus: response.status, url: currentUrl }
        );
      }

      const locationHeader = response.headers.get('location');
      if (!locationHeader || locationHeader.trim() === '') {
        throw new DetailFetchError(
          `Redirect response (${response.status}) missing Location header: ${currentUrl}`,
          'REDIRECT_DISALLOWED',
          { httpStatus: response.status, url: currentUrl }
        );
      }

      let nextUrlString: string;
      try {
        nextUrlString = new URL(locationHeader, currentUrl).href;
      } catch {
        throw new DetailFetchError(
          `Invalid redirect Location URL "${locationHeader}" from ${currentUrl}`,
          'REDIRECT_DISALLOWED',
          { httpStatus: response.status, url: currentUrl }
        );
      }

      const nextValidation = validateNoMapsUrl(nextUrlString, options);
      if (!nextValidation.valid) {
        throw new DetailFetchError(
          `Redirect target URL disallowed: ${nextValidation.message}`,
          'REDIRECT_DISALLOWED',
          { httpStatus: response.status, url: nextUrlString }
        );
      }

      if (visitedUrls.has(nextUrlString)) {
        throw new DetailFetchError(
          `Redirect loop detected: ${currentUrl} -> ${nextUrlString}`,
          'REDIRECT_LOOP',
          { httpStatus: response.status, url: nextUrlString }
        );
      }

      visitedUrls.add(nextUrlString);
      currentUrl = nextUrlString;
      continue;
    }

    // Finished redirect chain
    break;
  }

  const finalUrl = currentUrl;
  const httpStatus = response.status;
  const retryAfter = response.headers.get('retry-after');

  // 2. HTTP status check
  if (httpStatus < 200 || httpStatus >= 300) {
    throw new DetailFetchError(
      `HTTP request returned non-2xx status code: ${httpStatus} for ${finalUrl}`,
      'HTTP_ERROR',
      { httpStatus, url: finalUrl, retryAfter }
    );
  }

  // 3. Content-Type check (media type must be text/html)
  const rawContentType = response.headers.get('content-type');
  if (!rawContentType) {
    throw new DetailFetchError(
      `Missing Content-Type header in response from ${finalUrl}`,
      'INVALID_CONTENT_TYPE',
      { httpStatus, url: finalUrl }
    );
  }

  const mediaType = rawContentType.split(';')[0].trim().toLowerCase();
  if (mediaType !== 'text/html') {
    throw new DetailFetchError(
      `Expected Content-Type media type "text/html", but got "${mediaType}" (${rawContentType}) from ${finalUrl}`,
      'INVALID_CONTENT_TYPE',
      { httpStatus, url: finalUrl }
    );
  }

  // 4. Extract HTML text
  const html = await response.text();

  // 5. Verify detail page structure via Cheerio
  const $ = cheerio.load(html);
  const articleCount = $('article.detail_page').length;

  if (articleCount === 0) {
    throw new DetailFetchError(
      `Response from ${finalUrl} is not a valid detail page: expected exactly 1 article.detail_page, found 0.`,
      'MISSING_DETAIL_PAGE',
      { httpStatus, url: finalUrl }
    );
  }

  if (articleCount > 1) {
    throw new DetailFetchError(
      `Response from ${finalUrl} contains multiple (${articleCount}) article.detail_page elements.`,
      'MULTIPLE_DETAIL_PAGES',
      { httpStatus, url: finalUrl }
    );
  }

  // Set fetched_at timestamp only after HTML and article verification succeed
  const fetchedAt = new Date().toISOString();

  // 6. Extract raw canonical and classify status
  const $canonical = $('link[rel="canonical"]').first();
  const canonicalUrlRaw = $canonical.length > 0 ? $canonical.attr('href') ?? null : null;
  const { status: canonicalStatus } = determineCanonicalStatus(
    canonicalUrlRaw,
    finalUrl,
    discoveredDetailUrl
  );

  const result: FetchedDetailPageResult = {
    discovered_detail_url: discoveredDetailUrl,
    requested_url: requestedUrl,
    final_url: finalUrl,
    http_status: httpStatus,
    content_type: rawContentType,
    html,
    canonical_url_raw: canonicalUrlRaw,
    canonical_status: canonicalStatus,
    fetched_at: fetchedAt,
  };

  // Final schema validation
  const validationResult = FetchedDetailPageResultSchema.safeParse(result);
  if (!validationResult.success) {
    throw new DetailFetchError(
      `FetchedDetailPageResult failed schema validation: ${validationResult.error.message}`,
      'NETWORK_ERROR',
      { url: finalUrl, cause: validationResult.error.issues }
    );
  }

  return validationResult.data;
}
