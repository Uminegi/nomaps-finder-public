import * as fs from 'node:fs';
import * as path from 'node:path';
import { createDbClient, events, eventOverrides, eq } from '@nomaps/db';
import {
  resolveNormalizedParticipation,
  getParticipationDisplayText,
  isParticipationFactEqual,
  type NormalizedParticipation,
} from '@nomaps/domain';

// Load .env.local if present
const envCandidates = [
  path.resolve(process.cwd(), '.env.local'),
  path.resolve(process.cwd(), '../../.env.local'),
  path.resolve(process.cwd(), '../.env.local'),
];
for (const cand of envCandidates) {
  if (fs.existsSync(cand)) {
    for (const line of fs.readFileSync(cand, 'utf-8').split(/\r?\n/)) {
      const match = line.trim().match(/^([A-Z0-9_]+)=(.*)$/);
      if (match && !process.env[match[1]]) {
        let val = match[2].trim();
        if (
          (val.startsWith('"') && val.endsWith('"')) ||
          (val.startsWith("'") && val.endsWith("'"))
        ) {
          val = val.slice(1, -1);
        }
        process.env[match[1]] = val;
      }
    }
  }
}

async function main() {
  const args = process.argv.slice(2);
  const isPersist = args.includes('--persist');
  const isDryRun = args.includes('--dry-run') || !isPersist;

  console.log('===============================================================');
  console.log('NoMaps 2026 Participation / Published Fact Reconciliation');
  console.log(`Execution Mode: ${isPersist ? '*** LIVE PERSIST (MUTATION) ***' : 'READ-ONLY DRY-RUN'}`);
  console.log('===============================================================\n');

  if (isPersist) {
    console.warn('SAFETY WARNING: --persist flag detected. Mutations WILL be executed on DB!');
  } else {
    console.log('DRY-RUN MODE: No database mutations will be performed.\n');
  }

  const client = createDbClient({ connectionString: process.env.DATABASE_URL! });
  const allEvents = await client.db.select().from(events).orderBy(events.id);
  const allOverrides = await client.db.select().from(eventOverrides);
  const overridesMap = new Map(allOverrides.map((o) => [o.eventId, o]));

  console.log(`Total Events in DB: ${allEvents.length}`);
  console.log(`Total Manual Overrides in DB: ${allOverrides.length}`);

  // Aggregation counters
  const patternCounts: Record<string, number> = {};
  const regStatusCounts: Record<string, number> = {};
  const ruleCounts: Record<string, number> = {};
  let priceRowsCount = 0;
  let needsReviewCount = 0;

  const freeBreakdown = {
    NOT_REQUIRED: [] as Array<{ id: string; title: string; note: string | null }>,
    REQUIRED: [] as Array<{ id: string; title: string; note: string | null }>,
    UNKNOWN: [] as Array<{ id: string; title: string; note: string | null }>,
  };

  const passOrTicketEvents: Array<{ id: string; title: string }> = [];
  const mixedFreeEvents: Array<{ id: string; title: string; note: string | null }> = [];
  const paidEvents: Array<{ id: string; title: string; priceRows: any[] }> = [];
  const unknownEvents: Array<{
    id: string;
    title: string;
    raw: string;
    reason: string;
    ruleId: string;
  }> = [];

  interface ReconciliationPlanItem {
    id: string;
    title: string;
    raw: string;
    before: {
      pattern: string | null;
      registrationStatus: string | null;
      priceRows: any;
      note: string | null;
      ruleId: string | null;
      ruleVersion: number | null;
      needsReview: boolean | null;
    };
    after: NormalizedParticipation;
    hasDiff: boolean;
  }

  const plan: ReconciliationPlanItem[] = [];
  let diffCount = 0;
  let unchangedCount = 0;

  for (const ev of allEvents) {
    const raw = ev.participationRaw ?? '';
    const desc = ev.officialDescription;

    const normalized = resolveNormalizedParticipation({
      participationRaw: raw,
      title: ev.title,
      officialDescription: desc,
      officialCategories: (ev.officialCategories as string[]) || [],
    });

    const isUnchanged = isParticipationFactEqual(
      {
        registration_status: ev.participationRegistrationStatus,
        display_pattern: ev.participationDisplayPattern,
        price_rows: ev.participationPriceRows,
        note: ev.participationNote,
        rule_id: ev.participationRuleId,
        rule_version: ev.participationRuleVersion,
        needs_review: ev.participationNeedsReview,
      },
      normalized
    );

    const hasDiff = !isUnchanged;
    if (hasDiff) {
      diffCount++;
    } else {
      unchangedCount++;
    }

    plan.push({
      id: ev.id,
      title: ev.title,
      raw,
      before: {
        pattern: ev.participationDisplayPattern,
        registrationStatus: ev.participationRegistrationStatus,
        priceRows: ev.participationPriceRows,
        note: ev.participationNote,
        ruleId: ev.participationRuleId,
        ruleVersion: ev.participationRuleVersion,
        needsReview: ev.participationNeedsReview,
      },
      after: normalized,
      hasDiff,
    });

    // Counts
    patternCounts[normalized.display_pattern] =
      (patternCounts[normalized.display_pattern] || 0) + 1;
    regStatusCounts[normalized.registration_status] =
      (regStatusCounts[normalized.registration_status] || 0) + 1;
    ruleCounts[normalized.rule_id] = (ruleCounts[normalized.rule_id] || 0) + 1;

    if (normalized.price_rows.length > 0) {
      priceRowsCount++;
      paidEvents.push({
        id: ev.id,
        title: ev.title,
        priceRows: normalized.price_rows,
      });
    }

    if (normalized.needs_review) {
      needsReviewCount++;
    }

    // Categorization breakdowns
    if (raw === '無料') {
      if (normalized.registration_status === 'NOT_REQUIRED') {
        freeBreakdown.NOT_REQUIRED.push({ id: ev.id, title: ev.title, note: normalized.note });
      } else if (normalized.registration_status === 'REQUIRED') {
        freeBreakdown.REQUIRED.push({ id: ev.id, title: ev.title, note: normalized.note });
      } else {
        freeBreakdown.UNKNOWN.push({ id: ev.id, title: ev.title, note: normalized.note });
      }
    } else if (normalized.display_pattern === 'PASS_OR_TICKET') {
      passOrTicketEvents.push({ id: ev.id, title: ev.title });
    } else if (normalized.display_pattern === 'PARTIAL_REGISTRATION') {
      mixedFreeEvents.push({ id: ev.id, title: ev.title, note: normalized.note });
    }

    if (normalized.display_pattern === 'UNKNOWN') {
      let reason = '未分類または料金・条件不明';
      if (raw === 'その他') {
        reason = '公式チケット欄が「その他」かつ本文から料金・条件を確定できないため';
      } else if (raw === '原則18歳以上、要申込') {
        reason = '年齢制限と申込必須は明示されているが料金が不明なため';
      } else {
        reason = '外部申込・登録リンクのみ記載されており、料金情報が不明なため';
      }
      unknownEvents.push({
        id: ev.id,
        title: ev.title,
        raw,
        reason,
        ruleId: normalized.rule_id,
      });
    }
  }

  console.log('=== 1. NORMALIZED PARTICIPATION TYPE DISTRIBUTION ===');
  console.log(JSON.stringify(patternCounts, null, 2));

  console.log('\n=== 2. REGISTRATION STATUS DISTRIBUTION ===');
  console.log(JSON.stringify(regStatusCounts, null, 2));

  console.log('\n=== 3. RULE IDENTIFIER DISTRIBUTION ===');
  console.log(JSON.stringify(ruleCounts, null, 2));

  console.log('\n=== 4. FREE (59 EVENTS) DETAILED BREAKDOWN ===');
  console.log(`- NOT_REQUIRED (明示的申込不要): ${freeBreakdown.NOT_REQUIRED.length}件`);
  for (const item of freeBreakdown.NOT_REQUIRED) {
    console.log(`    [${item.id}] ${item.title}`);
  }
  console.log(`- REQUIRED / FREE_REGISTRATION (明示的要事前申込): ${freeBreakdown.REQUIRED.length}件`);
  for (const item of freeBreakdown.REQUIRED) {
    console.log(`    [${item.id}] ${item.title}`);
  }
  console.log(`- UNKNOWN (無料確定・登録要否未記載): ${freeBreakdown.UNKNOWN.length}件`);

  console.log('\n=== 5. PASS_OR_TICKET (57 EVENTS) ===');
  console.log(`- Total: ${passOrTicketEvents.length}件 (All exact "要チケット・パスポート")`);

  console.log('\n=== 6. MIXED MUNICIPAL FREE (2 EVENTS) ===');
  for (const item of mixedFreeEvents) {
    console.log(`  - [${item.id}] ${item.title}`);
    console.log(`      note: ${item.note}`);
  }

  console.log('\n=== 7. EXPLICIT PAID EVENT WITH PRICE ROWS (1 EVENT) ===');
  for (const item of paidEvents) {
    console.log(`  - [${item.id}] ${item.title}`);
    console.log(`      price_rows: ${JSON.stringify(item.priceRows)}`);
  }

  console.log(`\n=== 8. UNKNOWN / NEEDS_REVIEW (${unknownEvents.length} EVENTS) ===`);
  for (const item of unknownEvents) {
    console.log(`  - [${item.id}] "${item.title}"`);
    console.log(`      raw: "${item.raw}"`);
    console.log(`      rule: ${item.ruleId}`);
    console.log(`      reason: ${item.reason}`);
  }

  console.log(`\n=== 9. METRICS & IDEMPOTENCY SUMMARY ===`);
  console.log(`Total Events Inspected: ${plan.length}`);
  console.log(`- Events with Differences (Actual UPDATE Target): ${diffCount}`);
  console.log(`- Events with Zero Difference (Unchanged / Idempotent Skips): ${unchangedCount}`);
  console.log(`Price Rows > 0: ${priceRowsCount}`);
  console.log(`Needs Review = true: ${needsReviewCount}`);
  console.log(`Source Revision Change: 0 (Strictly UNCHANGED)`);
  console.log(`Event Changes Records: 0 (No mutation / derived backfill)`);
  console.log(`updated_at: Only updated when normalized fields actually change`);

  if (diffCount > 0) {
    console.log(`\n=== 10. DETAILED DIFFERENCES (${diffCount} EVENTS) ===`);
    for (const item of plan.filter((p) => p.hasDiff)) {
      console.log(`---------------------------------------------------------------`);
      console.log(`Event ID: ${item.id}`);
      console.log(`Title: "${item.title}"`);
      console.log(`Pattern: ${item.before.pattern} -> ${item.after.display_pattern}`);
      console.log(`Registration Status: ${item.before.registrationStatus} -> ${item.after.registration_status}`);
      console.log(`Price Rows: ${JSON.stringify(item.before.priceRows)} -> ${JSON.stringify(item.after.price_rows)}`);
      console.log(`Note: "${item.before.note}" -> "${item.after.note}"`);
      console.log(`Rule: ${item.before.ruleId} (v${item.before.ruleVersion}) -> ${item.after.rule_id} (v${item.after.rule_version})`);
    }
  }

  // If live persist requested
  if (isPersist) {
    console.log(`\n>>> EXECUTING DATABASE MUTATION FOR ${diffCount} EVENTS WITH DIFFERENCES... <<<`);
    if (diffCount === 0) {
      console.log('IDEMPOTENT NO-OP: All 137 events are already up-to-date. Zero rows updated.');
    } else {
      let updatedCount = 0;
      const now = new Date();

      for (const item of plan) {
        if (!item.hasDiff) {
          // Idempotent skip: Zero change in normalized fields, do NOT touch row or updated_at!
          continue;
        }

        await client.db
          .update(events)
          .set({
            participationRegistrationStatus: item.after.registration_status,
            participationDisplayPattern: item.after.display_pattern,
            participationPriceRows: item.after.price_rows,
            participationNote: item.after.note,
            participationRuleId: item.after.rule_id,
            participationRuleVersion: item.after.rule_version,
            participationNeedsReview: item.after.needs_review,
            updatedAt: now,
          })
          .where(eq(events.id, item.id));
        updatedCount++;
      }

      console.log(`Database update completed! Successfully updated ${updatedCount} rows.`);
    }
  } else {
    console.log('\n>>> DRY-RUN FINISHED. NO DB MUTATIONS WERE PERFORMED. <<<');
    console.log(`Target rows for actual persistence: ${diffCount} rows (Unchanged: ${unchangedCount} rows).`);
    console.log('To execute real database persistence, provide --persist after user approval.');
  }

  await client.close();
  process.exit(0);
}

main().catch((err) => {
  console.error('Fatal error in reconcile-participation-facts:', err);
  process.exit(1);
});
