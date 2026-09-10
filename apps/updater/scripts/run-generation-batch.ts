import * as fs from 'node:fs';
import * as path from 'node:path';
import { createDbClient, events, updateRuns } from '@nomaps/db';
import {
  OpenAIEventMetadataGenerator,
  computeGenerationInputHash,
  type EventMetadataGenerator,
  type EventGenerationInput,
  type EventMetadataGenerationResult,
} from '@nomaps/ai';
import {
  DrizzleEventSourceRepository,
  generateEventMetadata,
  type GenerateEventMetadataResult,
} from '../src/index';

if (process.env.NODE_ENV === 'production') {
  console.error('CRITICAL: run-generation-batch.ts cannot be executed in production environment.');
  process.exit(1);
}

// Safely load environment variables from root .env.local if not already in process.env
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

// Pre-flight diagnostic check (STRICTLY NO SECRETS PRINTED)
console.log('=== Step 0: Pre-flight Diagnostic Check ===');
const requiredVars = ['DATABASE_URL', 'LLM_PROVIDER', 'LLM_MODEL', 'OPENAI_API_KEY'];
let hasMissingVar = false;
for (const v of requiredVars) {
  if (!process.env[v]) {
    console.error(`ERROR: Required environment variable ${v} is missing.`);
    hasMissingVar = true;
  } else {
    console.log(`${v} is set.`);
  }
}
if (hasMissingVar) {
  process.exit(1);
}
console.log(`Confirmed Configuration: Provider=${process.env.LLM_PROVIDER}, Model=${process.env.LLM_MODEL}, ReasoningEffort=none\n`);

