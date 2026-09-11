import { z } from 'zod';

// ==============================================================================
// Schedule & Time Models
// ==============================================================================

export const ScheduleKindSchema = z.enum([
  'SINGLE_DAY_TIMED',
  'MULTI_DAY_UNVERIFIED',
  'UNSPECIFIED',
]);
export type ScheduleKind = z.infer<typeof ScheduleKindSchema>;

export const ScheduleSchema = z.object({
  start_date_raw: z.string(),
  end_date_raw: z.string(),
  start_time_raw: z.string(),
  end_time_raw: z.string(),
  start_date: z.string().nullable(),
  end_date: z.string().nullable(),
  start_time: z.string().nullable(),
  end_time: z.string().nullable(),
  timezone: z.string().default('Asia/Tokyo'),
  kind: ScheduleKindSchema,
  start_at: z.string().nullable(), // ISO 8601 with timezone (Asia/Tokyo)
  end_at: z.string().nullable(),   // ISO 8601 with timezone (Asia/Tokyo)
});
export type Schedule = z.infer<typeof ScheduleSchema>;

// ==============================================================================
// Participation & Price Models
// ==============================================================================

export const RegistrationStatusSchema = z.enum([
  'REQUIRED',
  'NOT_REQUIRED',
  'PARTIAL',
  'UNKNOWN',
]);
export type RegistrationStatus = z.infer<typeof RegistrationStatusSchema>;

export const ParticipationDisplayPatternSchema = z.enum([
  'PASSPORT_ONLY',
  'PASS_OR_TICKET',
  'OFFICIAL_MEETUP',
  'FREE',
  'FREE_REGISTRATION',
  'PARTIAL_REGISTRATION',
  'SPECIAL',
  'UNKNOWN',
]);
export type ParticipationDisplayPattern = z.infer<typeof ParticipationDisplayPatternSchema>;

export const PriceRowSchema = z.object({
  label: z.string(),
  value: z.string(),
  amount: z.number().optional(),
  currency: z.string().optional(),
  unit: z.string().optional(),
});
export type PriceRow = z.infer<typeof PriceRowSchema>;

export const ParticipationDisplaySchema = z.object({
  raw_label: z.string(),
  registration_status: RegistrationStatusSchema,
  display_pattern: ParticipationDisplayPatternSchema,
  price_rows: z.array(PriceRowSchema),
  note: z.string().nullable(),
  needs_review: z.boolean(),
});
export type ParticipationDisplay = z.infer<typeof ParticipationDisplaySchema>;

// ==============================================================================
// Event Entities (Source, Generated, Override, Published)
// ==============================================================================

export const EventTypeSchema = z.enum([
  'SESSION',
  'EXHIBITION',
  'PARTICIPATORY',
  'NETWORKING',
  'OTHER',
]);
export type EventType = z.infer<typeof EventTypeSchema>;

export const PublishedEventSchema = z.object({
  event_id: z.string(),
  title: z.string(),
  official_categories: z.array(z.string()),
  event_types: z.array(EventTypeSchema),
  schedule: ScheduleSchema,
  venue_name: z.string(),
  venue_address: z.string().nullable(),
  venue_url: z.string().nullable(),
  summary: z.string(),
  keywords: z.array(z.string()),
  participation: ParticipationDisplaySchema,
  official_url: z.string(),
  last_fetched_at: z.string().nullable(),
  warnings: z.array(z.string()),
  is_visible: z.boolean().default(true),
});
export type PublishedEvent = z.infer<typeof PublishedEventSchema>;

