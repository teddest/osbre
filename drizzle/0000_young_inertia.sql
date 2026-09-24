CREATE TYPE "public"."evaluation_status" AS ENUM('running', 'completed', 'failed', 'limited');--> statement-breakpoint
CREATE TYPE "public"."ruleset_version_status" AS ENUM('draft', 'published', 'active', 'retired');--> statement-breakpoint
CREATE TABLE "audit_events" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"ruleset_id" uuid,
	"event_type" varchar(128) NOT NULL,
	"subject_type" varchar(128) NOT NULL,
	"subject_id" varchar(128) NOT NULL,
	"details" jsonb,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "evaluations" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"ruleset_version_id" uuid NOT NULL,
	"strategy" varchar(64) NOT NULL,
	"status" "evaluation_status" DEFAULT 'running' NOT NULL,
	"input_snapshot" jsonb NOT NULL,
	"result" jsonb,
	"trace" jsonb,
	"error_code" varchar(128),
	"error_message" text,
	"started_at" timestamp with time zone DEFAULT now() NOT NULL,
	"completed_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "ruleset_versions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"ruleset_id" uuid NOT NULL,
	"version" integer NOT NULL,
	"status" "ruleset_version_status" DEFAULT 'draft' NOT NULL,
	"definition" jsonb NOT NULL,
	"definition_hash" varchar(128),
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"published_at" timestamp with time zone,
	"activated_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "rulesets" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"key" varchar(128) NOT NULL,
	"name" text NOT NULL,
	"description" text,
	"active_version_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "audit_events" ADD CONSTRAINT "audit_events_ruleset_id_rulesets_id_fk" FOREIGN KEY ("ruleset_id") REFERENCES "public"."rulesets"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "evaluations" ADD CONSTRAINT "evaluations_ruleset_version_id_ruleset_versions_id_fk" FOREIGN KEY ("ruleset_version_id") REFERENCES "public"."ruleset_versions"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ruleset_versions" ADD CONSTRAINT "ruleset_versions_ruleset_id_rulesets_id_fk" FOREIGN KEY ("ruleset_id") REFERENCES "public"."rulesets"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "audit_events_ruleset_idx" ON "audit_events" USING btree ("ruleset_id");--> statement-breakpoint
CREATE INDEX "audit_events_subject_idx" ON "audit_events" USING btree ("subject_type","subject_id");--> statement-breakpoint
CREATE INDEX "evaluations_ruleset_version_idx" ON "evaluations" USING btree ("ruleset_version_id");--> statement-breakpoint
CREATE INDEX "evaluations_status_idx" ON "evaluations" USING btree ("status");--> statement-breakpoint
CREATE UNIQUE INDEX "ruleset_versions_ruleset_version_unique" ON "ruleset_versions" USING btree ("ruleset_id","version");--> statement-breakpoint
CREATE INDEX "ruleset_versions_status_idx" ON "ruleset_versions" USING btree ("status");--> statement-breakpoint
CREATE UNIQUE INDEX "rulesets_key_unique" ON "rulesets" USING btree ("key");