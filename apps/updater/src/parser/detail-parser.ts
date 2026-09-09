import * as cheerio from 'cheerio';
import {
  type ParsedProgramDetail,
  ParsedProgramDetailSchema,
  type Schedule,
  type ScheduleKind,
} from '@nomaps/domain';

export class DetailPageParseError extends Error {
  constructor(
    message: string,
    public readonly reason:
      | 'MISSING_MAIN_ARTICLE'
      | 'MULTIPLE_MAIN_ARTICLES'
      | 'MISSING_TITLE'
      | 'MISSING_SCHEDULE'
      | 'INVALID_SCRIPT_SYNTAX'
      | 'TARGET_ID_MISMATCH'
      | 'INVALID_DATE'
      | 'INVALID_TIME'
      | 'MISSING_VENUE'
      | 'MISSING_PARTICIPATION'
      | 'MISSING_DESCRIPTION'
      | 'VALIDATION_ERROR',
    public readonly details?: unknown
  ) {
    super(`DetailPageParseError [${reason}]: ${message}`);
    this.name = 'DetailPageParseError';
  }
}

export type ParseResult<T> =
  | { success: true; data: T }
  | { success: false; error: DetailPageParseError };

/**
 * Validates whether YYYY-MM-DD represents a real calendar date.
 */
function isValidCalendarDate(year: number, month: number, day: number): boolean {
  if (month < 1 || month > 12) return false;
  if (day < 1 || day > 31) return false;

  const date = new Date(Date.UTC(year, month - 1, day));
  return (
    date.getUTCFullYear() === year &&
    date.getUTCMonth() === month - 1 &&
    date.getUTCDate() === day
  );
}

/**
 * Normalizes date string (e.g., "2026/9/24" -> "2026-09-24") and validates it.
 */
function parseAndNormalizeDate(rawDate: string): string {
  const parts = rawDate.split(/[/\\-]/).map((p) => p.trim());
  if (parts.length !== 3) {
    throw new DetailPageParseError(
      `Invalid date format: "${rawDate}". Expected YYYY/M/D.`,
      'INVALID_DATE'
    );
  }

  const [yStr, mStr, dStr] = parts;
  const year = parseInt(yStr, 10);
  const month = parseInt(mStr, 10);
  const day = parseInt(dStr, 10);

  if (isNaN(year) || isNaN(month) || isNaN(day)) {
    throw new DetailPageParseError(
      `Date contains non-numeric values: "${rawDate}".`,
      'INVALID_DATE'
    );
  }

  if (!isValidCalendarDate(year, month, day)) {
    throw new DetailPageParseError(
      `Date is not a valid calendar date: "${rawDate}".`,
      'INVALID_DATE'
    );
  }

  const mm = String(month).padStart(2, '0');
  const dd = String(day).padStart(2, '0');
  return `${year}-${mm}-${dd}`;
}

/**
 * Normalizes time string (e.g., "15:0" -> "15:00") and validates 00:00 - 23:59.
 */
function parseAndNormalizeTime(rawTime: string): string {
  const parts = rawTime.split(':').map((p) => p.trim());
  if (parts.length !== 2) {
    throw new DetailPageParseError(
      `Invalid time format: "${rawTime}". Expected HH:mm.`,
      'INVALID_TIME'
    );
  }

  const [hStr, mStr] = parts;
  const hours = parseInt(hStr, 10);
  const minutes = parseInt(mStr, 10);

  if (isNaN(hours) || isNaN(minutes)) {
    throw new DetailPageParseError(
      `Time contains non-numeric values: "${rawTime}".`,
      'INVALID_TIME'
    );
  }

  if (hours < 0 || hours > 23 || minutes < 0 || minutes > 59) {
    throw new DetailPageParseError(
      `Time out of range: "${rawTime}". Expected 00:00 to 23:59.`,
      'INVALID_TIME'
    );
  }

  const hh = String(hours).padStart(2, '0');
  const mm = String(minutes).padStart(2, '0');
  return `${hh}:${mm}`;
}

/**
 * Extracts string literal arguments from generateProgramDay/generateProgramTime script calls.
 * No eval or code execution is used.
 */
