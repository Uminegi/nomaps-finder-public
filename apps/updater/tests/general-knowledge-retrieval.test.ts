import { describe, expect, it } from 'vitest';
import type { GeneralKnowledgeDocument } from '@nomaps/domain';
import { retrieveGeneralKnowledge } from '@nomaps/search';

function document(
  id: string,
  category: GeneralKnowledgeDocument['category'],
  status: GeneralKnowledgeDocument['status'] = 'APPROVED'
): GeneralKnowledgeDocument {
  return {
    id,
    category,
    editionYear: 2026,
    title: `${category} mock`,
    content: `# ${category}\nテスト専用の${category}本文です。`,
    sources: [`https://no-maps.jp/mock/${id}`],
    checkedAt: '2026-09-01T00:00:00+09:00',
    status,
    contentHash: id.padEnd(64, '0'),
    version: 1,
    dependentRuleIds: [],
  };
}

describe('deterministic General Knowledge retrieval', () => {
  const documents = [
    document('about', 'about'),
    document('ticket', 'ticket'),
    document('side', 'side_events'),
    document('draft-ticket', 'ticket', 'DRAFT'),
    document('retired-ticket', 'ticket', 'RETIRED'),
  ];

  it('selects only relevant approved documents without an LLM', () => {
    const result = retrieveGeneralKnowledge('パスポートとは？', documents);
    expect(result.map((item) => item.document.id)).toEqual(['ticket']);
  });

  it('routes Side Events to managed General Knowledge', () => {
    expect(retrieveGeneralKnowledge('Side Eventsとは？', documents)[0]?.document.id).toBe('side');
  });

  it('excludes DRAFT and RETIRED documents', () => {
    const ids = retrieveGeneralKnowledge('チケットについて', documents).map((item) => item.document.id);
    expect(ids).toEqual(['ticket']);
  });

  it('returns no source for an unrelated question', () => {
    expect(retrieveGeneralKnowledge('今日の天気は？', documents)).toEqual([]);
  });
});

