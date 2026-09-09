import { describe, it, expect, vi } from 'vitest';
import * as fs from 'node:fs';
import * as path from 'node:path';
import {
  fetchProgramListPage,
  ListFetchError,
} from '../src/fetcher/list-fetcher';

const FIXTURES_DIR = path.resolve(__dirname, 'fixtures');
const listingHtml = fs.readFileSync(
  path.join(FIXTURES_DIR, 'program-list-2026.html'),
  'utf-8'
);

describe('fetchProgramListPage', () => {
  it('successfully fetches and parses the program list page from a 200 OK response', async () => {
    const mockFetch = vi.fn().mockResolvedValue(
      new Response(listingHtml, {
        status: 200,
        headers: { 'Content-Type': 'text/html; charset=UTF-8' },
      })
    );

    const result = await fetchProgramListPage('https://no-maps.jp/2026/program', {
      fetchFn: mockFetch,
    });

    expect(result.http_status).toBe(200);
    expect(result.content_type).toBe('text/html; charset=UTF-8');
    expect(result.final_url).toBe('https://no-maps.jp/2026/program');
    expect(result.items.length).toBeGreaterThan(0);
    expect(result.total_count).toBe(result.items.length);
  });

  it('rejects invalid or non-whitelisted listing URLs', async () => {
    await expect(
      fetchProgramListPage('https://malicious-site.com/program')
    ).rejects.toThrow(ListFetchError);
  });

  it('throws HTTP_ERROR when listing returns 404 or 500', async () => {
    const mockFetch = vi.fn().mockResolvedValue(
      new Response('Not Found', {
        status: 404,
        headers: { 'Content-Type': 'text/html' },
      })
    );

    await expect(
      fetchProgramListPage('https://no-maps.jp/2026/program', {
        fetchFn: mockFetch,
      })
    ).rejects.toMatchObject({
      code: 'HTTP_ERROR',
      details: { httpStatus: 404 },
    });
  });

  it('throws INVALID_CONTENT_TYPE when response is application/json', async () => {
    const mockFetch = vi.fn().mockResolvedValue(
      new Response('{}', {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      })
    );

    await expect(
      fetchProgramListPage('https://no-maps.jp/2026/program', {
        fetchFn: mockFetch,
      })
    ).rejects.toMatchObject({
      code: 'INVALID_CONTENT_TYPE',
    });
  });

  it('throws MISSING_LIST_ITEMS when HTML contains no li.page_program_item', async () => {
    const mockFetch = vi.fn().mockResolvedValue(
      new Response('<html><body><div>No items here</div></body></html>', {
        status: 200,
        headers: { 'Content-Type': 'text/html' },
      })
    );

    await expect(
      fetchProgramListPage('https://no-maps.jp/2026/program', {
        fetchFn: mockFetch,
      })
    ).rejects.toMatchObject({
      code: 'MISSING_LIST_ITEMS',
    });
  });

  it('throws REDIRECT_DISALLOWED when redirected to a different origin', async () => {
    const mockFetch = vi.fn().mockResolvedValue(
      new Response(null, {
        status: 302,
        headers: { Location: 'https://evil.com/phishing' },
      })
    );

    await expect(
      fetchProgramListPage('https://no-maps.jp/2026/program', {
        fetchFn: mockFetch,
      })
    ).rejects.toMatchObject({
      code: 'REDIRECT_DISALLOWED',
    });
  });

  it('throws REDIRECT_LOOP when circular redirect occurs', async () => {
    const mockFetch = vi.fn().mockResolvedValue(
      new Response(null, {
        status: 301,
        headers: { Location: 'https://no-maps.jp/2026/program' },
      })
    );

    await expect(
      fetchProgramListPage('https://no-maps.jp/2026/program', {
        fetchFn: mockFetch,
      })
    ).rejects.toMatchObject({
      code: 'REDIRECT_LOOP',
    });
  });
});
