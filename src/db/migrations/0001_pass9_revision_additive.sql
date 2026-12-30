ALTER TABLE "mochi_state" ADD COLUMN IF NOT EXISTS "search_engine" text DEFAULT 'duckduckgo' NOT NULL;--> statement-breakpoint
ALTER TABLE "mochi_state" ADD COLUMN IF NOT EXISTS "search_custom_url" text;--> statement-breakpoint
ALTER TABLE "mochi_state" ADD COLUMN IF NOT EXISTS "search_open_in_new_tab" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "mochi_state" ADD COLUMN IF NOT EXISTS "mochi_proactive_bubbles" boolean DEFAULT true NOT NULL;--> statement-breakpoint
ALTER TABLE "mochi_state" ADD COLUMN IF NOT EXISTS "bowl_x_ratio" real DEFAULT 0.78 NOT NULL;--> statement-breakpoint
ALTER TABLE "mochi_state" ADD COLUMN IF NOT EXISTS "bowl_food_level" integer DEFAULT 100 NOT NULL;--> statement-breakpoint
ALTER TABLE "mochi_state" ADD COLUMN IF NOT EXISTS "bowl_last_refill_at" bigint;--> statement-breakpoint
ALTER TABLE "mochi_state" ADD COLUMN IF NOT EXISTS "bowl_auto_refill_mins" integer DEFAULT 45 NOT NULL;--> statement-breakpoint
ALTER TABLE "pinned_sites" ADD COLUMN IF NOT EXISTS "shell_color" text;