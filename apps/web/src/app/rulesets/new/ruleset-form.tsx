"use client";

import { useActionState, useEffect, useRef, useState, type ChangeEvent } from "react";
import Link from "next/link";
import { ArrowLeft, Braces, Check, CircleAlert, CircleCheck, LoaderCircle, Plus, Trash2, Upload } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { submitRuleset, type RulesetFormState } from "./actions";
import { parseDecisionTableCsv } from "../[id]/decision-table-csv";

type RuleComparisonOperator = "equals" | "notEquals" | "greaterThan" | "greaterThanOrEqual" | "lessThan" | "lessThanOrEqual" | "in" | "contains";

interface RuleDraft {
  key: number;
  id: string;
  priority: string;
  factType: string;
  binding: string;
  field: string;
  operator: RuleComparisonOperator;
  value: string;
  valueType: "text" | "number" | "boolean" | "json";
  command: string;
  reason: string;
}

const initialState: RulesetFormState = { status: "idle", issues: [] };
const operators: Array<{ value: RuleComparisonOperator; label: string }> = [
  { value: "equals", label: "is equal to" },
  { value: "notEquals", label: "is not equal to" },
  { value: "greaterThan", label: "is greater than" },
  { value: "greaterThanOrEqual", label: "is at least" },
  { value: "lessThan", label: "is less than" },
  { value: "lessThanOrEqual", label: "is at most" },
  { value: "in", label: "is one of (JSON array)" },
  { value: "contains", label: "contains" },
];

const fieldClass = "min-h-11 w-full rounded-control border border-input bg-background px-osbre-sm text-osbre-body font-normal outline-none focus-visible:ring-2 focus-visible:ring-ring";

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function formatTableCell(value: unknown): string {
  if (isRecord(value) && Object.keys(value).length === 1 && value.kind === "any") return "Any value";
  if (typeof value === "string") return value;
  return JSON.stringify(value) ?? "Not set";
}

function readableOperator(value: unknown): string {
  if (typeof value !== "string") return "equals";
  const labels: Record<string, string> = {
    equals: "is equal to",
    notEquals: "is not equal to",
    greaterThan: "is greater than",
    greaterThanOrEqual: "is at least",
    lessThan: "is less than",
    lessThanOrEqual: "is at most",
    in: "is one of",
    contains: "contains",
  };
  return labels[value] ?? value;
}

function slugify(value: string, fallback: string): string {
  const slug = value.trim().toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
  return slug || fallback;
}

function createRule(key: number): RuleDraft {
  return {
    key,
    id: key === 1 ? "high-value-order-review" : `rule-${key}`,
    priority: String(100 - (key - 1) * 10),
    factType: "order",
    binding: "order",
    field: "total",
    operator: "greaterThanOrEqual",
    value: "1000",
    valueType: "number",
    command: "requireManualReview",
    reason: "Order total meets the manual-review threshold",
  };
}

function parseRuleValue(rule: RuleDraft): { valid: true; value: unknown } | { valid: false } {
  if (rule.valueType === "text") return rule.value.length > 0 ? { valid: true, value: rule.value } : { valid: false };
  if (rule.valueType === "number") {
    const value = Number(rule.value);
    return rule.value.trim().length > 0 && Number.isFinite(value) ? { valid: true, value } : { valid: false };
  }
  if (rule.valueType === "boolean") {
    return rule.value === "true" || rule.value === "false"
      ? { valid: true, value: rule.value === "true" }
      : { valid: false };
  }
  try {
    return { valid: true, value: JSON.parse(rule.value) as unknown };
  } catch {
    return { valid: false };
  }
}

