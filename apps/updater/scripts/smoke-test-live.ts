import * as fs from 'node:fs';
import * as path from 'node:path';
import { createDbClient } from '@nomaps/db';
import {
  fetchDetailPage,
  parseDetailPage,
  buildEventSourceCandidate,
  persistEventSource,
  DrizzleEventSourceRepository,
  type ParsedProgramListItem,
} from '../src/index';

if (process.env.NODE_ENV === 'production') {
  console.error(
    'CRITICAL: smoke-test-live.ts cannot be executed in production environment.'
  );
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

async function runLiveSmokeTest() {
  console.log('=== NoMaps Finder End-to-End Live Smoke Test (1 Event) ===');

  const targetUrl =
    'https://no-maps.jp/program/program-channel-acu-room-a/24a1500/';

  // 1. Fetch live detail page
  console.log(`1. Fetching detail page: ${targetUrl}`);
  const fetched = await fetchDetailPage(targetUrl, { timeoutMs: 15000 });
  console.log(
    `   Fetch result: status=${fetched.http_status}, content_type=${fetched.content_type}, final_url=${fetched.final_url}`
  );

  // 2. Parse live detail page
  console.log('2. Parsing detail page HTML...');
  const detail = parseDetailPage(fetched.html, fetched.final_url);
  console.log(`   Parsed title: "${detail.title}"`);
  console.log(`   Parsed schedule: ${detail.schedule.kind}, start_at=${detail.schedule.start_at}`);
  console.log(`   Parsed venue: ${detail.venue_name}`);

  // 3. Build EventSourceCandidate
  const listItem: ParsedProgramListItem = {
    discovered_detail_url: targetUrl,
    list_title: detail.title,
    raw_tags: ['CONFERENCE', 'カンファレンス'],
    official_categories: ['CONFERENCE'],
    official_format_tags: ['カンファレンス'],
    unclassified_tags: [],
  };

  const candidate = buildEventSourceCandidate({
    listItem,
    fetched,
    detail,
  });
  console.log('3. Built EventSourceCandidate successfully.');

  // 4. Initialize Database Client & Drizzle Repository
  const dbClient = createDbClient();
  const repo = new DrizzleEventSourceRepository(dbClient.db);

  try {
    // 5. First Persistence Execution (Expect: NEW)
    console.log('5. Executing First persistEventSource (Initial Discovery)...');
    const result1 = await persistEventSource(repo, {
      candidate,
      context: {
        actorId: 'live-smoke-test',
        // Notice: NO listingSeenAt provided!
      },
    });

    console.log(`   First result status: ${result1.status}`);
    console.log(`   Event ID: ${result1.eventId}`);
    console.log(`   Source Revision: ${result1.sourceRevision}`);
    console.log(`   EventChange ID: ${result1.eventChangeId}`);

    if (result1.status !== 'NEW') {
      throw new Error(`Expected first run status to be NEW, got ${result1.status}`);
    }
    if (result1.sourceRevision !== 1) {
      throw new Error(`Expected sourceRevision to be 1, got ${result1.sourceRevision}`);
    }

    // Verify DB state after first run
    const eventsCount1 = await dbClient.sql`SELECT count(*)::int as count FROM events;`;
    const changesCount1 = await dbClient.sql`SELECT count(*)::int as count FROM event_changes;`;
    const eventRow1 = (await dbClient.sql`SELECT * FROM events WHERE id = ${result1.eventId};`)[0];

    console.log(`   DB events count: ${eventsCount1[0].count}`);
    console.log(`   DB event_changes count: ${changesCount1[0].count}`);
    console.log(`   DB event.last_seen_at: ${eventRow1.last_seen_at}`); // Must be null!

    if (eventsCount1[0].count !== 1) {
      throw new Error(`Expected 1 event in DB, found ${eventsCount1[0].count}`);
    }
    if (changesCount1[0].count !== 1) {
      throw new Error(`Expected 1 event_change in DB, found ${changesCount1[0].count}`);
    }
    if (eventRow1.last_seen_at !== null) {
      throw new Error(`Expected last_seen_at to be null on isolated fetch, got ${eventRow1.last_seen_at}`);
    }

    // 6. Second Persistence Execution (Expect: UNCHANGED, Idempotent)
    console.log('6. Executing Second persistEventSource (Idempotency Check)...');
    const result2 = await persistEventSource(repo, {
      candidate,
      context: {
        actorId: 'live-smoke-test',
        // Notice: NO listingSeenAt provided!
      },
    });

    console.log(`   Second result status: ${result2.status}`);
    console.log(`   Event ID: ${result2.eventId}`);
    console.log(`   Source Revision: ${result2.sourceRevision}`);
    console.log(`   EventChange ID: ${result2.eventChangeId}`);

    if (result2.status !== 'UNCHANGED') {
      throw new Error(`Expected second run status to be UNCHANGED, got ${result2.status}`);
    }
    if (result2.eventId !== result1.eventId) {
      throw new Error(`Expected same event ID "${result1.eventId}", got "${result2.eventId}"`);
    }
    if (result2.sourceRevision !== 1) {
      throw new Error(`Expected sourceRevision to remain 1, got ${result2.sourceRevision}`);
    }

    // Verify DB state after second run
    const eventsCount2 = await dbClient.sql`SELECT count(*)::int as count FROM events;`;
    const changesCount2 = await dbClient.sql`SELECT count(*)::int as count FROM event_changes;`;
    const eventRow2 = (await dbClient.sql`SELECT * FROM events WHERE id = ${result2.eventId};`)[0];

    console.log(`   DB events count after 2nd run: ${eventsCount2[0].count}`);
    console.log(`   DB event_changes count after 2nd run: ${changesCount2[0].count}`);
    console.log(`   DB event.last_seen_at after 2nd run: ${eventRow2.last_seen_at}`);

    if (eventsCount2[0].count !== 1) {
      throw new Error(`Expected event count to remain 1, found ${eventsCount2[0].count}`);
    }
    if (changesCount2[0].count !== 1) {
      throw new Error(`Expected event_changes count to remain 1, found ${changesCount2[0].count}`);
    }

    // Check all 7 table counts
    const tableCounts = {
      events: eventsCount2[0].count,
      event_changes: changesCount2[0].count,
      event_overrides: (await dbClient.sql`SELECT count(*)::int as count FROM event_overrides;`)[0].count,
      event_embeddings: (await dbClient.sql`SELECT count(*)::int as count FROM event_embeddings;`)[0].count,
      general_documents: (await dbClient.sql`SELECT count(*)::int as count FROM general_documents;`)[0].count,
      updater_settings: (await dbClient.sql`SELECT count(*)::int as count FROM updater_settings;`)[0].count,
      update_runs: (await dbClient.sql`SELECT count(*)::int as count FROM update_runs;`)[0].count,
    };

    console.log('7. Final DB row counts across all 7 tables:');
    console.log(JSON.stringify(tableCounts, null, 2));

    console.log('=== End-to-End Live Smoke Test SUCCEEDED! ===');
  } finally {
    await dbClient.close();
  }
}

runLiveSmokeTest().catch((err) => {
  console.error('Smoke test failed:', err);
  process.exit(1);
});
