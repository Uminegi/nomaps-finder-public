// apps/updater/src/index.ts
// Entry point placeholder for the Updater job worker
import type { DatabaseClient } from '@nomaps/db';
import type { AiService } from '@nomaps/ai';

export interface UpdaterDependencies {
  db: DatabaseClient;
  ai: AiService;
}

export const runUpdaterSync = async (deps: UpdaterDependencies): Promise<void> => {
  // Sync logic will be implemented with HTML parsing and Trigger.dev scheduling in subsequent steps.
  // Real scraping of NoMaps website is not executed in this initialization phase.
  console.log('Updater worker initialized.');
};

if (process.env.NODE_ENV !== 'test') {
  console.log('NoMaps Finder Updater process ready.');
}

export * from './parser/detail-parser';
export * from './parser/list-parser';
export * from './fetcher/url-validator';
export * from './fetcher/detail-fetcher';
export * from './ingestion/hash';
export * from './ingestion/event-source-builder';
export * from './ingestion/change-detector';
export * from './persistence/event-source-repository';
export * from './persistence/persist-event-source';
export * from './persistence/drizzle-event-source-repository';
export * from './fetcher/list-fetcher';
export * from './crawler/program-sync';
export * from './generation/generate-event-metadata';
export * from './embedding/ensure-event-embedding';
export * from './embedding/batch-event-embeddings';
export * from './search/semantic-search-service';
export * from './search/hybrid-search-service';
export * from './general-knowledge/markdown';
export * from './general-knowledge/sync-service';
export * from './general-knowledge/drizzle-repository';
