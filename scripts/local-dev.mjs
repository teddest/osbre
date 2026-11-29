import { spawn, spawnSync } from "node:child_process";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { setTimeout as delay } from "node:timers/promises";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import net from "node:net";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const composeFile = resolve(root, "compose.yaml");
const appEnvFile = resolve(root, ".env");
const webEnvFile = resolve(root, "apps/web/.env.local");
const isWindows = process.platform === "win32";
let appProcess;
let interrupted = false;

function run(command, args, options = {}) {
  return new Promise((resolvePromise, reject) => {
    const child = spawn(command, args, {
      cwd: root,
      stdio: "inherit",
      shell: isWindows,
      ...options,
    });
    child.once("error", reject);
    child.once("exit", (code, signal) => {
      if (code === 0) resolvePromise();
      else reject(new Error(`${command} ${args.join(" ")} exited ${signal ?? code}`));
    });
  });
}

function ensureEnvFile(target, example) {
  const template = readFileSync(resolve(root, example), "utf8");
  if (!existsSync(target)) {
    writeFileSync(target, template, { mode: 0o600 });
    console.log(`Created ${target.replace(`${root}/`, "")}`);
    return;
  }

  const current = readFileSync(target, "utf8");
  const presentKeys = new Set(
    current.split(/\r?\n/).map((line) => /^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=/.exec(line)?.[1]).filter(Boolean),
  );
  const missing = template.split(/\r?\n/).filter((line) => {
    const key = /^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=/.exec(line)?.[1];
    return key !== undefined && !presentKeys.has(key);
  });
  if (missing.length > 0) {
    const newline = current.length > 0 && !current.endsWith("\n") ? "\n" : "";
    writeFileSync(target, `${current}${newline}\n# Local development defaults added by pnpm dev\n${missing.join("\n")}\n`);
    console.log(`Added missing local settings to ${target.replace(`${root}/`, "")}`);
  }
}

async function waitFor(label, check, timeoutMs = 120_000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (interrupted) throw new Error("Startup interrupted");
    try {
      if (await check()) {
        console.log(`${label} is ready`);
        return;
      }
    } catch {
      // Continue polling until the dependency is ready or the deadline expires.
    }
    await delay(1_000);
  }
  throw new Error(`Timed out waiting for ${label}`);
}

function tcpReady(port) {
  return new Promise((resolvePromise) => {
    const socket = net.createConnection({ host: "127.0.0.1", port });
    socket.setTimeout(1_000);
    socket.once("connect", () => {
      socket.destroy();
      resolvePromise(true);
    });
    socket.once("error", () => resolvePromise(false));
    socket.once("timeout", () => {
      socket.destroy();
      resolvePromise(false);
    });
  });
}

async function ensureDependenciesInstalled() {
  if (existsSync(resolve(root, "apps/api/node_modules/.bin/tsx")) && existsSync(resolve(root, "apps/web/node_modules/next"))) return;
  console.log("Workspace dependencies are missing; installing them first...");
  await run("pnpm", ["install"]);
}

async function main() {
  ensureEnvFile(appEnvFile, ".env.example");
  ensureEnvFile(webEnvFile, "apps/web/.env.example");
  await ensureDependenciesInstalled();
  if (interrupted) throw new Error("Startup interrupted");

  console.log("Starting PostgreSQL, Redis, and Keycloak...");
  await run("docker", ["compose", "-f", composeFile, "up", "-d"]);

  await waitFor("PostgreSQL", async () => {
    const result = spawnSync("docker", ["compose", "-f", composeFile, "exec", "-T", "postgres", "pg_isready", "-U", "osbre", "-d", "osbre"], {
      cwd: root,
      stdio: "ignore",
      shell: isWindows,
    });
    return result.status === 0;
  });
  await waitFor("Redis", () => tcpReady(6379));
  await waitFor("Keycloak realm", async () => {
    const response = await fetch("http://localhost:8080/realms/osbre/.well-known/openid-configuration", { signal: AbortSignal.timeout(2_000) });
    if (!response.ok) return false;
    const metadata = await response.json();
    return metadata.issuer === "http://localhost:8080/realms/osbre";
  });
  if (interrupted) throw new Error("Startup interrupted");

  console.log("Applying database migrations...");
  await run("pnpm", ["db:migrate"]);
  if (interrupted) throw new Error("Startup interrupted");

  console.log("Seeding local business-rule examples...");
  await run("pnpm", ["seed:demo"]);
  if (interrupted) throw new Error("Startup interrupted");

  console.log("Starting API and web console. Press Ctrl+C to stop the apps and local containers.");
  appProcess = spawn("pnpm", ["dev:apps"], {
    cwd: root,
    stdio: "inherit",
    shell: isWindows,
  });

  const exit = await new Promise((resolvePromise, reject) => {
    appProcess.once("error", reject);
    appProcess.once("exit", (code, signal) => resolvePromise({ code, signal }));
  });
  const result = exit;
  if (interrupted) {
    await run("docker", ["compose", "-f", composeFile, "stop"]);
    process.exitCode = 0;
  } else {
    process.exitCode = result.code ?? 1;
  }
}

process.once("SIGINT", () => {
  interrupted = true;
  if (appProcess && !appProcess.killed) appProcess.kill("SIGINT");
});
process.once("SIGTERM", () => {
  interrupted = true;
  if (appProcess && !appProcess.killed) appProcess.kill("SIGTERM");
});

main().catch(async (error) => {
  if (interrupted) {
    try {
      await run("docker", ["compose", "-f", composeFile, "stop"]);
    } catch {
      // Best-effort cleanup after a startup interruption.
    }
    process.exitCode = 0;
    return;
  }
  console.error(error instanceof Error ? error.message : "Local startup failed");
  console.error("Local containers were left running for inspection; use `pnpm local:down` to stop them.");
  process.exitCode = 1;
});
