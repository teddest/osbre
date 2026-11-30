import "../config/env.js";
import { lt } from "drizzle-orm";
import { createDatabase } from "./client.js";
import { evaluations } from "./schema.js";

const databaseUrl = process.env.DATABASE_URL;
if (!databaseUrl) throw new Error("DATABASE_URL is required");

const retentionDaysValue = process.env.EVALUATION_RETENTION_DAYS;
if (!retentionDaysValue || !/^\d+$/.test(retentionDaysValue)) {
  throw new Error("EVALUATION_RETENTION_DAYS must be a positive integer");
}
const retentionDays = Number(retentionDaysValue);
if (!Number.isSafeInteger(retentionDays) || retentionDays < 1) {
  throw new Error("EVALUATION_RETENTION_DAYS must be a positive integer");
}

const cutoff = new Date(Date.now() - retentionDays * 24 * 60 * 60 * 1_000);
const database = createDatabase(databaseUrl);

try {
  const deleted = await database.db.delete(evaluations)
    .where(lt(evaluations.createdAt, cutoff))
    .returning({ id: evaluations.id });
  console.log(`Deleted ${deleted.length} evaluation record(s) older than ${cutoff.toISOString()}`);
} finally {
  await database.sql.end({ timeout: 5 });
}
