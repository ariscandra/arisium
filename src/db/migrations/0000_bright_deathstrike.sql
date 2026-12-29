CREATE TABLE "account" (
	"id" text PRIMARY KEY NOT NULL,
	"account_id" text NOT NULL,
	"provider_id" text NOT NULL,
	"user_id" text NOT NULL,
	"access_token" text,
	"refresh_token" text,
	"id_token" text,
	"access_token_expires_at" timestamp,
	"refresh_token_expires_at" timestamp,
	"scope" text,
	"password" text,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "document_chapters" (
	"id" uuid PRIMARY KEY NOT NULL,
	"user_id" text NOT NULL,
	"document_id" uuid NOT NULL,
	"chapter_index" integer NOT NULL,
	"title" text NOT NULL,
	"content_markdown" text NOT NULL,
	"raw_snapshot" text,
	"word_count" integer DEFAULT 0 NOT NULL,
	"scroll_offset_px" integer DEFAULT 0 NOT NULL,
	"created_at" bigint NOT NULL,
	"updated_at" bigint NOT NULL,
	"deleted_at" bigint
);
--> statement-breakpoint
CREATE TABLE "library_items" (
	"id" uuid PRIMARY KEY NOT NULL,
	"user_id" text NOT NULL,
	"title" text NOT NULL,
	"author" text,
	"source_type" text NOT NULL,
	"source_url" text,
	"summary" text,
	"tags" text[] DEFAULT '{}'::text[] NOT NULL,
	"cover_accent" text DEFAULT 'indigo' NOT NULL,
	"word_count" integer DEFAULT 0 NOT NULL,
	"chapter_count" integer DEFAULT 1 NOT NULL,
	"is_bookmarked" boolean DEFAULT false NOT NULL,
	"current_chapter_index" integer DEFAULT 0 NOT NULL,
	"scroll_progress" real DEFAULT 0 NOT NULL,
	"last_read_at" bigint,
	"created_at" bigint NOT NULL,
	"updated_at" bigint NOT NULL,
	"deleted_at" bigint
);
--> statement-breakpoint
CREATE TABLE "mochi_state" (
	"id" text PRIMARY KEY DEFAULT 'singleton' NOT NULL,
	"user_id" text NOT NULL,
	"energy" real DEFAULT 85 NOT NULL,
	"boredom" real DEFAULT 20 NOT NULL,
	"affection" real DEFAULT 75 NOT NULL,
	"last_tick_at" bigint NOT NULL,
	"last_fed_at" bigint,
	"pos_x_ratio" real DEFAULT 0.55 NOT NULL,
	"activity_level" text DEFAULT 'normal' NOT NULL,
	"stay_here" boolean DEFAULT false NOT NULL,
	"sfx_enabled" boolean DEFAULT false NOT NULL,
	"proactive_nudges_enabled" boolean DEFAULT true NOT NULL,
	"show_ambient_greetings" boolean DEFAULT true NOT NULL,
	"reader_prefs" jsonb NOT NULL,
	"created_at" bigint NOT NULL,
	"updated_at" bigint NOT NULL,
	"deleted_at" bigint,
	CONSTRAINT "mochi_state_user_id_unique" UNIQUE("user_id")
);
--> statement-breakpoint
CREATE TABLE "mochi_threads" (
	"id" uuid PRIMARY KEY NOT NULL,
	"user_id" text NOT NULL,
	"title" text NOT NULL,
	"route_context" text,
	"messages_json" jsonb NOT NULL,
	"created_at" bigint NOT NULL,
	"updated_at" bigint NOT NULL,
	"deleted_at" bigint
);
--> statement-breakpoint
CREATE TABLE "notes" (
	"id" uuid PRIMARY KEY NOT NULL,
	"user_id" text NOT NULL,
	"title" text NOT NULL,
	"kind" text DEFAULT 'learning' NOT NULL,
	"content_markdown" text DEFAULT '' NOT NULL,
	"previous_tidy_backup" text,
	"tags" text[] DEFAULT '{}'::text[] NOT NULL,
	"is_pinned" boolean DEFAULT false NOT NULL,
	"word_count" integer DEFAULT 0 NOT NULL,
	"last_brainstorm_prompt" text,
	"last_brainstorm_at" bigint,
	"created_at" bigint NOT NULL,
	"updated_at" bigint NOT NULL,
	"deleted_at" bigint
);
--> statement-breakpoint
CREATE TABLE "pinned_sites" (
	"id" uuid PRIMARY KEY NOT NULL,
	"user_id" text NOT NULL,
	"title" text NOT NULL,
	"url" text NOT NULL,
	"category" text DEFAULT 'dle' NOT NULL,
	"visual_type" text DEFAULT 'cartridge' NOT NULL,
	"accent_color" text DEFAULT 'indigo' NOT NULL,
	"icon_url" text,
	"description" text,
	"sort_order" integer DEFAULT 1000 NOT NULL,
	"played_date" text,
	"last_visited_at" bigint,
	"created_at" bigint NOT NULL,
	"updated_at" bigint NOT NULL,
	"deleted_at" bigint
);
--> statement-breakpoint
CREATE TABLE "session" (
	"id" text PRIMARY KEY NOT NULL,
	"expires_at" timestamp NOT NULL,
	"token" text NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL,
	"ip_address" text,
	"user_agent" text,
	"user_id" text NOT NULL,
	CONSTRAINT "session_token_unique" UNIQUE("token")
);
--> statement-breakpoint
CREATE TABLE "tasks" (
	"id" uuid PRIMARY KEY NOT NULL,
	"user_id" text NOT NULL,
	"title" text NOT NULL,
	"description" text,
	"column_id" text DEFAULT 'todo' NOT NULL,
	"sort_order" integer DEFAULT 1000 NOT NULL,
	"priority" text DEFAULT 'medium' NOT NULL,
	"tags" text[] DEFAULT '{}'::text[] NOT NULL,
	"due_at" bigint,
	"is_all_day" boolean DEFAULT true NOT NULL,
	"sync_to_calendar" boolean DEFAULT true NOT NULL,
	"gcal_event_id" text,
	"gcal_sync_status" text DEFAULT 'none' NOT NULL,
	"gcal_last_error" text,
	"completed_at" bigint,
	"created_at" bigint NOT NULL,
	"updated_at" bigint NOT NULL,
	"deleted_at" bigint
);
--> statement-breakpoint
CREATE TABLE "user" (
	"id" text PRIMARY KEY NOT NULL,
	"name" text NOT NULL,
	"email" text NOT NULL,
	"email_verified" boolean DEFAULT false NOT NULL,
	"image" text,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL,
	CONSTRAINT "user_email_unique" UNIQUE("email")
);
--> statement-breakpoint
CREATE TABLE "verification" (
	"id" text PRIMARY KEY NOT NULL,
	"identifier" text NOT NULL,
	"value" text NOT NULL,
	"expires_at" timestamp NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "account" ADD CONSTRAINT "account_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "document_chapters" ADD CONSTRAINT "document_chapters_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "document_chapters" ADD CONSTRAINT "document_chapters_document_id_library_items_id_fk" FOREIGN KEY ("document_id") REFERENCES "public"."library_items"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "library_items" ADD CONSTRAINT "library_items_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "mochi_state" ADD CONSTRAINT "mochi_state_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "mochi_threads" ADD CONSTRAINT "mochi_threads_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "notes" ADD CONSTRAINT "notes_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pinned_sites" ADD CONSTRAINT "pinned_sites_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "session" ADD CONSTRAINT "session_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tasks" ADD CONSTRAINT "tasks_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "account_user_id_idx" ON "account" USING btree ("user_id");--> statement-breakpoint
CREATE UNIQUE INDEX "document_chapters_doc_idx_uniq" ON "document_chapters" USING btree ("document_id","chapter_index");--> statement-breakpoint
CREATE INDEX "document_chapters_user_updated_idx" ON "document_chapters" USING btree ("user_id","updated_at");--> statement-breakpoint
CREATE INDEX "library_items_user_updated_idx" ON "library_items" USING btree ("user_id","updated_at");--> statement-breakpoint
CREATE INDEX "library_items_user_last_read_idx" ON "library_items" USING btree ("user_id","last_read_at");--> statement-breakpoint
CREATE INDEX "mochi_state_user_updated_idx" ON "mochi_state" USING btree ("user_id","updated_at");--> statement-breakpoint
CREATE INDEX "mochi_threads_user_updated_idx" ON "mochi_threads" USING btree ("user_id","updated_at");--> statement-breakpoint
CREATE INDEX "notes_user_updated_idx" ON "notes" USING btree ("user_id","updated_at");--> statement-breakpoint
CREATE INDEX "notes_user_kind_idx" ON "notes" USING btree ("user_id","kind");--> statement-breakpoint
CREATE INDEX "pinned_sites_user_updated_idx" ON "pinned_sites" USING btree ("user_id","updated_at");--> statement-breakpoint
CREATE INDEX "pinned_sites_user_cat_sort_idx" ON "pinned_sites" USING btree ("user_id","category","sort_order");--> statement-breakpoint
CREATE INDEX "session_user_id_idx" ON "session" USING btree ("user_id");--> statement-breakpoint
CREATE INDEX "tasks_user_col_sort_idx" ON "tasks" USING btree ("user_id","column_id","sort_order");--> statement-breakpoint
CREATE INDEX "tasks_user_due_idx" ON "tasks" USING btree ("user_id","due_at");--> statement-breakpoint
CREATE INDEX "tasks_user_updated_idx" ON "tasks" USING btree ("user_id","updated_at");--> statement-breakpoint
CREATE INDEX "verification_identifier_idx" ON "verification" USING btree ("identifier");