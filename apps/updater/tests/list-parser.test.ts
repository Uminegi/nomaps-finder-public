import { describe, it, expect } from 'vitest';
import * as fs from 'node:fs';
import * as path from 'node:path';
import {
  parseProgramListPage,
  safeParseProgramListPage,
  extractOfficialCategoryDefinitions,
  ListPageParseError,
  VERIFIED_OFFICIAL_FORMAT_TAGS,
} from '../src/parser/list-parser';

const FIXTURES_DIR = path.resolve(__dirname, 'fixtures');

describe('parseProgramListPage', () => {
  const listHtml = fs.readFileSync(
    path.join(FIXTURES_DIR, 'program-list-2026.html'),
    'utf-8'
  );

  describe('Official Category Definitions Extraction', () => {
    it('extracts all 16 official categories dynamically from modal filter checkboxes', () => {
      const definitions = extractOfficialCategoryDefinitions(listHtml);
      expect(definitions).toHaveLength(16);
      expect(definitions).toEqual([
        'CONFERENCE',
        'SOCIAL',
        'WELLNESS',
        'EDU',
        'FOOD',
        'SPORTS',
        'GLOBAL',
        'KIDS',
        'U35',
        'STUDENTS',
        'GOVERNMENT',
        'SUPER WELFARE',
        'CAREER',
        'STARTUP',
        'MEET UP',
        '連携事業',
      ]);
    });

    it('fails if category filter modal is missing', () => {
      const htmlWithoutModal = listHtml.replace(
        'class="about_category_modal"',
        'class="removed_modal"'
      );
      expect(() => extractOfficialCategoryDefinitions(htmlWithoutModal)).toThrow(
        ListPageParseError
      );
      const res = safeParseProgramListPage(htmlWithoutModal);
      expect(res.success).toBe(false);
      if (!res.success) {
        expect(res.error.reason).toBe('MISSING_CATEGORY_DEFINITIONS');
      }
    });
  });

  describe('Full Program List Fixture Parsing (130 items)', () => {
    it('extracts all 130 program items from the official list fixture', () => {
      const parsed = parseProgramListPage(listHtml);

      expect(parsed.items).toHaveLength(130);
      expect(parsed.official_category_definitions).toHaveLength(16);
    });

    it('accurately preserves discovered_detail_url and list_title without guessing', () => {
      const parsed = parseProgramListPage(listHtml);

      // Item 1: AR謎解き
      const item1 = parsed.items[0];
      expect(item1.list_title).toBe(
        'NoMaps2026 AR謎解き企画NEXT SPECIES～まだ見ぬ進化を、次の誰かへ～'
      );
      expect(item1.discovered_detail_url).toBe(
        'https://no-maps.jp/program/nextspecies2026/'
      );

      // Item 2: 北のボーダレスギャラリー
      const item2 = parsed.items[1];
      expect(item2.list_title).toBe('北のボーダレスギャラリー');
      expect(item2.discovered_detail_url).toBe(
        'https://no-maps.jp/2026/superwelfare/2609191100/'
      );
    });

    it('preserves abnormal source URLs intact without guessing or rewriting', () => {
      const parsed = parseProgramListPage(listHtml);

      // Verify the abnormal double-prefix URL observed in live data
      const abnormalItem = parsed.items.find((it) =>
        it.discovered_detail_url.includes('https/no-mapsjp')
      );
      expect(abnormalItem).toBeDefined();
      expect(abnormalItem?.discovered_detail_url).toBe(
        'https://no-maps.jp/https/no-mapsjp/2026/government/202609221300/'
      );
      expect(abnormalItem?.list_title).toContain('サテライト開催@小樽');
    });

    it('strictly partitions raw_tags into mutually exclusive groups with zero loss or duplication', () => {
      const parsed = parseProgramListPage(listHtml);

      for (const item of parsed.items) {
        // 1. Total count integrity: sum of partitioned arrays equals raw_tags length
        const partitionedCount =
          item.official_categories.length +
          item.official_format_tags.length +
          item.unclassified_tags.length;
        expect(partitionedCount).toBe(item.raw_tags.length);

        // 2. Set equality: combined elements match raw_tags exactly
        const combined = [
          ...item.official_categories,
          ...item.official_format_tags,
          ...item.unclassified_tags,
        ];
        expect(new Set(combined)).toEqual(new Set(item.raw_tags));

        // 3. Mutually exclusive: no element exists in more than one partition
        for (const cat of item.official_categories) {
          expect(item.official_format_tags).not.toContain(cat);
          expect(item.unclassified_tags).not.toContain(cat);
        }
        for (const fmt of item.official_format_tags) {
          expect(item.unclassified_tags).not.toContain(fmt);
        }

        // 4. Validity: official_categories only contains valid definitions
        for (const cat of item.official_categories) {
          expect(parsed.official_category_definitions).toContain(cat);
        }

        // 5. Validity: official_format_tags only contains verified format tags
        for (const fmt of item.official_format_tags) {
          expect(VERIFIED_OFFICIAL_FORMAT_TAGS).toContain(fmt as any);
        }
      }
    });

    it('correctly partitions representative multi-category and format-tagged items', () => {
      const parsed = parseProgramListPage(listHtml);

      // Case A: [実験, 連携事業]
      // 実験 -> format tag, 連携事業 -> official category
      const item1 = parsed.items[0];
      expect(item1.raw_tags).toEqual(['実験', '連携事業']);
      expect(item1.official_categories).toEqual(['連携事業']);
      expect(item1.official_format_tags).toEqual(['実験']);
      expect(item1.unclassified_tags).toEqual([]);

      // Case B: [交流, 実験, 連携事業]
      const flightItem = parsed.items.find(
        (it) => it.list_title === 'NoMaps フライト大作戦2026'
      );
      expect(flightItem).toBeDefined();
      expect(flightItem?.raw_tags).toEqual(['交流', '実験', '連携事業']);
      expect(flightItem?.official_categories).toEqual(['連携事業']);
      expect(flightItem?.official_format_tags).toEqual(['交流', '実験']);
      expect(flightItem?.unclassified_tags).toEqual([]);

      // Case C: [CONFERENCE, カンファレンス]
      const confItem = parsed.items.find((it) =>
        it.list_title.includes('AI時代に求められる「意味」と「共感」')
      );
      expect(confItem).toBeDefined();
      expect(confItem?.raw_tags).toEqual(['CONFERENCE', 'カンファレンス']);
      expect(confItem?.official_categories).toEqual(['CONFERENCE']);
      expect(confItem?.official_format_tags).toEqual(['カンファレンス']);
      expect(confItem?.unclassified_tags).toEqual([]);

      // Case D: [HOKKAIDO UNIV., カンファレンス, 連携事業]
      // HOKKAIDO UNIV. -> unclassified_tags, カンファレンス -> format tag, 連携事業 -> official category
      const hokudaiItem = parsed.items.find((it) =>
        it.list_title.includes('【NoMaps×北大150周年企画】北海道はなぜ面白いのか')
      );
      expect(hokudaiItem).toBeDefined();
      expect(hokudaiItem?.raw_tags).toEqual([
        'HOKKAIDO UNIV.',
        'カンファレンス',
        '連携事業',
      ]);
      expect(hokudaiItem?.official_categories).toEqual(['連携事業']);
      expect(hokudaiItem?.official_format_tags).toEqual(['カンファレンス']);
      expect(hokudaiItem?.unclassified_tags).toEqual(['HOKKAIDO UNIV.']);
    });
  });

  describe('Error Handling and Integrity Verification', () => {
    it('fails when article contains conflicting detail links', () => {
      const conflictingHtml = listHtml.replace(
        'href="https://no-maps.jp/program/nextspecies2026/"',
        'href="https://no-maps.jp/program/different-link-url/"'
      );
      expect(() => parseProgramListPage(conflictingHtml)).toThrow(
        ListPageParseError
      );
      const res = safeParseProgramListPage(conflictingHtml);
      expect(res.success).toBe(false);
      if (!res.success) {
        expect(res.error.reason).toBe('MISMATCHED_CARD_LINKS');
      }
    });

    it('fails when no program items exist', () => {
      const emptyHtml = listHtml.replace(
        /class="page_program_item"/g,
        'class="other_item"'
      );
      expect(() => parseProgramListPage(emptyHtml)).toThrow(ListPageParseError);
      const res = safeParseProgramListPage(emptyHtml);
      expect(res.success).toBe(false);
      if (!res.success) {
        expect(res.error.reason).toBe('NO_ITEMS_FOUND');
      }
    });
  });
});
