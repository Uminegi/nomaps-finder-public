import type { NomapsDatabase } from '@nomaps/db';
import {
  events,
  eventOverrides,
  composePublishedEvent,
  findNearestEventEmbeddings,
  inArray,
  eq,
} from '@nomaps/db';
import {
  buildEmbeddingSpaceId,
  SEARCH_DOCUMENT_VERSION_V1,
  type PublishedEvent,
  type ParsedUserQuery,
  type Daypart,
  DAYPART_TIME_RANGES,
  type ActiveSearchContext,
  type ContextAction,
} from '@nomaps/domain';
import type { EmbeddingProvider, QueryParserService } from '@nomaps/ai';
import { formatTokyoDate, createFallbackParsedQuery } from '@nomaps/ai';
import { applySearchAcceptanceGate } from './acceptance-gate';

export interface HybridSearchOptions {
  query: string;
  now?: Date;
  timeZone?: string;
  limit?: number;
  embeddingProvider: EmbeddingProvider;
  queryParser?: QueryParserService;
  customParsedQuery?: ParsedUserQuery;
  embeddingSpaceId?: string;
  scopeEventIds?: string[];
  effectiveQuery?: string;
  context?: ActiveSearchContext;
}

export interface HybridSearchHit {
  eventId: string;
  publishedEvent: PublishedEvent;
  semanticScore: number;
  semanticRank: number;
  lexicalScore: number;
  preferenceScore: number;
  hybridScore: number;
  hybridRank: number;
  matchedHardConstraints: string[];
  matchedPreferences: string[];
  fallbackUsed: boolean;
}

export type ParserExecutionStatus =
  | 'PARSER_OK'
  | 'PARSER_FALLBACK'
  | 'GENERAL_INFORMATION'
  | 'UNSUPPORTED';

export interface HybridSearchResult {
  hits: HybridSearchHit[];
  totalCandidatesBeforeFilter: number;
  totalCandidatesAfterFilter: number;
  isTopicalSearch?: boolean;
  hasMoreResults?: boolean;
  totalAcceptedHits?: number;
  parsedQuery: ParsedUserQuery;
  parserStatus: ParserExecutionStatus;
  effectiveQuery?: string;
  scopeEventIds?: string[];
  contextAction?: ContextAction;
  status:
    | 'SUCCESS'
    | 'AMBIGUOUS_FOLLOW_UP'
    | 'GENERAL_INFORMATION_NOT_IMPLEMENTED'
    | 'UNSUPPORTED_QUERY'
    | 'EMPTY_RESULTS';
  message?: string;
  debugMetadata: {
    constraintsApplied: boolean;
    fallbackUsed: boolean;
    fallbackReason?: string;
  };
  metrics: {
    parserLatencyMs: number;
    embeddingLatencyMs: number;
    totalLatencyMs: number;
    parserTokens?: {
      promptTokens?: number;
      completionTokens?: number;
      totalTokens?: number;
    };
    queryTokens?: number;
  };
}

/**
 * Normalize string for deterministic substring/exact lexical comparison.
 * Uses Unicode NFKC, lowercase, trims spaces.
 */
export function normalizeText(text: string): string {
  return text.normalize('NFKC').toLowerCase().trim();
}

/**
 * Maximum length for a pure-alpha ASCII token to be treated as a "short acronym"
 * subject to segment-based boundary matching.
 *
 * Covers common short acronyms: ai(2), ar(2), vr(2), xr(2), mr(2), llm(3).
 * Tokens longer than this (food=4, bert=4, startup=7, …) keep existing
 * substring semantics — the scope of this fix is short-acronym false positives.
 */
const SHORT_ALPHA_ASCII_MAX_LEN = 3;

/**
 * NFKC-normalize without lowercasing.
 * Used for segment-boundary detection where letter-case carries structural
 * information (CamelCase "OpenAI", ALL-CAPS "HOKKAIDO", etc.).
 */
function normalizeCasePreserved(text: string): string {
  return text.normalize('NFKC').trim();
}

