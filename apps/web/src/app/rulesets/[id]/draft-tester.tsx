"use client";

import { useActionState, useState } from "react";
import { CircleAlert, CircleCheck, LoaderCircle, Play } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Select, SelectContent, SelectIcon, SelectItem, SelectLabel, SelectTrigger, SelectValue } from "@/components/ui/select";
import { previewDraft, type DraftPreviewState } from "./actions";

interface RuleDraft {
  id: string;
  factType: string;
  field: string;
  value: string;
  valueType: "text" | "number" | "boolean";
}

const initialState: DraftPreviewState = { status: "idle", commands: [], firedRuleCount: 0, limited: false, queryResults: [] };
const fieldClass = "min-h-11 w-full rounded-control border border-input bg-background px-osbre-sm text-osbre-body font-normal outline-none focus-visible:ring-2 focus-visible:ring-ring";

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function createFacts(rule: RuleDraft, value: string): unknown[] {
  const path = rule.field.split(".").filter(Boolean);
  if (path.length === 0 || path.some((part) => ["__proto__", "constructor", "prototype"].includes(part))) return [];

  const data: Record<string, unknown> = {};
  let current = data;
  for (const part of path.slice(0, -1)) {
    const nested: Record<string, unknown> = {};
    current[part] = nested;
    current = nested;
  }
  current[path[path.length - 1]!] = rule.valueType === "number"
    ? Number(value)
    : rule.valueType === "boolean"
      ? value === "true"
      : value;

  return [{ id: "sample-fact", type: rule.factType, data }];
}

function readableLabel(value: string): string {
  return value.replace(/([a-z0-9])([A-Z])/g, "$1 $2").replace(/[-_]+/g, " ").replace(/\b\w/g, (letter) => letter.toUpperCase());
}

function describeValue(value: unknown): string {
  if (Array.isArray(value)) return value.map(describeValue).join(", ");
  if (isRecord(value)) return Object.entries(value).map(([key, child]) => `${key}: ${describeValue(child)}`).join("; ");
  if (typeof value === "boolean") return value ? "Yes" : "No";
  if (value === null) return "Empty";
  return String(value);
}

export function AdvancedDraftTester({ definition }: { definition: unknown }) {
  const [state, formAction, pending] = useActionState(previewDraft, initialState);
  const [factsText, setFactsText] = useState('[{"id":"sample-1","type":"customer","data":{}}]');
  const [queriesText, setQueriesText] = useState("[]");
  return (
    <Card>
      <CardHeader>
        <CardTitle>Preview advanced rules</CardTitle>
        <CardDescription>Provide sample facts and optional named-query requests. Inference runs before requested queries; this preview is read-only.</CardDescription>
      </CardHeader>
      <CardContent className="space-y-osbre-md">
        <form action={formAction} className="space-y-osbre-md">
          <label className="grid gap-osbre-xxs text-osbre-body font-medium" htmlFor="advanced-preview-facts">Sample facts <span className="font-normal text-muted-foreground">JSON array</span>
            <textarea className="min-h-48 w-full resize-y rounded-control border border-input bg-background px-osbre-sm py-osbre-sm font-mono text-osbre-small outline-none focus-visible:ring-2 focus-visible:ring-ring" id="advanced-preview-facts" maxLength={100_000} name="facts" onChange={(event) => setFactsText(event.target.value)} spellCheck={false} value={factsText} />
          </label>
          <label className="grid gap-osbre-xxs text-osbre-body font-medium" htmlFor="advanced-preview-queries">Requested queries <span className="font-normal text-muted-foreground">optional JSON array</span>
            <textarea className="min-h-20 w-full resize-y rounded-control border border-input bg-background px-osbre-sm py-osbre-sm font-mono text-osbre-small outline-none focus-visible:ring-2 focus-visible:ring-ring" id="advanced-preview-queries" maxLength={50_000} name="queries" onChange={(event) => setQueriesText(event.target.value)} spellCheck={false} value={queriesText} />
          </label>
          <input name="definition" type="hidden" value={JSON.stringify(definition)} />
          <Button disabled={pending} type="submit">{pending ? <LoaderCircle aria-hidden="true" className="animate-spin" /> : <Play aria-hidden="true" />} Preview advanced definition</Button>
        </form>
        {state.status === "error" && <p aria-live="polite" className="rounded-control border border-osbre-error/30 bg-osbre-error/5 p-osbre-md text-osbre-body" role="alert">{state.message}</p>}
        {state.status === "complete" && (
          <div aria-live="polite" className="space-y-osbre-sm rounded-control border border-border bg-secondary/50 p-osbre-md">
            <div className="flex flex-wrap items-center gap-osbre-xs"><Badge variant={state.limited ? "outline" : "info"}>{state.limited ? "limited" : "complete"}</Badge><p className="font-medium">{state.message}</p></div>
            <h3 className="text-osbre-small font-semibold">Commands and query results</h3>
            <pre className="max-h-96 overflow-auto whitespace-pre-wrap break-words rounded-control border border-border bg-background p-osbre-sm font-mono text-osbre-small">{JSON.stringify({ commands: state.commands, queryResults: state.queryResults }, null, 2)}</pre>
          </div>
        )}
      </CardContent>
    </Card>
  );
}

