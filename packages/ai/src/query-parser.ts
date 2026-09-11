import { generateObject } from 'ai';
import { createOpenAI } from '@ai-sdk/openai';
import {
  ParsedUserQuerySchema,
  type ParsedUserQuery,
  type ParsedTemporalConstraint,
  DAYPART_TIME_RANGES,
  QueryInterpretationOperationSchema,
  type QueryInterpretationOperation,
  type ActiveSearchContext,
  type ContextAction,
  type CategoryConstraint,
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
  context?: ActiveSearchContext;
}

export interface QueryParserResult {
  parsed: ParsedUserQuery;
  operation?: QueryInterpretationOperation;
  effectiveQueryText: string;
  scopeEventIds?: string[];
  contextAction?: ContextAction;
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

/**
 * Normalizes daypart time windows deterministically.
 */
export function normalizeDaypartWindow(temporal: ParsedTemporalConstraint | null | undefined): void {
  if (temporal && temporal.daypart !== 'NONE') {
    const defaultRange = DAYPART_TIME_RANGES[temporal.daypart];
    if (defaultRange) {
      if (!temporal.time_window) {
        temporal.time_window = { ...defaultRange };
      } else {
        if (!temporal.time_window.start_time) {
          temporal.time_window.start_time = defaultRange.start_time;
        }
        if (!temporal.time_window.end_time) {
          temporal.time_window.end_time = defaultRange.end_time;
        }
      }
      if (temporal.time_relation === 'NONE') {
        temporal.time_relation = 'OVERLAPS_WINDOW';
      }
      temporal.has_explicit_constraint = true;
    }
  }
}

/**
 * Some official-category queries are also explicit topical searches. The LLM may
 * represent "スポーツイベント" only as a SPORTS preference and omit topics,
 * which would incorrectly route the query through broad discovery. Restore the
 * user-visible topical term deterministically without changing category strength.
 */
function inferDeterministicCategoryTopics(categories: CategoryConstraint[]): string[] {
  return categories.some((category) => category.value === 'SPORTS') ? ['スポーツ'] : [];
}

export function ensureDeterministicTopicalTerms(parsed: ParsedUserQuery): void {
  const existing = new Set(parsed.topics.map((topic) => topic.toLocaleLowerCase('ja-JP')));
  for (const topic of inferDeterministicCategoryTopics(parsed.categories)) {
    const normalized = topic.toLocaleLowerCase('ja-JP');
    if (!existing.has(normalized)) {
      parsed.topics.push(topic);
      existing.add(normalized);
    }
  }
}

/**
 * Deterministic Context Merger.
 * Merges previous ActiveSearchContext with LLM-extracted operations.
 * Guarantees zero silent context loss.
 */
export function mergeContextDeterministically(
  prevContext: ActiveSearchContext | undefined,
  operation: QueryInterpretationOperation,
  rawQuery: string
): {
  mergedParsedQuery: ParsedUserQuery;
  scopeEventIds?: string[];
  effectiveQueryText: string;
} {
  const trimmed = rawQuery.trim();

  // 1. If no previous context or action is NEW_SEARCH: fresh search
  if (!prevContext || operation.context_action === 'NEW_SEARCH') {
    const freshQuery: ParsedUserQuery = {
      intent: operation.current_intent,
      topics: operation.current_topics,
      categories: operation.current_categories,
      event_types: operation.current_event_types,
      temporal: operation.current_temporal ?? {
        has_explicit_constraint: false,
        target_dates: [],
        daypart: 'NONE',
        time_relation: 'NONE',
        time_window: null,
        allow_past: false,
        evidence: null,
      },
      participation: operation.current_participation ?? {
        is_free_required: false,
        evidence: null,
      },
      raw_query: trimmed,
      fallback_used: false,
    };
    normalizeDaypartWindow(freshQuery.temporal);
    ensureDeterministicTopicalTerms(freshQuery);
    return {
      mergedParsedQuery: freshQuery,
      scopeEventIds: undefined,
      effectiveQueryText:
        freshQuery.topics.length > 0 &&
        !trimmed.toLowerCase().includes(freshQuery.topics[0].toLowerCase())
          ? `${freshQuery.topics.join(' ')} ${trimmed}`.trim()
          : trimmed,
    };
  }

  // 2. If AMBIGUOUS_FOLLOW_UP: preserve previous parsedQuery, no scope, return with current rawQuery
  if (operation.context_action === 'AMBIGUOUS_FOLLOW_UP') {
    return {
      mergedParsedQuery: {
        ...prevContext.parsedQuery,
        raw_query: trimmed,
      },
      scopeEventIds: undefined,
      effectiveQueryText: trimmed,
    };
  }

  // 3. Start with clone of previous parsedQuery
  const base: ParsedUserQuery = structuredClone(prevContext.parsedQuery);
  base.raw_query = trimmed;
  base.intent = operation.current_intent;
  ensureDeterministicTopicalTerms(base);

  // Handle CLEAR_CONSTRAINTS
  if (operation.context_action === 'CLEAR_CONSTRAINTS' || operation.clear_targets.length > 0) {
    for (const target of operation.clear_targets) {
      if (target === 'TEMPORAL_TIME') {
        base.temporal.daypart = 'NONE';
        base.temporal.time_relation = 'NONE';
        base.temporal.time_window = null;
        if (base.temporal.target_dates.length === 0) {
          base.temporal.has_explicit_constraint = false;
        }
      } else if (target === 'TEMPORAL_DATE') {
        base.temporal.target_dates = [];
        if (base.temporal.time_relation === 'NONE') {
          base.temporal.has_explicit_constraint = false;
        }
      } else if (target === 'PARTICIPATION_FREE') {
        base.participation.is_free_required = false;
        base.participation.evidence = null;
      } else if (target === 'TOPICS') {
        base.topics = [];
      } else if (target === 'CATEGORIES') {
        base.categories = [];
      } else if (target === 'EVENT_TYPES') {
        base.event_types = [];
      }
    }
  }

  // Merge Topics (if new topics provided, append and dedup; otherwise preserve previous topics!)
  if (operation.current_topics.length > 0) {
    const existingSet = new Set(base.topics.map((t) => t.toLowerCase()));
    for (const top of operation.current_topics) {
      if (!existingSet.has(top.toLowerCase())) {
        base.topics.push(top);
        existingSet.add(top.toLowerCase());
      }
    }
  }

  // Merge Categories
  if (operation.current_categories.length > 0) {
    const catMap = new Map(base.categories.map((c) => [c.value, c]));
    for (const cat of operation.current_categories) {
      catMap.set(cat.value, cat);
    }
    base.categories = Array.from(catMap.values());
    ensureDeterministicTopicalTerms(base);
  }

  // Merge Event Types
  if (operation.current_event_types.length > 0) {
    const typeMap = new Map(base.event_types.map((t) => [t.value, t]));
    for (const t of operation.current_event_types) {
      typeMap.set(t.value, t);
    }
    base.event_types = Array.from(typeMap.values());
  }

  // Merge / Replace Temporal
  if (operation.current_temporal?.has_explicit_constraint) {
    base.temporal.has_explicit_constraint = true;
    base.temporal.evidence = operation.current_temporal.evidence ?? base.temporal.evidence;

    // If new date specified, replace target_dates
    if (operation.current_temporal.target_dates.length > 0) {
      base.temporal.target_dates = operation.current_temporal.target_dates;
    }

    // If new time specified, replace time properties
    if (operation.current_temporal.time_relation !== 'NONE') {
      base.temporal.time_relation = operation.current_temporal.time_relation;
      base.temporal.time_window = operation.current_temporal.time_window;
      base.temporal.daypart = operation.current_temporal.daypart;
    }
  }
  normalizeDaypartWindow(base.temporal);

  // Merge Participation
  if (operation.current_participation) {
    base.participation.is_free_required = operation.current_participation.is_free_required;
    base.participation.evidence = operation.current_participation.evidence;
  }

  // Determine Scope Event IDs
  let scopeEventIds: string[] | undefined = undefined;
  if (
    operation.context_action === 'REFINE_CURRENT_RESULTS' &&
    operation.refine_scope_required &&
    prevContext.acceptedEventIds.length > 0
  ) {
    scopeEventIds = prevContext.acceptedEventIds;
  }

  // Compute Effective Search Query Text for Semantic & Lexical relevance
  let effectiveQueryText = trimmed;
  if (base.topics.length > 0) {
    const missingTopics = base.topics.filter(
      (topic) => !trimmed.toLowerCase().includes(topic.toLowerCase())
    );
    if (missingTopics.length > 0) {
      effectiveQueryText = `${missingTopics.join(' ')} ${trimmed}`.trim();
    }
  }

  return {
    mergedParsedQuery: base,
    scopeEventIds,
    effectiveQueryText,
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
    const { query, now = new Date(), timeZone = 'Asia/Tokyo', context } = options;
    const trimmed = query?.trim() ?? '';

    const startTime = Date.now();

    if (!trimmed) {
      return {
        parsed: createFallbackParsedQuery(''),
        effectiveQueryText: '',
        prompt_version: PROMPT_VERSION_QUERY_PARSER,
        provider: 'openai',
        model: this.modelName,
        durationMs: Date.now() - startTime,
      };
    }

    const parserContext = getQueryParserContext(now, timeZone);

    try {
      const model = this.openaiClient(this.modelName);

      // If multi-turn context is provided, parse operations and merge deterministically
      if (context) {
        const systemPrompt = buildQueryParserSystemPrompt(parserContext, true);
        const userPrompt = buildQueryParserUserPrompt(trimmed, context);

        const result = await generateObject({
          model,
          schema: QueryInterpretationOperationSchema,
          system: systemPrompt,
          prompt: userPrompt,
          providerOptions: {
            openai: {
              reasoningEffort: 'none',
            },
          },
          maxRetries: 2,
        });

        const operation = result.object;
        const merged = mergeContextDeterministically(context, operation, trimmed);

        const usage = result.usage
          ? {
              promptTokens: (result.usage as any).promptTokens,
              completionTokens: (result.usage as any).completionTokens,
              reasoningTokens: (result.usage as any).reasoningTokens,
              totalTokens: (result.usage as any).totalTokens,
            }
          : undefined;

        return {
          parsed: merged.mergedParsedQuery,
          operation,
          effectiveQueryText: merged.effectiveQueryText,
          scopeEventIds: merged.scopeEventIds,
          contextAction: operation.context_action,
          prompt_version: PROMPT_VERSION_QUERY_PARSER,
          provider: 'openai',
          model: this.modelName,
          usage,
          durationMs: Date.now() - startTime,
        };
      }

      // Single-turn search: 100% identical to Query Parser v1
      const systemPrompt = buildQueryParserSystemPrompt(parserContext, false);
      const userPrompt = buildQueryParserUserPrompt(trimmed);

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
      parsed.raw_query = trimmed;
      parsed.fallback_used = false;
      normalizeDaypartWindow(parsed.temporal);
      ensureDeterministicTopicalTerms(parsed);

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
        effectiveQueryText: trimmed,
        contextAction: 'NEW_SEARCH',
        prompt_version: PROMPT_VERSION_QUERY_PARSER,
        provider: 'openai',
        model: this.modelName,
        usage,
        durationMs: Date.now() - startTime,
      };
    } catch (err) {
      // Fallback mechanism on parser failure
      console.warn('QueryParser execution failed, falling back to basic query:', (err as Error).message);
      const fallbackParsed = createFallbackParsedQuery(trimmed);
      return {
        parsed: fallbackParsed,
        effectiveQueryText: trimmed,
        contextAction: 'NEW_SEARCH',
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
    const { query, now = new Date(), timeZone = 'Asia/Tokyo', context } = options;
    const startTime = Date.now();

    if (this.customHandler) {
      const parsed = this.customHandler(options);
      return {
        parsed,
        effectiveQueryText: query,
        contextAction: context ? 'ADD_CONSTRAINTS' : 'NEW_SEARCH',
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
    const parsed = createFallbackParsedQuery(query);
    parsed.fallback_used = false;

    return {
      parsed,
      effectiveQueryText: query,
      contextAction: context ? 'ADD_CONSTRAINTS' : 'NEW_SEARCH',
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
