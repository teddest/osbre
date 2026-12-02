import { randomUUID } from "node:crypto";
import { chmod, lstat, mkdtemp, mkdir, realpath, rm } from "node:fs/promises";
import { homedir } from "node:os";
import { dirname, join, relative, resolve, sep } from "node:path";
import { spawn, spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const auditDir = join(root, "audit");
const image = "osbre-audit-sandbox:local";
const maxRuntimeMs = 15 * 60 * 1000;
const stopGraceSeconds = 5;

function usage() {
  console.log(`Usage:
  node scripts/audit-sandbox.mjs build
  node scripts/audit-sandbox.mjs run -- COMMAND [ARG ...]

Run commands against a sanitized snapshot of the clean Git HEAD.`);
}

function runBuild() {
  const result = spawnSync(
    "docker",
    ["build", "--pull", "--tag", image, "--file", join(auditDir, "Dockerfile"), auditDir],
    { cwd: root, stdio: "inherit" },
  );
  if (result.error) throw result.error;
  process.exitCode = result.status ?? 1;
}

function gitOutput(args) {
  const result = spawnSync(
    "git",
    ["-C", root, "-c", "core.fsmonitor=false", ...args],
    { cwd: root, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] },
  );
  if (result.error) throw result.error;
  if (result.status !== 0) {
    throw new Error(result.stderr.trim() || `git ${args[0]} failed`);
  }
  return result.stdout.trim();
}

function isWithin(parent, candidate) {
  const path = relative(parent, candidate);
  return path === "" || (path !== ".." && !path.startsWith(`..${sep}`));
}

async function createSourceSnapshot(stateRoot, commit) {
  const snapshot = await mkdtemp(join(stateRoot, "source-"));
  const excludes = [
    ":(exclude,glob)**/.env*",
    ":(exclude,glob)**/.npmrc",
    ":(exclude,glob)**/.yarnrc*",
    ":(exclude,glob)**/*.pem",
    ":(exclude,glob)**/*.key",
    ":(exclude,glob)**/*.p12",
    ":(exclude,glob)**/*.pfx",
    ":(exclude,glob)**/id_rsa*",
    ":(exclude,glob)**/id_ed25519*",
    ":(exclude,glob)**/secrets/**",
    ":(exclude,glob)**/credentials/**",
    ":(exclude,glob)**/*.sqlite*",
    ":(exclude,glob)**/*.db",
    ":(exclude,glob)**/*.dump",
    ":(exclude,glob)**/node_modules/**",
    ":(exclude,glob)**/.next/**",
    ":(exclude,glob)**/coverage/**",
    ":(exclude,glob)**/dist/**",
  ];

  try {
    const archive = spawn(
      "git",
      ["-C", root, "-c", "core.fsmonitor=false", "archive", "--format=tar", commit, "--", ".", ...excludes],
      { cwd: root, stdio: ["ignore", "pipe", "inherit"] },
    );
    const extract = spawn("tar", ["-xf", "-", "-C", snapshot], {
      cwd: root,
      stdio: ["pipe", "ignore", "inherit"],
      umask: 0o022,
    });

    let pipeError;
    extract.stdin.on("error", (error) => {
      if (error.code !== "EPIPE") pipeError = error;
    });
    archive.stdout.pipe(extract.stdin);

    const waitForExit = (child, label) =>
      new Promise((resolvePromise, reject) => {
        child.once("error", reject);
        child.once("close", (code) => {
          if (code === 0) resolvePromise();
          else reject(new Error(`${label} exited with status ${code}`));
        });
      });

    const results = await Promise.allSettled([
      waitForExit(archive, "git archive"),
      waitForExit(extract, "tar extraction"),
    ]);
    const failure = results.find((result) => result.status === "rejected");
    if (failure) throw failure.reason;
    if (pipeError) throw pipeError;
    await chmod(snapshot, 0o755);
    return snapshot;
  } catch (error) {
    await rm(snapshot, { recursive: true, force: true });
    throw error;
  }
}

