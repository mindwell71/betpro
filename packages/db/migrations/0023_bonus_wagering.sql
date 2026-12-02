ALTER TYPE "public"."bonus_grant_status" ADD VALUE 'converted';--> statement-breakpoint
ALTER TABLE "bonus_grants" ADD COLUMN "wagering_required_cents" bigint DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "bonus_grants" ADD COLUMN "wagered_cents" bigint DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "bonus_grants" ADD COLUMN "parent_grant_id" integer;--> statement-breakpoint
ALTER TABLE "tickets" ADD COLUMN "wagering_grant_id" integer;--> statement-breakpoint
CREATE INDEX "bonus_grants_parent_idx" ON "bonus_grants" USING btree ("parent_grant_id");