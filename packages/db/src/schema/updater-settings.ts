import {
  pgTable,
  varchar,
  integer,
  boolean,
  timestamp,
  jsonb,
} from 'drizzle-orm/pg-core';

export const updaterSettings = pgTable('updater_settings', {
  // Singleton identifier (usually 'default')
  id: varchar('id', { length: 64 }).primaryKey().default('default'),

  targetYear: integer('target_year').notNull().default(2026),
  sourceAllowlist: jsonb('source_allowlist')
    .$type<string[]>()
    .notNull()
    .default(['https://no-maps.jp/']),

  autoUpdateEnabled: boolean('auto_update_enabled').notNull().default(false),
  scheduleCron: varchar('schedule_cron', { length: 64 }).notNull().default('0 */6 * * *'),
  scheduleTimezone: varchar('schedule_timezone', { length: 64 }).notNull().default('Asia/Tokyo'),
  settingsRevision: integer('settings_revision').notNull().default(1),

  triggerScheduleId: varchar('trigger_schedule_id', { length: 128 }),
  scheduleSyncState: varchar('schedule_sync_state', { length: 32 })
    .notNull()
    .default('PENDING'), // 'PENDING', 'SYNCED', 'FAILED'

  crawlIntervalMs: integer('crawl_interval_ms').notNull().default(2000),
  concurrency: integer('concurrency').notNull().default(1),
  timeoutMs: integer('timeout_ms').notNull().default(30000),
  retryLimit: integer('retry_limit').notNull().default(3),

  generationPolicy: varchar('generation_policy', { length: 64 })
    .notNull()
    .default('ON_DIFF_ONLY'),

  // Verified Participation Rules set
  participationRuleSet: jsonb('participation_rule_set')
    .$type<Array<{
      rule_id: string;
      rule_version: number;
      description: string;
      applicable_conditions: Record<string, unknown>;
      display_pattern: string;
      price_rows: Array<{ label: string; value: string; amount?: number; currency?: string }>;
      reviewed_at: string;
    }>>()
    .notNull()
    .default([]),

  updatedBy: varchar('updated_by', { length: 128 }),
  updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
});

export type UpdaterSettings = typeof updaterSettings.$inferSelect;
export type InsertUpdaterSettings = typeof updaterSettings.$inferInsert;
