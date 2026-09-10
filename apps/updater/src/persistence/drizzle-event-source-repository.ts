import {
  events,
  eventChanges,
  updateRuns,
  and,
  eq,
  desc,
  type NomapsDatabase,
} from '@nomaps/db';
import type {
  EventSourceRepository,
  InsertEvent,
  UpdateEvent,
  InsertEventChangeRecord,
  InsertUpdateRun,
  UpdateRun,
  ExistingEventSummary,
  UpdateGeneratedDataRecord,
  EventRecord,
} from './event-source-repository';
import type { ExistingEventSourceRecord } from '../ingestion/change-detector';

// Supports both NomapsDatabase client and Drizzle transaction contexts
type DrizzleSession = {
  select: NomapsDatabase['select'];
  insert: NomapsDatabase['insert'];
  update: NomapsDatabase['update'];
  transaction: NomapsDatabase['transaction'];
};

/**
 * Concrete implementation of EventSourceRepository utilizing Drizzle ORM and PostgreSQL.
 *
 * Invariant Rules:
 * - Direct server-side SQL queries only (no client-side Supabase REST APIs).
 * - Preserves strict identity resolution via (source_kind, official_url) and (source_kind, discovered_detail_url).
 * - Pure repository without high-level business decisions (business logic remains in persistEventSource / crawler).
 */
export class DrizzleEventSourceRepository implements EventSourceRepository {
  constructor(private readonly db: DrizzleSession) {}

  async findById(id: string): Promise<EventRecord | null> {
    const rows = await this.db
      .select()
      .from(events)
      .where(eq(events.id, id))
      .limit(1);
    return rows[0] ?? null;
  }

  async updateGeneratedData(
    id: string,
    record: UpdateGeneratedDataRecord
  ): Promise<void> {
    await this.db
      .update(events)
      .set({
        generatedSummary: record.generatedSummary,
        generatedKeywords: record.generatedKeywords,
        generatedEventTypes: record.generatedEventTypes,
        generationInputHash: record.generationInputHash,
        promptVersion: record.promptVersion,
        llmProvider: record.llmProvider,
        llmModel: record.llmModel,
        generatedAt: record.generatedAt,
        generationState: record.generationState,
        validationResult: (record.validationResult as any) ?? null,
        updatedAt: new Date(),
      })
      .where(eq(events.id, id));
  }

  async findByOfficialUrl(
    sourceKind: string,
    officialUrl: string
  ): Promise<ExistingEventSourceRecord | null> {
    const rows = await this.db
      .select()
      .from(events)
      .where(and(eq(events.sourceKind, sourceKind), eq(events.officialUrl, officialUrl)))
      .limit(1);

    if (rows.length === 0) {
      return null;
    }

    return this.toExistingRecord(rows[0]);
  }

  async findByDiscoveredDetailUrl(
    sourceKind: string,
    discoveredDetailUrl: string
  ): Promise<ExistingEventSourceRecord | null> {
    const rows = await this.db
      .select()
      .from(events)
      .where(
        and(
          eq(events.sourceKind, sourceKind),
          eq(events.discoveredDetailUrl, discoveredDetailUrl)
        )
      )
      .limit(1);

    if (rows.length === 0) {
      return null;
    }

    return this.toExistingRecord(rows[0]);
  }

  async insertEvent(record: InsertEvent): Promise<void> {
    await this.db.insert(events).values(record);
  }

  async updateEvent(id: string, record: UpdateEvent): Promise<void> {
    await this.db.update(events).set(record).where(eq(events.id, id));
  }

  async insertEventChange(change: InsertEventChangeRecord): Promise<void> {
    await this.db.insert(eventChanges).values(change);
  }

  async markEventSeenInListing(id: string, listingSeenAt: Date): Promise<void> {
    await this.db
      .update(events)
      .set({ lastSeenAt: listingSeenAt })
      .where(eq(events.id, id));
  }

