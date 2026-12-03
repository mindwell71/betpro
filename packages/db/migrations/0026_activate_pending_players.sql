-- SMS codes are no longer used at sign-up: activate players who registered but never entered a code.
UPDATE "users" SET "status" = 'active', "phone_verified_at" = coalesce("phone_verified_at", now()) WHERE "status" = 'pending';
