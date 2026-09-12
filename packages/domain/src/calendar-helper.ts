// packages/domain/src/calendar-helper.ts
import type { Schedule } from './index';

export interface CalendarEventInput {
  title: string;
  schedule: Schedule;
  venue_name: string;
  venue_address?: string | null;
  official_url: string;
}

/**
 * Converts a date string (YYYY-MM-DD) and a 24h time string (HH:mm) in Asia/Tokyo (UTC+9)
 * into a compact UTC string for Google Calendar (YYYYMMDDTHHmm00Z).
 * Returns null if the inputs are missing, invalid, or cannot be parsed deterministically.
 */
export function formatTokyoToUtcCompact(dateStr: string, timeStr: string): string | null {
  const dateMatch = dateStr?.trim().match(/^(\d{4})-(\d{2})-(\d{2})$/);
  const timeMatch = timeStr?.trim().match(/^(\d{1,2}):(\d{2})$/);

  if (!dateMatch || !timeMatch) {
    return null;
  }

  const year = parseInt(dateMatch[1], 10);
  const month = parseInt(dateMatch[2], 10) - 1; // 0-indexed
  const day = parseInt(dateMatch[3], 10);

  const hours = parseInt(timeMatch[1], 10);
  const minutes = parseInt(timeMatch[2], 10);

  if (hours < 0 || hours > 23 || minutes < 0 || minutes > 59) {
    return null;
  }

  // Create Date treating the time as Asia/Tokyo (UTC+9)
  // UTC timestamp = Date.UTC(year, month, day, hours - 9, minutes, 0)
  const utcDate = new Date(Date.UTC(year, month, day, hours - 9, minutes, 0));

  const pad = (n: number) => String(n).padStart(2, '0');
  const uYear = utcDate.getUTCFullYear();
  const uMonth = pad(utcDate.getUTCMonth() + 1);
  const uDay = pad(utcDate.getUTCDate());
  const uHour = pad(utcDate.getUTCHours());
  const uMin = pad(utcDate.getUTCMinutes());

  return `${uYear}${uMonth}${uDay}T${uHour}${uMin}00Z`;
}

/**
 * Formats an already-resolved ISO 8601 instant as Google Calendar UTC compact time.
 * A timezone designator is required so that local time is never guessed.
 */
export function formatInstantToUtcCompact(instant: string): string | null {
  const normalized = instant?.trim();
  if (
    !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/.test(normalized)
  ) {
    return null;
  }

  const parsed = new Date(normalized);
  if (Number.isNaN(parsed.getTime())) {
    return null;
  }

  return parsed.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}Z$/, 'Z');
}

/**
 * Generates a deterministic Google Calendar URL for an event.
 * Strictly adheres to the rule: only generates when exact start and end times are verified.
 * Returns null for unverified schedules (e.g., MULTI_DAY_UNVERIFIED) or unresolved instants.
 */
export function buildGoogleCalendarUrl(event: CalendarEventInput): string | null {
  const { schedule, title, venue_name, venue_address, official_url } = event;

  // Strictly verify schedule kind: only SINGLE_DAY_TIMED with verified start and end is eligible
  if (!schedule || schedule.kind !== 'SINGLE_DAY_TIMED') {
    return null;
  }

  // Both instants must already be resolved from verified source facts.
  // Never guess a timezone or fabricate a missing end time.
  if (!schedule.start_at || !schedule.end_at) {
    return null;
  }

  const startUtc = formatInstantToUtcCompact(schedule.start_at);
  const endUtc = formatInstantToUtcCompact(schedule.end_at);

  if (!startUtc || !endUtc) {
    return null;
  }

  // Google Calendar parameter encoding
  const location = venue_address ? `${venue_name} (${venue_address})` : venue_name;
  const details = `NoMaps 2026 公式詳細ページ:\n${official_url}`;

  const params = new URLSearchParams({
    action: 'TEMPLATE',
    text: title,
    dates: `${startUtc}/${endUtc}`,
    location,
    details,
    ctz: 'Asia/Tokyo',
  });

  return `https://calendar.google.com/calendar/render?${params.toString()}`;
}
