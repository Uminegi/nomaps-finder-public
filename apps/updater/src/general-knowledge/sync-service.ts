import type { GeneralKnowledgeDocument } from '@nomaps/domain';
import {
  parseGeneralKnowledgeMarkdown,
  validateGeneralKnowledgeDocument,
  type GeneralKnowledgeMarkdownFile,
} from './markdown';

export interface GeneralKnowledgeSyncRepository {
  findById(id: string): Promise<GeneralKnowledgeDocument | null>;
  insert(document: GeneralKnowledgeDocument): Promise<void>;
  update(id: string, document: GeneralKnowledgeDocument): Promise<void>;
  runInTransaction<T>(operation: (repo: GeneralKnowledgeSyncRepository) => Promise<T>): Promise<T>;
}

export interface GeneralKnowledgeSyncResult {
  insertedIds: string[];
  updatedIds: string[];
  unchangedIds: string[];
}

function sameArray(left: string[], right: string[]): boolean {
  return JSON.stringify(left) === JSON.stringify(right);
}

function normalizeInstant(value: string | null): string | null {
  return value ? new Date(value).toISOString() : null;
}

/** Compares every synchronized field; contentHash is never the sole no-op signal. */
export function isGeneralKnowledgeDocumentUnchanged(
  existing: GeneralKnowledgeDocument,
  incoming: GeneralKnowledgeDocument
): boolean {
  return (
    existing.content === incoming.content &&
    existing.contentHash === incoming.contentHash &&
    existing.status === incoming.status &&
    existing.version === incoming.version &&
    normalizeInstant(existing.checkedAt) === normalizeInstant(incoming.checkedAt) &&
    sameArray(existing.sources, incoming.sources) &&
    sameArray(existing.dependentRuleIds, incoming.dependentRuleIds) &&
    existing.category === incoming.category &&
    existing.editionYear === incoming.editionYear &&
    existing.title === incoming.title
  );
}

/**
 * Synchronizes already parsed and fully validated documents.
 * File disappearance never deletes or retires a DB row; retirement must be explicit metadata.
 */
export async function syncGeneralKnowledgeDocuments(
  repository: GeneralKnowledgeSyncRepository,
  documents: GeneralKnowledgeDocument[]
): Promise<GeneralKnowledgeSyncResult> {
  // Validate the complete batch before opening a transaction or writing any row.
  for (const document of documents) validateGeneralKnowledgeDocument(document);
  const duplicateIds = documents
    .map((document) => document.id)
    .filter((id, index, ids) => ids.indexOf(id) !== index);
  if (duplicateIds.length > 0) {
    throw new Error(`Duplicate General Knowledge document IDs: ${Array.from(new Set(duplicateIds)).join(', ')}`);
  }

  return repository.runInTransaction(async (tx) => {
    const result: GeneralKnowledgeSyncResult = {
      insertedIds: [],
      updatedIds: [],
      unchangedIds: [],
    };

    for (const document of documents) {
      const existing = await tx.findById(document.id);
      if (!existing) {
        await tx.insert(document);
        result.insertedIds.push(document.id);
      } else if (isGeneralKnowledgeDocumentUnchanged(existing, document)) {
        result.unchangedIds.push(document.id);
      } else {
        await tx.update(document.id, document);
        result.updatedIds.push(document.id);
      }
    }

    return result;
  });
}

/** Parses every file first so an invalid APPROVED file fails before any repository write. */
export async function syncGeneralKnowledgeMarkdownFiles(
  repository: GeneralKnowledgeSyncRepository,
  files: GeneralKnowledgeMarkdownFile[]
): Promise<GeneralKnowledgeSyncResult> {
  const documents = files.map(({ fileName, markdown }) => {
    try {
      return parseGeneralKnowledgeMarkdown(markdown);
    } catch (error) {
      throw new Error(`General Knowledge validation failed for ${fileName}: ${(error as Error).message}`);
    }
  });
  return syncGeneralKnowledgeDocuments(repository, documents);
}
