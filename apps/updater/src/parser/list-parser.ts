import * as cheerio from 'cheerio';
import {
  type ParsedProgramListItem,
  ParsedProgramListItemSchema,
  type ParsedProgramList,
  ParsedProgramListSchema,
} from '@nomaps/domain';

export class ListPageParseError extends Error {
  constructor(
    message: string,
    public readonly reason:
      | 'MISSING_CATEGORY_DEFINITIONS'
      | 'NO_ITEMS_FOUND'
      | 'MISSING_TITLE_LINK'
      | 'MISMATCHED_CARD_LINKS'
      | 'VALIDATION_ERROR',
    public readonly details?: unknown
  ) {
    super(`ListPageParseError [${reason}]: ${message}`);
    this.name = 'ListPageParseError';
  }
}

export type ListParseResult<T> =
  | { success: true; data: T }
  | { success: false; error: ListPageParseError };

/**
 * Verified official format tags observed in NoMaps 2026 program list.
 * Note: Never guess or add other tags here without verification against official data.
 */
export const VERIFIED_OFFICIAL_FORMAT_TAGS = Object.freeze([
  'カンファレンス',
  '展示',
  '実験',
  'イベント',
  '交流',
] as const);

const VERIFIED_FORMAT_TAG_SET = new Set<string>(VERIFIED_OFFICIAL_FORMAT_TAGS);

/**
 * Extracts official category definitions from the HTML's category filter modal.
 * This ensures the category set is grounded in the official page's definition,
 * not merely hardcoded.
 */
export function extractOfficialCategoryDefinitions(html: string): string[] {
  const $ = cheerio.load(html);

  const $filterInputs = $(
    '.about_category_modal #category-filter .category-filter-list input[type="checkbox"]'
  );

  if ($filterInputs.length === 0) {
    throw new ListPageParseError(
      'Could not find official category filter checkboxes (.about_category_modal #category-filter .category-filter-list input[type="checkbox"]) in HTML.',
      'MISSING_CATEGORY_DEFINITIONS'
    );
  }

  const categories: string[] = [];
  $filterInputs.each((_, el) => {
    const val = $(el).attr('value')?.trim();
    if (val && !categories.includes(val)) {
      categories.push(val);
    }
  });

  if (categories.length === 0) {
    throw new ListPageParseError(
      'Extracted official category definitions list is empty.',
      'MISSING_CATEGORY_DEFINITIONS'
    );
  }

  return categories;
}

/**
 * Pure offline static HTML parser for NoMaps 2026 program list page (/2026/program).
 *
 * Rules:
 * - Extracts all items from li.page_program_item
 * - Uses a.pg_ttl for discovered_detail_url and list_title
 * - Verifies that other detail links (such as thumbnail <a>) within the same card match a.pg_ttl[href]
 * - Does NOT guess, rewrite, or normalize abnormal URL strings (e.g. keeps https/no-mapsjp intact)
 * - Dynamically extracts official_category_definitions from modal checkboxes
 * - Strictly partitions raw_tags into:
 *     1. official_categories (matches official_category_definitions)
 *     2. official_format_tags (matches verified format tags: カンファレンス/展示/実験/イベント/交流)
 *     3. unclassified_tags (all others, e.g. HOKKAIDO UNIV.)
 *   Ensures no tags are lost, duplicated, or guessed.
 */
