import { and, desc, eq } from "drizzle-orm";
import type { EvaluationResult, JsonObject } from "../core/index.js";
import type {
  DraftRulesetInput,
  EvaluationStore,
  RulePersistence,
  RulesetStore,
  StoredEvaluation,
  StoredRuleset,
  StoredRulesetVersion,
} from "../application/ports.js";
import type { Database } from "./client.js";
import { auditEvents, evaluations, rulesetVersions, rulesets } from "./schema.js";

function mapRuleset(value: typeof rulesets.$inferSelect): StoredRuleset {
  return {
    id: value.id,
    key: value.key,
    name: value.name,
    description: value.description,
    activeVersionId: value.activeVersionId,
  };
}

function mapVersion(value: typeof rulesetVersions.$inferSelect): StoredRulesetVersion {
  return {
    id: value.id,
    rulesetId: value.rulesetId,
    version: value.version,
    status: value.status,
    definition: value.definition,
  };
}

function mapEvaluation(value: typeof evaluations.$inferSelect): StoredEvaluation {
  return {
    id: value.id,
    rulesetVersionId: value.rulesetVersionId,
    status: value.status,
    result: value.result as EvaluationResult | null,
  };
}

export class DrizzleRulePersistence implements RulePersistence, RulesetStore, EvaluationStore {
  constructor(private readonly database: Database) {}

  async createDraft(input: DraftRulesetInput): Promise<StoredRulesetVersion> {
    return this.database.transaction(async (tx) => {
      const [ruleset] = await tx.insert(rulesets).values({
        key: input.key,
        name: input.name,
        description: input.description,
      }).returning();
      const [version] = await tx.insert(rulesetVersions).values({
        rulesetId: ruleset.id,
        version: 1,
        definition: input.definition,
        status: "draft",
      }).returning();
      return mapVersion(version);
    });
  }

  async findRuleset(rulesetId: string): Promise<StoredRuleset | null> {
    const [value] = await this.database.select().from(rulesets).where(eq(rulesets.id, rulesetId)).limit(1);
    return value === undefined ? null : mapRuleset(value);
  }

  async findVersion(versionId: string): Promise<StoredRulesetVersion | null> {
    const [value] = await this.database.select().from(rulesetVersions).where(eq(rulesetVersions.id, versionId)).limit(1);
    return value === undefined ? null : mapVersion(value);
  }

  async findActiveVersion(rulesetId: string): Promise<StoredRulesetVersion | null> {
    const ruleset = await this.findRuleset(rulesetId);
    if (ruleset?.activeVersionId === null || ruleset === null) {
      return null;
    }
    return this.findVersion(ruleset.activeVersionId);
  }

  async createDraftVersion(rulesetId: string, definition: unknown): Promise<StoredRulesetVersion> {
    const [latest] = await this.database.select({ version: rulesetVersions.version })
      .from(rulesetVersions)
      .where(eq(rulesetVersions.rulesetId, rulesetId))
      .orderBy(desc(rulesetVersions.version))
      .limit(1);
    const [version] = await this.database.insert(rulesetVersions).values({
      rulesetId,
      version: (latest?.version ?? 0) + 1,
      definition,
      status: "draft",
    }).returning();
    return mapVersion(version);
  }

  async publishVersion(versionId: string): Promise<StoredRulesetVersion> {
    const [version] = await this.database.update(rulesetVersions)
      .set({ status: "published", publishedAt: new Date() })
      .where(eq(rulesetVersions.id, versionId))
      .returning();
    return mapVersion(version);
  }

  async activateVersion(versionId: string): Promise<StoredRulesetVersion> {
    return this.database.transaction(async (tx) => {
      const [selected] = await tx.select().from(rulesetVersions).where(eq(rulesetVersions.id, versionId)).limit(1);
      if (selected === undefined) {
        throw new Error(`Ruleset version '${versionId}' was not found`);
      }
      await tx.update(rulesetVersions)
        .set({ status: "retired" })
        .where(and(eq(rulesetVersions.rulesetId, selected.rulesetId), eq(rulesetVersions.status, "active")));
      const [active] = await tx.update(rulesetVersions)
        .set({ status: "active", activatedAt: new Date() })
        .where(eq(rulesetVersions.id, versionId))
        .returning();
      await tx.update(rulesets)
        .set({ activeVersionId: versionId, updatedAt: new Date() })
        .where(eq(rulesets.id, selected.rulesetId));
      return mapVersion(active);
    });
  }

  async recordAuditEvent(input: {
    rulesetId: string;
    eventType: string;
    subjectType: string;
    subjectId: string;
    details?: JsonObject;
  }): Promise<void> {
    await this.database.insert(auditEvents).values(input);
  }

  async createEvaluation(input: {
    id: string;
    rulesetVersionId: string;
    strategy: "reference";
    inputSnapshot: unknown;
  }): Promise<StoredEvaluation> {
    const [evaluation] = await this.database.insert(evaluations).values({
      id: input.id,
      rulesetVersionId: input.rulesetVersionId,
      strategy: input.strategy,
      inputSnapshot: input.inputSnapshot,
      status: "running",
    }).returning();
    return mapEvaluation(evaluation);
  }

  async completeEvaluation(id: string, result: EvaluationResult): Promise<StoredEvaluation> {
    const [evaluation] = await this.database.update(evaluations)
      .set({ status: result.status, result, completedAt: new Date() })
      .where(eq(evaluations.id, id))
      .returning();
    return mapEvaluation(evaluation);
  }

  async failEvaluation(id: string, error: { code: string; message: string }): Promise<StoredEvaluation> {
    const [evaluation] = await this.database.update(evaluations)
      .set({ status: "failed", errorCode: error.code, errorMessage: error.message, completedAt: new Date() })
      .where(eq(evaluations.id, id))
      .returning();
    return mapEvaluation(evaluation);
  }

  async findEvaluation(id: string): Promise<StoredEvaluation | null> {
    const [evaluation] = await this.database.select().from(evaluations).where(eq(evaluations.id, id)).limit(1);
    return evaluation === undefined ? null : mapEvaluation(evaluation);
  }
}
