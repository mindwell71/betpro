ALTER TYPE "public"."ledger_txn_kind" ADD VALUE 'correction';--> statement-breakpoint
ALTER TYPE "public"."selection_result" ADD VALUE 'half_won';--> statement-breakpoint
ALTER TYPE "public"."selection_result" ADD VALUE 'half_lost';--> statement-breakpoint
CREATE TABLE "settlement_history" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"ticket_selection_id" bigint NOT NULL,
	"ticket_id" bigint NOT NULL,
	"event_id" integer NOT NULL,
	"result" "selection_result" NOT NULL,
	"previous_result" "selection_result",
	"source" varchar(20) NOT NULL,
	"reason" varchar(300),
	"data" jsonb,
	"admin_id" integer,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "selections" DROP CONSTRAINT "selections_staff_result";--> statement-breakpoint
ALTER TABLE "selections" ALTER COLUMN "staff_result" SET DATA TYPE varchar(9);--> statement-breakpoint
ALTER TABLE "tickets" ADD COLUMN "settlement_version" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "settlement_history" ADD CONSTRAINT "settlement_history_ticket_selection_id_ticket_selections_id_fk" FOREIGN KEY ("ticket_selection_id") REFERENCES "public"."ticket_selections"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "settlement_history" ADD CONSTRAINT "settlement_history_admin_id_admin_users_id_fk" FOREIGN KEY ("admin_id") REFERENCES "public"."admin_users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "settlement_history_selection_idx" ON "settlement_history" USING btree ("ticket_selection_id");--> statement-breakpoint
CREATE INDEX "settlement_history_ticket_idx" ON "settlement_history" USING btree ("ticket_id");--> statement-breakpoint
CREATE INDEX "settlement_history_event_idx" ON "settlement_history" USING btree ("event_id");--> statement-breakpoint
ALTER TABLE "selections" ADD CONSTRAINT "selections_staff_result" CHECK ("selections"."staff_result" in ('won', 'lost', 'void', 'half_won', 'half_lost'));