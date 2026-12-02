import type {
  Action,
  Command,
  ComparisonOperator,
  Condition,
  EvaluationLimits,
  EvaluationMetrics,
  EvaluationRequest,
  EvaluationResult,
  Fact,
  FactPattern,
  JsonObject,
  JsonValue,
  QueryRequest,
  QueryResult,
  Rule,
  RuleQuery,
  RuleSet,
  TemplateObject,
  TemplateValue,
  TraceEvent,
  ValueExpression,
} from "./types.js";
import { assertValidRuleSet } from "./validator.js";

interface Bindings { [binding: string]: Fact }
interface Activation { rule: Rule; bindings: Bindings; key: string; factIds: string[] }

const defaultLimits: EvaluationLimits = { maxFirings: 1_000, maxDerivedFacts: 1_000, maxQueryRows: 1_000 };
const hardLimits: EvaluationLimits = { maxFirings: 1_000, maxDerivedFacts: 1_000, maxQueryRows: 1_000 };
export const MAX_INPUT_FACTS = 10_000;
const MAX_EVALUATION_WORK = 50_000;

interface EvaluationWorkBudget { remaining: number; exceeded: boolean }

function consumeWork(budget: EvaluationWorkBudget): boolean {
  if (budget.remaining <= 0) {
    budget.exceeded = true;
    return false;
  }
  budget.remaining -= 1;
  return true;
}

export class EvaluationInputLimitError extends Error {
  readonly code = "EVALUATION_INPUT_LIMIT" as const;
  constructor() { super(`Evaluation may contain at most ${MAX_INPUT_FACTS} input facts`); this.name = "EvaluationInputLimitError"; }
}

export class QueryValidationError extends Error {
  readonly code = "INVALID_QUERY_REQUEST" as const;
  constructor(message: string) { super(message); this.name = "QueryValidationError"; }
}

export class EvaluationRuntimeError extends Error {
  readonly code = "INFERRED_FACT_RETRACTION" as const;
  constructor() { super("Logically inferred facts cannot be directly retracted"); this.name = "EvaluationRuntimeError"; }
}

