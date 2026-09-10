import { describe, it, expect } from 'vitest';
import { createMockEmbeddingProvider } from '@nomaps/ai';
import { semanticSearchEvents } from '../src/search/semantic-search-service';
import { SEARCH_DOCUMENT_VERSION_V1 } from '@nomaps/domain';

describe('semanticSearchEvents (Offline Unit Tests)', () => {
  const fakeEvent1 = {
    id: 'evt-1',
    title: 'AIカンファレンス',
    officialCategories: ['CONFERENCE'],
    officialFormatTags: ['カンファレンス'],
    generatedEventTypes: ['SESSION'],
    generatedSummary: 'AI技術についてのセッション',
    generatedKeywords: ['AI'],
    officialDescription: '説明文1',
    visibility: 'PUBLISHED',
    scheduleStartDateRaw: '2026/09/24',
    scheduleEndDateRaw: '2026/09/24',
    scheduleStartTimeRaw: '10:00',
    scheduleEndTimeRaw: '11:00',
    scheduleStartDate: '2026-09-24',
    scheduleEndDate: '2026-09-24',
    scheduleStartTime: '10:00',
    scheduleEndTime: '11:00',
    scheduleTimezone: 'Asia/Tokyo',
    scheduleKind: 'SINGLE_DAY_TIMED',
    scheduleStartAt: new Date(),
    scheduleEndAt: new Date(),
    venueName: '会場1',
    venueAddress: null,
    venueUrl: null,
    participationRaw: '無料',
    participationRegistrationStatus: 'NOT_REQUIRED',
    participationDisplayPattern: 'FREE',
    participationPriceRows: [],
    participationNote: null,
    participationNeedsReview: false,
    officialUrl: 'https://example.com/1',
    lastFetchedAt: new Date(),
    validationIssues: [],
  };

  const fakeEvent2Hidden = {
    id: 'evt-2-hidden',
    title: '非公開のAIセッション',
    officialCategories: ['CONFERENCE'],
    officialFormatTags: ['カンファレンス'],
    generatedEventTypes: ['SESSION'],
    generatedSummary: '非公開イベント',
    generatedKeywords: ['AI'],
    officialDescription: '説明文2',
    visibility: 'HIDDEN', // HIDDEN!
    scheduleStartDateRaw: '2026/09/24',
    scheduleEndDateRaw: '2026/09/24',
    scheduleStartTimeRaw: '10:00',
    scheduleEndTimeRaw: '11:00',
    scheduleStartDate: '2026-09-24',
    scheduleEndDate: '2026-09-24',
    scheduleStartTime: '10:00',
    scheduleEndTime: '11:00',
    scheduleTimezone: 'Asia/Tokyo',
    scheduleKind: 'SINGLE_DAY_TIMED',
    scheduleStartAt: new Date(),
    scheduleEndAt: new Date(),
    venueName: '会場2',
    venueAddress: null,
    venueUrl: null,
    participationRaw: '無料',
    participationRegistrationStatus: 'NOT_REQUIRED',
    participationDisplayPattern: 'FREE',
    participationPriceRows: [],
    participationNote: null,
    participationNeedsReview: false,
    officialUrl: 'https://example.com/2',
    lastFetchedAt: new Date(),
    validationIssues: [],
  };

  const fakeEvent3 = {
    id: 'evt-3',
    title: 'ロボットとAIの展示',
    officialCategories: ['TECH'],
    officialFormatTags: ['展示'],
    generatedEventTypes: ['EXHIBITION'],
    generatedSummary: '最新ロボットの展示',
    generatedKeywords: ['ロボット', 'AI'],
    officialDescription: '説明文3',
    visibility: 'PUBLISHED',
    scheduleStartDateRaw: '2026/09/24',
    scheduleEndDateRaw: '2026/09/24',
    scheduleStartTimeRaw: '10:00',
    scheduleEndTimeRaw: '18:00',
    scheduleStartDate: '2026-09-24',
    scheduleEndDate: '2026-09-24',
    scheduleStartTime: '10:00',
    scheduleEndTime: '18:00',
    scheduleTimezone: 'Asia/Tokyo',
    scheduleKind: 'SINGLE_DAY_TIMED',
    scheduleStartAt: new Date(),
    scheduleEndAt: new Date(),
    venueName: '会場3',
    venueAddress: null,
    venueUrl: null,
    participationRaw: '無料',
    participationRegistrationStatus: 'NOT_REQUIRED',
    participationDisplayPattern: 'FREE',
    participationPriceRows: [],
    participationNote: null,
    participationNeedsReview: false,
    officialUrl: 'https://example.com/3',
    lastFetchedAt: new Date(),
    validationIssues: [],
  };

  it('rejects empty query', async () => {
    const mockProvider = createMockEmbeddingProvider();
    const mockDb: any = {};
    await expect(
      semanticSearchEvents(mockDb, {
        query: '   ',
        embeddingProvider: mockProvider,
      })
    ).rejects.toThrow('query cannot be empty');
  });

  it('searches nearest, filters out hidden events, and returns top-k in score order', async () => {
    const mockProvider = createMockEmbeddingProvider({
      provider: 'mock',
      model: 'mock-model',
      dimensions: 1536,
    });

    // Mock pgvector nearest hits: evt-2 (highest similarity 0.95), evt-1 (0.85), evt-3 (0.75)
    // But evt-2 is HIDDEN, so it should be filtered out!
    const mockDb: any = {
      select: (fields: any) => ({
        from: (table: any) => ({
          where: () => ({
            orderBy: () => ({
              limit: async () => [
                {
                  eventId: 'evt-2-hidden',
                  distance: 0.05,
                  similarity: 0.95,
                  embeddingSpaceId: 'mock:mock-model:1536:event-search-v1',
                },
                {
                  eventId: 'evt-1',
                  distance: 0.15,
                  similarity: 0.85,
                  embeddingSpaceId: 'mock:mock-model:1536:event-search-v1',
                },
                {
                  eventId: 'evt-3',
                  distance: 0.25,
                  similarity: 0.75,
                  embeddingSpaceId: 'mock:mock-model:1536:event-search-v1',
                },
              ],
            }),
          }),
          leftJoin: () => ({
            where: async () => [
              { events: fakeEvent1, event_overrides: null },
              { events: fakeEvent2Hidden, event_overrides: null },
              { events: fakeEvent3, event_overrides: null },
            ],
          }),
        }),
      }),
    };

    const res = await semanticSearchEvents(mockDb, {
      query: 'AIについて知りたい',
      limit: 2,
      embeddingProvider: mockProvider,
    });

    expect(res.hits).toHaveLength(2);
    // Highest non-hidden hit is evt-1 (0.85)
    expect(res.hits[0].eventId).toBe('evt-1');
    expect(res.hits[0].semanticScore).toBe(0.85);
    expect(res.hits[0].semanticRank).toBe(1);
    expect(res.hits[0].publishedEvent.title).toBe('AIカンファレンス');

    // Second hit is evt-3 (0.75)
    expect(res.hits[1].eventId).toBe('evt-3');
    expect(res.hits[1].semanticScore).toBe(0.75);
    expect(res.hits[1].semanticRank).toBe(2);

    // evt-2-hidden MUST NOT be present
    expect(res.hits.find((h) => h.eventId === 'evt-2-hidden')).toBeUndefined();
  });
});
