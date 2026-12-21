CREATE TYPE "public"."partner_withdrawal_kind" AS ENUM('earnings', 'capital');--> statement-breakpoint
CREATE TYPE "public"."partner_withdrawal_status" AS ENUM('pending', 'paid', 'rejected');--> statement-breakpoint
ALTER TYPE "public"."business_entry_kind" ADD VALUE 'capital_return';--> statement-breakpoint
CREATE TABLE "partner_earnings" (
	"id" serial PRIMARY KEY NOT NULL,
	"partner_id" integer NOT NULL,
	"month" varchar(7) NOT NULL,
	"net_profit_cents" bigint NOT NULL,
	"loss_brought_cents" bigint DEFAULT 0 NOT NULL,
	"loss_carried_cents" bigint DEFAULT 0 NOT NULL,
	"ownership_bp" integer NOT NULL,
	"active_days" integer DEFAULT 0 NOT NULL,
	"share_cents" bigint DEFAULT 0 NOT NULL,
	"earned_cents" bigint NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "partner_packages" (
	"id" serial PRIMARY KEY NOT NULL,
	"name" varchar(60) NOT NULL,
	"description" varchar(500),
	"investment_cents" bigint NOT NULL,
	"ownership_bp" integer NOT NULL,
	"capital_returnable" boolean DEFAULT true NOT NULL,
	"max_daily_earnings_cents" bigint,
	"duration_days" integer,
	"active" boolean DEFAULT true NOT NULL,
	"sort_order" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "partner_withdrawals" (
	"id" serial PRIMARY KEY NOT NULL,
	"partner_id" integer NOT NULL,
	"kind" "partner_withdrawal_kind" NOT NULL,
	"amount_cents" bigint NOT NULL,
	"status" "partner_withdrawal_status" DEFAULT 'pending' NOT NULL,
	"payable_on" date NOT NULL,
	"note" varchar(300),
	"reject_reason" varchar(300),
	"entry_id" integer,
	"decided_by_admin_id" integer,
	"decided_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "partner_withdrawals_amount" CHECK ("partner_withdrawals"."amount_cents" > 0)
);
--> statement-breakpoint
ALTER TABLE "business_partners" ADD COLUMN "user_id" integer;--> statement-breakpoint
ALTER TABLE "business_partners" ADD COLUMN "earnings_start" date;--> statement-breakpoint
ALTER TABLE "business_partners" ADD COLUMN "earnings_until" date;--> statement-breakpoint
ALTER TABLE "business_partners" ADD COLUMN "capital_returnable" boolean DEFAULT true NOT NULL;--> statement-breakpoint
ALTER TABLE "business_partners" ADD COLUMN "max_daily_earnings_cents" bigint;--> statement-breakpoint
ALTER TABLE "business_partners" ADD COLUMN "package_id" integer;--> statement-breakpoint
ALTER TABLE "partner_enquiries" ADD COLUMN "package_id" integer;--> statement-breakpoint
ALTER TABLE "partner_enquiries" ADD COLUMN "partner_id" integer;--> statement-breakpoint
ALTER TABLE "partner_earnings" ADD CONSTRAINT "partner_earnings_partner_id_business_partners_id_fk" FOREIGN KEY ("partner_id") REFERENCES "public"."business_partners"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "partner_withdrawals" ADD CONSTRAINT "partner_withdrawals_partner_id_business_partners_id_fk" FOREIGN KEY ("partner_id") REFERENCES "public"."business_partners"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "partner_withdrawals" ADD CONSTRAINT "partner_withdrawals_entry_id_business_entries_id_fk" FOREIGN KEY ("entry_id") REFERENCES "public"."business_entries"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "partner_withdrawals" ADD CONSTRAINT "partner_withdrawals_decided_by_admin_id_admin_users_id_fk" FOREIGN KEY ("decided_by_admin_id") REFERENCES "public"."admin_users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "partner_earnings_month_uq" ON "partner_earnings" USING btree ("partner_id","month");--> statement-breakpoint
CREATE INDEX "partner_withdrawals_status_idx" ON "partner_withdrawals" USING btree ("status","id");--> statement-breakpoint
ALTER TABLE "business_partners" ADD CONSTRAINT "business_partners_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "business_partners" ADD CONSTRAINT "business_partners_package_id_partner_packages_id_fk" FOREIGN KEY ("package_id") REFERENCES "public"."partner_packages"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "partner_enquiries" ADD CONSTRAINT "partner_enquiries_package_id_partner_packages_id_fk" FOREIGN KEY ("package_id") REFERENCES "public"."partner_packages"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "partner_enquiries" ADD CONSTRAINT "partner_enquiries_partner_id_business_partners_id_fk" FOREIGN KEY ("partner_id") REFERENCES "public"."business_partners"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "business_partners" ADD CONSTRAINT "business_partners_user_id_unique" UNIQUE("user_id");--> statement-breakpoint
UPDATE "business_partners" SET "earnings_start" = (date_trunc('month', now() AT TIME ZONE 'Africa/Harare') + interval '1 month')::date WHERE "earnings_start" IS NULL;
