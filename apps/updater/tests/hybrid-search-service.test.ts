import { describe, it, expect, vi } from 'vitest';
import type { NomapsDatabase } from '@nomaps/db';
import type { EmbeddingProvider } from '@nomaps/ai';
import { MockQueryParserService } from '@nomaps/ai';
import { searchEventsHybrid } from '../src/search/hybrid-search-service';

// Mock DB dependencies
vi.mock('@nomaps/db', async () => {
  const actual = await vi.importActual<any>('@nomaps/db');
  return {
    ...actual,
    findNearestEventEmbeddings: vi.fn(),
  };
});

import { findNearestEventEmbeddings } from '@nomaps/db';

describe('Hybrid Search Application Service', () => {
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

  it('safely handles GENERAL_INFORMATION intent without calling DB search', async () => {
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
    expect(result.hits).toHaveLength(0);
    expect(result.totalCandidatesAfterFilter).toBe(0);
    expect(mockEmbeddingProvider.embed).not.toHaveBeenCalled();
  });

  it('returns EMPTY_RESULTS when all candidates are eliminated by hard filter (no unwarranted relaxation)', async () => {
    vi.mocked(findNearestEventEmbeddings).mockResolvedValueOnce([
      {
        eventId: 'event-1',
        similarity: 0.85,
        searchDocumentVersion: 'event-search-v1',
      },
    ]);

    const mockEventRow = {
      events: {
        id: 'event-1',
        title: '通常セッション',
        officialCategories: ['CONFERENCE'],
        officialFormatTags: [],
        scheduleKind: 'SINGLE_DAY_TIMED',
        scheduleStartDate: '2026-09-25',
        scheduleEndDate: '2026-09-25',
        scheduleStartTime: '10:00',
        scheduleEndTime: '12:00',
        scheduleStartDateRaw: '9/25',
        scheduleEndDateRaw: '9/25',
        scheduleStartTimeRaw: '10:00',
        scheduleEndTimeRaw: '12:00',
        scheduleTimezone: 'Asia/Tokyo',
        scheduleStartAt: new Date('2026-09-25T10:00:00+09:00'),
        scheduleEndAt: new Date('2026-09-25T12:00:00+09:00'),
        venueName: 'SCARTS',
        venueAddress: null,
        venueUrl: null,
        generatedSummary: 'セッション',
        generatedKeywords: ['AI'],
        generatedEventTypes: ['SESSION'],
        participationRaw: '無料',
        participationDisplayPattern: 'FREE',
        visibility: 'PUBLISHED',
        officialUrl: 'https://no-maps.jp/program/1',
        officialDescription: '説明',
      },
      event_overrides: null,
    };

    const mockDb = createMockDb([mockEventRow]);

    // Query requires EXHIBITION only (hard filter), but event is SESSION
    const queryParser = new MockQueryParserService(() => ({
      intent: 'EVENT_DISCOVERY',
      topics: ['展示'],
      categories: [],
      event_types: [{ value: 'EXHIBITION', strength: 'REQUIRED' }],
      temporal: {
        has_explicit_constraint: false,
        target_dates: [],
        daypart: 'NONE',
        time_relation: 'NONE',
        allow_past: false,
      },
      participation: { is_free_required: false },
      raw_query: '展示だけ見たい',
      fallback_used: false,
    }));

    const result = await searchEventsHybrid(mockDb, {
      query: '展示だけ見たい',
      embeddingProvider: mockEmbeddingProvider,
      queryParser,
    });

    expect(result.status).toBe('EMPTY_RESULTS');
    expect(result.totalCandidatesBeforeFilter).toBe(1);
    expect(result.totalCandidatesAfterFilter).toBe(0);
    expect(result.hits).toHaveLength(0);
  });

  it('computes hybrid rank with debug metadata when candidate matches', async () => {
    vi.mocked(findNearestEventEmbeddings).mockResolvedValueOnce([
      {
        eventId: 'event-ai',
        similarity: 0.88,
        searchDocumentVersion: 'event-search-v1',
      },
    ]);

    const mockEventRow = {
      events: {
        id: 'event-ai',
        title: '北海道生成AIサミット2026',
        officialCategories: ['CONFERENCE'],
        officialFormatTags: [],
        scheduleKind: 'SINGLE_DAY_TIMED',
        scheduleStartDate: '2026-09-25',
        scheduleEndDate: '2026-09-25',
        scheduleStartTime: '14:00',
        scheduleEndTime: '16:00',
        scheduleStartDateRaw: '9/25',
        scheduleEndDateRaw: '9/25',
        scheduleStartTimeRaw: '14:00',
        scheduleEndTimeRaw: '16:00',
        scheduleTimezone: 'Asia/Tokyo',
        scheduleStartAt: new Date('2026-09-25T14:00:00+09:00'),
        scheduleEndAt: new Date('2026-09-25T16:00:00+09:00'),
        venueName: 'SCARTS',
        venueAddress: '札幌市中央区北1条西1丁目',
        venueUrl: null,
        generatedSummary: '生成AIの社会実装と自治体DX',
        generatedKeywords: ['生成AI', '自治体DX'],
        generatedEventTypes: ['SESSION'],
        participationRaw: '無料',
        participationDisplayPattern: 'FREE',
        visibility: 'PUBLISHED',
        officialUrl: 'https://no-maps.jp/program/event-ai',
        officialDescription: '説明',
      },
      event_overrides: null,
    };

    const mockDb = createMockDb([mockEventRow]);

    const queryParser = new MockQueryParserService(() => ({
      intent: 'EVENT_DISCOVERY',
      topics: ['生成AI'],
      categories: [{ value: 'CONFERENCE', strength: 'PREFERENCE' }],
      event_types: [{ value: 'SESSION', strength: 'PREFERENCE' }],
      temporal: {
        has_explicit_constraint: true,
        target_dates: ['2026-09-25'],
        daypart: 'AFTERNOON',
        time_relation: 'OVERLAPS_WINDOW',
        time_window: { start_time: '12:00', end_time: '17:00' },
        allow_past: false,
      },
      participation: { is_free_required: false },
      raw_query: '9月25日午後の生成AIセッション',
      fallback_used: false,
    }));

    const result = await searchEventsHybrid(mockDb, {
      query: '9月25日午後の生成AIセッション',
      now: new Date('2026-09-25T04:00:00Z'), // 13:00 JST (before 14:00 event)
      embeddingProvider: mockEmbeddingProvider,
      queryParser,
      limit: 5,
    });

    expect(result.status).toBe('SUCCESS');
    expect(result.hits).toHaveLength(1);
    const hit = result.hits[0];
    expect(hit.eventId).toBe('event-ai');
    expect(hit.semanticScore).toBe(0.88);
    expect(hit.lexicalScore).toBeGreaterThan(0.5); // "生成AI" in title/keywords
    expect(hit.hybridScore).toBeGreaterThan(0.7);
    expect(hit.matchedHardConstraints).toContain('TARGET_DATE:2026-09-25');
    expect(hit.matchedHardConstraints).toContain('OVERLAPS_WINDOW:12:00-17:00');
    expect(hit.matchedPreferences).toContain('PREF_CATEGORY:CONFERENCE');
    expect(hit.matchedPreferences).toContain('PREF_TYPE:SESSION');
    expect(hit.hybridRank).toBe(1);
  });
});
