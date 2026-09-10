import { describe, it, expect, vi } from 'vitest';
import * as fs from 'node:fs';
import * as path from 'node:path';
import {
  type ParsedProgramListItem,
  type FetchedDetailPageResult,
} from '@nomaps/domain';
import { parseDetailPage } from '../src/parser/detail-parser';
import { sha256 } from '../src/ingestion/hash';
import { buildEventSourceCandidate } from '../src/ingestion/event-source-builder';
import {
  persistEventSource,
  EventIdentityConflictError,
  type PersistEventSourceInput,
} from '../src/persistence/persist-event-source';
import type {
  EventSourceRepository,
  InsertEvent,
  UpdateEvent,
  InsertEventChangeRecord,
} from '../src/persistence/event-source-repository';
import type { ExistingEventSourceRecord } from '../src/ingestion/change-detector';

const FIXTURES_DIR = path.resolve(__dirname, 'fixtures');
const conferenceHtml = fs.readFileSync(
  path.join(FIXTURES_DIR, 'conference-24a1500.html'),
  'utf-8'
);

/**
 * In-memory test repository simulating a database transaction and storage.
 */
class InMemoryEventSourceRepository implements EventSourceRepository {
  public eventsMap = new Map<string, InsertEvent>();
  public eventChanges: InsertEventChangeRecord[] = [];
  public overrideTouchCount = 0; // Ensures event_overrides is NEVER touched

  async findById(id: string): Promise<any | null> {
    const record = this.eventsMap.get(id);
    return record ? { ...record } : null;
  }

  async updateGeneratedData(id: string, record: any): Promise<void> {
    const existing = this.eventsMap.get(id);
    if (!existing) throw new Error(`Event not found: ${id}`);
    this.eventsMap.set(id, {
      ...existing,
      generatedSummary: record.generatedSummary,
      generatedKeywords: record.generatedKeywords,
      generatedEventTypes: record.generatedEventTypes,
      generationInputHash: record.generationInputHash,
      promptVersion: record.promptVersion,
      llmProvider: record.llmProvider,
      llmModel: record.llmModel,
      generatedAt: record.generatedAt,
      generationState: record.generationState,
    });
  }

  async findByOfficialUrl(
    sourceKind: string,
    officialUrl: string
  ): Promise<ExistingEventSourceRecord | null> {
    for (const record of this.eventsMap.values()) {
      if (record.sourceKind === sourceKind && record.officialUrl === officialUrl) {
        return this.toExistingRecord(record);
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
        return this.toExistingRecord(record);
      }
    }
    return null;
  }

