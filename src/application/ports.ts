import type { EvaluationResult, JsonObject, JsonValue, RuleSet } from "../core/index.js";

export type RulesetVersionStatus = "draft" | "published" | "active" | "retired";
export type EvaluationStatus = "running" | "completed" | "failed" | "limited";

export interface StoredRuleset {
  id: string;
  key: string;
  name: string;
  description: string | null;
  activeVersionId: string | null;
}

export interface StoredRulesetVersion {
  id: string;
  rulesetId: string;
  version: number;
  status: RulesetVersionStatus;
  definition: unknown;
}

export interface DraftRulesetInput {
  key: string;
  name: string;
  description?: string;
  definition: unknown;
}

export interface RulesetStore {
  createDraft(input: DraftRulesetInput): Promise<StoredRulesetVersion>;
  findRuleset(rulesetId: string): Promise<StoredRuleset | null>;
  findVersion(versionId: string): Promise<StoredRulesetVersion | null>;
  findActiveVersion(rulesetId: string): Promise<StoredRulesetVersion | null>;
  createDraftVersion(rulesetId: string, definition: unknown): Promise<StoredRulesetVersion>;
  publishVersion(versionId: string): Promise<StoredRulesetVersion>;
  activateVersion(versionId: string): Promise<StoredRulesetVersion>;
  recordAuditEvent(input: {
    rulesetId: string;
    eventType: string;
    subjectType: string;
    subjectId: string;
    details?: JsonObject;
  }): Promise<void>;
}

export interface StoredEvaluation {
  id: string;
  rulesetVersionId: string;
  status: EvaluationStatus;
  result: EvaluationResult | null;
}

export interface EvaluationStore {
  createEvaluation(input: {
    id: string;
    rulesetVersionId: string;
    strategy: "reference";
    inputSnapshot: JsonValue;
  }): Promise<StoredEvaluation>;
  completeEvaluation(id: string, result: EvaluationResult): Promise<StoredEvaluation>;
  failEvaluation(id: string, error: { code: string; message: string }): Promise<StoredEvaluation>;
  findEvaluation(id: string): Promise<StoredEvaluation | null>;
}

export interface RulePersistence extends RulesetStore, EvaluationStore {}

export function toRuleSet(definition: unknown): RuleSet {
  return definition as RuleSet;
}
