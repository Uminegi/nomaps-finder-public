import type { events, eventChanges, updateRuns } from '@nomaps/db';
import type { ExistingEventSourceRecord } from '../ingestion/change-detector';

export type InsertEvent = typeof events.$inferInsert;
export type UpdateEvent = Partial<typeof events.$inferInsert>;
export type InsertEventChange = typeof eventChanges.$inferInsert;
export type InsertEventChangeRecord = InsertEventChange;
export type InsertUpdateRun = typeof updateRuns.$inferInsert;
export type UpdateRun = typeof updateRuns.$inferSelect;
export type EventRecord = typeof events.$inferSelect;

export interface UpdateGeneratedDataRecord {
  generatedSummary: string;
  generatedKeywords: string[];
  generatedEventTypes: any[];
  generationInputHash: string;
  promptVersion: string;
  llmProvider: string;
  llmModel: string;
  generatedAt: Date;
  generationState: string;
  validationResult?: any;
}

export interface ExistingEventSummary {
  id: string;
  officialUrl: string;
  discoveredDetailUrl: string | null;
  disappearanceState: string;
}

export interface EventSourceRepository {
  /**
   * Finds an existing event record by its primary ID.
   */
  findById(id: string): Promise<EventRecord | null>;

  /**
   * Updates ONLY the Generated Data fields of an event.
   * Invariant: Cannot touch facts, overrides, source hashes, or revisions.
   */
  updateGeneratedData(id: string, record: UpdateGeneratedDataRecord): Promise<void>;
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
   * Updates last_seen_at for an existing event seen in a complete listing,
   * even if its subsequent detail fetch failed.
   */
  markEventSeenInListing(id: string, listingSeenAt: Date): Promise<void>;

  /**
   * Updates last_fetch_attempt_at and appends a structured failure issue,
   * preserving all previously saved official data, last_fetched_at, and revisions intact.
   */
  recordFetchAttemptFailure(
    id: string,
    attemptAt: Date,
    issue: string
  ): Promise<void>;

  /**
   * Lists all existing events for a given source_kind to determine listing disappearance.
   */
  getAllEventsForSourceKind(sourceKind: string): Promise<ExistingEventSummary[]>;

  /**
   * Updates the disappearance_state of an event (e.g. 'ACTIVE' <-> 'DISAPPEARED_CANDIDATE').
   */
  updateDisappearanceState(id: string, state: string): Promise<void>;

  /**
   * Inserts an update_runs tracking record.
   */
  insertUpdateRun(run: InsertUpdateRun): Promise<void>;

  /**
   * Updates an update_runs tracking record.
   */
  updateUpdateRun(id: string, run: Partial<InsertUpdateRun>): Promise<void>;

  /**
   * Retrieves the latest previous successful full sync run to compare listing item counts.
   */
  getPreviousSuccessfulFullSync(sourceKind: string): Promise<UpdateRun | null>;

  /**
   * Runs operations within a database transaction.
   */
  runInTransaction<T>(
    operation: (txRepo: EventSourceRepository) => Promise<T>
  ): Promise<T>;
}
