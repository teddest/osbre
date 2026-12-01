import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { evaluate, validateRuleSet, type Fact, type QueryRequest } from "../src/core/index.js";
import { demoRulesets } from "../src/db/demo-rules.js";

const byKey = new Map(demoRulesets.map((ruleset) => [ruleset.key, ruleset]));

function evaluateDemo(key: string, facts: Fact | Fact[], queries: QueryRequest[] = []) {
  const ruleset = byKey.get(key);
  assert.ok(ruleset, `Expected demo ruleset '${key}'`);
  assert.deepEqual(validateRuleSet(ruleset.definition), [], `${key} should pass AST validation`);
  return evaluate({
    evaluationId: `test-${key}`,
    ruleset: ruleset.definition,
    facts: Array.isArray(facts) ? facts : [facts],
    queries,
  });
}

async function readExample(key: string, example: "valid" | "invalid"): Promise<Fact[]> {
  const url = new URL(`../../../examples/demo-rules/${key}/${example}-input.json`, import.meta.url);
  return JSON.parse(await readFile(url, "utf8")) as Fact[];
}

test("demo pricing rules return tier-specific discounts", () => {
  const result = evaluateDemo("customer-loyalty-pricing", {
    id: "customer-1",
    type: "customer",
    data: { id: "customer-1", tier: "gold" },
  }, [{ name: "discountEntitlementsByCustomer", parameters: { customerId: "customer-1" } }]);
  assert.equal(result.commands[0]?.type, "applyDiscount");
  assert.equal(result.commands[0]?.payload.percentage, 15);
  assert.equal(result.metrics.inferredFactCount, 1);
  assert.equal(result.queryResults[0]?.rows[0]?.bindings.discount?.data.percentage, 15);
});

test("demo shipping rules distinguish eligible and ineligible subtotals", () => {
  const freeShipping = evaluateDemo("order-shipping", {
    id: "order-free",
    type: "order",
    data: { id: "order-free", subtotal: 75 },
  }, [{ name: "shippingQuoteByOrder", parameters: { orderId: "order-free" } }]);
  const paidShipping = evaluateDemo("order-shipping", {
    id: "order-paid",
    type: "order",
    data: { id: "order-paid", subtotal: 50 },
  });
  assert.equal(freeShipping.commands[0]?.type, "setShippingRate");
  assert.equal(freeShipping.commands[0]?.payload.amount, 0);
  assert.equal(freeShipping.metrics.inferredFactCount, 1);
  assert.equal(freeShipping.queryResults[0]?.rows[0]?.bindings.quote?.data.amount, 0);
  assert.equal(paidShipping.commands[0]?.payload.amount, 7.95);
});

test("demo expense rules route each approval band correctly", () => {
  const small = evaluateDemo("expense-approval", {
    id: "expense-small",
    type: "expense",
    data: { id: "expense-small", amount: 999 },
  }, [{ name: "expenseRouteById", parameters: { expenseId: "expense-small" } }]);
  const manager = evaluateDemo("expense-approval", {
    id: "expense-manager",
    type: "expense",
    data: { id: "expense-manager", amount: 1000 },
  });
  const executive = evaluateDemo("expense-approval", {
    id: "expense-executive",
    type: "expense",
    data: { id: "expense-executive", amount: 5000 },
  });
  assert.equal(small.commands[0]?.type, "approveExpense");
  assert.equal(small.queryResults[0]?.rows[0]?.bindings.route?.data.outcome, "approved");
  assert.equal(manager.commands[0]?.payload.approverRole, "manager");
  assert.equal(executive.commands[0]?.payload.approverRole, "executive");
});

