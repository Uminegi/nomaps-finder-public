import type {
  EventMetadataGenerator,
  EventGenerationInput,
  GeneratedMetadataOutput,
  ValidationResult,
} from '@nomaps/ai';
import {
  computeGenerationInputHash,
  validateGeneratedMetadata,
} from '@nomaps/ai';
import type {
  EventSourceRepository,
  EventRecord,
} from '../persistence/event-source-repository';

export type GenerationExecutionMode = 'preview' | 'persist';

export type GenerationProcessStatus =
  | 'GENERATED'
  | 'UNCHANGED_IDEMPOTENT'
  | 'SKIPPED_MISSING_DESCRIPTION'
  | 'FAILED_VALIDATION'
  | 'FAILED_STALE'
  | 'FAILED_ERROR';

export interface GenerateEventMetadataOptions {
  repo: EventSourceRepository;
  generator: EventMetadataGenerator;
  mode: GenerationExecutionMode;
  logger?: (msg: string) => void;
}

export interface GenerateEventMetadataResult {
  eventId: string;
  title: string;
  status: GenerationProcessStatus;
  aiCallMade: boolean;
  persisted: boolean;
  metadata?: GeneratedMetadataOutput;
  generationInputHash?: string;
  validation?: ValidationResult;
  usage?: {
    promptTokens?: number;
    completionTokens?: number;
    reasoningTokens?: number;
    totalTokens?: number;
  };
  reason?: string;
  error?: string;
}

/**
 * Application Service coordinating the end-to-end lifecycle of Generated Data:
 * 1. missing description check (no AI call)
 * 2. generation_input_hash & idempotency check
 * 3. AI generator invocation (pure network call outside DB transaction)
 * 4. deterministic output validation
 * 5. preview / persist mode branch
 * 6. atomic staleness re-check before persist
 * 7. persistence of ONLY generated fields
 */
export async function generateEventMetadata(
  event: EventRecord,
  options: GenerateEventMetadataOptions
): Promise<GenerateEventMetadataResult> {
  const { repo, generator, mode, logger } = options;
  const eventId = event.id;
  const title = event.title;

  // 1. Missing description guard: Never invent content for events without official description
  if (event.officialDescription === null) {
    logger?.(`[${eventId}] Skipping: official_description is null`);
    return {
      eventId,
      title,
      status: 'SKIPPED_MISSING_DESCRIPTION',
      aiCallMade: false,
      persisted: false,
      reason: 'official_description is null (validation issue: MISSING_DESCRIPTION)',
    };
  }

  // 2. Build deterministic generation input
  const input: EventGenerationInput = {
    title: event.title,
    official_description: event.officialDescription,
    official_categories: (event.officialCategories as string[]) ?? [],
    official_format_tags: (event.officialFormatTags as string[]) ?? [],
  };

  const currentInputHash = computeGenerationInputHash(input);

  // 3. Idempotency check: If already completed with identical source input, do not call AI
  if (
    event.generationState === 'COMPLETED' &&
    event.generationInputHash === currentInputHash &&
    event.generatedSummary
  ) {
    logger?.(`[${eventId}] Idempotent skip: already generated with identical input hash`);
    return {
      eventId,
      title,
      status: 'UNCHANGED_IDEMPOTENT',
      aiCallMade: false,
      persisted: false,
      generationInputHash: currentInputHash,
      metadata: {
        summary: event.generatedSummary,
        keywords: (event.generatedKeywords as string[]) ?? [],
        event_types: (event.generatedEventTypes as any[]) ?? [],
      },
      reason: 'Already generated with identical generation_input_hash',
    };
  }

  const isShortSource = (input.official_description ?? '').replace(/\s+/g, ' ').trim().length <= 64;
  const promptVariant = isShortSource ? 'short-source' : 'default';

  let generationResult;
  try {
    logger?.(`[${eventId}] Calling AI generator for "${title}" (variant: ${promptVariant})`);
    generationResult = await generator.generate(input, { promptVariant });
  } catch (err: any) {
    logger?.(`[${eventId}] AI generation error: ${err.message}`);
    return {
      eventId,
      title,
      status: 'FAILED_ERROR',
      aiCallMade: true,
      persisted: false,
      error: err.message,
    };
  }

  // 5. Deterministic Validation
  const validation = validateGeneratedMetadata(generationResult.metadata, {
    allowShortSourceSummary: isShortSource,
  });
  if (!validation.isValid) {
    const errorDetails = validation.issues.map((i) => `[${i.field}] ${i.message}`).join(', ');
    logger?.(`[${eventId}] Output validation failed: ${errorDetails}`);
    return {
      eventId,
      title,
      status: 'FAILED_VALIDATION',
      aiCallMade: true,
      persisted: false,
      metadata: generationResult.metadata,
      generationInputHash: currentInputHash,
      validation,
      usage: generationResult.usage,
      reason: `Validation failed: ${errorDetails}`,
    };
  }

  // 6. Preview mode branch: return result without touching database
  if (mode === 'preview') {
    logger?.(`[${eventId}] Preview mode: successfully generated (no-write)`);
    return {
      eventId,
      title,
      status: 'GENERATED',
      aiCallMade: true,
      persisted: false,
      metadata: generationResult.metadata,
      generationInputHash: currentInputHash,
      validation,
      usage: generationResult.usage,
    };
  }

  // 7. Persist mode: Check for staleness before updating
  logger?.(`[${eventId}] Persist mode: checking source staleness before write`);
  const latestEvent = await repo.findById(eventId);
  if (!latestEvent) {
    return {
      eventId,
      title,
      status: 'FAILED_ERROR',
      aiCallMade: true,
      persisted: false,
      error: `Event ${eventId} not found in repository upon re-fetch`,
    };
  }

  if (latestEvent.officialDescription === null) {
    return {
      eventId,
      title,
      status: 'FAILED_STALE',
      aiCallMade: true,
      persisted: false,
      reason: 'Official description was cleared/nulled during AI generation',
    };
  }

  const latestInput: EventGenerationInput = {
    title: latestEvent.title,
    official_description: latestEvent.officialDescription,
    official_categories: (latestEvent.officialCategories as string[]) ?? [],
    official_format_tags: (latestEvent.officialFormatTags as string[]) ?? [],
  };

  const recomputedHash = computeGenerationInputHash(latestInput);
  if (recomputedHash !== currentInputHash) {
    logger?.(`[${eventId}] Stale generation result: source hash changed during generation`);
    return {
      eventId,
      title,
      status: 'FAILED_STALE',
      aiCallMade: true,
      persisted: false,
      reason: 'Source event data was updated during generation (STALE_GENERATION_RESULT)',
    };
  }

  // 8. Atomic update of ONLY generated fields
  await repo.updateGeneratedData(eventId, {
    generatedSummary: generationResult.metadata.summary,
    generatedKeywords: generationResult.metadata.keywords,
    generatedEventTypes: generationResult.metadata.event_types,
    generationInputHash: currentInputHash,
    promptVersion: generationResult.prompt_version,
    llmProvider: generationResult.provider,
    llmModel: generationResult.model,
    generatedAt: new Date(),
    generationState: 'COMPLETED',
    validationResult: validation,
  });

  logger?.(`[${eventId}] Successfully persisted generated data`);
  return {
    eventId,
    title,
    status: 'GENERATED',
    aiCallMade: true,
    persisted: true,
    metadata: generationResult.metadata,
    generationInputHash: currentInputHash,
    validation,
    usage: generationResult.usage,
  };
}
