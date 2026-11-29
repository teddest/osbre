import assert from "node:assert/strict";
import test from "node:test";
import { evaluate, validateRuleSet, type Fact } from "../src/core/index.js";
import { demoRulesets } from "../src/db/demo-rules.js";

const byKey = new Map(demoRulesets.map((ruleset) => [ruleset.key, ruleset]));

function evaluateDemo(key: string, fact: Fact) {
  const ruleset = byKey.get(key);
  assert.ok(ruleset, `Expected demo ruleset '${key}'`);
  assert.deepEqual(validateRuleSet(ruleset.definition), [], `${key} should pass AST validation`);
  return evaluate({
    evaluationId: `test-${key}`,
    ruleset: ruleset.definition,
    facts: [fact],
  });
}

test("demo pricing rules return tier-specific discounts", () => {
  const result = evaluateDemo("customer-loyalty-pricing", {
    id: "customer-1",
    type: "customer",
    data: { id: "customer-1", tier: "gold" },
  });
  assert.equal(result.commands[0]?.type, "applyDiscount");
  assert.equal(result.commands[0]?.payload.percentage, 15);
});

test("demo shipping rules distinguish eligible and ineligible subtotals", () => {
  const freeShipping = evaluateDemo("order-shipping", {
    id: "order-free",
    type: "order",
    data: { id: "order-free", subtotal: 75 },
  });
  const paidShipping = evaluateDemo("order-shipping", {
    id: "order-paid",
    type: "order",
    data: { id: "order-paid", subtotal: 50 },
  });
  assert.equal(freeShipping.commands[0]?.type, "setShippingRate");
  assert.equal(freeShipping.commands[0]?.payload.amount, 0);
  assert.equal(paidShipping.commands[0]?.payload.amount, 7.95);
});

test("demo expense rules route each approval band correctly", () => {
  const small = evaluateDemo("expense-approval", {
    id: "expense-small",
    type: "expense",
    data: { id: "expense-small", amount: 999 },
  });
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
  assert.equal(manager.commands[0]?.payload.approverRole, "manager");
  assert.equal(executive.commands[0]?.payload.approverRole, "executive");
});
