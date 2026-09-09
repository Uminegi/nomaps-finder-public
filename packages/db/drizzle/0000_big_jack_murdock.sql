CREATE TABLE "events" (
	"id" varchar(128) PRIMARY KEY NOT NULL,
	"source_kind" varchar(64) DEFAULT 'nomaps_official' NOT NULL,
	"edition_year" integer DEFAULT 2026 NOT NULL,
	"official_url" text NOT NULL,
	"discovered_from_url" text,
	"discovered_detail_url" text,
	"canonical_url_raw" text,
	"title" text NOT NULL,
	"official_tags_raw" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"official_categories" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"official_format_tags" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"schedule_start_date_raw" varchar(64) NOT NULL,
	"schedule_end_date_raw" varchar(64) NOT NULL,
	"schedule_start_time_raw" varchar(64) NOT NULL,
	"schedule_end_time_raw" varchar(64) NOT NULL,
	"schedule_start_date" varchar(16),
	"schedule_end_date" varchar(16),
	"schedule_start_time" varchar(16),
	"schedule_end_time" varchar(16),
	"schedule_timezone" varchar(64) DEFAULT 'Asia/Tokyo' NOT NULL,
	"schedule_kind" varchar(64) DEFAULT 'SINGLE_DAY_TIMED' NOT NULL,
	"schedule_start_at" timestamp with time zone,
	"schedule_end_at" timestamp with time zone,
	"venue_name" text NOT NULL,
	"venue_address" text,
	"venue_url" text,
	"participation_raw" text NOT NULL,
	"official_description" text NOT NULL,
	"description_blocks" jsonb,
	"speakers" jsonb,
	"first_seen_at" timestamp with time zone DEFAULT now() NOT NULL,
	"last_seen_at" timestamp with time zone,
	"last_fetch_attempt_at" timestamp with time zone,
	"last_fetched_at" timestamp with time zone,
	"last_parsed_at" timestamp with time zone,
	"source_reported_updated_at" timestamp with time zone,
	"source_revision" integer DEFAULT 1 NOT NULL,
	"source_hashes" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"validation_issues" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"visibility" varchar(32) DEFAULT 'PUBLISHED' NOT NULL,
	"disappearance_state" varchar(32) DEFAULT 'ACTIVE' NOT NULL,
	"generated_summary" text,
	"generated_keywords" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"generated_event_types" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"generation_input_hash" varchar(128),
	"prompt_version" varchar(64),
	"llm_provider" varchar(64),
	"llm_model" varchar(128),
	"generated_at" timestamp with time zone,
	"generation_state" varchar(32) DEFAULT 'UNPROCESSED' NOT NULL,
	"participation_registration_status" varchar(32) DEFAULT 'UNKNOWN',
	"participation_display_pattern" varchar(64) DEFAULT 'UNKNOWN',
	"participation_price_rows" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"participation_note" text,
	"participation_rule_id" varchar(128),
	"participation_rule_version" integer,
	"participation_needs_review" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "event_overrides" (
	"event_id" varchar(128) PRIMARY KEY NOT NULL,
	"patch" jsonb NOT NULL,
	"base_source_hashes" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"base_generated_revision" integer,
	"override_revision" integer DEFAULT 1 NOT NULL,
	"edited_by" varchar(128) NOT NULL,
	"edited_at" timestamp with time zone DEFAULT now() NOT NULL,
	"reason" text NOT NULL,
	"evidence_url" text,
	"evidence_note" text,
	"review_flags" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "event_embeddings" (
	"id" varchar(128) PRIMARY KEY NOT NULL,
	"event_id" varchar(128) NOT NULL,
	"chunk_index" integer DEFAULT 0 NOT NULL,
	"search_text" text NOT NULL,
	"search_text_hash" varchar(128) NOT NULL,
	"search_text_version" varchar(32) DEFAULT 'v1' NOT NULL,
	"embedding_space_id" varchar(128) NOT NULL,
	"provider" varchar(64) NOT NULL,
	"model" varchar(128) NOT NULL,
	"dimensions" integer NOT NULL,
	"embedding" vector,
	"indexed_at" timestamp with time zone DEFAULT now() NOT NULL,
	"status" varchar(32) DEFAULT 'ACTIVE' NOT NULL,
	"error_code" varchar(64)
);
--> statement-breakpoint
CREATE TABLE "general_documents" (
	"id" varchar(128) PRIMARY KEY NOT NULL,
	"category" varchar(64) NOT NULL,
	"edition_year" integer DEFAULT 2026 NOT NULL,
	"title" text NOT NULL,
	"content" text NOT NULL,
	"sources" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"checked_at" timestamp with time zone,
	"status" varchar(32) DEFAULT 'DRAFT' NOT NULL,
	"content_hash" varchar(128) NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	"dependent_rule_ids" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "updater_settings" (
	"id" varchar(64) PRIMARY KEY DEFAULT 'default' NOT NULL,
	"target_year" integer DEFAULT 2026 NOT NULL,
	"source_allowlist" jsonb DEFAULT '["https://no-maps.jp/"]'::jsonb NOT NULL,
	"auto_update_enabled" boolean DEFAULT false NOT NULL,
	"schedule_cron" varchar(64) DEFAULT '0 */6 * * *' NOT NULL,
	"schedule_timezone" varchar(64) DEFAULT 'Asia/Tokyo' NOT NULL,
	"settings_revision" integer DEFAULT 1 NOT NULL,
	"trigger_schedule_id" varchar(128),
	"schedule_sync_state" varchar(32) DEFAULT 'PENDING' NOT NULL,
	"crawl_interval_ms" integer DEFAULT 2000 NOT NULL,
	"concurrency" integer DEFAULT 1 NOT NULL,
	"timeout_ms" integer DEFAULT 30000 NOT NULL,
	"retry_limit" integer DEFAULT 3 NOT NULL,
	"generation_policy" varchar(64) DEFAULT 'ON_DIFF_ONLY' NOT NULL,
	"participation_rule_set" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"updated_by" varchar(128),
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "update_runs" (
	"id" varchar(128) PRIMARY KEY NOT NULL,
	"external_run_id" varchar(128),
	"environment" varchar(32) DEFAULT 'development' NOT NULL,
	"job_type" varchar(64) NOT NULL,
	"requested_by" varchar(128) NOT NULL,
	"trigger_kind" varchar(32) NOT NULL,
	"requested_at" timestamp with time zone DEFAULT now() NOT NULL,
	"started_at" timestamp with time zone,
	"finished_at" timestamp with time zone,
	"status" varchar(32) DEFAULT 'QUEUED' NOT NULL,
	"settings_revision" integer NOT NULL,
	"counts" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"warnings" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"error_summary" text,
	"per_event_results" jsonb,
	"estimated_usage" jsonb
);
--> statement-breakpoint
CREATE TABLE "event_changes" (
	"id" varchar(128) PRIMARY KEY NOT NULL,
	"entity_type" varchar(64) NOT NULL,
	"entity_id" varchar(128) NOT NULL,
	"event_id" varchar(128),
	"operation" varchar(64) NOT NULL,
	"field_paths" jsonb NOT NULL,
	"old_values" jsonb,
	"new_values" jsonb,
	"actor_type" varchar(32) NOT NULL,
	"actor_id" varchar(128) NOT NULL,
	"reason" text,
	"source_url" text,
	"run_id" varchar(128),
	"occurred_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "event_overrides" ADD CONSTRAINT "event_overrides_event_id_events_id_fk" FOREIGN KEY ("event_id") REFERENCES "public"."events"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "event_embeddings" ADD CONSTRAINT "event_embeddings_event_id_events_id_fk" FOREIGN KEY ("event_id") REFERENCES "public"."events"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "events_source_official_url_idx" ON "events" USING btree ("source_kind","official_url");--> statement-breakpoint
CREATE INDEX "events_schedule_start_at_idx" ON "events" USING btree ("schedule_start_at");--> statement-breakpoint
CREATE INDEX "events_schedule_end_at_idx" ON "events" USING btree ("schedule_end_at");--> statement-breakpoint
CREATE INDEX "events_visibility_idx" ON "events" USING btree ("visibility");--> statement-breakpoint
CREATE UNIQUE INDEX "event_embeddings_space_chunk_idx" ON "event_embeddings" USING btree ("event_id","chunk_index","embedding_space_id");--> statement-breakpoint
CREATE INDEX "event_embeddings_event_id_idx" ON "event_embeddings" USING btree ("event_id");--> statement-breakpoint
CREATE INDEX "event_embeddings_space_id_idx" ON "event_embeddings" USING btree ("embedding_space_id");--> statement-breakpoint
CREATE UNIQUE INDEX "general_docs_category_year_title_idx" ON "general_documents" USING btree ("category","edition_year","title");--> statement-breakpoint
CREATE INDEX "general_docs_category_idx" ON "general_documents" USING btree ("category");--> statement-breakpoint
CREATE INDEX "general_docs_status_idx" ON "general_documents" USING btree ("status");--> statement-breakpoint
CREATE INDEX "update_runs_status_idx" ON "update_runs" USING btree ("status");--> statement-breakpoint
CREATE INDEX "update_runs_requested_at_idx" ON "update_runs" USING btree ("requested_at");--> statement-breakpoint
CREATE INDEX "event_changes_entity_idx" ON "event_changes" USING btree ("entity_type","entity_id");--> statement-breakpoint
CREATE INDEX "event_changes_event_id_idx" ON "event_changes" USING btree ("event_id");--> statement-breakpoint
CREATE INDEX "event_changes_occurred_at_idx" ON "event_changes" USING btree ("occurred_at");