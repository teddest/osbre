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
  Rule,
  RuleSet,
  TemplateObject,
  TemplateValue,
  TraceEvent,
  ValueExpression,
} from "./types.js";
import { assertValidRuleSet } from "./validator.js";

interface Bindings {
  [binding: string]: Fact;
}

interface Activation {
  rule: Rule;
  bindings: Bindings;
  key: string;
  factIds: string[];
}

const defaultLimits: EvaluationLimits = {
  maxFirings: 1_000,
  maxDerivedFacts: 1_000,
};

function clone<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function deepEqual(left: unknown, right: unknown): boolean {
  return JSON.stringify(left) === JSON.stringify(right);
}

function readPath(value: unknown, path: string): unknown {
  if (path.length === 0) {
    return value;
  }

  return path.split(".").reduce<unknown>((current, segment) => {
    if (current === null || current === undefined) {
      return undefined;
    }
    if (Array.isArray(current) && /^\d+$/.test(segment)) {
      return current[Number(segment)];
    }
    if (isRecord(current)) {
      return current[segment];
    }
    return undefined;
  }, value);
}

function evaluateValue(expression: ValueExpression, bindings: Bindings): unknown {
  if (expression.kind === "literal") {
    return expression.value;
  }

  const fact = bindings[expression.binding];
  return fact === undefined ? undefined : readPath(fact.data, expression.path);
}

function compareValues(operator: ComparisonOperator, left: unknown, right: unknown): boolean {
  switch (operator) {
    case "equals":
      return deepEqual(left, right);
    case "notEquals":
      return !deepEqual(left, right);
    case "greaterThan":
      return typeof left === "number" && typeof right === "number" && left > right;
    case "greaterThanOrEqual":
      return typeof left === "number" && typeof right === "number" && left >= right;
    case "lessThan":
      return typeof left === "number" && typeof right === "number" && left < right;
    case "lessThanOrEqual":
      return typeof left === "number" && typeof right === "number" && left <= right;
    case "in":
      return Array.isArray(right) && right.some((item) => deepEqual(item, left));
    case "contains":
      return typeof right === "string" && typeof left === "string"
        ? right.includes(left)
        : Array.isArray(right) && right.some((item) => deepEqual(item, left));
  }

  /* c8 ignore next */
  return false;
}

function usedFactIds(bindings: Bindings): Set<string> {
  return new Set(Object.values(bindings).map((fact) => fact.id));
}

function matchingPattern(pattern: FactPattern, base: Bindings, facts: Fact[], excludeUsedFacts: boolean): Bindings[] {
  const matches: Bindings[] = [];
  const used = usedFactIds(base);

  for (const fact of facts) {
    if (fact.type !== pattern.type || (excludeUsedFacts && used.has(fact.id))) {
      continue;
    }

    const bindings = { ...base, [pattern.binding]: fact };
    if (pattern.where === undefined || evaluateCondition(pattern.where, bindings, facts)) {
      matches.push(bindings);
    }
  }

  return matches;
}

function evaluateCondition(condition: Condition, bindings: Bindings, facts: Fact[]): boolean {
  switch (condition.kind) {
    case "compare":
      return compareValues(
        condition.operator,
        evaluateValue(condition.left, bindings),
        evaluateValue(condition.right, bindings),
      );
    case "all":
      return condition.conditions.every((item) => evaluateCondition(item, bindings, facts));
    case "any":
      return condition.conditions.some((item) => evaluateCondition(item, bindings, facts));
    case "not":
      return !evaluateCondition(condition.condition, bindings, facts);
    case "exists":
      return matchingPattern(condition.pattern, bindings, facts, false).length > 0;
    case "notExists":
      return matchingPattern(condition.pattern, bindings, facts, false).length === 0;
  }
}

function matchingEnvironments(rule: Rule, facts: Fact[]): Bindings[] {
  let environments: Bindings[] = [{}];

  for (const pattern of rule.when) {
    environments = environments.flatMap((environment) => matchingPattern(pattern, environment, facts, true));
    if (environments.length === 0) {
      return [];
    }
  }

  return rule.condition === undefined
    ? environments
    : environments.filter((environment) => evaluateCondition(rule.condition!, environment, facts));
}

function activationKey(rule: Rule, bindings: Bindings): string {
  const bindingKey = Object.entries(bindings)
    .sort(([left], [right]) => left.localeCompare(right))
    .map(([name, fact]) => `${name}=${fact.id}`)
    .join(",");
  return `${rule.id}|${bindingKey}`;
}

function findActivations(ruleset: RuleSet, facts: Fact[]): Activation[] {
  return ruleset.rules
    .flatMap((rule) => matchingEnvironments(rule, facts).map((bindings) => ({
      rule,
      bindings,
      key: activationKey(rule, bindings),
      factIds: Object.values(bindings).map((fact) => fact.id),
    })))
    .sort((left, right) =>
      right.rule.priority - left.rule.priority
      || left.rule.id.localeCompare(right.rule.id)
      || left.key.localeCompare(right.key));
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

  if (Array.isArray(value)) {
    return value.map((item) => resolveTemplateValue(item, bindings));
  }

  if (isRecord(value)) {
    return Object.fromEntries(
      Object.entries(value).map(([key, item]) => [key, resolveTemplateValue(item as TemplateValue, bindings)]),
    ) as JsonObject;
  }

  return value as JsonValue;
}

