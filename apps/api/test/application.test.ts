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
import type { EvaluationResult, Fact, JsonObject } from "../src/core/index.js";

class MemoryPersistence implements RulePersistence {
  readonly rulesets = new Map<string, StoredRuleset>();
  readonly versions = new Map<string, StoredRulesetVersion>();
  readonly evaluations = new Map<string, StoredEvaluation>();
  readonly audits: Array<{ eventType: string; subjectId: string; actor?: { issuer: string; subject: string } }> = [];
  readonly evaluationSnapshots = new Map<string, unknown>();
  readonly evaluationActors = new Map<string, { issuer: string; subject: string } | undefined>();
  private nextId = 0;

  async createDraft(input: DraftRulesetInput): Promise<StoredRulesetVersion> {
    const rulesetId = this.id("ruleset");
    const versionId = this.id("version");
    this.rulesets.set(rulesetId, { id: rulesetId, key: input.key, name: input.name, description: input.description ?? null, activeVersionId: null, createdAt: new Date(this.nextId * 1000) });
    const version = { id: versionId, rulesetId, version: 1, status: "draft" as const, definition: input.definition };
    this.versions.set(versionId, version);
    return version;
  }

  async findRuleset(rulesetId: string) { return this.rulesets.get(rulesetId) ?? null; }
  async findVersion(versionId: string) { return this.versions.get(versionId) ?? null; }
  async findLatestVersion(rulesetId: string) {
    return [...this.versions.values()]
      .filter((version) => version.rulesetId === rulesetId)
      .sort((left, right) => right.version - left.version)[0] ?? null;
  }
  async findActiveVersion(rulesetId: string) {
    const ruleset = this.rulesets.get(rulesetId);
    return ruleset?.activeVersionId === null || ruleset === undefined ? null : this.versions.get(ruleset.activeVersionId) ?? null;
  }

  async listRulesets(input: { first: number; after?: { createdAt: Date; id: string }; search?: string }) {
    const filtered = [...this.rulesets.values()]
      .filter((ruleset) => input.search === undefined || `${ruleset.key} ${ruleset.name}`.toLowerCase().includes(input.search.toLowerCase()))
      .sort((left, right) => right.createdAt.getTime() - left.createdAt.getTime() || right.id.localeCompare(left.id))
      .filter((ruleset) => input.after === undefined
        || ruleset.createdAt < input.after.createdAt
        || (ruleset.createdAt.getTime() === input.after.createdAt.getTime() && ruleset.id < input.after.id));
    const page = filtered.slice(0, input.first);
    const last = page.at(-1);
    return { nodes: page, hasNextPage: filtered.length > input.first, endCursor: last === undefined ? null : { createdAt: last.createdAt, id: last.id } };
  }

  async createDraftVersion(rulesetId: string, definition: unknown) {
    const versions = [...this.versions.values()].filter((version) => version.rulesetId === rulesetId);
    const version = { id: this.id("version"), rulesetId, version: Math.max(...versions.map((item) => item.version)) + 1, status: "draft" as const, definition };
    this.versions.set(version.id, version);
    return version;
  }

  async updateDraftVersion(versionId: string, definition: unknown, audit: { eventType: string; subjectId: string; actor?: { issuer: string; subject: string } }) {
    const current = this.mustVersion(versionId);
    if (current.status !== "draft") return null;
    const updated = { ...current, definition };
    this.versions.set(versionId, updated);
    this.audits.push({ eventType: audit.eventType, subjectId: audit.subjectId, ...(audit.actor ? { actor: audit.actor } : {}) });
    return updated;
  }

  async publishVersion(versionId: string, audit: { eventType: string; subjectId: string; actor?: { issuer: string; subject: string } }) {
    const current = this.mustVersion(versionId);
    const version = { ...current, status: "published" as const };
    this.versions.set(versionId, version);
    this.audits.push({ eventType: audit.eventType, subjectId: audit.subjectId, ...(audit.actor ? { actor: audit.actor } : {}) });
    return version;
  }

