import { generateObject } from 'ai';
import { z } from 'zod';
import { createLlmAdapter, type LlmAdapter } from './provider-adapter';
import {
  buildGeneralAnswerSystemPrompt,
  buildGeneralAnswerUserPrompt,
  type GeneralAnswerPromptDocument,
} from './prompts/general-answer-v1';

export const GENERAL_ANSWER_TIMEOUT_MS = 4000;
export const GENERAL_ANSWER_FALLBACK =
  '回答文を生成できませんでした。確認済みの公式情報を以下からご確認ください。';

export const GeneralAnswerOutputSchema = z.object({
  answer: z.string().trim().min(1).max(1200),
  citedDocumentIds: z.array(z.string().min(1).max(128)).min(1),
});
export type GeneralAnswerOutput = z.infer<typeof GeneralAnswerOutputSchema>;

export interface GeneralAnswerInput {
  question: string;
  documents: GeneralAnswerPromptDocument[];
  timeoutMs?: number;
}

export interface GeneralAnswerResult {
  status: 'ANSWER' | 'FALLBACK';
  answer: string;
  citedDocumentIds: string[];
  timedOut: boolean;
  durationMs: number;
  provider: string;
  model: string;
}

export interface GeneralAnswerService {
  generateAnswer(input: GeneralAnswerInput): Promise<GeneralAnswerResult>;
}

export interface GeneralAnswerGeneratorResult {
  object: unknown;
}

export type GeneralAnswerGenerator = (options: {
  adapter: LlmAdapter;
  system: string;
  prompt: string;
  abortSignal: AbortSignal;
}) => Promise<GeneralAnswerGeneratorResult>;

const defaultGenerator: GeneralAnswerGenerator = async ({ adapter, system, prompt, abortSignal }) => {
  const result = await generateObject({
    model: adapter.getModel(),
    schema: GeneralAnswerOutputSchema,
    system,
    prompt,
    abortSignal,
    providerOptions: adapter.getProviderOptions?.(),
    maxRetries: 1,
  });
  return { object: result.object };
};

export interface GeneralAnswerServiceConfig {
  adapter?: LlmAdapter;
  generator?: GeneralAnswerGenerator;
}

function fallback(
  startTime: number,
  adapter: LlmAdapter,
  timedOut: boolean
): GeneralAnswerResult {
  return {
    status: 'FALLBACK',
    answer: GENERAL_ANSWER_FALLBACK,
    citedDocumentIds: [],
    timedOut,
    durationMs: Date.now() - startTime,
    provider: adapter.provider,
    model: adapter.model,
  };
}

export class DefaultGeneralAnswerService implements GeneralAnswerService {
  private readonly adapter: LlmAdapter;
  private readonly generator: GeneralAnswerGenerator;

  constructor(config: GeneralAnswerServiceConfig = {}) {
    this.adapter = config.adapter ?? createLlmAdapter();
    this.generator = config.generator ?? defaultGenerator;
  }

  async generateAnswer(input: GeneralAnswerInput): Promise<GeneralAnswerResult> {
    const startTime = Date.now();
    const question = input.question.trim();
    if (
      !question ||
      input.documents.length === 0 ||
      input.documents.some(({ document }) => document.status !== 'APPROVED')
    ) {
      return fallback(startTime, this.adapter, false);
    }

    const allowedIds = new Set(input.documents.map(({ document }) => document.id));
    const system = buildGeneralAnswerSystemPrompt();
    const prompt = buildGeneralAnswerUserPrompt(question, input.documents);
    const abortController = new AbortController();
    const timeoutMs = input.timeoutMs ?? GENERAL_ANSWER_TIMEOUT_MS;
    let timeoutHandle: ReturnType<typeof setTimeout> | undefined;

    try {
      const timeoutPromise = new Promise<never>((_, reject) => {
        timeoutHandle = setTimeout(() => {
          abortController.abort();
          const error = new Error('General answer generation timed out');
          error.name = 'AbortError';
          reject(error);
        }, timeoutMs);
      });
      const generated = await Promise.race([
        this.generator({
          adapter: this.adapter,
          system,
          prompt,
          abortSignal: abortController.signal,
        }),
        timeoutPromise,
      ]);
      if (timeoutHandle) clearTimeout(timeoutHandle);

      const parsed = GeneralAnswerOutputSchema.safeParse(generated.object);
      if (!parsed.success) return fallback(startTime, this.adapter, false);
      if (/(?:https?:\/\/|www\.)/iu.test(parsed.data.answer)) {
        return fallback(startTime, this.adapter, false);
      }

      const citedDocumentIds = Array.from(new Set(parsed.data.citedDocumentIds));
      if (citedDocumentIds.some((id) => !allowedIds.has(id))) {
        return fallback(startTime, this.adapter, false);
      }

      return {
        status: 'ANSWER',
        answer: parsed.data.answer,
        citedDocumentIds,
        timedOut: false,
        durationMs: Date.now() - startTime,
        provider: this.adapter.provider,
        model: this.adapter.model,
      };
    } catch (error) {
      if (timeoutHandle) clearTimeout(timeoutHandle);
      const timedOut = abortController.signal.aborted || (error as Error)?.name === 'AbortError';
      return fallback(startTime, this.adapter, timedOut);
    }
  }
}

export function createGeneralAnswerService(
  config: GeneralAnswerServiceConfig = {}
): GeneralAnswerService {
  return new DefaultGeneralAnswerService(config);
}
