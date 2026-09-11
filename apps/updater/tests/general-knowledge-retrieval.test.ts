import { fileURLToPath } from 'node:url';
import { beforeAll, describe, expect, it } from 'vitest';
import type { GeneralKnowledgeDocument } from '@nomaps/domain';
import { retrieveGeneralKnowledge } from '@nomaps/search';
import {
  loadGeneralKnowledgeDirectory,
  parseGeneralKnowledgeMarkdown,
} from '../src';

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

  it('returns the substantive body instead of a title-only H1 section', () => {
    const about = document('about-with-sections', 'about');
    about.content = [
      '# NoMapsの理念・概要',
      '## NoMapsとは',
      'NoMapsは、テスト用に用意した説明本文です。',
      '## 名前の由来',
      'これは回帰テスト専用の補足本文です。',
    ].join('\n');

    const [result] = retrieveGeneralKnowledge('NoMapsとは何ですか？', [about]);
    expect(result.excerpt).toContain('テスト用に用意した説明本文');
    expect(result.excerpt).toContain('回帰テスト専用の補足本文');
    expect(result.excerpt.trim()).not.toBe('# NoMapsの理念・概要');
  });

  it('selects a substantive H2 price section from a long document', () => {
    const ticket = document('ticket-with-price-list', 'ticket');
    ticket.content = [
      '# パスポート・チケット体系と購入方法',
      '## 一般案内',
      `この段落は長文文書を再現するテスト専用の案内です。${'補足情報。'.repeat(450)}`,
      '## パスポート料金',
      '- ギャラクシーパスポート：38,000円',
      '- 通常パスポート：15,000円',
      '- 学生パスポート：無料',
    ].join('\n');

    const [result] = retrieveGeneralKnowledge('パスポートの料金を教えて', [ticket]);
    expect(ticket.content.length).toBeGreaterThan(2000);
    expect(result.excerpt).toContain('## パスポート料金');
    expect(result.excerpt).toContain('38,000円');
    expect(result.excerpt).not.toContain('長文文書を再現');
  });
});

describe('approved General Knowledge Markdown excerpts', () => {
  let approvedDocuments: GeneralKnowledgeDocument[];

  beforeAll(async () => {
    const generalDirectory = fileURLToPath(new URL('../../../general/', import.meta.url));
    const files = await loadGeneralKnowledgeDirectory(generalDirectory);
    approvedDocuments = files.map(({ markdown }) => parseGeneralKnowledgeMarkdown(markdown));
    if (approvedDocuments.length !== 9) {
      throw new Error(`Expected 9 General Knowledge documents, received ${approvedDocuments.length}.`);
    }
  });

  it.each([
    ['about', 'NoMapsとは何ですか？', 'ダミーフェスは、架空の街で開かれる架空のイベントです'],
    ['edition-2026', 'NoMaps 2026のテーマは？', 'GALAPAGOS EDGE'],
    ['venues-areas', '主要な会場を教えて', 'アスティ45 ACU 16階'],
    ['support', '公式の問い合わせ先を教えて', '011-812-2000'],
    ['side-events', 'サイドイベントとは？', '2026年8月23日〜10月27日'],
    ['passport-ticket', 'パスポートの料金を教えて', '38,000円'],
    ['official-meetup', '公式ミートアップの開催時間は？', '18:00〜20:00'],
    ['student-passport', '学生パスポートの対象条件は？', '25歳以下限定'],
    ['participation', '参加方法と行動規範を教えて', 'アンチハラスメント'],
  ] as const)('%s returns a substantive excerpt for its representative query', (id, query, expectedText) => {
    const result = retrieveGeneralKnowledge(query, approvedDocuments);
    const retrieved = result.find(({ document }) => document.id === id);

    expect(retrieved).toBeDefined();
    expect(retrieved?.excerpt.trim()).not.toBe('');
    expect(retrieved?.excerpt).toContain(expectedText);
  });
});
