CREATE TYPE "public"."commission_kind" AS ENUM('first_deposit', 'ticket_stake');--> statement-breakpoint
CREATE TYPE "public"."commission_status" AS ENUM('earned', 'reversed');--> statement-breakpoint
CREATE TABLE "agent_commissions" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"agent_id" integer NOT NULL,
	"customer_id" integer NOT NULL,
	"kind" "commission_kind" NOT NULL,
	"source_ref" varchar(64) NOT NULL,
	"base_amount_cents" bigint NOT NULL,
	"rate_bp" integer NOT NULL,
	"cap_cents" integer NOT NULL,
	"amount_cents" bigint NOT NULL,
	"status" "commission_status" DEFAULT 'earned' NOT NULL,
	"reversed_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "agent_commissions_amount_nonneg" CHECK ("agent_commissions"."amount_cents" >= 0 and "agent_commissions"."base_amount_cents" >= 0)
);
--> statement-breakpoint
ALTER TABLE "agents" ADD COLUMN "first_deposit_rate_bp" integer DEFAULT 2500 NOT NULL;--> statement-breakpoint
ALTER TABLE "agents" ADD COLUMN "first_deposit_cap_cents" integer DEFAULT 300 NOT NULL;--> statement-breakpoint
ALTER TABLE "agents" ADD COLUMN "ticket_stake_rate_bp" integer DEFAULT 3000 NOT NULL;--> statement-breakpoint
ALTER TABLE "agents" ADD COLUMN "ticket_cap_cents" integer DEFAULT 300 NOT NULL;--> statement-breakpoint
ALTER TABLE "agent_commissions" ADD CONSTRAINT "agent_commissions_agent_id_agents_id_fk" FOREIGN KEY ("agent_id") REFERENCES "public"."agents"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "agent_commissions" ADD CONSTRAINT "agent_commissions_customer_id_users_id_fk" FOREIGN KEY ("customer_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "agent_commissions_source_uq" ON "agent_commissions" USING btree ("kind","source_ref");--> statement-breakpoint
CREATE UNIQUE INDEX "agent_commissions_first_deposit_uq" ON "agent_commissions" USING btree ("customer_id") WHERE "agent_commissions"."kind" = 'first_deposit';--> statement-breakpoint
CREATE INDEX "agent_commissions_agent_idx" ON "agent_commissions" USING btree ("agent_id","created_at");