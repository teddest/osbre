"use client";

import { useActionState, useEffect, useMemo, useRef, useState, useTransition, type ChangeEvent } from "react";
import { useRouter } from "next/navigation";
import { Check, CircleAlert, CircleCheck, LoaderCircle, Play, Plus, Trash2, Upload } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Select, SelectContent, SelectIcon, SelectItem, SelectLabel, SelectTrigger, SelectValue } from "@/components/ui/select";
import { activateVersion, previewDraft, publishDraft, saveDraft, startDraft, validateDecisionTableImport, type DefinitionValidationResult, type DraftPreviewState, type DraftSaveState } from "./actions";
import { parseDecisionTableCsv } from "./decision-table-csv";
import { DecisionTableExportButtons } from "./decision-table-export";

const comparisonOperators = [
  "equals",
  "notEquals",
  "greaterThan",
  "greaterThanOrEqual",
  "lessThan",
  "lessThanOrEqual",
  "in",
  "contains",
] as const;

type ComparisonOperator = typeof comparisonOperators[number];
type Cell = unknown | { kind: "any" };
interface Column { editorKey: string; id: string; path: string; operator: ComparisonOperator }
interface EditableRow { editorKey: string; id: string; cellTexts: string[]; commandType: string; payloadText: string }
interface EditableTable {
  metadata: Record<string, unknown>;
  id: string;
  version: number;
  hitPolicy: "first" | "collect";
  factType: string;
  binding: string;
  columns: Column[];
  rows: EditableRow[];
}

const initialSaveState: DraftSaveState = { status: "idle", issues: [] };
const initialPreviewState: DraftPreviewState = { status: "idle", commands: [], firedRuleCount: 0, limited: false, queryResults: [] };
const fieldClass = "min-h-11 w-full rounded-control border border-input bg-background px-osbre-sm text-osbre-body font-normal outline-none focus-visible:ring-2 focus-visible:ring-ring";

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isWildcard(value: unknown): boolean {
  return isRecord(value) && Object.keys(value).length === 1 && value.kind === "any";
}

function cellToText(value: unknown): string {
  if (isWildcard(value)) return "*";
  if (typeof value === "string") {
    if (value.length === 0) return JSON.stringify(value);
    try {
      JSON.parse(value);
      return JSON.stringify(value);
    } catch {
      return value;
    }
  }
  return JSON.stringify(value) ?? "";
}

function textToCell(value: string): Cell {
  const trimmed = value.trim();
  if (trimmed === "" || trimmed === "*") return { kind: "any" };
  try {
    return JSON.parse(trimmed) as unknown;
  } catch {
    return value;
  }
}

