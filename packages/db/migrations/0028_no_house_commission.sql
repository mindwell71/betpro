-- BetProStar no longer takes a share of winnings: new tickets carry no commission, and tickets
-- still open are shown (and paid) the full amount.
ALTER TABLE "tickets" ALTER COLUMN "commission_bp" SET DEFAULT 0;--> statement-breakpoint
UPDATE "tickets"
SET "potential_payout_cents" = CASE
    WHEN "free_bet_id" IS NOT NULL OR "bonus_stake" THEN
      CASE WHEN "bonus_stake" AND "bonus_max_win_cents" IS NOT NULL
        THEN LEAST(GREATEST(0, "potential_gross_cents" - "stake_cents"), "bonus_max_win_cents")
        ELSE GREATEST(0, "potential_gross_cents" - "stake_cents") END
    ELSE "potential_gross_cents" END,
  "commission_bp" = 0
WHERE "status" = 'open' AND "potential_gross_cents" IS NOT NULL;
--> statement-breakpoint
DELETE FROM "app_settings" WHERE "key" = 'houseCommissionBp';
