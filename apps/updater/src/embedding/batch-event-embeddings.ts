import type { NomapsDatabase } from '@nomaps/db';
import {
  eventEmbeddings,
  events,
  eventOverrides,
  composePublishedEvent,
  eq,
  and,
  inArray,
} from '@nomaps/db';
import {
  buildEventSearchDocument,
  buildEmbeddingSpaceId,
  SEARCH_DOCUMENT_VERSION_V1,
} from '@nomaps/domain';
import { type EmbeddingProvider, computeSearchTextHash } from '@nomaps/ai';
import type { EnsureEventEmbeddingResult, EmbeddingExecutionMode } from './ensure-event-embedding';

export interface BatchEventEmbeddingsOptions {
  db: NomapsDatabase;
  provider: EmbeddingProvider;
  mode?: EmbeddingExecutionMode;
  batchSize?: number;
  eventIdFilter?: string[];
  logger?: (msg: string) => void;
}

export interface BatchEventEmbeddingsSummary {
  totalEvents: number;
  idempotentCount: number;
  embeddedCount: number;
  staleCount: number;
  failedCount: number;
  totalTokensUsed: number;
  results: EnsureEventEmbeddingResult[];
}

/**
 * High-performance batch runner for event embeddings with full idempotency & staleness guards.
 */
