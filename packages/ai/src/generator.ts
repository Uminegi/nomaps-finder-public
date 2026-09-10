import { generateObject } from 'ai';
import { createOpenAI } from '@ai-sdk/openai';
import type { EventGenerationInput } from './hash';
import {
  GeneratedMetadataOutputSchema,
  type GeneratedMetadataOutput,
} from './validation';
import {
  PROMPT_VERSION,
  buildSystemPrompt,
  buildUserPrompt,
} from './prompts/event-metadata-v1';
import {
  PROMPT_VERSION_SHORT_SOURCE,
  buildShortSourceSystemPrompt,
  buildShortSourceUserPrompt,
} from './prompts/event-metadata-v1-short-source';

export interface EventGenerationResult {
  metadata: GeneratedMetadataOutput;
  prompt_version: string;
  provider: string;
  model: string;
  usage?: {
    promptTokens?: number;
    completionTokens?: number;
    reasoningTokens?: number;
    totalTokens?: number;
  };
}

export interface EventGenerationOptions {
  promptVariant?: 'default' | 'short-source';
}

export interface EventMetadataGenerator {
  generate(input: EventGenerationInput, options?: EventGenerationOptions): Promise<EventGenerationResult>;
}

export interface OpenAIEventMetadataGeneratorConfig {
  apiKey?: string;
  model?: string;
}

export class OpenAIEventMetadataGenerator implements EventMetadataGenerator {
  private apiKey: string;
  private modelName: string;
  private openaiClient: ReturnType<typeof createOpenAI>;

  constructor(config?: OpenAIEventMetadataGeneratorConfig) {
    const key = config?.apiKey || process.env.OPENAI_API_KEY;
    if (!key) {
      throw new Error('OPENAI_API_KEY is not set');
    }
    this.apiKey = key;
    this.modelName = config?.model || process.env.LLM_MODEL || 'gpt-5.6-terra';
    this.openaiClient = createOpenAI({ apiKey: this.apiKey });
  }

  async generate(
    input: EventGenerationInput,
    options?: EventGenerationOptions
  ): Promise<EventGenerationResult> {
    const model = this.openaiClient(this.modelName);

    const isShort = options?.promptVariant === 'short-source';
    const systemPrompt = isShort ? buildShortSourceSystemPrompt() : buildSystemPrompt();
    const userPrompt = isShort ? buildShortSourceUserPrompt(input) : buildUserPrompt(input);
    const promptVersion = isShort ? PROMPT_VERSION_SHORT_SOURCE : PROMPT_VERSION;

    const result = await generateObject({
      model,
      schema: GeneratedMetadataOutputSchema,
      system: systemPrompt,
      prompt: userPrompt,
      providerOptions: {
        openai: {
          reasoningEffort: 'none',
        },
      },
      maxRetries: 2,
    });

    const usage = result.usage
      ? {
          promptTokens: (result.usage as any).promptTokens,
          completionTokens: (result.usage as any).completionTokens,
          reasoningTokens: (result.usage as any).reasoningTokens,
          totalTokens: (result.usage as any).totalTokens,
        }
      : undefined;

    return {
      metadata: result.object,
      prompt_version: promptVersion,
      provider: 'openai',
      model: this.modelName,
      usage,
    };
  }
}

/**
 * Mock generator for offline unit testing without external API calls.
 */
export class MockEventMetadataGenerator implements EventMetadataGenerator {
  private cannedResult?: (input: EventGenerationInput) => GeneratedMetadataOutput;
  public callCount = 0;
  public lastInput?: EventGenerationInput;

  constructor(
    customHandler?: (input: EventGenerationInput) => GeneratedMetadataOutput
  ) {
    this.cannedResult = customHandler;
  }

  async generate(
    input: EventGenerationInput,
    options?: EventGenerationOptions
  ): Promise<EventGenerationResult> {
    this.callCount++;
    this.lastInput = input;

    const isShort = options?.promptVariant === 'short-source';
    const promptVersion = isShort ? PROMPT_VERSION_SHORT_SOURCE : PROMPT_VERSION;

    const metadata: GeneratedMetadataOutput = this.cannedResult
      ? this.cannedResult(input)
      : {
          summary: `${input.title}に関するセッションです。北海道の産学官連携と最新技術の活用法を議論します。`,
          keywords: ['NoMaps2026', 'イノベーション', '産学連携'],
          event_types: ['SESSION'],
        };

    return {
      metadata,
      prompt_version: promptVersion,
      provider: 'mock',
      model: 'mock-model',
      usage: {
        promptTokens: 100,
        completionTokens: 50,
        reasoningTokens: 0,
        totalTokens: 150,
      },
    };
  }
}
