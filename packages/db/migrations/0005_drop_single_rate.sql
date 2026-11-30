ALTER TABLE "agents" DROP CONSTRAINT "agents_rate_range";--> statement-breakpoint
ALTER TABLE "agents" DROP COLUMN "commission_basis";--> statement-breakpoint
ALTER TABLE "agents" DROP COLUMN "commission_rate_bp";--> statement-breakpoint
ALTER TABLE "agents" ADD CONSTRAINT "agents_plan_range" CHECK ("agents"."first_deposit_rate_bp" between 0 and 10000 and "agents"."ticket_stake_rate_bp" between 0 and 10000 and "agents"."first_deposit_cap_cents" >= 0 and "agents"."ticket_cap_cents" >= 0);--> statement-breakpoint
DROP TYPE "public"."commission_basis";