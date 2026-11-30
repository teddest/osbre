import { spawnSync } from "node:child_process";
import { setTimeout as delay } from "node:timers/promises";
import net from "node:net";

const compose = ["compose", "-f", "compose.yaml"];
const isWindows = process.platform === "win32";

function run(command, args) {
  const result = spawnSync(command, args, {
    stdio: "inherit",
    shell: isWindows,
  });
  if (result.error) throw result.error;
  if (result.status !== 0) throw new Error(`${command} ${args.join(" ")} failed with exit code ${result.status}`);
}

async function waitFor(label, check, timeoutMs = 120_000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      if (await check()) {
        console.log(`${label} is ready`);
        return;
      }
    } catch {
      // Keep waiting for dependencies that are still starting.
    }
    await delay(1_000);
  }
  throw new Error(`Timed out waiting for ${label}`);
}

function tcpReady(port) {
  return new Promise((resolve) => {
    const socket = net.createConnection({ host: "127.0.0.1", port });
    socket.setTimeout(1_000);
    socket.once("connect", () => {
      socket.destroy();
      resolve(true);
    });
    socket.once("error", () => resolve(false));
    socket.once("timeout", () => {
      socket.destroy();
      resolve(false);
    });
  });
}

async function main() {
  if (!process.env.E2E_USERNAME || !process.env.E2E_PASSWORD) {
    throw new Error("Set E2E_USERNAME and E2E_PASSWORD to a local Keycloak test account before running the browser tests.");
  }

  console.log("Starting local PostgreSQL, Redis, and Keycloak services...");
  run("docker", [...compose, "up", "-d", "postgres", "redis", "keycloak"]);

  await waitFor("PostgreSQL", async () => {
    const result = spawnSync("docker", [...compose, "exec", "-T", "postgres", "pg_isready", "-U", "osbre", "-d", "osbre"], {
      stdio: "ignore",
      shell: isWindows,
    });
    return result.status === 0;
  });
  await waitFor("Redis", () => tcpReady(6379));
  await waitFor("the local Keycloak osbre realm", async () => {
    const response = await fetch("http://localhost:8080/realms/osbre/.well-known/openid-configuration", {
      signal: AbortSignal.timeout(2_000),
    });
    if (!response.ok) return false;
    const metadata = await response.json();
    return metadata.issuer === "http://localhost:8080/realms/osbre";
  });

  console.log("Applying migrations and ensuring demo rulesets are seeded...");
  run("pnpm", ["db:migrate"]);
  run("pnpm", ["seed:demo"]);
  run("pnpm", ["--filter", "@osbre/web", "test:e2e"]);
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : "End-to-end test setup failed");
  process.exitCode = 1;
});
