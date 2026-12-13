const { readFile } = require("node:fs/promises");
const { request } = require("node:http");
const path = require("node:path");
const { z } = require("zod");

const LockSchema = z.object({ pid: z.number() });
const POLL_MS = 25;

/**
 * The port a sidecar prints once it listens; rejects when the process exits
 * first, with what it printed.
 *
 * @param {import("node:child_process").ChildProcessByStdio<null, import("node:stream").Readable, import("node:stream").Readable>} child
 * @returns {Promise<number>}
 */
function waitForPort(child) {
  return new Promise((resolve, reject) => {
    let output = "";
    /** @param {Buffer} chunk */
    const onData = (chunk) => {
      output += chunk.toString();
      const match = output.match(/DMS_ASSISTANT_SIDECAR_PORT=(\d+)/);
      if (match) resolve(Number(match[1]));
    };
    child.stdout.on("data", onData);
    child.stderr.on("data", onData);
    child.once("error", reject);
    child.once("exit", (code) => {
      reject(new Error(`sidecar exited with code ${code}: ${output}`));
    });
  });
}

/**
 * The sidecar's `/health` answer on `port`.
 *
 * @param {number} port
 * @returns {Promise<{ statusCode: number | undefined; body: string }>}
 */
function requestHealth(port) {
  return new Promise((resolve, reject) => {
    const req = request({ host: "127.0.0.1", port, path: "/health" }, (res) => {
      let body = "";
      res.setEncoding("utf8");
      res.on("data", (chunk) => {
        body += chunk;
      });
      res.on("end", () => resolve({ statusCode: res.statusCode, body }));
    });
    req.on("error", reject);
    req.end();
  });
}

/**
 * Stops `child` and resolves once it has exited; at once when it already has.
 *
 * @param {import("node:child_process").ChildProcess} child
 * @returns {Promise<void>}
 */
async function stopChild(child) {
  if (child.exitCode !== null || child.signalCode !== null) return;
  const exited = new Promise((resolve) => child.once("exit", resolve));
  child.kill("SIGTERM");
  await exited;
}

/**
 * @param {number} pid
 * @returns {boolean}
 */
function isRunning(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

/**
 * Stops the sidecar the module launched with its state in `stateDir`, by the
 * pid its lock publishes, and resolves once it has exited; at once when no
 * lock is there.
 *
 * @param {string} stateDir
 * @returns {Promise<void>}
 */
async function stopLaunchedSidecar(stateDir) {
  const lock = await readFile(
    path.join(stateDir, "sidecar.lock"),
    "utf8",
  ).catch(() => null);
  if (lock === null) return;
  const { pid } = LockSchema.parse(JSON.parse(lock));
  try {
    process.kill(pid, "SIGTERM");
  } catch {
    return;
  }
  while (isRunning(pid)) {
    await new Promise((resolve) => setTimeout(resolve, POLL_MS));
  }
}

/**
 * Resolves once `file` holds `text`: the sidecar writes its state on a
 * debounce, a moment after the change. Rejects after `timeoutMs`.
 *
 * @param {string} file
 * @param {string} text
 * @param {number} timeoutMs
 * @returns {Promise<void>}
 */
async function untilFileHolds(file, text, timeoutMs) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const contents = await readFile(file, "utf8").catch(() => "");
    if (contents.includes(text)) return;
    await new Promise((resolve) => setTimeout(resolve, POLL_MS));
  }
  throw new Error(`${file} did not hold ${text} within ${timeoutMs} ms`);
}

module.exports = {
  requestHealth,
  stopChild,
  stopLaunchedSidecar,
  untilFileHolds,
  waitForPort,
};
