const fs = require("node:fs");
const http = require("node:http");
const path = require("node:path");
const { z } = require("zod");

/**
 * The lock file this stand-in for the sidecar's entry point claims in its
 * working directory. Like the real sidecar it answers /health, removes the lock
 * and exits gracefully on a shutdown signal. It exits the same way once a
 * `stop-sidecars` file appears in its working directory, which Windows needs:
 * a signal there ends a process with exit code 1, which its owner takes for a
 * crash and answers with a respawn. `FAKE_SIDECAR_MODE=crash` exits
 * with a failure before it claims the lock, as a sidecar whose build is
 * missing does; `silent` stays up and never claims it, leaving its pid in `silent.pid`
 * for the test to stop; `late` does the same until a `claim-lock` file appears,
 * then claims it, as a sidecar on a slow machine does; `slow` claims it half a
 * second after its start. Every start adds its pid to `started.pids`.
 */
const LOCK_PATH = path.join(
  process.cwd(),
  "node_modules",
  ".cache",
  "dms-assistant",
  "sidecar.lock",
);
const BUILD_ID_FLAG = "--build-id";
const SHUTDOWN_SIGNALS = ["SIGTERM", "SIGINT", "SIGHUP"];
const STOP_PATH = path.join(process.cwd(), "stop-sidecars");
const STOP_POLL_MS = 50;
const VERSION = "0.0.0";
const IGNORES_SHUTDOWN = process.env.FAKE_SIDECAR_IGNORE_SHUTDOWN === "1";
const MODE = process.env.FAKE_SIDECAR_MODE;
const KEEP_ALIVE_MS = 60_000;
const SLOW_CLAIM_MS = 500;
const SILENT_PID_PATH = path.join(process.cwd(), "silent.pid");
const STARTED_PIDS_PATH = path.join(process.cwd(), "started.pids");
const CLAIM_PATH = path.join(process.cwd(), "claim-lock");

const LockSchema = z.object({ pid: z.number() });
const AddressSchema = z.object({ port: z.number() });

const buildIdIndex = process.argv.indexOf(BUILD_ID_FLAG);
const buildId = buildIdIndex === -1 ? "" : process.argv[buildIdIndex + 1];

function removeOwnLock() {
  try {
    const lock = LockSchema.parse(
      JSON.parse(fs.readFileSync(LOCK_PATH, "utf8")),
    );
    if (lock.pid === process.pid) fs.rmSync(LOCK_PATH);
  } catch {
    return;
  }
}

function shutdown() {
  removeOwnLock();
  process.exit(0);
}

/** @param {number} port */
function writeLock(port) {
  const lock = {
    port,
    pid: process.pid,
    version: VERSION,
    buildId,
    startedAt: Date.now(),
  };
  const tempPath = `${LOCK_PATH}.${process.pid}.tmp`;
  fs.mkdirSync(path.dirname(LOCK_PATH), { recursive: true });
  fs.writeFileSync(tempPath, JSON.stringify(lock));
  fs.renameSync(tempPath, LOCK_PATH);
}

const server = http.createServer((req, res) => {
  res.setHeader("content-type", "application/json");
  res.end(JSON.stringify({ ok: true, version: VERSION, buildId }));
});
function listen() {
  server.listen(0, "127.0.0.1", () =>
    writeLock(AddressSchema.parse(server.address()).port),
  );
}

fs.appendFileSync(STARTED_PIDS_PATH, `${process.pid}\n`);
if (MODE === "crash") process.exit(1);
if (MODE === "silent" || MODE === "late") {
  fs.writeFileSync(SILENT_PID_PATH, String(process.pid));
  setInterval(() => undefined, KEEP_ALIVE_MS);
} else {
  setTimeout(listen, MODE === "slow" ? SLOW_CLAIM_MS : 0);
}
if (MODE === "late") {
  const poll = setInterval(() => {
    if (!fs.existsSync(CLAIM_PATH)) return;
    clearInterval(poll);
    listen();
  }, STOP_POLL_MS);
}

for (const signal of SHUTDOWN_SIGNALS) {
  process.on(signal, IGNORES_SHUTDOWN ? () => undefined : shutdown);
}
if (!IGNORES_SHUTDOWN) {
  setInterval(() => {
    if (fs.existsSync(STOP_PATH)) shutdown();
  }, STOP_POLL_MS);
}
