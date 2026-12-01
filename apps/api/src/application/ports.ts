import { toExecutableRuleSet, type EvaluationResult, type JsonObject, type JsonValue, type RuleSet } from "../core/index.js";

export type RulesetVersionStatus = "draft" | "published" | "active" | "retired";
export type EvaluationStatus = "running" | "completed" | "failed" | "limited";

export interface StoredRuleset {
  id: string;
  tenantId: string;
  key: string;
  name: string;
  description: string | null;
  activeVersionId: string | null;
  createdAt: Date;
}

export interface StoredRulesetVersion {
  id: string;
  tenantId: string;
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

export interface AuditActor {
  issuer: string;
  subject: string;
  displayName?: string;
}

export interface AuditEventInput {
  tenantId: string;
  rulesetId: string;
  eventType: string;
  subjectType: string;
  subjectId: string;
  actor?: AuditActor;
  details?: JsonObject;
}

export interface RulesetCursor {
  createdAt: Date;
  id: string;
}

export interface StoredRulesetPage {
  nodes: StoredRuleset[];
  hasNextPage: boolean;
  endCursor: RulesetCursor | null;
}

export interface RulesetStore {
  createDraft(tenantId: string, input: DraftRulesetInput, actor?: AuditActor): Promise<StoredRulesetVersion>;
  findRuleset(tenantId: string, rulesetId: string): Promise<StoredRuleset | null>;
  renameRuleset(tenantId: string, rulesetId: string, name: string, actor?: AuditActor): Promise<"renamed" | "notFound" | "nameConflict">;
  deleteRuleset(tenantId: string, rulesetId: string, actor?: AuditActor): Promise<"deleted" | "notFound" | "hasEvaluations">;
  findVersion(tenantId: string, versionId: string): Promise<StoredRulesetVersion | null>;
  findLatestVersion(tenantId: string, rulesetId: string): Promise<StoredRulesetVersion | null>;
  findActiveVersion(tenantId: string, rulesetId: string): Promise<StoredRulesetVersion | null>;
  listRulesets(tenantId: string, input: { first: number; after?: RulesetCursor; search?: string }): Promise<StoredRulesetPage>;
  createDraftVersion(tenantId: string, rulesetId: string, definition: unknown, actor?: AuditActor): Promise<StoredRulesetVersion>;
  updateDraftVersion(tenantId: string, versionId: string, definition: unknown, audit: AuditEventInput): Promise<StoredRulesetVersion | null>;
  publishVersion(tenantId: string, versionId: string, audit: AuditEventInput): Promise<StoredRulesetVersion>;
  activateVersion(tenantId: string, versionId: string, audit: AuditEventInput): Promise<StoredRulesetVersion>;
  recordAuditEvent(input: AuditEventInput): Promise<void>;
}

export interface StoredEvaluation {
  id: string;
  tenantId: string;
  rulesetVersionId: string;
  status: EvaluationStatus;
  result: EvaluationResult | null;
}

export interface EvaluationStore {
  createEvaluation(input: {
    id: string;
    tenantId: string;
    rulesetVersionId: string;
    strategy: "reference";
    inputSnapshot: JsonValue;
    actor?: AuditActor;
  }): Promise<StoredEvaluation>;
  completeEvaluation(tenantId: string, id: string, result: EvaluationResult): Promise<StoredEvaluation>;
  failEvaluation(tenantId: string, id: string, error: { code: string; message: string }): Promise<StoredEvaluation>;
  findEvaluation(tenantId: string, id: string): Promise<StoredEvaluation | null>;
}

export interface RulePersistence extends RulesetStore, EvaluationStore {}

export function toRuleSet(definition: unknown): RuleSet {
  return toExecutableRuleSet(definition);
}
