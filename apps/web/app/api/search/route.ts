import { NextRequest, NextResponse } from 'next/server';
import * as path from 'node:path';
import * as fs from 'node:fs';
import { createDbClient } from '@nomaps/db';
import {
  createOpenAiEmbeddingProvider,
  OpenAIQueryParserService,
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

/**
 * Maps a PublishedEvent to the client-safe CardViewModel presentation format.
 * Strictly fact-based; contains zero LLM inferences or secrets.
 */
function toCardViewModel(pub: PublishedEvent, ordinal?: number): CardViewModel {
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
    recommendation_reason: null, // Omitted in Thin UI v1 (no extra LLM calls)
    detail_url: pub.official_url,
    calendar_url: null, // Deferred to post-v1 deterministic link
    calendar_available: false,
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
    const now = new Date();
    const searchResult = await searchEventsHybrid(dbClient.db, {
      query,
      embeddingProvider,
      queryParser,
      now,
      timeZone: 'Asia/Tokyo',
      limit: 30,
    });

    // Map to safe minimal DTO
    const cardEvents = searchResult.hits.map((hit) =>
      toCardViewModel(hit.publishedEvent, hit.hybridRank)
    );

    return NextResponse.json({
      status: searchResult.status,
      parserStatus: searchResult.parserStatus,
      isFallback: Boolean(searchResult.parsedQuery.fallback_used),
      message: searchResult.message ?? null,
      totalHits: cardEvents.length,
      events: cardEvents,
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
