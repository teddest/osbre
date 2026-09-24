import { assertValidRuleSet, validateRuleSet, type RuleSet } from "../core/index.js";
import { ApplicationError } from "./errors.js";
import type { DraftRulesetInput, RulesetStore, StoredRulesetVersion } from "./ports.js";

export class RulesetService {
  constructor(private readonly store: RulesetStore) {}

  validate(definition: unknown) {
    return validateRuleSet(definition);
  }

  async createDraft(input: DraftRulesetInput): Promise<StoredRulesetVersion> {
    return this.store.createDraft(input);
  }

  async createDraftVersion(rulesetId: string, definition: unknown): Promise<StoredRulesetVersion> {
    const ruleset = await this.store.findRuleset(rulesetId);
    if (ruleset === null) {
      throw new ApplicationError("RULESET_NOT_FOUND", `Ruleset '${rulesetId}' was not found`);
    }

    return this.store.createDraftVersion(rulesetId, definition);
  }

  async publishVersion(versionId: string): Promise<StoredRulesetVersion> {
    const version = await this.requireVersion(versionId);
    assertValidRuleSet(version.definition);

    if (version.status !== "draft") {
      throw new ApplicationError(
        "RULESET_VERSION_NOT_PUBLISHABLE",
        `Ruleset version '${versionId}' is already ${version.status}`,
      );
    }

    const published = await this.store.publishVersion(versionId);
    await this.store.recordAuditEvent({
      rulesetId: version.rulesetId,
      eventType: "rulesetVersionPublished",
      subjectType: "rulesetVersion",
      subjectId: versionId,
      details: { version: version.version },
    });
    return published;
  }

  async activateVersion(versionId: string): Promise<StoredRulesetVersion> {
    const version = await this.requireVersion(versionId);
    if (version.status !== "published" && version.status !== "retired" && version.status !== "active") {
      throw new ApplicationError(
        "RULESET_VERSION_NOT_ACTIVATABLE",
        `Ruleset version '${versionId}' cannot be activated from ${version.status}`,
      );
    }

    const active = await this.store.activateVersion(versionId);
    await this.store.recordAuditEvent({
      rulesetId: version.rulesetId,
      eventType: "rulesetVersionActivated",
      subjectType: "rulesetVersion",
      subjectId: versionId,
      details: { version: version.version },
    });
    return active;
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