/** True if ch is an ASCII letter [a-zA-Z] or digit [0-9]. */
function isLatinChar(ch: string): boolean {
  return /[a-zA-Z0-9]/.test(ch);
}
/** True if ch is an ASCII uppercase letter. */
function isUpper(ch: string): boolean {
  return ch >= 'A' && ch <= 'Z';
}
/** True if ch is an ASCII lowercase letter. */
function isLower(ch: string): boolean {
  return ch >= 'a' && ch <= 'z';
}

/**
 * Segment a NFKC-normalized, case-PRESERVED string into lexical segments.
 *
 * Boundaries applied in order:
 *   1. Whitespace / punctuation — coarse pre-split.
 *   2. Latin ↔ non-Latin (Japanese / CJK / Kana) script transition.
 *   3. lowercase → uppercase within a Latin run ("n"→"A" in "OpenAI").
 *   4. Uppercase+Uppercase followed by a lowercase letter ("XML"+"Parser").
 *
 * Examples (case-preserved source):
 *   "OpenAI"          → ["Open", "AI"]
 *   "HOKKAIDO"        → ["HOKKAIDO"]   ← no boundary inside ALL-CAPS word
 *   "THAI"            → ["THAI"]
 *   "SAMURAI"         → ["SAMURAI"]
 *   "STAR"            → ["STAR"]
 *   "AIM"             → ["AIM"]
 *   "AI時代"           → ["AI", "時代"]
 *   "生成AI"            → ["生成", "AI"]
 *   "AIコミュニケーション" → ["AI", "コミュニケーション"]
 *   "理不尽仕事論in北海道" → ["理不尽仕事論", "in", "北海道"]
 *   "北海道医療大発 AI テック" → ["北海道医療大発", "AI", "テック"]
 */
export function segmentText(rawText: string): string[] {
  // Step 1: coarse split on whitespace and common punctuation
  const coarseChunks = rawText
    .split(
      /[\s\u3000\u30FB\u00B7\-\u2013\u2014,\uFF0C.\u3002\u30FB\uFF1A:;\uFF1B!\uFF01?\uFF1F()\uFF08\uFF09\u300C\u300D\u300E\u300F\u3010\u3011\[\]{}/<>]+/,
    )
    .filter((c) => c.length > 0);

  const result: string[] = [];

  for (const chunk of coarseChunks) {
    // Steps 2-4: fine-grained split within each chunk
    let start = 0;
    for (let i = 1; i < chunk.length; i++) {
      const prev = chunk[i - 1];
      const curr = chunk[i];
      const next = chunk[i + 1]; // may be undefined

      const prevLatin = isLatinChar(prev);
      const currLatin = isLatinChar(curr);
      let split = false;

      // Boundary 2: script change (Latin ↔ non-Latin)
      if (prevLatin !== currLatin) {
        split = true;
      }

      // Boundaries 3 & 4: within a Latin run
      if (!split && prevLatin && currLatin) {
        if (isLower(prev) && isUpper(curr)) {
          // camelCase: lowercase → uppercase  e.g. "n"→"A" in "OpenAI"
          split = true;
        } else if (
          isUpper(prev) &&
          isUpper(curr) &&
          next !== undefined &&
          isLower(next)
        ) {
          // Acronym → CamelCase: e.g. "XMLParser" → at "LP" split → ["XML", "Parser"]
          split = true;
        }
      }

      if (split) {
        const seg = chunk.slice(start, i);
        if (seg.length > 0) result.push(seg);
        start = i;
      }
    }
    const last = chunk.slice(start);
    if (last.length > 0) result.push(last);
  }

  return result;
}

