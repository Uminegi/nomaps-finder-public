import { describe, it, expect, vi } from 'vitest';
import * as fs from 'node:fs';
import * as path from 'node:path';
import {
  runFullProgramSync,
  deduplicateListingCards,
  normalizeListTitleForComparison,
  type FullSyncDependencies,
} from '../src/crawler/program-sync';
import type {
  EventSourceRepository,
  InsertEvent,
  UpdateEvent,
  InsertEventChangeRecord,
  InsertUpdateRun,
  UpdateRun,
  ExistingEventSummary,
} from '../src/persistence/event-source-repository';
import type { ExistingEventSourceRecord } from '../src/ingestion/change-detector';
import type { FetchedListPageResult } from '../src/fetcher/list-fetcher';
import type { FetchedDetailPageResult } from '../src/fetcher/detail-fetcher';
import { parseProgramListPage } from '../src/parser/list-parser';

const FIXTURES_DIR = path.resolve(__dirname, 'fixtures');
const listingHtml = fs.readFileSync(
  path.join(FIXTURES_DIR, 'program-list-2026.html'),
  'utf-8'
);
const conferenceHtml = fs.readFileSync(
  path.join(FIXTURES_DIR, 'conference-24a1500.html'),
  'utf-8'
);

class MockSyncRepository implements EventSourceRepository {
  public eventsMap = new Map<string, InsertEvent>();
  public eventChanges: InsertEventChangeRecord[] = [];
  public updateRunsMap = new Map<string, InsertUpdateRun>();
  public previousFullSync: UpdateRun | null = null;

  async findByOfficialUrl(
    sourceKind: string,
    officialUrl: string
  ): Promise<ExistingEventSourceRecord | null> {
    for (const record of this.eventsMap.values()) {
      if (record.sourceKind === sourceKind && record.officialUrl === officialUrl) {
        return this.toExisting(record);
      }
    }
    return null;
  }

  async findByDiscoveredDetailUrl(
    sourceKind: string,
    discoveredDetailUrl: string
  ): Promise<ExistingEventSourceRecord | null> {
    for (const record of this.eventsMap.values()) {
      if (
        record.sourceKind === sourceKind &&
        record.discoveredDetailUrl === discoveredDetailUrl
      ) {
        return this.toExisting(record);
      }
    }
    return null;
  }

  async insertEvent(record: InsertEvent): Promise<void> {
    this.eventsMap.set(record.id, { ...record });
  }

  async updateEvent(id: string, record: UpdateEvent): Promise<void> {
    const existing = this.eventsMap.get(id);
    if (existing) {
      this.eventsMap.set(id, { ...existing, ...record });
    }
  }

  async insertEventChange(change: InsertEventChangeRecord): Promise<void> {
    this.eventChanges.push({ ...change });
  }

  async markEventSeenInListing(id: string, listingSeenAt: Date): Promise<void> {
    const existing = this.eventsMap.get(id);
    if (existing) {
      this.eventsMap.set(id, { ...existing, lastSeenAt: listingSeenAt });
    }
  }

  async recordFetchAttemptFailure(
    id: string,
    attemptAt: Date,
    issue: string
  ): Promise<void> {
    const existing = this.eventsMap.get(id);
    if (existing) {
      const issues = (existing.validationIssues ?? []) as string[];
      this.eventsMap.set(id, {
        ...existing,
        lastFetchAttemptAt: attemptAt,
        validationIssues: issues.includes(issue) ? issues : [...issues, issue],
      });
    }
  }

  async getAllEventsForSourceKind(
    sourceKind: string
  ): Promise<ExistingEventSummary[]> {
    const res: ExistingEventSummary[] = [];
    for (const rec of this.eventsMap.values()) {
      if (rec.sourceKind === sourceKind) {
        res.push({
          id: rec.id,
          officialUrl: rec.officialUrl,
          discoveredDetailUrl: rec.discoveredDetailUrl ?? null,
          disappearanceState: rec.disappearanceState ?? 'ACTIVE',
        });
      }
    }
    return res;
  }

  async updateDisappearanceState(id: string, state: string): Promise<void> {
    const existing = this.eventsMap.get(id);
    if (existing) {
      this.eventsMap.set(id, { ...existing, disappearanceState: state });
    }
  }

