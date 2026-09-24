import assert from "node:assert/strict";
import test from "node:test";
import {
  assertValidRuleSet,
  evaluate,
  RuleValidationError,
  validateRuleSet,
  type Condition,
  type Fact,
  type Rule,
  type RuleSet,
} from "../src/core/index.js";

const customer: Fact = {
  id: "customer-1",
  type: "customer",
  data: {
    id: "customer-1",
    age: 30,
    name: "Ada",
    tags: ["vip"],
    items: [{ value: 2 }],
    empty: null,
    number: 4,
  },
};

const baseRuleset = (rules: Rule[]): RuleSet => ({
  id: "pricing",
  version: 1,
  operatorVersion: "v1",
  rules,
});

const emitRule = (overrides: Partial<Rule> = {}): Rule => ({
  id: "notify",
  priority: 10,
  when: [{ type: "customer", binding: "customer" }],
  actions: [{ kind: "emitCommand", type: "notify", payload: { customerId: { $path: "customer.id" } } }],
  ...overrides,
});

function run(rules: Rule[], facts: Fact[] = [customer], options: Partial<Parameters<typeof evaluate>[0]> = {}) {
  return evaluate({
    evaluationId: "evaluation-1",
    ruleset: baseRuleset(rules),
    facts,
    ...options,
  });
}

test("accepts a valid ruleset and reports detailed validation issues", () => {
  const valid = baseRuleset([emitRule()]);
  assert.deepEqual(validateRuleSet(valid), []);
  assert.doesNotThrow(() => assertValidRuleSet(valid));

  const invalid = {
    ...valid,
    version: 0,
    operatorVersion: "v2",
    rules: [
      emitRule({
        id: "duplicate",
        when: [
          { type: "customer", binding: "same" },
          { type: "customer", binding: "same" },
        ],
        condition: {
          kind: "compare",
          operator: "unknown",
          left: { kind: "path", binding: "missing", path: "value" },
          right: { kind: "literal", value: { bad: undefined as never } },
        },
        actions: [{ kind: "unknown" } as never],
      }),
      emitRule({ id: "duplicate" }),
    ],
  } as unknown;

  const issues = validateRuleSet(invalid);
  assert.ok(issues.some((issue) => issue.code === "unsupported_operator"));
  assert.ok(issues.some((issue) => issue.code === "unsupported_action"));
  assert.ok(issues.some((issue) => issue.code === "duplicate"));
  assert.throws(
    () => assertValidRuleSet(invalid),
    (error: unknown) => error instanceof RuleValidationError && error.issues.length > 4,
  );
});

test("covers malformed AST shapes with structured validation errors", () => {
  assert.equal(validateRuleSet(null)[0]?.code, "invalid_type");
  assert.throws(
    () => assertValidRuleSet({ id: "", version: 1, operatorVersion: "v1", rules: [] }),
    /1 issue\)/,
  );

  const malformed = {
    id: "",
    version: 0,
    operatorVersion: "v2",
    rules: [
      null,
      {
        id: "",
        priority: "high",
        when: [null, { type: "", binding: "", where: { kind: "unknown" } }],
        condition: {
          kind: "all",
          conditions: [
            { kind: "any", conditions: "not-an-array" },
            { kind: "compare", operator: "equals", left: { kind: "unknown" }, right: { kind: "literal", value: null } },
            { kind: "not", condition: null },
            { kind: "exists", pattern: null },
            { kind: "notExists", pattern: { type: "", binding: "" } },
            {
              kind: "compare",
              operator: "bad",
              left: null,
              right: { kind: "path", binding: "", path: 1 },
            },
          ],
        },
        actions: [
          null,
          { kind: "emitCommand", type: "", payload: { empty: { $path: "" }, bad: undefined as never } },
          { kind: "assertFact", type: "", id: 0, data: [] },
          { kind: "retractFact", binding: "" },
          { kind: "unsupported" },
        ],
      },
      { id: "missing-when", priority: 1, when: "not-an-array", actions: [] },
    ],
  };
  const issues = validateRuleSet(malformed);
  const nonArrayRules = validateRuleSet({ ...malformed, rules: "not-an-array" });
  assert.ok(issues.length >= 15);
  assert.ok(issues.some((issue) => issue.code === "invalid_type"));
  assert.ok(issues.some((issue) => issue.code === "required"));
  assert.ok(issues.some((issue) => issue.code === "invalid_value"));
  assert.ok(issues.some((issue) => issue.code === "unsupported_action"));
  assert.ok(nonArrayRules.some((issue) => issue.path === "rules"));
});

