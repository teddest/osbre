"use client";

import { useActionState, useEffect, useRef, useState, type ChangeEvent } from "react";
import Link from "next/link";
import { ArrowLeft, Braces, Check, CircleAlert, CircleCheck, LoaderCircle, Upload } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { AdvancedRulesetEditor } from "@/components/advanced-ruleset-editor";
import { parseDecisionTableCsv } from "../[id]/decision-table-csv";
import { submitRuleset, type RulesetFormState } from "./actions";

interface RecordValue { [key: string]: unknown }

const initialState: RulesetFormState = { status: "idle", issues: [] };
const initialRuleDefinition: RecordValue = {
  id: "new-ruleset",
  version: 1,
  operatorVersion: "v1",
  rules: [{
    id: "high-value-order-review",
    priority: 100,
    when: [{ type: "order", binding: "order" }],
    condition: {
      kind: "compare",
      operator: "greaterThanOrEqual",
      left: { kind: "path", binding: "order", path: "total" },
      right: { kind: "literal", value: 1000 },
    },
    actions: [{
      kind: "emitCommand",
      type: "requireManualReview",
      payload: {
        orderId: { $path: "order.id" },
        reason: "Order total meets the manual-review threshold",
      },
    }],
  }],
};

const fieldClass = "min-h-11 w-full rounded-control border border-input bg-background px-osbre-sm text-osbre-body font-normal outline-none focus-visible:ring-2 focus-visible:ring-ring";

function isRecord(value: unknown): value is RecordValue {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function slugify(value: string, fallback: string): string {
  const slug = value.trim().toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
  return slug || fallback;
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

function normalizeDecisionTable(value: RecordValue, key: string): RecordValue {
  return {
    ...value,
    id: slugify(key, typeof value.id === "string" ? value.id : "decision-table"),
    version: 1,
    operatorVersion: "v1",
  };
}

export function RulesetForm() {
  const [state, formAction, pending] = useActionState(submitRuleset, initialState);
  const [ruleDefinition, setRuleDefinition] = useState(initialRuleDefinition);
  const [structuredValid, setStructuredValid] = useState(true);
  const [key, setKey] = useState("");
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [tableDefinition, setTableDefinition] = useState<RecordValue | null>(null);
  const [importFeedback, setImportFeedback] = useState<{ kind: "success" | "error"; message: string } | null>(null);
  const [previewOpen, setPreviewOpen] = useState(false);
  const importInputRef = useRef<HTMLInputElement>(null);
  const previewDialogRef = useRef<HTMLDialogElement>(null);
  const definition = tableDefinition === null
    ? { ...ruleDefinition, id: slugify(key, "new-ruleset"), version: 1, operatorVersion: "v1" }
    : normalizeDecisionTable(tableDefinition, key);
  const serializedDefinition = JSON.stringify(definition, null, 2);
  const importedColumns = tableDefinition && Array.isArray(tableDefinition.columns) ? tableDefinition.columns.filter(isRecord) : [];
  const importedRows = tableDefinition && Array.isArray(tableDefinition.rows) ? tableDefinition.rows : [];

  useEffect(() => {
    if (previewOpen && !previewDialogRef.current?.open) previewDialogRef.current?.showModal();
  }, [previewOpen]);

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
          ? "Decision-table CSV loaded. Review its rows and JSON preview, then validate before creating the draft."
          : "Native decision table loaded. Review its rows and JSON preview, then validate before creating the draft.",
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
          Define rules with structured controls or import a native decision table. Review the generated JSON before validating and creating the draft.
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
              <input autoComplete="off" className={fieldClass} maxLength={128} name="key" onChange={(event) => setKey(event.target.value)} pattern="[a-z0-9]+(-[a-z0-9]+)*" placeholder="order-review" required value={key} />
            </label>
            <label className="grid gap-osbre-xxs text-osbre-body font-medium">
              Name
              <input className={fieldClass} maxLength={160} name="name" onChange={(event) => setName(event.target.value)} placeholder="High-value order review" required value={name} />
            </label>
            <label className="grid gap-osbre-xxs text-osbre-body font-medium md:col-span-2">
              Description <span className="font-normal text-muted-foreground">(optional)</span>
              <textarea className="resize-y rounded-control border border-input bg-background px-osbre-sm py-osbre-xs text-osbre-body font-normal outline-none focus-visible:ring-2 focus-visible:ring-ring" maxLength={500} rows={3} name="description" onChange={(event) => setDescription(event.target.value)} placeholder="What business decision does this ruleset support?" value={description} />
            </label>
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="flex flex-row flex-wrap items-start justify-between gap-osbre-md">
            <div className="space-y-osbre-xxs">
              <CardTitle>{tableDefinition === null ? "Ruleset editor" : "Imported decision table"}</CardTitle>
              <CardDescription>
                {tableDefinition === null
                  ? "Build fact patterns, nested conditions, inference or command actions, and named queries with the structured editor."
                  : "This native table was imported from a file. Review its rows and generated JSON; the API validates the table before draft creation."}
              </CardDescription>
            </div>
            <div className="flex flex-wrap gap-osbre-xs">
              <input accept=".json,.csv,application/json,text/csv" aria-label="Import decision table file" className="sr-only" onChange={handleImportFile} ref={importInputRef} type="file" />
              <Button disabled={pending} onClick={() => importInputRef.current?.click()} type="button" variant="outline"><Upload aria-hidden="true" /> Import decision table</Button>
              <Button disabled={pending || (tableDefinition === null && !structuredValid)} onClick={() => setPreviewOpen(true)} type="button" variant="outline"><Braces aria-hidden="true" /> Preview JSON</Button>
              {tableDefinition !== null && <Button disabled={pending} onClick={() => { setTableDefinition(null); setImportFeedback(null); }} type="button" variant="outline">Use rule form</Button>}
            </div>
          </CardHeader>
          <CardContent className="space-y-osbre-md">
            {importFeedback && (
              <p aria-live="polite" className={importFeedback.kind === "success" ? "rounded-control border border-osbre-link/30 bg-osbre-link-soft/40 p-osbre-md text-osbre-body" : "rounded-control border border-osbre-error/30 bg-osbre-error/5 p-osbre-md text-osbre-body"} role={importFeedback.kind === "error" ? "alert" : "status"}>
                {importFeedback.message}
              </p>
            )}

            {tableDefinition === null ? (
              <AdvancedRulesetEditor definition={ruleDefinition} onChange={setRuleDefinition} onValidityChange={setStructuredValid} />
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
                ? "The JSON preview updates from the structured editor. The ruleset key, version, and operator version are assigned automatically."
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
          <Button disabled={pending || definition === null || (tableDefinition === null && !structuredValid)} name="intent" value="validate" variant="outline" type="submit">
            {pending ? <LoaderCircle aria-hidden="true" className="animate-spin" /> : <Check aria-hidden="true" />}
            Validate rules
          </Button>
          <Button disabled={pending || definition === null || (tableDefinition === null && !structuredValid)} name="intent" value="create" type="submit">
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
