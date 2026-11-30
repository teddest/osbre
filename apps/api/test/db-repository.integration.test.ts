import assert from "node:assert/strict";
import test from "node:test";
import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { EvaluationService, RulesetService } from "../src/application/index.js";
import { createDatabase } from "../src/db/client.js";
import { DrizzleRulePersistence } from "../src/db/repository.js";
import { auditEvents, evaluations, rulesets } from "../src/db/schema.js";

const definition = {
  id: "integration-pricing",
  version: 1,
  operatorVersion: "v1" as const,
  rules: [{
    id: "welcome-customer",
    priority: 1,
    when: [{ type: "customer", binding: "customer" }],
    actions: [{ kind: "emitCommand" as const, type: "welcome", payload: { customerId: { $path: "customer.id" } } }],
  }],
};

const databaseAvailable = Boolean(process.env.DATABASE_URL);

test("Drizzle persistence commits lifecycle changes and audit events atomically", { skip: !databaseAvailable }, async () => {
  const database = createDatabase();
  const persistence = new DrizzleRulePersistence(database.db);
  const service = new RulesetService(persistence);
  const key = `integration-${randomUUID()}`;
  const actor = { issuer: "https://identity.example", subject: `integration-${randomUUID()}`, displayName: "Integration user" };
  let rulesetId: string | undefined;
  let evaluationId: string | undefined;

  try {
    const draft = await service.createDraft({ key, name: "Integration ruleset", definition }, actor);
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

    const published = await service.publishVersion(draft.id, actor);
    await assert.rejects(
      () => persistence.activateVersion(published.id, {
        rulesetId: "00000000-0000-0000-0000-000000000000",
        eventType: "rulesetVersionActivated",
        subjectType: "rulesetVersion",
        subjectId: published.id,
      }),
    );
    assert.equal((await persistence.findVersion(published.id))?.status, "published");

    const active = await service.activateVersion(published.id, actor);
    assert.equal(active.status, "active");
    assert.equal((await persistence.findRuleset(rulesetId))?.activeVersionId, published.id);
    assert.equal((await service.findLatestVersion(rulesetId))?.id, published.id);

    evaluationId = randomUUID();
    const facts = [{ id: "customer-1", type: "customer", data: { id: "customer-1" } }];
    const evaluationService = new EvaluationService(persistence, persistence);
    const result = await evaluationService.evaluate({
      evaluationId,
      rulesetId,
      versionId: active.id,
      facts,
      traceMode: "full",
      actor,
    });
    assert.equal(result.status, "completed");
    assert.equal(result.commands[0]?.type, "welcome");
    assert.ok(result.trace.length > 0);

    const storedEvaluation = await evaluationService.findEvaluation(evaluationId);
    assert.equal(storedEvaluation.status, "completed");
    assert.deepEqual(storedEvaluation.result?.commands, result.commands);
    assert.deepEqual(storedEvaluation.result?.trace, result.trace);
    const [evaluationRow] = await database.db.select().from(evaluations).where(eq(evaluations.id, evaluationId));
    assert.ok(evaluationRow);
    assert.deepEqual(evaluationRow.inputSnapshot, facts);
    assert.equal(evaluationRow.actorIssuer, actor.issuer);
    assert.equal(evaluationRow.actorSubject, actor.subject);
    assert.equal(evaluationRow.actorDisplayName, actor.displayName);
    assert.equal(evaluationRow.status, "completed");
    assert.deepEqual(evaluationRow.result?.commands, result.commands);
    assert.deepEqual(evaluationRow.result?.trace, result.trace);

    const auditRows = await database.db.select().from(auditEvents).where(eq(auditEvents.rulesetId, rulesetId));
    assert.deepEqual(auditRows.map((row) => row.eventType), ["rulesetDraftCreated", "rulesetVersionPublished", "rulesetVersionActivated"]);
    assert.ok(auditRows.every((row) => row.actorIssuer === actor.issuer && row.actorSubject === actor.subject));
    assert.ok(auditRows.every((row) => row.actorDisplayName === actor.displayName));
  } finally {
    if (evaluationId !== undefined) {
      await database.db.delete(evaluations).where(eq(evaluations.id, evaluationId));
    }
    if (rulesetId !== undefined) {
      await database.db.delete(auditEvents).where(eq(auditEvents.rulesetId, rulesetId));
      await database.db.delete(rulesets).where(eq(rulesets.id, rulesetId));
    }
    await database.sql.end({ timeout: 5 });
  }
});
