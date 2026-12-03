-- One losing match refund: the largest refund is now $3.00. A "no limit" (0) saved earlier becomes $3.00.
UPDATE "app_settings" SET "value" = '300'::jsonb WHERE "key" = 'oneLossMaxRefundCents' AND "value" = '0'::jsonb;
