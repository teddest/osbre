import { randomUUID } from "node:crypto";
import {
  evaluate as evaluateReference,
  RuleValidationError,
  type EvaluationLimits,
  type EvaluationResult,
  type Fact,
  type RuleSet,
  type JsonValue,
  type TraceMode,
} from "../core/index.js";
import { ApplicationError } from "./errors.js";
import type { EvaluationStore, RulesetStore, StoredRulesetVersion } from "./ports.js";

export interface EvaluateInput {
  evaluationId?: string;
  rulesetId: string;
  versionId?: string;
  facts: Fact[];
  traceMode?: TraceMode;
  limits?: Partial<EvaluationLimits>;
}

export class EvaluationService {
  constructor(
    private readonly rulesets: RulesetStore,
    private readonly evaluations: EvaluationStore,
  ) {}

  async evaluate(input: EvaluateInput): Promise<EvaluationResult> {
    const version = await this.selectVersion(input);
    const evaluationId = input.evaluationId ?? randomUUID();
    await this.evaluations.createEvaluation({
      id: evaluationId,
      rulesetVersionId: version.id,
      strategy: "reference",
      inputSnapshot: input.facts as unknown as JsonValue,
    });

    try {
      const result = evaluateReference({
        evaluationId,
        ruleset: version.definition as RuleSet,
        facts: input.facts,
        traceMode: input.traceMode,
        limits: input.limits,
      });
      await this.evaluations.completeEvaluation(evaluationId, result);
      return result;
    } catch (error) {
      const failure = error instanceof RuleValidationError
        ? { code: error.code, message: error.message }
        : error instanceof Error
          ? { code: "EVALUATION_FAILED", message: error.message }
          : { code: "EVALUATION_FAILED", message: "Evaluation failed" };
      await this.evaluations.failEvaluation(evaluationId, failure);
      throw error;
    }
  }

  preview(input: {
    definition: unknown;
    facts: Fact[];
    traceMode?: TraceMode;
    limits?: Partial<EvaluationLimits>;
  }): EvaluationResult {
    return evaluateReference({
      evaluationId: `preview-${randomUUID()}`,
      ruleset: input.definition as RuleSet,
      facts: input.facts,
      traceMode: input.traceMode,
      limits: input.limits,
    });
  }

  async findEvaluation(evaluationId: string) {
    const evaluation = await this.evaluations.findEvaluation(evaluationId);
    if (evaluation === null) {
      throw new ApplicationError("EVALUATION_NOT_FOUND", `Evaluation '${evaluationId}' was not found`);
    }
    return evaluation;
  }

  private async selectVersion(input: EvaluateInput): Promise<StoredRulesetVersion> {
    const version = input.versionId === undefined
      ? await this.rulesets.findActiveVersion(input.rulesetId)
      : await this.rulesets.findVersion(input.versionId);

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
