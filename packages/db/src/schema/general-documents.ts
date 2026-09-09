import {
  pgTable,
  varchar,
  text,
  integer,
  timestamp,
  jsonb,
  uniqueIndex,
  index,
} from 'drizzle-orm/pg-core';

export const generalDocuments = pgTable(
  'general_documents',
  {
    // Primary Key: Stable document identifier
    id: varchar('id', { length: 128 }).primaryKey(),

    category: varchar('category', { length: 64 }).notNull(), // 'about', 'ticket', 'participation', 'side_events', etc.
    editionYear: integer('edition_year').notNull().default(2026),
    title: text('title').notNull(),
    content: text('content').notNull(),
    sources: jsonb('sources').$type<string[]>().notNull().default([]),
    checkedAt: timestamp('checked_at', { withTimezone: true }),
    status: varchar('status', { length: 32 }).notNull().default('DRAFT'), // 'DRAFT', 'APPROVED', 'RETIRED'
    contentHash: varchar('content_hash', { length: 128 }).notNull(),
    version: integer('version').notNull().default(1),
    dependentRuleIds: jsonb('dependent_rule_ids').$type<string[]>().notNull().default([]),

    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex('general_docs_category_year_title_idx').on(
      table.category,
      table.editionYear,
      table.title
    ),
    index('general_docs_category_idx').on(table.category),
    index('general_docs_status_idx').on(table.status),
  ]
);

export type GeneralDocument = typeof generalDocuments.$inferSelect;
export type InsertGeneralDocument = typeof generalDocuments.$inferInsert;
