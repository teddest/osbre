import assert from "node:assert/strict";
import test from "node:test";
import { EvaluationService, ApplicationError, RulesetService } from "../src/application/index.js";
import type {
  DraftRulesetInput,
  EvaluationStore,
  RulePersistence,
  StoredEvaluation,
  StoredRuleset,
  StoredRulesetVersion,
} from "../src/application/index.js";
import type { DecisionTable, EvaluationResult, Fact, JsonObject } from "../src/core/index.js";

class MemoryPersistence implements RulePersistence {
  readonly rulesets = new Map<string, StoredRuleset>();
  readonly versions = new Map<string, StoredRulesetVersion>();
  readonly evaluations = new Map<string, StoredEvaluation>();
  readonly audits: Array<{ eventType: string; subjectId: string; actor?: { issuer: string; subject: string } }> = [];
  readonly evaluationSnapshots = new Map<string, unknown>();
  readonly evaluationActors = new Map<string, { issuer: string; subject: string } | undefined>();
  private nextId = 0;

  async createDraft(tenantId: string, input: DraftRulesetInput): Promise<StoredRulesetVersion> {
    const rulesetId = this.id("ruleset");
    const versionId = this.id("version");
    this.rulesets.set(rulesetId, { id: rulesetId, tenantId, key: input.key, name: input.name, description: input.description ?? null, activeVersionId: null, createdAt: new Date(this.nextId * 1000) });
    const version = { id: versionId, tenantId, rulesetId, version: 1, status: "draft" as const, definition: input.definition };
    this.versions.set(versionId, version);
    return version;
  }

  async findRuleset(tenantId: string, rulesetId: string) { const value = this.rulesets.get(rulesetId); return value?.tenantId === tenantId ? value : null; }
  async renameRuleset(tenantId: string, rulesetId: string, name: string, actor?: { issuer: string; subject: string }) {
    const current = await this.findRuleset(tenantId, rulesetId);
    if (!current) return "notFound" as const;
    if ([...this.rulesets.values()].some((item) => item.tenantId === tenantId && item.id !== rulesetId && item.name.toLowerCase() === name.toLowerCase())) return "nameConflict" as const;
    this.rulesets.set(rulesetId, { ...current, name });
    this.audits.push({ eventType: "rulesetRenamed", subjectId: rulesetId, ...(actor ? { actor } : {}) });
    return "renamed" as const;
  }
  async deleteRuleset(tenantId: string, rulesetId: string, actor?: { issuer: string; subject: string }) {
    const ruleset = await this.findRuleset(tenantId, rulesetId);
    if (!ruleset) return "notFound" as const;
    const versions = [...this.versions.values()].filter((version) => version.tenantId === tenantId && version.rulesetId === rulesetId);
    const versionIds = new Set(versions.map((version) => version.id));
    if ([...this.evaluations.values()].some((evaluation) => evaluation.tenantId === tenantId && versionIds.has(evaluation.rulesetVersionId))) return "hasEvaluations" as const;
    versions.forEach((version) => this.versions.delete(version.id));
    this.rulesets.delete(rulesetId);
    this.audits.push({ eventType: "rulesetDeleted", subjectId: rulesetId, ...(actor ? { actor } : {}) });
    return "deleted" as const;
  }
  async findVersion(tenantId: string, versionId: string) { const value = this.versions.get(versionId); return value?.tenantId === tenantId ? value : null; }
  async findLatestVersion(tenantId: string, rulesetId: string) {
    return [...this.versions.values()]
      .filter((version) => version.tenantId === tenantId && version.rulesetId === rulesetId)
      .sort((left, right) => right.version - left.version)[0] ?? null;
  }
  async findActiveVersion(tenantId: string, rulesetId: string) {
    const ruleset = await this.findRuleset(tenantId, rulesetId);
    return ruleset?.activeVersionId === null || ruleset === null ? null : await this.findVersion(tenantId, ruleset.activeVersionId);
  }