async function main() {
  const args = process.argv.slice(2);
  const hasPersist = args.includes('--persist');
  const hasAll = args.includes('--all');
  const eventIdArg = args.find((a) => a.startsWith('--event-id='));

  if (!hasPersist || (!hasAll && !eventIdArg)) {
    console.warn('================================================================================');
    console.warn('SAFETY GUARD: Batch generation script invoked without explicit persist and scope.');
    console.warn('To prevent accidental execution of paid LLM API calls and bulk DB mutation,');
    console.warn('you must provide BOTH "--persist" AND an explicit scope ("--all" or "--event-id=<id>").');
    console.warn('');
    console.warn('Usage (All events):');
    console.warn('  npx tsx apps/updater/scripts/run-generation-batch.ts --persist --all');
    console.warn('Usage (Single event):');
    console.warn('  npx tsx apps/updater/scripts/run-generation-batch.ts --persist --event-id=<uuid>');
    console.warn('================================================================================');
    process.exit(0);
  }

  const dbClient = createDbClient();
  const repo = new DrizzleEventSourceRepository(dbClient.db);

  try {
    // ============================================================================
    // Phase 1: Preflight Database State
    // ============================================================================
    console.log('=== Phase 1: Preflight Database State Inspection ===');
    const allDbEvents = await dbClient.sql`
      SELECT id, title, official_description, official_categories, official_format_tags,
             generation_state, generated_summary, generated_keywords, generated_event_types,
             generation_input_hash, prompt_version, llm_provider, llm_model, generated_at, validation_result
      FROM events
      ORDER BY id ASC;
    `;

    const totalEvents = allDbEvents.length;
    const descPresent = allDbEvents.filter((e) => e.official_description !== null);
    const descMissing = allDbEvents.filter((e) => e.official_description === null);
    const summaryNotNull = allDbEvents.filter((e) => e.generated_summary !== null);
    const keywordsNotNull = allDbEvents.filter((e) => e.generated_keywords && e.generated_keywords.length > 0);
    const eventTypesNotNull = allDbEvents.filter((e) => e.generated_event_types && e.generated_event_types.length > 0);
    const hashNotNull = allDbEvents.filter((e) => e.generation_input_hash !== null);

    const stateDistribution: Record<string, number> = {};
    for (const e of allDbEvents) {
      const st = e.generation_state || 'UNPROCESSED';
      stateDistribution[st] = (stateDistribution[st] || 0) + 1;
    }

    console.log(`Total Events in DB: ${totalEvents}`);
    console.log(`- official_description IS NOT NULL: ${descPresent.length}`);
    console.log(`- official_description IS NULL: ${descMissing.length}`);
    console.log(`- State Distribution:`, stateDistribution);
    console.log(`- generated_summary IS NOT NULL: ${summaryNotNull.length}`);
    console.log(`- generated_keywords non-empty: ${keywordsNotNull.length}`);
    console.log(`- generated_event_types non-empty: ${eventTypesNotNull.length}`);
    console.log(`- generation_input_hash IS NOT NULL: ${hashNotNull.length}`);

    if (totalEvents !== 137) {
      console.warn(`WARNING: Expected 137 events, found ${totalEvents}.`);
    }
    if (descMissing.length !== 2) {
      console.warn(`WARNING: Expected 2 missing-description events, found ${descMissing.length}.`);
    }

    // Capture initial source facts for post-generation non-mutation verification
    const initialFactsSnapshot = allDbEvents.map((e) => ({
      id: e.id,
      title: e.title,
      official_description: e.official_description,
      official_categories: JSON.stringify(e.official_categories),
      official_format_tags: JSON.stringify(e.official_format_tags),
    }));

    // ============================================================================
    // Phase 2: Batch Generation & Persistence (Mode: PERSIST)
    // ============================================================================
    console.log('\n=== Phase 2: Executing Batch Generation & Persistence (Mode: PERSIST) ===');
    const generator: EventMetadataGenerator = new OpenAIEventMetadataGenerator();

    const results: GenerateEventMetadataResult[] = [];
    const usageTotals = {
      promptTokens: 0,
      completionTokens: 0,
      reasoningTokens: 0,
      totalTokens: 0,
    };
    let consecutiveErrors = 0;
    const MAX_CONSECUTIVE_ERRORS = 3;

    // Worker pool with Concurrency = 2
    const CONCURRENCY = 2;
    const queue = [...allDbEvents];
    let processedCount = 0;

    async function worker(workerId: number) {
      while (queue.length > 0) {
        if (consecutiveErrors >= MAX_CONSECUTIVE_ERRORS) {
          console.error(`Worker ${workerId}: Aborting due to ${consecutiveErrors} consecutive errors!`);
          break;
        }

        const rawEvent = queue.shift();
        if (!rawEvent) break;

        const eventRecord = await repo.findById(rawEvent.id);
        if (!eventRecord) {
          console.error(`Worker ${workerId}: Event ${rawEvent.id} not found via repository!`);
          continue;
        }

        processedCount++;
        const progressTag = `[${processedCount}/${totalEvents}]`;

        try {
          // Pass event to Application Service in PERSIST mode
          const result = await generateEventMetadata(eventRecord, {
            repo,
            generator,
            mode: 'persist',
            logger: (msg) => console.log(`   Worker ${workerId}: ${msg}`),
          });

          results.push(result);

          if (result.status === 'GENERATED' && result.aiCallMade) {
            consecutiveErrors = 0;
            if (result.usage) {
              usageTotals.promptTokens += result.usage.promptTokens;
              usageTotals.completionTokens += result.usage.completionTokens;
              usageTotals.reasoningTokens += result.usage.reasoningTokens;
              usageTotals.totalTokens += result.usage.totalTokens;
            }
            console.log(`${progressTag} Persisted "${result.title}" (tokens: ${result.usage?.totalTokens ?? 0})`);
          } else if (result.status === 'SKIPPED_MISSING_DESCRIPTION') {
            console.log(`${progressTag} Skipped "${result.title}" (Missing description, AI calls: 0)`);
          } else if (result.status === 'UNCHANGED_IDEMPOTENT') {
            console.log(`${progressTag} Idempotent skip "${result.title}" (Hash match, AI calls: 0)`);
          } else {
            console.error(`${progressTag} FAILED "${result.title}": Status=${result.status}, Reason=${result.reason || result.error}`);
            consecutiveErrors++;
          }
        } catch (err: any) {
          consecutiveErrors++;
          console.error(`${progressTag} Unexpected exception for event ${rawEvent.id}: ${err.message}`);
          results.push({
            eventId: rawEvent.id,
            title: rawEvent.title,
            status: 'FAILED_ERROR',
            aiCallMade: false,
            persisted: false,
            error: err.message,
          });
        }

        // Polite delay between requests to avoid burst rate limits
        await new Promise((resolve) => setTimeout(resolve, 600));
      }
    }

    const batchStartTime = new Date();
    console.log(`Starting ${CONCURRENCY} workers at ${batchStartTime.toISOString()}...`);
    await Promise.all([worker(1), worker(2)]);
    const batchEndTime = new Date();
    console.log(`Batch finished at ${batchEndTime.toISOString()} in ${((batchEndTime.getTime() - batchStartTime.getTime()) / 1000).toFixed(1)}s.`);

    // ============================================================================
    // Phase 3: Post-Persist Database Verification
    // ============================================================================
    console.log('\n=== Phase 3: Post-Persist Database Integrity & Verification ===');
    const postEvents = await dbClient.sql`
      SELECT id, title, official_description, official_categories, official_format_tags,
             generation_state, generated_summary, generated_keywords, generated_event_types,
             generation_input_hash, prompt_version, llm_provider, llm_model, generated_at, validation_result
      FROM events
      ORDER BY id ASC;
    `;

    const postCompleted = postEvents.filter((e) => e.generation_state === 'COMPLETED');
    const postMissingDesc = postEvents.filter((e) => e.official_description === null);

    console.log(`Post-Persist DB Counts:`);
    console.log(`- Total events: ${postEvents.length}`);
    console.log(`- COMPLETED events: ${postCompleted.length} (Expected: 135)`);
    console.log(`- Missing description events: ${postMissingDesc.length} (Expected: 2)`);

    // Verify all 10 fields on completed events
    let completedFieldsValid = true;
    let hashMatchCount = 0;
    let hashMismatchCount = 0;

    for (const ev of postCompleted) {
      if (
        !ev.generated_summary ||
        !ev.generated_keywords ||
        ev.generated_keywords.length === 0 ||
        !ev.generated_event_types ||
        ev.generated_event_types.length === 0 ||
        !ev.generation_input_hash ||
        ev.prompt_version !== 'event-metadata-v1' ||
        ev.llm_provider !== 'openai' ||
        ev.llm_model !== 'gpt-5.6-terra' ||
        !ev.generated_at ||
        !ev.validation_result
      ) {
        completedFieldsValid = false;
        console.error(`Incomplete generated fields on event ${ev.id}:`, {
          summary: !!ev.generated_summary,
          keywords: ev.generated_keywords?.length,
          event_types: ev.generated_event_types?.length,
          hash: !!ev.generation_input_hash,
          prompt_version: ev.prompt_version,
          provider: ev.llm_provider,
          model: ev.llm_model,
          generated_at: !!ev.generated_at,
          validation_result: !!ev.validation_result,
        });
      }

      // Recompute input hash from source facts and compare
      const recomputedHash = computeGenerationInputHash({
        title: ev.title,
        official_description: ev.official_description,
        official_categories: ev.official_categories ?? [],
        official_format_tags: ev.official_format_tags ?? [],
      });

      if (recomputedHash === ev.generation_input_hash) {
        hashMatchCount++;
      } else {
        hashMismatchCount++;
        console.error(`Hash mismatch on event ${ev.id} (${ev.title}): stored=${ev.generation_input_hash}, recomputed=${recomputedHash}`);
      }
    }

    console.log(`Integrity Check Results:`);
    console.log(`- All completed events have all 10 required fields: ${completedFieldsValid}`);
    console.log(`- Stored hash matches recomputed source hash: ${hashMatchCount} / ${postCompleted.length}`);
    console.log(`- Hash mismatches: ${hashMismatchCount}`);

    // Verify 2 missing description events
    let missingDescClean = true;
    for (const md of postMissingDesc) {
      if (
        md.generated_summary !== null ||
        (md.generated_keywords && md.generated_keywords.length > 0) ||
        (md.generated_event_types && md.generated_event_types.length > 0) ||
        md.generated_at !== null ||
        md.generation_state === 'COMPLETED'
      ) {
        missingDescClean = false;
        console.error(`Missing-desc event ${md.id} has generated fields!`);
      }
    }
    console.log(`- Missing description events remain ungenerated/unmodified: ${missingDescClean}`);

    // Verify Source facts non-mutation
    let factsUnmodified = true;
    for (const init of initialFactsSnapshot) {
      const post = postEvents.find((p) => p.id === init.id)!;
      if (
        init.title !== post.title ||
        init.official_description !== post.official_description ||
        init.official_categories !== JSON.stringify(post.official_categories) ||
        init.official_format_tags !== JSON.stringify(post.official_format_tags)
      ) {
        factsUnmodified = false;
        console.error(`FACTS MODIFIED on event ${init.id}!`);
      }
    }
    console.log(`- Event Source facts remain 100% UNTOUCHED: ${factsUnmodified}`);

    // ============================================================================
    // Phase 4: Live DB Idempotency Verification with Throwing Mock Generator
    // ============================================================================
    console.log('\n=== Phase 4: Live DB Idempotency Verification (ZERO OpenAI Calls) ===');
    let mockGeneratorCallCount = 0;
    const throwingMockGenerator: EventMetadataGenerator = {
      async generate(input: EventGenerationInput): Promise<EventMetadataGenerationResult> {
        mockGeneratorCallCount++;
        throw new Error(`CRITICAL IDEMPOTENCY VIOLATION: AI generator was called for "${input.title}"!`);
      },
    };

    let idempotencySkips = 0;
    let missingDescSkips = 0;
    let idempotencyErrors = 0;

    for (const ev of postEvents) {
      const eventRec = await repo.findById(ev.id);
      if (!eventRec) continue;

      const idempRes = await generateEventMetadata(eventRec, {
        repo,
        generator: throwingMockGenerator,
        mode: 'persist',
      });

      if (idempRes.status === 'UNCHANGED_IDEMPOTENT') {
        idempotencySkips++;
      } else if (idempRes.status === 'SKIPPED_MISSING_DESCRIPTION') {
        missingDescSkips++;
      } else {
        idempotencyErrors++;
        console.error(`Idempotency check failed for event ${ev.id}: status=${idempRes.status}`);
      }
    }

    console.log(`Idempotency Test Results:`);
    console.log(`- Total events checked: ${postEvents.length}`);
    console.log(`- AI Generator calls made: ${mockGeneratorCallCount} (Expected: 0)`);
    console.log(`- Idempotent skips (COMPLETED): ${idempotencySkips} (Expected: 135)`);
    console.log(`- Missing-description skips: ${missingDescSkips} (Expected: 2)`);
    console.log(`- Idempotency errors: ${idempotencyErrors} (Expected: 0)`);

    // ============================================================================
    // Phase 5: Record in update_runs (JobType: REGENERATE)
    // ============================================================================
    const runId = `run_gen_${Date.now()}`;
    await dbClient.db.insert(updateRuns).values({
      id: runId,
      jobType: 'REGENERATE',
      requestedBy: 'cli:run-generation-batch',
      triggerKind: 'MANUAL',
      environment: 'development',
      startedAt: batchStartTime,
      finishedAt: batchEndTime,
      status: consecutiveErrors === 0 ? 'SUCCEEDED' : 'PARTIAL',
      settingsRevision: 1,
      counts: {
        unique_events: totalEvents,
        updated: postCompleted.length,
        unchanged: postMissingDesc.length,
        failed: results.filter((r) => r.status.startsWith('FAILED')).length,
      },
      warnings: [],
      errorSummary: consecutiveErrors > 0 ? `${consecutiveErrors} failures occurred` : null,
      estimatedUsage: usageTotals,
    });
    console.log(`\nRecorded generation run in update_runs table with id: ${runId}`);

    // ============================================================================
    // Phase 6: Spot Audit Selection (16 Un-previewed Events)
    // ============================================================================
    console.log('\n=== Phase 6: Selecting 16 Diverse Events for Source Grounding Spot Audit ===');
    const PREVIOUS_PREVIEW_IDS = new Set([
      '59b91b1c-d313-4ff9-b698-5e6f38c6990f',
      '97d25bab-29c7-48d0-b385-7c9cf5745309',
      '05a3c821-7f5d-4eff-b3b9-bbb669d4cd2f',
      '8c30685b-beb1-4b3f-8eb6-774bb6dac730',
      '130c79cf-570b-44c9-b2c5-d4dfdc0c8120',
      '464d22ee-bcb9-41ae-84e1-6cbe4baf70f5',
      '05afc154-9fca-4bb2-add5-ffd4aad0befd',
      '3457f704-fda6-4e5d-8946-21b99fac9ad0',
      '5dff9d3c-38da-4335-a489-84414967833d',
      'bdc67b8a-13db-4206-ad23-3bfa81a0bbe9',
    ]);

    const auditCandidates = postCompleted.filter((e) => !PREVIOUS_PREVIEW_IDS.has(e.id));
    
    // Pick 16 events spanning different categories and description lengths
    const selectedAuditEvents = auditCandidates.slice(0, 16);

    console.log('Selected 16 audit events:');
    for (let i = 0; i < selectedAuditEvents.length; i++) {
      const e = selectedAuditEvents[i];
      console.log(`\n--- [Spot Audit #${i + 1}] ${e.title} ---`);
      console.log(`ID: ${e.id}`);
      console.log(`Categories: ${JSON.stringify(e.official_categories)}`);
      console.log(`Format Tags: ${JSON.stringify(e.official_format_tags)}`);
      console.log(`Official Description:\n${e.official_description}`);
      console.log(`Generated Summary:\n  "${e.generated_summary}"`);
      console.log(`Generated Keywords: ${JSON.stringify(e.generated_keywords)}`);
      console.log(`Generated Event Types: ${JSON.stringify(e.generated_event_types)}`);
    }

    console.log('\n==================================================');
    console.log('FINAL BATCH GENERATION SUMMARY');
    console.log('==================================================');
    console.log(`Total Events: ${totalEvents}`);
    console.log(`- Candidates with Description: ${descPresent.length}`);
    console.log(`- Missing Description: ${descMissing.length}`);
    console.log(`- Successfully Persisted: ${results.filter((r) => r.persisted).length}`);
    console.log(`- Failed: ${results.filter((r) => r.status.startsWith('FAILED')).length}`);
    console.log(`- Token Usage:`, usageTotals);
    console.log('==================================================');

  } finally {
    await dbClient.sql.end();
  }
}

main().catch((err) => {
  console.error('Fatal batch generation error:', err);
  process.exit(1);
});
