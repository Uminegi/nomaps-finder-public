import { generateObject } from 'ai';
import { createOpenAI } from '@ai-sdk/openai';
import {
  ParsedUserQuerySchema,
  type ParsedUserQuery,
  DAYPART_TIME_RANGES,
} from '@nomaps/domain';
import {
  PROMPT_VERSION_QUERY_PARSER,
  buildQueryParserSystemPrompt,
  buildQueryParserUserPrompt,
  type QueryParserContext,
} from './prompts/event-query-parser-v1';

export interface QueryParserOptions {
  query: string;
  now?: Date;
  timeZone?: string;
  apiKey?: string;
  model?: string;
}

export interface QueryParserResult {
  parsed: ParsedUserQuery;
  prompt_version: string;
  provider: string;
  model: string;
  usage?: {
    promptTokens?: number;
    completionTokens?: number;
    reasoningTokens?: number;
    totalTokens?: number;
  };
  durationMs: number;
}

export interface QueryParserService {
  parse(options: QueryParserOptions): Promise<QueryParserResult>;
}

/**
 * Format date into YYYY-MM-DD string in specified timezone.
 */
export function formatTokyoDate(d: Date, timeZone = 'Asia/Tokyo'): string {
  const formatter = new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  });
  return formatter.format(d);
}

/**
 * Format date into HH:mm 24-hour string in specified timezone.
 */
export function formatTokyoTime(d: Date, timeZone = 'Asia/Tokyo'): string {
  const formatter = new Intl.DateTimeFormat('en-GB', {
    timeZone,
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  });
  return formatter.format(d);
}

/**
 * Get date parts, local time, and relative days in Asia/Tokyo.
 */
export function getQueryParserContext(now = new Date(), timeZone = 'Asia/Tokyo'): QueryParserContext {
  const todayDate = formatTokyoDate(now, timeZone);
  const nowLocalTime = formatTokyoTime(now, timeZone);

  // Tomorrow (+1 day)
  const tomorrow = new Date(now.getTime() + 24 * 60 * 60 * 1000);
  const tomorrowDate = formatTokyoDate(tomorrow, timeZone);

  // Yesterday (-1 day)
  const yesterday = new Date(now.getTime() - 24 * 60 * 60 * 1000);
  const yesterdayDate = formatTokyoDate(yesterday, timeZone);

  return {
    nowIso: now.toISOString(),
    nowLocalTime,
    timeZone,
    todayDate,
    tomorrowDate,
    yesterdayDate,
  };
}

/**
 * Safe fallback ParsedUserQuery when parser encounters an error.
 */
export function createFallbackParsedQuery(query: string): ParsedUserQuery {
  const trimmed = query.trim();
  return {
    intent: 'EVENT_DISCOVERY',
    topics: trimmed ? [trimmed] : [],
    categories: [],
    event_types: [],
    temporal: {
      has_explicit_constraint: false,
      target_dates: [],
      daypart: 'NONE',
      time_relation: 'NONE',
      time_window: null,
      allow_past: false,
      evidence: null,
    },
    participation: {
      is_free_required: false,
      evidence: null,
    },
    raw_query: query,
    fallback_used: true,
  };
}

export class OpenAIQueryParserService implements QueryParserService {
  private apiKey: string;
  private modelName: string;
  private openaiClient: ReturnType<typeof createOpenAI>;

  constructor(config?: { apiKey?: string; model?: string }) {
    const key = config?.apiKey || process.env.OPENAI_API_KEY;
    if (!key) {
      throw new Error('OPENAI_API_KEY is not set');
    }
    this.apiKey = key;
    this.modelName = config?.model || process.env.LLM_MODEL || 'gpt-5.6-terra';
    this.openaiClient = createOpenAI({ apiKey: this.apiKey });
  }

