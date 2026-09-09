import { describe, it, expect, vi } from 'vitest';
import { DrizzleEventSourceRepository } from '../src/persistence/drizzle-event-source-repository';
import type { InsertEvent, UpdateEvent, InsertEventChangeRecord } from '../src/persistence/event-source-repository';

describe('DrizzleEventSourceRepository', () => {
  it('converts row correctly in findByOfficialUrl', async () => {
    const mockRow = {
      id: 'evt-123',
      sourceKind: 'nomaps_official',
      editionYear: 2026,
      officialUrl: 'https://no-maps.jp/program/sample/',
      discoveredFromUrl: 'https://no-maps.jp/2026/program',
      discoveredDetailUrl: 'https://no-maps.jp/program/sample/',
      canonicalUrlRaw: null,
      title: 'テストイベント',
      officialTagsRaw: ['CONFERENCE'],
      officialCategories: ['CONFERENCE'],
      officialFormatTags: ['カンファレンス'],
      scheduleStartDateRaw: '2026-09-11',
      scheduleEndDateRaw: '2026-09-11',
      scheduleStartTimeRaw: '10:00',
      scheduleEndTimeRaw: '12:00',
      scheduleStartDate: '2026-09-11',
      scheduleEndDate: '2026-09-11',
      scheduleStartTime: '10:00',
      scheduleEndTime: '12:00',
      scheduleTimezone: 'Asia/Tokyo',
      scheduleKind: 'SINGLE_DAY_TIMED',
      scheduleStartAt: new Date('2026-09-11T01:00:00Z'),
      scheduleEndAt: new Date('2026-09-11T03:00:00Z'),
      venueName: '会場A',
      venueAddress: '札幌市',
      venueUrl: null,
      participationRaw: '無料',
      officialDescription: '説明文',
      descriptionBlocks: null,
      speakers: null,
      firstSeenAt: new Date(),
      lastSeenAt: null,
      lastFetchAttemptAt: new Date(),
      lastFetchedAt: new Date(),
      lastParsedAt: new Date(),
      sourceReportedUpdatedAt: null,
      sourceRevision: 1,
      sourceHashes: { title: 'hash-title', raw_html: 'hash-html' },
      validationIssues: [],
      visibility: 'PUBLISHED',
      disappearanceState: 'ACTIVE',
      generatedSummary: null,
      generatedKeywords: [],
      generatedEventTypes: [],
      generationInputHash: null,
      promptVersion: null,
      llmProvider: null,
      llmModel: null,
      generatedAt: null,
      generationState: 'UNPROCESSED',
      participationRegistrationStatus: 'UNKNOWN',
      participationDisplayPattern: 'UNKNOWN',
      participationPriceRows: [],
      participationNote: null,
      participationRuleId: null,
      participationRuleVersion: null,
      participationNeedsReview: false,
      createdAt: new Date(),
      updatedAt: new Date(),
    };

    const mockDb: any = {
      select: vi.fn().mockReturnValue({
        from: vi.fn().mockReturnValue({
          where: vi.fn().mockReturnValue({
            limit: vi.fn().mockResolvedValue([mockRow]),
          }),
        }),
      }),
    };

    const repo = new DrizzleEventSourceRepository(mockDb);
    const result = await repo.findByOfficialUrl('nomaps_official', 'https://no-maps.jp/program/sample/');

    expect(result).not.toBeNull();
    expect(result?.id).toBe('evt-123');
    expect(result?.source_kind).toBe('nomaps_official');
    expect(result?.official_url).toBe('https://no-maps.jp/program/sample/');
    expect(result?.discovered_detail_url).toBe('https://no-maps.jp/program/sample/');
    expect(result?.source_revision).toBe(1);
    expect(result?.source_hashes.title).toBe('hash-title');
    expect(result?.raw_html_hash).toBe('hash-html');
    expect(result?.schedule?.start_at).toBe('2026-09-11T01:00:00.000Z');
  });

  it('delegates insertEvent, updateEvent, and insertEventChange to Drizzle statements', async () => {
    const insertMock = vi.fn().mockReturnValue({
      values: vi.fn().mockResolvedValue(undefined),
    });
    const updateMock = vi.fn().mockReturnValue({
      set: vi.fn().mockReturnValue({
        where: vi.fn().mockResolvedValue(undefined),
      }),
    });

    const mockDb: any = {
      insert: insertMock,
      update: updateMock,
    };

    const repo = new DrizzleEventSourceRepository(mockDb);

    await repo.insertEvent({ id: 'new-evt' } as any);
    expect(insertMock).toHaveBeenCalled();

    await repo.updateEvent('new-evt', { title: 'Updated' });
    expect(updateMock).toHaveBeenCalled();

    const changeRecord: InsertEventChangeRecord = {
      id: 'chg-1',
      entityType: 'event',
      entityId: 'new-evt',
      eventId: 'new-evt',
      operation: 'source_created',
      fieldPaths: ['*'],
      oldValues: null,
      newValues: {},
      actorType: 'UPDATER',
      actorId: 'test-bot',
      reason: 'test',
      sourceUrl: null,
      runId: null,
      occurredAt: new Date(),
    };
    await repo.insertEventChange(changeRecord);
    expect(insertMock).toHaveBeenCalledTimes(2);
  });

  it('executes runInTransaction wrapping transaction with new repo', async () => {
    const txMockSession: any = {
      insert: vi.fn(),
      update: vi.fn(),
      select: vi.fn(),
    };
    const mockDb: any = {
      transaction: vi.fn().mockImplementation(async (callback) => {
        return await callback(txMockSession);
      }),
    };

    const repo = new DrizzleEventSourceRepository(mockDb);
    const outcome = await repo.runInTransaction(async (txRepo) => {
      expect(txRepo).toBeInstanceOf(DrizzleEventSourceRepository);
      return 'tx-success';
    });

    expect(outcome).toBe('tx-success');
    expect(mockDb.transaction).toHaveBeenCalled();
  });
});