  async listRulesets(tenantId: string, input: { first: number; after?: { createdAt: Date; id: string }; search?: string }) {
    const filtered = [...this.rulesets.values()]
      .filter((ruleset) => ruleset.tenantId === tenantId)
      .filter((ruleset) => input.search === undefined || `${ruleset.key} ${ruleset.name}`.toLowerCase().includes(input.search.toLowerCase()))
      .sort((left, right) => right.createdAt.getTime() - left.createdAt.getTime() || right.id.localeCompare(left.id))
      .filter((ruleset) => input.after === undefined
        || ruleset.createdAt < input.after.createdAt
        || (ruleset.createdAt.getTime() === input.after.createdAt.getTime() && ruleset.id < input.after.id));
    const page = filtered.slice(0, input.first);
    const last = page.at(-1);
    return { nodes: page, hasNextPage: filtered.length > input.first, endCursor: last === undefined ? null : { createdAt: last.createdAt, id: last.id } };
  }

  async createDraftVersion(tenantId: string, rulesetId: string, definition: unknown) {
    const versions = [...this.versions.values()].filter((version) => version.tenantId === tenantId && version.rulesetId === rulesetId);
    const version = { id: this.id("version"), tenantId, rulesetId, version: Math.max(...versions.map((item) => item.version)) + 1, status: "draft" as const, definition };
    this.versions.set(version.id, version);
    return version;
  }

  async updateDraftVersion(tenantId: string, versionId: string, definition: unknown, audit: { eventType: string; subjectId: string; actor?: { issuer: string; subject: string } }) {
    const current = this.mustVersion(tenantId, versionId);
    if (current.status !== "draft") return null;
    const updated = { ...current, definition };
    this.versions.set(versionId, updated);
    this.audits.push({ eventType: audit.eventType, subjectId: audit.subjectId, ...(audit.actor ? { actor: audit.actor } : {}) });
    return updated;
  }

  async publishVersion(tenantId: string, versionId: string, audit: { eventType: string; subjectId: string; actor?: { issuer: string; subject: string } }) {
    const current = this.mustVersion(tenantId, versionId);
    const version = { ...current, status: "published" as const };
    this.versions.set(versionId, version);
    this.audits.push({ eventType: audit.eventType, subjectId: audit.subjectId, ...(audit.actor ? { actor: audit.actor } : {}) });
    return version;
  }

  async activateVersion(tenantId: string, versionId: string, audit: { eventType: string; subjectId: string; actor?: { issuer: string; subject: string } }) {
    const current = this.mustVersion(tenantId, versionId);
    for (const version of this.versions.values()) {
      if (version.rulesetId === current.rulesetId && version.status === "active") {
        this.versions.set(version.id, { ...version, status: "retired" });
      }
    }
    const active = { ...current, status: "active" as const };
    this.versions.set(versionId, active);
    const ruleset = this.rulesets.get(current.rulesetId)!;
    this.rulesets.set(ruleset.id, { ...ruleset, activeVersionId: versionId });
    this.audits.push({ eventType: audit.eventType, subjectId: audit.subjectId, ...(audit.actor ? { actor: audit.actor } : {}) });
    return active;
  }

  async recordAuditEvent(input: { tenantId: string; rulesetId: string; eventType: string; subjectType: string; subjectId: string; actor?: { issuer: string; subject: string }; details?: JsonObject }) {
    this.audits.push({ eventType: input.eventType, subjectId: input.subjectId, ...(input.actor ? { actor: input.actor } : {}) });
  }

  async createEvaluation(input: { id: string; tenantId: string; rulesetVersionId: string; strategy: "reference"; inputSnapshot: unknown; actor?: { issuer: string; subject: string } }) {
    this.evaluationSnapshots.set(input.id, input.inputSnapshot);
    this.evaluationActors.set(input.id, input.actor);
    const evaluation: StoredEvaluation = { id: input.id, tenantId: input.tenantId, rulesetVersionId: input.rulesetVersionId, status: "running", result: null };
    this.evaluations.set(input.id, evaluation);
    return evaluation;
  }

  async completeEvaluation(tenantId: string, id: string, result: EvaluationResult) {
    const current = this.mustEvaluation(tenantId, id);
    const evaluation = { ...current, status: result.status, result };
    this.evaluations.set(id, evaluation);
    return evaluation;
  }

  async failEvaluation(tenantId: string, id: string, _error: { code: string; message: string }) {
    const current = this.mustEvaluation(tenantId, id);
    const evaluation = { ...current, status: "failed" as const };
    this.evaluations.set(id, evaluation);
    return evaluation;
  }

  async findEvaluation(tenantId: string, id: string) { const value = this.evaluations.get(id); return value?.tenantId === tenantId ? value : null; }

