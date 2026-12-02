CREATE TYPE "public"."bonus_grant_status" AS ENUM('active', 'used', 'expired', 'cancelled');--> statement-breakpoint
CREATE TYPE "public"."free_spin_status" AS ENUM('available', 'used', 'expired', 'cancelled');--> statement-breakpoint
ALTER TYPE "public"."ledger_txn_kind" ADD VALUE 'bonus_stake';--> statement-breakpoint
ALTER TYPE "public"."ledger_txn_kind" ADD VALUE 'bonus_refund';--> statement-breakpoint
ALTER TYPE "public"."ledger_txn_kind" ADD VALUE 'bonus_expired';--> statement-breakpoint
ALTER TYPE "public"."wallet_account_kind" ADD VALUE 'player_bonus';--> statement-breakpoint
CREATE TABLE "bonus_grants" (
	"id" serial PRIMARY KEY NOT NULL,
	"user_id" integer NOT NULL,
	"amount_cents" bigint NOT NULL,
	"remaining_cents" bigint NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"status" "bonus_grant_status" DEFAULT 'active' NOT NULL,
	"source" varchar(120) NOT NULL,
	"reference" varchar(100) NOT NULL,
	"created_by_admin_id" integer,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "bonus_grants_amounts" CHECK ("bonus_grants"."amount_cents" > 0 and "bonus_grants"."remaining_cents" >= 0 and "bonus_grants"."remaining_cents" <= "bonus_grants"."amount_cents")
);
--> statement-breakpoint
CREATE TABLE "free_spins" (
	"id" serial PRIMARY KEY NOT NULL,
	"user_id" integer NOT NULL,
	"game" varchar(40) DEFAULT 'aviator' NOT NULL,
	"spins" integer NOT NULL,
	"spins_used" integer DEFAULT 0 NOT NULL,
	"spin_value_cents" integer NOT NULL,
	"max_win_cents" bigint DEFAULT 0 NOT NULL,
	"winnings_cents" bigint DEFAULT 0 NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"status" "free_spin_status" DEFAULT 'available' NOT NULL,
	"source" varchar(120) NOT NULL,
	"request_id" varchar(64) NOT NULL,
	"created_by_admin_id" integer,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "free_spins_counts" CHECK ("free_spins"."spins" > 0 and "free_spins"."spins_used" >= 0 and "free_spins"."spins_used" <= "free_spins"."spins" and "free_spins"."spin_value_cents" > 0)
);
--> statement-breakpoint
ALTER TABLE "wallet_accounts" DROP CONSTRAINT "wallet_player_nonneg";--> statement-breakpoint
ALTER TABLE "wallet_accounts" DROP CONSTRAINT "wallet_player_has_user";--> statement-breakpoint
DROP INDEX "wallet_accounts_user_uq";--> statement-breakpoint
ALTER TABLE "tickets" ADD COLUMN "bonus_stake" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "tickets" ADD COLUMN "bonus_max_win_cents" bigint;--> statement-breakpoint
ALTER TABLE "tickets" ADD COLUMN "bonus_expires_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "bonus_grants" ADD CONSTRAINT "bonus_grants_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bonus_grants" ADD CONSTRAINT "bonus_grants_created_by_admin_id_admin_users_id_fk" FOREIGN KEY ("created_by_admin_id") REFERENCES "public"."admin_users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "free_spins" ADD CONSTRAINT "free_spins_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "free_spins" ADD CONSTRAINT "free_spins_created_by_admin_id_admin_users_id_fk" FOREIGN KEY ("created_by_admin_id") REFERENCES "public"."admin_users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "bonus_grants_reference_uq" ON "bonus_grants" USING btree ("reference");--> statement-breakpoint
CREATE INDEX "bonus_grants_user_idx" ON "bonus_grants" USING btree ("user_id","status","expires_at");--> statement-breakpoint
CREATE UNIQUE INDEX "free_spins_request_uq" ON "free_spins" USING btree ("request_id");--> statement-breakpoint
CREATE INDEX "free_spins_user_idx" ON "free_spins" USING btree ("user_id","status");--> statement-breakpoint
CREATE UNIQUE INDEX "wallet_accounts_user_kind_uq" ON "wallet_accounts" USING btree ("user_id","kind");--> statement-breakpoint
ALTER TABLE "wallet_accounts" ADD CONSTRAINT "wallet_player_nonneg" CHECK ("wallet_accounts"."kind"::text not in ('player', 'player_bonus') or "wallet_accounts"."balance_cents" >= 0);--> statement-breakpoint
ALTER TABLE "wallet_accounts" ADD CONSTRAINT "wallet_player_has_user" CHECK (("wallet_accounts"."kind"::text in ('player', 'player_bonus')) = ("wallet_accounts"."user_id" is not null));