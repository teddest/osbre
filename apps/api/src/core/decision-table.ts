import type {
  ComparisonOperator,
  DecisionTable,
  DecisionTableCell,
  RuleSet,
} from "./types.js";
import { assertValidRuleSet, validateRuleSet } from "./validator.js";

export interface DecisionTableValidationIssue {
  path: string;
  code: "invalid_type" | "required" | "invalid_value" | "duplicate";
  message: string;
}

export class DecisionTableValidationError extends Error {
  readonly code = "DECISION_TABLE_VALIDATION_FAILED" as const;

  constructor(readonly issues: DecisionTableValidationIssue[]) {
    super(`Decision table is invalid (${issues.length} issue${issues.length === 1 ? "" : "s"})`);
    this.name = "DecisionTableValidationError";
  }
}

const MAX_TABLE_NODES = 20_000;
const MAX_TABLE_DEPTH = 64;
const MAX_TABLE_ROWS = 500;
const MAX_TABLE_COLUMNS = 50;

const operators = new Set<ComparisonOperator>([
  "equals",
  "notEquals",
  "greaterThan",
  "greaterThanOrEqual",
  "lessThan",
  "lessThanOrEqual",
  "in",
  "contains",
]);

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isJsonValue(value: unknown): boolean {
  if (value === null || typeof value === "string" || typeof value === "boolean") return true;
  if (typeof value === "number") return Number.isFinite(value);
  if (Array.isArray(value)) return value.every(isJsonValue);
  return isRecord(value) && Object.values(value).every(isJsonValue);
}

function isTemplateValue(value: unknown): boolean {
  if (isRecord(value) && Object.keys(value).length === 1 && typeof value.$path === "string") {
    return value.$path.length > 0;
  }
  if (Array.isArray(value)) return value.every(isTemplateValue);
  if (isRecord(value)) return Object.values(value).every(isTemplateValue);
  return isJsonValue(value);
}

function requiredString(value: unknown): value is string {
  return typeof value === "string" && value.trim().length > 0;
}

function validateColumn(value: unknown, path: string, issues: DecisionTableValidationIssue[]): value is DecisionTable["columns"][number] {
  if (!isRecord(value)) {
    issues.push({ path, code: "invalid_type", message: "Expected a decision table input column" });
    return false;
  }
  if (!requiredString(value.id)) issues.push({ path: `${path}.id`, code: "required", message: "Column id is required" });
  if (!requiredString(value.path)) issues.push({ path: `${path}.path`, code: "required", message: "Input path is required" });
  if (typeof value.operator !== "string" || !operators.has(value.operator as ComparisonOperator)) {
    issues.push({ path: `${path}.operator`, code: "invalid_value", message: "Unsupported comparison operator" });
  }
  return true;
}

function isWildcard(value: unknown): boolean {
  return isRecord(value) && Object.keys(value).length === 1 && value.kind === "any";
}

function validateCell(value: unknown, path: string, issues: DecisionTableValidationIssue[]): value is DecisionTableCell {
  if (isWildcard(value) || isJsonValue(value)) return true;
  issues.push({ path, code: "invalid_type", message: "Expected a JSON value or { kind: 'any' } wildcard" });
  return false;
}

function validateRow(
  value: unknown,
  columnCount: number,
  path: string,
  issues: DecisionTableValidationIssue[],
): value is DecisionTable["rows"][number] {
  if (!isRecord(value)) {
    issues.push({ path, code: "invalid_type", message: "Expected a decision table row" });
    return false;
  }
  if (!requiredString(value.id)) issues.push({ path: `${path}.id`, code: "required", message: "Row id is required" });
  if (!Array.isArray(value.cells)) {
    issues.push({ path: `${path}.cells`, code: "invalid_type", message: "Expected an array of input cells" });
  } else {
    if (value.cells.length !== columnCount) {
      issues.push({ path: `${path}.cells`, code: "invalid_value", message: `Expected ${columnCount} cells` });
    }
    value.cells.forEach((cell, cellIndex) => validateCell(cell, `${path}.cells[${cellIndex}]`, issues));
  }
  if (!requiredString(value.commandType)) {
    issues.push({ path: `${path}.commandType`, code: "required", message: "Command type is required" });
  }
  if (!isRecord(value.payload)) {
    issues.push({ path: `${path}.payload`, code: "invalid_type", message: "Expected a command payload object" });
  } else if (!isTemplateValue(value.payload)) {
    issues.push({ path: `${path}.payload`, code: "invalid_type", message: "Payload must contain JSON values or path templates" });
  }
  return true;
}