/**
 * Language-aware containment check for lexical scoring.
 *
 * For SHORT pure-alpha ASCII tokens (length ≤ SHORT_ALPHA_ASCII_MAX_LEN, e.g. "ai", "ar", "llm"):
 *   Segments `rawText` using script-change + CamelCase boundaries, then checks
 *   whether any segment equals the token (case-insensitive).
 *
 *   This prevents acronym false positives — "ai" inside "hokkaido", "thai",
 *   "samurai", or "star" — while correctly matching genuine occurrences:
 *     • "AI時代"  → ["AI","時代"]   → "ai" ✓  (script boundary)
 *     • "生成AI"  → ["生成","AI"]   → "ai" ✓  (script boundary)
 *     • "OpenAI"  → ["Open","AI"]   → "ai" ✓  (camelCase boundary n→A)
 *     • "HOKKAIDO"→ ["HOKKAIDO"]    → "ai" ✗  (no boundary near "ai")
 *     • "THAI"    → ["THAI"]        → "ai" ✗
 *     • "SAMURAI" → ["SAMURAI"]     → "ai" ✗
 *     • "STAR"    → ["STAR"]        → "ar" ✗
 *
 * For all other tokens (longer ASCII, non-ASCII, mixed):
 *   Plain substring match on the pre-lowercased `normalizedText` — preserves
 *   existing Japanese substring semantics (理不尽 in 理不尽仕事論in北海道, etc.)
 *   and existing long-ASCII behaviour (food, startup, …).
 *
 * @param normalizedText  NFKC + lowercase — used for non-acronym matching
 * @param token           Normalized (lowercase) query token
 * @param rawText         NFKC but case-PRESERVED — used for short-acronym segmentation
 */
export function textContainsToken(
  normalizedText: string,
  token: string,
  rawText: string,
): boolean {
  if (normalizedText === token) return true;

  // Short pure-alpha ASCII token → segment-based matching on case-preserved text
  if (token.length <= SHORT_ALPHA_ASCII_MAX_LEN && /^[a-z]+$/.test(token)) {
    return segmentText(rawText).some((seg) => seg.toLowerCase() === token);
  }

  // All other tokens → plain substring (Japanese semantics + long-ASCII unchanged)
  return normalizedText.includes(token);
}

/**
 * Compute deterministic lexical score [0, 1] based on published event facts.
 */
export function computeLexicalScore(
  pub: PublishedEvent,
  queryTokens: string[]
): number {
  if (queryTokens.length === 0) return 0;

  const normalizedTitle = normalizeText(pub.title);
  const rawTitle = normalizeCasePreserved(pub.title);
  const normalizedSummary = normalizeText(pub.summary);
  const rawSummary = normalizeCasePreserved(pub.summary);
  const normalizedKeywords = pub.keywords.map(normalizeText);
  const normalizedCategories = pub.official_categories.map(normalizeText);
  const normalizedTypes = pub.event_types.map(normalizeText);

  let maxTokenScore = 0;

  for (const token of queryTokens) {
    if (!token || token.length < 2) continue;

    let tokenScore = 0;

    // Title: exact full-string match → 1.0; segment-aware match → 0.8
    // Short Latin acronyms use segment matching (prevents HOKKAIDO/THAI/SAMURAI/STAR FP).
    // Japanese and long ASCII tokens use substring (preserves existing semantics).
    if (normalizedTitle === token) {
      tokenScore = Math.max(tokenScore, 1.0);
    } else if (textContainsToken(normalizedTitle, token, rawTitle)) {
      tokenScore = Math.max(tokenScore, 0.8);
    }

    // Keyword exact match
    if (normalizedKeywords.includes(token)) {
      tokenScore = Math.max(tokenScore, 0.6);
    }

    // Category / Format match
    if (normalizedCategories.includes(token)) {
      tokenScore = Math.max(tokenScore, 0.5);
    }

    // Event Type match
    if (normalizedTypes.includes(token)) {
      tokenScore = Math.max(tokenScore, 0.4);
    }

    // Summary: segment-aware match → 0.3
    if (textContainsToken(normalizedSummary, token, rawSummary)) {
      tokenScore = Math.max(tokenScore, 0.3);
    }

    maxTokenScore = Math.max(maxTokenScore, tokenScore);
  }

  return Math.min(1.0, maxTokenScore);
}

export function buildLexicalQueryTokens(
  effectiveText: string,
  rawQuery: string,
  parsedQuery: ParsedUserQuery
): string[] {
  return Array.from(
    new Set([effectiveText, rawQuery, ...(parsedQuery.topics ?? [])].map(normalizeText))
  );
}

export function isTopicalSearchQuery(parsedQuery: ParsedUserQuery): boolean {
  return parsedQuery.topics.length > 0;
}




/**
 * Evaluate Hard Constraints for a candidate event.
 * Returns { passed: boolean, matchedHard: string[] }
 */
