ALTER TABLE "payments" ADD COLUMN "currency" varchar(3) DEFAULT 'USD' NOT NULL;--> statement-breakpoint
ALTER TABLE "payments" ADD COLUMN "charged_cents" bigint;--> statement-breakpoint
ALTER TABLE "payments" ADD COLUMN "zig_per_usd_milli" integer;