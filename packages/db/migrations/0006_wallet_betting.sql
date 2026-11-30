CREATE TYPE "public"."ledger_txn_kind" AS ENUM('deposit', 'withdrawal', 'stake', 'payout', 'refund', 'adjustment');--> statement-breakpoint
CREATE TYPE "public"."selection_result" AS ENUM('pending', 'won', 'lost', 'void');--> statement-breakpoint
CREATE TYPE "public"."ticket_status" AS ENUM('open', 'won', 'lost', 'void');--> statement-breakpoint
CREATE TYPE "public"."wallet_account_kind" AS ENUM('player', 'house', 'cash_in', 'adjustments');--> statement-breakpoint
CREATE TABLE "ledger_entries" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"transaction_id" bigint NOT NULL,
	"account_id" integer NOT NULL,
	"amount_cents" bigint NOT NULL,
	"balance_after_cents" bigint NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "ledger_entry_nonzero" CHECK ("ledger_entries"."amount_cents" <> 0)
);
--> statement-breakpoint
CREATE TABLE "ledger_transactions" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"kind" "ledger_txn_kind" NOT NULL,
	"reference" varchar(100) NOT NULL,
	"description" varchar(200),
	"admin_id" integer,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "ledger_transactions_reference_unique" UNIQUE("reference")
);
--> statement-breakpoint
CREATE TABLE "sync_runs" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"job" varchar(40) NOT NULL,
	"started_at" timestamp with time zone DEFAULT now() NOT NULL,
	"finished_at" timestamp with time zone,
	"ok" boolean,
	"requests" integer DEFAULT 0 NOT NULL,
	"summary" jsonb,
	"error" text
);
--> statement-breakpoint
CREATE TABLE "ticket_selections" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"ticket_id" bigint NOT NULL,
	"selection_id" integer NOT NULL,
	"event_id" integer NOT NULL,
	"odds_milli" integer NOT NULL,
	"event_name" varchar(260) NOT NULL,
	"market_name" varchar(120) NOT NULL,
	"selection_name" varchar(120) NOT NULL,
	"result" "selection_result" DEFAULT 'pending' NOT NULL,
	"settled_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "tickets" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"user_id" integer NOT NULL,
	"stake_cents" bigint NOT NULL,
	"total_odds_milli" bigint NOT NULL,
	"potential_payout_cents" bigint NOT NULL,
	"status" "ticket_status" DEFAULT 'open' NOT NULL,
	"payout_cents" bigint,
	"placed_at" timestamp with time zone DEFAULT now() NOT NULL,
	"settled_at" timestamp with time zone,
	"void_reason" varchar(200),
	CONSTRAINT "tickets_stake_pos" CHECK ("tickets"."stake_cents" > 0)
);
--> statement-breakpoint
CREATE TABLE "wallet_accounts" (
	"id" serial PRIMARY KEY NOT NULL,
	"kind" "wallet_account_kind" NOT NULL,
	"user_id" integer,
	"currency" varchar(3) DEFAULT 'USD' NOT NULL,
	"balance_cents" bigint DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "wallet_player_nonneg" CHECK ("wallet_accounts"."kind" <> 'player' or "wallet_accounts"."balance_cents" >= 0),
	CONSTRAINT "wallet_player_has_user" CHECK (("wallet_accounts"."kind" = 'player') = ("wallet_accounts"."user_id" is not null))
);
--> statement-breakpoint
ALTER TABLE "events" ADD COLUMN "regulation_home_score" smallint;--> statement-breakpoint
ALTER TABLE "events" ADD COLUMN "regulation_away_score" smallint;--> statement-breakpoint
ALTER TABLE "events" ADD COLUMN "provider_status" varchar(8);--> statement-breakpoint
ALTER TABLE "ledger_entries" ADD CONSTRAINT "ledger_entries_transaction_id_ledger_transactions_id_fk" FOREIGN KEY ("transaction_id") REFERENCES "public"."ledger_transactions"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ledger_entries" ADD CONSTRAINT "ledger_entries_account_id_wallet_accounts_id_fk" FOREIGN KEY ("account_id") REFERENCES "public"."wallet_accounts"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ledger_transactions" ADD CONSTRAINT "ledger_transactions_admin_id_admin_users_id_fk" FOREIGN KEY ("admin_id") REFERENCES "public"."admin_users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ticket_selections" ADD CONSTRAINT "ticket_selections_ticket_id_tickets_id_fk" FOREIGN KEY ("ticket_id") REFERENCES "public"."tickets"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ticket_selections" ADD CONSTRAINT "ticket_selections_selection_id_selections_id_fk" FOREIGN KEY ("selection_id") REFERENCES "public"."selections"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ticket_selections" ADD CONSTRAINT "ticket_selections_event_id_events_id_fk" FOREIGN KEY ("event_id") REFERENCES "public"."events"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tickets" ADD CONSTRAINT "tickets_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "wallet_accounts" ADD CONSTRAINT "wallet_accounts_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "ledger_entries_account_idx" ON "ledger_entries" USING btree ("account_id","id");--> statement-breakpoint
CREATE INDEX "ledger_entries_txn_idx" ON "ledger_entries" USING btree ("transaction_id");--> statement-breakpoint
CREATE INDEX "ledger_txn_created_idx" ON "ledger_transactions" USING btree ("created_at");--> statement-breakpoint
CREATE INDEX "sync_runs_job_idx" ON "sync_runs" USING btree ("job","started_at");--> statement-breakpoint
CREATE INDEX "ticket_selections_ticket_idx" ON "ticket_selections" USING btree ("ticket_id");--> statement-breakpoint
CREATE INDEX "ticket_selections_event_idx" ON "ticket_selections" USING btree ("event_id","result");--> statement-breakpoint
CREATE UNIQUE INDEX "ticket_selections_one_per_event" ON "ticket_selections" USING btree ("ticket_id","event_id");--> statement-breakpoint
CREATE INDEX "tickets_user_idx" ON "tickets" USING btree ("user_id","placed_at");--> statement-breakpoint
CREATE INDEX "tickets_status_idx" ON "tickets" USING btree ("status");--> statement-breakpoint
CREATE UNIQUE INDEX "wallet_accounts_user_uq" ON "wallet_accounts" USING btree ("user_id");--> statement-breakpoint
CREATE UNIQUE INDEX "wallet_accounts_system_uq" ON "wallet_accounts" USING btree ("kind") WHERE "wallet_accounts"."user_id" is null;