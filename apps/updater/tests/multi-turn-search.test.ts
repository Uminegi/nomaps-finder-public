import { describe, it, expect } from 'vitest';
import {
  mergeContextDeterministically,
  createFallbackParsedQuery,
  ensureDeterministicTopicalTerms,
} from '@nomaps/ai';
import {
  buildLexicalQueryTokens,
  evaluateHardConstraints,
  isTopicalSearchQuery,
  normalizeText,
} from '@nomaps/search';
import {
  ClientSearchContextSchema,
  decideSearchContextTransition,
  type ActiveSearchContext,
  type QueryInterpretationOperation,
  type PublishedEvent,
} from '@nomaps/domain';

describe('Multi-turn Search v1 - Deterministic Context Merger & Logic', () => {
  // Scenario A: AI -> 18時以降
  it('Scenario A: preserves topic "AI" and merges "18時以降" without silent context loss', () => {
    const prevContext: ActiveSearchContext = {
      turnId: 'turn_1',
      rawQuery: 'AI',
      parsedQuery: {
        intent: 'EVENT_DISCOVERY',
        topics: ['AI'],
        categories: [],
        event_types: [],
        temporal: {
          has_explicit_constraint: false,
          target_dates: [],
          daypart: 'NONE',
          time_relation: 'NONE',
          time_window: null,
          allow_past: false,
          evidence: null,
        },
        participation: {
          is_free_required: false,
          evidence: null,
        },
        raw_query: 'AI',
        fallback_used: false,
      },
      acceptedEventIds: ['ev-ai-1', 'ev-ai-2'],
      version: 'v1',
    };

    const operation: QueryInterpretationOperation = {
      context_action: 'ADD_CONSTRAINTS',
      clear_targets: [],
      refine_scope_required: false,
      current_intent: 'EVENT_DISCOVERY',
      current_topics: [], // LLM didn't repeat AI
      current_categories: [],
      current_event_types: [],
      current_temporal: {
        has_explicit_constraint: true,
        target_dates: [],
        daypart: 'NONE',
        time_relation: 'START_AT_OR_AFTER',
        time_window: { start_time: '18:00', end_time: null },
        allow_past: false,
        evidence: '18時以降',
      },
      current_participation: null,
    };

    const res = mergeContextDeterministically(prevContext, operation, '18時以降');

    // 1. Topics must be preserved
    expect(res.mergedParsedQuery.topics).toEqual(['AI']);
    // 2. Temporal constraint must be merged
    expect(res.mergedParsedQuery.temporal.has_explicit_constraint).toBe(true);
    expect(res.mergedParsedQuery.temporal.time_relation).toBe('START_AT_OR_AFTER');
    expect(res.mergedParsedQuery.temporal.time_window?.start_time).toBe('18:00');
    // 3. Effective search query must include inherited topic
    expect(res.effectiveQueryText).toBe('AI 18時以降');
    // 4. Not scope-restricted
    expect(res.scopeEventIds).toBeUndefined();
  });

  // Scenario B: 9/25のAI関連 -> やっぱり26日にして
  it('Scenario B: preserves topic "AI" and replaces date 9/25 with 9/26', () => {
    const prevContext: ActiveSearchContext = {
      turnId: 'turn_1',
      rawQuery: '9/25のAI関連',
      parsedQuery: {
        intent: 'EVENT_DISCOVERY',
        topics: ['AI'],
        categories: [],
        event_types: [],
        temporal: {
          has_explicit_constraint: true,
          target_dates: ['2026-09-25'],
          daypart: 'NONE',
          time_relation: 'NONE',
          time_window: null,
          allow_past: false,
          evidence: '9/25',
        },
        participation: {
          is_free_required: false,
          evidence: null,
        },
        raw_query: '9/25のAI関連',
        fallback_used: false,
      },
      acceptedEventIds: ['ev-ai-25'],
      version: 'v1',
    };

    const operation: QueryInterpretationOperation = {
      context_action: 'REPLACE_CONSTRAINTS',
      clear_targets: [],
      refine_scope_required: false,
      current_intent: 'EVENT_DISCOVERY',
      current_topics: [],
      current_categories: [],
      current_event_types: [],
      current_temporal: {
        has_explicit_constraint: true,
        target_dates: ['2026-09-26'],
        daypart: 'NONE',
        time_relation: 'NONE',
        time_window: null,
        allow_past: false,
        evidence: '26日',
      },
      current_participation: null,
    };

    const res = mergeContextDeterministically(prevContext, operation, 'やっぱり26日にして');

    expect(res.mergedParsedQuery.topics).toEqual(['AI']);
    expect(res.mergedParsedQuery.temporal.target_dates).toEqual(['2026-09-26']);
    expect(res.effectiveQueryText).toBe('AI やっぱり26日にして');
  });

  // Scenario C: AI -> 時間は気にしない
  it('Scenario C: clears temporal constraint when user says "時間は気にしない"', () => {
    const prevContext: ActiveSearchContext = {
      turnId: 'turn_1',
      rawQuery: '夕方のAI',
      parsedQuery: {
        intent: 'EVENT_DISCOVERY',
        topics: ['AI'],
        categories: [],
        event_types: [],
        temporal: {
          has_explicit_constraint: true,
          target_dates: [],
          daypart: 'EVENING',
          time_relation: 'OVERLAPS_WINDOW',
          time_window: { start_time: '17:00', end_time: '19:00' },
          allow_past: false,
          evidence: '夕方',
        },
        participation: {
          is_free_required: false,
          evidence: null,
        },
        raw_query: '夕方のAI',
        fallback_used: false,
      },
      acceptedEventIds: ['ev-1'],
      version: 'v1',
    };

    const operation: QueryInterpretationOperation = {
      context_action: 'CLEAR_CONSTRAINTS',
      clear_targets: ['TEMPORAL_TIME'],
      refine_scope_required: false,
      current_intent: 'EVENT_DISCOVERY',
      current_topics: [],
      current_categories: [],
      current_event_types: [],
      current_temporal: null,
      current_participation: null,
    };

    const res = mergeContextDeterministically(prevContext, operation, '時間は気にしない');

    expect(res.mergedParsedQuery.topics).toEqual(['AI']);
    expect(res.mergedParsedQuery.temporal.time_relation).toBe('NONE');
    expect(res.mergedParsedQuery.temporal.time_window).toBeNull();
    expect(res.mergedParsedQuery.temporal.has_explicit_constraint).toBe(false);
  });

  // Scenario D: 9/25のAI -> ところでスタートアップ
  it('Scenario D: completely resets previous context on NEW_SEARCH', () => {
    const prevContext: ActiveSearchContext = {
      turnId: 'turn_1',
      rawQuery: '9/25のAI',
      parsedQuery: {
        intent: 'EVENT_DISCOVERY',
        topics: ['AI'],
        categories: [],
        event_types: [],
        temporal: {
          has_explicit_constraint: true,
          target_dates: ['2026-09-25'],
          daypart: 'NONE',
          time_relation: 'NONE',
          time_window: null,
          allow_past: false,
          evidence: '9/25',
        },
        participation: {
          is_free_required: false,
          evidence: null,
        },
        raw_query: '9/25のAI',
        fallback_used: false,
      },
      acceptedEventIds: ['ev-1'],
      version: 'v1',
    };

    const operation: QueryInterpretationOperation = {
      context_action: 'NEW_SEARCH',
      clear_targets: [],
      refine_scope_required: false,
      current_intent: 'EVENT_DISCOVERY',
      current_topics: ['スタートアップ'],
      current_categories: [{ value: 'STARTUP', strength: 'PREFERENCE', evidence: 'スタートアップ' }],
      current_event_types: [],
      current_temporal: null,
      current_participation: null,
    };

    const res = mergeContextDeterministically(prevContext, operation, 'ところでスタートアップ');

    expect(res.mergedParsedQuery.topics).toEqual(['スタートアップ']);
    expect(res.mergedParsedQuery.categories[0].value).toBe('STARTUP');
    expect(res.mergedParsedQuery.temporal.target_dates).toEqual([]);
    expect(res.mergedParsedQuery.temporal.has_explicit_constraint).toBe(false);
    expect(res.effectiveQueryText).toBe('ところでスタートアップ');
    expect(res.scopeEventIds).toBeUndefined();
  });

  // Scenario E: AI -> この中で無料だけ (REFINE_CURRENT_RESULTS)
  it('Scenario E: restricts scopeEventIds to previous acceptedEventIds on "この中で無料だけ"', () => {
    const prevContext: ActiveSearchContext = {
      turnId: 'turn_1',
      rawQuery: 'AI',
      parsedQuery: {
        intent: 'EVENT_DISCOVERY',
        topics: ['AI'],
        categories: [],
        event_types: [],
        temporal: {
          has_explicit_constraint: false,
          target_dates: [],
          daypart: 'NONE',
          time_relation: 'NONE',
          time_window: null,
          allow_past: false,
          evidence: null,
        },
        participation: {
          is_free_required: false,
          evidence: null,
        },
        raw_query: 'AI',
        fallback_used: false,
      },
      acceptedEventIds: ['8c30685b-beb1-4b3f-8eb6-774bb6dac730', '9a69a7e5-8c2d-422b-8522-45e072cb30dc'],
      version: 'v1',
    };

    const operation: QueryInterpretationOperation = {
      context_action: 'REFINE_CURRENT_RESULTS',
      clear_targets: [],
      refine_scope_required: true,
      current_intent: 'EVENT_DISCOVERY',
      current_topics: [],
      current_categories: [],
      current_event_types: [],
      current_temporal: null,
      current_participation: {
        is_free_required: true,
        evidence: '無料だけ',
      },
    };

    const res = mergeContextDeterministically(prevContext, operation, 'この中で無料だけ');

    expect(res.mergedParsedQuery.topics).toEqual(['AI']);
    expect(res.mergedParsedQuery.participation.is_free_required).toBe(true);
    expect(res.scopeEventIds).toEqual([
      '8c30685b-beb1-4b3f-8eb6-774bb6dac730',
      '9a69a7e5-8c2d-422b-8522-45e072cb30dc',
    ]);
  });

  // Scenario F: 理不尽 -> 他には？ (AMBIGUOUS_FOLLOW_UP)
  it('Scenario F: handles AMBIGUOUS_FOLLOW_UP without altering previous query or crashing', () => {
    const prevContext: ActiveSearchContext = {
      turnId: 'turn_1',
      rawQuery: '理不尽',
      parsedQuery: {
        intent: 'EVENT_DISCOVERY',
        topics: ['理不尽'],
        categories: [],
        event_types: [],
        temporal: {
          has_explicit_constraint: false,
          target_dates: [],
          daypart: 'NONE',
          time_relation: 'NONE',
          time_window: null,
          allow_past: false,
          evidence: null,
        },
        participation: {
          is_free_required: false,
          evidence: null,
        },
        raw_query: '理不尽',
        fallback_used: false,
      },
      acceptedEventIds: ['ev-rihujin-1'],
      version: 'v1',
    };

    const operation: QueryInterpretationOperation = {
      context_action: 'AMBIGUOUS_FOLLOW_UP',
      clear_targets: [],
      refine_scope_required: false,
      current_intent: 'EVENT_DISCOVERY',
      current_topics: [],
      current_categories: [],
      current_event_types: [],
      current_temporal: null,
      current_participation: null,
    };

    const res = mergeContextDeterministically(prevContext, operation, '他には？');

    expect(res.mergedParsedQuery.topics).toEqual(['理不尽']);
    expect(res.effectiveQueryText).toBe('他には？');
    expect(res.scopeEventIds).toBeUndefined();
  });
});

