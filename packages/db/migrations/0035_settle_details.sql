ALTER TABLE "events" ADD COLUMN "finished_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "events" ADD COLUMN "final_details_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "events" ADD COLUMN "match_players" jsonb;--> statement-breakpoint
-- Matches that already finished (e.g. yesterday): treat them as finished since their last update.
UPDATE "events" SET "finished_at" = coalesce("details_updated_at", "updated_at", "starts_at" + interval '2 hours') WHERE "status" = 'finished' AND "finished_at" IS NULL;
