CREATE TYPE "public"."manual_deposit_status" AS ENUM('pending', 'approved', 'rejected');--> statement-breakpoint
CREATE TABLE "manual_deposit_allocations" (
	"id" serial PRIMARY KEY NOT NULL,
	"deposit_id" integer NOT NULL,
	"bet_key" varchar(40) NOT NULL,
	"stake_cents" bigint NOT NULL,
	"amount_cents" bigint NOT NULL,
	"returned_cents" bigint DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "manual_deposits" (
	"id" serial PRIMARY KEY NOT NULL,
	"user_id" integer NOT NULL,
	"amount_cents" bigint NOT NULL,
	"sender_phone" varchar(20) NOT NULL,
	"reference" varchar(60) NOT NULL,
	"sms_text" varchar(1000) NOT NULL,
	"sms_hash" varchar(64) NOT NULL,
	"receiving_number" varchar(20) NOT NULL,
	"status" "manual_deposit_status" DEFAULT 'pending' NOT NULL,
	"credited_early" boolean DEFAULT false NOT NULL,
	"locked_cents" bigint DEFAULT 0 NOT NULL,
	"spent_cents" bigint DEFAULT 0 NOT NULL,
	"winnings_cents" bigint DEFAULT 0 NOT NULL,
	"reversed_cents" bigint DEFAULT 0 NOT NULL,
	"checks" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"client_request_id" varchar(64) NOT NULL,
	"admin_id" integer,
	"admin_note" varchar(300),
	"decided_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "manual_deposits_amount_pos" CHECK ("manual_deposits"."amount_cents" > 0)
);
--> statement-breakpoint
ALTER TABLE "manual_deposit_allocations" ADD CONSTRAINT "manual_deposit_allocations_deposit_id_manual_deposits_id_fk" FOREIGN KEY ("deposit_id") REFERENCES "public"."manual_deposits"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "manual_deposits" ADD CONSTRAINT "manual_deposits_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "manual_deposits" ADD CONSTRAINT "manual_deposits_admin_id_admin_users_id_fk" FOREIGN KEY ("admin_id") REFERENCES "public"."admin_users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "manual_deposit_alloc_uq" ON "manual_deposit_allocations" USING btree ("deposit_id","bet_key");--> statement-breakpoint
CREATE INDEX "manual_deposit_alloc_bet_idx" ON "manual_deposit_allocations" USING btree ("bet_key");--> statement-breakpoint
CREATE UNIQUE INDEX "manual_deposits_reference_uq" ON "manual_deposits" USING btree ("reference");--> statement-breakpoint
CREATE UNIQUE INDEX "manual_deposits_sms_uq" ON "manual_deposits" USING btree ("sms_hash");--> statement-breakpoint
CREATE UNIQUE INDEX "manual_deposits_client_request_uq" ON "manual_deposits" USING btree ("user_id","client_request_id");--> statement-breakpoint
CREATE INDEX "manual_deposits_status_idx" ON "manual_deposits" USING btree ("status","created_at");--> statement-breakpoint
CREATE INDEX "manual_deposits_user_idx" ON "manual_deposits" USING btree ("user_id","status");