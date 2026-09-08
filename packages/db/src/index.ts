// packages/db/src/index.ts
// Database interface and Drizzle client placeholders conforming to docs/architecture.md
import type { PublishedEvent } from '@nomaps/domain';

export interface DatabaseConfig {
  databaseUrl: string;
  isMigration?: boolean;
}

export interface DatabaseClient {
  getPublishedEvents(): Promise<PublishedEvent[]>;
  getPublishedEventById(id: string): Promise<PublishedEvent | null>;
}

export const createDbClient = (config: DatabaseConfig): DatabaseClient => {
  if (!config.databaseUrl) {
    throw new Error('DATABASE_URL is required to initialize DatabaseClient');
  }

  // Placeholder client conforming to architectural boundaries.
  // Concrete Drizzle schemas and queries will be connected in subsequent phases.
  return {
    async getPublishedEvents() {
      return [];
    },
    async getPublishedEventById(_id: string) {
      return null;
    },
  };
};

