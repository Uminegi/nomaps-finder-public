// packages/ai/src/index.ts
// AI adapter interface conforming to docs/architecture.md section 9
import type { CardViewModel, SearchQuery } from '@nomaps/domain';

export * from './hash';
export * from './prompts/event-metadata-v1';
export * from './prompts/event-metadata-v1-short-source';
export * from './validation';
export * from './generator';
export * from './embedding';
export * from './prompts/event-query-parser-v1';
export * from './query-parser';
export * from './provider-adapter';
export * from './prompts/event-recommendation-reason-v1';
export * from './recommendation-reason';
export * from './prompts/general-answer-v1';
export * from './general-answer';

export type LlmProvider = 'openai' | 'anthropic';
export type EmbeddingProviderName = 'openai';

export interface AiServiceConfig {
  llmProvider: LlmProvider;
  llmModel: string;
  apiKey?: string;
  embeddingProvider?: EmbeddingProviderName;
  embeddingModel?: string;
  embeddingDimensions?: number;
}

export interface GeneratedContent {
  summary: string;
  keywords: string[];
  event_types: string[];
}

export interface AiService {
  interpretQuery(userMessage: string, history?: string[]): Promise<SearchQuery>;
  generateRecommendationReason(event: CardViewModel, query: SearchQuery): Promise<string>;
  summarizeEvent(description: string, title: string): Promise<GeneratedContent>;
}

export const createAiService = (config: AiServiceConfig): AiService => {
  return {
    async interpretQuery(_userMessage: string) {
      return { requested_count: 5 };
    },
    async generateRecommendationReason(_event: CardViewModel, _query: SearchQuery) {
      return 'ご希望の条件に合うおすすめイベントです。';
    },
    async summarizeEvent(_description: string, _title: string) {
      return {
        summary: '事前要約プレースホルダー',
        keywords: ['NoMaps'],
        event_types: ['SESSION'],
      };
    },
  };
};