function extractCallArguments(
  scriptContent: string,
  functionName: 'generateProgramDay' | 'generateProgramTime'
): [string, string, string] {
  // Matches: functionName('#target', 'arg1', 'arg2')
  const pattern = new RegExp(
    `${functionName}\\s*\\(\\s*['"]([^'"]+)['"]\\s*,\\s*['"]([^'"]+)['"]\\s*,\\s*['"]([^'"]+)['"]\\s*\\)`
  );
  const match = scriptContent.match(pattern);
  if (!match) {
    throw new DetailPageParseError(
      `Could not find static call to ${functionName} with 3 string arguments in script.`,
      'INVALID_SCRIPT_SYNTAX',
      { scriptContent }
    );
  }

  return [match[1], match[2], match[3]];
}

/**
 * Parses schedule information strictly within the article's dl.pg_sch scope.
 */
function parseSchedule(
  $: cheerio.CheerioAPI,
  $article: ReturnType<cheerio.CheerioAPI>
): Schedule {
  const $dl = $article.find('dl.pg_sch');
  if ($dl.length === 0) {
    throw new DetailPageParseError(
      'Missing schedule dl.pg_sch in article.detail_page',
      'MISSING_SCHEDULE'
    );
  }

  // 1. Day Extraction
  const $dayDiv = $dl.find('.day').first();
  const dayTargetId = $dayDiv.find('dd').attr('id');
  const dayScriptText = $dayDiv.find('script').text();

  if (!dayScriptText) {
    throw new DetailPageParseError(
      'Missing script inside .pg_sch .day',
      'MISSING_SCHEDULE'
    );
  }

  const [dayTargetSelector, startDateRaw, endDateRaw] = extractCallArguments(
    dayScriptText,
    'generateProgramDay'
  );

  if (dayTargetId && dayTargetSelector !== `#${dayTargetId}`) {
    throw new DetailPageParseError(
      `Target selector mismatch in generateProgramDay: script targeted "${dayTargetSelector}", but dd has id "${dayTargetId}"`,
      'TARGET_ID_MISMATCH'
    );
  }

  const startDate = parseAndNormalizeDate(startDateRaw);
  const endDate = parseAndNormalizeDate(endDateRaw);

  // 2. Time Extraction
  const $timeDiv = $dl.find('.time').first();
  const timeTargetId = $timeDiv.find('dd').attr('id');
  const timeScriptText = $timeDiv.find('script').text();

  if (!timeScriptText) {
    throw new DetailPageParseError(
      'Missing script inside .pg_sch .time',
      'MISSING_SCHEDULE'
    );
  }

  const [timeTargetSelector, startTimeRaw, endTimeRaw] = extractCallArguments(
    timeScriptText,
    'generateProgramTime'
  );

  if (timeTargetId && timeTargetSelector !== `#${timeTargetId}`) {
    throw new DetailPageParseError(
      `Target selector mismatch in generateProgramTime: script targeted "${timeTargetSelector}", but dd has id "${timeTargetId}"`,
      'TARGET_ID_MISMATCH'
    );
  }

  const startTime = parseAndNormalizeTime(startTimeRaw);
  const endTime = parseAndNormalizeTime(endTimeRaw);

  // Determine kind without artificially restricting to single day
  let kind: ScheduleKind;
  let startAt: string | null = null;
  let endAt: string | null = null;

  if (startDate === endDate) {
    kind = 'SINGLE_DAY_TIMED';
    // Single exact interval: construct ISO 8601 timestamps with Asia/Tokyo offset (+09:00)
    startAt = `${startDate}T${startTime}:00+09:00`;
    endAt = `${endDate}T${endTime}:00+09:00`;
  } else {
    kind = 'MULTI_DAY_UNVERIFIED';
    // docs/data-model.md 4.1 & 4.3:
    // start_at / end_at are set ONLY when an exact single time interval is verified.
    // In MULTI_DAY_UNVERIFIED, dates/times cannot be confirmed as a continuous span vs. daily recurring,
    // so start_at and end_at must remain null while raw and normalized components are preserved.
    startAt = null;
    endAt = null;
  }

  return {
    start_date_raw: startDateRaw,
    end_date_raw: endDateRaw,
    start_time_raw: startTimeRaw,
    end_time_raw: endTimeRaw,
    start_date: startDate,
    end_date: endDate,
    start_time: startTime,
    end_time: endTime,
    timezone: 'Asia/Tokyo',
    kind,
    start_at: startAt,
    end_at: endAt,
  };
}

