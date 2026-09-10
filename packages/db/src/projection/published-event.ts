import type {
  PublishedEvent,
  Schedule,
  ParticipationDisplay,
  EventType,
} from '@nomaps/domain';
import { resolvePublishedEventTypes } from '@nomaps/domain';
import type { Event } from '../schema/events';
import type { EventOverride } from '../schema/event-overrides';

/**
 * Pure projection function that composes a PublishedEvent from:
 * 1. Event Source (Official Facts stored in events table)
 * 2. Event Generated (Pre-computed summaries/keywords stored in events table)
 * 3. Event Override (Manual edits stored in event_overrides table)
 *
 * Adheres strictly to docs/data-model.md section 7.3 field-by-field precedence:
 * - Facts (Title, Schedule, Venue): Override -> Official (NEVER falls back to Generated!)
 * - Summary: Override -> Generated Summary -> empty string
 * - Keywords: Override -> Generated Keywords -> empty array
 * - Event Types: Override -> Official categorization mapping -> Generated -> ['OTHER']
 * - Participation: Override -> Verified Rule results -> Safe raw_label fallback
 */
export function composePublishedEvent(
  event: Event,
  override?: EventOverride | null
): PublishedEvent {
  const patch = override?.patch;

  // 1. Facts: Title (Override -> Official, NO Generated fallback)
  const title = patch?.title !== undefined ? patch.title : event.title;

  // 2. Facts: Schedule (Override -> Official, NO Generated fallback)
  const officialSchedule: Schedule = {
    start_date_raw: event.scheduleStartDateRaw,
    end_date_raw: event.scheduleEndDateRaw,
    start_time_raw: event.scheduleStartTimeRaw,
    end_time_raw: event.scheduleEndTimeRaw,
    start_date: event.scheduleStartDate,
    end_date: event.scheduleEndDate,
    start_time: event.scheduleStartTime,
    end_time: event.scheduleEndTime,
    timezone: event.scheduleTimezone,
    kind: event.scheduleKind as Schedule['kind'],
    start_at: event.scheduleStartAt ? event.scheduleStartAt.toISOString() : null,
    end_at: event.scheduleEndAt ? event.scheduleEndAt.toISOString() : null,
  };
  const schedule = patch?.schedule !== undefined ? patch.schedule : officialSchedule;

  // 3. Facts: Venue (Override -> Official, NO Generated fallback)
  const venueName = patch?.venue_name !== undefined ? patch.venue_name : event.venueName;
  const venueAddress =
    patch?.venue_address !== undefined ? patch.venue_address : event.venueAddress;
  const venueUrl = patch?.venue_url !== undefined ? patch.venue_url : event.venueUrl;

  // 4. Summary (Override -> Generated)
  const summary = patch?.summary !== undefined ? patch.summary : (event.generatedSummary || '');

  // 5. Keywords (Override -> Generated)
  const keywords =
    patch?.keywords !== undefined ? patch.keywords : (event.generatedKeywords ?? []);

  // 6. Event Types (Multi-Tier Deterministic Resolution: Override -> Confirmed Official -> Source Rules -> Generated Validated -> OTHER)
  const resolution = resolvePublishedEventTypes({
    eventId: event.id,
    title: event.title,
    officialDescription: event.officialDescription,
    officialCategories: (event.officialCategories as string[]) ?? [],
    officialFormatTags: (event.officialFormatTags as string[]) ?? [],
    generatedEventTypes: (event.generatedEventTypes as EventType[]) ?? [],
    manualOverridePatch: patch,
  });
  const eventTypes = resolution.eventTypes;

  // 7. Participation (Override -> Verified Rule -> Safe raw_label fallback)
  let participation: ParticipationDisplay;
  if (patch?.participation !== undefined) {
    participation = patch.participation;
  } else {
    participation = {
      raw_label: event.participationRaw,
      registration_status: event.participationRegistrationStatus ?? 'UNKNOWN',
      display_pattern: event.participationDisplayPattern ?? 'UNKNOWN',
      price_rows: (event.participationPriceRows as ParticipationDisplay['price_rows']) ?? [],
      note: event.participationNote ?? '参加条件は詳細をご確認ください',
      needs_review: event.participationNeedsReview ?? false,
    };
  }

  // 8. Visibility
  const isVisible =
    patch?.is_visible !== undefined ? patch.is_visible : event.visibility === 'PUBLISHED';

  return {
    event_id: event.id,
    title,
    official_categories: event.officialCategories ?? [],
    event_types: eventTypes,
    schedule,
    venue_name: venueName,
    venue_address: venueAddress,
    venue_url: venueUrl,
    summary,
    keywords,
    participation,
    official_url: event.officialUrl,
    last_fetched_at: event.lastFetchedAt ? event.lastFetchedAt.toISOString() : null,
    warnings: event.validationIssues ?? [],
    is_visible: isVisible,
  };
}
