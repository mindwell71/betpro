ALTER TABLE "competitions" ADD COLUMN "season" smallint;--> statement-breakpoint
ALTER TABLE "competitions" ADD COLUMN "standings" jsonb;--> statement-breakpoint
ALTER TABLE "competitions" ADD COLUMN "standings_updated_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "events" ADD COLUMN "match_events" jsonb;--> statement-breakpoint
ALTER TABLE "events" ADD COLUMN "match_stats" jsonb;--> statement-breakpoint
ALTER TABLE "events" ADD COLUMN "details_updated_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "teams" ADD COLUMN "country" varchar(80);--> statement-breakpoint
ALTER TABLE "teams" ADD COLUMN "founded" smallint;--> statement-breakpoint
ALTER TABLE "teams" ADD COLUMN "venue_name" varchar(120);--> statement-breakpoint
ALTER TABLE "teams" ADD COLUMN "venue_city" varchar(80);--> statement-breakpoint
ALTER TABLE "teams" ADD COLUMN "info_updated_at" timestamp with time zone;