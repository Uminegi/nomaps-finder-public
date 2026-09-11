import type {
  GeneralKnowledgeCategory,
  GeneralKnowledgeDocument,
} from '@nomaps/domain';

export interface RetrievedGeneralKnowledgeDocument {
  document: GeneralKnowledgeDocument;
  score: number;
  excerpt: string;
}

const TOPIC_ALIASES: Record<GeneralKnowledgeCategory, string[]> = {
  about: ['nomaps', 'ノーマップス', 'どんなイベント', '概要'],
  edition: ['2026', '開催期間', 'いつ開催', '日程', '会期'],
  ticket: ['パスポート', 'passport', 'チケット', 'ticket', '券種'],
  official_meetup: ['official meetup', 'オフィシャルミートアップ', 'meetup', 'ミートアップ'],
  student_passport: ['学生パスポート', 'student passport', '学生', '高校生'],
  side_events: ['side events', 'side event', 'サイドイベント'],
  participation: ['参加方法', '参加する', '申し込み', '申込', '登録'],
  venues: ['会場', 'エリア', '開催場所', 'どこで開催'],
  support: ['問い合わせ', '返金', '決済', '変更', 'サポート', '窓口'],
};

function normalize(value: string): string {
  return value.normalize('NFKC').toLocaleLowerCase('ja-JP').replace(/\s+/g, ' ').trim();
}

function splitSections(content: string): string[] {
  const sections = content.split(/(?=^#{1,3}\s+)/m).map((part) => part.trim()).filter(Boolean);
  return sections.length > 0 ? sections : [content];
}

function selectExcerpt(document: GeneralKnowledgeDocument, normalizedQuery: string): string {
  const aliases = TOPIC_ALIASES[document.category].map(normalize);
  const sections = splitSections(document.content);
  const ranked = sections
    .map((section, index) => {
      const normalizedSection = normalize(section);
      const score = aliases.reduce(
        (sum, alias) => sum + (normalizedQuery.includes(alias) && normalizedSection.includes(alias) ? 1 : 0),
        0
      );
      return { section, score, index };
    })
    .sort((a, b) => b.score - a.score || a.index - b.index);
  return ranked[0]?.section ?? document.content;
}

/** Lightweight retrieval over a deliberately small, approved document set. */
export function retrieveGeneralKnowledge(
  query: string,
  documents: GeneralKnowledgeDocument[],
  limit = 3
): RetrievedGeneralKnowledgeDocument[] {
  const normalizedQuery = normalize(query);
  if (!normalizedQuery) return [];

  return documents
    .filter((document) => document.status === 'APPROVED')
    .map((document) => {
      const title = normalize(document.title);
      const category = normalize(document.category.replace(/_/g, ' '));
      const aliases = TOPIC_ALIASES[document.category].map(normalize);
      let score = title && normalizedQuery.includes(title) ? 8 : 0;
      if (category && normalizedQuery.includes(category)) score += 4;
      for (const alias of aliases) {
        if (normalizedQuery.includes(alias)) score += alias.length >= 4 ? 4 : 2;
      }
      return {
        document,
        score,
        excerpt: selectExcerpt(document, normalizedQuery),
      };
    })
    .filter((result) => result.score > 0)
    .sort((a, b) => b.score - a.score || a.document.id.localeCompare(b.document.id))
    .slice(0, Math.max(0, limit));
}

export { TOPIC_ALIASES };
