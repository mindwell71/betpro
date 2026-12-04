ALTER TABLE "selections" ADD COLUMN "staff_result" varchar(4);--> statement-breakpoint
ALTER TABLE "selections" ADD COLUMN "staff_result_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "selections" ADD COLUMN "staff_result_by" integer;--> statement-breakpoint
ALTER TABLE "selections" ADD CONSTRAINT "selections_staff_result" CHECK ("selections"."staff_result" in ('won', 'lost', 'void'));