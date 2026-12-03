ALTER TABLE "competitions" ADD COLUMN "logo_url" varchar(300);--> statement-breakpoint
ALTER TABLE "competitions" ADD COLUMN "country_flag_url" varchar(300);--> statement-breakpoint
ALTER TABLE "competitions" ADD COLUMN "league_type" varchar(20);--> statement-breakpoint
ALTER TABLE "competitions" ADD COLUMN "top" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "competitions" ADD COLUMN "top_order" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
CREATE INDEX "competitions_top_idx" ON "competitions" USING btree ("top");