describe('Multi-turn Search v1 - zero-result topical context regression', () => {
  const sportsPreference = {
    value: 'SPORTS' as const,
    strength: 'PREFERENCE' as const,
    evidence: 'スポーツイベント',
  };

  it('normalizes an explicit SPORTS category into a topical term for a new search', () => {
    const parsed = createFallbackParsedQuery('10月31日のスポーツイベント');
    parsed.fallback_used = false;
    parsed.topics = [];
    parsed.categories = [sportsPreference];

    ensureDeterministicTopicalTerms(parsed);

    expect(parsed.topics).toEqual(['スポーツ']);
    expect(isTopicalSearchQuery(parsed)).toBe(true);
  });

  it('keeps sports in parsed and effective queries after EMPTY_RESULTS then replaces only the date', () => {
    const emptyResultContext: ActiveSearchContext = {
      turnId: 'turn-sports-empty',
      rawQuery: '10月31日のスポーツイベント',
      parsedQuery: {
        intent: 'EVENT_DISCOVERY',
        topics: [], // exact pre-fix parser shape: SPORTS preference but omitted topic
        categories: [sportsPreference],
        event_types: [],
        temporal: {
          has_explicit_constraint: true,
          target_dates: ['2026-10-31'],
          daypart: 'NONE',
          time_relation: 'NONE',
          time_window: null,
          allow_past: false,
          evidence: '10月31日',
        },
        participation: { is_free_required: false, evidence: null },
        raw_query: '10月31日のスポーツイベント',
        fallback_used: false,
      },
      acceptedEventIds: [],
      lastAction: 'NEW_SEARCH',
      version: 'v1',
    };
    const emptyTransition = decideSearchContextTransition({
      parserStatus: 'PARSER_OK',
      searchStatus: 'EMPTY_RESULTS',
      contextAction: 'NEW_SEARCH',
      nextContext: emptyResultContext,
    });
    expect(emptyTransition).toEqual({ effect: 'REPLACE', context: emptyResultContext });

    const operation: QueryInterpretationOperation = {
      context_action: 'REPLACE_CONSTRAINTS',
      clear_targets: [],
      refine_scope_required: false,
      current_intent: 'EVENT_DISCOVERY',
      current_topics: [],
      current_categories: [],
      current_event_types: [],
      current_temporal: {
        has_explicit_constraint: true,
        target_dates: ['2026-09-27'],
        daypart: 'NONE',
        time_relation: 'NONE',
        time_window: null,
        allow_past: false,
        evidence: '日付を9月27日に変えて',
      },
      current_participation: null,
    };

    const merged = mergeContextDeterministically(
      emptyResultContext,
      operation,
      '日付を9月27日に変えて'
    );
    const lexicalTokens = buildLexicalQueryTokens(
      merged.effectiveQueryText,
      '日付を9月27日に変えて',
      merged.mergedParsedQuery
    );

    expect(merged.mergedParsedQuery.temporal.target_dates).toEqual(['2026-09-27']);
    expect(merged.mergedParsedQuery.topics).toEqual(['スポーツ']);
    expect(normalizeText(merged.effectiveQueryText)).toContain('スポーツ');
    expect(lexicalTokens).toContain('スポーツ');
    expect(isTopicalSearchQuery(merged.mergedParsedQuery)).toBe(true);
    expect(merged.scopeEventIds).toBeUndefined();
  });
});

