import type { NomapsDatabase } from '@nomaps/db';
import {
  eventEmbeddings,
  events,
  eventOverrides,
  composePublishedEvent,
  eq,
  and,
} from '@nomaps/db';
import {
  buildEventSearchDocument,
  buildEmbeddingSpaceId,
  SEARCH_DOCUMENT_VERSION_V1,
} from '@nomaps/domain';
import { type EmbeddingProvider, computeSearchTextHash } from '@nomaps/ai';

export type EmbeddingExecutionMode = 'preview' | 'persist';

export type EnsureEmbeddingStatus =
  | 'EMBEDDED'
  | 'UNCHANGED_IDEMPOTENT'
  | 'FAILED_DIMENSION_MISMATCH'
  | 'FAILED_INVALID_VECTOR'
  | 'STALE_EMBEDDING_RESULT'
  | 'FAILED_ERROR';

export interface EnsureEventEmbeddingOptions {
  db: NomapsDatabase;
  provider: EmbeddingProvider;
  mode?: EmbeddingExecutionMode;
  logger?: (msg: string) => void;
}

export interface EnsureEventEmbeddingResult {
  eventId: string;
  title: string;
  status: EnsureEmbeddingStatus;
  apiCallMade: boolean;
  persisted: boolean;
  embeddingSpaceId: string;
  searchTextHash: string;
  dimensions?: number;
  tokensUsed?: number;
  reason?: string;
  error?: string;
}

/**
 * Application service ensuring deterministic, idempotent persistence of an event embedding.
 *
 * Rules:
 * 1. Fetch PublishedEvent and source facts (never use raw generated_event_types).
 * 2. Build search document deterministically and compute SHA-256 hash.
 * 3. Idempotency: If valid embedding exists for same eventId, chunk 0, and spaceId with same hash -> skip (0 API calls).
 * 4. Call embedding API strictly OUTSIDE any database transaction.
 * 5. Verify vector dimension and finite float values.
 * 6. Atomically re-verify event hash prior to persist; discard as STALE_EMBEDDING_RESULT if changed.
 * 7. Upsert into event_embeddings with status ACTIVE.
 */