export function evaluateHardConstraints(
  pub: PublishedEvent,
  parsed: ParsedUserQuery,
  now: Date,
  timeZone: string,
  scopeEventIds?: string[]
): { passed: boolean; matchedHard: string[] } {
  const matchedHard: string[] = [];

  // 0. Scope restriction (for REFINE_CURRENT_RESULTS)
  if (scopeEventIds && scopeEventIds.length > 0) {
    if (!scopeEventIds.includes(pub.event_id)) {
      return { passed: false, matchedHard };
    }
    matchedHard.push('SCOPE_RESTRICTION');
  }

  // 1. Visibility constraint
  if (!pub.is_visible) {
    return { passed: false, matchedHard };
  }
  matchedHard.push('VISIBLE');

  // 2. Required Event Types
  const requiredTypes = parsed.event_types.filter((t) => t.strength === 'REQUIRED');
  if (requiredTypes.length > 0) {
    const hasMatch = requiredTypes.some((req) => pub.event_types.includes(req.value));
    if (!hasMatch) {
      return { passed: false, matchedHard };
    }
    matchedHard.push(`REQUIRED_TYPE:${requiredTypes.map((t) => t.value).join(',')}`);
  }

  // 3. Required Categories
  const requiredCategories = parsed.categories.filter((c) => c.strength === 'REQUIRED');
  if (requiredCategories.length > 0) {
    const hasMatch = requiredCategories.some((req) =>
      pub.official_categories.includes(req.value)
    );
    if (!hasMatch) {
      return { passed: false, matchedHard };
    }
    matchedHard.push(`REQUIRED_CATEGORY:${requiredCategories.map((c) => c.value).join(',')}`);
  }

  // 4. Free Participation Constraint
  if (parsed.participation?.is_free_required) {
    const pattern = pub.participation.display_pattern;

    // Strict canonical fact check: Only FREE or FREE_REGISTRATION pass.
    // PASSPORT_ONLY, PASS_OR_TICKET, PARTIAL_REGISTRATION, SPECIAL, and UNKNOWN are strictly excluded.
    const isStrictlyFree = pattern === 'FREE' || pattern === 'FREE_REGISTRATION';

    if (!isStrictlyFree) {
      return { passed: false, matchedHard };
    }
    matchedHard.push('FREE_PARTICIPATION');
  }

  // 5. Temporal Hard Constraints
  const temporal = parsed.temporal;
  const nowTokyoDate = formatTokyoDate(now, timeZone);

  // 5a. Explicit target dates
  if (temporal && temporal.target_dates && temporal.target_dates.length > 0) {
    let dateMatches = false;
    const sch = pub.schedule;

    if (sch.kind === 'SINGLE_DAY_TIMED' && sch.start_date) {
      dateMatches = temporal.target_dates.includes(sch.start_date);
    } else if (sch.kind === 'MULTI_DAY_UNVERIFIED' && sch.start_date && sch.end_date) {
      // Event spans multiple days: check if any target_date falls within [start_date, end_date]
      dateMatches = temporal.target_dates.some(
        (targetDate) => targetDate >= sch.start_date! && targetDate <= sch.end_date!
      );
    }

    if (!dateMatches) {
      return { passed: false, matchedHard };
    }
    matchedHard.push(`TARGET_DATE:${temporal.target_dates.join(',')}`);

    // If target date is today and allow_past is false, exclude ended events
    if (!temporal.allow_past && temporal.target_dates.includes(nowTokyoDate)) {
      if (sch.kind === 'SINGLE_DAY_TIMED' && sch.end_at) {
        if (new Date(sch.end_at).getTime() <= now.getTime()) {
          return { passed: false, matchedHard };
        }
      }
    }
  } else {
    // No explicit target dates: Default Temporal Policy
    if (!temporal?.allow_past) {
      const sch = pub.schedule;
      if (sch.kind === 'SINGLE_DAY_TIMED' && sch.end_at) {
        // Exclude events that have already ended
        if (new Date(sch.end_at).getTime() <= now.getTime()) {
          return { passed: false, matchedHard };
        }
      } else if (sch.kind === 'MULTI_DAY_UNVERIFIED' && sch.end_date) {
        if (sch.end_date < nowTokyoDate) {
          return { passed: false, matchedHard };
        }
      }
    }
  }

  // 5b. Explicit Time Constraints (relation or window)
  if (
    temporal &&
    temporal.time_relation !== 'NONE' &&
    temporal.time_window &&
    (temporal.time_window.start_time || temporal.time_window.end_time)
  ) {
    const sch = pub.schedule;

    // Multi-day unverified events cannot be safely verified for exact time constraints.
    // Do not guess exact times for MULTI_DAY_UNVERIFIED!
    if (sch.kind === 'MULTI_DAY_UNVERIFIED' || !sch.start_time || !sch.end_time) {
      return { passed: false, matchedHard };
    }

    const eventStartTime = sch.start_time; // HH:mm
    const eventEndTime = sch.end_time;     // HH:mm
    const wStart = temporal.time_window.start_time;
    const wEnd = temporal.time_window.end_time;

    if (temporal.time_relation === 'START_AT_OR_AFTER' && wStart) {
      // Event must start at or after specified time
      if (eventStartTime < wStart) {
        return { passed: false, matchedHard };
      }
      matchedHard.push(`START_AT_OR_AFTER:${wStart}`);
    } else if (temporal.time_relation === 'END_AT_OR_BEFORE' && wEnd) {
      // Event must end at or before specified time
      if (eventEndTime > wEnd) {
        return { passed: false, matchedHard };
      }
      matchedHard.push(`END_AT_OR_BEFORE:${wEnd}`);
    } else if (temporal.time_relation === 'OVERLAPS_WINDOW') {
      // Availability window overlap:
      if (wStart && wEnd) {
        const overlaps = eventStartTime < wEnd && eventEndTime > wStart;
        if (!overlaps) {
          return { passed: false, matchedHard };
        }
        matchedHard.push(`OVERLAPS_WINDOW:${wStart}-${wEnd}`);
      } else if (wStart) {
        // "17時以降に行ける": event must end after 17:00
        if (eventEndTime <= wStart) {
          return { passed: false, matchedHard };
        }
        matchedHard.push(`OVERLAPS_AFTER:${wStart}`);
      } else if (wEnd) {
        // event must start before wEnd
        if (eventStartTime >= wEnd) {
          return { passed: false, matchedHard };
        }
        matchedHard.push(`OVERLAPS_BEFORE:${wEnd}`);
      }
    }
  }

  return { passed: true, matchedHard };
}