test("evaluates a predicate, resolves command templates, and preserves input facts", () => {
  const input = [customer];
  const result = run([
    emitRule({
      condition: {
        kind: "compare",
        operator: "greaterThanOrEqual",
        left: { kind: "path", binding: "customer", path: "age" },
        right: { kind: "literal", value: 18 },
      },
      actions: [
        {
          kind: "emitCommand",
          type: "welcome",
          payload: {
            id: { $path: "customer.id" },
            bare: { $path: "customer" },
            nested: { tags: [{ $path: "customer.name" }] },
            missing: { $path: "customer.missing" },
            missingBinding: { $path: "missing" },
            literal: true,
          },
        },
      ],
    }),
  ], input);

  assert.equal(result.status, "completed");
  assert.equal(result.terminationReason, "quiescence");
  assert.deepEqual(result.commands[0], {
    type: "welcome",
    payload: {
      id: "customer-1",
      bare: customer.data,
      nested: { tags: ["Ada"] },
      missing: null,
      missingBinding: null,
      literal: true,
    },
    ruleId: "notify",
    factIds: ["customer-1"],
  });
  assert.deepEqual(input, [customer]);
  assert.equal(result.metrics.firedRuleCount, 1);
  assert.equal(result.trace.at(-1)?.type, "evaluationTerminated");
});

test("resolves activations by priority and stable rule id", () => {
  const result = run([
    emitRule({ id: "z-last", priority: 10, actions: [{ kind: "emitCommand", type: "z", payload: {} }] }),
    emitRule({ id: "a-first", priority: 10, actions: [{ kind: "emitCommand", type: "a", payload: {} }] }),
    emitRule({ id: "high", priority: 20, actions: [{ kind: "emitCommand", type: "high", payload: {} }] }),
  ]);

  assert.deepEqual(result.commands.map((command) => command.type), ["high", "a", "z"]);
  assert.equal(result.metrics.activationCount, 6);
});

test("handles duplicate derived facts and missing retractions without mutating working memory", () => {
  const result = run([
    {
      id: "no-op-actions",
      priority: 1,
      when: [{ type: "customer", binding: "customer" }],
      actions: [
        { kind: "assertFact", type: "customer", id: "customer-1", data: {} },
        { kind: "retractFact", binding: "missing" },
      ],
    },
  ]);

  assert.equal(result.status, "completed");
  assert.equal(result.metrics.derivedFactCount, 0);
  assert.equal(result.metrics.retractedFactCount, 0);
  assert.equal(result.metrics.actionCount, 2);
  assert.deepEqual(result.facts, [customer]);
});

