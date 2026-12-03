-- Room for the full Paynow settings message shown to staff.
ALTER TABLE "payments" ALTER COLUMN "error" TYPE varchar(600);
