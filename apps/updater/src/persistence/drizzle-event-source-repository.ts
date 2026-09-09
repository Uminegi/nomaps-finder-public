import { events, eventChanges, and, eq, type NomapsDatabase } from '@nomaps/db';
import type {
  EventSourceRepository,
  InsertEvent,
  UpdateEvent,
  InsertEventChangeRecord,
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
 * - Pure repository without high-level business decisions (business logic remains in persistEventSource).
 */
export class DrizzleEventSourceRepository implements EventSourceRepository {
  constructor(private readonly db: DrizzleSession) {}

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

  async runInTransaction<T>(
    operation: (txRepo: EventSourceRepository) => Promise<T>
  ): Promise<T> {
    return await this.db.transaction(async (tx: any) => {
      const txRepo = new DrizzleEventSourceRepository(tx);
      return await operation(txRepo);
    });
  }

  private toExistingRecord(row: typeof events.$inferSelect): ExistingEventSourceRecord {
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