  private id(prefix: string) { this.nextId += 1; return `${prefix}-${this.nextId}`; }
  private mustVersion(tenantId: string, id: string) { const version = this.versions.get(id); if (!version || version.tenantId !== tenantId) throw new Error("missing version"); return version; }
  private mustEvaluation(tenantId: string, id: string) { const evaluation = this.evaluations.get(id); if (!evaluation || evaluation.tenantId !== tenantId) throw new Error("missing evaluation"); return evaluation; }
}

const definition = {
  id: "pricing",
  version: 1,
  operatorVersion: "v1" as const,
  rules: [{
    id: "welcome",
    priority: 1,
    when: [{ type: "customer", binding: "customer" }],
    actions: [{ kind: "emitCommand" as const, type: "welcome", payload: { id: { $path: "customer.id" } } }],
  }],
};

const facts: Fact[] = [{ id: "customer-1", type: "customer", data: { id: "customer-1" } }];
const tenantId = "tenant-a";
const decisionTable: DecisionTable = {
  kind: "decisionTable",
  id: "shipping-table",
  version: 1,
  operatorVersion: "v1",
  hitPolicy: "first",
  factType: "order",
  binding: "order",
  columns: [{ id: "subtotal", path: "subtotal", operator: "greaterThanOrEqual" }],
  rows: [
    { id: "free-shipping", cells: [75], commandType: "freeShipping", payload: { orderId: { $path: "order.id" } } },
    { id: "standard-shipping", cells: [{ kind: "any" }], commandType: "chargeShipping", payload: { amount: 7.95 } },
  ],
};

test("publishes, activates, and evaluates an immutable ruleset version", async () => {
  const persistence = new MemoryPersistence();
  const rulesets = new RulesetService(persistence);
  const evaluations = new EvaluationService(persistence, persistence);

  const draft = await rulesets.createDraft(tenantId, { key: "pricing", name: "Pricing", definition });
  assert.deepEqual(rulesets.validate(definition), []);
  const published = await rulesets.publishVersion(tenantId, draft.id);
  const active = await rulesets.activateVersion(tenantId, published.id);
  const result = await evaluations.evaluate({ tenantId, rulesetId: draft.rulesetId, evaluationId: "evaluation-1", facts });

  assert.equal(active.status, "active");
  assert.equal(result.evaluationId, "evaluation-1");
  assert.equal(result.commands[0]?.type, "welcome");
  assert.equal((await evaluations.findEvaluation(tenantId, "evaluation-1")).status, "completed");
  assert.deepEqual(persistence.audits.map((audit) => audit.eventType), ["rulesetVersionPublished", "rulesetVersionActivated"]);
});

test("validates, previews, publishes, and evaluates a native decision table", async () => {
  const persistence = new MemoryPersistence();
  const rulesets = new RulesetService(persistence);
  const evaluations = new EvaluationService(persistence, persistence);
  const orderFacts: Fact[] = [{ id: "order-1", type: "order", data: { id: "order-1", subtotal: 100 } }];

  assert.deepEqual(rulesets.validate(decisionTable), []);
  assert.equal(evaluations.preview({ definition: decisionTable, facts: orderFacts }).commands[0]?.type, "freeShipping");
  const draft = await rulesets.createDraft(tenantId, { key: "shipping", name: "Shipping", definition: decisionTable });
  const published = await rulesets.publishVersion(tenantId, draft.id);
  await rulesets.activateVersion(tenantId, published.id);
  const result = await evaluations.evaluate({ tenantId, rulesetId: draft.rulesetId, facts: orderFacts });
  assert.equal(result.commands[0]?.type, "freeShipping");
  assert.equal(result.metrics.firedRuleCount, 1);
});

