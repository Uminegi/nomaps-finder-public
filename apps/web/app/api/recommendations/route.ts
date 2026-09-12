import { NextRequest, NextResponse } from 'next/server';
import * as path from 'node:path';
import * as fs from 'node:fs';
import { createDbClient } from '@nomaps/db';
import {
  createRecommendationReasonService,
  RECOMMENDATION_REASON_LIMIT,
} from '@nomaps/ai';
import type { PublishedEvent } from '@nomaps/domain';
import {
  consumePublicApiRateLimit,
  isServiceDisabled,
  isValidEventIdList,
  isValidQueryValue,
  RATE_LIMIT_MESSAGE,
  SERVICE_DISABLED_MESSAGE,
} from '../_shared/public-api-protection';

export const runtime = 'nodejs';
export const maxDuration = 15;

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

export async function POST(req: NextRequest) {
  let dbClient: ReturnType<typeof createDbClient> | null = null;
  const startTime = Date.now();

  try {
    if (isServiceDisabled()) {
      return NextResponse.json(
        {
          status: 'ERROR',
          message: SERVICE_DISABLED_MESSAGE,
          recommendations: [],
          durationMs: Date.now() - startTime,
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
          recommendations: [],
          durationMs: Date.now() - startTime,
        },
        { status: 400 }
      );
    }

    if (!isValidEventIdList((body as any).eventIds)) {
      return NextResponse.json(
        {
          status: 'ERROR',
          message: 'イベントIDは200文字以内の空でない文字列で指定してください。',
          recommendations: [],
          durationMs: Date.now() - startTime,
        },
        { status: 400 }
      );
    }

    const query = (body as any).query.trim();
    const rawEventIds = (body as any).eventIds as string[];

    const rateLimit = consumePublicApiRateLimit(req.headers);
    if (!rateLimit.allowed) {
      return NextResponse.json(
        {
          status: 'ERROR',
          message: RATE_LIMIT_MESSAGE,
          recommendations: [],
          durationMs: Date.now() - startTime,
        },
        {
          status: 429,
          headers: { 'Retry-After': String(rateLimit.retryAfterSeconds) },
        }
      );
    }

    // Limit to top RECOMMENDATION_REASON_LIMIT valid string event IDs
    const targetEventIds: string[] = rawEventIds
      .filter((id: any): id is string => typeof id === 'string' && id.trim().length > 0)
      .slice(0, RECOMMENDATION_REASON_LIMIT);

    if (!query || targetEventIds.length === 0) {
      return NextResponse.json({
        recommendations: [],
        durationMs: Date.now() - startTime,
      });
    }

    const databaseUrl = process.env.DATABASE_URL;
    if (!databaseUrl) {
      console.warn('[Recommendations API] Missing DATABASE_URL, skipping reason generation');
      return NextResponse.json({
        recommendations: [],
        durationMs: Date.now() - startTime,
      });
    }

    dbClient = createDbClient({ databaseUrl, maxConnections: 2 });

    // CRITICAL: Load canonical PublishedEvents strictly from server DB.
    // Never trust client-supplied event facts.
    const publishedEventPromises = targetEventIds.map((id) =>
      dbClient!.getPublishedEventById(id).catch(() => null)
    );
    const resolvedEvents = await Promise.all(publishedEventPromises);
    const validEvents = resolvedEvents.filter((e): e is PublishedEvent => e !== null);

    if (validEvents.length === 0) {
      return NextResponse.json({
        recommendations: [],
        durationMs: Date.now() - startTime,
      });
    }

    const reasonService = createRecommendationReasonService();
    const reasonResult = await reasonService.generateReasons({
      query,
      events: validEvents,
    });

    const recommendations = Array.from(reasonResult.reasons.entries()).map(([eventId, reason]) => ({
      eventId,
      reason,
    }));

    const durationMs = Date.now() - startTime;
    console.log(
      `[Recommendations API Timing] Query="${query}" | EventIds=[${targetEventIds.join(
        ','
      )}] | Generated=${recommendations.length} | Duration=${durationMs}ms`
    );

    if (reasonResult.usage) {
      console.log(
        `[Recommendations API Usage] Model=${reasonResult.model} | TotalTokens=${reasonResult.usage.totalTokens}`
      );
    }

    return NextResponse.json({
      recommendations,
      durationMs,
    });
  } catch (err: any) {
    console.warn('[Recommendations API Error] Handled safely:', err?.message || err);
    // Never return 500 for optional recommendation reason failures; return empty list
    return NextResponse.json({
      recommendations: [],
      durationMs: Date.now() - startTime,
    });
  } finally {
    if (dbClient) {
      await dbClient.close().catch((closeErr) => {
        console.error('[Recommendations API] Failed to close database client connection:', closeErr);
      });
    }
  }
}
