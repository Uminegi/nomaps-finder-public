import { describe, it, expect } from 'vitest';
import {
  normalizeText,
  tokenizeText,
  computeLexicalScore,
} from '../src/hybrid-search-service';
import type { PublishedEvent } from '@nomaps/domain';

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

/** Minimal PublishedEvent stub for lexical score tests. */
function makeEvent(overrides: Partial<{
  title: string;
  summary: string;
  keywords: string[];
  official_categories: string[];
  event_types: string[];
}>): PublishedEvent {
  return {
    event_id: 'test-event',
    title: overrides.title ?? 'テストイベント',
    summary: overrides.summary ?? '',
    keywords: overrides.keywords ?? [],
    official_categories: overrides.official_categories ?? [],
    event_types: overrides.event_types ?? [],
    schedule_kind: 'SINGLE_DAY_TIMED',
    start_date: '2026-09-25',
    end_date: '2026-09-25',
    start_time: '10:00',
    end_time: '12:00',
    venue_name: '会場',
    source_url: 'https://example.com/test',
    participation_display_pattern: 'FREE',
    participation_raw_label: '無料',
    participation_canonical: [],
    canonical_participations: [],
  } as unknown as PublishedEvent;
}

// ---------------------------------------------------------------------------
// normalizeText
// ---------------------------------------------------------------------------

describe('normalizeText', () => {
  it('converts to lowercase', () => {
    expect(normalizeText('AI')).toBe('ai');
  });

  it('applies NFKC normalization', () => {
    // Fullwidth 'Ａ' (U+FF21) should become 'a' after NFKC + lowercase
    expect(normalizeText('\uFF21\uFF29')).toBe('ai');
  });

  it('trims whitespace', () => {
    expect(normalizeText('  hello  ')).toBe('hello');
  });
});

// ---------------------------------------------------------------------------
// tokenizeText
// ---------------------------------------------------------------------------

describe('tokenizeText', () => {
  it('splits on space boundaries', () => {
    expect(tokenizeText('北海道医療大発 ai テックの社会実装')).toEqual([
      '北海道医療大発',
      'ai',
      'テックの社会実装',
    ]);
  });

  it('treats "hokkaido" as a single token — "ai" is NOT a word token inside it', () => {
    const tokens = tokenizeText('hokkaido');
    expect(tokens).toEqual(['hokkaido']);
    expect(tokens).not.toContain('ai');
  });

  it('splits on hyphen and punctuation', () => {
    const tokens = tokenizeText('no-maps 2026');
    expect(tokens).toContain('no');
    expect(tokens).toContain('maps');
    expect(tokens).toContain('2026');
  });

  it('handles Japanese punctuation as separator', () => {
    const tokens = tokenizeText('aiテック・活用');
    // "aiテック" and "活用" should be separate tokens
    expect(tokens.length).toBeGreaterThanOrEqual(1);
    expect(tokens).not.toContain('ai'); // "ai" alone is NOT a standalone token here
  });

  it('returns empty array for empty string', () => {
    expect(tokenizeText('')).toEqual([]);
  });
});

// ---------------------------------------------------------------------------
// computeLexicalScore — regression test for AI vs HOKKAIDO false positive
// ---------------------------------------------------------------------------

describe('computeLexicalScore — word-boundary matching', () => {
  /**
   * REGRESSION: Query token "ai" must NOT score against "hokkaido" or any
   * title where "ai" appears only as a substring inside a longer word.
   *
   * This was reported as a live False Positive: "北海道医療大発 AI テックの社会実装"
   * was getting lexicalScore 0.8 for the query "AI" because "hokkaido" contains "ai"
   * as a substring.  The event title here uses a Latin transliteration for clarity.
   */
  it('does NOT match "ai" inside "hokkaido" (title substring false positive)', () => {
    const event = makeEvent({ title: 'hokkaido tech summit 2026' });
    const score = computeLexicalScore(event, ['ai']);
    expect(score).toBe(0);
  });

  it('DOES match "ai" when "ai" is a standalone space-delimited word in the title', () => {
    const event = makeEvent({ title: '北海道医療大発 ai テックの社会実装' });
    const score = computeLexicalScore(event, ['ai']);
    expect(score).toBe(0.8);
  });

  it('DOES match "ai" for exact full-title match', () => {
    const event = makeEvent({ title: 'ai' });
    const score = computeLexicalScore(event, ['ai']);
    expect(score).toBe(1.0);
  });

  it('does NOT match "ai" inside japanese word without spaces (e.g. "aiテック")', () => {
    // "aiテック" is treated as a single atomic token — only "aiテック" as a
    // query token should match it, not bare "ai"
    const event = makeEvent({ title: 'aiテック活用' });
    const score = computeLexicalScore(event, ['ai']);
    // Word tokenization: "aiテック活用" is one token, so "ai" does NOT match
    expect(score).toBe(0);
  });

  it('DOES match keyword "ai" via keyword exact list (score 0.6)', () => {
    const event = makeEvent({ title: 'hokkaido summit', keywords: ['ai'] });
    const score = computeLexicalScore(event, ['ai']);
    expect(score).toBe(0.6);
  });

  it('DOES match category "ai" via category list (score 0.5)', () => {
    const event = makeEvent({ title: 'hokkaido summit', official_categories: ['ai'] });
    const score = computeLexicalScore(event, ['ai']);
    expect(score).toBe(0.5);
  });

  it('DOES match event_type "ai" via type list (score 0.4)', () => {
    const event = makeEvent({ title: 'hokkaido summit', event_types: ['ai'] });
    const score = computeLexicalScore(event, ['ai']);
    expect(score).toBe(0.4);
  });

  it('does NOT match "ai" inside summary word "hokkaidoai"', () => {
    const event = makeEvent({ title: 'summit', summary: 'hokkaidoai session' });
    const score = computeLexicalScore(event, ['ai']);
    expect(score).toBe(0);
  });

  it('DOES match "ai" as standalone word in summary (score 0.3)', () => {
    const event = makeEvent({ title: 'summit', summary: 'ai を活用した取り組み' });
    const score = computeLexicalScore(event, ['ai']);
    expect(score).toBe(0.3);
  });

  it('returns 0 for empty queryTokens', () => {
    const event = makeEvent({ title: 'AIイベント' });
    expect(computeLexicalScore(event, [])).toBe(0);
  });

  it('skips single-character tokens', () => {
    const event = makeEvent({ title: 'a event' });
    expect(computeLexicalScore(event, ['a'])).toBe(0);
  });
});
