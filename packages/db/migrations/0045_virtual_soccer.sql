DROP INDEX "zoom_rounds_uq";--> statement-breakpoint
ALTER TABLE "zoom_bets" ADD COLUMN "product" varchar(10) DEFAULT 'zoom' NOT NULL;--> statement-breakpoint
ALTER TABLE "zoom_rounds" ADD COLUMN "product" varchar(10) DEFAULT 'zoom' NOT NULL;--> statement-breakpoint
ALTER TABLE "zoom_rounds" ADD COLUMN "halftime_seconds" smallint DEFAULT 0 NOT NULL;--> statement-breakpoint
CREATE UNIQUE INDEX "zoom_rounds_uq" ON "zoom_rounds" USING btree ("product","league_id","season","round");