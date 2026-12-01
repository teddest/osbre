import assert from "node:assert/strict";
import test from "node:test";
import { randomUUID } from "node:crypto";
import { and, eq, inArray, or } from "drizzle-orm";
import { ApplicationError, EvaluationService, RulesetService } from "../src/application/index.js";
import { createDatabase } from "../src/db/client.js";
import { DrizzleRulePersistence } from "../src/db/repository.js";
import { auditEvents, evaluations, rulesets, tenants } from "../src/db/schema.js";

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
const tenantId = "local";
const otherTenantId = `integration-${randomUUID()}`;

test("Drizzle persistence renames display names and rejects case-insensitive conflicts", { skip: !databaseAvailable }, async () => {
  const database = createDatabase();
  const persistence = new DrizzleRulePersistence(database.db);
  const service = new RulesetService(persistence);
  const suffix = randomUUID();
  const target = await service.createDraft(tenantId, { key: `rename-target-${suffix}`, name: `Original ${suffix}`, definition });
  const conflict = await service.createDraft(tenantId, { key: `rename-conflict-${suffix}`, name: `Conflict ${suffix}`, definition });
  const originalKey = (await persistence.findRuleset(tenantId, target.rulesetId))?.key;
  try {
    await service.renameRuleset(tenantId, target.rulesetId, `Renamed ${suffix}`);
    const renamed = await persistence.findRuleset(tenantId, target.rulesetId);
    assert.equal(renamed?.name, `Renamed ${suffix}`);
    assert.equal(renamed?.key, originalKey);
    await assert.rejects(
      () => service.renameRuleset(tenantId, target.rulesetId, `CONFLICT ${suffix}`),
      (error: unknown) => error instanceof ApplicationError && error.code === "RULESET_NAME_CONFLICT",
    );
  } finally {
    await database.db.delete(auditEvents).where(and(eq(auditEvents.tenantId, tenantId), or(eq(auditEvents.rulesetId, target.rulesetId), eq(auditEvents.rulesetId, conflict.rulesetId))));
    await database.db.delete(rulesets).where(and(eq(rulesets.tenantId, tenantId), inArray(rulesets.id, [target.rulesetId, conflict.rulesetId])));
    await database.sql.end({ timeout: 5 });
  }
});

test("Drizzle persistence deletes unused rulesets and protects saved evaluation history", { skip: !databaseAvailable }, async () => {
  const database = createDatabase();
  const persistence = new DrizzleRulePersistence(database.db);
  const rulesetsService = new RulesetService(persistence);
  const evaluationsService = new EvaluationService(persistence, persistence);
  const unusedKey = `delete-unused-${randomUUID()}`;
  const usedKey = `delete-used-${randomUUID()}`;
  let unusedRulesetId: string | undefined;
  let unusedVersionId: string | undefined;
  let usedRulesetId: string | undefined;
  let usedVersionId: string | undefined;
  let evaluationId: string | undefined;

  try {
    const unusedDraft = await rulesetsService.createDraft(tenantId, { key: unusedKey, name: unusedKey, definition });
    unusedRulesetId = unusedDraft.rulesetId;
    unusedVersionId = unusedDraft.id;
    await rulesetsService.deleteRuleset(tenantId, unusedRulesetId);
    assert.equal(await persistence.findRuleset(tenantId, unusedRulesetId), null);
    assert.equal(await persistence.findVersion(tenantId, unusedVersionId), null);
    const [deletionEvent] = await database.db.select().from(auditEvents).where(and(
      eq(auditEvents.tenantId, tenantId),
      eq(auditEvents.eventType, "rulesetDeleted"),
      eq(auditEvents.subjectId, unusedRulesetId),
    ));
    assert.equal(deletionEvent?.rulesetId, null);

    const usedDraft = await rulesetsService.createDraft(tenantId, { key: usedKey, name: usedKey, definition });
    usedRulesetId = usedDraft.rulesetId;
    usedVersionId = usedDraft.id;
    const published = await rulesetsService.publishVersion(tenantId, usedDraft.id);
    const active = await rulesetsService.activateVersion(tenantId, published.id);
    evaluationId = randomUUID();
    await evaluationsService.evaluate({ tenantId, rulesetId: usedDraft.rulesetId, versionId: active.id, evaluationId, facts: [{ id: "delete-check", type: "customer", data: { id: "delete-check" } }] });
    await assert.rejects(
      () => rulesetsService.deleteRuleset(tenantId, usedDraft.rulesetId),
      (error: unknown) => error instanceof ApplicationError && error.code === "RULESET_HAS_EVALUATIONS",
    );
    assert.equal((await persistence.findEvaluation(tenantId, evaluationId))?.status, "completed");
    assert.ok(await persistence.findRuleset(tenantId, usedDraft.rulesetId));
  } finally {
    const versionIds = [unusedVersionId, usedVersionId].filter((id): id is string => id !== undefined);
    if (versionIds.length > 0) {
      await database.db.delete(evaluations).where(and(eq(evaluations.tenantId, tenantId), inArray(evaluations.rulesetVersionId, versionIds)));
    }
    const rulesetIds = [unusedRulesetId, usedRulesetId].filter((id): id is string => id !== undefined);
    if (rulesetIds.length > 0) {
      await database.db.delete(auditEvents).where(and(eq(auditEvents.tenantId, tenantId), or(
        inArray(auditEvents.rulesetId, rulesetIds),
        inArray(auditEvents.subjectId, [...rulesetIds, ...versionIds]),
      )));
      await database.db.delete(rulesets).where(and(eq(rulesets.tenantId, tenantId), inArray(rulesets.id, rulesetIds)));
    }
    await database.sql.end({ timeout: 5 });
  }
});

