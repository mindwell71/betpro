ALTER TYPE "public"."competition_metric" ADD VALUE 'depositing_signups';--> statement-breakpoint
ALTER TABLE "agent_competitions" ADD COLUMN "min_deposit_cents" integer DEFAULT 0 NOT NULL;