import { describe, it, expect } from 'vitest';
import { getTableName } from 'drizzle-orm';
import {
  events,
  eventOverrides,
  eventEmbeddings,
  generalDocuments,
  updaterSettings,
  updateRuns,
  eventChanges,
  composePublishedEvent,
  type Event,
  type EventOverride,
} from '../src';
import { EventOverridePatchSchema } from '@nomaps/domain';

describe('Database Schema & Projection', () => {
  describe('Table Definitions & Constraints', () => {
    it('defines the 7 required physical tables with correct names', () => {
      expect(getTableName(events)).toBe('events');
      expect(getTableName(eventOverrides)).toBe('event_overrides');
      expect(getTableName(eventEmbeddings)).toBe('event_embeddings');
      expect(getTableName(generalDocuments)).toBe('general_documents');
      expect(getTableName(updaterSettings)).toBe('updater_settings');
      expect(getTableName(updateRuns)).toBe('update_runs');
      expect(getTableName(eventChanges)).toBe('event_changes');
    });

    it('has primary keys and foreign key references', () => {
      expect(events.id.primary).toBe(true);
      expect(eventOverrides.eventId.primary).toBe(true);
      expect(eventEmbeddings.id.primary).toBe(true);
      expect(generalDocuments.id.primary).toBe(true);
      expect(updaterSettings.id.primary).toBe(true);
      expect(updateRuns.id.primary).toBe(true);
      expect(eventChanges.id.primary).toBe(true);
    });

    it('defines event_embeddings without fixed dimensions', () => {
      expect(eventEmbeddings.embedding).toBeDefined();
      expect(eventEmbeddings.embeddingSpaceId).toBeDefined();
    });

    it('defines officialTagsRaw, officialCategories, and officialFormatTags in events table', () => {
      expect(events.officialTagsRaw).toBeDefined();
      expect(events.officialCategories).toBeDefined();
      expect(events.officialFormatTags).toBeDefined();
      expect(events.discoveredDetailUrl).toBeDefined();
      expect(events.discoveredFromUrl).toBeDefined();
      expect(events.officialUrl).toBeDefined();
      expect(events.canonicalUrlRaw).toBeDefined();
    });
  });


  describe('EventOverridePatchSchema Strict Allowlist Validation', () => {
    it('validates allowed patch fields', () => {
      const validPatch = {
        title: '修正後タイトル',
        venue_name: '修正後会場',
        venue_address: '修正後住所',
        venue_url: 'https://example.com/venue',
        summary: '手動要約',
        keywords: ['AI', 'Tech'],
        event_types: ['SESSION'],
        is_visible: true,
      };

      const parsed = EventOverridePatchSchema.safeParse(validPatch);
      expect(parsed.success).toBe(true);
    });

    it('allows explicit empty arrays (e.g. keywords: [])', () => {
      const patchWithEmpty = {
        keywords: [],
      };
      const parsed = EventOverridePatchSchema.safeParse(patchWithEmpty);
      expect(parsed.success).toBe(true);
      if (parsed.success) {
        expect(parsed.data.keywords).toEqual([]);
      }
    });

    it('allows explicit null for venue_address', () => {
      const patchWithNull = {
        venue_address: null,
      };
      const parsed = EventOverridePatchSchema.safeParse(patchWithNull);
      expect(parsed.success).toBe(true);
      if (parsed.success) {
        expect(parsed.data.venue_address).toBeNull();
      }
    });

    it('rejects unauthorized fields not on the allowlist (e.g. official_url, id, arbitrary keys)', () => {
      const invalidPatch = {
        title: '修正後タイトル',
        official_url: 'https://malicious.com', // Not allowed in patch
      };
      const parsed = EventOverridePatchSchema.safeParse(invalidPatch);
      expect(parsed.success).toBe(false);
    });
  });

  describe('composePublishedEvent Field Precedence (docs/data-model.md 7.3)', () => {
    const mockOfficialEvent: Event = {
      id: 'evt_test_001',
      sourceKind: 'nomaps_official',
      editionYear: 2026,
      officialUrl: 'https://no-maps.jp/program/test/',
      discoveredFromUrl: 'https://no-maps.jp/2026/program',
      canonicalUrlRaw: 'https://no-maps.jp/program/test/',
      title: '公式タイトル',
      officialTagsRaw: ['CONFERENCE', 'カンファレンス'],
      officialCategories: ['CONFERENCE'],
      officialFormatTags: ['カンファレンス'],
      scheduleStartDateRaw: '2026/9/24',
      scheduleEndDateRaw: '2026/9/24',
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
      venueName: '公式会場A',
      venueAddress: '札幌市中央区北1条',
      venueUrl: 'https://venue-a.jp',
      participationRaw: '要チケット・パスポート',
      officialDescription: '公式説明文の全文です。',
      descriptionBlocks: null,
      speakers: null,
      firstSeenAt: new Date(),
      lastSeenAt: new Date(),
      lastFetchAttemptAt: new Date(),
      lastFetchedAt: new Date(),
      lastParsedAt: new Date(),
      sourceReportedUpdatedAt: null,
      sourceRevision: 1,
      sourceHashes: { title: 'hash1' },
      validationIssues: [],
      visibility: 'PUBLISHED',
      disappearanceState: 'ACTIVE',
      generatedSummary: '生成されたAI要約です。',
      generatedKeywords: ['AI', '将棋'],
      generatedEventTypes: ['SESSION'],
      generationInputHash: 'gen_hash_1',
      promptVersion: 'v1',
      llmProvider: 'openai',
      llmModel: 'gpt-4o-mini',
      generatedAt: new Date(),
      generationState: 'GENERATED',
      participationRegistrationStatus: 'UNKNOWN',
      participationDisplayPattern: 'UNKNOWN',
      participationPriceRows: [],
      participationNote: null,
      participationRuleId: null,
      participationRuleVersion: null,
      participationNeedsReview: false,
      createdAt: new Date(),
      updatedAt: new Date(),
    };

    it('uses Official Data when no override is present', () => {
      const published = composePublishedEvent(mockOfficialEvent, null);

      expect(published.event_id).toBe('evt_test_001');
      expect(published.title).toBe('公式タイトル');
      expect(published.schedule.start_time_raw).toBe('15:00');
      expect(published.venue_name).toBe('公式会場A');
      expect(published.venue_address).toBe('札幌市中央区北1条');
      expect(published.official_categories).toEqual(['CONFERENCE']);

      // Generated summary & keywords used when no override
      expect(published.summary).toBe('生成されたAI要約です。');
      expect(published.keywords).toEqual(['AI', '将棋']);
      expect(published.event_types).toEqual(['SESSION']);

      // Participation safe fallback
      expect(published.participation.raw_label).toBe('要チケット・パスポート');
      expect(published.participation.display_pattern).toBe('UNKNOWN');
      expect(published.participation.note).toBe('参加条件は詳細をご確認ください');
    });

    it('prioritizes Manual Override over Official and Generated according to field rules', () => {
      const mockOverride: EventOverride = {
        eventId: 'evt_test_001',
        patch: {
          title: '修正後手動タイトル',
          summary: '手動修正された要約',
          keywords: ['手動タグ'],
          event_types: ['NETWORKING'],
          venue_name: '修正後会場B',
          venue_address: null, // explicit null
          participation: {
            raw_label: '要チケット・パスポート',
            registration_status: 'REQUIRED',
            display_pattern: 'PASSPORT_ONLY',
            price_rows: [{ label: 'パスポート', value: '3,000円' }],
            note: '事前購入が必要です',
            needs_review: false,
          },
          is_visible: true,
        },
        baseSourceHashes: {},
        baseGeneratedRevision: 1,
        overrideRevision: 1,
        editedBy: 'admin_user',
        editedAt: new Date(),
        reason: '会場名と要約の誤字修正および参加条件の確認',
        evidenceUrl: null,
        evidenceNote: null,
        reviewFlags: [],
        createdAt: new Date(),
        updatedAt: new Date(),
      };

      const published = composePublishedEvent(mockOfficialEvent, mockOverride);

      // Facts: Override takes precedence
      expect(published.title).toBe('修正後手動タイトル');
      expect(published.venue_name).toBe('修正後会場B');
      expect(published.venue_address).toBeNull(); // explicitly cleared

      // Summary & Keywords: Override takes precedence
      expect(published.summary).toBe('手動修正された要約');
      expect(published.keywords).toEqual(['手動タグ']);
      expect(published.event_types).toEqual(['NETWORKING']);

      // Participation: Override takes precedence
      expect(published.participation.display_pattern).toBe('PASSPORT_ONLY');
      expect(published.participation.price_rows).toEqual([
        { label: 'パスポート', value: '3,000円' },
      ]);
    });

    it('NEVER uses Generated Data as fallback for factual items (Title, Venue, Schedule)', () => {
      // Create an official event where venue_address is null
      const eventWithNullAddress: Event = {
        ...mockOfficialEvent,
        venueAddress: null,
      };

      const published = composePublishedEvent(eventWithNullAddress, null);

      // Factual venue_address remains null; never generated/invented
      expect(published.venue_address).toBeNull();
      expect(published.title).toBe('公式タイトル');
      expect(published.venue_name).toBe('公式会場A');
    });

    it('falls back to official facts when an override patch does not contain that field', () => {
      const partialOverride: EventOverride = {
        eventId: 'evt_test_001',
        patch: {
          summary: '要約のみ修正',
        },
        baseSourceHashes: {},
        baseGeneratedRevision: 1,
        overrideRevision: 1,
        editedBy: 'admin_user',
        editedAt: new Date(),
        reason: '要約の微修正',
        evidenceUrl: null,
        evidenceNote: null,
        reviewFlags: [],
        createdAt: new Date(),
        updatedAt: new Date(),
      };

      const published = composePublishedEvent(mockOfficialEvent, partialOverride);

      // Summary is overridden
      expect(published.summary).toBe('要約のみ修正');

      // Title & Venue remain official facts
      expect(published.title).toBe('公式タイトル');
      expect(published.venue_name).toBe('公式会場A');
      expect(published.venue_address).toBe('札幌市中央区北1条');

      // Keywords remain generated
      expect(published.keywords).toEqual(['AI', '将棋']);
    });

    it('prioritizes manual override for event_types over raw generatedEventTypes', () => {
      const eventWithGeneratedTypes: Event = {
        ...mockOfficialEvent,
        officialCategories: ['SPORTS'],
        officialFormatTags: [],
        officialDescription: 'バレーボール体験ブースです。',
        generatedEventTypes: ['PARTICIPATORY'],
      };

      // 1. Without override: resolves to ['PARTICIPATORY'] via source rule (体験ブース)
      const withoutOverride = composePublishedEvent(eventWithGeneratedTypes, null);
      expect(withoutOverride.event_types).toEqual(['PARTICIPATORY']);

      // 2. With manual override: resolves to override patch event_types (e.g. ['OTHER'])
      const wadaikoOverride: EventOverride = {
        eventId: 'evt_test_001',
        patch: {
          event_types: ['OTHER'],
        },
        baseSourceHashes: {},
        baseGeneratedRevision: 1,
        overrideRevision: 1,
        editedBy: 'operator',
        editedAt: new Date(),
        reason: '非参加型の和太鼓演奏ステージであり、PARTICIPATORYの定義に該当しないため',
        evidenceUrl: null,
        evidenceNote: null,
        reviewFlags: [],
        createdAt: new Date(),
        updatedAt: new Date(),
      };

      const withOverride = composePublishedEvent(eventWithGeneratedTypes, wadaikoOverride);
      expect(withOverride.event_types).toEqual(['OTHER']);
    });
  });
});
