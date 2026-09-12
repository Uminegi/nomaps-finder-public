import { describe, it, expect } from 'vitest';
import {
  formatTokyoToUtcCompact,
  formatInstantToUtcCompact,
  buildGoogleCalendarUrl,
  type CalendarEventInput,
} from '@nomaps/domain';

describe('Google Calendar URL Generator', () => {
  describe('formatTokyoToUtcCompact', () => {
    it('correctly converts Asia/Tokyo (UTC+9) time to UTC compact string', () => {
      // 17:00 JST -> 08:00 UTC
      expect(formatTokyoToUtcCompact('2026-09-25', '17:00')).toBe('20260925T080000Z');
      // 18:30 JST -> 09:30 UTC
      expect(formatTokyoToUtcCompact('2026-09-25', '18:30')).toBe('20260925T093000Z');
      // 09:00 JST -> 00:00 UTC
      expect(formatTokyoToUtcCompact('2026-09-23', '09:00')).toBe('20260923T000000Z');
    });

    it('returns null for invalid date or time strings', () => {
      expect(formatTokyoToUtcCompact('', '17:00')).toBeNull();
      expect(formatTokyoToUtcCompact('2026-09-25', '')).toBeNull();
      expect(formatTokyoToUtcCompact('2026/09/25', '17:00')).toBeNull();
      expect(formatTokyoToUtcCompact('2026-09-25', '25:00')).toBeNull();
      expect(formatTokyoToUtcCompact('2026-09-25', '17:65')).toBeNull();
    });
  });

  describe('buildGoogleCalendarUrl', () => {
    const baseEvent: CalendarEventInput = {
      title: '知財の活用とAI時代における著作権',
      schedule: {
        schedule_type: 'SINGLE_DAY',
        start_date_raw: '2026-09-25',
        end_date_raw: '2026-09-25',
        start_time_raw: '17:00',
        end_time_raw: '18:30',
        start_date: '2026-09-25',
        end_date: '2026-09-25',
        start_time: '17:00',
        end_time: '18:30',
        timezone: 'Asia/Tokyo',
        kind: 'SINGLE_DAY_TIMED',
        start_at: '2026-09-25T17:00:00+09:00',
        end_at: '2026-09-25T18:30:00+09:00',
      },
      venue_name: 'SCARTSコート',
      venue_address: '札幌市中央区北1条西1丁目',
      official_url: 'https://no-maps.jp/2026/program/ai-ip-copyright',
    };

    it('generates deterministic Google Calendar URL for fully verified single day event', () => {
      const url = buildGoogleCalendarUrl(baseEvent);
      expect(url).not.toBeNull();
      expect(url).toContain('https://calendar.google.com/calendar/render?action=TEMPLATE');
      expect(url).toContain('dates=20260925T080000Z%2F20260925T093000Z');
      expect(url).toContain('text=%E7%9F%A5%E8%B2%A1%E3%81%AE%E6%B4%BB%E7%94%A8%E3%81%A8AI%E6%99%82%E4%BB%A3%E3%81%AB%E3%81%8A%E3%81%91%E3%82%8B%E8%91%97%E4%BD%9C%E6%A8%A9');
      expect(url).toContain('ctz=Asia%2FTokyo');
      expect(url).toContain('location=SCARTS%E3%82%B3%E3%83%BC%E3%83%88+%28%E6%9C%AD%E5%B9%8C%E5%B8%82%E4%B8%AD%E5%A4%AE%E5%8C%BA%E5%8C%971%E6%9D%A1%E8%A5%BF1%E4%B8%81%E7%9B%AE%29');
    });

    it('returns null if end_time_raw is missing without fabricating an end time', () => {
      const missingEndEvent: CalendarEventInput = {
        ...baseEvent,
        schedule: {
          ...baseEvent.schedule,
          end_time_raw: '',
          end_time: null,
          end_at: null,
        },
      };
      expect(buildGoogleCalendarUrl(missingEndEvent)).toBeNull();
    });

    it('returns null for MULTI_DAY_UNVERIFIED events', () => {
      const unverifiedEvent: CalendarEventInput = {
        ...baseEvent,
        schedule: {
          ...baseEvent.schedule,
          kind: 'MULTI_DAY_UNVERIFIED',
          start_date_raw: '2026-09-23',
          end_date_raw: '2026-09-27',
        },
      };
      expect(buildGoogleCalendarUrl(unverifiedEvent)).toBeNull();
    });

    it('returns null for UNSPECIFIED events', () => {
      const unspecifiedEvent: CalendarEventInput = {
        ...baseEvent,
        schedule: {
          ...baseEvent.schedule,
          kind: 'UNSPECIFIED',
        },
      };
      expect(buildGoogleCalendarUrl(unspecifiedEvent)).toBeNull();
    });

    it('generates the correct URL from timestamptz values matching the production DB format', () => {
      const productionFormatEvent: CalendarEventInput = {
        ...baseEvent,
        schedule: {
          ...baseEvent.schedule,
          start_date_raw: '2026/9/25',
          end_date_raw: '2026/9/25',
          start_at: '2026-09-25T08:00:00.000Z',
          end_at: '2026-09-25T09:30:00.000Z',
        },
      };

      const url = buildGoogleCalendarUrl(productionFormatEvent);
      expect(url).not.toBeNull();
      expect(url).toContain('dates=20260925T080000Z%2F20260925T093000Z');
    });

    it('returns null when start_at is null', () => {
      expect(
        buildGoogleCalendarUrl({
          ...baseEvent,
          schedule: { ...baseEvent.schedule, start_at: null },
        })
      ).toBeNull();
    });

    it('returns null when end_at is null even if raw end time is present', () => {
      expect(
        buildGoogleCalendarUrl({
          ...baseEvent,
          schedule: { ...baseEvent.schedule, end_at: null },
        })
      ).toBeNull();
    });

    it('does not generate from resolved-looking instants for MULTI_DAY_UNVERIFIED', () => {
      expect(
        buildGoogleCalendarUrl({
          ...baseEvent,
          schedule: { ...baseEvent.schedule, kind: 'MULTI_DAY_UNVERIFIED' },
        })
      ).toBeNull();
    });
  });

  describe('formatInstantToUtcCompact', () => {
    it('preserves the resolved instant while formatting UTC compact output', () => {
      expect(formatInstantToUtcCompact('2026-09-25T17:00:00+09:00')).toBe(
        '20260925T080000Z'
      );
      expect(formatInstantToUtcCompact('2026-09-25T08:00:00.000Z')).toBe(
        '20260925T080000Z'
      );
    });
  });
});
