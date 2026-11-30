"use client";

import { useActionState, useRef, useState, type ChangeEvent } from "react";
import Link from "next/link";
import { ArrowLeft, Check, CircleAlert, CircleCheck, LoaderCircle, Upload } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { submitRuleset, type RulesetFormState } from "./actions";
import { parseDecisionTableCsv } from "../[id]/decision-table-csv";

const STARTER_DEFINITION = JSON.stringify({
  id: "starter-ruleset",
  version: 1,
  operatorVersion: "v1",
  rules: [
    {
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
    },
  ],
}, null, 2);

const DECISION_TABLE_STARTER = JSON.stringify({
  kind: "decisionTable",
  hitPolicy: "first",
  factType: "order",
  binding: "order",
  columns: [{ id: "subtotal", path: "subtotal", operator: "greaterThanOrEqual" }],
  rows: [
    { id: "free-shipping", cells: [75], commandType: "freeShipping", payload: { orderId: { $path: "order.id" } } },
    { id: "standard-shipping", cells: [{ kind: "any" }], commandType: "chargeShipping", payload: { amount: 7.95 } },
  ],
}, null, 2);

const initialState: RulesetFormState = { status: "idle", issues: [] };

export function RulesetForm() {
  const [state, formAction, pending] = useActionState(submitRuleset, initialState);
  const [definition, setDefinition] = useState(STARTER_DEFINITION);
  const [key, setKey] = useState("");
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [importFeedback, setImportFeedback] = useState<{ kind: "success" | "error"; message: string } | null>(null);
  const importInputRef = useRef<HTMLInputElement>(null);

  function handleImportFile(event: ChangeEvent<HTMLInputElement>) {
    const input = event.currentTarget;
    const file = input.files?.[0];
    input.value = "";
    if (!file) return;
    if (file.size > 500_000) {
      setImportFeedback({ kind: "error", message: "Keep decision table files under 500 KB." });
      return;
    }
    const isCsv = file.name.toLowerCase().endsWith(".csv") || file.type === "text/csv";
    void file.text().then((contents) => {
      let parsed: unknown;
      try {
        parsed = isCsv
          ? parseDecisionTableCsv(contents, { factType: "order", binding: "order", commandType: "decisionResult" })
          : JSON.parse(contents) as unknown;
      } catch (error) {
        setImportFeedback({ kind: "error", message: error instanceof Error ? error.message : isCsv ? "This file is not valid decision-table CSV." : "This file is not valid JSON." });
        return;
      }
      if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed) || (parsed as Record<string, unknown>).kind !== "decisionTable") {
        setImportFeedback({ kind: "error", message: "Choose a native decision table JSON or CSV file." });
        return;
      }
      setDefinition(JSON.stringify(parsed, null, 2));
      setImportFeedback({
        kind: "success",
        message: isCsv
          ? "CSV loaded. Input columns were inferred from header names; other columns become outputs. Review the generated table and validate before creating the draft."
          : "Decision table loaded. Validate it before creating the draft.",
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
          Define deterministic, data-only business rules. Validate the definition before saving its first draft.
        </p>
      </div>

      <form action={formAction} className="space-y-osbre-lg">
        <Card>
          <CardHeader>
            <CardTitle>Ruleset details</CardTitle>
            <CardDescription>The key is a stable, lowercase identifier. It is also written into the rule definition.</CardDescription>
          </CardHeader>
          <CardContent className="grid gap-osbre-md md:grid-cols-2">
            <label className="grid gap-osbre-xxs text-osbre-body font-medium">
              Key
              <input
                autoComplete="off"
                className="min-h-11 rounded-control border border-input bg-background px-osbre-sm text-osbre-body font-normal outline-none focus-visible:ring-2 focus-visible:ring-ring"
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
                className="min-h-11 rounded-control border border-input bg-background px-osbre-sm text-osbre-body font-normal outline-none focus-visible:ring-2 focus-visible:ring-ring"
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
              <CardTitle>Rule definition</CardTitle>
              <CardDescription>
                Start with a rule or decision-table template, or replace it with JSON. The ruleset key, version, and operator version are set automatically.
              </CardDescription>
            </div>
            <div className="flex flex-wrap gap-osbre-xs">
              <input accept=".json,.csv,application/json,text/csv" aria-label="Import decision table file" className="sr-only" onChange={handleImportFile} ref={importInputRef} type="file" />
              <Button disabled={pending} onClick={() => importInputRef.current?.click()} type="button" variant="outline"><Upload aria-hidden="true" /> Import file</Button>
              <Button disabled={pending} onClick={() => { setDefinition(DECISION_TABLE_STARTER); setImportFeedback(null); }} type="button" variant="outline">
                Use decision table starter
              </Button>
            </div>
          </CardHeader>
          <CardContent className="space-y-osbre-md">
            {importFeedback && (
              <p aria-live="polite" className={importFeedback.kind === "success" ? "rounded-control border border-osbre-link/30 bg-osbre-link-soft/40 p-osbre-md text-osbre-body" : "rounded-control border border-osbre-error/30 bg-osbre-error/5 p-osbre-md text-osbre-body"} role={importFeedback.kind === "error" ? "alert" : "status"}>
                {importFeedback.message}
              </p>
            )}
            <label className="grid gap-osbre-xxs text-osbre-body font-medium">
              JSON definition
              <textarea
                aria-describedby="definition-help"
                className="min-h-osbre-3xl resize-y rounded-control border border-input bg-background p-osbre-md font-mono text-osbre-small leading-relaxed outline-none focus-visible:ring-2 focus-visible:ring-ring"
                name="definition"
                rows={18}
                onChange={(event) => setDefinition(event.target.value)}
                required
                spellCheck={false}
                value={definition}
              />
            </label>
            <p id="definition-help" className="text-osbre-small text-muted-foreground">
              Facts are matched by type and binding. Conditions use JSON paths, and actions emit commands or derive facts.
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
          <Button disabled={pending} name="intent" value="validate" variant="outline" type="submit">
            {pending ? <LoaderCircle aria-hidden="true" className="animate-spin" /> : <Check aria-hidden="true" />}
            Validate rules
          </Button>
          <Button disabled={pending} name="intent" value="create" type="submit">
            {pending && <LoaderCircle aria-hidden="true" className="animate-spin" />}
            Create draft
          </Button>
        </div>
      </form>
    </div>
  );
}