export function DraftTester({ definition, rules }: { definition: unknown; rules: RuleDraft[] }) {
  const [state, formAction, pending] = useActionState(previewDraft, initialState);
  const [selectedIndex, setSelectedIndex] = useState(0);
  const currentIndex = Math.min(selectedIndex, rules.length - 1);
  const selectedRule = rules[currentIndex] ?? rules[0]!;
  const ruleItems = rules.map((rule, index) => ({ value: String(index), label: rule.id.trim() || `Rule ${index + 1}` }));
  const [sample, setSample] = useState({ index: 0, value: rules[0]!.value });
  const [queriesText, setQueriesText] = useState("[]");
  const sampleValue = sample.index === currentIndex ? sample.value : selectedRule.value;

  const facts = createFacts(selectedRule, sampleValue);

  return (
    <Card>
      <CardHeader>
        <CardTitle>Test this draft</CardTitle>
        <CardDescription>Try an example value and see which rules would run. This preview does not change the live version.</CardDescription>
      </CardHeader>
      <CardContent className="space-y-osbre-md">
        <form action={formAction} className={rules.length > 1 ? "grid items-end gap-osbre-md md:grid-cols-[1fr_1fr_auto]" : "grid items-end gap-osbre-md md:grid-cols-[1fr_auto]"}>
          {rules.length > 1 && (
            <div className="grid gap-osbre-xxs">
              <Select items={ruleItems} onValueChange={(value) => {
                if (value === null) return;
                const index = Number(value);
                setSelectedIndex(index);
                setSample({ index, value: rules[index]?.value ?? "" });
              }} value={String(currentIndex)}>
                <SelectLabel>Choose a rule to test</SelectLabel>
                <SelectTrigger aria-label="Choose a rule to test"><SelectValue /><SelectIcon /></SelectTrigger>
                <SelectContent>
                  {rules.map((rule, index) => <SelectItem key={`${rule.id}-${index}`} value={String(index)}>{rule.id}</SelectItem>)}
                </SelectContent>
              </Select>
            </div>
          )}
          <div className="grid gap-osbre-xxs">
            {selectedRule.valueType === "boolean" ? (
              <Select onValueChange={(value) => { if (value !== null) setSample({ index: currentIndex, value }); }} value={sampleValue}>
                <SelectLabel>Sample value for {selectedRule.factType}.{selectedRule.field}</SelectLabel>
                <SelectTrigger aria-label={`Sample value for ${selectedRule.factType}.${selectedRule.field}`}><SelectValue /><SelectIcon /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="true">Yes</SelectItem>
                  <SelectItem value="false">No</SelectItem>
                </SelectContent>
              </Select>
            ) : (
              <label className="grid gap-osbre-xxs text-osbre-body font-medium">
                Sample value for {selectedRule.factType}.{selectedRule.field}
                <input
                  className={fieldClass}
                  onChange={(event) => setSample({ index: currentIndex, value: event.target.value })}
                  required
                  type={selectedRule.valueType === "number" ? "number" : "text"}
                  value={sampleValue}
                />
              </label>
            )}
          </div>
          <label className="grid gap-osbre-xxs text-osbre-small font-medium md:col-span-full" htmlFor="draft-query-requests">
            Requested queries <span className="font-normal text-muted-foreground">optional JSON array</span>
            <textarea className="min-h-20 w-full resize-y rounded-control border border-input bg-background px-osbre-sm py-osbre-sm font-mono text-osbre-small outline-none focus-visible:ring-2 focus-visible:ring-ring" id="draft-query-requests" maxLength={50_000} name="queries" onChange={(event) => setQueriesText(event.target.value)} spellCheck={false} value={queriesText} />
          </label>
          <input name="definition" type="hidden" value={JSON.stringify(definition)} />
          <input name="facts" type="hidden" value={JSON.stringify(facts)} />
          <Button disabled={pending || facts.length === 0} type="submit">
            {pending ? <LoaderCircle aria-hidden="true" className="animate-spin" /> : <Play aria-hidden="true" />}
            Run test
          </Button>
        </form>

        {state.status === "error" && (
          <div aria-live="polite" className="flex items-start gap-osbre-xs rounded-control border border-osbre-error/30 bg-osbre-error/5 p-osbre-md text-osbre-body">
            <CircleAlert aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-osbre-error" />
            <p>{state.message}</p>
          </div>
        )}

        {state.status === "complete" && (
          <div aria-live="polite" className="space-y-osbre-sm rounded-control border border-border bg-secondary/50 p-osbre-md">
            <div className="flex flex-wrap items-center gap-osbre-xs">
              {state.limited
                ? <CircleAlert aria-hidden="true" className="size-4 text-osbre-warning" />
                : <CircleCheck aria-hidden="true" className="size-4 text-osbre-link" />}
              <p className="font-medium">{state.message}</p>
              <Badge variant="outline">{state.firedRuleCount} rule{state.firedRuleCount === 1 ? "" : "s"} matched</Badge>
            </div>
            {state.queryResults.length > 0 && (
              <section className="space-y-osbre-xs">
                <h3 className="text-osbre-small font-semibold">Query results</h3>
                <pre className="max-h-80 overflow-auto whitespace-pre-wrap break-words rounded-control border border-border bg-background p-osbre-sm font-mono text-osbre-small">{JSON.stringify(state.queryResults, null, 2)}</pre>
              </section>
            )}
            {state.commands.length > 0 ? (
              <ul className="space-y-osbre-xs">
                {state.commands.map((command, index) => (
                  <li className="rounded-control border border-border bg-background p-osbre-sm" key={`${command.ruleId}-${command.type}-${index}`}>
                    <p className="font-medium">Action: {readableLabel(command.type)}</p>
                    {isRecord(command.payload) && Object.keys(command.payload).length > 0 && (
                      <dl className="mt-osbre-xs grid gap-x-osbre-md gap-y-osbre-xxs text-osbre-small sm:grid-cols-2">
                        {Object.entries(command.payload).map(([key, value]) => (
                          <div className="flex flex-wrap gap-x-osbre-xxs" key={key}>
                            <dt className="font-medium">{readableLabel(key)}:</dt><dd className="text-muted-foreground">{describeValue(value)}</dd>
                          </div>
                        ))}
                      </dl>
                    )}
                  </li>
                ))}
              </ul>
            ) : (
              <p className="text-osbre-small text-muted-foreground">No actions would be sent for this sample.</p>
            )}
          </div>
        )}
      </CardContent>
    </Card>
  );
}
