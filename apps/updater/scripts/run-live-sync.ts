import * as fs from 'node:fs';
import * as path from 'node:path';
import { createDbClient } from '@nomaps/db';
import {
  runFullProgramSync,
  DrizzleEventSourceRepository,
  type FullSyncResult,
} from '../src/index';

if (process.env.NODE_ENV === 'production') {
  console.error('CRITICAL: run-live-sync.ts cannot be executed in production environment.');
  process.exit(1);
}

// Safely load DATABASE_URL from root .env.local if not already in process.env
if (!process.env.DATABASE_URL) {
  const envLocalPath = path.resolve(process.cwd(), '.env.local');
  if (fs.existsSync(envLocalPath)) {
    const content = fs.readFileSync(envLocalPath, 'utf-8');
    for (const line of content.split(/\r?\n/)) {
      const trimmed = line.trim();
      if (trimmed.startsWith('DATABASE_URL=')) {
        let val = trimmed.slice('DATABASE_URL='.length).trim();
        if (
          (val.startsWith('"') && val.endsWith('"')) ||
          (val.startsWith("'") && val.endsWith("'"))
        ) {
          val = val.slice(1, -1);
        }
        process.env.DATABASE_URL = val;
      }
    }
  }
}

async function main() {
  const args = process.argv.slice(2);
  const isBounded = args.includes('--bounded');
  const maxEventsArg = args.find((a) => a.startsWith('--max='));
  const maxEvents = isBounded
    ? 5
    : maxEventsArg
      ? parseInt(maxEventsArg.split('=')[1], 10)
      : undefined;

  console.log('=== NoMaps Live Sync ===');
  console.log(`Mode: ${maxEvents ? `Bounded (max ${maxEvents} events)` : 'Full Live Sync'}`);
  console.log('Request interval: >= 2000ms');

  const dbClient = createDbClient();
  const repo = new DrizzleEventSourceRepository(dbClient.db);

  try {
    const startTime = Date.now();
    const result: FullSyncResult = await runFullProgramSync(
      {
        repo,
        logger: console.log,
      },
      {
        maxEvents,
        intervalMs: 2000,
        actorId: 'manual-crawler-orchestrator',
        environment: 'development',
      }
    );

    const elapsedMs = Date.now() - startTime;
    console.log('\n=== Sync Complete ===');
    console.log(`Run ID: ${result.runId}`);
    console.log(`Status: ${result.status}`);
    console.log(`Is Bounded: ${result.isBounded}`);
    console.log(`Total Listing Cards: ${result.totalListingCards}`);
    console.log(`Total Unique Events: ${result.uniqueEventCount}`);
    console.log(`Processed Count: ${result.processedCount}`);
    console.log('Item Counts:');
    console.log(`  Listing Cards: ${result.counts.listing_cards}`);
    console.log(`  Unique Events: ${result.counts.unique_events}`);
    console.log(`  Discovered: ${result.counts.discovered}`);
    console.log(`  Created (NEW): ${result.counts.created}`);
    console.log(`  Updated (CHANGED): ${result.counts.updated}`);
    console.log(`  Unchanged (UNCHANGED): ${result.counts.unchanged}`);
    console.log(`  Failed: ${result.counts.failed}`);
    console.log(`  Needs Review (Identity Conflicts): ${result.counts.needs_review}`);
    console.log(`Reappeared Count: ${result.reappearedCount}`);
    console.log(`Disappeared Candidates Count: ${result.disappearedCandidatesCount}`);
    console.log(`Elapsed Time: ${(elapsedMs / 1000).toFixed(1)}s`);

    if (result.warnings.length > 0) {
      console.log(`Warnings (${result.warnings.length}):`);
      for (const w of result.warnings) {
        console.log(`  - ${w}`);
      }
    }

    // Inspect DB table counts
    const eventsCount = (await dbClient.sql`SELECT count(*)::int as count FROM events;`)[0].count;
    const changesCount = (await dbClient.sql`SELECT count(*)::int as count FROM event_changes;`)[0].count;
    const updateRunsCount = (await dbClient.sql`SELECT count(*)::int as count FROM update_runs;`)[0].count;
    const disappearedCount = (
      await dbClient.sql`SELECT count(*)::int as count FROM events WHERE disappearance_state = 'DISAPPEARED_CANDIDATE';`
    )[0].count;

    console.log('\n=== Database Summary ===');
    console.log(`Total Events: ${eventsCount}`);
    console.log(`Total Event Changes: ${changesCount}`);
    console.log(`Total Update Runs: ${updateRunsCount}`);
    console.log(`Disappeared Candidates in DB: ${disappearedCount}`);

    if (result.status === 'FAILED') {
      process.exit(1);
    }
  } finally {
    await dbClient.close();
  }
}

main().catch((err) => {
  console.error('Execution error:', err instanceof Error ? err.message : err);
  process.exit(1);
});
