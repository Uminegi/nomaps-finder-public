import type { events, eventChanges } from '@nomaps/db';
import type { ExistingEventSourceRecord } from '../ingestion/change-detector';

export type InsertEvent = typeof events.$inferInsert;
export type UpdateEvent = Partial<typeof events.$inferInsert>;
export type InsertEventChange = typeof eventChanges.$inferInsert;

export interface EventSourceRepository {
  /**
   * Finds an existing event record by (sourceKind, officialUrl).
   */
  findByOfficialUrl(
    sourceKind: string,
    officialUrl: string
  ): Promise<ExistingEventSourceRecord | null>;

  /**
   * Finds an existing event record by (sourceKind, discoveredDetailUrl).
   * Used to detect identity conflicts when a discovered URL redirects to a different final URL.
   */
  findByDiscoveredDetailUrl(
    sourceKind: string,
    discoveredDetailUrl: string
  ): Promise<ExistingEventSourceRecord | null>;

  /**
   * Inserts a newly discovered event record.
   */
  insertEvent(record: InsertEvent): Promise<void>;

  /**
   * Updates an existing event record.
   */
  updateEvent(id: string, record: UpdateEvent): Promise<void>;

  /**
   * Inserts an audit log entry to event_changes.
   */
  insertEventChange(change: InsertEventChangeRecord): Promise<void>;

  /**
   * Runs operations within a database transaction.
   */
  runInTransaction<T>(
    operation: (txRepo: EventSourceRepository) => Promise<T>
  ): Promise<T>;
}

export type InsertEventChangeRecord = InsertEventChange;
