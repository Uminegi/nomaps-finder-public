// packages/ai/src/index.ts
// AI adapter interface conforming to docs/architecture.md section 9
import type { CardViewModel, SearchQuery } from '@nomaps/domain';

export type LlmProvider = 'openai' | 'anthropic';
export type EmbeddingProvider = 'openai';

export interface AiServiceConfig {
  llmProvider: LlmProvider;
  llmModel: string;
  apiKey?: string;
  embeddingProvider?: EmbeddingProvider;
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
  // Pure adapter placeholder conforming to architecture.
  // Real API calls will be wired up via Vercel AI SDK adapters when authorized.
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