export async function ensureEventEmbedding(
  eventId: string,
  options: EnsureEventEmbeddingOptions
): Promise<EnsureEventEmbeddingResult> {
  const { db, provider, mode = 'preview', logger } = options;

  const embeddingSpaceId = buildEmbeddingSpaceId({
    provider: provider.provider,
    model: provider.model,
    dimensions: provider.dimensions,
    documentVersion: SEARCH_DOCUMENT_VERSION_V1,
  });

  // 1. Fetch Event and Override
  const rows = await db
    .select()
    .from(events)
    .leftJoin(eventOverrides, eq(events.id, eventOverrides.eventId))
    .where(eq(events.id, eventId))
    .limit(1);

  if (rows.length === 0) {
    return {
      eventId,
      title: 'Unknown',
      status: 'FAILED_ERROR',
      apiCallMade: false,
      persisted: false,
      embeddingSpaceId,
      searchTextHash: '',
      error: `Event not found: ${eventId}`,
    };
  }

  const eventRecord = rows[0].events;
  const overrideRecord = rows[0].event_overrides;
  const published = composePublishedEvent(eventRecord, overrideRecord);

  // 2. Build Search Document
  const searchDoc = buildEventSearchDocument({
    publishedEvent: published,
    officialFormatTags: (eventRecord.officialFormatTags as string[]) ?? [],
    officialDescription: eventRecord.officialDescription,
    hasher: computeSearchTextHash,
  });
  const searchTextHash = searchDoc.searchTextHash!;

  // 3. Idempotency Check against current event_embeddings
  const existingRows = await db
    .select()
    .from(eventEmbeddings)
    .where(
      and(
        eq(eventEmbeddings.eventId, eventId),
        eq(eventEmbeddings.chunkIndex, 0),
        eq(eventEmbeddings.embeddingSpaceId, embeddingSpaceId)
      )
    )
    .limit(1);

  if (existingRows.length > 0) {
    const existing = existingRows[0];
    const isSameHash = existing.searchTextHash === searchTextHash;
    const isActive = existing.status === 'ACTIVE';
    const hasValidVector =
      Array.isArray(existing.embedding) &&
      existing.embedding.length === provider.dimensions;

    if (isSameHash && isActive && hasValidVector) {
      logger?.(`[IDEMPOTENT] Event "${published.title}" is up-to-date in space ${embeddingSpaceId}.`);
      return {
        eventId,
        title: published.title,
        status: 'UNCHANGED_IDEMPOTENT',
        apiCallMade: false,
        persisted: false,
        embeddingSpaceId,
        searchTextHash,
        dimensions: existing.dimensions,
      };
    }
  }

  // 4. In Preview Mode, do NOT make paid API calls or write to DB
  if (mode === 'preview') {
    return {
      eventId,
      title: published.title,
      status: 'EMBEDDED',
      apiCallMade: false,
      persisted: false,
      embeddingSpaceId,
      searchTextHash,
      reason: 'Preview mode: would call embedding API and persist.',
    };
  }

  // 5. Call Embedding API (OUTSIDE DB transaction)
  let vector: number[];
  let tokens: number | undefined;

  try {
    const result = await provider.embed(searchDoc.searchText);
    vector = result.embedding;
    tokens = result.tokens;
  } catch (err: any) {
    return {
      eventId,
      title: published.title,
      status: 'FAILED_ERROR',
      apiCallMade: true,
      persisted: false,
      embeddingSpaceId,
      searchTextHash,
      error: `Embedding API failed: ${err?.message || String(err)}`,
    };
  }

  // 6. Vector Validation
  if (!Array.isArray(vector) || vector.length !== provider.dimensions) {
    return {
      eventId,
      title: published.title,
      status: 'FAILED_DIMENSION_MISMATCH',
      apiCallMade: true,
      persisted: false,
      embeddingSpaceId,
      searchTextHash,
      dimensions: vector?.length,
      error: `Dimension mismatch: expected ${provider.dimensions}, got ${vector?.length}`,
    };
  }

  const hasInvalidNum = vector.some((v) => !Number.isFinite(v));
  if (hasInvalidNum) {
    return {
      eventId,
      title: published.title,
      status: 'FAILED_INVALID_VECTOR',
      apiCallMade: true,
      persisted: false,
      embeddingSpaceId,
      searchTextHash,
      error: 'Vector contains NaN or Infinity values',
    };
  }

  // 7. Atomic Freshness Verification before persistence
  const freshRows = await db
    .select()
    .from(events)
    .leftJoin(eventOverrides, eq(events.id, eventOverrides.eventId))
    .where(eq(events.id, eventId))
    .limit(1);

  if (freshRows.length > 0) {
    const freshPublished = composePublishedEvent(freshRows[0].events, freshRows[0].event_overrides);
    const freshDoc = buildEventSearchDocument({
      publishedEvent: freshPublished,
      officialFormatTags: (freshRows[0].events.officialFormatTags as string[]) ?? [],
      officialDescription: freshRows[0].events.officialDescription,
      hasher: computeSearchTextHash,
    });

    if (freshDoc.searchTextHash !== searchTextHash) {
      logger?.(`[STALE] Event "${published.title}" changed during embedding API call. Discarding.`);
      return {
        eventId,
        title: published.title,
        status: 'STALE_EMBEDDING_RESULT',
        apiCallMade: true,
        persisted: false,
        embeddingSpaceId,
        searchTextHash,
        error: 'Event data changed concurrently; discarded embedding.',
      };
    }
  }

  // 8. Upsert into event_embeddings
  const id = `${eventId}:${embeddingSpaceId}:0`;

  await db
    .insert(eventEmbeddings)
    .values({
      id,
      eventId,
      chunkIndex: 0,
      searchText: searchDoc.searchText,
      searchTextHash,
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
        searchText: searchDoc.searchText,
        searchTextHash,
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

  return {
    eventId,
    title: published.title,
    status: 'EMBEDDED',
    apiCallMade: true,
    persisted: true,
    embeddingSpaceId,
    searchTextHash,
    dimensions: vector.length,
    tokensUsed: tokens,
  };
}
