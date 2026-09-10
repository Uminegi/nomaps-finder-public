import * as fs from 'node:fs';
import * as path from 'node:path';
import { createDbClient } from '@nomaps/db';
import { createOpenAiEmbeddingProvider } from '@nomaps/ai';
import { batchEventEmbeddings } from '../src/embedding/batch-event-embeddings';

// Load .env.local
const envLocalPath = path.resolve(process.cwd(), '.env.local');
if (fs.existsSync(envLocalPath)) {
  const content = fs.readFileSync(envLocalPath, 'utf-8');
  for (const line of content.split(/\r?\n/)) {
    const match = line.trim().match(/^([A-Z0-9_]+)=(.*)$/);
    if (match) {
      let val = match[2].trim();
      if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
        val = val.slice(1, -1);
      }
      if (!process.env[match[1]]) {
        process.env[match[1]] = val;
      }
    }
  }
}

async function main() {
  const args = process.argv.slice(2);
  const isPersist = args.includes('--persist');
  const isAll = args.includes('--all');
  const eventIdArg = args.find((a) => a.startsWith('--event-id='));
  const targetEventId = eventIdArg ? eventIdArg.split('=')[1] : undefined;

  console.log('=== Event Embedding Batch Runner ===\n');

  // Preflight check
  console.log('Preflight check:');
  console.log('  DATABASE_URL is set:', !!process.env.DATABASE_URL);
  console.log('  OPENAI_API_KEY is set:', !!process.env.OPENAI_API_KEY);
  console.log('  EMBEDDING_PROVIDER: "openai"');
  console.log('  EMBEDDING_MODEL: "text-embedding-3-small"');
  console.log('  EMBEDDING_DIMENSIONS: 1536');
  console.log(`  Persist flag: ${isPersist}`);
  console.log(`  Target: ${isAll ? 'ALL (137 events)' : targetEventId ? `Single event (${targetEventId})` : 'NONE (Dry Run)'}\n`);

  if (!isPersist) {
    console.log('SAFETY WARNING: No --persist flag supplied.');
    console.log('Dry run only. No OpenAI API calls will be made, and no database records will be written.');
    console.log('To execute real embedding batch, specify:');
    console.log('  npx tsx apps/updater/scripts/run-embedding-batch.ts --persist --all\n');
  }

  if (isPersist && !isAll && !targetEventId) {
    console.error('ERROR: --persist requires either --all or --event-id=<id>');
    process.exit(1);
  }

  const client = createDbClient();
  const provider = createOpenAiEmbeddingProvider({
    model: 'text-embedding-3-small',
    dimensions: 1536,
  });

  const summary = await batchEventEmbeddings({
    db: client.db,
    provider,
    mode: isPersist ? 'persist' : 'preview',
    batchSize: 25, // safe chunk size for embedMany
    eventIdFilter: targetEventId ? [targetEventId] : undefined,
    logger: console.log,
  });

  console.log('\n=== Batch Execution Summary ===');
  console.log(`Total Events Processed: ${summary.totalEvents}`);
  console.log(`Already Up-to-Date (Idempotent Skip): ${summary.idempotentCount}`);
  console.log(`Newly Embedded & Persisted: ${summary.embeddedCount}`);
  console.log(`Stale Concurrent Discards: ${summary.staleCount}`);
  console.log(`Failed Items: ${summary.failedCount}`);
  console.log(`Total Input Tokens Reported: ${summary.totalTokensUsed}`);

  if (summary.failedCount > 0) {
    console.error('Errors encountered:');
    for (const r of summary.results) {
      if (r.error) {
        console.error(`  - Event ${r.eventId} ("${r.title}"): ${r.error}`);
      }
    }
  }

  await client.close();

  if (summary.failedCount > 0) {
    process.exit(1);
  }
  process.exit(0);
}

main().catch((err) => {
  console.error('Fatal batch runner error:', err);
  process.exit(1);
});