test("isolates rulesets, versions, and evaluation records by tenant", async () => {
  const persistence = new MemoryPersistence();
  const rulesets = new RulesetService(persistence);
  const evaluations = new EvaluationService(persistence, persistence);
  const firstTenantDraft = await rulesets.createDraft("tenant-a", { key: "pricing", name: "Tenant A pricing", definition });
  const secondTenantDraft = await rulesets.createDraft("tenant-b", { key: "pricing", name: "Tenant B pricing", definition });
  const published = await rulesets.publishVersion("tenant-a", firstTenantDraft.id);
  await rulesets.activateVersion("tenant-a", published.id);
  await evaluations.evaluate({ tenantId: "tenant-a", rulesetId: firstTenantDraft.rulesetId, evaluationId: "tenant-eval", facts });

  assert.equal((await rulesets.findRuleset("tenant-b", firstTenantDraft.rulesetId)), null);
  assert.equal((await rulesets.findVersion("tenant-b", published.id)), null);
  assert.equal((await rulesets.findLatestVersion("tenant-b", firstTenantDraft.rulesetId)), null);
  assert.deepEqual((await rulesets.listRulesets("tenant-b")).nodes.map((item) => item.name), ["Tenant B pricing"]);
  await assert.rejects(
    () => rulesets.createDraftVersion("tenant-b", firstTenantDraft.rulesetId, definition),
    (error: unknown) => error instanceof ApplicationError && error.code === "RULESET_NOT_FOUND",
  );
  await assert.rejects(
    () => evaluations.findEvaluation("tenant-b", "tenant-eval"),
    (error: unknown) => error instanceof ApplicationError && error.code === "EVALUATION_NOT_FOUND",
  );
});

test("renames rulesets without changing their stable key and rejects conflicting names", async () => {
  const persistence = new MemoryPersistence();
  const service = new RulesetService(persistence);
  const target = await service.createDraft(tenantId, { key: "pricing", name: "Pricing draft", definition });
  const other = await service.createDraft(tenantId, { key: "shipping", name: "Shipping rules", definition });
  const actor = { issuer: "https://identity.example", subject: "renamer" };

  await service.renameRuleset(tenantId, target.rulesetId, "Customer pricing", actor);
  const renamed = await service.findRuleset(tenantId, target.rulesetId);
  assert.equal(renamed?.name, "Customer pricing");
  assert.equal(renamed?.key, "pricing");
  assert.equal(persistence.audits.at(-1)?.eventType, "rulesetRenamed");
  await assert.rejects(
    () => service.renameRuleset(tenantId, target.rulesetId, "SHIPPING RULES"),
    (error: unknown) => error instanceof ApplicationError && error.code === "RULESET_NAME_CONFLICT",
  );
  await assert.rejects(
    () => service.renameRuleset(tenantId, target.rulesetId, "  "),
    (error: unknown) => error instanceof ApplicationError && error.code === "INVALID_RULESET_NAME",
  );
  assert.equal((await service.findRuleset(tenantId, other.rulesetId))?.name, "Shipping rules");
});

test("deletes unused rulesets but keeps rulesets with evaluation history", async () => {
  const persistence = new MemoryPersistence();
  const rulesets = new RulesetService(persistence);
  const unusedDraft = await rulesets.createDraft(tenantId, { key: "unused", name: "Unused", definition });
  await rulesets.deleteRuleset(tenantId, unusedDraft.rulesetId);
  assert.equal(await rulesets.findRuleset(tenantId, unusedDraft.rulesetId), null);
  assert.equal(await rulesets.findVersion(tenantId, unusedDraft.id), null);
  assert.equal(persistence.audits.at(-1)?.eventType, "rulesetDeleted");

  const usedDraft = await rulesets.createDraft(tenantId, { key: "used", name: "Used", definition });
  const published = await rulesets.publishVersion(tenantId, usedDraft.id);
  await rulesets.activateVersion(tenantId, published.id);
  const evaluations = new EvaluationService(persistence, persistence);
  await evaluations.evaluate({ tenantId, rulesetId: usedDraft.rulesetId, facts });
  await assert.rejects(
    () => rulesets.deleteRuleset(tenantId, usedDraft.rulesetId),
    (error: unknown) => error instanceof ApplicationError && error.code === "RULESET_HAS_EVALUATIONS",
  );
  assert.ok(await rulesets.findRuleset(tenantId, usedDraft.rulesetId));
});

test("creates a new version and rolls back without mutating history", async () => {
  const persistence = new MemoryPersistence();
  const service = new RulesetService(persistence);
  const draft = await service.createDraft(tenantId, { key: "pricing", name: "Pricing", definition });
  const first = await service.publishVersion(tenantId, draft.id);
  await service.activateVersion(tenantId, first.id);
  const secondDraft = await service.createDraftVersion(tenantId, draft.rulesetId, { ...definition, version: 2 });
  assert.equal((await service.findLatestVersion(tenantId, draft.rulesetId))?.id, secondDraft.id);
  const second = await service.publishVersion(tenantId, secondDraft.id);
  await service.activateVersion(tenantId, second.id);
  const rollback = await service.activateVersion(tenantId, first.id);

  assert.equal(rollback.id, first.id);
  assert.equal((await persistence.findVersion(tenantId, second.id))?.status, "retired");
  assert.equal((await persistence.findVersion(tenantId, first.id))?.status, "active");
});

