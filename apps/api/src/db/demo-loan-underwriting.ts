import type {
  ComparisonOperator,
  Condition,
  JsonValue,
  RuleSet,
  ValueExpression,
} from "../core/index.js";

const path = (binding: string, field: string): ValueExpression => ({ kind: "path", binding, path: field });
const literal = (value: JsonValue): ValueExpression => ({ kind: "literal", value });
const compare = (operator: ComparisonOperator, left: ValueExpression, right: ValueExpression): Condition => ({
  kind: "compare",
  operator,
  left,
  right,
});
const all = (...conditions: Condition[]): Condition => ({ kind: "all", conditions });
const any = (...conditions: Condition[]): Condition => ({ kind: "any", conditions });

function noExistingDecision(): Condition {
  return {
    kind: "notExists",
    pattern: {
      type: "underwriting-decision",
      binding: "priorDecision",
      where: compare("equals", path("priorDecision", "applicationId"), path("application", "id")),
    },
  };
}

function applicantFactMissing(type: string, binding: string): Condition {
  return {
    kind: "notExists",
    pattern: {
      type,
      binding,
      where: compare("equals", path(binding, "applicantId"), path("applicant", "id")),
    },
  };
}

function fraudAlertExists(): Condition {
  return {
    kind: "exists",
    pattern: {
      type: "fraud-alert",
      binding: "fraudAlert",
      where: compare("equals", path("fraudAlert", "applicantId"), path("applicant", "id")),
    },
  };
}

function linkedApplicationConditions(includeCredit: boolean, includeIdentity: boolean): Condition[] {
  return [
    compare("equals", path("application", "applicantId"), path("applicant", "id")),
    compare("equals", path("application", "productId"), path("product", "id")),
    ...(includeCredit ? [compare("equals", path("credit", "applicantId"), path("applicant", "id"))] : []),
    ...(includeIdentity ? [compare("equals", path("identity", "applicantId"), path("applicant", "id"))] : []),
  ];
}

function decisionAction(outcome: string, reason: string) {
  return {
    kind: "assertFact" as const,
    type: "underwriting-decision",
    data: {
      applicationId: { $path: "application.id" },
      applicantId: { $path: "applicant.id" },
      outcome,
      reason,
      requestedAmount: { $path: "application.requestedAmount" },
    },
  };
}

