import { describe, it, expect } from 'vitest';
import {
  MockEventMetadataGenerator,
  computeGenerationInputHash,
  type EventGenerationInput,
} from '@nomaps/ai';
import {
  generateEventMetadata,
  type GenerateEventMetadataOptions,
} from '../src/generation/generate-event-metadata';
import type {
  EventSourceRepository,
  EventRecord,
  UpdateGeneratedDataRecord,
} from '../src/persistence/event-source-repository';

class MockEventSourceRepository implements Partial<EventSourceRepository> {
  public events = new Map<string, EventRecord>();
  public updateGeneratedDataCalls: Array<{ id: string; record: UpdateGeneratedDataRecord }> = [];

  async findById(id: string): Promise<EventRecord | null> {
    const r = this.events.get(id);
    return r ? ({ ...r } as EventRecord) : null;
  }

  async updateGeneratedData(id: string, record: UpdateGeneratedDataRecord): Promise<void> {
    this.updateGeneratedDataCalls.push({ id, record });
    const existing = this.events.get(id);
    if (existing) {
      this.events.set(id, {
        ...existing,
        generatedSummary: record.generatedSummary,
        generatedKeywords: record.generatedKeywords,
        generatedEventTypes: record.generatedEventTypes as any,
        generationInputHash: record.generationInputHash,
        promptVersion: record.promptVersion,
        llmProvider: record.llmProvider,
        llmModel: record.llmModel,
        generatedAt: record.generatedAt,
        generationState: record.generationState,
      });
    }
  }
}

