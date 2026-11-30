import { assertValidRuleSet, RuleValidationError, validateRuleSet, type RuleSet } from "../core/index.js";
import { ApplicationError } from "./errors.js";
import { decodeCursor, encodeCursor, normalizePageSize } from "./pagination.js";
import type { AuditActor, DraftRulesetInput, RulesetStore, StoredRulesetVersion } from "./ports.js";

export class RulesetService {
  constructor(private readonly store: RulesetStore) {}

  validate(definition: unknown) {
    return validateRuleSet(definition);
  }

  async createDraft(input: DraftRulesetInput, actor?: AuditActor): Promise<StoredRulesetVersion> {
    return this.store.createDraft(input, actor);
  }

  async findRuleset(rulesetId: string) {
    return this.store.findRuleset(rulesetId);
  }

  async listRulesets(input: { first?: number | null; after?: string | null; search?: string | null } = {}) {
    const page = await this.store.listRulesets({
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

  async findVersion(versionId: string) {
    return this.store.findVersion(versionId);
  }

  async findLatestVersion(rulesetId: string) {
    return this.store.findLatestVersion(rulesetId);
  }

  async createDraftVersion(rulesetId: string, definition: unknown, actor?: AuditActor): Promise<StoredRulesetVersion> {
    const ruleset = await this.store.findRuleset(rulesetId);
    if (ruleset === null) {
      throw new ApplicationError("RULESET_NOT_FOUND", `Ruleset '${rulesetId}' was not found`);
    }

    const latest = await this.store.findLatestVersion(rulesetId);
    const nextVersion = (latest?.version ?? 0) + 1;
    const nextDefinition = typeof definition === "object" && definition !== null && !Array.isArray(definition)
      ? { ...definition, version: nextVersion }
      : definition;
    const issues = this.validate(nextDefinition);
    if (issues.length > 0) {
      throw new RuleValidationError(issues);
    }

    return this.store.createDraftVersion(rulesetId, nextDefinition, actor);
  }

  async updateDraftVersion(versionId: string, definition: unknown, actor?: AuditActor): Promise<StoredRulesetVersion> {
    const version = await this.requireVersion(versionId);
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

    const updated = await this.store.updateDraftVersion(versionId, definition, {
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

  async publishVersion(versionId: string, actor?: AuditActor): Promise<StoredRulesetVersion> {
    const version = await this.requireVersion(versionId);
    assertValidRuleSet(version.definition);

    if (version.status !== "draft") {
      throw new ApplicationError(
        "RULESET_VERSION_NOT_PUBLISHABLE",
        `Ruleset version '${versionId}' is already ${version.status}`,
      );
    }

    return this.store.publishVersion(versionId, {
      rulesetId: version.rulesetId,
      eventType: "rulesetVersionPublished",
      subjectType: "rulesetVersion",
      subjectId: versionId,
      actor,
      details: { version: version.version },
    });
  }

  async activateVersion(versionId: string, actor?: AuditActor): Promise<StoredRulesetVersion> {
    const version = await this.requireVersion(versionId);
    if (version.status !== "published" && version.status !== "retired" && version.status !== "active") {
      throw new ApplicationError(
        "RULESET_VERSION_NOT_ACTIVATABLE",
        `Ruleset version '${versionId}' cannot be activated from ${version.status}`,
      );
    }

    return this.store.activateVersion(versionId, {
      rulesetId: version.rulesetId,
      eventType: "rulesetVersionActivated",
      subjectType: "rulesetVersion",
      subjectId: versionId,
      actor,
      details: { version: version.version },
    });
  }

  private async requireVersion(versionId: string): Promise<StoredRulesetVersion> {
    const version = await this.store.findVersion(versionId);
    if (version === null) {
      throw new ApplicationError("RULESET_VERSION_NOT_FOUND", `Ruleset version '${versionId}' was not found`);
    }
    return version;
  }
}

export function asRuleSet(version: StoredRulesetVersion): RuleSet {
  return version.definition as RuleSet;
}