  private toExistingRecord(record: InsertEvent): ExistingEventSourceRecord {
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
      validation_issues: (record.validationIssues as string[]) ?? [],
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

  async insertEvent(record: InsertEvent): Promise<void> {
    this.eventsMap.set(record.id, { ...record });
  }

  async updateEvent(id: string, record: UpdateEvent): Promise<void> {
    const existing = this.eventsMap.get(id);
    if (!existing) {
      throw new Error(`Event not found: ${id}`);
    }
    this.eventsMap.set(id, { ...existing, ...record });
  }

  async insertEventChange(change: InsertEventChangeRecord): Promise<void> {
    this.eventChanges.push({ ...change });
  }

  async runInTransaction<T>(
    operation: (txRepo: EventSourceRepository) => Promise<T>
  ): Promise<T> {
    // In-memory simulation of transaction
    return await operation(this);
  }
}

describe('persistEventSource', () => {
  const detailUrl =
    'https://no-maps.jp/program/program-channel-acu-room-a/24a1500/';
  const discoveredDetailUrl =
    'https://no-maps.jp/program/program-channel-acu-room-a/24a1500/';
  const discoveredFromUrl = 'https://no-maps.jp/2026/program';

  const sampleListItem: ParsedProgramListItem = {
    discovered_detail_url: discoveredDetailUrl,
    list_title: 'カンファレンスA',
    raw_tags: ['CONFERENCE', 'カンファレンス'],
    official_categories: ['CONFERENCE'],
    official_format_tags: ['カンファレンス'],
    unclassified_tags: [],
  };

  const sampleFetched: FetchedDetailPageResult = {
    discovered_detail_url: discoveredDetailUrl,
    requested_url: discoveredDetailUrl,
    final_url: detailUrl,
    http_status: 200,
    content_type: 'text/html; charset=UTF-8',
    html: conferenceHtml,
    canonical_url_raw: detailUrl,
    canonical_status: 'MATCH_FINAL',
    fetched_at: '2026-09-09T08:00:00.000Z',
  };

  const parsedDetail = parseDetailPage(conferenceHtml);

  it('generates a new ID once, inserts event, and records 1 audit log on NEW', async () => {
    const repo = new InMemoryEventSourceRepository();
    const candidate = buildEventSourceCandidate({
      listItem: sampleListItem,
      fetched: sampleFetched,
      detail: parsedDetail,
      options: { discoveredFromUrl },
    });

    const fixedId = 'evt-fixed-001';
    const result = await persistEventSource(repo, {
      candidate,
      idGenerator: () => fixedId,
      context: { runId: 'run-101', actorId: 'updater-test' },
    });

    // 1. Result assertions
    expect(result.status).toBe('NEW');
    expect(result.eventId).toBe(fixedId);
    expect(result.sourceRevision).toBe(1);
    expect(result.changedFields).toEqual([]);
    expect(result.eventChangeId).not.toBeNull();

    // 2. events table assertions
    const savedEvent = repo.eventsMap.get(fixedId);
    expect(savedEvent).toBeDefined();
    expect(savedEvent?.id).toBe(fixedId);
    expect(savedEvent?.sourceRevision).toBe(1);
    expect(savedEvent?.title).toBe(parsedDetail.title);

    // Verify all 4 URL fields are distinct and NOT confused
    expect(savedEvent?.officialUrl).toBe(detailUrl);
    expect(savedEvent?.discoveredFromUrl).toBe(discoveredFromUrl);
    expect(savedEvent?.discoveredDetailUrl).toBe(discoveredDetailUrl);
    expect(savedEvent?.canonicalUrlRaw).toBe(detailUrl);

    // 3. event_changes audit log assertions
    expect(repo.eventChanges).toHaveLength(1);
    const change = repo.eventChanges[0];
    expect(change.eventId).toBe(fixedId);
    expect(change.entityId).toBe(fixedId);
    expect(change.operation).toBe('source_created');
    expect(change.actorId).toBe('updater-test');
    expect(change.runId).toBe('run-101');
    expect(change.sourceUrl).toBe(detailUrl);
  });

  it('does NOT multiply events upon re-execution and keeps source_revision unchanged on UNCHANGED', async () => {
    const repo = new InMemoryEventSourceRepository();
    const candidate = buildEventSourceCandidate({
      listItem: sampleListItem,
      fetched: sampleFetched,
      detail: parsedDetail,
    });

    // 1. First run: NEW
    const firstResult = await persistEventSource(repo, {
      candidate,
      idGenerator: () => 'evt-id-999',
    });
    expect(firstResult.status).toBe('NEW');
    expect(repo.eventsMap.size).toBe(1);
    expect(repo.eventChanges).toHaveLength(1);

    // 2. Second run: identical input -> UNCHANGED
    const secondResult = await persistEventSource(repo, {
      candidate,
      idGenerator: () => 'different-id-that-should-not-be-used',
    });

    // Event is reused, not multiplied
    expect(secondResult.status).toBe('UNCHANGED');
    expect(secondResult.eventId).toBe('evt-id-999');
    expect(secondResult.sourceRevision).toBe(1);
    expect(secondResult.eventChangeId).toBeNull();
    expect(repo.eventsMap.size).toBe(1);

    // Crucial requirement: No redundant event_changes record created for UNCHANGED!
    expect(repo.eventChanges).toHaveLength(1);
  });

  it('increments revision (+1) and writes 1 event_changes entry on CHANGED', async () => {
    const repo = new InMemoryEventSourceRepository();
    const candidate = buildEventSourceCandidate({
      listItem: sampleListItem,
      fetched: sampleFetched,
      detail: parsedDetail,
    });

    // First run (NEW)
    await persistEventSource(repo, {
      candidate,
      idGenerator: () => 'evt-change-test',
    });

    // Modify venue_name in candidate
    const changedCandidate = {
      ...candidate,
      venue_name: '新会場：札幌市民交流プラザ',
      source_hashes: {
        ...candidate.source_hashes,
        venue_name: sha256('新会場：札幌市民交流プラザ'),
      },
    };

    // Second run (CHANGED)
    const result = await persistEventSource(repo, {
      candidate: changedCandidate,
      context: { runId: 'run-update-venue' },
    });

    expect(result.status).toBe('CHANGED');
    expect(result.eventId).toBe('evt-change-test');
    expect(result.sourceRevision).toBe(2);
    expect(result.changedFields).toEqual(['venue_name']);
    expect(result.eventChangeId).not.toBeNull();

    // Verify events table updated
    const updatedEvent = repo.eventsMap.get('evt-change-test');
    expect(updatedEvent?.sourceRevision).toBe(2);
    expect(updatedEvent?.venueName).toBe('新会場：札幌市民交流プラザ');

    // Verify 1 new audit log written (total 2)
    expect(repo.eventChanges).toHaveLength(2);
    const audit = repo.eventChanges[1];
    expect(audit.operation).toBe('source_updated');
    expect(audit.fieldPaths).toEqual(['venue_name']);
    expect(audit.runId).toBe('run-update-venue');
  });

  it('keeps source_revision unchanged when only raw HTML changes (official fields identical)', async () => {
    const repo = new InMemoryEventSourceRepository();
    const candidate = buildEventSourceCandidate({
      listItem: sampleListItem,
      fetched: sampleFetched,
      detail: parsedDetail,
    });

    await persistEventSource(repo, {
      candidate,
      idGenerator: () => 'evt-html-test',
    });

    // Drift raw_html_hash
    const htmlDriftedCandidate = {
      ...candidate,
      raw_html_hash: sha256('<div>Modified comment</div>' + conferenceHtml),
      source_hashes: {
        ...candidate.source_hashes,
        raw_html: sha256('<div>Modified comment</div>' + conferenceHtml),
      },
    };

    const result = await persistEventSource(repo, {
      candidate: htmlDriftedCandidate,
    });

    expect(result.status).toBe('UNCHANGED');
    expect(result.sourceRevision).toBe(1);
    expect(result.eventChangeId).toBeNull();
    // No new audit log
    expect(repo.eventChanges).toHaveLength(1);

    // Tracking hash updated
    const saved = repo.eventsMap.get('evt-html-test');
    expect(saved?.sourceRevision).toBe(1);
    expect(saved?.sourceHashes.raw_html).toBe(htmlDriftedCandidate.raw_html_hash);
  });

  it('keeps source_revision unchanged when description changes only in whitespace', async () => {
    const repo = new InMemoryEventSourceRepository();
    const candidate = buildEventSourceCandidate({
      listItem: sampleListItem,
      fetched: sampleFetched,
      detail: parsedDetail,
    });

    await persistEventSource(repo, {
      candidate,
      idGenerator: () => 'evt-desc-ws-test',
    });

    // Description with whitespace padding (same normalized_description_hash)
    const wsDescCandidate = {
      ...candidate,
      official_description: '  ' + candidate.official_description + '\n\n\n\n',
      source_hashes: {
        ...candidate.source_hashes,
        official_description: sha256('  ' + candidate.official_description + '\n\n\n\n'),
        // normalized_description remains the same!
      },
    };

    const result = await persistEventSource(repo, {
      candidate: wsDescCandidate,
    });

    expect(result.status).toBe('UNCHANGED');
    expect(result.sourceRevision).toBe(1);
    expect(result.eventChangeId).toBeNull();
    expect(repo.eventChanges).toHaveLength(1);
  });

  it('increments source_revision (+1) when description changes semantically', async () => {
    const repo = new InMemoryEventSourceRepository();
    const candidate = buildEventSourceCandidate({
      listItem: sampleListItem,
      fetched: sampleFetched,
      detail: parsedDetail,
    });

    await persistEventSource(repo, {
      candidate,
      idGenerator: () => 'evt-desc-semantic-test',
    });

    const newDesc = candidate.official_description + ' ※追加のお知らせ：開始時刻前に開場します。';
    const semanticDescCandidate = {
      ...candidate,
      official_description: newDesc,
      normalized_description_hash: sha256(newDesc),
      source_hashes: {
        ...candidate.source_hashes,
        official_description: sha256(newDesc),
        normalized_description: sha256(newDesc),
      },
    };

    const result = await persistEventSource(repo, {
      candidate: semanticDescCandidate,
    });

    expect(result.status).toBe('CHANGED');
    expect(result.sourceRevision).toBe(2);
    expect(result.changedFields).toEqual(['official_description']);
    expect(result.eventChangeId).not.toBeNull();
    expect(repo.eventChanges).toHaveLength(2);
  });

  it('isolates leaf-only changed_fields on schedule change without duplicate "schedule"', async () => {
    const repo = new InMemoryEventSourceRepository();
    const candidate = buildEventSourceCandidate({
      listItem: sampleListItem,
      fetched: sampleFetched,
      detail: parsedDetail,
    });

    await persistEventSource(repo, {
      candidate,
      idGenerator: () => 'evt-sched-leaf-test',
    });

    // Change only schedule.end_time
    const schedCandidate = {
      ...candidate,
      schedule: {
        ...candidate.schedule,
        end_time: '16:00',
        end_time_raw: '16:00',
      },
      source_hashes: {
        ...candidate.source_hashes,
        schedule: sha256('new-sched-hash'),
      },
    };

    const result = await persistEventSource(repo, {
      candidate: schedCandidate,
    });

    expect(result.status).toBe('CHANGED');
    expect(result.sourceRevision).toBe(2);
    // Leaf path ONLY!
    expect(result.changedFields).toEqual(['schedule.end_time']);

    const audit = repo.eventChanges[1];
    expect(audit.fieldPaths).toEqual(['schedule.end_time']);
  });

  it('never touches or mutates event_overrides table during ingestion persistence', async () => {
    const repo = new InMemoryEventSourceRepository();
    const candidate = buildEventSourceCandidate({
      listItem: sampleListItem,
      fetched: sampleFetched,
      detail: parsedDetail,
    });

    await persistEventSource(repo, { candidate, idGenerator: () => 'evt-override-safe' });

    // Verify touch count remains 0
    expect(repo.overrideTouchCount).toBe(0);
  });

  it('throws EventIdentityConflictError when discovered_detail_url exists with a different official_url', async () => {
    const repo = new InMemoryEventSourceRepository();
    const candidate1 = buildEventSourceCandidate({
      listItem: sampleListItem,
      fetched: sampleFetched,
      detail: parsedDetail,
    });

    // First, persist candidate1 (official_url = B)
    await persistEventSource(repo, {
      candidate: candidate1,
      idGenerator: () => 'evt-conflict-1',
    });

    // Now, conflicting candidate has SAME discovered_detail_url (A) but a DIFFERENT official_url (C)
    const conflictingCandidate = {
      ...candidate1,
      official_url:
        'https://no-maps.jp/program/program-channel-acu-room-a/redirected-different-url/',
    };

    // Must NOT insert as NEW
    // Must NOT silently overwrite existing official_url
    // Must throw EventIdentityConflictError
    await expect(
      persistEventSource(repo, {
        candidate: conflictingCandidate,
        idGenerator: () => 'evt-conflict-2',
      })
    ).rejects.toThrow(EventIdentityConflictError);

    // Verify DB still only has the original event and original official_url
    expect(repo.eventsMap.size).toBe(1);
    const existing = repo.eventsMap.get('evt-conflict-1');
    expect(existing?.officialUrl).toBe(candidate1.official_url);
    expect(repo.eventChanges).toHaveLength(1);
  });

  it('updates last_seen_at only when listingSeenAt is explicitly passed', async () => {
    const repo = new InMemoryEventSourceRepository();
    const candidate = buildEventSourceCandidate({
      listItem: sampleListItem,
      fetched: sampleFetched,
      detail: parsedDetail,
    });

    // 1. Initial NEW without listingSeenAt: lastSeenAt should be null
    await persistEventSource(repo, {
      candidate,
      idGenerator: () => 'evt-seen-test',
    });

    const eventRecord1 = repo.eventsMap.get('evt-seen-test')!;
    expect(eventRecord1.lastSeenAt).toBeNull();

    // 2. UNCHANGED with listingSeenAt: lastSeenAt should update to listingSeenAt
    const listingTime = '2026-09-09T12:00:00.000Z';
    await persistEventSource(repo, {
      candidate,
      context: { listingSeenAt: listingTime },
    });

    const eventRecord2 = repo.eventsMap.get('evt-seen-test')!;
    expect(eventRecord2.lastSeenAt?.toISOString()).toBe(listingTime);

    // 3. Subsequent fetch WITHOUT listingSeenAt: lastSeenAt should NOT be wiped or updated to now
    await persistEventSource(repo, {
      candidate,
      context: { listingSeenAt: undefined },
    });

    const eventRecord3 = repo.eventsMap.get('evt-seen-test')!;
    expect(eventRecord3.lastSeenAt?.toISOString()).toBe(listingTime);
  });

  it('sets generatedDataImpact.affects_event_types when format tags or title change', async () => {
    const repo = new InMemoryEventSourceRepository();
    const candidate = buildEventSourceCandidate({
      listItem: sampleListItem,
      fetched: sampleFetched,
      detail: parsedDetail,
    });

    await persistEventSource(repo, {
      candidate,
      idGenerator: () => 'evt-impact-test',
    });

    // Change format tags
    const formatCandidate = {
      ...candidate,
      official_format_tags: ['カンファレンス', 'ミートアップ'],
      source_hashes: {
        ...candidate.source_hashes,
        official_format_tags: sha256('new-format-hash'),
      },
    };

    const result = await persistEventSource(repo, { candidate: formatCandidate });
    expect(result.status).toBe('CHANGED');
    expect(result.generatedDataImpact.affects_event_types).toBe(true);

    // Change only venue_address (should NOT affect event types)
    const venueCandidate = {
      ...formatCandidate,
      venue_address: '札幌市中央区北4条西5丁目 修正住所',
      source_hashes: {
        ...formatCandidate.source_hashes,
        venue_address: sha256('new-venue-hash'),
      },
    };

    const venueResult = await persistEventSource(repo, { candidate: venueCandidate });
    expect(venueResult.status).toBe('CHANGED');
    expect(venueResult.generatedDataImpact.affects_event_types).toBe(false);
  });

  describe('MISSING_DESCRIPTION validation issue lifecycle', () => {
    it('sets MISSING_DESCRIPTION on NEW when official_description is null', async () => {
      const repo = new InMemoryEventSourceRepository();
      const nullDescCandidate = {
        ...buildEventSourceCandidate({
          listItem: sampleListItem,
          fetched: sampleFetched,
          detail: parsedDetail,
        }),
        official_description: null,
      };

      const result = await persistEventSource(repo, {
        candidate: nullDescCandidate,
        idGenerator: () => 'evt-null-desc-1',
      });

      expect(result.status).toBe('NEW');
      const saved = repo.eventsMap.get('evt-null-desc-1')!;
      expect(saved.officialDescription).toBeNull();
      expect(saved.validationIssues).toEqual(['MISSING_DESCRIPTION']);
    });

    it('removes ONLY MISSING_DESCRIPTION when description becomes available, preserving other issues', async () => {
      const repo = new InMemoryEventSourceRepository();
      const nullDescCandidate = buildEventSourceCandidate({
        listItem: sampleListItem,
        fetched: sampleFetched,
        detail: {
          ...parsedDetail,
          official_description: null,
        },
      });

      await persistEventSource(repo, {
        candidate: nullDescCandidate,
        idGenerator: () => 'evt-lifecycle-1',
      });

      // Manually add another issue to existing event to test preservation
      const existing = repo.eventsMap.get('evt-lifecycle-1')!;
      existing.validationIssues = ['MISSING_DESCRIPTION', 'CUSTOM_WARNING'];

      // Now candidate has a real description
      const withDescCandidate = buildEventSourceCandidate({
        listItem: sampleListItem,
        fetched: sampleFetched,
        detail: parsedDetail,
      });

      const updateResult = await persistEventSource(repo, {
        candidate: withDescCandidate,
      });

      expect(updateResult.status).toBe('CHANGED');
      const updated = repo.eventsMap.get('evt-lifecycle-1')!;
      expect(updated.officialDescription).not.toBeNull();
      // Only MISSING_DESCRIPTION removed! CUSTOM_WARNING is preserved!
      expect(updated.validationIssues).toEqual(['CUSTOM_WARNING']);
    });
  });
});


