import type { GeneralAnswerResult } from '@nomaps/ai';
import {
  EVENT_DETAIL_UNSUPPORTED_MESSAGE,
  isEventDetailReferenceQuery,
  isManagedGeneralSourceUrl,
  type GeneralKnowledgeDocument,
  type GeneralQaResponse,
  type GeneralSource,
} from '@nomaps/domain';
import { retrieveGeneralKnowledge } from './general-knowledge-retrieval';

export interface GeneralQaFlowDependencies {
  loadApprovedDocuments(): Promise<GeneralKnowledgeDocument[]>;
  generateAnswer(input: {
    question: string;
    documents: Array<{ document: GeneralKnowledgeDocument; excerpt: string }>;
  }): Promise<GeneralAnswerResult>;
}

function buildManagedSources(
  documents: GeneralKnowledgeDocument[],
  includedDocumentIds: Set<string>
): GeneralSource[] {
  const sources: GeneralSource[] = [];
  const seen = new Set<string>();
  for (const document of documents) {
    if (!includedDocumentIds.has(document.id)) continue;
    for (const url of document.sources) {
      if (!isManagedGeneralSourceUrl(url)) continue;
      const key = `${document.title}\u0000${url}`;
      if (seen.has(key)) continue;
      seen.add(key);
      sources.push({ title: document.title, url });
    }
  }
  return sources;
}

/** Purely orchestrates the grounded General Q&A path; all I/O and generation are injectable. */
export async function runGeneralQaFlow(
  query: string,
  turnId: string,
  dependencies: GeneralQaFlowDependencies
): Promise<GeneralQaResponse> {
  if (isEventDetailReferenceQuery(query)) {
    return {
      status: 'EVENT_DETAIL_UNSUPPORTED',
      intent: 'EVENT_DETAIL_REFERENCE',
      answer: EVENT_DETAIL_UNSUPPORTED_MESSAGE,
      sources: [],
      turnId,
      contextEffect: 'PRESERVE',
    };
  }

  const approvedDocuments = await dependencies.loadApprovedDocuments();
  const retrieved = retrieveGeneralKnowledge(query, approvedDocuments);
  if (retrieved.length === 0) {
    return {
      status: 'GENERAL_NO_SOURCE',
      intent: 'GENERAL_INFORMATION',
      answer: '確認済みのGeneral Knowledgeに、この質問へ回答できる情報がありません。',
      sources: [],
      turnId,
      contextEffect: 'PRESERVE',
    };
  }

  let generated: GeneralAnswerResult;
  try {
    generated = await dependencies.generateAnswer({
      question: query,
      documents: retrieved.map(({ document, excerpt }) => ({ document, excerpt })),
    });
  } catch {
    generated = {
      status: 'FALLBACK',
      answer: '回答文を生成できませんでした。確認済みの公式情報を以下からご確認ください。',
      citedDocumentIds: [],
      timedOut: false,
      durationMs: 0,
      provider: 'unavailable',
      model: 'unavailable',
    };
  }

  const includedIds = new Set(
    generated.status === 'ANSWER'
      ? generated.citedDocumentIds
      : retrieved.map(({ document }) => document.id)
  );
  const sources = buildManagedSources(
    retrieved.map(({ document }) => document),
    includedIds
  );

  return {
    status: generated.status === 'ANSWER' ? 'GENERAL_ANSWER' : 'GENERAL_FALLBACK',
    intent: 'GENERAL_INFORMATION',
    answer: generated.answer,
    sources,
    turnId,
    contextEffect: 'PRESERVE',
  };
}

