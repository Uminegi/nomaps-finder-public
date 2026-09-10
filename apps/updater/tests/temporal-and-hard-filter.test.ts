import { describe, it, expect } from 'vitest';
import type { PublishedEvent, ParsedUserQuery } from '@nomaps/domain';
import {
  evaluateHardConstraints,
  computeLexicalScore,
  computePreferenceScore,
} from '../src/search/hybrid-search-service';

function createMockPublishedEvent(overrides: Partial<PublishedEvent> = {}): PublishedEvent {
  return {
    event_id: 'test-event-1',
    title: '北海道生成AIサミット2026',
    official_categories: ['CONFERENCE', 'GOVERNMENT'],
    event_types: ['SESSION'],
    schedule: {
      kind: 'SINGLE_DAY_TIMED',
      start_date_raw: '9/25(金)',
      end_date_raw: '9/25(金)',
      start_time_raw: '14:00',
      end_time_raw: '16:00',
      start_date: '2026-09-25',
      end_date: '2026-09-25',
      start_time: '14:00',
      end_time: '16:00',
      timezone: 'Asia/Tokyo',
      start_at: '2026-09-25T14:00:00+09:00',
      end_at: '2026-09-25T16:00:00+09:00',
    },
    venue_name: '札幌市民交流プラザ SCARTSコート',
    venue_address: '札幌市中央区北1条西1丁目',
    venue_url: null,
    summary: '生成AIの社会実装と自治体DXにおける活用の可能性を議論するセッションです。',
    keywords: ['生成AI', '自治体DX', '北海道', 'SCARTS'],
    participation: {
      raw_label: '無料（要事前申込）',
      registration_status: 'REQUIRED',
      display_pattern: 'FREE_REGISTRATION',
      price_rows: [{ label: '参加費', value: '無料' }],
      note: null,
      needs_review: false,
    },
    official_url: 'https://no-maps.jp/program/test-event-1',
    last_fetched_at: '2026-09-09T00:00:00Z',
    warnings: [],
    is_visible: true,
    ...overrides,
  };
}

function createBaseParsedQuery(overrides: Partial<ParsedUserQuery> = {}): ParsedUserQuery {
  return {
    intent: 'EVENT_DISCOVERY',
    topics: ['AI'],
    categories: [],
    event_types: [],
    temporal: {
      has_explicit_constraint: false,
      target_dates: [],
      daypart: 'NONE',
      time_relation: 'NONE',
      allow_past: false,
    },
    participation: { is_free_required: false },
    raw_query: 'AIイベント',
    fallback_used: false,
    ...overrides,
  };
}

