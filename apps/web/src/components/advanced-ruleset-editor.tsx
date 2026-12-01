"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { Plus, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Select, SelectContent, SelectIcon, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";

interface RecordValue { [key: string]: unknown }
type ConditionMode = "rule" | "query";
type ConditionKind = "compare" | "all" | "any" | "not" | "exists" | "notExists";
type ExpressionKind = "literal" | "path" | "parameter";
type LiteralKind = "text" | "number" | "boolean" | "null" | "json";
type ActionKind = "emitCommand" | "assertFact" | "inferFact" | "retractFact";
type TemplateKind = "text" | "number" | "boolean" | "null" | "path" | "object" | "array";
type JsonValidityReporter = (id: string, valid: boolean) => void;

const comparisonOperators = [
  "equals", "notEquals", "greaterThan", "greaterThanOrEqual", "lessThan", "lessThanOrEqual", "in", "contains",
] as const;

interface SelectOption { value: string; label: string }

const templateKindOptions: SelectOption[] = [
  { value: "text", label: "Text" },
  { value: "number", label: "Number" },
  { value: "boolean", label: "Boolean" },
  { value: "null", label: "Null" },
  { value: "path", label: "Fact path template" },
  { value: "object", label: "Object" },
  { value: "array", label: "Array" },
];
const booleanOptions: SelectOption[] = [{ value: "true", label: "true" }, { value: "false", label: "false" }];
const literalKindOptions: SelectOption[] = [
  { value: "text", label: "Text" },
  { value: "number", label: "Number" },
  { value: "boolean", label: "Boolean" },
  { value: "null", label: "Null" },
  { value: "json", label: "Array / object" },
];
const conditionKindOptions: SelectOption[] = [
  { value: "compare", label: "Compare values" },
  { value: "all", label: "ALL conditions" },
  { value: "any", label: "ANY condition" },
  { value: "not", label: "NOT a condition" },
  { value: "exists", label: "A matching fact exists" },
  { value: "notExists", label: "No matching fact exists" },
];
const comparisonOptions: SelectOption[] = comparisonOperators.map((operator) => ({
  value: operator,
  label: operator.replace(/([a-z])([A-Z])/g, "$1 $2"),
}));
const actionKindOptions: SelectOption[] = [
  { value: "emitCommand", label: "Emit command" },
  { value: "assertFact", label: "Assert fact" },
  { value: "inferFact", label: "Infer fact" },
  { value: "retractFact", label: "Retract bound fact" },
];
const hitPolicyOptions: SelectOption[] = [
  { value: "collect", label: "Collect all matching rule activations" },
  { value: "first", label: "Stop after the first activation" },
];

function FormSelect({
  label,
  value,
  options,
  onChange,
}: {
  label: string;
  value: string;
  options: SelectOption[];
  onChange: (value: string) => void;
}) {
  return (
    <Select items={options} value={value} onValueChange={(next) => { if (next !== null) onChange(next); }}>
      <SelectTrigger aria-label={label}><SelectValue /><SelectIcon /></SelectTrigger>
      <SelectContent>
        {options.map((option) => <SelectItem key={option.value} value={option.value}>{option.label}</SelectItem>)}
      </SelectContent>
    </Select>
  );
}

const fieldClass = "min-h-11 w-full rounded-control border border-input bg-background px-osbre-sm text-osbre-body font-normal outline-none focus-visible:ring-2 focus-visible:ring-ring";
const jsonFieldClass = "min-h-24 w-full resize-y rounded-control border border-input bg-background px-osbre-sm py-osbre-sm font-mono text-osbre-small outline-none focus-visible:ring-2 focus-visible:ring-ring";