function parsePayload(value: string): Record<string, unknown> | null {
  try {
    const parsed: unknown = JSON.parse(value);
    return isRecord(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

function toEditableTable(definition: unknown): EditableTable {
  const source = isRecord(definition) ? definition : {};
  const columns: Column[] = Array.isArray(source.columns)
    ? source.columns.map((column, index) => {
      const item = isRecord(column) ? column : {};
      const operator = comparisonOperators.includes(item.operator as ComparisonOperator) ? item.operator as ComparisonOperator : "equals";
      return {
        editorKey: `column-${index}`,
        id: typeof item.id === "string" ? item.id : `input-${index + 1}`,
        path: typeof item.path === "string" ? item.path : "",
        operator,
      };
    })
    : [];
  const rows: EditableRow[] = Array.isArray(source.rows)
    ? source.rows.map((row, index) => {
      const item = isRecord(row) ? row : {};
      const cells = Array.isArray(item.cells) ? item.cells : [];
      const payload = isRecord(item.payload) ? item.payload : {};
      return {
        editorKey: `row-${index}`,
        id: typeof item.id === "string" ? item.id : `row-${index + 1}`,
        cellTexts: columns.map((_, columnIndex) => cellToText(cells[columnIndex])),
        commandType: typeof item.commandType === "string" ? item.commandType : "",
        payloadText: JSON.stringify(payload, null, 2),
      };
    })
    : [];
  return {
    metadata: source,
    id: typeof source.id === "string" ? source.id : "decision-table",
    version: typeof source.version === "number" ? source.version : 1,
    hitPolicy: source.hitPolicy === "collect" ? "collect" : "first",
    factType: typeof source.factType === "string" ? source.factType : "",
    binding: typeof source.binding === "string" ? source.binding : "",
    columns,
    rows,
  };
}

function buildDefinition(table: EditableTable): Record<string, unknown> {
  return {
    ...table.metadata,
    kind: "decisionTable",
    id: table.id,
    version: table.version,
    operatorVersion: "v1",
    hitPolicy: table.hitPolicy,
    factType: table.factType,
    binding: table.binding,
    columns: table.columns.map((column) => ({ id: column.id, path: column.path, operator: column.operator })),
    rows: table.rows.map((row) => ({
      id: row.id,
      cells: row.cellTexts.map(textToCell),
      commandType: row.commandType,
      payload: parsePayload(row.payloadText) ?? {},
    })),
  };
}

function suggestedValue(operator: ComparisonOperator, value: unknown): unknown {
  if (value === undefined || isWildcard(value)) return undefined;
  if (operator === "greaterThan" && typeof value === "number") return value + 1;
  if (operator === "lessThan" && typeof value === "number") return value - 1;
  if (operator === "notEquals") return typeof value === "number" ? value + 1 : `${String(value)}-other`;
  if (operator === "in" && Array.isArray(value)) return value[0];
  if (operator === "contains") return typeof value === "string" ? value.slice(0, 1) : Array.isArray(value) ? value[0] : value;
  return value;
}

function makeInitialFacts(table: EditableTable): string {
  const data: Record<string, unknown> = { id: "sample-fact" };
  const firstRow = table.rows[0];
  if (firstRow) {
    table.columns.forEach((column, index) => {
      const cell = textToCell(firstRow.cellTexts[index] ?? "*");
      const value = suggestedValue(column.operator, cell);
      const path = column.path.split(".").filter(Boolean);
      if (value === undefined || path.length === 0 || path.some((part) => ["__proto__", "constructor", "prototype"].includes(part))) return;
      let current = data;
      for (const part of path.slice(0, -1)) {
        const child = isRecord(current[part]) ? current[part] as Record<string, unknown> : {};
        current[part] = child;
        current = child;
      }
      current[path[path.length - 1]!] = value;
    });
  }
  return JSON.stringify([{ id: "sample-fact", type: table.factType, data }], null, 2);
}

function readableOperator(operator: string): string {
  return operator.replace(/([a-z])([A-Z])/g, "$1 $2");
}

export function DecisionTableEditor({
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
  const [saveState, formAction, savePending] = useActionState(saveDraft.bind(null, rulesetId, versionId), initialSaveState);
  const [previewState, previewAction, previewPending] = useActionState(previewDraft, initialPreviewState);
  const [table, setTable] = useState<EditableTable>(() => toEditableTable(definition));
  const nextColumnEditorKey = useRef(table.columns.length);
  const nextRowEditorKey = useRef(table.rows.length);
  const [factsText, setFactsText] = useState(() => makeInitialFacts(toEditableTable(definition)));
  const [factsEdited, setFactsEdited] = useState(false);
  const [reviewOpen, setReviewOpen] = useState(false);
  const [importFeedback, setImportFeedback] = useState<{
    kind: "success" | "error";
    message: string;
    issues: DefinitionValidationResult["issues"];
  } | null>(null);
  const [importPending, startImportTransition] = useTransition();
  const importInputRef = useRef<HTMLInputElement>(null);
  const reviewDialogRef = useRef<HTMLDialogElement>(null);
  const editable = status === "draft";
  const output = useMemo(() => buildDefinition(table), [table]);
  const serialized = JSON.stringify(output);
  const previewFacts = factsEdited ? factsText : makeInitialFacts(table);
  const [initialDefinition] = useState(serialized);
  const isDirty = serialized !== (saveState.savedDefinition ?? initialDefinition);
  const payloadInvalid = table.rows.some((row) => parsePayload(row.payloadText) === null);

  useEffect(() => {
    if (saveState.status === "saved") router.refresh();
  }, [router, saveState.status]);

  useEffect(() => {
    if (reviewOpen && !reviewDialogRef.current?.open) reviewDialogRef.current?.showModal();
  }, [reviewOpen]);

  function updateFactType(value: string) {
    setTable((current) => ({ ...current, factType: value }));
  }

  function handleImportFile(event: ChangeEvent<HTMLInputElement>) {
    const input = event.currentTarget;
    const file = input.files?.[0];
    input.value = "";
    if (!file) return;
    if (file.size > 500_000) {
      setImportFeedback({ kind: "error", message: "Keep decision table files under 500 KB.", issues: [] });
      return;
    }

    const isCsv = file.name.toLowerCase().endsWith(".csv") || file.type === "text/csv";
    void file.text().then((contents) => {
      let parsed: unknown;
      try {
        parsed = isCsv
          ? parseDecisionTableCsv(contents, {
            id: table.id,
            version: table.version,
            hitPolicy: table.hitPolicy,
            factType: table.factType,
            binding: table.binding,
            commandType: table.rows[0]?.commandType || "decisionResult",
          })
          : JSON.parse(contents) as unknown;
      } catch (error) {
        setImportFeedback({
          kind: "error",
          message: error instanceof Error ? error.message : isCsv ? "This file is not valid decision-table CSV." : "This file is not valid JSON.",
          issues: [],
        });
        return;
      }
      if (!isRecord(parsed) || parsed.kind !== "decisionTable") {
        setImportFeedback({ kind: "error", message: "Choose a native decision table JSON or CSV file.", issues: [] });
        return;
      }

      const candidate = { ...parsed, id: table.id, version: table.version };
      startImportTransition(async () => {
        try {
          const validation = await validateDecisionTableImport(candidate);
          if (!validation.valid) {
            setImportFeedback({
              kind: "error",
              message: validation.message ?? "The decision table has validation issues. The current draft was left unchanged.",
              issues: validation.issues,
            });
            return;
          }
          const importedTable = toEditableTable(candidate);
          nextColumnEditorKey.current = Math.max(nextColumnEditorKey.current, importedTable.columns.length);
          nextRowEditorKey.current = Math.max(nextRowEditorKey.current, importedTable.rows.length);
          setTable(importedTable);
          setFactsEdited(false);
          setFactsText(makeInitialFacts(importedTable));
          setImportFeedback({
            kind: "success",
            message: isCsv
              ? "CSV imported using this draft’s fact type, binding, hit policy, and default command. Review the inferred columns and outputs, then save."
              : "Decision table JSON imported and validated. Save the draft to keep these changes.",
            issues: [],
          });
        } catch {
          setImportFeedback({ kind: "error", message: "Could not validate this file. The current draft was left unchanged.", issues: [] });
        }
      });
    }).catch(() => {
      setImportFeedback({ kind: "error", message: "Could not read this file. Try exporting it again and retry.", issues: [] });
    });
  }

  function updateColumn(index: number, change: Partial<Column>) {
    setTable((current) => ({
      ...current,
      columns: current.columns.map((column, columnIndex) => columnIndex === index ? { ...column, ...change } : column),
    }));
  }

  function updateRow(index: number, change: Partial<EditableRow>) {
    setTable((current) => ({
      ...current,
      rows: current.rows.map((row, rowIndex) => rowIndex === index ? { ...row, ...change } : row),
    }));
  }

  function addColumn() {
    const editorKey = `column-${nextColumnEditorKey.current++}`;
    setTable((current) => {
      const index = current.columns.length + 1;
      return {
        ...current,
        columns: [...current.columns, { editorKey, id: `input-${index}`, path: "", operator: "equals" }],
        rows: current.rows.map((row) => ({ ...row, cellTexts: [...row.cellTexts, "*"] })),
      };
    });
  }

  function removeColumn(index: number) {
    setTable((current) => ({
      ...current,
      columns: current.columns.filter((_, columnIndex) => columnIndex !== index),
      rows: current.rows.map((row) => ({ ...row, cellTexts: row.cellTexts.filter((_, cellIndex) => cellIndex !== index) })),
    }));
  }

  function addRow() {
    const editorKey = `row-${nextRowEditorKey.current++}`;
    setTable((current) => ({
      ...current,
      rows: [...current.rows, {
        editorKey,
        id: `row-${current.rows.length + 1}`,
        cellTexts: current.columns.map(() => "*"),
        commandType: "",
        payloadText: "{}",
      }],
    }));
  }

  function removeRow(index: number) {
    setTable((current) => ({ ...current, rows: current.rows.filter((_, rowIndex) => rowIndex !== index) }));
  }

  if (!editable) {
    const rows = Array.isArray((definition as Record<string, unknown> | null)?.rows)
      ? (definition as { rows: unknown[] }).rows
      : [];
    const currentTable = toEditableTable(definition);
    return (
      <Card>
        <CardHeader>
          <div className="flex flex-wrap items-center gap-osbre-xs">
            <CardTitle>Decision table</CardTitle>
            <Badge variant={status === "active" ? "info" : "outline"}>{status} · v{version}</Badge>
          </div>
          <CardDescription>
            {rows.length} decision rows · {currentTable.hitPolicy} hit policy · {currentTable.factType} facts
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-osbre-md">
          <div className="overflow-x-auto rounded-card border border-border">
            <table className="w-full min-w-max border-collapse text-left text-osbre-small">
              <thead className="bg-secondary/60 text-muted-foreground">
                <tr>
                  <th className="p-osbre-sm font-medium">Row</th>
                  {currentTable.columns.map((column) => (
                    <th className="p-osbre-sm font-medium" key={column.id}>{column.path} · {readableOperator(column.operator)}</th>
                  ))}
                  <th className="p-osbre-sm font-medium">Command</th>
                </tr>
              </thead>
              <tbody>
                {currentTable.rows.map((row) => (
                  <tr className="border-t border-border" key={row.id}>
                    <th className="p-osbre-sm font-medium">{row.id}</th>
                    {row.cellTexts.map((cell, index) => <td className="p-osbre-sm font-mono" key={`${row.id}-cell-${index}`}>{cell}</td>)}
                    <td className="p-osbre-sm">{row.commandType}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="flex flex-wrap justify-end gap-osbre-sm">
            <DecisionTableExportButtons definition={definition} id={currentTable.id} version={version} />
            {(status === "published" || status === "retired") && (
              <form action={activateVersion.bind(null, rulesetId, versionId)}><Button type="submit">Activate version</Button></form>
            )}
            <form action={startDraft.bind(null, rulesetId, definition)}>
              <Button type="submit" variant="outline"><Plus aria-hidden="true" /> Start a new draft</Button>
            </form>
          </div>
        </CardContent>
      </Card>
    );
  }

  return (
    <>
      <Card>
        <CardHeader className="flex flex-row flex-wrap items-start justify-between gap-osbre-md">
          <div className="space-y-osbre-xs">
            <div className="flex flex-wrap items-center gap-osbre-xs">
              <CardTitle>Decision table</CardTitle>
              <Badge variant="info">Editable draft · v{version}</Badge>
            </div>
            <CardDescription>Edit table inputs, row conditions, and command outputs. Import or export JSON/CSV; a wildcard cell matches any value.</CardDescription>
          </div>
          <div className="flex flex-wrap gap-osbre-xs">
            <input accept=".json,.csv,application/json,text/csv" aria-label="Import decision table file" className="sr-only" onChange={handleImportFile} ref={importInputRef} type="file" />
            <Button disabled={importPending || savePending} onClick={() => importInputRef.current?.click()} type="button" variant="outline">
              {importPending ? <LoaderCircle aria-hidden="true" className="animate-spin" /> : <Upload aria-hidden="true" />} Import file
            </Button>
            <DecisionTableExportButtons definition={output} disabled={payloadInvalid} id={table.id} version={table.version} />
            <Button onClick={() => setReviewOpen(true)} type="button" variant="outline">Review JSON</Button>
          </div>
        </CardHeader>
        <form action={formAction}>
          <CardContent className="space-y-osbre-lg">
            <section className="grid gap-osbre-md rounded-card border border-border bg-secondary/30 p-osbre-md md:grid-cols-3">
              <label className="grid gap-osbre-xxs text-osbre-body font-medium">
                Fact type
                <input className={fieldClass} onChange={(event) => updateFactType(event.target.value)} required value={table.factType} />
              </label>
              <label className="grid gap-osbre-xxs text-osbre-body font-medium">
                Binding
                <input className={fieldClass} onChange={(event) => setTable((current) => ({ ...current, binding: event.target.value }))} required value={table.binding} />
              </label>
              <div className="grid content-start gap-osbre-xxs">
                <Select onValueChange={(value) => {
                  if (value === "first" || value === "collect") setTable((current) => ({ ...current, hitPolicy: value }));
                }} value={table.hitPolicy}>
                  <SelectLabel>Hit policy</SelectLabel>
                  <SelectTrigger aria-label="Hit policy"><SelectValue /><SelectIcon /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="first">First matching row</SelectItem>
                    <SelectItem value="collect">All matching rows</SelectItem>
                  </SelectContent>
                </Select>
              </div>
            </section>

            <section className="space-y-osbre-sm">
              <div className="flex flex-wrap items-center justify-between gap-osbre-sm">
                <div className="space-y-osbre-xxs">
                  <h3 className="text-osbre-subheading font-semibold">Input columns</h3>
                  <p className="text-osbre-small text-muted-foreground">Each column reads a field from the fact and compares it with each row’s cell.</p>
                </div>
                <Button onClick={addColumn} type="button" variant="outline" size="sm"><Plus aria-hidden="true" /> Add column</Button>
              </div>
              {table.columns.length > 0 ? (
                <div className="space-y-osbre-sm">
                  {table.columns.map((column, index) => (
                    <div className="grid gap-osbre-sm rounded-card border border-border bg-background p-osbre-md md:grid-cols-[0.8fr_1.2fr_1fr_auto]" key={column.editorKey}>
                      <label className="grid gap-osbre-xxs text-osbre-small font-medium">
                        Column id
                        <input className={fieldClass} onChange={(event) => updateColumn(index, { id: event.target.value })} required value={column.id} />
                      </label>
                      <label className="grid gap-osbre-xxs text-osbre-small font-medium">
                        Fact field path
                        <input className={fieldClass} onChange={(event) => updateColumn(index, { path: event.target.value })} placeholder="order.total" required value={column.path} />
                      </label>
                      <div className="grid content-start gap-osbre-xxs">
                        <Select onValueChange={(value) => {
                          if (value !== null && comparisonOperators.includes(value as ComparisonOperator)) updateColumn(index, { operator: value as ComparisonOperator });
                        }} value={column.operator}>
                          <SelectLabel>Comparison</SelectLabel>
                          <SelectTrigger aria-label={`Comparison for ${column.path || column.id}`}><SelectValue /><SelectIcon /></SelectTrigger>
                          <SelectContent>
                            {comparisonOperators.map((operator) => <SelectItem key={operator} value={operator}>{readableOperator(operator)}</SelectItem>)}
                          </SelectContent>
                        </Select>
                      </div>
                      <div className="flex items-end justify-end">
                        <Button aria-label={`Remove input column ${column.id}`} disabled={table.columns.length <= 1} onClick={() => removeColumn(index)} type="button" variant="ghost" size="sm"><Trash2 aria-hidden="true" /></Button>
                      </div>
                    </div>
                  ))}
                </div>
              ) : (
                <p className="rounded-control border border-osbre-warning/40 bg-osbre-warning/10 p-osbre-md text-osbre-small">Add at least one input column before saving this table.</p>
              )}
            </section>

            <section className="space-y-osbre-sm">
              <div className="flex flex-wrap items-center justify-between gap-osbre-sm">
                <div className="space-y-osbre-xxs">
                  <h3 className="text-osbre-subheading font-semibold">Decision rows</h3>
                  <p className="text-osbre-small text-muted-foreground">Use `*` for any value. Other cells accept JSON values; unquoted text is treated as a string.</p>
                </div>
                <Button onClick={addRow} type="button" variant="outline" size="sm"><Plus aria-hidden="true" /> Add row</Button>
              </div>
              {table.rows.length > 0 ? (
                <div className="overflow-x-auto rounded-card border border-border">
                  <table className="w-full min-w-max border-collapse text-left text-osbre-small">
                    <thead className="bg-secondary/60 text-muted-foreground">
                      <tr>
                        <th className="p-osbre-sm font-medium">Row id</th>
                        {table.columns.map((column) => <th className="p-osbre-sm font-medium" key={column.editorKey}>{column.path || column.id}</th>)}
                        <th className="p-osbre-sm font-medium">Command type</th>
                        <th className="p-osbre-sm font-medium">Payload JSON</th>
                        <th aria-label="Row actions" className="p-osbre-sm font-medium" scope="col">Actions</th>
                      </tr>
                    </thead>
                    <tbody>
                      {table.rows.map((row, rowIndex) => (
                        <tr className="border-t border-border align-top" key={row.editorKey}>
                          <td className="min-w-40 p-osbre-sm"><input aria-label={`Row ${rowIndex + 1} id`} className={fieldClass} onChange={(event) => updateRow(rowIndex, { id: event.target.value })} required value={row.id} /></td>
                          {table.columns.map((column, columnIndex) => (
                            <td className="min-w-40 p-osbre-sm" key={column.editorKey}>
                              <input
                                aria-label={`Row ${rowIndex + 1}, ${column.path || column.id}`}
                                className={fieldClass}
                                onChange={(event) => updateRow(rowIndex, { cellTexts: row.cellTexts.map((cell, index) => index === columnIndex ? event.target.value : cell) })}
                                placeholder="*"
                                value={row.cellTexts[columnIndex] ?? "*"}
                              />
                            </td>
                          ))}
                          <td className="min-w-48 p-osbre-sm"><input aria-label={`Row ${rowIndex + 1} command type`} className={fieldClass} onChange={(event) => updateRow(rowIndex, { commandType: event.target.value })} required value={row.commandType} /></td>
                          <td className="min-w-72 p-osbre-sm">
                            <textarea aria-label={`Row ${rowIndex + 1} command payload JSON`} className="min-h-32 w-full resize-y rounded-control border border-input bg-background p-osbre-sm font-mono text-osbre-small outline-none focus-visible:ring-2 focus-visible:ring-ring" onChange={(event) => updateRow(rowIndex, { payloadText: event.target.value })} spellCheck={false} value={row.payloadText} />
                            {parsePayload(row.payloadText) === null && <p className="mt-osbre-xxs text-osbre-small text-osbre-error">Payload must be a valid JSON object.</p>}
                          </td>
                          <td className="p-osbre-sm"><Button aria-label={`Remove row ${row.id}`} disabled={table.rows.length <= 1} onClick={() => removeRow(rowIndex)} type="button" variant="ghost" size="sm"><Trash2 aria-hidden="true" /></Button></td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              ) : (
                <p className="rounded-control border border-osbre-warning/40 bg-osbre-warning/10 p-osbre-md text-osbre-small">Add at least one decision row before saving this table.</p>
              )}
            </section>

            {importFeedback && (
              <div aria-live="polite" className={importFeedback.kind === "success" ? "rounded-control border border-osbre-link/30 bg-osbre-link-soft/40 p-osbre-md text-osbre-body" : "rounded-control border border-osbre-error/30 bg-osbre-error/5 p-osbre-md text-osbre-body"}>
                <div className="flex items-start gap-osbre-xs">
                  {importFeedback.kind === "success"
                    ? <CircleCheck aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-osbre-link" />
                    : <CircleAlert aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-osbre-error" />}
                  <div className="space-y-osbre-xs">
                    <p>{importFeedback.message}</p>
                    {importFeedback.issues.length > 0 && <ul className="list-inside list-disc space-y-osbre-xxs text-osbre-small">{importFeedback.issues.map((issue, index) => <li key={`${issue.path}-${issue.code}-${index}`}><span className="font-mono">{issue.path || "definition"}</span>: {issue.message}</li>)}</ul>}
                  </div>
                </div>
              </div>
            )}

            {saveState.status !== "idle" && (
              <div aria-live="polite" className={saveState.status === "valid" || saveState.status === "saved" ? "rounded-control border border-osbre-link/30 bg-osbre-link-soft/40 p-osbre-md text-osbre-body" : "rounded-control border border-osbre-error/30 bg-osbre-error/5 p-osbre-md text-osbre-body"}>
                <div className="flex items-start gap-osbre-xs">
                  {saveState.status === "valid" || saveState.status === "saved"
                    ? <CircleCheck aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-osbre-link" />
                    : <CircleAlert aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-osbre-error" />}
                  <div className="space-y-osbre-xs">
                    <p>{saveState.message}</p>
                    {saveState.issues.length > 0 && <ul className="list-inside list-disc space-y-osbre-xxs text-osbre-small">{saveState.issues.map((issue, index) => <li key={`${issue.path}-${issue.code}-${index}`}><span className="font-mono">{issue.path || "definition"}</span>: {issue.message}</li>)}</ul>}
                  </div>
                </div>
              </div>
            )}

            <input name="definition" type="hidden" value={serialized} />
            <div className="flex flex-wrap items-center justify-end gap-osbre-sm">
              <Button disabled={savePending || payloadInvalid || table.columns.length === 0 || table.rows.length === 0} name="intent" value="validate" variant="outline" type="submit">
                {savePending ? <LoaderCircle aria-hidden="true" className="animate-spin" /> : <Check aria-hidden="true" />} Validate table
              </Button>
              <Button disabled={savePending || payloadInvalid || table.columns.length === 0 || table.rows.length === 0} name="intent" value="save" type="submit">
                {savePending && <LoaderCircle aria-hidden="true" className="animate-spin" />} Save draft
              </Button>
            </div>
          </CardContent>
        </form>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Test this table</CardTitle>
          <CardDescription>Preview a sample fact against the current unsaved table. This does not change the active version.</CardDescription>
        </CardHeader>
        <CardContent className="space-y-osbre-md">
          <form action={previewAction} className="space-y-osbre-md">
            <label className="grid gap-osbre-xxs text-osbre-body font-medium">
              Sample facts <span className="font-normal text-muted-foreground">JSON array</span>
              <textarea className="min-h-48 w-full resize-y rounded-control border border-input bg-background p-osbre-sm font-mono text-osbre-small outline-none focus-visible:ring-2 focus-visible:ring-ring" onChange={(event) => { setFactsText(event.target.value); setFactsEdited(true); }} spellCheck={false} value={previewFacts} />
            </label>
            <input name="definition" type="hidden" value={serialized} />
            <input name="facts" type="hidden" value={previewFacts} />
            <div className="flex flex-wrap justify-end">
              <Button disabled={previewPending || payloadInvalid || table.columns.length === 0 || table.rows.length === 0} type="submit">
                {previewPending ? <LoaderCircle aria-hidden="true" className="animate-spin" /> : <Play aria-hidden="true" />} Preview table
              </Button>
            </div>
          </form>
          {previewState.status === "error" && <p aria-live="polite" className="rounded-control border border-osbre-error/30 bg-osbre-error/5 p-osbre-md text-osbre-body" role="alert">{previewState.message}</p>}
          {previewState.status === "complete" && (
            <div aria-live="polite" className="space-y-osbre-sm rounded-control border border-border bg-secondary/50 p-osbre-md">
              <div className="flex flex-wrap items-center gap-osbre-xs">
                {previewState.limited ? <CircleAlert aria-hidden="true" className="size-4 text-osbre-warning" /> : <CircleCheck aria-hidden="true" className="size-4 text-osbre-link" />}
                <p className="font-medium">{previewState.message}</p>
                <Badge variant="outline">{previewState.firedRuleCount} row{previewState.firedRuleCount === 1 ? "" : "s"} matched</Badge>
              </div>
              {previewState.commands.length > 0 ? (
                <ul className="space-y-osbre-xs">{previewState.commands.map((command, index) => <li className="rounded-control border border-border bg-background p-osbre-sm" key={`${command.ruleId}-${index}`}><p className="font-medium">{command.type}</p><pre className="mt-osbre-xs overflow-x-auto rounded-control bg-secondary/60 p-osbre-sm font-mono text-osbre-small">{JSON.stringify(command.payload, null, 2)}</pre></li>)}</ul>
              ) : <p className="text-osbre-small text-muted-foreground">No rows matched these facts.</p>}
            </div>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardContent className="flex flex-wrap items-center justify-between gap-osbre-md py-osbre-lg">
          <div className="space-y-osbre-xxs">
            <p className="font-medium">Ready to publish?</p>
            <p className="text-osbre-small text-muted-foreground">
              {isDirty ? "Save your latest edits before publishing this version." : "Publishing locks this version. You can activate it separately when it’s ready to go live."}
            </p>
          </div>
          <form action={publishDraft.bind(null, rulesetId, versionId)}>
            <Button disabled={isDirty || savePending} type="submit">Publish draft</Button>
          </form>
        </CardContent>
      </Card>

      <dialog
        aria-labelledby="decision-table-json-review-title"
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
              <h2 className="text-osbre-subheading font-semibold" id="decision-table-json-review-title">Review decision table JSON</h2>
              <p className="text-osbre-small text-muted-foreground">This JSON is generated from the table editor. Make changes in the table fields.</p>
            </div>
            <Button onClick={() => reviewDialogRef.current?.close()} type="button" variant="outline">Close</Button>
          </header>
          <pre className="min-h-0 flex-1 overflow-auto bg-secondary/50 p-osbre-lg font-mono text-osbre-small leading-relaxed">{JSON.stringify(output, null, 2)}</pre>
        </div>
      </dialog>
    </>
  );
}
