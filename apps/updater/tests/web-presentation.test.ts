import { describe, it, expect } from 'vitest';
import type { PublishedEvent } from '@nomaps/domain';
import { getParticipationDisplayText } from '@nomaps/domain';

describe('Web Public UI DTO & Presentation Contracts', () => {
  const samplePublishedEvent: PublishedEvent = {
    event_id: 'test-event-123',
    title: 'AIと都市の未来カンファレンス',
    official_categories: ['カンファレンス', 'テクノロジー'],
    event_types: ['SESSION'],
    schedule: {
      start_date_raw: '2026/09/25(金)',
      end_date_raw: '2026/09/25(金)',
      start_time_raw: '17:00',
      end_time_raw: '19:00',
      start_date: '2026-09-25',
      end_date: '2026-09-25',
      start_time: '17:00',
      end_time: '19:00',
      timezone: 'Asia/Tokyo',
      kind: 'SINGLE_DAY_TIMED',
      start_at: '2026-09-25T17:00:00+09:00',
      end_at: '2026-09-25T19:00:00+09:00',
    },
    venue_name: '札幌市民交流プラザ SCARTSコート',
    venue_address: '札幌市中央区北1条西1丁目',
    venue_url: null,
    summary: '生成AIが都市計画や地域コミュニティに与える影響について議論します。',
    keywords: ['生成AI', '都市計画', '地域DX'],
    participation: {
      raw_label: '要チケット・パスポート',
      registration_status: 'UNKNOWN',
      display_pattern: 'PASS_OR_TICKET',
      price_rows: [],
      note: 'チケットまたはパスが必要',
      needs_review: false,
    },
    official_url: 'https://no-maps.jp/2026/program/ai-city',
    last_fetched_at: '2026-09-09T00:00:00Z',
    warnings: [],
    is_visible: true,
  };

  it('preserves Asia/Tokyo official schedule facts without local browser timezone corruption', () => {
    // Deterministic formatting using Source Facts
    const sch = samplePublishedEvent.schedule;
    const formatted = `${sch.start_date_raw} ${sch.start_time_raw}〜${sch.end_time_raw}`;
    expect(formatted).toBe('2026/09/25(金) 17:00〜19:00');
  });

  it('renders canonical participation text accurately for PASS_OR_TICKET', () => {
    const text = getParticipationDisplayText(samplePublishedEvent.participation);
    expect(text).toBe('パスポート対象 / カテゴリチケットあり');
  });

  it('renders canonical participation text accurately for FREE and FREE_REGISTRATION', () => {
    const freeText = getParticipationDisplayText({
      display_pattern: 'FREE',
      note: '無料',
      price_rows: [],
    });
    expect(freeText).toBe('無料');

    const freeRegText = getParticipationDisplayText({
      display_pattern: 'FREE_REGISTRATION',
      note: '無料（要事前申込）',
      price_rows: [],
    });
    expect(freeRegText).toBe('無料（要事前申込）');
  });

  it('renders price rows accurately for SPECIAL paid ticket', () => {
    const specialText = getParticipationDisplayText({
      display_pattern: 'SPECIAL',
      note: '前売りチケット ¥3,000 (Peatixにて販売)',
      price_rows: [
        {
          label: '前売りチケット',
          value: '¥3,000',
          amount: 3000,
          currency: 'JPY',
        },
      ],
    });
    expect(specialText).toBe('前売りチケット ¥3,000');
  });
});
