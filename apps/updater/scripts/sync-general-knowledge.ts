import * as fs from 'node:fs/promises';
import * as path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createDbClient, generalDocuments } from '@nomaps/db';
import type { GeneralKnowledgeDocument } from '@nomaps/domain';
import {
  DrizzleGeneralKnowledgeSyncRepository,
  isGeneralKnowledgeDocumentUnchanged,
  loadGeneralKnowledgeDirectory,
  parseGeneralKnowledgeMarkdown,
  syncGeneralKnowledgeMarkdownFiles,
} from '../src/index';

type SyncPlanAction = 'INSERT' | 'UPDATE' | 'SKIP';

interface SyncPlanItem {
  id: string;
  title: string;
  action: SyncPlanAction;
}

const updaterDirectory = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const repositoryRoot = path.resolve(updaterDirectory, '../..');
const generalDirectory = path.join(repositoryRoot, 'general');
const envLocalPath = path.join(repositoryRoot, '.env.local');

async function loadDatabaseUrlWithoutLogging(): Promise<void> {
  if (process.env.DATABASE_URL) return;

  const content = await fs.readFile(envLocalPath, 'utf8');
  for (const line of content.split(/\r?\n/)) {
    const match = line.trim().match(/^DATABASE_URL=(.*)$/);
    if (!match) continue;

    let value = match[1].trim();
    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1);
    }
    if (!value) throw new Error('DATABASE_URL is empty.');
    process.env.DATABASE_URL = value;
    return;
  }

  throw new Error('DATABASE_URL is not configured.');
}

function toDomain(row: typeof generalDocuments.$inferSelect): GeneralKnowledgeDocument {
  return {
    id: row.id,
    category: row.category as GeneralKnowledgeDocument['category'],
    editionYear: row.editionYear,
    title: row.title,
    content: row.content,
    sources: row.sources,
    checkedAt: row.checkedAt?.toISOString() ?? null,
    status: row.status as GeneralKnowledgeDocument['status'],
    contentHash: row.contentHash,
    version: row.version,
    dependentRuleIds: row.dependentRuleIds,
  };
}

function buildSyncPlan(
  incoming: GeneralKnowledgeDocument[],
  existing: GeneralKnowledgeDocument[]
): SyncPlanItem[] {
  const existingById = new Map(existing.map((document) => [document.id, document]));
  return incoming.map((document) => {
    const current = existingById.get(document.id);
    const action: SyncPlanAction = !current
      ? 'INSERT'
      : isGeneralKnowledgeDocumentUnchanged(current, document)
        ? 'SKIP'
        : 'UPDATE';
    return { id: document.id, title: document.title, action };
  });
}

function printPlan(currentRecordCount: number, plan: SyncPlanItem[]): void {
  const counts = {
    insert: plan.filter((item) => item.action === 'INSERT').length,
    update: plan.filter((item) => item.action === 'UPDATE').length,
    skip: plan.filter((item) => item.action === 'SKIP').length,
  };
  console.log(JSON.stringify({ currentRecordCount, counts, documents: plan }, null, 2));
}

async function main(): Promise<void> {
  const args = process.argv.slice(2).filter((arg) => arg !== '--');
  const unknownArgs = args.filter((arg) => arg !== '--apply');
  if (unknownArgs.length > 0) {
    throw new Error(`Unknown arguments: ${unknownArgs.join(', ')}`);
  }
  const apply = args.includes('--apply');

  const files = await loadGeneralKnowledgeDirectory(generalDirectory);
  const incoming = files.map(({ markdown }) => parseGeneralKnowledgeMarkdown(markdown));
  if (incoming.length === 0) throw new Error('No General Knowledge Markdown files found.');

  await loadDatabaseUrlWithoutLogging();
  const client = createDbClient({ maxConnections: 1 });
  try {
    const rows = await client.db.select().from(generalDocuments);
    const plan = buildSyncPlan(incoming, rows.map(toDomain));
    console.log(apply ? 'Mode: APPLY' : 'Mode: DRY_RUN');
    printPlan(rows.length, plan);

    if (!apply) {
      console.log('No database writes were performed. Pass --apply to execute the plan.');
      return;
    }

    const repository = new DrizzleGeneralKnowledgeSyncRepository(client.db);
    const result = await syncGeneralKnowledgeMarkdownFiles(repository, files);
    console.log(
      JSON.stringify(
        {
          status: 'SUCCESS',
          insertedCount: result.insertedIds.length,
          updatedCount: result.updatedIds.length,
          skippedCount: result.unchangedIds.length,
          insertedIds: result.insertedIds,
          updatedIds: result.updatedIds,
          skippedIds: result.unchangedIds,
        },
        null,
        2
      )
    );
  } finally {
    await client.close();
  }
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : 'General Knowledge sync failed.');
  process.exitCode = 1;
});
