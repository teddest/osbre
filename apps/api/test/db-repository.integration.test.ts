import assert from "node:assert/strict";
import test from "node:test";
import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { RulesetService } from "../src/application/index.js";
import { createDatabase } from "../src/db/client.js";
import { DrizzleRulePersistence } from "../src/db/repository.js";
import { auditEvents, rulesets } from "../src/db/schema.js";

const definition = {
  id: "integration-pricing",
  version: 1,
  operatorVersion: "v1" as const,
  rules: [],
};

const databaseAvailable = Boolean(process.env.DATABASE_URL);

test("Drizzle persistence commits lifecycle changes and audit events atomically", { skip: !databaseAvailable }, async () => {
  const database = createDatabase();
  const persistence = new DrizzleRulePersistence(database.db);
  const service = new RulesetService(persistence);
  const key = `integration-${randomUUID()}`;
  let rulesetId: string | undefined;

  try {
    const draft = await service.createDraft({ key, name: "Integration ruleset", definition });
    rulesetId = draft.rulesetId;

    await assert.rejects(
      () => persistence.publishVersion(draft.id, {
        rulesetId: "00000000-0000-0000-0000-000000000000",
        eventType: "rulesetVersionPublished",
        subjectType: "rulesetVersion",
        subjectId: draft.id,
      }),
    );
    assert.equal((await persistence.findVersion(draft.id))?.status, "draft");

    const published = await service.publishVersion(draft.id);
    await assert.rejects(
      () => persistence.activateVersion(published.id, {
        rulesetId: "00000000-0000-0000-0000-000000000000",
        eventType: "rulesetVersionActivated",
        subjectType: "rulesetVersion",
        subjectId: published.id,
      }),
    );
    assert.equal((await persistence.findVersion(published.id))?.status, "published");

    const active = await service.activateVersion(published.id);
    assert.equal(active.status, "active");
    assert.equal((await persistence.findRuleset(rulesetId))?.activeVersionId, published.id);
    assert.equal((await service.findLatestVersion(rulesetId))?.id, published.id);

    const auditRows = await database.db.select().from(auditEvents).where(eq(auditEvents.rulesetId, rulesetId));
    assert.deepEqual(auditRows.map((row) => row.eventType), ["rulesetVersionPublished", "rulesetVersionActivated"]);
  } finally {
    if (rulesetId !== undefined) {
      await database.db.delete(rulesets).where(eq(rulesets.id, rulesetId));
    }
    await database.sql.end({ timeout: 5 });
  }
});
