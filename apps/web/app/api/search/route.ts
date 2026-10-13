import { NextRequest, NextResponse } from 'next/server';
import * as path from 'node:path';
import * as fs from 'node:fs';
import { createDbClient, findApprovedGeneralDocuments } from '@nomaps/db';
import {
  createOpenAiEmbeddingProvider,
  OpenAIQueryParserService,
  createGeneralAnswerService,
} from '@nomaps/ai';
import { runGeneralQaFlow, searchEventsHybrid } from '@nomaps/search';
import type { CardViewModel, PublishedEvent } from '@nomaps/domain';
import {
  consumePublicApiRateLimit,
  isServiceDisabled,
  isValidOptionalTurnId,
  isValidQueryValue,
  RATE_LIMIT_MESSAGE,
  SERVICE_DISABLED_MESSAGE,
} from '../_shared/public-api-protection';

export const runtime = 'nodejs';
export const maxDuration = 30;

// Monorepo root .env.local loader fallback
if (!process.env.DATABASE_URL) {
  const envCandidates = [
    path.resolve(process.cwd(), '.env.local'),
    path.resolve(process.cwd(), '../../.env.local'),
    path.resolve(process.cwd(), '../.env.local'),
  ];
  for (const cand of envCandidates) {
    if (fs.existsSync(cand)) {
      for (const line of fs.readFileSync(cand, 'utf-8').split(/\r?\n/)) {
        const match = line.trim().match(/^([A-Z0-9_]+)=(.*)$/);
        if (match && !process.env[match[1]]) {
          let val = match[2].trim();
          if (
            (val.startsWith('"') && val.endsWith('"')) ||
            (val.startsWith("'") && val.endsWith("'"))
          ) {
            val = val.slice(1, -1);
          }
          process.env[match[1]] = val;
        }
      }
    }
  }
}

import {
  buildGoogleCalendarUrl,
  ClientSearchContextSchema,
  decideSearchContextTransition,
  EVENT_DETAIL_UNSUPPORTED_MESSAGE,
  isEventDetailReferenceQuery,
  type ActiveSearchContext,
} from '@nomaps/domain';

/**
 * Maps a PublishedEvent to the client-safe CardViewModel presentation format.
 * Strictly fact-based; contains zero LLM inferences or secrets.
 */
function toCardViewModel(
  pub: PublishedEvent,
  ordinal?: number,
  recommendationReason?: string | null
): CardViewModel {
  const calendarUrl = buildGoogleCalendarUrl({
    title: pub.title,
    schedule: pub.schedule,
    venue_name: pub.venue_name,
    venue_address: pub.venue_address,
    official_url: pub.official_url,
  });

  return {
    event_id: pub.event_id,
    ordinal,
    title: pub.title,
    official_categories: pub.official_categories,
    event_types: pub.event_types,
    schedule: pub.schedule,
    venue_name: pub.venue_name,
    venue_address: pub.venue_address,
    summary: pub.summary,
    keywords: pub.keywords,
    participation: pub.participation,
    recommendation_reason: recommendationReason ?? null,
    detail_url: pub.official_url,
    calendar_url: calendarUrl,
    calendar_available: calendarUrl !== null,
    warnings: pub.warnings,
    last_fetched_at: pub.last_fetched_at,
  };
}

/**
 * ISO 8601 instant with an explicit timezone designator (Z or ±HH:MM) is required,
 * so that a local time is never guessed.
 */
const SEARCH_REFERENCE_TIME_PATTERN =
  /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/;

let searchReferenceTimeOverrideLogged = false;

/**
 * Reference time for search and query parsing.
 * Uses SEARCH_REFERENCE_TIME only when it is a valid timezone-qualified ISO 8601 instant;
 * otherwise (unset, empty, no timezone, unparsable) falls back to the real current time.
 * Rate limiting does not use this value.
 */
