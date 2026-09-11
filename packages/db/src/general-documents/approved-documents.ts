import { and, asc, eq } from 'drizzle-orm';
import type { GeneralKnowledgeDocument } from '@nomaps/domain';
import type { NomapsDatabase } from '../index';
import { generalDocuments } from '../schema';

export interface ApprovedGeneralDocumentsQuery {
  editionYear: number;
}

/** Public read path: DRAFT and RETIRED documents can never be returned. */
export async function findApprovedGeneralDocuments(
  db: NomapsDatabase,
  query: ApprovedGeneralDocumentsQuery
): Promise<GeneralKnowledgeDocument[]> {
  const rows = await db
    .select()
    .from(generalDocuments)
    .where(
      and(
        eq(generalDocuments.status, 'APPROVED'),
        eq(generalDocuments.editionYear, query.editionYear)
      )
    )
    .orderBy(asc(generalDocuments.category), asc(generalDocuments.title));

  return rows.map((row) => ({
    id: row.id,
    category: row.category as GeneralKnowledgeDocument['category'],
    editionYear: row.editionYear,
    title: row.title,
    content: row.content,
    sources: row.sources,
    checkedAt: row.checkedAt?.toISOString() ?? null,
    status: 'APPROVED' as const,
    contentHash: row.contentHash,
    version: row.version,
    dependentRuleIds: row.dependentRuleIds,
  }));
}

