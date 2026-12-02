import { assertValidRuleDefinition, RuleValidationError, validateRuleDefinition, toExecutableRuleSet, type RuleSet } from "../core/index.js";
import { ApplicationError } from "./errors.js";
import { decodeCursor, encodeCursor, normalizePageSize } from "./pagination.js";
import type { AuditActor, DraftRulesetInput, RulesetStore, StoredRulesetVersion } from "./ports.js";

const MAX_RULESET_SEARCH_LENGTH = 128;

export class RulesetService {
  constructor(private readonly store: RulesetStore) {}

  validate(definition: unknown) {
    return validateRuleDefinition(definition);
  }

  async createDraft(tenantId: string, input: DraftRulesetInput, actor?: AuditActor): Promise<StoredRulesetVersion> {
    return this.store.createDraft(tenantId, input, actor);
  }

  async findRuleset(tenantId: string, rulesetId: string) {
    return this.store.findRuleset(tenantId, rulesetId);
  }

  async renameRuleset(tenantId: string, rulesetId: string, name: string, actor?: AuditActor): Promise<void> {
    const normalizedName = name.trim();
    if (!normalizedName || normalizedName.length > 160) {
      throw new ApplicationError("INVALID_RULESET_NAME", "Enter a display name from 1 to 160 characters.");
    }
    const result = await this.store.renameRuleset(tenantId, rulesetId, normalizedName, actor);
    if (result === "notFound") throw new ApplicationError("RULESET_NOT_FOUND", `Ruleset '${rulesetId}' was not found`);
    if (result === "nameConflict") {
      throw new ApplicationError("RULESET_NAME_CONFLICT", `Another ruleset in this tenant is already named '${normalizedName}'.`);
    }
  }

  async deleteRuleset(tenantId: string, rulesetId: string, actor?: AuditActor): Promise<void> {
    const result = await this.store.deleteRuleset(tenantId, rulesetId, actor);
    if (result === "notFound") throw new ApplicationError("RULESET_NOT_FOUND", `Ruleset '${rulesetId}' was not found`);
    if (result === "hasEvaluations") {
      throw new ApplicationError(
        "RULESET_HAS_EVALUATIONS",
        "This ruleset has evaluation history and cannot be deleted. Keep it for its history or remove the linked evaluations first.",
      );
    }
  }

  async listRulesets(tenantId: string, input: { first?: number | null; after?: string | null; search?: string | null } = {}) {
    if (input.search !== null && input.search !== undefined && input.search.length > MAX_RULESET_SEARCH_LENGTH) {
      throw new ApplicationError("INVALID_SEARCH", `Search text must be at most ${MAX_RULESET_SEARCH_LENGTH} characters.`);
    }
    const page = await this.store.listRulesets(tenantId, {
      first: normalizePageSize(input.first),
      after: decodeCursor(input.after),
      search: input.search ?? undefined,
    });
    return {
      nodes: page.nodes,
      pageInfo: {
        hasNextPage: page.hasNextPage,
        endCursor: page.endCursor === null ? null : encodeCursor(page.endCursor),
      },
    };
  }

  async findVersion(tenantId: string, versionId: string) {
    return this.store.findVersion(tenantId, versionId);
  }

  async findLatestVersion(tenantId: string, rulesetId: string) {
    return this.store.findLatestVersion(tenantId, rulesetId);
  }

  async createDraftVersion(tenantId: string, rulesetId: string, definition: unknown, actor?: AuditActor): Promise<StoredRulesetVersion> {
    const ruleset = await this.store.findRuleset(tenantId, rulesetId);
    if (ruleset === null) {
      throw new ApplicationError("RULESET_NOT_FOUND", `Ruleset '${rulesetId}' was not found`);
    }

    const latest = await this.store.findLatestVersion(tenantId, rulesetId);
    const nextVersion = (latest?.version ?? 0) + 1;
    const nextDefinition = typeof definition === "object" && definition !== null && !Array.isArray(definition)
      ? { ...definition, version: nextVersion }
      : definition;
    const issues = this.validate(nextDefinition);
    if (issues.length > 0) {
      throw new RuleValidationError(issues);
    }

    return this.store.createDraftVersion(tenantId, rulesetId, nextDefinition, actor);
  }

  async updateDraftVersion(tenantId: string, versionId: string, definition: unknown, actor?: AuditActor): Promise<StoredRulesetVersion> {
    const version = await this.requireVersion(tenantId, versionId);
    if (version.status !== "draft") {
      throw new ApplicationError(
        "RULESET_VERSION_NOT_EDITABLE",
        `Ruleset version '${versionId}' can only be changed while it is a draft`,
      );
    }

    const issues = this.validate(definition);
    if (issues.length > 0) {
      throw new RuleValidationError(issues);
    }

    const updated = await this.store.updateDraftVersion(tenantId, versionId, definition, {
      tenantId,
      rulesetId: version.rulesetId,
      eventType: "rulesetDraftUpdated",
      subjectType: "rulesetVersion",
      subjectId: versionId,
      actor,
      details: { version: version.version },
    });
    if (updated === null) {
      throw new ApplicationError(
        "RULESET_VERSION_NOT_EDITABLE",
        `Ruleset version '${versionId}' is no longer a draft`,
      );
    }
    return updated;
  }

  async publishVersion(tenantId: string, versionId: string, actor?: AuditActor): Promise<StoredRulesetVersion> {
    const version = await this.requireVersion(tenantId, versionId);
    assertValidRuleDefinition(version.definition);

    if (version.status !== "draft") {
      throw new ApplicationError(
        "RULESET_VERSION_NOT_PUBLISHABLE",
        `Ruleset version '${versionId}' is already ${version.status}`,
      );
    }

    return this.store.publishVersion(tenantId, versionId, {
      tenantId,
      rulesetId: version.rulesetId,
      eventType: "rulesetVersionPublished",
      subjectType: "rulesetVersion",
      subjectId: versionId,
      actor,
      details: { version: version.version },
    });
  }

  async activateVersion(tenantId: string, versionId: string, actor?: AuditActor): Promise<StoredRulesetVersion> {
    const version = await this.requireVersion(tenantId, versionId);
    if (version.status !== "published" && version.status !== "retired" && version.status !== "active") {
      throw new ApplicationError(
        "RULESET_VERSION_NOT_ACTIVATABLE",
        `Ruleset version '${versionId}' cannot be activated from ${version.status}`,
      );
    }

    return this.store.activateVersion(tenantId, versionId, {
      tenantId,
      rulesetId: version.rulesetId,
      eventType: "rulesetVersionActivated",
      subjectType: "rulesetVersion",
      subjectId: versionId,
      actor,
      details: { version: version.version },
    });
  }

  private async requireVersion(tenantId: string, versionId: string): Promise<StoredRulesetVersion> {
    const version = await this.store.findVersion(tenantId, versionId);
    if (version === null) {
      throw new ApplicationError("RULESET_VERSION_NOT_FOUND", `Ruleset version '${versionId}' was not found`);
    }
    return version;
  }
}

export function asRuleSet(version: StoredRulesetVersion): RuleSet {
  return toExecutableRuleSet(version.definition);
}
