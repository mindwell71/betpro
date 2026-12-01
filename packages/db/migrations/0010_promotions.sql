CREATE TYPE "public"."competition_metric" AS ENUM('signups', 'first_deposits', 'deposit_volume', 'stake_volume');--> statement-breakpoint
CREATE TYPE "public"."free_bet_status" AS ENUM('available', 'used', 'expired', 'cancelled');--> statement-breakpoint
CREATE TYPE "public"."promotion_type" AS ENUM('deposit', 'cashback', 'big_friday');--> statement-breakpoint
ALTER TYPE "public"."commission_kind" ADD VALUE 'competition_bonus';--> statement-breakpoint
ALTER TYPE "public"."ledger_txn_kind" ADD VALUE 'bonus';--> statement-breakpoint
ALTER TYPE "public"."wallet_account_kind" ADD VALUE 'promotions';--> statement-breakpoint
CREATE TABLE "agent_competitions" (
	"id" serial PRIMARY KEY NOT NULL,
	"name" varchar(80) NOT NULL,
	"description" varchar(300),
	"metric" "competition_metric" NOT NULL,
	"starts_at" timestamp with time zone NOT NULL,
	"ends_at" timestamp with time zone NOT NULL,
	"active" boolean DEFAULT true NOT NULL,
	"tiers" jsonb NOT NULL,
	"created_by_admin_id" integer,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "free_bets" (
	"id" serial PRIMARY KEY NOT NULL,
	"user_id" integer NOT NULL,
	"amount_cents" bigint NOT NULL,
	"min_odds_milli" integer DEFAULT 1000 NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"status" "free_bet_status" DEFAULT 'available' NOT NULL,
	"source" varchar(120) NOT NULL,
	"used_ticket_id" bigint,
	"used_at" timestamp with time zone,
	"created_by_admin_id" integer,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "free_bets_amount_pos" CHECK ("free_bets"."amount_cents" > 0)
);
--> statement-breakpoint
CREATE TABLE "promotion_grants" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"promotion_id" integer,
	"user_id" integer NOT NULL,
	"reference" varchar(120) NOT NULL,
	"reward_type" varchar(10) NOT NULL,
	"amount_cents" bigint NOT NULL,
	"base_amount_cents" bigint NOT NULL,
	"free_bet_id" integer,
	"note" varchar(200),
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "promotion_grants_reference_unique" UNIQUE("reference")
);
--> statement-breakpoint
CREATE TABLE "promotions" (
	"id" serial PRIMARY KEY NOT NULL,
	"type" "promotion_type" NOT NULL,
	"name" varchar(80) NOT NULL,
	"description" varchar(300),
	"active" boolean DEFAULT false NOT NULL,
	"rules" jsonb NOT NULL,
	"starts_at" timestamp with time zone,
	"ends_at" timestamp with time zone,
	"created_by_admin_id" integer,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "agent_commissions" ALTER COLUMN "customer_id" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "tickets" ADD COLUMN "free_bet_id" integer;--> statement-breakpoint
ALTER TABLE "agent_competitions" ADD CONSTRAINT "agent_competitions_created_by_admin_id_admin_users_id_fk" FOREIGN KEY ("created_by_admin_id") REFERENCES "public"."admin_users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "free_bets" ADD CONSTRAINT "free_bets_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "free_bets" ADD CONSTRAINT "free_bets_created_by_admin_id_admin_users_id_fk" FOREIGN KEY ("created_by_admin_id") REFERENCES "public"."admin_users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "promotion_grants" ADD CONSTRAINT "promotion_grants_promotion_id_promotions_id_fk" FOREIGN KEY ("promotion_id") REFERENCES "public"."promotions"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "promotion_grants" ADD CONSTRAINT "promotion_grants_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "promotion_grants" ADD CONSTRAINT "promotion_grants_free_bet_id_free_bets_id_fk" FOREIGN KEY ("free_bet_id") REFERENCES "public"."free_bets"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "promotions" ADD CONSTRAINT "promotions_created_by_admin_id_admin_users_id_fk" FOREIGN KEY ("created_by_admin_id") REFERENCES "public"."admin_users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "free_bets_user_idx" ON "free_bets" USING btree ("user_id","status");--> statement-breakpoint
CREATE INDEX "promotion_grants_promo_idx" ON "promotion_grants" USING btree ("promotion_id","created_at");--> statement-breakpoint
CREATE INDEX "promotion_grants_user_idx" ON "promotion_grants" USING btree ("user_id");