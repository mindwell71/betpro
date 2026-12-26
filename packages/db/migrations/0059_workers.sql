ALTER TYPE "public"."ledger_txn_kind" ADD VALUE 'worker_salary';--> statement-breakpoint
CREATE TABLE "worker_earnings" (
	"id" serial PRIMARY KEY NOT NULL,
	"worker_id" integer NOT NULL,
	"month" varchar(7) NOT NULL,
	"target_id" varchar(40) NOT NULL,
	"metric" varchar(30) NOT NULL,
	"value" bigint NOT NULL,
	"level" integer NOT NULL,
	"amount_cents" bigint NOT NULL,
	"released_at" timestamp with time zone,
	"reference" varchar(100),
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "worker_earnings_reference_unique" UNIQUE("reference"),
	CONSTRAINT "worker_earnings_amount" CHECK ("worker_earnings"."amount_cents" >= 0)
);
--> statement-breakpoint
CREATE TABLE "workers" (
	"id" serial PRIMARY KEY NOT NULL,
	"user_id" integer NOT NULL,
	"application_id" integer,
	"position" varchar(20) NOT NULL,
	"display_name" varchar(120) NOT NULL,
	"code" varchar(20) NOT NULL,
	"active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "workers_user_id_unique" UNIQUE("user_id"),
	CONSTRAINT "workers_code_unique" UNIQUE("code")
);
--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN "referred_by_worker_id" integer;--> statement-breakpoint
ALTER TABLE "worker_earnings" ADD CONSTRAINT "worker_earnings_worker_id_workers_id_fk" FOREIGN KEY ("worker_id") REFERENCES "public"."workers"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workers" ADD CONSTRAINT "workers_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workers" ADD CONSTRAINT "workers_application_id_job_applications_id_fk" FOREIGN KEY ("application_id") REFERENCES "public"."job_applications"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "worker_earnings_once" ON "worker_earnings" USING btree ("worker_id","month","target_id");--> statement-breakpoint
CREATE INDEX "worker_earnings_locked_idx" ON "worker_earnings" USING btree ("released_at","created_at");--> statement-breakpoint
CREATE INDEX "workers_position_idx" ON "workers" USING btree ("position");--> statement-breakpoint
CREATE INDEX "users_referred_by_worker_idx" ON "users" USING btree ("referred_by_worker_id","created_at");