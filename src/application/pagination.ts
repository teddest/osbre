import { ApplicationError } from "./errors.js";
import type { RulesetCursor } from "./ports.js";

const defaultPageSize = 20;
const maxPageSize = 100;

export function normalizePageSize(first: number | null | undefined): number {
  const pageSize = first ?? defaultPageSize;
  if (!Number.isInteger(pageSize) || pageSize < 1 || pageSize > maxPageSize) {
    throw new ApplicationError("INVALID_PAGE_SIZE", `Page size must be an integer between 1 and ${maxPageSize}`);
  }
  return pageSize;
}

export function encodeCursor(cursor: RulesetCursor): string {
  return Buffer.from(JSON.stringify({ createdAt: cursor.createdAt.toISOString(), id: cursor.id }), "utf8").toString("base64url");
}

export function decodeCursor(value: string | null | undefined): RulesetCursor | undefined {
  if (value === null || value === undefined) {
    return undefined;
  }

  try {
    const parsed = JSON.parse(Buffer.from(value, "base64url").toString("utf8")) as { createdAt?: unknown; id?: unknown };
    if (typeof parsed.createdAt !== "string" || typeof parsed.id !== "string" || parsed.id.length === 0) {
      throw new Error("Invalid cursor fields");
    }
    const createdAt = new Date(parsed.createdAt);
    if (Number.isNaN(createdAt.getTime())) {
      throw new Error("Invalid cursor date");
    }
    return { createdAt, id: parsed.id };
  } catch {
    throw new ApplicationError("INVALID_CURSOR", "The pagination cursor is invalid");
  }
}