test("Drizzle persistence commits lifecycle changes and audit events atomically", { skip: !databaseAvailable }, async () => {
  const database = createDatabase();
  const persistence = new DrizzleRulePersistence(database.db);
  const service = new RulesetService(persistence);
  const key = `integration-${randomUUID()}`;
  const actor = { issuer: "https://identity.example", subject: `integration-${randomUUID()}`, displayName: "Integration user" };
  let rulesetId: string | undefined;
  let evaluationId: string | undefined;
  let otherTenantCreated = false;

  try {
    await database.db.insert(tenants).values({ id: otherTenantId, name: "Other integration tenant" });
    otherTenantCreated = true;
    const draft = await service.createDraft(tenantId, { key, name: "Integration ruleset", definition }, actor);
    rulesetId = draft.rulesetId;

    await assert.rejects(
      () => persistence.publishVersion(tenantId, draft.id, {
        tenantId,
        rulesetId: "00000000-0000-0000-0000-000000000000",
        eventType: "rulesetVersionPublished",
        subjectType: "rulesetVersion",
        subjectId: draft.id,
      }),
    );
    assert.equal((await persistence.findVersion(tenantId, draft.id))?.status, "draft");

    const published = await service.publishVersion(tenantId, draft.id, actor);
    await assert.rejects(
      () => persistence.activateVersion(tenantId, published.id, {
        tenantId,
        rulesetId: "00000000-0000-0000-0000-000000000000",
        eventType: "rulesetVersionActivated",
        subjectType: "rulesetVersion",
        subjectId: published.id,
      }),
    );
    assert.equal((await persistence.findVersion(tenantId, published.id))?.status, "published");

    const active = await service.activateVersion(tenantId, published.id, actor);
    assert.equal(active.status, "active");
    assert.equal((await persistence.findRuleset(tenantId, rulesetId))?.activeVersionId, published.id);
    assert.equal((await service.findLatestVersion(tenantId, rulesetId))?.id, published.id);

    evaluationId = randomUUID();
    assert.equal(await persistence.findRuleset(otherTenantId, rulesetId), null);
    assert.equal(await persistence.findVersion(otherTenantId, active.id), null);
    assert.deepEqual((await persistence.listRulesets(otherTenantId, { first: 10 })).nodes, []);
    await assert.rejects(() => persistence.createEvaluation({
      id: randomUUID(),
      tenantId: otherTenantId,
      rulesetVersionId: active.id,
      strategy: "reference",
      inputSnapshot: [],
    }));

    const facts = [{ id: "customer-1", type: "customer", data: { id: "customer-1" } }];
    const evaluationService = new EvaluationService(persistence, persistence);
    const result = await evaluationService.evaluate({
      evaluationId,
      tenantId,
      rulesetId,
      versionId: active.id,
      facts,
      traceMode: "full",
      actor,
    });
    assert.equal(result.status, "completed");
    assert.equal(result.commands[0]?.type, "welcome");
    assert.ok(result.trace.length > 0);

    const storedEvaluation = await evaluationService.findEvaluation(tenantId, evaluationId);
    assert.equal(storedEvaluation.status, "completed");
    assert.equal(await persistence.findEvaluation(otherTenantId, evaluationId), null);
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
    if (otherTenantCreated) await database.db.delete(tenants).where(eq(tenants.id, otherTenantId));
    await database.sql.end({ timeout: 5 });
  }
});