test("supports joins, negation, existence checks, and zero-pattern rules", () => {
  const order: Fact = { id: "order-1", type: "order", data: { customerId: "customer-1", total: 100 } };
  const result = run([
    {
      id: "joined",
      priority: 20,
      when: [
        { type: "customer", binding: "customer" },
        { type: "order", binding: "order" },
      ],
      condition: {
        kind: "compare",
        operator: "equals",
        left: { kind: "path", binding: "customer", path: "id" },
        right: { kind: "path", binding: "order", path: "customerId" },
      },
      actions: [{ kind: "emitCommand", type: "joined", payload: {} }],
    },
    {
      id: "no-fraud",
      priority: 10,
      when: [{ type: "customer", binding: "customer" }],
      condition: {
        kind: "notExists",
        pattern: {
          type: "fraud",
          binding: "fraud",
          where: {
            kind: "compare",
            operator: "equals",
            left: { kind: "path", binding: "fraud", path: "customerId" },
            right: { kind: "path", binding: "customer", path: "id" },
          },
        },
      },
      actions: [{ kind: "emitCommand", type: "clear", payload: {} }],
    },
    {
      id: "always",
      priority: 1,
      when: [],
      condition: { kind: "not", condition: { kind: "exists", pattern: { type: "never", binding: "never" } } },
      actions: [{ kind: "emitCommand", type: "always", payload: {} }],
    },
  ], [customer, order]);

  assert.deepEqual(result.commands.map((command) => command.type), ["joined", "clear", "always"]);
  const withFraud = run(result.rulesetId ? [
    {
      id: "no-fraud",
      priority: 1,
      when: [{ type: "customer", binding: "customer" }],
      condition: { kind: "notExists", pattern: { type: "fraud", binding: "fraud" } },
      actions: [{ kind: "emitCommand", type: "clear", payload: {} }],
    },
  ] : [], [customer, { id: "fraud-1", type: "fraud", data: { customerId: customer.id } }]);
  assert.equal(withFraud.commands.length, 0);
});

test("filters pattern-local conditions and orders multiple activations by binding identity", () => {
  const secondCustomer: Fact = { id: "customer-2", type: "customer", data: { id: "customer-2" } };
  const smallOrder: Fact = { id: "order-small", type: "order", data: { total: 10 } };
  const largeOrder: Fact = { id: "order-large", type: "order", data: { total: 200 } };
  const result = run([
    {
      id: "orders",
      priority: 1,
      when: [{
        type: "order",
        binding: "order",
        where: {
          kind: "compare",
          operator: "greaterThan",
          left: { kind: "path", binding: "order", path: "total" },
          right: { kind: "literal", value: 100 },
        },
      }],
      actions: [{ kind: "emitCommand", type: "order", payload: { id: { $path: "order" } } }],
    },
    {
      id: "customers",
      priority: 0,
      when: [{ type: "customer", binding: "customer" }],
      actions: [{ kind: "emitCommand", type: "customer", payload: { id: { $path: "customer.id" } } }],
    },
  ], [customer, secondCustomer, smallOrder, largeOrder]);

  assert.deepEqual(result.commands.map((command) => command.payload.id), [largeOrder.data, "customer-1", "customer-2"]);
});

test("supports all comparison and boolean operators", () => {
  const conditions: Condition[] = [
    { kind: "compare", operator: "equals", left: { kind: "path", binding: "c", path: "age" }, right: { kind: "literal", value: 30 } },
    { kind: "compare", operator: "notEquals", left: { kind: "path", binding: "c", path: "name" }, right: { kind: "literal", value: "Grace" } },
    { kind: "compare", operator: "greaterThan", left: { kind: "path", binding: "c", path: "age" }, right: { kind: "literal", value: 20 } },
    { kind: "compare", operator: "greaterThanOrEqual", left: { kind: "path", binding: "c", path: "age" }, right: { kind: "literal", value: 30 } },
    { kind: "compare", operator: "lessThan", left: { kind: "path", binding: "c", path: "age" }, right: { kind: "literal", value: 40 } },
    { kind: "compare", operator: "lessThanOrEqual", left: { kind: "path", binding: "c", path: "age" }, right: { kind: "literal", value: 30 } },
    { kind: "compare", operator: "in", left: { kind: "path", binding: "c", path: "name" }, right: { kind: "literal", value: ["Ada", "Grace"] } },
    { kind: "compare", operator: "contains", left: { kind: "literal", value: "vip" }, right: { kind: "path", binding: "c", path: "tags" } },
    { kind: "compare", operator: "contains", left: { kind: "literal", value: "da" }, right: { kind: "path", binding: "c", path: "name" } },
    { kind: "compare", operator: "equals", left: { kind: "path", binding: "c", path: "items.0.value" }, right: { kind: "literal", value: 2 } },
    { kind: "compare", operator: "notEquals", left: { kind: "path", binding: "c", path: "empty.value" }, right: { kind: "literal", value: 1 } },
    { kind: "compare", operator: "notEquals", left: { kind: "path", binding: "c", path: "number.value" }, right: { kind: "literal", value: 1 } },
    { kind: "compare", operator: "notEquals", left: { kind: "path", binding: "missing", path: "value" }, right: { kind: "literal", value: 1 } },
    { kind: "not", condition: { kind: "compare", operator: "equals", left: { kind: "path", binding: "c", path: "age" }, right: { kind: "literal", value: 0 } } },
    { kind: "any", conditions: [{ kind: "compare", operator: "equals", left: { kind: "literal", value: 1 }, right: { kind: "literal", value: 2 } }, { kind: "compare", operator: "equals", left: { kind: "literal", value: 1 }, right: { kind: "literal", value: 1 } }] },
  ];
  const result = run([{ id: "operators", priority: 1, when: [{ type: "customer", binding: "c" }], condition: { kind: "all", conditions }, actions: [{ kind: "emitCommand", type: "ok", payload: {} }] }]);
  assert.deepEqual(result.commands.map((command) => command.type), ["ok"]);
});