test("redacts configured sensitive keys from returned and persisted evaluations and attributes the actor", async () => {
  const persistence = new MemoryPersistence();
  const rulesets = new RulesetService(persistence);
  const evaluations = new EvaluationService(persistence, persistence);
  const actor = { issuer: "https://identity.example", subject: "user-123" };
  const draft = await rulesets.createDraft(tenantId, { key: "pricing", name: "Pricing", definition });
  const published = await rulesets.publishVersion(tenantId, draft.id, actor);
  const active = await rulesets.activateVersion(tenantId, published.id, actor);
  const evaluationFacts: Fact[] = [{
    id: "customer-1",
    type: "customer",
    data: { id: "customer-1", email: "customer@example.com" },
  }];

  const result = await evaluations.evaluate({
    tenantId,
    rulesetId: draft.rulesetId,
    evaluationId: "private-evaluation",
    facts: evaluationFacts,
    actor,
  });

  assert.equal((result.facts[0]?.data as Record<string, unknown>).email, "[REDACTED]");
  assert.equal((persistence.evaluationSnapshots.get("private-evaluation") as Array<{ data: Record<string, unknown> }>)[0]?.data.email, "[REDACTED]");
  assert.deepEqual(persistence.evaluationActors.get("private-evaluation"), actor);
  persistence.evaluations.set("legacy-evaluation", {
    id: "legacy-evaluation",
    tenantId,
    rulesetVersionId: active.id,
    status: "completed",
    result: {
      ...result,
      evaluationId: "legacy-evaluation",
      facts: [{ id: "customer-2", type: "customer", data: { email: "legacy@example.com" } }],
    },
  });
  const legacyRecord = await evaluations.findEvaluation(tenantId, "legacy-evaluation");
  assert.equal((legacyRecord.result!.facts[0]!.data as Record<string, unknown>).email, "[REDACTED]");
  assert.deepEqual(persistence.audits.map(({ eventType, actor: auditActor }) => [eventType, auditActor]), [
    ["rulesetVersionPublished", actor],
    ["rulesetVersionActivated", actor],
  ]);
  assert.equal(active.status, "active");
});

test("persists query requests and redacts query result facts at the evaluation boundary", async () => {
  const persistence = new MemoryPersistence();
  const rulesets = new RulesetService(persistence);
  const evaluations = new EvaluationService(persistence, persistence, new Set(["email"]));
  const queryDefinition = {
    ...definition,
    queries: [{ name: "customers", parameters: [], when: [{ type: "customer", binding: "customer" }] }],
  };
  const draft = await rulesets.createDraft(tenantId, { key: "query-test", name: "Query test", definition: queryDefinition });
  const published = await rulesets.publishVersion(tenantId, draft.id);
  await rulesets.activateVersion(tenantId, published.id);
  const result = await evaluations.evaluate({
    tenantId, rulesetId: draft.rulesetId,
    facts: [{ id: "customer-query", type: "customer", data: { email: "private@example.com" } }],
    queries: [{ name: "customers" }],
  });
  const row = result.queryResults[0]?.rows[0];
  assert.equal(row?.bindings.customer?.data.email, "[REDACTED]");
  const stored = await evaluations.findEvaluation(tenantId, result.evaluationId);
  assert.equal(stored.result?.queryResults[0]?.rows[0]?.bindings.customer?.data.email, "[REDACTED]");
});

test("previews an unsaved ruleset without storing an evaluation", async () => {
  const persistence = new MemoryPersistence();
  const evaluations = new EvaluationService(persistence, persistence);

  const preview = evaluations.preview({ definition, facts });
  assert.equal(preview.status, "completed");
  assert.equal(preview.commands[0]?.type, "welcome");
  assert.equal(persistence.evaluations.size, 0);
});

