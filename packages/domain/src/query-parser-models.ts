import { z } from 'zod';

// ==============================================================================
// Query Intent
// ==============================================================================

export const QueryIntentSchema = z.enum([
  'EVENT_DISCOVERY',
  'GENERAL_INFORMATION',
  'UNSUPPORTED',
]);
export type QueryIntent = z.infer<typeof QueryIntentSchema>;

// ==============================================================================
// Event Types for Queries (Resolved vocabulary: 5 types)
// ==============================================================================

export const QueryEventTypeSchema = z.enum([
  'SESSION',
  'EXHIBITION',
  'PARTICIPATORY',
  'NETWORKING',
  'OTHER',
]);
export type QueryEventType = z.infer<typeof QueryEventTypeSchema>;

// ==============================================================================
// Official Categories (16 official NoMaps taxonomy categories)
// ==============================================================================

export const OfficialCategorySchema = z.enum([
  'CONFERENCE',
  'SOCIAL',
  'WELLNESS',
  'EDU',
  'FOOD',
  'SPORTS',
  'GLOBAL',
  'KIDS',
  'U35',
  'STUDENTS',
  'GOVERNMENT',
  'SUPER WELFARE',
  'CAREER',
  'STARTUP',
  'MEET UP',
  '連携事業',
]);
export type OfficialCategory = z.infer<typeof OfficialCategorySchema>;

// ==============================================================================
// Constraint Strength
// ==============================================================================

export const ConstraintStrengthSchema = z.enum(['PREFERENCE', 'REQUIRED']);
export type ConstraintStrength = z.infer<typeof ConstraintStrengthSchema>;

export const CategoryConstraintSchema = z.object({
  value: OfficialCategorySchema,
  strength: ConstraintStrengthSchema,
  evidence: z.string().nullable(),
});
export type CategoryConstraint = z.infer<typeof CategoryConstraintSchema>;

export const EventTypeConstraintSchema = z.object({
  value: QueryEventTypeSchema,
  strength: ConstraintStrengthSchema,
  evidence: z.string().nullable(),
});
export type EventTypeConstraint = z.infer<typeof EventTypeConstraintSchema>;

// ==============================================================================
// Temporal Models
// ==============================================================================

export const DaypartSchema = z.enum([
  'MORNING',   // 09:00 - 12:00
  'AFTERNOON', // 12:00 - 17:00
  'EVENING',   // 17:00 - 19:00
  'NIGHT',     // 19:00 - 22:00
  'NONE',
]);
export type Daypart = z.infer<typeof DaypartSchema>;

export const TemporalRelationSchema = z.enum([
  'START_AT_OR_AFTER',
  'END_AT_OR_BEFORE',
  'OVERLAPS_WINDOW',
  'NONE',
]);
export type TemporalRelation = z.infer<typeof TemporalRelationSchema>;

export const TimeWindowSchema = z.object({
  start_time: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/).nullable(), // HH:mm
  end_time: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/).nullable(),   // HH:mm
});
export type TimeWindow = z.infer<typeof TimeWindowSchema>;

export const ParsedTemporalConstraintSchema = z.object({
  has_explicit_constraint: z.boolean(),
  target_dates: z.array(z.string().regex(/^\d{4}-\d{2}-\d{2}$/)), // YYYY-MM-DD
  daypart: DaypartSchema,
  time_relation: TemporalRelationSchema,
  time_window: TimeWindowSchema.nullable(),
  allow_past: z.boolean(),
  evidence: z.string().nullable(),
});
export type ParsedTemporalConstraint = z.infer<typeof ParsedTemporalConstraintSchema>;

// ==============================================================================
// Participation Constraint
// ==============================================================================

export const ParsedParticipationConstraintSchema = z.object({
  is_free_required: z.boolean(),
  evidence: z.string().nullable(),
});
export type ParsedParticipationConstraint = z.infer<typeof ParsedParticipationConstraintSchema>;

