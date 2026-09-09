import {
  pgTable,
  varchar,
  text,
  timestamp,
  jsonb,
  index,
} from 'drizzle-orm/pg-core';

export const eventChanges = pgTable(
  'event_changes',
  {
    // Primary Key: Unique change/audit ID
    id: varchar('id', { length: 128 }).primaryKey(),

    entityType: varchar('entity_type', { length: 64 }).notNull(), // 'event', 'settings', 'general_document'
    entityId: varchar('entity_id', { length: 128 }).notNull(),
    eventId: varchar('event_id', { length: 128 }),

    operation: varchar('operation', { length: 64 }).notNull(), // 'source_created', 'source_updated', 'generated_updated', 'override_set', 'override_cleared'
    fieldPaths: jsonb('field_paths').$type<string[]>().notNull(),
    oldValues: jsonb('old_values'),
    newValues: jsonb('new_values'),

    actorType: varchar('actor_type', { length: 32 }).notNull(), // 'UPDATER', 'ADMIN'
    actorId: varchar('actor_id', { length: 128 }).notNull(),
    reason: text('reason'),
    sourceUrl: text('source_url'),
    runId: varchar('run_id', { length: 128 }),

    occurredAt: timestamp('occurred_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    index('event_changes_entity_idx').on(table.entityType, table.entityId),
    index('event_changes_event_id_idx').on(table.eventId),
    index('event_changes_occurred_at_idx').on(table.occurredAt),
  ]
);

export type EventChange = typeof eventChanges.$inferSelect;
export type InsertEventChange = typeof eventChanges.$inferInsert;
