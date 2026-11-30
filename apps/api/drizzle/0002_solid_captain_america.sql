CREATE TABLE "tenants" (
	"id" varchar(255) PRIMARY KEY NOT NULL,
	"name" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
INSERT INTO "tenants" ("id", "name") VALUES ('local', 'Local workspace') ON CONFLICT ("id") DO NOTHING;--> statement-breakpoint
DROP INDEX "audit_events_ruleset_idx";--> statement-breakpoint
DROP INDEX "audit_events_subject_idx";--> statement-breakpoint
DROP INDEX "evaluations_ruleset_version_idx";--> statement-breakpoint
DROP INDEX "ruleset_versions_status_idx";--> statement-breakpoint
DROP INDEX "rulesets_key_unique";--> statement-breakpoint
ALTER TABLE "audit_events" ADD COLUMN "tenant_id" varchar(255);--> statement-breakpoint
ALTER TABLE "evaluations" ADD COLUMN "tenant_id" varchar(255);--> statement-breakpoint
ALTER TABLE "ruleset_versions" ADD COLUMN "tenant_id" varchar(255);--> statement-breakpoint
ALTER TABLE "rulesets" ADD COLUMN "tenant_id" varchar(255);--> statement-breakpoint
UPDATE "audit_events" SET "tenant_id" = 'local';--> statement-breakpoint
UPDATE "evaluations" SET "tenant_id" = 'local';--> statement-breakpoint
UPDATE "ruleset_versions" SET "tenant_id" = 'local';--> statement-breakpoint
UPDATE "rulesets" SET "tenant_id" = 'local';--> statement-breakpoint
ALTER TABLE "audit_events" ALTER COLUMN "tenant_id" SET NOT NULL;--> statement-breakpoint
ALTER TABLE "evaluations" ALTER COLUMN "tenant_id" SET NOT NULL;--> statement-breakpoint
ALTER TABLE "ruleset_versions" ALTER COLUMN "tenant_id" SET NOT NULL;--> statement-breakpoint
ALTER TABLE "rulesets" ALTER COLUMN "tenant_id" SET NOT NULL;--> statement-breakpoint
ALTER TABLE "audit_events" ADD CONSTRAINT "audit_events_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "evaluations" ADD CONSTRAINT "evaluations_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ruleset_versions" ADD CONSTRAINT "ruleset_versions_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "rulesets" ADD CONSTRAINT "rulesets_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "audit_events_tenant_ruleset_idx" ON "audit_events" USING btree ("tenant_id","ruleset_id");--> statement-breakpoint
CREATE INDEX "audit_events_tenant_subject_idx" ON "audit_events" USING btree ("tenant_id","subject_type","subject_id");--> statement-breakpoint
CREATE INDEX "evaluations_tenant_version_idx" ON "evaluations" USING btree ("tenant_id","ruleset_version_id");--> statement-breakpoint
CREATE INDEX "evaluations_tenant_created_idx" ON "evaluations" USING btree ("tenant_id","created_at");--> statement-breakpoint
CREATE INDEX "ruleset_versions_tenant_status_idx" ON "ruleset_versions" USING btree ("tenant_id","status");--> statement-breakpoint
CREATE UNIQUE INDEX "rulesets_tenant_key_unique" ON "rulesets" USING btree ("tenant_id","key");--> statement-breakpoint
CREATE INDEX "rulesets_tenant_created_idx" ON "rulesets" USING btree ("tenant_id","created_at","id");