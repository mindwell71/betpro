CREATE TABLE "bank_checks" (
	"id" serial PRIMARY KEY NOT NULL,
	"amount_cents" bigint NOT NULL,
	"note" varchar(300),
	"admin_id" integer,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "bank_checks_amount" CHECK ("bank_checks"."amount_cents" >= 0)
);
--> statement-breakpoint
ALTER TABLE "bank_checks" ADD CONSTRAINT "bank_checks_admin_id_admin_users_id_fk" FOREIGN KEY ("admin_id") REFERENCES "public"."admin_users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "bank_checks_created_idx" ON "bank_checks" USING btree ("created_at");