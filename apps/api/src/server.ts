import { buildApp } from "./app.js";
import { createAuthenticatorFromEnvironment } from "./auth/oidc.js";
import { EvaluationService } from "./application/evaluation-service.js";
import { parseEvaluationRedactedKeys } from "./application/evaluation-privacy.js";
import { RulesetService } from "./application/ruleset-service.js";
import { createDatabase, isDatabaseReady } from "./db/client.js";
import { DrizzleRulePersistence } from "./db/repository.js";

const port = Number.parseInt(process.env.PORT ?? "5000", 10);
const host = process.env.HOST ?? "0.0.0.0";

if (!Number.isInteger(port) || port < 1 || port > 65_535) {
  throw new Error("PORT must be an integer between 1 and 65535");
}

const authenticateToken = createAuthenticatorFromEnvironment();
if (!authenticateToken) {
  throw new Error("OIDC_ISSUER_URL and OIDC_API_AUDIENCE are required");
}

const database = createDatabase();
const persistence = new DrizzleRulePersistence(database.db);
const app = await buildApp({
  logger: { redact: ["req.headers.authorization", "req.headers.cookie"] },
  readinessCheck: () => isDatabaseReady(database.sql),
  services: {
    rulesets: new RulesetService(persistence),
    evaluations: new EvaluationService(
      persistence,
      persistence,
      parseEvaluationRedactedKeys(process.env.EVALUATION_REDACT_KEYS),
    ),
  },
  authenticateToken,
});

const shutdown = async (signal: string) => {
  app.log.info({ signal }, "shutting down");
  await app.close();
  await database.sql.end({ timeout: 5 });
  process.exit(0);
};

process.once("SIGINT", () => void shutdown("SIGINT"));
process.once("SIGTERM", () => void shutdown("SIGTERM"));

try {
  await app.listen({ host, port });
} catch (error) {
  app.log.error(error);
  process.exit(1);
}