function resolveTemplate(value: TemplateObject, bindings: Bindings): JsonObject {
  return resolveTemplateValue(value, bindings) as JsonObject;
}

function createTrace(mode: EvaluationRequest["traceMode"]): {
  events: TraceEvent[];
  add: (event: Omit<TraceEvent, "sequence">, summary?: boolean) => void;
} {
  const events: TraceEvent[] = [];
  return {
    events,
    add(event, summary = false) {
      if (mode === "none" || (mode === "summary" && !summary)) {
        return;
      }
      events.push({ sequence: events.length + 1, ...event });
    },
  };
}

function invalidLimit(value: number | undefined): boolean {
  return value !== undefined && (!Number.isInteger(value) || value < 0);
}

export function evaluate(request: EvaluationRequest): EvaluationResult {
  assertValidRuleSet(request.ruleset);
  const limits = { ...defaultLimits, ...request.limits };
  if (invalidLimit(limits.maxFirings) || invalidLimit(limits.maxDerivedFacts)) {
    throw new RangeError("Evaluation limits must be non-negative integers");
  }

  const facts = clone(request.facts);
  const commands: Command[] = [];
  const fired = new Set<string>();
  const trace = createTrace(request.traceMode ?? "full");
  const metrics: EvaluationMetrics = {
    activationCount: 0,
    firedRuleCount: 0,
    actionCount: 0,
    inputFactCount: facts.length,
    derivedFactCount: 0,
    retractedFactCount: 0,
  };
  let derivedSequence = 0;
  let status: EvaluationResult["status"] = "completed";
  let terminationReason: EvaluationResult["terminationReason"] = "quiescence";
  let error: EvaluationResult["error"];

  trace.add({
    type: "evaluationStarted",
    details: { rulesetId: request.ruleset.id, version: request.ruleset.version },
  }, true);
  for (const fact of facts) {
    trace.add({ type: "factAsserted", factIds: [fact.id], details: { factType: fact.type } });
  }

  while (true) {
    const activations = findActivations(request.ruleset, facts);
    metrics.activationCount += activations.filter((candidate) => !fired.has(candidate.key)).length;
    const activation = activations.find((candidate) => !fired.has(candidate.key));

    if (activation === undefined) {
      break;
    }

    if (metrics.firedRuleCount >= limits.maxFirings) {
      status = "limited";
      terminationReason = "safety_limit";
      error = { code: "EVALUATION_LIMIT", message: "Maximum rule firing limit exceeded" };
      break;
    }

    fired.add(activation.key);
    metrics.firedRuleCount += 1;
    trace.add({
      type: "activationCreated",
      ruleId: activation.rule.id,
      factIds: activation.factIds,
      details: { priority: activation.rule.priority },
    });
    trace.add({ type: "activationFired", ruleId: activation.rule.id, factIds: activation.factIds }, true);

    for (const action of activation.rule.actions) {
      if (action.kind === "emitCommand") {
        const command = {
          type: action.type,
          payload: resolveTemplate(action.payload, activation.bindings),
          ruleId: activation.rule.id,
          factIds: activation.factIds,
        } satisfies Command;
        commands.push(command);
        metrics.actionCount += 1;
        trace.add({
          type: "commandEmitted",
          ruleId: activation.rule.id,
          factIds: activation.factIds,
          details: { commandType: action.type },
        }, true);
      } else if (action.kind === "assertFact") {
        const id = action.id ?? `${activation.rule.id}:derived:${derivedSequence + 1}`;
        if (facts.some((fact) => fact.id === id)) {
          metrics.actionCount += 1;
          continue;
        }
        if (metrics.derivedFactCount >= limits.maxDerivedFacts) {
          status = "limited";
          terminationReason = "safety_limit";
          error = { code: "EVALUATION_LIMIT", message: "Maximum derived fact limit exceeded" };
          break;
        }
        derivedSequence += 1;
        const fact = { id, type: action.type, data: resolveTemplate(action.data, activation.bindings) };
        facts.push(fact);
        metrics.derivedFactCount += 1;
        metrics.actionCount += 1;
        trace.add({
          type: "factDerived",
          ruleId: activation.rule.id,
          factIds: [fact.id],
          details: { factType: fact.type },
        });
      } else {
        const fact = activation.bindings[action.binding];
        const index = fact === undefined ? -1 : facts.findIndex((candidate) => candidate.id === fact.id);
        if (index !== -1) {
          facts.splice(index, 1);
          metrics.retractedFactCount += 1;
          trace.add({ type: "factRetracted", ruleId: activation.rule.id, factIds: [fact.id] });
        }
        metrics.actionCount += 1;
      }
    }

    if (status === "limited" || request.ruleset.hitPolicy === "first") {
      break;
    }
  }

  trace.add({
    type: "evaluationTerminated",
    details: { status, reason: terminationReason },
  }, true);

  return {
    evaluationId: request.evaluationId,
    rulesetId: request.ruleset.id,
    rulesetVersion: request.ruleset.version,
    strategy: "reference",
    status,
    terminationReason,
    facts,
    commands,
    metrics,
    trace: trace.events,
    ...(error === undefined ? {} : { error }),
  };
}
