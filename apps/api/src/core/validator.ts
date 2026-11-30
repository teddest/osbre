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

const actionKinds = new Set(["emitCommand", "assertFact", "retractFact"]);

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
  } else if (value.kind === "assertFact") {
    if (typeof value.type !== "string" || value.type.length === 0) {
      issues.push({ path: `${path}.type`, code: "required", message: "Fact type is required" });
    }
    if (value.id !== undefined && (typeof value.id !== "string" || value.id.length === 0)) {
      issues.push({ path: `${path}.id`, code: "invalid_type", message: "Fact id must be a non-empty string" });
    }
    validateTemplate(value.data, `${path}.data`, issues);
  } else if (typeof value.binding !== "string" || value.binding.length === 0) {
    issues.push({ path: `${path}.binding`, code: "required", message: "Fact binding is required" });
  }

  return true;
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

  if (!Array.isArray(value.when)) {
    addTypeIssue(issues, `${path}.when`, "an array");
  } else {
    const bindings = new Set<string>();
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
    });
  }

  if (value.condition !== undefined) {
    validateCondition(value.condition, `${path}.condition`, issues);
  }
  if (!Array.isArray(value.actions) || value.actions.length === 0) {
    issues.push({ path: `${path}.actions`, code: "required", message: "At least one action is required" });
  } else {
    value.actions.forEach((action, index) => validateAction(action, `${path}.actions[${index}]`, issues));
  }
  return true;
}

export function validateRuleSet(value: unknown): ValidationIssue[] {
  const issues: ValidationIssue[] = [];
  if (!isRecord(value)) {
    return [{ path: "", code: "invalid_type", message: "Expected a ruleset object" }];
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
  if (!Array.isArray(value.rules)) {
    addTypeIssue(issues, "rules", "an array");
  } else {
    const ruleIds = new Set<string>();
    value.rules.forEach((rule, index) => {
      if (validateRule(rule, `rules[${index}]`, issues) && typeof rule.id === "string") {
        if (ruleIds.has(rule.id)) {
          issues.push({ path: `rules[${index}].id`, code: "duplicate", message: `Rule id '${rule.id}' is duplicated` });
        }
        ruleIds.add(rule.id);
      }
    });
  }

  return issues;
}

export function assertValidRuleSet(value: unknown): asserts value is RuleSet {
  const issues = validateRuleSet(value);
  if (issues.length > 0) {
    throw new RuleValidationError(issues);
  }
}