/**
 * Compute soft preference and temporal freshness score [0, 1].
 */
export function computePreferenceScore(
  pub: PublishedEvent,
  parsed: ParsedUserQuery,
  now: Date
): { score: number; matchedPreferences: string[] } {
  const matchedPreferences: string[] = [];
  let score = 0;

  // 1. Category Preference
  const prefCategories = parsed.categories.filter((c) => c.strength === 'PREFERENCE');
  for (const pref of prefCategories) {
    if (pub.official_categories.includes(pref.value)) {
      score += 0.35;
      matchedPreferences.push(`PREF_CATEGORY:${pref.value}`);
      break;
    }
  }

  // 2. Event Type Preference
  const prefTypes = parsed.event_types.filter((t) => t.strength === 'PREFERENCE');
  for (const pref of prefTypes) {
    if (pub.event_types.includes(pref.value)) {
      score += 0.35;
      matchedPreferences.push(`PREF_TYPE:${pref.value}`);
      break;
    }
  }

  // 3. Temporal freshness default signal (when no explicit temporal constraint)
  if (!parsed.temporal?.has_explicit_constraint) {
    const sch = pub.schedule;
    if (sch.kind === 'SINGLE_DAY_TIMED' && sch.start_at && sch.end_at) {
      const startTime = new Date(sch.start_at).getTime();
      const endTime = new Date(sch.end_at).getTime();
      const nowTime = now.getTime();

      if (startTime > nowTime) {
        // Unstarted event: gentle boost
        score += 0.30;
        matchedPreferences.push('TIMING:UNSTARTED');
      } else if (startTime <= nowTime && nowTime < endTime) {
        // Started but currently ongoing
        score += 0.15;
        matchedPreferences.push('TIMING:ONGOING');
      }
    }
  }

  return {
    score: Math.min(1.0, score),
    matchedPreferences,
  };
}

