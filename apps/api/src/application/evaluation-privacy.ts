import type { JsonValue } from "../core/index.js";

const DEFAULT_REDACTED_KEYS = [
  "password",
  "token",
  "secret",
  "ssn",
  "socialSecurityNumber",
  "email",
  "phone",
  "dateOfBirth",
];

function normalizeKey(key: string): string {
  return key.toLowerCase().replace(/[-_]/g, "");
}

export function parseEvaluationRedactedKeys(value: string | undefined): ReadonlySet<string> {
  let configured: unknown = [];
  if (value !== undefined && value.trim() !== "") {
    try {
      configured = JSON.parse(value);
    } catch {
      throw new Error("EVALUATION_REDACT_KEYS must be a JSON array of property names");
    }
  }
  if (!Array.isArray(configured) || configured.some((key) => typeof key !== "string" || key.trim() === "")) {
    throw new Error("EVALUATION_REDACT_KEYS must be a JSON array of non-empty property names");
  }
  return new Set([...DEFAULT_REDACTED_KEYS, ...configured].map(normalizeKey));
}

export function redactEvaluationData(value: JsonValue, redactedKeys: ReadonlySet<string>): JsonValue {
  if (Array.isArray(value)) {
    return value.map((entry) => redactEvaluationData(entry, redactedKeys));
  }
  if (typeof value !== "object" || value === null) {
    return value;
  }
  return Object.fromEntries(Object.entries(value).map(([key, entry]) => [
    key,
    redactedKeys.has(normalizeKey(key)) ? "[REDACTED]" : redactEvaluationData(entry, redactedKeys),
  ]));
}
