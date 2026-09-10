import {
  pgTable,
  varchar,
  text,
  integer,
  boolean,
  timestamp,
  jsonb,
  uniqueIndex,
  index,
} from 'drizzle-orm/pg-core';
import type { EventType, RegistrationStatus, ParticipationDisplayPattern } from '@nomaps/domain';

export const events = pgTable(
  'events',
  {
    // Primary Key: Stable application event identifier
    id: varchar('id', { length: 128 }).primaryKey(),

    // --- Official Data (Event Source) ---
    sourceKind: varchar('source_kind', { length: 64 }).notNull().default('nomaps_official'),
    editionYear: integer('edition_year').notNull().default(2026),
    officialUrl: text('official_url').notNull(),
    discoveredFromUrl: text('discovered_from_url'),
    discoveredDetailUrl: text('discovered_detail_url'),
    canonicalUrlRaw: text('canonical_url_raw'),
    title: text('title').notNull(),
    officialTagsRaw: jsonb('official_tags_raw').$type<string[]>().notNull().default([]),
    officialCategories: jsonb('official_categories').$type<string[]>().notNull().default([]),
    officialFormatTags: jsonb('official_format_tags').$type<string[]>().notNull().default([]),

    // Schedule (Preserving exact raw values & normalized timezone-aware fields)
    scheduleStartDateRaw: varchar('schedule_start_date_raw', { length: 64 }).notNull(),
    scheduleEndDateRaw: varchar('schedule_end_date_raw', { length: 64 }).notNull(),
    scheduleStartTimeRaw: varchar('schedule_start_time_raw', { length: 64 }).notNull(),
    scheduleEndTimeRaw: varchar('schedule_end_time_raw', { length: 64 }).notNull(),
    scheduleStartDate: varchar('schedule_start_date', { length: 16 }),
    scheduleEndDate: varchar('schedule_end_date', { length: 16 }),
    scheduleStartTime: varchar('schedule_start_time', { length: 16 }),
    scheduleEndTime: varchar('schedule_end_time', { length: 16 }),
    scheduleTimezone: varchar('schedule_timezone', { length: 64 }).notNull().default('Asia/Tokyo'),
    scheduleKind: varchar('schedule_kind', { length: 64 }).notNull().default('SINGLE_DAY_TIMED'),
    scheduleStartAt: timestamp('schedule_start_at', { withTimezone: true }),
    scheduleEndAt: timestamp('schedule_end_at', { withTimezone: true }),

    // Venue & Address
    venueName: text('venue_name').notNull(),
    venueAddress: text('venue_address'),
    venueUrl: text('venue_url'),

    // Participation Raw
    participationRaw: text('participation_raw').notNull(),

    // Description (Full official description preserved without truncating; nullable for events without description)
    officialDescription: text('official_description'),
    descriptionBlocks: jsonb('description_blocks'),
    speakers: jsonb('speakers').$type<Array<{ name: string; title?: string }>>(),

    // Source Metadata & Tracking
    firstSeenAt: timestamp('first_seen_at', { withTimezone: true }).defaultNow().notNull(),
    lastSeenAt: timestamp('last_seen_at', { withTimezone: true }),
    lastFetchAttemptAt: timestamp('last_fetch_attempt_at', { withTimezone: true }),
    lastFetchedAt: timestamp('last_fetched_at', { withTimezone: true }),
    lastParsedAt: timestamp('last_parsed_at', { withTimezone: true }),
    sourceReportedUpdatedAt: timestamp('source_reported_updated_at', { withTimezone: true }),
    sourceRevision: integer('source_revision').notNull().default(1),
    sourceHashes: jsonb('source_hashes').$type<Record<string, string>>().notNull().default({}),
    validationIssues: jsonb('validation_issues').$type<string[]>().notNull().default([]),
    visibility: varchar('visibility', { length: 32 }).notNull().default('PUBLISHED'),
    disappearanceState: varchar('disappearance_state', { length: 32 }).notNull().default('ACTIVE'),

    // --- Generated Data (Logically separated pre-generation fields) ---
    generatedSummary: text('generated_summary'),
    generatedKeywords: jsonb('generated_keywords').$type<string[]>().notNull().default([]),
    generatedEventTypes: jsonb('generated_event_types').$type<EventType[]>().notNull().default([]),
    generationInputHash: varchar('generation_input_hash', { length: 128 }),
    promptVersion: varchar('prompt_version', { length: 64 }),
    llmProvider: varchar('llm_provider', { length: 64 }),
    llmModel: varchar('llm_model', { length: 128 }),
    generatedAt: timestamp('generated_at', { withTimezone: true }),
    generationState: varchar('generation_state', { length: 32 }).notNull().default('UNPROCESSED'),
    validationResult: jsonb('validation_result').$type<Record<string, unknown> | null>(),

    // --- Participation Normalized (Derived from verified participation rule set) ---
    participationRegistrationStatus: varchar('participation_registration_status', { length: 32 })
      .$type<RegistrationStatus>()
      .default('UNKNOWN'),
    participationDisplayPattern: varchar('participation_display_pattern', { length: 64 })
      .$type<ParticipationDisplayPattern>()
      .default('UNKNOWN'),
    participationPriceRows: jsonb('participation_price_rows')
      .$type<Array<{ label: string; value: string; amount?: number; currency?: string }>>()
      .notNull()
      .default([]),
    participationNote: text('participation_note'),
    participationRuleId: varchar('participation_rule_id', { length: 128 }),
    participationRuleVersion: integer('participation_rule_version'),
    participationNeedsReview: boolean('participation_needs_review').notNull().default(false),

    // Audit Timestamps
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex('events_source_official_url_idx').on(table.sourceKind, table.officialUrl),
    index('events_schedule_start_at_idx').on(table.scheduleStartAt),
    index('events_schedule_end_at_idx').on(table.scheduleEndAt),
    index('events_visibility_idx').on(table.visibility),
  ]
);

export type Event = typeof events.$inferSelect;
export type InsertEvent = typeof events.$inferInsert;
