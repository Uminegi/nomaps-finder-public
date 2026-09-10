/**
 * lexical-score.test.ts
 *
 * Unit tests for normalizeText, segmentText, textContainsToken, and computeLexicalScore.
 *
 * Mandatory regression cases per specification:
 *   NO MATCH (False Positive prevention):
 *     AI vs HOKKAIDO, AI vs PAINT, AI vs AIM, AI vs THAI, AI vs SAMURAI, AR vs STAR
 *   MATCH (True Positive maintenance):
 *     AI vs AI時代, AI vs 生成AI, AI vs AIコミュニケーション, AI vs OpenAI
 *   Japanese substring semantics:
 *     理不尽, 著作権, スタートアップ
 */

import { describe, it, expect } from 'vitest';
import {
  normalizeText,
  segmentText,
  textContainsToken,
  computeLexicalScore,
} from '../src/hybrid-search-service';
import type { PublishedEvent } from '@nomaps/domain';

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

/** Minimal PublishedEvent stub. `title` is used as-is (case-preserved) internally. */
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
  it('applies NFKC normalization (fullwidth → ASCII)', () => {
    expect(normalizeText('\uFF21\uFF29')).toBe('ai'); // ＡＩ → ai
  });
  it('trims surrounding whitespace', () => {
    expect(normalizeText('  hello  ')).toBe('hello');
  });
});

// ---------------------------------------------------------------------------
// segmentText — core boundary detection (case-preserved input)
// ---------------------------------------------------------------------------

describe('segmentText — whitespace / punctuation split', () => {
  it('splits on space', () => {
    expect(segmentText('北海道医療大発 AI テック')).toEqual([
      '北海道医療大発', 'AI', 'テック',
    ]);
  });
  it('splits on hyphen', () => {
    expect(segmentText('no-maps')).toEqual(['no', 'maps']);
  });
  it('splits on Japanese punctuation ・', () => {
    const segs = segmentText('AI・VR');
    expect(segs).toContain('AI');
    expect(segs).toContain('VR');
  });
});

describe('segmentText — Latin ↔ Japanese script boundary', () => {
  it('AI時代 → ["AI", "時代"]', () => {
    expect(segmentText('AI時代')).toEqual(['AI', '時代']);
  });
  it('生成AI → ["生成", "AI"]', () => {
    expect(segmentText('生成AI')).toEqual(['生成', 'AI']);
  });
  it('AIコミュニケーション → ["AI", "コミュニケーション"]', () => {
    expect(segmentText('AIコミュニケーション')).toEqual(['AI', 'コミュニケーション']);
  });
  it('理不尽仕事論in北海道 → segments include "理不尽仕事論", "in", "北海道"', () => {
    expect(segmentText('理不尽仕事論in北海道')).toEqual([
      '理不尽仕事論', 'in', '北海道',
    ]);
  });
});

describe('segmentText — CamelCase / acronym boundary', () => {
  it('OpenAI → ["Open", "AI"]  (lowercase→uppercase: n→A)', () => {
    expect(segmentText('OpenAI')).toEqual(['Open', 'AI']);
  });
  it('XMLParser → ["XML", "Parser"]  (upper+upper+lower: LP)', () => {
    expect(segmentText('XMLParser')).toEqual(['XML', 'Parser']);
  });
  it('VRゲーム → ["VR", "ゲーム"]', () => {
    expect(segmentText('VRゲーム')).toEqual(['VR', 'ゲーム']);
  });
});

describe('segmentText — ALL-CAPS words are single segments (no internal boundary)', () => {
  it('HOKKAIDO → ["HOKKAIDO"]', () => {
    expect(segmentText('HOKKAIDO')).toEqual(['HOKKAIDO']);
  });
  it('THAI → ["THAI"]', () => {
    expect(segmentText('THAI')).toEqual(['THAI']);
  });
  it('SAMURAI → ["SAMURAI"]', () => {
    expect(segmentText('SAMURAI')).toEqual(['SAMURAI']);
  });
  it('STAR → ["STAR"]', () => {
    expect(segmentText('STAR')).toEqual(['STAR']);
  });
  it('AIM → ["AIM"]', () => {
    expect(segmentText('AIM')).toEqual(['AIM']);
  });
  it('PAINT → ["PAINT"]', () => {
    expect(segmentText('PAINT')).toEqual(['PAINT']);
  });
});

