ALTER TYPE "public"."ledger_txn_kind" ADD VALUE 'commission';--> statement-breakpoint
ALTER TABLE "ticket_selections" ADD COLUMN "event_starts_at" timestamp with time zone DEFAULT now() NOT NULL;--> statement-breakpoint
ALTER TABLE "ticket_selections" ADD COLUMN "void_reason" varchar(120);--> statement-breakpoint
ALTER TABLE "tickets" ADD COLUMN "potential_gross_cents" bigint;--> statement-breakpoint
ALTER TABLE "tickets" ADD COLUMN "gross_payout_cents" bigint;--> statement-breakpoint
ALTER TABLE "tickets" ADD COLUMN "commission_cents" bigint;