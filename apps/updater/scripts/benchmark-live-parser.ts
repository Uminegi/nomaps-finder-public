import * as fs from 'node:fs';
import * as path from 'node:path';
import { createDbClient } from '@nomaps/db';
import {
  createOpenAiEmbeddingProvider,
  OpenAIQueryParserService,
} from '@nomaps/ai';
import { searchEventsHybrid } from '../src/search/hybrid-search-service';

// Load .env.local
const envCandidates = [
  path.resolve(process.cwd(), '.env.local'),
  path.resolve(process.cwd(), '../.env.local'),
  path.resolve(process.cwd(), '../../.env.local'),
];
for (const cand of envCandidates) {
  if (fs.existsSync(cand)) {
    for (const line of fs.readFileSync(cand, 'utf-8').split(/\r?\n/)) {
      const match = line.trim().match(/^([A-Z0-9_]+)=(.*)$/);
      if (match && !process.env[match[1]]) {
        let val = match[2].trim();
        if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
          val = val.slice(1, -1);
        }
        process.env[match[1]] = val;
      }
    }
  }
}

async function main() {
  console.log('=== Live Query Parser & Hybrid Search Latency Benchmark ===\n');

  const { db } = createDbClient({ connectionString: process.env.DATABASE_URL! });
  const embeddingProvider = createOpenAiEmbeddingProvider();
  const queryParser = new OpenAIQueryParserService();

  const fixedNow = new Date('2026-09-25T05:30:00Z'); // 14:30 JST

  const testQueries = [
    '9月25日夕方17時以降の自治体AI展示だけ見たい。無料のもの',
    '子どもと一緒に楽しめる体験イベント',
    'NoMapsのパスポートって何？', // GENERAL_INFORMATION
  ];

  const results: any[] = [];
  for (const q of testQueries) {
    console.log(`Testing Live Query: "${q}"`);
    const start = Date.now();
    const res = await searchEventsHybrid(db, {
      query: q,
      embeddingProvider,
      queryParser,
      now: fixedNow,
      limit: 3,
    });
    const totalMs = Date.now() - start;

    console.log(`  Status: ${res.status}`);
    console.log(`  Intent: ${res.parsedQuery.intent}`);
    console.log(`  Topics: [${res.parsedQuery.topics.join(', ')}]`);
    console.log(`  Categories: ${JSON.stringify(res.parsedQuery.categories)}`);
    console.log(`  Event Types: ${JSON.stringify(res.parsedQuery.event_types)}`);
    console.log(`  Temporal: dates=[${res.parsedQuery.temporal.target_dates.join(', ')}], daypart=${res.parsedQuery.temporal.daypart}, relation=${res.parsedQuery.temporal.time_relation}, window=${JSON.stringify(res.parsedQuery.temporal.time_window)}`);
    console.log(`  Free required: ${res.parsedQuery.participation.is_free_required}`);
    console.log(`  Candidates: ${res.totalCandidatesBeforeFilter} -> ${res.totalCandidatesAfterFilter}`);
    console.log(`  Hits returned: ${res.hits.length}`);
    console.log(`  Metrics: Parser=${res.metrics.parserLatencyMs}ms (Tokens: ${JSON.stringify(res.metrics.parserTokens)}), Embed=${res.metrics.embeddingLatencyMs}ms (Tokens: ${res.metrics.queryTokens}), Total=${totalMs}ms\n`);

    results.push({
      query: q,
      status: res.status,
      parsed: res.parsedQuery,
      candidatesAfter: res.totalCandidatesAfterFilter,
      hitsCount: res.hits.length,
      metrics: {
        ...res.metrics,
        totalLatencyMs: totalMs,
      },
    });
  }

  fs.writeFileSync('live_parser_benchmark.json', JSON.stringify(results, null, 2), 'utf-8');
  console.log('Live benchmark completed successfully!');
  process.exit(0);
}

main().catch((err) => {
  console.error('Live benchmark failed:', err);
  process.exit(1);
});