describe('Hard Constraints & Temporal Evaluation', () => {
  // Fixed now: 2026-09-25 15:00:00 JST (event is ongoing from 14:00 to 16:00)
  const fixedNow = new Date('2026-09-25T06:00:00Z'); // 15:00 JST
  const timeZone = 'Asia/Tokyo';

  it('rejects hidden (is_visible=false) events', () => {
    const pub = createMockPublishedEvent({ is_visible: false });
    const query = createBaseParsedQuery();
    const res = evaluateHardConstraints(pub, query, fixedNow, timeZone);
    expect(res.passed).toBe(false);
  });

  describe('Event Type: REQUIRED vs PREFERENCE', () => {
    it('rejects when REQUIRED event type does not match', () => {
      const pub = createMockPublishedEvent({ event_types: ['SESSION'] });
      const query = createBaseParsedQuery({
        event_types: [{ value: 'EXHIBITION', strength: 'REQUIRED' }],
      });
      const res = evaluateHardConstraints(pub, query, fixedNow, timeZone);
      expect(res.passed).toBe(false);
    });

    it('passes when REQUIRED event type matches', () => {
      const pub = createMockPublishedEvent({ event_types: ['EXHIBITION', 'PARTICIPATORY'] });
      const query = createBaseParsedQuery({
        event_types: [{ value: 'EXHIBITION', strength: 'REQUIRED' }],
      });
      const res = evaluateHardConstraints(pub, query, fixedNow, timeZone);
      expect(res.passed).toBe(true);
      expect(res.matchedHard).toContain('REQUIRED_TYPE:EXHIBITION');
    });

    it('does NOT hard filter when event type is only PREFERENCE', () => {
      const pub = createMockPublishedEvent({ event_types: ['SESSION'] });
      const query = createBaseParsedQuery({
        event_types: [{ value: 'EXHIBITION', strength: 'PREFERENCE' }],
      });
      const res = evaluateHardConstraints(pub, query, fixedNow, timeZone);
      expect(res.passed).toBe(true); // Should pass hard constraint
    });
  });

  describe('Participation: FREE vs PASSPORT_ONLY', () => {
    it('passes FREE and FREE_REGISTRATION when free is required', () => {
      const freeEvent = createMockPublishedEvent({
        participation: {
          raw_label: '無料',
          registration_status: 'NOT_REQUIRED',
          display_pattern: 'FREE',
          price_rows: [],
          note: null,
          needs_review: false,
        },
      });
      const query = createBaseParsedQuery({
        participation: { is_free_required: true },
      });
      const res = evaluateHardConstraints(freeEvent, query, fixedNow, timeZone);
      expect(res.passed).toBe(true);
      expect(res.matchedHard).toContain('FREE_PARTICIPATION');
    });

    it('REJECTS PASSPORT_ONLY when free is required (never treat pass as free)', () => {
      const passEvent = createMockPublishedEvent({
        participation: {
          raw_label: '要パスポート',
          registration_status: 'REQUIRED',
          display_pattern: 'PASSPORT_ONLY',
          price_rows: [{ label: 'パスポート', value: '4000円' }],
          note: null,
          needs_review: false,
        },
      });
      const query = createBaseParsedQuery({
        participation: { is_free_required: true },
      });
      const res = evaluateHardConstraints(passEvent, query, fixedNow, timeZone);
      expect(res.passed).toBe(false);
    });

    it('REJECTS PASS_OR_TICKET when free is required', () => {
      const ticketEvent = createMockPublishedEvent({
        participation: {
          raw_label: 'パスポートまたは個別チケット',
          registration_status: 'REQUIRED',
          display_pattern: 'PASS_OR_TICKET',
          price_rows: [{ label: '個別チケット', value: '2000円' }],
          note: null,
          needs_review: false,
        },
      });
      const query = createBaseParsedQuery({
        participation: { is_free_required: true },
      });
      const res = evaluateHardConstraints(ticketEvent, query, fixedNow, timeZone);
      expect(res.passed).toBe(false);
    });
  });

  describe('Temporal Hard Constraints', () => {
    it('passes unstarted event by default (end_at > now)', () => {
      const unstartedEvent = createMockPublishedEvent({
        schedule: {
          kind: 'SINGLE_DAY_TIMED',
          start_date_raw: '9/25',
          end_date_raw: '9/25',
          start_time_raw: '17:00',
          end_time_raw: '19:00',
          start_date: '2026-09-25',
          end_date: '2026-09-25',
          start_time: '17:00',
          end_time: '19:00',
          timezone: 'Asia/Tokyo',
          start_at: '2026-09-25T17:00:00+09:00',
          end_at: '2026-09-25T19:00:00+09:00',
        },
      });
      const query = createBaseParsedQuery();
      const res = evaluateHardConstraints(unstartedEvent, query, fixedNow, timeZone);
      expect(res.passed).toBe(true);
    });

    it('passes ongoing event by default (start_at <= now < end_at)', () => {
      const ongoingEvent = createMockPublishedEvent(); // 14:00 - 16:00, now is 15:00
      const query = createBaseParsedQuery();
      const res = evaluateHardConstraints(ongoingEvent, query, fixedNow, timeZone);
      expect(res.passed).toBe(true);
    });

    it('rejects already ended event by default (end_at <= now)', () => {
      const endedEvent = createMockPublishedEvent({
        schedule: {
          kind: 'SINGLE_DAY_TIMED',
          start_date_raw: '9/25',
          end_date_raw: '9/25',
          start_time_raw: '10:00',
          end_time_raw: '12:00',
          start_date: '2026-09-25',
          end_date: '2026-09-25',
          start_time: '10:00',
          end_time: '12:00',
          timezone: 'Asia/Tokyo',
          start_at: '2026-09-25T10:00:00+09:00',
          end_at: '2026-09-25T12:00:00+09:00',
        },
      });
      const query = createBaseParsedQuery(); // allow_past: false
      const res = evaluateHardConstraints(endedEvent, query, fixedNow, timeZone);
      expect(res.passed).toBe(false);
    });

    it('passes ended event when allow_past is true', () => {
      const endedEvent = createMockPublishedEvent({
        schedule: {
          kind: 'SINGLE_DAY_TIMED',
          start_date_raw: '9/25',
          end_date_raw: '9/25',
          start_time_raw: '10:00',
          end_time_raw: '12:00',
          start_date: '2026-09-25',
          end_date: '2026-09-25',
          start_time: '10:00',
          end_time: '12:00',
          timezone: 'Asia/Tokyo',
          start_at: '2026-09-25T10:00:00+09:00',
          end_at: '2026-09-25T12:00:00+09:00',
        },
      });
      const query = createBaseParsedQuery({
        temporal: {
          has_explicit_constraint: true,
          target_dates: ['2026-09-25'],
          daypart: 'NONE',
          time_relation: 'NONE',
          allow_past: true,
        },
      });
      const res = evaluateHardConstraints(endedEvent, query, fixedNow, timeZone);
      expect(res.passed).toBe(true);
    });

    it('matches multi-day event on date-level constraint', () => {
      const multiDay = createMockPublishedEvent({
        schedule: {
          kind: 'MULTI_DAY_UNVERIFIED',
          start_date_raw: '9/23',
          end_date_raw: '9/27',
          start_time_raw: '',
          end_time_raw: '',
          start_date: '2026-09-23',
          end_date: '2026-09-27',
          start_time: null,
          end_time: null,
          timezone: 'Asia/Tokyo',
          start_at: null,
          end_at: null,
        },
      });
      const query = createBaseParsedQuery({
        temporal: {
          has_explicit_constraint: true,
          target_dates: ['2026-09-25'],
          daypart: 'NONE',
          time_relation: 'NONE',
          allow_past: false,
        },
      });
      const res = evaluateHardConstraints(multiDay, query, fixedNow, timeZone);
      expect(res.passed).toBe(true);
      expect(res.matchedHard).toContain('TARGET_DATE:2026-09-25');
    });

    it('REJECTS multi-day event for exact time constraint (never guess exact times)', () => {
      const multiDay = createMockPublishedEvent({
        schedule: {
          kind: 'MULTI_DAY_UNVERIFIED',
          start_date_raw: '9/23',
          end_date_raw: '9/27',
          start_time_raw: '',
          end_time_raw: '',
          start_date: '2026-09-23',
          end_date: '2026-09-27',
          start_time: null,
          end_time: null,
          timezone: 'Asia/Tokyo',
          start_at: null,
          end_at: null,
        },
      });
      const query = createBaseParsedQuery({
        temporal: {
          has_explicit_constraint: true,
          target_dates: ['2026-09-25'],
          daypart: 'EVENING',
          time_relation: 'START_AT_OR_AFTER',
          time_window: { start_time: '17:00' },
          allow_past: false,
        },
      });
      const res = evaluateHardConstraints(multiDay, query, fixedNow, timeZone);
      expect(res.passed).toBe(false); // Exact time cannot be safely verified!
    });

    it('evaluates START_AT_OR_AFTER correctly', () => {
      const pub17 = createMockPublishedEvent({
        schedule: {
          kind: 'SINGLE_DAY_TIMED',
          start_date_raw: '9/25',
          end_date_raw: '9/25',
          start_time_raw: '17:00',
          end_time_raw: '19:00',
          start_date: '2026-09-25',
          end_date: '2026-09-25',
          start_time: '17:00',
          end_time: '19:00',
          timezone: 'Asia/Tokyo',
          start_at: '2026-09-25T17:00:00+09:00',
          end_at: '2026-09-25T19:00:00+09:00',
        },
      });
      const pub14 = createMockPublishedEvent(); // 14:00 - 16:00

      const query = createBaseParsedQuery({
        temporal: {
          has_explicit_constraint: true,
          target_dates: ['2026-09-25'],
          daypart: 'NONE',
          time_relation: 'START_AT_OR_AFTER',
          time_window: { start_time: '17:00' },
          allow_past: false,
        },
      });

      expect(evaluateHardConstraints(pub17, query, fixedNow, timeZone).passed).toBe(true);
      expect(evaluateHardConstraints(pub14, query, fixedNow, timeZone).passed).toBe(false);
    });

    it('evaluates OVERLAPS_WINDOW with start_time only ("17時以降に行ける")', () => {
      // Event 16:00 - 18:00 (ends after 17:00 -> CAN attend after 17:00!)
      const pub1618 = createMockPublishedEvent({
        schedule: {
          kind: 'SINGLE_DAY_TIMED',
          start_date_raw: '9/25',
          end_date_raw: '9/25',
          start_time_raw: '16:00',
          end_time_raw: '18:00',
          start_date: '2026-09-25',
          end_date: '2026-09-25',
          start_time: '16:00',
          end_time: '18:00',
          timezone: 'Asia/Tokyo',
          start_at: '2026-09-25T16:00:00+09:00',
          end_at: '2026-09-25T18:00:00+09:00',
        },
      });

      // Event 15:00 - 17:00 (ends at 17:00 -> CANNOT attend after 17:00)
      const pub1517 = createMockPublishedEvent({
        schedule: {
          kind: 'SINGLE_DAY_TIMED',
          start_date_raw: '9/25',
          end_date_raw: '9/25',
          start_time_raw: '15:00',
          end_time_raw: '17:00',
          start_date: '2026-09-25',
          end_date: '2026-09-25',
          start_time: '15:00',
          end_time: '17:00',
          timezone: 'Asia/Tokyo',
          start_at: '2026-09-25T15:00:00+09:00',
          end_at: '2026-09-25T17:00:00+09:00',
        },
      });

      const query = createBaseParsedQuery({
        temporal: {
          has_explicit_constraint: true,
          target_dates: ['2026-09-25'],
          daypart: 'NONE',
          time_relation: 'OVERLAPS_WINDOW',
          time_window: { start_time: '17:00' },
          allow_past: false,
        },
      });

      expect(evaluateHardConstraints(pub1618, query, fixedNow, timeZone).passed).toBe(true);
      expect(evaluateHardConstraints(pub1517, query, fixedNow, timeZone).passed).toBe(false);
    });

    it('evaluates OVERLAPS_WINDOW with start and end times ("17時〜20時の間で行ける")', () => {
      // Event 18:00 - 19:30 (fully inside [17:00, 20:00]) -> passed
      const pub1819 = createMockPublishedEvent({
        schedule: {
          kind: 'SINGLE_DAY_TIMED',
          start_date_raw: '9/25',
          end_date_raw: '9/25',
          start_time_raw: '18:00',
          end_time_raw: '19:30',
          start_date: '2026-09-25',
          end_date: '2026-09-25',
          start_time: '18:00',
          end_time: '19:30',
          timezone: 'Asia/Tokyo',
          start_at: '2026-09-25T18:00:00+09:00',
          end_at: '2026-09-25T19:30:00+09:00',
        },
      });

      // Event 20:30 - 22:00 (after 20:00) -> rejected
      const pub2022 = createMockPublishedEvent({
        schedule: {
          kind: 'SINGLE_DAY_TIMED',
          start_date_raw: '9/25',
          end_date_raw: '9/25',
          start_time_raw: '20:30',
          end_time_raw: '22:00',
          start_date: '2026-09-25',
          end_date: '2026-09-25',
          start_time: '20:30',
          end_time: '22:00',
          timezone: 'Asia/Tokyo',
          start_at: '2026-09-25T20:30:00+09:00',
          end_at: '2026-09-25T22:00:00+09:00',
        },
      });

      const query = createBaseParsedQuery({
        temporal: {
          has_explicit_constraint: true,
          target_dates: ['2026-09-25'],
          daypart: 'NONE',
          time_relation: 'OVERLAPS_WINDOW',
          time_window: { start_time: '17:00', end_time: '20:00' },
          allow_past: false,
        },
      });

      expect(evaluateHardConstraints(pub1819, query, fixedNow, timeZone).passed).toBe(true);
      expect(evaluateHardConstraints(pub2022, query, fixedNow, timeZone).passed).toBe(false);
    });
  });

  describe('Lexical Scoring', () => {
    it('gives highest score for exact title match', () => {
      const pub = createMockPublishedEvent({ title: '北海道生成AIサミット2026' });
      const score = computeLexicalScore(pub, ['北海道生成aiサミット2026']);
      expect(score).toBe(1.0);
    });

    it('gives high score for substring title match', () => {
      const pub = createMockPublishedEvent({ title: '北海道生成AIサミット2026' });
      const score = computeLexicalScore(pub, ['生成ai']);
      expect(score).toBe(0.8);
    });

    it('gives score for keyword match', () => {
      const pub = createMockPublishedEvent({ keywords: ['scarts', '自治体dx'] });
      const score = computeLexicalScore(pub, ['scarts']);
      expect(score).toBe(0.6);
    });

    it('returns 0 when no tokens match', () => {
      const pub = createMockPublishedEvent();
      const score = computeLexicalScore(pub, ['宇宙ロケット打ち上げ']);
      expect(score).toBe(0);
    });
  });

  describe('Preference & Freshness Scoring', () => {
    it('boosts unstarted events over ongoing events when no explicit time constraint', () => {
      const unstarted = createMockPublishedEvent({
        schedule: {
          kind: 'SINGLE_DAY_TIMED',
          start_date_raw: '9/25',
          end_date_raw: '9/25',
          start_time_raw: '17:00',
          end_time_raw: '19:00',
          start_date: '2026-09-25',
          end_date: '2026-09-25',
          start_time: '17:00',
          end_time: '19:00',
          timezone: 'Asia/Tokyo',
          start_at: '2026-09-25T17:00:00+09:00',
          end_at: '2026-09-25T19:00:00+09:00',
        },
      });
      const ongoing = createMockPublishedEvent(); // 14:00 - 16:00, now is 15:00
      const query = createBaseParsedQuery();

      const unstartedPref = computePreferenceScore(unstarted, query, fixedNow);
      const ongoingPref = computePreferenceScore(ongoing, query, fixedNow);

      expect(unstartedPref.score).toBeGreaterThan(ongoingPref.score);
      expect(unstartedPref.matchedPreferences).toContain('TIMING:UNSTARTED');
      expect(ongoingPref.matchedPreferences).toContain('TIMING:ONGOING');
    });

    it('adds soft boost for PREFERENCE category', () => {
      const pub = createMockPublishedEvent({ official_categories: ['GOVERNMENT'] });
      const query = createBaseParsedQuery({
        categories: [{ value: 'GOVERNMENT', strength: 'PREFERENCE' }],
      });
      const pref = computePreferenceScore(pub, query, fixedNow);
      expect(pref.score).toBeGreaterThanOrEqual(0.35);
      expect(pref.matchedPreferences).toContain('PREF_CATEGORY:GOVERNMENT');
    });
  });
});
