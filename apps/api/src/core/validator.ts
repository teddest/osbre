import type {
  Action,
  Condition,
  FactPattern,
  JsonValue,
  Rule,
  RuleSet,
  TemplateObject,
  TemplateValue,
  ValueExpression,
} from "./types.js";

export interface ValidationIssue {
  path: string;
  code:
    | "invalid_type"
    | "required"
    | "invalid_value"
    | "duplicate"
    | "unsupported_operator"
    | "unsupported_action";
  message: string;
}

export class RuleValidationError extends Error {
  readonly code = "RULE_VALIDATION_FAILED" as const;

  constructor(readonly issues: ValidationIssue[]) {
    super(`Rule definition is invalid (${issues.length} issue${issues.length === 1 ? "" : "s"})`);
    this.name = "RuleValidationError";
  }
}

const comparisonOperators = new Set([
  "equals",
  "notEquals",
  "greaterThan",
  "greaterThanOrEqual",
  "lessThan",
  "lessThanOrEqual",
  "in",
  "contains",
]);

const actionKinds = new Set(["emitCommand", "assertFact", "inferFact", "retractFact"]);
const MAX_DEFINITION_NODES = 20_000;
const MAX_DEFINITION_DEPTH = 64;
const MAX_RULES = 500;
const MAX_QUERIES = 100;
const MAX_PATTERNS_PER_RULE = 50;
const MAX_DEPENDENCY_EDGES = 10_000;
const MAX_VALIDATION_EDGE_VISITS = 100_000;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isJsonValue(value: unknown): value is JsonValue {
  if (value === null || typeof value === "string" || typeof value === "boolean") {
    return true;
  }

  if (typeof value === "number") {
    return Number.isFinite(value);
  }

  if (Array.isArray(value)) {
    return value.every(isJsonValue);
  }

  return isRecord(value) && Object.values(value).every(isJsonValue);
}

function addTypeIssue(issues: ValidationIssue[], path: string, expected: string): void {
  issues.push({
    path,
    code: "invalid_type",
    message: `Expected ${expected}`,
  });
}

function validateValueExpression(value: unknown, path: string, issues: ValidationIssue[]): void {
  if (!isRecord(value) || typeof value.kind !== "string") {
    addTypeIssue(issues, path, "a value expression");
    return;
  }

  if (value.kind === "literal") {
    if (!isJsonValue(value.value)) {
      issues.push({ path: `${path}.value`, code: "invalid_type", message: "Expected a JSON value" });
    }
    return;
  }

  if (value.kind === "path") {
    if (typeof value.binding !== "string" || value.binding.length === 0) {
      issues.push({ path: `${path}.binding`, code: "required", message: "Binding is required" });
    }
    if (typeof value.path !== "string") {
      addTypeIssue(issues, `${path}.path`, "a string");
    }
    return;
  }

  if (value.kind === "parameter") {
    if (typeof value.name !== "string" || value.name.length === 0) {
      issues.push({ path: `${path}.name`, code: "required", message: "Parameter name is required" });
    }
    return;
  }

  issues.push({
    path: `${path}.kind`,
    code: "invalid_value",
    message: `Unsupported value expression kind '${value.kind}'`,
  });
}

function validateTemplateValue(value: unknown, path: string, issues: ValidationIssue[]): void {
  if (isRecord(value) && Object.keys(value).length === 1 && typeof value.$path === "string") {
    if (value.$path.length === 0) {
      issues.push({ path: `${path}.$path`, code: "required", message: "Path is required" });
    }
    return;
  }

  if (Array.isArray(value)) {
    value.forEach((item, index) => validateTemplateValue(item, `${path}[${index}]`, issues));
    return;
  }

  if (isRecord(value)) {
    Object.entries(value).forEach(([key, item]) => validateTemplateValue(item, `${path}.${key}`, issues));
    return;
  }

  if (isJsonValue(value)) {
    return;
  }

  addTypeIssue(issues, path, "a JSON value or path template");
}

function validateTemplate(value: unknown, path: string, issues: ValidationIssue[]): value is TemplateObject {
  if (!isRecord(value)) {
    addTypeIssue(issues, path, "an object template");
    return false;
  }

  Object.entries(value).forEach(([key, item]) => validateTemplateValue(item, `${path}.${key}`, issues));
  return true;
}

