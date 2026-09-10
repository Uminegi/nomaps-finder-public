import { describe, it, expect, beforeEach, vi } from 'vitest';
import { createMockEmbeddingProvider, computeSearchTextHash } from '@nomaps/ai';
import { ensureEventEmbedding } from '../src/embedding/ensure-event-embedding';
import {
  buildEventSearchDocument,
  buildEmbeddingSpaceId,
  SEARCH_DOCUMENT_VERSION_V1,
} from '@nomaps/domain';

describe('ensureEventEmbedding (Offline Unit Tests)', () => {
  const fakeEvent = {
    id: 'test-event-uuid-1',
    title: 'AIサミット2026',
    officialCategories: ['CONFERENCE'],
    officialFormatTags: ['カンファレンス'],
    generatedEventTypes: ['SESSION'],
    generatedSummary: 'AI技術の最前線についての議論。',
    generatedKeywords: ['AI', '最前線'],
    officialDescription: '公式説明文です。',
    visibility: 'PUBLISHED',
    scheduleStartDateRaw: '2026/09/24',
    scheduleEndDateRaw: '2026/09/24',
    scheduleStartTimeRaw: '10:00',
    scheduleEndTimeRaw: '11:30',
    scheduleStartDate: '2026-09-24',
    scheduleEndDate: '2026-09-24',
    scheduleStartTime: '10:00',
    scheduleEndTime: '11:30',
    scheduleTimezone: 'Asia/Tokyo',
    scheduleKind: 'SINGLE_DAY_TIMED',
    scheduleStartAt: new Date('2026-09-24T01:00:00Z'),
    scheduleEndAt: new Date('2026-09-24T02:30:00Z'),
    venueName: '会場名',
    venueAddress: '札幌市中央区',
    venueUrl: null,
    participationRaw: '無料',
    participationRegistrationStatus: 'NOT_REQUIRED',
    participationDisplayPattern: 'FREE',
    participationPriceRows: [],
    participationNote: null,
    participationNeedsReview: false,
    officialUrl: 'https://no-maps.jp/program/ai-summit',
    lastFetchedAt: new Date(),
    validationIssues: [],
  };

  const expectedSpaceId = buildEmbeddingSpaceId({
    provider: 'mock',
    model: 'mock-model',
    dimensions: 1536,
    documentVersion: SEARCH_DOCUMENT_VERSION_V1,
  });

  it('skips API call and returns UNCHANGED_IDEMPOTENT when valid embedding with same hash exists', async () => {
    const mockProvider = createMockEmbeddingProvider({
      provider: 'mock',
      model: 'mock-model',
      dimensions: 1536,
    });

    // Mock search doc to get target hash
    const targetDoc = buildEventSearchDocument({
      publishedEvent: {
        event_id: fakeEvent.id,
        title: fakeEvent.title,
        official_categories: fakeEvent.officialCategories,
        event_types: ['SESSION'],
        schedule: {
          start_date_raw: '2026/09/24',
          end_date_raw: '2026/09/24',
          start_time_raw: '10:00',
          end_time_raw: '11:30',
          start_date: '2026-09-24',
          end_date: '2026-09-24',
          start_time: '10:00',
          end_time: '11:30',
          timezone: 'Asia/Tokyo',
          kind: 'SINGLE_DAY_TIMED',
          start_at: '2026-09-24T10:00:00+09:00',
          end_at: '2026-09-24T11:30:00+09:00',
        },
        venue_name: fakeEvent.venueName,
        venue_address: fakeEvent.venueAddress,
        venue_url: null,
        summary: fakeEvent.generatedSummary,
        keywords: fakeEvent.generatedKeywords,
        participation: {
          raw_label: '無料',
          registration_status: 'NOT_REQUIRED',
          display_pattern: 'FREE',
          price_rows: [],
          note: null,
          needs_review: false,
        },
        official_url: fakeEvent.officialUrl,
        last_fetched_at: null,
        warnings: [],
        is_visible: true,
      },
      officialFormatTags: fakeEvent.officialFormatTags,
      officialDescription: fakeEvent.officialDescription,
      hasher: computeSearchTextHash,
    });

    // Mock database client
    const fakeEmbeddingRow = {
      id: `${fakeEvent.id}:${expectedSpaceId}:0`,
      eventId: fakeEvent.id,
      chunkIndex: 0,
      searchText: targetDoc.searchText,
      searchTextHash: targetDoc.searchTextHash,
      embeddingSpaceId: expectedSpaceId,
      status: 'ACTIVE',
      dimensions: 1536,
      embedding: new Array(1536).fill(0.01),
    };

    let queryCount = 0;
    const mockDb: any = {
      select: () => ({
        from: () => ({
          leftJoin: () => ({
            where: () => ({
              limit: async () => [{ events: fakeEvent, event_overrides: null }],
            }),
          }),
          where: () => ({
            limit: async () => [fakeEmbeddingRow],
          }),
        }),
      }),
    };

    const res = await ensureEventEmbedding(fakeEvent.id, {
      db: mockDb,
      provider: mockProvider,
      mode: 'persist',
    });

    expect(res.status).toBe('UNCHANGED_IDEMPOTENT');
    expect(res.apiCallMade).toBe(false);
    expect(res.persisted).toBe(false);
    expect(mockProvider.getCallCount()).toBe(0);
  });

  it('calls embedding API and upserts when no existing embedding is found', async () => {
    const mockProvider = createMockEmbeddingProvider({
      provider: 'mock',
      model: 'mock-model',
      dimensions: 1536,
    });

    let insertedValues: any = null;
    const mockDb: any = {
      select: () => ({
        from: (table: any) => ({
          leftJoin: () => ({
            where: () => ({
              limit: async () => [{ events: fakeEvent, event_overrides: null }],
            }),
          }),
          where: () => ({
            limit: async () => [], // No existing embedding
          }),
        }),
      }),
      insert: () => ({
        values: (vals: any) => {
          insertedValues = vals;
          return {
            onConflictDoUpdate: async () => {},
          };
        },
      }),
    };

    const res = await ensureEventEmbedding(fakeEvent.id, {
      db: mockDb,
      provider: mockProvider,
      mode: 'persist',
    });

    expect(res.status).toBe('EMBEDDED');
    expect(res.apiCallMade).toBe(true);
    expect(res.persisted).toBe(true);
    expect(mockProvider.getCallCount()).toBe(1);
    expect(insertedValues).not.toBeNull();
    expect(insertedValues.dimensions).toBe(1536);
    expect(insertedValues.embedding).toHaveLength(1536);
  });

  it('rejects and does not persist when vector dimensions mismatch', async () => {
    const mockProvider = createMockEmbeddingProvider({
      provider: 'mock',
      model: 'mock-model',
      dimensions: 1536,
      fixedEmbedding: new Array(512).fill(0.01), // Wrong length
    });

    let insertCalled = false;
    const mockDb: any = {
      select: () => ({
        from: () => ({
          leftJoin: () => ({
            where: () => ({
              limit: async () => [{ events: fakeEvent, event_overrides: null }],
            }),
          }),
          where: () => ({
            limit: async () => [],
          }),
        }),
      }),
      insert: () => ({
        values: () => {
          insertCalled = true;
          return { onConflictDoUpdate: async () => {} };
        },
      }),
    };

    const res = await ensureEventEmbedding(fakeEvent.id, {
      db: mockDb,
      provider: mockProvider,
      mode: 'persist',
    });

    expect(res.status).toBe('FAILED_DIMENSION_MISMATCH');
    expect(res.apiCallMade).toBe(true);
    expect(res.persisted).toBe(false);
    expect(insertCalled).toBe(false);
  });

  it('rejects when vector contains NaN values', async () => {
    const nanVector = new Array(1536).fill(0.01);
    nanVector[10] = NaN;

    const mockProvider = createMockEmbeddingProvider({
      provider: 'mock',
      model: 'mock-model',
      dimensions: 1536,
      fixedEmbedding: nanVector,
    });

    let insertCalled = false;
    const mockDb: any = {
      select: () => ({
        from: () => ({
          leftJoin: () => ({
            where: () => ({
              limit: async () => [{ events: fakeEvent, event_overrides: null }],
            }),
          }),
          where: () => ({
            limit: async () => [],
          }),
        }),
      }),
      insert: () => ({
        values: () => {
          insertCalled = true;
          return { onConflictDoUpdate: async () => {} };
        },
      }),
    };

    const res = await ensureEventEmbedding(fakeEvent.id, {
      db: mockDb,
      provider: mockProvider,
      mode: 'persist',
    });

    expect(res.status).toBe('FAILED_INVALID_VECTOR');
    expect(res.persisted).toBe(false);
    expect(insertCalled).toBe(false);
  });

  it('discards embedding as STALE_EMBEDDING_RESULT if event changed concurrently', async () => {
    const mockProvider = createMockEmbeddingProvider({
      provider: 'mock',
      model: 'mock-model',
      dimensions: 1536,
    });

    let selectCall = 0;
    let insertCalled = false;
    const mockDb: any = {
      select: () => ({
        from: () => ({
          leftJoin: () => ({
            where: () => ({
              limit: async () => {
                selectCall++;
                if (selectCall === 1) {
                  return [{ events: fakeEvent, event_overrides: null }];
                } else {
                  // Concurrent update: title changed!
                  return [
                    {
                      events: { ...fakeEvent, title: 'AIサミット2026（変更後）' },
                      event_overrides: null,
                    },
                  ];
                }
              },
            }),
          }),
          where: () => ({
            limit: async () => [], // No existing embedding
          }),
        }),
      }),
      insert: () => ({
        values: () => {
          insertCalled = true;
          return { onConflictDoUpdate: async () => {} };
        },
      }),
    };

    const res = await ensureEventEmbedding(fakeEvent.id, {
      db: mockDb,
      provider: mockProvider,
      mode: 'persist',
    });

    expect(res.status).toBe('STALE_EMBEDDING_RESULT');
    expect(res.apiCallMade).toBe(true);
    expect(res.persisted).toBe(false);
    expect(insertCalled).toBe(false);
  });
});
