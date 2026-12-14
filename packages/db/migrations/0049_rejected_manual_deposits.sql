-- Rejected EcoCash (manual) deposits never arrived: stop counting their credit as a deposit.
UPDATE "ledger_transactions" SET "kind" = 'correction', "description" = coalesce("description", '') || ' - REJECTED, not a deposit'
WHERE "kind" = 'deposit' AND "reference" IN (SELECT 'manual:' || "id" FROM "manual_deposits" WHERE "status" = 'rejected');
