export type JsonPrimitive = null | boolean | number | string;
export type JsonValue = JsonPrimitive | JsonObject | JsonValue[];
export type JsonObject = { [key: string]: JsonValue };

export interface Fact {
  id: string;
  type: string;
  data: JsonObject;
}

export interface LiteralExpression {
  kind: "literal";
  value: JsonValue;
}

export interface PathExpression {
  kind: "path";
  binding: string;
  path: string;
}

export interface ParameterExpression {
  kind: "parameter";
  name: string;
}

export type ValueExpression = LiteralExpression | PathExpression | ParameterExpression;

export type ComparisonOperator =
  | "equals"
  | "notEquals"
  | "greaterThan"
  | "greaterThanOrEqual"
  | "lessThan"
  | "lessThanOrEqual"
  | "in"
  | "contains";

export interface CompareCondition {
  kind: "compare";
  operator: ComparisonOperator;
  left: ValueExpression;
  right: ValueExpression;
}

export interface AllCondition {
  kind: "all";
  conditions: Condition[];
}

export interface AnyCondition {
  kind: "any";
  conditions: Condition[];
}

export interface NotCondition {
  kind: "not";
  condition: Condition;
}

export interface FactPattern {
  type: string;
  binding: string;
  where?: Condition;
}

export interface ExistsCondition {
  kind: "exists" | "notExists";
  pattern: FactPattern;
}

export type Condition =
  | CompareCondition
  | AllCondition
  | AnyCondition
  | NotCondition
  | ExistsCondition;

export type TemplateValue = JsonValue | { $path: string } | TemplateObject | TemplateValue[];
export interface TemplateObject {
  [key: string]: TemplateValue;
}

export interface EmitCommandAction {
  kind: "emitCommand";
  type: string;
  payload: TemplateObject;
}

export interface AssertFactAction {
  kind: "assertFact";
  type: string;
  id?: string;
  data: TemplateObject;
}

export interface InferFactAction {
  kind: "inferFact";
  type: string;
  data: TemplateObject;
}

export interface RetractFactAction {
  kind: "retractFact";
  binding: string;
}

export type Action = EmitCommandAction | AssertFactAction | InferFactAction | RetractFactAction;

export interface Rule {
  id: string;
  priority: number;
  when: FactPattern[];
  condition?: Condition;
  actions: Action[];
}

export type HitPolicy = "first" | "collect";
export type DecisionTableCell = JsonValue | { kind: "any" };

export interface DecisionTable {
  kind: "decisionTable";
  id: string;
  version: number;
  operatorVersion: "v1";
  hitPolicy: HitPolicy;
  factType: string;
  binding: string;
  columns: Array<{ id: string; path: string; operator: ComparisonOperator }>;
  rows: Array<{ id: string; cells: DecisionTableCell[]; commandType: string; payload: TemplateObject }>;
}

export interface RuleQuery {
  name: string;
  parameters: string[];
  when: FactPattern[];
  condition?: Condition;
}

export interface QueryRequest {
  name: string;
  parameters?: Record<string, JsonValue>;
}

export interface QueryRow {
  bindings: Record<string, Fact>;
}

export interface QueryResult {
  name: string;
  status: "completed" | "limited" | "incomplete";
  rows: QueryRow[];
}

export interface RuleSet {
  id: string;
  version: number;
  operatorVersion: "v1";
  hitPolicy?: HitPolicy;
  rules: Rule[];
  queries?: RuleQuery[];
}

export type TraceMode = "none" | "summary" | "full";

export interface EvaluationLimits {
  maxFirings: number;
  maxDerivedFacts: number;
  maxQueryRows: number;
}

export interface EvaluationRequest {
  evaluationId: string;
  ruleset: RuleSet;
  facts: Fact[];
  traceMode?: TraceMode;
  limits?: Partial<EvaluationLimits>;
  queries?: QueryRequest[];
}

export interface Command {
  type: string;
  payload: JsonObject;
  ruleId: string;
  factIds: string[];
}

export interface TraceEvent {
  sequence: number;
  type:
    | "evaluationStarted"
    | "factAsserted"
    | "activationCreated"
    | "activationFired"
    | "factDerived"
    | "factRetracted"
    | "inferenceSupported"
    | "inferenceSupportWithdrawn"
    | "inferredFactRetracted"
    | "queryCompleted"
    | "commandEmitted"
    | "evaluationTerminated";
  ruleId?: string;
  factIds?: string[];
  details?: JsonObject;
}

export interface EvaluationMetrics {
  activationCount: number;
  firedRuleCount: number;
  actionCount: number;
  inputFactCount: number;
  derivedFactCount: number;
  retractedFactCount: number;
  inferredFactCount: number;
}

export type TerminationStatus = "completed" | "limited";

export interface EvaluationResult {
  evaluationId: string;
  rulesetId: string;
  rulesetVersion: number;
  strategy: "reference";
  status: TerminationStatus;
  terminationReason: "quiescence" | "safety_limit";
  facts: Fact[];
  commands: Command[];
  metrics: EvaluationMetrics;
  trace: TraceEvent[];
  error?: {
    code: "EVALUATION_LIMIT" | "QUERY_RESULT_LIMIT";
    message: string;
  };
  queryResults: QueryResult[];
}
