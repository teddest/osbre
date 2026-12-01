import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { evaluate, isDecisionTableDefinition, toExecutableRuleSet, validateRuleDefinition, type Fact, type QueryRequest } from "../src/core/index.js";
import { demoRulesets } from "../src/db/demo-rules.js";

const byKey = new Map(demoRulesets.map((ruleset) => [ruleset.key, ruleset]));

function evaluateDemo(key: string, facts: Fact | Fact[], queries: QueryRequest[] = []) {
  const ruleset = byKey.get(key);
  assert.ok(ruleset, `Expected demo ruleset '${key}'`);
  assert.deepEqual(validateRuleDefinition(ruleset.definition), [], `${key} should pass definition validation`);
  return evaluate({
    evaluationId: `test-${key}`,
    ruleset: toExecutableRuleSet(ruleset.definition),
    facts: Array.isArray(facts) ? facts : [facts],
    queries,
  });
}

async function readExample(key: string, example: "valid" | "invalid"): Promise<Fact[]> {
  const url = new URL(`../../../examples/demo-rules/${key}/${example}-input.json`, import.meta.url);
  return JSON.parse(await readFile(url, "utf8")) as Fact[];
}

async function readDecisionTableArtifact(key: string, filename: string): Promise<unknown> {
  const url = new URL(`../../../examples/decision-tables/${key}/${filename}`, import.meta.url);
  return JSON.parse(await readFile(url, "utf8")) as unknown;
}

async function readInferenceArtifact(filename: string): Promise<unknown> {
  const url = new URL(`../../../examples/inference-and-query/${filename}`, import.meta.url);
  return JSON.parse(await readFile(url, "utf8")) as unknown;
}

async function readHealthcareArtifact(filename: string): Promise<unknown> {
  const url = new URL(`../../../examples/hcp-education-omnichannel/${filename}`, import.meta.url);
  return JSON.parse(await readFile(url, "utf8")) as unknown;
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

test("inference-and-query artifact is seeded and demonstrates retraction plus final queries", async () => {
  const demo = byKey.get("customer-eligibility");
  assert.ok(demo);
  assert.deepEqual(demo.definition, await readInferenceArtifact("ruleset.json"));
  const facts = await readInferenceArtifact("facts.json") as Fact[];
  const retained = evaluateDemo("customer-eligibility", facts, [{ name: "discountsForCustomer", parameters: { customerId: "customer-1" } }]);
  assert.equal(retained.status, "completed");
  assert.deepEqual(retained.facts.map((fact) => fact.type), ["customer", "eligibility", "discount"]);
  assert.equal(retained.metrics.inferredFactCount, 2);
  assert.equal(retained.queryResults[0]?.rows[0]?.bindings.discount?.data.percentage, 15);
  assert.equal(retained.trace.filter((event) => event.type === "inferredFactRetracted").length, 2);
  const revoked = evaluateDemo("customer-eligibility", facts, [{ name: "discountsForCustomer", parameters: { customerId: "customer-2" } }]);
  assert.deepEqual(revoked.queryResults[0]?.rows, []);
  assert.equal(revoked.facts.some((fact) => fact.type === "customer" && fact.id === "customer-2"), false);
});

test("HCP education seed requires permission and no matching campaign suppression", async () => {
  const demo = byKey.get("hcp-education-omnichannel");
  assert.ok(demo);
  assert.deepEqual(demo.definition, await readHealthcareArtifact("ruleset.json"));
  const query: QueryRequest[] = [{ name: "recommendationsForProfessional", parameters: { professionalId: "professional-42" } }];
  const allowed = evaluateDemo("hcp-education-omnichannel", await readHealthcareArtifact("facts.json") as Fact[], query);
  assert.equal(allowed.metrics.inferredFactCount, 1);
  assert.equal(allowed.queryResults[0]?.rows.length, 1);
  assert.equal(allowed.commands[0]?.type, "queueProfessionalEducationRecommendation");
  assert.equal(allowed.commands[0]?.payload.channel, "email");

  const suppressed = evaluateDemo("hcp-education-omnichannel", await readHealthcareArtifact("suppressed-facts.json") as Fact[], query);
  assert.equal(suppressed.metrics.inferredFactCount, 0);
  assert.equal(suppressed.queryResults[0]?.rows.length, 0);
  assert.equal(suppressed.commands.length, 0);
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

test("seeded decision tables match the published example artifacts and select priority rows", async () => {
  const seededTables = demoRulesets.filter((demo) => isDecisionTableDefinition(demo.definition));
  assert.equal(seededTables.length, 2);
  for (const [key, folder] of [["decision-table-shipping-rates", "shipping-rates"], ["decision-table-expense-routing", "expense-routing"]] as const) {
    const demo = byKey.get(key);
    assert.ok(demo);
    assert.deepEqual(demo.definition, await readDecisionTableArtifact(folder, "decision-table.json"));
    assert.deepEqual(validateRuleDefinition(demo.definition), []);
  }

  const freeShipping = evaluateDemo("decision-table-shipping-rates", await readDecisionTableArtifact("shipping-rates", "free-shipping-input.json") as Fact[]);
  const regionalRate = evaluateDemo("decision-table-shipping-rates", await readDecisionTableArtifact("shipping-rates", "north-standard-input.json") as Fact[]);
  const otherRegionRate = evaluateDemo("decision-table-shipping-rates", await readDecisionTableArtifact("shipping-rates", "other-region-input.json") as Fact[]);
  assert.equal(freeShipping.commands[0]?.payload.amount, 0);
  assert.equal(regionalRate.commands[0]?.payload.amount, 4.95);
  assert.equal(otherRegionRate.commands[0]?.payload.amount, 7.95);

  const automatic = evaluateDemo("decision-table-expense-routing", await readDecisionTableArtifact("expense-routing", "automatic-input.json") as Fact[]);
  const manager = evaluateDemo("decision-table-expense-routing", await readDecisionTableArtifact("expense-routing", "manager-input.json") as Fact[]);
  const executive = evaluateDemo("decision-table-expense-routing", await readDecisionTableArtifact("expense-routing", "executive-input.json") as Fact[]);
  assert.equal(automatic.commands[0]?.type, "approveExpense");
  assert.equal(manager.commands[0]?.payload.approverRole, "manager");
  assert.equal(executive.commands[0]?.payload.approverRole, "executive");
});
