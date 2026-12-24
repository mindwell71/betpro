CREATE TYPE "public"."job_application_status" AS ENUM('new', 'shortlisted', 'approved', 'rejected');--> statement-breakpoint
CREATE TYPE "public"."job_file_kind" AS ENUM('cv', 'id', 'passport', 'photo');--> statement-breakpoint
ALTER TYPE "public"."admin_role" ADD VALUE 'staff';--> statement-breakpoint
CREATE TABLE "job_application_files" (
	"id" varchar(32) PRIMARY KEY NOT NULL,
	"user_id" integer NOT NULL,
	"application_id" integer,
	"kind" "job_file_kind" NOT NULL,
	"mime" varchar(40) NOT NULL,
	"bytes" integer NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "job_applications" (
	"id" serial PRIMARY KEY NOT NULL,
	"user_id" integer NOT NULL,
	"position" varchar(20) NOT NULL,
	"full_name" varchar(120) NOT NULL,
	"phone" varchar(20) NOT NULL,
	"email" varchar(254) NOT NULL,
	"province" varchar(40) NOT NULL,
	"country" varchar(60) NOT NULL,
	"town" varchar(60) DEFAULT '' NOT NULL,
	"salary_band" varchar(20) NOT NULL,
	"experience_level" varchar(10) NOT NULL,
	"experience" text NOT NULL,
	"knows_us" varchar(10) NOT NULL,
	"whatsapp_channels" integer DEFAULT 0 NOT NULL,
	"whatsapp_followers" integer,
	"support_plan" text NOT NULL,
	"status" "job_application_status" DEFAULT 'new' NOT NULL,
	"decision_reason" text,
	"staff_note" text,
	"decided_by" integer,
	"decided_at" timestamp with time zone,
	"admin_user_id" integer,
	"ip" varchar(64),
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "admin_users" ADD COLUMN "permissions" jsonb;--> statement-breakpoint
ALTER TABLE "admin_users" ADD COLUMN "full_name" varchar(120);--> statement-breakpoint
ALTER TABLE "job_application_files" ADD CONSTRAINT "job_application_files_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "job_application_files" ADD CONSTRAINT "job_application_files_application_id_job_applications_id_fk" FOREIGN KEY ("application_id") REFERENCES "public"."job_applications"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "job_applications" ADD CONSTRAINT "job_applications_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "job_applications" ADD CONSTRAINT "job_applications_decided_by_admin_users_id_fk" FOREIGN KEY ("decided_by") REFERENCES "public"."admin_users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "job_applications" ADD CONSTRAINT "job_applications_admin_user_id_admin_users_id_fk" FOREIGN KEY ("admin_user_id") REFERENCES "public"."admin_users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "job_files_user_idx" ON "job_application_files" USING btree ("user_id","created_at");--> statement-breakpoint
CREATE INDEX "job_files_app_idx" ON "job_application_files" USING btree ("application_id");--> statement-breakpoint
CREATE INDEX "job_applications_user_idx" ON "job_applications" USING btree ("user_id");--> statement-breakpoint
CREATE INDEX "job_applications_status_idx" ON "job_applications" USING btree ("status","created_at");