function runDocker(containerName, snapshot, command) {
  if (snapshot.includes(",")) {
    throw new Error("The audit sandbox state path must not contain commas.");
  }

  const args = [
    "run",
    "--rm",
    "--init",
    "--name",
    containerName,
    "--network=none",
    "--read-only",
    "--cap-drop=ALL",
    "--security-opt=no-new-privileges:true",
    "--pids-limit=128",
    "--memory=2g",
    "--memory-swap=2g",
    "--cpus=2",
    "--ulimit=nofile=1024:1024",
    "--ulimit=fsize=268435456:268435456",
    "--tmpfs=/scratch:rw,noexec,nosuid,nodev,size=512m,mode=1777",
    "--tmpfs=/tmp:rw,noexec,nosuid,nodev,size=128m,mode=1777",
    "--shm-size=64m",
    "--ipc=private",
    "--log-driver=none",
    "--user=65532:65532",
    "--mount",
    `type=bind,source=${snapshot},target=/workspace,readonly`,
    "--workdir=/workspace",
    image,
    ...command,
  ];

  const child = spawn("docker", args, { cwd: root, stdio: "inherit" });
  let timedOut = false;
  let stopping = false;

  const stopContainer = (signal) => {
    if (stopping) return;
    stopping = true;
    const stopResult = spawnSync("docker", ["stop", `--time=${stopGraceSeconds}`, containerName], {
      stdio: "ignore",
      timeout: (stopGraceSeconds + 5) * 1000,
    });
    if (stopResult.status !== 0) {
      spawnSync("docker", ["kill", containerName], { stdio: "ignore", timeout: 5_000 });
    }
    if (child.exitCode === null && child.signalCode === null) child.kill(signal);
  };

  const timer = setTimeout(() => {
    timedOut = true;
    console.error(`Audit command exceeded ${maxRuntimeMs / 60_000} minutes; stopping container.`);
    stopContainer("SIGTERM");
  }, maxRuntimeMs);

  const onInterrupt = () => stopContainer("SIGINT");
  const onTerminate = () => stopContainer("SIGTERM");
  process.once("SIGINT", onInterrupt);
  process.once("SIGTERM", onTerminate);

  return new Promise((resolvePromise, reject) => {
    child.once("error", reject);
    child.once("close", (code) => {
      clearTimeout(timer);
      process.removeListener("SIGINT", onInterrupt);
      process.removeListener("SIGTERM", onTerminate);
      resolvePromise(timedOut ? 124 : code ?? 1);
    });
  });
}

async function runSandbox(args) {
  const separator = args.indexOf("--");
  const command = separator === -1 ? [] : args.slice(separator + 1);
  if (separator === -1 || command.length === 0) {
    throw new Error("Pass the command after `--`.");
  }

  const dockerReady = spawnSync("docker", ["info"], { stdio: "ignore" });
  if (dockerReady.error) throw dockerReady.error;
  if (dockerReady.status !== 0) throw new Error("Docker Engine is unavailable.");

  const imageExists = spawnSync("docker", ["image", "inspect", image], { stdio: "ignore" });
  if (imageExists.status !== 0) {
    throw new Error(`Audit image is missing; build it first with: node scripts/audit-sandbox.mjs build`);
  }

  const status = gitOutput(["status", "--porcelain", "--untracked-files=normal"]);
  const commit = gitOutput(["rev-parse", "--verify", "HEAD"]);
  if (status !== "") {
    console.error(`Notice: worktree changes are present; only committed HEAD ${commit} will be staged.`);
  }

  const stateRoot = resolve(process.env.AUDIT_SANDBOX_STATE_DIR ?? join(homedir(), ".cache", "osbre-audit"));
  await mkdir(dirname(stateRoot), { recursive: true, mode: 0o700 });
  try {
    await mkdir(stateRoot, { mode: 0o700 });
  } catch (error) {
    if (error.code !== "EEXIST") throw error;
  }
  const stateStat = await lstat(stateRoot);
  if (!stateStat.isDirectory() || stateStat.isSymbolicLink()) {
    throw new Error("Audit sandbox state must be a real directory.");
  }
  if (process.platform !== "win32" && (stateStat.uid !== process.getuid() || (stateStat.mode & 0o077) !== 0)) {
    throw new Error("Audit sandbox state directory must be owned by you and have mode 0700.");
  }
  const canonicalStateRoot = await realpath(stateRoot);
  const canonicalRepoRoot = await realpath(root);
  if (isWithin(canonicalRepoRoot, canonicalStateRoot)) {
    throw new Error("Audit sandbox state must be outside the repository.");
  }

  let snapshot;
  try {
    snapshot = await createSourceSnapshot(canonicalStateRoot, commit);
    const containerName = `osbre-audit-${process.pid}-${randomUUID().slice(0, 8)}`;
    console.error(`Running against ${commit} with network disabled; container scratch is ephemeral.`);
    process.exitCode = await runDocker(containerName, snapshot, command);
  } finally {
    if (snapshot) await rm(snapshot, { recursive: true, force: true });
  }
}

async function main() {
  const [action, ...args] = process.argv.slice(2);
  if (action === "build") {
    runBuild();
    return;
  }
  if (action === "run") {
    await runSandbox(args);
    return;
  }
  usage();
  process.exitCode = action ? 64 : 0;
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : "Audit sandbox failed.");
  process.exitCode = 1;
});
