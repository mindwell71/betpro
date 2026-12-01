ALTER TYPE "public"."ledger_txn_kind" ADD VALUE 'cashout';--> statement-breakpoint
ALTER TYPE "public"."ticket_status" ADD VALUE 'cashed_out';--> statement-breakpoint
ALTER TABLE "events" ADD COLUMN "score_changed_at" timestamp with time zone;