import type { PublishedEvent } from '@nomaps/domain';

export * from './schema';
export * from './projection/published-event';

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

