"use server";

import { requireWebSession } from "@/lib/auth/dal";
import { GraphQLRequestError, requestGraphQL } from "@/lib/api/graphql";

export interface EvaluationResult {
  evaluationId: string;
  rulesetId: string;
  rulesetVersion: number;
  strategy: string;
  status: string;
  terminationReason: string;
  facts: unknown;
  commands: unknown;
  metrics: {
    activationCount: number;
    firedRuleCount: number;
    actionCount: number;
    inputFactCount: number;
    derivedFactCount: number;
    retractedFactCount: number;
    inferredFactCount: number;
  };
  trace: unknown[];
  error: unknown;
  queryResults: unknown[];
}

export interface EvaluationState {
  status: "idle" | "complete" | "error";
  message?: string;
  result?: EvaluationResult;
}

const rulesetQuery = `
  query GetEvaluationTarget($id: ID!) {
    ruleset(id: $id) { id activeVersion { id version status } }
  }
`;

const evaluateMutation = `
  mutation EvaluateRuleset($input: EvaluateInput!) {
    evaluate(input: $input) {
      evaluationId rulesetId rulesetVersion strategy status terminationReason
      facts commands metrics trace error queryResults
    }
  }
`;

function errorMessage(error: unknown): string {
  if (!(error instanceof GraphQLRequestError)) {
    return "Could not run this evaluation. Check your connection and try again.";
  }

  switch (error.code) {
    case "FORBIDDEN":
      return "You do not have permission to run evaluations.";
    case "NO_ACTIVE_RULESET_VERSION":
      return "This ruleset no longer has an active version. Choose another ruleset.";
    case "RULESET_VERSION_NOT_FOUND":
    case "RULESET_VERSION_NOT_EVALUATABLE":
      return "This version is no longer available for evaluation. Refresh and try again.";
    case "BAD_USER_INPUT":
      return "The facts must be a JSON array of fact objects.";
    default:
      return "The evaluation could not be completed. Check the ruleset and facts, then try again.";
  }
}

export async function runEvaluation(
  _previousState: EvaluationState,
  formData: FormData,
): Promise<EvaluationState> {
  const target = String(formData.get("target") ?? "");
  const factsText = String(formData.get("facts") ?? "");
  const queriesText = String(formData.get("queries") ?? "[]");

  if (factsText.length > 100_000 || queriesText.length > 50_000) {
    return { status: "error", message: "Facts must be smaller than 100 KB and query requests smaller than 50 KB." };
  }

  let rulesetId: string;
  let versionId: string;
  let facts: unknown;
  let queries: unknown;
  try {
    const parsedTarget = JSON.parse(target) as { rulesetId?: unknown; versionId?: unknown };
    if (
      typeof parsedTarget.rulesetId !== "string" || parsedTarget.rulesetId.length === 0 ||
      typeof parsedTarget.versionId !== "string" || parsedTarget.versionId.length === 0
    ) throw new Error("Invalid target");
    rulesetId = parsedTarget.rulesetId;
    versionId = parsedTarget.versionId;
    facts = JSON.parse(factsText);
    queries = JSON.parse(queriesText);
    if (!Array.isArray(facts) || !Array.isArray(queries)) throw new Error("Facts and queries must be arrays");
  } catch {
    return { status: "error", message: "Choose a ruleset version and enter facts and query requests as valid JSON arrays." };
  }

  const { session } = await requireWebSession();
  try {
    const targetResponse = await requestGraphQL<{
      ruleset: { id: string; activeVersion: { id: string; version: number; status: string } | null } | null;
    }>(session, rulesetQuery, { id: rulesetId });
    const activeVersion = targetResponse.ruleset?.activeVersion;
    if (!activeVersion || activeVersion.id !== versionId) {
      return { status: "error", message: "The active version changed. Refresh this page and choose the current version." };
    }

    const response = await requestGraphQL<{ evaluate: EvaluationResult }>(session, evaluateMutation, {
      input: { rulesetId, versionId, facts, queries, traceMode: "full" },
    });
    return {
      status: "complete",
      message: response.evaluate.status === "limited"
        ? "Evaluation reached a safety limit. Review the trace and rule behavior."
        : "Evaluation completed against the selected immutable version.",
      result: response.evaluate,
    };
  } catch (error) {
    return { status: "error", message: errorMessage(error) };
  }
}
