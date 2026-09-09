import {
  pgTable,
  varchar,
  text,
  integer,
  timestamp,
  jsonb,
} from 'drizzle-orm/pg-core';
import type { EventOverridePatch } from '@nomaps/domain';
import { events } from './events';

export const eventOverrides = pgTable('event_overrides', {
  // Primary Key and Foreign Key referencing events.id
  // Physical separation: manual overrides are isolated from automated scraper updates.
  eventId: varchar('event_id', { length: 128 })
    .primaryKey()
    .references(() => events.id, { onDelete: 'cascade' }),

  // Patch adhering strictly to EventOverridePatchSchema allowlist
  patch: jsonb('patch').$type<EventOverridePatch>().notNull(),

  // Hash of official fields at the time this override was saved (for conflict detection)
  baseSourceHashes: jsonb('base_source_hashes').$type<Record<string, string>>().notNull().default({}),
  baseGeneratedRevision: integer('base_generated_revision'),
  overrideRevision: integer('override_revision').notNull().default(1),

  // Administrator audit tracking
  editedBy: varchar('edited_by', { length: 128 }).notNull(),
  editedAt: timestamp('edited_at', { withTimezone: true }).defaultNow().notNull(),
  reason: text('reason').notNull(),
  evidenceUrl: text('evidence_url'),
  evidenceNote: text('evidence_note'),
  reviewFlags: jsonb('review_flags').$type<string[]>().notNull().default([]),

  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
});

export type EventOverride = typeof eventOverrides.$inferSelect;
export type InsertEventOverride = typeof eventOverrides.$inferInsert;
