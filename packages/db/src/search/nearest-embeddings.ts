import { sql, eq, and, desc, asc } from 'drizzle-orm';
import type { NomapsDatabase } from '../index';
import { eventEmbeddings } from '../schema/event-embeddings';

export interface NearestEmbeddingsOptions {
  queryEmbedding: number[];
  embeddingSpaceId: string;
  limit?: number;
}

export interface NearestEmbeddingHit {
  eventId: string;
  similarity: number;
  distance: number;
  embeddingSpaceId: string;
}

/**
 * Searches for nearest event embeddings using pgvector exact cosine distance.
 * Strictly provider-agnostic: accepts only numeric vector and space ID.
 * Safely passes query vector as parameterized binding cast to vector type.
 */
export async function findNearestEventEmbeddings(
  db: NomapsDatabase,
  options: NearestEmbeddingsOptions
): Promise<NearestEmbeddingHit[]> {
  const { queryEmbedding, embeddingSpaceId, limit = 50 } = options;

  if (!queryEmbedding || queryEmbedding.length === 0) {
    throw new Error('findNearestEventEmbeddings: queryEmbedding cannot be empty');
  }

  // Parameterized binding of vector literal: "[0.01, 0.02, ...]"
  const vectorJson = JSON.stringify(queryEmbedding);

  // Exact cosine distance: <=> operator
  // Cosine similarity = 1 - cosine distance
  const distanceSql = sql<number>`(${eventEmbeddings.embedding} <=> cast(${vectorJson} as vector))`;
  const similaritySql = sql<number>`(1 - (${eventEmbeddings.embedding} <=> cast(${vectorJson} as vector)))`;

  const rows = await db
    .select({
      eventId: eventEmbeddings.eventId,
      distance: distanceSql,
      similarity: similaritySql,
      embeddingSpaceId: eventEmbeddings.embeddingSpaceId,
    })
    .from(eventEmbeddings)
    .where(
      and(
        eq(eventEmbeddings.embeddingSpaceId, embeddingSpaceId),
        eq(eventEmbeddings.status, 'ACTIVE')
      )
    )
    .orderBy(asc(distanceSql))
    .limit(limit);

  return rows.map((r) => ({
    eventId: r.eventId,
    distance: Number(r.distance),
    similarity: Number(r.similarity),
    embeddingSpaceId: r.embeddingSpaceId,
  }));
}
