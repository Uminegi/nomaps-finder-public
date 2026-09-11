import { describe, expect, it, vi } from 'vitest';
import type { GeneralKnowledgeDocument } from '@nomaps/domain';
import { runGeneralQaFlow } from '@nomaps/search';

function approved(overrides: Partial<GeneralKnowledgeDocument> = {}): GeneralKnowledgeDocument {
  return {
    id: 'ticket-mock',
    category: 'ticket',
    editionYear: 2026,
    title: 'Ticket mock',
    content: 'テスト専用のチケット資料です。',
    sources: ['https://no-maps.jp/mock/ticket'],
    checkedAt: '2026-09-01T00:00:00+09:00',
    status: 'APPROVED',
    contentHash: 'a'.repeat(64),
    version: 1,
    dependentRuleIds: [],
    ...overrides,
  };
}

describe('General Q&A flow', () => {
  it('short-circuits Event Detail references before retrieval and answer generation', async () => {
    const loadApprovedDocuments = vi.fn(async () => [approved()]);
    const generateAnswer = vi.fn();
    const result = await runGeneralQaFlow('前の2番はどこ？', 'turn-1', {
      loadApprovedDocuments,
      generateAnswer,
    });
    expect(result.status).toBe('EVENT_DETAIL_UNSUPPORTED');
    expect(result.contextEffect).toBe('PRESERVE');
    expect(loadApprovedDocuments).not.toHaveBeenCalled();
    expect(generateAnswer).not.toHaveBeenCalled();
  });

  it('blocks ordinal-reference discovery before Event Search or General Knowledge retrieval', async () => {
    const loadApprovedDocuments = vi.fn(async () => [approved()]);
    const generateAnswer = vi.fn();
    const result = await runGeneralQaFlow('前の2番に近いイベントを探して', 'turn-ordinal', {
      loadApprovedDocuments,
      generateAnswer,
    });
    expect(result.status).toBe('EVENT_DETAIL_UNSUPPORTED');
    expect(result.answer).toContain('イベントを指定した詳しい質問には現在対応していません');
    expect(result.contextEffect).toBe('PRESERVE');
    expect(loadApprovedDocuments).not.toHaveBeenCalled();
    expect(generateAnswer).not.toHaveBeenCalled();
  });

  it('does not call the answer provider when deterministic retrieval finds no source', async () => {
    const generateAnswer = vi.fn();
    const result = await runGeneralQaFlow('今日の天気は？', 'turn-2', {
      loadApprovedDocuments: vi.fn(async () => [approved()]),
      generateAnswer,
    });
    expect(result.status).toBe('GENERAL_NO_SOURCE');
    expect(result.sources).toEqual([]);
    expect(result.contextEffect).toBe('PRESERVE');
    expect(generateAnswer).not.toHaveBeenCalled();
  });

  it('returns only managed sources cited by a grounded answer', async () => {
    const result = await runGeneralQaFlow('パスポートとは？', 'turn-3', {
      loadApprovedDocuments: vi.fn(async () => [
        approved({
          sources: [
            'https://no-maps.jp/mock/ticket',
            'https://invented.example/not-managed',
          ],
        }),
      ]),
      generateAnswer: vi.fn(async () => ({
        status: 'ANSWER',
        answer: '管理済み資料に基づく回答です。',
        citedDocumentIds: ['ticket-mock'],
        timedOut: false,
        durationMs: 1,
        provider: 'mock',
        model: 'mock',
      })),
    });
    expect(result.status).toBe('GENERAL_ANSWER');
    expect(result.sources).toEqual([
      { title: 'Ticket mock', url: 'https://no-maps.jp/mock/ticket' },
    ]);
  });

  it('returns a safe source-linked fallback when answer generation fails', async () => {
    const result = await runGeneralQaFlow('パスポートとは？', 'turn-4', {
      loadApprovedDocuments: vi.fn(async () => [approved()]),
      generateAnswer: vi.fn(async () => { throw new Error('provider unavailable'); }),
    });
    expect(result.status).toBe('GENERAL_FALLBACK');
    expect(result.answer).toContain('回答文を生成できませんでした');
    expect(result.sources).toHaveLength(1);
    expect(result.contextEffect).toBe('PRESERVE');
  });
});
