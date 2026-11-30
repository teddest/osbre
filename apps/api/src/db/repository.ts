import { and, desc, eq, ilike, lt, or } from "drizzle-orm";
import type { EvaluationResult } from "../core/index.js";
import type {
  AuditActor,
  AuditEventInput,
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
    createdAt: value.createdAt,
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

function auditValues(input: AuditEventInput) {
  return {
    rulesetId: input.rulesetId,
    eventType: input.eventType,
    subjectType: input.subjectType,
    subjectId: input.subjectId,
    details: input.details,
    actorIssuer: input.actor?.issuer,
    actorSubject: input.actor?.subject,
    actorDisplayName: input.actor?.displayName,
  };
}

export class DrizzleRulePersistence implements RulePersistence, RulesetStore, EvaluationStore {
  constructor(private readonly database: Database) {}

  async createDraft(input: DraftRulesetInput, actor?: AuditActor): Promise<StoredRulesetVersion> {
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
      await tx.insert(auditEvents).values(auditValues({
        rulesetId: ruleset.id,
        eventType: "rulesetDraftCreated",
        subjectType: "rulesetVersion",
        subjectId: version.id,
        actor,
        details: { version: 1 },
      }));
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

  async findLatestVersion(rulesetId: string): Promise<StoredRulesetVersion | null> {
    const [value] = await this.database.select().from(rulesetVersions)
      .where(eq(rulesetVersions.rulesetId, rulesetId))
      .orderBy(desc(rulesetVersions.version))
      .limit(1);
    return value === undefined ? null : mapVersion(value);
  }

  async findActiveVersion(rulesetId: string): Promise<StoredRulesetVersion | null> {
    const ruleset = await this.findRuleset(rulesetId);
    if (ruleset?.activeVersionId === null || ruleset === null) {
      return null;
    }
    return this.findVersion(ruleset.activeVersionId);
  }

  async listRulesets(input: { first: number; after?: { createdAt: Date; id: string }; search?: string }): Promise<{
    nodes: StoredRuleset[];
    hasNextPage: boolean;
    endCursor: { createdAt: Date; id: string } | null;
  }> {
    const filters = [];
    if (input.search !== undefined && input.search.length > 0) {
      const pattern = `%${input.search}%`;
      filters.push(or(ilike(rulesets.key, pattern), ilike(rulesets.name, pattern)));
    }
    if (input.after !== undefined) {
      filters.push(or(
        lt(rulesets.createdAt, input.after.createdAt),
        and(eq(rulesets.createdAt, input.after.createdAt), lt(rulesets.id, input.after.id)),
      ));
    }

    const rows = await this.database.select().from(rulesets)
      .where(filters.length === 0 ? undefined : and(...filters))
      .orderBy(desc(rulesets.createdAt), desc(rulesets.id))
      .limit(input.first + 1);
    const page = rows.slice(0, input.first);
    const last = page.at(-1);
    return {
      nodes: page.map(mapRuleset),
      hasNextPage: rows.length > input.first,
      endCursor: last === undefined ? null : { createdAt: last.createdAt, id: last.id },
    };
  }

  async createDraftVersion(rulesetId: string, definition: unknown, actor?: AuditActor): Promise<StoredRulesetVersion> {
    return this.database.transaction(async (tx) => {
      const [latest] = await tx.select({ version: rulesetVersions.version })
        .from(rulesetVersions)
        .where(eq(rulesetVersions.rulesetId, rulesetId))
        .orderBy(desc(rulesetVersions.version))
        .limit(1);
      const versionNumber = (latest?.version ?? 0) + 1;
      const [version] = await tx.insert(rulesetVersions).values({
        rulesetId,
        version: versionNumber,
        definition,
        status: "draft",
      }).returning();
      await tx.insert(auditEvents).values(auditValues({
        rulesetId,
        eventType: "rulesetDraftCreated",
        subjectType: "rulesetVersion",
        subjectId: version.id,
        actor,
        details: { version: versionNumber },
      }));
      return mapVersion(version);
    });
  }

  async updateDraftVersion(
    versionId: string,
    definition: unknown,
    audit: AuditEventInput,
  ): Promise<StoredRulesetVersion | null> {
    return this.database.transaction(async (tx) => {
      const [version] = await tx.update(rulesetVersions)
        .set({ definition })
        .where(and(eq(rulesetVersions.id, versionId), eq(rulesetVersions.status, "draft")))
        .returning();
      if (version === undefined) return null;
      await tx.insert(auditEvents).values(auditValues(audit));
      return mapVersion(version);
    });
  }

  async publishVersion(versionId: string, audit: AuditEventInput): Promise<StoredRulesetVersion> {
    return this.database.transaction(async (tx) => {
      const [version] = await tx.update(rulesetVersions)
        .set({ status: "published", publishedAt: new Date() })
        .where(eq(rulesetVersions.id, versionId))
        .returning();
      await tx.insert(auditEvents).values(auditValues(audit));
      return mapVersion(version);
    });
  }

  async activateVersion(versionId: string, audit: AuditEventInput): Promise<StoredRulesetVersion> {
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
      await tx.insert(auditEvents).values(auditValues(audit));
      return mapVersion(active);
    });
  }

  async recordAuditEvent(input: AuditEventInput): Promise<void> {
    await this.database.insert(auditEvents).values(auditValues(input));
  }

  async createEvaluation(input: {
    id: string;
    rulesetVersionId: string;
    strategy: "reference";
    inputSnapshot: unknown;
    actor?: AuditActor;
  }): Promise<StoredEvaluation> {
    const [evaluation] = await this.database.insert(evaluations).values({
      id: input.id,
      rulesetVersionId: input.rulesetVersionId,
      strategy: input.strategy,
      inputSnapshot: input.inputSnapshot,
      actorIssuer: input.actor?.issuer,
      actorSubject: input.actor?.subject,
      actorDisplayName: input.actor?.displayName,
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