  async insertUpdateRun(run: InsertUpdateRun): Promise<void> {
    this.updateRunsMap.set(run.id, { ...run });
  }

  async updateUpdateRun(id: string, run: Partial<InsertUpdateRun>): Promise<void> {
    const existing = this.updateRunsMap.get(id);
    if (existing) {
      this.updateRunsMap.set(id, { ...existing, ...run } as InsertUpdateRun);
    }
  }

  async getPreviousSuccessfulFullSync(
    _sourceKind: string
  ): Promise<UpdateRun | null> {
    return this.previousFullSync;
  }

  async runInTransaction<T>(
    operation: (txRepo: EventSourceRepository) => Promise<T>
  ): Promise<T> {
    return await operation(this);
  }

  private toExisting(record: InsertEvent): ExistingEventSourceRecord {
    return {
      id: record.id,
      source_kind: record.sourceKind,
      official_url: record.officialUrl,
      discovered_detail_url: record.discoveredDetailUrl ?? undefined,
      source_revision: record.sourceRevision,
      source_hashes: record.sourceHashes,
      raw_html_hash: record.sourceHashes?.raw_html,
      title: record.title,
      venue_name: record.venueName,
      venue_address: record.venueAddress,
      venue_url: record.venueUrl,
      participation_raw: record.participationRaw,
      official_description: record.officialDescription,
      official_categories: record.officialCategories,
      schedule: {
        start_date_raw: record.scheduleStartDateRaw,
        end_date_raw: record.scheduleEndDateRaw,
        start_time_raw: record.scheduleStartTimeRaw,
        end_time_raw: record.scheduleEndTimeRaw,
        start_date: record.scheduleStartDate,
        end_date: record.scheduleEndDate,
        start_time: record.scheduleStartTime,
        end_time: record.scheduleEndTime,
        timezone: record.scheduleTimezone,
        kind: record.scheduleKind as any,
        start_at: record.scheduleStartAt ? record.scheduleStartAt.toISOString() : null,
        end_at: record.scheduleEndAt ? record.scheduleEndAt.toISOString() : null,
      },
    };
  }
}

