CREATE UNIQUE INDEX "ruleset_versions_tenant_id_unique" ON "ruleset_versions" USING btree ("tenant_id","id");--> statement-breakpoint
ALTER TABLE "evaluations" DROP CONSTRAINT "evaluations_ruleset_version_id_ruleset_versions_id_fk";
--> statement-breakpoint
ALTER TABLE "ruleset_versions" DROP CONSTRAINT "ruleset_versions_ruleset_id_rulesets_id_fk";
--> statement-breakpoint
