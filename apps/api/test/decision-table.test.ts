import assert from "node:assert/strict";
import test from "node:test";
import {
  assertValidRuleDefinition,
  compileDecisionTable,
  DecisionTableValidationError,
  evaluate,
  isDecisionTableDefinition,
  toExecutableRuleSet,
  validateDecisionTable,
  validateRuleDefinition,
  validateRuleSet,
} from "../src/core/index.js";
import type { DecisionTable } from "../src/core/types.js";

const table: DecisionTable = {
  kind: "decisionTable",
  id: "shipping-decision",
  version: 1,
  operatorVersion: "v1",
  hitPolicy: "first",
  factType: "order",
  binding: "order",
  columns: [
    { id: "subtotal", path: "subtotal", operator: "greaterThanOrEqual" },
    { id: "region", path: "region", operator: "equals" },
  ],
  rows: [
    {
      id: "premium-region",
      cells: [75, "north"],
      commandType: "freeShipping",
      payload: { orderId: { $path: "order.id" } },
    },
    {
      id: "standard-shipping",
      cells: [75, { kind: "any" }],
      commandType: "chargeShipping",
      payload: { amount: 7.95 },
    },
  ],
};

test("native table definitions validate and convert to executable rulesets", () => {
  const compiled = compileDecisionTable(table);
  assert.equal(isDecisionTableDefinition(table), true);
  assert.equal(isDecisionTableDefinition(compiled), false);
  assert.deepEqual(validateRuleDefinition(table), []);
  assert.deepEqual(validateRuleDefinition(compiled), []);
  assert.doesNotThrow(() => assertValidRuleDefinition(table));
  assert.doesNotThrow(() => assertValidRuleDefinition(compiled));
  assert.deepEqual(toExecutableRuleSet(table), compiled);
  assert.deepEqual(toExecutableRuleSet(compiled), compiled);
  assert.throws(() => assertValidRuleDefinition({ ...table, hitPolicy: "invalid" }), DecisionTableValidationError);
});

test("rejects decision tables with excessive row counts", () => {
  const oversized = {
    ...table,
    rows: Array.from({ length: 501 }, (_, index) => ({ ...table.rows[0]!, id: `row-${index}` })),
  };
  assert.ok(validateDecisionTable(oversized).some((issue) => issue.path === "rows" && issue.message.includes("at most 500 rows")));
});

test("compiles a decision table into prioritized rules with stable first-match behavior", () => {
  const compiled = compileDecisionTable(table);
  assert.equal(compiled.hitPolicy, "first");
  assert.deepEqual(compiled.rules.map(({ id, priority }) => ({ id, priority })), [
    { id: "premium-region", priority: 2 },
    { id: "standard-shipping", priority: 1 },
  ]);

  const result = evaluate({
    evaluationId: "first-match",
    ruleset: compiled,
    facts: [{ id: "order-1", type: "order", data: { id: "order-1", subtotal: 90, region: "north" } }],
  });
  assert.deepEqual(result.commands.map(({ type }) => type), ["freeShipping"]);
  assert.equal(result.metrics.firedRuleCount, 1);
});

test("collect hit policy emits every matching row and all-wildcard rows match the fact", () => {
  const collect = compileDecisionTable({
    ...table,
    hitPolicy: "collect",
    rows: [
      { id: "any-order", cells: [{ kind: "any" }, { kind: "any" }], commandType: "matched", payload: {} },
      { id: "north-order", cells: [75, "north"], commandType: "northMatched", payload: {} },
    ],
  });
  const result = evaluate({
    evaluationId: "collect-match",
    ruleset: collect,
    facts: [{ id: "order-1", type: "order", data: { subtotal: 90, region: "north" } }],
  });
  assert.deepEqual(result.commands.map(({ type }) => type), ["matched", "northMatched"]);
});

test("array cells and nested array path templates are accepted", () => {
  const arrayTable = compileDecisionTable({
    ...table,
    columns: [{ id: "tags", path: "tags", operator: "equals" }],
    rows: [{ id: "array-match", cells: [["priority"]], commandType: "tagged", payload: { values: [1, { $path: "order.id" }] } }],
  });
  const result = evaluate({
    evaluationId: "array-cell",
    ruleset: arrayTable,
    facts: [{ id: "order-1", type: "order", data: { id: "order-1", tags: ["priority"] } }],
  });
  assert.deepEqual(result.commands[0]?.payload, { values: [1, "order-1"] });
  assert.ok(validateDecisionTable({
    ...table,
    rows: [{ id: "bad-array-template", cells: [1, "north"], commandType: "bad", payload: { values: [{ $path: "" }] } }],
  }).some(({ path }) => path === "rows[0].payload"));
});

