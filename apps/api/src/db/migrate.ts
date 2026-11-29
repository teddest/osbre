import "../config/env.js";
import { resolve } from "node:path";
import { migrate } from "drizzle-orm/postgres-js/migrator";
import { createDatabase } from "./client.js";

const databaseUrl = process.env.DATABASE_URL;
if (!databaseUrl) throw new Error("DATABASE_URL is required");

const database = createDatabase(databaseUrl);
try {
  await migrate(database.db, { migrationsFolder: resolve(process.cwd(), "drizzle") });
  console.log("Database migrations applied");
} finally {
  await database.sql.end({ timeout: 5 });
}
