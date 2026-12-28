CREATE TABLE "booked_slips" (
	"id" serial PRIMARY KEY NOT NULL,
	"code" varchar(12) NOT NULL,
	"slip" jsonb NOT NULL,
	"user_id" integer,
	"loads" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "booked_slips_code_unique" UNIQUE("code")
);
--> statement-breakpoint
ALTER TABLE "booked_slips" ADD CONSTRAINT "booked_slips_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;