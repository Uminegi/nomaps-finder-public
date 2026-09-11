import { describe, expect, it, vi } from 'vitest';
import { findApprovedGeneralDocuments, type NomapsDatabase } from '../src';

describe('findApprovedGeneralDocuments', () => {
  it('maps the approved/year-filtered query result to the public domain contract', async () => {
    const rows = [{
      id: 'about-mock',
      category: 'about',
      editionYear: 2026,
      title: 'Mock title',
      content: 'Mock content',
      sources: ['https://no-maps.jp/mock/about'],
      checkedAt: new Date('2026-09-01T00:00:00+09:00'),
      status: 'APPROVED',
      contentHash: 'a'.repeat(64),
      version: 1,
      dependentRuleIds: [],
      createdAt: new Date(),
      updatedAt: new Date(),
    }];
    const orderBy = vi.fn(async () => rows);
    const where = vi.fn(() => ({ orderBy }));
    const from = vi.fn(() => ({ where }));
    const select = vi.fn(() => ({ from }));
    const db = { select } as unknown as NomapsDatabase;

    const result = await findApprovedGeneralDocuments(db, { editionYear: 2026 });

    expect(select).toHaveBeenCalledOnce();
    expect(where).toHaveBeenCalledOnce();
    expect(result).toEqual([{
      id: 'about-mock',
      category: 'about',
      editionYear: 2026,
      title: 'Mock title',
      content: 'Mock content',
      sources: ['https://no-maps.jp/mock/about'],
      checkedAt: '2026-08-31T15:00:00.000Z',
      status: 'APPROVED',
      contentHash: 'a'.repeat(64),
      version: 1,
      dependentRuleIds: [],
    }]);
  });
});

