"use client";

import { useActionState, useState } from "react";
import { CircleAlert, CircleCheck, LoaderCircle, Play } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Select, SelectContent, SelectIcon, SelectItem, SelectLabel, SelectTrigger, SelectValue } from "@/components/ui/select";
import { runEvaluation, type EvaluationResult, type EvaluationState } from "./actions";

export interface EvaluationTarget {
  rulesetId: string;
  versionId: string;
  name: string;
  key: string;
  version: number;
}

const initialState: EvaluationState = { status: "idle" };
const initialFacts = JSON.stringify([
  {
    id: "order-001",
    type: "order",
    data: { subtotal: 82, customerTier: "gold" },
  },
], null, 2);

const codeClass = "max-h-96 overflow-auto whitespace-pre-wrap break-words rounded-control border border-border bg-secondary/50 p-osbre-md font-mono text-osbre-small";

function pretty(value: unknown): string {
  try {
    return JSON.stringify(value, null, 2) ?? "null";
  } catch {
    return String(value);
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function ResultPanel({ result, message }: { result: EvaluationResult; message: string }) {
  const commands = Array.isArray(result.commands) ? result.commands : [];
  const trace = Array.isArray(result.trace) ? result.trace : [];
  const queryResults = Array.isArray(result.queryResults) ? result.queryResults : [];
  const metricEntries = [
    ["Rules fired", result.metrics.firedRuleCount],
    ["Actions", result.metrics.actionCount],
    ["Input facts", result.metrics.inputFactCount],
    ["Derived facts", result.metrics.derivedFactCount],
    ["Inferred facts", result.metrics.inferredFactCount],
  ] as const;

  return (
    <Card aria-live="polite">
      <CardHeader>
        <div className="flex flex-wrap items-center gap-osbre-xs">
          {result.status === "limited"
            ? <CircleAlert aria-hidden="true" className="size-4 text-osbre-warning" />
            : <CircleCheck aria-hidden="true" className="size-4 text-osbre-link" />}
          <CardTitle>Evaluation result</CardTitle>
          <Badge variant={result.status === "limited" ? "outline" : "info"}>{result.status}</Badge>
          <Badge variant="outline">v{result.rulesetVersion}</Badge>
        </div>
        <CardDescription>{message}</CardDescription>
        <p className="break-all font-mono text-osbre-small text-muted-foreground">ID · {result.evaluationId}</p>
      </CardHeader>
      <CardContent className="space-y-osbre-lg">
        <dl className="grid grid-cols-2 gap-osbre-sm sm:grid-cols-4">
          {metricEntries.map(([label, value]) => (
            <div className="rounded-control border border-border bg-background p-osbre-sm" key={label}>
              <dt className="text-osbre-small text-muted-foreground">{label}</dt>
              <dd className="mt-osbre-xxs text-osbre-subheading font-semibold">{value}</dd>
            </div>
          ))}
        </dl>

        <div className="space-y-osbre-sm">
          <div className="flex flex-wrap items-center gap-osbre-xs">
            <h3 className="font-medium">Emitted commands</h3>
            <Badge variant="secondary">{commands.length}</Badge>
          </div>
          {commands.length > 0 ? (
            <ul className="space-y-osbre-xs">
              {commands.map((command, index) => (
                <li className="rounded-control border border-border bg-background p-osbre-md" key={index}>
                  <pre className={codeClass}>{pretty(command)}</pre>
                </li>
              ))}
            </ul>
          ) : (
            <p className="rounded-control border border-border bg-secondary/50 p-osbre-md text-osbre-small text-muted-foreground">
              No commands were emitted for these facts.
            </p>
          )}
        </div>

        {queryResults.length > 0 && (
          <section className="space-y-osbre-sm">
            <div className="flex flex-wrap items-center gap-osbre-xs"><h3 className="font-medium">Query results</h3><Badge variant="secondary">{queryResults.length}</Badge></div>
            <ul className="space-y-osbre-xs">
              {queryResults.map((queryResult, index) => (
                <li className="space-y-osbre-xs rounded-control border border-border bg-background p-osbre-md" key={index}>
                  <pre className={codeClass}>{pretty(queryResult)}</pre>
                </li>
              ))}
            </ul>
          </section>
        )}

        <details className="group rounded-control border border-border bg-background">
          <summary className="cursor-pointer px-osbre-md py-osbre-sm text-osbre-body font-medium marker:text-muted-foreground">
            Full execution trace <span className="ml-osbre-xxs text-osbre-small font-normal text-muted-foreground">({trace.length} events)</span>
          </summary>
          <div className="space-y-osbre-sm border-t border-border p-osbre-md">
            {trace.length > 0 ? (
              <ol className="space-y-osbre-xs">
                {trace.map((event, index) => {
                  const entry = isRecord(event) ? event : { value: event };
                  const eventType = typeof entry.type === "string" ? entry.type : "Trace event";
                  return (
                    <li className="grid gap-osbre-xs rounded-control border border-border p-osbre-sm sm:grid-cols-[auto_1fr]" key={`${String(entry.sequence ?? index)}-${eventType}`}>
                      <span className="font-mono text-osbre-small text-muted-foreground">{String(entry.sequence ?? index + 1).padStart(2, "0")}</span>
                      <div className="min-w-0 space-y-osbre-xs">
                        <div className="flex flex-wrap items-center gap-osbre-xs">
                          <Badge variant="outline">{eventType}</Badge>
                          {typeof entry.ruleId === "string" && <span className="font-mono text-osbre-small text-muted-foreground">{entry.ruleId}</span>}
                        </div>
                        <pre className={codeClass}>{pretty(entry)}</pre>
                      </div>
                    </li>
                  );
                })}
              </ol>
            ) : (
              <p className="text-osbre-small text-muted-foreground">The API returned no trace events.</p>
            )}
          </div>
        </details>

        <details className="rounded-control border border-border bg-background">
          <summary className="cursor-pointer px-osbre-md py-osbre-sm text-osbre-body font-medium marker:text-muted-foreground">Final facts</summary>
          <div className="border-t border-border p-osbre-md"><pre className={codeClass}>{pretty(result.facts)}</pre></div>
        </details>

        {result.error !== null && result.error !== undefined && (
          <div className="rounded-control border border-osbre-warning/30 bg-osbre-warning/5 p-osbre-md">
            <p className="mb-osbre-xs text-osbre-small font-medium">Evaluation warning</p>
            <pre className={codeClass}>{pretty(result.error)}</pre>
          </div>
        )}
      </CardContent>
    </Card>
  );
}

export function EvaluationWorkbench({ targets }: { targets: EvaluationTarget[] }) {
  const [state, formAction, pending] = useActionState(runEvaluation, initialState);
  const targetItems = targets.map((target) => ({
    value: JSON.stringify({ rulesetId: target.rulesetId, versionId: target.versionId }),
    label: `${target.name} · v${target.version} (${target.key})`,
  }));
  const [targetValue, setTargetValue] = useState(targetItems[0]!.value);
  const [factsText, setFactsText] = useState(initialFacts);
  const [queriesText, setQueriesText] = useState("[]");

  return (
    <div className="grid items-start gap-osbre-lg lg:grid-cols-[minmax(18rem,0.8fr)_minmax(0,1.2fr)]">
      <Card>
        <CardHeader>
          <CardTitle>Run an evaluation</CardTitle>
          <CardDescription>Select an active version and provide facts as a JSON array. Evaluations are recorded by the API.</CardDescription>
        </CardHeader>
        <CardContent className="space-y-osbre-md">
          <form action={formAction} className="space-y-osbre-md">
            <Select
              items={targetItems}
              onValueChange={(value) => {
                if (typeof value === "string") setTargetValue(value);
              }}
              value={targetValue}
              name="target"
              required
            >
              <div className="grid min-w-0 gap-osbre-xxs">
                <SelectLabel>Ruleset version</SelectLabel>
                <SelectTrigger aria-label="Ruleset version" id="evaluation-target">
                  <SelectValue placeholder="Choose a ruleset version" />
                  <SelectIcon />
                </SelectTrigger>
              </div>
              <SelectContent>
                {targetItems.map((item) => (
                  <SelectItem key={item.value} value={item.value}>{item.label}</SelectItem>
                ))}
              </SelectContent>
            </Select>

            <label className="grid gap-osbre-xxs text-osbre-body font-medium" htmlFor="evaluation-facts">
              Input facts <span className="font-normal text-muted-foreground">JSON array</span>
              <textarea
                aria-describedby="evaluation-facts-help"
                className="min-h-64 w-full resize-y rounded-control border border-input bg-background px-osbre-sm py-osbre-sm font-mono text-osbre-small outline-none focus-visible:ring-2 focus-visible:ring-ring"
                id="evaluation-facts"
                maxLength={100_000}
                name="facts"
                required
                spellCheck={false}
                onChange={(event) => setFactsText(event.target.value)}
                value={factsText}
              />
            </label>
            <p className="text-osbre-small text-muted-foreground" id="evaluation-facts-help">
              Each fact needs an <code className="font-mono">id</code>, <code className="font-mono">type</code>, and JSON object <code className="font-mono">data</code>. Maximum 100 KB.
            </p>

            <label className="grid gap-osbre-xxs text-osbre-body font-medium" htmlFor="evaluation-queries">
              Requested queries <span className="font-normal text-muted-foreground">optional JSON array</span>
              <textarea
                className="min-h-24 w-full resize-y rounded-control border border-input bg-background px-osbre-sm py-osbre-sm font-mono text-osbre-small outline-none focus-visible:ring-2 focus-visible:ring-ring"
                id="evaluation-queries"
                maxLength={50_000}
                name="queries"
                spellCheck={false}
                onChange={(event) => setQueriesText(event.target.value)}
                value={queriesText}
              />
            </label>
            <p className="text-osbre-small text-muted-foreground">Request each named query as <code className="font-mono">&#123;&quot;name&quot;:&quot;lookup&quot;,&quot;parameters&quot;:&#123;...&#125;&#125;</code>. Results include asserted and inferred facts.</p>

            <Button className="w-full sm:w-auto" disabled={pending} type="submit">
              {pending ? <LoaderCircle aria-hidden="true" className="animate-spin" /> : <Play aria-hidden="true" />}
              {pending ? "Evaluating…" : "Run evaluation"}
            </Button>
          </form>

          {state.status === "error" && (
            <div aria-live="polite" className="flex items-start gap-osbre-xs rounded-control border border-osbre-error/30 bg-osbre-error/5 p-osbre-md text-osbre-body" role="alert">
              <CircleAlert aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-osbre-error" />
              <p>{state.message}</p>
            </div>
          )}
        </CardContent>
      </Card>

      {state.status === "complete" && state.result ? (
        <ResultPanel message={state.message ?? "Evaluation complete."} result={state.result} />
      ) : (
        <Card className="border-dashed">
          <CardContent className="flex min-h-48 flex-col items-start justify-center gap-osbre-xs py-osbre-xl">
            <span className="grid size-10 place-items-center rounded-control bg-secondary text-muted-foreground"><Play aria-hidden="true" className="size-4" /></span>
            <h2 className="text-osbre-subheading font-semibold">Your result will appear here</h2>
            <p className="max-w-lg text-osbre-body text-muted-foreground">
              Run a set of facts to see emitted commands, evaluation metrics, the full trace, and the final fact set.
            </p>
          </CardContent>
        </Card>
      )}
    </div>
  );
}
