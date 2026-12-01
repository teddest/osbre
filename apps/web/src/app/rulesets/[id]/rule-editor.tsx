"use client";

import { useActionState, useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { Braces, CircleAlert, CircleCheck, LoaderCircle, Plus } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { activateVersion, publishDraft, saveDraft, startDraft, type DraftSaveState } from "./actions";
import { AdvancedDraftTester } from "./draft-tester";
import { AdvancedRulesetEditor } from "@/components/advanced-ruleset-editor";
import { DecisionTableEditor } from "./decision-table-editor";

interface RuleSetDefinition extends Record<string, unknown> {
  rules?: unknown[];
}

const initialState: DraftSaveState = { status: "idle", issues: [] };
function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function expressionText(value: unknown): string {
  if (!isRecord(value)) return "[invalid expression]";
  if (value.kind === "path") {
    const binding = typeof value.binding === "string" ? value.binding : "?";
    const path = typeof value.path === "string" ? value.path : "?";
    return path.length > 0 ? `${binding}.${path}` : binding;
  }
  if (value.kind === "literal") return JSON.stringify(value.value) ?? "undefined";
  return `[${String(value.kind ?? "unknown expression")}]`;
}

const conditionOperators: Record<string, string> = {
  equals: "=",
  notEquals: "≠",
  greaterThan: ">",
  greaterThanOrEqual: "≥",
  lessThan: "<",
  lessThanOrEqual: "≤",
  in: "IN",
  contains: "CONTAINS",
};

function FactPatternNode({ pattern, index }: { pattern: unknown; index: number }) {
  const source = isRecord(pattern) ? pattern : {};
  const factType = typeof source.type === "string" ? source.type : "[unknown fact type]";
  const binding = typeof source.binding === "string" ? source.binding : `fact${index + 1}`;
  return (
    <div className="space-y-osbre-xs rounded-control border border-foreground/15 bg-background p-osbre-sm">
      <div className="flex flex-wrap items-center gap-osbre-xs">
        <Badge variant="secondary">Fact</Badge>
        <code className="font-mono text-osbre-small">{factType}</code>
        <span className="text-osbre-small text-foreground">bound as</span>
        <code className="font-mono text-osbre-small">{binding}</code>
      </div>
      {source.where !== undefined && (
        <div className="space-y-osbre-xs border-l border-border pl-osbre-md">
          <p className="text-osbre-small font-medium text-foreground">Pattern condition</p>
          <ConditionTree condition={source.where} />
        </div>
      )}
    </div>
  );
}

function ConditionTree({ condition }: { condition: unknown }) {
  if (!isRecord(condition) || typeof condition.kind !== "string") {
    return <p className="rounded-control border border-osbre-warning/40 bg-osbre-warning/10 p-osbre-sm text-osbre-small">Invalid condition node.</p>;
  }

  if (condition.kind === "compare") {
    const operator = typeof condition.operator === "string" ? conditionOperators[condition.operator] ?? condition.operator : "?";
    return (
      <div className="flex flex-wrap items-center gap-osbre-xs rounded-control border border-foreground/15 bg-background p-osbre-sm">
        <code className="break-all font-mono text-osbre-small">{expressionText(condition.left)}</code>
        <Badge variant="secondary">{operator}</Badge>
        <code className="break-all font-mono text-osbre-small">{expressionText(condition.right)}</code>
      </div>
    );
  }

  if (condition.kind === "all" || condition.kind === "any") {
    const children = Array.isArray(condition.conditions) ? condition.conditions : [];
    const label = condition.kind === "all" ? "ALL — every condition must match" : "ANY — at least one condition must match";
    return (
      <section className="space-y-osbre-sm rounded-card border border-foreground/15 bg-secondary p-osbre-sm">
        <div className="flex flex-wrap items-center gap-osbre-xs">
          <Badge variant={condition.kind === "all" ? "secondary" : "info"}>{condition.kind.toUpperCase()}</Badge>
          <p className="text-osbre-small font-medium">{label}</p>
        </div>
        {children.length > 0 ? (
          <div className="space-y-osbre-xs border-l border-border pl-osbre-md">
            {children.map((child, index) => <ConditionTree condition={child} key={`${condition.kind}-${index}`} />)}
          </div>
        ) : <p className="text-osbre-small text-muted-foreground">No child conditions.</p>}
      </section>
    );
  }

  if (condition.kind === "not") {
    return (
      <section className="space-y-osbre-xs rounded-card border border-foreground/15 bg-secondary p-osbre-sm">
        <Badge variant="secondary">NOT</Badge>
        <div className="border-l border-border pl-osbre-md"><ConditionTree condition={condition.condition} /></div>
      </section>
    );
  }

  if (condition.kind === "exists" || condition.kind === "notExists") {
    const pattern = isRecord(condition.pattern) ? condition.pattern : {};
    return (
      <section className="space-y-osbre-xs rounded-card border border-foreground/15 bg-secondary p-osbre-sm">
        <div className="flex flex-wrap items-center gap-osbre-xs">
          <Badge variant={condition.kind === "exists" ? "info" : "secondary"}>{condition.kind === "exists" ? "EXISTS" : "NOT EXISTS"}</Badge>
          <span className="text-osbre-small">{typeof pattern.type === "string" ? pattern.type : "[unknown fact type]"}</span>
          <span className="text-osbre-small text-foreground">as</span>
          <code className="font-mono text-osbre-small">{typeof pattern.binding === "string" ? pattern.binding : "[unknown binding]"}</code>
        </div>
        {pattern.where !== undefined && (
          <div className="space-y-osbre-xs border-l border-border pl-osbre-md">
            <p className="text-osbre-small font-medium text-muted-foreground">Matching fact condition</p>
            <ConditionTree condition={pattern.where} />
          </div>
        )}
      </section>
    );
  }

  return <p className="rounded-control border border-osbre-warning/40 bg-osbre-warning/10 p-osbre-sm text-osbre-small">Unsupported condition node: {condition.kind}</p>;
}

function RuleLogicTree({ rule, index }: { rule: unknown; index: number }) {
  const source = isRecord(rule) ? rule : {};
  const patterns = Array.isArray(source.when) ? source.when : [];
  const actions = Array.isArray(source.actions) ? source.actions : [];
  const ruleId = typeof source.id === "string" ? source.id : `Rule ${index + 1}`;
  const priority = typeof source.priority === "number" ? source.priority : null;

  return (
    <article className="space-y-osbre-md rounded-card border border-foreground/15 bg-background p-osbre-md md:p-osbre-lg">
      <header className="flex flex-wrap items-center justify-between gap-osbre-sm">
        <h3 className="font-mono text-osbre-body font-semibold">{ruleId}</h3>
        {priority !== null && <Badge variant="secondary">Priority {priority}</Badge>}
      </header>

      <section className="space-y-osbre-sm">
        <div className="flex flex-wrap items-center gap-osbre-xs">
          <h4 className="text-osbre-small font-semibold uppercase tracking-wide text-foreground">Fact patterns</h4>
          {patterns.length > 1 && <Badge variant="secondary">JOIN · ALL</Badge>}
        </div>
        {patterns.length > 0
          ? patterns.map((pattern, patternIndex) => <FactPatternNode index={patternIndex} key={`${ruleId}-pattern-${patternIndex}`} pattern={pattern} />)
          : <p className="rounded-control border border-dashed border-border p-osbre-sm text-osbre-small text-muted-foreground">No input fact patterns.</p>}
      </section>

      <section className="space-y-osbre-sm">
        <h4 className="text-osbre-small font-semibold uppercase tracking-wide text-foreground">Condition tree</h4>
        {source.condition === undefined
          ? <p className="rounded-control border border-dashed border-border p-osbre-sm text-osbre-small text-muted-foreground">No additional condition.</p>
          : <ConditionTree condition={source.condition} />}
      </section>

      <section className="space-y-osbre-sm">
        <h4 className="text-osbre-small font-semibold uppercase tracking-wide text-foreground">Actions</h4>
        {actions.length > 0 ? (
          <ol className="space-y-osbre-xs">
            {actions.map((actionValue, actionIndex) => {
              const action = isRecord(actionValue) ? actionValue : {};
              const kind = typeof action.kind === "string" ? action.kind : "unknown";
              const actionType = typeof action.type === "string" ? action.type : typeof action.binding === "string" ? action.binding : "";
              const dataKey = kind === "assertFact" || kind === "inferFact" ? "data" : "payload";
              const data = action[dataKey];
              return (
                <li className="space-y-osbre-xs rounded-control border border-foreground/15 bg-background p-osbre-sm" key={`${ruleId}-action-${actionIndex}`}>
                  <div className="flex flex-wrap items-center gap-osbre-xs">
                    <Badge variant="secondary">{kind}</Badge>
                    {actionType && <code className="font-mono text-osbre-small">{actionType}</code>}
                  </div>
                  {data !== undefined && (
                    <details className="rounded-control border border-foreground/15 bg-secondary">
                      <summary className="cursor-pointer px-osbre-sm py-osbre-xs text-osbre-small font-medium">{kind === "inferFact" ? "Inferred fact template" : kind === "assertFact" ? "Asserted fact data" : "Action payload"}</summary>
                      <pre className="overflow-x-auto border-t border-border p-osbre-sm font-mono text-osbre-small">{JSON.stringify(data, null, 2) ?? "null"}</pre>
                    </details>
                  )}
                </li>
              );
            })}
          </ol>
        ) : <p className="rounded-control border border-dashed border-border p-osbre-sm text-osbre-small text-muted-foreground">No actions.</p>}
      </section>
    </article>
  );
}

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
  const [advancedDefinition, setAdvancedDefinition] = useState<RuleSetDefinition>(parsed);
  const [advancedValid, setAdvancedValid] = useState(true);
  const editable = status === "draft";
  const output = advancedDefinition;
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

  if (parsed.kind === "decisionTable") {
    return <DecisionTableEditor definition={definition} rulesetId={rulesetId} status={status} version={version} versionId={versionId} />;
  }

  return (
    <>
      <Card>
        <CardHeader className="flex flex-row flex-wrap items-start justify-between gap-osbre-md">
          <div className="space-y-osbre-xs">
            <div className="flex flex-wrap items-center gap-osbre-xs">
              <CardTitle>Rule editor</CardTitle>
              <Badge variant={editable ? "info" : "outline"}>{editable ? `Editable draft · v${version}` : `${status} · v${version}`}</Badge>
            </div>
            <CardDescription>
              {editable
                ? "Edit rule patterns, nested conditions, actions, and named queries with structured controls. Changes stay in this draft until it is published."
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
              <div className="space-y-osbre-md">
                <p className="text-osbre-small text-muted-foreground">Edit fact patterns, nested conditions, all action types, and named queries. Use Review JSON to inspect the generated definition.</p>
                <AdvancedRulesetEditor definition={advancedDefinition} onChange={setAdvancedDefinition} onValidityChange={setAdvancedValid} />
                <input name="definition" type="hidden" value={JSON.stringify(output)} />
              </div>



              <div className="flex flex-wrap justify-end gap-osbre-sm">
                <Button disabled={pending || !advancedValid} name="intent" value="validate" type="submit" variant="outline">
                  {pending ? <LoaderCircle aria-hidden="true" className="animate-spin" /> : <CircleCheck aria-hidden="true" />}
                  Validate rules
                </Button>
                <Button disabled={pending || !advancedValid || !isDirty} name="intent" value="save" type="submit">
                  {pending && <LoaderCircle aria-hidden="true" className="animate-spin" />}
                  Save draft
                </Button>
              </div>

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

            <div className="space-y-osbre-md">
              {(Array.isArray(parsed.rules) ? parsed.rules : []).length > 0 ? (
                (parsed.rules as unknown[]).map((rule, index) => <RuleLogicTree index={index} key={`read-only-rule-${index}`} rule={rule} />)
              ) : (
                <p className="rounded-control border border-dashed border-border p-osbre-lg text-osbre-body text-muted-foreground">There are no rules in this version yet.</p>
              )}
            </div>
          </CardContent>
        )}
      </Card>

      {editable && (
        <>
          <AdvancedDraftTester definition={output} />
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
              <p className="text-osbre-small text-muted-foreground">This is the generated data-only definition. Edit the structured form rather than changing JSON here.</p>
            </div>
            <Button onClick={() => reviewDialogRef.current?.close()} type="button" variant="outline">Close</Button>
          </header>
          <pre className="min-h-0 flex-1 overflow-auto bg-secondary/50 p-osbre-lg font-mono text-osbre-small leading-relaxed">{JSON.stringify(output, null, 2)}</pre>
        </div>
      </dialog>
    </>
  );
}