function buildRuleDefinition(key: string, rules: RuleDraft[]): Record<string, unknown> | null {
  if (rules.length === 0) return null;
  const builtRules: Array<Record<string, unknown>> = [];
  for (const [index, rule] of rules.entries()) {
    const factType = rule.factType.trim();
    const binding = rule.binding.trim();
    const field = rule.field.trim();
    const command = rule.command.trim();
    const priority = Number(rule.priority);
    const value = parseRuleValue(rule);
    if (!factType || !binding || !field || !command || !Number.isInteger(priority) || priority < 0 || !value.valid) return null;

    const escapedPath = `${binding}.${field}`;
    builtRules.push({
      id: slugify(rule.id, `rule-${index + 1}`),
      priority,
      when: [{ type: factType, binding }],
      condition: {
        kind: "compare",
        operator: rule.operator,
        left: { kind: "path", binding, path: field },
        right: { kind: "literal", value: value.value },
      },
      actions: [{
        kind: "emitCommand",
        type: command,
        payload: {
          factId: { $path: `${binding}.id` },
          matchedValue: { $path: escapedPath },
          reason: rule.reason.trim() || "The rule conditions were met.",
        },
      }],
    });
  }

  return {
    id: slugify(key, "new-ruleset"),
    version: 1,
    operatorVersion: "v1",
    rules: builtRules,
  };
}

function normalizeDecisionTable(value: Record<string, unknown>, key: string): Record<string, unknown> {
  return {
    ...value,
    id: slugify(key, typeof value.id === "string" ? value.id : "decision-table"),
    version: 1,
    operatorVersion: "v1",
  };
}

