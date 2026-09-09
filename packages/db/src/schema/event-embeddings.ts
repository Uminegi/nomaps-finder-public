import {
  pgTable,
  varchar,
  text,
  integer,
  timestamp,
  uniqueIndex,
  index,
} from 'drizzle-orm/pg-core';
import { events } from './events';
import { pgVector } from './common';

export const eventEmbeddings = pgTable(
  'event_embeddings',
  {
    // Primary Key
    id: varchar('id', { length: 128 }).primaryKey(),

    // Foreign Key referencing events.id
    eventId: varchar('event_id', { length: 128 })
      .notNull()
      .references(() => events.id, { onDelete: 'cascade' }),

    chunkIndex: integer('chunk_index').notNull().default(0),

    // Normalized search text actually passed to the embedding model
    searchText: text('search_text').notNull(),
    searchTextHash: varchar('search_text_hash', { length: 128 }).notNull(),
    searchTextVersion: varchar('search_text_version', { length: 32 }).notNull().default('v1'),

    // Space identifier ensuring we never mix distance metrics across differing models/dimensions
    embeddingSpaceId: varchar('embedding_space_id', { length: 128 }).notNull(),
    provider: varchar('provider', { length: 64 }).notNull(),
    model: varchar('model', { length: 128 }).notNull(),
    dimensions: integer('dimensions').notNull(),

    // Unconstrained pgvector column (does not hardcode dimensions without approved model)
    embedding: pgVector('embedding'),

    indexedAt: timestamp('indexed_at', { withTimezone: true }).defaultNow().notNull(),
    status: varchar('status', { length: 32 }).notNull().default('ACTIVE'), // 'ACTIVE', 'STALE', 'FAILED'
    errorCode: varchar('error_code', { length: 64 }),
  },
  (table) => [
    uniqueIndex('event_embeddings_space_chunk_idx').on(
      table.eventId,
      table.chunkIndex,
      table.embeddingSpaceId
    ),
    index('event_embeddings_event_id_idx').on(table.eventId),
    index('event_embeddings_space_id_idx').on(table.embeddingSpaceId),
  ]
);

export type EventEmbedding = typeof eventEmbeddings.$inferSelect;
export type InsertEventEmbedding = typeof eventEmbeddings.$inferInsert;
