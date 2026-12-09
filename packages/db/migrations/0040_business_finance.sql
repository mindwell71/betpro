CREATE TYPE "public"."business_entry_kind" AS ENUM('investment', 'expense');--> statement-breakpoint
CREATE TABLE "business_entries" (
	"id" serial PRIMARY KEY NOT NULL,
	"kind" "business_entry_kind" NOT NULL,
	"category" varchar(40) NOT NULL,
	"amount_cents" bigint NOT NULL,
	"note" varchar(300),
	"occurred_on" date NOT NULL,
	"created_by_admin_id" integer,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "business_entries_amount" CHECK ("business_entries"."amount_cents" > 0)
);
--> statement-breakpoint
ALTER TABLE "business_entries" ADD CONSTRAINT "business_entries_created_by_admin_id_admin_users_id_fk" FOREIGN KEY ("created_by_admin_id") REFERENCES "public"."admin_users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "business_entries_day_idx" ON "business_entries" USING btree ("kind","occurred_on");