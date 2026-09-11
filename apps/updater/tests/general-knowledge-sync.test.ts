import { describe, expect, it } from 'vitest';
import type { GeneralKnowledgeDocument } from '@nomaps/domain';
import {
  GeneralKnowledgeValidationError,
  isGeneralKnowledgeDocumentUnchanged,
  parseGeneralKnowledgeMarkdown,
  syncGeneralKnowledgeDocuments,
  syncGeneralKnowledgeMarkdownFiles,
  type GeneralKnowledgeSyncRepository,
} from '../src';

function markdown(overrides: Record<string, string> = {}): string {
  const values = {
    id: 'about-nomaps-2026',
    category: 'about',
    edition_year: '2026',
    title: 'テスト用NoMaps概要',
    sources: '["https://no-maps.jp/test-source"]',
    checked_at: '2026-09-01T00:00:00+09:00',
    status: 'DRAFT',
    version: '1',
    dependent_rule_ids: '[]',
    ...overrides,
  };
  return `---\n${Object.entries(values).map(([key, value]) => `${key}: ${value}`).join('\n')}\n---\n# Mock only\nこれはテスト専用の事実ではない本文です。`;
}

class InMemoryKnowledgeRepository implements GeneralKnowledgeSyncRepository {
  readonly rows = new Map<string, GeneralKnowledgeDocument>();
  insertCount = 0;
  updateCount = 0;

  async findById(id: string) { return this.rows.get(id) ?? null; }
  async insert(document: GeneralKnowledgeDocument) { this.rows.set(document.id, document); this.insertCount++; }
  async update(id: string, document: GeneralKnowledgeDocument) { this.rows.set(id, document); this.updateCount++; }
  async runInTransaction<T>(operation: (repo: GeneralKnowledgeSyncRepository) => Promise<T>) {
    return operation(this);
  }
}

describe('General Knowledge Markdown validation', () => {
  it('parses a DRAFT fixture and computes a body-only content hash', () => {
    const parsed = parseGeneralKnowledgeMarkdown(markdown());
    expect(parsed.status).toBe('DRAFT');
    expect(parsed.category).toBe('about');
    expect(parsed.contentHash).toMatch(/^[a-f0-9]{64}$/);
  });

  it('accepts APPROVED only with checked_at and allowlisted official sources', () => {
    expect(parseGeneralKnowledgeMarkdown(markdown({ status: 'APPROVED' })).status).toBe('APPROVED');
    expect(() => parseGeneralKnowledgeMarkdown(markdown({ status: 'APPROVED', checked_at: 'null' })))
      .toThrow(GeneralKnowledgeValidationError);
    expect(() => parseGeneralKnowledgeMarkdown(markdown({ status: 'APPROVED', sources: '[]' })))
      .toThrow(GeneralKnowledgeValidationError);
    expect(() => parseGeneralKnowledgeMarkdown(markdown({ status: 'APPROVED', sources: '["https://example.com/source"]' })))
      .toThrow(GeneralKnowledgeValidationError);
  });

  it('does not silently downgrade an invalid APPROVED document', () => {
    expect(() => parseGeneralKnowledgeMarkdown(markdown({ status: 'APPROVED', sources: '[]' })))
      .toThrow(/requires at least one official source/);
  });
});

