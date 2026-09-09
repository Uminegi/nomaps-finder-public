import type {
  EventSourceCandidate,
  ChangeDetectionResult,
  ChangeDetectionStatus,
  GeneratedDataImpact,
  FieldChangeDetail,
  Schedule,
} from '@nomaps/domain';

export interface ExistingEventSourceRecord {
  id: string;
  source_revision: number;
  source_hashes: Record<string, string>;
  raw_html_hash?: string;
  // Optional field values to detect sub-field changes like schedule.end_time
  title?: string;
  schedule?: Schedule;
  venue_name?: string;
  venue_address?: string | null;
  venue_url?: string | null;
  participation_raw?: string;
  official_description?: string;
  official_categories?: string[];
}

/**
 * Key official fields that constitute a semantic change to the Event Source.
 * A change in any of these fields mandates incrementing the source_revision.
 */
const CRITICAL_SOURCE_FIELDS = [
  'title',
  'official_tags_raw',
  'official_categories',
  'official_format_tags',
  'schedule',
  'venue_name',
  'venue_address',
  'venue_url',
  'participation_raw',
  'official_description',
] as const;

/**
 * Pure function to detect changes between a newly constructed EventSourceCandidate
 * and an existing Event Source record in the database.
 *
 * Rules:
 * 1. If existing record is null: Status is 'NEW', source_revision = 1, should_increment = false.
 * 2. If all critical source fields have identical hashes:
 *    - Status is 'UNCHANGED'.
 *    - source_revision is preserved (does NOT increment).
 *    - If raw_html_hash changed, it is reported via raw_html_changed = true, but does NOT trigger a revision increment.
 * 3. If any critical source field has changed:
 *    - Status is 'CHANGED'.
 *    - source_revision increments (next_source_revision = previous + 1).
 *    - changed_fields lists all changed field paths with granular detail (e.g. "schedule.end_time").
 *    - generated_data_impact details which downstream generations need updating
 *      (e.g. summary is NOT regenerated if only schedule or venue changed).
 */
export function detectEventSourceChanges(
  candidate: EventSourceCandidate,
  existing: ExistingEventSourceRecord | null
): ChangeDetectionResult {
  // Case 1: Brand new event
  if (!existing) {
    return {
      status: 'NEW',
      event_id: candidate.id,
      previous_source_revision: null,
      next_source_revision: 1,
      should_increment_revision: false,
      changed_fields: [],
      field_changes: [],
      raw_html_changed: true,
      normalized_description_changed: true,
      generated_data_impact: {
        affects_summary: true,
        affects_keywords: true,
        affects_embedding: true,
        affects_participation: true,
        affects_schedule: true,
        affects_venue: true,
      },
    };
  }

  const changedFields: string[] = [];
  const fieldChanges: FieldChangeDetail[] = [];

  // Check each critical official field
  for (const field of CRITICAL_SOURCE_FIELDS) {
    const currentHash = candidate.source_hashes[field];
    const previousHash = existing.source_hashes?.[field];

    if (!previousHash || currentHash !== previousHash) {
      // If schedule changed, detect which sub-properties changed if detailed existing schedule is present
      if (field === 'schedule') {
        changedFields.push('schedule');
        if (existing.schedule) {
          const sCurr = candidate.schedule;
          const sPrev = existing.schedule;
          if (sCurr.start_date !== sPrev.start_date) changedFields.push('schedule.start_date');
          if (sCurr.end_date !== sPrev.end_date) changedFields.push('schedule.end_date');
          if (sCurr.start_time !== sPrev.start_time) changedFields.push('schedule.start_time');
          if (sCurr.end_time !== sPrev.end_time) changedFields.push('schedule.end_time');
          if (sCurr.kind !== sPrev.kind) changedFields.push('schedule.kind');
          if (sCurr.start_at !== sPrev.start_at) changedFields.push('schedule.start_at');
          if (sCurr.end_at !== sPrev.end_at) changedFields.push('schedule.end_at');
        }
      } else {
        changedFields.push(field);
      }

      fieldChanges.push({
        field,
        previous_hash: previousHash,
        current_hash: currentHash,
      });
    }
  }

  // Check raw_html change (for audit/tracking)
  const prevRawHtmlHash =
    existing.raw_html_hash ?? existing.source_hashes?.raw_html;
  const rawHtmlChanged =
    prevRawHtmlHash !== undefined && candidate.raw_html_hash !== prevRawHtmlHash;

  // Check normalized description change
  const prevNormDescHash = existing.source_hashes?.normalized_description;
  const normalizedDescChanged =
    prevNormDescHash === undefined ||
    candidate.normalized_description_hash !== prevNormDescHash;

  const isChanged = changedFields.length > 0;
  const status: ChangeDetectionStatus = isChanged ? 'CHANGED' : 'UNCHANGED';
  const shouldIncrementRevision = isChanged;
  const nextSourceRevision = shouldIncrementRevision
    ? existing.source_revision + 1
    : existing.source_revision;

  // Granular downstream generation impact evaluation
  const titleChanged = changedFields.includes('title');
  const categoriesChanged = changedFields.includes('official_categories');
  const tagsChanged =
    changedFields.includes('official_tags_raw') ||
    changedFields.includes('official_format_tags');
  const descChanged =
    changedFields.includes('official_description') && normalizedDescChanged;
  const scheduleChanged = changedFields.some((f) => f.startsWith('schedule'));
  const venueChanged =
    changedFields.includes('venue_name') ||
    changedFields.includes('venue_address') ||
    changedFields.includes('venue_url');
  const participationChanged = changedFields.includes('participation_raw');

  const generatedDataImpact: GeneratedDataImpact = {
    // Summary is only affected by meaningful changes to title, categories, or normalized description
    // (Never by schedule or venue alone)
    affects_summary: titleChanged || descChanged || categoriesChanged,
    affects_keywords: titleChanged || descChanged || categoriesChanged || tagsChanged,
    // Embedding includes search text components
    affects_embedding: titleChanged || descChanged || categoriesChanged || tagsChanged,
    affects_participation: participationChanged,
    affects_schedule: scheduleChanged,
    affects_venue: venueChanged,
  };

  return {
    status,
    event_id: candidate.id,
    previous_source_revision: existing.source_revision,
    next_source_revision: nextSourceRevision,
    should_increment_revision: shouldIncrementRevision,
    changed_fields: changedFields,
    field_changes: fieldChanges,
    raw_html_changed: rawHtmlChanged,
    normalized_description_changed: normalizedDescChanged,
    generated_data_impact: generatedDataImpact,
  };
}
