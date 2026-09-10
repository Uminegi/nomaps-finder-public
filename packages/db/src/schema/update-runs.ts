import {
  pgTable,
  varchar,
  text,
  integer,
  timestamp,
  jsonb,
  index,
} from 'drizzle-orm/pg-core';

export const updateRuns = pgTable(
  'update_runs',
  {
    // Primary Key: Unique run ID
    id: varchar('id', { length: 128 }).primaryKey(),

    // Trigger.dev run ID or external job execution ID
    externalRunId: varchar('external_run_id', { length: 128 }),

    environment: varchar('environment', { length: 32 }).notNull().default('development'),
    jobType: varchar('job_type', { length: 64 }).notNull(), // 'FULL_SYNC', 'EVENT_REFETCH', 'REGENERATE', 'REINDEX'
    requestedBy: varchar('requested_by', { length: 128 }).notNull(),
    triggerKind: varchar('trigger_kind', { length: 32 }).notNull(), // 'MANUAL', 'SCHEDULED'

    requestedAt: timestamp('requested_at', { withTimezone: true }).defaultNow().notNull(),
    startedAt: timestamp('started_at', { withTimezone: true }),
    finishedAt: timestamp('finished_at', { withTimezone: true }),

    status: varchar('status', { length: 32 }).notNull().default('QUEUED'), // 'QUEUED', 'RUNNING', 'SUCCEEDED', 'PARTIAL', 'FAILED', 'CANCELLED'
    settingsRevision: integer('settings_revision').notNull(),

    // Aggregated item counts
    counts: jsonb('counts')
      .$type<{
        listing_cards?: number;
        unique_events?: number;
        discovered?: number;
        created?: number;
        updated?: number;
        unchanged?: number;
        failed?: number; // Total failed (including needs_review as a sub-count)
        needs_review?: number; // Sub-count of failed for identity conflicts
      }>()
      .notNull()
      .default({}),

    warnings: jsonb('warnings').$type<string[]>().notNull().default([]),
    errorSummary: text('error_summary'),
    perEventResults: jsonb('per_event_results'),
    estimatedUsage: jsonb('estimated_usage'),
  },
  (table) => [
    index('update_runs_status_idx').on(table.status),
    index('update_runs_requested_at_idx').on(table.requestedAt),
  ]
);

export type UpdateRun = typeof updateRuns.$inferSelect;
export type InsertUpdateRun = typeof updateRuns.$inferInsert;
