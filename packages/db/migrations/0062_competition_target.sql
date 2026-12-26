ALTER TABLE "agent_competitions" ADD COLUMN "target_to_beat" bigint;--> statement-breakpoint
ALTER TABLE "agent_competitions" ADD COLUMN "target_required" boolean DEFAULT false NOT NULL;