export async function batchEventEmbeddings(
  options: BatchEventEmbeddingsOptions
): Promise<BatchEventEmbeddingsSummary> {
  const {
    db,
    provider,
    mode = 'preview',
    batchSize = 25,
    eventIdFilter,
    logger = console.log,
  } = options;

  const embeddingSpaceId = buildEmbeddingSpaceId({
    provider: provider.provider,
    model: provider.model,
    dimensions: provider.dimensions,
    documentVersion: SEARCH_DOCUMENT_VERSION_V1,
  });

  // 1. Fetch all matching events and overrides
  let query = db
    .select()
    .from(events)
    .leftJoin(eventOverrides, eq(events.id, eventOverrides.eventId));

  const allRows = eventIdFilter && eventIdFilter.length > 0
    ? await query.where(inArray(events.id, eventIdFilter))
    : await query;

  logger(`[Batch] Loaded ${allRows.length} events from DB.`);

  // 2. Map into search docs and check idempotency against existing embeddings
  const existingEmbeddings = await db
    .select()
    .from(eventEmbeddings)
    .where(
      and(
        eq(eventEmbeddings.chunkIndex, 0),
        eq(eventEmbeddings.embeddingSpaceId, embeddingSpaceId)
      )
    );

  const existingMap = new Map<string, typeof existingEmbeddings[0]>();
  for (const emb of existingEmbeddings) {
    existingMap.set(emb.eventId, emb);
  }

  const results: EnsureEventEmbeddingResult[] = [];
  const needsEmbedding: Array<{
    eventId: string;
    title: string;
    searchText: string;
    searchTextHash: string;
  }> = [];

  for (const row of allRows) {
    const eventRecord = row.events;
    const overrideRecord = row.event_overrides;
    const published = composePublishedEvent(eventRecord, overrideRecord);

    const searchDoc = buildEventSearchDocument({
      publishedEvent: published,
      officialFormatTags: (eventRecord.officialFormatTags as string[]) ?? [],
      officialDescription: eventRecord.officialDescription,
      hasher: computeSearchTextHash,
    });
    const searchTextHash = searchDoc.searchTextHash!;

    const existing = existingMap.get(published.event_id);
    const isSameHash = existing?.searchTextHash === searchTextHash;
    const isActive = existing?.status === 'ACTIVE';
    const hasValidVector =
      Array.isArray(existing?.embedding) &&
      existing.embedding.length === provider.dimensions;

    if (existing && isSameHash && isActive && hasValidVector) {
      results.push({
        eventId: published.event_id,
        title: published.title,
        status: 'UNCHANGED_IDEMPOTENT',
        apiCallMade: false,
        persisted: false,
        embeddingSpaceId,
        searchTextHash,
        dimensions: existing.dimensions,
      });
    } else {
      needsEmbedding.push({
        eventId: published.event_id,
        title: published.title,
        searchText: searchDoc.searchText,
        searchTextHash,
      });
    }
  }

  logger(
    `[Batch] Analysis: ${results.length} already up-to-date (IDEMPOTENT), ${needsEmbedding.length} candidates need embedding.`
  );

  if (mode === 'preview') {
    for (const item of needsEmbedding) {
      results.push({
        eventId: item.eventId,
        title: item.title,
        status: 'EMBEDDED',
        apiCallMade: false,
        persisted: false,
        embeddingSpaceId,
        searchTextHash: item.searchTextHash,
        reason: 'Preview mode: would call embedding API and persist.',
      });
    }
    return {
      totalEvents: allRows.length,
      idempotentCount: results.filter((r) => r.status === 'UNCHANGED_IDEMPOTENT').length,
      embeddedCount: 0,
      staleCount: 0,
      failedCount: 0,
      totalTokensUsed: 0,
      results,
    };
  }

  // 3. Process in safe batches using embedMany outside of DB transactions
  let totalTokens = 0;

  for (let i = 0; i < needsEmbedding.length; i += batchSize) {
    const chunk = needsEmbedding.slice(i, i + batchSize);
    logger(`[Batch] Embedding chunk ${Math.floor(i / batchSize) + 1} (${chunk.length} items)...`);

    const texts = chunk.map((c) => c.searchText);
    let batchResult: { embeddings: number[][]; tokens?: number };

    try {
      batchResult = await provider.embedMany(texts);
      if (batchResult.tokens) {
        totalTokens += batchResult.tokens;
      }
    } catch (err: any) {
      logger(`[Batch ERROR] embedMany failed on chunk: ${err?.message || String(err)}`);
      for (const item of chunk) {
        results.push({
          eventId: item.eventId,
          title: item.title,
          status: 'FAILED_ERROR',
          apiCallMade: true,
          persisted: false,
          embeddingSpaceId,
          searchTextHash: item.searchTextHash,
          error: `Batch API failed: ${err?.message || String(err)}`,
        });
      }
      continue;
    }

    // 4. Validate and atomically verify freshness for each item in chunk
    for (let j = 0; j < chunk.length; j++) {
      const item = chunk[j];
      const vector = batchResult.embeddings[j];

      // Validate dimensions and finiteness
      if (!Array.isArray(vector) || vector.length !== provider.dimensions) {
        results.push({
          eventId: item.eventId,
          title: item.title,
          status: 'FAILED_DIMENSION_MISMATCH',
          apiCallMade: true,
          persisted: false,
          embeddingSpaceId,
          searchTextHash: item.searchTextHash,
          dimensions: vector?.length,
          error: `Dimension mismatch: expected ${provider.dimensions}, got ${vector?.length}`,
        });
        continue;
      }

      if (vector.some((v) => !Number.isFinite(v))) {
        results.push({
          eventId: item.eventId,
          title: item.title,
          status: 'FAILED_INVALID_VECTOR',
          apiCallMade: true,
          persisted: false,
          embeddingSpaceId,
          searchTextHash: item.searchTextHash,
          error: 'Vector contains NaN or Infinity values',
        });
        continue;
      }

      // Freshness check: re-fetch single event before persist
      const freshRows = await db
        .select()
        .from(events)
        .leftJoin(eventOverrides, eq(events.id, eventOverrides.eventId))
        .where(eq(events.id, item.eventId))
        .limit(1);

      if (freshRows.length > 0) {
        const freshPub = composePublishedEvent(freshRows[0].events, freshRows[0].event_overrides);
        const freshDoc = buildEventSearchDocument({
          publishedEvent: freshPub,
          officialFormatTags: (freshRows[0].events.officialFormatTags as string[]) ?? [],
          officialDescription: freshRows[0].events.officialDescription,
          hasher: computeSearchTextHash,
        });

        if (freshDoc.searchTextHash !== item.searchTextHash) {
          logger(`[STALE] Event "${item.title}" changed during embedding batch. Discarding.`);
          results.push({
            eventId: item.eventId,
            title: item.title,
            status: 'STALE_EMBEDDING_RESULT',
            apiCallMade: true,
            persisted: false,
            embeddingSpaceId,
            searchTextHash: item.searchTextHash,
            error: 'Event data changed concurrently; discarded embedding.',
          });
          continue;
        }
      }

      // Upsert into event_embeddings
      const id = `${item.eventId}:${embeddingSpaceId}:0`;
      await db
        .insert(eventEmbeddings)
        .values({
          id,
          eventId: item.eventId,
          chunkIndex: 0,
          searchText: item.searchText,
          searchTextHash: item.searchTextHash,
          searchTextVersion: SEARCH_DOCUMENT_VERSION_V1,
          embeddingSpaceId,
          provider: provider.provider,
          model: provider.model,
          dimensions: provider.dimensions,
          embedding: vector,
          indexedAt: new Date(),
          status: 'ACTIVE',
          errorCode: null,
        })
        .onConflictDoUpdate({
          target: [
            eventEmbeddings.eventId,
            eventEmbeddings.chunkIndex,
            eventEmbeddings.embeddingSpaceId,
          ],
          set: {
            searchText: item.searchText,
            searchTextHash: item.searchTextHash,
            searchTextVersion: SEARCH_DOCUMENT_VERSION_V1,
            provider: provider.provider,
            model: provider.model,
            dimensions: provider.dimensions,
            embedding: vector,
            indexedAt: new Date(),
            status: 'ACTIVE',
            errorCode: null,
          },
        });

      results.push({
        eventId: item.eventId,
        title: item.title,
        status: 'EMBEDDED',
        apiCallMade: true,
        persisted: true,
        embeddingSpaceId,
        searchTextHash: item.searchTextHash,
        dimensions: vector.length,
      });
    }
  }

  const idempotentCount = results.filter((r) => r.status === 'UNCHANGED_IDEMPOTENT').length;
  const embeddedCount = results.filter((r) => r.status === 'EMBEDDED' && r.persisted).length;
  const staleCount = results.filter((r) => r.status === 'STALE_EMBEDDING_RESULT').length;
  const failedCount = results.filter(
    (r) =>
      r.status === 'FAILED_ERROR' ||
      r.status === 'FAILED_DIMENSION_MISMATCH' ||
      r.status === 'FAILED_INVALID_VECTOR'
  ).length;

  return {
    totalEvents: allRows.length,
    idempotentCount,
    embeddedCount,
    staleCount,
    failedCount,
    totalTokensUsed: totalTokens,
    results,
  };
}
