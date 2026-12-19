-- Rejected EcoCash (manual) deposits never arrived: stop counting their credit as a deposit.
-- Run only when there are rejected deposits: on a new database 'correction' is added in the same
-- migration run and Postgres refuses to use a new enum value before it is committed.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM "manual_deposits" WHERE "status" = 'rejected') THEN
    EXECUTE $q$UPDATE "ledger_transactions" SET "kind" = 'correction', "description" = coalesce("description", '') || ' - REJECTED, not a deposit'
      WHERE "kind" = 'deposit' AND "reference" IN (SELECT 'manual:' || "id" FROM "manual_deposits" WHERE "status" = 'rejected')$q$;
  END IF;
END $$;
