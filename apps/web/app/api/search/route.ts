import { NextRequest, NextResponse } from 'next/server';
import * as path from 'node:path';
import * as fs from 'node:fs';
import { createDbClient } from '@nomaps/db';
import {
  createOpenAiEmbeddingProvider,
  OpenAIQueryParserService,
  createRecommendationReasonService,
  RECOMMENDATION_REASON_LIMIT,
} from '@nomaps/ai';
import { searchEventsHybrid } from '@nomaps/search';
import type { CardViewModel, PublishedEvent } from '@nomaps/domain';

export const runtime = 'nodejs';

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

export async function POST(req: NextRequest) {
  let dbClient: ReturnType<typeof createDbClient> | null = null;

  try {
    const body = await req.json().catch(() => ({}));
    const query = typeof body?.query === 'string' ? body.query.trim() : '';

    if (!query) {
      return NextResponse.json(
        {
          status: 'ERROR',
          message: '検索キーワードを入力してください。',
          totalHits: 0,
          events: [],
        },
        { status: 400 }
      );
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
        },
        { status: 500 }
      );
    }

    dbClient = createDbClient({ databaseUrl });
    const embeddingProvider = createOpenAiEmbeddingProvider();
    const queryParser = new OpenAIQueryParserService();

    // Execute server-side hybrid search service
    const searchStartTime = Date.now();
    const now = new Date();
    const searchResult = await searchEventsHybrid(dbClient.db, {
      query,
      embeddingProvider,
      queryParser,
      now,
      timeZone: 'Asia/Tokyo',
      limit: 30,
      context: validatedContext,
    });

    const searchDurationMs = Date.now() - searchStartTime;
    console.log(
      `[Search API Timing] Query="${query}" | Action=${searchResult.contextAction || 'NONE'} | Status=${searchResult.status} | Hits=${searchResult.hits.length} | SearchDuration=${searchDurationMs}ms`
    );

    // Map to safe minimal DTO with null reasons initially (for progressive enrichment)
    const cardEvents = searchResult.hits.map((hit) =>
      toCardViewModel(hit.publishedEvent, hit.hybridRank, null)
    );

    // Provide top candidate event IDs for progressive recommendation reason fetch
    const candidateEventIds =
      searchResult.status === 'SUCCESS'
        ? cardEvents.slice(0, 3).map((e) => e.event_id)
        : [];

    const currentTurnId = typeof body?.turnId === 'string' ? body.turnId : `turn_${Date.now()}`;
    const updatedSearchContext: ActiveSearchContext = {
      turnId: currentTurnId,
      rawQuery: query,
      parsedQuery: searchResult.parsedQuery,
      acceptedEventIds: cardEvents.map((e) => e.event_id),
      lastAction: searchResult.contextAction,
      version: 'v1',
    };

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
      searchContext: updatedSearchContext,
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