describe('runFullProgramSync (Crawler Orchestrator)', () => {
  const parsedItems = parseProgramListPage(listingHtml).items;

  const mockListResult: FetchedListPageResult = {
    requested_url: 'https://no-maps.jp/2026/program',
    final_url: 'https://no-maps.jp/2026/program',
    http_status: 200,
    content_type: 'text/html; charset=UTF-8',
    fetched_at: '2026-09-09T10:00:00.000Z',
    html: listingHtml,
    items: parsedItems,
    total_count: parsedItems.length,
  };

  const createMockDetailResult = (url: string): FetchedDetailPageResult => ({
    discovered_detail_url: url,
    requested_url: url,
    final_url: url,
    http_status: 200,
    content_type: 'text/html; charset=UTF-8',
    fetched_at: '2026-09-09T10:00:01.000Z',
    html: conferenceHtml,
    canonical_url_raw: url,
    canonical_status: 'MATCH_FINAL',
    canonical_resolved_url: url,
  });

  it('runs bounded synchronization (maxEvents: 3) without executing disappearance checks', async () => {
    const repo = new MockSyncRepository();
    // Pre-seed an event that is NOT in the listing to check disappearance safety
    await repo.insertEvent({
      id: 'old-disappeared-evt',
      sourceKind: 'nomaps_official',
      editionYear: 2026,
      officialUrl: 'https://no-maps.jp/program/old-unlisted/',
      discoveredDetailUrl: 'https://no-maps.jp/program/old-unlisted/',
      title: '旧イベント',
      scheduleStartDateRaw: '2026-09-11',
      scheduleEndDateRaw: '2026-09-11',
      scheduleStartTimeRaw: '10:00',
      scheduleEndTimeRaw: '11:00',
      scheduleTimezone: 'Asia/Tokyo',
      scheduleKind: 'SINGLE_DAY_TIMED',
      venueName: '会場',
      participationRaw: '無料',
      officialDescription: '説明',
      firstSeenAt: new Date(),
      sourceRevision: 1,
      disappearanceState: 'ACTIVE',
    });

    const sleepMock = vi.fn().mockResolvedValue(undefined);

    const result = await runFullProgramSync(
      {
        repo,
        fetchListFn: async () => mockListResult,
        fetchDetailFn: async (url) => createMockDetailResult(url),
        sleepFn: sleepMock,
      },
      {
        maxEvents: 3,
        intervalMs: 100, // sleep invoked 2 times (for item 2 and 3)
      }
    );

    expect(result.status).toBe('SUCCEEDED');
    expect(result.isBounded).toBe(true);
    expect(result.processedCount).toBe(3);
    expect(result.counts.created).toBe(3);
    expect(result.counts.failed).toBe(0);
    // Bounded run MUST NEVER set disappeared candidates!
    expect(result.disappearedCandidatesCount).toBe(0);

    const unlisted = repo.eventsMap.get('old-disappeared-evt');
    expect(unlisted?.disappearanceState).toBe('ACTIVE');

    // Interval sleep called for items 1 and 2
    expect(sleepMock).toHaveBeenCalledTimes(2);

    // Check UpdateRun
    const runRecord = repo.updateRunsMap.get(result.runId);
    expect(runRecord?.status).toBe('SUCCEEDED');
    expect(runRecord?.counts.created).toBe(3);
  });

  it('continues remaining events when 1 event fails detail fetch, updating failure retention on existing events', async () => {
    const repo = new MockSyncRepository();

    // Pre-seed 1st event as already existing
    const firstUrl = parsedItems[0].discovered_detail_url;
    await repo.insertEvent({
      id: 'evt-first',
      sourceKind: 'nomaps_official',
      editionYear: 2026,
      officialUrl: firstUrl,
      discoveredDetailUrl: firstUrl,
      title: '元々のタイトル',
      scheduleStartDateRaw: '2026-09-11',
      scheduleEndDateRaw: '2026-09-11',
      scheduleStartTimeRaw: '10:00',
      scheduleEndTimeRaw: '11:00',
      scheduleTimezone: 'Asia/Tokyo',
      scheduleKind: 'SINGLE_DAY_TIMED',
      venueName: '旧会場',
      participationRaw: '無料',
      officialDescription: '旧説明文',
      firstSeenAt: new Date('2026-09-01T00:00:00Z'),
      lastFetchedAt: new Date('2026-09-01T00:00:00Z'),
      sourceRevision: 1,
      disappearanceState: 'ACTIVE',
    });

    const mockDetailFetch = vi.fn().mockImplementation(async (url: string) => {
      if (url === firstUrl) {
        throw new Error('500 Internal Server Error');
      }
      return createMockDetailResult(url);
    });

    const result = await runFullProgramSync(
      {
        repo,
        fetchListFn: async () => mockListResult,
        fetchDetailFn: mockDetailFetch,
        sleepFn: async () => {},
      },
      {
        maxEvents: 3,
      }
    );

    // 1 failure + 2 successes = PARTIAL status
    expect(result.status).toBe('PARTIAL');
    expect(result.counts.failed).toBe(1);
    expect(result.counts.created).toBe(2);

    // Failure retention on first event:
    const existingEvt = repo.eventsMap.get('evt-first')!;
    // Official data is preserved intact!
    expect(existingEvt.title).toBe('元々のタイトル');
    expect(existingEvt.officialDescription).toBe('旧説明文');
    expect(existingEvt.sourceRevision).toBe(1);
    expect(existingEvt.lastFetchedAt?.toISOString()).toBe('2026-09-01T00:00:00.000Z');
    // last_fetch_attempt_at is updated!
    expect(existingEvt.lastFetchAttemptAt).toBeDefined();
    // validation_issues records the failure!
    expect(existingEvt.validationIssues).toContainEqual(
      expect.stringContaining('500 Internal Server Error')
    );
  });

  it('updates last_seen_at for existing events confirmed in full listing even when detail fetch fails', async () => {
    const repo = new MockSyncRepository();
    const firstUrl = parsedItems[0].discovered_detail_url;
    await repo.insertEvent({
      id: 'evt-seen-failure',
      sourceKind: 'nomaps_official',
      editionYear: 2026,
      officialUrl: firstUrl,
      discoveredDetailUrl: firstUrl,
      title: 'タイトル',
      scheduleStartDateRaw: '2026-09-11',
      scheduleEndDateRaw: '2026-09-11',
      scheduleStartTimeRaw: '10:00',
      scheduleEndTimeRaw: '11:00',
      scheduleTimezone: 'Asia/Tokyo',
      scheduleKind: 'SINGLE_DAY_TIMED',
      venueName: '会場',
      participationRaw: '無料',
      officialDescription: '説明',
      firstSeenAt: new Date('2026-09-01T00:00:00Z'),
      lastSeenAt: new Date('2026-09-01T00:00:00Z'),
      sourceRevision: 1,
      disappearanceState: 'ACTIVE',
    });

    // Run full sync (unbounded) but with listing having this event, and detail fetch failing
    const miniListingResult: FetchedListPageResult = {
      ...mockListResult,
      items: [parsedItems[0]],
      total_count: 1,
      fetched_at: '2026-09-09T12:34:56.000Z',
    };

    await runFullProgramSync(
      {
        repo,
        fetchListFn: async () => miniListingResult,
        fetchDetailFn: async () => {
          throw new Error('HTTP 502 Bad Gateway');
        },
        sleepFn: async () => {},
      },
      {}
    );

    const updatedEvt = repo.eventsMap.get('evt-seen-failure')!;
    // last_seen_at MUST be updated to listing's fetched_at because it was confirmed in the listing!
    expect(updatedEvt.lastSeenAt?.toISOString()).toBe('2026-09-09T12:34:56.000Z');
  });

  it('marks unlisted events as DISAPPEARED_CANDIDATE during complete full listing sync', async () => {
    const repo = new MockSyncRepository();

    // Pre-seed an event that is NOT in mini listing
    await repo.insertEvent({
      id: 'evt-to-disappear',
      sourceKind: 'nomaps_official',
      editionYear: 2026,
      officialUrl: 'https://no-maps.jp/program/obsolete-event/',
      discoveredDetailUrl: 'https://no-maps.jp/program/obsolete-event/',
      title: '消えたイベント',
      scheduleStartDateRaw: '2026-09-11',
      scheduleEndDateRaw: '2026-09-11',
      scheduleStartTimeRaw: '10:00',
      scheduleEndTimeRaw: '11:00',
      scheduleTimezone: 'Asia/Tokyo',
      scheduleKind: 'SINGLE_DAY_TIMED',
      venueName: '会場',
      participationRaw: '無料',
      officialDescription: '説明',
      firstSeenAt: new Date(),
      sourceRevision: 1,
      disappearanceState: 'ACTIVE',
    });

    const miniListing: FetchedListPageResult = {
      ...mockListResult,
      items: [parsedItems[0]],
      total_count: 1,
    };

    const result = await runFullProgramSync(
      {
        repo,
        fetchListFn: async () => miniListing,
        fetchDetailFn: async (url) => createMockDetailResult(url),
        sleepFn: async () => {},
      },
      {}
    );

    expect(result.disappearedCandidatesCount).toBe(1);
    const disappeared = repo.eventsMap.get('evt-to-disappear');
    expect(disappeared?.disappearanceState).toBe('DISAPPEARED_CANDIDATE');
  });

  it('reverts DISAPPEARED_CANDIDATE back to ACTIVE when event reappears in listing', async () => {
    const repo = new MockSyncRepository();
    const firstUrl = parsedItems[0].discovered_detail_url;

    // Pre-seed event in DISAPPEARED_CANDIDATE state
    await repo.insertEvent({
      id: 'evt-reappearing',
      sourceKind: 'nomaps_official',
      editionYear: 2026,
      officialUrl: firstUrl,
      discoveredDetailUrl: firstUrl,
      title: '再出現イベント',
      scheduleStartDateRaw: '2026-09-11',
      scheduleEndDateRaw: '2026-09-11',
      scheduleStartTimeRaw: '10:00',
      scheduleEndTimeRaw: '11:00',
      scheduleTimezone: 'Asia/Tokyo',
      scheduleKind: 'SINGLE_DAY_TIMED',
      venueName: '会場',
      participationRaw: '無料',
      officialDescription: '説明',
      firstSeenAt: new Date(),
      sourceRevision: 1,
      sourceHashes: {},
      disappearanceState: 'DISAPPEARED_CANDIDATE',
    });

    const miniListing: FetchedListPageResult = {
      ...mockListResult,
      items: [parsedItems[0]],
      total_count: 1,
    };

    const result = await runFullProgramSync(
      {
        repo,
        fetchListFn: async () => miniListing,
        fetchDetailFn: async (url) => createMockDetailResult(url),
        sleepFn: async () => {},
      },
      {}
    );

    expect(result.reappearedCount).toBe(1);
    const restored = repo.eventsMap.get('evt-reappearing');
    expect(restored?.disappearanceState).toBe('ACTIVE');
  });

  it('skips disappearance check when listing count anomaly is detected', async () => {
    const repo = new MockSyncRepository();

    // Previous run had 100 events
    repo.previousFullSync = {
      id: 'prev-run-1',
      externalRunId: null,
      environment: 'development',
      jobType: 'FULL_SYNC',
      requestedBy: 'crawler',
      triggerKind: 'MANUAL',
      requestedAt: new Date(),
      startedAt: new Date(),
      finishedAt: new Date(),
      status: 'SUCCEEDED',
      settingsRevision: 1,
      counts: { discovered: 100 },
      warnings: [],
      errorSummary: null,
      perEventResults: null,
      estimatedUsage: null,
    };

    // Pre-seed an active event
    await repo.insertEvent({
      id: 'evt-safe-from-anomaly',
      sourceKind: 'nomaps_official',
      editionYear: 2026,
      officialUrl: 'https://no-maps.jp/program/other/',
      discoveredDetailUrl: 'https://no-maps.jp/program/other/',
      title: '安全なイベント',
      scheduleStartDateRaw: '2026-09-11',
      scheduleEndDateRaw: '2026-09-11',
      scheduleStartTimeRaw: '10:00',
      scheduleEndTimeRaw: '11:00',
      scheduleTimezone: 'Asia/Tokyo',
      scheduleKind: 'SINGLE_DAY_TIMED',
      venueName: '会場',
      participationRaw: '無料',
      officialDescription: '説明',
      firstSeenAt: new Date(),
      sourceRevision: 1,
      disappearanceState: 'ACTIVE',
    });

    // Current listing only has 10 items (< 50% of 100)
    const anomalyListing: FetchedListPageResult = {
      ...mockListResult,
      items: parsedItems.slice(0, 10),
      total_count: 10,
    };

    const result = await runFullProgramSync(
      {
        repo,
        fetchListFn: async () => anomalyListing,
        fetchDetailFn: async (url) => createMockDetailResult(url),
        sleepFn: async () => {},
      },
      {}
    );

    // Anomaly warning recorded
    expect(result.warnings.some((w) => w.includes('LISTING_COUNT_ANOMALY'))).toBe(true);
    // Disappearance check skipped!
    expect(result.disappearedCandidatesCount).toBe(0);
    const evt = repo.eventsMap.get('evt-safe-from-anomaly');
    expect(evt?.disappearanceState).toBe('ACTIVE');
  });

  it('fails gracefully when listing fetch fails without modifying disappearance states', async () => {
    const repo = new MockSyncRepository();
    await repo.insertEvent({
      id: 'evt-unaffected',
      sourceKind: 'nomaps_official',
      editionYear: 2026,
      officialUrl: 'https://no-maps.jp/program/safe/',
      discoveredDetailUrl: 'https://no-maps.jp/program/safe/',
      title: '影響されないイベント',
      scheduleStartDateRaw: '2026-09-11',
      scheduleEndDateRaw: '2026-09-11',
      scheduleStartTimeRaw: '10:00',
      scheduleEndTimeRaw: '11:00',
      scheduleTimezone: 'Asia/Tokyo',
      scheduleKind: 'SINGLE_DAY_TIMED',
      venueName: '会場',
      participationRaw: '無料',
      officialDescription: '説明',
      firstSeenAt: new Date(),
      sourceRevision: 1,
      disappearanceState: 'ACTIVE',
    });

    const result = await runFullProgramSync(
      {
        repo,
        fetchListFn: async () => {
          throw new Error('Connection timeout to listing');
        },
      },
      {}
    );

    expect(result.status).toBe('FAILED');
    expect(result.disappearedCandidatesCount).toBe(0);
    const evt = repo.eventsMap.get('evt-unaffected');
    expect(evt?.disappearanceState).toBe('ACTIVE');
  });

  it('records identity conflict as failure and continues remaining events', async () => {
    const repo = new MockSyncRepository();
    // Pre-seed event with officialUrl = A, discoveredDetailUrl = B
    // Then another item in listing has officialUrl = A, discoveredDetailUrl = C (conflict)
    await repo.insertEvent({
      id: 'evt-original',
      sourceKind: 'nomaps_official',
      editionYear: 2026,
      officialUrl: 'https://no-maps.jp/program/same-official/',
      discoveredDetailUrl: parsedItems[0].discovered_detail_url,
      title: '既存イベント',
      scheduleStartDateRaw: '2026-09-11',
      scheduleEndDateRaw: '2026-09-11',
      scheduleStartTimeRaw: '10:00',
      scheduleEndTimeRaw: '11:00',
      scheduleTimezone: 'Asia/Tokyo',
      scheduleKind: 'SINGLE_DAY_TIMED',
      venueName: '会場',
      participationRaw: '無料',
      officialDescription: '説明',
      firstSeenAt: new Date(),
      sourceRevision: 1,
      disappearanceState: 'ACTIVE',
    });

    // Item 1 produces officialUrl = same-official, discoveredDetailUrl = parsedItems[1].discovered_detail_url (conflict!)
    const mockDetailFetch = vi.fn().mockImplementation(async (url: string) => {
      const detail = createMockDetailResult(url);
      if (url === parsedItems[1].discovered_detail_url) {
        detail.final_url = 'https://no-maps.jp/program/same-official/';
      }
      return detail;
    });

    const result = await runFullProgramSync(
      {
        repo,
        fetchListFn: async () => mockListResult,
        fetchDetailFn: mockDetailFetch,
        sleepFn: async () => {},
      },
      {
        maxEvents: 3,
      }
    );

    expect(result.status).toBe('PARTIAL');
    expect(result.counts.failed).toBe(1);
    expect(result.counts.needs_review).toBe(1);
    expect(result.counts.created).toBe(1);
    expect(result.counts.updated).toBe(1);
    expect(result.processedCount).toBe(3);
    const runRecord = repo.updateRunsMap.get(result.runId);
    expect(runRecord?.warnings.some((w) => w.includes('EventIdentityConflictError'))).toBe(true);
  });

  it('ensures no secrets or DATABASE_URL appear in diagnostic outputs or update_runs', async () => {
    const repo = new MockSyncRepository();
    const result = await runFullProgramSync(
      {
        repo,
        fetchListFn: async () => mockListResult,
        fetchDetailFn: async (url) => createMockDetailResult(url),
        sleepFn: async () => {},
      },
      {
        maxEvents: 2,
      }
    );

    const runRecord = repo.updateRunsMap.get(result.runId)!;
    const serialized = JSON.stringify(runRecord);
    expect(serialized).not.toContain('postgres://');
    expect(serialized).not.toContain('postgresql://');
    expect(serialized).not.toContain('supabase.co');
    expect(serialized).not.toContain('pooler.supabase.com');
  });

  describe('Listing Deduplication and NFKC Comparison', () => {
    it('normalizes full-width and half-width characters using NFKC comparison', () => {
      expect(normalizeListTitleForComparison('JUMP＆RUN')).toBe('JUMP&RUN');
      expect(normalizeListTitleForComparison('  JUMP &  RUN  ')).toBe('JUMP & RUN');
      // Case-sensitive preservation
      expect(normalizeListTitleForComparison('Jump&Run')).toBe('Jump&Run');
    });

    it('unions tags without information loss when duplicate cards have matching titles under NFKC', () => {
      const cardA = {
        discovered_detail_url: 'https://no-maps.jp/program/same-url/',
        list_title: 'JUMP&RUN',
        raw_tags: ['SPORTS', 'イベント'],
        official_categories: ['SPORTS'],
        official_format_tags: ['イベント'],
        unclassified_tags: [],
      };
      const cardB = {
        discovered_detail_url: 'https://no-maps.jp/program/same-url/',
        list_title: 'JUMP＆RUN', // Full-width ＆ matches under NFKC
        raw_tags: ['SPORTS', 'WELLNESS'],
        official_categories: ['SPORTS', 'WELLNESS'],
        official_format_tags: [],
        unclassified_tags: [],
      };

      const result = deduplicateListingCards([cardA, cardB]);
      expect(result.totalCardCount).toBe(2);
      expect(result.uniqueEventCount).toBe(1);
      expect(result.conflicts).toHaveLength(0);
      expect(result.items).toHaveLength(1);

      const merged = result.items[0];
      expect(merged.discovered_detail_url).toBe('https://no-maps.jp/program/same-url/');
      // Stable union: preserves original cardA title
      expect(merged.list_title).toBe('JUMP&RUN');
      // Tags unioned without duplication
      expect(merged.raw_tags).toEqual(['SPORTS', 'イベント', 'WELLNESS']);
      expect(merged.official_categories).toEqual(['SPORTS', 'WELLNESS']);
      expect(merged.official_format_tags).toEqual(['イベント']);
    });

    it('detects LISTING_IDENTITY_CONFLICT when duplicate cards have different titles even under NFKC', () => {
      const cardA = {
        discovered_detail_url: 'https://no-maps.jp/program/conflict-url/',
        list_title: 'タイトルA',
        raw_tags: ['SPORTS'],
        official_categories: ['SPORTS'],
        official_format_tags: [],
        unclassified_tags: [],
      };
      const cardB = {
        discovered_detail_url: 'https://no-maps.jp/program/conflict-url/',
        list_title: 'まったく異なるタイトルB',
        raw_tags: ['SPORTS'],
        official_categories: ['SPORTS'],
        official_format_tags: [],
        unclassified_tags: [],
      };

      const result = deduplicateListingCards([cardA, cardB]);
      expect(result.totalCardCount).toBe(2);
      expect(result.uniqueEventCount).toBe(1);
      expect(result.conflicts).toHaveLength(1);
      expect(result.conflicts[0].url).toBe('https://no-maps.jp/program/conflict-url/');
      expect(result.conflicts[0].titles).toEqual(['タイトルA', 'まったく異なるタイトルB']);
      expect(result.items).toHaveLength(0);
    });

    it('executes detail fetch only ONCE for duplicate cards and preserves count invariants', async () => {
      const repo = new MockSyncRepository();

      const cardA = {
        discovered_detail_url: 'https://no-maps.jp/program/test-dup/',
        list_title: 'JUMP&RUN',
        raw_tags: ['SPORTS'],
        official_categories: ['SPORTS'],
        official_format_tags: [],
        unclassified_tags: [],
      };
      const cardB = {
        discovered_detail_url: 'https://no-maps.jp/program/test-dup/',
        list_title: 'JUMP＆RUN',
        raw_tags: ['SPORTS', 'WELLNESS'],
        official_categories: ['SPORTS', 'WELLNESS'],
        official_format_tags: [],
        unclassified_tags: [],
      };
      const cardC = {
        discovered_detail_url: 'https://no-maps.jp/program/test-c/',
        list_title: 'イベントC',
        raw_tags: ['EDU'],
        official_categories: ['EDU'],
        official_format_tags: [],
        unclassified_tags: [],
      };

      const fetchDetailMock = vi.fn().mockImplementation(async (url: string) =>
        createMockDetailResult(url)
      );

      const listingResult: FetchedListPageResult = {
        ...mockListResult,
        items: [cardA, cardB, cardC],
        total_count: 3,
      };

      const syncResult = await runFullProgramSync(
        {
          repo,
          fetchListFn: async () => listingResult,
          fetchDetailFn: fetchDetailMock,
          sleepFn: async () => {},
        },
        {}
      );

      expect(syncResult.status).toBe('SUCCEEDED');
      // Listing cards = 3, Unique events = 2
      expect(syncResult.totalListingCards).toBe(3);
      expect(syncResult.uniqueEventCount).toBe(2);
      expect(syncResult.counts.listing_cards).toBe(3);
      expect(syncResult.counts.unique_events).toBe(2);
      expect(syncResult.counts.created).toBe(2);

      // Invariant: created + updated + unchanged + failed === unique_events
      const totalProcessed =
        syncResult.counts.created +
        syncResult.counts.updated +
        syncResult.counts.unchanged +
        syncResult.counts.failed;
      expect(totalProcessed).toBe(syncResult.counts.unique_events);

      // Detail fetch was called exactly 2 times (once per unique event, NOT 3 times!)
      expect(fetchDetailMock).toHaveBeenCalledTimes(2);
      expect(fetchDetailMock).toHaveBeenCalledWith('https://no-maps.jp/program/test-dup/');
      expect(fetchDetailMock).toHaveBeenCalledWith('https://no-maps.jp/program/test-c/');
    });
  });
});

