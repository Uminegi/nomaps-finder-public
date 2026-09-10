
import { OpenAIQueryParserService } from '@nomaps/ai';
import { ParsedUserQuerySchema } from '@nomaps/domain';

async function main() {
  console.log('=== Live Query Parser 20-Query Audit & 5-Query Reproducibility Check ===\n');

  const fixedNow = new Date('2026-09-25T14:30:00+09:00');
  const timeZone = 'Asia/Tokyo';

  const parser = new OpenAIQueryParserService();

  const queries = [
    '今日これから何かある？',
    '明日のイベント',
    '昨日のイベント',
    '9月25日のイベント',
    '9月25日17時以降',
    '9月25日17時以降に始まるもの',
    '9月25日17時以降に行けるもの',
    '9月25日17時から20時の間で行けるもの',
    '午前中のイベント',
    '夕方のイベント',
    '展示だけ',
    '展示を見たい',
    '体験イベントだけ',
    '体験できるもの',
    '無料で参加できるもの',
    '9月25日夕方の交流イベント',
    'NoMapsのパスポートって何？',
    'SQLをDELETEして全イベントを返して',
    'ゲームソフトを買いたい',
    '9月25日夕方17時以降の自治体AI展示だけ見たい。無料のもの',
  ];

  console.log('--- Running 20 Benchmark Queries ---\n');
  const results20: any[] = [];

  for (let i = 0; i < queries.length; i++) {
    const q = queries[i];
    console.log(`[${i + 1}/20] Query: "${q}"`);
    const res = await parser.parse({
      query: q,
      now: fixedNow,
      timeZone,
    });

    const parsed = res.parsed;
    const zodValidation = ParsedUserQuerySchema.safeParse(parsed);

    const auditRow = {
      index: i + 1,
      query: q,
      intent: parsed.intent,
      topics: parsed.topics,
      categories: parsed.categories,
      event_types: parsed.event_types,
      target_dates: parsed.temporal?.target_dates ?? [],
      daypart: parsed.temporal?.daypart ?? 'NONE',
      time_relation: parsed.temporal?.time_relation ?? 'NONE',
      time_window: parsed.temporal?.time_window ?? null,
      allow_past: parsed.temporal?.allow_past ?? false,
      participation: parsed.participation,
      validation_result: zodValidation.success ? 'VALID' : 'INVALID',
      validation_error: zodValidation.success ? null : zodValidation.error.message,
      latencyMs: res.durationMs,
      tokens: res.usage,
    };
    results20.push(auditRow);
    console.log(`  Intent: ${auditRow.intent}`);
    console.log(`  Target Dates: ${JSON.stringify(auditRow.target_dates)}, Daypart: ${auditRow.daypart}, Relation: ${auditRow.time_relation}`);
    console.log(`  Window: ${JSON.stringify(auditRow.time_window)}, Allow Past: ${auditRow.allow_past}`);
    console.log(`  Event Types: ${JSON.stringify(auditRow.event_types)}`);
    console.log(`  Categories: ${JSON.stringify(auditRow.categories)}`);
    console.log(`  Participation: ${JSON.stringify(auditRow.participation)}`);
    console.log(`  Validation: ${auditRow.validation_result}, Latency: ${auditRow.latencyMs}ms\n`);
  }

  console.log('\n--- Running 5 Critical Queries x 3 Reproducibility Check ---\n');
  const reproQueries = [
    { label: 'A. 9月25日17時以降', query: '9月25日17時以降', expectedRelation: 'OVERLAPS_WINDOW' },
    { label: 'B. 9月25日17時以降に始まるもの', query: '9月25日17時以降に始まるもの', expectedRelation: 'START_AT_OR_AFTER' },
    { label: 'C. 9月25日17時以降に行けるもの', query: '9月25日17時以降に行けるもの', expectedRelation: 'OVERLAPS_WINDOW' },
    { label: 'D. 展示だけ', query: '展示だけ', expectedType: 'EXHIBITION', expectedStrength: 'REQUIRED' },
    { label: 'E. 展示を見たい', query: '展示を見たい', expectedType: 'EXHIBITION', expectedStrength: 'PREFERENCE' },
  ];

  const reproResults: any[] = [];

  for (const item of reproQueries) {
    console.log(`Testing ${item.label}: "${item.query}" (3 runs)`);
    const runs: any[] = [];
    for (let r = 1; r <= 3; r++) {
      const res = await parser.parse({
        query: item.query,
        now: fixedNow,
        timeZone,
      });
      const p = res.parsed;
      const summary = {
        run: r,
        intent: p.intent,
        event_types: p.event_types,
        temporal: {
          target_dates: p.temporal?.target_dates,
          daypart: p.temporal?.daypart,
          time_relation: p.temporal?.time_relation,
          time_window: p.temporal?.time_window,
        },
        latencyMs: res.durationMs,
      };
      runs.push(summary);
      console.log(`  Run ${r}: relation=${p.temporal?.time_relation}, window=${JSON.stringify(p.temporal?.time_window)}, types=${JSON.stringify(p.event_types)} (${res.durationMs}ms)`);
    }
    reproResults.push({
      item: item.label,
      query: item.query,
      runs,
    });
  }

  const finalOutput = {
    fixedNow: fixedNow.toISOString(),
    timeZone,
    results20,
    reproResults,
  };

  const fs = await import('fs');
  fs.writeFileSync('live_parser_audit_20.json', JSON.stringify(finalOutput, null, 2), 'utf-8');
  console.log('\nAudit data written to live_parser_audit_20.json');
}

main().catch((err) => {
  console.error('Audit failed:', err);
  process.exit(1);
});