test("object-valued input cells are matched as JSON literals", () => {
  const objectTable = compileDecisionTable({
    ...table,
    columns: [{ id: "customer", path: "customer", operator: "equals" }],
    rows: [{ id: "gold-customer", cells: [{ tier: "gold" }], commandType: "goldPricing", payload: {} }],
  });
  const result = evaluate({
    evaluationId: "object-cell",
    ruleset: objectTable,
    facts: [{ id: "order-1", type: "order", data: { customer: { tier: "gold" } } }],
  });
  assert.equal(result.commands[0]?.type, "goldPricing");
});

test("decision table validation reports invalid top-level values and malformed columns and rows", () => {
  assert.deepEqual(validateDecisionTable(null), [{ path: "", code: "invalid_type", message: "Expected a decision table object" }]);
  const issues = validateDecisionTable({
    kind: "ruleset",
    id: " ",
    version: 0,
    operatorVersion: "v2",
    hitPolicy: "unique",
    factType: "",
    binding: " ",
    columns: [null, { path: "name", operator: "equals" }, { id: "x", path: "", operator: "matches" }, { id: "x", path: "name", operator: "equals" }],
    rows: [null, {
      cells: [Number.NaN],
      commandType: " ",
      payload: { nested: { $path: "" } },
    }, {
      id: "r",
      cells: [],
      commandType: "ok",
      payload: [],
    }, {
      id: "r",
      cells: "bad",
      commandType: "ok",
      payload: [],
    }],
  });
  const paths = issues.map(({ path }) => path);
  assert.ok(paths.includes("id"));
  assert.ok(paths.includes("version"));
  assert.ok(paths.includes("operatorVersion"));
  assert.ok(paths.includes("hitPolicy"));
  assert.ok(paths.includes("factType"));
  assert.ok(paths.includes("binding"));
  assert.ok(paths.includes("columns[0]"));
  assert.ok(paths.includes("columns[1].id"));
  assert.ok(paths.includes("columns[2].operator"));
  assert.ok(paths.includes("columns[3].id"));
  assert.ok(paths.includes("rows[0]"));
  assert.ok(paths.includes("rows[1].cells[0]"));
  assert.ok(paths.includes("rows[1].commandType"));
  assert.ok(paths.includes("rows[1].payload"));
  assert.ok(paths.includes("rows[1].id"));
  assert.ok(paths.includes("rows[3].id"));
  assert.ok(paths.includes("rows[2].cells"));
  assert.ok(paths.includes("rows[2].payload"));
  assert.ok(validateDecisionTable({
    ...table,
    rows: [{ id: "nested-nan", cells: [{ value: Number.NaN }, "north"], commandType: "invalid", payload: {} }],
  }).some(({ path }) => path === "rows[0].cells[0]"));
});

test("decision table validation requires non-empty columns and rows and array fields", () => {
  const invalid = { ...table, columns: [], rows: [] } as unknown as Record<string, unknown>;
  assert.ok(validateDecisionTable(invalid).some(({ path }) => path === "columns"));
  assert.ok(validateDecisionTable(invalid).some(({ path }) => path === "rows"));
  invalid.columns = "bad";
  invalid.rows = "bad";
  assert.ok(validateDecisionTable(invalid).some(({ path }) => path === "columns" && path !== "columns[0]"));
  assert.ok(validateDecisionTable(invalid).some(({ path }) => path === "rows" && path !== "rows[0]"));
});

test("rule sets reject unsupported hit policies", () => {
  const ruleSet = compileDecisionTable(table);
  assert.ok(validateRuleSet({ ...ruleSet, hitPolicy: "unique" }).some(({ path }) => path === "hitPolicy"));
});

test("validation error supports singular issue wording", () => {
  const error = new DecisionTableValidationError([{ path: "id", code: "required", message: "required" }]);
  assert.match(error.message, /1 issue\)/);
});

test("compiler throws a structured validation error for an invalid table", () => {
  assert.throws(() => compileDecisionTable({}), (error: unknown) => {
    assert.ok(error instanceof DecisionTableValidationError);
    assert.ok(error.issues.length > 0);
    return true;
  });
});