export function validateDecisionTable(value: unknown): DecisionTableValidationIssue[] {
  const issues: DecisionTableValidationIssue[] = [];
  if (!isRecord(value)) {
    return [{ path: "", code: "invalid_type", message: "Expected a decision table object" }];
  }
  const pending: Array<{ value: unknown; depth: number }> = [{ value, depth: 0 }];
  let nodes = 0;
  while (pending.length > 0) {
    const current = pending.pop()!;
    nodes += 1;
    if (nodes > MAX_TABLE_NODES) {
      return [{ path: "", code: "invalid_value", message: `Decision table exceeds the ${MAX_TABLE_NODES} node limit` }];
    }
    if (current.depth > MAX_TABLE_DEPTH) {
      return [{ path: "", code: "invalid_value", message: `Decision table exceeds the depth limit of ${MAX_TABLE_DEPTH}` }];
    }
    if (Array.isArray(current.value)) {
      for (const child of current.value) pending.push({ value: child, depth: current.depth + 1 });
    } else if (isRecord(current.value)) {
      for (const child of Object.values(current.value)) pending.push({ value: child, depth: current.depth + 1 });
    }
  }

  if (value.kind !== "decisionTable") issues.push({ path: "kind", code: "invalid_value", message: "Expected kind 'decisionTable'" });
  if (!requiredString(value.id)) issues.push({ path: "id", code: "required", message: "Decision table id is required" });
  if (typeof value.version !== "number" || !Number.isInteger(value.version) || value.version < 1) {
    issues.push({ path: "version", code: "invalid_value", message: "Version must be a positive integer" });
  }
  if (value.operatorVersion !== "v1") {
    issues.push({ path: "operatorVersion", code: "invalid_value", message: "Only operator version v1 is supported" });
  }
  if (value.hitPolicy !== "first" && value.hitPolicy !== "collect") {
    issues.push({ path: "hitPolicy", code: "invalid_value", message: "Hit policy must be 'first' or 'collect'" });
  }
  if (!requiredString(value.factType)) issues.push({ path: "factType", code: "required", message: "Fact type is required" });
  if (!requiredString(value.binding)) issues.push({ path: "binding", code: "required", message: "Fact binding is required" });

  let columns: unknown[] = [];
  if (!Array.isArray(value.columns)) {
    issues.push({ path: "columns", code: "invalid_type", message: "Expected an array of input columns" });
  } else {
    columns = value.columns;
    if (columns.length === 0) issues.push({ path: "columns", code: "required", message: "At least one input column is required" });
    if (columns.length > MAX_TABLE_COLUMNS) issues.push({ path: "columns", code: "invalid_value", message: `Decision table may contain at most ${MAX_TABLE_COLUMNS} columns` });
    const columnIds = new Set<string>();
    columns.forEach((column, index) => {
      if (validateColumn(column, `columns[${index}]`, issues) && isRecord(column) && typeof column.id === "string") {
        if (columnIds.has(column.id)) issues.push({ path: `columns[${index}].id`, code: "duplicate", message: `Column id '${column.id}' is duplicated` });
        columnIds.add(column.id);
      }
    });
  }

  if (!Array.isArray(value.rows)) {
    issues.push({ path: "rows", code: "invalid_type", message: "Expected an array of decision rows" });
  } else {
    if (value.rows.length === 0) issues.push({ path: "rows", code: "required", message: "At least one decision row is required" });
    if (value.rows.length > MAX_TABLE_ROWS) issues.push({ path: "rows", code: "invalid_value", message: `Decision table may contain at most ${MAX_TABLE_ROWS} rows` });
    const rowIds = new Set<string>();
    value.rows.forEach((row, index) => {
      if (validateRow(row, columns.length, `rows[${index}]`, issues) && isRecord(row) && typeof row.id === "string") {
        if (rowIds.has(row.id)) issues.push({ path: `rows[${index}].id`, code: "duplicate", message: `Row id '${row.id}' is duplicated` });
        rowIds.add(row.id);
      }
    });
  }
  return issues;
}

export function isDecisionTableDefinition(value: unknown): value is DecisionTable {
  return isRecord(value) && value.kind === "decisionTable";
}

export function validateRuleDefinition(value: unknown): DecisionTableValidationIssue[] | ReturnType<typeof validateRuleSet> {
  return isDecisionTableDefinition(value) ? validateDecisionTable(value) : validateRuleSet(value);
}

export function assertValidRuleDefinition(value: unknown): asserts value is RuleSet | DecisionTable {
  if (isDecisionTableDefinition(value)) {
    const issues = validateDecisionTable(value);
    if (issues.length > 0) throw new DecisionTableValidationError(issues);
    return;
  }
  assertValidRuleSet(value);
}

export function toExecutableRuleSet(value: unknown): RuleSet {
  if (isDecisionTableDefinition(value)) return compileDecisionTable(value);
  assertValidRuleSet(value);
  return value;
}

export function compileDecisionTable(value: unknown): RuleSet {
  const issues = validateDecisionTable(value);
  if (issues.length > 0) throw new DecisionTableValidationError(issues);

  const table = value as DecisionTable;
  const rules = table.rows.map((row, rowIndex) => {
    const conditions = row.cells.flatMap((cell, columnIndex) => {
      if (isWildcard(cell)) return [];
      const column = table.columns[columnIndex]!;
      return [{
        kind: "compare" as const,
        operator: column.operator,
        left: { kind: "path" as const, binding: table.binding, path: column.path },
        right: { kind: "literal" as const, value: cell },
      }];
    });

    return {
      id: row.id,
      priority: table.rows.length - rowIndex,
      when: [{ type: table.factType, binding: table.binding }],
      ...(conditions.length === 0 ? {} : { condition: { kind: "all" as const, conditions } }),
      actions: [{ kind: "emitCommand" as const, type: row.commandType, payload: row.payload }],
    };
  });
  const ruleSet: RuleSet = {
    id: table.id,
    version: table.version,
    operatorVersion: table.operatorVersion,
    hitPolicy: table.hitPolicy,
    rules,
  };
  assertValidRuleSet(ruleSet);
  return ruleSet;
}