describe('General Knowledge sync all-field no-op rules', () => {
  it('is unchanged only when content and every synchronized metadata field match', () => {
    const document = parseGeneralKnowledgeMarkdown(markdown());
    expect(isGeneralKnowledgeDocumentUnchanged(document, { ...document })).toBe(true);
    expect(isGeneralKnowledgeDocumentUnchanged(document, { ...document, content: '変更本文' })).toBe(false);
    expect(isGeneralKnowledgeDocumentUnchanged(document, { ...document, status: 'RETIRED' })).toBe(false);
    expect(isGeneralKnowledgeDocumentUnchanged(document, { ...document, version: 2 })).toBe(false);
    expect(isGeneralKnowledgeDocumentUnchanged(document, { ...document, title: '変更後' })).toBe(false);
    expect(isGeneralKnowledgeDocumentUnchanged(document, { ...document, sources: ['https://no-maps.jp/other'] })).toBe(false);
    expect(isGeneralKnowledgeDocumentUnchanged(document, {
      ...document,
      sources: [...document.sources, ...document.sources],
    })).toBe(false);
    expect(isGeneralKnowledgeDocumentUnchanged(document, { ...document, dependentRuleIds: ['rule-1'] })).toBe(false);
    expect(isGeneralKnowledgeDocumentUnchanged(document, { ...document, category: 'ticket' })).toBe(false);
    expect(isGeneralKnowledgeDocumentUnchanged(document, { ...document, editionYear: 2027 })).toBe(false);
    expect(isGeneralKnowledgeDocumentUnchanged(document, { ...document, checkedAt: '2026-09-02T00:00:00+09:00' })).toBe(false);
  });

  it('updates DRAFT to APPROVED even when the body hash is unchanged', async () => {
    const repo = new InMemoryKnowledgeRepository();
    const draft = parseGeneralKnowledgeMarkdown(markdown());
    repo.rows.set(draft.id, draft);
    const approved = parseGeneralKnowledgeMarkdown(markdown({ status: 'APPROVED' }));
    expect(approved.contentHash).toBe(draft.contentHash);

    const result = await syncGeneralKnowledgeDocuments(repo, [approved]);
    expect(result.updatedIds).toEqual([approved.id]);
    expect(repo.rows.get(approved.id)?.status).toBe('APPROVED');
  });

  it('updates APPROVED to RETIRED even when the body hash is unchanged', async () => {
    const repo = new InMemoryKnowledgeRepository();
    const approved = parseGeneralKnowledgeMarkdown(markdown({ status: 'APPROVED' }));
    repo.rows.set(approved.id, approved);
    const retired = parseGeneralKnowledgeMarkdown(markdown({ status: 'RETIRED' }));
    expect(retired.contentHash).toBe(approved.contentHash);

    const result = await syncGeneralKnowledgeDocuments(repo, [retired]);
    expect(result.updatedIds).toEqual([retired.id]);
    expect(repo.rows.get(retired.id)?.status).toBe('RETIRED');
  });

  it('does not delete rows omitted from an incoming batch', async () => {
    const repo = new InMemoryKnowledgeRepository();
    const existing = parseGeneralKnowledgeMarkdown(markdown());
    repo.rows.set(existing.id, existing);
    await syncGeneralKnowledgeDocuments(repo, []);
    expect(repo.rows.has(existing.id)).toBe(true);
  });

  it('rejects an invalid APPROVED domain object without silently downgrading or writing', async () => {
    const repo = new InMemoryKnowledgeRepository();
    const draft = parseGeneralKnowledgeMarkdown(markdown());
    const invalidApproved: GeneralKnowledgeDocument = {
      ...draft,
      status: 'APPROVED',
      checkedAt: null,
      sources: [],
    };
    await expect(syncGeneralKnowledgeDocuments(repo, [invalidApproved])).rejects.toThrow(
      /requires checked_at/
    );
    expect(repo.insertCount).toBe(0);
  });

  it('rejects a content hash that does not match the body before writing', async () => {
    const repo = new InMemoryKnowledgeRepository();
    const document = parseGeneralKnowledgeMarkdown(markdown());
    await expect(
      syncGeneralKnowledgeDocuments(repo, [{ ...document, contentHash: '0'.repeat(64) }])
    ).rejects.toThrow(/does not match its content/);
    expect(repo.insertCount).toBe(0);
    expect(repo.updateCount).toBe(0);
  });

  it('validates the whole Markdown batch before making any write', async () => {
    const repo = new InMemoryKnowledgeRepository();
    await expect(
      syncGeneralKnowledgeMarkdownFiles(repo, [
        { fileName: 'valid.md', markdown: markdown({ id: 'valid-document' }) },
        {
          fileName: 'invalid.md',
          markdown: markdown({ id: 'invalid-document', status: 'APPROVED', sources: '[]' }),
        },
      ])
    ).rejects.toThrow(/invalid\.md/);
    expect(repo.insertCount).toBe(0);
    expect(repo.updateCount).toBe(0);
  });
});
