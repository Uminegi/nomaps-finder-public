import { randomUUID } from 'node:crypto';
import type {
  EventSourceCandidate,
  ChangeDetectionResult,
  ChangeDetectionStatus,
  GeneratedDataImpact,
} from '@nomaps/domain';
import { detectEventSourceChanges } from '../ingestion/change-detector';
import type {
  EventSourceRepository,
  InsertEvent,
  UpdateEvent,
  InsertEventChangeRecord,
} from './event-source-repository';

export interface PersistEventSourceInput {
  candidate: EventSourceCandidate;
  context?: {
    runId?: string;
    actorId?: string;
    occurredAt?: string;
  };
  idGenerator?: () => string;
}

export interface PersistEventSourceResult {
  eventId: string;
  status: ChangeDetectionStatus;
  sourceRevision: number;
  changedFields: string[];
  eventChangeId: string | null;
  generatedDataImpact: GeneratedDataImpact;
  detection: ChangeDetectionResult;
}

/**
 * Persists an EventSourceCandidate to the database with atomic transaction and audit tracking.
 *
 * Architecture & Invariant Rules:
 * 1. Identity: Matches existing records strictly via (source_kind, official_url). Never matches by title fuzziness.
 * 2. ID Generation: Newly discovered events receive an application event ID generated strictly in this persistence layer
 *    via crypto.randomUUID() or injected idGenerator. Existing event IDs are never rewritten.
 * 3. NEW: Inserts the official event record (source_revision = 1), sets tracking timestamps, and creates 1 audit entry in event_changes.
 * 4. UNCHANGED: Only updates metadata (last_seen_at, last_fetch_attempt_at, last_fetched_at, last_parsed_at, source_hashes).
 *    Does NOT increment source_revision and does NOT write any redundant event_changes record.
 * 5. CHANGED: Updates official fields, increments source_revision (+1), updates metadata, and creates 1 audit entry in event_changes.
 * 6. Overrides Isolation: Never inserts, updates, deletes, or overwrites event_overrides.
 * 7. Transaction Scope: Pure DB operations only. No external HTTP or LLM calls are maintained in the transaction.
 */
