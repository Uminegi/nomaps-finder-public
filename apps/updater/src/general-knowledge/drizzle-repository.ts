import { eq, generalDocuments, type NomapsDatabase } from '@nomaps/db';
import type { GeneralKnowledgeDocument } from '@nomaps/domain';
import type { GeneralKnowledgeSyncRepository } from './sync-service';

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

function toRow(document: GeneralKnowledgeDocument) {
  return {
    id: document.id,
    category: document.category,
    editionYear: document.editionYear,
    title: document.title,
    content: document.content,
    sources: document.sources,
    checkedAt: document.checkedAt ? new Date(document.checkedAt) : null,
    status: document.status,
    contentHash: document.contentHash,
    version: document.version,
    dependentRuleIds: document.dependentRuleIds,
    updatedAt: new Date(),
  };
}

export class DrizzleGeneralKnowledgeSyncRepository implements GeneralKnowledgeSyncRepository {
  constructor(private readonly db: NomapsDatabase) {}

  async findById(id: string): Promise<GeneralKnowledgeDocument | null> {
    const rows = await this.db.select().from(generalDocuments).where(eq(generalDocuments.id, id)).limit(1);
    return rows[0] ? toDomain(rows[0]) : null;
  }

  async insert(document: GeneralKnowledgeDocument): Promise<void> {
    await this.db.insert(generalDocuments).values(toRow(document));
  }

  async update(id: string, document: GeneralKnowledgeDocument): Promise<void> {
    await this.db.update(generalDocuments).set(toRow(document)).where(eq(generalDocuments.id, id));
  }

  async runInTransaction<T>(operation: (repo: GeneralKnowledgeSyncRepository) => Promise<T>): Promise<T> {
    return this.db.transaction(async (tx) =>
      operation(new DrizzleGeneralKnowledgeSyncRepository(tx as NomapsDatabase))
    );
  }
}