test("complex fulfillment seed joins facts, derives a dispatch, and handles invalid input", async () => {
  const validFacts = await readExample("order-fulfillment", "valid");
  const valid = evaluateDemo("order-fulfillment", validFacts, [{ name: "priorityFulfillmentByOrder", parameters: { orderId: "order-1001" } }]);
  assert.equal(valid.metrics.firedRuleCount, 2);
  assert.equal(valid.metrics.derivedFactCount, 0);
  assert.equal(valid.metrics.inferredFactCount, 1);
  assert.equal(valid.queryResults[0]?.rows.length, 1);
  assert.deepEqual(valid.commands[0], {
    type: "dispatchOrder",
    payload: {
      orderId: "order-1001",
      customerId: "customer-42",
      warehouseId: "warehouse-west",
      serviceLevel: "priority",
    },
    ruleId: "dispatch-priority-fulfillment",
    factIds: [valid.facts.find((fact) => fact.type === "priority-fulfillment-ready")!.id],
  });

  const invalid = evaluateDemo("order-fulfillment", await readExample("order-fulfillment", "invalid"));
  assert.equal(invalid.commands.length, 0);
  assert.equal(invalid.metrics.firedRuleCount, 0);

  const outOfStockFacts = validFacts.map((fact) => fact.type === "order"
    ? { ...fact, data: { ...fact.data, quantity: 10 } }
    : fact);
  const backorder = evaluateDemo("order-fulfillment", outOfStockFacts);
  assert.equal(backorder.commands[0]?.type, "createBackorder");
  assert.equal(backorder.commands[0]?.payload.available, 8);

  const flagged = evaluateDemo("order-fulfillment", [
    ...validFacts,
    { id: "fraud-1", type: "fraud-review", data: { orderId: "order-1001" } },
  ]);
  assert.equal(flagged.commands.length, 0);
});

test("loan underwriting applies a prioritized multi-stage decision tree", async () => {
  const validFacts = await readExample("loan-underwriting", "valid");
  const approved = evaluateDemo("loan-underwriting", validFacts, [{ name: "underwritingDecisionByApplication", parameters: { applicationId: "application-10" } }]);
  assert.equal(approved.metrics.firedRuleCount, 2);
  assert.equal(approved.queryResults[0]?.rows[0]?.bindings.decision?.data.outcome, "approved");
  assert.equal(approved.metrics.derivedFactCount, 1);
  assert.deepEqual(approved.commands[0], {
    type: "issueLoanOffer",
    payload: {
      applicationId: "application-10",
      applicantId: "applicant-10",
      amount: 12000,
      reason: "low_risk_profile",
    },
    ruleId: "issue-approved-loan-offer",
    factIds: ["approve-low-risk-application:derived:1"],
  });

  const invalid = evaluateDemo("loan-underwriting", await readExample("loan-underwriting", "invalid"));
  assert.equal(invalid.commands.length, 0);
  assert.equal(invalid.metrics.firedRuleCount, 0);

  const borderlineFacts = validFacts.map((fact) => fact.type === "credit-report"
    ? { ...fact, data: { ...fact.data, score: 675 } }
    : fact);
  const borderline = evaluateDemo("loan-underwriting", borderlineFacts);
  assert.equal(borderline.commands[0]?.type, "requestManualReview");
  assert.equal(borderline.commands[0]?.payload.reason, "borderline_policy_profile");

  const declinedFacts = validFacts.map((fact) => fact.type === "credit-report"
    ? { ...fact, data: { ...fact.data, score: 580 } }
    : fact);
  const declined = evaluateDemo("loan-underwriting", declinedFacts);
  assert.equal(declined.commands[0]?.type, "declineLoanApplication");

  const incompleteFacts = validFacts.filter((fact) => fact.type !== "credit-report");
  const incomplete = evaluateDemo("loan-underwriting", incompleteFacts);
  assert.equal(incomplete.commands[0]?.type, "requestManualReview");
  assert.equal(incomplete.commands[0]?.payload.reason, "missing_eligibility_data");

  const fraudFacts = [
    ...validFacts,
    { id: "fraud-applicant-10", type: "fraud-alert", data: { applicantId: "applicant-10" } },
  ];
  const fraud = evaluateDemo("loan-underwriting", fraudFacts);
  assert.equal(fraud.commands[0]?.type, "requestManualReview");
  assert.equal(fraud.commands[0]?.payload.reason, "fraud_alert");
});
