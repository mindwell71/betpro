ALTER TYPE "public"."business_entry_kind" ADD VALUE 'distribution';--> statement-breakpoint
CREATE TABLE "business_partners" (
	"id" serial PRIMARY KEY NOT NULL,
	"name" varchar(80) NOT NULL,
	"ownership_bp" integer NOT NULL,
	"note" varchar(300),
	"active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "streak_days" (
	"id" serial PRIMARY KEY NOT NULL,
	"user_id" integer NOT NULL,
	"day" date NOT NULL,
	"streak_day" integer NOT NULL,
	"amount_cents" bigint NOT NULL,
	"free_bet_id" integer,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "vip_payouts" (
	"id" serial PRIMARY KEY NOT NULL,
	"user_id" integer NOT NULL,
	"week_start" date NOT NULL,
	"level_name" varchar(40) NOT NULL,
	"stakes_cents" bigint NOT NULL,
	"amount_cents" bigint NOT NULL,
	"reward" varchar(10) NOT NULL,
	"free_bet_id" integer,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "business_entries" ADD COLUMN "partner_id" integer;--> statement-breakpoint
ALTER TABLE "streak_days" ADD CONSTRAINT "streak_days_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "streak_days" ADD CONSTRAINT "streak_days_free_bet_id_free_bets_id_fk" FOREIGN KEY ("free_bet_id") REFERENCES "public"."free_bets"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "vip_payouts" ADD CONSTRAINT "vip_payouts_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "vip_payouts" ADD CONSTRAINT "vip_payouts_free_bet_id_free_bets_id_fk" FOREIGN KEY ("free_bet_id") REFERENCES "public"."free_bets"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "streak_days_user_day_uq" ON "streak_days" USING btree ("user_id","day");--> statement-breakpoint
CREATE INDEX "streak_days_day_idx" ON "streak_days" USING btree ("day");--> statement-breakpoint
CREATE UNIQUE INDEX "vip_payouts_user_week_uq" ON "vip_payouts" USING btree ("user_id","week_start");--> statement-breakpoint
CREATE INDEX "vip_payouts_week_idx" ON "vip_payouts" USING btree ("week_start");--> statement-breakpoint
ALTER TABLE "business_entries" ADD CONSTRAINT "business_entries_partner_id_business_partners_id_fk" FOREIGN KEY ("partner_id") REFERENCES "public"."business_partners"("id") ON DELETE set null ON UPDATE no action;