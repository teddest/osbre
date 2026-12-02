export interface DecisionTableCsvDefaults {
  id?: string;
  version?: number;
  operatorVersion?: "v1";
  hitPolicy?: "first" | "collect";
  factType?: string;
  binding?: string;
  commandType?: string;
}

interface ParsedCsvColumn {
  header: string;
  input: boolean;
  path: string;
  operator: string;
  outputKey: string;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function csvEscape(value: string): string {
  return /[",\r\n]/.test(value) ? `"${value.replaceAll('"', '""')}"` : value;
}

function protectSpreadsheetText(value: string): string {
  return /^\s*[=+@'-]/.test(value) ? `'${value}` : value;
}

function restoreSpreadsheetText(value: string): string {
  if (value.startsWith("''")) return value.slice(1);
  if (value.startsWith("'") && /^\s*[=+@'-]/.test(value.slice(1))) return value.slice(1);
  return value;
}

function looksLikeJson(value: string): boolean {
  try {
    JSON.parse(value);
    return true;
  } catch {
    return /^(true|false|null)$/i.test(value);
  }
}

function serializeTypedCell(value: unknown): string {
  if (isRecord(value) && Object.keys(value).length === 1 && typeof value.$path === "string") {
    return `{{${value.$path}}}`;
  }
  if (typeof value === "boolean") return value ? "TRUE" : "FALSE";
  if (typeof value !== "string") return JSON.stringify(value) ?? "";
  if (value.length === 0 || value === "*" || value.startsWith("{{") || looksLikeJson(value)) {
    return JSON.stringify(value);
  }
  return protectSpreadsheetText(value);
}

function parseTypedCell(value: string, blankMeansWildcard: boolean): unknown {
  const restored = restoreSpreadsheetText(value);
  const trimmed = restored.trim();
  if (blankMeansWildcard && (trimmed.length === 0 || trimmed === "*")) return { kind: "any" };
  if (!blankMeansWildcard && trimmed.length === 0) return undefined;
  if (trimmed.toUpperCase() === "TRUE") return true;
  if (trimmed.toUpperCase() === "FALSE") return false;
  if (/^\{\{[\s\S]*\}\}$/.test(trimmed)) return { $path: trimmed.slice(2, -2) };
  try {
    return JSON.parse(trimmed) as unknown;
  } catch {
    return restored;
  }
}

function parseCsvRecords(source: string): string[][] {
  const text = source.replace(/^\uFEFF/, "");
  const records: string[][] = [];
  let record: string[] = [];
  let field = "";
  let quoted = false;
  let fieldStarted = false;
  let afterQuote = false;

  for (let index = 0; index < text.length; index += 1) {
    const character = text[index]!;
    if (quoted) {
      if (character === '"') {
        if (text[index + 1] === '"') {
          field += '"';
          index += 1;
        } else {
          quoted = false;
          afterQuote = true;
        }
      } else {
        field += character;
      }
      continue;
    }

    if (afterQuote && character !== "," && character !== "\r" && character !== "\n") {
      throw new Error("Unexpected character after a quoted CSV field.");
    }
    if (character === '"') {
      if (fieldStarted || field.length > 0) throw new Error("Unexpected quote in an unquoted CSV field.");
      quoted = true;
      fieldStarted = true;
    } else if (character === ",") {
      record.push(field);
      field = "";
      fieldStarted = false;
      afterQuote = false;
    } else if (character === "\r" || character === "\n") {
      record.push(field);
      if (!(record.length === 1 && record[0] === "")) records.push(record);
      record = [];
      field = "";
      fieldStarted = false;
      afterQuote = false;
      if (character === "\r" && text[index + 1] === "\n") index += 1;
    } else {
      field += character;
      fieldStarted = true;
    }
  }

  if (quoted) throw new Error("CSV contains an unterminated quoted field.");
  if (field.length > 0 || fieldStarted || record.length > 0) {
    record.push(field);
    if (!(record.length === 1 && record[0] === "")) records.push(record);
  }
  return records;
}

function looksLikeInputHeader(header: string, values: string[]): boolean {
  const name = header.toLowerCase();
  return /^(is|has|can|requires)_/.test(name)
    || /_(tier|status|type|category|id|code)$/.test(name)
    || /_(min|max)(?:_exclusive)?$/.test(name)
    || values.some((value) => value.trim() === "*");
}

function parseInputHeader(header: string, values: string[]): ParsedCsvColumn {
  if (header === "command_type") {
    return { header, input: false, path: "", operator: "equals", outputKey: "" };
  }
  let name = header;
  let explicitInput = false;
  let explicitOutput = false;
  if (name.startsWith("input:")) {
    explicitInput = true;
    name = name.slice("input:".length);
  } else if (name.startsWith("output:")) {
    explicitOutput = true;
    name = name.slice("output:".length);
  }

  let operator = "equals";
  const suffixes: Array<[string, string]> = [
    ["_min_exclusive", "greaterThan"],
    ["_max_exclusive", "lessThan"],
    ["_not_equals", "notEquals"],
    ["_contains", "contains"],
    ["_min", "greaterThanOrEqual"],
    ["_max", "lessThanOrEqual"],
    ["_in", "in"],
  ];
  for (const [suffix, mappedOperator] of suffixes) {
    if (!explicitOutput && name.endsWith(suffix)) {
      name = name.slice(0, -suffix.length);
      operator = mappedOperator;
      break;
    }
  }

  const input = explicitInput || (!explicitOutput && (operator !== "equals" || looksLikeInputHeader(header, values)));
  return { header, input, path: name, operator, outputKey: name };
}

function exportInputHeader(path: string, operator: string): string {
  if (path === "command_type" || path.startsWith("input:") || path.startsWith("output:")) return `input:${path}`;
  const suffixByOperator: Record<string, string> = {
    greaterThan: "_min_exclusive",
    greaterThanOrEqual: "_min",
    lessThan: "_max_exclusive",
    lessThanOrEqual: "_max",
    notEquals: "_not_equals",
    contains: "_contains",
    in: "_in",
  };
  const suffix = suffixByOperator[operator];
  if (suffix) return `${path}${suffix}`;
  return looksLikeInputHeader(path, []) ? path : `input:${path}`;
}

export function serializeDecisionTableCsv(value: unknown): string {
  if (!isRecord(value) || value.kind !== "decisionTable") {
    throw new Error("Only native decision tables can be exported as CSV.");
  }
  if (!Array.isArray(value.columns) || !Array.isArray(value.rows)) {
    throw new Error("Decision table columns and rows must be arrays.");
  }

  const columns = value.columns.filter(isRecord);
  const rows = value.rows.map((row) => isRecord(row) ? row : {});
  const payloadKeys: string[] = [];
  for (const row of rows) {
    if (!isRecord(row.payload)) continue;
    for (const key of Object.keys(row.payload)) {
      if (!payloadKeys.includes(key)) payloadKeys.push(key);
    }
  }
  const commandTypes = [...new Set(rows.map((row) => typeof row.commandType === "string" ? row.commandType : ""))];
  const includeCommandType = commandTypes.length > 1;
  const inputHeaders = columns.map((column) => exportInputHeader(String(column.path ?? ""), String(column.operator ?? "equals")));
  const outputHeaders = payloadKeys.map((key) => {
    const conflicts = key.length === 0 || key === "command_type" || key.startsWith("input:") || key.startsWith("output:") || inputHeaders.includes(key) || parseInputHeader(key, []).input;
    return conflicts ? `output:${key}` : key;
  });
  const header = [
    ...inputHeaders,
    ...(includeCommandType ? ["command_type"] : []),
    ...outputHeaders,
  ];
  const records = [
    header,
    ...rows.map((row) => {
      const payload = isRecord(row.payload) ? row.payload : {};
      const cells = Array.isArray(row.cells) ? row.cells : [];
      return [
        ...columns.map((column, index) => {
          const cell = cells[index];
          const wildcard = isRecord(cell) && Object.keys(cell).length === 1 && cell.kind === "any";
          if (wildcard) return ["greaterThan", "greaterThanOrEqual", "lessThan", "lessThanOrEqual"].includes(String(columns[index]?.operator)) ? "" : "*";
          return serializeTypedCell(cell);
        }),
        ...(includeCommandType ? [protectSpreadsheetText(typeof row.commandType === "string" ? row.commandType : "")] : []),
        ...payloadKeys.map((key) => Object.hasOwn(payload, key) ? serializeTypedCell(payload[key]) : ""),
      ];
    }),
  ];
  return `${records.map((record, index) => record.map((value) => csvEscape(index === 0 ? protectSpreadsheetText(value) : value)).join(",")).join("\r\n")}\r\n`;
}

export function parseDecisionTableCsv(source: string, defaults: DecisionTableCsvDefaults = {}): unknown {
  const records = parseCsvRecords(source);
  const rawHeader = records[0];
  const header = rawHeader?.map(restoreSpreadsheetText);
  if (header?.[0]?.startsWith("# osbre-decision-table-csv-")) {
    throw new Error("This is an older CSV export format. Export the table again, or import its JSON file instead.");
  }
  if (!header || header.length === 0 || header.some((cell) => cell.length === 0)) {
    throw new Error("CSV must start with a header row containing column names.");
  }
  if (new Set(header).size !== header.length) throw new Error("CSV header names must be unique.");

  const columnsInfo = header.map((name, columnIndex) => {
    const values = records.slice(1).map((row) => row[columnIndex] ?? "");
    return parseInputHeader(name, values);
  });
  const inputColumns = columnsInfo.filter((column) => column.input);
  const outputColumns = columnsInfo.filter((column) => !column.input && column.header !== "command_type");
  const commandTypeColumn = header.indexOf("command_type");
  const dataRows = records.slice(1);
  if (dataRows.length === 0) throw new Error("CSV must contain at least one decision row.");
  for (const [index, row] of dataRows.entries()) {
    if (row.length !== header.length) throw new Error(`CSV row ${index + 1} has an unexpected number of cells.`);
  }

  const inferredColumns = inputColumns.map((column, index) => ({
    id: column.path.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || `input-${index + 1}`,
    path: column.path,
    operator: column.operator,
  }));
  const uniqueIds = new Set<string>();
  inferredColumns.forEach((column, index) => {
    if (!column.id || uniqueIds.has(column.id)) column.id = `input-${index + 1}`;
    uniqueIds.add(column.id);
  });

  const factType = defaults.factType ?? "order";
  const binding = defaults.binding ?? "order";
  const defaultCommandType = defaults.commandType ?? "decisionResult";
  const rows = dataRows.map((record, rowIndex) => {
    const payload: Record<string, unknown> = {};
    for (const outputColumn of outputColumns) {
      const headerIndex = header.indexOf(outputColumn.header);
      const value = parseTypedCell(record[headerIndex] ?? "", false);
      if (value !== undefined) payload[outputColumn.outputKey] = value;
    }
    const commandType = commandTypeColumn === -1
      ? defaultCommandType
      : restoreSpreadsheetText(record[commandTypeColumn] ?? "");
    return {
      id: `row-${rowIndex + 1}`,
      cells: inputColumns.map((column) => {
        const headerIndex = header.indexOf(column.header);
        return parseTypedCell(record[headerIndex] ?? "", true);
      }),
      commandType,
      payload,
    };
  });

  return {
    kind: "decisionTable",
    id: defaults.id ?? "imported-decision-table",
    version: defaults.version ?? 1,
    operatorVersion: defaults.operatorVersion ?? "v1",
    hitPolicy: defaults.hitPolicy ?? "first",
    factType,
    binding,
    columns: inferredColumns,
    rows,
  };
}