export const CardViewModelSchema = z.object({
  event_id: z.string(),
  ordinal: z.number().optional(),
  response_id: z.string().optional(),
  title: z.string(),
  official_categories: z.array(z.string()),
  event_types: z.array(EventTypeSchema),
  schedule: ScheduleSchema,
  venue_name: z.string(),
  venue_address: z.string().nullable(),
  summary: z.string(),
  keywords: z.array(z.string()),
  participation: ParticipationDisplaySchema,
  recommendation_reason: z.string().nullable(),
  detail_url: z.string(),
  calendar_url: z.string().nullable(),
  calendar_available: z.boolean(),
  warnings: z.array(z.string()),
  last_fetched_at: z.string().nullable(),
});
export type CardViewModel = z.infer<typeof CardViewModelSchema>;

// ==============================================================================
// Query & Conversation State
// ==============================================================================

export const SearchQuerySchema = z.object({
  query_text: z.string().optional(),
  interests: z.array(z.string()).optional(),
  dates: z.array(z.string()).optional(),
  venue_query: z.string().optional(),
  required_categories: z.array(z.string()).optional(),
  excluded_categories: z.array(z.string()).optional(),
  excluded_event_ids: z.array(z.string()).optional(),
  requested_count: z.number().optional().default(5),
});
export type SearchQuery = z.infer<typeof SearchQuerySchema>;

export interface ConversationMessage {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  card_events?: CardViewModel[];
  created_at: string;
}

export interface ConversationState {
  messages: ConversationMessage[];
  last_search_query?: SearchQuery;
}

// ==============================================================================
// Scraper / Parser Models (Offline parser output)
// ==============================================================================

export const ParsedProgramDetailSchema = z.object({
  title: z.string(),
  schedule: ScheduleSchema,
  venue_name: z.string(),
  venue_address: z.string().nullable(),
  venue_url: z.string().nullable(),
  participation_raw: z.string(),
  official_description: z.string().nullable(),
});
export type ParsedProgramDetail = z.infer<typeof ParsedProgramDetailSchema>;

// ==============================================================================
// Event Override Models (Strict allowlist schema for manual patches)
// ==============================================================================

export const EventOverridePatchSchema = z.object({
  title: z.string().min(1).optional(),
  schedule: ScheduleSchema.optional(),
  venue_name: z.string().min(1).optional(),
  venue_address: z.string().nullable().optional(),
  venue_url: z.string().nullable().optional(),
  summary: z.string().optional(),
  keywords: z.array(z.string()).optional(),
  event_types: z.array(EventTypeSchema).optional(),
  participation: ParticipationDisplaySchema.optional(),
  is_visible: z.boolean().optional(),
}).strict();
export type EventOverridePatch = z.infer<typeof EventOverridePatchSchema>;

// ==============================================================================
// Program List Parser Models (Offline list parser output)
// ==============================================================================

export const ParsedProgramListItemSchema = z.object({
  discovered_detail_url: z.string().min(1),
  list_title: z.string().min(1),
  raw_tags: z.array(z.string()),
  official_categories: z.array(z.string()),
  official_format_tags: z.array(z.string()),
  unclassified_tags: z.array(z.string()),
});
export type ParsedProgramListItem = z.infer<typeof ParsedProgramListItemSchema>;

export const ParsedProgramListSchema = z.object({
  items: z.array(ParsedProgramListItemSchema),
  official_category_definitions: z.array(z.string()),
});
export type ParsedProgramList = z.infer<typeof ParsedProgramListSchema>;

// ==============================================================================
// Detail Page Fetch Models (HTTP fetch boundary output)
// ==============================================================================

export const CanonicalStatusSchema = z.enum([
  'MATCH_FINAL',           // Resolves to final_url (prioritized even if matching discovered as well)
  'MATCH_DISCOVERED_ONLY', // Resolves to discovered_detail_url but differs from final_url
  'SAME_HOST_DIFFERENT',   // Same host (e.g. no-maps.jp) but different path/query
  'EXTERNAL_HOST',         // Host differs from final_url host
  'INVALID',               // Value is unparseable as a URL
  'NONE',                  // link[rel="canonical"] is missing
]);
export type CanonicalStatus = z.infer<typeof CanonicalStatusSchema>;

