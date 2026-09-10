import { embed, embedMany } from 'ai';
import { createOpenAI } from '@ai-sdk/openai';

export interface EmbeddingResult {
  embedding: number[];
  tokens?: number;
}

export interface BatchEmbeddingResult {
  embeddings: number[][];
  tokens?: number;
}

/**
 * Provider-agnostic embedding abstraction.
 * Independent from LLM generator interface.
 */
export interface EmbeddingProvider {
  readonly provider: string;
  readonly model: string;
  readonly dimensions: number;
  embed(text: string): Promise<EmbeddingResult>;
  embedMany(texts: string[]): Promise<BatchEmbeddingResult>;
}

export interface OpenAiEmbeddingConfig {
  apiKey?: string;
  model?: string;
  dimensions?: number;
}

/**
 * Creates an OpenAI embedding provider using Vercel AI SDK.
 */
export function createOpenAiEmbeddingProvider(config: OpenAiEmbeddingConfig = {}): EmbeddingProvider {
  const modelName = config.model || 'text-embedding-3-small';
  const dimensions = config.dimensions || 1536;

  const openaiClient = createOpenAI({
    apiKey: config.apiKey || process.env.OPENAI_API_KEY,
  });

  const embeddingModel = openaiClient.embedding(modelName);

  return {
    provider: 'openai',
    model: modelName,
    dimensions,

    async embed(text: string): Promise<EmbeddingResult> {
      const result = await embed({
        model: embeddingModel,
        value: text,
      });

      return {
        embedding: result.embedding,
        tokens: result.usage?.tokens,
      };
    },

    async embedMany(texts: string[]): Promise<BatchEmbeddingResult> {
      if (texts.length === 0) {
        return { embeddings: [], tokens: 0 };
      }

      const result = await embedMany({
        model: embeddingModel,
        values: texts,
      });

      return {
        embeddings: result.embeddings,
        tokens: result.usage?.tokens,
      };
    },
  };
}

export interface MockEmbeddingOptions {
  provider?: string;
  model?: string;
  dimensions?: number;
  shouldThrow?: boolean;
  fixedEmbedding?: number[];
}

/**
 * Mock embedding provider for offline/idempotency tests.
 */
export function createMockEmbeddingProvider(options: MockEmbeddingOptions = {}): EmbeddingProvider & {
  getCallCount(): number;
  resetCallCount(): void;
} {
  const provider = options.provider || 'mock';
  const model = options.model || 'mock-embedding';
  const dimensions = options.dimensions || 1536;
  let callCount = 0;

  return {
    provider,
    model,
    dimensions,

    getCallCount() {
      return callCount;
    },

    resetCallCount() {
      callCount = 0;
    },

    async embed(text: string): Promise<EmbeddingResult> {
      callCount++;
      if (options.shouldThrow) {
        throw new Error('MockEmbeddingProvider: intentional throw on embed()');
      }
      const vec = options.fixedEmbedding || new Array(dimensions).fill(0.01);
      return {
        embedding: [...vec],
        tokens: Math.ceil(text.length / 4),
      };
    },

    async embedMany(texts: string[]): Promise<BatchEmbeddingResult> {
      callCount++;
      if (options.shouldThrow) {
        throw new Error('MockEmbeddingProvider: intentional throw on embedMany()');
      }
      const vec = options.fixedEmbedding || new Array(dimensions).fill(0.01);
      return {
        embeddings: texts.map(() => [...vec]),
        tokens: texts.reduce((acc, t) => acc + Math.ceil(t.length / 4), 0),
      };
    },
  };
}
