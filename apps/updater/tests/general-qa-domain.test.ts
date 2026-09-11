import { describe, expect, it } from 'vitest';
import {
  canApplySearchContextResponse,
  applySearchContextTransition,
  decideSearchContextTransition,
  isEventDetailReferenceQuery,
  type ActiveSearchContext,
  type ParsedUserQuery,
} from '@nomaps/domain';

const parsedQuery: ParsedUserQuery = {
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
  participation: { is_free_required: false, evidence: null },
  raw_query: 'AI',
  fallback_used: false,
};

const emptyContext: ActiveSearchContext = {
  turnId: 'turn-2',
  rawQuery: '存在しない条件',
  parsedQuery: { ...parsedQuery, raw_query: '存在しない条件' },
  acceptedEventIds: [],
  lastAction: 'NEW_SEARCH',
  version: 'v1',
};

describe('Event Detail Reference Guard', () => {
  it.each([
    'このイベントはいくら？',
    'そのイベントはどこ？',
    'さっきのイベントは何時ですか',
    '前の2番はどこ？',
    '前の2番に近いイベントを探して',
    '2つ目の参加方法は？',
  ])('blocks unresolved event reference: %s', (query) => {
    expect(isEventDetailReferenceQuery(query)).toBe(true);
  });

  it.each(['NoMapsとは？', 'パスポートとは？', 'AI関連のイベントを探して'])(
    'does not block general or discovery query: %s',
    (query) => expect(isEventDetailReferenceQuery(query)).toBe(false)
  );
});

describe('ActiveSearchContext transition', () => {
  it.each(['SUCCESS', 'EMPTY_RESULTS'])('replaces context for completed search status %s', (status) => {
    expect(
      decideSearchContextTransition({
        parserStatus: 'PARSER_OK',
        searchStatus: status,
        contextAction: 'NEW_SEARCH',
        nextContext: emptyContext,
      })
    ).toEqual({ effect: 'REPLACE', context: emptyContext });
  });

  it.each([
    ['GENERAL_INFORMATION', 'GENERAL_INFORMATION_NOT_IMPLEMENTED', undefined],
    ['UNSUPPORTED', 'UNSUPPORTED_QUERY', undefined],
    ['PARSER_OK', 'SUCCESS', 'AMBIGUOUS_FOLLOW_UP'],
    ['PARSER_FALLBACK', 'SUCCESS', 'NEW_SEARCH'],
    ['PARSER_FALLBACK', 'EMPTY_RESULTS', 'NEW_SEARCH'],
    ['PARSER_OK', 'ERROR', 'NEW_SEARCH'],
  ] as const)('preserves context for non-search/error %s %s', (parserStatus, status, action) => {
    expect(
      decideSearchContextTransition({
        parserStatus,
        searchStatus: status,
        contextAction: action,
        nextContext: emptyContext,
      })
    ).toEqual({ effect: 'PRESERVE' });
  });

  it('preserves the last valid event search across General Q&A and ambiguous turns', () => {
    const previous: ActiveSearchContext = {
      ...emptyContext,
      turnId: 'turn-ai',
      rawQuery: 'AI関連',
      parsedQuery,
      acceptedEventIds: ['11111111-1111-1111-1111-111111111111'],
    };
    const afterGeneral = applySearchContextTransition(previous, { effect: 'PRESERVE' });
    const afterAmbiguous = applySearchContextTransition(afterGeneral, { effect: 'PRESERVE' });
    expect(afterAmbiguous).toEqual(previous);
  });

  it('replaces the parsed query for a valid zero-result search', () => {
    const result = applySearchContextTransition(null, {
      effect: 'REPLACE',
      context: emptyContext,
    });
    expect(result?.parsedQuery.raw_query).toBe('存在しない条件');
    expect(result?.acceptedEventIds).toEqual([]);
  });
});

describe('turnId and request sequence guard', () => {
  it('accepts only matching, non-stale REPLACE responses with context', () => {
    expect(
      canApplySearchContextResponse({
        responseTurnId: 'turn-2',
        expectedTurnId: 'turn-2',
        responseSequence: 2,
        lastAppliedSequence: 1,
        effect: 'REPLACE',
        hasContext: true,
      })
    ).toBe(true);
  });

  it.each([
    ['turn-old', 'turn-new', 2, 1, 'REPLACE', true],
    ['turn-new', 'turn-new', 1, 2, 'REPLACE', true],
    ['turn-new', 'turn-new', 2, 1, 'PRESERVE', true],
    ['turn-new', 'turn-new', 2, 1, 'REPLACE', false],
  ] as const)('rejects mismatched, stale, preserve, or context-free responses', (responseTurnId, expectedTurnId, responseSequence, lastAppliedSequence, effect, hasContext) => {
    expect(
      canApplySearchContextResponse({
        responseTurnId,
        expectedTurnId,
        responseSequence,
        lastAppliedSequence,
        effect,
        hasContext,
      })
    ).toBe(false);
  });
});