/**
 * Application service for Query Parser + Hybrid Search v1.
 */
export async function searchEventsHybrid(
  db: NomapsDatabase,
  options: HybridSearchOptions
): Promise<HybridSearchResult> {
  const startTime = Date.now();
  const {
    query,
    now = new Date(),
    timeZone = 'Asia/Tokyo',
    limit = 5,
    embeddingProvider,
    queryParser,
    customParsedQuery,
    embeddingSpaceId: customSpaceId,
  } = options;

  const trimmedQuery = query?.trim() ?? '';
  if (!trimmedQuery) {
    throw new Error('searchEventsHybrid: query cannot be empty');
  }

  // 1. Query Parsing
  let parsedQuery: ParsedUserQuery;
  let parserLatencyMs = 0;
  let parserTokens: { promptTokens?: number; completionTokens?: number; totalTokens?: number } | undefined;
  let parserStatus: ParserExecutionStatus = 'PARSER_OK';
  let fallbackReason: string | undefined;
  let resolvedEffectiveQuery = options.effectiveQuery;
  let resolvedScopeEventIds = options.scopeEventIds;
  let resolvedContextAction: ContextAction | undefined;

  if (customParsedQuery) {
    parsedQuery = customParsedQuery;
    parserStatus = customParsedQuery.fallback_used ? 'PARSER_FALLBACK' : 'PARSER_OK';
  } else if (queryParser) {
    const parseStart = Date.now();
    try {
      const parseRes = await queryParser.parse({
        query: trimmedQuery,
        now,
        timeZone,
        context: options.context,
      });
      parserLatencyMs = Date.now() - parseStart;
      parsedQuery = parseRes.parsed;
      parserTokens = parseRes.usage;
      resolvedEffectiveQuery = options.effectiveQuery || parseRes.effectiveQueryText;
      resolvedScopeEventIds = options.scopeEventIds || parseRes.scopeEventIds;
      resolvedContextAction = parseRes.contextAction;
      if (parsedQuery.fallback_used) {
        parserStatus = 'PARSER_FALLBACK';
        fallbackReason = 'Parser service returned fallback result';
      } else if (parsedQuery.intent === 'GENERAL_INFORMATION') {
        parserStatus = 'GENERAL_INFORMATION';
      } else if (parsedQuery.intent === 'UNSUPPORTED') {
        parserStatus = 'UNSUPPORTED';
      } else {
        parserStatus = 'PARSER_OK';
      }
    } catch (err) {
      parserLatencyMs = Date.now() - parseStart;
      parsedQuery = createFallbackParsedQuery(trimmedQuery);
      parserStatus = 'PARSER_FALLBACK';
      fallbackReason = (err as Error).message || 'Parser threw an unexpected exception';
    }
  } else {
    // Default fallback if no query parser provided
    parsedQuery = createFallbackParsedQuery(trimmedQuery);
    parserStatus = 'PARSER_FALLBACK';
    fallbackReason = 'No query parser provided to search service';
  }

  // Check Context Action: AMBIGUOUS_FOLLOW_UP
  if (resolvedContextAction === 'AMBIGUOUS_FOLLOW_UP') {
    return {
      hits: [],
      totalCandidatesBeforeFilter: 0,
      totalCandidatesAfterFilter: 0,
      parsedQuery,
      parserStatus: 'PARSER_OK',
      status: 'AMBIGUOUS_FOLLOW_UP',
      effectiveQuery: resolvedEffectiveQuery,
      scopeEventIds: resolvedScopeEventIds,
      contextAction: resolvedContextAction,
      message:
        '「他には？」だけでは、検索条件をどのように変更するか判断できません。「別のAIイベント」「時間を変えて」「無料だけ」など、変更したい条件を指定してください。',
      debugMetadata: {
        constraintsApplied: false,
        fallbackUsed: false,
      },
      metrics: {
        parserLatencyMs,
        embeddingLatencyMs: 0,
        totalLatencyMs: Date.now() - startTime,
        parserTokens,
      },
    };
  }

  // Check Intent: GENERAL_INFORMATION
  if (parsedQuery.intent === 'GENERAL_INFORMATION') {
    return {
      hits: [],
      totalCandidatesBeforeFilter: 0,
      totalCandidatesAfterFilter: 0,
      parsedQuery,
      parserStatus: 'GENERAL_INFORMATION',
      status: 'GENERAL_INFORMATION_NOT_IMPLEMENTED',
      message: '一般的な質問（GENERAL_INFORMATION）は本マイルストーンでは未実装です。安全に停止します。',
      debugMetadata: {
        constraintsApplied: false,
        fallbackUsed: false,
      },
      metrics: {
        parserLatencyMs,
        embeddingLatencyMs: 0,
        totalLatencyMs: Date.now() - startTime,
        parserTokens,
      },
    };
  }

  // Check Intent: UNSUPPORTED
  if (parsedQuery.intent === 'UNSUPPORTED') {
    return {
      hits: [],
      totalCandidatesBeforeFilter: 0,
      totalCandidatesAfterFilter: 0,
      parsedQuery,
      parserStatus: 'UNSUPPORTED',
      status: 'UNSUPPORTED_QUERY',
      message: 'サポートされていない質問（UNSUPPORTED）です。Event Searchをスキップします。',
      debugMetadata: {
        constraintsApplied: false,
        fallbackUsed: false,
      },
      metrics: {
        parserLatencyMs,
        embeddingLatencyMs: 0,
        totalLatencyMs: Date.now() - startTime,
        parserTokens,
      },
    };
  }

  // 2. Query Embedding
  const embeddingSpaceId =
    customSpaceId ||
    buildEmbeddingSpaceId({
      provider: embeddingProvider.provider,
      model: embeddingProvider.model,
      dimensions: embeddingProvider.dimensions,
      documentVersion: SEARCH_DOCUMENT_VERSION_V1,
    });

  const effectiveText = resolvedEffectiveQuery?.trim() || trimmedQuery;
  const embedStart = Date.now();
  const embedResult = await embeddingProvider.embed(effectiveText);
  const embeddingLatencyMs = Date.now() - embedStart;
  const queryVector = embedResult.embedding;

  // 3. Fetch candidates from pgvector (retrieve 500 to cover all active events)
  const candidateHits = await findNearestEventEmbeddings(db, {
    queryEmbedding: queryVector,
    embeddingSpaceId,
    limit: 500,
  });

  if (candidateHits.length === 0) {
    return {
      hits: [],
      totalCandidatesBeforeFilter: 0,
      totalCandidatesAfterFilter: 0,
      parsedQuery,
      parserStatus,
      status: 'EMPTY_RESULTS',
      effectiveQuery: effectiveText,
      scopeEventIds: resolvedScopeEventIds,
      contextAction: resolvedContextAction,
      debugMetadata: {
        constraintsApplied: parserStatus === 'PARSER_OK',
        fallbackUsed: parserStatus === 'PARSER_FALLBACK',
        fallbackReason,
      },
      metrics: {
        parserLatencyMs,
        embeddingLatencyMs,
        totalLatencyMs: Date.now() - startTime,
        parserTokens,
        queryTokens: embedResult.tokens,
      },
    };
  }

  const candidateIds = candidateHits.map((c) => c.eventId);
  const hitScoreMap = new Map<string, number>();
  for (const c of candidateHits) {
    hitScoreMap.set(c.eventId, c.similarity);
  }

  // Load Event and Override rows
  const eventRows = await db
    .select()
    .from(events)
    .leftJoin(eventOverrides, eq(events.id, eventOverrides.eventId))
    .where(inArray(events.id, candidateIds));

  // Compose published events
  const allCandidates: Array<{
    eventId: string;
    published: PublishedEvent;
    semanticScore: number;
  }> = [];

  for (const row of eventRows) {
    const pub = composePublishedEvent(row.events, row.event_overrides);
    const score = hitScoreMap.get(pub.event_id) ?? 0;
    allCandidates.push({
      eventId: pub.event_id,
      published: pub,
      semanticScore: score,
    });
  }

  const totalCandidatesBeforeFilter = allCandidates.length;

  // 4. Hard Filter BEFORE Ranking
  const survivingCandidates: Array<{
    eventId: string;
    published: PublishedEvent;
    semanticScore: number;
    matchedHardConstraints: string[];
  }> = [];

  for (const c of allCandidates) {
    const { passed, matchedHard } = evaluateHardConstraints(
      c.published,
      parsedQuery,
      now,
      timeZone,
      resolvedScopeEventIds
    );
    if (passed) {
      survivingCandidates.push({
        ...c,
        matchedHardConstraints: matchedHard,
      });
    }
  }

  const totalCandidatesAfterFilter = survivingCandidates.length;

  if (survivingCandidates.length === 0) {
    return {
      hits: [],
      totalCandidatesBeforeFilter,
      totalCandidatesAfterFilter: 0,
      parsedQuery,
      parserStatus,
      status: 'EMPTY_RESULTS',
      effectiveQuery: effectiveText,
      scopeEventIds: resolvedScopeEventIds,
      contextAction: resolvedContextAction,
      debugMetadata: {
        constraintsApplied: parserStatus === 'PARSER_OK',
        fallbackUsed: parserStatus === 'PARSER_FALLBACK',
        fallbackReason,
      },
      metrics: {
        parserLatencyMs,
        embeddingLatencyMs,
        totalLatencyMs: Date.now() - startTime,
        parserTokens,
        queryTokens: embedResult.tokens,
      },
    };
  }

  // 5. Lexical & Preference Scoring and Hybrid Fusion
  const queryTokens = buildLexicalQueryTokens(effectiveText, trimmedQuery, parsedQuery);

  // Assign semantic rank first
  survivingCandidates.sort((a, b) => b.semanticScore - a.semanticScore);
  const semanticRankMap = new Map<string, number>();
  survivingCandidates.forEach((c, idx) => {
    semanticRankMap.set(c.eventId, idx + 1);
  });

  const scoredCandidates = survivingCandidates.map((item) => {
    const lexicalScore = computeLexicalScore(item.published, queryTokens);
    const { score: preferenceScore, matchedPreferences } = computePreferenceScore(
      item.published,
      parsedQuery,
      now
    );

    // Hybrid combination: 70% Semantic + 20% Lexical + 10% Preference
    const hybridScore =
      0.70 * item.semanticScore + 0.20 * lexicalScore + 0.10 * preferenceScore;

    return {
      eventId: item.eventId,
      publishedEvent: item.published,
      semanticScore: item.semanticScore,
      semanticRank: semanticRankMap.get(item.eventId) ?? 1,
      lexicalScore,
      preferenceScore,
      hybridScore,
      matchedHardConstraints: item.matchedHardConstraints,
      matchedPreferences,
      fallbackUsed: parsedQuery.fallback_used,
    };
  });

  // Sort descending by hybridScore
  scoredCandidates.sort((a, b) => b.hybridScore - a.hybridScore);

  // Assign hybridRank (1-based)
  const rankedHits: HybridSearchHit[] = scoredCandidates.map((candidate, idx) => ({
    ...candidate,
    hybridRank: idx + 1,
  }));

  // Determine query mode: Topical Search if topics are present, otherwise Broad Discovery
  const isTopicalSearch = isTopicalSearchQuery(parsedQuery);

  // Apply Search Result Acceptance Gate (tail cutoff for topical, limit slice for broad)
  const gateResult = applySearchAcceptanceGate(rankedHits, {
    isTopical: isTopicalSearch,
    limit,
  });

  return {
    hits: gateResult.acceptedHits,
    totalCandidatesBeforeFilter,
    totalCandidatesAfterFilter,
    isTopicalSearch,
    hasMoreResults: gateResult.hasMoreResults,
    totalAcceptedHits: gateResult.totalAcceptedBeforeLimit,
    parsedQuery,
    parserStatus,
    status: 'SUCCESS',
    effectiveQuery: effectiveText,
    scopeEventIds: resolvedScopeEventIds,
    contextAction: resolvedContextAction,
    debugMetadata: {
      constraintsApplied: parserStatus === 'PARSER_OK',
      fallbackUsed: parserStatus === 'PARSER_FALLBACK',
      fallbackReason,
    },
    metrics: {
      parserLatencyMs,
      embeddingLatencyMs,
      totalLatencyMs: Date.now() - startTime,
      parserTokens,
      queryTokens: embedResult.tokens,
    },
  };
}
