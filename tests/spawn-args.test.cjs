const assert = require("node:assert/strict");
const Module = require("node:module");
const path = require("node:path");
const { test } = require("node:test");

const CHILD_PID = 4242;
const SIDECAR_PORT = 39001;
const BACKEND_URL = "http://127.0.0.1:41234";
const SIDECAR_OWNER_KEY = Symbol.for("@antelopejs/dms-assistant/sidecar-owner");
/** @type {{ require: (request: string) => unknown }} */
const moduleMethods = Module.prototype;
const SPAWN_SIDECAR_FILE = path.resolve(
  __dirname,
  "../dist/lifecycle/spawn-sidecar.js",
);

function buildLock() {
  return JSON.stringify({
    port: SIDECAR_PORT,
    pid: CHILD_PID,
    version: "0.0.0",
    buildId: "",
    startedAt: 0,
  });
}

/**
 * Drives the real spawnSidecar with the process and filesystem stubbed: the
 * lock file is only claimed by the child we pretend to spawn, so no leftover
 * sidecar is found and a fresh spawn is forced. The process-wide owner is
 * dropped first so each test starts without a running sidecar.
 * @param {string[][]} spawns Receives the arguments of each spawned process.
 * @param {boolean} [dev] Whether the core reports a development run.
 */
function loadLauncher(spawns, dev = true) {
  delete globalThis[SIDECAR_OWNER_KEY];
  let spawned = false;
  /** @type {Record<string, unknown>} */
  const mocks = {
    "node:child_process": {
      /**
       * @param {string} command
       * @param {string[]} args
       */
      spawn: (command, args) => {
        spawned = true;
        spawns.push(args);
        return { pid: CHILD_PID, on() {}, unref() {} };
      },
    },
    "node:fs": {
      closeSync() {},
      mkdirSync() {},
      openSync: () => 1,
      readFileSync: () => {
        if (!spawned) throw new Error("no lock yet");
        return buildLock();
      },
    },
    "node:http": { get: () => ({ on() {}, destroy() {} }) },
    "node:path": path,
    zod: require("zod"),
    "@antelopejs/interface-core/logging": {
      Logging: { Info() {}, Error() {} },
    },
    "@antelopejs/interface-core/runtime": {
      GetRuntimeInfo: async () => ({
        dev,
        projectPath: process.cwd(),
        env: "default",
      }),
    },
    "../runtime-mode": { isDevelopment: async () => dev },
    "../constants/sidecar": require("../dist/constants/sidecar.js"),
    "./build-id": { computeBuildId: () => "" },
    "./sidecar-owner": require("../dist/lifecycle/sidecar-owner.js"),
    "./terminate-process": {
      isProcessAlive: () => true,
      terminateProcess: async () => undefined,
    },
  };
  const originalRequire = moduleMethods.require;
  /**
   * @this {Module}
   * @param {string} request
   * @returns {unknown}
   */
  function requireWithMocks(request) {
    if (this === module) return originalRequire.call(this, request);
    return mocks[request] ?? {};
  }
  Module.prototype.require = requireWithMocks;
  try {
    delete require.cache[SPAWN_SIDECAR_FILE];
    return require("../dist/lifecycle/spawn-sidecar.js");
  } finally {
    Module.prototype.require = originalRequire;
    delete require.cache[SPAWN_SIDECAR_FILE];
  }
}

/**
 * @param {string[]} args
 * @param {string} flag
 */
function valueAfter(args, flag) {
  const index = args.indexOf(flag);
  return index === -1 ? null : args[index + 1];
}

void test("passes the configured backend origin to the sidecar", async () => {
  /** @type {string[][]} */
  const spawns = [];
  await loadLauncher(spawns).spawnSidecar({
    hostProjectRoot: process.cwd(),
    backendUrl: BACKEND_URL,
  });
  assert.equal(spawns.length, 1);
  assert.equal(valueAfter(spawns[0], "--backend-url"), BACKEND_URL);
});

void test("omits the backend flag when the project did not configure it", async () => {
  /** @type {string[][]} */
  const spawns = [];
  await loadLauncher(spawns).spawnSidecar({ hostProjectRoot: process.cwd() });
  assert.equal(spawns.length, 1);
  assert.equal(valueAfter(spawns[0], "--backend-url"), null);
});

void test("starts the sidecar in production too, without the development flag, so it refuses Builder (fails a launcher that skips production or passes the flag there)", async () => {
  /** @type {string[][]} */
  const spawns = [];
  const launcher = loadLauncher(spawns, false);
  await launcher.spawnSidecar({ hostProjectRoot: process.cwd() });
  assert.equal(spawns.length, 1);
  assert.equal(spawns[0].includes("--development"), false);
  assert.equal(launcher.isSidecarDisabled(), false);
});

void test("passes the development flag in development (fails a launcher that never tells the sidecar Builder may run)", async () => {
  /** @type {string[][]} */
  const spawns = [];
  await loadLauncher(spawns, true).spawnSidecar({
    hostProjectRoot: process.cwd(),
  });
  assert.equal(spawns.length, 1);
  assert.equal(valueAfter(spawns[0], "--development"), "1");
});

void test("starts no sidecar with the disable flag, in development or production (fails a launcher that ignores DMS_ASSISTANT=0)", async () => {
  process.env.DMS_ASSISTANT = "0";
  try {
    for (const dev of [true, false]) {
      /** @type {string[][]} */
      const spawns = [];
      const launcher = loadLauncher(spawns, dev);
      await launcher.spawnSidecar({ hostProjectRoot: process.cwd() });
      assert.equal(spawns.length, 0);
      assert.equal(launcher.isSidecarDisabled(), true);
    }
  } finally {
    delete process.env.DMS_ASSISTANT;
  }
});

const PROFILE = {
  subscription: "server",
  provider: "codex",
  model: "gpt-5",
  thinking: "high",
  requestTimeoutMinutes: 15,
  notifyRequests: false,
};

void test("passes the production profile as JSON in production (fails a launcher that drops it or sends another encoding)", async () => {
  /** @type {string[][]} */
  const spawns = [];
  await loadLauncher(spawns, false).spawnSidecar({
    hostProjectRoot: process.cwd(),
    productionProfile: PROFILE,
  });
  assert.equal(spawns.length, 1);
  assert.deepEqual(
    JSON.parse(valueAfter(spawns[0], "--production-profile") ?? "null"),
    PROFILE,
  );
});

void test("passes no production profile in development, whatever it is given (fails a launcher that locks a developer's settings)", async () => {
  /** @type {string[][]} */
  const spawns = [];
  await loadLauncher(spawns, true).spawnSidecar({
    hostProjectRoot: process.cwd(),
    productionProfile: PROFILE,
  });
  assert.equal(spawns.length, 1);
  assert.equal(spawns[0].includes("--production-profile"), false);
});

void test("passes no production profile when none is given", async () => {
  /** @type {string[][]} */
  const spawns = [];
  await loadLauncher(spawns, false).spawnSidecar({
    hostProjectRoot: process.cwd(),
  });
  assert.equal(spawns[0].includes("--production-profile"), false);
});
