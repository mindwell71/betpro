CREATE TABLE "agent_adjustments" (
	"id" serial PRIMARY KEY NOT NULL,
	"agent_id" integer NOT NULL,
	"amount_cents" bigint NOT NULL,
	"reason" varchar(300) NOT NULL,
	"admin_id" integer,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "agent_adjustments_amount" CHECK ("agent_adjustments"."amount_cents" <> 0)
);
--> statement-breakpoint
ALTER TABLE "agent_adjustments" ADD CONSTRAINT "agent_adjustments_agent_id_agents_id_fk" FOREIGN KEY ("agent_id") REFERENCES "public"."agents"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "agent_adjustments" ADD CONSTRAINT "agent_adjustments_admin_id_admin_users_id_fk" FOREIGN KEY ("admin_id") REFERENCES "public"."admin_users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "agent_adjustments_agent_idx" ON "agent_adjustments" USING btree ("agent_id","created_at");