function validatePattern(value: unknown, path: string, issues: ValidationIssue[]): value is FactPattern {
  if (!isRecord(value)) {
    addTypeIssue(issues, path, "a fact pattern");
    return false;
  }

  if (typeof value.type !== "string" || value.type.length === 0) {
    issues.push({ path: `${path}.type`, code: "required", message: "Fact type is required" });
  }
  if (typeof value.binding !== "string" || value.binding.length === 0) {
    issues.push({ path: `${path}.binding`, code: "required", message: "Fact binding is required" });
  }
  if (value.where !== undefined) {
    validateCondition(value.where, `${path}.where`, issues);
  }
  return true;
}

function validateCondition(value: unknown, path: string, issues: ValidationIssue[]): value is Condition {
  if (!isRecord(value) || typeof value.kind !== "string") {
    addTypeIssue(issues, path, "a condition");
    return false;
  }

  switch (value.kind) {
    case "compare":
      if (typeof value.operator !== "string" || !comparisonOperators.has(value.operator)) {
        issues.push({
          path: `${path}.operator`,
          code: "unsupported_operator",
          message: `Unsupported comparison operator '${String(value.operator)}'`,
        });
      }
      validateValueExpression(value.left, `${path}.left`, issues);
      validateValueExpression(value.right, `${path}.right`, issues);
      return true;
    case "all":
    case "any":
      if (!Array.isArray(value.conditions)) {
        addTypeIssue(issues, `${path}.conditions`, "an array");
      } else {
        value.conditions.forEach((condition, index) => validateCondition(condition, `${path}.conditions[${index}]`, issues));
      }
      return true;
    case "not":
      validateCondition(value.condition, `${path}.condition`, issues);
      return true;
    case "exists":
    case "notExists":
      validatePattern(value.pattern, `${path}.pattern`, issues);
      return true;
    default:
      issues.push({
        path: `${path}.kind`,
        code: "invalid_value",
        message: `Unsupported condition kind '${value.kind}'`,
      });
      return false;
  }
}

function validateAction(value: unknown, path: string, issues: ValidationIssue[]): value is Action {
  if (!isRecord(value) || typeof value.kind !== "string") {
    addTypeIssue(issues, path, "an action");
    return false;
  }

  if (!actionKinds.has(value.kind)) {
    issues.push({
      path: `${path}.kind`,
      code: "unsupported_action",
      message: `Unsupported action kind '${value.kind}'`,
    });
    return false;
  }

  if (value.kind === "emitCommand") {
    if (typeof value.type !== "string" || value.type.length === 0) {
      issues.push({ path: `${path}.type`, code: "required", message: "Command type is required" });
    }
    validateTemplate(value.payload, `${path}.payload`, issues);
  } else if (value.kind === "assertFact" || value.kind === "inferFact") {
    if (typeof value.type !== "string" || value.type.length === 0) {
      issues.push({ path: `${path}.type`, code: "required", message: "Fact type is required" });
    }
    if (value.kind === "assertFact" && value.id !== undefined && (typeof value.id !== "string" || value.id.length === 0)) {
      issues.push({ path: `${path}.id`, code: "invalid_type", message: "Fact id must be a non-empty string" });
    }
    validateTemplate(value.data, `${path}.data`, issues);
  } else if (typeof value.binding !== "string" || value.binding.length === 0) {
    issues.push({ path: `${path}.binding`, code: "required", message: "Fact binding is required" });
  }

  return true;
}