test("saves changes to drafts and locks them after publishing", async () => {
  const persistence = new MemoryPersistence();
  const rulesets = new RulesetService(persistence);
  const draft = await rulesets.createDraft(tenantId, { key: "pricing", name: "Pricing", definition });
  const changed = { ...definition, rules: [{ ...definition.rules[0], priority: 25 }] };

  const saved = await rulesets.updateDraftVersion(tenantId, draft.id, changed);
  assert.equal((saved.definition as typeof definition).rules[0]?.priority, 25);
  assert.equal(persistence.audits.at(-1)?.eventType, "rulesetDraftUpdated");

  await rulesets.publishVersion(tenantId, draft.id);
  await assert.rejects(
    () => rulesets.updateDraftVersion(tenantId, draft.id, changed),
    (error: unknown) => error instanceof ApplicationError && error.code === "RULESET_VERSION_NOT_EDITABLE",
  );
});

test("lists rulesets with stable cursor pagination, search, and limits", async () => {
  const persistence = new MemoryPersistence();
  const service = new RulesetService(persistence);
  await service.createDraft(tenantId, { key: "alpha", name: "Alpha", definition });
  await service.createDraft(tenantId, { key: "beta", name: "Beta", definition });
  await service.createDraft(tenantId, { key: "gamma", name: "Gamma", definition });

  const firstPage = await service.listRulesets(tenantId, { first: 2 });
  assert.equal(firstPage.nodes.length, 2);
  assert.equal(firstPage.pageInfo.hasNextPage, true);
  assert.ok(firstPage.pageInfo.endCursor);

  const secondPage = await service.listRulesets(tenantId, { first: 2, after: firstPage.pageInfo.endCursor });
  assert.equal(secondPage.nodes.length, 1);
  assert.equal(secondPage.pageInfo.hasNextPage, false);
  assert.equal((await service.listRulesets(tenantId, { search: "beta" })).nodes[0]?.key, "beta");

  await assert.rejects(() => service.listRulesets(tenantId, { first: 101 }), (error: unknown) => error instanceof ApplicationError && error.code === "INVALID_PAGE_SIZE");
  await assert.rejects(() => service.listRulesets(tenantId, { search: "a".repeat(129) }), (error: unknown) => error instanceof ApplicationError && error.code === "INVALID_SEARCH");
  await assert.rejects(() => service.listRulesets(tenantId, { after: "not-a-cursor" }), (error: unknown) => error instanceof ApplicationError && error.code === "INVALID_CURSOR");
});

test("rejects invalid lifecycle and evaluation requests with typed errors", async () => {
  const persistence = new MemoryPersistence();
  const rulesets = new RulesetService(persistence);
  const evaluations = new EvaluationService(persistence, persistence);

  await assert.rejects(() => rulesets.createDraftVersion(tenantId, "missing", definition), (error: unknown) => error instanceof ApplicationError && error.code === "RULESET_NOT_FOUND");
  const draft = await rulesets.createDraft(tenantId, { key: "pricing", name: "Pricing", definition: { ...definition, operatorVersion: "v2" as never } });
  await assert.rejects(() => rulesets.publishVersion(tenantId, draft.id), /Rule definition is invalid/);
  await assert.rejects(() => evaluations.evaluate({ tenantId, rulesetId: draft.rulesetId, facts }), (error: unknown) => error instanceof ApplicationError && error.code === "NO_ACTIVE_RULESET_VERSION");
  await assert.rejects(() => evaluations.findEvaluation(tenantId, "missing"), (error: unknown) => error instanceof ApplicationError && error.code === "EVALUATION_NOT_FOUND");
});

test("records failed evaluations when a persisted definition is invalid", async () => {
  const persistence = new MemoryPersistence();
  const rulesets = new RulesetService(persistence);
  const evaluations = new EvaluationService(persistence, persistence);
  const draft = await rulesets.createDraft(tenantId, { key: "bad", name: "Bad", definition: { ...definition, operatorVersion: "v2" as never } });
  const version = await persistence.publishVersion(tenantId, draft.id, { tenantId, rulesetId: draft.rulesetId, eventType: "published", subjectType: "rulesetVersion", subjectId: draft.id });
  await persistence.activateVersion(tenantId, version.id, { tenantId, rulesetId: draft.rulesetId, eventType: "activated", subjectType: "rulesetVersion", subjectId: version.id });

  await assert.rejects(() => evaluations.evaluate({ tenantId, rulesetId: draft.rulesetId, evaluationId: "failed-1", facts }), /Rule definition is invalid/);
  assert.equal((await evaluations.findEvaluation(tenantId, "failed-1")).status, "failed");
});
