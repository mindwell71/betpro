ALTER TABLE "tickets" ADD COLUMN "refund_cents" bigint;--> statement-breakpoint
ALTER TABLE "tickets" ADD COLUMN "refunded_at" timestamp with time zone;