function isRecord(value: unknown): value is RecordValue {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function record(value: unknown): RecordValue {
  return isRecord(value) ? value : {};
}

function defaultExpression(binding = "fact"): RecordValue {
  return { kind: "path", binding, path: "field" };
}

function defaultCondition(binding = "fact"): RecordValue {
  return {
    kind: "compare",
    operator: "equals",
    left: defaultExpression(binding),
    right: { kind: "literal", value: "value" },
  };
}

function defaultPattern(index: number, binding?: string): RecordValue {
  return { type: "fact", binding: binding ?? (index === 0 ? "fact" : `fact${index + 1}`) };
}

function defaultRule(index: number): RecordValue {
  return {
    id: `new-rule-${index + 1}`,
    priority: Math.max(0, 100 - index),
    when: [defaultPattern(0)],
    actions: [{ kind: "emitCommand", type: "decisionResult", payload: {} }],
  };
}

function defaultQuery(index: number): RecordValue {
  return { name: `query-${index + 1}`, parameters: [], when: [defaultPattern(0)], condition: defaultCondition() };
}

function prettyJson(value: unknown): string {
  return JSON.stringify(value, null, 2) ?? "null";
}

function literalKind(value: unknown): LiteralKind {
  if (value === null) return "null";
  if (typeof value === "string") return "text";
  if (typeof value === "number") return "number";
  if (typeof value === "boolean") return "boolean";
  return "json";
}

function defaultLiteral(kind: LiteralKind): unknown {
  if (kind === "text") return "";
  if (kind === "number") return 0;
  if (kind === "boolean") return false;
  if (kind === "null") return null;
  return [];
}

function templateKind(value: unknown): TemplateKind {
  if (isRecord(value) && Object.keys(value).length === 1 && typeof value.$path === "string") return "path";
  if (Array.isArray(value)) return "array";
  if (isRecord(value)) return "object";
  if (value === null) return "null";
  if (typeof value === "boolean") return "boolean";
  if (typeof value === "number") return "number";
  return "text";
}

function defaultTemplateValue(kind: TemplateKind): unknown {
  if (kind === "path") return { $path: "binding.field" };
  if (kind === "array") return [];
  if (kind === "object") return {};
  if (kind === "null") return null;
  if (kind === "boolean") return false;
  if (kind === "number") return 0;
  return "";
}

function TemplateValueEditor({
  label,
  value,
  onChange,
}: {
  label: string;
  value: unknown;
  onChange: (value: unknown) => void;
}) {
  const kind = templateKind(value);
  const objectValue = isRecord(value) ? value : {};
  const arrayValue = Array.isArray(value) ? value : [];

  return (
    <section className="min-w-0 space-y-osbre-xs rounded-control border border-border bg-background p-osbre-sm">
      <div className="grid gap-osbre-xxs text-osbre-small font-medium sm:grid-cols-[minmax(0,1fr)_minmax(8rem,0.4fr)] sm:items-end">
        <span className="break-words">{label}</span>
        <label className="grid gap-osbre-xxs font-normal">
          Value type
          <FormSelect label={`${label} value type`} options={templateKindOptions} value={kind} onChange={(next) => onChange(defaultTemplateValue(next as TemplateKind))} />
        </label>
      </div>

      {kind === "text" && (
        <input aria-label={`${label} text value`} className={fieldClass} onChange={(event) => onChange(event.target.value)} value={typeof value === "string" ? value : ""} />
      )}
      {kind === "number" && (
        <input aria-label={`${label} numeric value`} className={fieldClass} onChange={(event) => onChange(event.target.value === "" ? 0 : Number(event.target.value))} type="number" value={typeof value === "number" ? value : 0} />
      )}
      {kind === "boolean" && (
        <FormSelect label={`${label} boolean value`} options={booleanOptions} value={value === true ? "true" : "false"} onChange={(next) => onChange(next === "true")} />
      )}
      {kind === "null" && <p className="font-mono text-osbre-small text-muted-foreground">null</p>}
      {kind === "path" && (
        <label className="grid gap-osbre-xxs text-osbre-small font-medium">
          Binding path
          <input aria-label={`${label} binding path`} className={fieldClass} onChange={(event) => onChange({ $path: event.target.value })} placeholder="binding.field" value={typeof objectValue.$path === "string" ? objectValue.$path : ""} />
        </label>
      )}
      {kind === "object" && (
        <div className="space-y-osbre-xs border-l border-border pl-osbre-md">
          {Object.entries(objectValue).map(([key, child], index) => (
            <div className="space-y-osbre-xs rounded-control border border-border bg-secondary/40 p-osbre-sm" key={index}>
              <div className="flex items-end gap-osbre-xs">
                <label className="grid min-w-0 flex-1 gap-osbre-xxs text-osbre-small font-medium">
                  Property name
                  <input className={fieldClass} onChange={(event) => {
                    const entries = Object.entries(objectValue);
                    entries[index] = [event.target.value, child];
                    onChange(Object.fromEntries(entries));
                  }} value={key} />
                </label>
                <Button aria-label={`Remove property ${key || index + 1}`} onClick={() => onChange(Object.fromEntries(Object.entries(objectValue).filter((_, childIndex) => childIndex !== index)))} type="button" variant="ghost" size="sm"><Trash2 aria-hidden="true" /></Button>
              </div>
              <TemplateValueEditor label={`Value for ${key || `property ${index + 1}`}`} value={child} onChange={(next) => onChange({ ...objectValue, [key]: next })} />
            </div>
          ))}
          <Button onClick={() => {
            let suffix = Object.keys(objectValue).length + 1;
            let key = `field${suffix}`;
            while (Object.hasOwn(objectValue, key)) key = `field${++suffix}`;
            onChange({ ...objectValue, [key]: "" });
          }} type="button" variant="outline" size="sm"><Plus aria-hidden="true" /> Add property</Button>
        </div>
      )}
      {kind === "array" && (
        <div className="space-y-osbre-xs border-l border-border pl-osbre-md">
          {arrayValue.map((child, index) => (
            <div className="flex items-start gap-osbre-xs" key={index}>
              <div className="min-w-0 flex-1"><TemplateValueEditor label={`Item ${index + 1}`} value={child} onChange={(next) => onChange(arrayValue.map((item, itemIndex) => itemIndex === index ? next : item))} /></div>
              <Button aria-label={`Remove array item ${index + 1}`} onClick={() => onChange(arrayValue.filter((_, itemIndex) => itemIndex !== index))} type="button" variant="ghost" size="sm"><Trash2 aria-hidden="true" /></Button>
            </div>
          ))}
          <Button onClick={() => onChange([...arrayValue, ""])} type="button" variant="outline" size="sm"><Plus aria-hidden="true" /> Add array item</Button>
        </div>
      )}
    </section>
  );
}

function TemplateObjectEditor({
  label,
  value,
  onChange,
}: {
  label: string;
  value: unknown;
  onChange: (value: RecordValue) => void;
}) {
  return <TemplateValueEditor label={label} value={isRecord(value) ? value : {}} onChange={(next) => onChange(isRecord(next) ? next : {})} />;
}

function ValueField({ editorId, value, onChange, onValidityChange }: { editorId: string; value: unknown; onChange: (value: unknown) => void; onValidityChange: JsonValidityReporter }) {
  const [text, setText] = useState(() => prettyJson(value));
  const [invalid, setInvalid] = useState(false);
  const lastSynced = useRef(prettyJson(value));

  useEffect(() => {
    onValidityChange(editorId, true);
    return () => onValidityChange(editorId, true);
  }, [editorId, onValidityChange]);

  useEffect(() => {
    const next = prettyJson(value);
    if (next !== lastSynced.current) {
      lastSynced.current = next;
      setText(next);
      setInvalid(false);
      onValidityChange(editorId, true);
    }
  }, [editorId, onValidityChange, value]);

  function updateText(next: string) {
    setText(next);
    try {
      const parsed: unknown = JSON.parse(next);
      lastSynced.current = prettyJson(parsed);
      setInvalid(false);
      onValidityChange(editorId, true);
      onChange(parsed);
    } catch {
      setInvalid(true);
      onValidityChange(editorId, false);
    }
  }

  return (
    <div className="space-y-osbre-xxs">
      <textarea aria-invalid={invalid} className={jsonFieldClass} onChange={(event) => updateText(event.target.value)} spellCheck={false} value={text} />
      {invalid && <p className="text-osbre-small text-osbre-error">Enter a valid JSON value before validating or saving.</p>}
    </div>
  );
}

function ExpressionEditor({
  editorId,
  value,
  mode,
  label,
  onChange,
  onJsonValidityChange,
}: {
  editorId: string;
  value: unknown;
  mode: ConditionMode;
  label: string;
  onChange: (value: RecordValue) => void;
  onJsonValidityChange: JsonValidityReporter;
}) {
  const expression = record(value);
  const allowedKind: ExpressionKind = expression.kind === "path" || expression.kind === "parameter" || expression.kind === "literal"
    ? expression.kind
    : "literal";
  const literalValue = expression.value;
  const type = literalKind(literalValue);
  const expressionOptions: SelectOption[] = [
    { value: "path", label: "Fact field path" },
    { value: "literal", label: "Literal value" },
    ...(mode === "query" ? [{ value: "parameter", label: "Query parameter" }] : []),
  ];

  function update(patch: RecordValue) {
    onChange({ ...expression, ...patch });
  }

  function changeExpressionKind(kind: string) {
    if (kind === "path") onChange({ kind, binding: "fact", path: "field" });
    else if (kind === "parameter") onChange({ kind, name: "parameter" });
    else onChange({ kind: "literal", value: "value" });
  }

  return (
    <fieldset className="min-w-0 space-y-osbre-xs">
      <legend className="text-osbre-small font-semibold">{label}</legend>
      <label className="grid gap-osbre-xxs text-osbre-small font-medium">
        Expression type
        <FormSelect label={`${label} expression type`} options={expressionOptions} value={allowedKind} onChange={changeExpressionKind} />
      </label>
      {allowedKind === "path" ? (
        <div className="grid gap-osbre-xs sm:grid-cols-2">
          <label className="grid min-w-0 gap-osbre-xxs text-osbre-small font-medium">
            Binding
            <input className={fieldClass} onChange={(event) => update({ binding: event.target.value })} required value={typeof expression.binding === "string" ? expression.binding : ""} />
          </label>
          <label className="grid min-w-0 gap-osbre-xxs text-osbre-small font-medium">
            Field path
            <input className={fieldClass} onChange={(event) => update({ path: event.target.value })} value={typeof expression.path === "string" ? expression.path : ""} />
          </label>
        </div>
      ) : allowedKind === "parameter" ? (
        <label className="grid gap-osbre-xxs text-osbre-small font-medium">
          Parameter name
          <input className={fieldClass} onChange={(event) => update({ name: event.target.value })} required value={typeof expression.name === "string" ? expression.name : ""} />
        </label>
      ) : (
        <div className="grid gap-osbre-xs sm:grid-cols-[minmax(8rem,0.45fr)_minmax(0,1fr)]">
          <label className="grid gap-osbre-xxs text-osbre-small font-medium">
            Literal type
            <FormSelect label={`${label} literal type`} options={literalKindOptions} value={type} onChange={(next) => update({ value: defaultLiteral(next as LiteralKind) })} />
          </label>
          <div className="grid gap-osbre-xxs text-osbre-small font-medium">
            <span>Literal value</span>
            {type === "null" ? (
              <p className="flex min-h-11 items-center rounded-control border border-border bg-secondary px-osbre-sm font-mono text-osbre-small">null</p>
            ) : type === "boolean" ? (
              <FormSelect label={`${label} boolean value`} options={booleanOptions} value={literalValue === true ? "true" : "false"} onChange={(next) => update({ value: next === "true" })} />
            ) : type === "json" ? (
              <ValueField editorId={`${editorId}-literal`} value={literalValue} onChange={(next) => update({ value: next })} onValidityChange={onJsonValidityChange} />
            ) : (
              <input
                className={fieldClass}
                onChange={(event) => update({ value: type === "number" ? Number(event.target.value) : event.target.value })}
                required
                type={type === "number" ? "number" : "text"}
                value={typeof literalValue === "string" || typeof literalValue === "number" ? String(literalValue) : ""}
              />
            )}
          </div>
        </div>
      )}
    </fieldset>
  );
}

function FactPatternEditor({
  editorId,
  value,
  index,
  mode,
  onChange,
  onRemove,
  onJsonValidityChange,
}: {
  editorId: string;
  value: unknown;
  index: number;
  mode: ConditionMode;
  onChange: (value: RecordValue) => void;
  onRemove?: () => void;
  onJsonValidityChange: JsonValidityReporter;
}) {
  const pattern = record(value);
  const where = pattern.where;
  return (
    <section className="min-w-0 space-y-osbre-sm rounded-control border border-border bg-background p-osbre-sm">
      <div className="flex flex-wrap items-start gap-osbre-sm">
        <div className="grid min-w-0 flex-1 gap-osbre-xs sm:grid-cols-2">
          <label className="grid gap-osbre-xxs text-osbre-small font-medium">
            Fact type
            <input className={fieldClass} onChange={(event) => onChange({ ...pattern, type: event.target.value })} required value={typeof pattern.type === "string" ? pattern.type : ""} />
          </label>
          <label className="grid gap-osbre-xxs text-osbre-small font-medium">
            Binding name
            <input className={fieldClass} onChange={(event) => onChange({ ...pattern, binding: event.target.value })} required value={typeof pattern.binding === "string" ? pattern.binding : `fact${index + 1}`} />
          </label>
        </div>
        {onRemove && <Button aria-label={`Remove fact pattern ${index + 1}`} onClick={onRemove} type="button" variant="ghost" size="sm"><Trash2 aria-hidden="true" /> Remove</Button>}
      </div>
      {where === undefined ? (
        <Button onClick={() => onChange({ ...pattern, where: defaultCondition(typeof pattern.binding === "string" ? pattern.binding : "fact") })} type="button" variant="outline" size="sm"><Plus aria-hidden="true" /> Add pattern condition</Button>
      ) : (
        <div className="space-y-osbre-xs border-l border-border pl-osbre-md">
          <div className="flex items-center justify-between gap-osbre-xs">
            <h5 className="text-osbre-small font-semibold">Pattern condition</h5>
            <Button onClick={() => {
              const next = { ...pattern };
              delete next.where;
              onChange(next);
            }} type="button" variant="ghost" size="sm">Remove condition</Button>
          </div>
          <ConditionEditor editorId={`${editorId}-where`} value={where} mode={mode} defaultBinding={typeof pattern.binding === "string" ? pattern.binding : "fact"} onChange={(condition) => onChange({ ...pattern, where: condition })} onJsonValidityChange={onJsonValidityChange} />
        </div>
      )}
    </section>
  );
}

function PatternListEditor({
  editorId,
  value,
  mode,
  title,
  onChange,
  onJsonValidityChange,
}: {
  editorId: string;
  value: unknown;
  mode: ConditionMode;
  title: string;
  onChange: (value: RecordValue[]) => void;
  onJsonValidityChange: JsonValidityReporter;
}) {
  const patterns = Array.isArray(value) ? value : [];
  return (
    <section className="space-y-osbre-sm">
      <div className="flex flex-wrap items-center justify-between gap-osbre-xs">
        <h4 className="text-osbre-small font-semibold uppercase tracking-wide text-foreground">{title}</h4>
        <Button onClick={() => onChange([...patterns as RecordValue[], defaultPattern(patterns.length)])} type="button" variant="outline" size="sm"><Plus aria-hidden="true" /> Add fact pattern</Button>
      </div>
      {patterns.length === 0 ? (
        <p className="rounded-control border border-dashed border-border p-osbre-sm text-osbre-small text-muted-foreground">No fact patterns. Add one if this rule or query should match facts.</p>
      ) : (
        <div className="space-y-osbre-xs">
          {patterns.map((pattern, index) => (
            <FactPatternEditor editorId={`${editorId}-${index}`} key={index} value={pattern} index={index} mode={mode} onChange={(next) => onChange(patterns.map((item, itemIndex) => itemIndex === index ? next : record(item)))} onRemove={() => onChange(patterns.filter((_, itemIndex) => itemIndex !== index).map(record))} onJsonValidityChange={onJsonValidityChange} />
          ))}
        </div>
      )}
    </section>
  );
}

function ConditionEditor({
  editorId,
  value,
  mode,
  defaultBinding,
  onChange,
  onJsonValidityChange,
}: {
  editorId: string;
  value: unknown;
  mode: ConditionMode;
  defaultBinding: string;
  onChange: (value: RecordValue) => void;
  onJsonValidityChange: JsonValidityReporter;
}) {
  const condition = record(value);
  const kind = typeof condition.kind === "string" ? condition.kind as ConditionKind : "compare";
  const children = Array.isArray(condition.conditions) ? condition.conditions : [];

  function setKind(nextKind: string) {
    if (nextKind === "all" || nextKind === "any") onChange({ kind: nextKind, conditions: [] });
    else if (nextKind === "not") onChange({ kind: nextKind, condition: defaultCondition(defaultBinding) });
    else if (nextKind === "exists" || nextKind === "notExists") onChange({ kind: nextKind, pattern: defaultPattern(0, "matchingFact") });
    else onChange(defaultCondition(defaultBinding));
  }

  return (
    <section className="min-w-0 space-y-osbre-sm rounded-card border border-foreground/15 bg-secondary p-osbre-sm">
      <label className="grid max-w-2xl gap-osbre-xxs text-osbre-small font-medium">
        Condition type
        <FormSelect label="Condition type" options={conditionKindOptions} value={kind} onChange={setKind} />
      </label>

      {kind === "compare" && (
        <div className="space-y-osbre-sm">
          <label className="grid max-w-sm gap-osbre-xxs text-osbre-small font-medium">
            Comparison operator
            <FormSelect label="Comparison operator" options={comparisonOptions} value={typeof condition.operator === "string" ? condition.operator : "equals"} onChange={(operator) => onChange({ ...condition, operator })} />
          </label>
          <div className="grid min-w-0 gap-osbre-sm xl:grid-cols-2">
            <ExpressionEditor editorId={`${editorId}-left`} value={condition.left} mode={mode} label="Left value" onChange={(left) => onChange({ ...condition, left })} onJsonValidityChange={onJsonValidityChange} />
            <ExpressionEditor editorId={`${editorId}-right`} value={condition.right} mode={mode} label="Right value" onChange={(right) => onChange({ ...condition, right })} onJsonValidityChange={onJsonValidityChange} />
          </div>
        </div>
      )}

      {(kind === "all" || kind === "any") && (
        <div className="space-y-osbre-xs">
          {children.map((child, index) => (
            <div className="space-y-osbre-xs" key={index}>
              <div className="flex justify-end"><Button onClick={() => onChange({ ...condition, conditions: children.filter((_, childIndex) => childIndex !== index) })} type="button" variant="ghost" size="sm"><Trash2 aria-hidden="true" /> Remove condition</Button></div>
              <ConditionEditor editorId={`${editorId}-condition-${index}`} value={child} mode={mode} defaultBinding={defaultBinding} onChange={(next) => onChange({ ...condition, conditions: children.map((item, childIndex) => childIndex === index ? next : record(item)) })} onJsonValidityChange={onJsonValidityChange} />
            </div>
          ))}
          <Button onClick={() => onChange({ ...condition, conditions: [...children as RecordValue[], defaultCondition(defaultBinding)] })} type="button" variant="outline" size="sm"><Plus aria-hidden="true" /> Add condition</Button>
        </div>
      )}

      {kind === "not" && (
        <ConditionEditor editorId={`${editorId}-not`} value={condition.condition} mode={mode} defaultBinding={defaultBinding} onChange={(child) => onChange({ ...condition, condition: child })} onJsonValidityChange={onJsonValidityChange} />
      )}

      {(kind === "exists" || kind === "notExists") && (
        <FactPatternEditor editorId={`${editorId}-exists`} value={condition.pattern} index={0} mode={mode} onChange={(pattern) => onChange({ ...condition, pattern })} onJsonValidityChange={onJsonValidityChange} />
      )}
    </section>
  );
}

function ActionEditor({
  value,
  index,
  onChange,
  onRemove,
}: {
  value: unknown;
  index: number;
  onChange: (value: RecordValue) => void;
  onRemove: () => void;
}) {
  const action = record(value);
  const kind = (typeof action.kind === "string" ? action.kind : "emitCommand") as ActionKind;
  const typeLabel = kind === "emitCommand" ? "Command type" : "Fact type";
  const templateKey = kind === "emitCommand" ? "payload" : "data";
  const templateLabel = kind === "emitCommand" ? "Command payload" : "Fact data template";

  function setKind(nextKind: string) {
    if (nextKind === "retractFact") onChange({ kind: nextKind, binding: "fact" });
    else if (nextKind === "assertFact" || nextKind === "inferFact") onChange({ kind: nextKind, type: "derived-fact", data: {} });
    else onChange({ kind: "emitCommand", type: "decisionResult", payload: {} });
  }

  return (
    <section className="space-y-osbre-sm rounded-card border border-border bg-background p-osbre-md">
      <div className="flex flex-wrap items-end gap-osbre-sm">
        <label className="grid min-w-48 flex-1 gap-osbre-xxs text-osbre-small font-medium">
          Action type
          <FormSelect label="Action type" options={actionKindOptions} value={kind} onChange={setKind} />
        </label>
        <Button aria-label={`Remove action ${index + 1}`} onClick={onRemove} type="button" variant="ghost" size="sm"><Trash2 aria-hidden="true" /> Remove action</Button>
      </div>
      {kind === "retractFact" ? (
        <label className="grid max-w-lg gap-osbre-xxs text-osbre-small font-medium">
          Binding to retract
          <input className={fieldClass} onChange={(event) => onChange({ ...action, binding: event.target.value })} required value={typeof action.binding === "string" ? action.binding : ""} />
        </label>
      ) : (
        <>
          <label className="grid max-w-lg gap-osbre-xxs text-osbre-small font-medium">
            {typeLabel}
            <input className={fieldClass} onChange={(event) => onChange({ ...action, type: event.target.value })} required value={typeof action.type === "string" ? action.type : ""} />
          </label>
          {kind === "assertFact" && (
            <label className="grid max-w-lg gap-osbre-xxs text-osbre-small font-medium">
              Asserted fact ID <span className="font-normal text-muted-foreground">optional</span>
              <input className={fieldClass} onChange={(event) => {
                const next = { ...action };
                if (event.target.value.trim()) next.id = event.target.value;
                else delete next.id;
                onChange(next);
              }} value={typeof action.id === "string" ? action.id : ""} />
            </label>
          )}
          <TemplateObjectEditor
            label={templateLabel}
            value={action[templateKey]}
            onChange={(next) => onChange({ ...action, [templateKey]: next })}
          />
        </>
      )}
    </section>
  );
}

export function AdvancedRulesetEditor({
  definition,
  onChange,
  onValidityChange,
}: {
  definition: RecordValue;
  onChange: (value: RecordValue) => void;
  onValidityChange: (valid: boolean) => void;
}) {
  const rules = Array.isArray(definition.rules) ? definition.rules : [];
  const queries = Array.isArray(definition.queries) ? definition.queries : [];
  const [invalidJson, setInvalidJson] = useState<Set<string>>(new Set());
  const reportJsonValidity = useCallback((id: string, valid: boolean) => {
    setInvalidJson((current) => {
      const next = new Set(current);
      if (valid) next.delete(id);
      else next.add(id);
      return next;
    });
  }, []);

  useEffect(() => onValidityChange(invalidJson.size === 0), [invalidJson, onValidityChange]);

  function updateRules(next: RecordValue[]) { onChange({ ...definition, rules: next }); }
  function updateQueries(next: RecordValue[]) { onChange({ ...definition, queries: next }); }

  return (
    <div className="space-y-osbre-lg">
      <section className="max-w-3xl space-y-osbre-sm rounded-card border border-border bg-background p-osbre-md">
        <div className="space-y-osbre-xxs">
          <h3 className="text-osbre-body font-semibold">Match policy</h3>
          <p className="text-osbre-small text-muted-foreground">Choose whether evaluation continues through all matching rules or stops after the first activation. The default collects matches.</p>
        </div>
        <label className="grid max-w-md gap-osbre-xxs text-osbre-small font-medium">
          Rule evaluation behavior
          <FormSelect
            label="Rule evaluation behavior"
            options={hitPolicyOptions}
            onChange={(value) => {
              const next = { ...definition };
              if (value === "first") next.hitPolicy = "first";
              else delete next.hitPolicy;
              onChange(next);
            }}
            value={definition.hitPolicy === "first" ? "first" : "collect"}
          />
        </label>
      </section>

      <section className="space-y-osbre-md">
        <div className="flex flex-wrap items-center justify-between gap-osbre-sm">
          <div className="space-y-osbre-xxs">
            <h3 className="text-osbre-subheading font-semibold">Rules</h3>
            <p className="text-osbre-small text-muted-foreground">Edit fact joins, conditions, and consequences with structured controls.</p>
          </div>
          <Button onClick={() => updateRules([...rules as RecordValue[], defaultRule(rules.length)])} type="button" variant="outline"><Plus aria-hidden="true" /> Add rule</Button>
        </div>
        {rules.length === 0 && <p className="rounded-control border border-dashed border-border p-osbre-md text-osbre-small text-muted-foreground">No rules yet. Add a rule to start defining the decision.</p>}
        {rules.map((ruleValue, ruleIndex) => {
          const rule = record(ruleValue);
          const when = Array.isArray(rule.when) ? rule.when : [];
          const actions = Array.isArray(rule.actions) ? rule.actions : [];
          const firstPattern = record(when[0]);
          const defaultBinding = typeof firstPattern.binding === "string" ? firstPattern.binding : "fact";
          return (
            <article className="space-y-osbre-md rounded-card border border-border bg-background p-osbre-md md:p-osbre-lg" key={ruleIndex}>
              <header className="flex flex-wrap items-end gap-osbre-sm">
                <label className="grid min-w-48 flex-1 gap-osbre-xxs text-osbre-body font-medium">
                  Rule ID
                  <input className={fieldClass} onChange={(event) => updateRules(rules.map((item, index) => index === ruleIndex ? { ...rule, id: event.target.value } : record(item)))} value={typeof rule.id === "string" ? rule.id : ""} />
                </label>
                <label className="grid w-full gap-osbre-xxs text-osbre-body font-medium sm:max-w-48">
                  Priority
                  <input className={fieldClass} min="0" step="1" type="number" onChange={(event) => updateRules(rules.map((item, index) => index === ruleIndex ? { ...rule, priority: Number(event.target.value) } : record(item)))} value={typeof rule.priority === "number" ? rule.priority : 0} />
                </label>
                <Button aria-label={`Remove rule ${ruleIndex + 1}`} onClick={() => updateRules(rules.filter((_, index) => index !== ruleIndex).map(record))} type="button" variant="ghost" size="sm"><Trash2 aria-hidden="true" /> Remove rule</Button>
              </header>

              <PatternListEditor
                editorId={`rule-${ruleIndex}-when`}
                value={when}
                mode="rule"
                title="Fact patterns"
                onChange={(next) => updateRules(rules.map((item, index) => index === ruleIndex ? { ...rule, when: next } : record(item)))}
                onJsonValidityChange={reportJsonValidity}
              />

              <section className="space-y-osbre-xs">
                <div className="flex flex-wrap items-center justify-between gap-osbre-xs">
                  <h4 className="text-osbre-small font-semibold uppercase tracking-wide text-foreground">Rule condition</h4>
                  {rule.condition === undefined
                    ? <Button onClick={() => updateRules(rules.map((item, index) => index === ruleIndex ? { ...rule, condition: defaultCondition(defaultBinding) } : record(item)))} type="button" variant="outline" size="sm"><Plus aria-hidden="true" /> Add condition</Button>
                    : <Button onClick={() => { const next = { ...rule }; delete next.condition; updateRules(rules.map((item, index) => index === ruleIndex ? next : record(item))); }} type="button" variant="ghost" size="sm">Remove condition</Button>}
                </div>
                {rule.condition !== undefined && <ConditionEditor editorId={`rule-${ruleIndex}-condition`} value={rule.condition} mode="rule" defaultBinding={defaultBinding} onChange={(condition) => updateRules(rules.map((item, index) => index === ruleIndex ? { ...rule, condition } : record(item)))} onJsonValidityChange={reportJsonValidity} />}
              </section>

              <section className="space-y-osbre-sm">
                <div className="flex flex-wrap items-center justify-between gap-osbre-xs">
                  <h4 className="text-osbre-small font-semibold uppercase tracking-wide text-foreground">Actions</h4>
                  <Button onClick={() => updateRules(rules.map((item, index) => index === ruleIndex ? { ...rule, actions: [...actions as RecordValue[], { kind: "emitCommand", type: "decisionResult", payload: {} }] } : record(item)))} type="button" variant="outline" size="sm"><Plus aria-hidden="true" /> Add action</Button>
                </div>
                {actions.map((action, actionIndex) => (
                  <ActionEditor
                    key={`${ruleIndex}-${actionIndex}`}
                    value={action}
                    index={actionIndex}
                    onChange={(next) => updateRules(rules.map((item, index) => index === ruleIndex ? { ...rule, actions: actions.map((current, position) => position === actionIndex ? next : record(current)) } : record(item)))}
                    onRemove={() => updateRules(rules.map((item, index) => index === ruleIndex ? { ...rule, actions: actions.filter((_, position) => position !== actionIndex).map(record) } : record(item)))}
                  />
                ))}
                {actions.length === 0 && <p className="text-osbre-small text-muted-foreground">No actions. Add an action or consequence.</p>}
              </section>
            </article>
          );
        })}
      </section>

      <section className="space-y-osbre-md border-t border-border pt-osbre-lg">
        <div className="flex flex-wrap items-center justify-between gap-osbre-sm">
          <div className="space-y-osbre-xxs">
            <h3 className="text-osbre-subheading font-semibold">Named read-only queries</h3>
            <p className="text-osbre-small text-muted-foreground">Queries run after inference and return matching fact bindings.</p>
          </div>
          <Button onClick={() => updateQueries([...queries as RecordValue[], defaultQuery(queries.length)])} type="button" variant="outline"><Plus aria-hidden="true" /> Add query</Button>
        </div>
        {queries.length === 0 && <p className="rounded-control border border-dashed border-border p-osbre-md text-osbre-small text-muted-foreground">No named queries. Add one if callers should retrieve matching facts.</p>}
        {queries.map((queryValue, queryIndex) => {
          const query = record(queryValue);
          const parameters = Array.isArray(query.parameters) ? query.parameters.filter((item): item is string => typeof item === "string") : [];
          const when = Array.isArray(query.when) ? query.when : [];
          const firstPattern = record(when[0]);
          const defaultBinding = typeof firstPattern.binding === "string" ? firstPattern.binding : "fact";
          return (
            <article className="space-y-osbre-md rounded-card border border-border bg-background p-osbre-md md:p-osbre-lg" key={queryIndex}>
              <header className="flex flex-wrap items-end gap-osbre-sm">
                <label className="grid min-w-48 flex-1 gap-osbre-xxs text-osbre-body font-medium">
                  Query name
                  <input className={fieldClass} onChange={(event) => updateQueries(queries.map((item, index) => index === queryIndex ? { ...query, name: event.target.value } : record(item)))} value={typeof query.name === "string" ? query.name : ""} />
                </label>
                <label className="grid min-w-48 flex-1 gap-osbre-xxs text-osbre-body font-medium">
                  Parameter names <span className="font-normal text-muted-foreground">comma-separated</span>
                  <input className={fieldClass} onChange={(event) => updateQueries(queries.map((item, index) => index === queryIndex ? { ...query, parameters: event.target.value.split(",").map((part) => part.trim()).filter(Boolean) } : record(item)))} value={parameters.join(", ")} />
                </label>
                <Button aria-label={`Remove query ${queryIndex + 1}`} onClick={() => updateQueries(queries.filter((_, index) => index !== queryIndex).map(record))} type="button" variant="ghost" size="sm"><Trash2 aria-hidden="true" /> Remove query</Button>
              </header>
              <PatternListEditor
                editorId={`query-${queryIndex}-when`}
                value={when}
                mode="query"
                title="Query fact patterns"
                onChange={(next) => updateQueries(queries.map((item, index) => index === queryIndex ? { ...query, when: next } : record(item)))}
                onJsonValidityChange={reportJsonValidity}
              />
              <section className="space-y-osbre-xs">
                <div className="flex flex-wrap items-center justify-between gap-osbre-xs">
                  <h4 className="text-osbre-small font-semibold uppercase tracking-wide text-foreground">Query condition</h4>
                  {query.condition === undefined
                    ? <Button onClick={() => updateQueries(queries.map((item, index) => index === queryIndex ? { ...query, condition: defaultCondition(defaultBinding) } : record(item)))} type="button" variant="outline" size="sm"><Plus aria-hidden="true" /> Add condition</Button>
                    : <Button onClick={() => { const next = { ...query }; delete next.condition; updateQueries(queries.map((item, index) => index === queryIndex ? next : record(item))); }} type="button" variant="ghost" size="sm">Remove condition</Button>}
                </div>
                {query.condition !== undefined && <ConditionEditor editorId={`query-${queryIndex}-condition`} value={query.condition} mode="query" defaultBinding={defaultBinding} onChange={(condition) => updateQueries(queries.map((item, index) => index === queryIndex ? { ...query, condition } : record(item)))} onJsonValidityChange={reportJsonValidity} />}
              </section>
            </article>
          );
        })}
      </section>

      {invalidJson.size > 0 && <p aria-live="polite" className="rounded-control border border-osbre-error/30 bg-osbre-error/5 p-osbre-md text-osbre-body" role="alert">Fix invalid JSON array or object literals in condition values before validating or saving.</p>}
    </div>
  );
}