  async parse(options: QueryParserOptions): Promise<QueryParserResult> {
    const { query, now = new Date(), timeZone = 'Asia/Tokyo' } = options;
    const trimmed = query?.trim() ?? '';

    const startTime = Date.now();

    if (!trimmed) {
      return {
        parsed: createFallbackParsedQuery(''),
        prompt_version: PROMPT_VERSION_QUERY_PARSER,
        provider: 'openai',
        model: this.modelName,
        durationMs: Date.now() - startTime,
      };
    }

    const context = getQueryParserContext(now, timeZone);
    const systemPrompt = buildQueryParserSystemPrompt(context);
    const userPrompt = buildQueryParserUserPrompt(trimmed);

    try {
      const model = this.openaiClient(this.modelName);
      const result = await generateObject({
        model,
        schema: ParsedUserQuerySchema,
        system: systemPrompt,
        prompt: userPrompt,
        providerOptions: {
          openai: {
            reasoningEffort: 'none',
          },
        },
        maxRetries: 2,
      });

      const parsed = result.object;

      // Ensure raw_query is set
      parsed.raw_query = trimmed;
      parsed.fallback_used = false;

      // Deterministic daypart window normalization:
      // If daypart is set but time_window is not provided, fill from DAYPART_TIME_RANGES
      if (parsed.temporal && parsed.temporal.daypart !== 'NONE') {
        const defaultRange = DAYPART_TIME_RANGES[parsed.temporal.daypart];
        if (defaultRange) {
          if (!parsed.temporal.time_window) {
            parsed.temporal.time_window = { ...defaultRange };
          } else {
            if (!parsed.temporal.time_window.start_time) {
              parsed.temporal.time_window.start_time = defaultRange.start_time;
            }
            if (!parsed.temporal.time_window.end_time) {
              parsed.temporal.time_window.end_time = defaultRange.end_time;
            }
          }
          if (parsed.temporal.time_relation === 'NONE') {
            parsed.temporal.time_relation = 'OVERLAPS_WINDOW';
          }
          parsed.temporal.has_explicit_constraint = true;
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
        parsed,
        prompt_version: PROMPT_VERSION_QUERY_PARSER,
        provider: 'openai',
        model: this.modelName,
        usage,
        durationMs: Date.now() - startTime,
      };
    } catch (err) {
      // Fallback mechanism on parser failure
      console.warn('QueryParser execution failed, falling back to basic query:', (err as Error).message);
      return {
        parsed: createFallbackParsedQuery(trimmed),
        prompt_version: PROMPT_VERSION_QUERY_PARSER,
        provider: 'openai',
        model: this.modelName,
        durationMs: Date.now() - startTime,
      };
    }
  }
}

/**
 * Mock Query Parser for deterministic unit tests and offline workflows.
 */
export class MockQueryParserService implements QueryParserService {
  private customHandler?: (options: QueryParserOptions) => ParsedUserQuery;
  public callCount = 0;

  constructor(customHandler?: (options: QueryParserOptions) => ParsedUserQuery) {
    this.customHandler = customHandler;
  }

  async parse(options: QueryParserOptions): Promise<QueryParserResult> {
    this.callCount++;
    const { query, now = new Date(), timeZone = 'Asia/Tokyo' } = options;
    const startTime = Date.now();

    if (this.customHandler) {
      const parsed = this.customHandler(options);
      return {
        parsed,
        prompt_version: PROMPT_VERSION_QUERY_PARSER,
        provider: 'mock',
        model: 'mock-model',
        durationMs: Date.now() - startTime,
        usage: {
          promptTokens: 80,
          completionTokens: 40,
          reasoningTokens: 0,
          totalTokens: 120,
        },
      };
    }

    // Default mock behavior
    const context = getQueryParserContext(now, timeZone);
    const parsed = createFallbackParsedQuery(query);
    parsed.fallback_used = false;

    return {
      parsed,
      prompt_version: PROMPT_VERSION_QUERY_PARSER,
      provider: 'mock',
      model: 'mock-model',
      durationMs: Date.now() - startTime,
      usage: {
        promptTokens: 50,
        completionTokens: 25,
        totalTokens: 75,
      },
    };
  }
}
