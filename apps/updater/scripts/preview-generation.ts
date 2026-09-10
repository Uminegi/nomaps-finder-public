import * as fs from 'node:fs';
import * as path from 'node:path';
import { createDbClient } from '@nomaps/db';
import {
  OpenAIEventMetadataGenerator,
  type EventMetadataGenerator,
} from '@nomaps/ai';
import {
  DrizzleEventSourceRepository,
  generateEventMetadata,
  type GenerateEventMetadataResult,
} from '../src/index';

if (process.env.NODE_ENV === 'production') {
  console.error('CRITICAL: preview-generation.ts cannot be executed in production environment.');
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
console.log('=== Pre-flight Diagnostic Check ===');
const requiredVars = ['DATABASE_URL', 'LLM_PROVIDER', 'LLM_MODEL', 'OPENAI_API_KEY'];
let hasMissingVar = false;
for (const v of requiredVars) {
  if (process.env[v]) {
    console.log(`${v} is set`);
  } else {
    console.error(`ERROR: ${v} is NOT set`);
    hasMissingVar = true;
  }
}

if (hasMissingVar) {
  console.error('Diagnostic check failed: missing required environment variables.');
  process.exit(1);
}

const llmProvider = process.env.LLM_PROVIDER;
const llmModel = process.env.LLM_MODEL;

if (llmProvider !== 'openai') {
  console.error(`ERROR: LLM_PROVIDER must be 'openai', received: ${llmProvider}`);
  process.exit(1);
}
if (llmModel !== 'gpt-5.6-terra') {
  console.error(`ERROR: LLM_MODEL must be 'gpt-5.6-terra', received: ${llmModel}`);
  process.exit(1);
}
console.log('Confirmed AI Configuration: Provider=openai, Model=gpt-5.6-terra, ReasoningEffort=none\n');

// 8 Diverse Events for Final Quality Preview
const PREVIEW_TARGET_IDS = [
  // 1. CONFERENCE + カンファレンス format tag
  '59b91b1c-d313-4ff9-b698-5e6f38c6990f',
  // 2. 連携事業 + 実験 & 展示 format tags (Deathフェス POP UP)
  '97d25bab-29c7-48d0-b385-7c9cf5745309',
  // 3. SPORTS + 体験型・屋外参加
  '05a3c821-7f5d-4eff-b3b9-bbb669d4cd2f',
  // 4. MEET UP + 公式ミートアップ・交流
  '8c30685b-beb1-4b3f-8eb6-774bb6dac730',
  // 5. STUDENTS + 学生・キャリア教育
  '130c79cf-570b-44c9-b2c5-d4dfdc0c8120',
  // 6. GOVERNMENT + 自治体・公共政策
  '464d22ee-bcb9-41ae-84e1-6cbe4baf70f5',
  // 7. KIDS + イベント & 交流 format tags
  '05afc154-9fca-4bb2-add5-ffd4aad0befd',
  // 8. FOOD + 食・地域産業課題提起
  '3457f704-fda6-4e5d-8946-21b99fac9ad0',
];

async function main() {
  const dbClient = createDbClient();
  const repo = new DrizzleEventSourceRepository(dbClient.db);

  try {
    console.log('=== Step 1: Pre-Preview Database Snapshot ===');
    const preSnapshot = await dbClient.sql`
      SELECT id, title, official_categories, official_format_tags,
             (official_description IS NOT NULL) as has_desc,
             generated_summary, generated_keywords, generated_event_types,
             generation_input_hash, prompt_version, llm_provider, llm_model,
             generation_state, generated_at, validation_result
      FROM events
      WHERE id IN ${dbClient.sql(PREVIEW_TARGET_IDS)}
      ORDER BY id;
    `;
    console.log(`Retrieved ${preSnapshot.length} target events from Supabase DB.`);

    const generator: EventMetadataGenerator = new OpenAIEventMetadataGenerator();

    console.log('\n=== Step 2: Executing Preview Generation (NO-WRITE Mode) ===');
    const results: GenerateEventMetadataResult[] = [];
    const usageTotals = {
      promptTokens: 0,
      completionTokens: 0,
      reasoningTokens: 0,
      totalTokens: 0,
    };
    let apiAttempts = 0;

    for (let i = 0; i < preSnapshot.length; i++) {
      const row = preSnapshot[i];
      const eventRecord = await repo.findById(row.id);
      if (!eventRecord) {
        throw new Error(`Event ${row.id} not found in repository`);
      }

      console.log(`\n[${i + 1}/${preSnapshot.length}] Processing event: "${eventRecord.title}" (${eventRecord.id})`);
      if (eventRecord.officialDescription !== null && apiAttempts > 0) {
        // Concurrency / rate-limit pacing: 2 second interval between live OpenAI calls
        console.log('   Waiting 2s interval...');
        await new Promise((r) => setTimeout(r, 2000));
      }

      if (eventRecord.officialDescription !== null) {
        apiAttempts++;
      }

      const res = await generateEventMetadata(eventRecord, {
        repo,
        generator,
        mode: 'preview', // STRICTLY PREVIEW / NO-WRITE
        logger: (msg) => console.log(`   ${msg}`),
      });

      results.push(res);

      if (res.usage) {
        usageTotals.promptTokens += res.usage.promptTokens ?? 0;
        usageTotals.completionTokens += res.usage.completionTokens ?? 0;
        usageTotals.reasoningTokens += res.usage.reasoningTokens ?? 0;
        usageTotals.totalTokens += res.usage.totalTokens ?? 0;
      }
    }

    console.log('\n=== Step 3: Post-Preview Database Verification (No-Write Invariant) ===');
    const postSnapshot = await dbClient.sql`
      SELECT id, title, official_categories, official_format_tags,
             (official_description IS NOT NULL) as has_desc,
             generated_summary, generated_keywords, generated_event_types,
             generation_input_hash, prompt_version, llm_provider, llm_model,
             generation_state, generated_at, validation_result
      FROM events
      WHERE id IN ${dbClient.sql(PREVIEW_TARGET_IDS)}
      ORDER BY id;
    `;

    // Strict field-by-field before vs after comparison
    let dbModified = false;
    for (const pre of preSnapshot) {
      const post = postSnapshot.find((p) => p.id === pre.id);
      if (!post) {
        dbModified = true;
        console.error(`CRITICAL: Event ${pre.id} disappeared after preview!`);
        continue;
      }

      const fieldsToCheck = [
        'generated_summary',
        'generated_keywords',
        'generated_event_types',
        'generation_input_hash',
        'prompt_version',
        'llm_provider',
        'llm_model',
        'generated_at',
        'generation_state',
        'validation_result',
      ];

      for (const field of fieldsToCheck) {
        const preVal = JSON.stringify(pre[field]);
        const postVal = JSON.stringify(post[field]);
        if (preVal !== postVal) {
          dbModified = true;
          console.error(`CRITICAL: Field "${field}" on event ${pre.id} was modified!`);
          console.error(`  Pre:  ${preVal}`);
          console.error(`  Post: ${postVal}`);
        }
      }
    }

    if (dbModified) {
      throw new Error('PREVIEW FAILED: Database state was modified in preview mode!');
    }
    console.log('SUCCESS: Verified 100% database non-mutation across all target events (Generated Data fields identical before & after).');

    // Print Preview Summary
    console.log('\n=== Step 4: Preview Results Summary ===');
    const generated = results.filter((r) => r.status === 'GENERATED');
    const skipped = results.filter((r) => r.status === 'SKIPPED_MISSING_DESCRIPTION');
    const failed = results.filter((r) => r.status.startsWith('FAILED'));

    console.log(`Total Target Events: ${results.length}`);
    console.log(`- Successfully Generated: ${generated.length}`);
    console.log(`- Skipped (Missing Description): ${skipped.length}`);
    console.log(`- Failed: ${failed.length}`);
    console.log(`- Real API Attempts: ${apiAttempts}`);
    console.log(`- Retry Count: 0 (managed internally by SDK maxRetries: 2, no extra loops)`);
    console.log('\nTotal Token Usage across Preview:');
    console.log(`- Prompt Tokens: ${usageTotals.promptTokens}`);
    console.log(`- Completion Tokens: ${usageTotals.completionTokens}`);
    console.log(`- Reasoning Tokens: ${usageTotals.reasoningTokens}`);
    console.log(`- Total Tokens: ${usageTotals.totalTokens}`);

    // Print Detailed Preview Output for Human Quality Inspection
    console.log('\n==================================================');
    console.log('DETAILED PREVIEW INSPECTION REPORT');
    console.log('==================================================');

    for (let i = 0; i < results.length; i++) {
      const res = results[i];
      const orig = preSnapshot.find((p) => p.id === res.eventId)!;
      const eventRec = await repo.findById(res.eventId);
      console.log(`\n--- [Preview #${i + 1}] ${res.title} ---`);
      console.log(`Event ID: ${res.eventId}`);
      console.log(`Official Categories: ${JSON.stringify(orig.official_categories)}`);
      console.log(`Official Format Tags: ${JSON.stringify(orig.official_format_tags)}`);
      console.log(`Has Description: ${orig.has_desc}`);
      if (eventRec?.officialDescription) {
        console.log(`Official Description (Excerpt): "${eventRec.officialDescription.slice(0, 250)}..."`);
      } else {
        console.log(`Official Description: null`);
      }

      console.log(`Status: ${res.status}`);
      console.log(`AI Call Made: ${res.aiCallMade}`);
      console.log(`Persisted to DB: ${res.persisted}`);

      if (res.metadata) {
        console.log(`Generated Summary:`);
        console.log(`  "${res.metadata.summary}"`);
        console.log(`Generated Keywords: ${JSON.stringify(res.metadata.keywords)}`);
        console.log(`Generated Event Types: ${JSON.stringify(res.metadata.event_types)}`);
      }
      if (res.reason) {
        console.log(`Reason: ${res.reason}`);
      }
      if (res.validation) {
        console.log(`Validation Passed: ${res.validation.isValid}`);
        if (!res.validation.isValid) {
          console.log(`Validation Issues: ${JSON.stringify(res.validation.issues)}`);
        }
      }
      if (res.usage) {
        console.log(`Usage: ${JSON.stringify(res.usage)}`);
      }
    }

  } finally {
    await dbClient.close();
  }
}

main().catch((err) => {
  console.error('\nPreview execution failed:', err);
  process.exit(1);
});
