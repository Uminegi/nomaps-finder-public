// packages/ai/src/recommendation-reason.ts
import { generateObject } from 'ai';
import { z } from 'zod';
import type { PublishedEvent, ParsedUserQuery } from '@nomaps/domain';
import {
  PROMPT_VERSION_RECOMMENDATION_REASON,
  buildRecommendationReasonSystemPrompt,
  buildRecommendationReasonUserPrompt,
} from './prompts/event-recommendation-reason-v1';
import { createLlmAdapter, type LlmAdapter } from './provider-adapter';

/**
 * Fixed limit of top events for recommendation reason generation in v1.
 */
export const RECOMMENDATION_REASON_LIMIT = 3;

/**
 * Default timeout for recommendation reason generation in milliseconds.
 */
export const RECOMMENDATION_REASON_TIMEOUT_MS = 3500;

export const RecommendationItemSchema = z.object({
  eventId: z.string().describe('Target event identifier matching one of the candidate event IDs'),
  reason: z.string().describe('Short 1-2 sentence explanation in Japanese why this event matches the query'),
});

export const RecommendationReasonsOutputSchema = z.object({
  recommendations: z.array(RecommendationItemSchema),
});

export type RecommendationReasonsOutput = z.infer<typeof RecommendationReasonsOutputSchema>;

export interface RecommendationReasonInput {
  query: string;
  events: PublishedEvent[];
  parsedQuery?: ParsedUserQuery;
  timeoutMs?: number;
}

export interface RecommendationReasonResult {
  reasons: Map<string, string>;
  usage?: {
    promptTokens?: number;
    completionTokens?: number;
    reasoningTokens?: number;
    totalTokens?: number;
  };
  durationMs: number;
  timedOut: boolean;
  model: string;
  provider: string;
}

export interface RecommendationReasonService {
  generateReasons(input: RecommendationReasonInput): Promise<RecommendationReasonResult>;
}

export interface RecommendationReasonServiceConfig {
  adapter?: LlmAdapter;
}

export class DefaultRecommendationReasonService implements RecommendationReasonService {
  private adapter: LlmAdapter;

  constructor(config: RecommendationReasonServiceConfig = {}) {
    this.adapter = config.adapter || createLlmAdapter();
  }

  async generateReasons(input: RecommendationReasonInput): Promise<RecommendationReasonResult> {
    const { query, events, parsedQuery, timeoutMs = RECOMMENDATION_REASON_TIMEOUT_MS } = input;
    const startTime = Date.now();

    // Limit candidate events to top RECOMMENDATION_REASON_LIMIT
    const targetEvents = events.slice(0, RECOMMENDATION_REASON_LIMIT);

    if (targetEvents.length === 0 || !query.trim()) {
      return {
        reasons: new Map(),
        durationMs: Date.now() - startTime,
        timedOut: false,
        model: this.adapter.model,
        provider: this.adapter.provider,
      };
    }

    const candidateIds = new Set(targetEvents.map((e) => e.event_id));
    const promptItems = targetEvents.map((event, idx) => ({ event, ordinal: idx + 1 }));

    const systemPrompt = buildRecommendationReasonSystemPrompt();
    const userPrompt = buildRecommendationReasonUserPrompt(query, promptItems, parsedQuery);

    const abortController = new AbortController();
    const timeoutHandle = setTimeout(() => {
      abortController.abort();
    }, timeoutMs);

    let timedOut = false;

    try {
      const model = this.adapter.getModel();
      const providerOptions = this.adapter.getProviderOptions ? this.adapter.getProviderOptions() : undefined;

      const result = await generateObject({
        model,
        schema: RecommendationReasonsOutputSchema,
        system: systemPrompt,
        prompt: userPrompt,
        abortSignal: abortController.signal,
        providerOptions,
        maxRetries: 1,
      });

      clearTimeout(timeoutHandle);

      // Validate and collect reasons
      // - unknown ID: discard
      // - duplicate ID: keep first occurrence only
      // - missing ID: omit from map (results in recommendation_reason = null)
      const reasons = new Map<string, string>();
      for (const item of result.object.recommendations) {
        const eventId = item.eventId?.trim();
        const reason = item.reason?.trim();

        if (!eventId || !candidateIds.has(eventId)) {
          // Unknown or invalid event ID, safely discard
          continue;
        }

        if (reasons.has(eventId)) {
          // Duplicate event ID, safely ignore subsequent
          continue;
        }

        if (reason) {
          reasons.set(eventId, reason);
        }
      }

      const usage = result.usage
        ? {
            promptTokens: (result.usage as any).promptTokens,
            completionTokens: (result.usage as any).completionTokens,
            reasoningTokens: (result.usage as any).reasoningTokens,
            totalTokens: (result.usage as any).totalTokens,
          }
        : undefined;

      return {
        reasons,
        usage,
        durationMs: Date.now() - startTime,
        timedOut: false,
        model: this.adapter.model,
        provider: this.adapter.provider,
      };
    } catch (err: any) {
      clearTimeout(timeoutHandle);

      if (abortController.signal.aborted || err?.name === 'AbortError') {
        timedOut = true;
        console.warn(`[RecommendationReason Timeout] Generation cancelled after ${timeoutMs}ms`);
      } else {
        console.warn('[RecommendationReason Error] Failed to generate recommendation reasons:', err?.message || err);
      }

      // Safe fallback: never fail search if recommendation reasons fail
      return {
        reasons: new Map(),
        durationMs: Date.now() - startTime,
        timedOut,
        model: this.adapter.model,
        provider: this.adapter.provider,
      };
    }
  }
}

/**
 * Factory function creating default RecommendationReasonService.
 */
export function createRecommendationReasonService(
  config: RecommendationReasonServiceConfig = {}
): RecommendationReasonService {
  return new DefaultRecommendationReasonService(config);
}