export function parseProgramListPage(html: string): ParsedProgramList {
  const $ = cheerio.load(html);

  // 1. Extract official category definitions from modal
  const officialCategoryDefinitions = extractOfficialCategoryDefinitions(html);
  const officialCatSet = new Set(officialCategoryDefinitions);

  // 2. Query all program items
  const $items = $('li.page_program_item');
  if ($items.length === 0) {
    throw new ListPageParseError(
      'No program items (li.page_program_item) found in HTML.',
      'NO_ITEMS_FOUND'
    );
  }

  const parsedItems: ParsedProgramListItem[] = [];

  $items.each((index, el) => {
    const $item = $(el);

    // 2.1 Title and URL from a.pg_ttl
    const $ttlLink = $item.find('a.pg_ttl').first();
    if ($ttlLink.length === 0) {
      throw new ListPageParseError(
        `Missing title link (a.pg_ttl) in program item #${index + 1}.`,
        'MISSING_TITLE_LINK',
        { itemIndex: index }
      );
    }

    const listTitle = $ttlLink.text().trim();
    if (!listTitle) {
      throw new ListPageParseError(
        `Empty list_title in program item #${index + 1}.`,
        'MISSING_TITLE_LINK',
        { itemIndex: index }
      );
    }

    const discoveredDetailUrl = $ttlLink.attr('href')?.trim();
    if (!discoveredDetailUrl) {
      throw new ListPageParseError(
        `Empty discovered_detail_url in a.pg_ttl of program item #${index + 1}.`,
        'MISSING_TITLE_LINK',
        { itemIndex: index, title: listTitle }
      );
    }

    // 2.2 Verify link integrity inside the card:
    // Any other <a> with href in the article (e.g. thumbnail link) must match discoveredDetailUrl
    $item.find('article a[href]').each((_, aEl) => {
      const otherHref = $(aEl).attr('href')?.trim();
      if (otherHref && otherHref !== discoveredDetailUrl) {
        throw new ListPageParseError(
          `Mismatched detail link in program item #${index + 1} ("${listTitle}"). Title link has "${discoveredDetailUrl}", but article contains link with "${otherHref}".`,
          'MISMATCHED_CARD_LINKS',
          { index, listTitle, discoveredDetailUrl, otherHref }
        );
      }
    });

    // 2.3 Extract raw_tags preserving order and eliminating duplicates
    const rawTags: string[] = [];

    // First collect from .tag_category_list .tag_category
    $item.find('.tag_category_list .tag_category').each((_, tcEl) => {
      const tag = $(tcEl).text().trim();
      if (tag && !rawTags.includes(tag)) {
        rawTags.push(tag);
      }
    });

    // Also check .pg_tag .tag in case of variations
    $item.find('.pg_tag .tag').each((_, tEl) => {
      const tag = $(tEl).text().trim();
      if (tag && !rawTags.includes(tag)) {
        rawTags.push(tag);
      }
    });

    // 2.4 Strictly partition raw_tags into mutually exclusive groups:
    // Each tag belongs to exactly one of official_categories, official_format_tags, or unclassified_tags.
    const officialCategories: string[] = [];
    const officialFormatTags: string[] = [];
    const unclassifiedTags: string[] = [];

    for (const tag of rawTags) {
      if (officialCatSet.has(tag)) {
        officialCategories.push(tag);
      } else if (VERIFIED_FORMAT_TAG_SET.has(tag)) {
        officialFormatTags.push(tag);
      } else {
        unclassifiedTags.push(tag);
      }
    }

    const itemData: ParsedProgramListItem = {
      discovered_detail_url: discoveredDetailUrl,
      list_title: listTitle,
      raw_tags: rawTags,
      official_categories: officialCategories,
      official_format_tags: officialFormatTags,
      unclassified_tags: unclassifiedTags,
    };

    // Validate item schema
    const itemValidation = ParsedProgramListItemSchema.safeParse(itemData);
    if (!itemValidation.success) {
      throw new ListPageParseError(
        `Parsed program item #${index + 1} failed schema validation: ${itemValidation.error.message}`,
        'VALIDATION_ERROR',
        itemValidation.error.issues
      );
    }

    parsedItems.push(itemValidation.data);
  });

  const parsedList: ParsedProgramList = {
    items: parsedItems,
    official_category_definitions: officialCategoryDefinitions,
  };

  // Validate entire list schema
  const listValidation = ParsedProgramListSchema.safeParse(parsedList);
  if (!listValidation.success) {
    throw new ListPageParseError(
      `Parsed program list failed schema validation: ${listValidation.error.message}`,
      'VALIDATION_ERROR',
      listValidation.error.issues
    );
  }

  return listValidation.data;
}

/**
 * Safe version of parseProgramListPage that returns a Result object instead of throwing.
 */
export function safeParseProgramListPage(html: string): ListParseResult<ParsedProgramList> {
  try {
    const data = parseProgramListPage(html);
    return { success: true, data };
  } catch (err) {
    if (err instanceof ListPageParseError) {
      return { success: false, error: err };
    }
    return {
      success: false,
      error: new ListPageParseError(
        err instanceof Error ? err.message : String(err),
        'VALIDATION_ERROR',
        err
      ),
    };
  }
}
