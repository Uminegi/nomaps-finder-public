import * as fs from 'node:fs';
import * as path from 'node:path';
import { createDbClient, events, eventOverrides, eq } from '@nomaps/db';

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
  const client = createDbClient();
  try {
    const allEvents = await client.db.select().from(events);
    const allOverrides = await client.db.select().from(eventOverrides);
    const overridesMap = new Map(allOverrides.map((o) => [o.eventId, o]));

    console.log(`Total Events: ${allEvents.length}`);
    console.log(`Total Overrides: ${allOverrides.length}`);

    // A. official_format_tags distinct & counts
    const formatTagCounts = new Map<string, number>();
    for (const e of allEvents) {
      const tags = (e.officialFormatTags as string[]) || [];
      if (tags.length === 0) {
        formatTagCounts.set('(NONE)', (formatTagCounts.get('(NONE)') || 0) + 1);
      }
      for (const t of tags) {
        formatTagCounts.set(t, (formatTagCounts.get(t) || 0) + 1);
      }
    }
    console.log('\n--- A. official_format_tags distinct values & counts ---');
    for (const [tag, count] of Array.from(formatTagCounts.entries()).sort((a, b) => b[1] - a[1])) {
      console.log(`  "${tag}": ${count}`);
    }

    // B. official_categories distinct & counts
    const categoryCounts = new Map<string, number>();
    for (const e of allEvents) {
      const cats = (e.officialCategories as string[]) || [];
      if (cats.length === 0) {
        categoryCounts.set('(NONE)', (categoryCounts.get('(NONE)') || 0) + 1);
      }
      for (const c of cats) {
        categoryCounts.set(c, (categoryCounts.get(c) || 0) + 1);
      }
    }
    console.log('\n--- B. official_categories distinct values & counts ---');
    for (const [cat, count] of Array.from(categoryCounts.entries()).sort((a, b) => b[1] - a[1])) {
      console.log(`  "${cat}": ${count}`);
    }

    // C. official_format_tags × generated_event_types
    const formatXGenerated = new Map<string, number>();
    for (const e of allEvents) {
      const tags = ((e.officialFormatTags as string[]) || []).join(',') || '(NONE)';
      const gen = ((e.generatedEventTypes as string[]) || []).join(',') || '(NONE)';
      const key = `[Format: ${tags}] × [Gen: ${gen}]`;
      formatXGenerated.set(key, (formatXGenerated.get(key) || 0) + 1);
    }
    console.log('\n--- C. official_format_tags × generated_event_types ---');
    for (const [key, count] of Array.from(formatXGenerated.entries()).sort((a, b) => b[1] - a[1])) {
      console.log(`  ${key}: ${count}`);
    }

    // D. official_categories × generated_event_types
    const catXGenerated = new Map<string, number>();
    for (const e of allEvents) {
      const cats = ((e.officialCategories as string[]) || []).join(',') || '(NONE)';
      const gen = ((e.generatedEventTypes as string[]) || []).join(',') || '(NONE)';
      const key = `[Cat: ${cats}] × [Gen: ${gen}]`;
      catXGenerated.set(key, (catXGenerated.get(key) || 0) + 1);
    }
    console.log('\n--- D. official_categories × generated_event_types ---');
    for (const [key, count] of Array.from(catXGenerated.entries()).sort((a, b) => b[1] - a[1])) {
      console.log(`  ${key}: ${count}`);
    }

    // E. Overridden Events
    console.log('\n--- E. Manual Overridden Event Types ---');
    for (const o of allOverrides) {
      const ev = allEvents.find((e) => e.id === o.eventId);
      console.log(`  ID: ${o.eventId}`);
      console.log(`  Title: ${ev?.title}`);
      console.log(`  Patch: ${JSON.stringify(o.patch)}`);
      console.log(`  Reason: ${o.reason}`);
    }

    // Save full raw dump to scratch for thorough analysis
    const dump = allEvents.map((e) => ({
      id: e.id,
      title: e.title,
      official_categories: e.officialCategories,
      official_format_tags: e.officialFormatTags,
      official_tags_raw: e.officialTagsRaw,
      official_description: e.officialDescription,
      generated_event_types: e.generatedEventTypes,
      override: overridesMap.get(e.id)?.patch || null,
    }));
    fs.writeFileSync(
      path.resolve(process.cwd(), 'scratch-audit-137.json'),
      JSON.stringify(dump, null, 2),
      'utf-8'
    );
    console.log('\nWrote scratch-audit-137.json with 137 records.');
  } finally {
    await client.close();
  }
}

main().catch(console.error);
