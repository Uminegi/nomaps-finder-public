import { describe, it, expect, vi } from 'vitest';
import * as fs from 'node:fs';
import * as path from 'node:path';
import {
  fetchDetailPage,
  DetailFetchError,
  determineCanonicalStatus,
} from '../src/fetcher/detail-fetcher';
import { validateNoMapsUrl } from '../src/fetcher/url-validator';

const FIXTURES_DIR = path.resolve(__dirname, 'fixtures');
const conferenceHtml = fs.readFileSync(
  path.join(FIXTURES_DIR, 'conference-24a1500.html'),
  'utf-8'
);

describe('URL Validator (validateNoMapsUrl)', () => {
  it('allows verified official NoMaps URL', () => {
    const res = validateNoMapsUrl('https://no-maps.jp/program/flight2026/');
    expect(res.valid).toBe(true);
    expect(res.url?.href).toBe('https://no-maps.jp/program/flight2026/');
  });

  it('preserves abnormal path (https/no-mapsjp) without modifying', () => {
    const abnormalUrl = 'https://no-maps.jp/https/no-mapsjp/2026/government/202609221300/';
    const res = validateNoMapsUrl(abnormalUrl);
    expect(res.valid).toBe(true);
    expect(res.url?.href).toBe(abnormalUrl);
  });

  it('rejects scheme other than https', () => {
    const res = validateNoMapsUrl('http://no-maps.jp/program/test/');
    expect(res.valid).toBe(false);
    expect(res.reason).toBe('DISALLOWED_SCHEME');
  });

  it('rejects non-standard port', () => {
    const res = validateNoMapsUrl('https://no-maps.jp:8443/program/test/');
    expect(res.valid).toBe(false);
    expect(res.reason).toBe('NON_STANDARD_PORT');
  });

  it('rejects unverified subdomains by default (e.g. www.no-maps.jp)', () => {
    const res = validateNoMapsUrl('https://www.no-maps.jp/program/test/');
    expect(res.valid).toBe(false);
    expect(res.reason).toBe('DISALLOWED_ORIGIN');
  });

  it('rejects URLs containing credentials (username/password)', () => {
    const res = validateNoMapsUrl('https://user:pass@no-maps.jp/program/test/');
    expect(res.valid).toBe(false);
    expect(res.reason).toBe('CREDENTIALS_DISALLOWED');
  });

  it('rejects localhost and loopback / private IP addresses', () => {
    expect(validateNoMapsUrl('http://localhost:3000').valid).toBe(false);
    expect(validateNoMapsUrl('https://127.0.0.1/program/').valid).toBe(false);
    expect(validateNoMapsUrl('https://192.168.1.1/program/').valid).toBe(false);
    expect(validateNoMapsUrl('https://10.0.0.1/program/').valid).toBe(false);
  });

  it('supports custom allowedOrigins option', () => {
    const res = validateNoMapsUrl('https://custom.no-maps.jp/program/test/', {
      allowedOrigins: ['https://custom.no-maps.jp'],
    });
    expect(res.valid).toBe(true);
  });
});

describe('determineCanonicalStatus', () => {
  const finalUrl = 'https://no-maps.jp/program/final-page/';
  const discoveredUrl = 'https://no-maps.jp/program/discovered-page/';

  it('returns NONE when canonicalRaw is null or empty', () => {
    expect(determineCanonicalStatus(null, finalUrl, discoveredUrl).status).toBe('NONE');
    expect(determineCanonicalStatus('  ', finalUrl, discoveredUrl).status).toBe('NONE');
  });

  it('returns INVALID when canonicalRaw cannot be parsed as a URL', () => {
    expect(determineCanonicalStatus('http://:invalid', finalUrl, discoveredUrl).status).toBe('INVALID');
  });

  it('returns EXTERNAL_HOST when canonical points to a different host', () => {
    const res = determineCanonicalStatus('https://example.com/other/', finalUrl, discoveredUrl);
    expect(res.status).toBe('EXTERNAL_HOST');
    expect(res.resolvedUrl).toBe('https://example.com/other/');
  });

  it('returns MATCH_FINAL when canonical matches finalUrl (even if discovered matches as well)', () => {
    // Case 1: discovered === final === canonical
    const res1 = determineCanonicalStatus(finalUrl, finalUrl, finalUrl);
    expect(res1.status).toBe('MATCH_FINAL');

    // Case 2: discovered !== final, canonical === final
    const res2 = determineCanonicalStatus(finalUrl, finalUrl, discoveredUrl);
    expect(res2.status).toBe('MATCH_FINAL');
  });

  it('resolves relative URL relative to finalUrl and matches final', () => {
    const res = determineCanonicalStatus('/program/final-page/', finalUrl, discoveredUrl);
    expect(res.status).toBe('MATCH_FINAL');
    expect(res.resolvedUrl).toBe(finalUrl);
  });

  it('returns MATCH_DISCOVERED_ONLY when canonical matches discoveredUrl but differs from finalUrl', () => {
    const res = determineCanonicalStatus(discoveredUrl, finalUrl, discoveredUrl);
    expect(res.status).toBe('MATCH_DISCOVERED_ONLY');
  });

  it('returns SAME_HOST_DIFFERENT when canonical is on no-maps.jp but differs from both', () => {
    const res = determineCanonicalStatus(
      'https://no-maps.jp/program/third-page/',
      finalUrl,
      discoveredUrl
    );
    expect(res.status).toBe('SAME_HOST_DIFFERENT');
    expect(res.resolvedUrl).toBe('https://no-maps.jp/program/third-page/');
  });
});