describe('Multi-turn Search v1 - Hard Filter Scope & Validation', () => {
  const dummyEvent: PublishedEvent = {
    event_id: '11111111-1111-1111-1111-111111111111',
    title: 'サンプルイベント1',
    official_categories: ['CONFERENCE'],
    event_types: ['SESSION'],
    schedule: {
      start_date_raw: '2026-09-25',
      end_date_raw: '2026-09-25',
      start_time_raw: '10:00',
      end_time_raw: '11:00',
      start_date: '2026-09-25',
      end_date: '2026-09-25',
      start_time: '10:00',
      end_time: '11:00',
      timezone: 'Asia/Tokyo',
      kind: 'SINGLE_DAY_TIMED',
      start_at: '2026-09-25T01:00:00.000Z',
      end_at: '2026-09-25T02:00:00.000Z',
    },
    venue_name: '会場A',
    venue_address: '札幌市',
    venue_url: null,
    summary: '要約',
    keywords: ['AI'],
    participation: {
      raw_label: '無料',
      registration_status: 'NOT_REQUIRED',
      display_pattern: 'FREE',
      price_rows: [],
      note: '無料',
      needs_review: false,
    },
    official_url: 'https://example.com',
    is_visible: true,
  };

  const parsedQuery = createFallbackParsedQuery('test');

  it('passes hard filter when event_id is within scopeEventIds', () => {
    const res = evaluateHardConstraints(
      dummyEvent,
      parsedQuery,
      new Date('2026-09-25T00:00:00Z'),
      'Asia/Tokyo',
      ['11111111-1111-1111-1111-111111111111', '22222222-2222-2222-2222-222222222222']
    );
    expect(res.passed).toBe(true);
    expect(res.matchedHard).toContain('SCOPE_RESTRICTION');
  });

  it('fails hard filter when event_id is NOT within scopeEventIds', () => {
    const res = evaluateHardConstraints(
      dummyEvent,
      parsedQuery,
      new Date('2026-09-25T00:00:00Z'),
      'Asia/Tokyo',
      ['99999999-9999-9999-9999-999999999999']
    );
    expect(res.passed).toBe(false);
  });

  it('fails hard filter if event is not visible even if present in scopeEventIds', () => {
    const hiddenEvent = { ...dummyEvent, is_visible: false };
    const res = evaluateHardConstraints(
      hiddenEvent,
      parsedQuery,
      new Date('2026-09-25T00:00:00Z'),
      'Asia/Tokyo',
      ['11111111-1111-1111-1111-111111111111']
    );
    expect(res.passed).toBe(false);
  });

  it('validates untrusted client search context with ClientSearchContextSchema', () => {
    const valid = {
      turnId: 'turn_123',
      rawQuery: '9/25のAI',
      parsedQuery,
      acceptedEventIds: ['11111111-1111-1111-1111-111111111111'],
      version: 'v1',
    };
    const parsed = ClientSearchContextSchema.safeParse(valid);
    expect(parsed.success).toBe(true);

    // Invalid: not a uuid
    const invalidUuid = {
      ...valid,
      acceptedEventIds: ['not-a-uuid'],
    };
    expect(ClientSearchContextSchema.safeParse(invalidUuid).success).toBe(false);

    // Invalid: excessive items > 50
    const invalidCount = {
      ...valid,
      acceptedEventIds: Array(60).fill('11111111-1111-1111-1111-111111111111'),
    };
    expect(ClientSearchContextSchema.safeParse(invalidCount).success).toBe(false);
  });

  describe('Date & Multi-day Hard Filter Regression', () => {
    const singleDay924: PublishedEvent = {
      ...dummyEvent,
      schedule: {
        ...dummyEvent.schedule,
        kind: 'SINGLE_DAY_TIMED',
        start_date: '2026-09-24',
        end_date: '2026-09-24',
      },
    };

    const singleDay925: PublishedEvent = {
      ...dummyEvent,
      schedule: {
        ...dummyEvent.schedule,
        kind: 'SINGLE_DAY_TIMED',
        start_date: '2026-09-25',
        end_date: '2026-09-25',
      },
    };

    const singleDay926: PublishedEvent = {
      ...dummyEvent,
      schedule: {
        ...dummyEvent.schedule,
        kind: 'SINGLE_DAY_TIMED',
        start_date: '2026-09-26',
        end_date: '2026-09-26',
      },
    };

    const multiDay924to925: PublishedEvent = {
      ...dummyEvent,
      schedule: {
        ...dummyEvent.schedule,
        kind: 'MULTI_DAY_UNVERIFIED',
        start_date: '2026-09-24',
        end_date: '2026-09-25',
      },
    };

    it('9/25 query: rejects single-day 9/24, accepts single-day 9/25, accepts multi-day 9/24-9/25', () => {
      const q925 = {
        ...parsedQuery,
        temporal: {
          ...parsedQuery.temporal,
          has_explicit_constraint: true,
          target_dates: ['2026-09-25'],
        },
      };

      expect(evaluateHardConstraints(singleDay924, q925, new Date('2026-09-01Z'), 'Asia/Tokyo').passed).toBe(false);
      expect(evaluateHardConstraints(singleDay925, q925, new Date('2026-09-01Z'), 'Asia/Tokyo').passed).toBe(true);
      expect(evaluateHardConstraints(multiDay924to925, q925, new Date('2026-09-01Z'), 'Asia/Tokyo').passed).toBe(true);
      expect(evaluateHardConstraints(singleDay926, q925, new Date('2026-09-01Z'), 'Asia/Tokyo').passed).toBe(false);
    });

    it('9/26 query: rejects single-day 9/25 and multi-day 9/24-9/25, accepts single-day 9/26', () => {
      const q926 = {
        ...parsedQuery,
        temporal: {
          ...parsedQuery.temporal,
          has_explicit_constraint: true,
          target_dates: ['2026-09-26'],
        },
      };

      expect(evaluateHardConstraints(singleDay924, q926, new Date('2026-09-01Z'), 'Asia/Tokyo').passed).toBe(false);
      expect(evaluateHardConstraints(singleDay925, q926, new Date('2026-09-01Z'), 'Asia/Tokyo').passed).toBe(false);
      expect(evaluateHardConstraints(multiDay924to925, q926, new Date('2026-09-01Z'), 'Asia/Tokyo').passed).toBe(false);
      expect(evaluateHardConstraints(singleDay926, q926, new Date('2026-09-01Z'), 'Asia/Tokyo').passed).toBe(true);
    });
  });
});
