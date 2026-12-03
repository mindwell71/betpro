CREATE TYPE "public"."fraud_alert_status" AS ENUM('open', 'cleared', 'confirmed');--> statement-breakpoint
ALTER TYPE "public"."promotion_type" ADD VALUE 'offer';--> statement-breakpoint
CREATE TABLE "fraud_alerts" (
	"id" serial PRIMARY KEY NOT NULL,
	"user_id" integer NOT NULL,
	"rule" varchar(40) NOT NULL,
	"action" varchar(10) NOT NULL,
	"details" varchar(300) NOT NULL,
	"reference" varchar(120) NOT NULL,
	"status" "fraud_alert_status" DEFAULT 'open' NOT NULL,
	"reviewed_by_admin_id" integer,
	"reviewed_at" timestamp with time zone,
	"note" varchar(200),
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "promotion_grants" ADD COLUMN "ip" varchar(64);--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN "frozen_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN "frozen_reason" varchar(200);--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN "signup_ip" varchar(64);--> statement-breakpoint
ALTER TABLE "fraud_alerts" ADD CONSTRAINT "fraud_alerts_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "fraud_alerts" ADD CONSTRAINT "fraud_alerts_reviewed_by_admin_id_admin_users_id_fk" FOREIGN KEY ("reviewed_by_admin_id") REFERENCES "public"."admin_users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "fraud_alerts_reference_uq" ON "fraud_alerts" USING btree ("reference");--> statement-breakpoint
CREATE INDEX "fraud_alerts_status_idx" ON "fraud_alerts" USING btree ("status","created_at");--> statement-breakpoint
CREATE INDEX "fraud_alerts_user_idx" ON "fraud_alerts" USING btree ("user_id");--> statement-breakpoint
CREATE INDEX "promotion_grants_ip_idx" ON "promotion_grants" USING btree ("promotion_id","ip");--> statement-breakpoint
CREATE INDEX "users_signup_ip_idx" ON "users" USING btree ("signup_ip","created_at");