test("asserts derived facts, chains rules, and retracts facts", () => {
  const result = run([
    {
      id: "derive",
      priority: 20,
      when: [{ type: "customer", binding: "customer" }],
      actions: [{ kind: "assertFact", type: "eligible", data: { customerId: { $path: "customer.id" } } }],
    },
    {
      id: "consume",
      priority: 10,
      when: [{ type: "eligible", binding: "eligible" }],
      actions: [{ kind: "emitCommand", type: "approve", payload: { id: { $path: "eligible.customerId" } } }],
    },
    {
      id: "remove",
      priority: 5,
      when: [{ type: "customer", binding: "customer" }],
      actions: [{ kind: "retractFact", binding: "customer" }],
    },
  ]);

  assert.equal(result.metrics.derivedFactCount, 1);
  assert.equal(result.metrics.retractedFactCount, 1);
  assert.deepEqual(result.commands[0].payload, { id: "customer-1" });
  assert.deepEqual(result.facts.map((fact) => fact.type), ["eligible"]);
});

test("returns typed safety-limit results and supports trace modes", () => {
  const unlimited = run([emitRule()], [customer], { traceMode: "none" });
  assert.deepEqual(unlimited.trace, []);

  const summary = run([emitRule()], [customer], { traceMode: "summary" });
  assert.ok(summary.trace.every((event) => ["evaluationStarted", "activationFired", "commandEmitted", "evaluationTerminated"].includes(event.type)));

  const firingLimit = run([emitRule()], [customer], { limits: { maxFirings: 0 } });
  assert.equal(firingLimit.status, "limited");
  assert.equal(firingLimit.error?.code, "EVALUATION_LIMIT");

  const cycle = run([
    {
      id: "cycle",
      priority: 1,
      when: [{ type: "customer", binding: "customer" }],
      actions: [{ kind: "assertFact", type: "customer", data: {} }],
    },
  ], [customer], { limits: { maxFirings: 3 } });
  assert.equal(cycle.status, "limited");
  assert.equal(cycle.metrics.firedRuleCount, 3);
  assert.equal(cycle.metrics.derivedFactCount, 3);

  const derivedLimit = run([
    {
      id: "derive",
      priority: 1,
      when: [{ type: "customer", binding: "customer" }],
      actions: [{ kind: "assertFact", type: "eligible", data: {} }],
    },
  ], [customer], { limits: { maxDerivedFacts: 0 } });
  assert.equal(derivedLimit.status, "limited");
  assert.throws(() => run([emitRule()], [customer], { limits: { maxFirings: -1 } }), RangeError);
});
