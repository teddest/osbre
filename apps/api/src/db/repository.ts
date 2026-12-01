import { and, count, desc, eq, ilike, inArray, lt, ne, or, sql } from "drizzle-orm";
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
    tenantId: value.tenantId,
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
    tenantId: value.tenantId,
    rulesetId: value.rulesetId,
    version: value.version,
    status: value.status,
    definition: value.definition,
  };
}

function mapEvaluation(value: typeof evaluations.$inferSelect): StoredEvaluation {
  return {
    id: value.id,
    tenantId: value.tenantId,
    rulesetVersionId: value.rulesetVersionId,
    status: value.status,
    result: value.result as EvaluationResult | null,
  };
}

function auditValues(input: AuditEventInput) {
  return {
    tenantId: input.tenantId,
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

  async createDraft(tenantId: string, input: DraftRulesetInput, actor?: AuditActor): Promise<StoredRulesetVersion> {
    return this.database.transaction(async (tx) => {
      const [ruleset] = await tx.insert(rulesets).values({
        tenantId,
        key: input.key,
        name: input.name,
        description: input.description,
      }).returning();
      const [version] = await tx.insert(rulesetVersions).values({
        tenantId,
        rulesetId: ruleset.id,
        version: 1,
        definition: input.definition,
        status: "draft",
      }).returning();
      await tx.insert(auditEvents).values(auditValues({
        tenantId,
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

  async findRuleset(tenantId: string, rulesetId: string): Promise<StoredRuleset | null> {
    const [value] = await this.database.select().from(rulesets)
      .where(and(eq(rulesets.tenantId, tenantId), eq(rulesets.id, rulesetId))).limit(1);
    return value === undefined ? null : mapRuleset(value);
  }

  async renameRuleset(tenantId: string, rulesetId: string, name: string, actor?: AuditActor): Promise<"renamed" | "notFound" | "nameConflict"> {
    return this.database.transaction(async (tx) => {
      const [current] = await tx.select({ id: rulesets.id, name: rulesets.name })
        .from(rulesets)
        .where(and(eq(rulesets.tenantId, tenantId), eq(rulesets.id, rulesetId)))
        .limit(1);
      if (current === undefined) return "notFound";

      const [conflict] = await tx.select({ id: rulesets.id })
        .from(rulesets)
        .where(and(
          eq(rulesets.tenantId, tenantId),
          sql`lower(${rulesets.name}) = ${name.toLowerCase()}`,
          ne(rulesets.id, rulesetId),
        ))
        .limit(1);
      if (conflict !== undefined) return "nameConflict";

      const [updated] = await tx.update(rulesets)
        .set({ name, updatedAt: new Date() })
        .where(and(eq(rulesets.tenantId, tenantId), eq(rulesets.id, rulesetId)))
        .returning({ id: rulesets.id });
      if (updated === undefined) return "notFound";

      await tx.insert(auditEvents).values(auditValues({
        tenantId,
        rulesetId,
        eventType: "rulesetRenamed",
        subjectType: "ruleset",
        subjectId: rulesetId,
        actor,
        details: { oldName: current.name, newName: name },
      }));
      return "renamed";
    });
  }

  async deleteRuleset(tenantId: string, rulesetId: string, actor?: AuditActor): Promise<"deleted" | "notFound" | "hasEvaluations"> {
    return this.database.transaction(async (tx) => {
      const [ruleset] = await tx.select({ id: rulesets.id, key: rulesets.key, name: rulesets.name })
        .from(rulesets)
        .where(and(eq(rulesets.tenantId, tenantId), eq(rulesets.id, rulesetId)))
        .limit(1);
      if (ruleset === undefined) return "notFound";

      const versions = await tx.select({ id: rulesetVersions.id })
        .from(rulesetVersions)
        .where(and(eq(rulesetVersions.tenantId, tenantId), eq(rulesetVersions.rulesetId, rulesetId)));
      const versionIds = versions.map((version) => version.id);
      if (versionIds.length > 0) {
        const [evaluationCount] = await tx.select({ count: count() })
          .from(evaluations)
          .where(and(eq(evaluations.tenantId, tenantId), inArray(evaluations.rulesetVersionId, versionIds)));
        if ((evaluationCount?.count ?? 0) > 0) return "hasEvaluations";
      }

      const [deleted] = await tx.delete(rulesets)
        .where(and(eq(rulesets.tenantId, tenantId), eq(rulesets.id, rulesetId)))
        .returning({ id: rulesets.id });
      if (deleted === undefined) return "notFound";
      await tx.insert(auditEvents).values({
        tenantId,
        rulesetId: null,
        eventType: "rulesetDeleted",
        subjectType: "ruleset",
        subjectId: rulesetId,
        details: { key: ruleset.key, name: ruleset.name },
        actorIssuer: actor?.issuer,
        actorSubject: actor?.subject,
        actorDisplayName: actor?.displayName,
      });
      return "deleted";
    });
  }

  async findVersion(tenantId: string, versionId: string): Promise<StoredRulesetVersion | null> {
    const [value] = await this.database.select().from(rulesetVersions)
      .where(and(eq(rulesetVersions.tenantId, tenantId), eq(rulesetVersions.id, versionId))).limit(1);
    return value === undefined ? null : mapVersion(value);
  }

  async findLatestVersion(tenantId: string, rulesetId: string): Promise<StoredRulesetVersion | null> {
    const [value] = await this.database.select().from(rulesetVersions)
      .where(and(eq(rulesetVersions.tenantId, tenantId), eq(rulesetVersions.rulesetId, rulesetId)))
      .orderBy(desc(rulesetVersions.version))
      .limit(1);
    return value === undefined ? null : mapVersion(value);
  }

  async findActiveVersion(tenantId: string, rulesetId: string): Promise<StoredRulesetVersion | null> {
    const [value] = await this.database.select({ version: rulesetVersions }).from(rulesets)
      .innerJoin(rulesetVersions, and(
        eq(rulesetVersions.tenantId, tenantId),
        eq(rulesetVersions.id, rulesets.activeVersionId),
      ))
      .where(and(eq(rulesets.tenantId, tenantId), eq(rulesets.id, rulesetId)))
      .limit(1);
    return value === undefined ? null : mapVersion(value.version);
  }

  async listRulesets(tenantId: string, input: { first: number; after?: { createdAt: Date; id: string }; search?: string }): Promise<{
    nodes: StoredRuleset[];
    hasNextPage: boolean;
    endCursor: { createdAt: Date; id: string } | null;
  }> {
    const filters = [eq(rulesets.tenantId, tenantId)];
    if (input.search !== undefined && input.search.length > 0) {
      const pattern = `%${input.search}%`;
      filters.push(or(ilike(rulesets.key, pattern), ilike(rulesets.name, pattern))!);
    }
    if (input.after !== undefined) {
      filters.push(or(
        lt(rulesets.createdAt, input.after.createdAt),
        and(eq(rulesets.createdAt, input.after.createdAt), lt(rulesets.id, input.after.id)),
      )!);
    }

    const rows = await this.database.select().from(rulesets)
      .where(and(...filters))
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

  async createDraftVersion(tenantId: string, rulesetId: string, definition: unknown, actor?: AuditActor): Promise<StoredRulesetVersion> {
    return this.database.transaction(async (tx) => {
      const [latest] = await tx.select({ version: rulesetVersions.version })
        .from(rulesetVersions)
        .where(and(eq(rulesetVersions.tenantId, tenantId), eq(rulesetVersions.rulesetId, rulesetId)))
        .orderBy(desc(rulesetVersions.version))
        .limit(1);
      const versionNumber = (latest?.version ?? 0) + 1;
      const [version] = await tx.insert(rulesetVersions).values({
        tenantId,
        rulesetId,
        version: versionNumber,
        definition,
        status: "draft",
      }).returning();
      await tx.insert(auditEvents).values(auditValues({
        tenantId,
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
    tenantId: string,
    versionId: string,
    definition: unknown,
    audit: AuditEventInput,
  ): Promise<StoredRulesetVersion | null> {
    return this.database.transaction(async (tx) => {
      const [version] = await tx.update(rulesetVersions)
        .set({ definition })
        .where(and(eq(rulesetVersions.tenantId, tenantId), eq(rulesetVersions.id, versionId), eq(rulesetVersions.status, "draft")))
        .returning();
      if (version === undefined) return null;
      await tx.insert(auditEvents).values(auditValues(audit));
      return mapVersion(version);
    });
  }

  async publishVersion(tenantId: string, versionId: string, audit: AuditEventInput): Promise<StoredRulesetVersion> {
    return this.database.transaction(async (tx) => {
      const [version] = await tx.update(rulesetVersions)
        .set({ status: "published", publishedAt: new Date() })
        .where(and(eq(rulesetVersions.tenantId, tenantId), eq(rulesetVersions.id, versionId)))
        .returning();
      if (version === undefined) throw new Error("Ruleset version not found");
      await tx.insert(auditEvents).values(auditValues(audit));
      return mapVersion(version);
    });
  }

  async activateVersion(tenantId: string, versionId: string, audit: AuditEventInput): Promise<StoredRulesetVersion> {
    return this.database.transaction(async (tx) => {
      const [selected] = await tx.select().from(rulesetVersions)
        .where(and(eq(rulesetVersions.tenantId, tenantId), eq(rulesetVersions.id, versionId))).limit(1);
      if (selected === undefined) {
        throw new Error(`Ruleset version '${versionId}' was not found`);
      }
      await tx.update(rulesetVersions)
        .set({ status: "retired" })
        .where(and(
          eq(rulesetVersions.tenantId, tenantId),
          eq(rulesetVersions.rulesetId, selected.rulesetId),
          eq(rulesetVersions.status, "active"),
        ));
      const [active] = await tx.update(rulesetVersions)
        .set({ status: "active", activatedAt: new Date() })
        .where(and(eq(rulesetVersions.tenantId, tenantId), eq(rulesetVersions.id, versionId)))
        .returning();
      await tx.update(rulesets)
        .set({ activeVersionId: versionId, updatedAt: new Date() })
        .where(and(eq(rulesets.tenantId, tenantId), eq(rulesets.id, selected.rulesetId)));
      await tx.insert(auditEvents).values(auditValues(audit));
      return mapVersion(active);
    });
  }

  async recordAuditEvent(input: AuditEventInput): Promise<void> {
    await this.database.insert(auditEvents).values(auditValues(input));
  }

  async createEvaluation(input: {
    id: string;
    tenantId: string;
    rulesetVersionId: string;
    strategy: "reference";
    inputSnapshot: unknown;
    actor?: AuditActor;
  }): Promise<StoredEvaluation> {
    const [evaluation] = await this.database.insert(evaluations).values({
      id: input.id,
      tenantId: input.tenantId,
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

  async completeEvaluation(tenantId: string, id: string, result: EvaluationResult): Promise<StoredEvaluation> {
    const [evaluation] = await this.database.update(evaluations)
      .set({ status: result.status, result, completedAt: new Date() })
      .where(and(eq(evaluations.tenantId, tenantId), eq(evaluations.id, id)))
      .returning();
    if (evaluation === undefined) throw new Error("Evaluation not found");
    return mapEvaluation(evaluation);
  }

  async failEvaluation(tenantId: string, id: string, error: { code: string; message: string }): Promise<StoredEvaluation> {
    const [evaluation] = await this.database.update(evaluations)
      .set({ status: "failed", errorCode: error.code, errorMessage: error.message, completedAt: new Date() })
      .where(and(eq(evaluations.tenantId, tenantId), eq(evaluations.id, id)))
      .returning();
    if (evaluation === undefined) throw new Error("Evaluation not found");
    return mapEvaluation(evaluation);
  }

  async findEvaluation(tenantId: string, id: string): Promise<StoredEvaluation | null> {
    const [evaluation] = await this.database.select().from(evaluations)
      .where(and(eq(evaluations.tenantId, tenantId), eq(evaluations.id, id))).limit(1);
    return evaluation === undefined ? null : mapEvaluation(evaluation);
  }
}