function validateQuery(value: unknown, path: string, issues: ValidationIssue[]): void {
  if (!isRecord(value)) {
    addTypeIssue(issues, path, "a query");
    return;
  }
  if (typeof value.name !== "string" || value.name.length === 0) {
    issues.push({ path: `${path}.name`, code: "required", message: "Query name is required" });
  }
  const parameters = new Set<string>();
  if (!Array.isArray(value.parameters)) {
    addTypeIssue(issues, `${path}.parameters`, "an array of parameter names");
  } else {
    value.parameters.forEach((parameter, index) => {
      if (typeof parameter !== "string" || parameter.length === 0) {
        issues.push({ path: `${path}.parameters[${index}]`, code: "required", message: "Parameter name is required" });
      } else if (parameters.has(parameter)) {
        issues.push({ path: `${path}.parameters[${index}]`, code: "duplicate", message: `Parameter '${parameter}' is duplicated` });
      } else parameters.add(parameter);
    });
  }
  const bindings = new Set<string>();
  if (!Array.isArray(value.when)) {
    addTypeIssue(issues, `${path}.when`, "an array of fact patterns");
  } else {
    value.when.forEach((pattern, index) => {
      if (validatePattern(pattern, `${path}.when[${index}]`, issues) && typeof pattern.binding === "string") {
        if (bindings.has(pattern.binding)) issues.push({ path: `${path}.when[${index}].binding`, code: "duplicate", message: `Binding '${pattern.binding}' is duplicated` });
        bindings.add(pattern.binding);
      }
    });
  }
  const inspect = (condition: unknown, conditionPath: string, availableBindings: Set<string>): void => {
    if (!isRecord(condition)) return;
    if (condition.kind === "compare") {
      for (const [side, expression] of [["left", condition.left], ["right", condition.right]] as const) {
        if (isRecord(expression) && expression.kind === "parameter" && typeof expression.name === "string" && !parameters.has(expression.name)) {
          issues.push({ path: `${conditionPath}.${side}.name`, code: "invalid_value", message: `Undeclared query parameter '${expression.name}'` });
        }
        if (isRecord(expression) && expression.kind === "path" && typeof expression.binding === "string" && !availableBindings.has(expression.binding)) {
          issues.push({ path: `${conditionPath}.${side}.binding`, code: "invalid_value", message: `Unknown query binding '${expression.binding}'` });
        }
      }
    } else if (condition.kind === "all" || condition.kind === "any") {
      if (Array.isArray(condition.conditions)) condition.conditions.forEach((child, index) => inspect(child, `${conditionPath}.conditions[${index}]`, availableBindings));
    } else if (condition.kind === "not") inspect(condition.condition, `${conditionPath}.condition`, availableBindings);
    else if ((condition.kind === "exists" || condition.kind === "notExists") && isRecord(condition.pattern)) {
      const nested = new Set(availableBindings);
      if (typeof condition.pattern.binding === "string") nested.add(condition.pattern.binding);
      inspect(condition.pattern.where, `${conditionPath}.pattern.where`, nested);
    }
  };
  if (value.condition !== undefined) {
    validateCondition(value.condition, `${path}.condition`, issues);
    inspect(value.condition, `${path}.condition`, bindings);
  }
  if (Array.isArray(value.when)) value.when.forEach((pattern, index) => {
    if (isRecord(pattern) && pattern.where !== undefined) inspect(pattern.where, `${path}.when[${index}].where`, bindings);
  });
}

function validateTemplateBindings(value: unknown, path: string, bindings: Set<string>, issues: ValidationIssue[]): void {
  if (isRecord(value) && Object.keys(value).length === 1 && typeof value.$path === "string") {
    const binding = value.$path.split(".", 1)[0]!;
    if (!bindings.has(binding)) issues.push({ path: `${path}.$path`, code: "invalid_value", message: `Unknown template binding '${binding}'` });
    return;
  }
  if (Array.isArray(value)) value.forEach((child, index) => validateTemplateBindings(child, `${path}[${index}]`, bindings, issues));
  else if (isRecord(value)) Object.entries(value).forEach(([key, child]) => validateTemplateBindings(child, `${path}.${key}`, bindings, issues));
}

function rejectQueryParameters(condition: unknown, path: string, issues: ValidationIssue[]): void {
  if (!isRecord(condition)) return;
  if (condition.kind === "compare") {
    for (const [side, expression] of [["left", condition.left], ["right", condition.right]] as const) {
      if (isRecord(expression) && expression.kind === "parameter") issues.push({ path: `${path}.${side}`, code: "invalid_value", message: "Query parameters may only be referenced inside a named query" });
    }
  } else if ((condition.kind === "all" || condition.kind === "any") && Array.isArray(condition.conditions)) {
    condition.conditions.forEach((child, index) => rejectQueryParameters(child, `${path}.conditions[${index}]`, issues));
  } else if (condition.kind === "not") rejectQueryParameters(condition.condition, `${path}.condition`, issues);
  else if ((condition.kind === "exists" || condition.kind === "notExists") && isRecord(condition.pattern)) rejectQueryParameters(condition.pattern.where, `${path}.pattern.where`, issues);
}

