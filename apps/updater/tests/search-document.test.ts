import { describe, it, expect } from 'vitest';
import type { PublishedEvent } from '@nomaps/domain';
import {
  buildEventSearchDocument,
  cleanDescriptionBoilerplate,
  SEARCH_DOCUMENT_VERSION_V1,
} from '@nomaps/domain';
import { computeSearchTextHash } from '@nomaps/ai';

describe('buildEventSearchDocument', () => {
  const basePublished: PublishedEvent = {
    event_id: 'test-event-1',
    title: 'AIと都市の未来カンファレンス',
    official_categories: ['CONFERENCE', 'TECH'],
    event_types: ['SESSION'],
    schedule: {
      start_date_raw: '2026/09/24',
      end_date_raw: '2026/09/24',
      start_time_raw: '10:00',
      end_time_raw: '12:00',
      start_date: '2026-09-24',
      end_date: '2026-09-24',
      start_time: '10:00',
      end_time: '12:00',
      timezone: 'Asia/Tokyo',
      kind: 'SINGLE_DAY_TIMED',
      start_at: '2026-09-24T10:00:00+09:00',
      end_at: '2026-09-24T12:00:00+09:00',
    },
    venue_name: '札幌市民交流プラザ',
    venue_address: '札幌市中央区北1条西1丁目',
    venue_url: 'https://example.com/venue',
    summary: '生成AIと都市開発の融合について議論するセッションです。',
    keywords: ['AI', '生成AI', 'スマートシティ'],
    participation: {
      raw_label: '要パスポート',
      registration_status: 'REQUIRED',
      display_pattern: 'PASSPORT_ONLY',
      price_rows: [],
      note: null,
      needs_review: false,
    },
    official_url: 'https://no-maps.jp/program/ai-future',
    last_fetched_at: '2026-09-09T10:00:00Z',
    warnings: [],
    is_visible: true,
  };

  const buildDoc = (input: Parameters<typeof buildEventSearchDocument>[0]) =>
    buildEventSearchDocument({ ...input, hasher: computeSearchTextHash });

  it('is deterministic and maintains fixed field ordering', () => {
    const doc1 = buildDoc({
      publishedEvent: basePublished,
      officialFormatTags: ['カンファレンス'],
      officialDescription: 'AIの急速な発展に伴い都市がどう変わるかを展望します。',
    });
    const doc2 = buildDoc({
      publishedEvent: basePublished,
      officialFormatTags: ['カンファレンス'],
      officialDescription: 'AIの急速な発展に伴い都市がどう変わるかを展望します。',
    });

    expect(doc1.searchText).toBe(doc2.searchText);
    expect(doc1.searchTextHash).toBe(doc2.searchTextHash);
    expect(doc1.version).toBe(SEARCH_DOCUMENT_VERSION_V1);

    // Verify ordering
    const titleIdx = doc1.searchText.indexOf('タイトル:');
    const catIdx = doc1.searchText.indexOf('公式カテゴリ:');
    const tagIdx = doc1.searchText.indexOf('公式形式タグ:');
    const typeIdx = doc1.searchText.indexOf('イベント形式:');
    const kwIdx = doc1.searchText.indexOf('キーワード:');
    const sumIdx = doc1.searchText.indexOf('要約:');
    const descIdx = doc1.searchText.indexOf('説明:');

    expect(titleIdx).toBeLessThan(catIdx);
    expect(catIdx).toBeLessThan(tagIdx);
    expect(tagIdx).toBeLessThan(typeIdx);
    expect(typeIdx).toBeLessThan(kwIdx);
    expect(kwIdx).toBeLessThan(sumIdx);
    expect(sumIdx).toBeLessThan(descIdx);
  });

  it('uses Published Event Type from resolver, never raw types', () => {
    const doc = buildDoc({
      publishedEvent: { ...basePublished, event_types: ['OTHER'] },
      officialFormatTags: [],
      officialDescription: 'テスト説明',
    });
    expect(doc.searchText).toContain('イベント形式:\nOTHER');
    expect(doc.searchText).not.toContain('SESSION');
  });

  it('handles missing description without returning empty document', () => {
    const doc = buildDoc({
      publishedEvent: { ...basePublished, summary: '', keywords: [] },
      officialFormatTags: ['カンファレンス'],
      officialDescription: null,
    });
    expect(doc.searchText.length).toBeGreaterThan(0);
    expect(doc.searchText).toContain('タイトル:\nAIと都市の未来カンファレンス');
    expect(doc.searchText).not.toContain('説明:');
    expect(doc.searchText).not.toContain('要約:');
  });

  it('preserves hash when operational facts (schedule, address, price) change', () => {
    const docOriginal = buildDoc({
      publishedEvent: basePublished,
      officialDescription: '説明文',
    });

    const changedOperational: PublishedEvent = {
      ...basePublished,
      schedule: {
        ...basePublished.schedule,
        start_date: '2026-09-25',
        start_time: '14:00',
      },
      venue_address: '別の住所',
      participation: {
        ...basePublished.participation,
        raw_label: '無料',
        price_rows: [{ label: '一般', value: '1000円', amount: 1000 }],
      },
    };

    const docChanged = buildDoc({
      publishedEvent: changedOperational,
      officialDescription: '説明文',
    });

    expect(docChanged.searchText).toBe(docOriginal.searchText);
    expect(docChanged.searchTextHash).toBe(docOriginal.searchTextHash);
  });

  it('includes venue_name and changes hash when it changes', () => {
    const docOriginal = buildDoc({
      publishedEvent: basePublished,
      officialDescription: '説明文',
    });

    expect(docOriginal.searchText).toContain('会場:\n札幌市民交流プラザ');

    const docChangedVenue = buildDoc({
      publishedEvent: { ...basePublished, venue_name: '別の会場名' },
      officialDescription: '説明文',
    });

    expect(docChangedVenue.searchText).toContain('会場:\n別の会場名');
    expect(docChangedVenue.searchText).not.toBe(docOriginal.searchText);
    expect(docChangedVenue.searchTextHash).not.toBe(docOriginal.searchTextHash);

    const docNoVenue = buildDoc({
      publishedEvent: { ...basePublished, venue_name: '' },
      officialDescription: '説明文',
    });

    expect(docNoVenue.searchText).not.toContain('会場:');
  });

  it('changes hash when semantic content (summary, keywords, types, description) changes', () => {
    const docBase = buildDoc({
      publishedEvent: basePublished,
      officialDescription: '説明文',
    });

    const docDiffSummary = buildDoc({
      publishedEvent: { ...basePublished, summary: '新しい要約' },
      officialDescription: '説明文',
    });
    expect(docDiffSummary.searchTextHash).not.toBe(docBase.searchTextHash);

    const docDiffKw = buildDoc({
      publishedEvent: { ...basePublished, keywords: ['新キーワード'] },
      officialDescription: '説明文',
    });
    expect(docDiffKw.searchTextHash).not.toBe(docBase.searchTextHash);

    const docDiffType = buildDoc({
      publishedEvent: { ...basePublished, event_types: ['PARTICIPATORY'] },
      officialDescription: '説明文',
    });
    expect(docDiffType.searchTextHash).not.toBe(docBase.searchTextHash);

    const docDiffDesc = buildDoc({
      publishedEvent: basePublished,
      officialDescription: '変更された説明文',
    });
    expect(docDiffDesc.searchTextHash).not.toBe(docBase.searchTextHash);
  });

  describe('cleanDescriptionBoilerplate false-positive protection', () => {
    it('strips verified terminal notice "「NoMaps CONFERENCE」へのご参加には「NoMapsパスポート..."', () => {
      const input =
        'メインのセッション内容です。\n\n「NoMaps CONFERENCE」へのご参加には「NoMapsパスポート / ダミーパスポート」のどれか1つがあれば参加できます。購入方法はダミーの案内をご覧ください。';
      const cleaned = cleanDescriptionBoilerplate(input);
      expect(cleaned).toBe('メインのセッション内容です。');
    });

    it('strips verified terminal section "パスポート・チケットの購入について..."', () => {
      const input =
        'ネットワーキングセッションの本文です。\n\nパスポート・チケットの購入について\n\nダミーのパスをお持ちの方は、種類に応じて参加できます。';
      const cleaned = cleanDescriptionBoilerplate(input);
      expect(cleaned).toBe('ネットワーキングセッションの本文です。');
    });

    it('does NOT strip when substantive text mentions pass or ticket in body context', () => {
      const input =
        '架空のフライト企画の参加者はパスポートを割引で購入できます。ユニークな人たちと出会える特別企画です。';
      const cleaned = cleanDescriptionBoilerplate(input);
      expect(cleaned).toBe(input);
    });

    it('does NOT strip when "開催概要" appears in substantive description', () => {
      const input =
        '開催概要\n日時: 2026年9月24日\n会場: PYNT Hokkaido\n\nここからがメインのセッション解説です。地域交通の課題について深く議論します。';
      const cleaned = cleanDescriptionBoilerplate(input);
      expect(cleaned).toBe(input);
    });
  });
});
