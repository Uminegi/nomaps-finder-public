// packages/ai/src/provider-adapter.ts
import { createOpenAI } from '@ai-sdk/openai';
import type { LlmProvider } from './index';

export interface LlmAdapter {
  readonly provider: string;
  readonly model: string;
  getModel(): any;
  getProviderOptions?(): Record<string, any>;
}

export interface OpenAiLlmAdapterConfig {
  apiKey?: string;
  model?: string;
}

/**
 * Creates an OpenAI LLM adapter conforming to packages/ai provider abstraction.
 * Encapsulates OpenAI-specific provider options such as reasoningEffort: 'none'.
 */
export function createOpenAiLlmAdapter(config: OpenAiLlmAdapterConfig = {}): LlmAdapter {
  const provider = 'openai';
  const modelName = config.model || process.env.LLM_MODEL || 'gpt-5.6-terra';
  const apiKey = config.apiKey || process.env.OPENAI_API_KEY;

  if (!apiKey) {
    throw new Error('OPENAI_API_KEY is not set');
  }

  const client = createOpenAI({ apiKey });

  return {
    provider,
    model: modelName,
    getModel: () => client(modelName),
    getProviderOptions: () => ({
      openai: {
        reasoningEffort: 'none',
      },
    }),
  };
}

export interface LlmAdapterConfig {
  provider?: LlmProvider;
  model?: string;
  apiKey?: string;
}

/**
 * Factory function creating generic LLM adapter based on environment / config.
 * Reuses existing LLM_PROVIDER and LLM_MODEL configurations.
 */
export function createLlmAdapter(config: LlmAdapterConfig = {}): LlmAdapter {
  const providerName = config.provider || (process.env.LLM_PROVIDER as LlmProvider) || 'openai';

  if (providerName === 'openai') {
    return createOpenAiLlmAdapter(config);
  }

  if (providerName === 'anthropic') {
    throw new Error('Anthropic LLM adapter is not yet implemented in v1');
  }

  throw new Error(`Unsupported LLM_PROVIDER: ${providerName}`);
}

/**
 * Mock LLM adapter for offline unit testing without external API calls.
 */
export class MockLlmAdapter implements LlmAdapter {
  readonly provider = 'mock';
  readonly model = 'mock-model';
  private mockModel: any;

  constructor(mockModel: any = {}) {
    this.mockModel = mockModel;
  }

  getModel(): any {
    return this.mockModel;
  }

  getProviderOptions(): Record<string, any> {
    return {};
  }
}
