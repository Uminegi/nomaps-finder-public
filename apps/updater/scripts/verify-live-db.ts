import * as fs from 'node:fs';
import * as path from 'node:path';
import { createDbClient, events } from '@nomaps/db';
import {
  computeGenerationInputHash,
  type EventGenerationInput,
  type EventMetadataGenerator,
} from '@nomaps/ai';
import {
  DrizzleEventSourceRepository,
  generateEventMetadata,
} from '../src/index';

const envLocalPath = path.resolve(process.cwd(), '.env.local');
if (fs.existsSync(envLocalPath)) {
  const content = fs.readFileSync(envLocalPath, 'utf-8');
  for (const line of content.split(/\r?\n/)) {
    const trimmed = line.trim();
    const match = trimmed.match(/^([A-Z0-9_]+)=(.*)$/);
    if (match) {
      const key = match[1];
      let val = match[2].trim();
      if (
        (val.startsWith('"') && val.endsWith('"')) ||
        (val.startsWith("'") && val.endsWith("'"))
      ) {
        val = val.slice(1, -1);
      }
      if (!process.env[key]) {
        process.env[key] = val;
      }
    }
  }
}

async function main() {
  const dbClient = createDbClient();
  const repo = new DrizzleEventSourceRepository(dbClient.db);

  try {
    console.log('=== Checking 137 Events in Supabase Live DB ===');
    const allEvents = await dbClient.sql`
      SELECT id, title, official_description, official_categories, official_format_tags,
             generation_state, generated_summary, generated_keywords, generated_event_types,
             generation_input_hash, prompt_version, llm_provider, llm_model, generated_at, validation_result
      FROM events
      ORDER BY id ASC;
    `;

    console.log(`Total events: ${allEvents.length}`);
    const completed = allEvents.filter((e) => e.generation_state === 'COMPLETED');
    const missing = allEvents.filter((e) => e.official_description === null);
    const unprocessed = allEvents.filter((e) => e.generation_state === 'UNPROCESSED');

    console.log(`- COMPLETED: ${completed.length}`);
    console.log(`- UNPROCESSED: ${unprocessed.length} (missing_desc: ${missing.length})`);

    // Verify hash match on all 134 completed events
    let hashMatches = 0;
    let hashMismatches = 0;
    for (const ev of completed) {
      const recomputed = computeGenerationInputHash({
        title: ev.title,
        official_description: ev.official_description,
        official_categories: ev.official_categories ?? [],
        official_format_tags: ev.official_format_tags ?? [],
      });
      if (recomputed === ev.generation_input_hash) {
        hashMatches++;
      } else {
        hashMismatches++;
        console.error(`Hash mismatch on ${ev.id}: ${ev.title}`);
      }
    }
    console.log(`- Hash matches on COMPLETED: ${hashMatches} / ${completed.length}`);
    console.log(`- Hash mismatches: ${hashMismatches}`);

    // Prompt version breakdown
    const promptVersions: Record<string, number> = {};
    for (const ev of completed) {
      promptVersions[ev.prompt_version] = (promptVersions[ev.prompt_version] || 0) + 1;
    }
    console.log('- Prompt versions breakdown:', promptVersions);

    // Live DB Idempotency check with ThrowingMockGenerator
    console.log('\n=== Live DB Idempotency Check (Throwing Mock Generator) ===');
    let mockCalls = 0;
    const throwingMock: EventMetadataGenerator = {
      async generate(input: EventGenerationInput): Promise<any> {
        mockCalls++;
        throw new Error(`IDEMPOTENCY VIOLATION: Generator called for "${input.title}"`);
      },
    };

    let idempSkips = 0;
    let missingSkips = 0;
    let otherCount = 0;

    for (const ev of allEvents) {
      const rec = await repo.findById(ev.id);
      if (!rec) continue;

      try {
        const res = await generateEventMetadata(rec, {
          repo,
          generator: throwingMock,
          mode: 'persist',
        });
        if (res.status === 'UNCHANGED_IDEMPOTENT') {
          idempSkips++;
        } else if (res.status === 'SKIPPED_MISSING_DESCRIPTION') {
          missingSkips++;
        }
      } catch (err: any) {
        otherCount++;
      }
    }

    console.log(`- Total events passed to generateEventMetadata: ${allEvents.length}`);
    console.log(`- Generator calls made: ${mockCalls} (Expected: 0 for all 135 completed + 2 missing)`);
    console.log(`- Idempotent skips (COMPLETED): ${idempSkips} (Expected: 135)`);
    console.log(`- Missing-description skips: ${missingSkips} (Expected: 2)`);
  } finally {
    await dbClient.sql.end();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
