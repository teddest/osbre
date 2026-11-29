import "../config/env.js";
import { drizzle, type PostgresJsDatabase } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import * as schema from "./schema.js";

export type Database = PostgresJsDatabase<typeof schema>;
export type SqlClient = ReturnType<typeof postgres>;

export interface DatabaseClient {
  db: Database;
  sql: SqlClient;
}

export function createDatabase(connectionString = process.env.DATABASE_URL): DatabaseClient {
  if (!connectionString) {
    throw new Error("DATABASE_URL is required");
  }

  const sql = postgres(connectionString, {
    max: 10,
    onnotice: () => undefined,
  });

  return {
    db: drizzle(sql, { schema }),
    sql,
  };
}

export async function isDatabaseReady(sql: SqlClient): Promise<boolean> {
  try {
    await sql`select 1`;
    return true;
  } catch {
    return false;
  }
}
