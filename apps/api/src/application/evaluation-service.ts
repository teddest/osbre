import { randomUUID } from "node:crypto";
import {
  evaluate as evaluateReference,
  EvaluationInputLimitError,
  MAX_INPUT_FACTS,
  RuleValidationError,
  DecisionTableValidationError,
  EvaluationRuntimeError,
  QueryValidationError,
  toExecutableRuleSet,
  type EvaluationLimits,
  type EvaluationResult,
  type Fact,
  type JsonValue,
  type QueryRequest,
  type TraceMode,
} from "../core/index.js";
import { ApplicationError } from "./errors.js";
import type { AuditActor, EvaluationStore, RulesetStore, StoredRulesetVersion } from "./ports.js";
import { parseEvaluationRedactedKeys, redactEvaluationData } from "./evaluation-privacy.js";

export interface EvaluateInput {
  tenantId: string;
  evaluationId?: string;
  rulesetId: string;
  versionId?: string;
  facts: Fact[];
  traceMode?: TraceMode;
  limits?: Partial<EvaluationLimits>;
  queries?: QueryRequest[];
  actor?: AuditActor;
}

export class EvaluationService {
  constructor(
    private readonly rulesets: RulesetStore,
    private readonly evaluations: EvaluationStore,
    private readonly redactedKeys: ReadonlySet<string> = parseEvaluationRedactedKeys(undefined),
  ) {}

  async evaluate(input: EvaluateInput): Promise<EvaluationResult> {
    if (input.facts.length > MAX_INPUT_FACTS) throw new EvaluationInputLimitError();
    const version = await this.selectVersion(input);
    const evaluationId = input.evaluationId ?? randomUUID();
    await this.evaluations.createEvaluation({
      id: evaluationId,
      tenantId: input.tenantId,
      rulesetVersionId: version.id,
      strategy: "reference",
      inputSnapshot: redactEvaluationData(input.facts as unknown as JsonValue, this.redactedKeys),
      actor: input.actor,
    });

    try {
      const result = evaluateReference({
        evaluationId,
        ruleset: toExecutableRuleSet(version.definition),
        facts: input.facts,
        traceMode: input.traceMode,
        limits: input.limits,
        queries: input.queries,
      });
      const safeResult = redactEvaluationData(result as unknown as JsonValue, this.redactedKeys) as unknown as EvaluationResult;
      await this.evaluations.completeEvaluation(input.tenantId, evaluationId, safeResult);
      return safeResult;
    } catch (error) {
      await this.evaluations.failEvaluation(input.tenantId, evaluationId, {
        code: error instanceof RuleValidationError || error instanceof DecisionTableValidationError || error instanceof EvaluationRuntimeError || error instanceof QueryValidationError ? error.code : "EVALUATION_FAILED",
        message: "Evaluation failed; details are omitted to protect input data.",
      });
      throw error;
    }
  }

  preview(input: {
    definition: unknown;
    facts: Fact[];
    traceMode?: TraceMode;
    limits?: Partial<EvaluationLimits>;
    queries?: QueryRequest[];
  }): EvaluationResult {
    if (input.facts.length > MAX_INPUT_FACTS) throw new EvaluationInputLimitError();
    const result = evaluateReference({
      evaluationId: `preview-${randomUUID()}`,
      ruleset: toExecutableRuleSet(input.definition),
      facts: input.facts,
      traceMode: input.traceMode,
      limits: input.limits,
      queries: input.queries,
    });
    return redactEvaluationData(result as unknown as JsonValue, this.redactedKeys) as unknown as EvaluationResult;
  }

  async findEvaluation(tenantId: string, evaluationId: string) {
    const evaluation = await this.evaluations.findEvaluation(tenantId, evaluationId);
    if (evaluation === null) {
      throw new ApplicationError("EVALUATION_NOT_FOUND", `Evaluation '${evaluationId}' was not found`);
    }
    if (evaluation.result === null) return evaluation;
    return {
      ...evaluation,
      result: redactEvaluationData(evaluation.result as unknown as JsonValue, this.redactedKeys) as unknown as EvaluationResult,
    };
  }

  private async selectVersion(input: EvaluateInput): Promise<StoredRulesetVersion> {
    const version = input.versionId === undefined
      ? await this.rulesets.findActiveVersion(input.tenantId, input.rulesetId)
      : await this.rulesets.findVersion(input.tenantId, input.versionId);

    if (version === null) {
      throw new ApplicationError(
        input.versionId === undefined ? "NO_ACTIVE_RULESET_VERSION" : "RULESET_VERSION_NOT_FOUND",
        input.versionId === undefined
          ? `Ruleset '${input.rulesetId}' has no active version`
          : `Ruleset version '${input.versionId}' was not found`,
      );
    }
    if (version.rulesetId !== input.rulesetId) {
      throw new ApplicationError("RULESET_VERSION_NOT_EVALUATABLE", "Ruleset version does not belong to the requested ruleset");
    }
    if (version.status === "draft") {
      throw new ApplicationError("RULESET_VERSION_NOT_EVALUATABLE", "Draft ruleset versions cannot be evaluated");
    }
    return version;
  }
}