export function RulesetForm() {
  const [state, formAction, pending] = useActionState(submitRuleset, initialState);
  const [rules, setRules] = useState<RuleDraft[]>([createRule(1)]);
  const [key, setKey] = useState("");
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [tableDefinition, setTableDefinition] = useState<Record<string, unknown> | null>(null);
  const [importFeedback, setImportFeedback] = useState<{ kind: "success" | "error"; message: string } | null>(null);
  const [previewOpen, setPreviewOpen] = useState(false);
  const importInputRef = useRef<HTMLInputElement>(null);
  const previewDialogRef = useRef<HTMLDialogElement>(null);
  const definition = tableDefinition === null ? buildRuleDefinition(key, rules) : normalizeDecisionTable(tableDefinition, key);
  const serializedDefinition = definition === null ? "" : JSON.stringify(definition, null, 2);
  const importedColumns = tableDefinition && Array.isArray(tableDefinition.columns) ? tableDefinition.columns.filter(isRecord) : [];
  const importedRows = tableDefinition && Array.isArray(tableDefinition.rows) ? tableDefinition.rows : [];

  useEffect(() => {
    if (previewOpen && !previewDialogRef.current?.open) previewDialogRef.current?.showModal();
  }, [previewOpen]);

  function updateRule(index: number, change: Partial<RuleDraft>) {
    setRules((current) => current.map((rule, ruleIndex) => ruleIndex === index ? { ...rule, ...change } : rule));
  }

  function handleImportFile(event: ChangeEvent<HTMLInputElement>) {
    const input = event.currentTarget;
    const file = input.files?.[0];
    input.value = "";
    if (!file) return;
    if (file.size > 500_000) {
      setImportFeedback({ kind: "error", message: "Keep decision-table files under 500 KB." });
      return;
    }

    const isCsv = file.name.toLowerCase().endsWith(".csv") || file.type === "text/csv";
    void file.text().then((contents) => {
      let parsed: unknown;
      try {
        parsed = isCsv
          ? parseDecisionTableCsv(contents, { id: key || "decision-table", version: 1, operatorVersion: "v1", hitPolicy: "first", factType: "order", binding: "order", commandType: "decisionResult" })
          : JSON.parse(contents) as unknown;
      } catch (error) {
        setImportFeedback({ kind: "error", message: error instanceof Error ? error.message : isCsv ? "This file is not valid decision-table CSV." : "This file is not valid JSON." });
        return;
      }
      if (!isRecord(parsed) || parsed.kind !== "decisionTable") {
        setImportFeedback({ kind: "error", message: "Import a native decision-table JSON or CSV file. Build rule-based definitions with the form." });
        return;
      }
      setTableDefinition(parsed);
      setImportFeedback({
        kind: "success",
        message: isCsv
          ? "Decision-table CSV loaded. Review its JSON preview and validate before creating the draft."
          : "Native decision table loaded. Review its JSON preview and validate before creating the draft.",
      });
    }).catch(() => setImportFeedback({ kind: "error", message: "Could not read this file. Try exporting it again and retry." }));
  }

  return (
    <div className="mx-auto w-full max-w-5xl space-y-osbre-lg">
      <Link href="/rulesets" className="inline-flex items-center gap-osbre-xs text-osbre-body text-muted-foreground hover:text-foreground">
        <ArrowLeft aria-hidden="true" className="size-4" />
        Back to rulesets
      </Link>

      <div className="space-y-osbre-xs">
        <p className="font-mono text-osbre-eyebrow font-medium uppercase text-muted-foreground">Rulesets / New</p>
        <h1 className="text-osbre-heading font-semibold">Create a ruleset</h1>
        <p className="max-w-2xl text-osbre-body text-muted-foreground">
          Build a rule with fields and controls, or import a native decision table. The JSON preview is generated from your form; no JSON editing is required.
        </p>
      </div>

      <form action={formAction} className="space-y-osbre-lg">
        <Card>
          <CardHeader>
            <CardTitle>Ruleset details</CardTitle>
            <CardDescription>The key is a stable, lowercase identifier. It is also written into the generated ruleset definition.</CardDescription>
          </CardHeader>
          <CardContent className="grid gap-osbre-md md:grid-cols-2">
            <label className="grid gap-osbre-xxs text-osbre-body font-medium">
              Key
              <input
                autoComplete="off"
                className={fieldClass}
                maxLength={128}
                name="key"
                onChange={(event) => setKey(event.target.value)}
                pattern="[a-z0-9]+(-[a-z0-9]+)*"
                placeholder="order-review"
                required
                value={key}
              />
            </label>
            <label className="grid gap-osbre-xxs text-osbre-body font-medium">
              Name
              <input
                className={fieldClass}
                maxLength={160}
                name="name"
                onChange={(event) => setName(event.target.value)}
                placeholder="High-value order review"
                required
                value={name}
              />
            </label>
            <label className="grid gap-osbre-xxs text-osbre-body font-medium md:col-span-2">
              Description <span className="font-normal text-muted-foreground">(optional)</span>
              <textarea
                className="resize-y rounded-control border border-input bg-background px-osbre-sm py-osbre-xs text-osbre-body font-normal outline-none focus-visible:ring-2 focus-visible:ring-ring"
                maxLength={500}
                rows={3}
                name="description"
                onChange={(event) => setDescription(event.target.value)}
                placeholder="What business decision does this ruleset support?"
                value={description}
              />
            </label>
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="flex flex-row flex-wrap items-start justify-between gap-osbre-md">
            <div className="space-y-osbre-xxs">
              <CardTitle>{tableDefinition === null ? "Build rules" : "Imported decision table"}</CardTitle>
              <CardDescription>
                {tableDefinition === null
                  ? "Each rule matches a fact field to a value and emits a command. Add rules for additional decision cases."
                  : "This native table was imported from a file. Preview its normalized JSON before validation and draft creation."}
              </CardDescription>
            </div>
            <div className="flex flex-wrap gap-osbre-xs">
              <input accept=".json,.csv,application/json,text/csv" aria-label="Import decision table file" className="sr-only" onChange={handleImportFile} ref={importInputRef} type="file" />
              <Button disabled={pending} onClick={() => importInputRef.current?.click()} type="button" variant="outline"><Upload aria-hidden="true" /> Import decision table</Button>
              <Button disabled={pending || definition === null} onClick={() => setPreviewOpen(true)} type="button" variant="outline"><Braces aria-hidden="true" /> Preview JSON</Button>
              {tableDefinition !== null && (
                <Button disabled={pending} onClick={() => { setTableDefinition(null); setImportFeedback(null); }} type="button" variant="outline">Use rule form</Button>
              )}
            </div>
          </CardHeader>
          <CardContent className="space-y-osbre-md">
            {importFeedback && (
              <p aria-live="polite" className={importFeedback.kind === "success" ? "rounded-control border border-osbre-link/30 bg-osbre-link-soft/40 p-osbre-md text-osbre-body" : "rounded-control border border-osbre-error/30 bg-osbre-error/5 p-osbre-md text-osbre-body"} role={importFeedback.kind === "error" ? "alert" : "status"}>
                {importFeedback.message}
              </p>
            )}

            {tableDefinition === null ? (
              <div className="space-y-osbre-md">
                {rules.length === 0 && (
                  <p className="rounded-control border border-dashed border-border p-osbre-lg text-osbre-body text-muted-foreground">No rules yet. Add a rule to define this ruleset.</p>
                )}
                {rules.map((rule, index) => {
                  const fieldId = `rule-${rule.key}-field`;
                  const valueId = `rule-${rule.key}-value`;
                  const valueTypeId = `rule-${rule.key}-value-type`;
                  const parsedValue = parseRuleValue(rule);
                  return (
                    <section className="space-y-osbre-md rounded-card border border-border bg-background p-osbre-md md:p-osbre-lg" key={rule.key}>
                      <header className="flex flex-wrap items-start justify-between gap-osbre-sm">
                        <div className="space-y-osbre-xxs">
                          <p className="font-mono text-osbre-eyebrow font-medium uppercase text-muted-foreground">Rule {String(index + 1).padStart(2, "0")}</p>
                          <h2 className="text-osbre-subheading font-semibold">When these details match</h2>
                        </div>
                        <Button aria-label={`Remove rule ${index + 1}`} onClick={() => setRules((current) => current.filter((item) => item.key !== rule.key))} type="button" variant="ghost" size="sm">
                          <Trash2 aria-hidden="true" /> Remove
                        </Button>
                      </header>

                      <div className="grid gap-osbre-md md:grid-cols-2">
                        <label className="grid gap-osbre-xxs text-osbre-body font-medium">
                          Rule name
                          <input className={fieldClass} maxLength={120} onChange={(event) => updateRule(index, { id: event.target.value })} required value={rule.id} />
                        </label>
                        <label className="grid gap-osbre-xxs text-osbre-body font-medium">
                          Priority
                          <input className={fieldClass} min="0" step="1" type="number" onChange={(event) => updateRule(index, { priority: event.target.value })} required value={rule.priority} />
                        </label>
                      </div>

                      <div className="rounded-control bg-secondary p-osbre-md">
                        <p className="mb-osbre-sm text-osbre-small font-medium">IF</p>
                        <div className="grid gap-osbre-sm md:grid-cols-3">
                          <label className="grid gap-osbre-xxs text-osbre-body font-medium">
                            Fact type
                            <input className={fieldClass} maxLength={128} onChange={(event) => updateRule(index, { factType: event.target.value })} placeholder="order" required value={rule.factType} />
                          </label>
                          <label className="grid gap-osbre-xxs text-osbre-body font-medium">
                            Binding name
                            <input className={fieldClass} maxLength={64} onChange={(event) => updateRule(index, { binding: event.target.value })} pattern="[A-Za-z_][A-Za-z0-9_-]*" placeholder="order" required value={rule.binding} />
                          </label>
                          <label className="grid gap-osbre-xxs text-osbre-body font-medium" htmlFor={fieldId}>
                            Field path
                            <input className={fieldClass} id={fieldId} maxLength={256} onChange={(event) => updateRule(index, { field: event.target.value })} placeholder="total" required value={rule.field} />
                          </label>
                        </div>
                        <div className="mt-osbre-sm grid gap-osbre-sm md:grid-cols-3">
                          <label className="grid gap-osbre-xxs text-osbre-body font-medium">
                            Comparison
                            <select className={fieldClass} onChange={(event) => updateRule(index, { operator: event.target.value as RuleComparisonOperator })} value={rule.operator}>
                              {operators.map((operator) => <option key={operator.value} value={operator.value}>{operator.label}</option>)}
                            </select>
                          </label>
                          <label className="grid gap-osbre-xxs text-osbre-body font-medium" htmlFor={valueTypeId}>
                            Value type
                            <select className={fieldClass} id={valueTypeId} onChange={(event) => updateRule(index, { valueType: event.target.value as RuleDraft["valueType"] })} value={rule.valueType}>
                              <option value="text">Text</option>
                              <option value="number">Number</option>
                              <option value="boolean">Yes / no</option>
                              <option value="json">JSON value</option>
                            </select>
                          </label>
                          <label className="grid gap-osbre-xxs text-osbre-body font-medium" htmlFor={valueId}>
                            Compare value
                            {rule.valueType === "boolean" ? (
                              <select className={fieldClass} id={valueId} onChange={(event) => updateRule(index, { value: event.target.value })} value={rule.value}>
                                <option value="true">Yes</option>
                                <option value="false">No</option>
                              </select>
                            ) : (
                              <input
                                className={fieldClass}
                                id={valueId}
                                onChange={(event) => updateRule(index, { value: event.target.value })}
                                placeholder={rule.valueType === "json" ? '["gold", "silver"]' : rule.valueType === "number" ? "1000" : "approved"}
                                required
                                type={rule.valueType === "number" ? "number" : "text"}
                                value={rule.value}
                              />
                            )}
                          </label>
                        </div>
                        {!parsedValue.valid && <p className="mt-osbre-xs text-osbre-small text-osbre-error">Enter a valid value for the selected type{rule.valueType === "json" ? " (for example, a JSON array)" : ""}.</p>}
                      </div>

                      <div className="grid items-start gap-osbre-md md:grid-cols-2">
                        <label className="grid gap-osbre-xxs text-osbre-body font-medium">
                          Then emit command
                          <input className={fieldClass} maxLength={128} onChange={(event) => updateRule(index, { command: event.target.value })} placeholder="requireManualReview" required value={rule.command} />
                        </label>
                        <label className="grid gap-osbre-xxs text-osbre-body font-medium">
                          Reason
                          <input className={fieldClass} maxLength={300} onChange={(event) => updateRule(index, { reason: event.target.value })} placeholder="The rule conditions were met." value={rule.reason} />
                        </label>
                      </div>
                      <p className="text-osbre-small text-muted-foreground">The generated command includes the matched fact ID and field value. Advanced joins, inference, and named queries can be added after creating the draft.</p>
                    </section>
                  );
                })}

                <Button disabled={pending} onClick={() => setRules((current) => [...current, createRule(Math.max(0, ...current.map((rule) => rule.key)) + 1)])} type="button" variant="outline">
                  <Plus aria-hidden="true" /> Add a rule
                </Button>
              </div>
            ) : (
              <div className="space-y-osbre-sm">
                <div className="grid gap-osbre-sm rounded-control border border-border bg-secondary p-osbre-md text-osbre-body sm:grid-cols-3">
                  <p><span className="font-medium">Fact type:</span> {String(tableDefinition.factType ?? "Not set")}</p>
                  <p><span className="font-medium">Hit policy:</span> {String(tableDefinition.hitPolicy ?? "first")}</p>
                  <p><span className="font-medium">Rows:</span> {importedRows.length}</p>
                </div>
                {importedColumns.length > 0 && importedRows.length > 0 ? (
                  <ol aria-label="Imported decision rows" className="space-y-osbre-sm">
                    {importedRows.map((row, rowIndex) => {
                      const entry = isRecord(row) ? row : {};
                      const cells = Array.isArray(entry.cells) ? entry.cells : [];
                      return (
                        <li key={String(entry.id ?? rowIndex)}>
                          <article className="space-y-osbre-md rounded-card border border-border bg-background p-osbre-md">
                            <header className="flex flex-wrap items-center justify-between gap-osbre-sm">
                              <h3 className="font-mono text-osbre-body font-semibold">{String(entry.id ?? `Row ${rowIndex + 1}`)}</h3>
                              <Badge variant="secondary">{String(entry.commandType ?? "Command not set")}</Badge>
                            </header>
                            <section className="space-y-osbre-xs">
                              <h4 className="text-osbre-small font-semibold text-foreground">Input conditions</h4>
                              <dl className="grid gap-osbre-xs sm:grid-cols-2 xl:grid-cols-4">
                                {importedColumns.map((column, columnIndex) => (
                                  <div className="min-w-0 rounded-control border border-border bg-secondary/50 p-osbre-sm" key={String(column.id ?? columnIndex)}>
                                    <dt className="break-words text-osbre-small font-medium">{String(column.path ?? column.id ?? `Input ${columnIndex + 1}`)}</dt>
                                    <dd className="mt-osbre-xxs break-words font-mono text-osbre-small text-foreground">{formatTableCell(cells[columnIndex])}</dd>
                                    <dd className="mt-osbre-xxs text-osbre-small text-muted-foreground">{readableOperator(column.operator)}</dd>
                                  </div>
                                ))}
                              </dl>
                            </section>
                            <section className="min-w-0 space-y-osbre-xs">
                              <h4 className="text-osbre-small font-semibold text-foreground">Command payload</h4>
                              <pre className="max-h-64 overflow-auto whitespace-pre-wrap break-words rounded-control border border-border bg-secondary p-osbre-sm font-mono text-osbre-small">{JSON.stringify(entry.payload ?? {}, null, 2)}</pre>
                            </section>
                          </article>
                        </li>
                      );
                    })}
                  </ol>
                ) : (
                  <p className="rounded-control border border-osbre-warning/40 bg-osbre-warning/10 p-osbre-md text-osbre-small">The table has no previewable rows or columns. API validation will show the definition issues.</p>
                )}
              </div>
            )}

            <input name="definition" type="hidden" value={serializedDefinition} />
            <p className="text-osbre-small text-muted-foreground">
              {tableDefinition === null
                ? "The JSON preview updates as you edit the form. The ruleset key, version, and operator version are assigned automatically."
                : "Imported tables are validated by the API before the draft is created. Change the ruleset key above to set the definition ID."}
            </p>
          </CardContent>
        </Card>

        {state.status !== "idle" && (
          <div
            aria-live="polite"
            className={state.status === "valid"
              ? "rounded-control border border-osbre-link/30 bg-osbre-link-soft/40 p-osbre-md text-osbre-body"
              : state.status === "invalid" || state.status === "error"
                ? "rounded-control border border-osbre-error/30 bg-osbre-error/5 p-osbre-md text-osbre-body"
                : ""}
          >
            <div className="flex items-start gap-osbre-xs">
              {state.status === "valid"
                ? <CircleCheck aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-osbre-link" />
                : <CircleAlert aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-osbre-error" />}
              <div className="space-y-osbre-xs">
                <p>{state.message}</p>
                {state.issues.length > 0 && (
                  <ul className="list-inside list-disc space-y-osbre-xxs text-osbre-small">
                    {state.issues.map((issue, index) => (
                      <li key={`${issue.path}-${issue.code}-${index}`}>
                        <span className="font-mono">{issue.path || "definition"}</span>: {issue.message}
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            </div>
          </div>
        )}

        <div className="flex flex-wrap items-center justify-end gap-osbre-sm">
          <Button disabled={pending || definition === null} name="intent" value="validate" variant="outline" type="submit">
            {pending ? <LoaderCircle aria-hidden="true" className="animate-spin" /> : <Check aria-hidden="true" />}
            Validate rules
          </Button>
          <Button disabled={pending || definition === null} name="intent" value="create" type="submit">
            {pending && <LoaderCircle aria-hidden="true" className="animate-spin" />}
            Create draft
          </Button>
        </div>
      </form>

      <dialog
        aria-labelledby="new-ruleset-json-preview-title"
        className="m-auto max-h-[85vh] w-[calc(100%-2rem)] max-w-3xl overflow-hidden rounded-card border border-border bg-card p-0 text-foreground shadow-xl backdrop:bg-foreground/50"
        onCancel={(event) => { event.preventDefault(); previewDialogRef.current?.close(); setPreviewOpen(false); }}
        onClose={() => setPreviewOpen(false)}
        onClick={(event) => { if (event.target === event.currentTarget) previewDialogRef.current?.close(); }}
        ref={previewDialogRef}
      >
        <div className="flex max-h-[85vh] flex-col">
          <header className="flex items-start justify-between gap-osbre-md border-b border-border p-osbre-lg">
            <div className="space-y-osbre-xxs">
              <p className="font-mono text-osbre-eyebrow font-medium uppercase text-muted-foreground">{tableDefinition === null ? "Generated from form" : "Imported decision table"} · Read only</p>
              <h2 className="text-osbre-subheading font-semibold" id="new-ruleset-json-preview-title">Ruleset JSON preview</h2>
              <p className="text-osbre-small text-muted-foreground">This formatted JSON is validated and saved as the draft definition.</p>
            </div>
            <Button onClick={() => previewDialogRef.current?.close()} type="button" variant="outline">Close</Button>
          </header>
          <pre className="min-h-0 flex-1 overflow-auto bg-secondary p-osbre-lg font-mono text-osbre-small leading-relaxed">{serializedDefinition || "Complete the required form fields to generate a valid definition."}</pre>
        </div>
      </dialog>
    </div>
  );
}