describe('generateEventMetadata - Application Service', () => {
  const sampleEvent: EventRecord = {
    id: 'evt-test-001',
    sourceKind: 'nomaps_official',
    editionYear: 2026,
    officialUrl: 'https://no-maps.jp/program/sample/',
    discoveredFromUrl: 'https://no-maps.jp/program/',
    discoveredDetailUrl: 'https://no-maps.jp/program/sample/',
    canonicalUrlRaw: 'https://no-maps.jp/program/sample/',
    canonicalStatus: 'MATCH_FINAL',
    title: 'AI時代に、人間の思考と時間はどう変わるのか',
    officialTagsRaw: ['CONFERENCE', 'カンファレンス'],
    officialCategories: ['CONFERENCE'],
    officialFormatTags: ['カンファレンス'],
    scheduleStartDateRaw: '2026-09-24',
    scheduleEndDateRaw: '2026-09-24',
    scheduleStartTimeRaw: '15:00',
    scheduleEndTimeRaw: '15:50',
    scheduleStartDate: '2026-09-24',
    scheduleEndDate: '2026-09-24',
    scheduleStartTime: '15:00',
    scheduleEndTime: '15:50',
    scheduleTimezone: 'Asia/Tokyo',
    scheduleKind: 'SINGLE_DAY_TIMED',
    scheduleStartAt: new Date('2026-09-24T06:00:00.000Z'),
    scheduleEndAt: new Date('2026-09-24T06:50:00.000Z'),
    venueName: 'ACU Room A',
    venueAddress: '札幌市中央区',
    venueUrl: null,
    participationRaw: '無料（要申込）',
    officialDescription:
      'AI技術が社会に浸透する中で、人間らしい思考や創造性をどう磨くべきかを多角的に考察します。専門家による最新知見と実践例を共有します。',
    descriptionBlocks: null,
    speakers: null,
    firstSeenAt: new Date(),
    lastSeenAt: new Date(),
    lastFetchAttemptAt: new Date(),
    lastFetchedAt: new Date(),
    lastParsedAt: new Date(),
    sourceReportedUpdatedAt: null,
    sourceRevision: 1,
    sourceHashes: {},
    validationIssues: [],
    visibility: 'PUBLISHED',
    disappearanceState: 'ACTIVE',
    generatedSummary: null,
    generatedKeywords: [],
    generatedEventTypes: [],
    generationInputHash: null,
    promptVersion: null,
    llmProvider: null,
    llmModel: null,
    generatedAt: null,
    generationState: 'UNPROCESSED',
    participationRegistrationStatus: 'REQUIRED',
    participationDisplayPattern: 'FREE_REGISTRATION',
    participationPriceRows: [],
    participationNote: null,
    participationRuleId: null,
    participationRuleVersion: null,
    participationNeedsReview: false,
    createdAt: new Date(),
    updatedAt: new Date(),
  };

  it('skips event with official_description === null without calling AI generator', async () => {
    const repo = new MockEventSourceRepository();
    const generator = new MockEventMetadataGenerator();
    const nullDescEvent: EventRecord = {
      ...sampleEvent,
      officialDescription: null,
    };
    repo.events.set(nullDescEvent.id, nullDescEvent);

    const result = await generateEventMetadata(nullDescEvent, {
      repo: repo as any,
      generator,
      mode: 'preview',
    });

    expect(result.status).toBe('SKIPPED_MISSING_DESCRIPTION');
    expect(result.aiCallMade).toBe(false);
    expect(result.persisted).toBe(false);
    expect(generator.callCount).toBe(0);
  });

  it('skips AI call idempotently if completed and input hash is identical', async () => {
    const repo = new MockEventSourceRepository();
    const generator = new MockEventMetadataGenerator();

    const expectedHash = computeGenerationInputHash({
      title: sampleEvent.title,
      official_description: sampleEvent.officialDescription!,
      official_categories: sampleEvent.officialCategories as string[],
      official_format_tags: sampleEvent.officialFormatTags as string[],
    });

    const completedEvent: EventRecord = {
      ...sampleEvent,
      generationState: 'COMPLETED',
      generationInputHash: expectedHash,
      generatedSummary: '既存の有効な要約文です。研究者が登壇します。',
      generatedKeywords: ['AI', '思考', '未来'],
      generatedEventTypes: ['SESSION'],
    };
    repo.events.set(completedEvent.id, completedEvent);

    const result = await generateEventMetadata(completedEvent, {
      repo: repo as any,
      generator,
      mode: 'preview',
    });

    expect(result.status).toBe('UNCHANGED_IDEMPOTENT');
    expect(result.aiCallMade).toBe(false);
    expect(result.persisted).toBe(false);
    expect(generator.callCount).toBe(0);
    expect(result.metadata?.summary).toBe(completedEvent.generatedSummary);
  });

  it('runs preview mode successfully without persisting to repository', async () => {
    const repo = new MockEventSourceRepository();
    const generator = new MockEventMetadataGenerator();
    repo.events.set(sampleEvent.id, sampleEvent);

    const result = await generateEventMetadata(sampleEvent, {
      repo: repo as any,
      generator,
      mode: 'preview',
    });

    expect(result.status).toBe('GENERATED');
    expect(result.aiCallMade).toBe(true);
    expect(result.persisted).toBe(false);
    expect(result.metadata).toBeDefined();
    expect(result.metadata?.event_types).toEqual(['SESSION']);
    expect(generator.callCount).toBe(1);
    expect(repo.updateGeneratedDataCalls).toHaveLength(0); // ZERO writes in preview mode!
  });

  it('fails with FAILED_VALIDATION if AI returns invalid output and does not persist', async () => {
    const repo = new MockEventSourceRepository();
    // Generator that returns an invalid 1-sentence summary
    const generator = new MockEventMetadataGenerator(() => ({
      summary: '1文だけの短い要約です。',
      keywords: ['AI', '思考', '未来'],
      event_types: ['SESSION'],
    }));
    repo.events.set(sampleEvent.id, sampleEvent);

    const result = await generateEventMetadata(sampleEvent, {
      repo: repo as any,
      generator,
      mode: 'persist',
    });

    expect(result.status).toBe('FAILED_VALIDATION');
    expect(result.aiCallMade).toBe(true);
    expect(result.persisted).toBe(false);
    expect(result.validation?.isValid).toBe(false);
    expect(repo.updateGeneratedDataCalls).toHaveLength(0);
  });

  it('persists generated data in persist mode when source is stable', async () => {
    const repo = new MockEventSourceRepository();
    const generator = new MockEventMetadataGenerator();
    repo.events.set(sampleEvent.id, sampleEvent);

    const result = await generateEventMetadata(sampleEvent, {
      repo: repo as any,
      generator,
      mode: 'persist',
    });

    expect(result.status).toBe('GENERATED');
    expect(result.aiCallMade).toBe(true);
    expect(result.persisted).toBe(true);
    expect(repo.updateGeneratedDataCalls).toHaveLength(1);

    const callRecord = repo.updateGeneratedDataCalls[0].record;
    expect(callRecord.generationInputHash).toBeDefined();
    expect(callRecord.promptVersion).toBe('event-metadata-v1');
    expect(callRecord.llmProvider).toBe('mock');
    expect(callRecord.llmModel).toBe('mock-model');
    expect(callRecord.generatedAt).toBeInstanceOf(Date);
    expect(callRecord.generationState).toBe('COMPLETED');
    expect(callRecord.validationResult).toBeDefined();
    expect(callRecord.validationResult?.isValid).toBe(true);

    const stored = repo.events.get(sampleEvent.id)!;
    expect(stored.generationState).toBe('COMPLETED');
    expect(stored.generatedSummary).toBe(result.metadata?.summary);
    // Facts are completely untouched
    expect(stored.title).toBe(sampleEvent.title);
    expect(stored.venueName).toBe(sampleEvent.venueName);
    expect(stored.scheduleKind).toBe(sampleEvent.scheduleKind);
  });

  it('aborts persistence with FAILED_STALE if event source changes while AI is running', async () => {
    const repo = new MockEventSourceRepository();
    const generator = new MockEventMetadataGenerator();
    repo.events.set(sampleEvent.id, sampleEvent);

    // Simulate crawler updating the source in DB during AI call
    generator.generate = async (input) => {
      const current = repo.events.get(sampleEvent.id)!;
      repo.events.set(sampleEvent.id, {
        ...current,
        title: 'クローラーによって変更された新しいタイトル',
      });
      return {
        metadata: {
          summary: 'AI時代における思考の変化を論じるセッションです。未来の社会像を探求します。',
          keywords: ['AI', '思考', '未来'],
          event_types: ['SESSION'],
        },
        prompt_version: 'event-metadata-v1',
        provider: 'mock',
        model: 'mock-model',
      };
    };

    const result = await generateEventMetadata(sampleEvent, {
      repo: repo as any,
      generator,
      mode: 'persist',
    });

    expect(result.status).toBe('FAILED_STALE');
    expect(result.aiCallMade).toBe(true);
    expect(result.persisted).toBe(false);
    expect(repo.updateGeneratedDataCalls).toHaveLength(0); // Staleness protection prevented overwrite!
  });
});
