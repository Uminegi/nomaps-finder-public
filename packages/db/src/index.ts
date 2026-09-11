import postgres from 'postgres';
import { drizzle, type PostgresJsDatabase } from 'drizzle-orm/postgres-js';
import * as schema from './schema';
import { composePublishedEvent } from './projection/published-event';
import type { PublishedEvent } from '@nomaps/domain';
import { eq } from 'drizzle-orm';

export * from './schema';
export * from './projection/published-event';
export * from './search/nearest-embeddings';
export * from './general-documents/approved-documents';
export { and, eq, sql, desc, inArray } from 'drizzle-orm';
export { readMigrationFiles } from 'drizzle-orm/migrator';

export type NomapsDatabase = PostgresJsDatabase<typeof schema>;

export interface DatabaseConfig {
  databaseUrl?: string;
  maxConnections?: number;
  ssl?: boolean | 'require' | 'allow' | 'prefer';
  prepare?: boolean;
}

export interface DatabaseClient {
  readonly db: NomapsDatabase;
  readonly sql: postgres.Sql;
  close(): Promise<void>;
  getPublishedEvents(): Promise<PublishedEvent[]>;
  getPublishedEventById(id: string): Promise<PublishedEvent | null>;
}

/**
 * Creates a server-side PostgreSQL client using postgres.js and Drizzle ORM.
 *
 * Requirements:
 * - Server-side direct connection only (never Supabase Data API / supabase-js for Event Source).
 * - Secrets obtained strictly from DATABASE_URL in process.env or explicit config.
 * - Defaults prepare: false for compatibility with Supabase transaction connection pooling (PgBouncer).
 * - Provides clean connection teardown via close().
 */
export const createDbClient = (config?: DatabaseConfig): DatabaseClient => {
  const url = config?.databaseUrl ?? process.env.DATABASE_URL;
  if (!url) {
    throw new Error(
      'DATABASE_URL is required to initialize DatabaseClient. Please provide it via config or set the DATABASE_URL environment variable.'
    );
  }

  const sql = postgres(url, {
    max: config?.maxConnections ?? 10,
    prepare: config?.prepare ?? false,
    ssl: config?.ssl,
  });

  const db = drizzle(sql, { schema });

  return {
    db,
    sql,
    async close() {
      await sql.end();
    },
    async getPublishedEvents() {
      const rows = await db
        .select()
        .from(schema.events)
        .leftJoin(schema.eventOverrides, eq(schema.events.id, schema.eventOverrides.eventId));
      return rows.map((r) => composePublishedEvent(r.events, r.event_overrides));
    },
    async getPublishedEventById(id: string) {
      const rows = await db
        .select()
        .from(schema.events)
        .leftJoin(schema.eventOverrides, eq(schema.events.id, schema.eventOverrides.eventId))
        .where(eq(schema.events.id, id))
        .limit(1);
      if (rows.length === 0) return null;
      return composePublishedEvent(rows[0].events, rows[0].event_overrides);
    },
  };
};