// ---------------------------------------------------------------------------
// textContainsToken — mandatory False Positive cases (NO MATCH)
// ---------------------------------------------------------------------------

describe('textContainsToken — False Positive prevention (NO MATCH required)', () => {
  // Helper: normalizeText for first arg, raw (NFKC+case-preserved) for third
  function check(raw: string, token: string): boolean {
    return textContainsToken(normalizeText(raw), token, raw.normalize('NFKC'));
  }

  it('AI vs HOKKAIDO: "ai" must NOT match inside all-caps "HOKKAIDO"', () => {
    expect(check('HOKKAIDO', 'ai')).toBe(false);
  });
  it('AI vs PAINT: "ai" must NOT match inside all-caps "PAINT"', () => {
    expect(check('PAINT', 'ai')).toBe(false);
  });
  it('AI vs AIM: "ai" must NOT match inside all-caps "AIM"', () => {
    expect(check('AIM', 'ai')).toBe(false);
  });
  it('AI vs THAI: "ai" must NOT match inside all-caps "THAI"', () => {
    expect(check('THAI', 'ai')).toBe(false);
  });
  it('AI vs SAMURAI: "ai" must NOT match inside all-caps "SAMURAI"', () => {
    expect(check('SAMURAI', 'ai')).toBe(false);
  });
  it('AR vs STAR: "ar" must NOT match inside all-caps "STAR"', () => {
    expect(check('STAR', 'ar')).toBe(false);
  });

  // Additional generalizations (same rule)
  it('VR vs STARDOM (internal): "vr" in "STARDOM" → no match (not a segment)', () => {
    // "STARDOM" → ["STARDOM"], no segment = "vr"
    expect(check('STARDOM', 'vr')).toBe(false);
  });
  it('AR vs "stardom" (lowercase, internal): "ar" → no match', () => {
    // "stardom" all-lowercase → ["stardom"], no segment = "ar" (short-alpha uses segmentation)
    expect(check('stardom', 'ar')).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// textContainsToken — mandatory True Positive cases (MATCH required)
// ---------------------------------------------------------------------------

describe('textContainsToken — True Positive maintenance (MATCH required)', () => {
  function check(raw: string, token: string): boolean {
    return textContainsToken(normalizeText(raw), token, raw.normalize('NFKC'));
  }

  it('AI vs "AI時代": script boundary Latin→Japanese → match', () => {
    expect(check('AI時代', 'ai')).toBe(true);
  });
  it('AI vs "生成AI": script boundary Japanese→Latin → match', () => {
    expect(check('生成AI', 'ai')).toBe(true);
  });
  it('AI vs "AIコミュニケーション": Latin→Katakana script boundary → match', () => {
    expect(check('AIコミュニケーション', 'ai')).toBe(true);
  });
  it('AI vs "OpenAI": camelCase boundary (n→A) creates "AI" segment → match', () => {
    expect(check('OpenAI', 'ai')).toBe(true);
  });
  it('AI vs standalone "AI" (exact)', () => {
    expect(check('AI', 'ai')).toBe(true);
  });
  it('AI vs "北海道医療大発 AI テックの社会実装": space-separated segment → match', () => {
    expect(check('北海道医療大発 AI テックの社会実装', 'ai')).toBe(true);
  });
  it('VR vs "VR体験": script boundary → match', () => {
    expect(check('VR体験', 'vr')).toBe(true);
  });
  it('AR vs "AR空間": script boundary → match', () => {
    expect(check('AR空間', 'ar')).toBe(true);
  });
  it('XR vs "XR技術": script boundary → match', () => {
    expect(check('XR技術', 'xr')).toBe(true);
  });
  it('MR vs "MR活用": script boundary → match', () => {
    expect(check('MR活用', 'mr')).toBe(true);
  });
  it('LLM vs "LLMを活用": script boundary → match', () => {
    expect(check('LLMを活用', 'llm')).toBe(true);
  });
});

// ---------------------------------------------------------------------------
// textContainsToken — Japanese substring semantics (MATCH required)
// ---------------------------------------------------------------------------

describe('textContainsToken — Japanese substring semantics (MATCH required)', () => {
  function check(raw: string, token: string): boolean {
    return textContainsToken(normalizeText(raw), token, raw.normalize('NFKC'));
  }

  it('理不尽 in 理不尽仕事論in北海道 → non-ASCII token → substring → match', () => {
    expect(check('理不尽仕事論in北海道', '理不尽')).toBe(true);
  });
  it('著作権 in AI時代の著作権について考える → match', () => {
    expect(check('AI時代の著作権について考える', '著作権')).toBe(true);
  });
  it('スタートアップ in 地域スタートアップの未来 → match', () => {
    expect(check('地域スタートアップの未来', 'スタートアップ')).toBe(true);
  });
  it('ビジネス in ビジネスモデルの革新 → match', () => {
    expect(check('ビジネスモデルの革新', 'ビジネス')).toBe(true);
  });
});

// ---------------------------------------------------------------------------
// textContainsToken — long ASCII tokens use substring (unchanged semantics)
// ---------------------------------------------------------------------------

describe('textContainsToken — long ASCII tokens keep substring semantics (length > 3)', () => {
  function check(raw: string, token: string): boolean {
    return textContainsToken(normalizeText(raw), token, raw.normalize('NFKC'));
  }

  it('"food" (4 chars) in "seafood" → substring match (long token unchanged)', () => {
    // "food" is 4 chars > SHORT_ALPHA_ASCII_MAX_LEN(3), so uses substring
    expect(check('seafood event', 'food')).toBe(true);
  });
  it('"startup" (7 chars) in "startup event" → substring match', () => {
    expect(check('startup event', 'startup')).toBe(true);
  });
  it('"global" (6 chars) in "global conference" → substring match', () => {
    expect(check('global conference', 'global')).toBe(true);
  });
});

// ---------------------------------------------------------------------------
// computeLexicalScore — all mandatory regression cases
// ---------------------------------------------------------------------------

describe('computeLexicalScore — False Positive prevention (score must be 0 from title alone)', () => {
  it('AI vs HOKKAIDO: score 0', () => {
    expect(computeLexicalScore(makeEvent({ title: 'HOKKAIDO Tech Summit 2026' }), ['ai'])).toBe(0);
  });
  it('AI vs PAINT: score 0', () => {
    expect(computeLexicalScore(makeEvent({ title: 'PAINT Workshop' }), ['ai'])).toBe(0);
  });
  it('AI vs AIM: score 0', () => {
    expect(computeLexicalScore(makeEvent({ title: 'AIM for the Top' }), ['ai'])).toBe(0);
  });
  it('AI vs THAI: score 0', () => {
    expect(computeLexicalScore(makeEvent({ title: 'THAI Startup Meetup' }), ['ai'])).toBe(0);
  });
  it('AI vs SAMURAI: score 0', () => {
    expect(computeLexicalScore(makeEvent({ title: 'SAMURAI Spirit Conference' }), ['ai'])).toBe(0);
  });
  it('AR vs STAR: score 0', () => {
    expect(computeLexicalScore(makeEvent({ title: 'STAR Event' }), ['ar'])).toBe(0);
  });
  it('Live FP case — "FUz HOKKAIDO.EXE 3×3シュート体験": score 0', () => {
    expect(computeLexicalScore(makeEvent({ title: 'FUz HOKKAIDO.EXE 3×3シュート体験' }), ['ai'])).toBe(0);
  });
});

describe('computeLexicalScore — True Positive maintenance (score 0.8 from title)', () => {
  it('AI vs "AI時代のビジネスイノベーション": score 0.8', () => {
    expect(computeLexicalScore(makeEvent({ title: 'AI時代のビジネスイノベーション' }), ['ai'])).toBe(0.8);
  });
  it('AI vs "生成AIで変わる未来": score 0.8', () => {
    expect(computeLexicalScore(makeEvent({ title: '生成AIで変わる未来' }), ['ai'])).toBe(0.8);
  });
  it('AI vs "AIコミュニケーション入門": score 0.8', () => {
    expect(computeLexicalScore(makeEvent({ title: 'AIコミュニケーション入門' }), ['ai'])).toBe(0.8);
  });
  it('AI vs "OpenAIの最新動向": score 0.8', () => {
    expect(computeLexicalScore(makeEvent({ title: 'OpenAIの最新動向' }), ['ai'])).toBe(0.8);
  });
  it('AI vs "北海道医療大発 AI テックの社会実装": score 0.8', () => {
    expect(computeLexicalScore(makeEvent({ title: '北海道医療大発 AI テックの社会実装' }), ['ai'])).toBe(0.8);
  });
});

describe('computeLexicalScore — Japanese substring regression (score 0.8)', () => {
  it('理不尽 in 理不尽仕事論in北海道 → score 0.8', () => {
    expect(computeLexicalScore(makeEvent({ title: '理不尽仕事論in北海道' }), ['理不尽'])).toBe(0.8);
  });
  it('著作権 in AI時代の著作権について考える → score 0.8', () => {
    expect(computeLexicalScore(makeEvent({ title: 'AI時代の著作権について考える' }), ['著作権'])).toBe(0.8);
  });
  it('スタートアップ in 地域スタートアップの未来 → score 0.8', () => {
    expect(computeLexicalScore(makeEvent({ title: '地域スタートアップの未来' }), ['スタートアップ'])).toBe(0.8);
  });
});

describe('computeLexicalScore — keyword / category / type exact-list (unchanged)', () => {
  it('AI via keyword "ai" → score 0.6 even if title is "HOKKAIDO"', () => {
    expect(computeLexicalScore(makeEvent({ title: 'HOKKAIDO summit', keywords: ['ai'] }), ['ai'])).toBe(0.6);
  });
  it('AI via category "ai" → score 0.5', () => {
    expect(computeLexicalScore(makeEvent({ title: 'HOKKAIDO summit', official_categories: ['ai'] }), ['ai'])).toBe(0.5);
  });
  it('AI via event_type "ai" → score 0.4', () => {
    expect(computeLexicalScore(makeEvent({ title: 'HOKKAIDO summit', event_types: ['ai'] }), ['ai'])).toBe(0.4);
  });
});

describe('computeLexicalScore — summary matching', () => {
  it('AI in summary "AI を活用した取り組み" → score 0.3', () => {
    expect(computeLexicalScore(makeEvent({ title: 'summit', summary: 'AI を活用した取り組み' }), ['ai'])).toBe(0.3);
  });
  it('AI in summary "生成AIの活用事例" → score 0.3', () => {
    expect(computeLexicalScore(makeEvent({ title: 'summit', summary: '生成AIの活用事例を紹介' }), ['ai'])).toBe(0.3);
  });
  it('AI in summary "OpenAI について" → score 0.3', () => {
    expect(computeLexicalScore(makeEvent({ title: 'summit', summary: 'OpenAI について解説' }), ['ai'])).toBe(0.3);
  });
  it('AI in all-caps "HOKKAIDOAI" → score 0 (no segment match)', () => {
    // "HOKKAIDOAI" as all-caps → single segment "HOKKAIDOAI" ≠ "ai"
    expect(computeLexicalScore(makeEvent({ title: 'summit', summary: 'HOKKAIDOAI session' }), ['ai'])).toBe(0);
  });
});

describe('computeLexicalScore — edge cases', () => {
  it('returns 0 for empty queryTokens', () => {
    expect(computeLexicalScore(makeEvent({ title: 'AIイベント' }), [])).toBe(0);
  });
  it('skips single-character tokens (< 2 chars)', () => {
    expect(computeLexicalScore(makeEvent({ title: 'A Event' }), ['a'])).toBe(0);
  });
  it('title exact match → score 1.0', () => {
    expect(computeLexicalScore(makeEvent({ title: 'AI' }), ['ai'])).toBe(1.0);
  });
});
