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
} from '@nomaps/domain';
import type { EmbeddingProvider } from '@nomaps/ai';

export interface SemanticSearchOptions {
  query: string;
  limit?: number;
  embeddingProvider: EmbeddingProvider;
  embeddingSpaceId?: string;
}

export interface SemanticSearchHit {
  eventId: string;
  publishedEvent: PublishedEvent;
  semanticScore: number;
  semanticRank: number;
  embeddingSpaceId: string;
}

/**
 * Application search service orchestrating:
 * 1. Natural language query -> Query Embedding (via packages/ai)
 * 2. Exact cosine retrieval from vector table (via packages/db)
 * 3. Event Source + Override projection via composePublishedEvent
 * 4. Visibility filtering using single source of truth (published.is_visible) BEFORE final top-k slice.
 * 5. Returns ranked SemanticSearchHit[]
 */
export async function semanticSearchEvents(
  db: NomapsDatabase,
  options: SemanticSearchOptions
): Promise<{
  hits: SemanticSearchHit[];
  queryTokens?: number;
}> {
  const { query, limit = 5, embeddingProvider, embeddingSpaceId: customSpaceId } = options;

  const trimmedQuery = query?.trim();
  if (!trimmedQuery) {
    throw new Error('semanticSearchEvents: query cannot be empty');
  }

  const embeddingSpaceId =
    customSpaceId ||
    buildEmbeddingSpaceId({
      provider: embeddingProvider.provider,
      model: embeddingProvider.model,
      dimensions: embeddingProvider.dimensions,
      documentVersion: SEARCH_DOCUMENT_VERSION_V1,
    });

  // 1. Embed user query using identical model/space
  const embedResult = await embeddingProvider.embed(trimmedQuery);
  const queryVector = embedResult.embedding;

  // 2. Fetch nearest candidates from pgvector (retrieve all active embeddings in space to allow post-projection visibility filter)
  const candidateHits = await findNearestEventEmbeddings(db, {
    queryEmbedding: queryVector,
    embeddingSpaceId,
    limit: 500, // Sufficient to cover all active events
  });

  if (candidateHits.length === 0) {
    return { hits: [], queryTokens: embedResult.tokens };
  }

  const candidateIds = candidateHits.map((c) => c.eventId);
  const hitScoreMap = new Map<string, number>();
  for (const c of candidateHits) {
    hitScoreMap.set(c.eventId, c.similarity);
  }

  // 3. Load Event and Override rows for candidates
  const eventRows = await db
    .select()
    .from(events)
    .leftJoin(eventOverrides, eq(events.id, eventOverrides.eventId))
    .where(inArray(events.id, candidateIds));

  // 4. Compose Published Events and filter by visibility
  const publishedCandidates: Array<{
    eventId: string;
    published: PublishedEvent;
    score: number;
  }> = [];

  for (const row of eventRows) {
    const pub = composePublishedEvent(row.events, row.event_overrides);
    // Visibility filter: Single source of truth from composePublishedEvent
    if (pub.is_visible) {
      const score = hitScoreMap.get(pub.event_id) ?? 0;
      publishedCandidates.push({
        eventId: pub.event_id,
        published: pub,
        score,
      });
    }
  }

  // 5. Sort by cosine similarity descending
  publishedCandidates.sort((a, b) => b.score - a.score);

  // 6. Slice to final top-k
  const topSlice = publishedCandidates.slice(0, limit);
  const hits: SemanticSearchHit[] = topSlice.map((item, idx) => ({
    eventId: item.eventId,
    publishedEvent: item.published,
    semanticScore: item.score,
    semanticRank: idx + 1,
    embeddingSpaceId,
  }));

  return {
    hits,
    queryTokens: embedResult.tokens,
  };
}
