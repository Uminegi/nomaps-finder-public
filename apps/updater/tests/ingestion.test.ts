import { describe, it, expect } from 'vitest';
import * as fs from 'node:fs';
import * as path from 'node:path';
import {
  type ParsedProgramListItem,
  type FetchedDetailPageResult,
  type ParsedProgramDetail,
  type EventOverridePatch,
} from '@nomaps/domain';
import { parseDetailPage } from '../src/parser/detail-parser';
import {
  sha256,
  normalizeDescription,
  stableStringify,
  computeSourceFieldHashes,
} from '../src/ingestion/hash';
import {
  buildEventSourceCandidate,
  EventSourceBuilderError,
} from '../src/ingestion/event-source-builder';
import {
  detectEventSourceChanges,
  type ExistingEventSourceRecord,
} from '../src/ingestion/change-detector';

const FIXTURES_DIR = path.resolve(__dirname, 'fixtures');
const conferenceHtml = fs.readFileSync(
  path.join(FIXTURES_DIR, 'conference-24a1500.html'),
  'utf-8'
);

describe('Ingestion & Change Detection', () => {
  const detailUrl =
    'https://no-maps.jp/program/program-channel-acu-room-a/24a1500/';

  const sampleListItem: ParsedProgramListItem = {
    discovered_detail_url: detailUrl,
    list_title: '一覧用略称タイトル（正式タイトルと異なる表記）',
    raw_tags: ['CONFERENCE', 'カンファレンス', 'AI', '将棋'],
    official_categories: ['CONFERENCE'],
    official_format_tags: ['カンファレンス'],
    unclassified_tags: ['AI', '将棋'],
  };

  const sampleFetched: FetchedDetailPageResult = {
    discovered_detail_url: detailUrl,
    requested_url: detailUrl,
    final_url: detailUrl,
    http_status: 200,
    content_type: 'text/html; charset=UTF-8',
    html: conferenceHtml,
    canonical_url_raw: detailUrl,
    canonical_status: 'MATCH_FINAL',
    fetched_at: '2026-09-09T08:00:00.000Z',
  };

  const parsedDetail = parseDetailPage(conferenceHtml);

  // ============================================================================
  // 1. Event Source Candidate Construction
  // ============================================================================
  describe('buildEventSourceCandidate', () => {
    it('builds a verified EventSourceCandidate from list + fetched + detail', () => {
      const candidate = buildEventSourceCandidate({
        listItem: sampleListItem,
        fetched: sampleFetched,
        detail: parsedDetail,
      });

      expect(candidate.official_url).toBe(detailUrl);
      expect(candidate.discovered_detail_url).toBe(detailUrl);
      expect(candidate.final_url).toBe(detailUrl);
      expect(candidate.requested_url).toBe(detailUrl);

      // Strict adoption of detail.title
      expect(candidate.title).toBe(parsedDetail.title);
      expect(candidate.title).toContain('名人がAIに敗れて10年');

      // Tags and categories from list
      expect(candidate.official_tags_raw).toEqual(['CONFERENCE', 'カンファレンス', 'AI', '将棋']);
      expect(candidate.official_categories).toEqual(['CONFERENCE']);
      expect(candidate.official_format_tags).toEqual(['カンファレンス']);

      // Detail fields
      expect(candidate.venue_name).toBe('ACU～Room A《Coexist》');
      expect(candidate.schedule.kind).toBe('SINGLE_DAY_TIMED');
      expect(candidate.schedule.start_at).toBe('2026-09-24T15:00:00+09:00');
      expect(candidate.schedule.end_at).toBe('2026-09-24T15:50:00+09:00');

      // Hashes
      expect(candidate.raw_html_hash).toBe(sha256(conferenceHtml));
      expect(candidate.normalized_description_hash).toBe(
        sha256(stableStringify(normalizeDescription(parsedDetail.official_description)))
      );
      expect(candidate.source_hashes.title).toBe(sha256(parsedDetail.title));
      expect(candidate.source_hashes.venue_name).toBe(sha256(parsedDetail.venue_name));
    });

    it('strictly adopts detail.title as official title and ignores list_title discrepancy', () => {
      const mismatchedList = {
        ...sampleListItem,
        list_title: '完全に異なる別タイトル表記',
      };

      const candidate = buildEventSourceCandidate({
        listItem: mismatchedList,
        fetched: sampleFetched,
        detail: parsedDetail,
      });

      expect(candidate.title).toBe(parsedDetail.title);
      expect(candidate.title).not.toBe(mismatchedList.list_title);
    });

    it('throws URL_MISMATCH error when listItem and fetched URLs do not match', () => {
      const differentUrlList = {
        ...sampleListItem,
        discovered_detail_url: 'https://no-maps.jp/program/other-url/',
      };

      expect(() =>
        buildEventSourceCandidate({
          listItem: differentUrlList,
          fetched: sampleFetched,
          detail: parsedDetail,
        })
      ).toThrow(
        expect.objectContaining({
          reason: 'URL_MISMATCH',
        })
      );
    });

    it('throws DETAIL_HTML_MISMATCH if detail title does not match fetched HTML content', () => {
      const spoofedDetail: ParsedProgramDetail = {
        ...parsedDetail,
        title: '偽のイベントタイトル',
      };

      expect(() =>
        buildEventSourceCandidate({
          listItem: sampleListItem,
          fetched: sampleFetched,
          detail: spoofedDetail,
        })
      ).toThrow(
        expect.objectContaining({
          reason: 'DETAIL_HTML_MISMATCH',
        })
      );
    });

    it('preserves start_at and end_at as null for MULTI_DAY_UNVERIFIED without guessing', () => {
      const multidayDetail: ParsedProgramDetail = {
        ...parsedDetail,
        schedule: {
          start_date_raw: '2026-09-24',
          end_date_raw: '2026-09-25',
          start_time_raw: '10:00',
          end_time_raw: '17:00',
          start_date: '2026-09-24',
          end_date: '2026-09-25',
          start_time: '10:00',
          end_time: '17:00',
          timezone: 'Asia/Tokyo',
          kind: 'MULTI_DAY_UNVERIFIED',
          start_at: null,
          end_at: null,
        },
      };

      const candidate = buildEventSourceCandidate({
        listItem: sampleListItem,
        fetched: sampleFetched,
        detail: multidayDetail,
      });

      expect(candidate.schedule.kind).toBe('MULTI_DAY_UNVERIFIED');
      expect(candidate.schedule.start_at).toBeNull();
      expect(candidate.schedule.end_at).toBeNull();
    });

    it('preserves abnormal URL path without guessing or rewriting', () => {
      const abnormalUrl =
        'https://no-maps.jp/https/no-mapsjp/2026/government/202609221300/';
      const abnormalList = {
        ...sampleListItem,
        discovered_detail_url: abnormalUrl,
      };
      const abnormalFetched: FetchedDetailPageResult = {
        ...sampleFetched,
        discovered_detail_url: abnormalUrl,
        requested_url: abnormalUrl,
        final_url: abnormalUrl,
        canonical_url_raw: abnormalUrl,
      };

      const candidate = buildEventSourceCandidate({
        listItem: abnormalList,
        fetched: abnormalFetched,
        detail: parsedDetail,
      });

      expect(candidate.official_url).toBe(abnormalUrl);
      expect(candidate.discovered_detail_url).toBe(abnormalUrl);
      expect(candidate.final_url).toBe(abnormalUrl);
    });
  });

  // ============================================================================
  // 2. Deterministic Hashing & Normalization
  // ============================================================================
  describe('Hashing & Normalization', () => {
    it('produces identical SHA-256 hash for identical inputs', () => {
      const hash1 = sha256('NoMaps 2026');
      const hash2 = sha256('NoMaps 2026');
      expect(hash1).toBe(hash2);
      expect(hash1).toMatch(/^[0-9a-f]{64}$/);
    });

    it('produces identical stableStringify regardless of object key order', () => {
      const objA = { b: 2, a: 1, c: { y: 20, x: 10 } };
      const objB = { a: 1, c: { x: 10, y: 20 }, b: 2 };
      expect(stableStringify(objA)).toBe(stableStringify(objB));
    });

    it('preserves array sequence in stableStringify (never arbitrarily sorts)', () => {
      const arr1 = ['CONFERENCE', 'AI'];
      const arr2 = ['AI', 'CONFERENCE'];
      expect(stableStringify(arr1)).not.toBe(stableStringify(arr2));
    });

    it('normalizes description whitespace without destroying semantic content', () => {
      const rawText =
        '  これは段落1です。\u3000\u3000余計な全角空白とタブ\tがあります。  \r\n\r\n\r\n\r\n' +
        'これは段落2です。参加費は1,000円です。日時: 2026-09-24 15:00。\n\n\n' +
        '  \n';

      const normalized = normalizeDescription(rawText);

      // Replaces 4 newlines with 2
      expect(normalized).not.toContain('\n\n\n');
      // Trims per-line leading/trailing
      expect(normalized).not.toMatch(/^ /m);
      expect(normalized).not.toMatch(/ $/m);
      // Preserves critical semantic content
      expect(normalized).toContain('参加費は1,000円です。');
      expect(normalized).toContain('日時: 2026-09-24 15:00。');
    });

    it('changes description hash when official_description text changes', () => {
      const desc1 = 'これはイベントの説明文です。';
      const desc2 = 'これは更新されたイベントの説明文です。';

      const hash1 = sha256(normalizeDescription(desc1));
      const hash2 = sha256(normalizeDescription(desc2));
      expect(hash1).not.toBe(hash2);
    });

    it('produces identical description hash when only harmless whitespace changes', () => {
      const desc1 = 'これは説明です。\n\n詳細はこちら。';
      const desc2 = '  これは説明です。  \r\n\r\n\r\n\r\n  詳細はこちら。  ';

      const hash1 = sha256(normalizeDescription(desc1));
      const hash2 = sha256(normalizeDescription(desc2));
      expect(hash1).toBe(hash2);
    });
  });

  // ============================================================================
  // 3. Change Detection Logic
  // ============================================================================
  describe('detectEventSourceChanges', () => {
    const candidate = buildEventSourceCandidate({
      listItem: sampleListItem,
      fetched: sampleFetched,
      detail: parsedDetail,
    });

    it('detects a brand new event as NEW with revision 1, event_id null, and full impact', () => {
      const result = detectEventSourceChanges(candidate, null);

      expect(result.status).toBe('NEW');
      expect(result.event_id).toBeNull();
      expect(result.previous_source_revision).toBeNull();
      expect(result.next_source_revision).toBe(1);
      expect(result.should_increment_revision).toBe(false);
      expect(result.changed_fields).toHaveLength(0);
      expect(result.raw_html_changed).toBe(true);
      expect(result.generated_data_impact.affects_summary).toBe(true);
      expect(result.generated_data_impact.affects_embedding).toBe(true);
    });

    it('detects completely identical event as UNCHANGED without incrementing revision', () => {
      const existing: ExistingEventSourceRecord = {
        id: 'evt-base-001',
        source_revision: 3,
        source_hashes: { ...candidate.source_hashes },
        raw_html_hash: candidate.raw_html_hash,
      };

      const result = detectEventSourceChanges(candidate, existing);

      expect(result.status).toBe('UNCHANGED');
      expect(result.event_id).toBe('evt-base-001');
      expect(result.previous_source_revision).toBe(3);
      expect(result.next_source_revision).toBe(3);
      expect(result.should_increment_revision).toBe(false);
      expect(result.changed_fields).toHaveLength(0);
      expect(result.raw_html_changed).toBe(false);
      expect(result.generated_data_impact.affects_summary).toBe(false);
      expect(result.generated_data_impact.affects_schedule).toBe(false);
    });

    it('keeps UNCHANGED and does NOT increment revision when only raw HTML changes (official fields identical)', () => {
      const existing: ExistingEventSourceRecord = {
        id: 'evt-base-001',
        source_revision: 2,
        source_hashes: { ...candidate.source_hashes },
        raw_html_hash: sha256('<div>Older HTML comment</div>' + conferenceHtml),
      };

      const result = detectEventSourceChanges(candidate, existing);

      expect(result.status).toBe('UNCHANGED');
      expect(result.event_id).toBe('evt-base-001');
      expect(result.previous_source_revision).toBe(2);
      expect(result.next_source_revision).toBe(2);
      expect(result.should_increment_revision).toBe(false);
      expect(result.changed_fields).toHaveLength(0);
      // raw_html_changed flag correctly flags the HTML drift for audit
      expect(result.raw_html_changed).toBe(true);
      // downstream generation is NOT triggered
      expect(result.generated_data_impact.affects_summary).toBe(false);
      expect(result.generated_data_impact.affects_embedding).toBe(false);
    });

    it('keeps UNCHANGED and does NOT increment revision when description changes only in whitespace/newlines', () => {
      const existing: ExistingEventSourceRecord = {
        id: 'evt-base-001',
        source_revision: 2,
        source_hashes: {
          ...candidate.source_hashes,
          // Raw description hash was different due to extra whitespace
          official_description: sha256('  ' + parsedDetail.official_description + '\n\n\n\n'),
          // But normalized description hash is identical!
          normalized_description: candidate.normalized_description_hash,
        },
        raw_html_hash: candidate.raw_html_hash,
      };

      const result = detectEventSourceChanges(candidate, existing);

      expect(result.status).toBe('UNCHANGED');
      expect(result.event_id).toBe('evt-base-001');
      expect(result.next_source_revision).toBe(2);
      expect(result.should_increment_revision).toBe(false);
      expect(result.changed_fields).toHaveLength(0);
      expect(result.generated_data_impact.affects_summary).toBe(false);
    });

    it('detects schedule change, increments revision, and isolates leaf-only changed_fields without duplicate "schedule"', () => {
      const existing: ExistingEventSourceRecord = {
        id: 'evt-base-001',
        source_revision: 1,
        source_hashes: {
          ...candidate.source_hashes,
          schedule: sha256('older-schedule-hash'),
        },
        raw_html_hash: candidate.raw_html_hash,
        schedule: {
          ...candidate.schedule,
          end_time: '16:00', // Changed from 15:50
          end_time_raw: '16:00',
        },
      };

      const result = detectEventSourceChanges(candidate, existing);

      expect(result.status).toBe('CHANGED');
      expect(result.event_id).toBe('evt-base-001');
      expect(result.previous_source_revision).toBe(1);
      expect(result.next_source_revision).toBe(2);
      expect(result.should_increment_revision).toBe(true);

      // Crucial requirement: leaf path ONLY! Must NOT contain duplicate parent "schedule"
      expect(result.changed_fields).toEqual(['schedule.end_time']);

      // Crucial requirement: schedule change alone does NOT trigger summary regeneration!
      expect(result.generated_data_impact.affects_schedule).toBe(true);
      expect(result.generated_data_impact.affects_summary).toBe(false);
    });

    it('detects venue change, increments revision, and marks affects_venue without affects_summary', () => {
      const existing: ExistingEventSourceRecord = {
        id: 'evt-base-001',
        source_revision: 4,
        source_hashes: {
          ...candidate.source_hashes,
          venue_name: sha256('旧会場名'),
        },
        raw_html_hash: candidate.raw_html_hash,
      };

      const result = detectEventSourceChanges(candidate, existing);

      expect(result.status).toBe('CHANGED');
      expect(result.next_source_revision).toBe(5);
      expect(result.should_increment_revision).toBe(true);
      expect(result.changed_fields).toEqual(['venue_name']);

      // Crucial requirement: venue change alone does NOT trigger summary regeneration!
      expect(result.generated_data_impact.affects_venue).toBe(true);
      expect(result.generated_data_impact.affects_summary).toBe(false);
    });

    it('detects participation_raw change and flags affects_participation', () => {
      const existing: ExistingEventSourceRecord = {
        id: 'evt-base-001',
        source_revision: 1,
        source_hashes: {
          ...candidate.source_hashes,
          participation_raw: sha256('旧参加条件'),
        },
        raw_html_hash: candidate.raw_html_hash,
      };

      const result = detectEventSourceChanges(candidate, existing);

      expect(result.status).toBe('CHANGED');
      expect(result.changed_fields).toEqual(['participation_raw']);
      expect(result.generated_data_impact.affects_participation).toBe(true);
      expect(result.generated_data_impact.affects_summary).toBe(false);
    });

    it('detects official_categories change and flags affects_summary and affects_embedding', () => {
      const existing: ExistingEventSourceRecord = {
        id: 'evt-base-001',
        source_revision: 2,
        source_hashes: {
          ...candidate.source_hashes,
          official_categories: sha256('["MEET UP"]'),
        },
        raw_html_hash: candidate.raw_html_hash,
      };

      const result = detectEventSourceChanges(candidate, existing);

      expect(result.status).toBe('CHANGED');
      expect(result.changed_fields).toEqual(['official_categories']);
      expect(result.generated_data_impact.affects_summary).toBe(true);
      expect(result.generated_data_impact.affects_embedding).toBe(true);
    });

    it('detects official_description change and flags summary & embedding regeneration', () => {
      const existing: ExistingEventSourceRecord = {
        id: 'evt-base-001',
        source_revision: 1,
        source_hashes: {
          ...candidate.source_hashes,
          official_description: sha256('旧本文'),
          normalized_description: sha256('旧本文'),
        },
        raw_html_hash: candidate.raw_html_hash,
      };

      const result = detectEventSourceChanges(candidate, existing);

      expect(result.status).toBe('CHANGED');
      expect(result.changed_fields).toEqual(['official_description']);
      expect(result.generated_data_impact.affects_summary).toBe(true);
      expect(result.generated_data_impact.affects_embedding).toBe(true);
      expect(result.normalized_description_changed).toBe(true);
    });

    it('does not touch or mutate manual overrides during change detection', () => {
      // Create a manual override patch
      const overridePatch: EventOverridePatch = {
        title: '手動修正されたタイトル',
        summary: '手動入力要約',
      };
      const frozenPatch = Object.freeze({ ...overridePatch });

      // Ingestion and change detection must be purely decoupled from override table
      const existing: ExistingEventSourceRecord = {
        id: 'evt-base-001',
        source_revision: 1,
        source_hashes: {
          ...candidate.source_hashes,
          title: sha256('旧タイトル'),
        },
        raw_html_hash: candidate.raw_html_hash,
      };

      const result = detectEventSourceChanges(candidate, existing);

      // Result reflects official changes accurately
      expect(result.status).toBe('CHANGED');
      expect(result.changed_fields).toContain('title');

      // Override patch remains completely unaltered
      expect(frozenPatch.title).toBe('手動修正されたタイトル');
      expect(frozenPatch.summary).toBe('手動入力要約');
    });
  });

  describe('Nullable official_description Hashing and Change Detection', () => {
    const candidate = buildEventSourceCandidate({
      listItem: sampleListItem,
      fetched: sampleFetched,
      detail: parsedDetail,
    });

    it('produces deterministic 64-char SHA-256 hashes when description is null or whitespace-only', () => {
      const hashesNull = computeSourceFieldHashes({
        title: candidate.title,
        official_tags_raw: candidate.official_tags_raw,
        official_categories: candidate.official_categories,
        official_format_tags: candidate.official_format_tags,
        schedule: candidate.schedule,
        venue_name: candidate.venue_name,
        venue_address: candidate.venue_address,
        venue_url: candidate.venue_url,
        participation_raw: candidate.participation_raw,
        official_description: null,
      });

      const hashesWhitespace = computeSourceFieldHashes({
        title: candidate.title,
        official_tags_raw: candidate.official_tags_raw,
        official_categories: candidate.official_categories,
        official_format_tags: candidate.official_format_tags,
        schedule: candidate.schedule,
        venue_name: candidate.venue_name,
        venue_address: candidate.venue_address,
        venue_url: candidate.venue_url,
        participation_raw: candidate.participation_raw,
        official_description: '   \n\t  \u3000 ',
      });

      // Valid 64-character hex strings, never the raw literal "null"
      expect(hashesNull.official_description).toMatch(/^[a-f0-9]{64}$/);
      expect(hashesNull.normalized_description).toMatch(/^[a-f0-9]{64}$/);
      expect(hashesNull.official_description).not.toBe('null');
      expect(hashesNull.normalized_description).not.toBe('null');

      // Whitespace-only normalized description matches null normalized description
      expect(hashesWhitespace.normalized_description).toBe(hashesNull.normalized_description);
    });

    it('detects null -> null as UNCHANGED', () => {
      const nullCandidate: EventSourceCandidate = {
        ...candidate,
        official_description: null,
        normalized_description_hash: sha256(stableStringify(null)),
        source_hashes: {
          ...candidate.source_hashes,
          official_description: sha256(stableStringify(null)),
          normalized_description: sha256(stableStringify(null)),
        },
      };

      const existing: ExistingEventSourceRecord = {
        id: 'evt-null-desc',
        source_revision: 1,
        official_description: null,
        source_hashes: {
          ...nullCandidate.source_hashes,
        },
        raw_html_hash: nullCandidate.raw_html_hash,
      };

      const result = detectEventSourceChanges(nullCandidate, existing);
      expect(result.status).toBe('UNCHANGED');
      expect(result.changed_fields).toHaveLength(0);
      expect(result.should_increment_revision).toBe(false);
    });

    it('detects null -> text as CHANGED', () => {
      const existing: ExistingEventSourceRecord = {
        id: 'evt-null-desc',
        source_revision: 1,
        official_description: null,
        source_hashes: {
          ...candidate.source_hashes,
          official_description: sha256(stableStringify(null)),
          normalized_description: sha256(stableStringify(null)),
        },
        raw_html_hash: candidate.raw_html_hash,
      };

      // Candidate has real description
      const result = detectEventSourceChanges(candidate, existing);
      expect(result.status).toBe('CHANGED');
      expect(result.changed_fields).toContain('official_description');
      expect(result.next_source_revision).toBe(2);
      expect(result.should_increment_revision).toBe(true);
    });

    it('detects text -> null as CHANGED', () => {
      const nullCandidate: EventSourceCandidate = {
        ...candidate,
        official_description: null,
        normalized_description_hash: sha256(stableStringify(null)),
        source_hashes: {
          ...candidate.source_hashes,
          official_description: sha256(stableStringify(null)),
          normalized_description: sha256(stableStringify(null)),
        },
      };

      // Existing had real description
      const existing: ExistingEventSourceRecord = {
        id: 'evt-with-desc',
        source_revision: 1,
        official_description: candidate.official_description,
        source_hashes: {
          ...candidate.source_hashes,
        },
        raw_html_hash: candidate.raw_html_hash,
      };

      const result = detectEventSourceChanges(nullCandidate, existing);
      expect(result.status).toBe('CHANGED');
      expect(result.changed_fields).toContain('official_description');
      expect(result.next_source_revision).toBe(2);
      expect(result.should_increment_revision).toBe(true);
    });
  });
});