describe('fetchDetailPage', () => {
  const validUrl =
    'https://no-maps.jp/program/program-channel-acu-room-a/24a1500/';

  it('successfully fetches a valid detail page with text/html; charset=UTF-8', async () => {

    const mockFetch = vi.fn().mockResolvedValue(
      new Response(conferenceHtml, {
        status: 200,
        headers: {
          'content-type': 'text/html; charset=UTF-8',
        },
      })
    );

    const result = await fetchDetailPage(validUrl, { fetchFn: mockFetch });

    expect(result.discovered_detail_url).toBe(validUrl);
    expect(result.requested_url).toBe(validUrl);
    expect(result.final_url).toBe(validUrl);
    expect(result.discovered_detail_url).toBe(result.requested_url);
    expect(result.requested_url).toBe(result.final_url);
    expect(result.http_status).toBe(200);
    expect(result.content_type).toBe('text/html; charset=UTF-8');
    expect(result.html).toContain('名人がAIに敗れて10年');
    expect(result.canonical_status).toBe('MATCH_FINAL');
    expect(!isNaN(Date.parse(result.fetched_at))).toBe(true);
    expect(new Date(result.fetched_at).toISOString()).toBe(result.fetched_at);
  });

  it('fails with INVALID_CONTENT_TYPE when Content-Type header is missing', async () => {
    const mockFetch = vi.fn().mockResolvedValue(
      new Response(conferenceHtml, {
        status: 200,
        // No Content-Type header
      })
    );

    await expect(fetchDetailPage(validUrl, { fetchFn: mockFetch })).rejects.toThrow(
      expect.objectContaining({
        code: 'INVALID_CONTENT_TYPE',
      })
    );
  });

  it('fails with INVALID_CONTENT_TYPE when Content-Type media type is not text/html', async () => {
    const mockFetch = vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ error: 'not html' }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      })
    );

    await expect(fetchDetailPage(validUrl, { fetchFn: mockFetch })).rejects.toThrow(
      expect.objectContaining({
        code: 'INVALID_CONTENT_TYPE',
      })
    );
  });

  it('fails with HTTP_ERROR on 404 Not Found', async () => {
    const mockFetch = vi.fn().mockResolvedValue(
      new Response('Not Found', {
        status: 404,
        headers: { 'content-type': 'text/html' },
      })
    );

    await expect(fetchDetailPage(validUrl, { fetchFn: mockFetch })).rejects.toThrow(
      expect.objectContaining({
        code: 'HTTP_ERROR',
        details: expect.objectContaining({ httpStatus: 404 }),
      })
    );
  });

  it('fails with HTTP_ERROR and preserves Retry-After on 429 Too Many Requests', async () => {
    const mockFetch = vi.fn().mockResolvedValue(
      new Response('Rate Limited', {
        status: 429,
        headers: {
          'content-type': 'text/html',
          'retry-after': '60',
        },
      })
    );

    await expect(fetchDetailPage(validUrl, { fetchFn: mockFetch })).rejects.toThrow(
      expect.objectContaining({
        code: 'HTTP_ERROR',
        details: expect.objectContaining({
          httpStatus: 429,
          retryAfter: '60',
        }),
      })
    );
  });

  it('fails with HTTP_ERROR on 500 Server Error', async () => {
    const mockFetch = vi.fn().mockResolvedValue(
      new Response('Internal Error', {
        status: 500,
        headers: { 'content-type': 'text/html' },
      })
    );

    await expect(fetchDetailPage(validUrl, { fetchFn: mockFetch })).rejects.toThrow(
      expect.objectContaining({
        code: 'HTTP_ERROR',
        details: expect.objectContaining({ httpStatus: 500 }),
      })
    );
  });

  it('correctly follows redirects and distinguishes requested_url vs final_url', async () => {
    const initialUrl = 'https://no-maps.jp/program/old-path/';
    const targetUrl = 'https://no-maps.jp/program/new-path/';

    const mockFetch = vi.fn()
      .mockResolvedValueOnce(
        new Response(null, {
          status: 301,
          headers: { location: targetUrl },
        })
      )
      .mockResolvedValueOnce(
        new Response(conferenceHtml, {
          status: 200,
          headers: { 'content-type': 'text/html' },
        })
      );

    const result = await fetchDetailPage(initialUrl, { fetchFn: mockFetch });

    expect(result.requested_url).toBe(initialUrl);
    expect(result.final_url).toBe(targetUrl);
    expect(result.discovered_detail_url).toBe(initialUrl);
    expect(result.discovered_detail_url).toBe(result.requested_url);
    expect(result.requested_url).not.toBe(result.final_url);
    expect(result.http_status).toBe(200);
    expect(!isNaN(Date.parse(result.fetched_at))).toBe(true);
    expect(new Date(result.fetched_at).toISOString()).toBe(result.fetched_at);
  });

  it('fails with REDIRECT_DISALLOWED when redirect targets an external origin', async () => {
    const mockFetch = vi.fn().mockResolvedValue(
      new Response(null, {
        status: 302,
        headers: { location: 'https://external-malicious.com/phish' },
      })
    );

    await expect(fetchDetailPage(validUrl, { fetchFn: mockFetch })).rejects.toThrow(
      expect.objectContaining({
        code: 'REDIRECT_DISALLOWED',
      })
    );
  });

  it('fails with REDIRECT_LOOP when redirect limit is exceeded or loop detected', async () => {
    const mockFetch = vi.fn()
      .mockResolvedValueOnce(
        new Response(null, {
          status: 302,
          headers: { location: 'https://no-maps.jp/program/loop2/' },
        })
      )
      .mockResolvedValueOnce(
        new Response(null, {
          status: 302,
          headers: { location: 'https://no-maps.jp/program/loop1/' },
        })
      );

    await expect(
      fetchDetailPage('https://no-maps.jp/program/loop1/', { fetchFn: mockFetch })
    ).rejects.toThrow(
      expect.objectContaining({
        code: 'REDIRECT_LOOP',
      })
    );
  });

  it('fails with REDIRECT_DISALLOWED when Location header is missing on 301/302', async () => {
    const mockFetch = vi.fn().mockResolvedValue(
      new Response(null, {
        status: 301,
        // No location header
      })
    );

    await expect(fetchDetailPage(validUrl, { fetchFn: mockFetch })).rejects.toThrow(
      expect.objectContaining({
        code: 'REDIRECT_DISALLOWED',
      })
    );
  });

  it('fails with MISSING_DETAIL_PAGE when 200 OK but article.detail_page is 0 (e.g. redirected to home)', async () => {
    const homeHtml = '<html><body><h1>NoMaps Top Page</h1><div>No article</div></body></html>';
    const mockFetch = vi.fn().mockResolvedValue(
      new Response(homeHtml, {
        status: 200,
        headers: { 'content-type': 'text/html' },
      })
    );

    await expect(fetchDetailPage(validUrl, { fetchFn: mockFetch })).rejects.toThrow(
      expect.objectContaining({
        code: 'MISSING_DETAIL_PAGE',
      })
    );
  });

  it('fails with MULTIPLE_DETAIL_PAGES when 200 OK but article.detail_page is greater than 1', async () => {
    const multiArticleHtml = `
      <html><body>
        <article class="detail_page">Article 1</article>
        <article class="detail_page">Article 2</article>
      </body></html>
    `;
    const mockFetch = vi.fn().mockResolvedValue(
      new Response(multiArticleHtml, {
        status: 200,
        headers: { 'content-type': 'text/html' },
      })
    );

    await expect(fetchDetailPage(validUrl, { fetchFn: mockFetch })).rejects.toThrow(
      expect.objectContaining({
        code: 'MULTIPLE_DETAIL_PAGES',
      })
    );
  });

  it('fails with TIMEOUT when request times out', async () => {
    const mockFetch = vi.fn().mockImplementation((_url, options) => {
      return new Promise((_, reject) => {
        options?.signal?.addEventListener('abort', () => {
          const err = new Error('The operation was aborted');
          err.name = 'AbortError';
          reject(err);
        });
      });
    });

    await expect(
      fetchDetailPage(validUrl, { fetchFn: mockFetch, timeoutMs: 50 })
    ).rejects.toThrow(
      expect.objectContaining({
        code: 'TIMEOUT',
      })
    );
  });

  it('preserves and fetches abnormal URL https/no-mapsjp without guessing', async () => {
    const abnormalUrl = 'https://no-maps.jp/https/no-mapsjp/2026/government/202609221300/';
    const mockFetch = vi.fn().mockResolvedValue(
      new Response(conferenceHtml, {
        status: 200,
        headers: { 'content-type': 'text/html' },
      })
    );

    const result = await fetchDetailPage(abnormalUrl, { fetchFn: mockFetch });
    expect(result.requested_url).toBe(abnormalUrl);
    expect(result.final_url).toBe(abnormalUrl);
    expect(result.discovered_detail_url).toBe(abnormalUrl);
  });
});
