import "../config/env.js";
import { createHash, randomUUID } from "node:crypto";
import { and, eq, inArray } from "drizzle-orm";
import { assertValidRuleDefinition } from "../core/index.js";
import { createDatabase } from "./client.js";
import { demoRulesets } from "./demo-rules.js";
import { auditEvents, evaluations, rulesetVersions, rulesets } from "./schema.js";

const databaseUrl = process.env.DATABASE_URL;
if (!databaseUrl) throw new Error("DATABASE_URL is required");

const tenantId = "local";
const resetLocal = process.argv.includes("--reset-local");

if (resetLocal) {
  const databaseHost = new URL(databaseUrl).hostname;
  const localDatabaseHosts = new Set(["localhost", "127.0.0.1", "::1", "postgres", "host.docker.internal"]);
  if (!localDatabaseHosts.has(databaseHost) && process.env.OSBRE_ALLOW_REMOTE_LOCAL_RESET !== "1") {
    throw new Error("Refusing to reset tenant 'local' on a remote database; set OSBRE_ALLOW_REMOTE_LOCAL_RESET=1 only if this is intentional.");
  }
}

const database = createDatabase(databaseUrl);
try {
  for (const demo of demoRulesets) assertValidRuleDefinition(demo.definition);

  if (resetLocal) {
    const deleted = await database.db.transaction(async (tx) => {
      const existingRulesets = await tx.select({ id: rulesets.id })
        .from(rulesets)
        .where(eq(rulesets.tenantId, tenantId));
      const existingRulesetIds = existingRulesets.map((row) => row.id);
      const existingVersions = existingRulesetIds.length === 0
        ? []
        : await tx.select({ id: rulesetVersions.id })
          .from(rulesetVersions)
          .where(and(eq(rulesetVersions.tenantId, tenantId), inArray(rulesetVersions.rulesetId, existingRulesetIds)));
      const versionIds = existingVersions.map((row) => row.id);
      const removedEvaluations = versionIds.length === 0
        ? []
        : await tx.delete(evaluations)
          .where(and(eq(evaluations.tenantId, tenantId), inArray(evaluations.rulesetVersionId, versionIds)))
          .returning({ id: evaluations.id });
      const removedRulesets = await tx.delete(rulesets)
        .where(eq(rulesets.tenantId, tenantId))
        .returning({ id: rulesets.id });
      return { rulesets: removedRulesets.length, evaluations: removedEvaluations.length };
    });
    console.log(`Reset tenant '${tenantId}': removed ${deleted.rulesets} rulesets and ${deleted.evaluations} linked evaluations. Audit events were preserved.`);
  }

  for (const demo of demoRulesets) {
    const seeded = await database.db.transaction(async (tx) => {
      const [existing] = await tx.select({ id: rulesets.id })
        .from(rulesets)
        .where(and(eq(rulesets.tenantId, tenantId), eq(rulesets.key, demo.key)))
        .limit(1);
      if (existing) return false;

      const [ruleset] = await tx.insert(rulesets).values({
        tenantId,
        key: demo.key,
        name: demo.name,
        description: demo.description,
      }).returning({ id: rulesets.id });
      if (!ruleset) throw new Error(`Could not create demo ruleset '${demo.key}'`);

      const now = new Date();
      const versionId = randomUUID();
      await tx.insert(rulesetVersions).values({
        id: versionId,
        tenantId,
        rulesetId: ruleset.id,
        version: 1,
        status: "active",
        definition: demo.definition,
        definitionHash: createHash("sha256").update(JSON.stringify(demo.definition)).digest("hex"),
        createdAt: now,
        publishedAt: now,
        activatedAt: now,
      });
      await tx.update(rulesets)
        .set({ activeVersionId: versionId, updatedAt: now })
        .where(eq(rulesets.id, ruleset.id));
      await tx.insert(auditEvents).values([
        {
          tenantId,
          rulesetId: ruleset.id,
          eventType: "rulesetVersionPublished",
          subjectType: "rulesetVersion",
          subjectId: versionId,
          details: { version: 1, source: "local-demo-seed" },
          createdAt: now,
        },
        {
          tenantId,
          rulesetId: ruleset.id,
          eventType: "rulesetVersionActivated",
          subjectType: "rulesetVersion",
          subjectId: versionId,
          details: { version: 1, source: "local-demo-seed" },
          createdAt: now,
        },
      ]);
      return true;
    });

    console.log(seeded
      ? `Seeded active demo ruleset: ${demo.name} (${demo.key})`
      : `Skipped existing ruleset: ${demo.key}`);
  }
} finally {
  await database.sql.end({ timeout: 5 });
}