function clone<T>(value: T): T { return JSON.parse(JSON.stringify(value)) as T; }
function isRecord(value: unknown): value is Record<string, unknown> { return typeof value === "object" && value !== null && !Array.isArray(value); }
function canonical(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonical).join(",")}]`;
  if (isRecord(value)) return `{${Object.keys(value).sort().map((key) => `${JSON.stringify(key)}:${canonical(value[key])}`).join(",")}}`;
  return JSON.stringify(value);
}
function deepEqual(left: unknown, right: unknown): boolean { return canonical(left) === canonical(right); }
function readPath(value: unknown, path: string): unknown {
  if (!path) return value;
  return path.split(".").reduce<unknown>((current, segment) => {
    if (current === null || current === undefined) return undefined;
    if (Array.isArray(current) && /^\d+$/.test(segment)) return current[Number(segment)];
    if (isRecord(current)) return current[segment];
    return undefined;
  }, value);
}
function evaluateValue(expression: ValueExpression, bindings: Bindings, parameters: Record<string, JsonValue> = {}): unknown {
  if (expression.kind === "literal") return expression.value;
  if (expression.kind === "parameter") return parameters[expression.name];
  const fact = bindings[expression.binding];
  return fact === undefined ? undefined : readPath(fact.data, expression.path);
}
function compareValues(operator: ComparisonOperator, left: unknown, right: unknown): boolean {
  switch (operator) {
    case "equals": return deepEqual(left, right);
    case "notEquals": return !deepEqual(left, right);
    case "greaterThan": return typeof left === "number" && typeof right === "number" && left > right;
    case "greaterThanOrEqual": return typeof left === "number" && typeof right === "number" && left >= right;
    case "lessThan": return typeof left === "number" && typeof right === "number" && left < right;
    case "lessThanOrEqual": return typeof left === "number" && typeof right === "number" && left <= right;
    case "in": return Array.isArray(right) && right.some((item) => deepEqual(item, left));
    case "contains": return typeof right === "string" && typeof left === "string" ? right.includes(left) : Array.isArray(right) && right.some((item) => deepEqual(item, left));
  }
}
function usedFactIds(bindings: Bindings): Set<string> { return new Set(Object.values(bindings).map((fact) => fact.id)); }
function matchingPattern(
  pattern: FactPattern,
  base: Bindings,
  facts: Fact[],
  excludeUsedFacts: boolean,
  parameters: Record<string, JsonValue>,
  budget: EvaluationWorkBudget,
): Bindings[] {
  const matches: Bindings[] = [];
  const used = usedFactIds(base);
  for (const fact of facts) {
    if (!consumeWork(budget)) break;
    if (fact.type !== pattern.type || (excludeUsedFacts && used.has(fact.id))) continue;
    const bindings = { ...base, [pattern.binding]: fact };
    if (pattern.where === undefined || evaluateCondition(pattern.where, bindings, facts, parameters, budget)) matches.push(bindings);
    if (budget.exceeded) break;
  }
  return matches;
}
function evaluateCondition(
  condition: Condition,
  bindings: Bindings,
  facts: Fact[],
  parameters: Record<string, JsonValue>,
  budget: EvaluationWorkBudget,
): boolean {
  switch (condition.kind) {
    case "compare": return compareValues(condition.operator, evaluateValue(condition.left, bindings, parameters), evaluateValue(condition.right, bindings, parameters));
    case "all": return condition.conditions.every((item) => evaluateCondition(item, bindings, facts, parameters, budget));
    case "any": return condition.conditions.some((item) => evaluateCondition(item, bindings, facts, parameters, budget));
    case "not": return !evaluateCondition(condition.condition, bindings, facts, parameters, budget);
    case "exists": return matchingPattern(condition.pattern, bindings, facts, false, parameters, budget).length > 0;
    case "notExists": return matchingPattern(condition.pattern, bindings, facts, false, parameters, budget).length === 0;
  }
}
function matchingEnvironments(rule: Rule, facts: Fact[], budget: EvaluationWorkBudget): Bindings[] {
  let environments: Bindings[] = [{}];
  for (const pattern of rule.when) {
    const next: Bindings[] = [];
    for (const environment of environments) {
      next.push(...matchingPattern(pattern, environment, facts, true, {}, budget));
      if (budget.exceeded) return [];
    }
    environments = next;
    if (!environments.length) return [];
  }
  if (rule.condition === undefined) return environments;
  return environments.filter((environment) => evaluateCondition(rule.condition!, environment, facts, {}, budget));
}
function activationKey(rule: Rule, bindings: Bindings): string {
  const bindingKey = Object.entries(bindings).sort(([a], [b]) => a.localeCompare(b)).map(([name, fact]) => [name, fact.id]);
  return JSON.stringify([rule.id, bindingKey]);
}
function findActivations(ruleset: RuleSet, facts: Fact[], budget: EvaluationWorkBudget): Activation[] {
  const activations: Activation[] = [];
  for (const rule of ruleset.rules) {
    const environments = matchingEnvironments(rule, facts, budget);
    for (const bindings of environments) {
      activations.push({ rule, bindings, key: activationKey(rule, bindings), factIds: Object.values(bindings).map((fact) => fact.id) });
    }
    if (budget.exceeded) break;
  }
  return activations.sort((a, b) => b.rule.priority - a.rule.priority || a.rule.id.localeCompare(b.rule.id) || a.key.localeCompare(b.key));
}
function resolveTemplateValue(value: TemplateValue, bindings: Bindings): JsonValue {
  if (isRecord(value) && Object.keys(value).length === 1 && typeof value.$path === "string") {
    const separator = value.$path.indexOf(".");
    const binding = separator === -1 ? value.$path : value.$path.slice(0, separator);
    const path = separator === -1 ? "" : value.$path.slice(separator + 1);
    const fact = bindings[binding];
    const resolved = fact === undefined ? undefined : readPath(fact.data, path);
    return resolved === undefined ? null : clone(resolved as JsonValue);
  }
  if (Array.isArray(value)) return value.map((item) => resolveTemplateValue(item, bindings));
  if (isRecord(value)) return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, resolveTemplateValue(item as TemplateValue, bindings)])) as JsonObject;
  return value as JsonValue;
}
function resolveTemplate(value: TemplateObject, bindings: Bindings): JsonObject { return resolveTemplateValue(value, bindings) as JsonObject; }
function stableFactId(signature: string): string { return `inferred:${encodeURIComponent(signature)}`; }
function createTrace(mode: EvaluationRequest["traceMode"]): { events: TraceEvent[]; add: (event: Omit<TraceEvent, "sequence">, summary?: boolean) => void } {
  const events: TraceEvent[] = [];
  return { events, add(event, summary = false) { if (mode === "none" || (mode === "summary" && !summary)) return; events.push({ sequence: events.length + 1, ...event }); } };
}
function invalidLimit(value: number | undefined): boolean { return value !== undefined && (!Number.isInteger(value) || value < 0); }
function validateQueryRequests(definitions: RuleQuery[], requests: QueryRequest[]): Map<string, QueryRequest> {
  const available = new Map(definitions.map((query) => [query.name, query]));
  const selected = new Map<string, QueryRequest>();
  for (const request of requests) {
    if (!isRecord(request) || typeof request.name !== "string" || request.name.length === 0) throw new QueryValidationError("Each query request requires a name");
    const definition = available.get(request.name);
    if (!definition) throw new QueryValidationError(`Unknown query '${request.name}'`);
    if (selected.has(request.name)) throw new QueryValidationError(`Query '${request.name}' was requested more than once`);
    const parameters = request.parameters ?? {};
    if (!isRecord(parameters)) throw new QueryValidationError(`Parameters for query '${request.name}' must be a JSON object`);
    const allowed = new Set(definition.parameters);
    for (const parameter of definition.parameters) {
      if (!Object.hasOwn(parameters, parameter)) throw new QueryValidationError(`Query '${request.name}' requires parameter '${parameter}'`);
    }
    for (const parameter of Object.keys(parameters)) {
      if (!allowed.has(parameter)) throw new QueryValidationError(`Query '${request.name}' does not declare parameter '${parameter}'`);
    }
    selected.set(request.name, { name: request.name, parameters: parameters as Record<string, JsonValue> });
  }
  return selected;
}
function queryRows(query: RuleQuery, parameters: Record<string, JsonValue>, facts: Fact[], limit: number, budget: EvaluationWorkBudget): QueryResult {
  const unique = new Map<string, Bindings>();
  const visit = (patternIndex: number, bindings: Bindings): void => {
    if (unique.size > limit) return;
    if (patternIndex === query.when.length) {
      if (query.condition && !evaluateCondition(query.condition, bindings, facts, parameters, budget)) return;
      const key = JSON.stringify(Object.entries(bindings).sort(([a], [b]) => a.localeCompare(b)).map(([name, fact]) => [name, fact.id]));
      unique.set(key, bindings);
      return;
    }
    const pattern = query.when[patternIndex]!;
    const used = usedFactIds(bindings);
    for (const fact of facts) {
      if (!consumeWork(budget)) return;
      if (fact.type !== pattern.type || used.has(fact.id)) continue;
      const next = { ...bindings, [pattern.binding]: fact };
      if (pattern.where === undefined || evaluateCondition(pattern.where, next, facts, parameters, budget)) visit(patternIndex + 1, next);
      if (unique.size > limit || budget.exceeded) return;
    }
  };
  visit(0, {});
  const ordered = [...unique.entries()].sort(([a], [b]) => a.localeCompare(b));
  if (ordered.length > limit || budget.exceeded) return { name: query.name, status: "limited", rows: [] };
  return { name: query.name, status: "completed", rows: ordered.map(([, bindings]) => ({ bindings })) };
}

export function evaluate(request: EvaluationRequest): EvaluationResult {
  assertValidRuleSet(request.ruleset);
  if (request.facts.length > MAX_INPUT_FACTS) throw new EvaluationInputLimitError();
  const requestedLimits = { ...defaultLimits, ...request.limits };
  if (invalidLimit(requestedLimits.maxFirings) || invalidLimit(requestedLimits.maxDerivedFacts) || invalidLimit(requestedLimits.maxQueryRows)) throw new RangeError("Evaluation limits must be non-negative integers");
  const limits = {
    maxFirings: Math.min(requestedLimits.maxFirings, hardLimits.maxFirings),
    maxDerivedFacts: Math.min(requestedLimits.maxDerivedFacts, hardLimits.maxDerivedFacts),
    maxQueryRows: Math.min(requestedLimits.maxQueryRows, hardLimits.maxQueryRows),
  };
  const workBudget: EvaluationWorkBudget = { remaining: MAX_EVALUATION_WORK, exceeded: false };
  const queryRequests = validateQueryRequests(request.ruleset.queries ?? [], request.queries ?? []);
  let facts = clone(request.facts);
  const assertedIds = new Set(facts.map((fact) => fact.id));
  const inferredFacts = new Map<string, Fact>();
  const inferenceSupports = new Map<string, Set<string>>();
  const commands: Command[] = [];
  const fired = new Set<string>();
  const trace = createTrace(request.traceMode ?? "full");
  const metrics: EvaluationMetrics = { activationCount: 0, firedRuleCount: 0, actionCount: 0, inputFactCount: facts.length, derivedFactCount: 0, retractedFactCount: 0, inferredFactCount: 0 };
  let derivedSequence = 0;
  let status: EvaluationResult["status"] = "completed";
  let terminationReason: EvaluationResult["terminationReason"] = "quiescence";
  let error: EvaluationResult["error"];

  trace.add({ type: "evaluationStarted", details: { rulesetId: request.ruleset.id, version: request.ruleset.version } }, true);
  for (const fact of facts) trace.add({ type: "factAsserted", factIds: [fact.id], details: { factType: fact.type } });

  // Rebuild the grounded logical closure from asserted facts. Rebuilding from roots
  // prevents a cycle of inferred facts from keeping itself alive.
  const reconcileInference = (): void => {
    const roots = facts.filter((fact) => !inferredFacts.has(fact.id));
    const grounded = new Map(roots.map((fact) => [fact.id, fact]));
    const candidates = new Map<string, { fact: Fact; supports: Set<string>; ruleId: string; factIds: string[] }>();
    let changed = true;
    while (changed && status === "completed") {
      changed = false;
      const working = [...grounded.values()];
      for (const activation of findActivations(request.ruleset, working, workBudget)) {
        for (const action of activation.rule.actions) {
          if (action.kind !== "inferFact") continue;
          const data = resolveTemplate(action.data, activation.bindings);
          if (roots.some((root) => root.type === action.type && canonical(root.data) === canonical(data))) continue;
          const signature = canonical([action.type, data]);
          const id = stableFactId(signature);
          const fact = { id, type: action.type, data };
          const candidate = candidates.get(signature) ?? { fact, supports: new Set<string>(), ruleId: activation.rule.id, factIds: activation.factIds };
          candidate.supports.add(activation.key);
          candidates.set(signature, candidate);
          if (!grounded.has(id) && !roots.some((root) => root.id === id)) {
            if (metrics.derivedFactCount + (grounded.size - roots.length) >= limits.maxDerivedFacts) {
              status = "limited";
              terminationReason = "safety_limit";
              error = { code: "EVALUATION_LIMIT", message: "Maximum derived fact limit exceeded" };
              break;
            }
            grounded.set(id, fact);
            changed = true;
          }
        }
        if (status === "limited" || workBudget.exceeded) break;
      }
    }
    if (status === "limited" || workBudget.exceeded) {
      status = "limited";
      terminationReason = "safety_limit";
      error = { code: "EVALUATION_LIMIT", message: "Maximum evaluation work limit exceeded" };
      return;
    }
    const next = new Map<string, Fact>();
    const nextSupports = new Map<string, Set<string>>();
    for (const candidate of candidates.values()) {
      if (grounded.has(candidate.fact.id) && !assertedIds.has(candidate.fact.id)) {
        next.set(candidate.fact.id, candidate.fact);
        nextSupports.set(candidate.fact.id, candidate.supports);
      }
    }
    for (const [id, previous] of inferredFacts) {
      const supports = nextSupports.get(id) ?? new Set<string>();
      for (const support of inferenceSupports.get(id) ?? []) {
        if (!supports.has(support)) trace.add({ type: "inferenceSupportWithdrawn", factIds: [id], details: { activation: support, remainingSupports: supports.size } });
      }
      if (!next.has(id)) trace.add({ type: "inferredFactRetracted", factIds: [id], details: { factType: previous.type } });
    }
    for (const [id, fact] of next) {
      const before = inferredFacts.get(id);
      const beforeSupports = inferenceSupports.get(id) ?? new Set<string>();
      for (const support of nextSupports.get(id) ?? []) {
        if (!beforeSupports.has(support)) {
          const activation = findActivations(request.ruleset, [...grounded.values()], workBudget).find((candidate) => candidate.key === support);
          trace.add({ type: "inferenceSupported", ruleId: activation?.rule.id, factIds: [id], details: { activation: support, supportingFactIds: activation?.factIds ?? [] } });
        }
      }
      if (!before) trace.add({ type: "factDerived", ruleId: candidates.get(canonical([fact.type, fact.data]))?.ruleId, factIds: [id], details: { factType: fact.type, inferred: true } });
    }
    inferredFacts.clear(); next.forEach((fact, id) => inferredFacts.set(id, fact));
    inferenceSupports.clear(); nextSupports.forEach((supports, id) => inferenceSupports.set(id, supports));
    facts = [...roots, ...inferredFacts.values()];
    metrics.inferredFactCount = inferredFacts.size;
  };

  const isLimited = (): boolean => status === "limited";
  while (true) {
    reconcileInference();
    if (isLimited()) break;
    const activations = findActivations(request.ruleset, facts, workBudget);
    if (workBudget.exceeded) {
      status = "limited"; terminationReason = "safety_limit"; error = { code: "EVALUATION_LIMIT", message: "Maximum evaluation work limit exceeded" }; break;
    }
    metrics.activationCount += activations.filter((candidate) => !fired.has(candidate.key)).length;
    const activation = activations.find((candidate) => !fired.has(candidate.key));
    if (activation === undefined) break;
    if (metrics.firedRuleCount >= limits.maxFirings) {
      status = "limited"; terminationReason = "safety_limit"; error = { code: "EVALUATION_LIMIT", message: "Maximum rule firing limit exceeded" }; break;
    }
    fired.add(activation.key); metrics.firedRuleCount += 1;
    trace.add({ type: "activationCreated", ruleId: activation.rule.id, factIds: activation.factIds, details: { priority: activation.rule.priority } });
    trace.add({ type: "activationFired", ruleId: activation.rule.id, factIds: activation.factIds }, true);
    for (const action of activation.rule.actions) {
      if (action.kind === "emitCommand") {
        commands.push({ type: action.type, payload: resolveTemplate(action.payload, activation.bindings), ruleId: activation.rule.id, factIds: activation.factIds });
        metrics.actionCount += 1;
        trace.add({ type: "commandEmitted", ruleId: activation.rule.id, factIds: activation.factIds, details: { commandType: action.type } }, true);
      } else if (action.kind === "assertFact") {
        const id = action.id ?? `${activation.rule.id}:derived:${derivedSequence + 1}`;
        if (facts.some((fact) => fact.id === id)) { metrics.actionCount += 1; continue; }
        if (metrics.derivedFactCount >= limits.maxDerivedFacts) {
          status = "limited"; terminationReason = "safety_limit"; error = { code: "EVALUATION_LIMIT", message: "Maximum derived fact limit exceeded" }; break;
        }
        derivedSequence += 1;
        const fact = { id, type: action.type, data: resolveTemplate(action.data, activation.bindings) };
        facts.push(fact); assertedIds.add(id); metrics.derivedFactCount += 1; metrics.actionCount += 1;
        trace.add({ type: "factDerived", ruleId: activation.rule.id, factIds: [id], details: { factType: fact.type } });
      } else if (action.kind === "retractFact") {
        const fact = activation.bindings[action.binding];
        if (fact && inferredFacts.has(fact.id)) throw new EvaluationRuntimeError();
        const index = fact ? facts.findIndex((candidate) => candidate.id === fact.id) : -1;
        if (index !== -1) { facts.splice(index, 1); assertedIds.delete(fact!.id); metrics.retractedFactCount += 1; trace.add({ type: "factRetracted", ruleId: activation.rule.id, factIds: [fact!.id] }); }
        metrics.actionCount += 1;
      } else {
        metrics.actionCount += 1;
      }
    }
    if (status === "limited" || request.ruleset.hitPolicy === "first") break;
  }
  reconcileInference();

  const queryDefinitions = new Map((request.ruleset.queries ?? []).map((query) => [query.name, query]));
  const queryResults: QueryResult[] = [...queryRequests.entries()].map(([name, requested]) => {
    if (status !== "completed") return { name, status: "incomplete", rows: [] };
    const definition = queryDefinitions.get(name)!;
    return queryRows(definition, requested.parameters ?? {}, facts, limits.maxQueryRows, workBudget);
  });
  for (const result of queryResults) trace.add({ type: "queryCompleted", details: { query: result.name, status: result.status, rowCount: result.rows.length } }, true);
  if (workBudget.exceeded) {
    status = "limited";
    terminationReason = "safety_limit";
    error = { code: "EVALUATION_LIMIT", message: "Maximum evaluation work limit exceeded" };
  } else if (queryResults.some((result) => result.status === "limited")) {
    error = { code: "QUERY_RESULT_LIMIT", message: "Maximum query result row limit exceeded" };
  }

  trace.add({ type: "evaluationTerminated", details: { status, reason: terminationReason } }, true);
  return {
    evaluationId: request.evaluationId, rulesetId: request.ruleset.id, rulesetVersion: request.ruleset.version,
    strategy: "reference", status, terminationReason, facts, commands, metrics, trace: trace.events, queryResults,
    ...(error === undefined ? {} : { error }),
  };
}
