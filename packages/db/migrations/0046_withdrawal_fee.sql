ALTER TABLE "withdrawals" ADD COLUMN "fee_cents" bigint DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "withdrawals" ADD COLUMN "forfeited_cents" bigint DEFAULT 0 NOT NULL;