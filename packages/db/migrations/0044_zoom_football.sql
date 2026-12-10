CREATE TYPE "public"."zoom_bet_status" AS ENUM('open', 'won', 'lost');--> statement-breakpoint
CREATE TABLE "zoom_bet_legs" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"bet_id" bigint NOT NULL,
	"match_id" integer NOT NULL,
	"market" varchar(12) NOT NULL,
	"pick" varchar(8) NOT NULL,
	"odds_milli" integer NOT NULL,
	"won" boolean
);
--> statement-breakpoint
CREATE TABLE "zoom_bets" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"user_id" integer NOT NULL,
	"stake_cents" bigint NOT NULL,
	"total_odds_milli" bigint NOT NULL,
	"potential_payout_cents" bigint NOT NULL,
	"payout_cents" bigint,
	"status" "zoom_bet_status" DEFAULT 'open' NOT NULL,
	"client_request_id" varchar(64) NOT NULL,
	"placed_at" timestamp with time zone DEFAULT now() NOT NULL,
	"settled_at" timestamp with time zone,
	CONSTRAINT "zoom_bets_stake" CHECK ("zoom_bets"."stake_cents" > 0)
);
--> statement-breakpoint
CREATE TABLE "zoom_leagues" (
	"id" serial PRIMARY KEY NOT NULL,
	"slug" varchar(40) NOT NULL,
	"name" varchar(60) NOT NULL,
	"country" varchar(40) NOT NULL,
	"sort" integer DEFAULT 0 NOT NULL,
	"active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "zoom_leagues_slug_unique" UNIQUE("slug")
);
--> statement-breakpoint
CREATE TABLE "zoom_matches" (
	"id" serial PRIMARY KEY NOT NULL,
	"round_id" integer NOT NULL,
	"home_team_id" integer NOT NULL,
	"away_team_id" integer NOT NULL,
	"home_rating" smallint NOT NULL,
	"away_rating" smallint NOT NULL,
	"odds" jsonb NOT NULL,
	"seed" varchar(64) NOT NULL,
	"seed_hash" varchar(64) NOT NULL,
	"home_goals" smallint NOT NULL,
	"away_goals" smallint NOT NULL,
	"ht_home" smallint NOT NULL,
	"ht_away" smallint NOT NULL,
	"first_goal" varchar(4) NOT NULL,
	"events" jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "zoom_matches_teams" CHECK ("zoom_matches"."home_team_id" <> "zoom_matches"."away_team_id")
);
--> statement-breakpoint
CREATE TABLE "zoom_rounds" (
	"id" serial PRIMARY KEY NOT NULL,
	"league_id" integer NOT NULL,
	"season" integer NOT NULL,
	"round" smallint NOT NULL,
	"kickoff_at" timestamp with time zone NOT NULL,
	"ends_at" timestamp with time zone NOT NULL,
	"settled_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "zoom_teams" (
	"id" serial PRIMARY KEY NOT NULL,
	"league_id" integer NOT NULL,
	"position" smallint NOT NULL,
	"name" varchar(60) NOT NULL,
	"short" varchar(4) NOT NULL,
	"rating" smallint NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "zoom_teams_rating" CHECK ("zoom_teams"."rating" between 30 and 99)
);
--> statement-breakpoint
ALTER TABLE "zoom_bet_legs" ADD CONSTRAINT "zoom_bet_legs_bet_id_zoom_bets_id_fk" FOREIGN KEY ("bet_id") REFERENCES "public"."zoom_bets"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "zoom_bet_legs" ADD CONSTRAINT "zoom_bet_legs_match_id_zoom_matches_id_fk" FOREIGN KEY ("match_id") REFERENCES "public"."zoom_matches"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "zoom_bets" ADD CONSTRAINT "zoom_bets_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "zoom_matches" ADD CONSTRAINT "zoom_matches_round_id_zoom_rounds_id_fk" FOREIGN KEY ("round_id") REFERENCES "public"."zoom_rounds"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "zoom_matches" ADD CONSTRAINT "zoom_matches_home_team_id_zoom_teams_id_fk" FOREIGN KEY ("home_team_id") REFERENCES "public"."zoom_teams"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "zoom_matches" ADD CONSTRAINT "zoom_matches_away_team_id_zoom_teams_id_fk" FOREIGN KEY ("away_team_id") REFERENCES "public"."zoom_teams"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "zoom_rounds" ADD CONSTRAINT "zoom_rounds_league_id_zoom_leagues_id_fk" FOREIGN KEY ("league_id") REFERENCES "public"."zoom_leagues"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "zoom_teams" ADD CONSTRAINT "zoom_teams_league_id_zoom_leagues_id_fk" FOREIGN KEY ("league_id") REFERENCES "public"."zoom_leagues"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "zoom_bet_legs_uq" ON "zoom_bet_legs" USING btree ("bet_id","match_id");--> statement-breakpoint
CREATE INDEX "zoom_bet_legs_match_idx" ON "zoom_bet_legs" USING btree ("match_id");--> statement-breakpoint
CREATE UNIQUE INDEX "zoom_bets_request_uq" ON "zoom_bets" USING btree ("user_id","client_request_id");--> statement-breakpoint
CREATE INDEX "zoom_bets_user_idx" ON "zoom_bets" USING btree ("user_id","id");--> statement-breakpoint
CREATE INDEX "zoom_bets_open_idx" ON "zoom_bets" USING btree ("status") WHERE "zoom_bets"."status" = 'open';--> statement-breakpoint
CREATE INDEX "zoom_matches_round_idx" ON "zoom_matches" USING btree ("round_id");--> statement-breakpoint
CREATE UNIQUE INDEX "zoom_rounds_uq" ON "zoom_rounds" USING btree ("league_id","season","round");--> statement-breakpoint
CREATE INDEX "zoom_rounds_kickoff_idx" ON "zoom_rounds" USING btree ("kickoff_at");--> statement-breakpoint
CREATE INDEX "zoom_rounds_unsettled_idx" ON "zoom_rounds" USING btree ("ends_at") WHERE "zoom_rounds"."settled_at" is null;--> statement-breakpoint
CREATE UNIQUE INDEX "zoom_teams_pos_uq" ON "zoom_teams" USING btree ("league_id","position");--> statement-breakpoint
-- A Zoom Football match is fixed for good once it is written: its result can never be changed or deleted.
CREATE OR REPLACE FUNCTION zoom_matches_locked() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'Zoom Football matches cannot be changed or deleted once scheduled';
END;
$$;--> statement-breakpoint
CREATE TRIGGER zoom_matches_no_update BEFORE UPDATE ON "zoom_matches" FOR EACH ROW EXECUTE FUNCTION zoom_matches_locked();--> statement-breakpoint
CREATE TRIGGER zoom_matches_no_delete BEFORE DELETE ON "zoom_matches" FOR EACH ROW EXECUTE FUNCTION zoom_matches_locked();
