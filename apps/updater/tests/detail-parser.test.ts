import { describe, it, expect } from 'vitest';
import * as fs from 'node:fs';
import * as path from 'node:path';
import {
  parseDetailPage,
  safeParseDetailPage,
  DetailPageParseError,
} from '../src/parser/detail-parser';

const FIXTURES_DIR = path.resolve(__dirname, 'fixtures');

describe('parseDetailPage', () => {
  const conferenceHtml = fs.readFileSync(
    path.join(FIXTURES_DIR, 'conference-24a1500.html'),
    'utf-8'
  );
  const meetupHtml = fs.readFileSync(
    path.join(FIXTURES_DIR, 'meetup-260925.html'),
    'utf-8'
  );

  describe('Conference Fixture (F1: conference-24a1500.html)', () => {
    it('extracts all verified factual fields according to scraping-spec.md', () => {
      const result = parseDetailPage(conferenceHtml);

      // Title
      expect(result.title).toBe(
        '名人がAIに敗れて10年。それでも将棋界が前に進む理由〜当事者となった元名人と、将棋AIを育てた研究者に学ぶ、最適化時代の処方箋～'
      );

      // Schedule (script args, single day)
      expect(result.schedule.start_date_raw).toBe('2026/9/24');
      expect(result.schedule.end_date_raw).toBe('2026/9/24');
      expect(result.schedule.start_time_raw).toBe('15:00');
      expect(result.schedule.end_time_raw).toBe('15:50');

      expect(result.schedule.start_date).toBe('2026-09-24');
      expect(result.schedule.end_date).toBe('2026-09-24');
      expect(result.schedule.start_time).toBe('15:00');
      expect(result.schedule.end_time).toBe('15:50');
      expect(result.schedule.timezone).toBe('Asia/Tokyo');
      expect(result.schedule.kind).toBe('SINGLE_DAY_TIMED');

      expect(result.schedule.start_at).toBe('2026-09-24T15:00:00+09:00');
      expect(result.schedule.end_at).toBe('2026-09-24T15:50:00+09:00');

      // Venue & Address
      expect(result.venue_name).toBe('ACU～Room A《Coexist》');
      expect(result.venue_address).toBe('札幌市中央区北４条西５丁目アスティ45 16F');
      expect(result.venue_url).toBe('https://www.acu-h.jp/sapporo/koutsu_access');

      // Participation
      expect(result.participation_raw).toBe('要チケット・パスポート');

      // Description
      expect(result.official_description).toContain(
        '「ダミーの説明文」——架空のセッションの概要がここに入ります'
      );
      expect(result.official_description).toContain(
        'ダミーの登壇者。そして、架空の研究者がAIを育て上げ'
      );
      expect(result.official_description).toContain(
        'https://no-maps.jp/2026/ticket'
      );
    });

    it('isolates main article and does not mix in related program schedules', () => {
      // The conference fixture has 11 generateProgramDay calls in total, but only 1 inside article.detail_page
      const result = parseDetailPage(conferenceHtml);
      expect(result.schedule.start_date_raw).toBe('2026/9/24');
      expect(result.schedule.start_time_raw).toBe('15:00');
      // Should NOT be target-1 (2026/9/25 14:00) from related events
      expect(result.schedule.start_time_raw).not.toBe('14:00');
    });
  });

  describe('Meet Up Fixture (F2: meetup-260925.html)', () => {
    it('extracts structured schedule 18:00-20:00 and does NOT adjust to 18:30 from body text', () => {
      const result = parseDetailPage(meetupHtml);

      // Title
      expect(result.title).toBe(
        '【9月25日開催】NoMaps Meeeeeeeet!! supported by 株式会社デジタルガレージ'
      );

      // Critical requirement: structured schedule is 18:00-20:00, NOT 18:30
      expect(result.schedule.start_date_raw).toBe('2026/9/25');
      expect(result.schedule.end_date_raw).toBe('2026/9/25');
      expect(result.schedule.start_time_raw).toBe('18:00');
      expect(result.schedule.end_time_raw).toBe('20:00');

      expect(result.schedule.start_date).toBe('2026-09-25');
      expect(result.schedule.end_date).toBe('2026-09-25');
      expect(result.schedule.start_time).toBe('18:00');
      expect(result.schedule.end_time).toBe('20:00');
      expect(result.schedule.timezone).toBe('Asia/Tokyo');
      expect(result.schedule.kind).toBe('SINGLE_DAY_TIMED');

      expect(result.schedule.start_at).toBe('2026-09-25T18:00:00+09:00');
      expect(result.schedule.end_at).toBe('2026-09-25T20:00:00+09:00');

      // Venue & Address
      expect(result.venue_name).toBe('SYNC north');
      expect(result.venue_address).toBe('北海道札幌市中央区狸小路5丁目');
      expect(result.venue_url).toBe('https://maps.app.goo.gl/jfXJQBwsQGrjH7QA6');

      // Participation
      expect(result.participation_raw).toBe('要チケット・パスポート');

      // Description contains body text mentioning 18:30, but schedule remained 18:00
      expect(result.official_description).toContain(
        'ここから新しいつながりが生まれる！'
      );
      expect(result.official_description).toContain(
        '入場 18:00～ / 開催 18:30～20:00'
      );
    });

    it('isolates main article and does not mix in related program schedules', () => {
      // The meetup fixture has 2 generateProgramDay calls in total
      const result = parseDetailPage(meetupHtml);
      expect(result.schedule.start_date_raw).toBe('2026/9/25');
      // Should NOT be target-1 (2026/9/24) from related events
      expect(result.schedule.start_date_raw).not.toBe('2026/9/24');
    });
  });

  describe('Error Handling & Boundary Cases', () => {
    it('fails when article.detail_page is missing', () => {
      const html = '<html><body><div>No article here</div></body></html>';
      expect(() => parseDetailPage(html)).toThrow(DetailPageParseError);

      const res = safeParseDetailPage(html);
      expect(res.success).toBe(false);
      if (!res.success) {
        expect(res.error.reason).toBe('MISSING_MAIN_ARTICLE');
      }
    });

    it('fails when multiple article.detail_page elements exist', () => {
      const html = `
        <article class="detail_page">First</article>
        <article class="detail_page">Second</article>
      `;
      const res = safeParseDetailPage(html);
      expect(res.success).toBe(false);
      if (!res.success) {
        expect(res.error.reason).toBe('MULTIPLE_MAIN_ARTICLES');
      }
    });

    it('fails when title is missing', () => {
      const html = `
        <article class="detail_page">
          <div class="pg_contents">
            <h2 class="pg_ttl">   </h2>
          </div>
        </article>
      `;
      const res = safeParseDetailPage(html);
      expect(res.success).toBe(false);
      if (!res.success) {
        expect(res.error.reason).toBe('MISSING_TITLE');
      }
    });

    it('fails when generateProgramDay contains an invalid calendar date', () => {
      // February 30th does not exist
      const html = conferenceHtml.replace("'2026/9/24'", "'2026/2/30'");
      const res = safeParseDetailPage(html);
      expect(res.success).toBe(false);
      if (!res.success) {
        expect(res.error.reason).toBe('INVALID_DATE');
      }
    });

    it('fails when generateProgramTime contains an invalid hour', () => {
      // 25:00 is out of range
      const html = conferenceHtml.replace("'15:00'", "'25:00'");
      const res = safeParseDetailPage(html);
      expect(res.success).toBe(false);
      if (!res.success) {
        expect(res.error.reason).toBe('INVALID_TIME');
      }
    });

    it('fails when generateProgramDay target does not match dd id', () => {
      const html = conferenceHtml.replace(
        "generateProgramDay('#js-day-target-0'",
        "generateProgramDay('#js-day-target-99'"
      );
      const res = safeParseDetailPage(html);
      expect(res.success).toBe(false);
      if (!res.success) {
        expect(res.error.reason).toBe('TARGET_ID_MISMATCH');
      }
    });

    it('supports multi-day kind when start and end dates differ and keeps start_at/end_at null', () => {
      const multiDayHtml = conferenceHtml.replace(
        "generateProgramDay('#js-day-target-0', '2026/9/24', '2026/9/24');",
        "generateProgramDay('#js-day-target-0', '2026/9/24', '2026/9/25');"
      );
      const res = safeParseDetailPage(multiDayHtml);
      expect(res.success).toBe(true);
      if (res.success) {
        expect(res.data.schedule.kind).toBe('MULTI_DAY_UNVERIFIED');
        expect(res.data.schedule.start_date).toBe('2026-09-24');
        expect(res.data.schedule.end_date).toBe('2026-09-25');
        expect(res.data.schedule.start_at).toBeNull();
        expect(res.data.schedule.end_at).toBeNull();
      }
    });
  });

  describe('Multi-Day Fixtures (Verified against docs/data-model.md 4.1 & 4.3)', () => {
    it('parses superwelfare-2609191100.html with MULTI_DAY_UNVERIFIED and null start_at/end_at', () => {
      const html = fs.readFileSync(
        path.join(FIXTURES_DIR, 'superwelfare-2609191100.html'),
        'utf-8'
      );
      const result = parseDetailPage(html);

      expect(result.title).toBe('北のボーダレスギャラリー');
      expect(result.schedule.kind).toBe('MULTI_DAY_UNVERIFIED');
      expect(result.schedule.start_date_raw).toBe('2026/9/19');
      expect(result.schedule.end_date_raw).toBe('2026/9/27');
      expect(result.schedule.start_time_raw).toBe('11:00');
      expect(result.schedule.end_time_raw).toBe('18:00');
      expect(result.schedule.start_date).toBe('2026-09-19');
      expect(result.schedule.end_date).toBe('2026-09-27');
      expect(result.schedule.start_time).toBe('11:00');
      expect(result.schedule.end_time).toBe('18:00');

      // Crucial requirement: MULTI_DAY_UNVERIFIED must NOT set start_at/end_at
      expect(result.schedule.start_at).toBeNull();
      expect(result.schedule.end_at).toBeNull();

      expect(result.venue_name).toBe('NOASIS3.4 日本生命札幌ビル 1F・B1Fアトリウム空間');
      expect(result.venue_address).toBe('札幌市中央区北3条西4丁目');
      expect(result.venue_url).toBeNull();
      expect(result.participation_raw).toBe('無料');
    });

    it('parses iryoudai-260924-25.html with MULTI_DAY_UNVERIFIED and null start_at/end_at', () => {
      const html = fs.readFileSync(
        path.join(FIXTURES_DIR, 'iryoudai-260924-25.html'),
        'utf-8'
      );
      const result = parseDetailPage(html);

      expect(result.title).toBe(
        '北海道医療大発 AI テックの社会実装～アバター・ムービーサマリー・シューティングゲームの実写体験～'
      );
      expect(result.schedule.kind).toBe('MULTI_DAY_UNVERIFIED');
      expect(result.schedule.start_date_raw).toBe('2026/9/24');
      expect(result.schedule.end_date_raw).toBe('2026/9/25');
      expect(result.schedule.start_time_raw).toBe('10:00');
      expect(result.schedule.end_time_raw).toBe('16:00');
      expect(result.schedule.start_date).toBe('2026-09-24');
      expect(result.schedule.end_date).toBe('2026-09-25');
      expect(result.schedule.start_time).toBe('10:00');
      expect(result.schedule.end_time).toBe('16:00');

      // Crucial requirement: MULTI_DAY_UNVERIFIED must NOT set start_at/end_at
      expect(result.schedule.start_at).toBeNull();
      expect(result.schedule.end_at).toBeNull();

      expect(result.venue_name).toBe('ACU12階 北海道医療大学サテライトキャンパス');
      expect(result.venue_address).toBe('札幌市中央区北４西５アスティ４５');
      expect(result.venue_url).toBe('https://www.acu-h.jp/sapporo/koutsu_access');
      expect(result.participation_raw).toBe('無料');
    });
  });

  describe('Missing Description Fixtures', () => {
    it('parses detail-2609081415-missing-desc.html with official_description as null', () => {
      const html = fs.readFileSync(
        path.join(FIXTURES_DIR, 'detail-2609081415-missing-desc.html'),
        'utf-8'
      );
      const result = parseDetailPage(html);

      expect(result.title).toBe('北海道から世界へ、の解像度を上げる');
      expect(result.official_description).toBeNull();
      expect(result.venue_name).toContain('WeWork The Village Sapporo');
      expect(result.participation_raw).toBe('要チケット・パスポート');
    });

    it('parses detail-wework-missing-desc.html with official_description as null', () => {
      const html = fs.readFileSync(
        path.join(FIXTURES_DIR, 'detail-wework-missing-desc.html'),
        'utf-8'
      );
      const result = parseDetailPage(html);

      expect(result.title).toBe('北海道とアジアは、もっと近くなれる。');
      expect(result.official_description).toBeNull();
      expect(result.venue_name).toContain('WeWork The Village Sapporo');
      expect(result.participation_raw).toBe('要チケット・パスポート');
    });
  });
});
