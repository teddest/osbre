import "../config/env.js";
import { createHash, randomUUID } from "node:crypto";
import { and, eq } from "drizzle-orm";
import { assertValidRuleSet } from "../core/index.js";
import { createDatabase } from "./client.js";
import { demoRulesets } from "./demo-rules.js";
import { auditEvents, rulesetVersions, rulesets } from "./schema.js";

const databaseUrl = process.env.DATABASE_URL;
if (!databaseUrl) throw new Error("DATABASE_URL is required");

const database = createDatabase(databaseUrl);
const tenantId = "local";

try {
  for (const demo of demoRulesets) {
    assertValidRuleSet(demo.definition);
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