// ==============================================================================
// Complete Parsed User Query
// ==============================================================================

export const ParsedUserQuerySchema = z.object({
  intent: QueryIntentSchema,
  topics: z.array(z.string()),
  categories: z.array(CategoryConstraintSchema),
  event_types: z.array(EventTypeConstraintSchema),
  temporal: ParsedTemporalConstraintSchema,
  participation: ParsedParticipationConstraintSchema,
  raw_query: z.string(),
  fallback_used: z.boolean(),
});
export type ParsedUserQuery = z.infer<typeof ParsedUserQuerySchema>;

// ==============================================================================
// Daypart Time Range Mappings (Asia/Tokyo deterministic definition)
// ==============================================================================

export const DAYPART_TIME_RANGES: Record<
  Exclude<Daypart, 'NONE'>,
  { start_time: string; end_time: string }
> = {
  MORNING: { start_time: '09:00', end_time: '12:00' },
  AFTERNOON: { start_time: '12:00', end_time: '17:00' },
  EVENING: { start_time: '17:00', end_time: '19:00' },
  NIGHT: { start_time: '19:00', end_time: '22:00' },
};

// ==============================================================================
// Multi-turn Search Models (v1)
// ==============================================================================

export const ContextActionSchema = z.enum([
  'NEW_SEARCH',              // Complete reset to new search (topics/dates/etc. from previous turn discarded)
  'ADD_CONSTRAINTS',         // Add new constraints while keeping previous ones
  'REPLACE_CONSTRAINTS',     // Replace specific constraints (e.g. change date from 9/25 to 9/26)
  'CLEAR_CONSTRAINTS',       // Remove/clear specific constraints (e.g. remove time restriction)
  'REFINE_CURRENT_RESULTS',  // Filter within previous acceptedEventIds ("この中で", "そのうち")
  'AMBIGUOUS_FOLLOW_UP',     // Vague follow-up ("他には？", "もっと見せて") needing clarification
]);
export type ContextAction = z.infer<typeof ContextActionSchema>;

export const ClearTargetSchema = z.enum([
  'TEMPORAL_TIME',      // Clear time window and time relation
  'TEMPORAL_DATE',      // Clear target dates
  'PARTICIPATION_FREE', // Clear is_free_required
  'TOPICS',             // Clear topics
  'CATEGORIES',         // Clear categories
  'EVENT_TYPES',        // Clear event types
]);
export type ClearTarget = z.infer<typeof ClearTargetSchema>;

export const QueryInterpretationOperationSchema = z.object({
  context_action: ContextActionSchema,
  clear_targets: z.array(ClearTargetSchema),
  refine_scope_required: z.boolean(),
  current_intent: QueryIntentSchema,
  current_topics: z.array(z.string()),
  current_categories: z.array(CategoryConstraintSchema),
  current_event_types: z.array(EventTypeConstraintSchema),
  current_temporal: ParsedTemporalConstraintSchema.nullable(),
  current_participation: ParsedParticipationConstraintSchema.nullable(),
});
export type QueryInterpretationOperation = z.infer<typeof QueryInterpretationOperationSchema>;

export const ActiveSearchContextSchema = z.object({
  turnId: z.string(),
  rawQuery: z.string(),
  parsedQuery: ParsedUserQuerySchema,
  acceptedEventIds: z.array(z.string()).default([]),
  lastAction: ContextActionSchema.optional(),
  version: z.literal('v1').default('v1'),
});
export type ActiveSearchContext = z.infer<typeof ActiveSearchContextSchema>;

export const ClientSearchContextSchema = z.object({
  turnId: z.string().max(100),
  rawQuery: z.string().max(500),
  parsedQuery: ParsedUserQuerySchema,
  acceptedEventIds: z.array(z.string().uuid()).max(50).default([]),
  version: z.literal('v1').default('v1'),
});
export type ClientSearchContext = z.infer<typeof ClientSearchContextSchema>;