  async activateVersion(versionId: string, audit: { eventType: string; subjectId: string; actor?: { issuer: string; subject: string } }) {
    const current = this.mustVersion(versionId);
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

  async recordAuditEvent(input: { rulesetId: string; eventType: string; subjectType: string; subjectId: string; actor?: { issuer: string; subject: string }; details?: JsonObject }) {
    this.audits.push({ eventType: input.eventType, subjectId: input.subjectId, ...(input.actor ? { actor: input.actor } : {}) });
  }

  async createEvaluation(input: { id: string; rulesetVersionId: string; strategy: "reference"; inputSnapshot: unknown; actor?: { issuer: string; subject: string } }) {
    this.evaluationSnapshots.set(input.id, input.inputSnapshot);
    this.evaluationActors.set(input.id, input.actor);
    const evaluation: StoredEvaluation = { id: input.id, rulesetVersionId: input.rulesetVersionId, status: "running", result: null };
    this.evaluations.set(input.id, evaluation);
    return evaluation;
  }

  async completeEvaluation(id: string, result: EvaluationResult) {
    const current = this.mustEvaluation(id);
    const evaluation = { ...current, status: result.status, result };
    this.evaluations.set(id, evaluation);
    return evaluation;
  }

  async failEvaluation(id: string, _error: { code: string; message: string }) {
    const current = this.mustEvaluation(id);
    const evaluation = { ...current, status: "failed" as const };
    this.evaluations.set(id, evaluation);
    return evaluation;
  }

  async findEvaluation(id: string) { return this.evaluations.get(id) ?? null; }

  private id(prefix: string) { this.nextId += 1; return `${prefix}-${this.nextId}`; }
  private mustVersion(id: string) { const version = this.versions.get(id); if (!version) throw new Error("missing version"); return version; }
  private mustEvaluation(id: string) { const evaluation = this.evaluations.get(id); if (!evaluation) throw new Error("missing evaluation"); return evaluation; }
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

test("publishes, activates, and evaluates an immutable ruleset version", async () => {
  const persistence = new MemoryPersistence();
  const rulesets = new RulesetService(persistence);
  const evaluations = new EvaluationService(persistence, persistence);

  const draft = await rulesets.createDraft({ key: "pricing", name: "Pricing", definition });
  assert.deepEqual(rulesets.validate(definition), []);
  const published = await rulesets.publishVersion(draft.id);
  const active = await rulesets.activateVersion(published.id);
  const result = await evaluations.evaluate({ rulesetId: draft.rulesetId, evaluationId: "evaluation-1", facts });

  assert.equal(active.status, "active");
  assert.equal(result.evaluationId, "evaluation-1");
  assert.equal(result.commands[0]?.type, "welcome");
  assert.equal((await evaluations.findEvaluation("evaluation-1")).status, "completed");
  assert.deepEqual(persistence.audits.map((audit) => audit.eventType), ["rulesetVersionPublished", "rulesetVersionActivated"]);
});

test("creates a new version and rolls back without mutating history", async () => {
  const persistence = new MemoryPersistence();
  const service = new RulesetService(persistence);
  const draft = await service.createDraft({ key: "pricing", name: "Pricing", definition });
  const first = await service.publishVersion(draft.id);
  await service.activateVersion(first.id);
  const secondDraft = await service.createDraftVersion(draft.rulesetId, { ...definition, version: 2 });
  assert.equal((await service.findLatestVersion(draft.rulesetId))?.id, secondDraft.id);
  const second = await service.publishVersion(secondDraft.id);
  await service.activateVersion(second.id);
  const rollback = await service.activateVersion(first.id);

  assert.equal(rollback.id, first.id);
  assert.equal((await persistence.findVersion(second.id))?.status, "retired");
  assert.equal((await persistence.findVersion(first.id))?.status, "active");
});

test("redacts configured sensitive keys from returned and persisted evaluations and attributes the actor", async () => {
  const persistence = new MemoryPersistence();
  const rulesets = new RulesetService(persistence);
  const evaluations = new EvaluationService(persistence, persistence);
  const actor = { issuer: "https://identity.example", subject: "user-123" };
  const draft = await rulesets.createDraft({ key: "pricing", name: "Pricing", definition });
  const published = await rulesets.publishVersion(draft.id, actor);
  const active = await rulesets.activateVersion(published.id, actor);
  const evaluationFacts: Fact[] = [{
    id: "customer-1",
    type: "customer",
    data: { id: "customer-1", email: "customer@example.com" },
  }];

  const result = await evaluations.evaluate({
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
    rulesetVersionId: active.id,
    status: "completed",
    result: {
      ...result,
      evaluationId: "legacy-evaluation",
      facts: [{ id: "customer-2", type: "customer", data: { email: "legacy@example.com" } }],
    },
  });
  const legacyRecord = await evaluations.findEvaluation("legacy-evaluation");
  assert.equal((legacyRecord.result!.facts[0]!.data as Record<string, unknown>).email, "[REDACTED]");
  assert.deepEqual(persistence.audits.map(({ eventType, actor: auditActor }) => [eventType, auditActor]), [
    ["rulesetVersionPublished", actor],
    ["rulesetVersionActivated", actor],
  ]);
  assert.equal(active.status, "active");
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
  const draft = await rulesets.createDraft({ key: "pricing", name: "Pricing", definition });
  const changed = { ...definition, rules: [{ ...definition.rules[0], priority: 25 }] };

  const saved = await rulesets.updateDraftVersion(draft.id, changed);
  assert.equal((saved.definition as typeof definition).rules[0]?.priority, 25);
  assert.equal(persistence.audits.at(-1)?.eventType, "rulesetDraftUpdated");

  await rulesets.publishVersion(draft.id);
  await assert.rejects(
    () => rulesets.updateDraftVersion(draft.id, changed),
    (error: unknown) => error instanceof ApplicationError && error.code === "RULESET_VERSION_NOT_EDITABLE",
  );
});

test("lists rulesets with stable cursor pagination, search, and limits", async () => {
  const persistence = new MemoryPersistence();
  const service = new RulesetService(persistence);
  await service.createDraft({ key: "alpha", name: "Alpha", definition });
  await service.createDraft({ key: "beta", name: "Beta", definition });
  await service.createDraft({ key: "gamma", name: "Gamma", definition });

  const firstPage = await service.listRulesets({ first: 2 });
  assert.equal(firstPage.nodes.length, 2);
  assert.equal(firstPage.pageInfo.hasNextPage, true);
  assert.ok(firstPage.pageInfo.endCursor);

  const secondPage = await service.listRulesets({ first: 2, after: firstPage.pageInfo.endCursor });
  assert.equal(secondPage.nodes.length, 1);
  assert.equal(secondPage.pageInfo.hasNextPage, false);
  assert.equal((await service.listRulesets({ search: "beta" })).nodes[0]?.key, "beta");

  await assert.rejects(() => service.listRulesets({ first: 101 }), (error: unknown) => error instanceof ApplicationError && error.code === "INVALID_PAGE_SIZE");
  await assert.rejects(() => service.listRulesets({ after: "not-a-cursor" }), (error: unknown) => error instanceof ApplicationError && error.code === "INVALID_CURSOR");
});

test("rejects invalid lifecycle and evaluation requests with typed errors", async () => {
  const persistence = new MemoryPersistence();
  const rulesets = new RulesetService(persistence);
  const evaluations = new EvaluationService(persistence, persistence);

  await assert.rejects(() => rulesets.createDraftVersion("missing", definition), (error: unknown) => error instanceof ApplicationError && error.code === "RULESET_NOT_FOUND");
  const draft = await rulesets.createDraft({ key: "pricing", name: "Pricing", definition: { ...definition, operatorVersion: "v2" as never } });
  await assert.rejects(() => rulesets.publishVersion(draft.id), /Rule definition is invalid/);
  await assert.rejects(() => evaluations.evaluate({ rulesetId: draft.rulesetId, facts }), (error: unknown) => error instanceof ApplicationError && error.code === "NO_ACTIVE_RULESET_VERSION");
  await assert.rejects(() => evaluations.findEvaluation("missing"), (error: unknown) => error instanceof ApplicationError && error.code === "EVALUATION_NOT_FOUND");
});

test("records failed evaluations when a persisted definition is invalid", async () => {
  const persistence = new MemoryPersistence();
  const rulesets = new RulesetService(persistence);
  const evaluations = new EvaluationService(persistence, persistence);
  const draft = await rulesets.createDraft({ key: "bad", name: "Bad", definition: { ...definition, operatorVersion: "v2" as never } });
  const version = await persistence.publishVersion(draft.id, { eventType: "published", subjectId: draft.id });
  await persistence.activateVersion(version.id, { eventType: "activated", subjectId: version.id });

  await assert.rejects(() => evaluations.evaluate({ rulesetId: draft.rulesetId, evaluationId: "failed-1", facts }), /Rule definition is invalid/);
  assert.equal((await evaluations.findEvaluation("failed-1")).status, "failed");
});
