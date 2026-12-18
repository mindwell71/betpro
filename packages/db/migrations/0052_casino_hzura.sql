CREATE TYPE "public"."casino_txn_operation" AS ENUM('debit', 'credit', 'rollback');--> statement-breakpoint
CREATE TYPE "public"."casino_txn_status" AS ENUM('applied', 'refused', 'noop');--> statement-breakpoint
ALTER TYPE "public"."ledger_txn_kind" ADD VALUE 'casino_bet';--> statement-breakpoint
ALTER TYPE "public"."ledger_txn_kind" ADD VALUE 'casino_win';--> statement-breakpoint
ALTER TYPE "public"."ledger_txn_kind" ADD VALUE 'casino_refund';--> statement-breakpoint
ALTER TYPE "public"."wallet_account_kind" ADD VALUE 'casino';--> statement-breakpoint
CREATE TABLE "casino_transactions" (
	"id" serial PRIMARY KEY NOT NULL,
	"provider" varchar(20) DEFAULT 'hzura' NOT NULL,
	"txn_id" varchar(128) NOT NULL,
	"user_id" integer NOT NULL,
	"operation" "casino_txn_operation" NOT NULL,
	"reason" varchar(20),
	"amount_cents" bigint NOT NULL,
	"currency" varchar(8) NOT NULL,
	"ref_txn_id" varchar(128),
	"round_id" varchar(128),
	"game_id" varchar(128),
	"status" "casino_txn_status" NOT NULL,
	"error" varchar(40),
	"rolled_back" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "casino_transactions" ADD CONSTRAINT "casino_transactions_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "casino_txn_provider_txn_uq" ON "casino_transactions" USING btree ("provider","txn_id");--> statement-breakpoint
CREATE INDEX "casino_txn_user_idx" ON "casino_transactions" USING btree ("user_id","id");--> statement-breakpoint
CREATE INDEX "casino_txn_ref_idx" ON "casino_transactions" USING btree ("provider","ref_txn_id");--> statement-breakpoint
CREATE INDEX "casino_txn_created_idx" ON "casino_transactions" USING btree ("created_at");