function validateRule(value: unknown, path: string, issues: ValidationIssue[]): value is Rule {
  if (!isRecord(value)) {
    addTypeIssue(issues, path, "a rule");
    return false;
  }

  if (typeof value.id !== "string" || value.id.length === 0) {
    issues.push({ path: `${path}.id`, code: "required", message: "Rule id is required" });
  }
  if (typeof value.priority !== "number" || !Number.isInteger(value.priority)) {
    issues.push({ path: `${path}.priority`, code: "invalid_type", message: "Priority must be an integer" });
  }

  const bindings = new Set<string>();
  if (!Array.isArray(value.when)) {
    addTypeIssue(issues, `${path}.when`, "an array");
  } else {
    value.when.forEach((pattern, index) => {
      if (validatePattern(pattern, `${path}.when[${index}]`, issues) && typeof pattern.binding === "string") {
        if (bindings.has(pattern.binding)) {
          issues.push({
            path: `${path}.when[${index}].binding`,
            code: "duplicate",
            message: `Binding '${pattern.binding}' is declared more than once`,
          });
        }
        bindings.add(pattern.binding);
      }
      if (isRecord(pattern) && pattern.where !== undefined) rejectQueryParameters(pattern.where, `${path}.when[${index}].where`, issues);
    });
  }

  if (value.condition !== undefined) {
    validateCondition(value.condition, `${path}.condition`, issues);
    rejectQueryParameters(value.condition, `${path}.condition`, issues);
  }
  if (!Array.isArray(value.actions) || value.actions.length === 0) {
    issues.push({ path: `${path}.actions`, code: "required", message: "At least one action is required" });
  } else {
    value.actions.forEach((action, index) => {
      validateAction(action, `${path}.actions[${index}]`, issues);
      if (isRecord(action) && action.kind === "inferFact") validateTemplateBindings(action.data, `${path}.actions[${index}].data`, bindings, issues);
    });
  }
  return true;
}

function collectDependencies(condition: unknown, negative = false): Array<{ type: string; negative: boolean }> {
  if (!isRecord(condition)) return [];
  if (condition.kind === "exists" || condition.kind === "notExists") {
    const pattern = condition.pattern;
    const ownNegative = condition.kind === "notExists";
    const nested = isRecord(pattern) ? collectDependencies(pattern.where, negative !== ownNegative) : [];
    return [...(isRecord(pattern) && typeof pattern.type === "string" ? [{ type: pattern.type, negative: negative !== ownNegative }] : []), ...nested];
  }
  if (condition.kind === "not") return collectDependencies(condition.condition, !negative);
  if ((condition.kind === "all" || condition.kind === "any") && Array.isArray(condition.conditions)) {
    return condition.conditions.flatMap((child) => collectDependencies(child, negative));
  }
  return [];
}

function exceedsDefinitionShapeLimit(value: unknown): "nodes" | "depth" | undefined {
  const pending: Array<{ value: unknown; depth: number }> = [{ value, depth: 0 }];
  let visited = 0;
  while (pending.length > 0) {
    const current = pending.pop()!;
    visited += 1;
    if (visited > MAX_DEFINITION_NODES) return "nodes";
    if (current.depth > MAX_DEFINITION_DEPTH) return "depth";
    if (Array.isArray(current.value)) {
      for (const child of current.value) pending.push({ value: child, depth: current.depth + 1 });
    } else if (isRecord(current.value)) {
      for (const child of Object.values(current.value)) pending.push({ value: child, depth: current.depth + 1 });
    }
  }
}

function hasPath(
  adjacency: Map<string, string[]>,
  from: string,
  to: string,
  budget: { visits: number },
): boolean | undefined {
  const pending = [from];
  const visited = new Set<string>();
  while (pending.length) {
    const current = pending.pop()!;
    if (current === to) return true;
    if (visited.has(current)) continue;
    visited.add(current);
    for (const next of adjacency.get(current) ?? []) {
      budget.visits += 1;
      if (budget.visits > MAX_VALIDATION_EDGE_VISITS) return undefined;
      pending.push(next);
    }
  }
  return false;
}

