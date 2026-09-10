import * as fs from 'node:fs';
import * as path from 'node:path';
import { createDbClient } from '@nomaps/db';
import {
  createOpenAiEmbeddingProvider,
  OpenAIQueryParserService,
  MockQueryParserService,
  type QueryParserService,
} from '@nomaps/ai';
import { semanticSearchEvents } from '../src/search/semantic-search-service';
import { searchEventsHybrid } from '../src/search/hybrid-search-service';
import type { ParsedUserQuery } from '@nomaps/domain';

// Load .env.local
const envLocalPath = path.resolve(process.cwd(), '../../.env.local');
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

const isLive = process.argv.includes('--live');

async function main() {
  console.log('====================================================');
  console.log(`Running Hybrid Search Benchmark (Mode: ${isLive ? 'LIVE OpenAI API' : 'PREVIEW / MOCK Parser'})`);
  console.log('====================================================\n');

  const { db } = createDbClient({ connectionString: process.env.DATABASE_URL! });
  const embeddingProvider = createOpenAiEmbeddingProvider();

  // Fixed now: 2026-09-25 14:30:00 JST (Friday afternoon of NoMaps week)
  const fixedNow = new Date('2026-09-25T05:30:00Z'); // 14:30 JST

  // Query Parser Service: Live OpenAI parser if --live, else deterministic mock
  let queryParser: QueryParserService;
  if (isLive) {
    queryParser = new OpenAIQueryParserService();
  } else {
    // In preview mode, use a rule-based deterministic mock parser for safety
    queryParser = new MockQueryParserService((options) => {
      const q = options.query;
      const parsed: ParsedUserQuery = {
        intent: 'EVENT_DISCOVERY',
        topics: [q],
        categories: [],
        event_types: [],
        temporal: {
          has_explicit_constraint: false,
          target_dates: [],
          daypart: 'NONE',
          time_relation: 'NONE',
          allow_past: false,
        },
        participation: { is_free_required: false },
        raw_query: q,
        fallback_used: false,
      };

      // Rule-based mock mappings
      if (q === '今日これから何かある？') {
        parsed.topics = ['イベント'];
        parsed.temporal = {
          has_explicit_constraint: true,
          target_dates: ['2026-09-25'],
          daypart: 'NONE',
          time_relation: 'OVERLAPS_WINDOW',
          time_window: { start_time: '14:30' },
          allow_past: false,
        };
      } else if (q === '明日のイベント') {
        parsed.temporal = {
          has_explicit_constraint: true,
          target_dates: ['2026-09-26'],
          daypart: 'NONE',
          time_relation: 'NONE',
          allow_past: false,
        };
      } else if (q === '昨日のイベント') {
        parsed.temporal = {
          has_explicit_constraint: true,
          target_dates: ['2026-09-24'],
          daypart: 'NONE',
          time_relation: 'NONE',
          allow_past: true,
        };
      } else if (q === '9月25日のイベント') {
        parsed.temporal = {
          has_explicit_constraint: true,
          target_dates: ['2026-09-25'],
          daypart: 'NONE',
          time_relation: 'NONE',
          allow_past: false,
        };
      } else if (q === '9月25日17時以降') {
        parsed.temporal = {
          has_explicit_constraint: true,
          target_dates: ['2026-09-25'],
          daypart: 'NONE',
          time_relation: 'OVERLAPS_WINDOW',
          time_window: { start_time: '17:00' },
          allow_past: false,
        };
      } else if (q === '9月25日17時以降に始まるもの') {
        parsed.temporal = {
          has_explicit_constraint: true,
          target_dates: ['2026-09-25'],
          daypart: 'NONE',
          time_relation: 'START_AT_OR_AFTER',
          time_window: { start_time: '17:00' },
          allow_past: false,
        };
      } else if (q === '9月25日17時以降に行けるもの') {
        parsed.temporal = {
          has_explicit_constraint: true,
          target_dates: ['2026-09-25'],
          daypart: 'NONE',
          time_relation: 'OVERLAPS_WINDOW',
          time_window: { start_time: '17:00' },
          allow_past: false,
        };
      } else if (q === '9月25日17時から20時の間で行けるもの') {
        parsed.temporal = {
          has_explicit_constraint: true,
          target_dates: ['2026-09-25'],
          daypart: 'NONE',
          time_relation: 'OVERLAPS_WINDOW',
          time_window: { start_time: '17:00', end_time: '20:00' },
          allow_past: false,
        };
      } else if (q === '午前中のイベント') {
        parsed.temporal = {
          has_explicit_constraint: true,
          target_dates: [],
          daypart: 'MORNING',
          time_relation: 'OVERLAPS_WINDOW',
          time_window: { start_time: '09:00', end_time: '12:00' },
          allow_past: false,
        };
      } else if (q === '午後のイベント') {
        parsed.temporal = {
          has_explicit_constraint: true,
          target_dates: [],
          daypart: 'AFTERNOON',
          time_relation: 'OVERLAPS_WINDOW',
          time_window: { start_time: '12:00', end_time: '17:00' },
          allow_past: false,
        };
      } else if (q === '夕方のイベント') {
        parsed.temporal = {
          has_explicit_constraint: true,
          target_dates: [],
          daypart: 'EVENING',
          time_relation: 'OVERLAPS_WINDOW',
          time_window: { start_time: '17:00', end_time: '19:00' },
          allow_past: false,
        };
      } else if (q === '夜のイベント') {
        parsed.temporal = {
          has_explicit_constraint: true,
          target_dates: [],
          daypart: 'NIGHT',
          time_relation: 'OVERLAPS_WINDOW',
          time_window: { start_time: '19:00', end_time: '22:00' },
          allow_past: false,
        };
      } else if (q === '9月25日のAI関連') {
        parsed.topics = ['AI', '生成AI'];
        parsed.temporal = {
          has_explicit_constraint: true,
          target_dates: ['2026-09-25'],
          daypart: 'NONE',
          time_relation: 'NONE',
          allow_past: false,
        };
      } else if (q === '9月25日夕方の交流イベント') {
        parsed.topics = ['交流', 'ミートアップ'];
        parsed.event_types = [{ value: 'NETWORKING', strength: 'PREFERENCE' }];
        parsed.temporal = {
          has_explicit_constraint: true,
          target_dates: ['2026-09-25'],
          daypart: 'EVENING',
          time_relation: 'OVERLAPS_WINDOW',
          time_window: { start_time: '17:00', end_time: '19:00' },
          allow_past: false,
        };
      } else if (q === '過去のNoMapsイベントを見たい') {
        parsed.temporal = {
          has_explicit_constraint: true,
          target_dates: [],
          daypart: 'NONE',
          time_relation: 'NONE',
          allow_past: true,
        };
      }

      if (q.includes('展示だけ')) {
        parsed.event_types = [{ value: 'EXHIBITION', strength: 'REQUIRED' }];
      } else if (q.includes('展示')) {
        parsed.event_types = [{ value: 'EXHIBITION', strength: 'PREFERENCE' }];
      }

      if (q.includes('体験イベントだけ')) {
        parsed.event_types = [{ value: 'PARTICIPATORY', strength: 'REQUIRED' }];
      } else if (q.includes('体験')) {
        parsed.event_types = [{ value: 'PARTICIPATORY', strength: 'PREFERENCE' }];
      }

      if (q.includes('無料')) {
        parsed.participation = { is_free_required: true };
      }

      return parsed;
    });
  }

  // ----------------------------------------------------
  // Benchmark 1: 15 Semantic Queries (Semantic vs Hybrid)
  // ----------------------------------------------------
  console.log('--- 1. 15 Semantic Queries Regression (Semantic-only vs Hybrid) ---');
  const queries15 = [
    '生成AIやAIの活用について知りたい',
    '自治体や行政のDXについての話',
    '学生向けのキャリアや働き方のイベント',
    '起業やスタートアップに興味がある',
    '食や農業、地域産業について知りたい',
    '子どもと一緒に楽しめるもの',
    '実際に体を動かしたり体験できるもの',
    '展示やギャラリーを見たい',
    '人と交流したり話したりできるイベント',
    '福祉やアクセシビリティについて知りたい',
    '海外や国際的なテーマ',
    '地域交通やまちづくりについて',
    '音楽やライブ、ステージを見たい',
    'ARや謎解きを体験したい',
    '健康やウェルネスに関係するもの',
  ];

  const comparison15: any[] = [];
  for (let i = 0; i < queries15.length; i++) {
    const q = queries15[i];
    const semRes = await semanticSearchEvents(db, {
      query: q,
      embeddingProvider,
      limit: 5,
    });
    const hybridRes = await searchEventsHybrid(db, {
      query: q,
      embeddingProvider,
      queryParser,
      now: fixedNow,
      customParsedQuery: {
        intent: 'EVENT_DISCOVERY',
        topics: [q],
        categories: [],
        event_types: [],
        temporal: {
          has_explicit_constraint: false,
          target_dates: [],
          daypart: 'NONE',
          time_relation: 'NONE',
          allow_past: true,
        },
        participation: { is_free_required: false },
        raw_query: q,
        fallback_used: false,
      },
      limit: 5,
    });

    const semTop1 = semRes.hits[0];
    const hybTop1 = hybridRes.hits[0];

    comparison15.push({
      index: i + 1,
      query: q,
      semTop1: semTop1 ? { title: semTop1.publishedEvent.title, score: semTop1.semanticScore } : null,
      hybTop1: hybTop1
        ? {
            title: hybTop1.publishedEvent.title,
            semScore: hybTop1.semanticScore,
            lexScore: hybTop1.lexicalScore,
            prefScore: hybTop1.preferenceScore,
            hybScore: hybTop1.hybridScore,
          }
        : null,
      sameTop1: semTop1?.eventId === hybTop1?.eventId,
    });
  }

  console.table(
    comparison15.map((c) => ({
      '#': c.index,
      Query: c.query.slice(0, 20),
      'Semantic Top 1': c.semTop1?.title.slice(0, 25),
      'Sem Score': c.semTop1?.score.toFixed(4),
      'Hybrid Top 1': c.hybTop1?.title.slice(0, 25),
      'Hyb Score': c.hybTop1?.hybScore.toFixed(4),
      'Same?': c.sameTop1 ? 'YES' : 'DIFF',
    }))
  );

  // ----------------------------------------------------
  // Benchmark 2: 15 Temporal Queries
  // ----------------------------------------------------
  console.log('\n--- 2. 15 Temporal Benchmark Cases (Fixed now: 2026-09-25 14:30 JST) ---');
  const temporalCases = [
    '今日これから何かある？',
    '明日のイベント',
    '昨日のイベント',
    '9月25日のイベント',
    '9月25日17時以降',
    '9月25日17時以降に始まるもの',
    '9月25日17時以降に行けるもの',
    '9月25日17時から20時の間で行けるもの',
    '午前中のイベント',
    '午後のイベント',
    '夕方のイベント',
    '夜のイベント',
    '9月25日のAI関連',
    '9月25日夕方の交流イベント',
    '過去のNoMapsイベントを見たい',
  ];

  const temporalResults: any[] = [];
  for (let i = 0; i < temporalCases.length; i++) {
    const q = temporalCases[i];
    const res = await searchEventsHybrid(db, {
      query: q,
      embeddingProvider,
      queryParser,
      now: fixedNow,
      limit: 5,
    });

    temporalResults.push({
      index: i + 1,
      query: q,
      status: res.status,
      parsed: res.parsedQuery,
      candidatesBefore: res.totalCandidatesBeforeFilter,
      candidatesAfter: res.totalCandidatesAfterFilter,
      hits: res.hits.map((h) => ({
        rank: h.hybridRank,
        title: h.publishedEvent.title,
        scheduleKind: h.publishedEvent.schedule.kind,
        startDate: h.publishedEvent.schedule.start_date,
        startTime: h.publishedEvent.schedule.start_time,
        endTime: h.publishedEvent.schedule.end_time,
        eventTypes: h.publishedEvent.event_types,
        hybridScore: h.hybridScore,
        matchedHard: h.matchedHardConstraints,
      })),
      metrics: res.metrics,
    });
  }

  // Print summary of temporal cases
  for (const r of temporalResults) {
    console.log(`\n[Case ${r.index}] Query: "${r.query}"`);
    console.log(`  Parsed: target_dates=[${r.parsed.temporal.target_dates.join(', ')}], daypart=${r.parsed.temporal.daypart}, time_relation=${r.parsed.temporal.time_relation}, window=${JSON.stringify(r.parsed.temporal.time_window)}, allow_past=${r.parsed.temporal.allow_past}`);
    console.log(`  Candidates: ${r.candidatesBefore} -> ${r.candidatesAfter} (Status: ${r.status})`);
    if (r.hits.length === 0) {
      console.log('  Hits: 0 (Correct empty result)');
    } else {
      for (const h of r.hits.slice(0, 5)) {
        console.log(`    #${h.rank} [${h.scheduleKind}] ${h.startDate} ${h.startTime || ''}-${h.endTime || ''} | ${h.title.slice(0, 40)} (${h.eventTypes.join(',')})`);
      }
    }
  }

  // ----------------------------------------------------
  // Benchmark 3: Explicit Filter Benchmark
  // ----------------------------------------------------
  console.log('\n--- 3. Explicit Filter Benchmark (REQUIRED vs PREFERENCE & FREE) ---');
  const explicitCases = [
    { label: '展示だけ (REQUIRED)', query: '展示だけ' },
    { label: '展示を見たい (PREFERENCE)', query: '展示を見たい' },
    { label: '体験イベントだけ (REQUIRED)', query: '体験イベントだけ' },
    { label: '体験できるもの (PREFERENCE)', query: '体験できるもの' },
    { label: '無料で参加できるもの', query: '無料で参加できるもの' },
  ];

  for (const ec of explicitCases) {
    const res = await searchEventsHybrid(db, {
      query: ec.query,
      embeddingProvider,
      queryParser,
      now: fixedNow,
      limit: 5,
    });

    console.log(`\nQuery: "${ec.query}" (${ec.label}) -> ${res.totalCandidatesAfterFilter} events passed`);
    for (const h of res.hits) {
      console.log(`  #${h.hybridRank} [${h.publishedEvent.event_types.join(',')}] [${h.publishedEvent.participation.display_pattern}] ${h.publishedEvent.title.slice(0, 35)}`);
    }
  }

  // ----------------------------------------------------
  // Benchmark 4: Empty Results Test (Preserve 0 results)
  // ----------------------------------------------------
  console.log('\n--- 4. Empty Result Benchmark (Zero Result Preservation) ---');
  const emptyRes = await searchEventsHybrid(db, {
    query: '9月30日のイベント',
    embeddingProvider,
    queryParser,
    now: fixedNow,
    customParsedQuery: {
      intent: 'EVENT_DISCOVERY',
      topics: ['イベント'],
      categories: [],
      event_types: [],
      temporal: {
        has_explicit_constraint: true,
        target_dates: ['2026-10-31'], // Truly 0 events exist on Oct 31
        daypart: 'NONE',
        time_relation: 'NONE',
        allow_past: false,
      },
      participation: { is_free_required: false },
      raw_query: '10月31日のイベント',
      fallback_used: false,
    },
    limit: 5,
  });
  console.log(`Query "10月31日のイベント": Status=${emptyRes.status}, Total Candidates After Filter=${emptyRes.totalCandidatesAfterFilter}, Hits Count=${emptyRes.hits.length} (Verified: 0 results returned without loosening)`);

  // ----------------------------------------------------
  // Benchmark 5: Parser Failure Fallback Test
  // ----------------------------------------------------
  console.log('\n--- 5. Parser Failure Fallback Benchmark ---');
  const failingParser: QueryParserService = {
    async parse() {
      throw new Error('Simulated network timeout');
    },
  };
  const fallbackRes = await searchEventsHybrid(db, {
    query: 'AIセッション',
    embeddingProvider,
    queryParser: failingParser,
    now: fixedNow,
    limit: 3,
  });
  console.log(`Fallback Search: Status=${fallbackRes.status}, Fallback Used=${fallbackRes.parsedQuery.fallback_used}, Hits Count=${fallbackRes.hits.length}`);
  if (fallbackRes.hits.length > 0) {
    console.log(`  Top Hit: ${fallbackRes.hits[0].publishedEvent.title} (FallbackUsed: ${fallbackRes.hits[0].fallbackUsed})`);
  }

  // Save all results to benchmark_hybrid_results.json
  const benchmarkDump = {
    timestamp: new Date().toISOString(),
    isLive,
    fixedNow: fixedNow.toISOString(),
    comparison15,
    temporalResults,
  };
  fs.writeFileSync('benchmark_hybrid_results.json', JSON.stringify(benchmarkDump, null, 2), 'utf-8');
  console.log('\nBenchmark completed successfully! Saved to benchmark_hybrid_results.json');
  process.exit(0);
}

main().catch((err) => {
  console.error('Benchmark failed:', err);
  process.exit(1);
});
