import { config } from "dotenv";
import { resolve } from "node:path";

// Prefer package-local settings, then fall back to the workspace-root .env.
config({ path: resolve(process.cwd(), ".env") });
config({ path: resolve(process.cwd(), "../../.env") });