export const loanUnderwritingDefinition: RuleSet = {
  id: "loan-underwriting",
  version: 1,
  operatorVersion: "v1",
  rules: [
    {
      id: "route-fraud-alert",
      priority: 120,
      when: [
        { type: "loan-application", binding: "application" },
        { type: "applicant", binding: "applicant" },
      ],
      condition: all(
        compare("equals", path("application", "applicantId"), path("applicant", "id")),
        fraudAlertExists(),
        noExistingDecision(),
      ),
      actions: [decisionAction("manual_review", "fraud_alert")],
    },
    {
      id: "route-incomplete-application",
      priority: 110,
      when: [
        { type: "loan-application", binding: "application" },
        { type: "applicant", binding: "applicant" },
        { type: "loan-product", binding: "product" },
      ],
      condition: all(
        compare("equals", path("application", "applicantId"), path("applicant", "id")),
        compare("equals", path("application", "productId"), path("product", "id")),
        any(
          applicantFactMissing("credit-report", "missingCredit"),
          applicantFactMissing("identity-check", "missingIdentity"),
        ),
        noExistingDecision(),
      ),
      actions: [decisionAction("manual_review", "missing_eligibility_data")],
    },
    {
      id: "decline-policy-failure",
      priority: 100,
      when: [
        { type: "loan-application", binding: "application" },
        { type: "applicant", binding: "applicant" },
        { type: "credit-report", binding: "credit" },
        { type: "loan-product", binding: "product" },
      ],
      condition: all(
        ...linkedApplicationConditions(true, false),
        any(
          compare("lessThan", path("credit", "score"), path("product", "minimumCreditScore")),
          compare("greaterThan", path("application", "requestedAmount"), path("product", "maxAmount")),
          compare("greaterThanOrEqual", path("credit", "delinquencyCount"), literal(3)),
          compare("greaterThan", path("applicant", "debtToIncome"), path("product", "maxDebtToIncome")),
        ),
        noExistingDecision(),
      ),
      actions: [decisionAction("declined", "policy_threshold_not_met")],
    },
    {
      id: "review-borderline-application",
      priority: 90,
      when: [
        { type: "loan-application", binding: "application" },
        { type: "applicant", binding: "applicant" },
        { type: "credit-report", binding: "credit" },
        { type: "identity-check", binding: "identity" },
        { type: "loan-product", binding: "product" },
      ],
      condition: all(
        ...linkedApplicationConditions(true, true),
        any(
          compare("lessThan", path("credit", "score"), path("product", "preferredCreditScore")),
          compare("greaterThan", path("applicant", "debtToIncome"), path("product", "preferredDebtToIncome")),
          compare("notEquals", path("identity", "status"), literal("verified")),
          all(
            compare("notEquals", path("applicant", "employmentStatus"), literal("full_time")),
            compare("notEquals", path("applicant", "employmentStatus"), literal("contract")),
          ),
        ),
        noExistingDecision(),
      ),
      actions: [decisionAction("manual_review", "borderline_policy_profile")],
    },
    {
      id: "approve-low-risk-application",
      priority: 80,
      when: [
        { type: "loan-application", binding: "application" },
        { type: "applicant", binding: "applicant" },
        { type: "credit-report", binding: "credit" },
        { type: "identity-check", binding: "identity" },
        { type: "loan-product", binding: "product" },
      ],
      condition: all(
        ...linkedApplicationConditions(true, true),
        compare("greaterThanOrEqual", path("credit", "score"), path("product", "preferredCreditScore")),
        compare("lessThanOrEqual", path("applicant", "debtToIncome"), path("product", "preferredDebtToIncome")),
        compare("lessThanOrEqual", path("application", "requestedAmount"), path("product", "maxAmount")),
        compare("lessThan", path("credit", "delinquencyCount"), literal(3)),
        compare("equals", path("identity", "status"), literal("verified")),
        compare("in", path("applicant", "employmentStatus"), literal(["full_time", "contract"])),
        {
          kind: "notExists",
          pattern: {
            type: "fraud-alert",
            binding: "fraudAlert",
            where: compare("equals", path("fraudAlert", "applicantId"), path("applicant", "id")),
          },
        },
        noExistingDecision(),
      ),
      actions: [decisionAction("approved", "low_risk_profile")],
    },
    {
      id: "issue-approved-loan-offer",
      priority: 60,
      when: [{ type: "underwriting-decision", binding: "decision" }],
      condition: compare("equals", path("decision", "outcome"), literal("approved")),
      actions: [{
        kind: "emitCommand",
        type: "issueLoanOffer",
        payload: {
          applicationId: { $path: "decision.applicationId" },
          applicantId: { $path: "decision.applicantId" },
          amount: { $path: "decision.requestedAmount" },
          reason: { $path: "decision.reason" },
        },
      }],
    },
    {
      id: "route-manual-underwriting-review",
      priority: 50,
      when: [{ type: "underwriting-decision", binding: "decision" }],
      condition: compare("equals", path("decision", "outcome"), literal("manual_review")),
      actions: [{
        kind: "emitCommand",
        type: "requestManualReview",
        payload: {
          applicationId: { $path: "decision.applicationId" },
          applicantId: { $path: "decision.applicantId" },
          reason: { $path: "decision.reason" },
        },
      }],
    },
    {
      id: "notify-declined-application",
      priority: 40,
      when: [{ type: "underwriting-decision", binding: "decision" }],
      condition: compare("equals", path("decision", "outcome"), literal("declined")),
      actions: [{
        kind: "emitCommand",
        type: "declineLoanApplication",
        payload: {
          applicationId: { $path: "decision.applicationId" },
          applicantId: { $path: "decision.applicantId" },
          reason: { $path: "decision.reason" },
        },
      }],
    },
  ],
  queries: [{
    name: "underwritingDecisionByApplication",
    parameters: ["applicationId"],
    when: [{ type: "underwriting-decision", binding: "decision" }],
    condition: compare("equals", path("decision", "applicationId"), { kind: "parameter", name: "applicationId" }),
  }],
};