  async recordFetchAttemptFailure(
    id: string,
    attemptAt: Date,
    issue: string
  ): Promise<void> {
    const row = await this.db
      .select({ issues: events.validationIssues })
      .from(events)
      .where(eq(events.id, id))
      .limit(1);

    const existingIssues = (row[0]?.issues ?? []) as string[];
    const updatedIssues = existingIssues.includes(issue)
      ? existingIssues
      : [...existingIssues, issue];

    await this.db
      .update(events)
      .set({
        lastFetchAttemptAt: attemptAt,
        validationIssues: updatedIssues,
      })
      .where(eq(events.id, id));
  }

  async getAllEventsForSourceKind(
    sourceKind: string
  ): Promise<ExistingEventSummary[]> {
    const rows = await this.db
      .select({
        id: events.id,
        officialUrl: events.officialUrl,
        discoveredDetailUrl: events.discoveredDetailUrl,
        disappearanceState: events.disappearanceState,
      })
      .from(events)
      .where(eq(events.sourceKind, sourceKind));

    return rows;
  }

  async updateDisappearanceState(id: string, state: string): Promise<void> {
    await this.db
      .update(events)
      .set({ disappearanceState: state })
      .where(eq(events.id, id));
  }

  async insertUpdateRun(run: InsertUpdateRun): Promise<void> {
    await this.db.insert(updateRuns).values(run);
  }

  async updateUpdateRun(id: string, run: Partial<InsertUpdateRun>): Promise<void> {
    await this.db.update(updateRuns).set(run).where(eq(updateRuns.id, id));
  }

  async getPreviousSuccessfulFullSync(
    _sourceKind: string
  ): Promise<UpdateRun | null> {
    const rows = await this.db
      .select()
      .from(updateRuns)
      .where(
        and(
          eq(updateRuns.jobType, 'FULL_SYNC'),
          eq(updateRuns.status, 'SUCCEEDED')
        )
      )
      .orderBy(desc(updateRuns.finishedAt))
      .limit(1);

    return rows[0] ?? null;
  }

  async runInTransaction<T>(
    operation: (txRepo: EventSourceRepository) => Promise<T>
  ): Promise<T> {
    return await this.db.transaction(async (tx: any) => {
      const txRepo = new DrizzleEventSourceRepository(tx);
      return await operation(txRepo);
    });
  }

  private toExistingRecord(
    row: typeof events.$inferSelect
  ): ExistingEventSourceRecord {
    return {
      id: row.id,
      source_kind: row.sourceKind,
      official_url: row.officialUrl,
      discovered_detail_url: row.discoveredDetailUrl ?? undefined,
      source_revision: row.sourceRevision,
      source_hashes: (row.sourceHashes ?? {}) as Record<string, string>,
      raw_html_hash: (row.sourceHashes as Record<string, string>)?.raw_html,
      title: row.title,
      venue_name: row.venueName,
      venue_address: row.venueAddress,
      venue_url: row.venueUrl,
      participation_raw: row.participationRaw,
      official_description: row.officialDescription,
      official_categories: (row.officialCategories ?? []) as string[],
      validation_issues: (row.validationIssues ?? []) as string[],
      schedule: {
        start_date_raw: row.scheduleStartDateRaw,
        end_date_raw: row.scheduleEndDateRaw,
        start_time_raw: row.scheduleStartTimeRaw,
        end_time_raw: row.scheduleEndTimeRaw,
        start_date: row.scheduleStartDate,
        end_date: row.scheduleEndDate,
        start_time: row.scheduleStartTime,
        end_time: row.scheduleEndTime,
        timezone: row.scheduleTimezone,
        kind: row.scheduleKind as any,
        start_at: row.scheduleStartAt ? row.scheduleStartAt.toISOString() : null,
        end_at: row.scheduleEndAt ? row.scheduleEndAt.toISOString() : null,
      },
    };
  }
}
