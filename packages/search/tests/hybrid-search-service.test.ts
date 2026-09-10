import { describe, it, expect, vi } from 'vitest';
import type { NomapsDatabase } from '@nomaps/db';
import type { EmbeddingProvider } from '@nomaps/ai';
import { MockQueryParserService } from '@nomaps/ai';
import { searchEventsHybrid } from '../src/hybrid-search-service';

// Mock DB dependencies
vi.mock('@nomaps/db', async () => {
  const actual = await vi.importActual<any>('@nomaps/db');
  return {
    ...actual,
    findNearestEventEmbeddings: vi.fn(),
  };
});

import { findNearestEventEmbeddings } from '@nomaps/db';

describe('packages/search Hybrid Search Service', () => {
  const mockEmbeddingProvider: EmbeddingProvider = {
    provider: 'openai',
    model: 'text-embedding-3-small',
    dimensions: 1536,
    embed: vi.fn().mockResolvedValue({
      embedding: new Array(1536).fill(0.01),
      tokens: 15,
    }),
  };

  const createMockDb = (eventRows: any[] = []): NomapsDatabase => {
    return {
      select: vi.fn().mockReturnValue({
        from: vi.fn().mockReturnValue({
          leftJoin: vi.fn().mockReturnValue({
            where: vi.fn().mockResolvedValue(eventRows),
          }),
        }),
      }),
    } as unknown as NomapsDatabase;
  };

  it('safely handles GENERAL_INFORMATION intent without calling DB search or query embedding', async () => {
    const mockDb = createMockDb();
    const queryParser = new MockQueryParserService(() => ({
      intent: 'GENERAL_INFORMATION',
      topics: ['パスポート'],
      categories: [],
      event_types: [],
      temporal: {
        has_explicit_constraint: false,
        target_dates: [],
        daypart: 'NONE',
        time_relation: 'NONE',
        allow_past: false,
      },
      participation: { is_free_required: false },
      raw_query: 'NoMapsのパスポートって何？',
      fallback_used: false,
    }));

    const result = await searchEventsHybrid(mockDb, {
      query: 'NoMapsのパスポートって何？',
      embeddingProvider: mockEmbeddingProvider,
      queryParser,
    });

    expect(result.status).toBe('GENERAL_INFORMATION_NOT_IMPLEMENTED');
    expect(result.parserStatus).toBe('GENERAL_INFORMATION');
    expect(result.hits).toHaveLength(0);
    expect(result.totalCandidatesAfterFilter).toBe(0);
    expect(mockEmbeddingProvider.embed).not.toHaveBeenCalled();
    expect(result.debugMetadata.constraintsApplied).toBe(false);
  });

  it('safely handles UNSUPPORTED intent without calling DB search or query embedding', async () => {
    const mockDb = createMockDb();
    const queryParser = new MockQueryParserService(() => ({
      intent: 'UNSUPPORTED',
      topics: ['ゲームソフト'],
      categories: [],
      event_types: [],
      temporal: {
        has_explicit_constraint: false,
        target_dates: [],
        daypart: 'NONE',
        time_relation: 'NONE',
        allow_past: false,
      },
      participation: { is_free_required: false },
      raw_query: 'ゲームソフトを買いたい',
      fallback_used: false,
    }));

    const result = await searchEventsHybrid(mockDb, {
      query: 'ゲームソフトを買いたい',
      embeddingProvider: mockEmbeddingProvider,
      queryParser,
    });

    expect(result.status).toBe('UNSUPPORTED_QUERY');
    expect(result.parserStatus).toBe('UNSUPPORTED');
    expect(result.hits).toHaveLength(0);
    expect(result.totalCandidatesAfterFilter).toBe(0);
    expect(mockEmbeddingProvider.embed).not.toHaveBeenCalled();
    expect(result.debugMetadata.constraintsApplied).toBe(false);
  });

  it('sets PARSER_FALLBACK and debug metadata when parser fails or fallback is triggered', async () => {
    vi.mocked(findNearestEventEmbeddings).mockResolvedValueOnce([
      {
        eventId: 'event-fallback-1',
        similarity: 0.88,
        searchDocumentVersion: 'event-search-v1',
      },
    ]);

    const mockEventRow = {
      events: {
        id: 'event-fallback-1',
        title: 'テストフォールバックイベント',
        officialCategories: ['CONFERENCE'],
        officialFormatTags: [],
        scheduleKind: 'SINGLE_DAY_TIMED',
        scheduleStartDate: '2026-09-25',
        scheduleEndDate: '2026-09-25',
        scheduleStartTime: '15:00',
        scheduleEndTime: '17:00',
        scheduleStartDateRaw: '9/25',
        scheduleEndDateRaw: '9/25',
        scheduleStartTimeRaw: '15:00',
        scheduleEndTimeRaw: '17:00',
        scheduleTimezone: 'Asia/Tokyo',
        scheduleStartAt: new Date('2026-09-25T15:00:00+09:00'),
        scheduleEndAt: new Date('2026-09-25T17:00:00+09:00'),
        venueName: '札幌市交流プラザ',
        venueAddress: null,
        venueRoom: null,
        participationDisplayPattern: 'FREE',
        participationRawLabel: '無料',
        participationPriceRows: null,
        officialDescription: 'フォールバック検索のテストです。',
        generatedSummary: 'フォールバック要約',
        extractedKeywords: ['テスト'],
        generatedEventTypes: ['CONFERENCE'],
        sourceUrl: 'https://example.com/fallback',
        validationResult: 'VALID',
        visibility: 'PUBLISHED',
      },
      event_overrides: null,
    };

    const mockDb = createMockDb([mockEventRow]);

    // Query parser that throws an error
    const throwingParser = {
      parse: vi.fn().mockRejectedValue(new Error('OpenAI API timeout')),
    };

    const result = await searchEventsHybrid(mockDb, {
      query: '9月25日のイベント',
      now: new Date('2026-09-25T14:30:00+09:00'),
      embeddingProvider: mockEmbeddingProvider,
      queryParser: throwingParser,
    });

    expect(result.parserStatus).toBe('PARSER_FALLBACK');
    expect(result.debugMetadata.fallbackUsed).toBe(true);
    expect(result.debugMetadata.constraintsApplied).toBe(false);
    expect(result.debugMetadata.fallbackReason).toContain('OpenAI API timeout');
    expect(result.status).toBe('SUCCESS');
    expect(result.hits.length).toBeGreaterThan(0);
    expect(result.hits[0].fallbackUsed).toBe(true);
  });
});
