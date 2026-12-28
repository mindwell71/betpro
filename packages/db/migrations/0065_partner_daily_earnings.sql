CREATE TABLE "partner_daily_earnings" (
	"id" serial PRIMARY KEY NOT NULL,
	"partner_id" integer NOT NULL,
	"day" date NOT NULL,
	"profit_cents" bigint NOT NULL,
	"share_bp" integer NOT NULL,
	"share_cents" bigint NOT NULL,
	"earned_cents" bigint NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "partner_daily_earnings" ADD CONSTRAINT "partner_daily_earnings_partner_id_business_partners_id_fk" FOREIGN KEY ("partner_id") REFERENCES "public"."business_partners"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "partner_daily_earnings_uq" ON "partner_daily_earnings" USING btree ("partner_id","day");