export function validateRuleSet(value: unknown): ValidationIssue[] {
  const issues: ValidationIssue[] = [];
  if (!isRecord(value)) {
    return [{ path: "", code: "invalid_type", message: "Expected a ruleset object" }];
  }
  const shapeLimit = exceedsDefinitionShapeLimit(value);
  if (shapeLimit) {
    return [{
      path: "",
      code: "invalid_value",
      message: shapeLimit === "nodes"
        ? `Ruleset definition exceeds the ${MAX_DEFINITION_NODES} node limit`
        : `Ruleset definition exceeds the depth limit of ${MAX_DEFINITION_DEPTH}`,
    }];
  }

  if (typeof value.id !== "string" || value.id.length === 0) {
    issues.push({ path: "id", code: "required", message: "Ruleset id is required" });
  }
  if (typeof value.version !== "number" || !Number.isInteger(value.version) || value.version < 1) {
    issues.push({ path: "version", code: "invalid_value", message: "Version must be a positive integer" });
  }
  if (value.operatorVersion !== "v1") {
    issues.push({
      path: "operatorVersion",
      code: "invalid_value",
      message: "Only operator version v1 is supported",
    });
  }
  if (value.hitPolicy !== undefined && value.hitPolicy !== "first" && value.hitPolicy !== "collect") {
    issues.push({
      path: "hitPolicy",
      code: "invalid_value",
      message: "Hit policy must be 'first' or 'collect'",
    });
  }
  if (value.queries !== undefined) {
    if (!Array.isArray(value.queries)) addTypeIssue(issues, "queries", "an array");
    else if (value.queries.length > MAX_QUERIES) {
      issues.push({ path: "queries", code: "invalid_value", message: `Ruleset may contain at most ${MAX_QUERIES} queries` });
    } else {
      const names = new Set<string>();
      value.queries.forEach((query, index) => {
        validateQuery(query, `queries[${index}]`, issues);
        if (isRecord(query) && typeof query.name === "string") {
          if (names.has(query.name)) issues.push({ path: `queries[${index}].name`, code: "duplicate", message: `Query '${query.name}' is duplicated` });
          names.add(query.name);
        }
      });
    }
  }

  if (!Array.isArray(value.rules)) {
    addTypeIssue(issues, "rules", "an array");
  } else if (value.rules.length > MAX_RULES) {
    issues.push({ path: "rules", code: "invalid_value", message: `Ruleset may contain at most ${MAX_RULES} rules` });
  } else {
    const ruleIds = new Set<string>();
    const edges: Array<{ from: string; to: string }> = [];
    const negativeEdges: Array<{ from: string; to: string; path: string }> = [];
    value.rules.forEach((rule, index) => {
      if (isRecord(rule) && Array.isArray(rule.when) && rule.when.length > MAX_PATTERNS_PER_RULE) {
        issues.push({ path: `rules[${index}].when`, code: "invalid_value", message: `A rule may contain at most ${MAX_PATTERNS_PER_RULE} patterns` });
        return;
      }
      if (validateRule(rule, `rules[${index}]`, issues) && typeof rule.id === "string") {
        if (ruleIds.has(rule.id)) issues.push({ path: `rules[${index}].id`, code: "duplicate", message: `Rule id '${rule.id}' is duplicated` });
        ruleIds.add(rule.id);
      }
      if (!isRecord(rule) || !Array.isArray(rule.when) || !Array.isArray(rule.actions)) return;
      const outputs = rule.actions.filter((action) => isRecord(action) && action.kind === "inferFact" && typeof action.type === "string").map((action) => (action as Record<string, unknown>).type as string);
      if (!outputs.length) return;
      const dependencies: Array<{ type: string; negative: boolean; path: string }> = [];
      rule.when.forEach((pattern, patternIndex) => {
        if (!isRecord(pattern) || typeof pattern.type !== "string") return;
        const path = `rules[${index}].when[${patternIndex}]`;
        dependencies.push({ type: pattern.type, negative: false, path });
        dependencies.push(...collectDependencies(pattern.where).map((dependency) => ({ ...dependency, path: `${path}.where` })));
      });
      if (rule.condition !== undefined) dependencies.push(...collectDependencies(rule.condition).map((dependency) => ({ ...dependency, path: `rules[${index}].condition` })));
      if (edges.length + dependencies.length * outputs.length > MAX_DEPENDENCY_EDGES) {
        issues.push({ path: `rules[${index}]`, code: "invalid_value", message: `Ruleset dependency graph exceeds the ${MAX_DEPENDENCY_EDGES} edge limit` });
        return;
      }
      for (const input of dependencies) for (const output of outputs) {
        const edge = { from: input.type, to: output };
        edges.push(edge);
        if (input.negative) negativeEdges.push({ ...edge, path: input.path });
      }
    });
    const adjacency = new Map<string, string[]>();
    for (const edge of edges) {
      const neighbors = adjacency.get(edge.from);
      if (neighbors) neighbors.push(edge.to);
      else adjacency.set(edge.from, [edge.to]);
    }
    const budget = { visits: 0 };
    for (const edge of negativeEdges) {
      const cyclic = hasPath(adjacency, edge.to, edge.from, budget);
      if (cyclic === undefined) {
        issues.push({ path: "rules", code: "invalid_value", message: "Ruleset dependency validation exceeded its work limit" });
        break;
      }
      if (cyclic) issues.push({ path: edge.path, code: "invalid_value", message: `Inference dependency cycle contains unstratified negation (${edge.from} -> ${edge.to})` });
    }
  }

  return issues;
}

export function assertValidRuleSet(value: unknown): asserts value is RuleSet {
  const issues = validateRuleSet(value);
  if (issues.length > 0) {
    throw new RuleValidationError(issues);
  }
}
