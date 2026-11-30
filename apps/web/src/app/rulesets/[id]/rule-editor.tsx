"use client";

import { useActionState, useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { Braces, CircleAlert, CircleCheck, LoaderCircle, Plus, Trash2 } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Select, SelectContent, SelectIcon, SelectItem, SelectLabel, SelectTrigger, SelectValue } from "@/components/ui/select";
import { activateVersion, publishDraft, saveDraft, startDraft, type DraftSaveState } from "./actions";
import { DraftTester } from "./draft-tester";
import { DecisionTableEditor } from "./decision-table-editor";

interface RuleDraft {
  id: string;
  priority: number;
  factType: string;
  binding: string;
  field: string;
  operator: string;
  value: string;
  valueType: "text" | "number" | "boolean";
  command: string;
  reason: string;
  source: Record<string, unknown>;
  compatible: boolean;
}

interface RuleSetDefinition extends Record<string, unknown> {
  rules?: unknown[];
}

const initialState: DraftSaveState = { status: "idle", issues: [] };
const operatorLabels: Record<string, string> = {
  equals: "is equal to",
  notEquals: "is not equal to",
  greaterThan: "is greater than",
  greaterThanOrEqual: "is at least",
  lessThan: "is less than",
  lessThanOrEqual: "is at most",
  in: "is one of",
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function makeRuleDraft(value: unknown, index: number): RuleDraft {
  const source = isRecord(value) ? value : {};
  const when = Array.isArray(source.when) && isRecord(source.when[0]) ? source.when[0] : {};
  const condition = isRecord(source.condition) && source.condition.kind === "compare" ? source.condition : {};
  const left = isRecord(condition.left) ? condition.left : {};
  const right = isRecord(condition.right) ? condition.right : {};
  const action = Array.isArray(source.actions) && isRecord(source.actions[0]) ? source.actions[0] : {};
  const payload = isRecord(action.payload) ? action.payload : {};
  const rawValue = right.value;
  const valueType = typeof rawValue === "number" ? "number" : typeof rawValue === "boolean" ? "boolean" : "text";
  const compatible = Boolean(
    source.id && typeof when.type === "string" && typeof when.binding === "string" &&
    left.kind === "path" && typeof left.path === "string" && right.kind === "literal" &&
    typeof condition.operator === "string" && condition.operator in operatorLabels && typeof action.type === "string" && action.kind === "emitCommand" &&
    Array.isArray(source.when) && source.when.length === 1 && Array.isArray(source.actions) && source.actions.length === 1,
  );
  return {
    id: typeof source.id === "string" ? source.id.replace(/[-_]+/g, " ") : `Rule ${index + 1}`,
    priority: typeof source.priority === "number" ? source.priority : 100 - index,
    factType: typeof when.type === "string" ? when.type : "order",
    binding: typeof when.binding === "string" ? when.binding : "order",
    field: typeof left.path === "string" ? left.path : "total",
    operator: typeof condition.operator === "string" && condition.operator in operatorLabels ? condition.operator : "greaterThanOrEqual",
    value: rawValue === undefined ? "1000" : String(rawValue),
    valueType,
    command: typeof action.type === "string" ? action.type : "requireManualReview",
    reason: typeof payload.reason === "string" ? payload.reason : "This rule's conditions were met.",
    source,
    compatible,
  };
}

function readableName(value: string): string {
  return value
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .replace(/[-_]+/g, " ")
    .trim()
    .replace(/\b\w/g, (letter) => letter.toUpperCase());
}

function readableValue(value: unknown): string {
  if (Array.isArray(value)) return value.map(readableValue).join(", ");
  if (value === null) return "empty";
  if (typeof value === "object") return "the configured value";
  if (typeof value === "boolean") return value ? "yes" : "no";
  return String(value);
}

function summarizeRule(value: unknown, index: number): { name: string; given: string; when: string; then: string; priority: number | null } {
  const source = isRecord(value) ? value : {};
  const draft = makeRuleDraft(source, index);
  const patterns = Array.isArray(source.when) ? source.when.filter(isRecord) : [];
  const actions = Array.isArray(source.actions) ? source.actions.filter(isRecord) : [];
  const condition = isRecord(source.condition) ? source.condition : null;
  const factNames = patterns.map((pattern) => readableName(typeof pattern.type === "string" ? pattern.type : "fact").toLowerCase());
  const factList = factNames.length > 1 ? `${factNames.slice(0, -1).join(", ")} and ${factNames.at(-1)}` : factNames[0];
  const given = factList ? `${factList} information is available` : "the relevant information is available";
  let when: string;

  if (draft.compatible) {
    const rawCondition = source.condition as Record<string, unknown>;
    const right = isRecord(rawCondition.right) ? rawCondition.right.value : undefined;
    when = `the ${readableName(draft.factType).toLowerCase()}'s ${draft.field.replaceAll(".", " ")} ${operatorLabels[draft.operator] ?? "matches"} ${readableValue(right)}`;
  } else if (condition) {
    when = "the configured conditions are met";
  } else {
    when = "the matching information is available";
  }

  const actionSummaries = actions.map((action) => {
    const actionType = typeof action.type === "string" ? readableName(action.type) : "configured action";
    if (action.kind === "emitCommand") return `send the ${actionType} request`;
    if (action.kind === "assertFact") return `add ${actionType} information`;
    if (action.kind === "retractFact") return "remove the matched information";
    return "perform its configured action";
  });
  const then = actionSummaries.length > 0 ? actionSummaries.join(" and ") : "perform its configured action";
  const firstPayload = actions[0] && isRecord(actions[0].payload) ? actions[0].payload : null;
  const reason = typeof firstPayload?.reason === "string" ? firstPayload.reason : null;

  return {
    name: readableName(typeof source.id === "string" ? source.id : `Rule ${index + 1}`),
    given,
    when,
    then: reason ? `${then}. Reason: ${reason}` : then,
    priority: typeof source.priority === "number" ? source.priority : null,
  };
}

function slugify(value: string, fallback: string): string {
  const slug = value.trim().toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
  return slug || fallback;
}

function asTypedValue(value: string, type: RuleDraft["valueType"]): string | number | boolean {
  if (type === "number") return Number(value);
  if (type === "boolean") return value === "true";
  return value;
}

function buildDefinition(base: RuleSetDefinition, rules: RuleDraft[]): RuleSetDefinition {
  return {
    ...base,
    rules: rules.map((rule, index) => {
      const originalWhen = Array.isArray(rule.source.when) && isRecord(rule.source.when[0]) ? rule.source.when[0] : {};
      const originalCondition = isRecord(rule.source.condition) ? rule.source.condition : {};
      const originalLeft = isRecord(originalCondition.left) ? originalCondition.left : {};
      const originalRight = isRecord(originalCondition.right) ? originalCondition.right : {};
      const originalAction = Array.isArray(rule.source.actions) && isRecord(rule.source.actions[0]) ? rule.source.actions[0] : {};
      const originalPayload = isRecord(originalAction.payload) ? originalAction.payload : {};
      return {
        ...rule.source,
        id: slugify(rule.id, `rule-${index + 1}`),
        priority: Number.isFinite(rule.priority) ? rule.priority : 100 - index,
        when: [{ ...originalWhen, type: rule.factType.trim(), binding: rule.binding.trim() || slugify(rule.factType, "fact") }],
        condition: {
          ...originalCondition,
          kind: "compare",
          operator: rule.operator,
          left: { ...originalLeft, kind: "path", binding: rule.binding.trim() || slugify(rule.factType, "fact"), path: rule.field.trim() },
          right: { ...originalRight, kind: "literal", value: asTypedValue(rule.value, rule.valueType) },
        },
        actions: [{
          ...originalAction,
          kind: "emitCommand",
          type: rule.command.trim(),
          payload: { ...originalPayload, reason: rule.reason },
        }],
      };
    }),
  };
}

const fieldClass = "min-h-11 w-full rounded-control border border-input bg-background px-osbre-sm text-osbre-body font-normal outline-none focus-visible:ring-2 focus-visible:ring-ring";

export function RuleEditor({
  rulesetId,
  versionId,
  version,
  status,
  definition,
}: {
  rulesetId: string;
  versionId: string;
  version: number;
  status: string;
  definition: unknown;
}) {
  const router = useRouter();
  const [state, formAction, pending] = useActionState(saveDraft.bind(null, rulesetId, versionId), initialState);
  const parsed = useMemo(() => isRecord(definition) ? definition as RuleSetDefinition : {}, [definition]);
  const [rules, setRules] = useState<RuleDraft[]>(() =>
    (Array.isArray(parsed.rules) ? parsed.rules : []).map(makeRuleDraft),
  );
  const editable = status === "draft";
  const allSupported = rules.every((rule) => rule.compatible);
  const output = useMemo(
    () => editable && allSupported ? buildDefinition(parsed, rules) : parsed,
    [allSupported, editable, parsed, rules],
  );
  const [initialDefinition] = useState(() => JSON.stringify(output));
  const isDirty = JSON.stringify(output) !== (state.savedDefinition ?? initialDefinition);
  const [reviewOpen, setReviewOpen] = useState(false);
  const reviewDialogRef = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    if (state.status === "saved") router.refresh();
  }, [router, state.status]);

  useEffect(() => {
    if (reviewOpen && !reviewDialogRef.current?.open) reviewDialogRef.current?.showModal();
  }, [reviewOpen]);

  function updateRule(index: number, change: Partial<RuleDraft>) {
    setRules((current) => current.map((rule, ruleIndex) => ruleIndex === index ? { ...rule, ...change } : rule));
  }

  if (parsed.kind === "decisionTable") {
    return <DecisionTableEditor definition={definition} rulesetId={rulesetId} status={status} version={version} versionId={versionId} />;
  }

  return (
    <>
      <Card>
        <CardHeader className="flex flex-row flex-wrap items-start justify-between gap-osbre-md">
          <div className="space-y-osbre-xs">
            <div className="flex flex-wrap items-center gap-osbre-xs">
              <CardTitle>Rule details</CardTitle>
              <Badge variant={editable ? "info" : "outline"}>{editable ? "Editable draft" : status}</Badge>
            </div>
            <CardDescription>
              {editable
                ? "Build each rule in plain language. Changes stay in this draft until it is published."
                : "Published versions are read-only. Create a new draft to make changes."}
            </CardDescription>
          </div>
          <Button onClick={() => setReviewOpen(true)} type="button" variant="outline">
            <Braces aria-hidden="true" /> Review JSON
          </Button>
        </CardHeader>

        {editable ? (
          <form action={formAction}>
            <CardContent className="space-y-osbre-lg">
              {!allSupported && (
                <div className="flex gap-osbre-xs rounded-control border border-osbre-warning/40 bg-osbre-warning/10 p-osbre-md text-osbre-body" role="status">
                  <CircleAlert aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-osbre-warning" />
                  <p>This draft contains a rule structure the form builder can’t safely edit yet. Review it in JSON or keep this version unchanged.</p>
                </div>
              )}

              {rules.length > 0 ? rules.map((rule, index) => (
                <section className="space-y-osbre-md rounded-card border border-border bg-background p-osbre-md md:p-osbre-lg" key={`${rule.id}-${index}`}>
                  <div className="flex flex-wrap items-start justify-between gap-osbre-sm">
                    <div className="space-y-osbre-xxs">
                      <p className="font-mono text-osbre-eyebrow font-medium uppercase text-muted-foreground">Rule {String(index + 1).padStart(2, "0")}</p>
                      <h3 className="text-osbre-subheading font-semibold">When these details match</h3>
                    </div>
                    {rules.length > 1 && (
                      <Button aria-label={`Remove rule ${index + 1}`} onClick={() => setRules((current) => current.filter((_, i) => i !== index))} type="button" variant="ghost" size="sm">
                        <Trash2 aria-hidden="true" /> Remove
                      </Button>
                    )}
                  </div>

                  <div className="grid gap-osbre-md md:grid-cols-2">
                    <label className="grid gap-osbre-xxs text-osbre-body font-medium">
                      Rule name
                      <input className={fieldClass} maxLength={120} onChange={(event) => updateRule(index, { id: event.target.value })} value={rule.id} />
                      <span className="text-osbre-small font-normal text-muted-foreground">Used as an internal label in the rule set.</span>
                    </label>
                    <label className="grid gap-osbre-xxs text-osbre-body font-medium">
                      Priority
                      <input className={fieldClass} max="10000" min="0" onChange={(event) => updateRule(index, { priority: Number(event.target.value) })} type="number" value={rule.priority} />
                      <span className="text-osbre-small font-normal text-muted-foreground">Higher-priority rules are considered first.</span>
                    </label>
                  </div>

                  <div className="rounded-control bg-secondary/60 p-osbre-md">
                    <p className="mb-osbre-sm text-osbre-small font-medium text-muted-foreground">IF</p>
                    <div className="grid gap-osbre-sm md:grid-cols-[1fr_1fr]">
                      <label className="grid gap-osbre-xxs text-osbre-small font-medium">
                        A fact of type
                        <input className={fieldClass} onChange={(event) => updateRule(index, { factType: event.target.value, binding: slugify(event.target.value, "fact") })} placeholder="order" value={rule.factType} />
                      </label>
                      <label className="grid gap-osbre-xxs text-osbre-small font-medium">
                        has a field called
                        <input className={fieldClass} onChange={(event) => updateRule(index, { field: event.target.value })} placeholder="total" value={rule.field} />
                      </label>
                    </div>
                    <div className="mt-osbre-sm grid gap-osbre-sm md:grid-cols-[1fr_1fr_1fr]">
                      <div className="grid content-start gap-osbre-xxs">
                        <Select onValueChange={(value) => { if (value !== null) updateRule(index, { operator: value }); }} value={rule.operator}>
                          <SelectLabel>That field</SelectLabel>
                          <SelectTrigger aria-label={`Comparison operator for rule ${index + 1}`}><SelectValue /><SelectIcon /></SelectTrigger>
                          <SelectContent>
                            {Object.entries(operatorLabels).map(([value, label]) => <SelectItem key={value} value={value}>{label}</SelectItem>)}
                          </SelectContent>
                        </Select>
                      </div>
                      <div className="grid content-start gap-osbre-xxs">
                        <Select onValueChange={(value) => {
                          if (value === "number" || value === "text" || value === "boolean") updateRule(index, { valueType: value });
                        }} value={rule.valueType}>
                          <SelectLabel>Value type</SelectLabel>
                          <SelectTrigger aria-label={`Value type for rule ${index + 1}`}><SelectValue /><SelectIcon /></SelectTrigger>
                          <SelectContent>
                            <SelectItem value="number">Number</SelectItem>
                            <SelectItem value="text">Text</SelectItem>
                            <SelectItem value="boolean">Yes / no</SelectItem>
                          </SelectContent>
                        </Select>
                      </div>
                      <div className="grid gap-osbre-xxs text-osbre-small font-medium">
                        {rule.valueType === "boolean" ? (
                          <Select onValueChange={(value) => { if (value !== null) updateRule(index, { value }); }} value={rule.value}>
                            <SelectLabel>This value</SelectLabel>
                            <SelectTrigger aria-label={`Value for rule ${index + 1}`}><SelectValue /><SelectIcon /></SelectTrigger>
                            <SelectContent>
                              <SelectItem value="true">Yes</SelectItem>
                              <SelectItem value="false">No</SelectItem>
                            </SelectContent>
                          </Select>
                        ) : (
                          <label className="grid gap-osbre-xxs">
                            <span>This value</span>
                            <input className={fieldClass} onChange={(event) => updateRule(index, { value: event.target.value })} placeholder={rule.valueType === "number" ? "1000" : "approved"} type={rule.valueType === "number" ? "number" : "text"} value={rule.value} />
                          </label>
                        )}
                      </div>
                    </div>
                    <p className="mt-osbre-sm text-osbre-small text-muted-foreground">
                      Example: when <span className="font-medium text-foreground">{rule.factType || "fact"}.{rule.field || "field"} {operatorLabels[rule.operator]} {rule.value || "…"}</span>
                    </p>
                  </div>

                  <div className="grid items-start gap-osbre-md md:grid-cols-2">
                    <label className="grid gap-osbre-xxs text-osbre-body font-medium">
                      THEN send an action called
                      <input className={fieldClass} onChange={(event) => updateRule(index, { command: event.target.value })} placeholder="requireManualReview" value={rule.command} />
                      <span className="text-osbre-small font-normal text-muted-foreground">This is the action your connected system will receive.</span>
                    </label>
                    <label className="grid gap-osbre-xxs text-osbre-body font-medium">
                      Explain why it happened
                      <input className={fieldClass} maxLength={300} onChange={(event) => updateRule(index, { reason: event.target.value })} placeholder="Order total meets the review threshold" value={rule.reason} />
                    </label>
                  </div>
                </section>
              )) : (
                <div className="rounded-control border border-dashed border-border p-osbre-xl text-center">
                  <p className="font-medium">Start with your first rule</p>
                  <p className="mt-osbre-xs text-osbre-small text-muted-foreground">Add a condition and choose what should happen when it matches.</p>
                </div>
              )}

              <div className="flex flex-wrap items-center justify-between gap-osbre-sm">
                <Button onClick={() => setRules((current) => [...current, makeRuleDraft({ id: `new-rule-${current.length + 1}`, priority: 100 - current.length, when: [{ type: "order", binding: "order" }], condition: { kind: "compare", operator: "greaterThanOrEqual", left: { kind: "path", binding: "order", path: "total" }, right: { kind: "literal", value: 1000 } }, actions: [{ kind: "emitCommand", type: "requireManualReview", payload: { reason: "The rule conditions were met." } }] }, current.length)])} type="button" variant="outline">
                  <Plus aria-hidden="true" /> Add a rule
                </Button>
                <div className="flex flex-wrap items-center gap-osbre-sm">
                  <Button disabled={pending} name="intent" value="validate" type="submit" variant="outline">
                    {pending ? <LoaderCircle aria-hidden="true" className="animate-spin" /> : <CircleCheck aria-hidden="true" />}
                    Validate rules
                  </Button>
                  <Button disabled={pending || !allSupported || rules.length === 0} name="intent" value="save" type="submit">
                    {pending && <LoaderCircle aria-hidden="true" className="animate-spin" />}
                    Save draft
                  </Button>
                </div>
              </div>

              <input name="definition" type="hidden" value={JSON.stringify(output)} />

              {state.status !== "idle" && (
                <div aria-live="polite" className={state.status === "saved" || state.status === "valid" ? "rounded-control border border-osbre-link/30 bg-osbre-link-soft/40 p-osbre-md text-osbre-body" : "rounded-control border border-osbre-error/30 bg-osbre-error/5 p-osbre-md text-osbre-body"}>
                  <div className="flex items-start gap-osbre-xs">
                    {state.status === "saved" || state.status === "valid" ? <CircleCheck aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-osbre-link" /> : <CircleAlert aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-osbre-error" />} 
                    <div className="space-y-osbre-xs">
                      <p>{state.message}</p>
                      {state.issues.length > 0 && <ul className="list-inside list-disc space-y-osbre-xxs text-osbre-small">{state.issues.map((issue, index) => <li key={`${issue.path}-${issue.code}-${index}`}><span className="font-mono">{issue.path || "definition"}</span>: {issue.message}</li>)}</ul>}
                    </div>
                  </div>
                </div>
              )}
            </CardContent>
          </form>
        ) : (
          <CardContent className="space-y-osbre-lg">
            <div className="flex flex-wrap items-center justify-between gap-osbre-md">
              <p className="max-w-2xl text-osbre-body text-muted-foreground">
                {status === "active"
                  ? "These rules are live. Here’s what they mean in everyday language."
                  : "This version is locked. Start a new draft to safely make changes without affecting the live version."}
              </p>
              <div className="flex flex-wrap gap-osbre-sm">
                {(status === "published" || status === "retired") && (
                  <form action={activateVersion.bind(null, rulesetId, versionId)}>
                    <Button type="submit">Activate version</Button>
                  </form>
                )}
                <form action={startDraft.bind(null, rulesetId, definition)}>
                  <Button type="submit" variant="outline"><Plus aria-hidden="true" /> Start a new draft</Button>
                </form>
              </div>
            </div>

            <div className="space-y-osbre-sm">
              {(Array.isArray(parsed.rules) ? parsed.rules : []).length > 0 ? (
                (parsed.rules as unknown[]).map((rule, index) => {
                  const summary = summarizeRule(rule, index);
                  return (
                    <section className="space-y-osbre-sm rounded-card border border-border bg-background p-osbre-md md:p-osbre-lg" key={`${summary.name}-${index}`}>
                      <div className="flex flex-wrap items-center justify-between gap-osbre-sm">
                        <h3 className="text-osbre-body font-semibold">{summary.name}</h3>
                        {summary.priority !== null && <Badge variant="outline">Priority {summary.priority}</Badge>}
                      </div>
                      {status === "active" ? (
                        <div className="space-y-osbre-xs text-osbre-body leading-relaxed">
                          <p><span className="mr-osbre-xs font-mono text-osbre-eyebrow font-medium uppercase text-muted-foreground">Given</span>{summary.given}</p>
                          <p><span className="mr-osbre-xs font-mono text-osbre-eyebrow font-medium uppercase text-muted-foreground">When</span>{summary.when}</p>
                          <p><span className="mr-osbre-xs font-mono text-osbre-eyebrow font-medium uppercase text-muted-foreground">Then</span>{summary.then}.</p>
                        </div>
                      ) : (
                        <p className="text-osbre-body leading-relaxed"><span className="font-medium">When</span> {summary.when}, <span className="font-medium">then</span> {summary.then}.</p>
                      )}
                    </section>
                  );
                })
              ) : (
                <p className="rounded-control border border-dashed border-border p-osbre-lg text-osbre-body text-muted-foreground">There are no rules in this version yet.</p>
              )}
            </div>
          </CardContent>
        )}
      </Card>

      {editable && (
        <>
          {allSupported && rules.length > 0 ? (
            <DraftTester definition={output} rules={rules} />
          ) : (
            <Card>
              <CardHeader><CardTitle>Test this draft</CardTitle><CardDescription>Testing is available after the rule fields use a supported form format.</CardDescription></CardHeader>
            </Card>
          )}
          <Card>
            <CardContent className="flex flex-wrap items-center justify-between gap-osbre-md py-osbre-lg">
              <div className="space-y-osbre-xxs">
                <p className="font-medium">Ready to publish?</p>
                <p className="text-osbre-small text-muted-foreground">
                  {isDirty ? "Save your latest edits before publishing this version." : "Publishing locks this version. You can activate it separately when it’s ready to go live."}
                </p>
              </div>
              <form action={publishDraft.bind(null, rulesetId, versionId)}>
                <Button disabled={isDirty || pending} type="submit">Publish draft</Button>
              </form>
            </CardContent>
          </Card>
        </>
      )}

      <dialog
        aria-labelledby="json-review-title"
        className="m-auto max-h-[85vh] w-[calc(100%-2rem)] max-w-3xl overflow-hidden rounded-card border border-border bg-card p-0 text-foreground shadow-xl backdrop:bg-foreground/50"
        onCancel={(event) => { event.preventDefault(); reviewDialogRef.current?.close(); setReviewOpen(false); }}
        onClose={() => setReviewOpen(false)}
        onClick={(event) => { if (event.target === event.currentTarget) reviewDialogRef.current?.close(); }}
        ref={reviewDialogRef}
      >
        <div className="flex max-h-[85vh] flex-col">
          <header className="flex items-start justify-between gap-osbre-md border-b border-border p-osbre-lg">
            <div className="space-y-osbre-xxs">
              <p className="font-mono text-osbre-eyebrow font-medium uppercase text-muted-foreground">Version {version} · Read only</p>
              <h2 className="text-osbre-subheading font-semibold" id="json-review-title">Review rule definition</h2>
              <p className="text-osbre-small text-muted-foreground">This technical view is generated from the form. Make changes in the rule fields.</p>
            </div>
            <Button onClick={() => reviewDialogRef.current?.close()} type="button" variant="outline">Close</Button>
          </header>
          <pre className="min-h-0 flex-1 overflow-auto bg-secondary/50 p-osbre-lg font-mono text-osbre-small leading-relaxed">{JSON.stringify(output, null, 2)}</pre>
        </div>
      </dialog>
    </>
  );
}