export async function persistEventSource(
  repository: EventSourceRepository,
  input: PersistEventSourceInput
): Promise<PersistEventSourceResult> {
  const { candidate, context, idGenerator } = input;
  const nowIso = context?.occurredAt ?? new Date().toISOString();
  const nowDate = new Date(nowIso);
  const actorId = context?.actorId ?? 'updater-bot';

  // 1. Locate existing event record outside or inside transaction
  const existing = await repository.findByOfficialUrl(
    candidate.source_kind,
    candidate.official_url
  );

  // 2. Perform pure change detection
  const detection = detectEventSourceChanges(candidate, existing);

  // 3. Atomically persist changes within a short database transaction
  return await repository.runInTransaction(async (tx) => {
    if (detection.status === 'NEW') {
      const newEventId = idGenerator ? idGenerator() : randomUUID();
      detection.event_id = newEventId;

      const insertRecord: InsertEvent = {
        id: newEventId,
        sourceKind: candidate.source_kind,
        editionYear: candidate.edition_year,
        officialUrl: candidate.official_url,
        discoveredFromUrl: candidate.discovered_from_url,
        discoveredDetailUrl: candidate.discovered_detail_url,
        canonicalUrlRaw: candidate.canonical_url_raw,
        title: candidate.title,
        officialTagsRaw: candidate.official_tags_raw,
        officialCategories: candidate.official_categories,
        officialFormatTags: candidate.official_format_tags,

        // Schedule
        scheduleStartDateRaw: candidate.schedule.start_date_raw,
        scheduleEndDateRaw: candidate.schedule.end_date_raw,
        scheduleStartTimeRaw: candidate.schedule.start_time_raw,
        scheduleEndTimeRaw: candidate.schedule.end_time_raw,
        scheduleStartDate: candidate.schedule.start_date,
        scheduleEndDate: candidate.schedule.end_date,
        scheduleStartTime: candidate.schedule.start_time,
        scheduleEndTime: candidate.schedule.end_time,
        scheduleTimezone: candidate.schedule.timezone,
        scheduleKind: candidate.schedule.kind,
        scheduleStartAt: candidate.schedule.start_at
          ? new Date(candidate.schedule.start_at)
          : null,
        scheduleEndAt: candidate.schedule.end_at
          ? new Date(candidate.schedule.end_at)
          : null,

        // Venue & Participation
        venueName: candidate.venue_name,
        venueAddress: candidate.venue_address,
        venueUrl: candidate.venue_url,
        participationRaw: candidate.participation_raw,
        officialDescription: candidate.official_description,

        // Metadata & Tracking
        firstSeenAt: nowDate,
        lastSeenAt: nowDate,
        lastFetchAttemptAt: new Date(candidate.fetched_at),
        lastFetchedAt: new Date(candidate.fetched_at),
        lastParsedAt: new Date(candidate.last_parsed_at),
        sourceRevision: 1,
        sourceHashes: candidate.source_hashes,
        validationIssues: [],
        visibility: 'PUBLISHED',
        disappearanceState: 'ACTIVE',
      };

      await tx.insertEvent(insertRecord);

      // Audit log entry in event_changes
      const changeId = randomUUID();
      const changeRecord: InsertEventChangeRecord = {
        id: changeId,
        entityType: 'event',
        entityId: newEventId,
        eventId: newEventId,
        operation: 'source_created',
        fieldPaths: ['*'],
        oldValues: null,
        newValues: {
          official_url: candidate.official_url,
          title: candidate.title,
          source_revision: 1,
          source_hashes: candidate.source_hashes,
        },
        actorType: 'UPDATER',
        actorId,
        reason: 'Newly discovered event source created',
        sourceUrl: candidate.official_url,
        runId: context?.runId ?? null,
        occurredAt: nowDate,
      };

      await tx.insertEventChange(changeRecord);

      return {
        eventId: newEventId,
        status: 'NEW',
        sourceRevision: 1,
        changedFields: [],
        eventChangeId: changeId,
        generatedDataImpact: detection.generated_data_impact,
        detection,
      };
    }

    if (detection.status === 'UNCHANGED') {
      const eventId = existing!.id;
      detection.event_id = eventId;

      // Update only fetch/tracking metadata without touching official data or source_revision
      const updateRecord: UpdateEvent = {
        lastSeenAt: nowDate,
        lastFetchAttemptAt: new Date(candidate.fetched_at),
        lastFetchedAt: new Date(candidate.fetched_at),
        lastParsedAt: new Date(candidate.last_parsed_at),
        sourceHashes: candidate.source_hashes, // Updates raw_html_hash if drifted
      };

      await tx.updateEvent(eventId, updateRecord);

      // Invariant: Do NOT create redundant event_changes record for UNCHANGED
      return {
        eventId,
        status: 'UNCHANGED',
        sourceRevision: existing!.source_revision,
        changedFields: [],
        eventChangeId: null,
        generatedDataImpact: detection.generated_data_impact,
        detection,
      };
    }

    // CHANGED
    const eventId = existing!.id;
    detection.event_id = eventId;
    const nextRevision = detection.next_source_revision;

    const updateRecord: UpdateEvent = {
      title: candidate.title,
      officialTagsRaw: candidate.official_tags_raw,
      officialCategories: candidate.official_categories,
      officialFormatTags: candidate.official_format_tags,
      discoveredFromUrl: candidate.discovered_from_url,
      discoveredDetailUrl: candidate.discovered_detail_url,
      canonicalUrlRaw: candidate.canonical_url_raw,

      // Schedule
      scheduleStartDateRaw: candidate.schedule.start_date_raw,
      scheduleEndDateRaw: candidate.schedule.end_date_raw,
      scheduleStartTimeRaw: candidate.schedule.start_time_raw,
      scheduleEndTimeRaw: candidate.schedule.end_time_raw,
      scheduleStartDate: candidate.schedule.start_date,
      scheduleEndDate: candidate.schedule.end_date,
      scheduleStartTime: candidate.schedule.start_time,
      scheduleEndTime: candidate.schedule.end_time,
      scheduleTimezone: candidate.schedule.timezone,
      scheduleKind: candidate.schedule.kind,
      scheduleStartAt: candidate.schedule.start_at
        ? new Date(candidate.schedule.start_at)
        : null,
      scheduleEndAt: candidate.schedule.end_at
        ? new Date(candidate.schedule.end_at)
        : null,

      // Venue & Participation
      venueName: candidate.venue_name,
      venueAddress: candidate.venue_address,
      venueUrl: candidate.venue_url,
      participationRaw: candidate.participation_raw,
      officialDescription: candidate.official_description,

      // Tracking & Revision
      lastSeenAt: nowDate,
      lastFetchAttemptAt: new Date(candidate.fetched_at),
      lastFetchedAt: new Date(candidate.fetched_at),
      lastParsedAt: new Date(candidate.last_parsed_at),
      sourceRevision: nextRevision,
      sourceHashes: candidate.source_hashes,
    };

    await tx.updateEvent(eventId, updateRecord);

    // Record audit entry in event_changes
    const changeId = randomUUID();
    const changeRecord: InsertEventChangeRecord = {
      id: changeId,
      entityType: 'event',
      entityId: eventId,
      eventId: eventId,
      operation: 'source_updated',
      fieldPaths: detection.changed_fields,
      oldValues: {
        source_revision: existing!.source_revision,
      },
      newValues: {
        source_revision: nextRevision,
        changed_fields: detection.changed_fields,
        field_changes: detection.field_changes,
      },
      actorType: 'UPDATER',
      actorId,
      reason: `Official event source changed: ${detection.changed_fields.join(', ')}`,
      sourceUrl: candidate.official_url,
      runId: context?.runId ?? null,
      occurredAt: nowDate,
    };

    await tx.insertEventChange(changeRecord);

    return {
      eventId,
      status: 'CHANGED',
      sourceRevision: nextRevision,
      changedFields: detection.changed_fields,
      eventChangeId: changeId,
      generatedDataImpact: detection.generated_data_impact,
      detection,
    };
  });
}