export const FetchedDetailPageResultSchema = z.object({
  discovered_detail_url: z.string().min(1),
  requested_url: z.string().min(1),
  final_url: z.string().min(1),
  http_status: z.number().int(),
  content_type: z.string().nullable(),
  html: z.string(),
  canonical_url_raw: z.string().nullable(),
  canonical_status: CanonicalStatusSchema,
  fetched_at: z.string(), // ISO 8601
});
export type FetchedDetailPageResult = z.infer<typeof FetchedDetailPageResultSchema>;

// ==============================================================================
// Ingestion & Change Detection Models
// ==============================================================================

export const EventSourceCandidateSchema = z.object({
  source_kind: z.string().default('nomaps_official'),
  edition_year: z.number().int().default(2026),
  official_url: z.string().url(),
  discovered_from_url: z.string().url(),
  discovered_detail_url: z.string().url(),
  requested_url: z.string().url(),
  final_url: z.string().url(),
  canonical_url_raw: z.string().nullable(),
  canonical_status: CanonicalStatusSchema,
  title: z.string().min(1),
  official_tags_raw: z.array(z.string()),
  official_categories: z.array(z.string()),
  official_format_tags: z.array(z.string()),
  schedule: ScheduleSchema,
  venue_name: z.string().min(1),
  venue_address: z.string().nullable(),
  venue_url: z.string().nullable(),
  participation_raw: z.string(),
  official_description: z.string().nullable(),
  raw_html_hash: z.string(),
  normalized_description_hash: z.string(),
  source_hashes: z.record(z.string(), z.string()),
  fetched_at: z.string(),
  last_parsed_at: z.string(),
});
export type EventSourceCandidate = z.infer<typeof EventSourceCandidateSchema>;

export const ChangeDetectionStatusSchema = z.enum([
  'NEW',
  'UNCHANGED',
  'CHANGED',
]);
export type ChangeDetectionStatus = z.infer<typeof ChangeDetectionStatusSchema>;

export const GeneratedDataImpactSchema = z.object({
  affects_summary: z.boolean(),
  affects_keywords: z.boolean(),
  affects_event_types: z.boolean(),
  affects_embedding: z.boolean(),
  affects_participation: z.boolean(),
  affects_schedule: z.boolean(),
  affects_venue: z.boolean(),
});
export type GeneratedDataImpact = z.infer<typeof GeneratedDataImpactSchema>;

export const FieldChangeDetailSchema = z.object({
  field: z.string(),
  previous_hash: z.string().optional(),
  current_hash: z.string(),
});
export type FieldChangeDetail = z.infer<typeof FieldChangeDetailSchema>;

export const ChangeDetectionResultSchema = z.object({
  status: ChangeDetectionStatusSchema,
  event_id: z.string().nullable(),
  previous_source_revision: z.number().int().nullable(),
  next_source_revision: z.number().int(),
  should_increment_revision: z.boolean(),
  changed_fields: z.array(z.string()),
  field_changes: z.array(FieldChangeDetailSchema),
  raw_html_changed: z.boolean(),
  normalized_description_changed: z.boolean(),
  generated_data_impact: GeneratedDataImpactSchema,
});
export type ChangeDetectionResult = z.infer<typeof ChangeDetectionResultSchema>;

// ==============================================================================
// Event Type Resolution (Deterministic Multi-Tier Resolver)
// ==============================================================================
export * from './event-type-resolver';

// ==============================================================================
// Search Document Models & Deterministic Builder
// ==============================================================================
export * from './search-document';

// ==============================================================================
// Query Parser Models & Daypart Ranges
// ==============================================================================
export * from './query-parser-models';

// ==============================================================================
// Participation Resolution & Deterministic Display Contracts
// ==============================================================================
export * from './participation-resolver';

// ==============================================================================
// Google Calendar Deterministic URL Helper
// ==============================================================================
export * from './calendar-helper';
export * from './general-qa';