/**
 * Pure offline static HTML parser for NoMaps 2026 program detail pages.
 *
 * Implements scraping-spec.md rules:
 * - Scoped strictly to article.detail_page
 * - Extracts title, dates/times from script args, venue, address, participation raw, and description
 * - Does NOT perform HTTP requests, browser execution, or LLM inference
 * - Does NOT touch official_url/canonical URL (separated to crawler responsibilities)
 */
export function parseDetailPage(html: string): ParsedProgramDetail {
  const $ = cheerio.load(html);

  // 1. Enforce strict article.detail_page scope
  const $articles = $('article.detail_page');
  if ($articles.length === 0) {
    throw new DetailPageParseError(
      'No article.detail_page found in HTML document.',
      'MISSING_MAIN_ARTICLE'
    );
  }
  if ($articles.length > 1) {
    throw new DetailPageParseError(
      `Expected exactly 1 article.detail_page, found ${$articles.length}.`,
      'MULTIPLE_MAIN_ARTICLES'
    );
  }

  const $article = $articles.first();

  // 2. Title
  const title = $article.find('h2.pg_ttl').first().text().trim();
  if (!title) {
    throw new DetailPageParseError(
      'Missing or empty title (h2.pg_ttl) in article.detail_page.',
      'MISSING_TITLE'
    );
  }

  // 3. Schedule (day and time scripts)
  const schedule = parseSchedule($, $article);

  // 4. Venue & Address
  const $placeDd = $article.find('.pg_sch .place dd').first();
  if ($placeDd.length === 0) {
    throw new DetailPageParseError(
      'Missing venue element (.pg_sch .place dd) in article.detail_page.',
      'MISSING_VENUE'
    );
  }

  const $venueLink = $placeDd.find('a').first();
  let venueName: string;
  let venueUrl: string | null = null;

  if ($venueLink.length > 0) {
    venueName = $venueLink.text().trim();
    const href = $venueLink.attr('href')?.trim();
    if (href) {
      venueUrl = href;
    }
  } else {
    // If no <a> tag, clone and remove address p.add to get plain venue name
    const $clone = $placeDd.clone();
    $clone.find('.add').remove();
    venueName = $clone.text().trim();
  }

  if (!venueName) {
    throw new DetailPageParseError(
      'Extracted venue name is empty.',
      'MISSING_VENUE'
    );
  }

  const addressText = $placeDd.find('.add').first().text().trim();
  const venueAddress = addressText.length > 0 ? addressText : null;

  // 5. Participation raw label
  const participationRaw = $article.find('.pg_sch .ticket dd').first().text().trim();
  if (!participationRaw) {
    throw new DetailPageParseError(
      'Missing participation ticket element (.pg_sch .ticket dd) in article.detail_page.',
      'MISSING_PARTICIPATION'
    );
  }

  // 6. Official description
  const officialDescription = $article.find('.pg_desc .desc_txt_wrap').first().text().trim();
  if (!officialDescription) {
    throw new DetailPageParseError(
      'Missing official description (.pg_desc .desc_txt_wrap) in article.detail_page.',
      'MISSING_DESCRIPTION'
    );
  }

  const parsedData: ParsedProgramDetail = {
    title,
    schedule,
    venue_name: venueName,
    venue_address: venueAddress,
    venue_url: venueUrl,
    participation_raw: participationRaw,
    official_description: officialDescription,
  };

  // Final schema validation
  const validationResult = ParsedProgramDetailSchema.safeParse(parsedData);
  if (!validationResult.success) {
    throw new DetailPageParseError(
      `Parsed data failed schema validation: ${validationResult.error.message}`,
      'VALIDATION_ERROR',
      validationResult.error.issues
    );
  }

  return validationResult.data;
}

/**
 * Safe version of parseDetailPage that returns a Result object instead of throwing.
 */
export function safeParseDetailPage(html: string): ParseResult<ParsedProgramDetail> {
  try {
    const data = parseDetailPage(html);
    return { success: true, data };
  } catch (err) {
    if (err instanceof DetailPageParseError) {
      return { success: false, error: err };
    }
    return {
      success: false,
      error: new DetailPageParseError(
        err instanceof Error ? err.message : String(err),
        'VALIDATION_ERROR',
        err
      ),
    };
  }
}