function resolveSearchReferenceTime(): Date {
  const raw = process.env.SEARCH_REFERENCE_TIME?.trim();
  if (raw && SEARCH_REFERENCE_TIME_PATTERN.test(raw)) {
    const parsed = new Date(raw);
    if (!Number.isNaN(parsed.getTime())) {
      if (!searchReferenceTimeOverrideLogged) {
        searchReferenceTimeOverrideLogged = true;
        console.log(`[Search API] reference time override active: SEARCH_REFERENCE_TIME=${raw}`);
      }
      return parsed;
    }
  }
  return new Date();
}

export async function POST(req: NextRequest) {
  let dbClient: ReturnType<typeof createDbClient> | null = null;

  try {
    if (isServiceDisabled()) {
      return NextResponse.json(
        {
          status: 'ERROR',
          message: SERVICE_DISABLED_MESSAGE,
          totalHits: 0,
          events: [],
          contextEffect: 'PRESERVE',
        },
        { status: 503 }
      );
    }

    const body = await req.json().catch(() => null);
    if (!body || typeof body !== 'object' || !isValidQueryValue((body as any).query)) {
      return NextResponse.json(
        {
          status: 'ERROR',
          message: '検索キーワードは500文字以内の文字列で指定してください。',
          totalHits: 0,
          events: [],
          contextEffect: 'PRESERVE',
        },
        { status: 400 }
      );
    }

    const hasTurnId = Object.prototype.hasOwnProperty.call(body, 'turnId');
    if (!isValidOptionalTurnId((body as any).turnId, hasTurnId)) {
      return NextResponse.json(
        {
          status: 'ERROR',
          message: 'リクエスト識別子は100文字以内の文字列で指定してください。',
          totalHits: 0,
          events: [],
          contextEffect: 'PRESERVE',
        },
        { status: 400 }
      );
    }

    const query = (body as any).query.trim();
    const currentTurnId = hasTurnId ? (body as any).turnId : `turn_${Date.now()}`;

    if (!query) {
      return NextResponse.json(
        {
          status: 'ERROR',
          message: '検索キーワードを入力してください。',
          totalHits: 0,
          events: [],
          turnId: currentTurnId,
          contextEffect: 'PRESERVE',
        },
        { status: 400 }
      );
    }

    const rateLimit = consumePublicApiRateLimit(req.headers);
    if (!rateLimit.allowed) {
      return NextResponse.json(
        {
          status: 'ERROR',
          message: RATE_LIMIT_MESSAGE,
          totalHits: 0,
          events: [],
          turnId: currentTurnId,
          contextEffect: 'PRESERVE',
        },
        {
          status: 429,
          headers: { 'Retry-After': String(rateLimit.retryAfterSeconds) },
        }
      );
    }

    // v1 fail-closed boundary: unresolved card/event references never enter retrieval or an LLM.
    if (isEventDetailReferenceQuery(query)) {
      return NextResponse.json({
        status: 'EVENT_DETAIL_UNSUPPORTED',
        intent: 'EVENT_DETAIL_REFERENCE',
        answer: EVENT_DETAIL_UNSUPPORTED_MESSAGE,
        message: EVENT_DETAIL_UNSUPPORTED_MESSAGE,
        sources: [],
        totalHits: 0,
        events: [],
        isFallback: false,
        turnId: currentTurnId,
        contextEffect: 'PRESERVE',
      });
    }

    // Validate client-provided search context (untrusted input)
    let validatedContext: ActiveSearchContext | undefined = undefined;
    if (body?.context) {
      const parseCtx = ClientSearchContextSchema.safeParse(body.context);
      if (parseCtx.success) {
        validatedContext = {
          ...parseCtx.data,
          acceptedEventIds: Array.from(new Set(parseCtx.data.acceptedEventIds)),
        };
      } else {
        console.warn('[Search API] Invalid context received from client, ignoring:', parseCtx.error.message);
      }
    }

    const databaseUrl = process.env.DATABASE_URL;
    if (!databaseUrl) {
      console.error('[Search API Error] Missing DATABASE_URL environment variable');
      return NextResponse.json(
        {
          status: 'ERROR',
          message: 'サーバー設定エラーが発生しました。',
          totalHits: 0,
          events: [],
          turnId: currentTurnId,
          contextEffect: 'PRESERVE',
        },
        { status: 500 }
      );
    }

    dbClient = createDbClient({ databaseUrl, maxConnections: 2 });
    const embeddingProvider = createOpenAiEmbeddingProvider();
    const queryParser = new OpenAIQueryParserService();

    // Execute server-side hybrid search service
    const searchStartTime = Date.now();
    const now = resolveSearchReferenceTime();
    const searchResult = await searchEventsHybrid(dbClient.db, {
      query,
      embeddingProvider,
      queryParser,
      now,
      timeZone: 'Asia/Tokyo',
      limit: 10,
      context: validatedContext,
    });

    const searchDurationMs = Date.now() - searchStartTime;
    console.log(
      `[Search API Timing] Query="${query}" | Action=${searchResult.contextAction || 'NONE'} | Status=${searchResult.status} | Hits=${searchResult.hits.length} | SearchDuration=${searchDurationMs}ms`
    );

    if (searchResult.status === 'GENERAL_INFORMATION_NOT_IMPLEMENTED') {
      const generalResponse = await runGeneralQaFlow(query, currentTurnId, {
        loadApprovedDocuments: () =>
          findApprovedGeneralDocuments(dbClient!.db, { editionYear: 2026 }),
        generateAnswer: (input) => createGeneralAnswerService().generateAnswer(input),
      });
      return NextResponse.json({
        ...generalResponse,
        message: generalResponse.answer,
        totalHits: 0,
        events: [],
        isFallback: generalResponse.status === 'GENERAL_FALLBACK',
        parserStatus: searchResult.parserStatus,
      });
    }

    // Map to safe minimal DTO with null reasons initially (for progressive enrichment)
    const cardEvents = searchResult.hits.map((hit) =>
      toCardViewModel(hit.publishedEvent, hit.hybridRank, null)
    );

    // Provide top candidate event IDs for progressive recommendation reason fetch
    const candidateEventIds =
      searchResult.status === 'SUCCESS'
        ? cardEvents.slice(0, 3).map((e) => e.event_id)
        : [];

    const updatedSearchContext: ActiveSearchContext = {
      turnId: currentTurnId,
      rawQuery: query,
      parsedQuery: searchResult.parsedQuery,
      acceptedEventIds: cardEvents.map((e) => e.event_id),
      lastAction: searchResult.contextAction,
      version: 'v1',
    };
    const contextTransition = decideSearchContextTransition({
      parserStatus: searchResult.parserStatus,
      searchStatus: searchResult.status,
      contextAction: searchResult.contextAction,
      nextContext: updatedSearchContext,
    });

    return NextResponse.json({
      status: searchResult.status,
      parserStatus: searchResult.parserStatus,
      isFallback: Boolean(searchResult.parsedQuery.fallback_used),
      isTopicalSearch: searchResult.isTopicalSearch,
      hasMoreResults: searchResult.hasMoreResults,
      totalAcceptedHits: searchResult.totalAcceptedHits,
      message: searchResult.message ?? null,
      totalHits: cardEvents.length,
      events: cardEvents,
      candidateEventIds,
      searchContext: contextTransition.context,
      contextEffect: contextTransition.effect,
      turnId: currentTurnId,
      effectiveQuery: searchResult.effectiveQuery,
      contextAction: searchResult.contextAction,
      scopeEventIds: searchResult.scopeEventIds,
      searchDurationMs,
    });
  } catch (err: any) {
    console.error('[Search API Unexpected Error]', err?.message || err);
    // Never expose stack trace, SQL queries, or internal details to client
    return NextResponse.json(
      {
        status: 'ERROR',
        message: '検索処理中にエラーが発生しました。時間をおいて再度お試しください。',
        totalHits: 0,
        events: [],
        contextEffect: 'PRESERVE',
      },
      { status: 500 }
    );
  } finally {
    if (dbClient) {
      await dbClient.close().catch((closeErr) => {
        console.error('[Search API] Failed to close database client connection:', closeErr);
      });
    }
  }
}
